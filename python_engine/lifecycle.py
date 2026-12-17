"""P3-01 Persistent Agent & Task Lifecycle state machines and canonical DB persistence."""

from __future__ import annotations

import json
from typing import Any, Literal
import uuid

from pydantic import BaseModel, Field

from adapters.base import make_runtime_event, utc_now_iso

AgentState = Literal[
    "draft",
    "ready",
    "starting",
    "idle",
    "working",
    "waiting_approval",
    "waiting_input",
    "blocked",
    "stopping",
    "stopped",
    "completed",
    "failed",
    "archived",
]

TaskStatus = Literal[
    "todo",
    "queued",
    "doing",
    "blocked",
    "review",
    "done",
    "failed",
    "cancelled",
]

AGENT_TRANSITIONS: dict[str, frozenset[str]] = {
    "draft": frozenset({"ready", "archived"}),
    "ready": frozenset({"starting", "working", "blocked", "stopped", "archived"}),
    "starting": frozenset({"idle", "working", "blocked", "stopping", "stopped", "failed"}),
    "idle": frozenset({"starting", "working", "stopping", "stopped", "completed", "archived"}),
    "working": frozenset(
        {"idle", "waiting_approval", "waiting_input", "blocked", "stopping", "stopped", "completed", "failed"}
    ),
    "waiting_approval": frozenset({"working", "blocked", "stopping", "stopped", "failed"}),
    "waiting_input": frozenset({"working", "blocked", "stopping", "stopped", "failed"}),
    "blocked": frozenset({"ready", "working", "stopping", "stopped", "failed", "archived"}),
    "stopping": frozenset({"stopped", "completed", "failed"}),
    "stopped": frozenset({"ready", "starting", "archived"}),
    "completed": frozenset({"ready", "starting", "archived"}),
    "failed": frozenset({"ready", "starting", "stopped", "archived"}),
    "archived": frozenset(),
}

TASK_TRANSITIONS: dict[str, frozenset[str]] = {
    "todo": frozenset({"queued", "doing", "blocked", "cancelled"}),
    "queued": frozenset({"todo", "doing", "blocked", "cancelled", "failed"}),
    "doing": frozenset({"blocked", "review", "done", "failed", "cancelled"}),
    "blocked": frozenset({"todo", "queued", "doing", "failed", "cancelled"}),
    "review": frozenset({"doing", "done", "failed", "cancelled"}),
    "done": frozenset(),
    "failed": frozenset({"todo", "queued", "cancelled"}),
    "cancelled": frozenset(),
}

AGENT_STATE_EVENT_MAP: dict[str, str] = {
    "ready": "agent.ready",
    "starting": "agent.started",
    "working": "agent.started",
    "idle": "agent.waiting",
    "waiting_input": "agent.waiting",
    "waiting_approval": "agent.waiting_approval",
    "stopping": "agent.stopping",
    "stopped": "agent.stopped",
    "completed": "agent.completed",
    "failed": "agent.failed",
}

TASK_STATUS_EVENT_MAP: dict[str, str] = {
    "queued": "task.assigned",
    "doing": "task.started",
    "blocked": "task.blocked",
    "review": "task.review_required",
    "done": "task.completed",
    "failed": "task.failed",
    "cancelled": "task.failed",
}


class LifecycleTransitionError(ValueError):
    """Raised when an invalid agent or task lifecycle transition is attempted."""


def validate_agent_transition(current: str, target: str) -> None:
    if current not in AGENT_TRANSITIONS:
        raise LifecycleTransitionError(f"Unknown source agent state '{current}'")
    if target not in AGENT_TRANSITIONS:
        raise LifecycleTransitionError(f"Unknown target agent state '{target}'")
    if current == target:
        return
    if target not in AGENT_TRANSITIONS[current]:
        raise LifecycleTransitionError(
            f"Illegal agent state transition '{current}' -> '{target}'"
        )


def validate_task_transition(current: str, target: str) -> None:
    if current not in TASK_TRANSITIONS:
        raise LifecycleTransitionError(f"Unknown source task status '{current}'")
    if target not in TASK_TRANSITIONS:
        raise LifecycleTransitionError(f"Unknown target task status '{target}'")
    if current == target:
        return
    if target not in TASK_TRANSITIONS[current]:
        raise LifecycleTransitionError(
            f"Illegal task status transition '{current}' -> '{target}'"
        )


class CreateAgentSpec(BaseModel):
    id: str | None = Field(default=None, max_length=96)
    display_name: str = Field(min_length=1, max_length=120)
    role: str = Field(default="coding_agent", min_length=1, max_length=64)
    goal: str = Field(default="", max_length=1000)
    department: str | None = Field(default=None, max_length=80)
    runtime_adapter: str = Field(default="opencode", max_length=48)
    provider_id: str | None = Field(default=None, max_length=96)
    model_preference: str | None = Field(default=None, max_length=160)
    effort_preference: str | None = Field(default=None, max_length=48)
    workspace_root: str = Field(min_length=1, max_length=1024)
    isolation_mode: Literal["host_supervised", "cli_sandbox"] = "host_supervised"
    state: AgentState = "ready"
    desk_item_id: str | None = Field(default=None, max_length=96)
    policy_profile: dict[str, Any] = Field(
        default_factory=lambda: {"profile": "workspace_approve_writes"}
    )
    budget_profile: dict[str, Any] = Field(default_factory=dict)


class CreateTaskSpec(BaseModel):
    id: str | None = Field(default=None, max_length=96)
    title: str = Field(default="", max_length=200)
    description: str = Field(min_length=1, max_length=20_000)
    acceptance_criteria: str | None = Field(default=None, max_length=8000)
    owner_agent_id: str | None = Field(default=None, max_length=96)
    parent_task_id: str | None = Field(default=None, max_length=96)
    priority: int = Field(default=2, ge=1, le=5)
    execution_mode: Literal["direct", "langgraph"] = "direct"
    dependencies: list[str] = Field(default_factory=list)
    project_workspace: str | None = Field(default=None, max_length=1024)
    model_override: str | None = Field(default=None, max_length=160)
    checkpoint_thread_id: str | None = Field(default=None, max_length=120)
    created_source: str = Field(default="api", max_length=64)


class LifecycleStore:
    """Commits canonical agent/task state to Rust SQLite RPC BEFORE emitting RuntimeEvents."""

    def __init__(self, supervisor: Any) -> None:
        self._sup = supervisor

    async def _emit(
        self,
        *,
        event_type: str,
        agent_id: str,
        correlation_id: str,
        payload: dict[str, Any],
        run_id: str | None = None,
        session_id: str | None = None,
        task_id: str | None = None,
    ) -> dict[str, Any]:
        ev = make_runtime_event(
            event_type=event_type,
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            task_id=task_id,
            correlation_id=correlation_id,
            source="python_engine.lifecycle",
            payload=payload,
        )
        try:
            await self._sup.db_append_event(
                {
                    "eventId": ev["eventId"],
                    "schemaVersion": ev["schemaVersion"],
                    "correlationId": ev["correlationId"],
                    "agentId": ev["agentId"],
                    "runId": run_id,
                    "sessionId": session_id,
                    "taskId": task_id,
                    "eventType": ev["type"],
                    "source": ev["source"],
                    "occurredAt": ev["occurredAt"],
                    "payloadJson": json.dumps(payload, ensure_ascii=False),
                }
            )
        except Exception:
            pass
        return ev

    async def upsert_agent(self, spec: CreateAgentSpec) -> dict[str, Any]:
        ws_info = await self._sup.canonicalize_workspace(spec.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])
        now_iso = utc_now_iso()
        agent_id = spec.id or f"agent-{uuid.uuid4().hex[:10]}"
        record = {
            "id": agent_id,
            "displayName": spec.display_name,
            "role": spec.role,
            "goal": spec.goal,
            "department": spec.department,
            "runtimeAdapter": spec.runtime_adapter,
            "providerId": spec.provider_id,
            "modelPreference": spec.model_preference,
            "effortPreference": spec.effort_preference,
            "workspaceRoot": canon_ws,
            "isolationMode": spec.isolation_mode,
            "state": spec.state,
            "deskItemId": spec.desk_item_id,
            "policyProfile": json.dumps(spec.policy_profile, ensure_ascii=False),
            "budgetProfile": json.dumps(spec.budget_profile, ensure_ascii=False),
            "createdAt": now_iso,
            "updatedAt": now_iso,
        }
        await self._sup.db_upsert_agent(record)
        await self._emit(
            event_type="agent.created",
            agent_id=agent_id,
            correlation_id=agent_id,
            payload={"adapter": spec.runtime_adapter, "workspaceRoot": canon_ws, "state": spec.state},
        )
        return record

    async def list_agents(self) -> list[dict[str, Any]]:
        return await self._sup.db_list_agents()

    async def get_agent(self, agent_id: str) -> dict[str, Any] | None:
        for row in await self.list_agents():
            if row.get("id") == agent_id:
                return row
        return None

    async def transition_agent(
        self,
        agent_id: str,
        next_state: AgentState,
        *,
        reason: str | None = None,
        run_id: str | None = None,
        session_id: str | None = None,
        task_id: str | None = None,
    ) -> dict[str, Any]:
        current = await self.get_agent(agent_id)
        if current is None:
            raise KeyError(f"Unknown agent '{agent_id}'")
        validate_agent_transition(str(current["state"]), next_state)
        now_iso = utc_now_iso()
        updated = await self._sup.db_transition_agent(
            agent_id, next_state, reason=reason, now_iso=now_iso
        )
        ev_type = AGENT_STATE_EVENT_MAP.get(next_state, "agent.waiting")
        await self._emit(
            event_type=ev_type,
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            task_id=task_id,
            correlation_id=task_id or session_id or agent_id,
            payload={"fromState": current["state"], "toState": next_state, "reason": reason},
        )
        return updated

    async def create_task(self, spec: CreateTaskSpec) -> dict[str, Any]:
        now_iso = utc_now_iso()
        task_id = spec.id or f"task-{uuid.uuid4().hex[:10]}"
        project_ws = spec.project_workspace
        if project_ws and project_ws.strip():
            ws_info = await self._sup.canonicalize_workspace(project_ws.strip())
            project_ws = str(ws_info["workspaceRoot"])
        else:
            project_ws = None
        saved = await self._sup.db_upsert_task(
            {
                "id": task_id,
                "title": spec.title or spec.description[:64],
                "description": spec.description,
                "acceptanceCriteria": spec.acceptance_criteria,
                "ownerAgentId": spec.owner_agent_id,
                "parentTaskId": spec.parent_task_id,
                "priority": spec.priority,
                "status": "todo",
                "executionMode": spec.execution_mode,
                "dependenciesJson": json.dumps(spec.dependencies),
                "artifactsJson": "[]",
                "verificationJson": "{}",
                "projectWorkspace": project_ws,
                "modelOverride": spec.model_override,
                "checkpointThreadId": spec.checkpoint_thread_id,
                "createdSource": spec.created_source or "api",
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
        )
        await self._emit(
            event_type="task.created",
            agent_id=spec.owner_agent_id or "orchestrator",
            task_id=task_id,
            correlation_id=task_id,
            payload={"title": saved.get("title"), "executionMode": spec.execution_mode},
        )
        return saved

    async def list_tasks(
        self, *, owner_agent_id: str | None = None, status: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        return await self._sup.db_list_tasks(
            owner_agent_id=owner_agent_id, status=status, limit=limit
        )

    async def get_task(self, task_id: str) -> dict[str, Any]:
        return await self._sup.db_get_task(task_id)

    async def transition_task(
        self,
        task_id: str,
        next_status: TaskStatus,
        *,
        result_summary: str | None = None,
        artifacts: list[str] | None = None,
        verification: dict[str, Any] | None = None,
        checkpoint_thread_id: str | None = None,
        latest_run_id: str | None = None,
        error_summary: str | None = None,
        reviewed_at: str | None = None,
        run_id: str | None = None,
        session_id: str | None = None,
    ) -> dict[str, Any]:
        current = await self.get_task(task_id)
        validate_task_transition(str(current["status"]), next_status)
        now_iso = utc_now_iso()
        extra_kwargs: dict[str, Any] = {}
        if checkpoint_thread_id is not None:
            extra_kwargs["checkpoint_thread_id"] = checkpoint_thread_id
        resolved_run_id = latest_run_id or run_id
        if resolved_run_id is not None:
            extra_kwargs["latest_run_id"] = resolved_run_id
        if error_summary is not None:
            extra_kwargs["error_summary"] = error_summary
        if reviewed_at is not None:
            extra_kwargs["reviewed_at"] = reviewed_at
        updated = await self._sup.db_transition_task(
            task_id,
            next_status,
            result_summary=result_summary,
            artifacts_json=json.dumps(artifacts) if artifacts is not None else None,
            verification_json=json.dumps(verification) if verification is not None else None,
            now_iso=now_iso,
            **extra_kwargs,
        )
        ev_type = TASK_STATUS_EVENT_MAP.get(next_status)
        if ev_type:
            await self._emit(
                event_type=ev_type,
                agent_id=str(current.get("ownerAgentId") or "orchestrator"),
                task_id=task_id,
                run_id=run_id,
                session_id=session_id,
                correlation_id=task_id,
                payload={
                    "fromStatus": current["status"],
                    "toStatus": next_status,
                    "resultSummary": result_summary,
                },
            )
        return updated

    async def reconcile_startup(self) -> dict[str, Any]:
        return await self._sup.db_reconcile()
