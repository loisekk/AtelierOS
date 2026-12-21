"""OpenCode CLI runtime adapter (`opencode acp` primary, `opencode run --format json` fallback)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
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

OPENCODE_INSTALL_URL = "https://opencode.ai/docs/cli/"


@dataclass
class _OpenCodeNdjsonSession:
    session_id: str
    config: StartSessionConfig
    canonical_cwd: str
    upstream_session_id: str | None = None
    active_run_session: str | None = None
    last_exit_code: int | None = None
    process_state: str = "ready"
    events: asyncio.Queue[dict[str, Any] | None] | None = None


def parse_opencode_ndjson_event(
    line: str,
    *,
    agent_id: str,
    run_id: str,
    session_id: str,
    correlation_id: str,
    process_id: int | None,
    task_id: str | None,
    known_secrets: list[str] | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Converts one `opencode run --format json` record into `(RuntimeEvent, upstreamSessionId)`."""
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
            source="adapter.opencode.ndjson",
            payload={"stream": "stdout", "channel": "non_json", "text": line},
            known_secrets=known_secrets,
        )
        return ev, None

    if not isinstance(obj, dict):
        return None, None

    upstream_sid = obj.get("sessionID") if isinstance(obj.get("sessionID"), str) else None
    ev_kind = str(obj.get("type") or "")
    part = obj.get("part") if isinstance(obj.get("part"), dict) else {}

    if ev_kind == "text":
        text = str(part.get("text") or obj.get("text") or "")
        return (
            make_runtime_event(
                event_type="terminal.output",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.opencode.ndjson",
                payload={"stream": "ndjson", "channel": "agent_message", "text": text},
                known_secrets=known_secrets,
            ),
            upstream_sid,
        )

    if ev_kind == "tool_use":
        state = part.get("state") if isinstance(part.get("state"), dict) else {}
        status = str(state.get("status") or "completed")
        ev_type = "tool.completed" if status == "completed" else (
            "tool.failed" if status in ("error", "failed") else "tool.started"
        )
        return (
            make_runtime_event(
                event_type=ev_type,
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.opencode.ndjson",
                payload={
                    "tool": part.get("tool"),
                    "callId": part.get("callID"),
                    "status": status,
                    "input": state.get("input"),
                    "output": state.get("output"),
                },
                known_secrets=known_secrets,
            ),
            upstream_sid,
        )

    if ev_kind == "step_finish":
        tokens = part.get("tokens") if isinstance(part.get("tokens"), dict) else None
        return (
            make_runtime_event(
                event_type="model.completed",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.opencode.ndjson",
                payload={
                    "reason": part.get("reason"),
                    "tokens": tokens,
                    "cost": part.get("cost"),
                },
                known_secrets=known_secrets,
            ),
            upstream_sid,
        )

    if ev_kind == "error":
        err = obj.get("error") if isinstance(obj.get("error"), dict) else {}
        data = err.get("data") if isinstance(err.get("data"), dict) else {}
        return (
            make_runtime_event(
                event_type="model.failed",
                agent_id=agent_id,
                run_id=run_id,
                session_id=session_id,
                process_id=process_id,
                task_id=task_id,
                correlation_id=correlation_id,
                source="adapter.opencode.ndjson",
                payload={
                    "name": err.get("name") or "Error",
                    "message": data.get("message") or str(err),
                    "statusCode": data.get("statusCode"),
                },
                known_secrets=known_secrets,
            ),
            upstream_sid,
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
            source="adapter.opencode.ndjson",
            payload={"stream": "ndjson", "channel": ev_kind or "event", "data": obj},
            known_secrets=known_secrets,
        ),
        upstream_sid,
    )


class OpenCodeAdapter:
    """OpenCode CLI runtime adapter backed by Rust Native Runtime Supervisor."""

    adapter_id = "opencode"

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
        self._ndjson_sessions: dict[str, _OpenCodeNdjsonSession] = {}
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
                install_url=OPENCODE_INSTALL_URL,
                diagnostic=(match or {}).get("installHint") or "OpenCode CLI executable not found",
                supported_protocols=["acp", "ndjson"],
                supported_modes=["stdio_structured", "conpty"],
            )
        state = str(match.get("installationState") or "")
        return RuntimeInstallation(
            adapter_id=self.adapter_id,
            installed=state == "ready",
            executable_path=match.get("executablePath"),
            version=match.get("version"),
            auth_status="unknown" if state == "ready" else "not_installed",
            install_url=OPENCODE_INSTALL_URL,
            diagnostic=match.get("installHint"),
            supported_protocols=list(match.get("supportedProtocols") or ["acp", "ndjson"]),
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
            supports_effort_selection=True,  # Available via `opencode run --format json --variant`
            supports_usage_telemetry=True,   # Emits ACP `usage_update` / `prompt.usage` & NDJSON `step_finish.tokens` when reported by provider
            supports_cli_sandbox=False,
            supports_custom_context=True,
            supports_memory_context=True,
            supports_tool_schema_injection=False,
            supports_native_mcp=True,
            supports_skill_injection=True,
            supports_permission_interception=True,
            supports_cancellation=True,
            notes="Dedicated opencode acp process per session; ACP supports context/skills/permission_hook; headless NDJSON & ConPTY are not per-tool intercepted.",
        )

    async def start(self, config: StartSessionConfig) -> dict[str, Any]:
        if config.sandbox_mode == "cli_sandbox":
            raise AcpRpcError("OpenCode CLI does not provide a native kernel sandbox (--sandbox)")

        ws_info = await self._supervisor.canonicalize_workspace(config.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])
        session_id = config.session_id or f"oc_{uuid.uuid4().hex[:12]}"

        if config.transport == "conpty" or config.protocol_mode == "pty":
            proc_info = await self._supervisor.spawn_process(
                {
                    "sessionId": session_id,
                    "adapterId": self.adapter_id,
                    "args": [],
                    "workspaceRoot": canon_ws,
                    "transportMode": "conpty",
                    "isolationClass": "host_supervised",
                    "cols": config.cols,
                    "rows": config.rows,
                    "transcriptDir": config.transcript_dir,
                }
            )
            self._pty_sessions[session_id] = {
                "config": config,
                "processInfo": proc_info,
                "canonicalCwd": canon_ws,
            }
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "transport": "conpty",
                "protocolMode": "pty",
                "isolationClass": proc_info.get("isolationClass", "host_supervised"),
                "pid": proc_info.get("pid"),
                "state": proc_info.get("state"),
            }

        if config.protocol_mode == "ndjson":
            sess = _OpenCodeNdjsonSession(
                session_id=session_id,
                config=config,
                canonical_cwd=canon_ws,
                upstream_session_id=config.resume_session_id,
                events=asyncio.Queue(),
            )
            self._ndjson_sessions[session_id] = sess
            sess.events.put_nowait(
                make_runtime_event(
                    event_type="session.resumed" if config.resume_session_id else "session.created",
                    agent_id=config.agent_id,
                    run_id=config.run_id,
                    session_id=session_id,
                    task_id=config.task_id,
                    correlation_id=config.correlation_id or config.run_id,
                    source="adapter.opencode.ndjson",
                    payload={
                        "protocolMode": "ndjson",
                        "canonicalCwd": canon_ws,
                        "upstreamSessionId": config.resume_session_id,
                    },
                    known_secrets=self._known_secrets,
                )
            )
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "transport": "stdio_structured",
                "protocolMode": "ndjson",
                "isolationClass": "host_supervised",
                "upstreamSessionId": config.resume_session_id,
                "state": "ready",
            }

        driver = AcpSessionDriver(
            supervisor=self._supervisor,
            config=config,
            session_id=session_id,
            source_name="adapter.opencode",
            permission_callback=self._permission_callback,
            known_secrets=self._known_secrets,
        )
        acp_args = ["acp"]
        if config.pure_mode:
            acp_args.append("--pure")
        acp_args.extend(["--cwd", canon_ws])
        proc_info = await self._supervisor.spawn_process(
            {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "args": acp_args,
                "workspaceRoot": canon_ws,
                "transportMode": "stdio_structured",
                "isolationClass": "host_supervised",
                "transcriptDir": config.transcript_dir,
            }
        )
        driver.attach_process_meta(proc_info)
        try:
            await driver.initialize()
            await driver.open_or_resume_session(canon_ws)
            if config.model:
                await driver.apply_config_option("model", config.model)
            if config.mode:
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
            "isolationClass": proc_info.get("isolationClass", "host_supervised"),
            "pid": driver.process_id,
            "upstreamSessionId": driver.upstream_session_id,
            "protocolVersion": driver.protocol_version,
            "agentInfo": driver.agent_info,
            "agentCapabilities": driver.agent_capabilities,
            "authMethods": [m.get("id") for m in driver.auth_methods if isinstance(m, dict)],
            "replayMode": driver.replay_mode,
            "state": "ready",
        }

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

        if session_id in self._ndjson_sessions:
            return await self._prompt_ndjson(
                self._ndjson_sessions[session_id], prompt, correlation_id=correlation_id
            )

        if session_id in self._pty_sessions:
            await self._supervisor.write_stdin(session_id, prompt + "\r\n")
            return {"sessionId": session_id, "transport": "conpty", "submitted": True}

        raise KeyError(f"Unknown OpenCode session '{session_id}'")

    async def _prompt_ndjson(
        self,
        sess: _OpenCodeNdjsonSession,
        prompt: str,
        *,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        run_proc_id = f"{sess.session_id}_n_{uuid.uuid4().hex[:8]}"
        corr_id = correlation_id or sess.config.correlation_id or sess.config.run_id
        args = ["run", "--format", "json", "--dir", sess.canonical_cwd]
        if sess.upstream_session_id:
            args.extend(["-s", sess.upstream_session_id])
        if sess.config.model:
            args.extend(["-m", sess.config.model])
        if sess.config.effort:
            args.extend(["--variant", sess.config.effort])
        args.append(prompt)

        sess.process_state = "running"
        sess.active_run_session = run_proc_id
        proc_info = await self._supervisor.spawn_process(
            {
                "sessionId": run_proc_id,
                "adapterId": self.adapter_id,
                "args": args,
                "workspaceRoot": sess.canonical_cwd,
                "transportMode": "stdio_structured",
                "isolationClass": "host_supervised",
                "transcriptDir": sess.config.transcript_dir,
            }
        )
        pid = int(proc_info["pid"]) if isinstance(proc_info.get("pid"), int) else None
        cursor = 0
        stdout_buf = ""
        last_tokens: dict[str, Any] | None = None
        last_cost: Any = None
        last_reason: str | None = None
        state = "running"
        exit_code: int | None = None

        try:
            while True:
                page = await self._supervisor.poll_events(run_proc_id, after_seq=cursor, wait_ms=200)
                state = str(page.get("state") or state)
                if page.get("exitCode") is not None:
                    exit_code = int(page["exitCode"])
                chunks = page.get("chunks") or []
                for chunk in chunks:
                    seq = int(chunk.get("seq", cursor))
                    if seq > cursor:
                        cursor = seq
                    stream = str(chunk.get("stream") or "stdout")
                    text = str(chunk.get("data") or "")
                    if stream == "stderr" and text:
                        if sess.events is not None:
                            sess.events.put_nowait(
                                make_runtime_event(
                                    event_type="terminal.output",
                                    agent_id=sess.config.agent_id,
                                    run_id=sess.config.run_id,
                                    session_id=sess.session_id,
                                    process_id=pid,
                                    task_id=sess.config.task_id,
                                    correlation_id=corr_id,
                                    source="adapter.opencode.ndjson",
                                    payload={"stream": "stderr", "text": text},
                                    known_secrets=self._known_secrets,
                                )
                            )
                        continue
                    stdout_buf += text
                    while "\n" in stdout_buf:
                        line, stdout_buf = stdout_buf.split("\n", 1)
                        if not line.strip():
                            continue
                        ev, upsid = parse_opencode_ndjson_event(
                            line,
                            agent_id=sess.config.agent_id,
                            run_id=sess.config.run_id,
                            session_id=sess.session_id,
                            correlation_id=corr_id,
                            process_id=pid,
                            task_id=sess.config.task_id,
                            known_secrets=self._known_secrets,
                        )
                        if upsid:
                            sess.upstream_session_id = upsid
                        if ev is not None:
                            if ev["type"] == "model.completed":
                                last_tokens = ev["payload"].get("tokens")
                                last_cost = ev["payload"].get("cost")
                                last_reason = ev["payload"].get("reason")
                            if sess.events is not None:
                                sess.events.put_nowait(ev)

                if state in ("exited", "terminated", "failed") and not chunks:
                    break
        finally:
            sess.active_run_session = None
            sess.process_state = state
            sess.last_exit_code = exit_code

        if exit_code not in (0, None):
            raise AcpRpcError(f"OpenCode NDJSON run failed with exit code {exit_code}", code=exit_code)

        return {
            "sessionId": sess.session_id,
            "upstreamSessionId": sess.upstream_session_id,
            "stopReason": last_reason or "stop",
            "usage": last_tokens,
            "cost": last_cost,
            "exitCode": exit_code,
        }

    async def stream_events(self, session_id: str) -> AsyncIterator[dict[str, Any]]:
        if session_id in self._acp_sessions:
            async for ev in self._acp_sessions[session_id].events():
                yield ev
            return
        if session_id in self._ndjson_sessions:
            q = self._ndjson_sessions[session_id].events
            if q is not None:
                while True:
                    ev = await q.get()
                    if ev is None:
                        break
                    yield ev
            return
        raise KeyError(f"Event stream unavailable for OpenCode session '{session_id}'")

    async def interrupt(self, session_id: str) -> None:
        if session_id in self._acp_sessions:
            await self._acp_sessions[session_id].cancel_turn()
            return
        if session_id in self._ndjson_sessions:
            active_run = self._ndjson_sessions[session_id].active_run_session
            if active_run:
                await self._supervisor.terminate(active_run, grace_ms=250)
            return
        if session_id in self._pty_sessions:
            await self._supervisor.interrupt(session_id)
            return
        raise KeyError(f"Unknown OpenCode session '{session_id}'")

    async def stop(self, session_id: str) -> dict[str, Any]:
        if session_id in self._acp_sessions:
            return await self._acp_sessions[session_id].close(grace_ms=400)
        if session_id in self._ndjson_sessions:
            sess = self._ndjson_sessions[session_id]
            if sess.active_run_session:
                info = await self._supervisor.terminate(sess.active_run_session, grace_ms=300)
            else:
                info = {"sessionId": session_id, "state": "stopped"}
            if sess.events is not None:
                sess.events.put_nowait(
                    make_runtime_event(
                        event_type="session.closed",
                        agent_id=sess.config.agent_id,
                        run_id=sess.config.run_id,
                        session_id=sess.session_id,
                        task_id=sess.config.task_id,
                        correlation_id=sess.config.correlation_id or sess.config.run_id,
                        source="adapter.opencode.ndjson",
                        payload={"state": "stopped", "upstreamSessionId": sess.upstream_session_id},
                        known_secrets=self._known_secrets,
                    )
                )
                sess.events.put_nowait(None)
            sess.process_state = "stopped"
            return info
        if session_id in self._pty_sessions:
            return await self._supervisor.terminate(session_id, grace_ms=400)
        raise KeyError(f"Unknown OpenCode session '{session_id}'")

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
        if session_id in self._ndjson_sessions:
            s = self._ndjson_sessions[session_id]
            return {
                "sessionId": session_id,
                "adapterId": self.adapter_id,
                "state": s.process_state,
                "exitCode": s.last_exit_code,
                "upstreamSessionId": s.upstream_session_id,
            }
        if session_id in self._pty_sessions:
            return await self._supervisor.get_process(session_id)
        raise KeyError(f"Unknown OpenCode session '{session_id}'")
