"""P3-01 Persistent Agent & Task Lifecycle unit + transition + reconciliation tests."""

from __future__ import annotations

import asyncio
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lifecycle import (  # noqa: E402
    CreateAgentSpec,
    CreateTaskSpec,
    LifecycleStore,
    LifecycleTransitionError,
    validate_agent_transition,
    validate_task_transition,
)
from test_supervisor_integration_p2_05 import _PersistingMockSupervisor  # noqa: E402


class _LifecycleMockSupervisor(_PersistingMockSupervisor):
    def __init__(self) -> None:
        super().__init__()
        self.db_tasks: dict[str, dict] = {}
        self.db_approvals: dict[str, dict] = {}

    async def db_transition_agent(
        self, agent_id: str, next_state: str, *, reason: str | None = None, now_iso: str = ""
    ) -> dict:
        rec = self.db_agents[agent_id]
        validate_agent_transition(rec["state"], next_state)
        rec["state"] = next_state
        rec["lastTransitionReason"] = reason
        rec["updatedAt"] = now_iso
        return rec

    async def db_upsert_task(self, task: dict) -> dict:
        self.db_tasks[task["id"]] = task
        return task

    async def db_get_task(self, task_id: str) -> dict:
        return self.db_tasks[task_id]

    async def db_list_tasks(
        self, owner_agent_id: str | None = None, status: str | None = None, limit: int = 100
    ) -> list[dict]:
        rows = list(self.db_tasks.values())
        if owner_agent_id:
            rows = [r for r in rows if r.get("ownerAgentId") == owner_agent_id]
        if status:
            rows = [r for r in rows if r.get("status") == status]
        return rows[:limit]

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
    ) -> dict:
        rec = self.db_tasks[task_id]
        validate_task_transition(rec["status"], next_status)
        rec["status"] = next_status
        if result_summary is not None:
            rec["resultSummary"] = result_summary
        if artifacts_json is not None:
            rec["artifactsJson"] = artifacts_json
        if verification_json is not None:
            rec["verificationJson"] = verification_json
        if checkpoint_thread_id is not None:
            rec["checkpointThreadId"] = checkpoint_thread_id
        if latest_run_id is not None:
            rec["latestRunId"] = latest_run_id
        if error_summary is not None:
            rec["errorSummary"] = error_summary
        if reviewed_at is not None:
            rec["reviewedAt"] = reviewed_at
        rec["updatedAt"] = now_iso
        return rec


async def _run_tests() -> None:
    # 1. Transition validator enforces state machines strictly
    for valid_pair in [
        ("draft", "ready"),
        ("ready", "starting"),
        ("working", "waiting_approval"),
        ("waiting_approval", "working"),
        ("working", "completed"),
        ("stopped", "archived"),
    ]:
        validate_agent_transition(*valid_pair)

    for bad_pair in [
        ("draft", "working"),
        ("archived", "ready"),
        ("ready", "completed"),
        ("unknown", "ready"),
    ]:
        try:
            validate_agent_transition(*bad_pair)
            raise AssertionError(f"Expected rejection for {bad_pair}")
        except LifecycleTransitionError:
            pass

    for bad_task in [("todo", "done"), ("done", "doing"), ("cancelled", "todo")]:
        try:
            validate_task_transition(*bad_task)
            raise AssertionError(f"Expected rejection for task {bad_task}")
        except LifecycleTransitionError:
            pass

    # 2. LifecycleStore commits DB first, then emits RuntimeEvents
    sup = _LifecycleMockSupervisor()
    store = LifecycleStore(sup)
    with tempfile.TemporaryDirectory() as ws:
        agent = await store.upsert_agent(
            CreateAgentSpec(
                id="agent-coder-1",
                display_name="Lead Coder",
                runtime_adapter="opencode",
                workspace_root=ws,
                state="draft",
            )
        )
        assert agent["state"] == "draft"
        await store.transition_agent("agent-coder-1", "ready", reason="configured")
        await store.transition_agent("agent-coder-1", "starting", reason="task_dispatched")
        await store.transition_agent("agent-coder-1", "working", reason="acp_active")

        task = await store.create_task(
            CreateTaskSpec(
                id="task-fix-1",
                title="Fix auth bug",
                description="Repair token rotation",
                acceptance_criteria="pytest passes",
                owner_agent_id="agent-coder-1",
                priority=1,
            )
        )
        assert task["status"] == "todo"
        await store.transition_task("task-fix-1", "queued")
        await store.transition_task("task-fix-1", "doing")
        await store.transition_task("task-fix-1", "review", result_summary="Edited module")
        done_t = await store.transition_task(
            "task-fix-1",
            "done",
            result_summary="Tests green",
            verification={"passed": True},
        )
        assert done_t["status"] == "done"

        event_types = [ev["eventType"] for ev in sup.db_events]
        assert "agent.created" in event_types
        assert "agent.ready" in event_types
        assert "agent.started" in event_types
        assert "task.created" in event_types
        assert "task.assigned" in event_types
        assert "task.started" in event_types
        assert "task.review_required" in event_types
        assert "task.completed" in event_types


if __name__ == "__main__":
    asyncio.run(_run_tests())
    print("[P3-01] PASS: Persistent agent/task state machines & LifecycleStore passed.")
