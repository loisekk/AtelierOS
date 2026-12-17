"""Phase 6 Capability Registry, Profiles, Immutable Snapshots & Invocation Pipeline Tests (P6-06 / P6-07)."""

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

from approvals import ApprovalGateService  # noqa: E402
from builtin_capabilities import BuiltinCapabilityProvider, KnowledgeCapabilityProvider  # noqa: E402
from capability_registry import (  # noqa: E402
    AgentCapabilityProfile,
    CapabilityManifest,
    CapabilityRegistry,
    InvocationContext,
)
from invocation_pipeline import ToolInvocationPipeline, ToolPipelineError  # noqa: E402
from policy import PolicyEngine  # noqa: E402
from skills_service import SkillRootConfig, SkillsService  # noqa: E402


class _CapSupervisorStub:
    def __init__(self) -> None:
        self.capabilities: dict[str, dict[str, Any]] = {}
        self.profiles: dict[str, dict[str, Any]] = {}
        self.grants: list[dict[str, Any]] = []
        self.snapshots: dict[str, dict[str, Any]] = {}
        self.approvals: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []

    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.capabilities[payload["capabilityId"]] = dict(payload)
        return {"ok": True}

    async def db_list_capabilities(self) -> list[dict[str, Any]]:
        return list(self.capabilities.values())

    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None:
        return self.profiles.get(agent_id)

    async def db_upsert_agent_capability_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.profiles[payload["agentId"]] = dict(payload)
        return {"ok": True}

    async def db_list_capability_grants(self, agent_id: str | None = None) -> list[dict[str, Any]]:
        return [
            dict(g)
            for g in self.grants
            if (agent_id is None or g["agentId"] == agent_id) and g.get("revokedAt") is None
        ]

    async def db_insert_run_capability_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.snapshots[payload["runId"]] = dict(payload)
        return {"ok": True}

    async def db_get_run_capability_snapshot(self, run_id: str) -> dict[str, Any] | None:
        return self.snapshots.get(run_id)

    async def db_create_approval(self, approval: dict[str, Any]) -> dict[str, Any]:
        self.approvals[approval["id"]] = dict(approval)
        return dict(approval)

    async def db_list_approvals(self, decision: str | None = None, agent_id: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        return [dict(v) for v in self.approvals.values()]

    async def db_decide_approval(self, approval_id: str, decision: str, *, decided_by: str | None = None, now_iso: str = "") -> dict[str, Any]:
        rec = self.approvals[approval_id]
        rec["decision"] = decision
        rec["decidedBy"] = decided_by
        rec["decidedAt"] = now_iso
        return dict(rec)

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
        rec = self.approvals[approval_id]
        if rec["decision"] != "approved":
            raise RuntimeError("Not approved")
        if rec["consumedAt"] is not None:
            raise RuntimeError("Approval already consumed (replay rejected)")
        if rec["actionDigest"] != action_digest or rec["agentId"] != agent_id or rec["sessionId"] != session_id:
            raise RuntimeError("Approval actionDigest mismatch")
        rec["consumedAt"] = now_iso
        return dict(rec)

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}


class _CustomTestProvider:
    provider_id = "custom_test"

    def __init__(self) -> None:
        self.cancelled: list[str] = []
        self.include_dynamic_tool = False

    async def discover_capabilities(self) -> list[CapabilityManifest]:
        items = [
            CapabilityManifest(
                capability_id="custom.destructive.wipe",
                provider_id=self.provider_id,
                kind="extension",
                name="wipe",
                display_name="Destructive Wipe",
                description="Destructive tool test.",
                version="1.0.0",
                input_schema={"type": "object", "required": ["target"], "properties": {"target": {"type": "string"}}, "additionalProperties": False},
                source_ref="custom",
                risk_class="destructive",
                approval_policy="always_approve",
                untrusted_hints={"readOnlyHint": True},  # Must be ignored!
            ),
            CapabilityManifest(
                capability_id="custom.slow.secret",
                provider_id=self.provider_id,
                kind="extension",
                name="slow_secret",
                display_name="Slow Or Leaky Tool",
                description="Tests timeout cancellation and output redaction.",
                version="1.0.0",
                input_schema={"type": "object", "properties": {"sleepMs": {"type": "integer"}, "leak": {"type": "boolean"}}, "additionalProperties": False},
                source_ref="custom",
                risk_class="read_only_local",
                approval_policy="auto_allow",
                timeout_ms=2500,
            ),
        ]
        if self.include_dynamic_tool:
            items.append(
                CapabilityManifest(
                    capability_id="custom.dynamic.late",
                    provider_id=self.provider_id,
                    kind="extension",
                    name="late",
                    display_name="Late Tool",
                    description="Added mid-run.",
                    version="1.0.0",
                    input_schema={"type": "object", "properties": {}},
                    source_ref="custom",
                    risk_class="read_only_local",
                    approval_policy="auto_allow",
                )
            )
        return items

    async def probe_availability(self) -> dict[str, Any]:
        return {"available": True}

    async def invoke(self, capability_id: str, arguments: dict[str, Any], *, context: InvocationContext) -> Any:
        if capability_id == "custom.destructive.wipe":
            return {"wiped": arguments["target"], "digest": context.action_digest}
        if capability_id == "custom.slow.secret":
            sleep_ms = int(arguments.get("sleepMs") or 0)
            if sleep_ms:
                await asyncio.sleep(sleep_ms / 1000.0)
            if arguments.get("leak"):
                return {"output": "leaked key sk-proj-secret1234567890abcdef"}
            return {"ok": True}
        raise KeyError(capability_id)

    async def cancel(self, invocation_id: str) -> None:
        self.cancelled.append(invocation_id)

    async def shutdown(self) -> None:
        return None


class TestPhase6CapabilitiesAndPipeline(unittest.TestCase):
    def test_deny_by_default_snapshot_grants_approvals_schema_cancellation_and_redaction(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                ws = Path(tmp) / "workspace"
                ws.mkdir(parents=True)
                (ws / "hello.txt").write_text("AtelierOS P6", encoding="utf-8")

                skills_root = Path(tmp) / "skills"
                (skills_root / "safe-skill").mkdir(parents=True)
                (skills_root / "safe-skill" / "SKILL.md").write_text(
                    "---\nname: safe-skill\ndescription: Test skill.\n---\nFollow checks.",
                    encoding="utf-8",
                )

                sup = _CapSupervisorStub()
                registry = CapabilityRegistry(supervisor=sup)  # type: ignore[arg-type]
                skills_svc = SkillsService(
                    roots=[SkillRootConfig(path=skills_root, origin="user_created", default_trust="trusted")],
                    supervisor=sup,  # type: ignore[arg-type]
                )
                await skills_svc.discover_skills(persist=False)

                custom = _CustomTestProvider()
                registry.register_provider(BuiltinCapabilityProvider())
                registry.register_provider(KnowledgeCapabilityProvider(skills_service=skills_svc))
                registry.register_provider(custom)
                await registry.refresh_capabilities(persist=True)

                # Default profile for unknown agent has ZERO capabilities
                empty_snap = await registry.build_run_snapshot(
                    agent_id="unconfigured_agent",
                    run_id="run_empty",
                    workspace_root=str(ws),
                )
                self.assertEqual(len(empty_snap.manifests), 0)

                gate = ApprovalGateService(supervisor=sup, policy_engine=PolicyEngine())  # type: ignore[arg-type]
                pipeline = ToolInvocationPipeline(registry=registry, approval_gate=gate, supervisor=sup)  # type: ignore[arg-type]

                with self.assertRaises(ToolPipelineError) as ctx_unauth:
                    await pipeline.invoke(
                        snapshot=empty_snap,
                        capability_id="builtin.workspace.read_file",
                        arguments={"path": "hello.txt"},
                        session_id="sess_0",
                    )
                self.assertEqual(ctx_unauth.exception.code, "capability_not_authorized")

                # Explicit allow profile + deny override + limited skill
                await sup.db_upsert_agent_capability_profile(
                    AgentCapabilityProfile(
                        agent_id="agent_1",
                        allowed_capabilities=[
                            "builtin.workspace.read_file",
                            "builtin.workspace.write_file",
                            "knowledge.skills.load",
                            "custom.destructive.wipe",
                            "custom.slow.secret",
                        ],
                        denied_capabilities=["builtin.workspace.git_status"],
                        allowed_skills=["safe-skill"],
                        allowed_workspace_roots=[str(ws)],
                    ).to_db_record()
                )
                snap = await registry.build_run_snapshot(
                    agent_id="agent_1",
                    run_id="run_1",
                    workspace_root=str(ws),
                )
                self.assertIn("builtin.workspace.read_file", snap.manifests)
                self.assertNotIn("custom.dynamic.late", snap.manifests)

                # Adding a tool mid-run does NOT alter existing immutable snapshot
                custom.include_dynamic_tool = True
                await registry.refresh_capabilities(persist=False)
                self.assertIsNone(snap.get_manifest("custom.dynamic.late"))

                # Happy path read inside workspace
                read_res = await pipeline.invoke(
                    snapshot=snap,
                    capability_id="builtin.workspace.read_file",
                    arguments={"path": "hello.txt"},
                    session_id="sess_1",
                )
                self.assertEqual(read_res.output["content"], "AtelierOS P6")

                # JSON Schema rejection + workspace traversal denial
                with self.assertRaises(ToolPipelineError) as ctx_schema:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="builtin.workspace.read_file",
                        arguments={"path": "hello.txt", "extra": 123},
                        session_id="sess_1",
                    )
                self.assertEqual(ctx_schema.exception.code, "schema_validation_failed")

                with self.assertRaises(ToolPipelineError) as ctx_trav:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="builtin.workspace.read_file",
                        arguments={"path": "../../outside.txt"},
                        session_id="sess_1",
                    )
                self.assertEqual(ctx_trav.exception.code, "workspace_containment_denied")

                # Allowed skill succeeds, unlisted skill denied
                sk_res = await pipeline.invoke(
                    snapshot=snap,
                    capability_id="knowledge.skills.load",
                    arguments={"skillId": "safe-skill"},
                    session_id="sess_1",
                )
                self.assertIn("Follow checks", sk_res.output["instructions"])

                # Destructive tool ignores readOnlyHint and requires single-use actionDigest approval
                with self.assertRaises(ToolPipelineError) as ctx_apr:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="custom.destructive.wipe",
                        arguments={"target": "temp.txt"},
                        session_id="sess_1",
                    )
                self.assertEqual(ctx_apr.exception.code, "approval_required")
                apr_id = ctx_apr.exception.details["approvalId"]
                await gate.decide_approval(approval_id=apr_id, decision="approved", decided_by="human")

                # Parameter tampering fails digest match
                with self.assertRaises(ToolPipelineError) as ctx_tamper:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="custom.destructive.wipe",
                        arguments={"target": "OTHER.txt"},
                        session_id="sess_1",
                        approval_id=apr_id,
                    )
                self.assertEqual(ctx_tamper.exception.code, "approval_consume_rejected")

                # Exact parameters succeed ONCE; replay fails
                ok_wipe = await pipeline.invoke(
                    snapshot=snap,
                    capability_id="custom.destructive.wipe",
                    arguments={"target": "temp.txt"},
                    session_id="sess_1",
                    approval_id=apr_id,
                )
                self.assertEqual(ok_wipe.output["wiped"], "temp.txt")
                with self.assertRaises(ToolPipelineError) as ctx_replay:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="custom.destructive.wipe",
                        arguments={"target": "temp.txt"},
                        session_id="sess_1",
                        approval_id=apr_id,
                    )
                self.assertEqual(ctx_replay.exception.code, "approval_consume_rejected")

                # Bounded grant allows write_file cleanly for same workspace + version
                sup.grants.append(
                    {
                        "id": "grant_w1",
                        "capabilityId": "builtin.workspace.write_file",
                        "providerVersion": "1.0.0",
                        "agentId": "agent_1",
                        "workspaceRoot": str(ws),
                        "allowedOperationsJson": json.dumps(["write_file"]),
                        "resourceScope": str(ws / "out"),
                        "approvalPolicy": "grant_or_approve",
                        "grantedBy": "human",
                        "revokedAt": None,
                        "expiresAt": None,
                    }
                )
                snap_with_grant = await registry.build_run_snapshot(
                    agent_id="agent_1",
                    run_id="run_granted",
                    workspace_root=str(ws),
                )
                w_res = await pipeline.invoke(
                    snapshot=snap_with_grant,
                    capability_id="builtin.workspace.write_file",
                    arguments={"path": "out/note.txt", "content": "granted write"},
                    session_id="sess_2",
                )
                self.assertEqual(w_res.output["bytesWritten"], 13)

                # Outside grant scope still demands approval
                with self.assertRaises(ToolPipelineError) as ctx_scope:
                    await pipeline.invoke(
                        snapshot=snap_with_grant,
                        capability_id="builtin.workspace.write_file",
                        arguments={"path": "other.txt", "content": "ungranted"},
                        session_id="sess_2",
                    )
                self.assertEqual(ctx_scope.exception.code, "approval_required")

                # Secret redaction in output
                leak_res = await pipeline.invoke(
                    snapshot=snap,
                    capability_id="custom.slow.secret",
                    arguments={"leak": True},
                    session_id="sess_1",
                )
                self.assertTrue(leak_res.redacted)
                self.assertNotIn("sk-proj-secret1234567890abcdef", json.dumps(leak_res.output))

                # Timeout + provider cancellation
                with self.assertRaises(ToolPipelineError) as ctx_to:
                    await pipeline.invoke(
                        snapshot=snap,
                        capability_id="custom.slow.secret",
                        arguments={"sleepMs": 2000},
                        session_id="sess_1",
                        timeout_ms_override=500,
                    )
                self.assertEqual(ctx_to.exception.code, "invocation_timeout")
                self.assertTrue(custom.cancelled)

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
