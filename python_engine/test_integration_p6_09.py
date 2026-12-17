"""Phase 6 Context Assembler, Runtime Adapters, LangGraph Split & Sidecar Cold-Import Tests (P6-09)."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from adapters.antigravity import AntigravityCliAdapter  # noqa: E402
from adapters.base import RuntimeCapabilities  # noqa: E402
from adapters.gemini import GeminiCliAdapter  # noqa: E402
from adapters.opencode import OpenCodeAdapter  # noqa: E402
from capability_registry import AgentCapabilityProfile, CapabilityRegistry  # noqa: E402
from checkpoint_store import SqliteCheckpointSaver  # noqa: E402
from context_assembler import ContextAssembler  # noqa: E402
from memory_service import MemoryService, derive_project_scope_id  # noqa: E402
from orchestrator import AsyncOrchestrator  # noqa: E402
from skills_service import SkillRootConfig, SkillsService  # noqa: E402


class _OrchestratorPhase6SupervisorStub:
    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace
        self.tasks: dict[str, dict[str, Any]] = {}
        self.agents: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []
        self.snapshots: dict[str, dict[str, Any]] = {}
        self.memories: list[dict[str, Any]] = []
        self.candidates: list[dict[str, Any]] = []
        self.skills: dict[str, dict[str, Any]] = {}
        self.capabilities: dict[str, dict[str, Any]] = {}
        self.profiles: dict[str, dict[str, Any]] = {}

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        return []

    async def canonicalize_workspace(self, workspace_root: str, target_path: str | None = None) -> dict[str, Any]:
        return {"workspaceRoot": str(self.workspace)}

    async def db_list_agents(self) -> list[dict[str, Any]]:
        return list(self.agents.values())

    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]:
        self.agents[agent["id"]] = dict(agent)
        return dict(agent)

    async def db_transition_agent(self, agent_id: str, next_state: str, *, reason: str | None = None, now_iso: str = "") -> dict[str, Any]:
        ag = self.agents[agent_id]
        ag["state"] = next_state
        return dict(ag)

    async def db_get_task(self, task_id: str) -> dict[str, Any]:
        return dict(self.tasks[task_id])

    async def db_upsert_task(self, task: dict[str, Any]) -> dict[str, Any]:
        self.tasks[task["id"]] = dict(task)
        return dict(task)

    async def db_transition_task(self, task_id: str, next_status: str, **kwargs: Any) -> dict[str, Any]:
        t = self.tasks[task_id]
        t["status"] = next_status
        mapping = {
            "result_summary": "resultSummary",
            "artifacts_json": "artifactsJson",
            "verification_json": "verificationJson",
            "checkpoint_thread_id": "checkpointThreadId",
            "latest_run_id": "latestRunId",
            "error_summary": "errorSummary",
            "reviewed_at": "reviewedAt",
        }
        for k, v in kwargs.items():
            if v is not None:
                t[mapping.get(k, k)] = v
        return dict(t)

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}

    async def db_search_memories(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        return [dict(m) for m in self.memories]

    async def db_stage_memory_candidate(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.candidates.append(dict(payload))
        return dict(payload)

    async def db_list_skills(self) -> list[dict[str, Any]]:
        return list(self.skills.values())

    async def db_upsert_skill(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.skills[payload["skillDir"]] = dict(payload)
        return {"ok": True}

    async def db_list_capabilities(self) -> list[dict[str, Any]]:
        return list(self.capabilities.values())

    async def db_upsert_capability(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.capabilities[payload["capabilityId"]] = dict(payload)
        return {"ok": True}

    async def db_get_agent_capability_profile(self, agent_id: str) -> dict[str, Any] | None:
        return self.profiles.get(agent_id)

    async def db_upsert_agent_capability_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.profiles[payload["agentId"]] = dict(payload)
        return {"ok": True}

    async def db_list_capability_grants(self, agent_id: str | None = None) -> list[dict[str, Any]]:
        return []

    async def db_insert_run_capability_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.snapshots[payload["runId"]] = dict(payload)
        return {"ok": True}


class TestPhase6Integration(unittest.TestCase):
    def test_adapter_phase6_capability_flags_honest(self) -> None:
        async def _run() -> None:
            class _NoopSup:
                pass

            for cls in (OpenCodeAdapter, AntigravityCliAdapter, GeminiCliAdapter):
                caps: RuntimeCapabilities = await cls(_NoopSup()).probe()  # type: ignore[arg-type]
                self.assertTrue(caps.supports_custom_context)
                self.assertTrue(caps.supports_memory_context)
                self.assertTrue(caps.supports_skill_injection)
                self.assertTrue(caps.supports_native_mcp)
                self.assertTrue(caps.supports_permission_interception)
                self.assertFalse(caps.supports_tool_schema_injection)

        asyncio.run(_run())

    def test_orchestrator_langgraph_uses_scoped_context_snapshot_and_isolated_checkpoints(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                base = Path(tmp)
                ws = base / "ws"
                ws.mkdir(parents=True)
                (ws / "readme.txt").write_text("Hello Phase 6", encoding="utf-8")
                sk_dir = ws / ".agents" / "skills" / "demo-skill"
                sk_dir.mkdir(parents=True)
                (sk_dir / "SKILL.md").write_text(
                    "---\nname: demo-skill\ndescription: Demo skill instructions.\n---\nAlways verify.",
                    encoding="utf-8",
                )

                ckpt_path = base / "langgraph_checkpoints.db"
                ckpt = SqliteCheckpointSaver(db_path=ckpt_path)
                sup = _OrchestratorPhase6SupervisorStub(ws)
                sup.memories.append(
                    {
                        "memory": {
                            "id": "mem_arch_6",
                            "scopeType": "project",
                            "scopeId": derive_project_scope_id(str(ws)),
                            "category": "architecture_decision",
                            "title": "Checkpoints Separate",
                            "content": "Keep LangGraph checkpoints separate from long-term memories.",
                            "normalizedHash": "abc",
                            "sourceType": "explicit_user_instruction",
                            "sourceId": "adr",
                            "trustClass": "user_authored",
                            "revision": 1,
                            "updatedAt": "2026-12-15T10:00:00Z",
                        },
                        "bm25Raw": -1.5,
                        "relevanceScore": 0.91,
                        "matchMode": "fts5_bm25",
                        "retrievalReason": "fts5",
                    }
                )
                sup.profiles["agent_gw"] = AgentCapabilityProfile(
                    agent_id="agent_gw",
                    allowed_capabilities=["builtin.workspace.read_file"],
                    allowed_skills=["demo-skill"],
                    allowed_workspace_roots=[str(ws)],
                ).to_db_record()
                sup.agents["agent_gw"] = {
                    "id": "agent_gw",
                    "displayName": "Gateway Agent",
                    "role": "Architect",
                    "goal": "Design cleanly",
                    "runtimeAdapter": "gateway_api",
                    "workspaceRoot": str(ws),
                    "isolationMode": "host_supervised",
                    "state": "ready",
                    "createdAt": "2026-12-15T10:00:00Z",
                    "updatedAt": "2026-12-15T10:00:00Z",
                }
                sup.tasks["task_gw_1"] = {
                    "id": "task_gw_1",
                    "title": "Inspect README",
                    "description": "Review readme and verify checkpoint isolation.",
                    "ownerAgentId": "agent_gw",
                    "status": "todo",
                    "executionMode": "langgraph",
                    "projectWorkspace": str(ws),
                    "createdAt": "2026-12-15T10:00:00Z",
                    "updatedAt": "2026-12-15T10:00:00Z",
                }

                orch = AsyncOrchestrator()
                orch.configure(supervisor=sup, checkpointer=ckpt)  # type: ignore[arg-type]
                try:
                    res = await orch.dispatch_task(
                        "task_gw_1",
                        wait=True,
                    )
                    self.assertEqual(res["status"], "review")
                    run_id = res["runId"]
                    self.assertIn(run_id, sup.snapshots)

                    tool_out = await orch.invoke_run_capability(
                        run_id=run_id,
                        capability_id="builtin.workspace.read_file",
                        arguments={"path": "readme.txt"},
                        session_id="sess_gw_1",
                    )
                    self.assertEqual(tool_out["output"]["content"], "Hello Phase 6")

                    ver_json = json.loads(sup.tasks["task_gw_1"]["verificationJson"])
                    self.assertEqual(ver_json["snapshotDigest"], sup.snapshots[run_id]["snapshotDigest"])
                    self.assertEqual(ver_json["memoryCitations"][0]["memoryId"], "mem_arch_6")

                    saved = await ckpt.aget_tuple({"configurable": {"thread_id": "task_gw_1"}})
                    self.assertIsNotNone(saved)
                    self.assertIn("Checkpoints Separate", str(saved.checkpoint["channel_values"].get("context", "")))
                finally:
                    await orch.shutdown()

        asyncio.run(_run())

    def test_cold_import_main_stays_fast_with_lazy_phase6_modules(self) -> None:
        proc = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "import time, sys; sys.path.insert(0, 'python_engine'); "
                    "t0=time.perf_counter(); import main; dt=time.perf_counter()-t0; "
                    "lazy=['mcp.client','memory_service','skills_service','invocation_pipeline','capability_registry','mcp_runtime']; "
                    "loaded=[m for m in lazy if m in sys.modules]; "
                    "assert not loaded, f'eager imports: {loaded}'; "
                    "assert dt < 10.0, f'too slow: {dt}'; "
                    "print(f'import_main_s={dt:.3f}')"
                ),
            ],
            cwd=str(ENGINE_DIR.parent),
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("import_main_s=", proc.stdout)


if __name__ == "__main__":
    unittest.main()
