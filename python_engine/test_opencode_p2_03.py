"""P2-03 OpenCodeAdapter & ACP JSON-RPC contract + optional live CLI tests."""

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
from adapters.base import StartSessionConfig  # noqa: E402
from adapters.opencode import OpenCodeAdapter  # noqa: E402


class _FakeSupervisor:
    """In-memory programmable supervisor double simulating chunked stdio_structured frames."""

    def __init__(self, handler_factory, *, installed: bool = True) -> None:
        self.installed = installed
        self.handler_factory = handler_factory
        self.spawned: list[dict[str, Any]] = []
        self.sessions: dict[str, dict[str, Any]] = {}
        self.terminated: list[str] = []

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        if not self.installed:
            return [
                {
                    "adapterId": "opencode",
                    "displayName": "OpenCode",
                    "executablePath": None,
                    "version": None,
                    "supportedProtocols": ["acp", "ndjson"],
                    "supportedModes": ["stdio_structured", "conpty"],
                    "installationState": "not_installed",
                    "binarySource": "none",
                    "installHint": "Install OpenCode",
                }
            ]
        return [
            {
                "adapterId": "opencode",
                "displayName": "OpenCode",
                "executablePath": r"C:\Users\yashb\.opencode\bin\opencode.exe",
                "version": "1.19.6",
                "supportedProtocols": ["acp", "ndjson"],
                "supportedModes": ["stdio_structured", "conpty"],
                "installationState": "ready",
                "binarySource": "user_local_bin",
                "installHint": None,
            }
        ]

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        return {"workspaceRoot": str(Path(workspace_root).resolve()), "resolvedTarget": target_path}

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.spawned.append(payload)
        sid = payload["sessionId"]
        state = {
            "pid": 4200 + len(self.spawned),
            "state": "running",
            "exitCode": None,
            "chunks": [],
            "nextSeq": 1,
            "stdinHistory": [],
            "handler": self.handler_factory(sid, payload),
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
        return {
            "sessionId": session_id,
            "pid": s["pid"],
            "state": s["state"],
            "exitCode": s["exitCode"],
        }

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        s = self.sessions[session_id]
        ready = [c for c in s["chunks"] if c["seq"] > after_seq]
        if not ready and s["state"] == "running":
            await asyncio.sleep(min(wait_ms, 25) / 1000.0)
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
        s["stdinHistory"].append(data)
        await s["handler"](self, s, data)

    async def interrupt(self, session_id: str) -> None:
        return None

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        self.terminated.append(session_id)
        s = self.sessions[session_id]
        s["state"] = "terminated"
        s["exitCode"] = 1
        return await self.get_process(session_id)

    async def resize(self, session_id: str, cols: int, rows: int) -> None:
        raise RuntimeError("Resize unsupported in stdio_structured")


class _LocalProcessSupervisor:
    """Thin local async bridge wrapping real opencode.exe subprocess for live verification."""

    def __init__(self, exe_path: str) -> None:
        self.exe_path = exe_path
        self.procs: dict[str, dict[str, Any]] = {}

    async def probe_clis(self, refresh: bool = False) -> list[dict[str, Any]]:
        return [
            {
                "adapterId": "opencode",
                "displayName": "OpenCode",
                "executablePath": self.exe_path,
                "version": "1.19.6",
                "supportedProtocols": ["acp", "ndjson"],
                "supportedModes": ["stdio_structured"],
                "installationState": "ready",
            }
        ]

    async def canonicalize_workspace(
        self, workspace_root: str, target_path: str | None = None
    ) -> dict[str, Any]:
        return {"workspaceRoot": str(Path(workspace_root).resolve()), "resolvedTarget": target_path}

    async def spawn_process(self, payload: dict[str, Any]) -> dict[str, Any]:
        sid = payload["sessionId"]
        args = payload["args"]
        cwd = payload["workspaceRoot"]
        proc = subprocess.Popen(
            [self.exe_path, *args],
            cwd=cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
        )
        entry: dict[str, Any] = {
            "proc": proc,
            "chunks": [],
            "nextSeq": 1,
            "state": "running",
            "exitCode": None,
            "loop": asyncio.get_running_loop(),
        }
        self.procs[sid] = entry

        import threading

        def _reader(stream, name: str) -> None:
            fd = stream.fileno()
            while True:
                raw_bytes = os.read(fd, 8192)
                if not raw_bytes:
                    break
                text = raw_bytes.decode("utf-8", errors="replace")
                seq = entry["nextSeq"]
                entry["nextSeq"] += 1
                entry["chunks"].append({"seq": seq, "stream": name, "data": text})

        threading.Thread(target=_reader, args=(proc.stdout, "stdout"), daemon=True).start()
        threading.Thread(target=_reader, args=(proc.stderr, "stderr"), daemon=True).start()
        return {"sessionId": sid, "pid": proc.pid, "state": "running", "isolationClass": "host_supervised"}

    async def poll_events(
        self, session_id: str, after_seq: int = 0, wait_ms: int = 200
    ) -> dict[str, Any]:
        e = self.procs[session_id]
        proc: subprocess.Popen = e["proc"]
        rc = proc.poll()
        if rc is not None and e["state"] == "running":
            e["state"] = "exited" if rc == 0 else "failed"
            e["exitCode"] = rc
        ready = [c for c in e["chunks"] if c["seq"] > after_seq]
        if not ready and e["state"] == "running":
            await asyncio.sleep(min(wait_ms, 30) / 1000.0)
            ready = [c for c in e["chunks"] if c["seq"] > after_seq]
        return {
            "sessionId": session_id,
            "state": e["state"],
            "exitCode": e["exitCode"],
            "nextSeq": e["nextSeq"],
            "chunks": ready,
        }

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        proc: subprocess.Popen = self.procs[session_id]["proc"]
        if proc.stdin:
            proc.stdin.write(data.encode("utf-8"))
            proc.stdin.flush()

    async def interrupt(self, session_id: str) -> None:
        return None

    async def terminate(self, session_id: str, grace_ms: int = 500) -> dict[str, Any]:
        e = self.procs[session_id]
        proc: subprocess.Popen = e["proc"]
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=grace_ms / 1000.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        e["state"] = "terminated"
        e["exitCode"] = proc.returncode
        return {"sessionId": session_id, "state": e["state"], "exitCode": e["exitCode"]}

    async def get_process(self, session_id: str) -> dict[str, Any]:
        e = self.procs[session_id]
        return {"sessionId": session_id, "state": e["state"], "exitCode": e["exitCode"], "pid": e["proc"].pid}

    async def resize(self, session_id: str, cols: int, rows: int) -> None:
        pass


async def test_acp_split_chunks_tools_permissions_cancel_and_auth_error() -> None:
    tmp_ws = tempfile.mkdtemp(prefix="atelier_oc_ws_")
    try:
        perm_replies: list[dict[str, Any]] = []
        cancelled_seen = False

        def make_handler(sid: str, _payload: dict[str, Any]):
            async def handle(sup: _FakeSupervisor, sess: dict[str, Any], raw: str) -> None:
                nonlocal cancelled_seen
                msg = json.loads(raw)
                method = msg.get("method")
                rpc_id = msg.get("id")
                if method == "initialize":
                    resp = {
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": {
                            "protocolVersion": 1,
                            "agentCapabilities": {
                                "loadSession": True,
                                "sessionCapabilities": {"resume": {}},
                            },
                            "agentInfo": {"name": "OpenCode", "version": "1.19.6"},
                            "authMethods": [{"id": "opencode-login", "name": "Login"}],
                        },
                    }
                    # Deliberately split JSON frame across two stdio chunks
                    enc = json.dumps(resp) + "\n"
                    sup.push_chunk(sid, "stdout", enc[:22])
                    sup.push_chunk(sid, "stdout", enc[22:])
                elif method == "session/new":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": rpc_id,
                                "result": {
                                    "sessionId": "ses_oc_upstream_99",
                                    "configOptions": [
                                        {"id": "model", "category": "model", "type": "select"}
                                    ],
                                },
                            }
                        )
                        + "\n",
                    )
                elif method == "session/set_config_option":
                    sup.push_chunk(
                        sid, "stdout", json.dumps({"jsonrpc": "2.0", "id": rpc_id, "result": {}}) + "\n"
                    )
                elif method == "session/prompt":
                    text = msg["params"]["prompt"][0]["text"]
                    if text == "trigger_auth_fail":
                        sup.push_chunk(
                            sid,
                            "stdout",
                            json.dumps(
                                {
                                    "jsonrpc": "2.0",
                                    "id": rpc_id,
                                    "error": {"code": -32000, "message": "Authentication required"},
                                }
                            )
                            + "\n",
                        )
                        return

                    # Stream tool_call + message chunk + server permission request
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "method": "session/update",
                                "params": {
                                    "sessionId": "ses_oc_upstream_99",
                                    "update": {
                                        "sessionUpdate": "tool_call",
                                        "toolCallId": "tc_1",
                                        "title": "read workspace file",
                                        "kind": "read",
                                        "status": "in_progress",
                                    },
                                },
                            }
                        )
                        + "\n",
                    )
                    # Server asks client permission (should fail closed cleanly!)
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": 9001,
                                "method": "session/request_permission",
                                "params": {
                                    "sessionId": "ses_oc_upstream_99",
                                    "toolCall": {"toolCallId": "tc_2", "title": "write sample.txt"},
                                    "options": [
                                        {"optionId": "opt_allow", "kind": "allow_once", "name": "Allow"},
                                        {"optionId": "opt_deny", "kind": "reject_once", "name": "Deny"},
                                    ],
                                },
                            }
                        )
                        + "\n",
                    )
                    sess["promptRpcId"] = rpc_id
                elif "id" in msg and msg["id"] == 9001:
                    perm_replies.append(msg)
                    # Finish tool & turn after client responds fail-closed to permission
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "method": "session/update",
                                "params": {
                                    "sessionId": "ses_oc_upstream_99",
                                    "update": {
                                        "sessionUpdate": "tool_call_update",
                                        "toolCallId": "tc_1",
                                        "status": "completed",
                                    },
                                },
                            }
                        )
                        + "\n",
                    )
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "method": "session/update",
                                "params": {
                                    "sessionId": "ses_oc_upstream_99",
                                    "update": {
                                        "sessionUpdate": "agent_message_chunk",
                                        "content": {"type": "text", "text": "Done reading file."},
                                    },
                                },
                            }
                        )
                        + "\n",
                    )
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": sess["promptRpcId"],
                                "result": {"stopReason": "end_turn"},
                            }
                        )
                        + "\n",
                    )
                elif method == "session/cancel":
                    cancelled_seen = True

            return handle

        sup = _FakeSupervisor(make_handler)
        adapter = OpenCodeAdapter(sup)  # NO permission callback -> must fail closed!

        inst = await adapter.detect()
        assert inst.installed and inst.version == "1.19.6"

        caps = await adapter.probe()
        assert caps.supports_acp and caps.supports_session_resume and not caps.supports_cli_sandbox

        started = await adapter.start(
            StartSessionConfig(
                agent_id="agent_1",
                run_id="run_1",
                workspace_root=tmp_ws,
                model="opencode/big-pickle",
                correlation_id="corr_1",
            )
        )
        sid = started["sessionId"]
        assert started["upstreamSessionId"] == "ses_oc_upstream_99"

        # CLI sandbox must be rejected honestly for OpenCode
        try:
            await adapter.start(
                StartSessionConfig(
                    agent_id="agent_1",
                    run_id="run_sandbox_fail",
                    workspace_root=tmp_ws,
                    sandbox_mode="cli_sandbox",
                )
            )
            raise AssertionError("Expected OpenCode cli_sandbox rejection")
        except AcpRpcError:
            pass

        events_collected: list[dict[str, Any]] = []

        async def _consume() -> None:
            async for ev in adapter.stream_events(sid):
                events_collected.append(ev)

        consumer = asyncio.create_task(_consume())
        turn_res = await adapter.prompt(sid, "Read sample.txt")
        assert turn_res["stopReason"] == "end_turn"
        assert len(perm_replies) == 1
        assert perm_replies[0]["result"] == {"outcome": {"outcome": "selected", "optionId": "opt_deny"}}

        # Auth failure categorization check
        try:
            await adapter.prompt(sid, "trigger_auth_fail")
            raise AssertionError("Expected auth AcpRpcError")
        except AcpRpcError as err:
            assert err.is_auth_error

        await adapter.interrupt(sid)
        assert cancelled_seen
        await adapter.stop(sid)
        await consumer

        ev_types = {e["type"] for e in events_collected}
        assert {
            "session.created",
            "tool.started",
            "tool.approval_required",
            "tool.denied",
            "tool.completed",
            "terminal.output",
            "model.completed",
            "model.failed",
            "session.closed",
        }.issubset(ev_types), ev_types
        print("[PASS] OpenCode ACP fixture contract test passed cleanly")
    finally:
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def test_ndjson_protocol_and_version_mismatch() -> None:
    tmp_ws = tempfile.mkdtemp(prefix="atelier_oc_ndjson_")
    try:
        async def _noop(_sup, _sess, _raw):
            return None

        sup = _FakeSupervisor(lambda _sid, _payload: _noop)
        orig_spawn = sup.spawn_process

        async def wrapped_spawn(payload: dict[str, Any]) -> dict[str, Any]:
            res = await orig_spawn(payload)
            sid = payload["sessionId"]
            s = sup.sessions[sid]
            s["chunks"].extend(
                [
                    {
                        "seq": 1,
                        "stream": "stdout",
                        "data": json.dumps({"type": "text", "sessionID": "ses_ndjson_1", "part": {"text": "Hello NDJSON"}})
                        + "\n",
                    },
                    {
                        "seq": 2,
                        "stream": "stdout",
                        "data": json.dumps(
                            {
                                "type": "step_finish",
                                "sessionID": "ses_ndjson_1",
                                "part": {"reason": "stop", "tokens": {"input": 10, "output": 5}, "cost": 0.0},
                            }
                        )
                        + "\n",
                    },
                ]
            )
            s["nextSeq"] = 3
            s["state"] = "exited"
            s["exitCode"] = 0
            return res

        sup.spawn_process = wrapped_spawn  # type: ignore[method-assign]
        adapter = OpenCodeAdapter(sup)
        started = await adapter.start(
            StartSessionConfig(
                agent_id="agent_nd",
                run_id="run_nd",
                workspace_root=tmp_ws,
                protocol_mode="ndjson",
                model="opencode/big-pickle",
                effort="high",
            )
        )
        sid = started["sessionId"]
        res = await adapter.prompt(sid, "Say hi")
        assert res["upstreamSessionId"] == "ses_ndjson_1"
        assert res["usage"] == {"input": 10, "output": 5}
        assert "--format" in sup.spawned[0]["args"] and "--variant" in sup.spawned[0]["args"]
        await adapter.stop(sid)
        print("[PASS] OpenCode NDJSON fixture test passed cleanly")
    finally:
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def test_protocol_version_negotiation_rejects_mismatch() -> None:
    tmp_ws = tempfile.mkdtemp(prefix="atelier_oc_ver_")
    try:
        def bad_ver_handler(sid: str, _payload: dict[str, Any]):
            async def handle(sup: _FakeSupervisor, _sess: dict[str, Any], raw: str) -> None:
                msg = json.loads(raw)
                if msg.get("method") == "initialize":
                    sup.push_chunk(
                        sid,
                        "stdout",
                        json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 99}}) + "\n",
                    )

            return handle

        sup = _FakeSupervisor(bad_ver_handler)
        adapter = OpenCodeAdapter(sup)
        try:
            await adapter.start(
                StartSessionConfig(agent_id="a", run_id="r", workspace_root=tmp_ws)
            )
            raise AssertionError("Expected incompatible protocolVersion failure")
        except AcpRpcError as err:
            assert "Incompatible ACP protocolVersion" in str(err)
        print("[PASS] Protocol version negotiation rejection verified")
    finally:
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def run_live_opencode_verification() -> None:
    exe = Path(r"C:\Users\yashb\.opencode\bin\opencode.exe")
    if not exe.is_file():
        print("[SKIP] Live OpenCode test skipped (binary absent)")
        return
    tmp_ws = Path(tempfile.mkdtemp(prefix="atelier_oc_live_"))
    target_file = tmp_ws / "notes.txt"
    target_file.write_text("STATUS=PENDING\nOWNER=ATELIER\n", encoding="utf-8")

    async def _allow_temp_ws_perm(req: dict[str, Any]) -> dict[str, Any]:
        print(f"[LIVE OpenCode perm_req] {json.dumps(req)[:240]}", flush=True)
        for opt in req.get("options") or []:
            if isinstance(opt, dict) and opt.get("kind") == "allow_once":
                return {"outcome": {"outcome": "selected", "optionId": opt["optionId"]}}
        return {"outcome": {"outcome": "cancelled"}}

    sup = _LocalProcessSupervisor(str(exe))
    adapter = OpenCodeAdapter(sup, permission_callback=_allow_temp_ws_perm)  # type: ignore[arg-type]
    collected: list[dict[str, Any]] = []
    sid: str | None = None
    try:
        started = await adapter.start(
            StartSessionConfig(
                agent_id="agent_live_oc",
                run_id="run_live_oc",
                workspace_root=str(tmp_ws),
                model=os.environ.get("ATELIER_OPENCODE_TEST_MODEL", "groq/openai/gpt-oss-120b"),
                pure_mode=True,
            )
        )
        sid = started["sessionId"]
        print(f"[LIVE OpenCode] started sessionId={sid}, upstream={started.get('upstreamSessionId')}", flush=True)

        async def _consume() -> None:
            assert sid is not None
            async for ev in adapter.stream_events(sid):
                collected.append(ev)
                print(f"[LIVE OpenCode ev] {ev['type']}: {json.dumps(ev['payload'])[:180]}", flush=True)

        consumer = asyncio.create_task(_consume())
        turn = await adapter.prompt(
            sid,
            "Read notes.txt and edit it so STATUS=PENDING becomes STATUS=VERIFIED_BY_OPENCODE, keeping OWNER=ATELIER intact. Reply with DONE once verified.",
        )
        print(f"[LIVE OpenCode] turn completed: {turn}")
        await adapter.stop(sid)
        await consumer

        updated_text = target_file.read_text(encoding="utf-8")
        ev_types = [e["type"] for e in collected]
        print(f"[LIVE OpenCode] file_after={updated_text!r}, events={len(collected)}, types={sorted(set(ev_types))}")
        assert "STATUS=VERIFIED_BY_OPENCODE" in updated_text, f"File edit missing: {updated_text!r}"
        assert "OWNER=ATELIER" in updated_text, f"Unrequested clobber: {updated_text!r}"
        assert any(e["type"] == "session.created" for e in collected)
        assert any(e["type"] == "model.completed" for e in collected)
        print("[PASS] Live OpenCode ACP read+edit+history test succeeded cleanly")
    finally:
        if sid:
            try:
                await adapter.stop(sid)
            except Exception:
                pass
        shutil.rmtree(tmp_ws, ignore_errors=True)


async def _main() -> None:
    await test_acp_split_chunks_tools_permissions_cancel_and_auth_error()
    await test_ndjson_protocol_and_version_mismatch()
    await test_protocol_version_negotiation_rejects_mismatch()
    if "--live" in sys.argv or os.environ.get("ATELIER_RUN_LIVE_CLI_TESTS") == "1":
        await run_live_opencode_verification()


if __name__ == "__main__":
    asyncio.run(_main())
