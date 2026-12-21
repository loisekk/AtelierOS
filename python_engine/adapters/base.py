"""Runtime adapter contracts, capability models, and versioned RuntimeEvent builders."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, AsyncIterator, Awaitable, Callable, Literal, Protocol
import uuid

from pydantic import BaseModel, ConfigDict, Field

from gateway_types import redact_secrets


class RuntimeCapabilities(BaseModel):
    adapter_id: str
    supports_acp: bool
    supports_pty: bool
    supports_json_stream: bool
    supports_cancel_turn: bool
    supports_pause_tools: bool
    supports_stop_after_step: bool
    supports_session_resume: bool
    supports_model_selection: bool
    supports_effort_selection: bool
    supports_usage_telemetry: bool
    supports_cli_sandbox: bool
    supports_custom_context: bool = False
    supports_memory_context: bool = False
    supports_tool_schema_injection: bool = False
    supports_native_mcp: bool = False
    supports_skill_injection: bool = False
    supports_permission_interception: bool = False
    supports_cancellation: bool = True
    notes: str | None = None


class RuntimeInstallation(BaseModel):
    adapter_id: str
    installed: bool
    executable_path: str | None = None
    version: str | None = None
    auth_status: Literal["ready", "unauthenticated", "unknown", "not_installed"]
    install_url: str | None = None
    diagnostic: str | None = None
    supported_protocols: list[str] = Field(default_factory=list)
    supported_modes: list[str] = Field(default_factory=list)


class StartSessionConfig(BaseModel):
    agent_id: str
    run_id: str
    workspace_root: str
    transport: Literal["stdio_structured", "conpty"] = "stdio_structured"
    protocol_mode: Literal["acp", "ndjson", "pty"] | None = None
    model: str | None = None
    effort: str | None = None
    mode: str | None = None
    resume_session_id: str | None = None
    sandbox_mode: Literal["host_supervised", "cli_sandbox"] = "host_supervised"
    auth_context: Literal["cli_native", "gateway_bridge"] = "cli_native"
    pure_mode: bool = False
    session_id: str | None = None
    correlation_id: str | None = None
    task_id: str | None = None
    cols: int = 120
    rows: int = 32
    transcript_dir: str | None = None
    additional_directories: list[str] = Field(default_factory=list)


class RuntimeEvent(BaseModel):
    """Canonical RuntimeEvent<TPayload> envelope matching 04_ADAPTER_AND_EVENT_CONTRACTS.md."""

    model_config = ConfigDict(populate_by_name=True)

    schema_version: Literal[1] = Field(default=1, alias="schemaVersion")
    event_id: str = Field(alias="eventId")
    type: str
    occurred_at: str = Field(alias="occurredAt")
    agent_id: str = Field(alias="agentId")
    run_id: str | None = Field(default=None, alias="runId")
    session_id: str | None = Field(default=None, alias="sessionId")
    process_id: int | None = Field(default=None, alias="processId")
    parent_agent_id: str | None = Field(default=None, alias="parentAgentId")
    task_id: str | None = Field(default=None, alias="taskId")
    correlation_id: str = Field(alias="correlationId")
    source: str
    payload: Any = Field(default_factory=dict)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _redact_payload_value(value: Any, secrets_list: list[str] | None) -> Any:
    if isinstance(value, str):
        return redact_secrets(value, secrets_list or [])
    if isinstance(value, list):
        return [_redact_payload_value(v, secrets_list) for v in value]
    if isinstance(value, dict):
        return {k: _redact_payload_value(v, secrets_list) for k, v in value.items()}
    return value


def make_runtime_event(
    *,
    event_type: str,
    agent_id: str,
    correlation_id: str,
    source: str,
    payload: Any,
    run_id: str | None = None,
    session_id: str | None = None,
    process_id: int | None = None,
    parent_agent_id: str | None = None,
    task_id: str | None = None,
    known_secrets: list[str] | None = None,
) -> dict[str, Any]:
    safe_payload = _redact_payload_value(payload, known_secrets)
    ev = RuntimeEvent(
        schema_version=1,
        event_id=str(uuid.uuid4()),
        type=event_type,
        occurred_at=utc_now_iso(),
        agent_id=agent_id,
        run_id=run_id,
        session_id=session_id,
        process_id=process_id,
        parent_agent_id=parent_agent_id,
        task_id=task_id,
        correlation_id=correlation_id,
        source=source,
        payload=safe_payload,
    )
    return ev.model_dump(by_alias=True, exclude_none=True)


PermissionCallback = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]


class RuntimeAdapter(Protocol):
    adapter_id: str

    async def detect(self, *, refresh: bool = False) -> RuntimeInstallation: ...
    async def probe(self) -> RuntimeCapabilities: ...
    async def start(self, config: StartSessionConfig) -> dict[str, Any]: ...
    async def prompt(self, session_id: str, prompt: str) -> dict[str, Any]: ...
    async def stream_events(self, session_id: str) -> AsyncIterator[dict[str, Any]]: ...
    async def interrupt(self, session_id: str) -> None: ...
    async def stop(self, session_id: str) -> dict[str, Any]: ...
    async def get_status(self, session_id: str) -> dict[str, Any]: ...
