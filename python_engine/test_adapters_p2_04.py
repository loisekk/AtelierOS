"""P2-04 GeminiCliAdapter, AntigravityCliAdapter, and RuntimeAdapterRegistry tests."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from adapters.acp_client import AcpRpcError  # noqa: E402
from adapters.antigravity import AntigravityCliAdapter  # noqa: E402
from adapters.base import StartSessionConfig  # noqa: E402
from adapters.gemini import GEMINI_INSTALL_URL, GeminiCliAdapter  # noqa: E402
from adapters.registry import RuntimeAdapterRegistry  # noqa: E402


class _MockSupervisor:
    def __init__(self, clis: list[dict[str, Any]], handler_factory=None) -> None:
        self.clis = clis
        self.handler_factory = handler_factory
        self.spawned: list[dict[str, Any]] = []
        self.sessions: dict[str, dict[str, Any]] = {}

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        return self.clis

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        return {"workspaceRoot": str(Path(workspace_root).resolve()), "resolvedTarget": target_path}

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.spawned.append(payload)
        sid = payload["sessionId"]
        state = {
            "pid": 8100 + len(self.spawned),
            "state": "running",
            "exitCode": None,
            "chunks": [],
            "nextSeq": 1,
            "handler": self.handler_factory(sid, payload) if self.handler_factory else None,
        }
        self.sessions[sid] = state
        return {
            "sessionId": sid,
            "adapterId": payload["adapterId"],
            "pid": state["pid"],
            "state": "running",
            "isolationClass": payload.get("isolationClass", "host_supervised"),
        }

    def push_chunk(self, sid: str, stream: str, data: str) -> None:
        s = self.sessions[sid]
        seq = s["nextSeq"]
        s["nextSeq"] += 1
        s["chunks"].append({"seq": seq, "stream": stream, "data": data, "isBase64": False})

    async def get_process(self, session_id: str) -> dict[str, Any]:
        s = self.sessions[session_id]
        return {"sessionId": session_id, "pid": s["pid"], "state": s["state"], "exitCode": s["exitCode"]}

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        s = self.sessions[session_id]
        ready = [c for c in s["chunks"] if c["seq"] > after_seq]
        if not ready and s["state"] == "running":
            await asyncio.sleep(min(wait_ms, 20) / 1000.0)
            ready = [c for c in s["chunks"] if c["seq"] > after_seq]
        return {
            "sessionId": session_id,
            "state": s["state"],
            "exitCode": s["exitCode"],
            "droppedBytes": 0,
            "nextSeq": s["nextSeq"],
            "chunks": ready,
        }

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        s = self.sessions[session_id]
        if s["handler"]:
            await s["handler"](self, s, data)

    async def interrupt(self, session_id: str) -> None:
        return None

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        s = self.sessions[session_id]
        s["state"] = "terminated"
        s["exitCode"] = 1
        return await self.get_process(session_id)

    async def resize(self, session_id: str, cols: int, rows: int) -> None:
        return None


async def test_gemini_missing_binary_and_acp_fixture() -> None:
    tmp_ws = tempfile.mkdtemp(prefix="atelier_gem_")
    try:
        missing_sup = _MockSupervisor(
            [
                {
                    "adapterId": "gemini_cli",
                    "installationState": "not_installed",
                    "installHint": "Install gemini CLI",
                }
            ]
        )
        missing_adapter = GeminiCliAdapter(missing_sup)
        inst = await missing_adapter.detect()
        assert not inst.installed
        assert inst.auth_status == "not_installed"
        assert inst.install_url == GEMINI_INSTALL_URL

        try:
            await missing_adapter.start(
                StartSessionConfig(agent_id="g1", run_id="r1", workspace_root=tmp_ws)
            )
            raise AssertionError("Expected not-installed error")
        except AcpRpcError as err:
            assert "not installed" in str(err).lower()

        # Now test Gemini ACP contract fixture
        def gem_handler(sid: str, _payload: dict[str, Any]):
            async def handle(sup: _MockSupervisor, _sess: dict[str, Any], raw: str) -> None:
                msg = json.loads(raw)
                m = msg.get("method")
                rid = msg.get("id")
                if m == "initialize":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": rid,
                                "result": {
                                    "protocolVersion": 1,
                                    "agentCapabilities": {"loadSession": True},
                                    "agentInfo": {"name": "gemini-cli", "version": "0.9.0"},
                                },
                            }
                        )
                        + "\n",
                    )
                elif m == "session/load":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps({"jsonrpc": "2.0", "id": rid, "result": {"sessionId": "gem_res_1"}})
                        + "\n",
                    )
                elif m == "session/prompt":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "method": "session/update",
                                "params": {
                                    "update": {
                                        "sessionUpdate": "agent_message_chunk",
                                        "content": {"type": "text", "text": "Gemini OK"},
                                    }
                                },
                            }
                        )
                        + "\n",
                    )
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps({"jsonrpc": "2.0", "id": rid, "result": {"stopReason": "end_turn"}})
                        + "\n",
                    )

            return handle

        ok_sup = _MockSupervisor(
            [
                {
                    "adapterId": "gemini_cli",
                    "installationState": "ready",
                    "executablePath": r"C:\Tools\gemini.exe",
                    "version": "0.9.0",
                }
            ],
            gem_handler,
        )
        gem = GeminiCliAdapter(ok_sup)
        started = await gem.start(
            StartSessionConfig(
                agent_id="g2",
                run_id="r2",
                workspace_root=tmp_ws,
                resume_session_id="gem_res_1",
                sandbox_mode="cli_sandbox",
            )
        )
        assert "--acp" in ok_sup.spawned[0]["args"]
        assert "--sandbox" in ok_sup.spawned[0]["args"]
        assert "--yolo" not in ok_sup.spawned[0]["args"]
        assert started["isolationClass"] == "cli_sandbox"

        res = await gem.prompt(started["sessionId"], "Check code")
        assert res["stopReason"] == "end_turn"
        await gem.stop(started["sessionId"])
        print("[PASS] Gemini missing-binary and ACP fixture contract passed")
    finally:
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def test_antigravity_acp_stream_json_and_registry() -> None:
    tmp_ws = tempfile.mkdtemp(prefix="atelier_agy_fix_")
    try:
        set_configs: list[tuple[str, str]] = []

        def agy_handler(sid: str, _payload: dict[str, Any]):
            async def handle(sup: _MockSupervisor, _sess: dict[str, Any], raw: str) -> None:
                msg = json.loads(raw)
                m = msg.get("method")
                rid = msg.get("id")
                if m == "initialize":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": rid,
                                "result": {
                                    "protocolVersion": 1,
                                    "agentCapabilities": {
                                        "loadSession": True,
                                        "sessionCapabilities": {"resume": {}},
                                    },
                                    "agentInfo": {"name": "Antigravity ACP Server", "version": "1.5.30"},
                                },
                            }
                        )
                        + "\n",
                    )
                elif m == "session/new":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": rid,
                                "result": {
                                    "sessionId": "agy_up_1",
                                    "configOptions": [
                                        {"id": "model"},
                                        {"id": "thought_level"},
                                        {"id": "mode"},
                                    ],
                                },
                            }
                        )
                        + "\n",
                    )
                elif m == "session/set_config_option":
                    set_configs.append((msg["params"]["configId"], msg["params"]["value"]))
                    sup.push_chunk(
                        sid, "stdout", json.dumps({"jsonrpc": "2.0", "id": rid, "result": {}}) + "\n"
                    )
                elif m == "session/prompt":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": rid,
                                "result": {
                                    "stopReason": "end_turn",
                                    "usage": {"inputTokens": 42, "outputTokens": 12},
                                },
                            }
                        )
                        + "\n",
                    )
                elif m == "user":
                    # Not called for ACP
                    pass

            return handle

        sup = _MockSupervisor(
            [
                {"adapterId": "opencode", "installationState": "ready", "executablePath": "x", "version": "1.19.6"},
                {"adapterId": "gemini_cli", "installationState": "not_installed"},
                {"adapterId": "agy", "installationState": "ready", "executablePath": r"C:\Local\agy.EXE", "version": "1.5.30"},
            ],
            agy_handler,
        )
        registry = RuntimeAdapterRegistry(sup)
        matrix = await registry.detect_all()
        assert len(matrix) == 7
        assert {"opencode", "gemini_cli", "agy"}.issubset({item["adapter_id"] for item in matrix})
        assert registry.normalize_id("antigravity_cli") == "agy"

        agy = registry.get("antigravity_cli")
        assert isinstance(agy, AntigravityCliAdapter)
        caps = await agy.probe()
        assert caps.supports_acp and caps.supports_effort_selection and caps.supports_cli_sandbox

        started = await agy.start(
            StartSessionConfig(
                agent_id="a_agy",
                run_id="r_agy",
                workspace_root=tmp_ws,
                model="gemini-4-hydrogen",
                effort="low",
                mode="plan",
                sandbox_mode="cli_sandbox",
            )
        )
        args = sup.spawned[0]["args"]
        assert "--stdio" in args and "--process-per-session" in args and "--sandbox" in args
        assert "--dangerously-skip-permissions" not in args
        assert ("model", "gemini-4-hydrogen") in set_configs
        assert ("thought_level", "low") in set_configs
        assert ("mode", "plan") in set_configs

        prompt_res = await agy.prompt(started["sessionId"], "Inspect workspace")
        assert prompt_res["usage"] == {"inputTokens": 42, "outputTokens": 12}
        await agy.stop(started["sessionId"])

        # Now verify separate stream-json headless transport + stderr preservation
        def sj_handler(sid: str, _payload: dict[str, Any]):
            async def handle(sup_inner: _MockSupervisor, _sess: dict[str, Any], raw: str) -> None:
                msg = json.loads(raw)
                assert msg["type"] == "user"
                sup_inner.push_chunk(sid, "stderr", "telemetry diag line\n")
                sup_inner.push_chunk(
                    sid,
                    "stdout",
                    json.dumps(
                        {
                            "type": "assistant",
                            "session_id": "conv_sj_9",
                            "message": {"content": [{"type": "text", "text": "Stream OK"}]},
                        }
                    )
                    + "\n",
                )
                sup_inner.push_chunk(
                    sid,
                    "stdout",
                    json.dumps(
                        {
                            "type": "result",
                            "session_id": "conv_sj_9",
                            "result": "Stream OK",
                            "usage": {"totalTokens": 99},
                        }
                    )
                    + "\n",
                )

            return handle

        sup.handler_factory = sj_handler
        sj_start = await agy.start(
            StartSessionConfig(
                agent_id="a_sj",
                run_id="r_sj",
                workspace_root=tmp_ws,
                protocol_mode="ndjson",
                model="gemini-4-hydrogen",
                effort="medium",
                mode="plan",
            )
        )
        sj_args = sup.spawned[-1]["args"]
        assert "--input-format" in sj_args and "stream-json" in sj_args
        assert "--dangerously-skip-permissions" not in sj_args

        sj_evs: list[dict[str, Any]] = []

        async def _consume_sj() -> None:
            async for ev in agy.stream_events(sj_start["sessionId"]):
                sj_evs.append(ev)

        task = asyncio.create_task(_consume_sj())
        sj_res = await agy.prompt(sj_start["sessionId"], "Hello headless")
        assert sj_res["upstreamSessionId"] == "conv_sj_9"
        assert sj_res["usage"] == {"totalTokens": 99}
        await agy.stop(sj_start["sessionId"])
        await task
        assert any(
            e["type"] == "terminal.output" and e["payload"].get("stream") == "stderr"
            for e in sj_evs
        )
        print("[PASS] Antigravity ACP, stream-json, and registry matrix passed")
    finally:
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def run_live_agy_verification() -> None:
    exe = Path(r"C:\Users\yashb\AppData\Local\agy\bin\agy.EXE")
    if not exe.is_file():
        print("[SKIP] Live agy test skipped (binary absent)")
        return

    from test_opencode_p2_03 import _LocalProcessSupervisor  # reuse helper without duplication

    tmp_ws = Path(tempfile.mkdtemp(prefix="atelier_agy_live_"))
    target = tmp_ws / "notes.txt"
    target.write_text("STATUS=PENDING\nOWNER=ATELIER\n", encoding="utf-8")

    async def _allow_ws_edit(req: dict[str, Any]) -> dict[str, Any]:
        print(f"[LIVE agy perm_req] {json.dumps(req)[:220]}", flush=True)
        for opt in req.get("options") or []:
            if isinstance(opt, dict) and opt.get("kind") in ("allow_once", "allow_always"):
                return {"outcome": {"outcome": "selected", "optionId": opt["optionId"]}}
        return {"outcome": {"outcome": "cancelled"}}

    sup = _LocalProcessSupervisor(str(exe))
    adapter = AntigravityCliAdapter(sup, permission_callback=_allow_ws_edit)  # type: ignore[arg-type]
    sid: str | None = None
    collected: list[dict[str, Any]] = []
    try:
        started = await adapter.start(
            StartSessionConfig(
                agent_id="agent_live_agy",
                run_id="run_live_agy",
                workspace_root=str(tmp_ws),
                model="gemini-4-hydrogen",
                effort="low",
                mode="accept-edits",
            )
        )
        sid = started["sessionId"]
        print(f"[LIVE agy] started sessionId={sid}, upstream={started.get('upstreamSessionId')}", flush=True)

        async def _consume() -> None:
            assert sid is not None
            async for ev in adapter.stream_events(sid):
                collected.append(ev)
                print(f"[LIVE agy ev] {ev['type']}: {json.dumps(ev['payload'])[:180]}", flush=True)

        consumer = asyncio.create_task(_consume())
        turn = await adapter.prompt(
            sid,
            "Read notes.txt in this directory and update STATUS=PENDING to STATUS=VERIFIED_BY_AGY while preserving OWNER=ATELIER.",
        )
        print(f"[LIVE agy] turn completed: {turn}", flush=True)
        await adapter.stop(sid)
        await consumer

        after = target.read_text(encoding="utf-8")
        print(f"[LIVE agy] file_after={after!r}, events={len(collected)}", flush=True)
        assert "STATUS=VERIFIED_BY_AGY" in after, f"agy edit missing: {after!r}"
        assert "OWNER=ATELIER" in after
        print("[PASS] Live Antigravity ACP read+edit test passed cleanly")
    finally:
        if sid:
            try:
                await adapter.stop(sid)
            except Exception:
                pass
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def _main() -> None:
    await test_gemini_missing_binary_and_acp_fixture()
    await test_antigravity_acp_stream_json_and_registry()
    if "--live" in sys.argv or os.environ.get("ATELIER_RUN_LIVE_CLI_TESTS") == "1":
        await run_live_agy_verification()


if __name__ == "__main__":
    asyncio.run(_main())
