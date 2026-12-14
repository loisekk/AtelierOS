"""P2-05 FastAPI Runtime endpoints, DB RPC integration, auth enforcement, and lifecycle tests."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
from typing import Any

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent))

import main  # noqa: E402
from runtime_service import RuntimeSessionManager, runtime_manager  # noqa: E402


class _PersistingMockSupervisor:
    def __init__(self) -> None:
        self.spawned: list[dict[str, Any]] = []
        self.sessions: dict[str, dict[str, Any]] = {}
        self.db_agents: dict[str, dict[str, Any]] = {}
        self.db_sessions: dict[str, dict[str, Any]] = {}
        self.db_runs: dict[str, dict[str, Any]] = {}
        self.db_events: list[dict[str, Any]] = []
        self._event_ids: set[str] = set()

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        return [
            {
                "adapterId": "opencode",
                "installed": True,
                "executablePath": "C:\\Tools\\opencode.exe",
                "version": "1.19.6",
                "installationState": "ready",
                "supportedProtocols": ["acp", "ndjson", "pty"],
                "supportedModes": ["agent"],
            },
            {
                "adapterId": "gemini_cli",
                "installed": False,
                "executablePath": None,
                "version": None,
                "installationState": "not_installed",
                "installHint": "npm install -g @google/gemini-cli",
                "supportedProtocols": ["acp"],
                "supportedModes": ["default", "plan"],
            },
            {
                "adapterId": "agy",
                "installed": True,
                "executablePath": "C:\\Tools\\agy.exe",
                "version": "1.5.30",
                "installationState": "ready",
                "supportedProtocols": ["acp", "stream-json", "pty"],
                "supportedModes": ["default", "accept-edits", "plan"],
            },
        ]

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        return {"workspaceRoot": str(Path(workspace_root).resolve()), "resolvedTarget": target_path}

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.spawned.append(payload)
        sid = payload["sessionId"]
        state = {
            "pid": 9001,
            "state": "running",
            "exitCode": None,
            "chunks": [],
            "nextSeq": 1,
        }
        self.sessions[sid] = state
        return {
            "sessionId": sid,
            "adapterId": payload["adapterId"],
            "pid": 9001,
            "state": "running",
            "isolationClass": "host_supervised",
        }

    def _push(self, sid: str, data: str) -> None:
        s = self.sessions[sid]
        seq = s["nextSeq"]
        s["nextSeq"] += 1
        s["chunks"].append({"seq": seq, "stream": "stdout", "data": data, "isBase64": False})

    async def get_process(self, session_id: str) -> dict[str, Any]:
        s = self.sessions[session_id]
        return {"sessionId": session_id, "pid": s["pid"], "state": s["state"], "exitCode": s["exitCode"]}

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        s = self.sessions[session_id]
        ready = [c for c in s["chunks"] if c["seq"] > after_seq]
        if not ready and s["state"] == "running":
            await asyncio.sleep(0.01)
            ready = [c for c in s["chunks"] if c["seq"] > after_seq]
        return {
            "sessionId": session_id,
            "state": s["state"],
            "exitCode": s["exitCode"],
            "droppedBytes": 0,
            "nextSeq": s["nextSeq"],
            "chunks": ready,
        }

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        for line in data.splitlines():
            if not line.strip():
                continue
            msg = json.loads(line)
            method = msg.get("method")
            req_id = msg.get("id")
            if method == "initialize":
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "protocolVersion": 1,
                                "agentInfo": {"name": "OpenCodeFixture", "version": "1.19.6"},
                                "agentCapabilities": {"loadSession": True},
                            },
                        }
                    )
                    + "\n",
                )
            elif method == "session/new":
                self._push(
                    session_id,
                    json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {"sessionId": "up_ses_9001"}})
                    + "\n",
                )
            elif method == "session/prompt":
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "method": "session/update",
                            "params": {
                                "sessionId": "up_ses_9001",
                                "update": {
                                    "sessionUpdate": "agent_message_chunk",
                                    "content": {"type": "text", "text": "Edited target cleanly."},
                                },
                            },
                        }
                    )
                    + "\n",
                )
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "stopReason": "end_turn",
                                "usage": {"inputTokens": 42, "outputTokens": 18, "totalTokens": 60},
                            },
                        }
                    )
                    + "\n",
                )

    async def interrupt(self, session_id: str) -> None:
        return None

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        s = self.sessions[session_id]
        s["state"] = "terminated"
        s["exitCode"] = 0
        return {"sessionId": session_id, "pid": s["pid"], "state": "terminated", "exitCode": 0}

    async def resize(self, session_id: str, cols: int, rows: int) -> None:
        return None

    async def db_list_agents(self) -> list[dict[str, Any]]:
        return list(self.db_agents.values())

    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]:
        self.db_agents[agent["id"]] = agent
        return {"ok": True, "id": agent["id"]}

    async def db_list_sessions(
        self, agent_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        rows = list(self.db_sessions.values())
        if agent_id:
            rows = [r for r in rows if r["agentId"] == agent_id]
        return rows[:limit]

    async def db_get_session(self, session_id: str) -> dict[str, Any]:
        return self.db_sessions[session_id]

    async def db_upsert_session(self, session: dict[str, Any]) -> dict[str, Any]:
        prev = self.db_sessions.get(session["id"], {})
        self.db_sessions[session["id"]] = {**prev, **session}
        return {"ok": True, "id": session["id"]}

    async def db_upsert_run(self, run: dict[str, Any]) -> dict[str, Any]:
        self.db_runs[run["id"]] = run
        return {"ok": True, "id": run["id"]}

    async def db_list_session_events(
        self, session_id: str, after_seq: int = 0, limit: int = 200
    ) -> list[dict[str, Any]]:
        return [
            e
            for e in self.db_events
            if e.get("sessionId") == session_id and e["seq"] > after_seq
        ][:limit]

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        eid = event["eventId"]
        if eid in self._event_ids:
            return {"inserted": False, "deduplicated": True}
        self._event_ids.add(eid)
        rec = {**event, "seq": len(self.db_events) + 1}
        self.db_events.append(rec)
        return {"inserted": True, "event": rec}

    async def db_reconcile(self) -> dict[str, Any]:
        return {"sessionsReconciled": 0, "runsReconciled": 0, "agentsReconciled": 0}


def test_runtime_http_endpoints_and_persistence() -> None:
    os.environ["ATELIER_GATEWAY_TOKEN"] = "p2-05-runtime-test-token-001"
    mock_sup = _PersistingMockSupervisor()
    runtime_manager.configure_supervisor(mock_sup)
    headers = {"Authorization": "Bearer p2-05-runtime-test-token-001"}

    try:
        with tempfile.TemporaryDirectory() as ws:
            with TestClient(main.app) as client:
                # 1. Reject unauthenticated access on runtime endpoints
                unauth = client.get("/api/runtimes/detect")
                assert unauth.status_code == 401

                # 2. Capabilities report honest installed vs not_installed
                caps_res = client.get("/api/runtimes/capabilities", headers=headers)
                assert caps_res.status_code == 200, caps_res.text
                caps = caps_res.json()["capabilities"]
                assert caps["opencode"]["installed"] is True
                assert caps["gemini_cli"]["installed"] is False
                assert caps["gemini_cli"]["auth_status"] == "not_installed"
                assert caps["agy"]["capabilities"]["supports_cli_sandbox"] is True

                # 3. Start ACP session -> persists agent, session, run, and session.created event
                start_res = client.post(
                    "/api/runtimes/sessions/start",
                    headers=headers,
                    json={
                        "agent_id": "emp-coder-1",
                        "agent_name": "Coder One",
                        "adapter_id": "opencode",
                        "workspace_root": ws,
                        "transport_mode": "stdio_structured",
                        "protocol_mode": "acp",
                    },
                )
                assert start_res.status_code == 200, start_res.text
                started = start_res.json()
                sid = started["sessionId"]
                assert started["upstreamSessionId"] == "up_ses_9001"
                assert sid in mock_sup.db_sessions
                assert "emp-coder-1" in mock_sup.db_agents

                # 4. Prompt execution -> produces streaming updates + telemetry
                prompt_res = client.post(
                    f"/api/runtimes/sessions/{sid}/prompt",
                    headers=headers,
                    json={"prompt": "Fix bug", "wait": True},
                )
                assert prompt_res.status_code == 200, prompt_res.text
                assert prompt_res.json()["stopReason"] == "end_turn"
                assert prompt_res.json()["usage"]["totalTokens"] == 60

                # 5. Poll events + verify historical fallback works
                ev_res = client.get(f"/api/runtimes/sessions/{sid}/events", headers=headers)
                assert ev_res.status_code == 200
                ev_data = ev_res.json()
                assert ev_data["liveActive"] is True
                assert any(e["type"] == "terminal.output" for e in ev_data["events"])

                # 6. Stop cleanly & verify persisted DB state updates
                stop_res = client.post(f"/api/runtimes/sessions/{sid}/stop", headers=headers)
                assert stop_res.status_code == 200
                assert mock_sup.db_sessions[sid]["status"] == "closed"

                list_res = client.get("/api/runtimes/sessions?agentId=emp-coder-1", headers=headers)
                assert list_res.status_code == 200
                rows = list_res.json()["sessions"]
                assert len(rows) >= 1
                assert rows[0]["liveActive"] is False

        # 7. Simulated restart: fresh RuntimeSessionManager shows historical session as NOT liveActive
        restarted_mgr = RuntimeSessionManager()
        restarted_mgr.configure_supervisor(mock_sup)
        mock_sup.db_sessions["stale-crashed"] = {
            "id": "stale-crashed",
            "agentId": "emp-coder-1",
            "adapter": "opencode",
            "transportMode": "stdio_structured",
            "workingDirectory": ".",
            "authMode": "cli_native",
            "isolationMode": "host_supervised",
            "status": "active",
            "startedAt": "2026-12-14T00:00:00Z",
        }
        listed = asyncio.run(restarted_mgr.list_sessions(agent_id="emp-coder-1"))
        stale = [s for s in listed if s["id"] == "stale-crashed"][0]
        assert stale["liveActive"] is False
        assert stale["status"] == "closed"
    finally:
        runtime_manager._sessions.clear()
        os.environ.pop("ATELIER_GATEWAY_TOKEN", None)


if __name__ == "__main__":
    test_runtime_http_endpoints_and_persistence()
    print("[P2-05 PYTHON] PASS: FastAPI runtime endpoints & supervisor DB integration passed.")
