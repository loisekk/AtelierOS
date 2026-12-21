"""Phase 10.2 regression tests: ACP prompt block normalization and OpenCode session history lifecycle."""

from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from adapters.acp_client import (
    AcpRpcError,
    AcpSessionDriver,
    AcpSessionMissingError,
    normalize_acp_prompt_blocks,
)
from adapters.base import StartSessionConfig


class _FakeSupervisor:
    def __init__(self, handler):
        self._handler = handler
        self.sent_frames: list[dict] = []
        self._out: list[str] = []
        self._seq = 0
        self._closed = False

    async def write_stdin(self, _session_id: str, data: str) -> None:
        import json

        for line in data.splitlines():
            if not line.strip():
                continue
            msg = json.loads(line)
            self.sent_frames.append(msg)
            replies = self._handler(msg)
            for rep in replies:
                self._out.append(json.dumps(rep) + "\n")

    async def poll_events(self, _session_id: str, after_seq: int = 0, wait_ms: int = 0) -> dict:
        if after_seq >= len(self._out):
            if self._closed:
                return {"state": "exited", "exitCode": 0, "chunks": []}
            await asyncio.sleep(0.01)
            return {"state": "running", "exitCode": None, "chunks": []}
        chunks = []
        for idx in range(after_seq, len(self._out)):
            chunks.append({"seq": idx + 1, "stream": "stdout", "data": self._out[idx]})
        return {"state": "exited" if self._closed else "running", "exitCode": 0 if self._closed else None, "chunks": chunks}

    async def terminate(self, _session_id: str, grace_ms: int = 400) -> dict:
        self._closed = True
        return {"state": "terminated", "exitCode": 0}


class TestP102AcpRepairs(unittest.TestCase):
    def test_prompt_normalization_all_cases(self) -> None:
        # Normal text never emits instruction block
        blocks, sys_p = normalize_acp_prompt_blocks("Fix the bug")
        self.assertEqual(blocks, [{"type": "text", "text": "Fix the bug"}])
        self.assertIsNone(sys_p)

        # Multiline + acceptance criteria + system context fallback when systemPrompt unsupported
        blocks, sys_p = normalize_acp_prompt_blocks(
            "Line 1\nLine 2",
            system_prompt="Be strict",
            acceptance_criteria="- Unit tests pass",
            supports_system_prompt_field=False,
        )
        self.assertIsNone(sys_p)
        self.assertEqual(blocks[0]["type"], "text")
        self.assertIn("[System Context]\nBe strict", blocks[0]["text"])
        self.assertIn("Line 1\nLine 2", blocks[0]["text"])
        self.assertIn("[Acceptance Criteria]\n- Unit tests pass", blocks[0]["text"])

        # Separate systemPrompt returned when negotiated agent supports it
        blocks, sys_p = normalize_acp_prompt_blocks(
            "Do work",
            system_prompt="Strict mode",
            supports_system_prompt_field=True,
        )
        self.assertEqual(sys_p, "Strict mode")
        self.assertEqual(blocks, [{"type": "text", "text": "Do work"}])

        # File resource_link and embedded resource gated by capability
        blocks, _ = normalize_acp_prompt_blocks(
            "Inspect file",
            attachments=[
                {"type": "resource_link", "uri": "file:///C:/repo/a.py", "name": "a.py"},
                {"type": "resource", "resource": {"uri": "file:///C:/repo/b.py", "text": "print(1)"}},
            ],
            prompt_capabilities={"embeddedContext": True},
        )
        self.assertEqual([b["type"] for b in blocks], ["text", "resource_link", "resource"])

        # Unsupported instruction block rejected before sending
        with self.assertRaises(ValueError):
            normalize_acp_prompt_blocks("Do work", attachments=[{"type": "instruction", "text": "bad"}])

        # Empty prompt rejected
        with self.assertRaises(ValueError):
            normalize_acp_prompt_blocks("   ")

        # Image rejected if capability not advertised
        with self.assertRaises(ValueError):
            normalize_acp_prompt_blocks(
                "See image",
                attachments=[{"type": "image", "data": "AAAA", "mimeType": "image/png"}],
                prompt_capabilities={"image": False},
            )

        # Resource rejected if embeddedContext not advertised
        with self.assertRaises(ValueError):
            normalize_acp_prompt_blocks(
                "See resource",
                attachments=[{"type": "resource", "resource": {"uri": "file:///x"}}],
                prompt_capabilities={"embeddedContext": False},
            )

    def test_acp_list_pagination_load_missing_and_auth_error(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as td:
                abs_cwd = os.path.abspath(td)
                page_calls: list[dict] = []
                prompt_payloads: list[dict] = []

                def handler(msg: dict) -> list[dict]:
                    mid = msg.get("id")
                    m = msg.get("method")
                    params = msg.get("params") or {}
                    if m == "initialize":
                        return [
                            {
                                "jsonrpc": "2.0",
                                "id": mid,
                                "result": {
                                    "protocolVersion": 1,
                                    "agentCapabilities": {
                                        "loadSession": True,
                                        "promptCapabilities": {"embeddedContext": True, "image": False},
                                        "sessionCapabilities": {"list": {}, "resume": {}},
                                    },
                                    "agentInfo": {"name": "mock-opencode", "version": "1.19.6"},
                                },
                            }
                        ]
                    if m == "session/list":
                        page_calls.append(params)
                        if not params.get("cursor"):
                            return [
                                {
                                    "jsonrpc": "2.0",
                                    "id": mid,
                                    "result": {
                                        "sessions": [{"sessionId": "ses_page1"}],
                                        "nextCursor": "cur_2",
                                    },
                                }
                            ]
                        return [
                            {
                                "jsonrpc": "2.0",
                                "id": mid,
                                "result": {"sessions": [{"sessionId": "ses_target_full_opaque_id"}]},
                            }
                        ]
                    if m == "session/resume":
                        return [
                            {
                                "jsonrpc": "2.0",
                                "id": mid,
                                "result": {"sessionId": params["sessionId"]},
                            }
                        ]
                    if m == "session/prompt":
                        prompt_payloads.append(params)
                        if "AUTH_FAIL" in str(params):
                            return [
                                {
                                    "jsonrpc": "2.0",
                                    "id": mid,
                                    "error": {"code": -32000, "message": "Authentication required: invalid api key"},
                                }
                            ]
                        return [
                            {"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}}
                        ]
                    return [{"jsonrpc": "2.0", "id": mid, "result": {}}]

                sup = _FakeSupervisor(handler)
                cfg = StartSessionConfig(
                    agent_id="a1",
                    run_id="r1",
                    workspace_root=abs_cwd,
                    resume_session_id="ses_target_full_opaque_id",
                )
                driver = AcpSessionDriver(
                    supervisor=sup, config=cfg, session_id="s1", source_name="adapter.opencode"
                )
                driver.attach_process_meta({"pid": 123, "state": "running"})
                await driver.initialize()
                await driver.open_or_resume_session(abs_cwd)
                self.assertEqual(len(page_calls), 2, "must paginate session/list cursor")
                self.assertEqual(driver.upstream_session_id, "ses_target_full_opaque_id")

                await driver.prompt("Hello valid prompt")
                self.assertEqual(prompt_payloads[0]["prompt"], [{"type": "text", "text": "Hello valid prompt"}])
                self.assertFalse(any(b.get("type") == "instruction" for b in prompt_payloads[0]["prompt"]))

                # Provider auth error reported distinctly from protocol errors
                with self.assertRaises(AcpRpcError) as auth_ctx:
                    await driver.prompt("AUTH_FAIL")
                self.assertTrue(auth_ctx.exception.is_auth_error)

                # Relative cwd rejected cleanly
                with self.assertRaises(AcpRpcError):
                    await driver.open_or_resume_session("relative/path")

                # Missing session from complete paginated session/list raises AcpSessionMissingError
                cfg_miss = StartSessionConfig(
                    agent_id="a1",
                    run_id="r2",
                    workspace_root=abs_cwd,
                    resume_session_id="ses_missing_999",
                )
                driver_miss = AcpSessionDriver(
                    supervisor=_FakeSupervisor(handler),
                    config=cfg_miss,
                    session_id="s2",
                    source_name="adapter.opencode",
                )
                driver_miss.attach_process_meta({"pid": 124, "state": "running"})
                await driver_miss.initialize()
                with self.assertRaises(AcpSessionMissingError) as miss_ctx:
                    await driver_miss.open_or_resume_session(abs_cwd)
                self.assertEqual(miss_ctx.exception.session_id, "ses_missing_999")
                self.assertTrue(miss_ctx.exception.is_session_missing)

                await driver.close()
                await driver_miss.close()

        asyncio.run(_run())

    def test_delete_capability_gate_cancelled_event_and_shell_dispatch_guard(self) -> None:
        from lifecycle import TASK_STATUS_EVENT_MAP
        from orchestrator import AsyncOrchestrator

        self.assertEqual(TASK_STATUS_EVENT_MAP["cancelled"], "task.cancelled")

        async def _run() -> None:
            with tempfile.TemporaryDirectory() as td:
                abs_cwd = os.path.abspath(td)
                called_methods: list[str] = []

                def handler(msg: dict) -> list[dict]:
                    mid = msg.get("id")
                    m = msg.get("method")
                    if m:
                        called_methods.append(m)
                    if m == "initialize":
                        return [
                            {
                                "jsonrpc": "2.0",
                                "id": mid,
                                "result": {
                                    "protocolVersion": 1,
                                    "agentCapabilities": {
                                        "loadSession": True,
                                        "sessionCapabilities": {"list": {}, "close": {}},
                                    },
                                },
                            }
                        ]
                    if m == "session/new":
                        return [{"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "ses_no_del"}}]
                    return [{"jsonrpc": "2.0", "id": mid, "result": {}}]

                sup = _FakeSupervisor(handler)
                driver = AcpSessionDriver(
                    supervisor=sup,
                    config=StartSessionConfig(agent_id="a1", run_id="r1", workspace_root=abs_cwd),
                    session_id="s-del",
                    source_name="adapter.opencode",
                )
                driver.attach_process_meta({"pid": 125, "state": "running"})
                await driver.initialize()
                await driver.open_or_resume_session(abs_cwd)
                self.assertFalse(driver.supports_remote_delete())
                res = await driver.delete_remote_session()
                self.assertFalse(res["deleted"])
                self.assertFalse(res["supported"])
                self.assertNotIn("session/delete", called_methods)
                await driver.close()

            # Orchestrator must reject shell-only agent BEFORE calling transition_task('queued').
            transitions: list[tuple[str, str]] = []

            class _ShellSup:
                async def db_list_agents(self):
                    return [{"id": "agent-workspace-console", "displayName": "Shell Console", "runtimeAdapter": "shell", "state": "ready"}]

                async def db_get_task(self, task_id: str):
                    return {"id": task_id, "title": "test", "description": "test", "ownerAgentId": "agent-workspace-console", "status": "todo", "executionMode": "direct", "dependenciesJson": "[]"}

                async def db_transition_task(self, task_id: str, next_status: str, **_kw):
                    transitions.append((task_id, next_status))
                    return {}

            svc = AsyncOrchestrator()
            svc.configure(supervisor=_ShellSup())
            with self.assertRaises(ValueError) as ctx:
                await svc.dispatch_task("t-shell")
            self.assertIn("shell, not a coding agent", str(ctx.exception))
            self.assertEqual(transitions, [], "Must block shell dispatch before queuing or failing")

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
