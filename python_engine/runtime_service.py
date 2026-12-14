"""Async Runtime Session Service bridging FastAPI routes, CLI adapters, and Rust SQLite persistence."""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Literal
import uuid

from pydantic import BaseModel, Field

from adapters.base import StartSessionConfig, utc_now_iso
from adapters.registry import RuntimeAdapterRegistry
from supervisor_client import RustSupervisorClient, SupervisorClientProtocol, SupervisorRpcError


PERSISTED_AUDIT_EVENT_TYPES = frozenset(
    {
        "session.created",
        "session.resumed",
        "session.closed",
        "agent.started",
        "agent.waiting",
        "agent.waiting_approval",
        "agent.completed",
        "agent.failed",
        "tool.requested",
        "tool.approval_required",
        "tool.approved",
        "tool.denied",
        "tool.started",
        "tool.completed",
        "tool.failed",
    }
)


class StartRuntimeSessionRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=96)
    agent_name: str | None = Field(default=None, max_length=120)
    adapter_id: str = Field(min_length=1, max_length=48)
    workspace_root: str = Field(min_length=1, max_length=1024)
    transport_mode: Literal["stdio_structured", "conpty"] = "stdio_structured"
    protocol_mode: Literal["acp", "ndjson", "pty"] | None = None
    model: str | None = Field(default=None, max_length=160)
    effort: str | None = Field(default=None, max_length=48)
    mode: str | None = Field(default=None, max_length=48)
    resume_session_id: str | None = Field(default=None, max_length=128)
    sandbox_mode: Literal["host_supervised", "cli_sandbox"] = "host_supervised"
    pure_mode: bool = False
    session_id: str | None = Field(default=None, max_length=80)
    cols: int = Field(default=120, ge=20, le=500)
    rows: int = Field(default=32, ge=5, le=200)


class PromptRuntimeSessionRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=200_000)
    wait: bool = True


@dataclass
class _ManagedSession:
    session_id: str
    agent_id: str
    run_id: str
    adapter_id: str
    transport_mode: str
    protocol_mode: str
    workspace_root: str
    pid: int | None
    upstream_session_id: str | None
    started_at: str
    capabilities: dict[str, Any] = field(default_factory=dict)
    buffer: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=512))
    next_cursor: int = 1
    pump_task: asyncio.Task[None] | None = None
    prompt_tasks: set[asyncio.Task[None]] = field(default_factory=set)
    ended: bool = False
    exit_code: int | None = None
    status: str = "active"


class RuntimeSessionManager:
    """Lazily supervises runtime adapter sessions without blocking FastAPI event loops."""

    def __init__(self) -> None:
        self._supervisor: SupervisorClientProtocol | None = None
        self._registry: RuntimeAdapterRegistry | None = None
        self._sessions: dict[str, _ManagedSession] = {}
        self._db_persistence_available = True

    def configure_supervisor(self, supervisor: SupervisorClientProtocol) -> None:
        """Allows deterministic test injection while defaulting lazily to loopback RPC."""
        self._supervisor = supervisor
        self._registry = RuntimeAdapterRegistry(supervisor)

    def _ensure_registry(self) -> tuple[SupervisorClientProtocol, RuntimeAdapterRegistry]:
        if self._supervisor is None:
            self._supervisor = RustSupervisorClient()
        if self._registry is None:
            self._registry = RuntimeAdapterRegistry(self._supervisor)
        return self._supervisor, self._registry

    async def _db_safe(self, coro: Any) -> Any:
        try:
            return await coro
        except SupervisorRpcError as exc:
            # Isolated supervisor unit instances may not attach SQLite db_path.
            if exc.status_code == 500 and "not been attached" in exc.message:
                self._db_persistence_available = False
                return None
            if exc.status_code == 404 and "Unknown supervisor" in exc.message:
                return None
            raise

    async def detect_runtimes(self, *, refresh: bool = False) -> list[dict[str, Any]]:
        _, registry = self._ensure_registry()
        return await registry.detect_all(refresh=refresh)

    async def get_capabilities(self) -> dict[str, dict[str, Any]]:
        items = await self.detect_runtimes(refresh=False)
        return {item["adapter_id"]: item for item in items}

    async def start_session(self, req: StartRuntimeSessionRequest) -> dict[str, Any]:
        sup, registry = self._ensure_registry()
        canonical_adapter = registry.normalize_id(req.adapter_id)
        adapter = registry.get(canonical_adapter)
        caps = await adapter.probe()

        run_id = f"run_{uuid.uuid4().hex[:12]}"
        session_id = req.session_id or f"{canonical_adapter}_{uuid.uuid4().hex[:10]}"
        now_iso = utc_now_iso()

        ws_info = await sup.canonicalize_workspace(req.workspace_root)
        canon_ws = str(ws_info["workspaceRoot"])

        if req.agent_name:
            await self._db_safe(
                sup.db_upsert_agent(
                    {
                        "id": req.agent_id,
                        "displayName": req.agent_name,
                        "role": "coding_agent",
                        "runtimeAdapter": canonical_adapter,
                        "modelPreference": req.model,
                        "effortPreference": req.effort,
                        "workspaceRoot": canon_ws,
                        "isolationMode": req.sandbox_mode,
                        "state": "starting",
                        "createdAt": now_iso,
                        "updatedAt": now_iso,
                    }
                )
            )

        cfg = StartSessionConfig(
            agent_id=req.agent_id,
            run_id=run_id,
            workspace_root=canon_ws,
            transport=req.transport_mode,
            protocol_mode=req.protocol_mode,
            model=req.model,
            effort=req.effort,
            mode=req.mode,
            resume_session_id=req.resume_session_id,
            sandbox_mode=req.sandbox_mode,
            pure_mode=req.pure_mode,
            session_id=session_id,
            correlation_id=session_id,
            cols=req.cols,
            rows=req.rows,
        )
        handle = await adapter.start(cfg)
        resolved_sid = str(handle["sessionId"])
        pid_raw = handle.get("pid")
        pid = int(pid_raw) if isinstance(pid_raw, int) else None
        protocol_mode = str(handle.get("protocolMode") or req.protocol_mode or "acp")
        upstream_sid = handle.get("upstreamSessionId")

        managed = _ManagedSession(
            session_id=resolved_sid,
            agent_id=req.agent_id,
            run_id=run_id,
            adapter_id=canonical_adapter,
            transport_mode=str(handle.get("transport") or req.transport_mode),
            protocol_mode=protocol_mode,
            workspace_root=canon_ws,
            pid=pid,
            upstream_session_id=upstream_sid if isinstance(upstream_sid, str) else None,
            started_at=now_iso,
            capabilities=caps.model_dump(),
        )
        self._sessions[resolved_sid] = managed

        await self._db_safe(
            sup.db_upsert_session(
                {
                    "id": resolved_sid,
                    "agentId": req.agent_id,
                    "adapter": canonical_adapter,
                    "transportMode": managed.transport_mode,
                    "upstreamSessionId": managed.upstream_session_id,
                    "processId": pid,
                    "workingDirectory": canon_ws,
                    "modelResolved": req.model,
                    "authMode": "cli_native",
                    "isolationMode": str(handle.get("isolationClass") or req.sandbox_mode),
                    "status": "active",
                    "capabilitiesJson": caps.model_dump_json(),
                    "startedAt": now_iso,
                }
            )
        )
        await self._db_safe(
            sup.db_upsert_run(
                {
                    "id": run_id,
                    "agentId": req.agent_id,
                    "sessionId": resolved_sid,
                    "adapterId": canonical_adapter,
                    "executablePath": canonical_adapter,
                    "isolationMode": str(handle.get("isolationClass") or req.sandbox_mode),
                    "transportMode": managed.transport_mode,
                    "processId": pid,
                    "lifecycleState": "running",
                    "startedAt": now_iso,
                }
            )
        )
        await self._db_safe(
            sup.db_append_event(
                {
                    "eventId": f"ev-start-{resolved_sid}",
                    "schemaVersion": 1,
                    "correlationId": resolved_sid,
                    "agentId": req.agent_id,
                    "runId": run_id,
                    "sessionId": resolved_sid,
                    "eventType": "session.created",
                    "source": "python_engine.runtime_service",
                    "occurredAt": now_iso,
                    "payloadJson": (
                        f'{{"adapter":"{canonical_adapter}","protocolMode":"{protocol_mode}"}}'
                    ),
                }
            )
        )

        managed.pump_task = asyncio.create_task(
            self._pump_session_events(managed, adapter),
            name=f"runtime-pump-{resolved_sid}",
        )
        return {
            **handle,
            "agentId": req.agent_id,
            "runId": run_id,
            "workspaceRoot": canon_ws,
            "capabilities": caps.model_dump(),
        }

    async def _pump_session_events(self, managed: _ManagedSession, adapter: Any) -> None:
        sup, _ = self._ensure_registry()
        try:
            async for event in adapter.stream_events(managed.session_id):
                cursor = managed.next_cursor
                managed.next_cursor += 1
                item = {"cursor": cursor, **event}
                managed.buffer.append(item)

                ev_type = str(event.get("type") or "")
                if ev_type == "session.closed":
                    managed.ended = True
                    payload = event.get("payload") or {}
                    if isinstance(payload, dict) and isinstance(payload.get("exitCode"), int):
                        managed.exit_code = payload["exitCode"]
                    managed.status = "closed"

                if ev_type in PERSISTED_AUDIT_EVENT_TYPES:
                    import json

                    await self._db_safe(
                        sup.db_append_event(
                            {
                                "eventId": str(event.get("eventId") or uuid.uuid4()),
                                "schemaVersion": int(event.get("schemaVersion") or 1),
                                "correlationId": str(
                                    event.get("correlationId") or managed.session_id
                                ),
                                "agentId": managed.agent_id,
                                "runId": managed.run_id,
                                "sessionId": managed.session_id,
                                "taskId": event.get("taskId"),
                                "eventType": ev_type,
                                "source": str(event.get("source") or f"adapter.{managed.adapter_id}"),
                                "occurredAt": str(event.get("occurredAt") or utc_now_iso()),
                                "payloadJson": json.dumps(
                                    event.get("payload") or {}, ensure_ascii=False
                                ),
                            }
                        )
                    )
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            cursor = managed.next_cursor
            managed.next_cursor += 1
            managed.buffer.append(
                {
                    "cursor": cursor,
                    "schemaVersion": 1,
                    "eventId": str(uuid.uuid4()),
                    "type": "agent.failed",
                    "occurredAt": utc_now_iso(),
                    "agentId": managed.agent_id,
                    "runId": managed.run_id,
                    "sessionId": managed.session_id,
                    "correlationId": managed.session_id,
                    "source": "python_engine.runtime_service",
                    "payload": {"error": str(exc)},
                }
            )
            managed.status = "crashed"
            managed.ended = True
        finally:
            if not managed.ended:
                managed.ended = True
                if managed.status == "active":
                    managed.status = "closed"
            await self._persist_terminal_state(managed)

    async def _persist_terminal_state(self, managed: _ManagedSession) -> None:
        sup, _ = self._ensure_registry()
        ended_at = utc_now_iso()
        await self._db_safe(
            sup.db_upsert_session(
                {
                    "id": managed.session_id,
                    "agentId": managed.agent_id,
                    "adapter": managed.adapter_id,
                    "transportMode": managed.transport_mode,
                    "upstreamSessionId": managed.upstream_session_id,
                    "processId": managed.pid,
                    "workingDirectory": managed.workspace_root,
                    "authMode": "cli_native",
                    "isolationMode": "host_supervised",
                    "status": managed.status,
                    "exitCode": managed.exit_code,
                    "lastEventCursor": managed.next_cursor - 1,
                    "capabilitiesJson": "{}",
                    "startedAt": managed.started_at,
                    "endedAt": ended_at,
                }
            )
        )
        await self._db_safe(
            sup.db_upsert_run(
                {
                    "id": managed.run_id,
                    "agentId": managed.agent_id,
                    "sessionId": managed.session_id,
                    "adapterId": managed.adapter_id,
                    "executablePath": managed.adapter_id,
                    "isolationMode": "host_supervised",
                    "transportMode": managed.transport_mode,
                    "processId": managed.pid,
                    "lifecycleState": "failed" if managed.status == "crashed" else "exited",
                    "exitCode": managed.exit_code,
                    "startedAt": managed.started_at,
                    "endedAt": ended_at,
                }
            )
        )

    def _require_managed(self, session_id: str) -> tuple[_ManagedSession, Any]:
        managed = self._sessions.get(session_id)
        if managed is None:
            raise KeyError(f"Unknown active runtime session '{session_id}'")
        _, registry = self._ensure_registry()
        return managed, registry.get(managed.adapter_id)

    async def send_prompt(
        self, session_id: str, req: PromptRuntimeSessionRequest
    ) -> dict[str, Any]:
        managed, adapter = self._require_managed(session_id)
        if req.wait:
            result = await adapter.prompt(session_id, req.prompt)
            if isinstance(result.get("upstreamSessionId"), str):
                managed.upstream_session_id = result["upstreamSessionId"]
            return result

        async def _bg() -> None:
            try:
                result = await adapter.prompt(session_id, req.prompt)
                if isinstance(result.get("upstreamSessionId"), str):
                    managed.upstream_session_id = result["upstreamSessionId"]
            except Exception as exc:
                cursor = managed.next_cursor
                managed.next_cursor += 1
                managed.buffer.append(
                    {
                        "cursor": cursor,
                        "schemaVersion": 1,
                        "eventId": str(uuid.uuid4()),
                        "type": "agent.failed",
                        "occurredAt": utc_now_iso(),
                        "agentId": managed.agent_id,
                        "runId": managed.run_id,
                        "sessionId": managed.session_id,
                        "correlationId": managed.session_id,
                        "source": "python_engine.runtime_service",
                        "payload": {"error": str(exc)},
                    }
                )

        task = asyncio.create_task(_bg(), name=f"prompt-{session_id}")
        managed.prompt_tasks.add(task)
        task.add_done_callback(managed.prompt_tasks.discard)
        return {"sessionId": session_id, "accepted": True, "wait": False}

    async def poll_events(self, session_id: str, *, after_cursor: int = 0) -> dict[str, Any]:
        managed = self._sessions.get(session_id)
        if managed is not None:
            events = [ev for ev in managed.buffer if int(ev.get("cursor", 0)) > after_cursor]
            next_c = events[-1]["cursor"] if events else after_cursor
            return {
                "sessionId": session_id,
                "liveActive": not managed.ended,
                "status": managed.status,
                "nextCursor": next_c,
                "events": events,
            }

        sup, _ = self._ensure_registry()
        persisted = await sup.db_list_session_events(session_id, after_seq=after_cursor, limit=200)
        next_c = persisted[-1]["seq"] if persisted else after_cursor
        return {
            "sessionId": session_id,
            "liveActive": False,
            "status": "historical",
            "nextCursor": next_c,
            "events": persisted,
        }

    async def interrupt_session(self, session_id: str) -> dict[str, Any]:
        managed, adapter = self._require_managed(session_id)
        await adapter.interrupt(session_id)
        return {"ok": True, "sessionId": session_id}

    async def stop_session(self, session_id: str) -> dict[str, Any]:
        managed, adapter = self._require_managed(session_id)
        info = await adapter.stop(session_id)
        managed.ended = True
        managed.status = "closed"
        if isinstance(info.get("exitCode"), int):
            managed.exit_code = info["exitCode"]
        for task in list(managed.prompt_tasks):
            task.cancel()
        if managed.pump_task and not managed.pump_task.done():
            try:
                await asyncio.wait_for(managed.pump_task, timeout=2.0)
            except asyncio.TimeoutError:
                managed.pump_task.cancel()
        await self._persist_terminal_state(managed)
        return info

    async def get_status(self, session_id: str) -> dict[str, Any]:
        managed = self._sessions.get(session_id)
        if managed is not None:
            _, registry = self._ensure_registry()
            adapter = registry.get(managed.adapter_id)
            return await adapter.get_status(session_id)
        sup, _ = self._ensure_registry()
        return await sup.db_get_session(session_id)

    async def list_sessions(
        self, *, agent_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        sup, _ = self._ensure_registry()
        rows = await self._db_safe(sup.db_list_sessions(agent_id=agent_id, limit=limit)) or []
        by_id: dict[str, dict[str, Any]] = {}
        for row in rows:
            sid = str(row["id"])
            live = sid in self._sessions and not self._sessions[sid].ended
            row["liveActive"] = live
            if not live and row.get("status") in ("starting", "active", "idle"):
                row["status"] = "closed"
            by_id[sid] = row

        for sid, managed in self._sessions.items():
            if agent_id and managed.agent_id != agent_id:
                continue
            if sid not in by_id:
                by_id[sid] = {
                    "id": sid,
                    "agentId": managed.agent_id,
                    "adapter": managed.adapter_id,
                    "transportMode": managed.transport_mode,
                    "upstreamSessionId": managed.upstream_session_id,
                    "processId": managed.pid,
                    "workingDirectory": managed.workspace_root,
                    "status": managed.status,
                    "exitCode": managed.exit_code,
                    "startedAt": managed.started_at,
                    "liveActive": not managed.ended,
                }
        return list(by_id.values())[:limit]

    async def shutdown(self) -> None:
        for sid in list(self._sessions.keys()):
            managed = self._sessions[sid]
            if not managed.ended:
                try:
                    await self.stop_session(sid)
                except Exception:
                    pass
        close_fn = getattr(self._supervisor, "close", None)
        if callable(close_fn):
            await close_fn()


runtime_manager = RuntimeSessionManager()
