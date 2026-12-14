"""Authenticated async client for Rust's private loopback Runtime Supervisor RPC."""

from __future__ import annotations

import os
from typing import Any, Protocol
from urllib.parse import urlparse

import httpx


class SupervisorRpcError(RuntimeError):
    """Raised when the native Rust Runtime Supervisor rejects or fails a control request."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


class SupervisorClientProtocol(Protocol):
    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]: ...
    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]: ...
    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def get_process(self, session_id: str) -> dict[str, Any]: ...
    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]: ...
    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None: ...
    async def interrupt(self, session_id: str) -> None: ...
    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]: ...
    async def resize(self, session_id: str, cols: int, rows: int) -> None: ...
    async def db_list_agents(self) -> list[dict[str, Any]]: ...
    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]: ...
    async def db_transition_agent(
        self, agent_id: str, next_state: str, *, reason: str | None = None, now_iso: str = ""
    ) -> dict[str, Any]: ...
    async def db_list_tasks(
        self, owner_agent_id: str | None = None, status: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]: ...
    async def db_get_task(self, task_id: str) -> dict[str, Any]: ...
    async def db_upsert_task(self, task: dict[str, Any]) -> dict[str, Any]: ...
    async def db_transition_task(
        self,
        task_id: str,
        next_status: str,
        *,
        result_summary: str | None = None,
        artifacts_json: str | None = None,
        verification_json: str | None = None,
        now_iso: str = "",
    ) -> dict[str, Any]: ...
    async def db_list_approvals(
        self, decision: str | None = None, agent_id: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]: ...
    async def db_create_approval(self, approval: dict[str, Any]) -> dict[str, Any]: ...
    async def db_decide_approval(
        self,
        approval_id: str,
        decision: str,
        *,
        decided_by: str | None = None,
        now_iso: str = "",
    ) -> dict[str, Any]: ...
    async def db_consume_approval(
        self,
        *,
        approval_id: str,
        agent_id: str,
        session_id: str,
        workspace_root: str,
        action_digest: str,
        now_iso: str = "",
    ) -> dict[str, Any]: ...


class RustSupervisorClient:
    """Loopback HTTP client communicating solely with Rust's supervisor RPC using env credentials."""

    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        timeout_s: float = 10.0,
    ) -> None:
        raw_url = (base_url or os.environ.get("ATELIER_SUPERVISOR_URL", "")).strip()
        raw_tok = (token or os.environ.get("ATELIER_SUPERVISOR_TOKEN", "")).strip()
        if not raw_url or not raw_tok:
            raise SupervisorRpcError(
                503,
                "Rust supervisor RPC credentials (ATELIER_SUPERVISOR_URL / ATELIER_SUPERVISOR_TOKEN) are unavailable",
            )
        parsed = urlparse(raw_url)
        if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost"):
            raise SupervisorRpcError(
                403, f"Supervisor RPC URL must point strictly to loopback HTTP, got '{raw_url}'"
            )
        self.base_url = raw_url.rstrip("/")
        self._token = raw_tok
        self._timeout_s = timeout_s
        self._client: httpx.AsyncClient | None = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                base_url=self.base_url,
                timeout=httpx.Timeout(self._timeout_s, read=max(self._timeout_s, 15.0)),
                headers={"X-Atelier-Supervisor-Token": self._token},
                trust_env=False,
            )
        return self._client

    async def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        client = self._get_client()
        resp = await client.request(method, path, json=json_body, params=params)
        try:
            data = resp.json()
        except Exception:
            data = {"error": resp.text}
        if resp.status_code >= 400:
            err_msg = str(data.get("error") or data.get("detail") or f"HTTP {resp.status_code}")
            raise SupervisorRpcError(resp.status_code, err_msg)
        if isinstance(data, dict):
            return data
        return {"result": data}

    async def health(self) -> dict[str, Any]:
        return await self._request_json("GET", "/supervisor/health")

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        data = await self._request_json(
            "GET", "/supervisor/clis", params={"refresh": "1" if refresh else "0"}
        )
        clis = data.get("clis", [])
        return list(clis) if isinstance(clis, list) else []

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"workspaceRoot": workspace_root}
        if target_path is not None:
            payload["targetPath"] = target_path
        return await self._request_json("POST", "/supervisor/workspace/canonicalize", json_body=payload)

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/processes/spawn", json_body=payload)

    async def get_process(self, session_id: str) -> dict[str, Any]:
        return await self._request_json("GET", f"/supervisor/processes/{session_id}")

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        return await self._request_json(
            "GET",
            f"/supervisor/processes/{session_id}/events",
            params={"afterSeq": after_seq, "waitMs": wait_ms},
        )

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        await self._request_json(
            "POST",
            f"/supervisor/processes/{session_id}/stdin",
            json_body={"data": data, "isBase64": is_base64, "sensitive": sensitive},
        )

    async def interrupt(self, session_id: str) -> None:
        await self._request_json("POST", f"/supervisor/processes/{session_id}/interrupt")

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            f"/supervisor/processes/{session_id}/terminate",
            json_body={"graceMs": grace_ms},
        )

    async def resize(self, session_id: str, cols: int, rows: int) -> None:
        await self._request_json(
            "POST",
            f"/supervisor/processes/{session_id}/resize",
            json_body={"cols": cols, "rows": rows},
        )

    # ---- Authenticated Single-Writer SQLite Persistence RPC (/supervisor/db/*) ----

    async def db_list_agents(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/agents")
        return list(data.get("agents", []))

    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/agents", json_body=agent)

    async def db_list_sessions(
        self, agent_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if agent_id:
            params["agentId"] = agent_id
        data = await self._request_json("GET", "/supervisor/db/sessions", params=params)
        return list(data.get("sessions", []))

    async def db_get_session(self, session_id: str) -> dict[str, Any]:
        return await self._request_json("GET", f"/supervisor/db/sessions/{session_id}")

    async def db_upsert_session(self, session: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/sessions", json_body=session)

    async def db_upsert_run(self, run: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/runs", json_body=run)

    async def db_list_session_events(
        self, session_id: str, after_seq: int = 0, limit: int = 200
    ) -> list[dict[str, Any]]:
        data = await self._request_json(
            "GET",
            f"/supervisor/db/sessions/{session_id}/events",
            params={"afterSeq": after_seq, "limit": limit},
        )
        return list(data.get("events", []))

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/events", json_body=event)

    async def db_reconcile(self) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/reconcile", json_body={})

    async def db_transition_agent(
        self, agent_id: str, next_state: str, *, reason: str | None = None, now_iso: str = ""
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"agentId": agent_id, "nextState": next_state}
        if reason is not None:
            payload["reason"] = reason
        if now_iso:
            payload["nowIso"] = now_iso
        data = await self._request_json("POST", "/supervisor/db/agents/transition", json_body=payload)
        return dict(data.get("agent") or data)

    async def db_list_tasks(
        self, owner_agent_id: str | None = None, status: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if owner_agent_id:
            params["ownerAgentId"] = owner_agent_id
        if status:
            params["status"] = status
        data = await self._request_json("GET", "/supervisor/db/tasks", params=params)
        return list(data.get("tasks", []))

    async def db_get_task(self, task_id: str) -> dict[str, Any]:
        return await self._request_json("GET", f"/supervisor/db/tasks/{task_id}")

    async def db_upsert_task(self, task: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/tasks", json_body=task)
        return dict(data.get("task") or data)

    async def db_transition_task(
        self,
        task_id: str,
        next_status: str,
        *,
        result_summary: str | None = None,
        artifacts_json: str | None = None,
        verification_json: str | None = None,
        now_iso: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"taskId": task_id, "nextStatus": next_status}
        if result_summary is not None:
            payload["resultSummary"] = result_summary
        if artifacts_json is not None:
            payload["artifactsJson"] = artifacts_json
        if verification_json is not None:
            payload["verificationJson"] = verification_json
        if now_iso:
            payload["nowIso"] = now_iso
        data = await self._request_json("POST", "/supervisor/db/tasks/transition", json_body=payload)
        return dict(data.get("task") or data)

    async def db_list_approvals(
        self, decision: str | None = None, agent_id: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if decision:
            params["decision"] = decision
        if agent_id:
            params["agentId"] = agent_id
        data = await self._request_json("GET", "/supervisor/db/approvals", params=params)
        return list(data.get("approvals", []))

    async def db_create_approval(self, approval: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/approvals", json_body=approval)
        return dict(data.get("approval") or data)

    async def db_decide_approval(
        self,
        approval_id: str,
        decision: str,
        *,
        decided_by: str | None = None,
        now_iso: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"approvalId": approval_id, "decision": decision}
        if decided_by is not None:
            payload["decidedBy"] = decided_by
        if now_iso:
            payload["nowIso"] = now_iso
        data = await self._request_json("POST", "/supervisor/db/approvals/decide", json_body=payload)
        return dict(data.get("approval") or data)

    async def db_consume_approval(
        self,
        *,
        approval_id: str,
        agent_id: str,
        session_id: str,
        workspace_root: str,
        action_digest: str,
        now_iso: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "approvalId": approval_id,
            "agentId": agent_id,
            "sessionId": session_id,
            "workspaceRoot": workspace_root,
            "actionDigest": action_digest,
        }
        if now_iso:
            payload["nowIso"] = now_iso
        data = await self._request_json("POST", "/supervisor/db/approvals/consume", json_body=payload)
        return dict(data.get("approval") or data)
