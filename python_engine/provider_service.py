"""ProviderRegistry & ProviderGatewayService backed by LiteLLM and SSRF-safe HTTP."""

from __future__ import annotations

import asyncio
import email.utils
import logging
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

import httpx

from endpoint_security import EndpointSecurityError, ResolverFn, ssrf_safe_request, validate_endpoint_url
from gateway_types import (
    PROVIDER_CATALOG,
    ConnectionTestResult,
    CostSource,
    GatewayCompletionRequest,
    GatewayCompletionResult,
    GatewayErrorCategory,
    GatewayProviderConfig,
    ModelCapabilities,
    ModelEntry,
    ProviderDescriptor,
    UsageTelemetry,
    redact_secrets,
)

logger = logging.getLogger("atelier.provider_gateway")


class GatewayExecutionError(RuntimeError):
    """Structured error surfaced from ProviderGatewayService with sanitized details."""

    def __init__(
        self,
        category: GatewayErrorCategory,
        message: str,
        *,
        status_code: int | None = None,
        retry_after_s: float | None = None,
        attempts: int = 1,
    ) -> None:
        super().__init__(message)
        self.category = category
        self.status_code = status_code
        self.retry_after_s = retry_after_s
        self.attempts = attempts


def _utc_iso_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _mask_secret_hint(secret: str) -> str:
    if len(secret) >= 8:
        return f"••••{secret[-4:]}"
    if len(secret) >= 4:
        return f"••••{secret[-2:]}"
    return "••••"


def _parse_retry_after_seconds(raw: str | None) -> float | None:
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    try:
        secs = float(cleaned)
        return max(0.0, secs)
    except ValueError:
        pass
    try:
        dt = email.utils.parsedate_to_datetime(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = (dt - datetime.now(timezone.utc)).total_seconds()
        return max(0.0, delta)
    except Exception:
        return None


def _extract_retry_after_from_exc(exc: BaseException) -> float | None:
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None) if response is not None else None
    if headers is None:
        headers = getattr(exc, "headers", None)
    if headers:
        for k, v in dict(headers).items():
            if str(k).lower() == "retry-after":
                parsed = _parse_retry_after_seconds(str(v))
                if parsed is not None:
                    return parsed
    return None


def _get_litellm() -> Any:
    """Lazy-load LiteLLM so sidecar bootstrap/health/discovery stays fast and low-RAM."""
    import litellm

    return litellm


async def _default_litellm_completion(**kwargs: Any) -> Any:
    return await _get_litellm().acompletion(**kwargs)


def classify_gateway_exception(exc: BaseException) -> GatewayExecutionError:
    if isinstance(exc, GatewayExecutionError):
        return exc
    if isinstance(exc, EndpointSecurityError):
        return GatewayExecutionError(GatewayErrorCategory.POLICY_VIOLATION, str(exc))

    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        resp = getattr(exc, "response", None)
        if resp is not None:
            status_code = getattr(resp, "status_code", None)

    retry_after = _extract_retry_after_from_exc(exc)
    msg = str(exc)

    ll = sys.modules.get("litellm")
    timeout_types: tuple[type[BaseException], ...] = (httpx.TimeoutException, asyncio.TimeoutError)
    auth_types: tuple[type[BaseException], ...] = ()
    rate_types: tuple[type[BaseException], ...] = ()
    bad_req_types: tuple[type[BaseException], ...] = ()
    unavail_types: tuple[type[BaseException], ...] = (httpx.ConnectError,)
    if ll is not None:
        timeout_types += (ll.Timeout,)
        auth_types = (ll.AuthenticationError, ll.PermissionDeniedError)
        rate_types = (ll.RateLimitError,)
        bad_req_types = (ll.BadRequestError, ll.NotFoundError, ll.ContextWindowExceededError)
        unavail_types += (ll.ServiceUnavailableError, ll.APIConnectionError)

    if isinstance(exc, timeout_types):
        return GatewayExecutionError(
            GatewayErrorCategory.TIMEOUT,
            f"Upstream provider request timed out: {msg}",
            status_code=status_code,
        )
    if status_code in (401, 403) or (auth_types and isinstance(exc, auth_types)):
        return GatewayExecutionError(
            GatewayErrorCategory.AUTH_ERROR,
            f"Provider authentication or permission denied (HTTP {status_code or 401}): {msg}",
            status_code=status_code or 401,
        )
    if status_code == 429 or (rate_types and isinstance(exc, rate_types)):
        return GatewayExecutionError(
            GatewayErrorCategory.RATE_LIMIT,
            f"Provider rate limit exceeded (HTTP 429): {msg}",
            status_code=429,
            retry_after_s=retry_after,
        )
    if status_code in (400, 404, 422) or (bad_req_types and isinstance(exc, bad_req_types)):
        return GatewayExecutionError(
            GatewayErrorCategory.INVALID_REQUEST,
            f"Invalid model or provider request (HTTP {status_code or 400}): {msg}",
            status_code=status_code or 400,
        )
    if (isinstance(status_code, int) and status_code in (502, 503, 504)) or isinstance(
        exc, unavail_types
    ):
        return GatewayExecutionError(
            GatewayErrorCategory.UPSTREAM_UNAVAILABLE,
            f"Provider temporarily unavailable (HTTP {status_code or 'connect'}): {msg}",
            status_code=status_code,
        )
    return GatewayExecutionError(
        GatewayErrorCategory.UNKNOWN_ERROR,
        f"Provider call failed ({type(exc).__name__}): {msg}",
        status_code=status_code,
    )


def _build_auth_headers(descriptor: ProviderDescriptor, secret: str | None) -> dict[str, str]:
    headers: dict[str, str] = {"Accept": "application/json"}
    if not secret:
        return headers
    if descriptor.auth_mode in ("bearer", "optional_bearer"):
        headers["Authorization"] = f"Bearer {secret}"
    elif descriptor.auth_mode == "anthropic_header":
        headers["x-api-key"] = secret
        headers["anthropic-version"] = "2023-06-01"
    elif descriptor.auth_mode == "google_api_key":
        # Prefer header transport so API keys never enter URL query logs.
        headers["x-goog-api-key"] = secret
    return headers


def _parse_models_payload(descriptor: ProviderDescriptor, payload: Any) -> list[ModelEntry]:
    if not isinstance(payload, dict):
        return []
    entries: list[ModelEntry] = []

    if descriptor.provider_type == "ollama":
        raw_models = payload.get("models")
        if isinstance(raw_models, list):
            for item in raw_models:
                if not isinstance(item, dict):
                    continue
                model_id = str(item.get("name") or item.get("model") or "").strip()
                if not model_id:
                    continue
                entries.append(
                    ModelEntry(
                        id=model_id,
                        display_name=model_id,
                        source="discovered",
                        capabilities=ModelCapabilities(streaming=True),
                    )
                )
        return entries

    if descriptor.provider_type == "gemini":
        raw_models = payload.get("models")
        if isinstance(raw_models, list):
            for item in raw_models:
                if not isinstance(item, dict):
                    continue
                raw_name = str(item.get("name") or "").strip()
                model_id = raw_name.removeprefix("models/").strip()
                if not model_id:
                    continue
                methods = item.get("supportedGenerationMethods") or []
                streaming = "streamGenerateContent" in methods if isinstance(methods, list) else None
                input_limit = item.get("inputTokenLimit")
                ctx = int(input_limit) if isinstance(input_limit, int) and input_limit > 0 else None
                entries.append(
                    ModelEntry(
                        id=model_id,
                        display_name=str(item.get("displayName") or model_id),
                        source="discovered",
                        capabilities=ModelCapabilities(streaming=streaming, context_window=ctx),
                    )
                )
        return entries

    raw_data = payload.get("data")
    if isinstance(raw_data, list):
        for item in raw_data:
            if not isinstance(item, dict):
                continue
            model_id = str(item.get("id") or "").strip()
            if not model_id:
                continue
            caps = ModelCapabilities()
            raw_params = item.get("supported_parameters")
            if isinstance(raw_params, list):
                params_set = {str(p).lower() for p in raw_params}
                caps.tool_calling = "tools" in params_set
                caps.structured_output = "response_format" in params_set or "structured_outputs" in params_set
            raw_arch = item.get("architecture")
            if isinstance(raw_arch, dict):
                input_mods = raw_arch.get("input_modalities")
                if isinstance(input_mods, list):
                    caps.vision = "image" in {str(m).lower() for m in input_mods}
            if isinstance(item.get("capabilities"), dict):
                raw_caps = item["capabilities"]
                for field in ("streaming", "tool_calling", "vision", "structured_output"):
                    if isinstance(raw_caps.get(field), bool):
                        setattr(caps, field, raw_caps[field])

            ctx_val = item.get("context_length") or item.get("context_window") or item.get("max_model_len")
            if isinstance(ctx_val, int) and ctx_val > 0:
                caps.context_window = ctx_val

            in_cost_mtok: float | None = None
            out_cost_mtok: float | None = None
            raw_pricing = item.get("pricing")
            if isinstance(raw_pricing, dict):
                try:
                    if raw_pricing.get("prompt") is not None:
                        in_cost_mtok = float(raw_pricing["prompt"]) * 1_000_000.0
                    if raw_pricing.get("completion") is not None:
                        out_cost_mtok = float(raw_pricing["completion"]) * 1_000_000.0
                except (TypeError, ValueError):
                    pass

            entries.append(
                ModelEntry(
                    id=model_id,
                    display_name=str(item.get("name") or model_id),
                    source="discovered",
                    capabilities=caps,
                    input_cost_per_mtok=in_cost_mtok,
                    output_cost_per_mtok=out_cost_mtok,
                )
            )
    return entries


class ProviderRegistry:
    """In-memory registry holding provider metadata separately from transient API secrets."""

    def __init__(self) -> None:
        self._configs: dict[str, GatewayProviderConfig] = {}
        self._secrets: dict[str, str] = {}

    def __repr__(self) -> str:
        return f"ProviderRegistry(providers={list(self._configs.keys())!r})"

    def register_provider(
        self,
        config: GatewayProviderConfig,
        *,
        secret: str | None = None,
    ) -> GatewayProviderConfig:
        if config.provider_type not in PROVIDER_CATALOG:
            raise ValueError(f"Unsupported provider type: {config.provider_type}")
        cfg = config.model_copy(deep=True)
        if secret is not None:
            cleaned = secret.strip()
            if cleaned:
                self._secrets[cfg.id] = cleaned
                cfg.has_secret = True
                cfg.masked_hint = _mask_secret_hint(cleaned)
            else:
                self._secrets.pop(cfg.id, None)
                cfg.has_secret = False
                cfg.masked_hint = None
        elif cfg.id in self._secrets:
            cfg.has_secret = True
            cfg.masked_hint = _mask_secret_hint(self._secrets[cfg.id])
        self._configs[cfg.id] = cfg
        return cfg.model_copy(deep=True)

    def set_secret(self, provider_id: str, secret: str | None) -> None:
        if secret is None or not secret.strip():
            self._secrets.pop(provider_id, None)
            if provider_id in self._configs:
                self._configs[provider_id].has_secret = False
                self._configs[provider_id].masked_hint = None
            return
        cleaned = secret.strip()
        self._secrets[provider_id] = cleaned
        if provider_id in self._configs:
            self._configs[provider_id].has_secret = True
            self._configs[provider_id].masked_hint = _mask_secret_hint(cleaned)

    def get_secret_internal(self, provider_id: str) -> str | None:
        return self._secrets.get(provider_id)

    def remove_provider(self, provider_id: str) -> bool:
        self._secrets.pop(provider_id, None)
        return self._configs.pop(provider_id, None) is not None

    def get_provider(self, provider_id: str) -> GatewayProviderConfig | None:
        cfg = self._configs.get(provider_id)
        return cfg.model_copy(deep=True) if cfg else None

    def list_providers(self) -> list[GatewayProviderConfig]:
        return [cfg.model_copy(deep=True) for cfg in self._configs.values()]

    def active_secret_values(self) -> list[str]:
        return list(self._secrets.values())


class ProviderGatewayService:
    """Unified LiteLLM gateway with SSRF guards, discovery, single-owner retry, and honest telemetry."""

    def __init__(
        self,
        registry: ProviderRegistry | None = None,
        *,
        completion_fn: Callable[..., Awaitable[Any]] | None = None,
        http_transport: httpx.AsyncBaseTransport | None = None,
        resolve_ips: ResolverFn | None = None,
        sleep_fn: Callable[[float], Awaitable[None]] | None = None,
    ) -> None:
        self.registry = registry or ProviderRegistry()
        self._completion_fn = completion_fn or _default_litellm_completion
        self._http_transport = http_transport
        self._resolve_ips = resolve_ips
        self._sleep_fn = sleep_fn or asyncio.sleep

    def _effective_endpoint(self, cfg: GatewayProviderConfig) -> str:
        desc = PROVIDER_CATALOG[cfg.provider_type]
        raw = (cfg.endpoint_url or desc.default_endpoint).strip()
        return validate_endpoint_url(
            raw,
            is_local_provider=desc.is_local,
            allow_private_lan=cfg.routing_policy.allow_private_lan,
            resolve_ips=self._resolve_ips,
        )

    async def discover_models(
        self,
        provider_id: str,
        *,
        timeout_s: float = 15.0,
    ) -> list[ModelEntry]:
        cfg = self.registry.get_provider(provider_id)
        if cfg is None:
            raise GatewayExecutionError(GatewayErrorCategory.INVALID_REQUEST, f"Unknown provider '{provider_id}'")
        desc = PROVIDER_CATALOG[cfg.provider_type]
        endpoint = self._effective_endpoint(cfg)
        secret = self.registry.get_secret_internal(provider_id)
        if desc.requires_api_key and not secret:
            raise GatewayExecutionError(
                GatewayErrorCategory.MISSING_CREDENTIALS,
                f"Provider '{cfg.display_name}' requires an API key in the credential vault",
            )

        discovery_url = f"{endpoint}{desc.discovery_path}"
        headers = _build_auth_headers(desc, secret)

        try:
            async with httpx.AsyncClient(transport=self._http_transport) as client:
                resp = await ssrf_safe_request(
                    client,
                    "GET",
                    discovery_url,
                    headers=headers,
                    timeout=timeout_s,
                    is_local_provider=desc.is_local,
                    allow_private_lan=cfg.routing_policy.allow_private_lan,
                    resolve_ips=self._resolve_ips,
                )
        except Exception as exc:
            err = classify_gateway_exception(exc)
            raise GatewayExecutionError(
                err.category,
                redact_secrets(str(err), self.registry.active_secret_values()),
                status_code=err.status_code,
            ) from exc

        if resp.status_code in (401, 403):
            raise GatewayExecutionError(
                GatewayErrorCategory.AUTH_ERROR,
                f"Authentication failed while querying models on '{cfg.display_name}' (HTTP {resp.status_code})",
                status_code=resp.status_code,
            )
        if resp.status_code == 404:
            # Manual model endpoints without /models retain configured manual models cleanly.
            return [m for m in cfg.models if m.source == "manual"]
        if resp.status_code >= 400:
            raise GatewayExecutionError(
                GatewayErrorCategory.UPSTREAM_UNAVAILABLE if resp.status_code >= 500 else GatewayErrorCategory.INVALID_REQUEST,
                redact_secrets(
                    f"Model discovery failed on '{cfg.display_name}' (HTTP {resp.status_code})",
                    self.registry.active_secret_values(),
                ),
                status_code=resp.status_code,
            )

        try:
            payload = resp.json()
        except ValueError as exc:
            raise GatewayExecutionError(
                GatewayErrorCategory.INVALID_REQUEST,
                f"Upstream '{cfg.display_name}' returned non-JSON discovery response",
            ) from exc

        discovered = _parse_models_payload(desc, payload)
        discovered_ids = {m.id for m in discovered}
        manual_kept = [m for m in cfg.models if m.source == "manual" and m.id not in discovered_ids]
        merged = discovered + manual_kept

        cfg.models = merged
        self.registry.register_provider(cfg)
        return merged

    async def test_connection(
        self,
        provider_id: str,
        *,
        timeout_s: float = 15.0,
    ) -> ConnectionTestResult:
        started = time.perf_counter()
        checked_at = _utc_iso_now()
        cfg = self.registry.get_provider(provider_id)
        if cfg is None:
            return ConnectionTestResult(
                provider_id=provider_id,
                status="failed",
                reachable=False,
                auth_valid=False,
                discovery_supported=False,
                latency_ms=0.0,
                checked_at=checked_at,
                error_code="unknown_provider",
                message=f"Provider '{provider_id}' is not registered",
            )

        desc = PROVIDER_CATALOG[cfg.provider_type]
        secret = self.registry.get_secret_internal(provider_id)
        if desc.requires_api_key and not secret:
            cfg.health_state = "missing_credentials"
            cfg.last_checked_at = checked_at
            self.registry.register_provider(cfg)
            return ConnectionTestResult(
                provider_id=provider_id,
                status="missing_credentials",
                reachable=False,
                auth_valid=False,
                discovery_supported=desc.supports_discovery,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 1),
                checked_at=checked_at,
                error_code="missing_credentials",
                message=f"Missing API credential for {cfg.display_name}",
            )

        try:
            self._effective_endpoint(cfg)
        except EndpointSecurityError as exc:
            cfg.health_state = "failed"
            cfg.last_checked_at = checked_at
            self.registry.register_provider(cfg)
            return ConnectionTestResult(
                provider_id=provider_id,
                status="failed",
                reachable=False,
                auth_valid=None,
                discovery_supported=desc.supports_discovery,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 1),
                checked_at=checked_at,
                error_code="policy_violation",
                message=redact_secrets(str(exc), self.registry.active_secret_values()),
            )

        try:
            models = await self.discover_models(provider_id, timeout_s=timeout_s)
        except GatewayExecutionError as exc:
            status: Any = "failed"
            auth_valid: bool | None = None
            reachable = exc.status_code is not None
            if exc.category == GatewayErrorCategory.AUTH_ERROR:
                status = "auth_error"
                auth_valid = False
                reachable = True
            elif exc.category == GatewayErrorCategory.RATE_LIMIT:
                status = "degraded"
                auth_valid = True
                reachable = True
            cfg.health_state = status
            cfg.last_checked_at = checked_at
            self.registry.register_provider(cfg)
            return ConnectionTestResult(
                provider_id=provider_id,
                status=status,
                reachable=reachable,
                auth_valid=auth_valid,
                discovery_supported=desc.supports_discovery,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 1),
                checked_at=checked_at,
                error_code=exc.category.value,
                message=redact_secrets(str(exc), self.registry.active_secret_values()),
            )

        summary = self._summarize_capabilities(models, cfg.default_model)
        cfg.models = models
        if cfg.default_model and models and not any(m.id == cfg.default_model for m in models):
            cfg.health_state = "degraded"
            cfg.last_checked_at = checked_at
            self.registry.register_provider(cfg)
            return ConnectionTestResult(
                provider_id=provider_id,
                status="degraded",
                reachable=True,
                auth_valid=True,
                discovery_supported=desc.supports_discovery,
                discovered_models=models,
                capabilities_summary=summary,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 1),
                checked_at=checked_at,
                error_code="unsupported_model",
                message=f"Connected cleanly, but configured default model '{cfg.default_model}' was not found in discovered catalog",
            )

        cfg.health_state = "connected"
        cfg.last_checked_at = checked_at
        self.registry.register_provider(cfg)
        return ConnectionTestResult(
            provider_id=provider_id,
            status="connected",
            reachable=True,
            auth_valid=True,
            discovery_supported=desc.supports_discovery,
            discovered_models=models,
            capabilities_summary=summary,
            latency_ms=round((time.perf_counter() - started) * 1000.0, 1),
            checked_at=checked_at,
            message=f"Connected to {cfg.display_name} ({len(models)} model{'s' if len(models) != 1 else ''})",
        )

    @staticmethod
    def _summarize_capabilities(models: list[ModelEntry], preferred_id: str | None) -> ModelCapabilities:
        target = next((m for m in models if preferred_id and m.id == preferred_id), None)
        if target is not None:
            return target.capabilities
        if not models:
            return ModelCapabilities()
        return ModelCapabilities(
            streaming=True if any(m.capabilities.streaming is True for m in models) else None,
            tool_calling=True if any(m.capabilities.tool_calling is True for m in models) else None,
            vision=True if any(m.capabilities.vision is True for m in models) else None,
            structured_output=True if any(m.capabilities.structured_output is True for m in models) else None,
            context_window=max((m.capabilities.context_window or 0) for m in models) or None,
        )

    def _validate_request_capabilities(self, cfg: GatewayProviderConfig, model_id: str, req: GatewayCompletionRequest) -> ModelEntry | None:
        entry = next((m for m in cfg.models if m.id == model_id), None)
        if entry is None:
            return None
        caps = entry.capabilities
        if req.stream and caps.streaming is False:
            raise GatewayExecutionError(
                GatewayErrorCategory.UNSUPPORTED_CAPABILITY,
                f"Model '{model_id}' on '{cfg.display_name}' does not support streaming",
            )
        if (req.requires_tools or req.tools) and caps.tool_calling is False:
            raise GatewayExecutionError(
                GatewayErrorCategory.UNSUPPORTED_CAPABILITY,
                f"Model '{model_id}' on '{cfg.display_name}' does not support tool calling",
            )
        if req.requires_vision and caps.vision is False:
            raise GatewayExecutionError(
                GatewayErrorCategory.UNSUPPORTED_CAPABILITY,
                f"Model '{model_id}' on '{cfg.display_name}' does not support vision inputs",
            )
        if (req.requires_structured_output or req.response_format) and caps.structured_output is False:
            raise GatewayExecutionError(
                GatewayErrorCategory.UNSUPPORTED_CAPABILITY,
                f"Model '{model_id}' on '{cfg.display_name}' does not support structured JSON output",
            )
        return entry

    def _build_litellm_kwargs(
        self,
        cfg: GatewayProviderConfig,
        model_id: str,
        endpoint: str,
        secret: str | None,
        req: GatewayCompletionRequest,
    ) -> dict[str, Any]:
        desc = PROVIDER_CATALOG[cfg.provider_type]
        litellm_model = model_id
        if "/" not in model_id or cfg.provider_type == "openrouter":
            if cfg.provider_type == "openrouter" and model_id.startswith("openrouter/"):
                litellm_model = model_id
            else:
                litellm_model = f"{desc.litellm_prefix}/{model_id}"

        max_tokens = req.max_tokens
        if cfg.budget_policy.max_tokens_per_request is not None:
            max_tokens = min(max_tokens, cfg.budget_policy.max_tokens_per_request)

        kwargs: dict[str, Any] = {
            "model": litellm_model,
            "messages": req.messages,
            "temperature": req.temperature,
            "max_tokens": max_tokens,
            "timeout": req.timeout_s,
            "stream": req.stream,
            # Single retry owner: disable LiteLLM implicit retries.
            "num_retries": 0,
        }
        if req.stream:
            kwargs["stream_options"] = {"include_usage": True}
        if req.tools:
            kwargs["tools"] = req.tools
        if req.response_format:
            kwargs["response_format"] = req.response_format

        if desc.is_local or cfg.provider_type == "openai_compat" or cfg.endpoint_url:
            kwargs["api_base"] = endpoint
        if secret:
            kwargs["api_key"] = secret
        elif desc.is_local or cfg.provider_type == "openai_compat":
            kwargs["api_key"] = "atelier-local-no-key"

        return kwargs

    async def _invoke_single_provider(
        self,
        cfg: GatewayProviderConfig,
        model_id: str,
        req: GatewayCompletionRequest,
        on_token: Callable[[str], Awaitable[None]] | None,
    ) -> tuple[GatewayCompletionResult, int]:
        desc = PROVIDER_CATALOG[cfg.provider_type]
        if not cfg.enabled:
            raise GatewayExecutionError(
                GatewayErrorCategory.POLICY_VIOLATION,
                f"Provider '{cfg.display_name}' is disabled",
            )
        endpoint = self._effective_endpoint(cfg)
        secret = self.registry.get_secret_internal(cfg.id)
        if desc.requires_api_key and not secret:
            raise GatewayExecutionError(
                GatewayErrorCategory.MISSING_CREDENTIALS,
                f"Provider '{cfg.display_name}' is missing its API key",
            )
        model_entry = self._validate_request_capabilities(cfg, model_id, req)
        kwargs = self._build_litellm_kwargs(cfg, model_id, endpoint, secret, req)

        max_retries = cfg.routing_policy.max_retries
        attempts = 0
        last_err: GatewayExecutionError | None = None

        for attempt in range(max_retries + 1):
            attempts = attempt + 1
            started = time.perf_counter()
            ttft_ms: float | None = None
            try:
                raw_resp = await self._completion_fn(**kwargs)
                if req.stream and hasattr(raw_resp, "__aiter__"):
                    parts: list[str] = []
                    tool_calls: list[dict[str, Any]] = []
                    usage_obj: Any = None
                    final_chunk: Any = None
                    async for chunk in raw_resp:
                        final_chunk = chunk
                        c_usage = getattr(chunk, "usage", None)
                        if c_usage is not None:
                            usage_obj = c_usage
                        choices = getattr(chunk, "choices", None)
                        if choices:
                            delta = getattr(choices[0], "delta", None)
                            text = getattr(delta, "content", None) if delta is not None else None
                            if text:
                                if ttft_ms is None:
                                    ttft_ms = round((time.perf_counter() - started) * 1000.0, 1)
                                parts.append(text)
                                if on_token is not None:
                                    await on_token(text)
                            d_tools = getattr(delta, "tool_calls", None) if delta is not None else None
                            if d_tools:
                                for tc in d_tools:
                                    tool_calls.append(
                                        tc.model_dump() if hasattr(tc, "model_dump") else dict(tc)
                                    )
                    content = "".join(parts)
                    resp_for_cost = final_chunk
                else:
                    content = ""
                    tool_calls = []
                    choices = getattr(raw_resp, "choices", None)
                    if choices:
                        msg = getattr(choices[0], "message", None)
                        if msg is not None:
                            content = getattr(msg, "content", None) or ""
                            raw_tcs = getattr(msg, "tool_calls", None)
                            if raw_tcs:
                                tool_calls = [
                                    tc.model_dump() if hasattr(tc, "model_dump") else dict(tc)
                                    for tc in raw_tcs
                                ]
                    usage_obj = getattr(raw_resp, "usage", None)
                    resp_for_cost = raw_resp

                latency_ms = round((time.perf_counter() - started) * 1000.0, 1)
                usage = _extract_usage(usage_obj)
                cost_usd, cost_source = _compute_honest_cost(
                    resp_for_cost, usage, usage_obj, model_entry
                )
                return (
                    GatewayCompletionResult(
                        correlation_id=req.correlation_id or uuid.uuid4().hex,
                        provider_id=cfg.id,
                        provider_type=cfg.provider_type,
                        model_resolved=model_id,
                        content=content,
                        tool_calls=tool_calls,
                        streamed=req.stream,
                        fallback_used=False,
                        fallback_chain=[f"{cfg.id}:{model_id}"],
                        usage=usage,
                        cost_usd=cost_usd,
                        cost_source=cost_source,
                        latency_ms=latency_ms,
                        ttft_ms=ttft_ms,
                        attempts=attempts,
                    ),
                    attempts,
                )
            except Exception as exc:
                classified = classify_gateway_exception(exc)
                last_err = GatewayExecutionError(
                    classified.category,
                    redact_secrets(str(classified), self.registry.active_secret_values()),
                    status_code=classified.status_code,
                    retry_after_s=classified.retry_after_s,
                    attempts=attempts,
                )
                retryable = classified.category in (
                    GatewayErrorCategory.RATE_LIMIT,
                    GatewayErrorCategory.UPSTREAM_UNAVAILABLE,
                    GatewayErrorCategory.TIMEOUT,
                )
                if not retryable or attempt >= max_retries:
                    raise last_err from exc

                if classified.retry_after_s is not None:
                    delay = min(classified.retry_after_s, cfg.routing_policy.max_retry_after_s)
                else:
                    delay = cfg.routing_policy.retry_base_delay_s * (2 ** attempt)
                await self._sleep_fn(delay)

        assert last_err is not None
        raise last_err

    async def complete(
        self,
        req: GatewayCompletionRequest,
        *,
        on_token: Callable[[str], Awaitable[None]] | None = None,
    ) -> GatewayCompletionResult:
        correlation_id = req.correlation_id or uuid.uuid4().hex
        req = req.model_copy(update={"correlation_id": correlation_id})

        primary = self.registry.get_provider(req.provider_id)
        if primary is None:
            raise GatewayExecutionError(
                GatewayErrorCategory.INVALID_REQUEST,
                f"Unknown provider '{req.provider_id}'",
            )
        primary_model = (req.model or primary.default_model or (primary.models[0].id if primary.models else "")).strip()
        if not primary_model:
            raise GatewayExecutionError(
                GatewayErrorCategory.INVALID_REQUEST,
                f"No model specified or configured for provider '{primary.display_name}'",
            )

        candidates: list[tuple[GatewayProviderConfig, str]] = [(primary, primary_model)]
        for idx, fb_pid in enumerate(primary.routing_policy.fallback_provider_ids):
            fb_cfg = self.registry.get_provider(fb_pid)
            if fb_cfg is None or not fb_cfg.enabled:
                continue
            fb_model = (
                primary.routing_policy.fallback_models[idx]
                if idx < len(primary.routing_policy.fallback_models) and primary.routing_policy.fallback_models[idx]
                else (fb_cfg.default_model or (fb_cfg.models[0].id if fb_cfg.models else ""))
            )
            if fb_model:
                candidates.append((fb_cfg, fb_model))

        chain_trace: list[str] = []
        total_attempts = 0
        last_err: GatewayExecutionError | None = None

        for idx, (cfg, model_id) in enumerate(candidates):
            chain_trace.append(f"{cfg.id}:{model_id}")
            try:
                result, attempts = await self._invoke_single_provider(cfg, model_id, req, on_token)
                total_attempts += attempts
                result.fallback_used = idx > 0
                result.fallback_chain = chain_trace
                result.attempts = total_attempts
                return result
            except GatewayExecutionError as exc:
                total_attempts += exc.attempts
                last_err = exc
                # Non-retryable primary errors (auth / invalid request / policy / capability) fail fast on primary
                # unless the error was a rate limit / upstream outage / timeout allowing fallback to another provider.
                allow_fallback = exc.category in (
                    GatewayErrorCategory.RATE_LIMIT,
                    GatewayErrorCategory.UPSTREAM_UNAVAILABLE,
                    GatewayErrorCategory.TIMEOUT,
                )
                if idx == 0 and not allow_fallback:
                    raise

        assert last_err is not None
        raise last_err


def _extract_usage(usage_obj: Any) -> UsageTelemetry:
    if usage_obj is None:
        return UsageTelemetry()
    if isinstance(usage_obj, dict):
        p = usage_obj.get("prompt_tokens")
        c = usage_obj.get("completion_tokens")
        t = usage_obj.get("total_tokens")
    else:
        p = getattr(usage_obj, "prompt_tokens", None)
        c = getattr(usage_obj, "completion_tokens", None)
        t = getattr(usage_obj, "total_tokens", None)
    prompt_i = int(p) if isinstance(p, (int, float)) else None
    comp_i = int(c) if isinstance(c, (int, float)) else None
    total_i = int(t) if isinstance(t, (int, float)) else (
        (prompt_i + comp_i) if prompt_i is not None and comp_i is not None else None
    )
    return UsageTelemetry(prompt_tokens=prompt_i, completion_tokens=comp_i, total_tokens=total_i)


def _compute_honest_cost(
    response_like: Any,
    usage: UsageTelemetry,
    usage_obj: Any,
    model_entry: ModelEntry | None,
) -> tuple[float | None, CostSource]:
    # 1. Explicit upstream provider-reported dollar cost in usage object
    raw_cost = None
    if isinstance(usage_obj, dict):
        raw_cost = usage_obj.get("cost") or usage_obj.get("total_cost")
    elif usage_obj is not None:
        raw_cost = getattr(usage_obj, "cost", None) or getattr(usage_obj, "total_cost", None)
    if isinstance(raw_cost, (int, float)) and raw_cost >= 0:
        return round(float(raw_cost), 8), "provider_reported"

    # 2. Pricing estimate only if we have token counts AND explicit model rates or known litellm table rate
    if usage.prompt_tokens is not None and usage.completion_tokens is not None:
        if (
            model_entry is not None
            and model_entry.input_cost_per_mtok is not None
            and model_entry.output_cost_per_mtok is not None
        ):
            est = (
                usage.prompt_tokens * model_entry.input_cost_per_mtok
                + usage.completion_tokens * model_entry.output_cost_per_mtok
            ) / 1_000_000.0
            return round(est, 8), "pricing_table_estimate"
        try:
            computed = float(_get_litellm().completion_cost(completion_response=response_like))
            if computed > 0.0:
                return round(computed, 8), "pricing_table_estimate"
        except Exception:
            pass

    return None, "unknown"
