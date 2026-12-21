"""P10-02 Coding-Task Lifecycle, Real Output Capture, Verification Status & Crash/Duplicate Tests."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from lifecycle import CreateAgentSpec, CreateTaskSpec  # noqa: E402
from orchestrator import AsyncOrchestrator  # noqa: E402
from runtime_service import RuntimeSessionManager  # noqa: E402
from test_orchestrator_p3_02 import _ConcurrentFixtureSupervisor  # noqa: E402
from verifier import completion_verifier  # noqa: E402


class _RealOutputCodingSupervisor(_ConcurrentFixtureSupervisor):
    def __init__(self, *, text_to_emit: str = "Implemented validator and unit test.", touch_file: Path | None = None) -> None:
        super().__init__(omit_usage=False, delay_s=0.02)
        self.text_to_emit = text_to_emit
        self.touch_file = touch_file

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        for line in data.splitlines():
            if not line.strip():
                continue
            msg = json.loads(line)
            method = msg.get("method")
            req_id = msg.get("id")
            if method == "initialize":
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "protocolVersion": 1,
                                "agentInfo": {"name": "OpenCodeP10", "version": "1.19.6"},
                                "agentCapabilities": {"loadSession": True},
                            },
                        }
                    )
                    + "\n",
                )
            elif method == "session/new":
                self._push(
                    session_id,
                    json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {"sessionId": f"up_{session_id}"}})
                    + "\n",
                )
            elif method == "session/prompt":
                if self.touch_file is not None:
                    self.touch_file.write_text("# modified by task\nVALUE = 42\n", encoding="utf-8")
                if self.text_to_emit:
                    self._push(
                        session_id,
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "method": "session/update",
                                "params": {
                                    "sessionId": f"up_{session_id}",
                                    "update": {
                                        "sessionUpdate": "agent_message_chunk",
                                        "content": {"type": "text", "text": self.text_to_emit},
                                    },
                                },
                            }
                        )
                        + "\n",
                    )
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {"stopReason": "end_turn", "usage": {"inputTokens": 20, "outputTokens": 12}},
                        }
                    )
                    + "\n",
                )


class _CrashingPromptSupervisor(_RealOutputCodingSupervisor):
    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        for line in data.splitlines():
            if not line.strip():
                continue
            msg = json.loads(line)
            if msg.get("method") == "session/prompt":
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": msg.get("id"),
                            "error": {"code": -32000, "message": "Process terminated unexpectedly"},
                        }
                    )
                    + "\n",
                )
                return
        await super().write_stdin(session_id, data, is_base64=is_base64, sensitive=sensitive)


class Phase10TaskLifecycleTests(unittest.TestCase):
    def test_stage_progression_real_output_git_changes_and_test_statuses(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                ws = Path(tmp) / "repo"
                ws.mkdir()
                subprocess.run(["git", "init"], cwd=str(ws), check=True, capture_output=True)
                subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=str(ws), check=True)
                subprocess.run(["git", "config", "user.name", "CI"], cwd=str(ws), check=True)
                target = ws / "module.py"
                target.write_text("VALUE = 1\n", encoding="utf-8")
                test_ok = ws / "ok_test.py"
                test_ok.write_text("assert 1 == 1\n", encoding="utf-8")
                subprocess.run(["git", "add", "."], cwd=str(ws), check=True)
                subprocess.run(["git", "commit", "-m", "init"], cwd=str(ws), check=True, capture_output=True)

                sup = _RealOutputCodingSupervisor(
                    text_to_emit="Updated VALUE=42 in module.py with secret sk-proj-SHOULD_BE_REDACTED_123456.",
                    touch_file=target,
                )
                orch = AsyncOrchestrator(runtime_mgr=RuntimeSessionManager())
                orch.configure(supervisor=sup)
                await orch.create_agent(
                    CreateAgentSpec(
                        id="ag-p10-1",
                        display_name="Coder One",
                        runtime_adapter="opencode",
                        workspace_root=str(ws),
                    )
                )
                await orch.create_task(
                    CreateTaskSpec(
                        id="task-p10-1",
                        title="Update module value",
                        description="Set VALUE to 42",
                        owner_agent_id="ag-p10-1",
                        project_workspace=str(ws),
                    )
                )
                res = await orch.dispatch_task("task-p10-1", wait=True)
                self.assertEqual(res["status"], "review")
                saved = await sup.db_get_task("task-p10-1")
                self.assertIn("Updated VALUE=42", saved["resultSummary"])
                self.assertNotIn("sk-proj-SHOULD_BE_REDACTED_123456", saved["resultSummary"])
                artifacts = json.loads(saved["artifactsJson"])
                self.assertIn("module.py", artifacts)

                stages = [
                    json.loads(ev["payloadJson"])["stage"]
                    for ev in sup.db_events
                    if ev["eventType"] == "task.stage_changed"
                ]
                for expected_stage in ("resolving_project", "starting", "running", "verifying"):
                    self.assertIn(expected_stage, stages)

                # Verify missing/unsupported test runner reports 'unsupported' without false failure
                ver_unavail = await orch.verify_task(
                    "task-p10-1",
                    test_command=["python", "nonexistent_runner_should_pass_check.py"],
                    authorize_test_run=False,
                )
                self.assertEqual(ver_unavail["verification"]["testStatus"], "not_run")

                # Verify real test pass preserves real output summary/provenance & transitions to done
                ver_ok = await orch.verify_task(
                    "task-p10-1",
                    test_command=[sys.executable, "ok_test.py"],
                    authorize_test_run=True,
                )
                self.assertEqual(ver_ok["verification"]["testStatus"], "passed")
                self.assertEqual(ver_ok["task"]["status"], "done")
                ver_json = json.loads(ver_ok["task"]["verificationJson"])
                self.assertIn("Updated VALUE=42", ver_json.get("agentOutputExcerpt", ""))
                self.assertIn("module.py", ver_json.get("changedFiles", []))

                await orch.shutdown()

        asyncio.run(_run())

    def test_empty_output_and_crash_do_not_falsely_succeed(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                ws = Path(tmp) / "empty_repo"
                ws.mkdir()

                # 1. Empty output + zero changed files -> stays in review, passed=False
                sup = _RealOutputCodingSupervisor(text_to_emit="", touch_file=None)
                orch = AsyncOrchestrator(runtime_mgr=RuntimeSessionManager())
                orch.configure(supervisor=sup)
                await orch.create_agent(
                    CreateAgentSpec(
                        id="ag-empty",
                        display_name="Empty Agent",
                        runtime_adapter="opencode",
                        workspace_root=str(ws),
                    )
                )
                await orch.create_task(
                    CreateTaskSpec(
                        id="task-empty",
                        title="Empty run",
                        description="Do nothing",
                        owner_agent_id="ag-empty",
                        project_workspace=str(ws),
                    )
                )
                res = await orch.dispatch_task("task-empty", wait=True)
                self.assertEqual(res["status"], "review")
                self.assertFalse(res["verification"]["passed"])
                self.assertTrue(
                    any("empty output" in r.lower() for r in res["verification"]["reasons"]),
                    msg=str(res["verification"]["reasons"]),
                )

                # 2. Missing optional tool reports 'unsupported' truthfully
                rpt_unsup = await completion_verifier.verify_task_completion(
                    task={"id": "t-u", "acceptanceCriteria": ""},
                    workspace_root=str(ws),
                    process_exit_code=0,
                    test_command=["nonexistent_optional_pytest_xyz"],
                    authorize_test_run=True,
                )
                self.assertEqual(rpt_unsup.test_status, "unsupported")
                self.assertEqual(rpt_unsup.recommended_status, "review")

                # 3. Process crash moves task cleanly to failed (never stuck in doing)
                sup_crash = _CrashingPromptSupervisor()
                orch2 = AsyncOrchestrator(runtime_mgr=RuntimeSessionManager())
                orch2.configure(supervisor=sup_crash)
                await orch2.create_agent(
                    CreateAgentSpec(
                        id="ag-crash",
                        display_name="Crash Agent",
                        runtime_adapter="opencode",
                        workspace_root=str(ws),
                    )
                )
                await orch2.create_task(
                    CreateTaskSpec(
                        id="task-crash",
                        title="Crashing run",
                        description="Crash during prompt",
                        owner_agent_id="ag-crash",
                        project_workspace=str(ws),
                    )
                )
                crash_res = await orch2.dispatch_task("task-crash", wait=True)
                self.assertEqual(crash_res["status"], "failed")
                saved_crash = await sup_crash.db_get_task("task-crash")
                self.assertEqual(saved_crash["status"], "failed")

                await orch.shutdown()
                await orch2.shutdown()

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
