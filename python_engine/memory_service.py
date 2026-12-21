"""Phase 6 Long-Term Semantic Memory & Episodic Session Recall service."""

from __future__ import annotations

import hashlib
import json
import math
import os
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol

from memory_security import scan_memory_content, wrap_untrusted_memory_block
from supervisor_client import SupervisorClientProtocol

ALLOWED_SCOPES = frozenset({"user_global", "project", "agent_private", "shared"})
ALLOWED_CATEGORIES = frozenset(
    {
        "user_preference",
        "project_fact",
        "architecture_decision",
        "technical_convention",
        "environment_knowledge",
        "workflow_lesson",
        "troubleshooting_knowledge",
        "agent_operating_knowledge",
        "explicit_instruction",
    }
)


def normalize_memory_text(raw: str) -> str:
    return " ".join(raw.replace("\r\n", "\n").split())


def compute_memory_normalized_hash(category: str, title: str, content: str) -> str:
    payload = (
        f"{category.strip().lower()}\n"
        f"{normalize_memory_text(title).lower()}\n"
        f"{normalize_memory_text(content)}"
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def compute_candidate_change_digest(
    *,
    operation: str,
    target_memory_id: str | None,
    target_revision: int | None,
    target_hash: str | None,
    scope_type: str,
    scope_id: str,
    category: str,
    normalized_hash: str,
) -> str:
    payload = "|".join(
        [
            operation.strip(),
            target_memory_id or "",
            "" if target_revision is None else str(target_revision),
            target_hash or "",
            scope_type.strip(),
            scope_id.strip(),
            category.strip(),
            normalized_hash.strip(),
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def derive_project_scope_id(project_workspace: str) -> str:
    trimmed = project_workspace.strip()
    if not trimmed:
        raise ValueError("project_workspace cannot be empty")
    if trimmed.startswith("ws_") and len(trimmed) <= 64:
        return trimmed
    normalized = os.path.normpath(trimmed).rstrip("/\\").replace("\\", "/").lower()
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
    return f"ws_{digest[:16]}"


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, (len(text) + 3) // 4)


@dataclass(frozen=True)
class MemoryCaller:
    caller_agent_id: str | None = None
    project_workspace: str | None = None
    project_scope_id: str | None = None
    is_human_caller: bool = False

    def to_payload(self) -> dict[str, Any]:
        return {
            "callerAgentId": self.caller_agent_id,
            "projectWorkspace": self.project_workspace,
            "projectScopeId": self.project_scope_id,
            "isHumanCaller": self.is_human_caller,
        }


class EmbeddingProvider(Protocol):
    model_id: str
    dimensions: int
    is_remote: bool
    enabled: bool

    async def embed_texts(self, texts: list[str]) -> list[list[float]]: ...


@dataclass
class DisabledEmbeddingProvider:
    model_id: str = "disabled"
    dimensions: int = 0
    is_remote: bool = False
    enabled: bool = False

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        raise RuntimeError("Semantic embedding provider is disabled")


@dataclass
class LocalCallableEmbeddingProvider:
    model_id: str
    dimensions: int
    embed_fn: Callable[[list[str]], Awaitable[list[list[float]]]]
    is_remote: bool = False
    enabled: bool = True

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not self.enabled:
            raise RuntimeError("Embedding provider is disabled")
        vectors = await self.embed_fn(texts)
        for vec in vectors:
            if len(vec) != self.dimensions:
                raise ValueError(
                    f"Embedding dimension mismatch for '{self.model_id}': expected {self.dimensions}, got {len(vec)}"
                )
        return vectors


@dataclass
class GatewayEmbeddingProvider:
    """Remote gateway embedding provider strictly gated by explicit user consent."""

    model_id: str
    dimensions: int
    embed_fn: Callable[[str, list[str]], Awaitable[list[list[float]]]]
    allow_remote_private_memory: bool = False
    is_remote: bool = True
    enabled: bool = True

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not self.enabled or not self.allow_remote_private_memory:
            raise PermissionError(
                "Remote embedding requires explicit consent (allow_remote_private_memory=True)"
            )
        vectors = await self.embed_fn(self.model_id, texts)
        for vec in vectors:
            if len(vec) != self.dimensions:
                raise ValueError(
                    f"Remote embedding dimension mismatch for '{self.model_id}': expected {self.dimensions}, got {len(vec)}"
                )
        return vectors


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


@dataclass
class MemoryBudgetResult:
    items: list[dict[str, Any]] = field(default_factory=list)
    citations: list[dict[str, Any]] = field(default_factory=list)
    rendered_blocks: list[str] = field(default_factory=list)
    tokens_used: int = 0
    budget_tokens: int = 1200
    dropped_count: int = 0
    capacity_warning: bool = False
    consolidation_recommended: bool = False
    ranking_mode: str = "fts5_bm25"


class MemoryService:
    """Orchestrates scoped long-term semantic memory & episodic recall through Rust RPC."""

    def __init__(
        self,
        supervisor: SupervisorClientProtocol,
        *,
        embedding_provider: EmbeddingProvider | None = None,
        profile_budget_tokens: int = 350,
        retrieval_budget_tokens: int = 1200,
        max_records_per_turn: int = 8,
    ) -> None:
        self._supervisor = supervisor
        self._embedding_provider: EmbeddingProvider = (
            embedding_provider if embedding_provider is not None else DisabledEmbeddingProvider()
        )
        self.profile_budget_tokens = max(100, profile_budget_tokens)
        self.retrieval_budget_tokens = max(200, retrieval_budget_tokens)
        self.max_records_per_turn = max(1, min(32, max_records_per_turn))

    def set_embedding_provider(self, provider: EmbeddingProvider) -> None:
        self._embedding_provider = provider

    async def create_explicit_memory(
        self,
        *,
        caller: MemoryCaller,
        scope_type: str,
        category: str,
        title: str,
        content: str,
        source_id: str,
        created_by: str,
        scope_id: str | None = None,
        project_workspace: str | None = None,
        owner_agent_id: str | None = None,
        source_type: str = "explicit_user_instruction",
        sensitivity: str = "standard",
        expires_at: str | None = None,
        reason: str | None = None,
    ) -> dict[str, Any]:
        scan = scan_memory_content(title, content)
        if scan.rejected:
            raise ValueError(
                f"Memory content blocked by security scanner: {json.dumps(scan.to_findings_list())}"
            )
        payload = {
            "scopeType": scope_type,
            "scopeId": scope_id,
            "projectWorkspace": project_workspace or caller.project_workspace,
            "ownerAgentId": owner_agent_id,
            "category": category,
            "title": title,
            "content": content,
            "sourceType": source_type,
            "sourceId": source_id,
            "createdBy": created_by,
            "sensitivity": sensitivity,
            "expiresAt": expires_at,
            "reason": reason,
            "caller": caller.to_payload(),
        }
        return await self._supervisor.db_create_memory(payload)

    async def stage_candidate(
        self,
        *,
        proposer_agent_id: str,
        operation: str,
        scope_type: str,
        category: str,
        title: str,
        proposed_content: str,
        source_type: str,
        source_id: str,
        scope_id: str | None = None,
        project_workspace: str | None = None,
        target_memory_id: str | None = None,
        target_revision: int | None = None,
        target_hash: str | None = None,
        extraction_confidence: float = 0.0,
        expires_at: str | None = None,
    ) -> dict[str, Any]:
        scan = scan_memory_content(title, proposed_content)
        payload = {
            "targetMemoryId": target_memory_id,
            "targetRevision": target_revision,
            "targetHash": target_hash,
            "operation": operation,
            "scopeType": scope_type,
            "scopeId": scope_id,
            "projectWorkspace": project_workspace,
            "category": category,
            "title": title,
            "proposedContent": proposed_content,
            "sourceType": source_type,
            "sourceId": source_id,
            "proposerAgentId": proposer_agent_id,
            "extractionConfidence": float(max(0.0, min(1.0, extraction_confidence))),
            "securityScanStatus": scan.status,
            "securityFindingsJson": json.dumps(scan.to_findings_list()),
            "expiresAt": expires_at,
        }
        return await self._supervisor.db_stage_memory_candidate(payload)

    async def mutate_memory(
        self,
        *,
        caller: MemoryCaller,
        memory_id: str,
        operation: str,
        actor_id: str,
        expected_revision: int | None = None,
        expected_hash: str | None = None,
        title: str | None = None,
        content: str | None = None,
        superseded_by_new_title: str | None = None,
        superseded_by_new_content: str | None = None,
        superseded_by_id: str | None = None,
        reason: str | None = None,
    ) -> dict[str, Any]:
        if title or content:
            scan = scan_memory_content(title or "", content or "")
            if scan.rejected:
                raise ValueError("Updated memory content blocked by security scanner")
        if superseded_by_new_title or superseded_by_new_content:
            scan = scan_memory_content(
                superseded_by_new_title or "", superseded_by_new_content or ""
            )
            if scan.rejected:
                raise ValueError("Replacement memory content blocked by security scanner")
        payload = {
            "memoryId": memory_id,
            "operation": operation,
            "expectedRevision": expected_revision,
            "expectedHash": expected_hash,
            "title": title,
            "content": content,
            "supersededByNewTitle": superseded_by_new_title,
            "supersededByNewContent": superseded_by_new_content,
            "supersededById": superseded_by_id,
            "actorId": actor_id,
            "reason": reason,
            "caller": caller.to_payload(),
        }
        return await self._supervisor.db_mutate_memory(payload)

    async def decide_candidate(
        self,
        *,
        candidate_id: str,
        decision: str,
        decided_by: str,
        expected_change_digest: str | None = None,
        reason: str | None = None,
        is_human_caller: bool = True,
    ) -> dict[str, Any]:
        return await self._supervisor.db_decide_memory_candidate(
            {
                "candidateId": candidate_id,
                "decision": decision,
                "decidedBy": decided_by,
                "reason": reason,
                "expectedChangeDigest": expected_change_digest,
                "isHumanCaller": is_human_caller,
            }
        )

    async def index_memory_embedding(self, memory: dict[str, Any]) -> None:
        if not self._embedding_provider.enabled:
            return
        if self._embedding_provider.is_remote and memory.get("sensitivity") == "restricted":
            raise PermissionError(
                "Refusing to send restricted memory to remote embedding provider"
            )
        text = f"{memory.get('title', '')}\n{memory.get('content', '')}"
        vectors = await self._embedding_provider.embed_texts([text])
        await self._supervisor.db_upsert_memory_embedding(
            {
                "memoryId": str(memory["id"]),
                "modelId": self._embedding_provider.model_id,
                "dimensions": self._embedding_provider.dimensions,
                "contentHash": str(memory["normalizedHash"]),
                "vector": vectors[0],
            }
        )

    async def reindex_embeddings(self, caller: MemoryCaller) -> int:
        if not self._embedding_provider.enabled:
            return 0
        await self._supervisor.db_clear_memory_embeddings()
        rows = await self._supervisor.db_search_memories(
            {"query": "", "limit": 200, "caller": caller.to_payload()}
        )
        indexed = 0
        for row in rows:
            mem = row.get("memory") or {}
            if self._embedding_provider.is_remote and mem.get("sensitivity") == "restricted":
                continue
            await self.index_memory_embedding(mem)
            indexed += 1
        return indexed

    async def retrieve_for_context(
        self,
        *,
        caller: MemoryCaller,
        query: str,
        scope_types: list[str] | None = None,
        category: str | None = None,
        budget_tokens: int | None = None,
        max_records: int | None = None,
    ) -> MemoryBudgetResult:
        cap_tokens = budget_tokens or self.retrieval_budget_tokens
        cap_records = max_records or self.max_records_per_turn
        raw_hits = await self._supervisor.db_search_memories(
            {
                "query": query,
                "scopeTypes": scope_types,
                "category": category,
                "limit": max(cap_records * 3, 24),
                "caller": caller.to_payload(),
            }
        )

        # Optional hybrid lexical + semantic blending only when provider explicitly configured
        ranking_mode = "fts5_bm25"
        if raw_hits and self._embedding_provider.enabled and query.strip():
            try:
                q_vecs = await self._embedding_provider.embed_texts([query.strip()])
                stored = await self._supervisor.db_list_memory_embeddings(
                    self._embedding_provider.model_id, self._embedding_provider.dimensions
                )
                emb_map = {str(item["memoryId"]): list(item["vector"]) for item in stored}
                if emb_map and q_vecs:
                    ranking_mode = "hybrid_fts5_semantic"
                    q_vec = q_vecs[0]
                    for hit in raw_hits:
                        mem = hit["memory"]
                        mid = str(mem["id"])
                        if mid in emb_map:
                            sim = _cosine_similarity(q_vec, emb_map[mid])
                            lex = float(hit.get("relevanceScore", 0.0))
                            hit["relevanceScore"] = 0.70 * lex + 0.30 * sim
                            hit["retrievalReason"] = (
                                f"{hit.get('retrievalReason', '')}; semantic={sim:.3f}"
                            )
                    raw_hits.sort(
                        key=lambda h: float(h.get("relevanceScore", 0.0)), reverse=True
                    )
            except Exception:
                # Honest FTS5 lexical fallback; never fabricate semantic scores
                ranking_mode = "fts5_bm25"
        elif raw_hits:
            ranking_mode = str(raw_hits[0].get("matchMode") or "fts5_bm25")

        seen_hashes: set[str] = set()
        selected: list[dict[str, Any]] = []
        citations: list[dict[str, Any]] = []
        blocks: list[str] = []
        tokens_used = 0
        dropped = 0

        for hit in raw_hits:
            mem = hit.get("memory") or {}
            nhash = str(mem.get("normalizedHash") or "")
            if nhash and nhash in seen_hashes:
                continue
            block = wrap_untrusted_memory_block(
                memory_id=str(mem.get("id", "")),
                scope_type=str(mem.get("scopeType", "")),
                trust_class=str(mem.get("trustClass", "")),
                source_type=str(mem.get("sourceType", "")),
                source_id=str(mem.get("sourceId", "")),
                title=str(mem.get("title", "")),
                content=str(mem.get("content", "")),
            )
            block_tokens = estimate_tokens(block)
            if len(selected) >= cap_records or (tokens_used + block_tokens) > cap_tokens:
                dropped += 1
                continue
            if nhash:
                seen_hashes.add(nhash)
            tokens_used += block_tokens
            selected.append(hit)
            blocks.append(block)
            citations.append(
                {
                    "memoryId": mem.get("id"),
                    "scopeType": mem.get("scopeType"),
                    "scopeId": mem.get("scopeId"),
                    "category": mem.get("category"),
                    "sourceType": mem.get("sourceType"),
                    "sourceId": mem.get("sourceId"),
                    "revision": mem.get("revision"),
                    "updatedAt": mem.get("updatedAt"),
                    "score": round(float(hit.get("relevanceScore", 0.0)), 4),
                    "reason": hit.get("retrievalReason", ""),
                }
            )

        return MemoryBudgetResult(
            items=selected,
            citations=citations,
            rendered_blocks=blocks,
            tokens_used=tokens_used,
            budget_tokens=cap_tokens,
            dropped_count=dropped,
            capacity_warning=dropped > 0 or tokens_used >= int(cap_tokens * 0.85),
            consolidation_recommended=dropped >= 3,
            ranking_mode=ranking_mode,
        )

    async def recall_sessions(
        self,
        *,
        caller: MemoryCaller,
        query: str = "",
        agent_id: str | None = None,
        session_id: str | None = None,
        task_id: str | None = None,
        run_id: str | None = None,
        event_type: str | None = None,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        return await self._supervisor.db_search_episodic_history(
            {
                "query": query,
                "agentId": agent_id,
                "sessionId": session_id,
                "taskId": task_id,
                "runId": run_id,
                "eventType": event_type,
                "limit": limit,
                "caller": caller.to_payload(),
            }
        )

    async def read_session_slice(
        self,
        *,
        caller: MemoryCaller,
        session_id: str | None = None,
        anchor_seq: int | None = None,
        window: int = 5,
    ) -> list[dict[str, Any]]:
        return await self._supervisor.db_read_episodic_slice(
            {
                "sessionId": session_id,
                "anchorSeq": anchor_seq,
                "window": window,
                "caller": caller.to_payload(),
            }
        )
