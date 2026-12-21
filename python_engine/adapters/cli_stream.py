"""Unified streaming JSON & ConPTY runtime adapters for Codex, Claude Code, Qwen Code, and Aider."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
from typing import Any, AsyncIterator
import uuid

from supervisor_client import SupervisorClientProtocol
from .base import (
    PermissionCallback,
    RuntimeCapabilities,
    RuntimeInstallation,
    StartSessionConfig,
    make_runtime_event,
)

AUTO_MODEL_SENTINELS = {"", "__cli_auto__", "auto", "default", "unconfigured", "__unconfigured__"}


@dataclass(frozen=True)
class _CliStreamSpec:
    adapter_id: str
    install_url: str
    default_diagnostic: str
    supports_json_stream: bool
    supports_session_resume: bool
    supports_model_selection: bool
    supports_cli_sandbox: bool
    supports_usage_telemetry: bool
    supported_protocols: tuple[str, ...]
    supported_modes: tuple[str, ...]
    notes: str


_SPECS: dict[str, _CliStreamSpec] = {
    "codex": _CliStreamSpec(
        adapter_id="codex",
        install_url="https://developers.openai.com/codex/cli/reference",
        default_diagnostic="Install Codex CLI (`npm i -g @openai/codex`) and sign in with `codex login`.",
        supports_json_stream=True,
        supports_session_resume=True,
        supports_model_selection=True,
        supports_cli_sandbox=True,
        supports_usage_telemetry=True,
        supported_protocols=("exec_json", "app_server", "pty"),
        supported_modes=("stdio_structured", "conpty"),
        notes="Uses documented `codex exec --json` headless streaming (or interactive ConPTY).",
    ),
    "claude_code": _CliStreamSpec(
        adapter_id="claude_code",
        install_url="https://support.claude.com/en/articles/11940350-claude-code-model-configuration",
        default_diagnostic="Install Claude Code (`claude`) and sign in with `claude auth login`.",
        supports_json_stream=True,
        supports_session_resume=True,
        supports_model_selection=True,
        supports_cli_sandbox=False,
        supports_usage_telemetry=True,
        supported_protocols=("stream_json", "pty"),
        supported_modes=("stdio_structured", "conpty"),
        notes="Uses documented `claude -p --output-format stream-json --verbose` streaming.",
    ),
    "qwen_code": _CliStreamSpec(
        adapter_id="qwen_code",
        install_url="https://qwenlm.github.io/qwen-code-docs/en/users/configuration/model-providers/",
        default_diagnostic="Install Qwen Code (`npm i -g @qwen-code/qwen-code`) and configure provider env.",
        supports_json_stream=True,
        supports_session_resume=True,
        supports_model_selection=True,
        supports_cli_sandbox=True,
        supports_usage_telemetry=False,
        supported_protocols=("stream_json", "pty"),
        supported_modes=("stdio_structured", "conpty"),
        notes="Uses documented `qwen -p <prompt> -o stream-json` headless streaming.",
    ),
    "aider": _CliStreamSpec(
        adapter_id="aider",
        install_url="https://aider.chat/docs/llms/other.html",
        default_diagnostic="Install Aider (`https://aider.chat`) or configure a verified `aider.exe` path.",
        supports_json_stream=False,
        supports_session_resume=False,
        supports_model_selection=True,
        supports_cli_sandbox=False,
        supports_usage_telemetry=False,
        supported_protocols=("conpty",),
        supported_modes=("conpty",),
        notes="Runs interactively via supervised ConPTY (`--list-models` catalog only).",
    ),
}


def _clean_model_arg(raw_model: str | None) -> str | None:
    if raw_model is None:
        return None
    trimmed = raw_model.strip()
    if trimmed.lower() in AUTO_MODEL_SENTINELS:
        return None
    return trimmed


def _extract_stream_text_and_usage(adapter_id: str, obj: dict[str, Any]) -> tuple[str | None, str | None, dict[str, Any] | None]:
    """Extracts `(text_chunk, upstream_session_id, usage_dict)` from documented NDJSON payloads."""
    upstream_id: str | None = None
    usage: dict[str, Any] | None = None
    texts: list[str] = []

    if adapter_id == "codex":
        ev_type = str(obj.get("type") or "")
        if ev_type == "thread.started" and isinstance(obj.get("thread_id"), str):
            upstream_id = obj["thread_id"]
        elif ev_type == "item.completed" and isinstance(obj.get("item"), dict):
            item = obj["item"]
            if isinstance(item.get("text"), str) and item.get("text"):
                texts.append(item["text"])
        elif ev_type == "turn.completed" and isinstance(obj.get("usage"), dict):
            u = obj["usage"]
            usage = {
                "inputTokens": int(u.get("input_tokens") or 0),
                "outputTokens": int(u.get("output_tokens") or 0),
            }
        elif isinstance(obj.get("message"), str):
            texts.append(obj["message"])
    else:
        if isinstance(obj.get("session_id"), str):
            upstream_id = obj["session_id"]
        ev_type = str(obj.get("type") or "")
        if ev_type == "assistant" and isinstance(obj.get("message"), dict):
            content = obj["message"].get("content")
            if isinstance(content, list):
                for part in content:
                    if isinstance(part, dict) and part.get("type") == "text" and isinstance(part.get("text"), str):
                        texts.append(part["text"])
        elif ev_type == "result":
            if isinstance(obj.get("result"), str) and obj.get("result"):
                texts.append(obj["result"])
            if isinstance(obj.get("usage"), dict):
                u = obj["usage"]
                usage = {
                    "inputTokens": int(u.get("input_tokens") or 0),
                    "outputTokens": int(u.get("output_tokens") or 0),
                }
        elif isinstance(obj.get("text"), str) and obj.get("text"):
            texts.append(obj["text"])
        elif isinstance(obj.get("content"), str) and obj.get("content"):
            texts.append(obj["content"])

    return ("\n".join(texts) if texts else None, upstream_id, usage)


class StreamingCliAdapter:
    """Shared supervised CLI adapter for Codex, Claude Code, Qwen Code, and Aider."""

    def __init__(
        self,
        adapter_id: str,
        supervisor: SupervisorClientProtocol,
        *,
        permission_callback: PermissionCallback | None = None,
        known_secrets: list[str] | None = None,
    ) -> None:
        if adapter_id not in _SPECS:
            raise ValueError(f"Unsupported streaming adapter '{adapter_id}'")
        self.adapter_id = adapter_id
        self._spec = _SPECS[adapter_id]
        self._supervisor = supervisor
        self._permission_callback = permission_callback
        self._known_secrets = known_secrets or []
        self._sessions: dict[str, dict[str, Any]] = {}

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
                install_url=self._spec.install_url,
                diagnostic=(match or {}).get("installHint") or self._spec.default_diagnostic,
                supported_protocols=list(self._spec.supported_protocols),
                supported_modes=list(self._spec.supported_modes),
            )
        state = str(match.get("installationState") or "")
        raw_auth = str(match.get("authState") or "unknown").lower()
        auth_status: Any = "not_installed"
        if state == "ready":
            if raw_auth == "authenticated":
                auth_status = "ready"
            elif raw_auth == "unauthenticated":
                auth_status = "unauthenticated"
            else:
                auth_status = "unknown"
        return RuntimeInstallation(
            adapter_id=self.adapter_id,
            installed=state == "ready",
            executable_path=match.get("executablePath"),
            version=match.get("version"),
            auth_status=auth_status,
            install_url=self._spec.install_url,
            diagnostic=match.get("authDetail") or match.get("installHint"),
            supported_protocols=list(match.get("supportedProtocols") or self._spec.supported_protocols),
            supported_modes=list(match.get("supportedModes") or self._spec.supported_modes),
        )

    async def probe(self) -> RuntimeCapabilities:
        s = self._spec
        return RuntimeCapabilities(
            adapter_id=s.adapter_id,
            supports_acp=False,
            supports_pty=True,
            supports_json_stream=s.supports_json_stream,
            supports_cancel_turn=True,
            supports_pause_tools=False,
            supports_stop_after_step=False,
            supports_session_resume=s.supports_session_resume,
            supports_model_selection=s.supports_model_selection,
            supports_effort_selection=(s.adapter_id == "codex"),
            supports_usage_telemetry=s.supports_usage_telemetry,
            supports_cli_sandbox=s.supports_cli_sandbox,
            supports_custom_context=True,
            supports_memory_context=True,
            supports_tool_schema_injection=False,
            supports_native_mcp=False,
            supports_skill_injection=False,
            supports_permission_interception=False,
            supports_cancellation=True,
            notes=s.notes,
        )

    def _build_turn_args(self, config: StartSessionConfig, prompt: str, upstream_session_id: str | None) -> list[str]:
        model = _clean_model_arg(config.model)
        if self.adapter_id == "codex":
            args = ["exec", "--json", "-C", config.workspace_root]
            if config.sandbox_mode == "cli_sandbox":
                args.extend(["-s", "workspace-write"])
            if model:
                args.extend(["-m", model])
            args.extend(["--", prompt])
            return args
        if self.adapter_id == "claude_code":
            args = ["-p", "--output-format", "stream-json", "--verbose"]
            if model:
                args.extend(["--model", model])
            if upstream_session_id:
                args.extend(["--resume", upstream_session_id])
            args.extend(["--", prompt])
            return args
        if self.adapter_id == "qwen_code":
            args = ["-p", prompt, "-o", "stream-json"]
            if model:
                args.extend(["-m", model])
            if config.sandbox_mode == "cli_sandbox":
                args.append("-s")
            if upstream_session_id:
                args.extend(["-r", upstream_session_id])
            return args
        raise ValueError(f"Adapter '{self.adapter_id}' requires interactive ConPTY transport")

    async def start(self, config: StartSessionConfig) -> dict[str, Any]:
        inst = await self.detect()
        if not inst.installed:
            raise RuntimeError(f"{self.adapter_id} is not installed ({inst.diagnostic or self._spec.install_url})")

        ws_info = await self._supervisor.canonicalize_workspace(config.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])
        cfg = config.model_copy(update={"workspace_root": canon_ws})
        session_id = cfg.session_id or f"{self.adapter_id[:3]}_{uuid.uuid4().hex[:12]}"
        correlation_id = cfg.correlation_id or f"corr_{uuid.uuid4().hex[:12]}"
        use_pty = cfg.transport == "conpty" or cfg.protocol_mode == "pty" or not self._spec.supports_json_stream
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

        pid: int | None = None
        if use_pty:
            proc_info = await self._supervisor.spawn_process(
                {
                    "sessionId": session_id,
                    "adapterId": self.adapter_id,
                    "args": [],
                    "workspaceRoot": canon_ws,
                    "transportMode": "conpty",
                    "isolationClass": cfg.sandbox_mode,
                    "cols": cfg.cols,
                    "rows": cfg.rows,
                    "transcriptDir": cfg.transcript_dir,
                    "knownSecrets": self._known_secrets,
                }
            )
            pid = proc_info.get("pid")

        self._sessions[session_id] = {
            "config": cfg,
            "workspaceRoot": canon_ws,
            "correlationId": correlation_id,
            "transportMode": "conpty" if use_pty else "stdio_structured",
            "protocolMode": "pty" if use_pty else "ndjson",
            "activeProcessId": session_id if use_pty else None,
            "upstreamSessionId": cfg.resume_session_id,
            "status": "active" if use_pty else "ready",
            "pid": pid,
            "queue": queue,
            "ended": False,
        }
        return {
            "sessionId": session_id,
            "agentId": cfg.agent_id,
            "runId": cfg.run_id,
            "adapter": self.adapter_id,
            "transportMode": "conpty" if use_pty else "stdio_structured",
            "protocolMode": "pty" if use_pty else "ndjson",
            "workspaceRoot": canon_ws,
            "pid": pid,
        }

    async def prompt(self, session_id: str, prompt: str) -> dict[str, Any]:
        sess = self._sessions.get(session_id)
        if not sess or sess["ended"]:
            raise RuntimeError(f"Unknown or closed {self.adapter_id} session '{session_id}'")
        cfg: StartSessionConfig = sess["config"]
        queue: asyncio.Queue[dict[str, Any] | None] = sess["queue"]

        if sess["transportMode"] == "conpty":
            await self._supervisor.write_stdin(session_id, prompt + "\r\n")
            return {"sessionId": session_id, "stopReason": "sent_to_pty"}

        turn_proc_id = f"{session_id}_t_{uuid.uuid4().hex[:6]}"
        args = self._build_turn_args(cfg, prompt, sess.get("upstreamSessionId"))
        proc_info = await self._supervisor.spawn_process(
            {
                "sessionId": turn_proc_id,
                "adapterId": self.adapter_id,
                "args": args,
                "workspaceRoot": sess["workspaceRoot"],
                "transportMode": "stdio_structured",
                "isolationClass": cfg.sandbox_mode,
                "transcriptDir": cfg.transcript_dir,
                "knownSecrets": self._known_secrets,
            }
        )
        sess["activeProcessId"] = turn_proc_id
        sess["pid"] = proc_info.get("pid")
        sess["status"] = "running"

        cursor = 0
        line_buf = ""
        text_parts: list[str] = []
        usage_final: dict[str, Any] | None = None
        exit_code: int | None = None

        while True:
            page = await self._supervisor.poll_events(turn_proc_id, cursor, 150)
            for chunk in page.get("chunks", []):
                cursor = int(chunk.get("seq") or cursor)
                data = str(chunk.get("data") or "")
                stream_name = str(chunk.get("stream") or "stdout")
                if stream_name == "stderr":
                    await queue.put(
                        make_runtime_event(
                            event_type="terminal.output",
                            agent_id=cfg.agent_id,
                            run_id=cfg.run_id,
                            session_id=session_id,
                            process_id=sess.get("pid"),
                            task_id=cfg.task_id,
                            correlation_id=sess["correlationId"],
                            source=f"adapter.{self.adapter_id}",
                            payload={"stream": "stderr", "text": data},
                            known_secrets=self._known_secrets,
                        )
                    )
                    continue
                line_buf += data
                while "\n" in line_buf:
                    raw_line, line_buf = line_buf.split("\n", 1)
                    raw_line = raw_line.strip()
                    if not raw_line:
                        continue
                    try:
                        obj = json.loads(raw_line)
                    except Exception:
                        text_parts.append(raw_line)
                        await queue.put(
                            make_runtime_event(
                                event_type="terminal.output",
                                agent_id=cfg.agent_id,
                                run_id=cfg.run_id,
                                session_id=session_id,
                                process_id=sess.get("pid"),
                                task_id=cfg.task_id,
                                correlation_id=sess["correlationId"],
                                source=f"adapter.{self.adapter_id}",
                                payload={"stream": "stdout", "text": raw_line + "\n"},
                                known_secrets=self._known_secrets,
                            )
                        )
                        continue
                    if isinstance(obj, dict):
                        txt, upstream_id, usage = _extract_stream_text_and_usage(self.adapter_id, obj)
                        if upstream_id:
                            sess["upstreamSessionId"] = upstream_id
                        if usage:
                            usage_final = usage
                        if txt:
                            text_parts.append(txt)
                            await queue.put(
                                make_runtime_event(
                                    event_type="terminal.output",
                                    agent_id=cfg.agent_id,
                                    run_id=cfg.run_id,
                                    session_id=session_id,
                                    process_id=sess.get("pid"),
                                    task_id=cfg.task_id,
                                    correlation_id=sess["correlationId"],
                                    source=f"adapter.{self.adapter_id}",
                                    payload={"stream": "stdout", "text": txt + "\n"},
                                    known_secrets=self._known_secrets,
                                )
                            )
            state = str(page.get("state") or "")
            if state in ("exited", "terminated", "failed"):
                exit_code = page.get("exitCode")
                if line_buf.strip():
                    text_parts.append(line_buf.strip())
                break
            await asyncio.sleep(0.05)

        sess["activeProcessId"] = None
        sess["status"] = "failed" if exit_code not in (0, None) else "idle"
        await queue.put(
            make_runtime_event(
                event_type="session.status",
                agent_id=cfg.agent_id,
                run_id=cfg.run_id,
                session_id=session_id,
                process_id=sess.get("pid"),
                task_id=cfg.task_id,
                correlation_id=sess["correlationId"],
                source=f"adapter.{self.adapter_id}",
                payload={
                    "state": "crashed" if exit_code not in (0, None) else "idle",
                    "exitCode": exit_code,
                },
                known_secrets=self._known_secrets,
            )
        )
        return {
            "sessionId": session_id,
            "stopReason": "end_turn" if exit_code in (0, None) else f"exit_{exit_code}",
            "upstreamSessionId": sess.get("upstreamSessionId"),
            "exitCode": exit_code,
            "usage": usage_final,
            "text": "\n".join(p for p in text_parts if p).strip(),
        }

    async def stream_events(self, session_id: str) -> AsyncIterator[dict[str, Any]]:
        sess = self._sessions.get(session_id)
        if not sess:
            return
        if sess["transportMode"] == "conpty":
            cfg: StartSessionConfig = sess["config"]
            cursor = 0
            while not sess["ended"]:
                page = await self._supervisor.poll_events(session_id, cursor, 150)
                for ch in page.get("chunks", []):
                    cursor = int(ch.get("seq") or cursor)
                    yield make_runtime_event(
                        event_type="terminal.output",
                        agent_id=cfg.agent_id,
                        run_id=cfg.run_id,
                        session_id=session_id,
                        process_id=sess.get("pid"),
                        task_id=cfg.task_id,
                        correlation_id=sess["correlationId"],
                        source=f"adapter.{self.adapter_id}",
                        payload={"stream": ch.get("stream", "pty"), "text": ch.get("data", "")},
                        known_secrets=self._known_secrets,
                    )
                if page.get("state") in ("exited", "terminated", "failed"):
                    sess["ended"] = True
                    break
                await asyncio.sleep(0.05)
            return

        queue: asyncio.Queue[dict[str, Any] | None] = sess["queue"]
        while True:
            item = await queue.get()
            if item is None:
                break
            yield item

    async def interrupt(self, session_id: str) -> None:
        sess = self._sessions.get(session_id)
        proc_id = (sess or {}).get("activeProcessId")
        if proc_id:
            await self._supervisor.interrupt(proc_id)

    async def stop(self, session_id: str) -> dict[str, Any]:
        sess = self._sessions.get(session_id)
        if not sess:
            return {"sessionId": session_id, "state": "terminated"}
        sess["ended"] = True
        proc_id = sess.get("activeProcessId")
        info: dict[str, Any] = {"sessionId": session_id, "state": "terminated"}
        if proc_id:
            try:
                info = await self._supervisor.terminate(proc_id, 500)
            except Exception:
                pass
        await sess["queue"].put(None)
        return info

    async def get_status(self, session_id: str) -> dict[str, Any]:
        sess = self._sessions.get(session_id)
        if not sess:
            return {"sessionId": session_id, "state": "unknown"}
        return {
            "sessionId": session_id,
            "adapter": self.adapter_id,
            "status": sess["status"],
            "upstreamSessionId": sess.get("upstreamSessionId"),
            "pid": sess.get("pid"),
        }

