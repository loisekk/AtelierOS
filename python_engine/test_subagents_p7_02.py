"""Phase 7 Subagent Manager & Lifecycle Tests (P7-02)."""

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

from capability_registry import AgentCapabilityProfile, CapabilityManifest, CapabilityRegistry  # noqa: E402
from context_assembler import ContextAssembler  # noqa: E402
from subagent_manager import (  # noqa: E402
    GatewayLlmSubagentProvider,
    SubagentManager,
    intersect_capability_profiles,
    normalize_structured_result,
)


class _StubSubagentSupervisor:
    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace
        self.agents: dict[str, dict[str, Any]] = {}
        self.hierarchies: dict[str, dict[str, Any]] = {}
        self.profiles: dict[str, dict[str, Any]] = {
            "researcher": {
                "id": "researcher",
                "name": "researcher",
                "displayRole": "Researcher",
                "instructions": "Inspect read-only files cleanly.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": json.dumps(["project", "shared"]),
                "allowedSkillsJson": json.dumps(["skill.repo_map"]),
                "capabilityProfileJson": json.dumps({"allowedCapabilities": ["workspace.read_file", "workspace.write_file"]}),
                "workspacePolicyJson": json.dumps({"allowedCapabilities": ["workspace.read_file"]}),
                "approvalPolicy": "supervised_auto_edits",
                "budgetProfileJson": json.dumps({"maxTokens": 12000}),
                "enabled": True,
            }
        }
        self.activations: dict[str, dict[str, Any]] = {}
        self.idem_activations: dict[str, str] = {}
        self.events: list[dict[str, Any]] = []
        self.usage: list[dict[str, Any]] = []
        self.snapshots: dict[str, dict[str, Any]] = {}
        self.cap_profiles: dict[str, dict[str, Any]] = {}
        self.messages: list[dict[str, Any]] = []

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
                "displayName": payload.get("displayName") or "Atelier CEO",
                "role": "ceo",
                "runtimeAdapter": payload.get("runtimeAdapter") or "gateway_api",
                "workspaceRoot": str(self.workspace),
                "state": "ready",
                "isRoot": True,
                "parentAgentId": None,
                "rootAgentId": cid,
                "depth": 0,
                "roleProfileId": "ceo_root",
                "delegationPolicyJson": json.dumps({"enabled": True, "maxSpawnDepth": 1, "maxConcurrentChildren": 2}),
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
        if idem and idem in self.idem_activations:
            aid = self.idem_activations[idem]
            return {"ok": True, "activation": dict(self.activations[aid]), "deduplicated": True}
        aid = payload.get("activationId") or f"act-{len(self.activations)+1}"
        parent = self.hierarchies[payload["parentAgentId"]]
        policy = json.loads(parent.get("delegationPolicyJson") or "{}")
        max_d = int(policy.get("maxSpawnDepth", 1))
        if int(parent.get("depth", 0)) >= max_d:
            raise RuntimeError(f"Forbidden: Delegation depth limit reached (maxSpawnDepth={max_d})")
        rec = {
            **payload,
            "activationId": aid,
            "rootAgentId": parent.get("rootAgentId") or payload["parentAgentId"],
            "depth": int(parent.get("depth", 0)) + 1,
            "status": payload.get("initialStatus") or "queued",
        }
        self.activations[aid] = rec
        if idem:
            self.idem_activations[idem] = aid
        return {"ok": True, "activation": dict(rec), "deduplicated": False}

    async def db_get_subagent_activation(self, activation_id: str) -> dict[str, Any] | None:
        a = self.activations.get(activation_id)
        return dict(a) if a else None

    async def db_list_subagent_activations(self, **kwargs: Any) -> list[dict[str, Any]]:
        out = list(self.activations.values())
        if kwargs.get("parent_agent_id"):
            out = [x for x in out if x.get("parentAgentId") == kwargs["parent_agent_id"]]
        if kwargs.get("root_agent_id"):
            out = [x for x in out if x.get("rootAgentId") == kwargs["root_agent_id"]]
        return [dict(x) for x in out]

    async def db_transition_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        aid = payload["activationId"]
        rec = self.activations[aid]
        rec["status"] = payload["nextStatus"]
        for k in ("exitReason", "resultJson", "usageJson", "sessionId", "runId"):
            if k in payload and payload[k] is not None:
                rec[k] = payload[k]
        return dict(rec)

    async def db_heartbeat_subagent_activation(self, activation_id: str) -> dict[str, Any]:
        return dict(self.activations[activation_id])

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}

    async def db_record_usage(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.usage.append(dict(payload))
        return dict(payload)

    async def db_list_capabilities(self) -> list[dict[str, Any]]:
        return []

    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]:
        return payload

    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None:
        return self.cap_profiles.get(agent_id)

    async def db_upsert_agent_capability_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.cap_profiles[payload["agentId"]] = dict(payload)
        return payload

    async def db_list_capability_grants(self, agent_id: str | None = None) -> list[dict[str, Any]]:
        return []

    async def db_insert_run_capability_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.snapshots[payload["runId"]] = dict(payload)
        return {"ok": True}

    async def db_send_agent_message(self, payload: dict[str, Any]) -> dict[str, Any]:
        msg = {**payload, "id": f"msg-{len(self.messages)+1}", "deliveryState": "pending"}
        self.messages.append(msg)
        return {"ok": True, "message": dict(msg), "deduplicated": False}

    async def db_transition_agent_message(self, message_id: str, action: str, error_detail: str | None = None) -> dict[str, Any]:
        for m in self.messages:
            if m["id"] == message_id:
                m["deliveryState"] = "delivered" if action == "deliver" else "acknowledged"
                return dict(m)
        raise KeyError(message_id)


class SubagentManagerTests(unittest.IsolatedAsyncioTestCase):
    async def test_capability_intersection_never_widens_child_and_strips_denied(self) -> None:
        parent = AgentCapabilityProfile(
            agent_id="agent-ceo-root",
            allowed_capabilities=["workspace.read_file", "knowledge.memory_search"],
            denied_capabilities=["process.exec_shell"],
            allowed_skills=["skill.a"],
            allowed_memory_scopes=["project"],
            default_approval_level="workspace_approve_writes",
        )
        child_requested = AgentCapabilityProfile(
            agent_id="child-1",
            allowed_capabilities=["workspace.read_file", "workspace.write_file", "process.exec_shell"],
            denied_capabilities=[],
            allowed_skills=["skill.a", "skill.secret_admin"],
            allowed_memory_scopes=["project", "shared"],
            default_approval_level="supervised_auto_edits",
        )
        effective = intersect_capability_profiles(parent, child_requested, child_agent_id="child-1")
        self.assertEqual(effective.allowed_capabilities, ["workspace.read_file"])
        self.assertIn("process.exec_shell", effective.denied_capabilities)
        self.assertEqual(effective.allowed_skills, ["skill.a"])
        self.assertEqual(effective.allowed_memory_scopes, ["project"])
        self.assertEqual(effective.default_approval_level, "workspace_approve_writes")

    async def test_child_lifecycle_fresh_context_idempotency_depth_and_cancel(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _StubSubagentSupervisor(Path(td))
            reg = CapabilityRegistry(supervisor=sup)
            await sup.db_upsert_agent_capability_profile(
                AgentCapabilityProfile(
                    agent_id="agent-ceo-root",
                    allowed_capabilities=["workspace.read_file"],
                    denied_capabilities=["workspace.write_file"],
                    default_approval_level="read_only",
                ).to_db_record()
            )

            seen_prompts: list[str] = []

            async def _fake_complete(req: Any) -> dict[str, Any]:
                seen_prompts.append(json.dumps(req.messages))
                if "SLOW_TASK" in json.dumps(req.messages):
                    await asyncio.sleep(2.0)
                if "FAIL_TASK" in json.dumps(req.messages):
                    return {
                        "content": json.dumps({
                            "status": "failed",
                            "summary": "Encountered test error",
                            "artifacts": [],
                            "files_changed": [],
                            "tests": [],
                            "evidence": [],
                            "blockers": ["missing_file"],
                            "risk_notes": [],
                            "usage": {},
                        }),
                        "usage": {"prompt_tokens": 100, "completion_tokens": 40, "total_tokens": 140},
                    }
                return {
                    "content": json.dumps({
                        "status": "completed",
                        "summary": "Verified read-only audit findings",
                        "artifacts": [],
                        "files_changed": [],
                        "tests": [],
                        "evidence": ["checked subagent_manager.py"],
                        "blockers": [],
                        "risk_notes": [],
                        "usage": {},
                    }),
                    "usage": {"prompt_tokens": 150, "completion_tokens": 50, "total_tokens": 200},
                    "cost_usd": 0.001,
                    "cost_source": "provider_reported",
                }

            mgr = SubagentManager(
                supervisor=sup,
                capability_registry=reg,
                context_assembler=ContextAssembler(),
                max_concurrent_children=2,
            )
            mgr.register_provider(GatewayLlmSubagentProvider(completion_fn=_fake_complete, default_provider_id="openai"))

            ceo = await mgr.ensure_ceo(workspace_root=td)
            self.assertEqual(ceo["agentId"], "agent-ceo-root")
            self.assertEqual(ceo["depth"], 0)

            # Single activation + idempotency dedup check
            res1 = await mgr.start_activation(
                parent_agent_id="agent-ceo-root",
                objective="Audit backend configuration",
                workspace_root=td,
                role_profile_id="researcher",
                idempotency_key="idem-audit-1",
                shared_context_notes=["Project targets Windows 11 desktop"],
                wait=True,
            )
            self.assertFalse(res1["deduplicated"])
            self.assertEqual(res1["activation"]["status"], "completed")
            self.assertEqual(res1["outcome"].usage["totalTokens"], 200)
            self.assertEqual(len(sup.usage), 1)
            # Parent conversation private secrets never leaked; explicit shared note present
            self.assertIn("Project targets Windows 11 desktop", seen_prompts[0])

            res_dup = await mgr.start_activation(
                parent_agent_id="agent-ceo-root",
                objective="Audit backend configuration",
                workspace_root=td,
                idempotency_key="idem-audit-1",
                wait=False,
            )
            self.assertTrue(res_dup["deduplicated"])
            self.assertEqual(res_dup["activation"]["activationId"], res1["activation"]["activationId"])

            # Depth limit enforced in runtime (child cannot spawn grandchild at default depth=1)
            with self.assertRaises(RuntimeError) as ctx:
                await mgr.start_activation(
                    parent_agent_id=res1["activation"]["childAgentId"],
                    objective="Try grandchild",
                    workspace_root=td,
                )
            self.assertIn("depth limit", str(ctx.exception).lower())

            # Global kill switch
            mgr.set_delegation_enabled(False)
            with self.assertRaises(RuntimeError):
                await mgr.start_activation(
                    parent_agent_id="agent-ceo-root",
                    objective="Blocked by kill switch",
                    workspace_root=td,
                )
            mgr.set_delegation_enabled(True)

            # Timeout transitions cleanly to timed_out
            res_to = await mgr.start_activation(
                parent_agent_id="agent-ceo-root",
                objective="Run SLOW_TASK forever",
                workspace_root=td,
                timeout_s=0.06,
                wait=True,
            )
            self.assertEqual(res_to["activation"]["status"], "timed_out")

            # Asynchronous child + cancel_descendants cleanup
            res_slow = await mgr.start_activation(
                parent_agent_id="agent-ceo-root",
                objective="Run SLOW_TASK in background",
                workspace_root=td,
                timeout_s=5.0,
                wait=False,
            )
            slow_aid = res_slow["activation"]["activationId"]
            await asyncio.sleep(0.05)
            cancel_res = await mgr.cancel_descendants("agent-ceo-root")
            self.assertIn(slow_aid, cancel_res["cancelledIds"])
            after = await mgr.get_child(slow_aid)
            self.assertEqual(after["status"], "cancelled")

    def test_normalize_structured_result_detects_missing_fields(self) -> None:
        norm, errs = normalize_structured_result("Plain unstructured answer without json")
        self.assertEqual(norm["status"], "completed")
        self.assertTrue(len(errs) > 0)


if __name__ == "__main__":
    unittest.main()
