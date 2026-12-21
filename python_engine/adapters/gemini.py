"""Gemini CLI runtime adapter (`gemini --acp` primary, ConPTY interactive fallback)."""

from __future__ import annotations

from typing import Any, AsyncIterator
import uuid

from supervisor_client import SupervisorClientProtocol
from .acp_client import AcpRpcError, AcpSessionDriver
from .base import (
    PermissionCallback,
    RuntimeCapabilities,
    RuntimeInstallation,
    StartSessionConfig,
)

GEMINI_INSTALL_URL = "https://google-gemini.github.io/gemini-cli/docs/"


class GeminiCliAdapter:
    """Gemini CLI adapter speaking ACP (`gemini --acp`) over Rust supervisor pipes."""

    adapter_id = "gemini_cli"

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
                install_url=GEMINI_INSTALL_URL,
                diagnostic=(match or {}).get("installHint")
                or "Gemini CLI executable was not found in PATH or standard user locations.",
                supported_protocols=["acp"],
                supported_modes=["stdio_structured", "conpty"],
            )
        state = str(match.get("installationState") or "")
        return RuntimeInstallation(
            adapter_id=self.adapter_id,
            installed=state == "ready",
            executable_path=match.get("executablePath"),
            version=match.get("version"),
            auth_status="unknown" if state == "ready" else "not_installed",
            install_url=GEMINI_INSTALL_URL,
            diagnostic=match.get("installHint"),
            supported_protocols=list(match.get("supportedProtocols") or ["acp"]),
            supported_modes=list(match.get("supportedModes") or ["stdio_structured", "conpty"]),
        )

    async def probe(self) -> RuntimeCapabilities:
        return RuntimeCapabilities(
            adapter_id=self.adapter_id,
            supports_acp=True,
            supports_pty=True,
            supports_json_stream=False,
            supports_cancel_turn=True,
            supports_pause_tools=False,
            supports_stop_after_step=False,
            supports_session_resume=True,
            supports_model_selection=True,
            supports_effort_selection=False,
            supports_usage_telemetry=False,
            supports_cli_sandbox=True,
            supports_custom_context=True,
            supports_memory_context=True,
            supports_tool_schema_injection=False,
            supports_native_mcp=True,
            supports_skill_injection=True,
            supports_permission_interception=True,
            supports_cancellation=True,
            notes="Uses native Google authentication via `gemini --acp`; supports explicit --sandbox; ConPTY internal tools unintercepted.",
        )

    async def start(self, config: StartSessionConfig) -> dict[str, Any]:
        inst = await self.detect()
        if not inst.installed:
            raise AcpRpcError(
                f"Gemini CLI is not installed ({inst.diagnostic or GEMINI_INSTALL_URL})",
                code=-32002,
            )

        ws_info = await self._supervisor.canonicalize_workspace(config.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])
        session_id = config.session_id or f"gem_{uuid.uuid4().hex[:12]}"

        if config.transport == "conpty" or config.protocol_mode == "pty":
            args: list[str] = ["--acp"] if False else []
            if config.sandbox_mode == "cli_sandbox":
                args.append("--sandbox")
            if config.model:
                args.extend(["--model", config.model])
            # ConPTY interactive Gemini session keeps safe approval mode unless sandboxed.
            proc_info = await self._supervisor.spawn_process(
                {
                    "sessionId": session_id,
                    "adapterId": self.adapter_id,
                    "args": args or ["--approval-mode", "default"],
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

        acp_args = ["--acp"]
        if config.sandbox_mode == "cli_sandbox":
            acp_args.append("--sandbox")
        if config.model:
            acp_args.extend(["--model", config.model])
        if config.mode and config.mode not in ("yolo", "bypass"):
            acp_args.extend(["--approval-mode", config.mode])

        driver = AcpSessionDriver(
            supervisor=self._supervisor,
            config=config,
            session_id=session_id,
            source_name="adapter.gemini_cli",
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
        if session_id in self._pty_sessions:
            await self._supervisor.write_stdin(session_id, prompt + "\r\n")
            return {"sessionId": session_id, "transport": "conpty", "submitted": True}
        raise KeyError(f"Unknown Gemini CLI session '{session_id}'")

    async def stream_events(self, session_id: str) -> AsyncIterator[dict[str, Any]]:
        if session_id in self._acp_sessions:
            async for ev in self._acp_sessions[session_id].events():
                yield ev
            return
        raise KeyError(f"Event stream unavailable for Gemini CLI session '{session_id}'")

    async def interrupt(self, session_id: str) -> None:
        if session_id in self._acp_sessions:
            await self._acp_sessions[session_id].cancel_turn()
            return
        if session_id in self._pty_sessions:
            await self._supervisor.interrupt(session_id)
            return
        raise KeyError(f"Unknown Gemini CLI session '{session_id}'")

    async def stop(self, session_id: str) -> dict[str, Any]:
        if session_id in self._acp_sessions:
            return await self._acp_sessions[session_id].close(grace_ms=400)
        if session_id in self._pty_sessions:
            return await self._supervisor.terminate(session_id, grace_ms=400)
        raise KeyError(f"Unknown Gemini CLI session '{session_id}'")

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
        if session_id in self._pty_sessions:
            return await self._supervisor.get_process(session_id)
        raise KeyError(f"Unknown Gemini CLI session '{session_id}'")
