"""Phase 7 Delegation Engine, DAG Dependencies & CEO Orchestration Tests (P7-03)."""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from ceo_orchestrator import CeoOrchestrator  # noqa: E402
from delegation_service import (  # noqa: E402
    DelegationService,
    DelegationTaskSpec,
    ResourceAdmissionController,
    validate_spec_dag,
)
from mailbox import MailboxService  # noqa: E402
from subagent_manager import GatewayLlmSubagentProvider, SubagentManager  # noqa: E402
from team_board import TeamBoardService  # noqa: E402
from workspace_isolation import WorkspaceIsolationManager  # noqa: E402


class _FullPhase7StubSupervisor:
    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace
        self.agents: dict[str, dict[str, Any]] = {}
        self.hierarchies: dict[str, dict[str, Any]] = {}
        self.profiles: dict[str, dict[str, Any]] = {
            "researcher": {
                "id": "researcher",
                "name": "researcher",
                "displayRole": "Researcher",
                "instructions": "Inspect architecture.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": "[\"project\"]",
                "allowedSkillsJson": "[]",
                "capabilityProfileJson": "{}",
                "workspacePolicyJson": "{}",
                "approvalPolicy": "read_only",
                "budgetProfileJson": "{\"maxTokens\":10000}",
                "enabled": True,
            },
            "reviewer": {
                "id": "reviewer",
                "name": "reviewer",
                "displayRole": "Reviewer",
                "instructions": "Review security & performance.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": "[\"project\"]",
                "allowedSkillsJson": "[]",
                "capabilityProfileJson": "{}",
                "workspacePolicyJson": "{}",
                "approvalPolicy": "read_only",
                "budgetProfileJson": "{\"maxTokens\":10000}",
                "enabled": True,
            },
            "tester": {
                "id": "tester",
                "name": "tester",
                "displayRole": "Tester",
                "instructions": "Verify tests.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": "[\"project\"]",
                "allowedSkillsJson": "[]",
                "capabilityProfileJson": "{}",
                "workspacePolicyJson": "{}",
                "approvalPolicy": "read_only",
                "budgetProfileJson": "{\"maxTokens\":10000}",
                "enabled": True,
            },
        }
        self.activations: dict[str, dict[str, Any]] = {}
        self.idem_act: dict[str, str] = {}
        self.tasks: dict[str, dict[str, Any]] = {}
        self.team_meta: dict[str, dict[str, Any]] = {}
        self.messages: list[dict[str, Any]] = []
        self.idem_msg: dict[str, dict[str, Any]] = {}
        self.leases: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []
        self.usage: list[dict[str, Any]] = []

    async def canonicalize_workspace(self, workspace_root: str, target_path: str | None = None) -> dict[str, Any]:
        return {"workspaceRoot": str(self.workspace)}

    async def db_seed_role_profiles(self) -> list[dict[str, Any]]:
        return list(self.profiles.values())

    async def db_get_role_profile(self, profile_id: str) -> dict[str, Any] | None:
        return self.profiles.get(profile_id)

    async def db_ensure_root_ceo(self, payload: dict[str, Any]) -> dict[str, Any]:
        cid = payload.get("preferredId") or "agent-ceo-root"
        if cid not in self.hierarchies:
            self.hierarchies[cid] = {
                "agentId": cid,
                "displayName": "Atelier CEO",
                "role": "ceo",
                "runtimeAdapter": "gateway_api",
                "workspaceRoot": str(self.workspace),
                "state": "ready",
                "isRoot": True,
                "parentAgentId": None,
                "rootAgentId": cid,
                "depth": 0,
                "delegationPolicyJson": "{\"enabled\":true,\"maxSpawnDepth\":1,\"maxConcurrentChildren\":2,\"allowSiblingMessages\":true}",
                "usageBudgetJson": "{}",
            }
        return dict(self.hierarchies[cid])

    async def db_get_agent_hierarchy(self, agent_id: str) -> dict[str, Any] | None:
        h = self.hierarchies.get(agent_id)
        return dict(h) if h else None

    async def db_set_agent_hierarchy(self, payload: dict[str, Any]) -> dict[str, Any]:
        aid = payload["agentId"]
        cur = dict(self.hierarchies.get(aid) or {"agentId": aid})
        cur.update(payload)
        self.hierarchies[aid] = cur
        return dict(cur)

    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]:
        aid = agent["id"]
        self.agents[aid] = dict(agent)
        if aid not in self.hierarchies:
            self.hierarchies[aid] = {
                "agentId": aid,
                "displayName": agent.get("displayName", aid),
                "role": agent.get("role", "subagent"),
                "runtimeAdapter": agent.get("runtimeAdapter", "gateway_api"),
                "workspaceRoot": agent.get("workspaceRoot", str(self.workspace)),
                "state": agent.get("state", "ready"),
                "isRoot": False,
                "parentAgentId": agent.get("parentAgentId"),
                "rootAgentId": "agent-ceo-root",
                "depth": 1,
                "delegationPolicyJson": "{}",
            }
        return dict(agent)

    async def db_create_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        idem = payload.get("idempotencyKey")
        if idem and idem in self.idem_act:
            return {"ok": True, "activation": dict(self.activations[self.idem_act[idem]]), "deduplicated": True}
        aid = payload.get("activationId") or f"act-{len(self.activations)+1}"
        parent = self.hierarchies[payload["parentAgentId"]]
        rec = {
            **payload,
            "activationId": aid,
            "rootAgentId": parent.get("rootAgentId") or payload["parentAgentId"],
            "depth": int(parent.get("depth", 0)) + 1,
            "status": payload.get("initialStatus") or "queued",
        }
        self.activations[aid] = rec
        if idem:
            self.idem_act[idem] = aid
        return {"ok": True, "activation": dict(rec), "deduplicated": False}

    async def db_get_subagent_activation(self, activation_id: str) -> dict[str, Any] | None:
        a = self.activations.get(activation_id)
        return dict(a) if a else None

    async def db_list_subagent_activations(self, **kwargs: Any) -> list[dict[str, Any]]:
        return [dict(x) for x in self.activations.values()]

    async def db_transition_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        rec = self.activations[payload["activationId"]]
        rec["status"] = payload["nextStatus"]
        for k in ("exitReason", "resultJson", "usageJson", "sessionId", "runId"):
            if k in payload and payload[k] is not None:
                rec[k] = payload[k]
        return dict(rec)

    async def db_heartbeat_subagent_activation(self, activation_id: str) -> dict[str, Any]:
        return dict(self.activations[activation_id])

    async def db_upsert_task(self, task: dict[str, Any]) -> dict[str, Any]:
        tid = task["id"]
        self.tasks[tid] = dict(task)
        if tid not in self.team_meta:
            self.team_meta[tid] = {"taskId": tid, "revision": 1, "status": task["status"]}
        return dict(task)

    async def db_get_task(self, task_id: str) -> dict[str, Any] | None:
        t = self.tasks.get(task_id)
        return dict(t) if t else None

    async def db_list_tasks(self, limit: int = 200) -> list[dict[str, Any]]:
        return [dict(t) for t in self.tasks.values()][:limit]

    async def db_transition_task(self, task_id: str, next_status: str, **kwargs: Any) -> dict[str, Any]:
        t = self.tasks[task_id]
        t["status"] = next_status
        for k, v in kwargs.items():
            if v is not None:
                t[k] = v
        if task_id in self.team_meta:
            self.team_meta[task_id]["status"] = next_status
        return dict(t)

    async def db_get_team_task_meta(self, task_id: str) -> dict[str, Any] | None:
        m = self.team_meta.get(task_id)
        return dict(m) if m else None

    async def db_update_team_task_meta(self, payload: dict[str, Any]) -> dict[str, Any]:
        tid = payload["taskId"]
        m = dict(self.team_meta.get(tid) or {"taskId": tid, "revision": 1, "status": "todo"})
        m.update({k: v for k, v in payload.items() if v is not None})
        m["revision"] = int(m.get("revision", 1)) + 1
        self.team_meta[tid] = m
        return dict(m)

    async def db_claim_task(self, payload: dict[str, Any]) -> dict[str, Any]:
        tid = payload["taskId"]
        m = self.team_meta[tid]
        if int(m["revision"]) != int(payload["expectedRevision"]):
            raise RuntimeError("Conflict: revision mismatch")
        m["claimedByActivationId"] = payload["activationId"]
        m["ownerAgentId"] = payload["agentId"]
        m["revision"] += 1
        return dict(m)

    async def db_release_task_claim(self, task_id: str, activation_id: str) -> dict[str, Any]:
        m = self.team_meta[task_id]
        m["claimedByActivationId"] = None
        m["revision"] += 1
        return dict(m)

    async def db_acquire_workspace_lease(self, payload: dict[str, Any]) -> dict[str, Any]:
        lid = f"lease-{len(self.leases)+1}"
        rec = {**payload, "id": lid, "status": "active"}
        self.leases[lid] = rec
        return dict(rec)

    async def db_release_workspace_lease(self, lease_id: str, next_status: str | None = None) -> dict[str, Any]:
        rec = self.leases[lease_id]
        rec["status"] = next_status or "released"
        return dict(rec)

    async def db_send_agent_message(self, payload: dict[str, Any]) -> dict[str, Any]:
        idem = payload.get("idempotencyKey")
        if idem and idem in self.idem_msg:
            return {"ok": True, "message": dict(self.idem_msg[idem]), "deduplicated": True}
        msg = {**payload, "id": f"msg-{len(self.messages)+1}", "deliveryState": "pending", "hops": int(payload.get("hops") or 0)}
        self.messages.append(msg)
        if idem:
            self.idem_msg[idem] = msg
        return {"ok": True, "message": dict(msg), "deduplicated": False}

    async def db_list_agent_messages(self, **kwargs: Any) -> list[dict[str, Any]]:
        out = list(self.messages)
        if kwargs.get("recipient_agent_id"):
            out = [m for m in out if m.get("recipientAgentId") == kwargs["recipient_agent_id"]]
        return [dict(m) for m in out]

    async def db_transition_agent_message(self, message_id: str, action: str, error_detail: str | None = None) -> dict[str, Any]:
        for m in self.messages:
            if m["id"] == message_id:
                m["deliveryState"] = action
                return dict(m)
        raise KeyError(message_id)

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}

    async def db_record_usage(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.usage.append(dict(payload))
        return dict(payload)


class DelegationAndCeoTests(unittest.IsolatedAsyncioTestCase):
    async def test_parallel_batch_concurrency_cap_and_dependency_dag(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _FullPhase7StubSupervisor(Path(td))
            active_now = 0
            peak_concurrency = 0
            order: list[str] = []

            async def _worker_fn(req: Any) -> dict[str, Any]:
                nonlocal active_now, peak_concurrency
                active_now += 1
                peak_concurrency = max(peak_concurrency, active_now)
                try:
                    await asyncio.sleep(0.05)
                    txt = json.dumps(req.messages)
                    if "DEP_TASK" in txt:
                        order.append("dep")
                    elif "TASK_FAIL" in txt:
                        order.append("fail")
                        return {
                            "content": json.dumps({
                                "status": "failed",
                                "summary": "Simulated failure",
                                "artifacts": [],
                                "files_changed": [],
                                "tests": [],
                                "evidence": [],
                                "blockers": ["failed_upstream"],
                                "risk_notes": [],
                                "usage": {},
                            }),
                            "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30},
                        }
                    else:
                        order.append("indep")
                    return {
                        "content": json.dumps({
                            "status": "completed",
                            "summary": "Audit passed with evidence",
                            "artifacts": [],
                            "files_changed": [],
                            "tests": [],
                            "evidence": ["checked auth handler"],
                            "blockers": [],
                            "risk_notes": [],
                            "usage": {},
                        }),
                        "usage": {"prompt_tokens": 30, "completion_tokens": 20, "total_tokens": 50},
                    }
                finally:
                    active_now -= 1

            sub_mgr = SubagentManager(supervisor=sup, max_concurrent_children=2)
            sub_mgr.register_provider(GatewayLlmSubagentProvider(completion_fn=_worker_fn, default_provider_id="openai"))
            ceo = await sub_mgr.ensure_ceo(workspace_root=td)
            delegation = DelegationService(
                supervisor=sup,
                subagents=sub_mgr,
                team_board=TeamBoardService(supervisor=sup),
                mailbox=MailboxService(sup),
                workspaces=WorkspaceIsolationManager(sup),
                admission=ResourceAdmissionController(max_concurrent_workers=2),
            )

            specs = [
                DelegationTaskSpec(spec_id="a1", title="Backend", objective="Inspect backend A1", priority=3),
                DelegationTaskSpec(spec_id="a2", title="Perf", objective="Inspect perf A2", priority=3),
                DelegationTaskSpec(spec_id="a3", title="Sec", objective="Inspect sec A3", priority=3),
                DelegationTaskSpec(
                    spec_id="dep1",
                    title="Combine A1",
                    objective="Run DEP_TASK using A1 output",
                    depends_on=["a1"],
                ),
            ]
            batch = await delegation.delegate_batch(
                parent_agent_id=ceo["agentId"], specs=specs, workspace_root=td
            )
            self.assertEqual(batch["status"], "completed")
            self.assertLessEqual(peak_concurrency, 2)
            self.assertEqual(order[-1], "dep")
            self.assertEqual(batch["totalTokensConsumed"], 200)

            # Upstream failure blocks dependents without executing them
            specs_fail = [
                DelegationTaskSpec(spec_id="u1", title="Failing upstream", objective="Run TASK_FAIL", max_retries=0),
                DelegationTaskSpec(spec_id="u2", title="Blocked downstream", objective="Should not run", depends_on=["u1"]),
            ]
            batch_partial = await delegation.delegate_batch(
                parent_agent_id=ceo["agentId"], specs=specs_fail, workspace_root=td
            )
            self.assertEqual(batch_partial["status"], "failed")
            self.assertEqual(batch_partial["results"]["u2"]["status"], "blocked")

    async def test_memory_admission_budget_and_bounded_schema_retry(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _FullPhase7StubSupervisor(Path(td))
            calls = 0

            async def _flaky_schema_fn(req: Any) -> dict[str, Any]:
                nonlocal calls
                calls += 1
                if calls == 1:
                    # 1st attempt intentionally invalid unstructured prose
                    return {"content": "Not valid JSON on first attempt", "usage": {"total_tokens": 100}}
                return {
                    "content": json.dumps({
                        "status": "completed",
                        "summary": "Recovered structured JSON on retry",
                        "artifacts": [],
                        "files_changed": [],
                        "tests": [],
                        "evidence": ["verified on attempt 2"],
                        "blockers": [],
                        "risk_notes": [],
                        "usage": {},
                    }),
                    "usage": {"total_tokens": 120},
                }

            sub_mgr = SubagentManager(supervisor=sup, max_concurrent_children=2)
            sub_mgr.register_provider(GatewayLlmSubagentProvider(completion_fn=_flaky_schema_fn, default_provider_id="openai"))
            await sub_mgr.ensure_ceo(workspace_root=td)

            # Memory admission floor blocks 2nd heavy CLI worker when RAM < 768 MiB
            adm = ResourceAdmissionController(
                max_concurrent_workers=2,
                min_free_ram_mb=768.0,
                global_token_budget=1000,
                memory_probe_fn=lambda: {"availableMb": 400.0},
            )
            ok, reason = adm.can_admit(active_count=1, adapter="opencode")
            self.assertFalse(ok)
            self.assertIn("headroom", reason.lower())

            delegation = DelegationService(supervisor=sup, subagents=sub_mgr, admission=adm)
            single = await delegation.delegate_single(
                parent_agent_id="agent-ceo-root",
                spec=DelegationTaskSpec(spec_id="retry-1", title="Retry test", objective="Test schema retry", max_retries=1),
                workspace_root=td,
            )
            self.assertEqual(calls, 2)
            self.assertEqual(single["results"]["retry-1"]["attempt"], 2)
            self.assertTrue(single["results"]["retry-1"]["verified"])

            # Budget exhaustion stops new work
            adm.record_consumption({"totalTokens": 900})
            b2 = await delegation.delegate_single(
                parent_agent_id="agent-ceo-root",
                spec=DelegationTaskSpec(spec_id="over-budget", title="Over budget", objective="Blocked by budget"),
                workspace_root=td,
            )
            self.assertEqual(b2["results"]["over-budget"]["status"], "budget_exhausted")

    async def test_ceo_direct_vs_delegated_turns_and_evidence_check(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _FullPhase7StubSupervisor(Path(td))
            plan_calls = 0

            async def _ceo_and_worker_fn(req: Any) -> dict[str, Any]:
                nonlocal plan_calls
                sys_msg = str(req.messages[0]["content"])
                if "Decompose the user's request" in sys_msg:
                    plan_calls += 1
                    return {
                        "content": json.dumps([
                            {"spec_id": "backend", "title": "Audit backend", "objective": "Audit backend APIs", "role_profile_id": "reviewer", "read_only": True},
                            {"spec_id": "perf", "title": "Review performance", "objective": "Review perf hotspots", "role_profile_id": "reviewer", "read_only": True},
                        ]),
                        "usage": {"prompt_tokens": 50, "completion_tokens": 40, "total_tokens": 90},
                    }
                if "synthesizing verified subagent" in sys_msg:
                    return {
                        "content": "Unified CEO Report: backend audited and performance reviewed.",
                        "usage": {"prompt_tokens": 80, "completion_tokens": 40, "total_tokens": 120},
                    }
                if "central AtelierOS CEO Orchestrator" in sys_msg:
                    return {
                        "content": "Hello! I am the CEO orchestrator ready to help directly.",
                        "usage": {"prompt_tokens": 20, "completion_tokens": 15, "total_tokens": 35},
                    }
                # Child worker returning response WITH empty evidence for perf
                if "Review perf hotspots" in json.dumps(req.messages):
                    return {
                        "content": json.dumps({
                            "status": "completed",
                            "summary": "Claimed perf done without evidence",
                            "artifacts": [],
                            "files_changed": [],
                            "tests": [],
                            "evidence": [],
                            "blockers": [],
                            "risk_notes": [],
                            "usage": {},
                        }),
                        "usage": {"total_tokens": 60},
                    }
                return {
                    "content": json.dumps({
                        "status": "completed",
                        "summary": "Backend audit passed",
                        "artifacts": [],
                        "files_changed": [],
                        "tests": [],
                        "evidence": ["checked routes in main.py"],
                        "blockers": [],
                        "risk_notes": [],
                        "usage": {},
                    }),
                    "usage": {"total_tokens": 70},
                }

            sub_mgr = SubagentManager(supervisor=sup)
            sub_mgr.register_provider(GatewayLlmSubagentProvider(completion_fn=_ceo_and_worker_fn, default_provider_id="openai"))
            ceo_orch = CeoOrchestrator(supervisor=sup, subagents=sub_mgr, completion_fn=_ceo_and_worker_fn)

            # Simple question does NOT delegate
            direct = await ceo_orch.handle_turn(message="Hi, who are you?", workspace_root=td)
            self.assertFalse(direct["delegated"])
            self.assertIn("CEO orchestrator", direct["reply"])
            self.assertEqual(len(sup.activations), 0)

            # Complex audit request delegates, verifies evidence (perf held at review!), and synthesizes
            deleg = await ceo_orch.handle_turn(
                message="Inspect our next release. Ask one agent to audit the backend and another to review performance.",
                workspace_root=td,
            )
            self.assertTrue(deleg["delegated"])
            self.assertEqual(plan_calls, 1)
            self.assertEqual(deleg["delegation"]["results"]["backend"]["verified"], True)
            self.assertEqual(deleg["delegation"]["results"]["perf"]["verified"], False)
            self.assertEqual(deleg["delegation"]["results"]["perf"]["taskStatus"], "review")
            self.assertIn("Unified CEO Report", deleg["reply"])

    def test_cycle_detection_in_delegation_dag(self) -> None:
        with self.assertRaises(ValueError):
            validate_spec_dag(
                [
                    DelegationTaskSpec(spec_id="a", title="A", objective="A", depends_on=["b"]),
                    DelegationTaskSpec(spec_id="b", title="B", objective="B", depends_on=["a"]),
                ]
            )


if __name__ == "__main__":
    unittest.main()
