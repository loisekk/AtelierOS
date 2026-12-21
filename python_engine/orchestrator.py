"""P3-02 Async Orchestrator, Direct Task Dispatcher & Isolated LangGraph Runner."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
import json
from typing import Any, Literal
import uuid

from adapters.base import utc_now_iso
from approvals import approval_gate
from checkpoint_store import SqliteCheckpointSaver
from graph import compile_durable_cognitive_app
from lifecycle import CreateAgentSpec, CreateTaskSpec, LifecycleStore, LifecycleTransitionError
from policy import BreakerTrip, BudgetConfig, ExecutionMonitor
from runtime_service import (
    PromptRuntimeSessionRequest,
    RuntimeSessionManager,
    StartRuntimeSessionRequest,
    runtime_manager as default_runtime_manager,
)
from supervisor_client import RustSupervisorClient, SupervisorClientProtocol
from verifier import completion_verifier

# Calibrated from 16 GiB RAM Phase 2 ConPTY benchmark (2 OpenCode trees ~4.25 GiB median / 5.97 GiB peak).
DEFAULT_MAX_CONCURRENT_AGENTS = 2
MIN_CONCURRENT_AGENTS = 1
MAX_CONCURRENT_AGENTS = 4
DEFAULT_MAX_QUEUE_SIZE = 32
DEFAULT_TASK_TIMEOUT_SECONDS = 300.0

PolicyHook = Callable[[dict[str, Any]], Awaitable[bool]]
VerifyHook = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]


class OrchestratorQueueFullError(RuntimeError):
    """Raised when dispatch backlog reaches configured queue limit."""


@dataclass
class ActiveRunState:
    task_id: str
    agent_id: str | None
    run_id: str
    execution_mode: Literal["direct", "langgraph"]
    auth_context: Literal["cli_native", "gateway_bridge", "gateway_api"]
    session_id: str | None = None
    asyncio_task: asyncio.Task[dict[str, Any]] | None = None
    status: str = "queued"
    started_at: str = field(default_factory=utc_now_iso)


class AsyncOrchestrator:
    """Bounded async coordinator keeping WebSocket/HTTP non-blocking and CLI auth separate from Gateway."""

    def __init__(
        self,
        *,
        runtime_mgr: RuntimeSessionManager | None = None,
        max_concurrent_agents: int = DEFAULT_MAX_CONCURRENT_AGENTS,
        max_queue_size: int = DEFAULT_MAX_QUEUE_SIZE,
    ) -> None:
        self._runtime_mgr = runtime_mgr or default_runtime_manager
        self._supervisor: SupervisorClientProtocol | None = None
        self._lifecycle: LifecycleStore | None = None
        self._checkpointer: SqliteCheckpointSaver | None = None
        self._max_concurrent = self._clamp_concurrency(max_concurrent_agents)
        self._max_queue_size = max(1, max_queue_size)
        self._semaphore = asyncio.Semaphore(self._max_concurrent)
        self._agent_locks: dict[str, asyncio.Lock] = {}
        self._active_runs: dict[str, ActiveRunState] = {}
        self._active_monitors: dict[str, ExecutionMonitor] = {}
        self._agent_active_sessions: dict[str, str] = {}
        self._run_snapshots: dict[str, Any] = {}
        self._phase6_cache: dict[str, Any] = {}
        self._queued_count = 0
        self._verify_hook: VerifyHook | None = None
        self._policy_hook: PolicyHook | None = None

    @staticmethod
    def _clamp_concurrency(value: int) -> int:
        return max(MIN_CONCURRENT_AGENTS, min(MAX_CONCURRENT_AGENTS, int(value)))

    def configure(
        self,
        *,
        supervisor: SupervisorClientProtocol | None = None,
        checkpointer: SqliteCheckpointSaver | None = None,
        policy_hook: PolicyHook | None = None,
        verify_hook: VerifyHook | None = None,
    ) -> None:
        if supervisor is not None:
            self._supervisor = supervisor
            self._lifecycle = LifecycleStore(supervisor)
            self._runtime_mgr.configure_supervisor(supervisor)
            approval_gate.configure_supervisor(supervisor)
        if checkpointer is not None:
            self._checkpointer = checkpointer
        if policy_hook is not None:
            self._policy_hook = policy_hook
        if verify_hook is not None:
            self._verify_hook = verify_hook

    def _ensure_lifecycle(self) -> tuple[SupervisorClientProtocol, LifecycleStore]:
        if self._supervisor is None:
            sup, _ = self._runtime_mgr._ensure_registry()
            self._supervisor = sup
        if self._lifecycle is None:
            self._lifecycle = LifecycleStore(self._supervisor)
        return self._supervisor, self._lifecycle

    def _ensure_checkpointer(self) -> SqliteCheckpointSaver:
        if self._checkpointer is None:
            self._checkpointer = SqliteCheckpointSaver()
        return self._checkpointer

    def ensure_phase6_services(self, workspace_root: str = ".") -> dict[str, Any]:
        """Lazily instantiates Phase 6 memory/skills/MCP/capability/pipeline services without touching idle startup."""
        from pathlib import Path
        from builtin_capabilities import BuiltinCapabilityProvider, KnowledgeCapabilityProvider
        from capability_registry import CapabilityRegistry
        from context_assembler import ContextAssembler
        from integrations_service import IntegrationCapabilityProvider, IntegrationsService
        from invocation_pipeline import ToolInvocationPipeline
        from mcp_runtime import McpRuntimeManager
        from memory_service import MemoryService
        from reflection_service import ReflectionConfig, ReflectionService
        from skills_service import SkillsService, default_skill_roots

        sup, _ = self._ensure_lifecycle()
        if not self._phase6_cache:
            mem_svc = MemoryService(sup)
            roots = default_skill_roots(workspace_root)
            skills_svc = SkillsService(roots=roots, supervisor=sup)
            mcp_mgr = McpRuntimeManager(supervisor=sup)
            integrations_svc = IntegrationsService(sup)
            reg = CapabilityRegistry(supervisor=sup)
            reg.register_provider(BuiltinCapabilityProvider())
            reg.register_provider(KnowledgeCapabilityProvider(memory_service=mem_svc, skills_service=skills_svc))
            reg.register_provider(mcp_mgr)
            reg.register_provider(IntegrationCapabilityProvider(integrations_svc))
            pipeline = ToolInvocationPipeline(registry=reg, approval_gate=approval_gate, supervisor=sup)
            assembler = ContextAssembler(memory_service=mem_svc, skills_service=skills_svc)
            reflection = ReflectionService(
                memory_service=mem_svc,
                supervisor=sup,
                config=ReflectionConfig(enabled=False),
            )
            self._phase6_cache = {
                "memory": mem_svc,
                "skills": skills_svc,
                "mcp": mcp_mgr,
                "integrations": integrations_svc,
                "registry": reg,
                "pipeline": pipeline,
                "assembler": assembler,
                "reflection": reflection,
            }
        return self._phase6_cache

    async def invoke_run_capability(
        self,
        *,
        run_id: str,
        capability_id: str,
        arguments: dict[str, Any],
        session_id: str,
        approval_id: str | None = None,
    ) -> dict[str, Any]:
        """Routes any agent-requested capability invocation strictly through the Phase 6 pipeline."""
        snap = self._run_snapshots.get(run_id)
        if snap is None:
            raise KeyError(f"No locked RunCapabilitySnapshot for run '{run_id}'")
        p6 = self.ensure_phase6_services(snap.workspace_root)
        res = await p6["pipeline"].invoke(
            snapshot=snap,
            capability_id=capability_id,
            arguments=arguments,
            session_id=session_id,
            approval_id=approval_id,
        )
        return {
            "ok": res.ok,
            "capabilityId": res.capability_id,
            "invocationId": res.invocation_id,
            "actionDigest": res.action_digest,
            "snapshotDigest": res.snapshot_digest,
            "output": res.output,
            "approvalId": res.approval_id,
            "latencyMs": res.latency_ms,
            "redacted": res.redacted,
        }

    def _get_agent_lock(self, agent_id: str) -> asyncio.Lock:
        lock = self._agent_locks.get(agent_id)
        if lock is None:
            lock = asyncio.Lock()
            self._agent_locks[agent_id] = lock
        return lock

    def set_max_concurrency(self, limit: int) -> int:
        new_limit = self._clamp_concurrency(limit)
        if not self._active_runs:
            self._max_concurrent = new_limit
            self._semaphore = asyncio.Semaphore(new_limit)
        else:
            # Update limit for fresh semaphore only when idle or increase smoothly; keep safe upper bound.
            self._max_concurrent = new_limit
        return self._max_concurrent

    def get_status(self) -> dict[str, Any]:
        running = [
            {
                "taskId": r.task_id,
                "agentId": r.agent_id,
                "runId": r.run_id,
                "executionMode": r.execution_mode,
                "authContext": r.auth_context,
                "sessionId": r.session_id,
                "status": r.status,
                "startedAt": r.started_at,
            }
            for r in self._active_runs.values()
        ]
        ckpt_path = str(self._checkpointer.db_path) if self._checkpointer is not None else None
        return {
            "maxConcurrentCliAgents": self._max_concurrent,
            "defaultRecommendedConcurrency": DEFAULT_MAX_CONCURRENT_AGENTS,
            "maxQueueSize": self._max_queue_size,
            "queuedCount": self._queued_count,
            "activeCount": len([r for r in self._active_runs.values() if r.status == "running"]),
            "activeRuns": running,
            "checkpointDbPath": ckpt_path,
        }

    async def create_agent(self, spec: CreateAgentSpec) -> dict[str, Any]:
        _, lifecycle = self._ensure_lifecycle()
        return await lifecycle.upsert_agent(spec)

    async def list_agents(self) -> list[dict[str, Any]]:
        _, lifecycle = self._ensure_lifecycle()
        return await lifecycle.list_agents()

    async def transition_agent(self, agent_id: str, next_state: str, reason: str | None = None) -> dict[str, Any]:
        _, lifecycle = self._ensure_lifecycle()
        return await lifecycle.transition_agent(agent_id, next_state, reason=reason)  # type: ignore[arg-type]

    async def create_task(self, spec: CreateTaskSpec) -> dict[str, Any]:
        _, lifecycle = self._ensure_lifecycle()
        return await lifecycle.create_task(spec)

    async def list_tasks(
        self, *, owner_agent_id: str | None = None, status: str | None = None
    ) -> list[dict[str, Any]]:
        _, lifecycle = self._ensure_lifecycle()
        return await lifecycle.list_tasks(owner_agent_id=owner_agent_id, status=status)

    async def dispatch_task(
        self,
        task_id: str,
        *,
        timeout_s: float = DEFAULT_TASK_TIMEOUT_SECONDS,
        wait: bool = False,
        event_sink: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        """Dispatches a persisted task via Direct CLI Adapter or Durable LangGraph asynchronously."""
        if task_id in self._active_runs:
            existing = self._active_runs[task_id]
            return {"taskId": task_id, "runId": existing.run_id, "status": existing.status, "alreadyRunning": True}

        if self._queued_count >= self._max_queue_size:
            raise OrchestratorQueueFullError(
                f"Task dispatch queue full ({self._max_queue_size} pending tasks)"
            )

        _, lifecycle = self._ensure_lifecycle()
        task = await lifecycle.get_task(task_id)
        exec_mode = str(task.get("executionMode") or "direct")
        owner_agent_id = task.get("ownerAgentId")

        if exec_mode == "direct" and not owner_agent_id:
            raise ValueError(f"Direct task '{task_id}' requires ownerAgentId")

        # Validate agent exists cleanly before queuing
        if owner_agent_id:
            agent = await lifecycle.get_agent(owner_agent_id)
            if agent is None:
                raise KeyError(f"Assigned agent '{owner_agent_id}' not found")
            if exec_mode == "direct" and str(agent.get("runtimeAdapter") or "").strip().lower() == "shell":
                raise ValueError(
                    "This session is a shell, not a coding agent. Select a supported coding CLI such as OpenCode, Codex, Claude Code or another installed compatible agent."
                )
            if str(agent["state"]) in ("archived", "failed"):
                raise LifecycleTransitionError(
                    f"Agent '{owner_agent_id}' is in state '{agent['state']}' and cannot accept tasks"
                )

        # Dependency gate: do not dispatch blocked tasks whose dependencies are not 'done'
        raw_deps = task.get("dependenciesJson") or "[]"
        try:
            dep_ids = json.loads(raw_deps) if isinstance(raw_deps, str) else list(raw_deps)
        except Exception:
            dep_ids = []
        if isinstance(dep_ids, list) and dep_ids:
            incomplete: list[str] = []
            for dep_id in dep_ids:
                try:
                    dep_task = await lifecycle.get_task(str(dep_id))
                    dep_status = str(dep_task.get("status") or "unknown")
                    if dep_status != "done":
                        incomplete.append(f"{dep_id} ({dep_status})")
                except Exception:
                    incomplete.append(f"{dep_id} (missing)")
            if incomplete:
                raise ValueError(
                    f"Task '{task_id}' cannot dispatch until dependencies complete: {', '.join(incomplete)}"
                )

        if str(task.get("status")) in ("todo", "blocked", "failed"):
            await lifecycle.transition_task(task_id, "queued")

        run_id = f"run-{uuid.uuid4().hex[:10]}"
        auth_ctx: Literal["cli_native", "gateway_bridge", "gateway_api"] = (
            "gateway_api" if exec_mode == "langgraph" else "cli_native"
        )
        run_state = ActiveRunState(
            task_id=task_id,
            agent_id=owner_agent_id,
            run_id=run_id,
            execution_mode="langgraph" if exec_mode == "langgraph" else "direct",
            auth_context=auth_ctx,
            status="queued",
        )
        self._active_runs[task_id] = run_state
        self._queued_count += 1

        async def _runner() -> dict[str, Any]:
            try:
                async with self._semaphore:
                    self._queued_count = max(0, self._queued_count - 1)
                    run_state.status = "running"
                    coro = (
                        self._execute_langgraph_task(run_state, task, event_sink=event_sink)
                        if run_state.execution_mode == "langgraph"
                        else self._execute_direct_cli_task(run_state, task, event_sink=event_sink)
                    )
                    return await asyncio.wait_for(coro, timeout=timeout_s)
            except asyncio.CancelledError:
                run_state.status = "cancelled"
                if run_state.session_id:
                    try:
                        await self._runtime_mgr.interrupt_session(run_state.session_id)
                    except Exception:
                        pass
                try:
                    t_cur = await lifecycle.get_task(task_id)
                    if t_cur["status"] in ("todo", "queued", "doing", "blocked"):
                        await lifecycle.transition_task(
                            task_id, "cancelled", result_summary="Cancelled by operator"
                        )
                except Exception:
                    pass
                if owner_agent_id:
                    try:
                        ag = await lifecycle.get_agent(owner_agent_id)
                        if ag and ag["state"] in ("starting", "working", "waiting_approval", "waiting_input"):
                            await lifecycle.transition_agent(
                                owner_agent_id, "stopped", reason="task_cancelled", task_id=task_id
                            )
                    except Exception:
                        pass
                raise
            except BreakerTrip as trip:
                run_state.status = "failed"
                if run_state.session_id:
                    try:
                        await self._runtime_mgr.interrupt_session(run_state.session_id)
                    except Exception:
                        pass
                try:
                    await sup.db_append_event(
                        {
                            "eventId": f"ev-breaker-{run_state.run_id}-{uuid.uuid4().hex[:6]}",
                            "schemaVersion": 1,
                            "correlationId": task_id,
                            "agentId": owner_agent_id or "orchestrator",
                            "runId": run_state.run_id,
                            "sessionId": run_state.session_id,
                            "taskId": task_id,
                            "eventType": "breaker.tripped",
                            "source": "orchestrator.circuit_breaker",
                            "occurredAt": utc_now_iso(),
                            "payloadJson": json.dumps(
                                {
                                    "code": trip.code,
                                    "reason": trip.reason,
                                    "detail": trip.detail,
                                    "shouldRetry": False,
                                },
                                ensure_ascii=False,
                            ),
                        }
                    )
                except Exception:
                    pass
                await self._mark_task_and_agent_failed(
                    lifecycle, task_id, owner_agent_id, f"Circuit breaker [{trip.code}]: {trip.reason}"
                )
                return {
                    "taskId": task_id,
                    "status": "failed",
                    "breakerCode": trip.code,
                    "error": trip.reason,
                    "breakerDetail": trip.detail,
                    "shouldRetry": False,
                }
            except asyncio.TimeoutError:
                run_state.status = "failed"
                if run_state.session_id:
                    try:
                        await self._runtime_mgr.interrupt_session(run_state.session_id)
                    except Exception:
                        pass
                await self._mark_task_and_agent_failed(
                    lifecycle, task_id, owner_agent_id, f"Task exceeded timeout ({timeout_s:.0f}s)"
                )
                return {"taskId": task_id, "status": "failed", "error": "timeout"}
            except Exception as exc:
                run_state.status = "failed"
                await self._mark_task_and_agent_failed(lifecycle, task_id, owner_agent_id, str(exc))
                return {"taskId": task_id, "status": "failed", "error": str(exc)}
            finally:
                self._active_monitors.pop(task_id, None)
                self._active_runs.pop(task_id, None)

        bg_task = asyncio.create_task(_runner(), name=f"orch-task-{task_id}")
        run_state.asyncio_task = bg_task

        if wait:
            return await bg_task
        return {
            "taskId": task_id,
            "runId": run_id,
            "agentId": owner_agent_id,
            "executionMode": run_state.execution_mode,
            "authContext": run_state.auth_context,
            "accepted": True,
        }

    async def _mark_task_and_agent_failed(
        self,
        lifecycle: LifecycleStore,
        task_id: str,
        agent_id: str | None,
        message: str,
    ) -> None:
        try:
            t_cur = await lifecycle.get_task(task_id)
            if t_cur["status"] in ("queued", "doing", "review", "blocked"):
                await lifecycle.transition_task(
                    task_id,
                    "failed",
                    result_summary=message,
                    error_summary=message[:500],
                )
        except Exception:
            pass
        if agent_id:
            try:
                ag = await lifecycle.get_agent(agent_id)
                if ag and ag["state"] in ("starting", "working", "waiting_approval", "waiting_input"):
                    await lifecycle.transition_agent(
                        agent_id, "failed", reason=message[:200], task_id=task_id
                    )
            except Exception:
                pass

    async def _emit_task_stage(
        self,
        lifecycle: LifecycleEngine,
        *,
        task_id: str,
        agent_id: str,
        stage: str,
        run_id: str | None = None,
        session_id: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        try:
            payload: dict[str, Any] = {
                "stage": stage,
                "taskId": task_id,
                "agentId": agent_id,
            }
            if extra:
                payload.update(extra)
            await lifecycle._sup.db_append_event(
                {
                    "eventId": f"ev-stage-{task_id}-{stage}-{uuid.uuid4().hex[:6]}",
                    "schemaVersion": 1,
                    "correlationId": task_id,
                    "agentId": agent_id,
                    "runId": run_id,
                    "sessionId": session_id,
                    "taskId": task_id,
                    "eventType": "task.stage_changed",
                    "source": "orchestrator",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(payload, ensure_ascii=False),
                }
            )
        except Exception:
            pass

    async def _execute_direct_cli_task(
        self,
        run_state: ActiveRunState,
        task: dict[str, Any],
        *,
        event_sink: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        sup, lifecycle = self._ensure_lifecycle()
        task_id = run_state.task_id
        agent_id = str(run_state.agent_id)
        agent_lock = self._get_agent_lock(agent_id)

        async with agent_lock:
            agent = await lifecycle.get_agent(agent_id)
            assert agent is not None
            await self._emit_task_stage(
                lifecycle,
                task_id=task_id,
                agent_id=agent_id,
                stage="resolving_project",
                run_id=run_state.run_id,
            )
            raw_ws = str(task.get("projectWorkspace") or agent["workspaceRoot"])
            canon_ws_info = await sup.canonicalize_workspace(raw_ws)
            canon_ws = str(canon_ws_info["workspaceRoot"])
            adapter_id = str(agent.get("runtimeAdapter") or "opencode")
            resolved_model = task.get("modelOverride") or agent.get("modelPreference")

            if self._policy_hook is not None:
                allowed = await self._policy_hook(
                    {"agent": agent, "task": task, "workspaceRoot": canon_ws}
                )
                if not allowed:
                    await lifecycle.transition_task(
                        task_id,
                        "blocked",
                        result_summary="Blocked by agent permission policy",
                        verification={
                            "executionStage": "blocked",
                            "projectWorkspace": canon_ws,
                            "runtimeAdapter": adapter_id,
                            "modelResolved": resolved_model,
                            "deskItemId": agent.get("deskItemId"),
                        },
                    )
                    await lifecycle.transition_agent(
                        agent_id, "blocked", reason="policy_blocked", task_id=task_id
                    )
                    return {"taskId": task_id, "status": "blocked"}

            await self._emit_task_stage(
                lifecycle,
                task_id=task_id,
                agent_id=agent_id,
                stage="starting",
                run_id=run_state.run_id,
                extra={"workspaceRoot": canon_ws, "adapterId": adapter_id},
            )
            if str(agent["state"]) in ("ready", "idle", "stopped", "completed"):
                await lifecycle.transition_agent(
                    agent_id, "starting", reason="direct_dispatch", run_id=run_state.run_id, task_id=task_id
                )

            await lifecycle.transition_task(
                task_id, "doing", run_id=run_state.run_id, session_id=run_state.session_id
            )

            # Reuse live session for this persistent agent when still active; otherwise spawn one.
            session_id = self._agent_active_sessions.get(agent_id)
            session_alive = False
            if session_id:
                try:
                    ev_poll = await self._runtime_mgr.poll_events(session_id, after_cursor=0)
                    session_alive = bool(ev_poll.get("liveActive"))
                except Exception:
                    session_alive = False

            if not session_alive:
                isolation = (
                    "cli_sandbox"
                    if str(agent.get("isolationMode")) == "cli_sandbox"
                    else "host_supervised"
                )
                transport_mode, protocol_mode = await self._runtime_mgr.resolve_default_session_transport(
                    adapter_id
                )
                started = await self._runtime_mgr.start_session(
                    StartRuntimeSessionRequest(
                        agent_id=agent_id,
                        adapter_id=adapter_id,
                        workspace_root=canon_ws,
                        task_id=task_id,
                        transport_mode=transport_mode,
                        protocol_mode=protocol_mode,
                        model=resolved_model,
                        effort=agent.get("effortPreference"),
                        sandbox_mode=isolation,
                    )
                )
                session_id = str(started["sessionId"])
                self._agent_active_sessions[agent_id] = session_id

            run_state.session_id = session_id
            t_cur = await lifecycle.get_task(task_id)
            if t_cur["status"] in ("todo", "queued", "blocked", "review"):
                await lifecycle.transition_task(
                    task_id,
                    "doing",
                    run_id=run_state.run_id,
                    session_id=session_id,
                )
            await lifecycle.transition_agent(
                agent_id,
                "working",
                reason="prompt_submitted",
                run_id=run_state.run_id,
                session_id=session_id,
                task_id=task_id,
            )
            await self._emit_task_stage(
                lifecycle,
                task_id=task_id,
                agent_id=agent_id,
                stage="running",
                run_id=run_state.run_id,
                session_id=session_id,
            )

            prompt_text = str(task["description"])
            if task.get("acceptanceCriteria"):
                prompt_text += f"\n\nAcceptance criteria: {task['acceptanceCriteria']}"

            p6_citations: list[dict[str, Any]] = []
            p6_snapshot_digest: str | None = None
            if hasattr(sup, "db_search_memories"):
                try:
                    p6 = self.ensure_phase6_services(canon_ws)
                    await p6["skills"].discover_skills(persist=False)
                    await p6["registry"].refresh_capabilities(persist=False)
                    snap = await p6["registry"].build_run_snapshot(
                        agent_id=agent_id,
                        run_id=run_state.run_id,
                        workspace_root=canon_ws,
                        task_id=task_id,
                        persist=True,
                    )
                    self._run_snapshots[run_state.run_id] = snap
                    p6_snapshot_digest = snap.snapshot_digest
                    assembled = await p6["assembler"].assemble(
                        mode="acp",
                        agent_id=agent_id,
                        project_workspace=canon_ws,
                        task_prompt=prompt_text,
                        profile=snap.profile,
                        snapshot=snap,
                    )
                    p6_citations = assembled.memory_citations
                    if assembled.reference_context:
                        prompt_text = assembled.prompt_with_context
                except Exception:
                    pass

            budget = BudgetConfig.parse(
                agent.get("budgetProfile") or agent.get("budgetProfileJson")
            )
            monitor = ExecutionMonitor(budget=budget)
            self._active_monitors[task_id] = monitor
            self._runtime_mgr.attach_execution_monitor(
                session_id,
                monitor,
                task_id=task_id,
                policy_profile=agent.get("policyProfile") or agent.get("policyProfileJson"),
            )
            try:
                monitor.record_step()
                prompt_result = await self._runtime_mgr.send_prompt(
                    session_id, PromptRuntimeSessionRequest(prompt=prompt_text, wait=True)
                )
            finally:
                self._runtime_mgr.detach_execution_monitor(session_id)

            tripped = getattr(monitor, "tripped_breaker", None)
            if tripped is not None:
                raise tripped

            events_page = await self._runtime_mgr.poll_events(session_id, after_cursor=0)
            if event_sink:
                for ev in events_page.get("events", []):
                    event_sink(ev)

            # Yield briefly so buffered ACP/stdout events pump cleanly before harvesting text output.
            await asyncio.sleep(0.01)
            agent_output = self._runtime_mgr.extract_agent_output(session_id, max_chars=4000)

            # Native CLI billing stays strictly distinct from Gateway API billing; missing usage stays None.
            reported_usage = prompt_result.get("usage")
            monitor.record_cli_usage(reported_usage if isinstance(reported_usage, dict) else None)
            provenance_meta = {
                "authContext": "cli_native",
                "taskId": task_id,
                "agentId": agent_id,
                "deskItemId": agent.get("deskItemId"),
                "projectWorkspace": canon_ws,
                "runtimeAdapter": adapter_id,
                "modelResolved": resolved_model,
                "sessionId": session_id,
                "runId": run_state.run_id,
                "stopReason": prompt_result.get("stopReason"),
                "usage": monitor.cli_native_usage,
                "usageKnown": monitor.cli_native_usage is not None,
                "budgetSnapshot": monitor.snapshot(),
                "memoryCitations": p6_citations,
                "snapshotDigest": p6_snapshot_digest,
            }

            await self._emit_task_stage(
                lifecycle,
                task_id=task_id,
                agent_id=agent_id,
                stage="verifying",
                run_id=run_state.run_id,
                session_id=session_id,
            )

            stop_reason_str = str(prompt_result.get("stopReason") or "completed")
            if agent_output:
                compact_line = " ".join(agent_output.splitlines()).strip()
                summary = compact_line[:280] + ("..." if len(compact_line) > 280 else "")
            else:
                summary = f"CLI runtime completed turn (stopReason={stop_reason_str}; no assistant text emitted)"

            verification: dict[str, Any] = {"executed": False, "passed": None, "testStatus": "not_run", "details": "No verifier configured"}
            final_status: Literal["review", "done", "failed"] = "review"
            artifacts_out: list[str] = []

            if self._verify_hook is not None:
                verification = await self._verify_hook(
                    {
                        "task": task,
                        "agent": agent,
                        "workspaceRoot": canon_ws,
                        "promptResult": prompt_result,
                        "agentOutput": agent_output,
                        "events": events_page.get("events", []),
                    }
                )
                if verification.get("passed") is True:
                    final_status = "done"
                elif verification.get("passed") is False:
                    final_status = "failed"
                else:
                    final_status = "review"
                raw_art = verification.get("changedFiles") or verification.get("verifiedArtifacts")
                if isinstance(raw_art, list):
                    artifacts_out = [str(x) for x in raw_art[:100]]
            else:
                try:
                    sess_status = await self._runtime_mgr.get_status(session_id)
                except Exception:
                    sess_status = {}
                report = await completion_verifier.verify_task_completion(
                    task=task,
                    workspace_root=canon_ws,
                    process_exit_code=sess_status.get("exitCode"),
                    stop_reason=prompt_result.get("stopReason"),
                    agent_output_excerpt=agent_output,
                    execution_stage="review",
                    require_changes_or_output=True,
                    authorize_test_run=False,
                )
                provenance_meta["exitCode"] = sess_status.get("exitCode")
                verification = report.to_dict()
                artifacts_out = list(report.changed_files or [])
                if report.recommended_status == "failed":
                    final_status = "failed"
                    verification["executionStage"] = "failed"
                else:
                    # Honest verification: direct turns hold at 'review' / 'awaiting_approval' until verified/approved.
                    final_status = "review"
                    verification["executionStage"] = "awaiting_approval"

            # Guard against duplicate completion / concurrent cancellation races
            current_before_commit = await lifecycle.get_task(task_id)
            if str(current_before_commit.get("status")) in ("cancelled", "done", "failed"):
                return {
                    "taskId": task_id,
                    "runId": run_state.run_id,
                    "sessionId": session_id,
                    "status": current_before_commit.get("status"),
                    "duplicateSuppressed": True,
                    "authContext": "cli_native",
                    "usage": provenance_meta["usage"],
                    "verification": {**verification, **provenance_meta},
                }

            merged_verification = {**verification, **provenance_meta}
            if final_status == "failed":
                await lifecycle.transition_task(
                    task_id,
                    "failed",
                    result_summary=str(verification.get("reasons", [""])[0] or summary or "Verification failed"),
                    artifacts=artifacts_out,
                    verification=merged_verification,
                    run_id=run_state.run_id,
                    session_id=session_id,
                )
                await lifecycle.transition_agent(
                    agent_id,
                    "failed",
                    reason="verification_failed",
                    run_id=run_state.run_id,
                    session_id=session_id,
                    task_id=task_id,
                )
            else:
                await lifecycle.transition_task(
                    task_id,
                    final_status,
                    result_summary=summary,
                    artifacts=artifacts_out,
                    verification=merged_verification,
                    run_id=run_state.run_id,
                    session_id=session_id,
                )
                await lifecycle.transition_agent(
                    agent_id,
                    "idle",
                    reason="turn_completed",
                    run_id=run_state.run_id,
                    session_id=session_id,
                    task_id=task_id,
                )

            await self._emit_task_stage(
                lifecycle,
                task_id=task_id,
                agent_id=agent_id,
                stage=str(merged_verification.get("executionStage") or final_status),
                run_id=run_state.run_id,
                session_id=session_id,
            )

            if final_status == "done" and hasattr(sup, "db_stage_memory_candidate"):
                try:
                    p6 = self.ensure_phase6_services(canon_ws)
                    await p6["reflection"].reflect_on_completed_run(
                        task_id=task_id,
                        run_id=run_state.run_id,
                        agent_id=agent_id,
                        project_workspace=canon_ws,
                        task_status=final_status,
                        verified=True,
                        resolved_after_failures=False,
                        result_summary=str(verification.get("summary") or summary),
                    )
                except Exception:
                    pass

            run_state.status = "completed"
            return {
                "taskId": task_id,
                "runId": run_state.run_id,
                "sessionId": session_id,
                "status": final_status,
                "authContext": "cli_native",
                "usage": provenance_meta["usage"],
                "verification": merged_verification,
            }

    async def _execute_langgraph_task(
        self,
        run_state: ActiveRunState,
        task: dict[str, Any],
        *,
        event_sink: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        """Durable multi-step LangGraph workflow using ProviderGateway (`gateway_api`) & isolated checkpoints."""
        sup, lifecycle = self._ensure_lifecycle()
        task_id = run_state.task_id
        owner_agent_id = run_state.agent_id
        checkpointer = self._ensure_checkpointer()
        durable_app = compile_durable_cognitive_app(checkpointer=checkpointer)

        p6_context = ""
        p6_citations: list[dict[str, Any]] = []
        p6_snapshot_digest: str | None = None
        if hasattr(sup, "db_search_memories"):
            try:
                ws = str(task.get("projectWorkspace") or ".")
                canon_ws = str((await sup.canonicalize_workspace(ws))["workspaceRoot"]) if ws != "." else "."
                p6 = self.ensure_phase6_services(canon_ws)
                await p6["skills"].discover_skills(persist=False)
                await p6["registry"].refresh_capabilities(persist=False)
                eff_agent = owner_agent_id or "system_gateway"
                snap = await p6["registry"].build_run_snapshot(
                    agent_id=eff_agent,
                    run_id=run_state.run_id,
                    workspace_root=canon_ws,
                    task_id=task_id,
                    persist=True,
                )
                self._run_snapshots[run_state.run_id] = snap
                p6_snapshot_digest = snap.snapshot_digest
                assembled = await p6["assembler"].assemble(
                    mode="gateway_api",
                    agent_id=eff_agent,
                    project_workspace=canon_ws if canon_ws != "." else None,
                    task_prompt=str(task["description"]),
                    profile=snap.profile,
                    snapshot=snap,
                )
                p6_context = assembled.reference_context
                p6_citations = assembled.memory_citations
            except Exception:
                pass

        if owner_agent_id:
            ag = await lifecycle.get_agent(owner_agent_id)
            if ag and ag["state"] in ("ready", "idle", "stopped", "completed", "failed"):
                await lifecycle.transition_agent(
                    owner_agent_id,
                    "starting",
                    reason="langgraph_starting",
                    run_id=run_state.run_id,
                    task_id=task_id,
                )
                await lifecycle.transition_agent(
                    owner_agent_id,
                    "working",
                    reason="langgraph_workflow",
                    run_id=run_state.run_id,
                    task_id=task_id,
                )

        thread_id = str(task.get("checkpointThreadId") or task_id)
        await lifecycle.transition_task(
            task_id,
            "doing",
            checkpoint_thread_id=thread_id,
            run_id=run_state.run_id,
        )
        config = {"configurable": {"thread_id": thread_id}}
        initial_state = {
            "task_id": task_id,
            "prompt": str(task["description"]),
            "sub_tasks": [],
            "current_index": 0,
            "context": p6_context,
        }
        final_state = await durable_app.ainvoke(initial_state, config=config)
        sub_tasks = final_state.get("sub_tasks", [])
        if event_sink:
            event_sink(
                {
                    "type": "task.review_required",
                    "taskId": task_id,
                    "source": "orchestrator.langgraph",
                    "payload": {"steps": len(sub_tasks), "authContext": "gateway_api"},
                }
            )
        summary = f"LangGraph workflow executed {len(sub_tasks)} checkpointed steps via gateway_api"
        await lifecycle.transition_task(
            task_id,
            "review",
            result_summary=summary,
            verification={
                "authContext": "gateway_api",
                "checkpointThreadId": task_id,
                "memoryCitations": p6_citations,
                "snapshotDigest": p6_snapshot_digest,
            },
            run_id=run_state.run_id,
        )
        if owner_agent_id:
            await lifecycle.transition_agent(
                owner_agent_id, "idle", reason="langgraph_completed", run_id=run_state.run_id, task_id=task_id
            )
        run_state.status = "completed"
        return {
            "taskId": task_id,
            "runId": run_state.run_id,
            "status": "review",
            "authContext": "gateway_api",
            "steps": len(sub_tasks),
        }

    async def cancel_task(self, task_id: str) -> dict[str, Any]:
        monitor = self._active_monitors.get(task_id)
        if monitor is not None:
            monitor.cancelled = True
        run_state = self._active_runs.get(task_id)
        if run_state is not None and run_state.asyncio_task is not None:
            run_state.asyncio_task.cancel()
            try:
                await run_state.asyncio_task
            except asyncio.CancelledError:
                pass
            return {"ok": True, "taskId": task_id, "cancelled": True}

        _, lifecycle = self._ensure_lifecycle()
        t_cur = await lifecycle.get_task(task_id)
        if t_cur["status"] in ("todo", "queued", "doing", "blocked", "review"):
            updated = await lifecycle.transition_task(
                task_id, "cancelled", result_summary="Cancelled by operator"
            )
            return {"ok": True, "taskId": task_id, "status": updated["status"]}
        return {"ok": False, "taskId": task_id, "status": t_cur["status"]}

    async def verify_task(
        self,
        task_id: str,
        *,
        test_command: list[str] | None = None,
        authorize_test_run: bool = False,
        require_tests: bool = False,
        artifacts: list[str] | None = None,
        process_exit_code: int | None = None,
        stop_reason: str | None = None,
    ) -> dict[str, Any]:
        sup, lifecycle = self._ensure_lifecycle()
        task = await lifecycle.get_task(task_id)
        owner_id = task.get("ownerAgentId")
        ws = str(task.get("projectWorkspace") or ".")
        if ws == "." and owner_id:
            ag = await lifecycle.get_agent(str(owner_id))
            if ag and ag.get("workspaceRoot"):
                ws = str(ag["workspaceRoot"])
        canon_ws = str((await sup.canonicalize_workspace(ws))["workspaceRoot"])
        prior_ver: dict[str, Any] = {}
        raw_prior_ver = task.get("verificationJson") or task.get("verification")
        if isinstance(raw_prior_ver, str) and raw_prior_ver.strip():
            try:
                parsed_pv = json.loads(raw_prior_ver)
                if isinstance(parsed_pv, dict):
                    prior_ver = parsed_pv
            except Exception:
                pass
        elif isinstance(raw_prior_ver, dict):
            prior_ver = dict(raw_prior_ver)
        prior_artifacts: list[str] = []
        raw_arts = task.get("artifactsJson") or task.get("artifacts")
        if isinstance(raw_arts, str) and raw_arts.strip():
            try:
                parsed_pa = json.loads(raw_arts)
                if isinstance(parsed_pa, list):
                    prior_artifacts = [str(x) for x in parsed_pa]
            except Exception:
                pass
        elif isinstance(raw_arts, list):
            prior_artifacts = [str(x) for x in raw_arts]

        report = await completion_verifier.verify_task_completion(
            task=task,
            workspace_root=canon_ws,
            process_exit_code=process_exit_code,
            stop_reason=stop_reason if stop_reason is not None else prior_ver.get("stopReason"),
            artifacts=artifacts if artifacts is not None else prior_artifacts,
            test_command=test_command,
            authorize_test_run=authorize_test_run,
            require_tests=require_tests,
            agent_output_excerpt=prior_ver.get("agentOutputExcerpt"),
            execution_stage="verifying",
        )
        cur_status = str(task.get("status") or "")
        next_status = report.recommended_status
        merged_report = {**prior_ver, **report.to_dict(), "executionStage": next_status}
        merged_artifacts = list(dict.fromkeys([*(report.changed_files or []), *(report.verified_artifacts or [])]))
        updated = task
        if cur_status != next_status and next_status in ("done", "failed", "review"):
            try:
                updated = await lifecycle.transition_task(
                    task_id,
                    next_status,  # type: ignore[arg-type]
                    result_summary="; ".join(report.reasons),
                    artifacts=merged_artifacts,
                    verification=merged_report,
                )
            except LifecycleTransitionError:
                pass
        elif next_status == cur_status and hasattr(sup, "db_transition_task"):
            try:
                updated = await sup.db_transition_task(
                    task_id,
                    cur_status,
                    result_summary=str(task.get("resultSummary") or "; ".join(report.reasons)),
                    artifacts_json=json.dumps(merged_artifacts),
                    verification_json=json.dumps(merged_report),
                    now_iso=utc_now_iso(),
                )
            except Exception:
                pass
        if hasattr(sup, "db_stage_memory_candidate") and str(updated.get("status")) == "done":
            try:
                p6 = self.ensure_phase6_services(canon_ws)
                await p6["reflection"].reflect_on_completed_run(
                    task_id=task_id,
                    run_id=str(updated.get("latestRunId") or task_id),
                    agent_id=str(owner_id or "orchestrator"),
                    project_workspace=canon_ws,
                    task_status="done",
                    verified=bool(report.passed),
                    resolved_after_failures=False,
                    result_summary="; ".join(report.reasons),
                )
            except Exception:
                pass
        return {"task": updated, "verification": report.to_dict()}

    async def shutdown(self) -> None:
        if "registry" in self._phase6_cache:
            try:
                await self._phase6_cache["registry"].shutdown_all()
            except Exception:
                pass
        for tid in list(self._active_runs.keys()):
            try:
                await self.cancel_task(tid)
            except Exception:
                pass
        if self._checkpointer is not None:
            self._checkpointer.close()
            self._checkpointer = None


orchestrator = AsyncOrchestrator()
