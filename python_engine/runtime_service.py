"""Async Runtime Session Service bridging FastAPI routes, CLI adapters, and Rust SQLite persistence."""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
import json
from typing import Any, Literal
import uuid

from pydantic import BaseModel, Field

from adapters.base import StartSessionConfig, utc_now_iso
from adapters.registry import RuntimeAdapterRegistry
from gateway_types import redact_secrets
from supervisor_client import RustSupervisorClient, SupervisorClientProtocol, SupervisorRpcError


PERSISTED_AUDIT_EVENT_TYPES = frozenset(
    {
        "session.created",
        "session.resumed",
        "session.closed",
        "agent.ready",
        "agent.started",
        "agent.waiting",
        "agent.waiting_approval",
        "agent.stopped",
        "agent.completed",
        "agent.failed",
        "agent.exited",
        "model.completed",
        "model.failed",
        "breaker.tripped",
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
    task_id: str | None = Field(default=None, max_length=96)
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
        self._session_monitors: dict[str, Any] = {}
        self._session_tasks: dict[str, str] = {}
        self._session_policy_overrides: dict[str, str] = {}
        self._approval_listener_bound = False
        self._db_persistence_available = True

    def _on_approval_event(self, ev: dict[str, Any]) -> None:
        sid = str(ev.get("sessionId") or "")
        managed = self._sessions.get(sid)
        if managed is None:
            return
        cursor = managed.next_cursor
        managed.next_cursor += 1
        managed.buffer.append({"cursor": cursor, **ev})

    def _ensure_approval_listener(self) -> None:
        if self._approval_listener_bound:
            return
        from approvals import approval_gate

        approval_gate.add_listener(self._on_approval_event)
        self._approval_listener_bound = True

    def attach_execution_monitor(
        self,
        session_id: str,
        monitor: Any,
        *,
        task_id: str | None = None,
        policy_profile: str | None = None,
    ) -> None:
        self._session_monitors[session_id] = monitor
        if task_id:
            self._session_tasks[session_id] = task_id
        if policy_profile:
            self._session_policy_overrides[session_id] = policy_profile

    def detach_execution_monitor(self, session_id: str) -> None:
        self._session_monitors.pop(session_id, None)
        self._session_tasks.pop(session_id, None)
        self._session_policy_overrides.pop(session_id, None)

    async def _route_acp_permission(self, req_payload: dict[str, Any]) -> dict[str, Any]:
        from approvals import approval_gate
        from policy import BreakerTrip

        session_id = str(req_payload.get("sessionId") or "")
        managed = self._sessions.get(session_id)
        if managed is None:
            agent = {
                "id": "unknown",
                "policyProfile": self._session_policy_overrides.get(session_id)
                or "workspace_approve_writes",
            }
            ws = str(req_payload.get("workspaceRoot") or ".")
            run_id = session_id or "run-unknown"
        else:
            agent = None
            if self._supervisor is not None:
                agents = await self._db_safe(self._supervisor.db_list_agents())
                agent = next(
                    (a for a in (agents or []) if a.get("id") == managed.agent_id),
                    None,
                )
            if not isinstance(agent, dict):
                agent = {"id": managed.agent_id}
            if session_id in self._session_policy_overrides:
                agent = {**agent, "policyProfile": self._session_policy_overrides[session_id]}
            elif not agent.get("policyProfile") and not agent.get("policyProfileJson"):
                agent = {**agent, "policyProfile": "workspace_approve_writes"}
            ws = managed.workspace_root
            run_id = managed.run_id

        monitor = self._session_monitors.get(session_id)
        task_id = self._session_tasks.get(session_id)
        try:
            return await approval_gate.evaluate_and_gate_acp_permission(
                agent=agent,
                run_id=run_id,
                session_id=session_id,
                workspace_root=ws,
                req_payload=req_payload,
                task_id=task_id,
                monitor=monitor,
            )
        except BreakerTrip as trip:
            if monitor is not None:
                setattr(monitor, "tripped_breaker", trip)
            raise

    def configure_supervisor(self, supervisor: SupervisorClientProtocol) -> None:
        """Allows deterministic test injection while defaulting lazily to loopback RPC."""
        from approvals import approval_gate

        self._supervisor = supervisor
        approval_gate.configure_supervisor(supervisor)
        self._ensure_approval_listener()
        self._registry = RuntimeAdapterRegistry(
            supervisor, permission_callback=self._route_acp_permission
        )

    def _ensure_registry(self) -> tuple[SupervisorClientProtocol, RuntimeAdapterRegistry]:
        from approvals import approval_gate

        if self._supervisor is None:
            self._supervisor = RustSupervisorClient()
        approval_gate.configure_supervisor(self._supervisor)
        self._ensure_approval_listener()
        if self._registry is None:
            self._registry = RuntimeAdapterRegistry(
                self._supervisor, permission_callback=self._route_acp_permission
            )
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

    async def probe_cli_models(
        self,
        adapter_id: str,
        *,
        workspace_root: str | None = None,
        refresh: bool = False,
    ) -> dict[str, Any]:
        sup, registry = self._ensure_registry()
        canonical = registry.normalize_id(adapter_id)
        return await sup.probe_cli_models(
            canonical,
            workspace_root=workspace_root,
            refresh=refresh,
        )

    async def get_capabilities(self) -> dict[str, dict[str, Any]]:
        items = await self.detect_runtimes(refresh=False)
        out: dict[str, dict[str, Any]] = {}
        for item in items:
            caps = item.get("capabilities") if isinstance(item.get("capabilities"), dict) else {}
            acp_supported = bool(caps.get("supports_acp"))
            enriched = {
                **item,
                "approvalEnforcement": (
                    "acp_permission_hook"
                    if acp_supported
                    else "not_intercepted_headless_or_pty"
                ),
                "approvalHonestyNote": (
                    "ACP session/request_permission enforces exact single-use approvals; "
                    "headless stream modes and internal non-ACP CLI tools are not intercepted per-call."
                ),
                "isolationClassDefault": "host_supervised",
            }
            out[item["adapter_id"]] = enriched
        return out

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

        negotiated_caps = {
            **caps.model_dump(),
            "protocolVersion": handle.get("protocolVersion"),
            "agentInfo": handle.get("agentInfo") or {},
            "agentCapabilities": handle.get("agentCapabilities") or {},
            "authMethods": handle.get("authMethods") or [],
            "replayMode": handle.get("replayMode"),
        }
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
            capabilities=negotiated_caps,
        )
        self._sessions[resolved_sid] = managed
        if req.task_id:
            self._session_tasks[resolved_sid] = req.task_id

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
                    "capabilitiesJson": json.dumps(negotiated_caps, ensure_ascii=False),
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
                    "taskId": req.task_id,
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
                    "taskId": req.task_id,
                    "eventType": "session.created",
                    "source": "python_engine.runtime_service",
                    "occurredAt": now_iso,
                    "payloadJson": json.dumps(
                        {
                            "adapter": canonical_adapter,
                            "protocolMode": protocol_mode,
                            "modelResolved": req.model,
                            "transport": managed.transport_mode,
                        },
                        ensure_ascii=False,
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
                monitor = self._session_monitors.get(managed.session_id)
                if monitor is not None:
                    from policy import BreakerTrip

                    try:
                        payload_obj = event.get("payload") if isinstance(event.get("payload"), dict) else {}
                        if ev_type == "terminal.output":
                            raw_txt = str(payload_obj.get("text") or "")
                            monitor.record_output_bytes(len(raw_txt.encode("utf-8", errors="replace")))
                        elif ev_type == "tool.failed":
                            err_msg = str(payload_obj.get("error") or payload_obj.get("title") or "tool failed")
                            monitor.record_tool_outcome(ok=False, error_message=err_msg)
                        elif ev_type == "tool.completed":
                            monitor.record_tool_outcome(ok=True)
                    except BreakerTrip as trip:
                        setattr(monitor, "tripped_breaker", trip)
                        b_cursor = managed.next_cursor
                        managed.next_cursor += 1
                        managed.buffer.append(
                            {
                                "cursor": b_cursor,
                                "schemaVersion": 1,
                                "eventId": str(uuid.uuid4()),
                                "type": "breaker.tripped",
                                "occurredAt": utc_now_iso(),
                                "agentId": managed.agent_id,
                                "runId": managed.run_id,
                                "sessionId": managed.session_id,
                                "taskId": self._session_tasks.get(managed.session_id),
                                "correlationId": managed.session_id,
                                "source": "python_engine.policy",
                                "payload": {
                                    "code": trip.code,
                                    "reason": trip.reason,
                                    "detail": trip.detail,
                                    "shouldRetry": False,
                                },
                            }
                        )
                        try:
                            await adapter.interrupt(managed.session_id)
                        except Exception:
                            pass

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
                                "taskId": event.get("taskId") or self._session_tasks.get(managed.session_id),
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
                    "taskId": self._session_tasks.get(managed.session_id),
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
        sup, _ = self._ensure_registry()

        async def _sync_upstream(new_uid: str) -> None:
            if new_uid and new_uid != managed.upstream_session_id:
                managed.upstream_session_id = new_uid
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
                            "capabilitiesJson": json.dumps(managed.capabilities, ensure_ascii=False),
                            "startedAt": managed.started_at,
                        }
                    )
                )

        if req.wait:
            result = await adapter.prompt(session_id, req.prompt)
            if isinstance(result.get("upstreamSessionId"), str):
                await _sync_upstream(result["upstreamSessionId"])
            return result

        async def _bg() -> None:
            try:
                result = await adapter.prompt(session_id, req.prompt)
                if isinstance(result.get("upstreamSessionId"), str):
                    await _sync_upstream(result["upstreamSessionId"])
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

    async def resolve_default_session_transport(self, adapter_id: str) -> tuple[str, str]:
        """Choose the primary supported transport/protocol mode for a CLI adapter."""
        canonical = adapter_id.strip().lower()
        try:
            _, registry = self._ensure_registry()
            canonical = registry.normalize_id(adapter_id)
            caps = await self.get_capabilities()
            cap = caps.get(canonical) or {}
            if cap.get("supports_acp"):
                return ("stdio_structured", "acp")
            if cap.get("supports_json_stream"):
                return ("stdio_structured", "ndjson")
            if cap.get("supports_pty"):
                return ("conpty", "pty")
        except Exception:
            pass
        if canonical in ("opencode", "gemini_cli", "agy"):
            return ("stdio_structured", "acp")
        return ("stdio_structured", "ndjson")

    def extract_agent_output(self, session_id: str, *, max_chars: int = 4000) -> str:
        """Collect bounded secret-redacted assistant/output chunks captured during a session."""
        managed = self._sessions.get(session_id)
        if managed is None:
            return ""
        chunks: list[str] = []
        for ev in managed.buffer:
            if ev.get("type") != "terminal.output":
                continue
            payload = ev.get("payload")
            if not isinstance(payload, dict):
                continue
            channel = str(payload.get("channel") or "").lower()
            if channel in ("agent_thought", "stderr_debug"):
                continue
            txt = str(payload.get("text") or "")
            if txt:
                chunks.append(txt)
        joined = "".join(chunks).strip()
        if not joined:
            return ""
        redacted = redact_secrets(joined)
        if len(redacted) > max_chars:
            return "... " + redacted[-max_chars:]
        return redacted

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
