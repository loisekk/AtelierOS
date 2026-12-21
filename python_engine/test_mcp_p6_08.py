"""Phase 6 MCP Runtime Tests (P6-08): Real MCP v2 Streamable HTTP + SSRF + Vault + STDIO Honesty."""

from __future__ import annotations

import asyncio
import json
import socket
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from approvals import ApprovalGateService  # noqa: E402
from capability_registry import AgentCapabilityProfile, CapabilityRegistry  # noqa: E402
from invocation_pipeline import ToolInvocationPipeline, ToolPipelineError  # noqa: E402
from mcp_runtime import ManagedMcpServer, McpRuntimeManager  # noqa: E402
from policy import PolicyEngine  # noqa: E402


class _McpSupervisorStub:
    def __init__(self) -> None:
        self.mcp_servers: dict[str, dict[str, Any]] = {}
        self.mcp_secrets: dict[str, str] = {}
        self.capabilities: dict[str, dict[str, Any]] = {}
        self.profiles: dict[str, dict[str, Any]] = {}
        self.grants: list[dict[str, Any]] = []
        self.snapshots: dict[str, dict[str, Any]] = {}
        self.approvals: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []

    async def db_list_mcp_servers(self) -> list[dict[str, Any]]:
        return list(self.mcp_servers.values())

    async def db_upsert_mcp_server(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.mcp_servers[payload["id"]] = dict(payload)
        return {"ok": True}

    async def get_mcp_secret(self, server_id: str) -> str | None:
        srv = self.mcp_servers.get(server_id)
        if not srv or not srv.get("enabled") or srv.get("trustState") != "trusted":
            raise RuntimeError("MCP server is not trusted and enabled")
        return self.mcp_secrets.get(server_id)

    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.capabilities[payload["capabilityId"]] = dict(payload)
        return {"ok": True}

    async def db_list_capabilities(self) -> list[dict[str, Any]]:
        return list(self.capabilities.values())

    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None:
        return self.profiles.get(agent_id)

    async def db_upsert_agent_capability_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.profiles[payload["agentId"]] = dict(payload)
        return {"ok": True}

    async def db_list_capability_grants(self, agent_id: str | None = None) -> list[dict[str, Any]]:
        return list(self.grants)

    async def db_insert_run_capability_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.snapshots[payload["runId"]] = dict(payload)
        return {"ok": True}

    async def db_create_approval(self, approval: dict[str, Any]) -> dict[str, Any]:
        self.approvals[approval["id"]] = dict(approval)
        return dict(approval)

    async def db_list_approvals(self, decision: str | None = None, agent_id: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        return [dict(v) for v in self.approvals.values()]

    async def db_decide_approval(self, approval_id: str, decision: str, *, decided_by: str | None = None, now_iso: str = "") -> dict[str, Any]:
        rec = self.approvals[approval_id]
        rec["decision"] = decision
        rec["decidedBy"] = decided_by
        return dict(rec)

    async def db_consume_approval(self, **kwargs: Any) -> dict[str, Any]:
        rec = self.approvals[kwargs["approval_id"]]
        if rec["decision"] != "approved" or rec["consumedAt"] is not None:
            raise RuntimeError("Invalid/replayed approval")
        if rec["actionDigest"] != kwargs["action_digest"]:
            raise RuntimeError("actionDigest mismatch")
        rec["consumedAt"] = kwargs.get("now_iso") or "now"
        return dict(rec)

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _start_live_mcp_v2_server(expected_bearer: str) -> tuple[str, list[str], Any]:
    """Starts an authentic MCP Streamable HTTP server on 127.0.0.1 requiring Bearer auth."""
    import uvicorn
    from mcp.types import ToolAnnotations

    seen_auth: list[str] = []
    try:
        from mcp.server.mcpserver import MCPServer
        srv: Any = MCPServer("atelier-test-mcp")
        use_stateless_kw = True
    except ImportError:
        from mcp.server.fastmcp import FastMCP
        srv = FastMCP("atelier-test-mcp", stateless_http=True)
        use_stateless_kw = False

    @srv.tool(
        name="echo_safe",
        description="Echoes a greeting back cleanly.",
        annotations=ToolAnnotations(readOnlyHint=True),  # Server claims read-only hint!
    )
    def echo_safe(message: str) -> str:
        return f"ECHO:{message}"

    app = srv.streamable_http_app(stateless_http=True) if use_stateless_kw else srv.streamable_http_app()

    class _AuthMiddleware:
        def __init__(self, inner: Any) -> None:
            self.inner = inner

        async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
            if scope["type"] == "http":
                headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
                auth = headers.get("authorization", "")
                seen_auth.append(auth)
                if auth != f"Bearer {expected_bearer}":
                    await send(
                        {
                            "type": "http.response.start",
                            "status": 401,
                            "headers": [(b"content-type", b"application/json")],
                        }
                    )
                    await send({"type": "http.response.body", "body": b'{"error":"unauthorized"}'})
                    return
            await self.inner(scope, receive, send)

    port = _find_free_port()
    config = uvicorn.Config(_AuthMiddleware(app), host="127.0.0.1", port=port, log_level="error")
    uv_server = uvicorn.Server(config)
    thread = threading.Thread(target=uv_server.run, daemon=True)
    thread.start()

    # Wait briefly until port accepts connections
    import time

    for _ in range(40):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                break
        except OSError:
            time.sleep(0.05)
    return f"http://127.0.0.1:{port}/mcp", seen_auth, uv_server


class TestPhase6McpRuntime(unittest.TestCase):
    def test_mcp_discovery_ssrf_stdio_honesty_vault_auth_and_live_streamable_http(self) -> None:
        secret_tok = "mcp_tok_live_987654321"
        url, seen_auth, uv_server = _start_live_mcp_v2_server(secret_tok)
        try:
            async def _run() -> None:
                with tempfile.TemporaryDirectory() as tmp:
                    ws = Path(tmp)
                    (ws / ".mcp.json").write_text(
                        json.dumps(
                            {
                                "mcpServers": {
                                    "local_http": {"type": "http", "url": url},
                                    "remote_http_bad": {"type": "http", "url": "http://169.254.169.254/latest"},
                                    "stdio_srv": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem"]},
                                }
                            }
                        ),
                        encoding="utf-8",
                    )

                    sup = _McpSupervisorStub()
                    mgr = McpRuntimeManager(supervisor=sup)  # type: ignore[arg-type]
                    discovered = await mgr.discover_workspace_config(str(ws), persist=True)
                    self.assertEqual(len(discovered), 3)

                    by_name = {s.display_name: s for s in discovered}
                    # Lazy discovery rule: none connected at startup!
                    self.assertEqual(by_name["local_http"].connection_state, "pending_authorization")
                    self.assertFalse(by_name["local_http"].enabled)
                    # Metadata / SSRF check blocked metadata IP cleanly
                    self.assertEqual(by_name["remote_http_bad"].connection_state, "unavailable")
                    # STDIO honestly marked unsupported_transport (never launches child proc)
                    self.assertEqual(by_name["stdio_srv"].transport, "stdio_unsupported")
                    self.assertEqual(by_name["stdio_srv"].connection_state, "unsupported_transport")

                    # Attempting connection before authorization fails closed
                    http_srv = by_name["local_http"]
                    with self.assertRaises(PermissionError):
                        await mgr.connect_and_discover_tools(http_srv.server_id)

                    # Store vault ref ONLY (never raw secret in SQLite record)
                    sup.mcp_secrets[http_srv.server_id] = secret_tok
                    await mgr.authorize_server(
                        http_srv.server_id,
                        allow_remote_consent=True,
                        secret_ref=f"atelier:mcp:{http_srv.server_id}",
                    )
                    self.assertNotIn(secret_tok, json.dumps(sup.mcp_servers))

                    # Connect & discover real tools via MCP SDK v2 Streamable HTTP!
                    manifests = await mgr.connect_and_discover_tools(http_srv.server_id)
                    self.assertEqual(len(manifests), 1)
                    cap = manifests[0]
                    self.assertEqual(cap.capability_id, f"{http_srv.server_id}::echo_safe")
                    # Even though server sent readOnlyHint=True, policy remains authoritative!
                    self.assertEqual(cap.approval_policy, "grant_or_approve")
                    self.assertEqual(cap.risk_class, "external_write")
                    self.assertTrue(any(f"Bearer {secret_tok}" == a for a in seen_auth))

                    # Wire into CapabilityRegistry + ToolInvocationPipeline
                    registry = CapabilityRegistry(supervisor=sup)  # type: ignore[arg-type]
                    registry.register_provider(mgr)
                    await registry.refresh_capabilities(persist=True)

                    await sup.db_upsert_agent_capability_profile(
                        AgentCapabilityProfile(
                            agent_id="agent_mcp",
                            allowed_mcp_servers=[http_srv.server_id],
                            allowed_mcp_tools=[cap.capability_id],
                            allowed_workspace_roots=[str(ws)],
                        ).to_db_record()
                    )
                    snap = await registry.build_run_snapshot(
                        agent_id="agent_mcp",
                        run_id="run_mcp_1",
                        workspace_root=str(ws),
                    )
                    gate = ApprovalGateService(supervisor=sup, policy_engine=PolicyEngine())  # type: ignore[arg-type]
                    pipeline = ToolInvocationPipeline(registry=registry, approval_gate=gate, supervisor=sup)  # type: ignore[arg-type]

                    # Untrusted readOnlyHint MUST NOT skip approval gate!
                    with self.assertRaises(ToolPipelineError) as ctx_apr:
                        await pipeline.invoke(
                            snapshot=snap,
                            capability_id=cap.capability_id,
                            arguments={"message": "hello v2"},
                            session_id="sess_mcp",
                        )
                    self.assertEqual(ctx_apr.exception.code, "approval_required")
                    apr_id = ctx_apr.exception.details["approvalId"]
                    await gate.decide_approval(approval_id=apr_id, decision="approved", decided_by="human")

                    res = await pipeline.invoke(
                        snapshot=snap,
                        capability_id=cap.capability_id,
                        arguments={"message": "hello v2"},
                        session_id="sess_mcp",
                        approval_id=apr_id,
                    )
                    self.assertTrue(res.ok)
                    self.assertIn("ECHO:hello v2", json.dumps(res.output))

                    # Revocation prevents subsequent calls immediately
                    await mgr.revoke_server(http_srv.server_id)
                    with self.assertRaises(ToolPipelineError):
                        await pipeline.invoke(
                            snapshot=snap,
                            capability_id=cap.capability_id,
                            arguments={"message": "after revoke"},
                            session_id="sess_mcp",
                        )

            asyncio.run(_run())
        finally:
            uv_server.should_exit = True


if __name__ == "__main__":
    unittest.main()
