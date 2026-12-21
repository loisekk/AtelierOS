"""Antigravity CLI (`agy`) runtime adapter (`agy acp --stdio --process-per-session` & headless stream-json)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import json
from typing import Any, AsyncIterator
import uuid

from supervisor_client import SupervisorClientProtocol
from .acp_client import AcpRpcError, AcpSessionDriver
from .base import (
    PermissionCallback,
    RuntimeCapabilities,
    RuntimeInstallation,
    StartSessionConfig,
    make_runtime_event,
)

AGY_INSTALL_URL = "https://antigravity.google/docs/cli/"
ALLOWED_AGY_MODES = frozenset({"default", "accept-edits", "auto", "plan"})
ALLOWED_AGY_EFFORTS = frozenset({"none", "low", "medium", "high", "xhigh", "max"})


@dataclass
class _AgyStreamJsonSession:
    session_id: str
    config: StartSessionConfig
    canonical_cwd: str
    pid: int | None = None
    upstream_session_id: str | None = None
    process_state: str = "running"
    exit_code: int | None = None
    after_seq: int = 0
    stdout_buf: str = ""
    closed: bool = False
    events: asyncio.Queue[dict[str, Any] | None] = field(default_factory=asyncio.Queue)
    poll_task: asyncio.Task[None] | None = None
    result_future: asyncio.Future[dict[str, Any]] | None = None


def parse_agy_stream_json_record(
    line: str,
    *,
    agent_id: str,
    run_id: str,
    session_id: str,
    correlation_id: str,
    process_id: int | None,
    task_id: str | None,
    known_secrets: list[str] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Converts one `agy -p --output-format stream-json` NDJSON record into `(RuntimeEvent, result_meta)`."""
    try:
        obj = json.loads(line)
    except json.JSONDecodeError:
        ev = make_runtime_event(
            event_type="terminal.output",
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            process_id=process_id,
            task_id=task_id,
            correlation_id=correlation_id,
            source="adapter.agy.stream_json",
            payload={"stream": "stdout", "channel": "non_json", "text": line},
            known_secrets=known_secrets,
        )
        return ev, None

    if not isinstance(obj, dict):
        return None, None

    rec_type = str(obj.get("type") or "")
    conv_id = obj.get("session_id") or obj.get("conversation_id") or obj.get("sessionId")
    result_meta: dict[str, Any] | None = (
        {"upstreamSessionId": str(conv_id)} if isinstance(conv_id, str) and conv_id else None
    )

    if rec_type in ("assistant", "message", "delta"):
        msg = obj.get("message") if isinstance(obj.get("message"), dict) else {}
        content = msg.get("content") if msg else obj.get("content")
        text = ""
        if isinstance(content, str):
            text = content
        elif isinstance(content, list):
            text = "".join(
                str(b.get("text") or "")
                for b in content
                if isinstance(b, dict) and b.get("type") in ("text", None)
            )
        elif isinstance(obj.get("text"), str):
            text = obj["text"]
        return (
            make_runtime_event(
                event_type="terminal.output",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.agy.stream_json",
                payload={"stream": "stream_json", "channel": "agent_message", "text": text},
                known_secrets=known_secrets,
            ),
            result_meta,
        )

    if rec_type in ("tool_use", "tool_call"):
        return (
            make_runtime_event(
                event_type="tool.started",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.agy.stream_json",
                payload=obj,
                known_secrets=known_secrets,
            ),
            result_meta,
        )

    if rec_type == "tool_result":
        failed = bool(obj.get("is_error") or obj.get("error"))
        return (
            make_runtime_event(
                event_type="tool.failed" if failed else "tool.completed",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.agy.stream_json",
                payload=obj,
                known_secrets=known_secrets,
            ),
            result_meta,
        )

    if rec_type == "result":
        usage = obj.get("usage") if isinstance(obj.get("usage"), dict) else None
        is_err = bool(obj.get("is_error"))
        meta = dict(result_meta or {})
        meta.update(
            {
                "turnComplete": True,
                "isError": is_err,
                "usage": usage,
                "resultText": obj.get("result"),
            }
        )
        return (
            make_runtime_event(
                event_type="model.failed" if is_err else "model.completed",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.agy.stream_json",
                payload={
                    "usage": usage,
                    "result": obj.get("result"),
                    "subtype": obj.get("subtype"),
                    "isError": is_err,
                },
                known_secrets=known_secrets,
            ),
            meta,
        )

    if rec_type == "error":
        meta = dict(result_meta or {})
        meta.update({"turnComplete": True, "isError": True, "error": obj.get("error") or obj})
        return (
            make_runtime_event(
                event_type="model.failed",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.agy.stream_json",
                payload=obj,
                known_secrets=known_secrets,
            ),
            meta,
        )

    return (
        make_runtime_event(
            event_type="terminal.output",
            agent_id=agent_id,
            run_id=run_id,
            session_id=session_id,
            process_id=process_id,
            task_id=task_id,
            correlation_id=correlation_id,
            source="adapter.agy.stream_json",
            payload={"stream": "stream_json", "channel": rec_type or "event", "data": obj},
            known_secrets=known_secrets,
        ),
        result_meta,
    )


class AntigravityCliAdapter:
    """Antigravity CLI (`agy`) adapter with ACP primary and isolated headless stream-json mode."""

    adapter_id = "agy"

    def __init__(
        self,
        supervisor: SupervisorClientProtocol,
        *,
        permission_callback: PermissionCallback | None = None,
        known_secrets: list[str] | None = None,
    ) -> None:
        self._supervisor = supervisor
        self._permission_callback = permission_callback
        self._known_secrets = known_secrets or []
        self._acp_sessions: dict[str, AcpSessionDriver] = {}
        self._stream_sessions: dict[str, _AgyStreamJsonSession] = {}
        self._pty_sessions: dict[str, dict[str, Any]] = {}

    async def detect(self, *, refresh: bool = False) -> RuntimeInstallation:
        clis = await self._supervisor.probe_clis(refresh=refresh)
        match = next((c for c in clis if c.get("adapterId") == self.adapter_id), None)
        if not match or match.get("installationState") == "not_installed":
            return RuntimeInstallation(
                adapter_id=self.adapter_id,
                installed=False,
                executable_path=None,
                version=None,
                auth_status="not_installed",
                install_url=AGY_INSTALL_URL,
                diagnostic=(match or {}).get("installHint") or "Antigravity CLI (`agy`) not found",
                supported_protocols=["acp", "stream_json"],
                supported_modes=["stdio_structured", "conpty"],
            )
        state = str(match.get("installationState") or "")
        return RuntimeInstallation(
            adapter_id=self.adapter_id,
            installed=state == "ready",
            executable_path=match.get("executablePath"),
            version=match.get("version"),
            auth_status="unknown" if state == "ready" else "not_installed",
            install_url=AGY_INSTALL_URL,
            diagnostic=match.get("installHint"),
            supported_protocols=list(match.get("supportedProtocols") or ["acp", "stream_json"]),
            supported_modes=list(match.get("supportedModes") or ["stdio_structured", "conpty"]),
        )

    async def probe(self) -> RuntimeCapabilities:
        return RuntimeCapabilities(
            adapter_id=self.adapter_id,
            supports_acp=True,
            supports_pty=True,
            supports_json_stream=True,
            supports_cancel_turn=True,
            supports_pause_tools=False,
            supports_stop_after_step=False,
            supports_session_resume=True,
            supports_model_selection=True,
            supports_effort_selection=True,
            supports_usage_telemetry=True,
            supports_cli_sandbox=True,
            supports_custom_context=True,
            supports_memory_context=True,
            supports_tool_schema_injection=False,
            supports_native_mcp=True,
            supports_skill_injection=True,
            supports_permission_interception=True,
            supports_cancellation=True,
            notes="Runs `agy acp --stdio --process-per-session` safely; --dangerously-skip-permissions is forbidden; headless stream-json & ConPTY internal tools unintercepted.",
        )

    async def start(self, config: StartSessionConfig) -> dict[str, Any]:
        ws_info = await self._supervisor.canonicalize_workspace(config.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])
        canon_add_dirs: list[str] = []
        for raw_dir in config.additional_directories:
            checked = await self._supervisor.canonicalize_workspace(raw_dir)
            canon_add_dirs.append(str(checked["workspaceRoot"]))

        session_id = config.session_id or f"agy_{uuid.uuid4().hex[:12]}"

        if config.transport == "conpty" or config.protocol_mode == "pty":
            args: list[str] = []
            if config.sandbox_mode == "cli_sandbox":
                args.append("--sandbox")
            proc_info = await self._supervisor.spawn_process(
                {
                    "sessionId": session_id,
                    "adapterId": self.adapter_id,
                    "args": args,
                    "workspaceRoot": canon_ws,
                    "transportMode": "conpty",
                    "isolationClass": config.sandbox_mode,
                    "cols": config.cols,
                    "rows": config.rows,
                    "transcriptDir": config.transcript_dir,
                }
            )
            self._pty_sessions[session_id] = {"config": config, "processInfo": proc_info}
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "transport": "conpty",
                "protocolMode": "pty",
                "isolationClass": proc_info.get("isolationClass", config.sandbox_mode),
                "pid": proc_info.get("pid"),
                "state": proc_info.get("state"),
            }

        if config.protocol_mode == "ndjson":
            return await self._start_stream_json(session_id, config, canon_ws, canon_add_dirs)

        # Primary interactive ACP transport: `agy acp --stdio --process-per-session`
        acp_args = ["acp", "--stdio", "--process-per-session"]
        if config.sandbox_mode == "cli_sandbox":
            acp_args.append("--sandbox")
        for extra_dir in canon_add_dirs:
            acp_args.extend(["--add-dir", extra_dir])

        driver = AcpSessionDriver(
            supervisor=self._supervisor,
            config=config,
            session_id=session_id,
            source_name="adapter.agy",
            permission_callback=self._permission_callback,
            known_secrets=self._known_secrets,
        )
        proc_info = await self._supervisor.spawn_process(
            {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "args": acp_args,
                "workspaceRoot": canon_ws,
                "transportMode": "stdio_structured",
                "isolationClass": config.sandbox_mode,
                "transcriptDir": config.transcript_dir,
            }
        )
        driver.attach_process_meta(proc_info)
        try:
            await driver.initialize()
            await driver.open_or_resume_session(canon_ws)
            if config.model:
                await driver.apply_config_option("model", config.model)
            if config.effort:
                effort = config.effort if config.effort in ALLOWED_AGY_EFFORTS else None
                if effort is None:
                    raise AcpRpcError(f"Unsupported Antigravity effort '{config.effort}'")
                await driver.apply_config_option("thought_level", effort)
            if config.mode:
                if config.mode not in ALLOWED_AGY_MODES:
                    raise AcpRpcError(f"Unsupported Antigravity mode '{config.mode}'")
                await driver.apply_config_option("mode", config.mode)
        except Exception:
            await driver.close(grace_ms=200)
            raise

        self._acp_sessions[session_id] = driver
        return {
            "sessionId": session_id,
            "adapterId": self.adapter_id,
            "transport": "stdio_structured",
            "protocolMode": "acp",
            "isolationClass": proc_info.get("isolationClass", config.sandbox_mode),
            "pid": driver.process_id,
            "upstreamSessionId": driver.upstream_session_id,
            "protocolVersion": driver.protocol_version,
            "agentInfo": driver.agent_info,
            "agentCapabilities": driver.agent_capabilities,
            "authMethods": [m.get("id") for m in driver.auth_methods if isinstance(m, dict)],
            "replayMode": driver.replay_mode,
            "state": "ready",
        }

    async def _start_stream_json(
        self,
        session_id: str,
        config: StartSessionConfig,
        canon_ws: str,
        canon_add_dirs: list[str],
    ) -> dict[str, Any]:
        args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json"]
        if config.sandbox_mode == "cli_sandbox":
            args.append("--sandbox")
        if config.model:
            args.extend(["--model", config.model])
        if config.effort:
            if config.effort not in ALLOWED_AGY_EFFORTS:
                raise AcpRpcError(f"Unsupported Antigravity effort '{config.effort}'")
            args.extend(["--effort", config.effort])
        if config.mode:
            if config.mode not in ALLOWED_AGY_MODES:
                raise AcpRpcError(f"Unsupported Antigravity mode '{config.mode}'")
            args.extend(["--mode", config.mode])
        else:
            args.extend(["--mode", "plan"])
        if config.resume_session_id:
            args.extend(["--conversation", config.resume_session_id])
        for d in canon_add_dirs:
            args.extend(["--add-dir", d])

        proc_info = await self._supervisor.spawn_process(
            {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "args": args,
                "workspaceRoot": canon_ws,
                "transportMode": "stdio_structured",
                "isolationClass": config.sandbox_mode,
                "transcriptDir": config.transcript_dir,
            }
        )
        sess = _AgyStreamJsonSession(
            session_id=session_id,
            config=config,
            canonical_cwd=canon_ws,
            pid=int(proc_info["pid"]) if isinstance(proc_info.get("pid"), int) else None,
            upstream_session_id=config.resume_session_id,
            process_state=str(proc_info.get("state") or "running"),
        )
        sess.events.put_nowait(
            make_runtime_event(
                event_type="session.resumed" if config.resume_session_id else "session.created",
                agent_id=config.agent_id,
                run_id=config.run_id,
                session_id=session_id,
                process_id=sess.pid,
                task_id=config.task_id,
                correlation_id=config.correlation_id or config.run_id,
                source="adapter.agy.stream_json",
                payload={
                    "protocolMode": "stream_json",
                    "isolationClass": proc_info.get("isolationClass", config.sandbox_mode),
                    "upstreamSessionId": config.resume_session_id,
                },
                known_secrets=self._known_secrets,
            )
        )
        sess.poll_task = asyncio.create_task(self._poll_stream_json(sess))
        self._stream_sessions[session_id] = sess
        return {
            "sessionId": session_id,
            "adapterId": self.adapter_id,
            "transport": "stdio_structured",
            "protocolMode": "stream_json",
            "isolationClass": proc_info.get("isolationClass", config.sandbox_mode),
            "pid": sess.pid,
            "upstreamSessionId": sess.upstream_session_id,
            "state": "ready",
        }

    async def _poll_stream_json(self, sess: _AgyStreamJsonSession) -> None:
        corr_id = sess.config.correlation_id or sess.config.run_id
        try:
            while not sess.closed:
                page = await self._supervisor.poll_events(
                    sess.session_id, after_seq=sess.after_seq, wait_ms=180
                )
                sess.process_state = str(page.get("state") or sess.process_state)
                if page.get("exitCode") is not None:
                    sess.exit_code = int(page["exitCode"])

                chunks = page.get("chunks") or []
                for chunk in chunks:
                    seq = int(chunk.get("seq", sess.after_seq))
                    if seq > sess.after_seq:
                        sess.after_seq = seq
                    stream = str(chunk.get("stream") or "stdout")
                    data = str(chunk.get("data") or "")
                    if not data:
                        continue
                    if stream == "stderr":
                        sess.events.put_nowait(
                            make_runtime_event(
                                event_type="terminal.output",
                                agent_id=sess.config.agent_id,
                                run_id=sess.config.run_id,
                                session_id=sess.session_id,
                                process_id=sess.pid,
                                task_id=sess.config.task_id,
                                correlation_id=corr_id,
                                source="adapter.agy.stream_json",
                                payload={"stream": "stderr", "text": data},
                                known_secrets=self._known_secrets,
                            )
                        )
                        continue
                    sess.stdout_buf += data
                    while "\n" in sess.stdout_buf:
                        line, sess.stdout_buf = sess.stdout_buf.split("\n", 1)
                        if not line.strip():
                            continue
                        ev, meta = parse_agy_stream_json_record(
                            line,
                            agent_id=sess.config.agent_id,
                            run_id=sess.config.run_id,
                            session_id=sess.session_id,
                            correlation_id=corr_id,
                            process_id=sess.pid,
                            task_id=sess.config.task_id,
                            known_secrets=self._known_secrets,
                        )
                        if meta:
                            if meta.get("upstreamSessionId"):
                                sess.upstream_session_id = meta["upstreamSessionId"]
                            if meta.get("turnComplete") and sess.result_future and not sess.result_future.done():
                                if meta.get("isError"):
                                    sess.result_future.set_exception(
                                        AcpRpcError(str(meta.get("resultText") or meta.get("error") or "agy error"))
                                    )
                                else:
                                    sess.result_future.set_result(meta)
                        if ev is not None:
                            sess.events.put_nowait(ev)

                if sess.process_state in ("exited", "terminated", "failed") and not chunks:
                    break
        except asyncio.CancelledError:
            raise
        finally:
            if sess.result_future and not sess.result_future.done():
                sess.result_future.set_exception(
                    AcpRpcError(f"Antigravity stream-json exited ({sess.process_state}, code={sess.exit_code})")
                )
            sess.events.put_nowait(
                make_runtime_event(
                    event_type="session.closed",
                    agent_id=sess.config.agent_id,
                    run_id=sess.config.run_id,
                    session_id=sess.session_id,
                    process_id=sess.pid,
                    task_id=sess.config.task_id,
                    correlation_id=corr_id,
                    source="adapter.agy.stream_json",
                    payload={
                        "state": sess.process_state,
                        "exitCode": sess.exit_code,
                        "upstreamSessionId": sess.upstream_session_id,
                    },
                    known_secrets=self._known_secrets,
                )
            )
            sess.closed = True
            sess.events.put_nowait(None)

    async def prompt(
        self, session_id: str, prompt: str, *, correlation_id: str | None = None
    ) -> dict[str, Any]:
        if session_id in self._acp_sessions:
            driver = self._acp_sessions[session_id]
            res = await driver.prompt(prompt, correlation_id=correlation_id)
            return {
                "sessionId": session_id,
                "upstreamSessionId": driver.upstream_session_id,
                "stopReason": res.get("stopReason"),
                "usage": res.get("usage"),
            }

        if session_id in self._stream_sessions:
            sess = self._stream_sessions[session_id]
            if sess.closed:
                raise AcpRpcError("Antigravity stream-json session is closed")
            loop = asyncio.get_running_loop()
            sess.result_future = loop.create_future()
            ndjson_msg = {
                "type": "user",
                "message": {"role": "user", "content": [{"type": "text", "text": prompt}]},
            }
            await self._supervisor.write_stdin(session_id, json.dumps(ndjson_msg) + "\n")
            meta = await asyncio.wait_for(sess.result_future, timeout=300.0)
            return {
                "sessionId": session_id,
                "upstreamSessionId": sess.upstream_session_id,
                "usage": meta.get("usage"),
                "resultText": meta.get("resultText"),
            }

        if session_id in self._pty_sessions:
            await self._supervisor.write_stdin(session_id, prompt + "\r\n")
            return {"sessionId": session_id, "transport": "conpty", "submitted": True}

        raise KeyError(f"Unknown Antigravity CLI session '{session_id}'")

    async def stream_events(self, session_id: str) -> AsyncIterator[dict[str, Any]]:
        if session_id in self._acp_sessions:
            async for ev in self._acp_sessions[session_id].events():
                yield ev
            return
        if session_id in self._stream_sessions:
            q = self._stream_sessions[session_id].events
            while True:
                ev = await q.get()
                if ev is None:
                    break
                yield ev
            return
        raise KeyError(f"Event stream unavailable for Antigravity session '{session_id}'")

    async def interrupt(self, session_id: str) -> None:
        if session_id in self._acp_sessions:
            await self._acp_sessions[session_id].cancel_turn()
            return
        if session_id in self._stream_sessions:
            await self._supervisor.terminate(session_id, grace_ms=250)
            return
        if session_id in self._pty_sessions:
            await self._supervisor.interrupt(session_id)
            return
        raise KeyError(f"Unknown Antigravity CLI session '{session_id}'")

    async def stop(self, session_id: str) -> dict[str, Any]:
        if session_id in self._acp_sessions:
            return await self._acp_sessions[session_id].close(grace_ms=400)
        if session_id in self._stream_sessions:
            sess = self._stream_sessions[session_id]
            info = await self._supervisor.terminate(session_id, grace_ms=400)
            if sess.poll_task and not sess.poll_task.done():
                try:
                    await asyncio.wait_for(sess.poll_task, timeout=2.5)
                except asyncio.TimeoutError:
                    sess.closed = True
                    sess.poll_task.cancel()
            return info
        if session_id in self._pty_sessions:
            return await self._supervisor.terminate(session_id, grace_ms=400)
        raise KeyError(f"Unknown Antigravity CLI session '{session_id}'")

    async def get_status(self, session_id: str) -> dict[str, Any]:
        if session_id in self._acp_sessions:
            d = self._acp_sessions[session_id]
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "state": d.process_state,
                "exitCode": d.exit_code,
                "upstreamSessionId": d.upstream_session_id,
                "pid": d.process_id,
            }
        if session_id in self._stream_sessions:
            s = self._stream_sessions[session_id]
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "state": s.process_state,
                "exitCode": s.exit_code,
                "upstreamSessionId": s.upstream_session_id,
                "pid": s.pid,
            }
        if session_id in self._pty_sessions:
            return await self._supervisor.get_process(session_id)
        raise KeyError(f"Unknown Antigravity CLI session '{session_id}'")
