"""Phase 7 Canonical Team Task Board (reusing Phase 5 tasks + Phase 7 optimistic claims)."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any
import uuid

from lifecycle import LifecycleStore, LifecycleTransitionError
from supervisor_client import SupervisorClientProtocol
from verifier import CompletionVerifier


def detect_dependency_cycle(
    existing_tasks: list[dict[str, Any]],
    new_task_id: str,
    new_deps: list[str],
) -> bool:
    """Detect whether adding new_task_id -> new_deps introduces a cycle in task dependencies."""
    adj: dict[str, list[str]] = {}
    for row in existing_tasks:
        tid = str(row.get("id") or "")
        if not tid:
            continue
        raw_deps = row.get("dependenciesJson") or "[]"
        try:
            parsed = json.loads(str(raw_deps))
            adj[tid] = [str(d) for d in parsed] if isinstance(parsed, list) else []
        except Exception:
            adj[tid] = []
    adj[new_task_id] = list(new_deps)

    visiting: set[str] = set()
    visited: set[str] = set()

    def _dfs(node: str) -> bool:
        if node in visiting:
            return True
        if node in visited:
            return False
        visiting.add(node)
        for nxt in adj.get(node, ()):
            if _dfs(nxt):
                return True
        visiting.remove(node)
        visited.add(node)
        return False

    return _dfs(new_task_id)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class TeamBoardService:
    """Shared task coordination atop Phase 5 canonical tasks and Rust Phase 7 leases."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        lifecycle: LifecycleStore | None = None,
        verifier: CompletionVerifier | None = None,
    ) -> None:
        self._sup = supervisor
        self._lifecycle = lifecycle or LifecycleStore(supervisor)
        self._verifier = verifier or CompletionVerifier()

    async def _emit_team_event(
        self,
        *,
        event_type: str,
        agent_id: str,
        task_id: str,
        payload: dict[str, Any],
    ) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "eventId": f"evt-team-{uuid.uuid4().hex[:12]}",
                    "schemaVersion": 1,
                    "correlationId": task_id,
                    "agentId": agent_id,
                    "runId": None,
                    "sessionId": None,
                    "taskId": task_id,
                    "eventType": event_type,
                    "source": "team_board",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(payload, ensure_ascii=False),
                    "redacted": False,
                }
            )
        except Exception:
            pass

    async def create_team_task(
        self,
        *,
        task_id: str | None = None,
        title: str,
        description: str,
        root_agent_id: str,
        team_id: str | None = None,
        parent_task_id: str | None = None,
        owner_agent_id: str | None = None,
        workspace_root: str = ".",
        dependencies: list[str] | None = None,
        write_scope: list[str] | None = None,
        acceptance_criteria: str = "",
        expected_output_schema: dict[str, Any] | None = None,
        priority: int = 2,
        execution_mode: str = "direct",
    ) -> dict[str, Any]:
        canon_ws = str((await self._sup.canonicalize_workspace(workspace_root))["workspaceRoot"])
        tid = task_id or f"task-{uuid.uuid4().hex[:10]}"
        deps = list(dict.fromkeys(str(d) for d in (dependencies or []) if str(d).strip()))

        existing_tasks = await self._sup.db_list_tasks(limit=300)
        if deps and detect_dependency_cycle(existing_tasks, tid, deps):
            raise ValueError(f"Dependency cycle detected when creating team task '{tid}'")

        now_iso = utc_now_iso()
        await self._sup.db_upsert_task(
            {
                "id": tid,
                "title": title.strip()[:160],
                "description": description.strip()[:8000],
                "acceptanceCriteria": acceptance_criteria.strip()[:2000],
                "ownerAgentId": owner_agent_id,
                "parentTaskId": parent_task_id,
                "priority": int(priority),
                "status": "todo",
                "executionMode": execution_mode,
                "dependenciesJson": json.dumps(deps),
                "projectWorkspace": canon_ws,
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
        )
        meta = await self._sup.db_update_team_task_meta(
            {
                "taskId": tid,
                "teamId": team_id or root_agent_id,
                "rootAgentId": root_agent_id,
                "assignedWorkspace": canon_ws,
                "writeScopeJson": json.dumps(list(write_scope or [])),
                "expectedOutputSchemaJson": (
                    json.dumps(expected_output_schema) if expected_output_schema else None
                ),
                "ownerAgentId": owner_agent_id,
            }
        )
        return {"task": await self._sup.db_get_task(tid), "teamMeta": meta}

    async def check_dependencies(self, task_id: str) -> dict[str, Any]:
        task = await self._sup.db_get_task(task_id)
        if task is None:
            raise RuntimeError(f"Task '{task_id}' not found")
        deps: list[str] = []
        try:
            loaded = json.loads(str(task.get("dependenciesJson") or "[]"))
            if isinstance(loaded, list):
                deps = [str(d) for d in loaded]
        except Exception:
            deps = []

        if not deps:
            return {"ready": True, "blockingIds": [], "failedBlockers": []}

        all_tasks = {str(t["id"]): t for t in await self._sup.db_list_tasks(limit=400)}
        blocking: list[str] = []
        failed_blockers: list[str] = []
        for dep_id in deps:
            dep_task = all_tasks.get(dep_id)
            if dep_task is None:
                blocking.append(dep_id)
                continue
            st = str(dep_task.get("status") or "")
            if st in ("failed", "cancelled"):
                failed_blockers.append(dep_id)
                blocking.append(dep_id)
            elif st != "done":
                blocking.append(dep_id)

        return {
            "ready": len(blocking) == 0,
            "blockingIds": blocking,
            "failedBlockers": failed_blockers,
        }

    async def claim_task(
        self,
        *,
        task_id: str,
        activation_id: str,
        agent_id: str,
        lease_expires_at: str | None = None,
    ) -> dict[str, Any]:
        dep_state = await self.check_dependencies(task_id)
        if not dep_state["ready"]:
            await self._emit_team_event(
                event_type="team.task.blocked",
                agent_id=agent_id,
                task_id=task_id,
                payload={"blockingIds": dep_state["blockingIds"], "failedBlockers": dep_state["failedBlockers"]},
            )
            raise RuntimeError(f"Blocked: Task '{task_id}' waits on dependencies {dep_state['blockingIds']}")

        meta = await self._sup.db_get_team_task_meta(task_id)
        if meta is None:
            raise RuntimeError(f"Team task '{task_id}' not found")
        expected_rev = int(meta.get("revision") or 1)
        claimed = await self._sup.db_claim_task(
            {
                "taskId": task_id,
                "activationId": activation_id,
                "agentId": agent_id,
                "expectedRevision": expected_rev,
                "leaseExpiresAt": lease_expires_at,
            }
        )
        task_cur = await self._sup.db_get_task(task_id)
        if task_cur and task_cur.get("status") in ("todo", "queued", "blocked", "review"):
            try:
                await self._lifecycle.transition_task(task_id, "doing")
            except LifecycleTransitionError:
                pass
        await self._emit_team_event(
            event_type="team.task.claimed",
            agent_id=agent_id,
            task_id=task_id,
            payload={"activationId": activation_id, "revision": claimed.get("revision")},
        )
        return claimed

    async def release_claim(self, *, task_id: str, activation_id: str) -> dict[str, Any]:
        return await self._sup.db_release_task_claim(task_id, activation_id)

    async def reassign_task(
        self,
        *,
        task_id: str,
        new_owner_agent_id: str,
        actor_agent_id: str,
        previous_activation_id: str | None = None,
    ) -> dict[str, Any]:
        if previous_activation_id:
            try:
                await self._sup.db_release_task_claim(task_id, previous_activation_id)
            except Exception:
                pass
        meta = await self._sup.db_update_team_task_meta(
            {"taskId": task_id, "ownerAgentId": new_owner_agent_id}
        )
        await self._emit_team_event(
            event_type="team.task.reassigned",
            agent_id=actor_agent_id,
            task_id=task_id,
            payload={"newOwnerAgentId": new_owner_agent_id},
        )
        return meta

    async def complete_with_verification(
        self,
        *,
        task_id: str,
        agent_id: str,
        activation_id: str,
        structured_result: dict[str, Any],
        workspace_root: str | None = None,
        authorize_test_run: bool = False,
        test_command: list[str] | None = None,
    ) -> dict[str, Any]:
        """Verify evidence rather than trusting 'done'; record evidence & update canonical status."""
        task = await self._sup.db_get_task(task_id)
        if task is None:
            raise RuntimeError(f"Task '{task_id}' not found")

        status_claimed = str(structured_result.get("status") or "failed")
        evidence_items = list(structured_result.get("evidence") or [])
        artifacts = [str(a) for a in (structured_result.get("artifacts") or [])]
        files_changed = [str(f) for f in (structured_result.get("files_changed") or [])]
        tests = list(structured_result.get("tests") or [])
        summary = str(structured_result.get("summary") or "").strip()

        ws = workspace_root or str(task.get("projectWorkspace") or ".")
        verification_report = None
        if ws and ws != ".":
            verification_report = await self._verifier.verify_task_completion(
                task=task,
                workspace_root=ws,
                process_exit_code=0 if status_claimed in ("completed", "partial") else 1,
                stop_reason="completed" if status_claimed in ("completed", "partial") else "failed",
                artifacts=artifacts,
                test_command=test_command,
                authorize_test_run=authorize_test_run,
            )

        # Require at least concrete summary + (evidence or verified artifacts or verified tests or changed files)
        has_verifiable_evidence = bool(
            evidence_items
            or artifacts
            or files_changed
            or any(isinstance(t, dict) and t.get("exit_code") == 0 for t in tests)
            or (verification_report and (verification_report.tests_passed is True or verification_report.verified_artifacts))
        )

        failed_tests = [
            t for t in tests if isinstance(t, dict) and (t.get("passed") is False or (t.get("exit_code") not in (None, 0)))
        ]
        if status_claimed == "failed" or failed_tests or (verification_report and verification_report.tests_passed is False):
            target_status = "failed"
        elif status_claimed in ("blocked", "cancelled", "timed_out"):
            target_status = "blocked" if status_claimed == "blocked" else "failed"
        elif not summary or not has_verifiable_evidence:
            # Cannot self-certify 'done' without concrete evidence — hold at review!
            target_status = "review"
        elif verification_report is not None and not verification_report.passed and verification_report.recommended_status == "review":
            target_status = "review"
        else:
            target_status = "done"

        evidence_payload = {
            "activationId": activation_id,
            "agentId": agent_id,
            "structuredResult": structured_result,
            "verificationReport": verification_report.to_dict() if verification_report else None,
            "hasVerifiableEvidence": has_verifiable_evidence,
        }
        await self._sup.db_update_team_task_meta(
            {"taskId": task_id, "evidenceJson": json.dumps(evidence_payload, ensure_ascii=False)}
        )

        updated_task = task
        try:
            updated_task = await self._lifecycle.transition_task(
                task_id,
                target_status,  # type: ignore[arg-type]
                result_summary=summary or status_claimed,
                artifacts=artifacts or files_changed,
                verification=evidence_payload,
            )
        except LifecycleTransitionError:
            pass

        try:
            await self._sup.db_release_task_claim(task_id, activation_id)
        except Exception:
            pass

        await self._emit_team_event(
            event_type="team.task.completed" if target_status == "done" else "team.task.blocked",
            agent_id=agent_id,
            task_id=task_id,
            payload={"status": target_status, "hasEvidence": has_verifiable_evidence},
        )
        return {"task": updated_task, "evidence": evidence_payload, "verified": target_status == "done"}
