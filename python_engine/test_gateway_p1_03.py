"""Deterministic P1-03 ProviderGatewayService, discovery, retry, fallback, and SSRF tests."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))

from endpoint_security import EndpointSecurityError, validate_endpoint_url  # noqa: E402
from gateway_types import (  # noqa: E402
    PROVIDER_CATALOG,
    GatewayCompletionRequest,
    GatewayErrorCategory,
    GatewayProviderConfig,
    ModelCapabilities,
    ModelEntry,
    RoutingPolicy,
    redact_secrets,
)
from provider_service import GatewayExecutionError, ProviderGatewayService, ProviderRegistry  # noqa: E402


class _FakeHttpError(RuntimeError):
    def __init__(self, status_code: int, message: str, headers: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response = SimpleNamespace(status_code=status_code, headers=headers or {})


def test_all_10_provider_types_supported_and_ssrf_guarded() -> None:
    expected = {
        "openai", "anthropic", "gemini", "deepseek", "groq",
        "openrouter", "ollama", "lmstudio", "vllm", "openai_compat",
    }
    assert set(PROVIDER_CATALOG.keys()) == expected

    # Valid remote HTTPS & local loopback HTTP
    assert validate_endpoint_url("https://api.openai.com/v1", resolve_ips=lambda h, p: ["104.18.7.192"]) == "https://api.openai.com/v1"
    assert validate_endpoint_url("http://127.0.0.1:11434", is_local_provider=True) == "http://127.0.0.1:11434"
    assert validate_endpoint_url("http://localhost:1234/v1", is_local_provider=True) == "http://localhost:1234/v1"

    # SSRF rejections: cloud metadata, plain HTTP non-loopback, embedded credentials, DNS rebinding, unconfirmed LAN
    for bad_url in (
        "http://169.254.169.254/latest/meta-data",
        "https://169.254.169.254/v1",
        "http://metadata.google.internal/computeMetadata/v1",
        "http://api.openai.com/v1",
        "file:///etc/passwd",
        "https://user:pass@api.openai.com/v1",
        "https://api.openai.com/v1?token=leak",
        "http://192.168.1.50:11434",
    ):
        failed = False
        try:
            validate_endpoint_url(bad_url, is_local_provider=True, resolve_ips=lambda h, p: ["93.184.216.34"])
        except EndpointSecurityError:
            failed = True
        assert failed, f"Expected SSRF rejection for {bad_url}"

    # Explicit user-confirmed LAN allowed
    assert (
        validate_endpoint_url("http://192.168.1.50:11434", is_local_provider=True, allow_private_lan=True)
        == "http://192.168.1.50:11434"
    )

    # DNS rebinding defense: external hostname resolving to 127.0.0.1 or 169.254.169.254 fails
    for rebound_ip in ("127.0.0.1", "169.254.169.254", "10.0.0.8"):
        failed = False
        try:
            validate_endpoint_url("https://evil.example.com/v1", resolve_ips=lambda h, p, ip=rebound_ip: [ip])
        except EndpointSecurityError:
            failed = True
        assert failed, f"DNS rebinding to {rebound_ip} must fail"


async def _run_async_suite() -> None:
    def mock_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        auth = request.headers.get("authorization", "")
        if "redirect-ssrf.example.com" in url:
            return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data"})
        if url.startswith("https://api.openrouter.example/api/v1/models"):
            if auth != "Bearer sk-or-valid-secret-9999":
                return httpx.Response(401, json={"error": {"message": "Invalid credentials"}})
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "anthropic/claude-sonnet-4",
                            "name": "Claude Sonnet 4",
                            "context_length": 200000,
                            "supported_parameters": ["tools", "response_format"],
                            "architecture": {"input_modalities": ["text", "image"]},
                            "capabilities": {"streaming": True},
                            "pricing": {"prompt": "0.000003", "completion": "0.000015"},
                        },
                        {
                            "id": "text-only/no-tools",
                            "name": "Text Only Model",
                            "context_length": 8192,
                            "supported_parameters": [],
                            "architecture": {"input_modalities": ["text"]},
                            "capabilities": {"streaming": True},
                        },
                    ]
                },
            )
        if url.startswith("http://127.0.0.1:11434/api/tags"):
            return httpx.Response(
                200,
                json={"models": [{"name": "qwen2.5-coder:7b"}]},
            )
        if url.startswith("http://127.0.0.1:8080/v1/models"):
            return httpx.Response(404, json={"detail": "Not found"})
        return httpx.Response(404)

    transport = httpx.MockTransport(mock_handler)
    reg = ProviderRegistry()
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    call_log: list[dict] = []

    async def fake_acompletion(**kwargs):
        call_log.append(kwargs)
        model = kwargs["model"]
        assert kwargs.get("num_retries") == 0, "LiteLLM implicit retries must be disabled"

        if model == "openrouter/invalid-auth":
            raise _FakeHttpError(401, "Bad auth key sk-or-valid-secret-9999")
        if model == "openrouter/rate-limited-twice":
            if len([c for c in call_log if c["model"] == model]) <= 2:
                raise _FakeHttpError(429, "Rate limited", headers={"Retry-After": "1.5"})
        if model == "openrouter/always-503":
            raise _FakeHttpError(503, "Service unavailable")
        if model == "openrouter/timeout-once":
            if len([c for c in call_log if c["model"] == model]) == 1:
                raise httpx.ReadTimeout("Socket timeout")

        if kwargs.get("stream"):
            async def gen():
                yield SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(content="Hello ", tool_calls=None))],
                    usage=None,
                )
                yield SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(content="world!", tool_calls=None))],
                    usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5, total_tokens=15, cost=0.00042),
                )
            return gen()

        if model.startswith("ollama_chat/"):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="local-ok", tool_calls=None))],
                usage=SimpleNamespace(prompt_tokens=20, completion_tokens=10, total_tokens=30),
            )

        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content=json.dumps({"ok": True}),
                        tool_calls=[{"id": "tc_1", "function": {"name": "get_weather"}}],
                    )
                )
            ],
            usage=SimpleNamespace(prompt_tokens=100, completion_tokens=50, total_tokens=150),
        )

    gw = ProviderGatewayService(
        registry=reg,
        completion_fn=fake_acompletion,
        http_transport=transport,
        resolve_ips=lambda h, p: ["104.20.1.5"],
        sleep_fn=fake_sleep,
    )

    # 1. Valid auth & model discovery (OpenRouter rich metadata + vision/tools/structured/context)
    reg.register_provider(
        GatewayProviderConfig(
            id="or-main",
            provider_type="openrouter",
            display_name="OpenRouter Main",
            endpoint_url="https://api.openrouter.example/api/v1",
            secret_ref="atelier:provider:or-main",
            default_model="anthropic/claude-sonnet-4",
            routing_policy=RoutingPolicy(max_retries=2),
        ),
        secret="sk-or-valid-secret-9999",
    )
    assert "sk-or-valid-secret-9999" not in repr(reg)
    test_ok = await gw.test_connection("or-main")
    assert test_ok.status == "connected", test_ok
    assert test_ok.auth_valid is True
    assert len(test_ok.discovered_models) == 2
    rich_model = test_ok.discovered_models[0]
    assert rich_model.capabilities.vision is True
    assert rich_model.capabilities.tool_calling is True
    assert rich_model.capabilities.structured_output is True
    assert rich_model.capabilities.streaming is True
    assert rich_model.capabilities.context_window == 200000

    # 2. Invalid auth fails test_connection as auth_error (HTTP 401)
    reg.register_provider(
        GatewayProviderConfig(
            id="or-bad",
            provider_type="openrouter",
            display_name="OpenRouter Bad",
            endpoint_url="https://api.openrouter.example/api/v1",
            secret_ref="atelier:provider:or-bad",
            default_model="invalid-auth",
        ),
        secret="sk-or-wrong-key",
    )
    test_bad = await gw.test_connection("or-bad")
    assert test_bad.status == "auth_error"
    assert test_bad.auth_valid is False

    # 3. Missing credentials fails cleanly without network call
    reg.register_provider(
        GatewayProviderConfig(
            id="openai-nokey",
            provider_type="openai",
            display_name="OpenAI NoKey",
        )
    )
    test_missing = await gw.test_connection("openai-nokey")
    assert test_missing.status == "missing_credentials"

    # 4. Unsupported model detected cleanly by test_connection
    reg.register_provider(
        GatewayProviderConfig(
            id="or-unsupported",
            provider_type="openrouter",
            display_name="OpenRouter Unsupported Model",
            endpoint_url="https://api.openrouter.example/api/v1",
            secret_ref="atelier:provider:or-unsupported",
            default_model="nonexistent/model-x",
        ),
        secret="sk-or-valid-secret-9999",
    )
    test_unsup = await gw.test_connection("or-unsupported")
    assert test_unsup.status == "degraded"
    assert test_unsup.error_code == "unsupported_model"

    # 5. Redirect SSRF to 169.254.169.254 rejected deterministically
    reg.register_provider(
        GatewayProviderConfig(
            id="ssrf-redir",
            provider_type="openai_compat",
            display_name="Redirect SSRF Test",
            endpoint_url="https://redirect-ssrf.example.com/v1",
        )
    )
    test_redir = await gw.test_connection("ssrf-redir")
    assert test_redir.status == "failed"
    assert test_redir.error_code == "policy_violation"

    # 6. Manual models preserved when /models returns 404
    reg.register_provider(
        GatewayProviderConfig(
            id="custom-manual",
            provider_type="openai_compat",
            display_name="Custom Manual",
            endpoint_url="http://127.0.0.1:8080/v1",
            models=[ModelEntry(id="custom-local-llm", display_name="Custom Local", source="manual")],
            default_model="custom-local-llm",
        )
    )
    test_manual = await gw.test_connection("custom-manual")
    assert test_manual.status == "connected"
    assert [m.id for m in test_manual.discovered_models] == ["custom-local-llm"]

    # 7. Ollama local discovery + honest "unknown" cost tagging
    reg.register_provider(
        GatewayProviderConfig(
            id="ollama-local",
            provider_type="ollama",
            display_name="Ollama Local",
            default_model="qwen2.5-coder:7b",
        )
    )
    test_ol = await gw.test_connection("ollama-local")
    assert test_ol.status == "connected"
    ol_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="ollama-local",
            messages=[{"role": "user", "content": "ping"}],
        )
    )
    assert ol_res.content == "local-ok"
    assert ol_res.cost_usd is None
    assert ol_res.cost_source == "unknown"

    # 8. Streaming + TTFT + provider_reported cost
    chunks: list[str] = []

    async def on_tok(txt: str) -> None:
        chunks.append(txt)

    stream_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="or-main",
            messages=[{"role": "user", "content": "stream"}],
            stream=True,
        ),
        on_token=on_tok,
    )
    assert "".join(chunks) == "Hello world!"
    assert stream_res.streamed is True
    assert stream_res.ttft_ms is not None
    assert stream_res.cost_source == "provider_reported"
    assert stream_res.cost_usd == 0.00042

    # 9. Structured output + tools + pricing_table_estimate + capability rejection
    comp_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="or-main",
            messages=[{"role": "user", "content": "tools & schema"}],
            requires_tools=True,
            requires_vision=True,
            requires_structured_output=True,
            tools=[{"type": "function", "function": {"name": "get_weather"}}],
            response_format={"type": "json_object"},
        )
    )
    assert comp_res.tool_calls and comp_res.tool_calls[0]["id"] == "tc_1"
    assert comp_res.cost_source == "pricing_table_estimate"
    assert comp_res.cost_usd is not None and comp_res.cost_usd > 0

    cap_rejected = False
    try:
        await gw.complete(
            GatewayCompletionRequest(
                provider_id="or-main",
                model="text-only/no-tools",
                messages=[{"role": "user", "content": "use tools"}],
                requires_tools=True,
            )
        )
    except GatewayExecutionError as exc:
        assert exc.category == GatewayErrorCategory.UNSUPPORTED_CAPABILITY
        cap_rejected = True
    assert cap_rejected

    # 10. 401 fails fast WITHOUT retry AND strips secret from message
    call_log.clear()
    auth_failed = False
    try:
        await gw.complete(
            GatewayCompletionRequest(
                provider_id="or-main",
                model="invalid-auth",
                messages=[{"role": "user", "content": "hi"}],
            )
        )
    except GatewayExecutionError as exc:
        assert exc.category == GatewayErrorCategory.AUTH_ERROR
        assert "sk-or-valid-secret-9999" not in str(exc)
        auth_failed = True
    assert auth_failed
    assert len(call_log) == 1, "401 must fail immediately without retries"

    # 11. 429 honors Retry-After header cleanly
    sleeps.clear()
    call_log.clear()
    rl_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="or-main",
            model="rate-limited-twice",
            messages=[{"role": "user", "content": "retry 429"}],
        )
    )
    assert rl_res.attempts == 3
    assert sleeps == [1.5, 1.5]

    # 12. Timeout retries once and succeeds
    sleeps.clear()
    call_log.clear()
    to_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="or-main",
            model="timeout-once",
            messages=[{"role": "user", "content": "retry timeout"}],
        )
    )
    assert to_res.attempts == 2
    assert len(sleeps) == 1

    # 13. 503 retries exhausted -> falls back to authorized compatible provider
    reg.register_provider(
        GatewayProviderConfig(
            id="or-primary-503",
            provider_type="openrouter",
            display_name="Primary Flaky",
            endpoint_url="https://api.openrouter.example/api/v1",
            secret_ref="atelier:provider:or-primary-503",
            default_model="always-503",
            routing_policy=RoutingPolicy(
                max_retries=2,
                retry_base_delay_s=0.1,
                fallback_provider_ids=["ollama-local"],
                fallback_models=["qwen2.5-coder:7b"],
            ),
        ),
        secret="sk-or-primary-secret-0001",
    )
    sleeps.clear()
    call_log.clear()
    fb_res = await gw.complete(
        GatewayCompletionRequest(
            provider_id="or-primary-503",
            messages=[{"role": "user", "content": "fallback"}],
        )
    )
    assert fb_res.fallback_used is True
    assert fb_res.provider_id == "ollama-local"
    assert fb_res.fallback_chain == [
        "or-primary-503:always-503",
        "ollama-local:qwen2.5-coder:7b",
    ]
    assert fb_res.attempts == 4  # 3 tries on primary (1 + 2 retries) + 1 fallback
    assert sleeps == [0.1, 0.2]

    # Secret redaction smoke
    assert "sk-secret" not in redact_secrets("Authorization: Bearer sk-secret-12345678")


def test_gateway_p1_03_suite() -> None:
    asyncio.run(_run_async_suite())


if __name__ == "__main__":
    test_all_10_provider_types_supported_and_ssrf_guarded()
    test_gateway_p1_03_suite()
    print("[PASS] P1-03 ProviderGatewayService & SSRF security tests passed")
