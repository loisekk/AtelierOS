"""Phase 7 Central CEO / Root Orchestrator Engine."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import re
from typing import Any, Callable
import uuid

from delegation_service import DelegationService, DelegationTaskSpec
from gateway_types import GatewayCompletionRequest, redact_secrets
from mailbox import MailboxService
from subagent_manager import DEFAULT_CEO_AGENT_ID, SubagentManager
from supervisor_client import SupervisorClientProtocol

MAX_CEO_SESSION_HISTORY = 24

_PROJECT_ROUTE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:use|open)\s+(?:the\s+)?project\s+(?:that\s+)?(?:i\s+)?worked\s+on\s+(yesterday|recently|last)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:find|open|switch\s+to|go\s+to|use)\s+(?:the\s+|my\s+)?project\s+(?:named|called)\s+([A-Za-z0-9_.\- ]{2,64})",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:open|switch\s+to|go\s+to|use)\s+(?:the\s+|my\s+)?(?!the\b|my\b|this\b|a\b)([A-Za-z0-9_.\- ]{2,48}?)\s+(?:on\s+(?:my\s+)?(?:desktop|documents)|project)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bin\s+(?:the\s+)?(?!the\b|my\b|this\b|a\b)([A-Za-z0-9_.\-]{2,40})\s+project\b",
        re.IGNORECASE,
    ),
)


def extract_project_query_intent(message: str) -> tuple[str, bool] | None:
    """Extract structured `(project_query, switch_only)` without letting LLMs forge paths."""
    cleaned = re.sub(r"^\s*(?:hey\s+)?atlas[,:\s]+", "", message.strip(), flags=re.IGNORECASE)
    for pat in _PROJECT_ROUTE_PATTERNS:
        m = pat.search(cleaned)
        if not m:
            continue
        candidate = m.group(1).strip(" .,:;\"'")
        candidate = re.sub(r"\s+on\s+(?:my\s+)?(desktop|documents)\b", r" \1", candidate, flags=re.IGNORECASE).strip()
        if not candidate:
            continue
        # Preserve desktop/documents location qualifier if mentioned right after candidate
        loc_match = re.search(r"\b(desktop|documents)\b", cleaned, re.IGNORECASE)
        query = f"{candidate} {loc_match.group(1)}" if loc_match and loc_match.group(1).lower() not in candidate.lower() else candidate
        # Switch-only if message has no trailing coding verb beyond opening/finding/using the project
        remainder = (cleaned[: m.start()] + " " + cleaned[m.end() :]).strip(" .,:;\"'")
        remainder = re.sub(r"\b(?:on\s+(?:my\s+)?(?:desktop|documents)|please)\b", "", remainder, flags=re.IGNORECASE).strip(" .,:;")
        switch_only = len(remainder) <= 10 and not any(
            v in message.lower() for v in ("fix", "edit", "write", "refactor", "test", "implement", "debug", "build", "create", "add")
        )
        return (query, switch_only)
    return None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class CeoSessionState:
    session_id: str
    root_agent_id: str
    workspace_root: str
    turns: list[dict[str, Any]] = field(default_factory=list)
    active_batches: list[str] = field(default_factory=list)

    def append_turn(self, role: str, content: str, metadata: dict[str, Any] | None = None) -> None:
        self.turns.append(
            {
                "role": role,
                "content": redact_secrets(content)[:6000],
                "occurredAt": utc_now_iso(),
                "metadata": metadata or {},
            }
        )
        if len(self.turns) > MAX_CEO_SESSION_HISTORY:
            del self.turns[: len(self.turns) - MAX_CEO_SESSION_HISTORY]


def _should_delegate_heuristically(message: str, explicit_delegate: bool | None) -> bool:
    if explicit_delegate is not None:
        return explicit_delegate
    low = message.lower()
    if len(message.strip()) < 24 and not any(w in low for w in ("delegate", "agent", "audit", "parallel")):
        return False
    triggers = (
        "delegate",
        "ask one agent",
        "another agent",
        "spawn",
        "subagent",
        "split ",
        "inspect our",
        "in parallel",
        "team",
        "audit the backend",
        "check security",
        "review performance",
    )
    return any(t in low for t in triggers)


def _deterministic_plan_from_prompt(message: str) -> list[DelegationTaskSpec]:
    """Structured fallback splitter used when gateway planner returns text or runs offline in tests."""
    low = message.lower()
    specs: list[DelegationTaskSpec] = []
    clauses = [
        c.strip()
        for c in re.split(r"(?:;|\band\s+(?:ask\s+)?another\b|\band\s+(?:another|also)\b|, then )", message, flags=re.I)
        if c.strip()
    ]

    def _pick_role(text: str) -> tuple[str, bool, list[str]]:
        t = text.lower()
        if any(k in t for k in ("test", "pytest", "cargo test", "coverage", "verify")):
            return "tester", True, []
        if any(k in t for k in ("security", "review", "audit", "inspect", "vulnerab", "perf", "performance")):
            return "reviewer", True, []
        if any(k in t for k in ("doc", "readme", "changelog", "notes")):
            return "documentation_agent", True, []
        if any(k in t for k in ("implement", "fix", "patch", "edit", "write code", "refactor")):
            return "engineer", False, []
        return "researcher", True, []

    if len(clauses) >= 2:
        for idx, clause in enumerate(clauses[:4], start=1):
            role, ro, ws = _pick_role(clause)
            specs.append(
                DelegationTaskSpec(
                    spec_id=f"subtask-{idx}",
                    title=f"{role.replace('_', ' ').title()}: {clause[:60]}",
                    objective=clause,
                    role_profile_id=role,
                    read_only=ro,
                    write_scope=ws,
                )
            )
    else:
        role, ro, ws = _pick_role(low)
        specs.append(
            DelegationTaskSpec(
                spec_id="subtask-1",
                title=f"{role.replace('_', ' ').title()}: {message[:60]}",
                objective=message,
                role_profile_id=role,
                read_only=ro,
                write_scope=ws,
            )
        )
    return specs


class CeoOrchestrator:
    """Single canonical root CEO coordinator for AtelierOS text and voice sessions."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        subagents: SubagentManager,
        delegation: DelegationService | None = None,
        mailbox: MailboxService | None = None,
        gateway_service: Any | None = None,
        completion_fn: Callable[[GatewayCompletionRequest], Any] | None = None,
        capability_registry: Any | None = None,
        pipeline: Any | None = None,
        context_assembler: Any | None = None,
    ) -> None:
        self._sup = supervisor
        self._subagents = subagents
        self._mailbox = mailbox or MailboxService(supervisor)
        self._delegation = delegation or DelegationService(
            supervisor=supervisor, subagents=subagents, mailbox=self._mailbox
        )
        self._gateway = gateway_service
        self._completion_fn = completion_fn
        self._registry = capability_registry
        self._pipeline = pipeline
        self._assembler = context_assembler
        self._sessions: dict[str, CeoSessionState] = {}

    async def get_or_ensure_session(
        self,
        *,
        workspace_root: str,
        provider_id: str | None = None,
        model: str | None = None,
    ) -> tuple[dict[str, Any], CeoSessionState]:
        canon_ws = str((await self._sup.canonicalize_workspace(workspace_root))["workspaceRoot"])
        ceo = await self._subagents.ensure_ceo(
            workspace_root=canon_ws,
            preferred_id=DEFAULT_CEO_AGENT_ID,
            provider_id=provider_id,
            model_preference=model,
        )
        root_id = str(ceo["agentId"])
        ws_digest = hashlib.sha256(canon_ws.encode("utf-8")).hexdigest()[:10]
        sess_id = f"ceo-root-session-{ws_digest}"
        state = self._sessions.get(root_id)
        if state is None:
            state = CeoSessionState(session_id=sess_id, root_agent_id=root_id, workspace_root=canon_ws)
            self._sessions[root_id] = state
        return ceo, state

    async def _call_ceo_model(
        self,
        *,
        ceo: dict[str, Any],
        messages: list[dict[str, Any]],
        provider_id: str | None = None,
        model: str | None = None,
        max_tokens: int = 1800,
        snapshot: Any | None = None,
        approval_id: str | None = None,
        run_id: str | None = None,
    ) -> tuple[str, dict[str, Any], list[dict[str, Any]]]:
        eff_provider = (provider_id or ceo.get("providerId") or "").strip()
        eff_model = (model or ceo.get("modelPreference") or "").strip() or None
        if not eff_provider and self._gateway is not None:
            enabled = next((p for p in self._gateway.registry.list_providers() if p.enabled), None)
            if enabled is not None:
                eff_provider = enabled.id
                eff_model = eff_model or enabled.default_model

        if self._completion_fn is None and (not self._gateway or not eff_provider):
            raise RuntimeError("No Gateway provider configured for CEO model turn")

        req = GatewayCompletionRequest(
            provider_id=eff_provider or "default",
            model=eff_model,
            messages=messages,
            max_tokens=max_tokens,
            temperature=0.2,
            correlation_id=str(ceo["agentId"]),
        )
        complete_callable = self._completion_fn if self._completion_fn is not None else self._gateway.complete

        from tool_loop import run_bounded_tool_loop

        loop_out = await run_bounded_tool_loop(
            complete_fn=complete_callable,
            base_request=req,
            snapshot=snapshot,
            pipeline=self._pipeline,
            session_id=str(ceo.get("agentId") or "ceo-root"),
            approval_id=approval_id,
            max_iterations=6,
            max_tool_calls=12,
        )
        usage = {
            **loop_out.usage,
            "providerId": eff_provider or "gateway",
            "model": loop_out.usage.get("model") or eff_model,
        }
        try:
            await self._sup.db_record_usage(
                {
                    **usage,
                    "agentId": str(ceo["agentId"]),
                    "sessionId": None,
                }
            )
        except Exception:
            pass
        return loop_out.content, usage, loop_out.tool_trace

    async def handle_turn(
        self,
        *,
        message: str,
        workspace_root: str = ".",
        provider_id: str | None = None,
        model: str | None = None,
        allow_delegation: bool | None = None,
        explicit_specs: list[DelegationTaskSpec] | None = None,
        source_channel: str = "text",  # text | voice
    ) -> dict[str, Any]:
        """Execute a unified CEO turn: direct response OR delegated multi-agent verification & synthesis."""
        resolved_project: dict[str, Any] | None = None
        project_resolution: dict[str, Any] | None = None
        effective_workspace = workspace_root

        project_intent = extract_project_query_intent(message)
        if project_intent is not None and hasattr(self._sup, "search_projects"):
            proj_query, switch_only = project_intent
            try:
                project_resolution = await self._sup.search_projects(proj_query, limit=6)
                if project_resolution.get("status") == "not_found" and hasattr(self._sup, "scan_approved_projects"):
                    await self._sup.scan_approved_projects()
                    project_resolution = await self._sup.search_projects(proj_query, limit=6)
            except Exception as exc:
                project_resolution = {
                    "status": "not_found",
                    "query": proj_query,
                    "selected": None,
                    "candidates": [],
                    "reason": f"Project search failed: {exc}",
                }

            status = str((project_resolution or {}).get("status") or "not_found")
            if status == "ambiguous":
                cands = list((project_resolution or {}).get("candidates") or [])
                lines = [
                    f"{idx + 1}. {c['project']['displayName']} ({c['project']['locationLabel']})"
                    for idx, c in enumerate(cands[:5])
                ]
                reply = (
                    f"Multiple approved projects match \"{proj_query}\". Please confirm which project you want before running code tools:\n"
                    + "\n".join(lines)
                )
                return {
                    "ceoAgentId": DEFAULT_CEO_AGENT_ID,
                    "sessionId": f"proj-clarify-{uuid.uuid4().hex[:8]}",
                    "channel": source_channel,
                    "delegated": False,
                    "requiresProjectClarification": True,
                    "projectResolution": project_resolution,
                    "reply": reply,
                    "approvalRequired": False,
                    "usage": [],
                    "delegation": None,
                }
            if status == "not_found":
                reply = (
                    f"Could not find an approved project matching \"{proj_query}\". "
                    "Scan your approved Desktop/Documents folders in Projects or use Browse Folder to grant access."
                )
                return {
                    "ceoAgentId": DEFAULT_CEO_AGENT_ID,
                    "sessionId": f"proj-missing-{uuid.uuid4().hex[:8]}",
                    "channel": source_channel,
                    "delegated": False,
                    "requiresProjectSelection": True,
                    "projectResolution": project_resolution,
                    "reply": reply,
                    "approvalRequired": False,
                    "usage": [],
                    "delegation": None,
                }
            selected_entry = (project_resolution or {}).get("selected") or {}
            if isinstance(selected_entry, dict) and isinstance(selected_entry.get("project"), dict):
                resolved_project = selected_entry["project"]
                effective_workspace = str(resolved_project["canonicalPath"])
                if hasattr(self._sup, "select_project"):
                    try:
                        await self._sup.select_project(effective_workspace, mark_used=True)
                    except Exception:
                        pass
                if switch_only:
                    reply = (
                        f"Project: {resolved_project['displayName']}\n"
                        f"Location: {resolved_project.get('locationLabel', resolved_project['displayName'])}\n"
                        f"Type: {resolved_project.get('projectType', 'folder')}"
                        + (f" ({resolved_project['gitBranch']})" if resolved_project.get("gitBranch") else "")
                        + "\nWorkspace: Validated inside user-approved root."
                    )
                    return {
                        "ceoAgentId": DEFAULT_CEO_AGENT_ID,
                        "sessionId": f"proj-switch-{uuid.uuid4().hex[:8]}",
                        "channel": source_channel,
                        "delegated": False,
                        "resolvedProject": resolved_project,
                        "projectResolution": project_resolution,
                        "reply": reply,
                        "approvalRequired": False,
                        "usage": [],
                        "delegation": None,
                    }

        ceo, sess = await self.get_or_ensure_session(
            workspace_root=effective_workspace, provider_id=provider_id, model=model
        )
        root_id = str(ceo["agentId"])
        sess.workspace_root = effective_workspace if resolved_project is not None else sess.workspace_root
        sess.append_turn("user", message, {"channel": source_channel})

        # Safety check: CEO cannot bypass approval rules on high-risk destructive phrasing
        destructive_hint = any(
            kw in message.lower()
            for kw in ("delete ", "rm -rf", "format ", "drop table", "force push", "git reset --hard")
        )
        approval_notice = (
            "Explicit human confirmation and approval remain required for destructive/mutating operations; "
            "voice and delegation requests never bypass AtelierOS approval gates."
            if destructive_hint
            else None
        )

        usage_records: list[dict[str, Any]] = []
        will_delegate = bool(explicit_specs) or (
            self._subagents.is_delegation_enabled()
            and _should_delegate_heuristically(message, allow_delegation)
        )

        if not will_delegate:
            history_msgs = [{"role": t["role"], "content": t["content"]} for t in sess.turns[-8:]]
            ceo_snapshot = None
            ceo_run_id = f"run-ceo-{uuid.uuid4().hex[:10]}"
            ref_ctx = ""
            if self._registry is not None and self._pipeline is not None:
                try:
                    await self._registry.refresh_capabilities(persist=False)
                    ceo_snapshot = await self._registry.build_run_snapshot(
                        agent_id=root_id,
                        run_id=ceo_run_id,
                        workspace_root=sess.workspace_root,
                        persist=True,
                    )
                    if self._assembler is not None:
                        assembled = await self._assembler.assemble(
                            mode="gateway_api",
                            agent_id=root_id,
                            project_workspace=sess.workspace_root,
                            task_prompt=message,
                            profile=ceo_snapshot.profile,
                            snapshot=ceo_snapshot,
                        )
                        ref_ctx = assembled.reference_context or ""
                except Exception:
                    ceo_snapshot = None

            system_msg = {
                "role": "system",
                "content": (
                    "You are the central AtelierOS CEO Orchestrator. Answer direct questions concisely, truthfully, "
                    "use authorized tools cleanly, and never claim unverified file/test results or bypass approvals."
                    + (f"\nIMPORTANT: {approval_notice}" if approval_notice else "")
                    + (f"\n\n{ref_ctx}" if ref_ctx else "")
                ),
            }
            tool_trace: list[dict[str, Any]] = []
            try:
                reply, u, tool_trace = await self._call_ceo_model(
                    ceo=ceo,
                    messages=[system_msg, *history_msgs],
                    provider_id=provider_id,
                    model=model,
                    snapshot=ceo_snapshot,
                    run_id=ceo_run_id,
                )
                usage_records.append(u)
            except Exception as exc:
                reply = f"CEO unable to reach configured model provider: {exc}"
            sess.append_turn("assistant", reply, {"delegated": False, "channel": source_channel, "toolTrace": tool_trace})
            return {
                "ceoAgentId": root_id,
                "sessionId": sess.session_id,
                "channel": source_channel,
                "delegated": False,
                "resolvedProject": resolved_project,
                "projectResolution": project_resolution,
                "reply": reply,
                "approvalRequired": destructive_hint,
                "usage": usage_records,
                "toolTrace": tool_trace,
                "delegation": None,
            }

        # Build bounded delegation specs
        specs = list(explicit_specs or [])
        if not specs:
            try:
                plan_text, plan_u, _ = await self._call_ceo_model(
                    ceo=ceo,
                    messages=[
                        {
                            "role": "system",
                            "content": (
                                "Decompose the user's request into a JSON array of 1 to 4 bounded subtasks: "
                                '[{"spec_id":"t1","title":"...","objective":"...","role_profile_id":"researcher|engineer|reviewer|tester|documentation_agent","depends_on":[],"read_only":true,"write_scope":[]}]. '
                                "Only use read_only=false for tasks requiring edits. Return JSON array only."
                            ),
                        },
                        {"role": "user", "content": message},
                    ],
                    provider_id=provider_id,
                    model=model,
                    max_tokens=900,
                )
                usage_records.append(plan_u)
                cleaned = plan_text.strip()
                if "```" in cleaned:
                    for part in cleaned.split("```"):
                        p = part.strip().removeprefix("json").strip()
                        if p.startswith("["):
                            cleaned = p
                            break
                arr = json.loads(cleaned)
                if isinstance(arr, list) and arr:
                    for idx, item in enumerate(arr[:4], start=1):
                        if not isinstance(item, dict):
                            continue
                        specs.append(
                            DelegationTaskSpec(
                                spec_id=str(item.get("spec_id") or f"task-{idx}"),
                                title=str(item.get("title") or f"Subtask {idx}"),
                                objective=str(item.get("objective") or message),
                                role_profile_id=str(item.get("role_profile_id") or "researcher"),
                                depends_on=[str(d) for d in (item.get("depends_on") or [])],
                                read_only=bool(item.get("read_only", True)),
                                write_scope=[str(w) for w in (item.get("write_scope") or [])],
                                provider_id=provider_id,
                                model=model,
                            )
                        )
            except Exception:
                specs = []

        if not specs:
            specs = _deterministic_plan_from_prompt(message)
            for s in specs:
                s.provider_id = s.provider_id or provider_id
                s.model = s.model or model

        batch = await self._delegation.delegate_batch(
            parent_agent_id=root_id,
            specs=specs,
            workspace_root=sess.workspace_root,
        )
        sess.active_batches.append(str(batch["batchId"]))

        inbox = await self._mailbox.list_inbox(recipient_agent_id=root_id, root_agent_id=root_id, limit=50)
        signals = self._mailbox.filter_for_ceo_context(inbox)

        # Evidence audit & conflict summary
        child_summaries: list[str] = []
        failed_or_blocked: list[str] = []
        unverified_claims: list[str] = []
        for sid, res in batch["results"].items():
            st = str(res.get("status"))
            ver = bool(res.get("verified"))
            child_summaries.append(f"- [{sid}] status={st}, verified={ver}: {res.get('summary')}")
            if st != "completed":
                failed_or_blocked.append(f"{sid} ({st})")
            elif not ver:
                unverified_claims.append(sid)

        synthesis_prompt = (
            f"User objective: {message}\n\n"
            f"Batch status: {batch['status']}\n"
            f"Worker outcomes:\n" + "\n".join(child_summaries) + "\n\n"
            f"Mailbox signals: {json.dumps(signals, ensure_ascii=False)}\n"
            + (f"Failed/Blocked workers: {failed_or_blocked}\n" if failed_or_blocked else "")
            + (f"Workers without verified evidence (held at review): {unverified_claims}\n" if unverified_claims else "")
            + (f"Security gate: {approval_notice}\n" if approval_notice else "")
            + "Synthesize a single clear, honest executive summary citing only verified facts and noting failures/blockers."
        )

        try:
            final_reply, synth_u, _ = await self._call_ceo_model(
                ceo=ceo,
                messages=[
                    {
                        "role": "system",
                        "content": "You are the AtelierOS CEO Agent synthesizing verified subagent findings for the user.",
                    },
                    {"role": "user", "content": synthesis_prompt},
                ],
                provider_id=provider_id,
                model=model,
            )
            usage_records.append(synth_u)
        except Exception:
            # Honest fallback synthesis when gateway model isn't reachable/configured in offline runs
            header = (
                f"CEO batch {batch['batchId']} finished with status '{batch['status']}'."
                if not failed_or_blocked
                else f"CEO batch {batch['batchId']} completed partially ({batch['status']}); failed/blocked: {', '.join(failed_or_blocked)}."
            )
            final_reply = header + "\n" + "\n".join(child_summaries)

        sess.append_turn(
            "assistant",
            final_reply,
            {"delegated": True, "batchId": batch["batchId"], "batchStatus": batch["status"]},
        )
        return {
            "ceoAgentId": root_id,
            "sessionId": sess.session_id,
            "channel": source_channel,
            "delegated": True,
            "resolvedProject": resolved_project,
            "projectResolution": project_resolution,
            "batchStatus": batch["status"],
            "reply": final_reply,
            "approvalRequired": destructive_hint,
            "usage": usage_records,
            "delegation": batch,
            "mailboxSignals": signals,
        }
