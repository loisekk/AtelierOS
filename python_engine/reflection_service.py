"""Phase 6 opt-in bounded memory reflection & consolidation pipeline."""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from memory_security import contains_secret_material, scan_memory_content
from memory_service import (
    ALLOWED_CATEGORIES,
    ALLOWED_SCOPES,
    MemoryCaller,
    MemoryService,
    compute_memory_normalized_hash,
)
from supervisor_client import SupervisorClientProtocol


@dataclass
class ReflectionConfig:
    enabled: bool = False  # Opt-in by default; zero background LLM loops
    max_candidates_per_run: int = 4
    max_concurrent_jobs: int = 2
    min_summary_chars: int = 24
    stale_after_days: int = 60
    budget_pressure_ratio: float = 0.85


@dataclass
class ReflectionResult:
    status: str  # skipped_disabled | skipped_unconfigured | skipped_ineligible | skipped_duplicate | completed | cancelled | failed
    run_key: str
    staged_candidates: list[dict[str, Any]] = field(default_factory=list)
    rejected_count: int = 0
    reason: str = ""


class ReflectionService:
    """Bounded, opt-in reflection and consolidation staging pipeline."""

    def __init__(
        self,
        *,
        memory_service: MemoryService,
        supervisor: SupervisorClientProtocol,
        config: ReflectionConfig | None = None,
        llm_extract_fn: Callable[[str], Awaitable[list[dict[str, Any]]]] | None = None,
    ) -> None:
        self._memory = memory_service
        self._supervisor = supervisor
        self.config = config or ReflectionConfig()
        self._llm_extract_fn = llm_extract_fn
        self._semaphore = asyncio.Semaphore(max(1, self.config.max_concurrent_jobs))
        self._processed_run_keys: set[str] = set()

    def set_llm_extractor(
        self, extractor: Callable[[str], Awaitable[list[dict[str, Any]]]] | None
    ) -> None:
        self._llm_extract_fn = extractor

    async def reflect_on_completed_run(
        self,
        *,
        task_id: str,
        run_id: str,
        agent_id: str,
        project_workspace: str | None,
        task_status: str,
        verified: bool,
        resolved_after_failures: bool,
        result_summary: str,
        source_event_id: str | None = None,
        explicit_instructions: list[dict[str, Any]] | None = None,
    ) -> ReflectionResult:
        run_key = f"{task_id}:{run_id}"
        if run_key in self._processed_run_keys:
            return ReflectionResult(
                status="skipped_duplicate",
                run_key=run_key,
                reason="Reflection already ran for this task/run pair",
            )

        if explicit_instructions:
            # Explicit human/task-confirmed memory extractions may still stage safely
            pass
        else:
            if not self.config.enabled:
                await self._emit_reflection_event(
                    agent_id=agent_id,
                    event_type="reflection.skipped",
                    payload={"runKey": run_key, "reason": "reflection_disabled"},
                )
                return ReflectionResult(
                    status="skipped_disabled",
                    run_key=run_key,
                    reason="Memory reflection is opt-in and disabled",
                )

            eligible = (task_status == "done" and verified) or (
                task_status == "done" and resolved_after_failures
            )
            if not eligible or len(result_summary.strip()) < self.config.min_summary_chars:
                return ReflectionResult(
                    status="skipped_ineligible",
                    run_key=run_key,
                    reason="Run is not an eligible verified or resolved completion",
                )

            if self._llm_extract_fn is None:
                await self._emit_reflection_event(
                    agent_id=agent_id,
                    event_type="reflection.skipped",
                    payload={"runKey": run_key, "reason": "no_provider_configured"},
                )
                return ReflectionResult(
                    status="skipped_unconfigured",
                    run_key=run_key,
                    reason="No configured reflection provider/credentials available",
                )

        if contains_secret_material(result_summary):
            return ReflectionResult(
                status="skipped_ineligible",
                run_key=run_key,
                reason="Source text contained unredacted secret material",
            )

        async with self._semaphore:
            try:
                if explicit_instructions:
                    raw_proposals = list(explicit_instructions)
                else:
                    prompt = (
                        f"Extract concise durable engineering/workflow lessons (max {self.config.max_candidates_per_run}).\n"
                        f"Task: {task_id}\nAgent: {agent_id}\nOutcome:\n{result_summary[:4000]}"
                    )
                    assert self._llm_extract_fn is not None
                    raw_proposals = await self._llm_extract_fn(prompt)

                self._processed_run_keys.add(run_key)
                staged: list[dict[str, Any]] = []
                rejected_count = 0

                caller = MemoryCaller(
                    caller_agent_id=agent_id,
                    project_workspace=project_workspace,
                    is_human_caller=False,
                )
                existing_hits = await self._supervisor.db_search_memories(
                    {"query": "", "limit": 100, "caller": caller.to_payload()}
                )
                existing_by_title: dict[str, dict[str, Any]] = {}
                existing_hashes: set[str] = set()
                for hit in existing_hits:
                    mem = hit.get("memory") or {}
                    existing_hashes.add(str(mem.get("normalizedHash", "")))
                    title_key = str(mem.get("title", "")).strip().lower()
                    if title_key:
                        existing_by_title[title_key] = mem

                for raw in raw_proposals[: self.config.max_candidates_per_run]:
                    scope_type = str(raw.get("scopeType") or "project").strip()
                    if scope_type not in ALLOWED_SCOPES:
                        scope_type = "project"
                    if scope_type == "agent_private":
                        scope_id = agent_id
                    elif scope_type == "user_global":
                        scope_id = "global"
                    else:
                        scope_id = raw.get("scopeId")

                    category = str(raw.get("category") or "workflow_lesson").strip()
                    if category not in ALLOWED_CATEGORIES:
                        category = "workflow_lesson"

                    title = str(raw.get("title") or "").strip()[:160]
                    content = str(raw.get("content") or "").strip()[:2400]
                    if not title or not content:
                        continue

                    cand_hash = compute_memory_normalized_hash(category, title, content)
                    if cand_hash in existing_hashes:
                        continue

                    scan = scan_memory_content(title, content)
                    target_mem = existing_by_title.get(title.lower())
                    op = "supersede" if target_mem else "create"
                    source_id = source_event_id or task_id
                    source_type = "execution_event" if source_event_id else "completed_task"

                    staged_cand = await self._memory.stage_candidate(
                        proposer_agent_id=agent_id,
                        operation=op,
                        scope_type=scope_type,
                        scope_id=scope_id,
                        project_workspace=project_workspace,
                        category=category,
                        title=title,
                        proposed_content=content,
                        source_type=source_type,
                        source_id=source_id,
                        target_memory_id=str(target_mem["id"]) if target_mem else None,
                        target_revision=int(target_mem["revision"]) if target_mem else None,
                        target_hash=str(target_mem["normalizedHash"]) if target_mem else None,
                        extraction_confidence=float(raw.get("confidence", 0.5)),
                    )
                    if scan.rejected:
                        rejected_count += 1
                    staged.append(staged_cand)

                await self._emit_reflection_event(
                    agent_id=agent_id,
                    event_type="reflection.completed",
                    payload={
                        "runKey": run_key,
                        "stagedCount": len(staged),
                        "rejectedCount": rejected_count,
                    },
                )
                return ReflectionResult(
                    status="completed",
                    run_key=run_key,
                    staged_candidates=staged,
                    rejected_count=rejected_count,
                    reason=f"Staged {len(staged)} candidate(s) for review",
                )
            except asyncio.CancelledError:
                return ReflectionResult(
                    status="cancelled",
                    run_key=run_key,
                    reason="Reflection job cancelled cleanly",
                )
            except Exception as exc:
                return ReflectionResult(
                    status="failed",
                    run_key=run_key,
                    reason=str(exc),
                )

    async def propose_consolidation(
        self,
        *,
        caller: MemoryCaller,
        proposer_agent_id: str,
        budget_tokens: int = 1200,
    ) -> list[dict[str, Any]]:
        """Propose non-destructive archival/supersession when stale or near-duplicate memories accumulate."""
        rows = await self._supervisor.db_search_memories(
            {"query": "", "limit": 200, "caller": caller.to_payload()}
        )
        memories = [row["memory"] for row in rows if row.get("memory")]
        if not memories:
            return []

        now = datetime.now(timezone.utc)
        total_tokens = sum(max(1, len(str(m.get("content", ""))) // 4) for m in memories)
        near_budget = total_tokens >= int(budget_tokens * self.config.budget_pressure_ratio)

        # Group normalized titles to spot overlapping facts for supersession
        by_title_norm: dict[str, list[dict[str, Any]]] = {}
        for mem in memories:
            key = re.sub(r"[^a-z0-9]+", " ", str(mem.get("title", "")).lower()).strip()
            if key:
                by_title_norm.setdefault(key, []).append(mem)

        proposals: list[dict[str, Any]] = []
        for _title_key, group in by_title_norm.items():
            if len(group) < 2:
                continue
            group_sorted = sorted(group, key=lambda m: str(m.get("updatedAt", "")), reverse=True)
            newest = group_sorted[0]
            for older in group_sorted[1:]:
                cand = await self._memory.stage_candidate(
                    proposer_agent_id=proposer_agent_id,
                    operation="archive",
                    scope_type=str(older["scopeType"]),
                    scope_id=str(older["scopeId"]),
                    project_workspace=caller.project_workspace,
                    category=str(older["category"]),
                    title=str(older["title"]),
                    proposed_content=f"Superseded by newer memory {newest['id']}",
                    source_type="consolidation",
                    source_id=str(newest["id"]),
                    target_memory_id=str(older["id"]),
                    target_revision=int(older["revision"]),
                    target_hash=str(older["normalizedHash"]),
                    extraction_confidence=0.8,
                )
                proposals.append(cand)

        if near_budget:
            for mem in memories:
                updated_str = str(mem.get("updatedAt", ""))
                try:
                    dt = datetime.fromisoformat(updated_str.replace("Z", "+00:00"))
                    age_days = (now - dt).total_seconds() / 86400.0
                except Exception:
                    age_days = 0.0
                if age_days >= self.config.stale_after_days and not mem.get("lastVerifiedAt"):
                    cand = await self._memory.stage_candidate(
                        proposer_agent_id=proposer_agent_id,
                        operation="archive",
                        scope_type=str(mem["scopeType"]),
                        scope_id=str(mem["scopeId"]),
                        project_workspace=caller.project_workspace,
                        category=str(mem["category"]),
                        title=str(mem["title"]),
                        proposed_content="Stale memory archive proposal due to configured budget threshold",
                        source_type="consolidation",
                        source_id=str(mem["id"]),
                        target_memory_id=str(mem["id"]),
                        target_revision=int(mem["revision"]),
                        target_hash=str(mem["normalizedHash"]),
                        extraction_confidence=0.6,
                    )
                    proposals.append(cand)

        if proposals:
            await self._emit_reflection_event(
                agent_id=proposer_agent_id,
                event_type="consolidation.proposed",
                payload={"proposalCount": len(proposals), "totalTokens": total_tokens},
            )
        return proposals

    async def _emit_reflection_event(
        self, *, agent_id: str, event_type: str, payload: dict[str, Any]
    ) -> None:
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        digest = hashlib.sha256(f"{event_type}:{agent_id}:{now_iso}:{json.dumps(payload, sort_keys=True)}".encode("utf-8")).hexdigest()
        try:
            await self._supervisor.db_append_event(
                {
                    "eventId": f"evt_refl_{digest[:16]}",
                    "schemaVersion": 1,
                    "correlationId": f"refl_{digest[:12]}",
                    "agentId": agent_id,
                    "runId": None,
                    "sessionId": None,
                    "taskId": None,
                    "eventType": event_type,
                    "source": "reflection_service",
                    "occurredAt": now_iso,
                    "payloadJson": json.dumps(payload),
                    "redacted": False,
                }
            )
        except Exception:
            pass
