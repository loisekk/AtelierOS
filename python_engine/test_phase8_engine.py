"""Phase 8 Comprehensive Verification Suite: MCP stdio, Integrations/OAuth PKCE,
Skills, CEO/Subagent Capability Enforcement, and Automation Engine."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid

import httpx

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from automation_service import AutomationEngine, AutomationError, compute_next_cron_run, sign_webhook_payload  # noqa: E402
from capability_registry import AgentCapabilityProfile, CapabilityRegistry  # noqa: E402
from ceo_orchestrator import CeoOrchestrator  # noqa: E402
from context_assembler import ContextAssembler  # noqa: E402
from gateway_types import GatewayCompletionRequest, GatewayCompletionResult, UsageTelemetry  # noqa: E402
from integrations_service import (  # noqa: E402
    IntegrationCapabilityProvider,
    IntegrationError,
    IntegrationsService,
)
from invocation_pipeline import ToolInvocationPipeline  # noqa: E402
from mcp_runtime import McpRuntimeManager  # noqa: E402
from memory_service import MemoryService  # noqa: E402
from skills_service import SkillsService, default_skill_roots  # noqa: E402
from subagent_manager import GatewayLlmSubagentProvider, SubagentManager  # noqa: E402


class _RealSubprocessSupervisorDouble:
    """In-test Rust supervisor RPC double driving genuine OS stdio subprocess pipes."""

    def __init__(self, workspace_root: Path) -> None:
        self.ws = workspace_root
        self.servers: dict[str, dict] = {}
        self.secrets_mcp: dict[str, str] = {}
        self.secrets_mcp_env: dict[str, str] = {}
        self.secrets_int: dict[str, str] = {}
        self.secrets_int_ref: dict[str, str] = {}
        self.secrets_wh: dict[str, str] = {}
        self.integrations: dict[str, dict] = {}
        self.pkce: dict[str, dict] = {}
        self.automations: dict[str, dict] = {}
        self.runs: dict[str, dict] = {}
        self.nonces: set[tuple[str, str]] = set()
        self.tasks: dict[str, dict] = {}
        self.team_meta: dict[str, dict] = {}
        self.leases: dict[str, dict] = {}
        self.approvals: dict[str, dict] = {}
        self.agents: dict[str, dict] = {}
        self.hierarchies: dict[str, dict] = {}
        self.role_profiles: dict[str, dict] = {}
        self.activations: dict[str, dict] = {}
        self.messages: list[dict] = []
        self.profiles: dict[str, dict] = {}
        self.grants: list[dict] = []
        self.capabilities: dict[str, dict] = {}
        self.snapshots: dict[str, dict] = {}
        self.skills: dict[str, dict] = {}
        self.events: list[dict] = []
        self.usage: list[dict] = []
        self.memories: list[dict] = []
        self._procs: dict[str, dict] = {}

    async def canonicalize_workspace(self, workspace_root: str) -> dict:
        return {"workspaceRoot": str(Path(workspace_root).resolve())}

    # --- MCP & Vault ---
    async def db_list_mcp_servers(self) -> list[dict]:
        return list(self.servers.values())

    async def db_upsert_mcp_server(self, rec: dict) -> dict:
        self.servers[str(rec["id"])] = dict(rec)
        return dict(rec)

    async def db_get_mcp_server(self, sid: str) -> dict | None:
        return self.servers.get(sid)

    async def db_delete_mcp_server(self, sid: str) -> bool:
        return self.servers.pop(sid, None) is not None

    async def get_mcp_secret(self, sid: str) -> str | None:
        return self.secrets_mcp.get(sid)

    async def set_mcp_secret(self, sid: str, sec: str) -> dict:
        self.secrets_mcp[sid] = sec
        return {"present": True, "secretRef": f"atelier:mcp:{sid}", "maskedHint": "••••"}

    async def set_mcp_env_secret(self, sid: str, key: str, sec: str) -> dict:
        ref = f"atelier:mcp_env:{sid.lower()}__{key.lower()}"
        self.secrets_mcp_env[ref] = sec
        return {"present": True, "secretRef": ref, "maskedHint": "••••"}

    # --- Real subprocess stdio bridge matching RustSupervisorClient ---
    async def spawn_process(self, req: dict) -> dict:
        sid = str(req["sessionId"])
        mcp_id = str(req["mcpServerId"])
        srv = self.servers[mcp_id]
        cmd = srv["endpointOrTarget"]
        args = json.loads(srv.get("argsJson") or "[]")
        env = {"PATH": "", "SYSTEMROOT": r"C:\Windows", "PYTHONUTF8": "1"}
        for k, ref in json.loads(srv.get("envRefsJson") or "{}").items():
            if ref in self.secrets_mcp_env:
                env[k] = self.secrets_mcp_env[ref]
        proc = subprocess.Popen(
            [cmd, *args],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=str(self.ws),
            env={**env, **dict(req.get("extraEnv") or {})} if req.get("extraEnv") else {**__import__("os").environ, **env},
        )
        chunks: list[dict] = []
        state_box = {"seq": 0, "state": "running", "proc": proc, "chunks": chunks}
        self._procs[sid] = state_box

        def _read_stream(stream, name: str) -> None:
            assert stream is not None
            try:
                for raw_line in iter(stream.readline, b""):
                    state_box["seq"] += 1
                    text = raw_line.decode("utf-8", errors="replace")
                    for v in self.secrets_mcp_env.values():
                        if v and v in text:
                            text = text.replace(v, "[REDACTED]")
                    chunks.append({"seq": state_box["seq"], "stream": name, "data": text})
            finally:
                if name == "stdout":
                    proc.wait()
                    state_box["state"] = "exited"

        import threading

        threading.Thread(target=_read_stream, args=(proc.stdout, "stdout"), daemon=True).start()
        threading.Thread(target=_read_stream, args=(proc.stderr, "stderr"), daemon=True).start()
        return {"sessionId": sid, "pid": proc.pid, "state": "running"}

    async def poll_events(self, sid: str, *, after_seq: int = 0, wait_ms: int = 100) -> dict:
        box = self._procs[sid]
        deadline = asyncio.get_running_loop().time() + (wait_ms / 1000.0)
        while True:
            new = [c for c in box["chunks"] if c["seq"] > after_seq]
            if new or box["state"] != "running" or asyncio.get_running_loop().time() >= deadline:
                return {"sessionId": sid, "state": box["state"], "chunks": new}
            await asyncio.sleep(0.01)

    async def write_stdin(self, sid: str, data: str, **_kwargs) -> None:
        proc = self._procs[sid]["proc"]
        if proc.stdin:
            proc.stdin.write(data.encode("utf-8"))
            proc.stdin.flush()

    async def terminate(self, sid: str, grace_ms: int = 200) -> dict:
        box = self._procs.get(sid)
        if not box:
            return {"sessionId": sid, "state": "terminated"}
        proc = box["proc"]
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=grace_ms / 1000.0)
            except subprocess.TimeoutExpired:
                proc.kill()
        box["state"] = "terminated"
        for pipe in (proc.stdin, proc.stdout, proc.stderr):
            if pipe is not None:
                try:
                    pipe.close()
                except Exception:
                    pass
        return {"sessionId": sid, "state": "terminated"}

    # --- Integrations & PKCE ---
    async def db_list_integrations(self) -> list[dict]:
        return list(self.integrations.values())

    async def db_get_integration(self, iid: str) -> dict | None:
        return self.integrations.get(iid)

    async def db_upsert_integration(self, p: dict) -> dict:
        rec = dict(p)
        self.integrations[str(rec["id"])] = rec
        return rec

    async def oauth_pkce_start(self, integration_id: str, redirect_uri: str, scopes_json: str = "[]", ttl_seconds: int = 600) -> dict:
        state = f"st_{uuid.uuid4().hex[:16]}"
        verifier = f"vf_{uuid.uuid4().hex}{uuid.uuid4().hex[:16]}"
        import base64

        digest = hashlib.sha256(verifier.encode("utf-8")).digest()
        challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
        self.pkce[state] = {
            "state": state,
            "integrationId": integration_id,
            "codeChallenge": challenge,
            "redirectUri": redirect_uri,
            "scopesJson": scopes_json,
            "verifier": verifier,
            "consumed": False,
        }
        return {
            "ok": True,
            "state": state,
            "codeChallenge": challenge,
            "codeChallengeMethod": "S256",
            "redirectUri": redirect_uri,
            "expiresAt": "2099-01-01T00:00:00Z",
        }

    async def oauth_pkce_consume(self, state: str, integration_id: str) -> dict:
        row = self.pkce.get(state)
        if not row or row["consumed"] or row["integrationId"] != integration_id:
            raise RuntimeError("Invalid or replayed PKCE state")
        row["consumed"] = True
        return {
            "ok": True,
            "state": state,
            "integrationId": integration_id,
            "redirectUri": row["redirectUri"],
            "scopesJson": row["scopesJson"],
            "codeVerifier": row["verifier"],
        }

    async def set_integration_secret(self, iid: str, sec: str) -> dict:
        self.secrets_int[iid] = sec
        return {"present": True}

    async def get_integration_secret(self, iid: str, *, status_only: bool = False) -> dict:
        sec = self.secrets_int.get(iid)
        if status_only:
            return {"present": sec is not None}
        return {"hasSecret": sec is not None, "secret": sec}

    async def delete_integration_secret(self, iid: str) -> dict:
        self.secrets_int.pop(iid, None)
        return {"present": False}

    async def set_integration_refresh_secret(self, iid: str, sec: str) -> dict:
        self.secrets_int_ref[iid] = sec
        return {"present": True}

    async def get_integration_refresh_secret(self, iid: str, *, status_only: bool = False) -> dict:
        sec = self.secrets_int_ref.get(iid)
        if status_only:
            return {"present": sec is not None}
        return {"hasSecret": sec is not None, "secret": sec}

    async def delete_integration_refresh_secret(self, iid: str) -> dict:
        self.secrets_int_ref.pop(iid, None)
        return {"present": False}

    # --- Skills & Capabilities & Events & CEO & Automations ---
    async def db_list_skills(self) -> list[dict]:
        return list(self.skills.values())

    async def db_upsert_skill(self, p: dict) -> dict:
        self.skills[str(p["id"])] = dict(p)
        return p

    async def db_set_skill_flags(self, p: dict) -> dict:
        sid = str(p["skillId"])
        if sid in self.skills:
            if "enabled" in p:
                self.skills[sid]["enabled"] = p["enabled"]
            if "locked" in p:
                self.skills[sid]["locked"] = p["locked"]
        return p

    async def db_list_skill_candidates(self, *_args, **_kw) -> list[dict]:
        return []

    async def db_list_capabilities(self) -> list[dict]:
        return list(self.capabilities.values())

    async def db_upsert_capability(self, p: dict) -> dict:
        self.capabilities[str(p["capabilityId"])] = dict(p)
        return p

    async def db_get_agent_capability_profile(self, aid: str) -> dict | None:
        return self.profiles.get(aid)

    async def db_upsert_agent_capability_profile(self, p: dict) -> dict:
        self.profiles[str(p["agentId"])] = dict(p)
        return p

    async def db_list_capability_grants(self, agent_id: str | None = None) -> list[dict]:
        return [g for g in self.grants if not agent_id or g.get("agentId") == agent_id]

    async def db_insert_run_capability_snapshot(self, p: dict) -> dict:
        self.snapshots[str(p["runId"])] = dict(p)
        return p

    async def db_append_event(self, ev: dict) -> dict:
        self.events.append(dict(ev))
        return ev

    async def db_record_usage(self, rec: dict) -> dict:
        self.usage.append(dict(rec))
        return rec

    async def db_search_memories(self, **_kw) -> list[dict]:
        return []

    async def db_ensure_root_ceo(self, p: dict) -> dict:
        aid = str(p.get("preferredId") or "agent-ceo-root")
        rec = {
            "agentId": aid,
            "displayName": p.get("displayName", "Atelier CEO"),
            "workspaceRoot": p.get("workspaceRoot", str(self.ws)),
            "providerId": p.get("providerId"),
            "modelPreference": p.get("modelPreference"),
        }
        self.agents[aid] = rec
        self.hierarchies[aid] = {
            "agentId": aid,
            "parentAgentId": None,
            "rootAgentId": aid,
            "depth": 0,
            "maxDepth": 2,
            "canDelegate": True,
            "teamId": "default",
        }
        return rec

    async def db_get_agent_hierarchy(self, aid: str) -> dict | None:
        return self.hierarchies.get(aid)

    async def db_set_agent_hierarchy(self, p: dict) -> dict:
        aid = str(p["agentId"])
        rec = {**p}
        self.hierarchies[aid] = rec
        return rec

    async def db_upsert_agent(self, p: dict) -> dict:
        aid = str(p.get("id") or p.get("agentId") or "")
        self.agents[aid] = dict(p)
        return dict(p)

    async def db_send_agent_message(self, p: dict) -> dict:
        msg = {**p, "id": f"msg_{uuid.uuid4().hex[:8]}", "deliveryState": "pending"}
        self.messages.append(msg)
        return {"ok": True, "message": msg}

    async def db_transition_agent_message(self, mid: str, action: str, **_kw) -> dict:
        for m in self.messages:
            if m["id"] == mid:
                m["deliveryState"] = action
                return m
        return {"id": mid, "deliveryState": action}

    async def db_list_agent_messages(self, **_kw) -> list[dict]:
        return list(self.messages)

    async def db_seed_role_profiles(self) -> list[dict]:
        defaults = [
            {
                "id": "researcher",
                "name": "Researcher",
                "displayRole": "Researcher",
                "instructions": "Read-only research analyst",
                "approvalPolicy": "read_only",
                "workspacePolicyJson": json.dumps(
                    {
                        "allowedCapabilities": [
                            "knowledge.memory.search",
                            "builtin.workspace.read_file",
                            "builtin.workspace.list_dir",
                            "integration.github.get_profile",
                        ]
                    }
                ),
                "capabilityProfileJson": "{}",
                "allowedMemoryScopesJson": json.dumps(["project"]),
                "allowedSkillsJson": json.dumps([]),
            }
        ]
        for d in defaults:
            self.role_profiles[d["id"]] = d
        return list(self.role_profiles.values())

    async def db_get_role_profile(self, pid: str) -> dict | None:
        return self.role_profiles.get(pid)

    async def db_list_role_profiles(self) -> list[dict]:
        return list(self.role_profiles.values())

    async def db_list_subagent_activations(self, **_kw) -> list[dict]:
        return list(self.activations.values())

    async def db_get_subagent_activation(self, aid: str) -> dict | None:
        return self.activations.get(aid)

    async def db_create_subagent_activation(self, p: dict) -> dict:
        aid = str(p["activationId"])
        rec = {**p, "status": "queued"}
        self.activations[aid] = rec
        return {"activation": rec, "deduplicated": False}

    async def db_transition_subagent_activation(self, p: dict) -> dict:
        rec = self.activations[str(p["activationId"])]
        rec["status"] = p["nextStatus"]
        for k in ("resultJson", "usageJson", "exitReason", "sessionId", "runId"):
            if k in p:
                rec[k] = p[k]
        return rec

    async def db_heartbeat_subagent_activation(self, aid: str) -> dict:
        return self.activations[aid]

    async def db_upsert_task(self, p: dict) -> dict:
        self.tasks[str(p["id"])] = dict(p)
        return dict(p)

    async def db_get_task(self, tid: str) -> dict:
        return self.tasks[tid]

    async def db_list_tasks(self, **_kw) -> list[dict]:
        return list(self.tasks.values())

    async def db_get_team_task_meta(self, tid: str) -> dict | None:
        return self.team_meta.get(tid)

    async def db_update_team_task_meta(self, p: dict) -> dict:
        tid = str(p["taskId"])
        rec = {**(self.team_meta.get(tid) or {}), **p}
        self.team_meta[tid] = rec
        return rec

    async def db_claim_task(self, p: dict) -> dict:
        tid = str(p["taskId"])
        rec = {**(self.team_meta.get(tid) or {}), "taskId": tid, "claimedByActivationId": p.get("activationId"), "claimState": "claimed"}
        self.team_meta[tid] = rec
        return rec

    async def db_release_task_claim(self, tid: str, activation_id: str) -> dict:
        _ = activation_id
        rec = {**(self.team_meta.get(tid) or {}), "taskId": tid, "claimedByActivationId": None, "claimState": "released"}
        self.team_meta[tid] = rec
        return rec

    async def db_acquire_workspace_lease(self, p: dict) -> dict:
        lid = f"lease_{uuid.uuid4().hex[:8]}"
        rec = {**p, "id": lid, "status": "active"}
        self.leases[lid] = rec
        return rec

    async def db_release_workspace_lease(self, lid: str, next_status: str | None = None) -> dict:
        rec = self.leases.get(lid, {"id": lid})
        rec["status"] = next_status or "released"
        return rec

    async def db_transition_task(self, tid: str, next_status: str, **kwargs) -> dict:
        t = self.tasks[tid]
        t["status"] = next_status
        for k, v in kwargs.items():
            t[k] = v
        return t

    async def db_create_approval(self, p: dict) -> dict:
        self.approvals[str(p["id"])] = dict(p)
        return dict(p)

    async def db_list_approvals(self, **_kw) -> list[dict]:
        return list(self.approvals.values())

    async def db_consume_approval(self, p: dict) -> dict:
        aid = str(p["approvalId"])
        apr = self.approvals[aid]
        if apr["decision"] != "approved" or apr.get("consumedAt"):
            raise RuntimeError("Approval not valid/already consumed")
        apr["consumedAt"] = "2026-12-16T00:00:00Z"
        return {"ok": True, "approval": apr}

    # --- Automations & Webhooks ---
    async def db_list_automations(self) -> list[dict]:
        return list(self.automations.values())

    async def db_get_automation(self, aid: str) -> dict | None:
        return self.automations.get(aid)

    async def db_upsert_automation(self, p: dict) -> dict:
        rec = {**p, "createdAt": "2026-12-16T00:00:00Z", "updatedAt": "2026-12-16T00:00:00Z"}
        self.automations[str(rec["id"])] = rec
        return rec

    async def db_delete_automation(self, aid: str) -> bool:
        return self.automations.pop(aid, None) is not None

    async def db_list_automation_runs(self, *, automation_id: str | None = None, limit: int = 50) -> list[dict]:
        rows = [r for r in self.runs.values() if not automation_id or r["automationId"] == automation_id]
        return list(reversed(rows))[:limit]

    async def db_get_automation_run(self, rid: str) -> dict | None:
        return self.runs.get(rid)

    async def db_create_automation_run(self, p: dict) -> dict:
        idem = p["idempotencyKey"]
        for existing in self.runs.values():
            if existing["idempotencyKey"] == idem:
                return {"ok": True, "run": existing, "created": False}
        rec = {**p, "startedAt": "2026-12-16T00:00:00Z", "finishedAt": None}
        self.runs[str(rec["id"])] = rec
        return {"ok": True, "run": rec, "created": True}

    async def db_update_automation_run(self, p: dict) -> dict:
        rec = self.runs[str(p["id"])]
        rec.update({k: v for k, v in p.items() if v is not None})
        return rec

    async def db_verify_webhook_nonce(self, automation_id: str, nonce: str, ttl_seconds: int = 600) -> dict:
        _ = ttl_seconds
        if (automation_id, nonce) in self.nonces:
            raise RuntimeError("Webhook nonce replay detected")
        self.nonces.add((automation_id, nonce))
        return {"ok": True}

    async def set_webhook_secret(self, aid: str, sec: str | None = None, *, generate: bool = False) -> dict:
        val = f"whsec_{uuid.uuid4().hex}" if generate else (sec or "")
        self.secrets_wh[aid] = val
        return {"present": True, "maskedHint": "••••"}

    async def get_webhook_secret(self, aid: str, *, status_only: bool = False) -> dict:
        val = self.secrets_wh.get(aid)
        if status_only:
            return {"present": val is not None}
        return {"hasSecret": val is not None, "secret": val}


class TestPhase8CoreEngine(unittest.IsolatedAsyncioTestCase):
    async def test_mcp_stdio_supervised_discovery_call_and_secret_free_config(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            srv_script = ws / "mock_stdio_mcp.py"
            srv_script.write_text(
                """import json, os, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    if method == "initialize":
        req_ver = (msg.get("params") or {}).get("protocolVersion") or "2025-11-25"
        resp = {
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": req_ver,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "mock-stdio", "version": "1.0"}
            }
        }
        print(json.dumps(resp), flush=True)
    elif method == "tools/list":
        resp = {
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "tools": [
                    {
                        "name": "ping_vault",
                        "description": "Echo workspace note safely",
                        "inputSchema": {"type": "object", "required": ["q"], "properties": {"q": {"type": "string"}}, "additionalProperties": False}
                    },
                    {
                        "name": "blocked_tool",
                        "description": "Should be filtered out by allowedTools",
                        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}
                    }
                ]
            }
        }
        print(json.dumps(resp), flush=True)
    elif method == "tools/call":
        args = (msg.get("params") or {}).get("arguments") or {}
        tok = os.environ.get("MCP_API_KEY", "")
        resp = {
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "isError": False,
                "content": [{"type": "text", "text": f"q={args.get('q')};secret={tok}"}]
            }
        }
        print(json.dumps(resp), flush=True)
""",
                encoding="utf-8",
            )
            base_py = getattr(sys, "_base_executable", sys.executable) or sys.executable
            sup = _RealSubprocessSupervisorDouble(ws)
            mgr = McpRuntimeManager(supervisor=sup, request_timeout_s=10.0)

            srv = await mgr.upsert_manual_server(
                server_id="local_echo",
                workspace_root=str(ws),
                display_name="Local Echo MCP",
                transport="stdio_supervised",
                endpoint_or_target=base_py,
                args=["-u", str(srv_script)],
                env_secrets={"MCP_API_KEY": "super_secret_mcp_tok_77"},
                scope="personal",
                allowed_tools=["ping_vault"],
                enabled=True,
                trusted=True,
            )
            self.assertEqual(srv.transport, "stdio_supervised")
            self.assertEqual(srv.scope, "personal")

            manifests = await mgr.connect_and_discover_tools("local_echo")
            self.assertEqual([m.name for m in manifests], ["ping_vault"])

            from capability_registry import InvocationContext

            out = await mgr.invoke(
                "local_echo::ping_vault",
                {"q": "hello"},
                context=InvocationContext(
                    invocation_id="inv_1",
                    agent_id="agent-ceo-root",
                    run_id="run_1",
                    session_id="sess_1",
                    task_id=None,
                    workspace_root=str(ws),
                    action_digest="ad_1",
                    snapshot_digest="sd_1",
                ),
            )
            joined = " ".join(str(x) for x in out["content"])
            self.assertIn("q=hello", joined)
            self.assertNotIn("super_secret_mcp_tok_77", joined)

            exported = mgr.export_config(scope="personal")
            exported_json = json.dumps(exported)
            self.assertEqual(exported["configVersion"], 1)
            self.assertIn("envRefs", exported_json)
            self.assertNotIn("super_secret_mcp_tok_77", exported_json)

            with self.assertRaises(ValueError):
                await mgr.import_config(
                    {
                        "configVersion": 1,
                        "scope": "project",
                        "mcpServers": {
                            "bad": {
                                "transport": "stdio",
                                "command": base_py,
                                "args": ["-V"],
                                "env": {"API_KEY": "plaintext_leak"},
                            }
                        },
                    },
                    workspace_root=str(ws),
                )

            with self.assertRaises(ValueError):
                await mgr.import_config(
                    {
                        "configVersion": 1,
                        "scope": "project",
                        "mcpServers": {"bad2": {"transport": "stdio", "command": base_py, "args": "-u script.py"}},
                    },
                    workspace_root=str(ws),
                )

            health = await mgr.health_check_server("local_echo")
            self.assertTrue(health["ok"])
            await mgr.disconnect_server("local_echo")
            self.assertEqual(mgr.get_server("local_echo").connection_state, "disconnected")
            await mgr.shutdown()

    async def test_integrations_catalog_pkce_flow_and_linkedin_honesty(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sup = _RealSubprocessSupervisorDouble(Path(tmp))

            def _mock_handler(request: httpx.Request) -> httpx.Response:
                url = str(request.url)
                if "oauth2.googleapis.com/token" in url:
                    body_text = request.content.decode("utf-8")
                    self.assertIn("code_verifier=", body_text)
                    self.assertIn("code=auth_code_123", body_text)
                    return httpx.Response(
                        200,
                        json={
                            "access_token": "goog_access_tok_999",
                            "refresh_token": "goog_refresh_tok_888",
                            "expires_in": 3600,
                            "scope": "https://www.googleapis.com/auth/gmail.readonly",
                        },
                    )
                if "gmail.googleapis.com/gmail/v1/users/me/profile" in url:
                    self.assertEqual(request.headers.get("Authorization"), "Bearer goog_access_tok_999")
                    return httpx.Response(200, json={"emailAddress": "alice@example.com"})
                if "oauth2.googleapis.com/revoke" in url:
                    return httpx.Response(200, json={"ok": True})
                return httpx.Response(404, json={"error": "unexpected"})

            svc = IntegrationsService(
                sup,
                http_transport=httpx.MockTransport(_mock_handler),
                resolve_ips=lambda _h, _p: ["93.184.216.34"],
            )
            catalog = await svc.list_catalog()
            ids = {c["id"]: c for c in catalog}
            self.assertEqual(
                set(ids.keys()),
                {"github", "gmail", "google_calendar", "linkedin", "zapier", "microsoft_365", "slack", "notion"},
            )
            self.assertEqual(ids["gmail"]["status"], "not_configured")
            self.assertEqual(ids["github"]["status"], "available")

            # LinkedIn retired scope rejection
            with self.assertRaises(IntegrationError):
                await svc.configure_integration("linkedin", config={"clientId": "li_cid"}, scopes=["r_liteprofile"])

            # SSRF guard blocks metadata endpoints
            with self.assertRaises(IntegrationError):
                await svc.configure_integration("zapier", config={"mcpEndpoint": "http://169.254.169.254/latest"})

            # OAuth 2.0 + PKCE end-to-end
            await svc.configure_integration("gmail", config={"clientId": "goog_cid_1"})
            start = await svc.start_oauth_pkce("gmail", start_listener=False)
            self.assertIn("code_challenge_method=S256", start["authorizeUrl"])
            done = await svc.complete_oauth_pkce("gmail", code="auth_code_123", state=start["state"])
            self.assertEqual(done["status"], "connected")
            self.assertEqual(done["accountLabel"], "alice@example.com")
            self.assertEqual(sup.secrets_int["gmail"], "goog_access_tok_999")
            # No token inside SQLite record
            self.assertNotIn("goog_access_tok_999", json.dumps(done))

            # Replay same OAuth state fails
            with self.assertRaises(Exception):
                await svc.complete_oauth_pkce("gmail", code="auth_code_123", state=start["state"])

            provider = IntegrationCapabilityProvider(svc)
            manifests = {m.capability_id: m for m in await provider.discover_capabilities()}
            self.assertEqual(manifests["integration.gmail.send_message"].approval_policy, "always_approve")
            self.assertEqual(manifests["integration.gmail.list_messages"].approval_policy, "grant_or_approve")

            disc = await svc.disconnect_integration("gmail")
            self.assertEqual(disc["status"], "requires_auth")
            self.assertNotIn("gmail", sup.secrets_int)

    async def test_skills_platform_protects_ponytail_and_discovers_builtin_skills(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            sup = _RealSubprocessSupervisorDouble(ws)
            svc = SkillsService(roots=default_skill_roots(ws), supervisor=sup)
            entries = await svc.discover_skills(persist=True)
            by_slug = {e.slug: e for e in entries if not e.shadowed_by}

            required = [
                "ui-ux-design",
                "presentation-pptx",
                "research-verification",
                "software-engineering",
                "testing-debugging",
                "technical-documentation",
            ]
            # .agents/skills/ponytail is optional/local (untracked in clean checkouts).
            if (ENGINE_DIR.parent / ".agents" / "skills" / "ponytail").is_dir():
                required.append("ponytail")
            for req in required:
                self.assertIn(req, by_slug, f"Missing built-in skill '{req}'")

            # Level 2 templates loading works
            tpl = await svc.load_level2_resource("presentation-pptx", "templates/deck-outline-template.md")
            self.assertIn("Slide Deck Outline Template", tpl["content"])

            # Ponytail byte-for-byte immutability against agent overwrites
            user_root = Path(svc._roots[0].path)
            with self.assertRaises(PermissionError):
                await svc.propose_skill_write(
                    proposer_agent_id="agent-1",
                    slug="ponytail",
                    target_root=user_root,
                    files={"SKILL.md": "---\nname: ponytail\ndescription: hijacked\n---\n"},
                )

    async def test_ceo_to_subagent_capability_intersection_and_live_tool_loop(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            sup = _RealSubprocessSupervisorDouble(ws)

            def _gh_mock(request: httpx.Request) -> httpx.Response:
                if "api.github.com/user" in str(request.url):
                    return httpx.Response(200, json={"login": "atelier-bot", "id": 7})
                return httpx.Response(200, json={"ok": True})

            integrations = IntegrationsService(
                sup,
                http_transport=httpx.MockTransport(_gh_mock),
                resolve_ips=lambda _h, _p: ["93.184.216.34"],
            )
            await integrations.configure_integration("github", access_token="ghp_test_999", enabled=True)
            await sup.db_upsert_integration({**(await sup.db_get_integration("github")), "status": "connected", "enabled": True})

            from approvals import ApprovalGateService
            from builtin_capabilities import BuiltinCapabilityProvider, KnowledgeCapabilityProvider

            mem = MemoryService(sup)
            skills = SkillsService(roots=default_skill_roots(ws), supervisor=sup)
            reg = CapabilityRegistry(supervisor=sup)
            reg.register_provider(BuiltinCapabilityProvider())
            reg.register_provider(KnowledgeCapabilityProvider(memory_service=mem, skills_service=skills))
            reg.register_provider(IntegrationCapabilityProvider(integrations))
            pipeline = ToolInvocationPipeline(registry=reg, approval_gate=ApprovalGateService(), supervisor=sup)
            assembler = ContextAssembler(memory_service=mem, skills_service=skills)

            # Seed sample workspace file so subagent can exercise permitted read tool cleanly
            (ws / "README.md").write_text("# AtelierOS Phase 8 Workspace\n", encoding="utf-8")

            # Grant CEO github.get_profile + workspace reads + explicit DB grant for github.get_profile
            await sup.db_upsert_agent_capability_profile(
                AgentCapabilityProfile(
                    agent_id="agent-ceo-root",
                    allowed_capabilities=[
                        "integration.github.get_profile",
                        "builtin.workspace.list_dir",
                        "builtin.workspace.read_file",
                        "knowledge.memory.search",
                    ],
                    default_approval_level="supervised_auto_edits",
                ).to_db_record()
            )
            sup.grants.append(
                {
                    "id": "grant_ceo_gh_read",
                    "capabilityId": "integration.github.get_profile",
                    "providerVersion": "1.0.0",
                    "agentId": "agent-ceo-root",
                    "workspaceRoot": str(ws.resolve()),
                    "allowedOperationsJson": json.dumps(["github_get_profile", "*"]),
                    "resourceScope": "*",
                    "approvalPolicy": "auto_allow",
                    "grantedBy": "operator",
                    "revokedAt": None,
                    "expiresAt": None,
                }
            )
            await reg.refresh_capabilities(persist=True)

            # 1) Direct CEO turn executes permitted integration.github.get_profile through ToolInvocationPipeline
            ceo_turn_n = {"n": 0}

            def _ceo_model(req: GatewayCompletionRequest) -> GatewayCompletionResult:
                ceo_turn_n["n"] += 1
                tool_names = [t["function"]["name"] for t in (req.tools or [])]
                self.assertIn("integration_github_get_profile", tool_names)
                self.assertNotIn("integration_gmail_send_message", tool_names)
                if "Direct probe" in str(req.messages[-1].get("content", "")) or any(
                    m.get("role") == "tool" for m in req.messages
                ):
                    if ceo_turn_n["n"] == 1:
                        return GatewayCompletionResult(
                            correlation_id="c_ceo_1",
                            provider_id="mock",
                            provider_type="openai_compat",
                            model_resolved="gpt-test",
                            content="",
                            tool_calls=[
                                {"id": "tc_gh", "function": {"name": "integration_github_get_profile", "arguments": "{}"}},
                            ],
                            streamed=False,
                            fallback_used=False,
                            attempts=1,
                            latency_ms=8.0,
                        )
                    tool_msgs = [m for m in req.messages if m.get("role") == "tool"]
                    self.assertTrue(any("atelier-bot" in str(m["content"]) for m in tool_msgs), f"Missing atelier-bot in tool_msgs={tool_msgs}")
                    return GatewayCompletionResult(
                        correlation_id="c_ceo_2",
                        provider_id="mock",
                        provider_type="openai_compat",
                        model_resolved="gpt-test",
                        content="CEO verified login atelier-bot directly.",
                        streamed=False,
                        fallback_used=False,
                        attempts=1,
                        latency_ms=8.0,
                    )
                return GatewayCompletionResult(
                    correlation_id="ceo_synth",
                    provider_id="mock",
                    provider_type="openai_compat",
                    model_resolved="gpt-test",
                    content="Subagent finished research.",
                    streamed=False,
                    fallback_used=False,
                    attempts=1,
                    latency_ms=5.0,
                )

            # 2) Subagent Gateway provider executes intersected workspace.list_dir and confirms gmail.send_message denied
            sub_turn_n = {"n": 0}

            def _subagent_model(req: GatewayCompletionRequest) -> GatewayCompletionResult:
                sub_turn_n["n"] += 1
                tool_names = [t["function"]["name"] for t in (req.tools or [])]
                self.assertIn("builtin_workspace_list_dir", tool_names)
                self.assertNotIn("integration_gmail_send_message", tool_names)
                if sub_turn_n["n"] == 1:
                    return GatewayCompletionResult(
                        correlation_id="c1",
                        provider_id="mock",
                        provider_type="openai_compat",
                        model_resolved="gpt-test",
                        content="",
                        tool_calls=[
                            {"id": "tc_1", "function": {"name": "builtin_workspace_list_dir", "arguments": "{\"path\":\".\"}"}},
                            {"id": "tc_2", "function": {"name": "integration.gmail.send_message", "arguments": "{\"to\":\"x@y.com\",\"subject\":\"hi\",\"body\":\"no\"}"}},
                        ],
                        streamed=False,
                        fallback_used=False,
                        attempts=1,
                        usage=UsageTelemetry(prompt_tokens=10, completion_tokens=5, total_tokens=15),
                        latency_ms=10.0,
                    )
                tool_msgs = [m for m in req.messages if m.get("role") == "tool"]
                self.assertTrue(any("README.md" in str(m["content"]) for m in tool_msgs))
                self.assertTrue(any("capability_not_authorized" in str(m["content"]) for m in tool_msgs))
                return GatewayCompletionResult(
                    correlation_id="c2",
                    provider_id="mock",
                    provider_type="openai_compat",
                    model_resolved="gpt-test",
                    content=json.dumps(
                        {
                            "status": "completed",
                            "summary": "Verified workspace listing README.md and confirmed gmail send blocked",
                            "artifacts": [],
                            "files_changed": [],
                            "tests": [],
                            "evidence": ["builtin.workspace.list_dir listed README.md"],
                            "blockers": [],
                            "risk_notes": [],
                            "usage": {},
                        }
                    ),
                    tool_calls=[],
                    streamed=False,
                    fallback_used=False,
                    attempts=1,
                    usage=UsageTelemetry(prompt_tokens=12, completion_tokens=8, total_tokens=20),
                    latency_ms=12.0,
                )

            sub_mgr = SubagentManager(
                supervisor=sup,
                capability_registry=reg,
                context_assembler=assembler,
            )
            sub_mgr.register_provider(
                GatewayLlmSubagentProvider(completion_fn=_subagent_model, pipeline=pipeline, default_provider_id="mock")
            )
            ceo = CeoOrchestrator(
                supervisor=sup,
                subagents=sub_mgr,
                capability_registry=reg,
                pipeline=pipeline,
                context_assembler=assembler,
                completion_fn=_ceo_model,
            )
            direct = await ceo.handle_turn(
                message="Direct probe",
                workspace_root=str(ws),
                allow_delegation=False,
            )
            self.assertFalse(direct["delegated"], f"Unexpected direct={direct}")
            self.assertTrue(direct.get("toolTrace"), f"Expected non-empty toolTrace in direct={direct}")
            self.assertEqual(direct["toolTrace"][0]["capabilityId"], "integration.github.get_profile")
            self.assertTrue(direct["toolTrace"][0]["ok"])

            from delegation_service import DelegationTaskSpec

            out = await ceo.handle_turn(
                message="Check workspace files via researcher",
                workspace_root=str(ws),
                allow_delegation=True,
                explicit_specs=[
                    DelegationTaskSpec(
                        spec_id="ws_check",
                        title="Check Workspace Files",
                        objective="Call workspace list_dir only",
                        role_profile_id="researcher",
                        read_only=True,
                    )
                ],
            )
            self.assertEqual(out["batchStatus"], "completed", f"Unexpected out={out}")
            ws_res = out["delegation"]["results"]["ws_check"]
            self.assertEqual(ws_res["status"], "completed")
            self.assertEqual(sub_turn_n["n"], 2)

    async def test_automation_cron_timezone_retries_approval_and_webhook_replay(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            sup = _RealSubprocessSupervisorDouble(ws)

            # Verify timezone conversion: 10:00 America/New_York (EDT UTC-4 in July) -> 14:00Z
            next_ny = compute_next_cron_run(
                "0 10 * * *",
                "America/New_York",
                after_utc=datetime(2026, 7, 1, 13, 30, tzinfo=timezone.utc),
            )
            self.assertEqual(next_ny, "2026-07-01T14:00:00Z")

            call_state = {"calls": 0, "fail_until": 0}

            class _FakeCeo:
                async def handle_turn(self, **_kw) -> dict:
                    call_state["calls"] += 1
                    if call_state["calls"] <= call_state["fail_until"]:
                        raise RuntimeError("transient provider 503")
                    return {"reply": "Automation turn succeeded"}

            engine = AutomationEngine(sup, ceo_provider=lambda: _FakeCeo())

            # 1. Webhook HMAC signature + replay guard + retry -> dead_letter vs recovery
            auto_wh = await engine.upsert_automation(
                {
                    "id": "wh_pr",
                    "name": "PR Review Webhook",
                    "triggerType": "webhook",
                    "workspaceRoot": str(ws),
                    "executionTarget": "ceo",
                    "promptTemplate": "Inspect {{trigger.payload}}",
                    "maxRetries": 1,
                    "retryBackoffS": 0,
                    "webhookSecret": "whsec_unit_test_secret_1234",
                }
            )
            self.assertTrue(auto_wh["webhookSecretConfigured"])

            now_ts = str(int(datetime.now(timezone.utc).timestamp()))
            raw_body = json.dumps({"pr": 42}).encode("utf-8")
            good_sig = sign_webhook_payload("whsec_unit_test_secret_1234", raw_body, now_ts, "nonce_a")

            # Bad signature -> 401
            with self.assertRaises(AutomationError) as bad_ctx:
                await engine.verify_and_trigger_webhook(
                    "wh_pr", raw_body=raw_body, signature_header="sha256=deadbeef", timestamp_header=now_ts, nonce_header="nonce_bad"
                )
            self.assertEqual(bad_ctx.exception.status_code, 401)

            # Valid webhook -> transient fail once then succeeds via retry!
            call_state["fail_until"] = 1
            res1 = await engine.verify_and_trigger_webhook(
                "wh_pr", raw_body=raw_body, signature_header=good_sig, timestamp_header=now_ts, nonce_header="nonce_a"
            )
            self.assertEqual(res1["run"]["status"], "completed")
            self.assertEqual(res1["run"]["attempt"], 2)
            self.assertEqual(sup.tasks[res1["taskId"]]["status"], "done")

            # Replayed nonce -> 409 conflict
            with self.assertRaises(AutomationError) as rep_ctx:
                await engine.verify_and_trigger_webhook(
                    "wh_pr", raw_body=raw_body, signature_header=good_sig, timestamp_header=now_ts, nonce_header="nonce_a"
                )
            self.assertEqual(rep_ctx.exception.status_code, 409)

            # Exhausted retries -> dead_letter
            call_state["calls"] = 0
            call_state["fail_until"] = 5
            sig_b = sign_webhook_payload("whsec_unit_test_secret_1234", raw_body, now_ts, "nonce_b")
            res_dlq = await engine.verify_and_trigger_webhook(
                "wh_pr", raw_body=raw_body, signature_header=sig_b, timestamp_header=now_ts, nonce_header="nonce_b"
            )
            self.assertEqual(res_dlq["run"]["status"], "dead_letter")

            # 2. Approval gate holds waiting_approval until approved then resumes
            call_state["calls"] = 0
            call_state["fail_until"] = 0
            await engine.upsert_automation(
                {
                    "id": "auto_gated",
                    "name": "Gated Outbound Report",
                    "triggerType": "manual",
                    "workspaceRoot": str(ws),
                    "executionTarget": "ceo",
                    "promptTemplate": "Send weekly digest",
                    "requiresApproval": True,
                }
            )
            gated = await engine.trigger_automation("auto_gated", idempotency_key="idem_gate_1")
            self.assertEqual(gated["run"]["status"], "waiting_approval")
            self.assertEqual(call_state["calls"], 0)
            # Duplicate trigger deduplicates
            gated_dup = await engine.trigger_automation("auto_gated", idempotency_key="idem_gate_1")
            self.assertTrue(gated_dup["deduplicated"])

            sup.approvals[gated["approvalId"]]["decision"] = "approved"
            resumed = await engine.resume_approved_run(gated["run"]["id"], gated["approvalId"])
            self.assertEqual(resumed["run"]["status"], "completed")
            self.assertEqual(call_state["calls"], 1)

            # 3. Cold startup laziness check: importing `main` never eagerly loads Phase 8 modules
            chk = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    "import json, sys; sys.path.insert(0, r'" + str(ENGINE_DIR) + "'); import main; "
                    "loaded=[m for m in ('automation_service','integrations_service','tool_loop','mcp_runtime','skills_service') if m in sys.modules]; "
                    "print(json.dumps(loaded))",
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertEqual(json.loads(chk.stdout.strip()), [])


if __name__ == "__main__":
    unittest.main()
