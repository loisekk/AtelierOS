"""P3-03 Exact-action single-use ApprovalGateService & ACP permission bridge."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
from typing import Any, Callable, Literal
import uuid

from adapters.base import make_runtime_event
from lifecycle import AGENT_TRANSITIONS, validate_agent_transition
from policy import (
    ClassifiedAction,
    ExecutionMonitor,
    PolicyEngine,
    canonicalize_workspace_root,
    classify_action,
)
from supervisor_client import SupervisorClientProtocol

logger = logging.getLogger("atelier.approvals")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat().replace("+00:00", "Z")


def select_acp_permission_outcome(options: list[dict[str, Any]] | None, *, allow: bool) -> dict[str, Any]:
    """Selects strictly single-use allow_once on approval, or fails closed on denial.

    Never selects allow_always, because approvals are single-use and bound to one actionDigest.
    """
    opts = [o for o in (options or []) if isinstance(o, dict)]
    if allow:
        for opt in opts:
            if opt.get("kind") == "allow_once" and isinstance(opt.get("optionId"), str) and opt["optionId"]:
                return {"outcome": {"outcome": "selected", "optionId": opt["optionId"]}}
        # Fail closed rather than widening permission to allow_always
        allow = False

    for kind in ("reject_once", "reject_always"):
        for opt in opts:
            if opt.get("kind") == kind and isinstance(opt.get("optionId"), str) and opt["optionId"]:
                return {"outcome": {"outcome": "selected", "optionId": opt["optionId"]}}
    return {"outcome": {"outcome": "cancelled"}}


class ApprovalGateService:
    """Manages persistent single-use exact-action approvals bound to agent/run/session/workspace/digest."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol | None = None,
        policy_engine: PolicyEngine | None = None,
    ) -> None:
        self._supervisor = supervisor
        self._policy = policy_engine or PolicyEngine()
        self._waiters: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self._listeners: list[Callable[[dict[str, Any]], None]] = []

    def configure_supervisor(self, supervisor: SupervisorClientProtocol | None) -> None:
        self._supervisor = supervisor

    def _ensure_supervisor(self) -> SupervisorClientProtocol:
        if self._supervisor is None:
            from supervisor_client import RustSupervisorClient

            self._supervisor = RustSupervisorClient()
        return self._supervisor

    def add_listener(self, fn: Callable[[dict[str, Any]], None]) -> Callable[[], None]:
        self._listeners.append(fn)
        return lambda: self._listeners.remove(fn) if fn in self._listeners else None

    async def _emit(
        self,
        *,
        event_type: str,
        agent_id: str,
        session_id: str,
        run_id: str,
        task_id: str | None,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        ev = make_runtime_event(
            event_type=event_type,
            agent_id=agent_id,
            session_id=session_id,
            run_id=run_id,
            task_id=task_id,
            correlation_id=task_id or session_id,
            source="approval_gate",
            payload=payload,
        )
        if self._supervisor is not None and hasattr(self._supervisor, "db_append_event"):
            try:
                await self._supervisor.db_append_event(ev)
            except Exception as exc:
                logger.warning("Failed persisting approval event %s: %s", event_type, exc)
        for fn in list(self._listeners):
            try:
                fn(ev)
            except Exception:
                pass
        return ev

    async def _try_transition_agent(self, agent_id: str, next_state: str, reason: str) -> None:
        if self._supervisor is None or next_state not in AGENT_TRANSITIONS:
            return
        try:
            agents = await self._supervisor.db_list_agents()
            current = next((a for a in (agents or []) if a.get("id") == agent_id), None)
            if not current:
                return
            cur_state = str(current.get("state") or current.get("lifecycleState") or "")
            if cur_state == next_state:
                return
            validate_agent_transition(cur_state, next_state)
            await self._supervisor.db_transition_agent(agent_id, next_state, reason=reason, now_iso=_iso(_utc_now()))
        except Exception:
            pass

    async def list_approvals(
        self,
        *,
        decision: str | None = None,
        agent_id: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        sup = self._ensure_supervisor()
        return await sup.db_list_approvals(decision=decision, agent_id=agent_id, limit=limit)

    async def create_explicit_approval(
        self,
        *,
        agent_id: str,
        run_id: str,
        session_id: str,
        workspace_root: str,
        classified: ClassifiedAction,
        task_id: str | None = None,
        ttl_s: float = 300.0,
    ) -> dict[str, Any]:
        sup = self._ensure_supervisor()
        now = _utc_now()
        clamped_ttl = min(max(float(ttl_s), 5.0), 3600.0)
        expires = now + timedelta(seconds=clamped_ttl)
        canonical_ws = canonicalize_workspace_root(workspace_root)
        approval_id = f"apr-{uuid.uuid4().hex[:16]}"
        record = {
            "id": approval_id,
            "agentId": agent_id,
            "taskId": task_id,
            "runId": run_id,
            "sessionId": session_id,
            "workspaceRoot": canonical_ws,
            "actionType": classified.scope,
            "requestSummary": classified.summary,
            "targetPathsJson": json.dumps(classified.canonical_targets, ensure_ascii=False),
            "commandDigest": classified.command_digest,
            "actionDigest": classified.action_digest,
            "riskClass": classified.risk_class,
            "decision": "pending",
            "decidedBy": None,
            "consumedAt": None,
            "createdAt": _iso(now),
            "expiresAt": _iso(expires),
            "decidedAt": None,
        }
        return await sup.db_create_approval(record)

    async def decide_approval(
        self,
        *,
        approval_id: str,
        decision: Literal["approved", "denied"],
        decided_by: str = "operator",
        expected_action_digest: str | None = None,
    ) -> dict[str, Any]:
        if decision not in ("approved", "denied"):
            raise ValueError(f"Invalid approval decision: {decision}")
        sup = self._ensure_supervisor()

        if expected_action_digest:
            rows = await sup.db_list_approvals(limit=200)
            match = next((r for r in rows if r.get("id") == approval_id), None)
            if not match:
                raise KeyError(f"Approval request '{approval_id}' not found")
            if match.get("actionDigest") != expected_action_digest:
                raise ValueError("Approval actionDigest mismatch (refusing mismatched authorization)")

        updated = await sup.db_decide_approval(
            approval_id, decision, decided_by=decided_by, now_iso=_iso(_utc_now())
        )
        waiter = self._waiters.get(approval_id)
        if waiter is not None and not waiter.done():
            waiter.set_result(updated)
        return updated

    async def consume_approved_action(
        self,
        *,
        approval_id: str,
        agent_id: str,
        session_id: str,
        workspace_root: str,
        action_digest: str,
    ) -> dict[str, Any]:
        """Atomically consumes a single-use approved action, rejecting replay or binding mismatch."""
        sup = self._ensure_supervisor()
        canonical_ws = canonicalize_workspace_root(workspace_root)
        return await sup.db_consume_approval(
            approval_id=approval_id,
            agent_id=agent_id,
            session_id=session_id,
            workspace_root=canonical_ws,
            action_digest=action_digest,
            now_iso=_iso(_utc_now()),
        )

    async def _wait_for_decision(
        self,
        approval_id: str,
        *,
        ttl_s: float,
    ) -> dict[str, Any] | None:
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._waiters[approval_id] = fut
        deadline = loop.time() + min(max(float(ttl_s), 5.0), 3600.0)
        try:
            while True:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    return None
                step = min(remaining, 0.25)
                try:
                    return await asyncio.wait_for(asyncio.shield(fut), timeout=step)
                except asyncio.TimeoutError:
                    # Also check SQLite in case Tauri UI invoked db_decide_approval directly
                    if self._supervisor is not None:
                        try:
                            rows = await self._supervisor.db_list_approvals(limit=200)
                            row = next((r for r in rows if r.get("id") == approval_id), None)
                            if row is not None and row.get("decision") not in (None, "pending"):
                                return row
                        except Exception:
                            pass
        finally:
            self._waiters.pop(approval_id, None)

    async def evaluate_and_gate_acp_permission(
        self,
        *,
        agent: dict[str, Any],
        run_id: str,
        session_id: str,
        workspace_root: str,
        req_payload: dict[str, Any],
        task_id: str | None = None,
        monitor: ExecutionMonitor | None = None,
        approval_ttl_s: float = 300.0,
    ) -> dict[str, Any]:
        """Enforces permission profiles, budgets, circuit breakers, and single-use approvals."""
        agent_id = str(agent.get("id") or "unknown")
        options = req_payload.get("options") if isinstance(req_payload.get("options"), list) else []
        tool_call = req_payload.get("toolCall") if isinstance(req_payload.get("toolCall"), dict) else {}

        classified = classify_action(
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            workspace_root=workspace_root,
            tool_call=tool_call,
        )
        if monitor is not None:
            monitor.record_tool_request(classified.action_digest)

        policy_cfg = self._policy.parse_profile(
            agent.get("policyProfile") or agent.get("policyProfileJson")
        )
        decision = self._policy.evaluate(policy_cfg, classified)

        if decision.decision == "deny":
            await self._emit(
                event_type="tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={
                    "reason": decision.reason,
                    "scope": classified.scope,
                    "riskClass": classified.risk_class,
                    "actionDigest": classified.action_digest,
                    "targetPaths": classified.canonical_targets,
                },
            )
            return select_acp_permission_outcome(options, allow=False)

        if decision.decision == "allow_auto":
            outcome = select_acp_permission_outcome(options, allow=True)
            allowed = outcome.get("outcome", {}).get("outcome") == "selected" and any(
                o.get("optionId") == outcome["outcome"].get("optionId") and o.get("kind") == "allow_once"
                for o in options
                if isinstance(o, dict)
            )
            await self._emit(
                event_type="tool.approved" if allowed else "tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={
                    "autoApproved": allowed,
                    "reason": decision.reason if allowed else "No allow_once ACP option exposed",
                    "scope": classified.scope,
                    "riskClass": classified.risk_class,
                    "actionDigest": classified.action_digest,
                    "allowAlwaysPermitted": False,
                },
            )
            return outcome

        # Exact-action persistent single-use human approval required
        if self._supervisor is None:
            await self._emit(
                event_type="tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={"reason": "Approval supervisor unavailable (fail-closed)"},
            )
            return select_acp_permission_outcome(options, allow=False)

        created = await self.create_explicit_approval(
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            workspace_root=workspace_root,
            classified=classified,
            task_id=task_id,
            ttl_s=approval_ttl_s,
        )
        approval_id = str(created["id"])
        await self._try_transition_agent(agent_id, "waiting_approval", f"awaiting:{approval_id}")
        await self._emit(
            event_type="tool.approval_required",
            agent_id=agent_id,
            session_id=session_id,
            run_id=run_id,
            task_id=task_id,
            payload={
                "approvalId": approval_id,
                "scope": classified.scope,
                "riskClass": classified.risk_class,
                "summary": classified.summary,
                "targetPaths": classified.canonical_targets,
                "commandDigest": classified.command_digest,
                "actionDigest": classified.action_digest,
                "expiresAt": created.get("expiresAt"),
            },
        )

        row = await self._wait_for_decision(approval_id, ttl_s=approval_ttl_s)
        if row is None:
            try:
                await self._supervisor.db_decide_approval(
                    approval_id, "expired", decided_by="timeout_policy", now_iso=_iso(_utc_now())
                )
            except Exception:
                pass
            await self._try_transition_agent(agent_id, "working", f"approval_expired:{approval_id}")
            await self._emit(
                event_type="tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={"approvalId": approval_id, "reason": "Approval timed out"},
            )
            return select_acp_permission_outcome(options, allow=False)

        if row.get("decision") != "approved":
            await self._try_transition_agent(agent_id, "working", f"approval_denied:{approval_id}")
            await self._emit(
                event_type="tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={
                    "approvalId": approval_id,
                    "decision": row.get("decision"),
                    "decidedBy": row.get("decidedBy"),
                    "actionDigest": classified.action_digest,
                },
            )
            return select_acp_permission_outcome(options, allow=False)

        try:
            consumed = await self.consume_approved_action(
                approval_id=approval_id,
                agent_id=agent_id,
                session_id=session_id,
                workspace_root=workspace_root,
                action_digest=classified.action_digest,
            )
        except Exception as exc:
            await self._try_transition_agent(agent_id, "working", f"approval_consume_failed:{approval_id}")
            await self._emit(
                event_type="tool.denied",
                agent_id=agent_id,
                session_id=session_id,
                run_id=run_id,
                task_id=task_id,
                payload={"approvalId": approval_id, "reason": f"Consumption rejected: {exc}"},
            )
            return select_acp_permission_outcome(options, allow=False)

        outcome = select_acp_permission_outcome(options, allow=True)
        await self._try_transition_agent(agent_id, "working", f"approval_consumed:{approval_id}")
        await self._emit(
            event_type="tool.approved",
            agent_id=agent_id,
            session_id=session_id,
            run_id=run_id,
            task_id=task_id,
            payload={
                "approvalId": approval_id,
                "actionDigest": classified.action_digest,
                "consumedAt": consumed.get("consumedAt"),
                "allowAlwaysPermitted": False,
            },
        )
        return outcome

    def make_acp_permission_callback(
        self,
        *,
        agent: dict[str, Any],
        run_id: str,
        session_id: str,
        workspace_root: str,
        task_id: str | None = None,
        monitor: ExecutionMonitor | None = None,
        approval_ttl_s: float = 300.0,
    ):
        async def _callback(req_payload: dict[str, Any]) -> dict[str, Any]:
            return await self.evaluate_and_gate_acp_permission(
                agent=agent,
                run_id=run_id,
                session_id=session_id,
                workspace_root=workspace_root,
                req_payload=req_payload,
                task_id=task_id,
                monitor=monitor,
                approval_ttl_s=approval_ttl_s,
            )

        return _callback


approval_gate = ApprovalGateService()
