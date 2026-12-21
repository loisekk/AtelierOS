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
    async def probe_cli_models(
        self, adapter_id: str, workspace_root: str | None = None, refresh: bool = False
    ) -> dict[str, Any]: ...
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
    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]: ...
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
        checkpoint_thread_id: str | None = None,
        latest_run_id: str | None = None,
        error_summary: str | None = None,
        reviewed_at: str | None = None,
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
    async def db_search_memories(self, payload: dict[str, Any]) -> list[dict[str, Any]]: ...
    async def db_get_memory(self, memory_id: str, caller: dict[str, Any]) -> dict[str, Any]: ...
    async def db_create_memory(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_mutate_memory(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_memory_revisions(
        self, memory_id: str, caller: dict[str, Any]
    ) -> list[dict[str, Any]]: ...
    async def db_stage_memory_candidate(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_memory_candidates(
        self, status: str | None = None, scope_type: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]: ...
    async def db_decide_memory_candidate(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_upsert_memory_embedding(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_memory_embeddings(
        self, model_id: str, dimensions: int
    ) -> list[dict[str, Any]]: ...
    async def db_clear_memory_embeddings(self) -> int: ...
    async def db_search_episodic_history(self, payload: dict[str, Any]) -> list[dict[str, Any]]: ...
    async def db_read_episodic_slice(self, payload: dict[str, Any]) -> list[dict[str, Any]]: ...
    async def db_list_skills(self) -> list[dict[str, Any]]: ...
    async def db_upsert_skill(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_set_skill_flags(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_skill_candidates(
        self, status: str | None = None
    ) -> list[dict[str, Any]]: ...
    async def db_upsert_skill_candidate(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_mcp_servers(self) -> list[dict[str, Any]]: ...
    async def db_upsert_mcp_server(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def get_mcp_secret(self, server_id: str) -> str | None: ...
    async def db_list_capabilities(self) -> list[dict[str, Any]]: ...
    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None: ...
    async def db_upsert_agent_capability_profile(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]: ...
    async def db_list_capability_grants(
        self, agent_id: str | None = None
    ) -> list[dict[str, Any]]: ...
    async def db_upsert_capability_grant(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_insert_run_capability_snapshot(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]: ...
    async def db_get_run_capability_snapshot(self, run_id: str) -> dict[str, Any] | None: ...
    # ---------- Phase 7: CEO, Subagents, Teams, Mailbox, Leases, Telemetry ----------
    async def list_process_trees(self) -> list[dict[str, Any]]: ...
    async def db_ensure_root_ceo(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_agent_hierarchies(self) -> list[dict[str, Any]]: ...
    async def db_get_agent_hierarchy(self, agent_id: str) -> dict[str, Any] | None: ...
    async def db_set_agent_hierarchy(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_role_profiles(self) -> list[dict[str, Any]]: ...
    async def db_get_role_profile(self, profile_id: str) -> dict[str, Any] | None: ...
    async def db_seed_role_profiles(self) -> list[dict[str, Any]]: ...
    async def db_upsert_role_profile(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_subagent_activations(
        self,
        *,
        parent_agent_id: str | None = None,
        root_agent_id: str | None = None,
        task_id: str | None = None,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]: ...
    async def db_get_subagent_activation(self, activation_id: str) -> dict[str, Any] | None: ...
    async def db_create_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_transition_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_heartbeat_subagent_activation(self, activation_id: str) -> dict[str, Any]: ...
    async def db_get_team_task_meta(self, task_id: str) -> dict[str, Any] | None: ...
    async def db_update_team_task_meta(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_claim_task(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_release_task_claim(self, task_id: str, activation_id: str) -> dict[str, Any]: ...
    async def db_list_agent_messages(
        self,
        *,
        recipient_agent_id: str | None = None,
        root_agent_id: str | None = None,
        task_id: str | None = None,
        delivery_state: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]: ...
    async def db_send_agent_message(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_transition_agent_message(
        self, message_id: str, action: str, error_detail: str | None = None
    ) -> dict[str, Any]: ...
    async def db_list_workspace_leases(
        self, *, workspace_root: str | None = None, status: str | None = None
    ) -> list[dict[str, Any]]: ...
    async def db_acquire_workspace_lease(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_release_workspace_lease(
        self, lease_id: str, next_status: str | None = None
    ) -> dict[str, Any]: ...
    async def db_list_usage_ledger(
        self,
        *,
        agent_id: str | None = None,
        source_kind: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]: ...
    async def db_record_usage(self, payload: dict[str, Any]) -> dict[str, Any]: ...
    async def db_list_cli_quota_snapshots(self) -> list[dict[str, Any]]: ...
    async def db_upsert_cli_quota_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]: ...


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

    async def probe_cli_models(
        self, adapter_id: str, workspace_root: str | None = None, refresh: bool = False
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "adapterId": adapter_id,
            "refresh": "1" if refresh else "0",
        }
        if workspace_root:
            params["workspaceRoot"] = workspace_root
        return await self._request_json("GET", "/supervisor/cli-models", params=params)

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

    async def db_search_tasks(
        self,
        *,
        query_text: str | None = None,
        owner_agent_id: str | None = None,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if query_text:
            params["q"] = query_text
        if owner_agent_id:
            params["ownerAgentId"] = owner_agent_id
        if status:
            params["status"] = status
        data = await self._request_json("GET", "/supervisor/db/tasks/search", params=params)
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
        checkpoint_thread_id: str | None = None,
        latest_run_id: str | None = None,
        error_summary: str | None = None,
        reviewed_at: str | None = None,
        now_iso: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"taskId": task_id, "nextStatus": next_status}
        if result_summary is not None:
            payload["resultSummary"] = result_summary
        if artifacts_json is not None:
            payload["artifactsJson"] = artifacts_json
        if verification_json is not None:
            payload["verificationJson"] = verification_json
        if checkpoint_thread_id is not None:
            payload["checkpointThreadId"] = checkpoint_thread_id
        if latest_run_id is not None:
            payload["latestRunId"] = latest_run_id
        if error_summary is not None:
            payload["errorSummary"] = error_summary
        if reviewed_at is not None:
            payload["reviewedAt"] = reviewed_at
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

    async def db_search_inbox_items(
        self,
        *,
        query_text: str | None = None,
        item_type: str | None = None,
        status: str | None = None,
        agent_id: str | None = None,
        task_id: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if query_text:
            params["q"] = query_text
        if item_type:
            params["itemType"] = item_type
        if status:
            params["status"] = status
        if agent_id:
            params["agentId"] = agent_id
        if task_id:
            params["taskId"] = task_id
        data = await self._request_json("GET", "/supervisor/db/inbox", params=params)
        return list(data.get("items", []))

    async def db_transition_inbox_item(
        self, inbox_id: str, next_status: str, *, now_iso: str = ""
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"inboxId": inbox_id, "nextStatus": next_status}
        if now_iso:
            payload["nowIso"] = now_iso
        data = await self._request_json("POST", "/supervisor/db/inbox/transition", json_body=payload)
        return dict(data.get("item") or data)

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

    # ---------- Phase 6: Memory, Episodic Recall, Skills, Capabilities, MCP ----------

    async def db_search_memories(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = await self._request_json("POST", "/supervisor/db/memories/search", json_body=payload)
        return list(data.get("results", []))

    async def db_get_memory(self, memory_id: str, caller: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json(
            "POST",
            "/supervisor/db/memories/get",
            json_body={"memoryId": memory_id, "caller": caller},
        )
        return dict(data.get("memory") or data)

    async def db_create_memory(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/memories", json_body=payload)
        return dict(data.get("memory") or data)

    async def db_mutate_memory(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/memories/mutate", json_body=payload)
        return dict(data.get("memory") or data)

    async def db_list_memory_revisions(
        self, memory_id: str, caller: dict[str, Any]
    ) -> list[dict[str, Any]]:
        data = await self._request_json(
            "POST",
            "/supervisor/db/memories/revisions",
            json_body={"memoryId": memory_id, "caller": caller},
        )
        return list(data.get("revisions", []))

    async def db_stage_memory_candidate(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/memory-candidates", json_body=payload)
        return dict(data.get("candidate") or data)

    async def db_list_memory_candidates(
        self, status: str | None = None, scope_type: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if status:
            params["status"] = status
        if scope_type:
            params["scopeType"] = scope_type
        data = await self._request_json("GET", "/supervisor/db/memory-candidates", params=params)
        return list(data.get("candidates", []))

    async def db_decide_memory_candidate(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json(
            "POST", "/supervisor/db/memory-candidates/decide", json_body=payload
        )

    async def db_upsert_memory_embedding(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/memory-embeddings", json_body=payload)

    async def db_list_memory_embeddings(
        self, model_id: str, dimensions: int
    ) -> list[dict[str, Any]]:
        data = await self._request_json(
            "POST",
            "/supervisor/db/memory-embeddings/list",
            json_body={"modelId": model_id, "dimensions": dimensions},
        )
        return list(data.get("embeddings", []))

    async def db_clear_memory_embeddings(self) -> int:
        data = await self._request_json("POST", "/supervisor/db/memory-embeddings/clear", json_body={})
        return int(data.get("deleted") or 0)

    async def db_search_episodic_history(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = await self._request_json("POST", "/supervisor/db/recall/search", json_body=payload)
        return list(data.get("hits", []))

    async def db_read_episodic_slice(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = await self._request_json("POST", "/supervisor/db/recall/slice", json_body=payload)
        return list(data.get("events", []))

    async def db_list_skills(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/skills")
        return list(data.get("skills", []))

    async def db_upsert_skill(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/skills", json_body=payload)

    async def db_set_skill_flags(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/skills/flags", json_body=payload)

    async def db_list_skill_candidates(
        self, status: str | None = None
    ) -> list[dict[str, Any]]:
        params = {"status": status} if status else None
        data = await self._request_json("GET", "/supervisor/db/skill-candidates", params=params)
        return list(data.get("candidates", []))

    async def db_upsert_skill_candidate(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/skill-candidates", json_body=payload)

    async def db_list_mcp_servers(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/mcp-servers")
        return list(data.get("servers", []))

    async def db_upsert_mcp_server(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/mcp-servers", json_body=payload)

    async def get_mcp_secret(self, server_id: str) -> str | None:
        data = await self._request_json("GET", f"/supervisor/secrets/mcp/{server_id}")
        raw = data.get("secret")
        return str(raw) if raw is not None else None

    async def db_list_capabilities(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/capabilities")
        return list(data.get("capabilities", []))

    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/capabilities", json_body=payload)

    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/capability-profiles/{agent_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_upsert_agent_capability_profile(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]:
        return await self._request_json(
            "POST", "/supervisor/db/capability-profiles", json_body=payload
        )

    async def db_list_capability_grants(
        self, agent_id: str | None = None
    ) -> list[dict[str, Any]]:
        params = {"agentId": agent_id} if agent_id else None
        data = await self._request_json("GET", "/supervisor/db/capability-grants", params=params)
        return list(data.get("grants", []))

    async def db_upsert_capability_grant(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json(
            "POST", "/supervisor/db/capability-grants", json_body=payload
        )

    async def db_insert_run_capability_snapshot(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]:
        return await self._request_json(
            "POST", "/supervisor/db/capability-snapshots", json_body=payload
        )

    async def db_get_run_capability_snapshot(self, run_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/capability-snapshots/{run_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    # ---------- Phase 7: CEO, Subagents, Teams, Mailbox, Leases, Telemetry ----------

    async def list_process_trees(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/processes/trees")
        trees = data.get("trees", [])
        return list(trees) if isinstance(trees, list) else []

    async def db_ensure_root_ceo(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/ceo/ensure", json_body=payload)
        return dict(data.get("ceo") or {})

    async def db_list_agent_hierarchies(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/phase7/hierarchies")
        return list(data.get("hierarchies", []))

    async def db_get_agent_hierarchy(self, agent_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase7/hierarchies/{agent_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_set_agent_hierarchy(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/hierarchies", json_body=payload)
        return dict(data.get("hierarchy") or {})

    async def db_list_role_profiles(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/phase7/role-profiles")
        return list(data.get("profiles", []))

    async def db_get_role_profile(self, profile_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase7/role-profiles/{profile_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_seed_role_profiles(self) -> list[dict[str, Any]]:
        data = await self._request_json("POST", "/supervisor/db/phase7/role-profiles/seed")
        return list(data.get("profiles", []))

    async def db_upsert_role_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/role-profiles", json_body=payload)
        return dict(data.get("profile") or {})

    async def db_list_subagent_activations(
        self,
        *,
        parent_agent_id: str | None = None,
        root_agent_id: str | None = None,
        task_id: str | None = None,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if parent_agent_id:
            params["parentAgentId"] = parent_agent_id
        if root_agent_id:
            params["rootAgentId"] = root_agent_id
        if task_id:
            params["taskId"] = task_id
        if status:
            params["status"] = status
        data = await self._request_json("GET", "/supervisor/db/phase7/activations", params=params)
        return list(data.get("activations", []))

    async def db_get_subagent_activation(self, activation_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase7/activations/{activation_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_create_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/phase7/activations", json_body=payload)

    async def db_transition_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json(
            "POST", "/supervisor/db/phase7/activations/transition", json_body=payload
        )
        return dict(data.get("activation") or {})

    async def db_heartbeat_subagent_activation(self, activation_id: str) -> dict[str, Any]:
        data = await self._request_json(
            "POST", f"/supervisor/db/phase7/activations/{activation_id}/heartbeat"
        )
        return dict(data.get("activation") or {})

    async def db_get_team_task_meta(self, task_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase7/tasks/{task_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_update_team_task_meta(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/tasks/team-meta", json_body=payload)
        return dict(data.get("teamTask") or {})

    async def db_claim_task(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/tasks/claim", json_body=payload)
        return dict(data.get("teamTask") or {})

    async def db_release_task_claim(self, task_id: str, activation_id: str) -> dict[str, Any]:
        data = await self._request_json(
            "POST",
            "/supervisor/db/phase7/tasks/release",
            json_body={"taskId": task_id, "activationId": activation_id},
        )
        return dict(data.get("teamTask") or {})

    async def db_list_agent_messages(
        self,
        *,
        recipient_agent_id: str | None = None,
        root_agent_id: str | None = None,
        task_id: str | None = None,
        delivery_state: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if recipient_agent_id:
            params["recipientAgentId"] = recipient_agent_id
        if root_agent_id:
            params["rootAgentId"] = root_agent_id
        if task_id:
            params["taskId"] = task_id
        if delivery_state:
            params["deliveryState"] = delivery_state
        data = await self._request_json("GET", "/supervisor/db/phase7/messages", params=params)
        return list(data.get("messages", []))

    async def db_send_agent_message(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/phase7/messages", json_body=payload)

    async def db_transition_agent_message(
        self, message_id: str, action: str, error_detail: str | None = None
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"messageId": message_id, "action": action}
        if error_detail is not None:
            body["errorDetail"] = error_detail
        data = await self._request_json(
            "POST", "/supervisor/db/phase7/messages/transition", json_body=body
        )
        return dict(data.get("message") or {})

    async def db_list_workspace_leases(
        self, *, workspace_root: str | None = None, status: str | None = None
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {}
        if workspace_root:
            params["workspaceRoot"] = workspace_root
        if status:
            params["status"] = status
        data = await self._request_json("GET", "/supervisor/db/phase7/leases", params=params or None)
        return list(data.get("leases", []))

    async def db_acquire_workspace_lease(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/leases/acquire", json_body=payload)
        return dict(data.get("lease") or {})

    async def db_release_workspace_lease(
        self, lease_id: str, next_status: str | None = None
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"leaseId": lease_id}
        if next_status is not None:
            body["nextStatus"] = next_status
        data = await self._request_json("POST", "/supervisor/db/phase7/leases/release", json_body=body)
        return dict(data.get("lease") or {})

    async def db_list_usage_ledger(
        self,
        *,
        agent_id: str | None = None,
        source_kind: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if agent_id:
            params["agentId"] = agent_id
        if source_kind:
            params["sourceKind"] = source_kind
        data = await self._request_json("GET", "/supervisor/db/phase7/usage", params=params)
        return list(data.get("entries", []))

    async def db_record_usage(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/usage", json_body=payload)
        return dict(data.get("entry") or {})

    async def db_list_cli_quota_snapshots(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/phase7/quotas")
        return list(data.get("snapshots", []))

    async def db_upsert_cli_quota_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase7/quotas", json_body=payload)
        return dict(data.get("snapshot") or {})

    # ---------- Phase 8: MCP Extended, Integrations, OAuth PKCE & Automations ----------

    async def db_get_mcp_server(self, server_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/mcp-servers/{server_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_delete_mcp_server(self, server_id: str) -> bool:
        data = await self._request_json("DELETE", f"/supervisor/db/mcp-servers/{server_id}")
        return bool(data.get("deleted", False))

    async def set_mcp_secret(self, server_id: str, secret: str) -> dict[str, Any]:
        return await self._request_json(
            "POST", f"/supervisor/secrets/mcp/{server_id}", json_body={"secret": secret}
        )

    async def delete_mcp_secret(self, server_id: str) -> dict[str, Any]:
        return await self._request_json("DELETE", f"/supervisor/secrets/mcp/{server_id}")

    async def set_mcp_env_secret(self, server_id: str, env_key: str, secret: str) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            f"/supervisor/secrets/mcp/{server_id}/env/{env_key}",
            json_body={"secret": secret},
        )

    async def get_mcp_env_secret_status(self, server_id: str, env_key: str) -> dict[str, Any]:
        data = await self._request_json(
            "GET",
            f"/supervisor/secrets/mcp/{server_id}/env/{env_key}",
            params={"statusOnly": "true"},
        )
        return dict(data.get("status") or {})

    async def delete_mcp_env_secret(self, server_id: str, env_key: str) -> dict[str, Any]:
        return await self._request_json(
            "DELETE", f"/supervisor/secrets/mcp/{server_id}/env/{env_key}"
        )

    async def db_list_integrations(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/phase8/integrations")
        return list(data.get("integrations", []))

    async def db_get_integration(self, integration_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase8/integrations/{integration_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_upsert_integration(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase8/integrations", json_body=payload)
        return dict(data.get("integration") or {})

    async def db_delete_integration(self, integration_id: str) -> bool:
        data = await self._request_json("DELETE", f"/supervisor/db/phase8/integrations/{integration_id}")
        return bool(data.get("deleted", False))

    async def oauth_pkce_start(
        self,
        integration_id: str,
        redirect_uri: str,
        scopes_json: str = "[]",
        ttl_seconds: int = 600,
    ) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            "/supervisor/db/phase8/oauth-pkce/start",
            json_body={
                "integrationId": integration_id,
                "redirectUri": redirect_uri,
                "scopesJson": scopes_json,
                "ttlSeconds": ttl_seconds,
            },
        )

    async def oauth_pkce_consume(self, state: str, integration_id: str) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            "/supervisor/db/phase8/oauth-pkce/consume",
            json_body={"state": state, "integrationId": integration_id},
        )

    async def set_integration_secret(self, integration_id: str, secret: str) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            f"/supervisor/secrets/integration/{integration_id}",
            json_body={"secret": secret},
        )

    async def get_integration_secret(
        self, integration_id: str, *, status_only: bool = False
    ) -> dict[str, Any]:
        params = {"statusOnly": "true"} if status_only else None
        return await self._request_json(
            "GET", f"/supervisor/secrets/integration/{integration_id}", params=params
        )

    async def delete_integration_secret(self, integration_id: str) -> dict[str, Any]:
        return await self._request_json("DELETE", f"/supervisor/secrets/integration/{integration_id}")

    async def set_integration_refresh_secret(
        self, integration_id: str, secret: str
    ) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            f"/supervisor/secrets/integration-refresh/{integration_id}",
            json_body={"secret": secret},
        )

    async def get_integration_refresh_secret(
        self, integration_id: str, *, status_only: bool = False
    ) -> dict[str, Any]:
        params = {"statusOnly": "true"} if status_only else None
        return await self._request_json(
            "GET", f"/supervisor/secrets/integration-refresh/{integration_id}", params=params
        )

    async def delete_integration_refresh_secret(self, integration_id: str) -> dict[str, Any]:
        return await self._request_json(
            "DELETE", f"/supervisor/secrets/integration-refresh/{integration_id}"
        )

    async def db_list_automations(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/phase8/automations")
        return list(data.get("automations", []))

    async def db_get_automation(self, automation_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase8/automations/{automation_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_upsert_automation(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json("POST", "/supervisor/db/phase8/automations", json_body=payload)
        return dict(data.get("automation") or {})

    async def db_delete_automation(self, automation_id: str) -> bool:
        data = await self._request_json("DELETE", f"/supervisor/db/phase8/automations/{automation_id}")
        return bool(data.get("deleted", False))

    async def db_list_automation_runs(
        self, *, automation_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"limit": limit}
        if automation_id:
            params["automationId"] = automation_id
        data = await self._request_json("GET", "/supervisor/db/phase8/automation-runs", params=params)
        return list(data.get("runs", []))

    async def db_get_automation_run(self, run_id: str) -> dict[str, Any] | None:
        try:
            return await self._request_json("GET", f"/supervisor/db/phase8/automation-runs/{run_id}")
        except SupervisorRpcError as exc:
            if exc.status_code == 404:
                return None
            raise

    async def db_create_automation_run(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request_json("POST", "/supervisor/db/phase8/automation-runs", json_body=payload)

    async def db_update_automation_run(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request_json(
            "POST", "/supervisor/db/phase8/automation-runs/update", json_body=payload
        )
        return dict(data.get("run") or {})

    async def db_verify_webhook_nonce(
        self, automation_id: str, nonce: str, ttl_seconds: int = 600
    ) -> dict[str, Any]:
        return await self._request_json(
            "POST",
            "/supervisor/db/phase8/webhooks/verify-nonce",
            json_body={
                "automationId": automation_id,
                "nonce": nonce,
                "ttlSeconds": ttl_seconds,
            },
        )

    async def set_webhook_secret(
        self, automation_id: str, secret: str | None = None, *, generate: bool = False
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"generate": generate}
        if secret is not None:
            body["secret"] = secret
        return await self._request_json(
            "POST", f"/supervisor/secrets/webhook/{automation_id}", json_body=body
        )

    async def get_webhook_secret(
        self, automation_id: str, *, status_only: bool = False
    ) -> dict[str, Any]:
        params = {"statusOnly": "true"} if status_only else None
        return await self._request_json(
            "GET", f"/supervisor/secrets/webhook/{automation_id}", params=params
        )

    async def delete_webhook_secret(self, automation_id: str) -> dict[str, Any]:
        return await self._request_json("DELETE", f"/supervisor/secrets/webhook/{automation_id}")

    # ---- P10-04: Approved Roots & Canonical Project Resolution ----

    async def list_approved_project_roots(self) -> dict[str, Any]:
        return await self._request_json("GET", "/supervisor/db/projects/roots")

    async def scan_approved_projects(
        self, *, root_id: str | None = None, scan_id: str | None = None
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if root_id:
            body["rootId"] = root_id
        if scan_id:
            body["scanId"] = scan_id
        return await self._request_json("POST", "/supervisor/db/projects/scan", json_body=body)

    async def list_projects(self) -> list[dict[str, Any]]:
        data = await self._request_json("GET", "/supervisor/db/projects")
        return list(data.get("projects") or [])

    async def search_projects(self, query: str, limit: int = 8) -> dict[str, Any]:
        return await self._request_json(
            "GET",
            "/supervisor/db/projects/search",
            params={"q": query, "limit": limit},
        )

    async def select_project(
        self, canonical_path: str, *, mark_used: bool = True
    ) -> dict[str, Any]:
        data = await self._request_json(
            "POST",
            "/supervisor/db/projects/select",
            json_body={"canonicalPath": canonical_path, "markUsed": mark_used},
        )
        return dict(data.get("project") or {})

    # ---- P10-05: Voice TTS Vault Secrets ----

    async def get_tts_secret(
        self, provider_id: str, *, status_only: bool = False
    ) -> dict[str, Any]:
        params = {"statusOnly": "true"} if status_only else None
        return await self._request_json(
            "GET", f"/supervisor/secrets/tts/{provider_id}", params=params
        )

    async def set_tts_secret(self, provider_id: str, secret: str) -> dict[str, Any]:
        return await self._request_json(
            "POST", f"/supervisor/secrets/tts/{provider_id}", json_body={"secret": secret}
        )

    async def delete_tts_secret(self, provider_id: str) -> dict[str, Any]:
        return await self._request_json("DELETE", f"/supervisor/secrets/tts/{provider_id}")
