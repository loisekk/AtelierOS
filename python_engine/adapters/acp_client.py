"""Shared ACP (Agent Client Protocol) JSON-RPC 2.0 client over Rust supervisor pipes."""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any

from supervisor_client import SupervisorClientProtocol
from .base import PermissionCallback, StartSessionConfig, make_runtime_event

SUPPORTED_ACP_PROTOCOL_VERSION = 1
MAX_ACP_LINE_BYTES = 1_048_576
VALID_ACP_CONTENT_TYPES = frozenset({"text", "image", "audio", "resource", "resource_link"})


class AcpRpcError(RuntimeError):
    """Structured error returned by an ACP server or transport exit."""

    def __init__(
        self,
        message: str,
        *,
        code: int = -1,
        is_auth_error: bool = False,
        is_session_missing: bool = False,
        data: Any = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.is_auth_error = is_auth_error
        self.is_session_missing = is_session_missing
        self.data = data


class AcpSessionMissingError(AcpRpcError):
    """Raised when an external ACP session ID no longer exists upstream."""

    def __init__(self, message: str, *, session_id: str, cwd: str, adapter: str, code: int = -32603, data: Any = None) -> None:
        super().__init__(message, code=code, is_session_missing=True, data=data)
        self.session_id = session_id
        self.cwd = cwd
        self.adapter = adapter


def _looks_like_session_missing(code: int, message: str, data: Any = None) -> bool:
    low = message.lower()
    if any(k in low for k in ("session not found", "unknown session", "missing session", "no such session", "not found in sqlite")):
        return True
    if isinstance(data, dict) and data.get("service") == "session" and code in (-32603, -32602, -32004):
        return True
    return False


def normalize_acp_prompt_blocks(
    prompt_text: str,
    *,
    system_prompt: str | None = None,
    acceptance_criteria: str | None = None,
    attachments: list[dict[str, Any]] | None = None,
    prompt_capabilities: dict[str, Any] | None = None,
    supports_system_prompt_field: bool = False,
) -> tuple[list[dict[str, Any]], str | None]:
    """Validate and serialize AtelierOS prompt inputs into standard ACP v1 ContentBlock objects.

    Never emits non-standard block types such as `{"type": "instruction"}`.
    Uses separate `system_prompt` only when negotiated agent capabilities support it.
    """
    if not isinstance(prompt_text, str) or not prompt_text.strip():
        raise ValueError("ACP prompt text cannot be empty")

    caps = prompt_capabilities if isinstance(prompt_capabilities, dict) else {}
    supports_embedded = bool(caps.get("embeddedContext") or caps.get("embedded_context"))
    supports_image = bool(caps.get("image"))
    supports_audio = bool(caps.get("audio"))

    clean_system = system_prompt.strip() if isinstance(system_prompt, str) and system_prompt.strip() else None
    out_system: str | None = clean_system if (clean_system and supports_system_prompt_field) else None

    sections: list[str] = []
    if clean_system and not supports_system_prompt_field:
        sections.append(f"[System Context]\n{clean_system}")
    sections.append(prompt_text.strip())
    if isinstance(acceptance_criteria, str) and acceptance_criteria.strip():
        sections.append(f"[Acceptance Criteria]\n{acceptance_criteria.strip()}")

    blocks: list[dict[str, Any]] = [{"type": "text", "text": "\n\n".join(sections)}]

    for att in attachments or []:
        if not isinstance(att, dict):
            raise ValueError("ACP attachment must be an object")
        kind = str(att.get("type") or "").strip()
        if kind not in VALID_ACP_CONTENT_TYPES:
            raise ValueError(
                f"Unsupported ACP content block type '{kind}'. Allowed: {sorted(VALID_ACP_CONTENT_TYPES)}"
            )
        if kind == "text":
            txt = att.get("text")
            if not isinstance(txt, str) or not txt.strip():
                raise ValueError("ACP text attachment requires non-empty 'text'")
            blocks.append({"type": "text", "text": txt})
        elif kind == "resource_link":
            uri = str(att.get("uri") or "").strip()
            name = str(att.get("name") or uri).strip()
            if not uri:
                raise ValueError("ACP resource_link requires 'uri'")
            link: dict[str, Any] = {"type": "resource_link", "uri": uri, "name": name}
            if isinstance(att.get("mimeType"), str) and att["mimeType"].strip():
                link["mimeType"] = att["mimeType"].strip()
            blocks.append(link)
        elif kind == "resource":
            if not supports_embedded:
                raise ValueError("Connected ACP agent does not advertise embeddedContext capability for resource blocks")
            res_obj = att.get("resource")
            if not isinstance(res_obj, dict) or not str(res_obj.get("uri") or "").strip():
                raise ValueError("ACP resource block requires resource object with 'uri'")
            blocks.append({"type": "resource", "resource": res_obj})
        elif kind == "image":
            if not supports_image:
                raise ValueError("Connected ACP agent does not advertise image prompt capability")
            if not isinstance(att.get("data"), str) or not isinstance(att.get("mimeType"), str):
                raise ValueError("ACP image block requires 'data' and 'mimeType'")
            blocks.append({"type": "image", "data": att["data"], "mimeType": att["mimeType"]})
        elif kind == "audio":
            if not supports_audio:
                raise ValueError("Connected ACP agent does not advertise audio prompt capability")
            if not isinstance(att.get("data"), str) or not isinstance(att.get("mimeType"), str):
                raise ValueError("ACP audio block requires 'data' and 'mimeType'")
            blocks.append({"type": "audio", "data": att["data"], "mimeType": att["mimeType"]})

    return blocks, out_system


def _looks_like_auth_failure(code: int, message: str) -> bool:
    low = message.lower()
    if code == -32000 and any(
        k in low for k in ("auth", "login", "credential", "api key", "oauth", "token", "unauthorized")
    ):
        return True
    return any(
        k in low
        for k in (
            "authentication required",
            "not authenticated",
            "please login",
            "unauthorized",
            "invalid api key",
            "api_key",
        )
    )


def _default_deny_permission(options: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Fails closed on ACP permission requests when no explicit approval policy resolves them."""
    if isinstance(options, list):
        for opt in options:
            if isinstance(opt, dict) and opt.get("kind") in ("reject_once", "reject_always"):
                opt_id = opt.get("optionId")
                if isinstance(opt_id, str) and opt_id:
                    return {"outcome": {"outcome": "selected", "optionId": opt_id}}
    return {"outcome": {"outcome": "cancelled"}}


def _extract_chunk_text(content: Any) -> str:
    if isinstance(content, dict):
        if isinstance(content.get("text"), str):
            return content["text"]
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        return "".join(parts)
    return ""


class AcpSessionDriver:
    """Drives one supervised child process speaking newline-delimited ACP JSON-RPC 2.0."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        config: StartSessionConfig,
        session_id: str,
        source_name: str,
        permission_callback: PermissionCallback | None = None,
        known_secrets: list[str] | None = None,
    ) -> None:
        self._supervisor = supervisor
        self._config = config
        self.session_id = session_id
        self.source_name = source_name
        self._permission_callback = permission_callback
        self._known_secrets = known_secrets or []

        self.process_id: int | None = None
        self.upstream_session_id: str | None = None
        self.session_cwd: str | None = None
        self.replay_mode: str | None = None
        self.protocol_version: int | None = None
        self.agent_capabilities: dict[str, Any] = {}
        self.agent_info: dict[str, Any] = {}
        self.auth_methods: list[dict[str, Any]] = []
        self.config_options: list[dict[str, Any]] = []
        self.models_info: dict[str, Any] = {}
        self.modes_info: dict[str, Any] = {}
        self.process_state: str = "starting"
        self.exit_code: int | None = None
        self.current_correlation_id: str = config.correlation_id or config.run_id

        self._next_rpc_id = 1
        self._pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self._events: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        self._poll_task: asyncio.Task[None] | None = None
        self._closed = False
        self._after_seq = 0
        self._stdout_line_buf = ""
        self._bg_tasks: set[asyncio.Task[None]] = set()

    def set_permission_callback(self, callback: PermissionCallback | None) -> None:
        self._permission_callback = callback

    def attach_process_meta(self, proc_info: dict[str, Any]) -> None:
        pid = proc_info.get("pid")
        self.process_id = int(pid) if isinstance(pid, int) else None
        self.process_state = str(proc_info.get("state") or "running")
        self._poll_task = asyncio.create_task(self._poll_loop())

    def emit(
        self,
        event_type: str,
        payload: Any,
        *,
        correlation_id: str | None = None,
    ) -> None:
        ev = make_runtime_event(
            event_type=event_type,
            agent_id=self._config.agent_id,
            run_id=self._config.run_id,
            session_id=self.session_id,
            process_id=self.process_id,
            task_id=self._config.task_id,
            correlation_id=correlation_id or self.current_correlation_id,
            source=self.source_name,
            payload=payload,
            known_secrets=self._known_secrets,
        )
        self._events.put_nowait(ev)

    async def events(self):
        while True:
            item = await self._events.get()
            if item is None:
                break
            yield item

    async def send_request(
        self, method: str, params: dict[str, Any], *, timeout_s: float = 120.0
    ) -> dict[str, Any]:
        if self._closed:
            raise AcpRpcError(f"ACP session '{self.session_id}' is closed")
        req_id = self._next_rpc_id
        self._next_rpc_id += 1
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending[req_id] = fut

        frame = json.dumps({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params}) + "\n"
        try:
            await self._supervisor.write_stdin(self.session_id, frame)
        except Exception as exc:
            self._pending.pop(req_id, None)
            raise AcpRpcError(f"Failed sending ACP '{method}': {exc}") from exc

        try:
            return await asyncio.wait_for(fut, timeout=timeout_s)
        except asyncio.TimeoutError as exc:
            self._pending.pop(req_id, None)
            raise AcpRpcError(f"ACP '{method}' timed out after {timeout_s}s") from exc

    async def send_notification(self, method: str, params: dict[str, Any]) -> None:
        if self._closed:
            return
        frame = json.dumps({"jsonrpc": "2.0", "method": method, "params": params}) + "\n"
        await self._supervisor.write_stdin(self.session_id, frame)

    async def initialize(self, *, client_fs_read: bool = False, client_fs_write: bool = False) -> dict[str, Any]:
        res = await self.send_request(
            "initialize",
            {
                "protocolVersion": SUPPORTED_ACP_PROTOCOL_VERSION,
                "clientInfo": {"name": "atelier-os", "version": "1.2.2"},
                "clientCapabilities": {
                    "fs": {"readTextFile": client_fs_read, "writeTextFile": client_fs_write},
                    "terminal": False,
                },
            },
            timeout_s=35.0,
        )
        proto_ver = res.get("protocolVersion")
        if proto_ver != SUPPORTED_ACP_PROTOCOL_VERSION:
            raise AcpRpcError(
                f"Incompatible ACP protocolVersion '{proto_ver}' (expected {SUPPORTED_ACP_PROTOCOL_VERSION})"
            )
        self.protocol_version = int(proto_ver)
        self.agent_capabilities = dict(res.get("agentCapabilities") or {})
        self.agent_info = dict(res.get("agentInfo") or {})
        self.auth_methods = list(res.get("authMethods") or [])
        return res

    async def list_sessions(self, cwd: str, *, max_pages: int = 10) -> tuple[list[dict[str, Any]], bool]:
        """Paginated ACP `session/list` gated on negotiated `sessionCapabilities.list`.

        Returns `(sessions, complete)` where `complete=False` if pagination hit `max_pages`.
        """
        if not cwd or not os.path.isabs(cwd):
            raise AcpRpcError(f"ACP session/list requires an absolute cwd, got '{cwd}'")
        sess_caps = (
            self.agent_capabilities.get("sessionCapabilities")
            or self.agent_capabilities.get("session_capabilities")
            or {}
        )
        if not (isinstance(sess_caps, dict) and ("list" in sess_caps)):
            return [], False

        all_sessions: list[dict[str, Any]] = []
        cursor: str | None = None
        for _ in range(max_pages):
            params: dict[str, Any] = {"cwd": cwd}
            if cursor:
                params["cursor"] = cursor
            res = await self.send_request("session/list", params, timeout_s=20.0)
            page_items = res.get("sessions")
            if isinstance(page_items, list):
                all_sessions.extend(s for s in page_items if isinstance(s, dict))
            next_cursor = res.get("nextCursor")
            if isinstance(next_cursor, str) and next_cursor.strip():
                cursor = next_cursor.strip()
            else:
                return all_sessions, True
        return all_sessions, False

    async def open_or_resume_session(self, cwd: str) -> dict[str, Any]:
        if not cwd or not os.path.isabs(cwd):
            raise AcpRpcError(
                f"ACP session setup requires an absolute canonical cwd, got '{cwd}'"
            )
        resume_id = self._config.resume_session_id
        can_load = bool(
            self.agent_capabilities.get("loadSession")
            or self.agent_capabilities.get("load_session")
        )
        sess_caps = (
            self.agent_capabilities.get("sessionCapabilities")
            or self.agent_capabilities.get("session_capabilities")
            or {}
        )
        can_resume = isinstance(sess_caps, dict) and ("resume" in sess_caps)
        can_list = isinstance(sess_caps, dict) and ("list" in sess_caps)

        if resume_id:
            if not (can_load or can_resume):
                raise AcpRpcError(
                    f"Runtime '{self.source_name}' does not support resuming session '{resume_id}'"
                )
            if can_list:
                try:
                    listed, complete = await self.list_sessions(cwd)
                    if complete:
                        found = any(str(s.get("sessionId") or "") == resume_id for s in listed)
                        if not found:
                            raise AcpSessionMissingError(
                                f"External ACP session '{resume_id}' was not found in {self.source_name} for workspace '{cwd}'. Original AtelierOS metadata was preserved; start a new session explicitly to continue.",
                                session_id=resume_id,
                                cwd=cwd,
                                adapter=self.source_name,
                            )
                except AcpSessionMissingError:
                    raise
                except AcpRpcError:
                    # Fall through to resume/load if listing itself errored transitively
                    pass

            method = "session/resume" if can_resume else "session/load"
            try:
                res = await self.send_request(
                    method, {"sessionId": resume_id, "cwd": cwd, "mcpServers": []}, timeout_s=75.0
                )
                self.replay_mode = "resume_reconnect" if method == "session/resume" else "load_replay"
            except AcpRpcError as exc:
                if can_load and method != "session/load":
                    try:
                        res = await self.send_request(
                            "session/load", {"sessionId": resume_id, "cwd": cwd, "mcpServers": []}, timeout_s=75.0
                        )
                        self.replay_mode = "load_replay"
                    except AcpRpcError as load_exc:
                        if _looks_like_session_missing(load_exc.code, str(load_exc), load_exc.data):
                            raise AcpSessionMissingError(
                                f"External ACP session '{resume_id}' could not be loaded for workspace '{cwd}': {load_exc}",
                                session_id=resume_id,
                                cwd=cwd,
                                adapter=self.source_name,
                                code=load_exc.code,
                                data=load_exc.data,
                            ) from load_exc
                        raise
                elif _looks_like_session_missing(exc.code, str(exc), exc.data):
                    raise AcpSessionMissingError(
                        f"External ACP session '{resume_id}' could not be loaded for workspace '{cwd}': {exc}",
                        session_id=resume_id,
                        cwd=cwd,
                        adapter=self.source_name,
                        code=exc.code,
                        data=exc.data,
                    ) from exc
                else:
                    raise
            self.upstream_session_id = str(res.get("sessionId") or resume_id)
            ev_type = "session.resumed"
        else:
            params: dict[str, Any] = {"cwd": cwd, "mcpServers": []}
            if self._config.additional_directories:
                params["additionalDirectories"] = self._config.additional_directories
            res = await self.send_request("session/new", params, timeout_s=75.0)
            self.upstream_session_id = str(res.get("sessionId") or "")
            if not self.upstream_session_id:
                raise AcpRpcError("ACP server returned empty sessionId from session/new")
            self.replay_mode = "new"
            ev_type = "session.created"

        self.session_cwd = cwd
        self.config_options = list(res.get("configOptions") or [])
        self.models_info = dict(res.get("models") or {})
        self.modes_info = dict(res.get("modes") or {})

        self.emit(
            ev_type,
            {
                "upstreamSessionId": self.upstream_session_id,
                "cwd": cwd,
                "replayMode": self.replay_mode,
                "protocolVersion": self.protocol_version,
                "agentInfo": self.agent_info,
                "agentCapabilities": self.agent_capabilities,
                "authMethods": [m.get("id") for m in self.auth_methods if isinstance(m, dict)],
                "sandboxMode": self._config.sandbox_mode,
                "authContext": self._config.auth_context,
            },
        )
        return res

    async def apply_config_option(self, config_id: str, value: str) -> bool:
        if not self.upstream_session_id:
            return False
        option_ids = {opt.get("id") for opt in self.config_options if isinstance(opt, dict)}
        if config_id not in option_ids:
            return False
        await self.send_request(
            "session/set_config_option",
            {
                "sessionId": self.upstream_session_id,
                "configId": config_id,
                "value": value,
            },
            timeout_s=15.0,
        )
        return True

    async def prompt(
        self,
        prompt_text: str,
        *,
        correlation_id: str | None = None,
        timeout_s: float = 300.0,
        system_prompt: str | None = None,
        acceptance_criteria: str | None = None,
        attachments: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        if not self.upstream_session_id:
            raise AcpRpcError("Cannot submit prompt before ACP session/new completes")
        self.current_correlation_id = correlation_id or self.current_correlation_id
        prompt_caps = self.agent_capabilities.get("promptCapabilities") or self.agent_capabilities.get("prompt_capabilities") or {}
        supports_sys = bool(self.agent_capabilities.get("systemPrompt"))
        content_blocks, _ = normalize_acp_prompt_blocks(
            prompt_text,
            system_prompt=system_prompt,
            acceptance_criteria=acceptance_criteria,
            attachments=attachments,
            prompt_capabilities=prompt_caps if isinstance(prompt_caps, dict) else {},
            supports_system_prompt_field=supports_sys,
        )
        self.emit("model.requested", {"promptLength": len(prompt_text), "model": self._config.model, "blockCount": len(content_blocks)})
        try:
            res = await self.send_request(
                "session/prompt",
                {
                    "sessionId": self.upstream_session_id,
                    "prompt": content_blocks,
                },
                timeout_s=timeout_s,
            )
            usage = res.get("usage") if isinstance(res.get("usage"), dict) else None
            self.emit(
                "model.completed",
                {
                    "stopReason": res.get("stopReason"),
                    "usage": usage,
                },
            )
            return res
        except AcpRpcError as exc:
            self.emit(
                "model.failed",
                {
                    "message": str(exc),
                    "code": exc.code,
                    "isAuthError": exc.is_auth_error,
                },
            )
            raise

    async def cancel_turn(self) -> None:
        if not self.upstream_session_id or self._closed:
            return
        await self.send_notification(
            "session/cancel", {"sessionId": self.upstream_session_id}
        )
        self.emit("agent.stopping", {"reason": "session/cancel"})

    def supports_remote_delete(self) -> bool:
        sess_caps = (
            self.agent_capabilities.get("sessionCapabilities")
            or self.agent_capabilities.get("session_capabilities")
            or {}
        )
        return isinstance(sess_caps, dict) and ("delete" in sess_caps)

    async def delete_remote_session(self) -> dict[str, Any]:
        """Calls `session/delete` ONLY when negotiated `sessionCapabilities.delete` exists."""
        if not self.upstream_session_id:
            return {"deleted": False, "supported": self.supports_remote_delete(), "reason": "No upstream session ID"}
        if not self.supports_remote_delete():
            return {
                "deleted": False,
                "supported": False,
                "reason": f"{self.source_name} does not advertise remote session deletion (session/delete).",
            }
        await self.send_request("session/delete", {"sessionId": self.upstream_session_id}, timeout_s=20.0)
        return {"deleted": True, "supported": True, "upstreamSessionId": self.upstream_session_id}

    async def close(self, grace_ms: int = 400) -> dict[str, Any]:
        if self.upstream_session_id and not self._closed:
            try:
                await self.send_notification("session/close", {"sessionId": self.upstream_session_id})
            except Exception:
                pass
        info = await self._supervisor.terminate(self.session_id, grace_ms=grace_ms)
        if self._poll_task is not None and not self._poll_task.done():
            try:
                await asyncio.wait_for(self._poll_task, timeout=2.5)
            except asyncio.TimeoutError:
                self._closed = True
                self._poll_task.cancel()
        else:
            self._closed = True
        for task in list(self._bg_tasks):
            task.cancel()
        self._bg_tasks.clear()
        return info

    async def _poll_loop(self) -> None:
        try:
            while not self._closed:
                page = await self._supervisor.poll_events(
                    self.session_id, after_seq=self._after_seq, wait_ms=180
                )
                self.process_state = str(page.get("state") or self.process_state)
                raw_exit = page.get("exitCode")
                if raw_exit is not None:
                    self.exit_code = int(raw_exit)

                chunks = page.get("chunks") or []
                for chunk in chunks:
                    seq = int(chunk.get("seq", self._after_seq))
                    if seq > self._after_seq:
                        self._after_seq = seq
                    stream = str(chunk.get("stream") or "stdout")
                    data = str(chunk.get("data") or "")
                    if not data:
                        continue
                    if stream == "stderr":
                        self.emit("terminal.output", {"stream": "stderr", "text": data})
                    else:
                        self._consume_stdout(data)

                if self.process_state in ("exited", "terminated", "failed") and not chunks:
                    break
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.emit("agent.failed", {"message": f"ACP event poll error: {exc}"})
        finally:
            self._fail_pending_futures()
            if self._stdout_line_buf.strip():
                self._process_json_line(self._stdout_line_buf)
                self._stdout_line_buf = ""
            final_type = (
                "agent.stopped"
                if self.process_state == "terminated"
                else ("agent.completed" if self.exit_code in (0, None) else "agent.failed")
            )
            self.emit(
                "session.closed",
                {
                    "upstreamSessionId": self.upstream_session_id,
                    "state": self.process_state,
                    "exitCode": self.exit_code,
                },
            )
            self.emit(
                final_type,
                {"state": self.process_state, "exitCode": self.exit_code},
            )
            self._closed = True
            self._events.put_nowait(None)

    def _consume_stdout(self, data: str) -> None:
        self._stdout_line_buf += data
        if len(self._stdout_line_buf) > MAX_ACP_LINE_BYTES and "\n" not in self._stdout_line_buf:
            overflow = self._stdout_line_buf
            self._stdout_line_buf = ""
            self.emit(
                "agent.failed",
                {"message": f"Oversized ACP protocol frame ({len(overflow)} bytes) dropped"},
            )
            return
        while "\n" in self._stdout_line_buf:
            line, rest = self._stdout_line_buf.split("\n", 1)
            self._stdout_line_buf = rest
            if line.strip():
                self._process_json_line(line)

    def _process_json_line(self, line: str) -> None:
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            self.emit(
                "terminal.output",
                {"stream": "stdout", "channel": "non_json", "text": line},
            )
            return
        if not isinstance(msg, dict):
            return

        if "id" in msg and ("result" in msg or "error" in msg):
            rpc_id = msg["id"]
            if isinstance(rpc_id, int):
                fut = self._pending.pop(rpc_id, None)
                if fut is not None and not fut.done():
                    if "error" in msg and msg["error"] is not None:
                        err = msg["error"]
                        code = int(err.get("code", -1)) if isinstance(err, dict) else -1
                        err_msg = (
                            str(err.get("message") or "Unknown ACP error")
                            if isinstance(err, dict)
                            else str(err)
                        )
                        is_auth = _looks_like_auth_failure(code, err_msg)
                        fut.set_exception(
                            AcpRpcError(
                                err_msg,
                                code=code,
                                is_auth_error=is_auth,
                                data=err.get("data") if isinstance(err, dict) else None,
                            )
                        )
                    else:
                        fut.set_result(dict(msg.get("result") or {}))
            return

        method = msg.get("method")
        if "id" in msg and isinstance(method, str):
            task = asyncio.create_task(self._handle_server_request(msg["id"], method, msg.get("params")))
            self._bg_tasks.add(task)
            task.add_done_callback(lambda t: self._bg_tasks.discard(t))
            return

        if isinstance(method, str):
            self._handle_notification(method, msg.get("params"))

    async def _handle_server_request(self, rpc_id: Any, method: str, raw_params: Any) -> None:
        params = raw_params if isinstance(raw_params, dict) else {}
        if method == "session/request_permission":
            tool_call = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
            options = params.get("options") if isinstance(params.get("options"), list) else []
            req_payload = {
                "rpcId": rpc_id,
                "sessionId": self.session_id,
                "upstreamSessionId": params.get("sessionId") or self.upstream_session_id,
                "toolCall": tool_call,
                "options": options,
                "workspaceRoot": self._config.workspace_root,
            }
            self.emit("tool.approval_required", req_payload)
            if self._permission_callback is not None:
                try:
                    response_result = await self._permission_callback(req_payload)
                except Exception as exc:
                    self.emit("tool.denied", {"rpcId": rpc_id, "reason": str(exc)})
                    response_result = _default_deny_permission(options)
            else:
                self.emit(
                    "tool.denied",
                    {
                        "rpcId": rpc_id,
                        "reason": "No interactive permission handler registered (fail-closed policy)",
                    },
                )
                response_result = _default_deny_permission(options)

            reply = {"jsonrpc": "2.0", "id": rpc_id, "result": response_result}
            try:
                await self._supervisor.write_stdin(self.session_id, json.dumps(reply) + "\n")
            except Exception:
                pass
            return

        reply_err = {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "error": {"code": -32601, "message": f"Method '{method}' not supported by client"},
        }
        try:
            await self._supervisor.write_stdin(self.session_id, json.dumps(reply_err) + "\n")
        except Exception:
            pass

    def _handle_notification(self, method: str, raw_params: Any) -> None:
        params = raw_params if isinstance(raw_params, dict) else {}
        if method != "session/update":
            self.emit("terminal.output", {"channel": method, "params": params})
            return

        update = params.get("update")
        if not isinstance(update, dict):
            return
        kind = str(update.get("sessionUpdate") or "")

        if kind == "agent_message_chunk":
            text = _extract_chunk_text(update.get("content"))
            self.emit(
                "terminal.output",
                {"stream": "acp", "channel": "agent_message", "text": text},
            )
        elif kind == "agent_thought_chunk":
            text = _extract_chunk_text(update.get("content"))
            self.emit(
                "terminal.output",
                {"stream": "acp", "channel": "agent_thought", "text": text},
            )
        elif kind == "tool_call":
            status = str(update.get("status") or "pending")
            ev_type = "tool.started" if status == "in_progress" else "tool.requested"
            self.emit(
                ev_type,
                {
                    "toolCallId": update.get("toolCallId"),
                    "title": update.get("title"),
                    "kind": update.get("kind"),
                    "status": status,
                    "rawInput": update.get("rawInput"),
                    "locations": update.get("locations"),
                },
            )
        elif kind == "tool_call_update":
            status = str(update.get("status") or "")
            if status == "completed":
                ev_type = "tool.completed"
            elif status in ("failed", "error", "cancelled"):
                ev_type = "tool.failed"
            else:
                ev_type = "tool.started"
            self.emit(
                ev_type,
                {
                    "toolCallId": update.get("toolCallId"),
                    "title": update.get("title"),
                    "kind": update.get("kind"),
                    "status": status,
                    "rawOutput": update.get("rawOutput"),
                    "content": update.get("content"),
                    "locations": update.get("locations"),
                },
            )
        elif kind == "usage_update":
            self.emit("model.completed", {"channel": "usage_update", "usage": update})
        elif kind == "plan":
            self.emit("terminal.output", {"stream": "acp", "channel": "plan", "entries": update.get("entries") or [], "update": update})
        elif kind in ("current_mode_update", "available_commands_update", "config_option_update"):
            self.emit("terminal.output", {"stream": "acp", "channel": kind, "update": update})
        else:
            self.emit("terminal.output", {"stream": "acp", "channel": kind or "update", "update": update})

    def _fail_pending_futures(self) -> None:
        if not self._pending:
            return
        err = AcpRpcError(
            f"ACP transport closed (state={self.process_state}, exitCode={self.exit_code})"
        )
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(err)
        self._pending.clear()
