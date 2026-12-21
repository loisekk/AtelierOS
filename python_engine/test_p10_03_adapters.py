"""P10-03 multi-CLI adapter registry, streaming JSON, honest auth states, and model discovery tests."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import unittest
from typing import Any

PY_DIR = os.path.dirname(os.path.abspath(__file__))
if PY_DIR not in sys.path:
    sys.path.insert(0, PY_DIR)

from adapters.base import StartSessionConfig  # noqa: E402
from adapters.registry import RuntimeAdapterRegistry  # noqa: E402


class _MockSupervisorP10_03:
    def __init__(self, clis: list[dict[str, Any]]) -> None:
        self.clis = clis
        self.spawned: list[dict[str, Any]] = []
        self.chunks_by_sid: dict[str, list[dict[str, Any]]] = {}
        self.state_by_sid: dict[str, tuple[str, int | None]] = {}
        self.scripted_streams: dict[str, list[str]] = {}

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        return list(self.clis)

    async def probe_cli_models(
        self, adapter_id: str, workspace_root: str | None = None, refresh: bool = False
    ) -> dict[str, Any]:
        return {
            "adapterId": adapter_id,
            "installationState": "ready",
            "authState": "authenticated",
            "catalogState": "loaded",
            "models": [
                {"id": "", "displayName": "CLI Default (Auto)", "isDefault": True},
                {"id": "gpt-6-luna", "displayName": "GPT-6-Luna", "isDefault": False},
            ],
        }

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        canon = os.path.abspath(workspace_root)
        return {"workspaceRoot": canon, "resolvedTarget": target_path}

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        sid = str(payload["sessionId"])
        adapter_id = str(payload["adapterId"])
        self.spawned.append(payload)
        lines = self.scripted_streams.get(adapter_id, [])
        chunks = [
            {"seq": i + 1, "stream": "stdout", "data": line + "\n"}
            for i, line in enumerate(lines)
        ]
        self.chunks_by_sid[sid] = chunks
        self.state_by_sid[sid] = ("exited", 0)
        return {
            "sessionId": sid,
            "adapterId": adapter_id,
            "pid": 43210,
            "workspaceRoot": payload["workspaceRoot"],
            "state": "running",
        }

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        chunks = [c for c in self.chunks_by_sid.get(session_id, []) if c["seq"] > after_seq]
        st, rc = self.state_by_sid.get(session_id, ("exited", 0))
        return {"sessionId": session_id, "chunks": chunks, "state": st, "exitCode": rc}

    async def write_stdin(self, session_id: str, data: str, **_kw: Any) -> None:
        return None

    async def interrupt(self, session_id: str) -> None:
        return None

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        self.state_by_sid[session_id] = ("terminated", 0)
        return {"sessionId": session_id, "state": "terminated"}


class P10_03AdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_registry_honest_auth_and_capabilities_across_all_seven_clis(self) -> None:
        sup = _MockSupervisorP10_03(
            [
                {"adapterId": "opencode", "installationState": "ready", "version": "1.19.6"},
                {"adapterId": "codex", "installationState": "ready", "version": "0.177.4", "authState": "authenticated", "authDetail": "Signed in"},
                {"adapterId": "claude_code", "installationState": "ready", "version": "2.1.220", "authState": "unauthenticated", "authDetail": "Run claude auth login"},
                {"adapterId": "gemini_cli", "installationState": "not_installed"},
                {"adapterId": "qwen_code", "installationState": "ready", "version": "0.21.0", "authState": "unknown"},
                {"adapterId": "aider", "installationState": "ready", "version": "0.80.0"},
                {"adapterId": "agy", "installationState": "ready", "version": "1.6.0"},
            ]
        )
        reg = RuntimeAdapterRegistry(sup)
        self.assertEqual(reg.normalize_id("claude"), "claude_code")
        self.assertEqual(reg.normalize_id("qwen"), "qwen_code")
        self.assertEqual(reg.normalize_id("openai_codex"), "codex")

        matrix = await reg.detect_all()
        by_id = {m["adapter_id"]: m for m in matrix}
        self.assertEqual(len(by_id), 7)
        self.assertEqual(by_id["codex"]["auth_status"], "ready")
        self.assertEqual(by_id["claude_code"]["auth_status"], "unauthenticated")
        self.assertEqual(by_id["qwen_code"]["auth_status"], "unknown")
        self.assertEqual(by_id["gemini_cli"]["auth_status"], "not_installed")
        self.assertTrue(by_id["codex"]["capabilities"]["supports_json_stream"])
        self.assertFalse(by_id["aider"]["capabilities"]["supports_json_stream"])
        self.assertTrue(by_id["aider"]["capabilities"]["supports_pty"])

    async def test_codex_claude_qwen_streams_and_auto_model_omits_flag(self) -> None:
        with tempfile.TemporaryDirectory() as ws:
            sup = _MockSupervisorP10_03(
                [
                    {"adapterId": "codex", "installationState": "ready", "authState": "authenticated"},
                    {"adapterId": "claude_code", "installationState": "ready", "authState": "authenticated"},
                    {"adapterId": "qwen_code", "installationState": "ready", "authState": "unknown"},
                ]
            )
            sup.scripted_streams["codex"] = [
                json.dumps({"type": "thread.started", "thread_id": "thr_codex_1"}),
                json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "Codex reply ok"}}),
                json.dumps({"type": "turn.completed", "usage": {"input_tokens": 11, "output_tokens": 7}}),
            ]
            sup.scripted_streams["claude_code"] = [
                json.dumps({"type": "assistant", "session_id": "cl_sess_9", "message": {"content": [{"type": "text", "text": "Claude text"}]}}),
                json.dumps({"type": "result", "session_id": "cl_sess_9", "result": "Final result", "usage": {"input_tokens": 5, "output_tokens": 3}}),
            ]
            sup.scripted_streams["qwen_code"] = [
                json.dumps({"type": "result", "session_id": "qw_1", "result": "Qwen reply"}),
            ]

            reg = RuntimeAdapterRegistry(sup)
            codex = reg.get("codex")
            st = await codex.start(
                StartSessionConfig(
                    agent_id="ag_codex",
                    run_id="run_c",
                    workspace_root=ws,
                    model="__cli_auto__",
                    sandbox_mode="cli_sandbox",
                )
            )
            res = await codex.prompt(st["sessionId"], "Inspect bug")
            await codex.stop(st["sessionId"])
            self.assertEqual(res["upstreamSessionId"], "thr_codex_1")
            self.assertIn("Codex reply ok", res["text"])
            self.assertEqual(res["usage"], {"inputTokens": 11, "outputTokens": 7})
            codex_args = sup.spawned[0]["args"]
            self.assertEqual(codex_args[:3], ["exec", "--json", "-C"])
            self.assertNotIn("-m", codex_args)
            self.assertIn("-s", codex_args)

            claude = reg.get("claude_code")
            st_c = await claude.start(
                StartSessionConfig(agent_id="ag_cl", run_id="run_cl", workspace_root=ws, model="sonnet")
            )
            res_c = await claude.prompt(st_c["sessionId"], "Say hi")
            await claude.stop(st_c["sessionId"])
            self.assertEqual(res_c["upstreamSessionId"], "cl_sess_9")
            self.assertIn("Final result", res_c["text"])
            self.assertIn("--model", sup.spawned[1]["args"])

            qwen = reg.get("qwen_code")
            st_q = await qwen.start(
                StartSessionConfig(agent_id="ag_qw", run_id="run_qw", workspace_root=ws)
            )
            res_q = await qwen.prompt(st_q["sessionId"], "Review file")
            await qwen.stop(st_q["sessionId"])
            self.assertIn("Qwen reply", res_q["text"])

            res_models = await sup.probe_cli_models("codex", workspace_root=ws)
            self.assertEqual(res_models["catalogState"], "loaded")


if __name__ == "__main__":
    unittest.main()

