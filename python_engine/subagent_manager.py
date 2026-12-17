"""Centralized Phase 7 Subagent Identity, Activation Lifecycle & Provider Contraction."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
from typing import Any, Callable, Protocol
import uuid

from capability_registry import AgentCapabilityProfile, CapabilityRegistry, RunCapabilitySnapshot
from context_assembler import ContextAssembler
from gateway_types import GatewayCompletionRequest, GatewayProviderConfig, redact_secrets
from supervisor_client import SupervisorClientProtocol, SupervisorRpcError

logger = logging.getLogger("atelier.subagent_manager")

DEFAULT_CEO_AGENT_ID = "agent-ceo-root"
DEFAULT_MAX_SPAWN_DEPTH = 1
MAX_CONFIGURED_SPAWN_DEPTH = 2
DEFAULT_MAX_CONCURRENT_CHILDREN = 2
DEFAULT_CHILD_TIMEOUT_S = 180.0
DEFAULT_STARTUP_TIMEOUT_S = 30.0
DEFAULT_HEARTBEAT_INTERVAL_S = 5.0
MAX_RESULT_SUMMARY_CHARS = 4_000

TERMINAL_ACTIVATION_STATUSES = frozenset(
    {"completed", "failed", "cancelled", "interrupted", "timed_out"}
)

ACTIVE_ACTIVATION_STATUSES = frozenset(
    {"queued", "starting", "running", "waiting_for_input", "waiting_for_approval", "blocked", "completing"}
)

APPROVAL_STRICTNESS_RANK: dict[str, int] = {
    "read_only": 0,
    "workspace_approve_writes": 1,
    "supervised_auto_edits": 2,
}

REQUIRED_RESULT_FIELDS = (
    "status",
    "summary",
    "artifacts",
    "files_changed",
    "tests",
    "evidence",
    "blockers",
    "risk_notes",
    "usage",
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


def _strictest_approval(a: str | None, b: str | None) -> str:
    ra = APPROVAL_STRICTNESS_RANK.get((a or "").strip(), 1)
    rb = APPROVAL_STRICTNESS_RANK.get((b or "").strip(), 1)
    target = min(ra, rb)
    for k, v in APPROVAL_STRICTNESS_RANK.items():
        if v == target:
            return k
    return "read_only"


def _intersect_lists(parent_items: list[str], child_items: list[str]) -> list[str]:
    if "*" in parent_items:
        return list(dict.fromkeys(child_items))
    if "*" in child_items:
        return list(dict.fromkeys(parent_items))
    parent_set = set(parent_items)
    return [x for x in dict.fromkeys(child_items) if x in parent_set]


def intersect_capability_profiles(
    parent: AgentCapabilityProfile,
    child: AgentCapabilityProfile,
    *,
    child_agent_id: str,
) -> AgentCapabilityProfile:
    """Narrow child permissions to parent ∩ child; never widens capabilities."""
    denied = list(dict.fromkeys([*parent.denied_capabilities, *child.denied_capabilities]))
    denied_set = set(denied)

    allowed_caps = [c for c in _intersect_lists(parent.allowed_capabilities, child.allowed_capabilities) if c not in denied_set]
    allowed_mcp_servers = _intersect_lists(parent.allowed_mcp_servers, child.allowed_mcp_servers)
    allowed_mcp_tools = [t for t in _intersect_lists(parent.allowed_mcp_tools, child.allowed_mcp_tools) if t not in denied_set]
    allowed_skills = _intersect_lists(parent.allowed_skills, child.allowed_skills)

    # Children NEVER inherit parent's private memory; only shared/project scopes in parent ∩ child
    # plus the child's own isolated `agent_private` scope if both profiles permit private memory.
    shared_candidate = [
        s
        for s in ("project", "shared", "team")
        if s in parent.allowed_memory_scopes and s in child.allowed_memory_scopes
    ]
    if "agent_private" in child.allowed_memory_scopes and not shared_candidate:
        shared_candidate.append("agent_private")
    elif "agent_private" in child.allowed_memory_scopes:
        shared_candidate.append("agent_private")

    if parent.allowed_workspace_roots and child.allowed_workspace_roots:
        parent_norm = {os.path.normpath(r).rstrip("/\\").lower(): r for r in parent.allowed_workspace_roots}
        allowed_roots = [
            r
            for r in child.allowed_workspace_roots
            if os.path.normpath(r).rstrip("/\\").lower() in parent_norm
        ]
        if not allowed_roots:
            allowed_roots = list(parent.allowed_workspace_roots)
    elif parent.allowed_workspace_roots:
        allowed_roots = list(parent.allowed_workspace_roots)
    else:
        allowed_roots = list(child.allowed_workspace_roots)

    return AgentCapabilityProfile(
        agent_id=child_agent_id,
        allowed_capabilities=allowed_caps,
        denied_capabilities=denied,
        allowed_mcp_servers=allowed_mcp_servers,
        allowed_mcp_tools=allowed_mcp_tools,
        allowed_skills=allowed_skills,
        allowed_memory_scopes=shared_candidate or ["project"],
        allowed_workspace_roots=allowed_roots,
        default_approval_level=_strictest_approval(parent.default_approval_level, child.default_approval_level),
    )


def normalize_structured_result(
    raw: dict[str, Any] | str,
    *,
    default_status: str = "completed",
    usage: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Validate and coerce worker output into canonical Phase 7 result contract."""
    errors: list[str] = []
    parsed: dict[str, Any] | None = None
    if isinstance(raw, dict):
        parsed = dict(raw)
    elif isinstance(raw, str):
        text = raw.strip()
        # Extract JSON block if fenced
        if "```" in text:
            for chunk in text.split("```"):
                c = chunk.strip()
                if c.startswith("json"):
                    c = c[4:].strip()
                if c.startswith("{") and c.endswith("}"):
                    try:
                        obj = json.loads(c)
                        if isinstance(obj, dict):
                            parsed = obj
                            break
                    except Exception:
                        pass
        if parsed is None and text.startswith("{"):
            try:
                obj = json.loads(text)
                if isinstance(obj, dict):
                    parsed = obj
            except Exception as exc:
                errors.append(f"Invalid JSON output: {exc}")
        if parsed is None:
            errors.append("Worker output is not structured JSON matching result schema")
            parsed = {
                "status": default_status,
                "summary": text[:MAX_RESULT_SUMMARY_CHARS],
                "artifacts": [],
                "files_changed": [],
                "tests": [],
                "evidence": [],
                "blockers": [],
                "risk_notes": ["Unstructured worker text response"],
                "usage": usage or {},
            }

    for k in REQUIRED_RESULT_FIELDS:
        if k not in parsed:
            errors.append(f"Missing required result field '{k}'")

    status = str(parsed.get("status") or default_status).strip().lower()
    if status not in ("completed", "failed", "partial", "blocked", "cancelled", "timed_out"):
        errors.append(f"Unsupported result status '{status}'")
        status = default_status

    summary = str(parsed.get("summary") or "").strip()[:MAX_RESULT_SUMMARY_CHARS]
    if not summary:
        errors.append("Result 'summary' must not be empty")

    def _as_list(key: str) -> list[Any]:
        val = parsed.get(key)
        if val is None:
            return []
        if isinstance(val, list):
            return val
        return [val]

    merged_usage = dict(parsed.get("usage") or {}) if isinstance(parsed.get("usage"), dict) else {}
    if usage:
        for uk, uv in usage.items():
            if uk not in merged_usage or merged_usage[uk] is None:
                merged_usage[uk] = uv

    normalized = {
        "status": status,
        "summary": summary,
        "artifacts": _as_list("artifacts"),
        "files_changed": _as_list("files_changed"),
        "tests": _as_list("tests"),
        "evidence": _as_list("evidence"),
        "blockers": _as_list("blockers"),
        "risk_notes": _as_list("risk_notes"),
        "usage": merged_usage,
    }
    return normalized, errors


@dataclass
class SubagentExecutionRequest:
    activation_id: str
    child_agent_id: str
    parent_agent_id: str
    root_agent_id: str
    team_id: str
    depth: int
    role_profile: dict[str, Any]
    provider_adapter: str
    provider_id: str | None
    model: str | None
    task_id: str | None
    run_id: str
    workspace_root: str
    effective_workspace: str
    write_scope: list[str]
    objective: str
    instructions: str
    reference_context: str
    snapshot: RunCapabilitySnapshot | None
    budget_tokens: int = 24_000
    max_iterations: int = 8
    max_tool_calls: int = 16
    timeout_s: float = DEFAULT_CHILD_TIMEOUT_S
    require_structured_output: bool = True
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class SubagentExecutionOutcome:
    status: str  # completed | failed | cancelled | interrupted | timed_out
    summary: str
    structured_result: dict[str, Any]
    schema_errors: list[str] = field(default_factory=list)
    session_id: str | None = None
    run_id: str | None = None
    exit_reason: str | None = None
    usage: dict[str, Any] = field(default_factory=dict)
    raw_output: str = ""
    artifacts: list[str] = field(default_factory=list)
    files_changed: list[str] = field(default_factory=list)
    evidence: list[Any] = field(default_factory=list)
    tests: list[Any] = field(default_factory=list)


class SubagentProvider(Protocol):
    provider_adapter: str

    async def execute(self, request: SubagentExecutionRequest) -> SubagentExecutionOutcome: ...
    async def cancel(self, activation_id: str, session_id: str | None) -> None: ...
    async def send_input(self, activation_id: str, session_id: str | None, content: str) -> None: ...


class GatewayLlmSubagentProvider:
    """Bounded worker execution through AtelierOS ProviderGatewayService."""

    provider_adapter = "gateway_api"

    def __init__(
        self,
        *,
        gateway_service: Any | None = None,
        completion_fn: Callable[[GatewayCompletionRequest], Any] | None = None,
        pipeline: Any | None = None,
        default_provider_id: str | None = None,
        default_model: str | None = None,
    ) -> None:
        self._gateway = gateway_service
        self._completion_fn = completion_fn
        self._pipeline = pipeline
        self._default_provider_id = default_provider_id
        self._default_model = default_model

    async def execute(self, request: SubagentExecutionRequest) -> SubagentExecutionOutcome:
        provider_id = (
            request.provider_id
            or request.role_profile.get("providerId")
            or self._default_provider_id
            or ""
        ).strip()
        model = (request.model or self._default_model or "").strip() or None

        if not provider_id and self._gateway is not None:
            providers = self._gateway.registry.list_providers()
            enabled = next((p for p in providers if p.enabled), None)
            if enabled is not None:
                provider_id = enabled.id
                if model is None:
                    model = enabled.default_model

        if not provider_id and self._completion_fn is None:
            return SubagentExecutionOutcome(
                status="failed",
                summary="No Gateway provider configured or enabled for child worker",
                structured_result={
                    "status": "failed",
                    "summary": "No Gateway provider configured or enabled for child worker",
                    "artifacts": [],
                    "files_changed": [],
                    "tests": [],
                    "evidence": [],
                    "blockers": ["missing_gateway_provider"],
                    "risk_notes": [],
                    "usage": {},
                },
                exit_reason="missing_provider",
            )

        schema_instruction = (
            "Return strictly ONE valid JSON object matching this exact schema and nothing else:\n"
            '{"status":"completed|failed|partial|blocked","summary":"concise factual summary",'
            '"artifacts":[],"files_changed":[],"tests":[{"command":"...","exit_code":0,"passed":true}],'
            '"evidence":["concrete file path, symbol, command output, or observation"],'
            '"blockers":[],"risk_notes":[],"usage":{}}'
        )
        system_prompt = "\n\n".join(
            part
            for part in (
                "You are a bounded AtelierOS specialist subagent. Execute ONLY your assigned task using provided context. "
                "Do not fabricate tool outputs, file edits, tests, or token usage.",
                f"Role: {request.role_profile.get('displayRole') or request.role_profile.get('name') or 'Specialist'}",
                f"Role Instructions:\n{request.instructions}" if request.instructions else "",
                f"Effective Workspace: {request.effective_workspace}",
                f"Write Scope: {json.dumps(request.write_scope)}" if request.write_scope else "Write Scope: READ-ONLY (do not modify files)",
                schema_instruction if request.require_structured_output else "",
            )
            if part
        )

        user_prompt_parts = [f"## Task Objective\n{request.objective}"]
        if request.reference_context:
            user_prompt_parts.append(request.reference_context)
        user_prompt = "\n\n".join(user_prompt_parts)

        req_obj = GatewayCompletionRequest(
            provider_id=provider_id or "default",
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            max_tokens=min(4096, max(256, int(request.budget_tokens // 2))),
            temperature=0.2,
            requires_structured_output=False,
            correlation_id=request.activation_id,
            timeout_s=min(max(request.timeout_s, 5.0), 180.0),
        )

        from tool_loop import run_bounded_tool_loop

        complete_callable = self._completion_fn if self._completion_fn is not None else self._gateway.complete

        try:
            loop_out = await run_bounded_tool_loop(
                complete_fn=complete_callable,
                base_request=req_obj,
                snapshot=request.snapshot,
                pipeline=self._pipeline,
                session_id=request.activation_id,
                max_iterations=request.max_iterations,
                max_tool_calls=request.max_tool_calls,
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            err_msg = redact_secrets(str(exc))
            return SubagentExecutionOutcome(
                status="failed",
                summary=f"Gateway worker failed: {err_msg}",
                structured_result={
                    "status": "failed",
                    "summary": err_msg[:MAX_RESULT_SUMMARY_CHARS],
                    "artifacts": [],
                    "files_changed": [],
                    "tests": [],
                    "evidence": [],
                    "blockers": [err_msg[:300]],
                    "risk_notes": [],
                    "usage": {},
                },
                exit_reason="provider_error",
            )

        content = loop_out.content
        usage_dict = {
            **loop_out.usage,
            "providerId": provider_id or "gateway",
            "model": loop_out.usage.get("model") or model,
        }

        structured, schema_errors = normalize_structured_result(content, usage=usage_dict)
        if loop_out.tool_trace:
            structured["tool_trace"] = list(loop_out.tool_trace)
        outcome_status = "completed" if structured["status"] in ("completed", "partial") else "failed"
        return SubagentExecutionOutcome(
            status=outcome_status,
            summary=structured["summary"],
            structured_result=structured,
            schema_errors=schema_errors,
            run_id=request.run_id,
            exit_reason=structured["status"],
            usage=usage_dict,
            raw_output=content,
            artifacts=[str(a) for a in structured["artifacts"]],
            files_changed=[str(f) for f in structured["files_changed"]],
            evidence=list(structured["evidence"]),
            tests=list(structured["tests"]),
        )

    async def cancel(self, activation_id: str, session_id: str | None) -> None:
        return None

    async def send_input(self, activation_id: str, session_id: str | None, content: str) -> None:
        return None


class ManagedCliSubagentProvider:
    """Executes managed child tasks via Rust-supervised CLI runtime adapters (Mode B)."""

    def __init__(self, adapter_id: str, runtime_manager: Any) -> None:
        self.provider_adapter = adapter_id
        self._runtime = runtime_manager

    async def execute(self, request: SubagentExecutionRequest) -> SubagentExecutionOutcome:
        from runtime_service import PromptRuntimeSessionRequest, StartRuntimeSessionRequest

        start_req = StartRuntimeSessionRequest(
            agent_id=request.child_agent_id,
            agent_name=str(request.metadata.get("displayName") or request.child_agent_id),
            adapter_id=self.provider_adapter,
            workspace_root=request.effective_workspace,
            task_id=request.task_id,
            transport_mode="stdio_structured",
            model=request.model,
            pure_mode=True,
        )
        started = await self._runtime.start_session(start_req)
        session_id = str(started["sessionId"])

        prompt_text = (
            f"Instructions:\n{request.instructions}\n\n"
            f"Objective:\n{request.objective}\n\n"
            f"{request.reference_context}\n\n"
            "Respond with a single JSON object containing keys: "
            "status, summary, artifacts, files_changed, tests, evidence, blockers, risk_notes, usage."
        )
        prompt_res = await self._runtime.send_prompt(
            session_id,
            PromptRuntimeSessionRequest(prompt=prompt_text, wait=True),
        )
        events_page = await self._runtime.poll_events(session_id, after_cursor=0)
        raw_text_chunks: list[str] = []
        for ev in events_page.get("events", []):
            payload = ev.get("payload") or {}
            if ev.get("type") in ("model.completed", "agent.message", "terminal.output") and isinstance(payload, dict):
                txt = payload.get("text") or payload.get("content") or payload.get("summary")
                if txt:
                    raw_text_chunks.append(str(txt))
        if isinstance(prompt_res.get("summary"), str):
            raw_text_chunks.append(prompt_res["summary"])
        combined = "\n".join(raw_text_chunks).strip() or f"CLI adapter {self.provider_adapter} completed run {session_id}"
        usage_raw = prompt_res.get("usage") if isinstance(prompt_res.get("usage"), dict) else {}
        structured, schema_errors = normalize_structured_result(combined, usage=usage_raw)
        stop_reason = prompt_res.get("stopReason")
        ok = stop_reason in (None, "end_turn", "completed", "max_tokens")
        return SubagentExecutionOutcome(
            status="completed" if ok and structured["status"] != "failed" else "failed",
            summary=structured["summary"],
            structured_result=structured,
            schema_errors=schema_errors,
            session_id=session_id,
            run_id=str(started.get("runId") or request.run_id),
            exit_reason=str(stop_reason or structured["status"]),
            usage=usage_raw,
            raw_output=combined,
            artifacts=[str(a) for a in structured["artifacts"]],
            files_changed=[str(f) for f in structured["files_changed"]],
            evidence=list(structured["evidence"]),
            tests=list(structured["tests"]),
        )

    async def cancel(self, activation_id: str, session_id: str | None) -> None:
        if session_id:
            try:
                await self._runtime.stop_session(session_id)
            except Exception:
                pass

    async def send_input(self, activation_id: str, session_id: str | None, content: str) -> None:
        from runtime_service import PromptRuntimeSessionRequest

        if session_id:
            await self._runtime.send_prompt(
                session_id,
                PromptRuntimeSessionRequest(prompt=content, wait=False),
            )


@dataclass
class _ManagedActivationHandle:
    activation_id: str
    child_agent_id: str
    parent_agent_id: str
    root_agent_id: str
    task_id: str | None
    provider_adapter: str
    session_id: str | None = None
    asyncio_task: asyncio.Task[SubagentExecutionOutcome] | None = None
    done_event: asyncio.Event = field(default_factory=asyncio.Event)
    outcome: SubagentExecutionOutcome | None = None


class SubagentManager:
    """Central registry and lifecycle owner for AtelierOS managed subagents (Mode B)."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        capability_registry: CapabilityRegistry | None = None,
        context_assembler: ContextAssembler | None = None,
        max_concurrent_children: int = DEFAULT_MAX_CONCURRENT_CHILDREN,
        default_max_depth: int = DEFAULT_MAX_SPAWN_DEPTH,
    ) -> None:
        self._sup = supervisor
        self._registry = capability_registry
        self._assembler = context_assembler or ContextAssembler()
        self._providers: dict[str, SubagentProvider] = {}
        self._handles: dict[str, _ManagedActivationHandle] = {}
        self._max_concurrent = max(1, min(8, int(max_concurrent_children)))
        self._semaphore = asyncio.Semaphore(self._max_concurrent)
        self._default_max_depth = max(0, min(MAX_CONFIGURED_SPAWN_DEPTH, int(default_max_depth)))
        self._delegation_enabled = True

    def register_provider(self, provider: SubagentProvider) -> None:
        self._providers[provider.provider_adapter] = provider

    def set_delegation_enabled(self, enabled: bool) -> None:
        self._delegation_enabled = bool(enabled)

    def is_delegation_enabled(self) -> bool:
        return self._delegation_enabled

    def active_worker_count(self) -> int:
        return sum(1 for h in self._handles.values() if not h.done_event.is_set())

    async def ensure_ceo(
        self,
        *,
        workspace_root: str,
        preferred_id: str = DEFAULT_CEO_AGENT_ID,
        display_name: str = "Atelier CEO",
        runtime_adapter: str = "gateway_api",
        provider_id: str | None = None,
        model_preference: str | None = None,
    ) -> dict[str, Any]:
        canon = await self._sup.canonicalize_workspace(workspace_root)
        canon_ws = str(canon["workspaceRoot"])
        await self._sup.db_seed_role_profiles()
        return await self._sup.db_ensure_root_ceo(
            {
                "preferredId": preferred_id,
                "displayName": display_name,
                "runtimeAdapter": runtime_adapter,
                "providerId": provider_id,
                "modelPreference": model_preference,
                "workspaceRoot": canon_ws,
            }
        )

    async def _emit_activation_event(
        self,
        *,
        event_type: str,
        agent_id: str,
        activation_id: str,
        task_id: str | None = None,
        run_id: str | None = None,
        session_id: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "eventId": _new_id("evt-act"),
                    "schemaVersion": 1,
                    "correlationId": activation_id,
                    "agentId": agent_id,
                    "runId": run_id,
                    "sessionId": session_id,
                    "taskId": task_id,
                    "eventType": event_type,
                    "source": "subagent_manager",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(payload or {}, ensure_ascii=False),
                    "redacted": False,
                }
            )
        except Exception:
            pass

    async def _build_child_snapshot_and_context(
        self,
        *,
        parent_agent_id: str,
        child_agent_id: str,
        role_profile: dict[str, Any],
        workspace_root: str,
        task_id: str | None,
        run_id: str,
        objective: str,
        instructions: str,
        provider_adapter: str,
        write_scope: list[str],
        shared_context_notes: list[str] | None = None,
    ) -> tuple[RunCapabilitySnapshot | None, str, str | None]:
        """Construct strictly intersected child capability snapshot & fresh isolated context."""
        role_caps_raw: dict[str, Any] = {}
        try:
            role_caps_raw = json.loads(str(role_profile.get("workspacePolicyJson") or "{}"))
        except Exception:
            role_caps_raw = {}
        role_cap_prof_raw: dict[str, Any] = {}
        try:
            role_cap_prof_raw = json.loads(str(role_profile.get("capabilityProfileJson") or "{}"))
        except Exception:
            role_cap_prof_raw = {}
        allowed_scopes = ["project", "shared"]
        try:
            loaded_scopes = json.loads(str(role_profile.get("allowedMemoryScopesJson") or "[]"))
            if isinstance(loaded_scopes, list) and loaded_scopes:
                allowed_scopes = [str(s) for s in loaded_scopes]
        except Exception:
            pass
        allowed_skills: list[str] = []
        try:
            loaded_skills = json.loads(str(role_profile.get("allowedSkillsJson") or "[]"))
            if isinstance(loaded_skills, list):
                allowed_skills = [str(s) for s in loaded_skills]
        except Exception:
            pass

        child_caps = list(
            dict.fromkeys(
                [
                    *[str(x) for x in role_caps_raw.get("allowedCapabilities", [])],
                    *[str(x) for x in role_cap_prof_raw.get("allowedCapabilities", [])],
                ]
            )
        )
        allowed_mcp_srvs = list(
            dict.fromkeys(
                [
                    *[str(x) for x in role_caps_raw.get("allowedMcpServers", [])],
                    *[str(x) for x in role_cap_prof_raw.get("allowedMcpServers", [])],
                ]
            )
        )
        allowed_mcp_tools = list(
            dict.fromkeys(
                [
                    *[str(x) for x in role_caps_raw.get("allowedMcpTools", [])],
                    *[str(x) for x in role_cap_prof_raw.get("allowedMcpTools", [])],
                ]
            )
        )
        child_profile = AgentCapabilityProfile(
            agent_id=child_agent_id,
            allowed_capabilities=child_caps,
            denied_capabilities=[str(x) for x in role_cap_prof_raw.get("deniedCapabilities", [])],
            allowed_mcp_servers=allowed_mcp_srvs,
            allowed_mcp_tools=allowed_mcp_tools,
            allowed_skills=allowed_skills,
            allowed_memory_scopes=allowed_scopes,
            allowed_workspace_roots=[workspace_root],
            default_approval_level=str(role_profile.get("approvalPolicy") or "workspace_approve_writes"),
        )

        snapshot: RunCapabilitySnapshot | None = None
        if self._registry is not None:
            try:
                await self._registry.refresh_capabilities(persist=False)
            except Exception:
                pass
            persisted_child_raw = await self._sup.db_get_agent_capability_profile(child_agent_id)
            if persisted_child_raw is not None:
                persisted_child = AgentCapabilityProfile.from_db_record(persisted_child_raw)
                if child_profile.allowed_capabilities and persisted_child.allowed_capabilities:
                    child_profile = intersect_capability_profiles(
                        persisted_child, child_profile, child_agent_id=child_agent_id
                    )
                elif not child_profile.allowed_capabilities:
                    child_profile = persisted_child
                else:
                    merged_denied = list(
                        dict.fromkeys([*child_profile.denied_capabilities, *persisted_child.denied_capabilities])
                    )
                    child_profile = AgentCapabilityProfile(
                        agent_id=child_agent_id,
                        allowed_capabilities=child_profile.allowed_capabilities,
                        denied_capabilities=merged_denied,
                        allowed_mcp_servers=child_profile.allowed_mcp_servers,
                        allowed_mcp_tools=child_profile.allowed_mcp_tools,
                        allowed_skills=child_profile.allowed_skills,
                        allowed_memory_scopes=child_profile.allowed_memory_scopes,
                        allowed_workspace_roots=child_profile.allowed_workspace_roots,
                        default_approval_level=child_profile.default_approval_level,
                    )
            parent_profile = await self._registry.load_agent_profile(parent_agent_id)
            effective_profile = intersect_capability_profiles(
                parent_profile, child_profile, child_agent_id=child_agent_id
            )
            snapshot = await self._registry.build_run_snapshot(
                agent_id=child_agent_id,
                run_id=run_id,
                workspace_root=workspace_root,
                task_id=task_id,
                profile_override=effective_profile,
                persist=True,
            )
        else:
            effective_profile = child_profile

        assembled = await self._assembler.assemble(
            mode="gateway_api" if provider_adapter == "gateway_api" else "acp",
            agent_id=child_agent_id,
            project_workspace=workspace_root,
            task_prompt=objective,
            profile=effective_profile,
            snapshot=snapshot,
        )
        sections = []
        if instructions:
            sections.append(f"## Assigned Role Guidance\n{instructions}")
        if shared_context_notes:
            sections.append(
                "## Explicitly Shared Project Context\n" + "\n".join(f"- {n}" for n in shared_context_notes)
            )
        if write_scope:
            sections.append(f"## Authorized Write Scope\n{json.dumps(write_scope)}")
        if assembled.reference_context:
            sections.append(assembled.reference_context)
        return (
            snapshot,
            "\n\n".join(sections).strip(),
            snapshot.snapshot_digest if snapshot else None,
        )

    async def start_activation(
        self,
        *,
        parent_agent_id: str,
        objective: str,
        workspace_root: str,
        role_profile_id: str = "researcher",
        child_agent_id: str | None = None,
        child_display_name: str | None = None,
        provider_adapter: str | None = None,
        provider_id: str | None = None,
        model: str | None = None,
        task_id: str | None = None,
        parent_activation_id: str | None = None,
        idempotency_key: str | None = None,
        effective_workspace: str | None = None,
        write_scope: list[str] | None = None,
        shared_context_notes: list[str] | None = None,
        budget_tokens: int | None = None,
        timeout_s: float = DEFAULT_CHILD_TIMEOUT_S,
        wait: bool = False,
    ) -> dict[str, Any]:
        """Register child identity + activation durably, execute with fresh context & return handle/outcome."""
        if not self._delegation_enabled:
            raise RuntimeError("Forbidden: Global delegation kill switch is active")

        parent = await self._sup.db_get_agent_hierarchy(parent_agent_id)
        if parent is None:
            raise RuntimeError(f"Parent agent '{parent_agent_id}' not found")

        policy = {}
        try:
            policy = json.loads(str(parent.get("delegationPolicyJson") or "{}"))
        except Exception:
            policy = {}
        max_depth = int(policy.get("maxSpawnDepth", self._default_max_depth))
        if int(parent.get("depth", 0)) >= min(MAX_CONFIGURED_SPAWN_DEPTH, max(0, max_depth)):
            raise RuntimeError(
                f"Forbidden: Delegation depth limit (maxSpawnDepth={max_depth}) reached at '{parent_agent_id}'"
            )
        if policy.get("enabled") is False:
            raise RuntimeError(f"Forbidden: Delegation disabled for parent '{parent_agent_id}'")

        await self._sup.db_seed_role_profiles()
        profile = await self._sup.db_get_role_profile(role_profile_id)
        if profile is None or not profile.get("enabled", True):
            raise RuntimeError(f"Unknown or disabled role profile '{role_profile_id}'")

        adapter = (provider_adapter or str(profile.get("defaultAdapter") or "gateway_api")).strip()
        if adapter not in self._providers:
            raise RuntimeError(f"No SubagentProvider registered for adapter '{adapter}'")

        canon = await self._sup.canonicalize_workspace(workspace_root)
        canon_ws = str(canon["workspaceRoot"])
        eff_ws = effective_workspace or canon_ws
        if effective_workspace:
            eff_ws = str((await self._sup.canonicalize_workspace(effective_workspace))["workspaceRoot"])

        cid = child_agent_id or _new_id(f"sub-{role_profile_id[:10]}")
        display_name = child_display_name or f"{profile.get('displayRole', role_profile_id)} ({cid[-4:]})"
        root_agent_id = str(parent.get("rootAgentId") or parent_agent_id)
        depth = int(parent.get("depth", 0)) + 1
        now_iso = utc_now_iso()
        run_id = _new_id("run-sub")

        budget_cfg = {}
        try:
            budget_cfg = json.loads(str(profile.get("budgetProfileJson") or "{}"))
        except Exception:
            budget_cfg = {}
        eff_budget_tokens = int(budget_tokens or budget_cfg.get("maxTokens") or 24_000)

        # Persist durable child agent record before activation
        await self._sup.db_upsert_agent(
            {
                "id": cid,
                "displayName": display_name,
                "role": str(profile.get("displayRole") or role_profile_id).lower().replace(" ", "_"),
                "goal": objective[:400],
                "department": "Subagents",
                "runtimeAdapter": adapter,
                "providerId": provider_id or profile.get("providerId"),
                "modelPreference": model,
                "workspaceRoot": canon_ws,
                "isolationMode": "host_supervised",
                "state": "starting",
                "parentAgentId": parent_agent_id,
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
        )
        await self._sup.db_set_agent_hierarchy(
            {
                "agentId": cid,
                "isRoot": False,
                "parentAgentId": parent_agent_id,
                "rootAgentId": root_agent_id,
                "depth": depth,
                "roleProfileId": role_profile_id,
                "delegationPolicyJson": json.dumps(
                    {"enabled": depth < min(MAX_CONFIGURED_SPAWN_DEPTH, max_depth), "maxSpawnDepth": max_depth}
                ),
                "usageBudgetJson": json.dumps({"maxTokens": eff_budget_tokens}),
            }
        )

        scope_list = list(write_scope or [])
        instructions = str(profile.get("instructions") or "").strip()
        snapshot, ref_context, snap_digest = await self._build_child_snapshot_and_context(
            parent_agent_id=parent_agent_id,
            child_agent_id=cid,
            role_profile=profile,
            workspace_root=eff_ws,
            task_id=task_id,
            run_id=run_id,
            objective=objective,
            instructions=instructions,
            provider_adapter=adapter,
            write_scope=scope_list,
            shared_context_notes=shared_context_notes,
        )

        act_id = _new_id("act")
        created_resp = await self._sup.db_create_subagent_activation(
            {
                "activationId": act_id,
                "idempotencyKey": idempotency_key,
                "childAgentId": cid,
                "parentAgentId": parent_agent_id,
                "rootAgentId": root_agent_id,
                "parentActivationId": parent_activation_id,
                "teamId": root_agent_id,
                "roleProfileId": role_profile_id,
                "providerAdapter": adapter,
                "modelResolved": model,
                "taskId": task_id,
                "runId": run_id,
                "workspaceRoot": canon_ws,
                "worktreePath": eff_ws if eff_ws != canon_ws else None,
                "writeScopeJson": json.dumps(scope_list),
                "capabilitySnapshotDigest": snap_digest,
                "initialStatus": "queued",
            }
        )
        act_rec = dict(created_resp.get("activation") or {})
        resolved_act_id = str(act_rec.get("activationId") or act_id)
        deduplicated = bool(created_resp.get("deduplicated"))

        if deduplicated:
            existing_handle = self._handles.get(resolved_act_id)
            if wait and existing_handle is not None:
                await self.wait_for_child(resolved_act_id, timeout_s=timeout_s)
            return {
                "activation": act_rec,
                "deduplicated": True,
                "outcome": existing_handle.outcome if existing_handle else None,
            }

        await self._emit_activation_event(
            event_type="agent.activation.created",
            agent_id=cid,
            activation_id=resolved_act_id,
            task_id=task_id,
            run_id=run_id,
            payload={"parentAgentId": parent_agent_id, "depth": depth, "adapter": adapter},
        )

        handle = _ManagedActivationHandle(
            activation_id=resolved_act_id,
            child_agent_id=cid,
            parent_agent_id=parent_agent_id,
            root_agent_id=root_agent_id,
            task_id=task_id,
            provider_adapter=adapter,
        )
        self._handles[resolved_act_id] = handle

        exec_req = SubagentExecutionRequest(
            activation_id=resolved_act_id,
            child_agent_id=cid,
            parent_agent_id=parent_agent_id,
            root_agent_id=root_agent_id,
            team_id=root_agent_id,
            depth=depth,
            role_profile=profile,
            provider_adapter=adapter,
            provider_id=provider_id,
            model=model,
            task_id=task_id,
            run_id=run_id,
            workspace_root=canon_ws,
            effective_workspace=eff_ws,
            write_scope=scope_list,
            objective=objective,
            instructions=instructions,
            reference_context=ref_context,
            snapshot=snapshot,
            budget_tokens=eff_budget_tokens,
            timeout_s=timeout_s,
            metadata={"displayName": display_name},
        )
        handle.asyncio_task = asyncio.create_task(
            self._run_activation_lifecycle(handle, exec_req),
            name=f"subagent-{resolved_act_id}",
        )

        if wait:
            outcome = await self.wait_for_child(resolved_act_id, timeout_s=timeout_s + 5.0)
            latest = await self._sup.db_get_subagent_activation(resolved_act_id) or act_rec
            return {"activation": latest, "deduplicated": False, "outcome": outcome}

        return {"activation": act_rec, "deduplicated": False, "outcome": None}

    async def _run_activation_lifecycle(
        self,
        handle: _ManagedActivationHandle,
        req: SubagentExecutionRequest,
    ) -> SubagentExecutionOutcome:
        aid = handle.activation_id
        provider = self._providers[req.provider_adapter]
        hb_task: asyncio.Task[None] | None = None

        async def _heartbeat_loop() -> None:
            while True:
                await asyncio.sleep(DEFAULT_HEARTBEAT_INTERVAL_S)
                try:
                    await self._sup.db_heartbeat_subagent_activation(aid)
                except Exception:
                    pass

        try:
            async with self._semaphore:
                await self._sup.db_transition_subagent_activation(
                    {"activationId": aid, "nextStatus": "starting", "runId": req.run_id}
                )
                await self._sup.db_transition_subagent_activation(
                    {"activationId": aid, "nextStatus": "running", "runId": req.run_id}
                )
                await self._emit_activation_event(
                    event_type="agent.activation.started",
                    agent_id=req.child_agent_id,
                    activation_id=aid,
                    task_id=req.task_id,
                    run_id=req.run_id,
                    payload={"adapter": req.provider_adapter, "model": req.model},
                )
                hb_task = asyncio.create_task(_heartbeat_loop(), name=f"hb-{aid}")
                outcome = await asyncio.wait_for(provider.execute(req), timeout=req.timeout_s)
                handle.session_id = outcome.session_id

                # Budget check on tokens if genuinely reported
                tot_tokens = outcome.usage.get("totalTokens")
                if isinstance(tot_tokens, (int, float)) and tot_tokens > req.budget_tokens:
                    outcome.structured_result.setdefault("risk_notes", []).append(
                        f"Child consumed {int(tot_tokens)} tokens, exceeding budget cap {req.budget_tokens}"
                    )

                final_status = "completed" if outcome.status == "completed" else "failed"
                await self._sup.db_transition_subagent_activation(
                    {
                        "activationId": aid,
                        "nextStatus": final_status,
                        "exitReason": outcome.exit_reason or final_status,
                        "resultJson": json.dumps(outcome.structured_result, ensure_ascii=False),
                        "usageJson": json.dumps(outcome.usage, ensure_ascii=False),
                        "sessionId": outcome.session_id,
                        "runId": outcome.run_id or req.run_id,
                    }
                )
                if outcome.usage:
                    try:
                        await self._sup.db_record_usage(
                            {
                                "sourceKind": "subagent_run",
                                "providerId": str(outcome.usage.get("providerId") or req.provider_id or req.provider_adapter),
                                "adapterId": req.provider_adapter,
                                "model": outcome.usage.get("model") or req.model,
                                "agentId": req.child_agent_id,
                                "activationId": aid,
                                "sessionId": outcome.session_id,
                                "taskId": req.task_id,
                                "inputTokens": outcome.usage.get("inputTokens"),
                                "outputTokens": outcome.usage.get("outputTokens"),
                                "totalTokens": outcome.usage.get("totalTokens"),
                                "costUsd": outcome.usage.get("costUsd"),
                                "billingSource": str(outcome.usage.get("billingSource") or "unknown"),
                                "estimated": bool(outcome.usage.get("estimated", False)),
                            }
                        )
                    except Exception:
                        pass

                await self._emit_activation_event(
                    event_type="agent.activation.completed" if final_status == "completed" else "agent.activation.failed",
                    agent_id=req.child_agent_id,
                    activation_id=aid,
                    task_id=req.task_id,
                    run_id=outcome.run_id or req.run_id,
                    session_id=outcome.session_id,
                    payload={"status": final_status, "summary": outcome.summary[:300]},
                )
                handle.outcome = outcome
                return outcome

        except asyncio.TimeoutError:
            await provider.cancel(aid, handle.session_id)
            outcome = SubagentExecutionOutcome(
                status="timed_out",
                summary=f"Child activation timed out after {req.timeout_s:.1f}s",
                structured_result={
                    "status": "timed_out",
                    "summary": f"Child activation timed out after {req.timeout_s:.1f}s",
                    "artifacts": [],
                    "files_changed": [],
                    "tests": [],
                    "evidence": [],
                    "blockers": ["timeout"],
                    "risk_notes": ["Activation cancelled on execution timeout"],
                    "usage": {},
                },
                exit_reason="execution_timeout",
                session_id=handle.session_id,
                run_id=req.run_id,
            )
            await self._safe_transition(aid, "timed_out", outcome)
            handle.outcome = outcome
            return outcome

        except asyncio.CancelledError:
            await provider.cancel(aid, handle.session_id)
            outcome = SubagentExecutionOutcome(
                status="cancelled",
                summary="Child activation cancelled",
                structured_result={
                    "status": "cancelled",
                    "summary": "Child activation cancelled",
                    "artifacts": [],
                    "files_changed": [],
                    "tests": [],
                    "evidence": [],
                    "blockers": ["cancelled"],
                    "risk_notes": [],
                    "usage": {},
                },
                exit_reason="cancelled",
                session_id=handle.session_id,
                run_id=req.run_id,
            )
            await self._safe_transition(aid, "cancelled", outcome)
            await self._emit_activation_event(
                event_type="agent.activation.cancelled",
                agent_id=req.child_agent_id,
                activation_id=aid,
                task_id=req.task_id,
                run_id=req.run_id,
                payload={"reason": "cancelled"},
            )
            handle.outcome = outcome
            raise

        except Exception as exc:
            err = redact_secrets(str(exc))
            outcome = SubagentExecutionOutcome(
                status="failed",
                summary=f"Unexpected subagent error: {err}",
                structured_result={
                    "status": "failed",
                    "summary": err[:MAX_RESULT_SUMMARY_CHARS],
                    "artifacts": [],
                    "files_changed": [],
                    "tests": [],
                    "evidence": [],
                    "blockers": [err[:300]],
                    "risk_notes": [],
                    "usage": {},
                },
                exit_reason="internal_error",
                run_id=req.run_id,
            )
            await self._safe_transition(aid, "failed", outcome)
            handle.outcome = outcome
            return outcome
        finally:
            if hb_task is not None and not hb_task.done():
                hb_task.cancel()
            try:
                await self._sup.db_upsert_agent(
                    {
                        "id": req.child_agent_id,
                        "displayName": str(req.metadata.get("displayName") or req.child_agent_id),
                        "role": str(req.role_profile.get("displayRole") or "subagent").lower(),
                        "workspaceRoot": req.workspace_root,
                        "runtimeAdapter": req.provider_adapter,
                        "isolationMode": "host_supervised",
                        "state": "idle" if handle.outcome and handle.outcome.status == "completed" else "stopped",
                        "createdAt": utc_now_iso(),
                        "updatedAt": utc_now_iso(),
                    }
                )
            except Exception:
                pass
            handle.done_event.set()

    async def _safe_transition(
        self, activation_id: str, next_status: str, outcome: SubagentExecutionOutcome
    ) -> None:
        try:
            await self._sup.db_transition_subagent_activation(
                {
                    "activationId": activation_id,
                    "nextStatus": next_status,
                    "exitReason": outcome.exit_reason,
                    "resultJson": json.dumps(outcome.structured_result, ensure_ascii=False),
                    "usageJson": json.dumps(outcome.usage, ensure_ascii=False),
                    "sessionId": outcome.session_id,
                    "runId": outcome.run_id,
                }
            )
        except Exception:
            pass

    async def list_children(
        self,
        *,
        parent_agent_id: str | None = None,
        root_agent_id: str | None = None,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        return await self._sup.db_list_subagent_activations(
            parent_agent_id=parent_agent_id,
            root_agent_id=root_agent_id,
            status=status,
            limit=limit,
        )

    async def get_child(self, activation_id: str) -> dict[str, Any] | None:
        return await self._sup.db_get_subagent_activation(activation_id)

    async def get_child_result(self, activation_id: str) -> dict[str, Any] | None:
        rec = await self._sup.db_get_subagent_activation(activation_id)
        if rec is None:
            return None
        parsed_result = None
        if rec.get("resultJson"):
            try:
                parsed_result = json.loads(str(rec["resultJson"]))
            except Exception:
                parsed_result = {"summary": rec["resultJson"]}
        return {
            "activationId": rec["activationId"],
            "childAgentId": rec["childAgentId"],
            "status": rec["status"],
            "exitReason": rec.get("exitReason"),
            "result": parsed_result,
            "usageJson": rec.get("usageJson"),
        }

    async def wait_for_child(
        self, activation_id: str, *, timeout_s: float = DEFAULT_CHILD_TIMEOUT_S
    ) -> SubagentExecutionOutcome | None:
        handle = self._handles.get(activation_id)
        if handle is not None:
            await asyncio.wait_for(handle.done_event.wait(), timeout=timeout_s)
            return handle.outcome
        rec = await self._sup.db_get_subagent_activation(activation_id)
        if rec and rec.get("status") in TERMINAL_ACTIVATION_STATUSES:
            res_obj = json.loads(str(rec.get("resultJson") or "{}")) if rec.get("resultJson") else {}
            return SubagentExecutionOutcome(
                status=str(rec["status"]),
                summary=str(res_obj.get("summary") or rec.get("exitReason") or rec["status"]),
                structured_result=res_obj,
                session_id=rec.get("sessionId"),
                run_id=rec.get("runId"),
                exit_reason=rec.get("exitReason"),
            )
        return None

    async def wait_for_tree(
        self, root_agent_id: str, *, timeout_s: float = DEFAULT_CHILD_TIMEOUT_S
    ) -> list[dict[str, Any]]:
        pending = [
            h
            for h in self._handles.values()
            if h.root_agent_id == root_agent_id and not h.done_event.is_set()
        ]
        if pending:
            await asyncio.wait_for(
                asyncio.gather(*(h.done_event.wait() for h in pending), return_exceptions=True),
                timeout=timeout_s,
            )
        return await self.list_children(root_agent_id=root_agent_id, limit=200)

    async def send_child_message(
        self, *, activation_id: str, sender_agent_id: str, content: str, message_type: str = "clarification_request"
    ) -> dict[str, Any]:
        rec = await self._sup.db_get_subagent_activation(activation_id)
        if rec is None:
            raise RuntimeError(f"Activation '{activation_id}' not found")
        msg_resp = await self._sup.db_send_agent_message(
            {
                "rootAgentId": rec["rootAgentId"],
                "senderAgentId": sender_agent_id,
                "recipientAgentId": rec["childAgentId"],
                "taskId": rec.get("taskId"),
                "activationId": activation_id,
                "messageType": message_type,
                "payloadJson": json.dumps({"content": content}, ensure_ascii=False),
            }
        )
        handle = self._handles.get(activation_id)
        if handle and not handle.done_event.is_set():
            provider = self._providers.get(handle.provider_adapter)
            if provider:
                await provider.send_input(activation_id, handle.session_id, content)
                msg = dict(msg_resp.get("message") or {})
                if msg.get("id"):
                    try:
                        await self._sup.db_transition_agent_message(str(msg["id"]), "deliver")
                    except Exception:
                        pass
        return msg_resp

    async def interrupt_child(self, activation_id: str) -> dict[str, Any]:
        handle = self._handles.get(activation_id)
        if handle and handle.session_id:
            provider = self._providers.get(handle.provider_adapter)
            if provider:
                await provider.cancel(activation_id, handle.session_id)
        rec = await self._sup.db_get_subagent_activation(activation_id)
        if rec and rec.get("status") not in TERMINAL_ACTIVATION_STATUSES:
            updated = await self._sup.db_transition_subagent_activation(
                {"activationId": activation_id, "nextStatus": "interrupted", "exitReason": "interrupted_by_parent"}
            )
            await self._emit_activation_event(
                event_type="agent.activation.interrupted",
                agent_id=str(rec["childAgentId"]),
                activation_id=activation_id,
                task_id=rec.get("taskId"),
                payload={"reason": "interrupted_by_parent"},
            )
            return updated
        return rec or {}

    async def cancel_child(self, activation_id: str, *, include_descendants: bool = True) -> dict[str, Any]:
        cancelled_ids: list[str] = []
        rec = await self._sup.db_get_subagent_activation(activation_id)
        if rec is None:
            return {"ok": False, "cancelledIds": []}

        queue = [activation_id]
        if include_descendants:
            all_tree = await self.list_children(root_agent_id=rec.get("rootAgentId"), limit=200)
            by_parent: dict[str, list[str]] = {}
            by_parent_agent: dict[str, list[str]] = {}
            for item in all_tree:
                if item.get("parentActivationId"):
                    by_parent.setdefault(str(item["parentActivationId"]), []).append(str(item["activationId"]))
                by_parent_agent.setdefault(str(item["parentAgentId"]), []).append(str(item["activationId"]))
            seen = {activation_id}
            idx = 0
            while idx < len(queue):
                cur_aid = queue[idx]
                idx += 1
                cur_rec = next((x for x in all_tree if x["activationId"] == cur_aid), None)
                descendants = list(by_parent.get(cur_aid, []))
                if cur_rec:
                    descendants.extend(by_parent_agent.get(str(cur_rec["childAgentId"]), []))
                for child_aid in descendants:
                    if child_aid not in seen:
                        seen.add(child_aid)
                        queue.append(child_aid)

        # Cancel leaves first
        for aid in reversed(queue):
            handle = self._handles.get(aid)
            if handle and handle.asyncio_task and not handle.asyncio_task.done():
                handle.asyncio_task.cancel()
                try:
                    await handle.asyncio_task
                except (asyncio.CancelledError, Exception):
                    pass
            cur = await self._sup.db_get_subagent_activation(aid)
            if cur and cur.get("status") not in TERMINAL_ACTIVATION_STATUSES:
                await self._sup.db_transition_subagent_activation(
                    {"activationId": aid, "nextStatus": "cancelled", "exitReason": "cancelled"}
                )
            cancelled_ids.append(aid)

        return {"ok": True, "cancelledIds": cancelled_ids}

    async def cancel_descendants(self, parent_agent_id: str) -> dict[str, Any]:
        children = await self.list_children(parent_agent_id=parent_agent_id, limit=200)
        cancelled: list[str] = []
        for ch in children:
            if ch.get("status") not in TERMINAL_ACTIVATION_STATUSES:
                res = await self.cancel_child(str(ch["activationId"]), include_descendants=True)
                cancelled.extend(res.get("cancelledIds", []))
        return {"ok": True, "cancelledIds": cancelled}
