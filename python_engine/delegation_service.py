"""Phase 7 Dependency-Aware Delegation Engine & Resource Admission Control."""

from __future__ import annotations

import asyncio
import ctypes
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import sys
from typing import Any, Callable
import uuid

from mailbox import MailboxService
from subagent_manager import SubagentExecutionOutcome, SubagentManager
from supervisor_client import SupervisorClientProtocol
from team_board import TeamBoardService
from workspace_isolation import PreparedWorkspace, WorkspaceIsolationManager

DEFAULT_MIN_FREE_RAM_MB = 768.0


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read_system_memory_status() -> dict[str, float]:
    """Read host physical memory status without external psutil dependency."""
    if sys.platform != "win32":
        return {"availableMb": 4096.0, "totalMb": 8192.0, "memoryLoadPct": 50.0}

    class _MemoryStatusEx(ctypes.Structure):
        _fields_ = [
            ("dwLength", ctypes.c_ulong),
            ("dwMemoryLoad", ctypes.c_ulong),
            ("ullTotalPhys", ctypes.c_ulonglong),
            ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong),
            ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong),
            ("ullAvailVirtual", ctypes.c_ulonglong),
            ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    stat = _MemoryStatusEx()
    stat.dwLength = ctypes.sizeof(_MemoryStatusEx)
    ok = ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
    if not ok:
        return {"availableMb": 2048.0, "totalMb": 8192.0, "memoryLoadPct": 50.0}
    return {
        "availableMb": round(stat.ullAvailPhys / (1024.0 * 1024.0), 1),
        "totalMb": round(stat.ullTotalPhys / (1024.0 * 1024.0), 1),
        "memoryLoadPct": float(stat.dwMemoryLoad),
    }


@dataclass
class DelegationTaskSpec:
    spec_id: str
    title: str
    objective: str
    role_profile_id: str = "researcher"
    depends_on: list[str] = field(default_factory=list)
    read_only: bool = True
    write_scope: list[str] = field(default_factory=list)
    prefer_worktree: bool = True
    adapter: str | None = None
    provider_id: str | None = None
    model: str | None = None
    acceptance_criteria: str = ""
    requires_tests: bool = False
    test_command: list[str] | None = None
    authorize_test_run: bool = False
    budget_tokens: int = 24_000
    max_retries: int = 1
    timeout_s: float = 180.0
    priority: int = 2
    idempotency_key: str | None = None
    shared_context_notes: list[str] = field(default_factory=list)
    parent_task_id: str | None = None


class ResourceAdmissionController:
    """Enforces bounded worker concurrency, host RAM floor & global/root token budgets."""

    def __init__(
        self,
        *,
        max_concurrent_workers: int = 2,
        min_free_ram_mb: float = DEFAULT_MIN_FREE_RAM_MB,
        global_token_budget: int | None = None,
        global_usd_budget: float | None = None,
        memory_probe_fn: Callable[[], dict[str, float]] = read_system_memory_status,
    ) -> None:
        self.max_concurrent_workers = max(1, min(8, int(max_concurrent_workers)))
        self.min_free_ram_mb = float(max(0.0, min_free_ram_mb))
        self.global_token_budget = global_token_budget
        self.global_usd_budget = global_usd_budget
        self._memory_probe_fn = memory_probe_fn
        self.tokens_consumed = 0
        self.usd_consumed = 0.0

    def record_consumption(self, usage: dict[str, Any] | None) -> None:
        if not usage:
            return
        tok = usage.get("totalTokens")
        if isinstance(tok, (int, float)) and tok > 0:
            self.tokens_consumed += int(tok)
        cost = usage.get("costUsd")
        if isinstance(cost, (int, float)) and cost > 0:
            self.usd_consumed += float(cost)

    def check_budget(self) -> tuple[bool, str | None]:
        if self.global_token_budget is not None and self.tokens_consumed >= self.global_token_budget:
            return False, f"Global token budget exhausted ({self.tokens_consumed}/{self.global_token_budget})"
        if self.global_usd_budget is not None and self.usd_consumed >= self.global_usd_budget:
            return False, f"Global USD budget exhausted (${self.usd_consumed:.4f}/${self.global_usd_budget:.4f})"
        return True, None

    def can_admit(self, *, active_count: int, adapter: str | None = None) -> tuple[bool, str]:
        if active_count >= self.max_concurrent_workers:
            return False, f"Concurrency cap ({self.max_concurrent_workers}) reached"
        budget_ok, budget_reason = self.check_budget()
        if not budget_ok:
            return False, str(budget_reason)
        # Apply free RAM floor before admitting a 2nd+ heavy external CLI tree
        if active_count >= 1 and adapter and adapter != "gateway_api":
            mem = self._memory_probe_fn()
            avail = float(mem.get("availableMb", 2048.0))
            if avail < self.min_free_ram_mb:
                return False, f"Host memory headroom low ({avail:.0f} MiB < {self.min_free_ram_mb:.0f} MiB)"
        return True, "admitted"


def validate_spec_dag(specs: list[DelegationTaskSpec]) -> dict[str, DelegationTaskSpec]:
    """Ensure all dependency IDs exist and the task graph is strictly acyclic."""
    by_id: dict[str, DelegationTaskSpec] = {}
    for spec in specs:
        if spec.spec_id in by_id:
            raise ValueError(f"Duplicate delegation spec_id '{spec.spec_id}'")
        by_id[spec.spec_id] = spec

    for spec in specs:
        for dep in spec.depends_on:
            if dep not in by_id:
                raise ValueError(f"Delegation task '{spec.spec_id}' depends on unknown spec '{dep}'")

    visiting: set[str] = set()
    visited: set[str] = set()

    def _dfs(node_id: str) -> None:
        if node_id in visited:
            return
        if node_id in visiting:
            raise ValueError(f"Cycle detected in delegation dependency graph at '{node_id}'")
        visiting.add(node_id)
        for dep in by_id[node_id].depends_on:
            _dfs(dep)
        visiting.remove(node_id)
        visited.add(node_id)

    for sid in by_id:
        _dfs(sid)
    return by_id


class DelegationService:
    """Orchestrates parallel & dependency-ordered child task execution with verification."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        subagents: SubagentManager,
        team_board: TeamBoardService | None = None,
        mailbox: MailboxService | None = None,
        workspaces: WorkspaceIsolationManager | None = None,
        admission: ResourceAdmissionController | None = None,
    ) -> None:
        self._sup = supervisor
        self._subagents = subagents
        self._board = team_board or TeamBoardService(supervisor=supervisor)
        self._mailbox = mailbox or MailboxService(supervisor)
        self._workspaces = workspaces or WorkspaceIsolationManager(supervisor)
        self._admission = admission or ResourceAdmissionController()
        self._active_batches: dict[str, list[str]] = {}  # batch_id -> activation_ids

    async def _emit_delegation_event(
        self,
        *,
        event_type: str,
        parent_agent_id: str,
        batch_id: str,
        task_id: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "eventId": f"evt-del-{uuid.uuid4().hex[:12]}",
                    "schemaVersion": 1,
                    "correlationId": batch_id,
                    "agentId": parent_agent_id,
                    "runId": None,
                    "sessionId": None,
                    "taskId": task_id,
                    "eventType": event_type,
                    "source": "delegation_service",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(payload or {}, ensure_ascii=False),
                    "redacted": False,
                }
            )
        except Exception:
            pass

    async def delegate_single(
        self,
        *,
        parent_agent_id: str,
        spec: DelegationTaskSpec,
        workspace_root: str,
    ) -> dict[str, Any]:
        return await self.delegate_batch(
            parent_agent_id=parent_agent_id,
            specs=[spec],
            workspace_root=workspace_root,
        )

    async def delegate_batch(
        self,
        *,
        parent_agent_id: str,
        specs: list[DelegationTaskSpec],
        workspace_root: str,
        batch_id: str | None = None,
    ) -> dict[str, Any]:
        """Execute a DAG of bounded subtasks concurrently where dependencies allow."""
        if not specs:
            return {"batchId": batch_id or f"batch-{uuid.uuid4().hex[:8]}", "status": "completed", "results": {}}

        if not self._subagents.is_delegation_enabled():
            raise RuntimeError("Forbidden: Global delegation kill switch is active")

        by_id = validate_spec_dag(specs)
        bid = batch_id or f"batch-{uuid.uuid4().hex[:10]}"
        self._active_batches[bid] = []

        canon_ws = str((await self._sup.canonicalize_workspace(workspace_root))["workspaceRoot"])
        parent_hier = await self._sup.db_get_agent_hierarchy(parent_agent_id)
        if parent_hier is None and parent_agent_id == "agent-ceo-root" and hasattr(self._subagents, "ensure_ceo"):
            await self._subagents.ensure_ceo(workspace_root=canon_ws, preferred_id="agent-ceo-root")
            parent_hier = await self._sup.db_get_agent_hierarchy(parent_agent_id)
        root_agent_id = str((parent_hier or {}).get("rootAgentId") or parent_agent_id)

        await self._emit_delegation_event(
            event_type="delegation.requested",
            parent_agent_id=parent_agent_id,
            batch_id=bid,
            payload={"specCount": len(specs), "specIds": [s.spec_id for s in specs]},
        )

        # Create canonical tasks first (in dependency order) so task IDs and dependencies exist durably
        task_ids_by_spec: dict[str, str] = {}
        ordered_specs = sorted(specs, key=lambda s: (len(s.depends_on), -s.priority))
        for spec in ordered_specs:
            canonical_deps = [task_ids_by_spec[d] for d in spec.depends_on if d in task_ids_by_spec]
            created = await self._board.create_team_task(
                task_id=f"{bid}-{spec.spec_id}"[:80],
                title=spec.title,
                description=spec.objective,
                root_agent_id=root_agent_id,
                team_id=root_agent_id,
                parent_task_id=spec.parent_task_id,
                workspace_root=canon_ws,
                dependencies=canonical_deps,
                write_scope=spec.write_scope,
                acceptance_criteria=spec.acceptance_criteria,
                priority=spec.priority,
            )
            task_ids_by_spec[spec.spec_id] = str(created["task"]["id"])

        results: dict[str, dict[str, Any]] = {}
        running_tasks: dict[str, asyncio.Task[tuple[str, dict[str, Any]]]] = {}
        wake_event = asyncio.Event()
        active_adapters_count = 0

        async def _execute_one(spec: DelegationTaskSpec) -> tuple[str, dict[str, Any]]:
            nonlocal active_adapters_count
            task_id = task_ids_by_spec[spec.spec_id]
            prepared_ws: PreparedWorkspace | None = None
            last_res: dict[str, Any] = {}
            attempts_allowed = 1 + max(0, min(2, spec.max_retries))
            child_agent_id = f"worker-{bid[-6:]}-{spec.spec_id}"[:64]

            try:
                for attempt in range(1, attempts_allowed + 1):
                    budget_ok, budget_reason = self._admission.check_budget()
                    if not budget_ok:
                        last_res = {
                            "specId": spec.spec_id,
                            "taskId": task_id,
                            "status": "budget_exhausted",
                            "summary": budget_reason,
                            "verified": False,
                            "evidence": [],
                            "usage": {},
                        }
                        break

                    act_hint = f"act-{uuid.uuid4().hex[:10]}"
                    if prepared_ws is None:
                        now_pre = utc_now_iso()
                        await self._sup.db_upsert_agent(
                            {
                                "id": child_agent_id,
                                "displayName": f"{spec.role_profile_id} ({child_agent_id[-4:]})",
                                "role": spec.role_profile_id,
                                "goal": spec.objective[:400],
                                "department": "Subagents",
                                "runtimeAdapter": spec.adapter or "gateway_api",
                                "providerId": spec.provider_id,
                                "modelPreference": spec.model,
                                "workspaceRoot": canon_ws,
                                "isolationMode": "host_supervised",
                                "state": "idle",
                                "parentAgentId": parent_agent_id,
                                "createdAt": now_pre,
                                "updatedAt": now_pre,
                            }
                        )
                        prepared_ws = await self._workspaces.prepare_workspace(
                            workspace_root=canon_ws,
                            agent_id=child_agent_id,
                            activation_id=act_hint,
                            task_id=task_id,
                            read_only=spec.read_only,
                            prefer_worktree=spec.prefer_worktree,
                            write_scope=spec.write_scope,
                            persist_activation_id=False,
                        )

                    upstream_notes = list(spec.shared_context_notes)
                    for dep_sid in spec.depends_on:
                        dep_out = results.get(dep_sid) or {}
                        if dep_out:
                            upstream_notes.append(
                                f"Upstream task '{dep_sid}' ({dep_out.get('status')}): {dep_out.get('summary', '')}"
                            )

                    objective = spec.objective
                    if attempt > 1 and last_res.get("schemaErrors"):
                        objective = (
                            f"{spec.objective}\n\n[CORRECTION RETRY {attempt}/{attempts_allowed}] "
                            f"Previous response failed schema validation ({last_res['schemaErrors']}). "
                            "Return strictly one valid JSON object matching required schema."
                        )

                    idem = (
                        f"{spec.idempotency_key}:attempt:{attempt}"
                        if spec.idempotency_key
                        else f"{bid}:{spec.spec_id}:a{attempt}"
                    )
                    resp = await self._subagents.start_activation(
                        parent_agent_id=parent_agent_id,
                        objective=objective,
                        workspace_root=canon_ws,
                        effective_workspace=prepared_ws.effective_workspace,
                        write_scope=prepared_ws.write_scope,
                        role_profile_id=spec.role_profile_id,
                        child_agent_id=child_agent_id,
                        provider_adapter=spec.adapter,
                        provider_id=spec.provider_id,
                        model=spec.model,
                        task_id=task_id,
                        idempotency_key=idem,
                        shared_context_notes=upstream_notes,
                        budget_tokens=spec.budget_tokens,
                        timeout_s=spec.timeout_s,
                        wait=False,
                    )
                    act_rec = dict(resp["activation"])
                    activation_id = str(act_rec["activationId"])
                    self._active_batches[bid].append(activation_id)

                    try:
                        await self._board.claim_task(
                            task_id=task_id,
                            activation_id=activation_id,
                            agent_id=child_agent_id,
                        )
                    except Exception:
                        pass

                    outcome: SubagentExecutionOutcome | None = await self._subagents.wait_for_child(
                        activation_id, timeout_s=spec.timeout_s + 10.0
                    )
                    if outcome is None:
                        outcome = SubagentExecutionOutcome(
                            status="failed",
                            summary="Missing activation outcome",
                            structured_result={"status": "failed", "summary": "Missing outcome"},
                        )

                    self._admission.record_consumption(outcome.usage)
                    ws_diff = await self._workspaces.inspect_changes(prepared_ws)
                    board_verdict = await self._board.complete_with_verification(
                        task_id=task_id,
                        agent_id=child_agent_id,
                        activation_id=activation_id,
                        structured_result=outcome.structured_result,
                        workspace_root=prepared_ws.effective_workspace,
                        authorize_test_run=spec.authorize_test_run,
                        test_command=spec.test_command,
                    )

                    await self._mailbox.send_message(
                        root_agent_id=root_agent_id,
                        sender_agent_id=child_agent_id,
                        recipient_agent_id=parent_agent_id,
                        task_id=task_id,
                        activation_id=activation_id,
                        message_type="completion_delivery" if outcome.status == "completed" else "failure_report",
                        payload={
                            "summary": outcome.summary,
                            "status": outcome.status,
                            "verified": board_verdict["verified"],
                            "filesChanged": ws_diff.get("changedFiles", []),
                        },
                        idempotency_key=f"msg:{activation_id}:final",
                    )

                    last_res = {
                        "specId": spec.spec_id,
                        "taskId": task_id,
                        "activationId": activation_id,
                        "childAgentId": child_agent_id,
                        "status": outcome.status,
                        "summary": outcome.summary,
                        "structuredResult": outcome.structured_result,
                        "schemaErrors": outcome.schema_errors,
                        "verified": bool(board_verdict["verified"]),
                        "taskStatus": str(board_verdict["task"].get("status") or ""),
                        "workspaceDiff": ws_diff,
                        "usage": outcome.usage,
                        "attempt": attempt,
                    }

                    # Retry ONLY on bounded schema errors or transient failure while within retry budget
                    if outcome.status == "completed" and not outcome.schema_errors:
                        break
                    if outcome.status in ("cancelled", "interrupted", "timed_out"):
                        break
                    if attempt < attempts_allowed and (outcome.schema_errors or outcome.exit_reason == "provider_error"):
                        continue
                    break

                return spec.spec_id, last_res
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                return spec.spec_id, {
                    "specId": spec.spec_id,
                    "taskId": task_id,
                    "status": "failed",
                    "summary": str(exc),
                    "verified": False,
                    "usage": {},
                }
            finally:
                active_adapters_count = max(0, active_adapters_count - 1)
                if prepared_ws is not None:
                    try:
                        await self._workspaces.release_workspace(prepared_ws)
                    except Exception:
                        pass
                wake_event.set()

        pending_ids = set(by_id.keys())
        while pending_ids or running_tasks:
            # Propagate upstream failures/cancellations to dependents immediately
            blocked_now: list[str] = []
            for sid in list(pending_ids):
                spec = by_id[sid]
                failed_deps = [
                    d
                    for d in spec.depends_on
                    if d in results and results[d].get("status") not in ("completed", "partial")
                ]
                if failed_deps:
                    blocked_now.append(sid)
                    results[sid] = {
                        "specId": sid,
                        "taskId": task_ids_by_spec[sid],
                        "status": "blocked",
                        "summary": f"Blocked by upstream failure: {failed_deps}",
                        "verified": False,
                        "usage": {},
                    }
            for sid in blocked_now:
                pending_ids.discard(sid)

            # Dispatch ready specs up to admission limits
            dispatched_any = False
            for sid in sorted(pending_ids, key=lambda x: -by_id[x].priority):
                spec = by_id[sid]
                if any(d not in results for d in spec.depends_on):
                    continue
                admitted, _reason = self._admission.can_admit(
                    active_count=len(running_tasks),
                    adapter=spec.adapter,
                )
                if not admitted:
                    continue
                pending_ids.discard(sid)
                active_adapters_count += 1
                dispatched_any = True
                t = asyncio.create_task(_execute_one(spec), name=f"del-{bid}-{sid}")
                running_tasks[sid] = t

            if not running_tasks and pending_ids and not dispatched_any:
                # Could be blocked strictly on budget exhaustion
                budget_ok, budget_reason = self._admission.check_budget()
                if not budget_ok:
                    for sid in list(pending_ids):
                        results[sid] = {
                            "specId": sid,
                            "taskId": task_ids_by_spec[sid],
                            "status": "budget_exhausted",
                            "summary": budget_reason,
                            "verified": False,
                            "usage": {},
                        }
                    pending_ids.clear()
                    break
                # Wait briefly in case external RAM or worker finishes
                await asyncio.sleep(0.05)

            if running_tasks:
                wake_event.clear()
                done_set, _ = await asyncio.wait(
                    running_tasks.values(),
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for done_t in done_set:
                    finished_sid: str | None = None
                    for k, v in list(running_tasks.items()):
                        if v is done_t:
                            finished_sid = k
                            running_tasks.pop(k, None)
                            break
                    try:
                        res_sid, payload = done_t.result()
                        results[res_sid] = payload
                    except asyncio.CancelledError:
                        if finished_sid:
                            results[finished_sid] = {
                                "specId": finished_sid,
                                "taskId": task_ids_by_spec[finished_sid],
                                "status": "cancelled",
                                "summary": "Cancelled",
                                "verified": False,
                                "usage": {},
                            }

        statuses = [str(r.get("status")) for r in results.values()]
        if all(s == "completed" for s in statuses):
            batch_status = "completed"
        elif any(s == "completed" for s in statuses):
            batch_status = "partial"
        elif all(s == "cancelled" for s in statuses):
            batch_status = "cancelled"
        else:
            batch_status = "failed"

        await self._emit_delegation_event(
            event_type="delegation.completed",
            parent_agent_id=parent_agent_id,
            batch_id=bid,
            payload={"status": batch_status, "taskCount": len(results)},
        )
        return {
            "batchId": bid,
            "status": batch_status,
            "results": results,
            "totalTokensConsumed": self._admission.tokens_consumed,
            "totalUsdConsumed": round(self._admission.usd_consumed, 6),
        }

    async def request_independent_review(
        self,
        *,
        task_id: str,
        requested_by_agent_id: str = "agent-ceo-root",
        reviewer_role_profile_id: str = "reviewer",
        workspace_root: str | None = None,
        provider_id: str | None = None,
        model: str | None = None,
        adapter: str | None = None,
        instructions: str = "",
        budget_tokens: int = 16_000,
        timeout_s: float = 120.0,
    ) -> dict[str, Any]:
        """Dispatch a read-only independent checker subagent without overwriting worker output."""
        task = await self._sup.db_get_task(task_id)
        if task is None:
            raise KeyError(f"Task '{task_id}' not found")

        ws_raw = workspace_root or str(task.get("projectWorkspace") or ".")
        canon_ws = str((await self._sup.canonicalize_workspace(ws_raw))["workspaceRoot"])
        parent_agent = str(requested_by_agent_id or "agent-ceo-root").strip() or "agent-ceo-root"

        # Hold active doing tasks at 'review' without mutating resultSummary/artifacts/ownerAgentId.
        if str(task.get("status") or "") == "doing":
            try:
                task = await self._sup.db_transition_task(
                    task_id,
                    "review",
                    now_iso=utc_now_iso(),
                )
            except Exception:
                pass

        worker_id = str(task.get("ownerAgentId") or "unassigned")
        worker_summary = str(task.get("resultSummary") or "").strip() or "(no result summary recorded)"
        criteria = str(task.get("acceptanceCriteria") or "").strip() or "(none specified)"
        artifacts_raw = str(task.get("artifactsJson") or "[]")

        objective_lines = [
            f"Independently verify task '{task.get('title')}' (ID: {task_id}) produced by '{worker_id}'.",
            "Strict rules: operate READ-ONLY, do NOT modify files, and require concrete file/test/command evidence before recommending PASS.",
            f"Acceptance Criteria:\n{criteria}",
            f"Original Task Description:\n{str(task.get('description') or '')[:2000]}",
            f"Worker Summary:\n{worker_summary[:1500]}",
            f"Worker Artifacts JSON:\n{artifacts_raw[:1000]}",
        ]
        if instructions.strip():
            objective_lines.append(f"Additional Review Focus:\n{instructions.strip()[:1000]}")

        spec_id = f"chk-{uuid.uuid4().hex[:8]}"
        review_spec = DelegationTaskSpec(
            spec_id=spec_id,
            title=f"Independent Review: {str(task.get('title') or task_id)[:90]}",
            objective="\n\n".join(objective_lines),
            role_profile_id=reviewer_role_profile_id or "reviewer",
            read_only=True,
            write_scope=[],
            prefer_worktree=False,
            adapter=adapter,
            provider_id=provider_id,
            model=model,
            acceptance_criteria=(
                "Return structured JSON with factual summary, concrete evidence paths/outputs, "
                "any blockers/findings, and risk_notes."
            ),
            budget_tokens=max(4_000, min(64_000, int(budget_tokens))),
            max_retries=0,
            timeout_s=max(10.0, min(300.0, float(timeout_s))),
            priority=max(1, min(3, int(task.get("priority") or 2))),
            parent_task_id=task_id,
        )

        batch = await self.delegate_single(
            parent_agent_id=parent_agent,
            spec=review_spec,
            workspace_root=canon_ws,
        )
        res = dict((batch.get("results") or {}).get(spec_id) or {})
        sr = dict(res.get("structuredResult") or {})
        evidence = [str(e) for e in (sr.get("evidence") or []) if str(e).strip()]
        artifacts = [str(a) for a in (sr.get("artifacts") or []) if str(a).strip()]
        blockers = [str(b) for b in (sr.get("blockers") or []) if str(b).strip()]
        risk_notes = [str(r) for r in (sr.get("risk_notes") or []) if str(r).strip()]
        findings = [str(f) for f in (sr.get("findings") or []) if str(f).strip()] or blockers or risk_notes
        schema_errors = list(res.get("schemaErrors") or [])
        checker_summary = str(res.get("summary") or sr.get("summary") or "").strip()

        raw_verdict = str(
            sr.get("verdict")
            or ("PASS" if res.get("status") == "completed" else "FAIL")
        ).strip().upper()
        if "FAIL" in raw_verdict:
            raw_verdict = "FAIL"
        elif "PASS" in raw_verdict:
            raw_verdict = "PASS"

        # Require concrete evidence or structured findings — never rubber-stamp an empty PASS.
        has_structured_evidence = bool(evidence or artifacts or findings or res.get("verified"))
        if (
            raw_verdict == "PASS"
            and res.get("status") == "completed"
            and not blockers
            and not schema_errors
            and bool(evidence or artifacts or res.get("verified"))
            and "fail" not in checker_summary.lower()[:80]
        ):
            final_verdict = "PASS"
        else:
            final_verdict = "FAIL"

        review_record = {
            "reviewTaskId": res.get("taskId"),
            "batchId": batch.get("batchId"),
            "activationId": res.get("activationId"),
            "reviewerAgentId": res.get("childAgentId"),
            "roleProfileId": reviewer_role_profile_id or "reviewer",
            "readOnly": True,
            "rawVerdict": raw_verdict,
            "verdict": final_verdict,
            "hasStructuredEvidence": has_structured_evidence,
            "insufficientEvidence": raw_verdict == "PASS" and not bool(evidence or artifacts or res.get("verified")),
            "summary": checker_summary,
            "findings": findings,
            "evidence": evidence,
            "artifacts": artifacts,
            "schemaErrors": schema_errors,
            "checkedAt": utc_now_iso(),
            "awaitsHumanApproval": True,
        }

        # Attach review findings to task evidence WITHOUT overwriting worker output/artifacts/verification.
        try:
            meta = await self._sup.db_get_team_task_meta(task_id)
            raw_ev = (meta or {}).get("evidenceJson") or task.get("evidenceJson") or "{}"
            try:
                parsed_ev = json.loads(str(raw_ev))
                if not isinstance(parsed_ev, dict):
                    parsed_ev = {"workerEvidence": parsed_ev}
            except Exception:
                parsed_ev = {}
            parsed_ev["checkerReview"] = review_record
            await self._sup.db_update_team_task_meta(
                {
                    "taskId": task_id,
                    "evidenceJson": json.dumps(parsed_ev, ensure_ascii=False),
                }
            )
        except Exception:
            pass

        await self._emit_delegation_event(
            event_type="task.review.completed",
            parent_agent_id=parent_agent,
            batch_id=str(batch.get("batchId") or spec_id),
            task_id=task_id,
            payload={
                "reviewTaskId": review_record["reviewTaskId"],
                "reviewerAgentId": review_record["reviewerAgentId"],
                "verdict": final_verdict,
                "hasStructuredEvidence": has_structured_evidence,
                "awaitsHumanApproval": True,
            },
        )
        return {
            "ok": True,
            "parentTaskId": task_id,
            "review": review_record,
            "task": await self._sup.db_get_task(task_id),
        }

    async def cancel_batch(self, batch_id: str) -> dict[str, Any]:
        aids = list(self._active_batches.get(batch_id, []))
        cancelled: list[str] = []
        for aid in aids:
            res = await self._subagents.cancel_child(aid, include_descendants=True)
            cancelled.extend(res.get("cancelledIds", []))
        return {"ok": True, "batchId": batch_id, "cancelledIds": cancelled}
