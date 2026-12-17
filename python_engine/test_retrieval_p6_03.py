"""Phase 6 Retrieval, Budgeting, Optional Embeddings & Episodic Recall Tests (P6-03)."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from memory_service import (  # noqa: E402
    DisabledEmbeddingProvider,
    GatewayEmbeddingProvider,
    LocalCallableEmbeddingProvider,
    MemoryCaller,
    MemoryService,
)


class _RetrievalSupervisorStub:
    def __init__(self) -> None:
        self.search_hits: list[dict[str, Any]] = []
        self.embeddings: dict[str, dict[str, Any]] = {}
        self.model_key: tuple[str, int] | None = None
        self.recall_hits: list[dict[str, Any]] = []
        self.slice_events: list[dict[str, Any]] = []

    async def db_search_memories(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        return [dict(item) for item in self.search_hits]

    async def db_upsert_memory_embedding(self, payload: dict[str, Any]) -> dict[str, Any]:
        key = (payload["modelId"], int(payload["dimensions"]))
        if self.model_key is not None and self.model_key != key:
            raise RuntimeError("Embedding model/dimension mismatch")
        self.model_key = key
        self.embeddings[payload["memoryId"]] = dict(payload)
        return {"ok": True}

    async def db_list_memory_embeddings(self, model_id: str, dimensions: int) -> list[dict[str, Any]]:
        return [
            dict(v)
            for v in self.embeddings.values()
            if v["modelId"] == model_id and int(v["dimensions"]) == dimensions
        ]

    async def db_clear_memory_embeddings(self) -> int:
        n = len(self.embeddings)
        self.embeddings.clear()
        self.model_key = None
        return n

    async def db_search_episodic_history(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        caller = payload.get("caller") or {}
        if not caller.get("isHumanCaller") and not caller.get("callerAgentId"):
            raise RuntimeError("Forbidden")
        return [
            h
            for h in self.recall_hits
            if caller.get("isHumanCaller") or h["agentId"] == caller.get("callerAgentId")
        ]

    async def db_read_episodic_slice(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        caller = payload.get("caller") or {}
        return [
            e
            for e in self.slice_events
            if caller.get("isHumanCaller") or e["agentId"] == caller.get("callerAgentId")
        ]


class TestPhase6RetrievalAndRecall(unittest.TestCase):
    def test_budget_enforcement_dedup_and_provenance(self) -> None:
        async def _run() -> None:
            sup = _RetrievalSupervisorStub()
            sup.search_hits = [
                {
                    "memory": {
                        "id": f"mem_{i}",
                        "scopeType": "project",
                        "scopeId": "ws_1",
                        "category": "project_fact",
                        "title": f"Fact {i}",
                        "content": "Durable knowledge paragraph " + ("token " * 35),
                        "normalizedHash": f"hash_{i}",
                        "sourceType": "completed_task",
                        "sourceId": f"task_{i}",
                        "trustClass": "verified_task",
                        "revision": 1,
                        "updatedAt": "2026-12-15T10:00:00Z",
                    },
                    "bm25Raw": -2.0 + i * 0.1,
                    "relevanceScore": 0.95 - i * 0.05,
                    "matchMode": "fts5_bm25",
                    "retrievalReason": "fts5_match",
                }
                for i in range(6)
            ]
            # Duplicate normalizedHash must be deduplicated cleanly
            sup.search_hits.append(dict(sup.search_hits[0], memory=dict(sup.search_hits[0]["memory"], id="mem_dup")))

            svc = MemoryService(sup, retrieval_budget_tokens=280, max_records_per_turn=5)  # type: ignore[arg-type]
            result = await svc.retrieve_for_context(
                caller=MemoryCaller(caller_agent_id="agent_a", project_workspace=r"C:\proj\1"),
                query="Durable knowledge",
            )
            self.assertLessEqual(result.tokens_used, 280)
            self.assertGreater(result.dropped_count, 0)
            self.assertTrue(result.capacity_warning)
            self.assertEqual(result.ranking_mode, "fts5_bm25")
            self.assertEqual(len(result.citations), len(result.items))
            ids = {c["memoryId"] for c in result.citations}
            self.assertNotIn("mem_dup", ids)

        asyncio.run(_run())

    def test_optional_embeddings_hybrid_consent_and_mismatch_protection(self) -> None:
        async def _run() -> None:
            sup = _RetrievalSupervisorStub()
            sup.search_hits = [
                {
                    "memory": {
                        "id": "mem_1",
                        "scopeType": "project",
                        "scopeId": "ws_1",
                        "category": "project_fact",
                        "title": "Alpha",
                        "content": "Alpha note",
                        "normalizedHash": "h1",
                        "sourceType": "completed_task",
                        "sourceId": "t1",
                        "trustClass": "verified_task",
                        "sensitivity": "restricted",
                        "revision": 1,
                        "updatedAt": "2026-12-15T10:00:00Z",
                    },
                    "bm25Raw": -1.0,
                    "relevanceScore": 0.5,
                    "matchMode": "fts5_bm25",
                    "retrievalReason": "fts5",
                },
                {
                    "memory": {
                        "id": "mem_2",
                        "scopeType": "project",
                        "scopeId": "ws_1",
                        "category": "project_fact",
                        "title": "Beta",
                        "content": "Beta semantic winner",
                        "normalizedHash": "h2",
                        "sourceType": "completed_task",
                        "sourceId": "t2",
                        "trustClass": "verified_task",
                        "sensitivity": "standard",
                        "revision": 1,
                        "updatedAt": "2026-12-15T10:00:00Z",
                    },
                    "bm25Raw": -1.0,
                    "relevanceScore": 0.5,
                    "matchMode": "fts5_bm25",
                    "retrievalReason": "fts5",
                },
            ]

            svc = MemoryService(sup)  # type: ignore[arg-type]
            self.assertFalse(DisabledEmbeddingProvider().enabled)

            # Remote provider without consent MUST fail
            remote_no_consent = GatewayEmbeddingProvider(
                model_id="remote-emb-1",
                dimensions=2,
                embed_fn=lambda _m, texts: asyncio.sleep(0, result=[[1.0, 0.0] for _ in texts]),  # type: ignore[arg-type, return-value]
                allow_remote_private_memory=False,
            )
            with self.assertRaises(PermissionError):
                await remote_no_consent.embed_texts(["secret"])

            # Local provider enabled + restricted exclusion test on remote
            async def _local_embed(texts: list[str]) -> list[list[float]]:
                out = []
                for t in texts:
                    out.append([0.0, 1.0] if "Beta" in t or "semantic" in t else [1.0, 0.0])
                return out

            svc.set_embedding_provider(
                LocalCallableEmbeddingProvider(model_id="local-2d", dimensions=2, embed_fn=_local_embed)
            )
            await svc.index_memory_embedding(sup.search_hits[0]["memory"])
            await svc.index_memory_embedding(sup.search_hits[1]["memory"])

            hybrid = await svc.retrieve_for_context(
                caller=MemoryCaller(is_human_caller=True),
                query="semantic",
            )
            self.assertEqual(hybrid.ranking_mode, "hybrid_fts5_semantic")
            self.assertEqual(hybrid.items[0]["memory"]["id"], "mem_2")

            # Incompatible model dimension blocked until reindex
            svc.set_embedding_provider(
                LocalCallableEmbeddingProvider(
                    model_id="local-3d",
                    dimensions=3,
                    embed_fn=lambda ts: asyncio.sleep(0, result=[[0.1, 0.2, 0.3] for _ in ts]),  # type: ignore[arg-type, return-value]
                )
            )
            with self.assertRaises(RuntimeError):
                await svc.index_memory_embedding(sup.search_hits[1]["memory"])
            count = await svc.reindex_embeddings(MemoryCaller(is_human_caller=True))
            self.assertEqual(count, 2)

            # Episodic recall scope isolation & missing source preservation
            sup.recall_hits = [
                {"seq": 10, "eventId": "ev1", "agentId": "agent_a", "sourceStatus": "ok"},
                {"seq": 11, "eventId": "ev2", "agentId": "agent_b", "sourceStatus": "missing_session"},
            ]
            hits_a = await svc.recall_sessions(caller=MemoryCaller(caller_agent_id="agent_a"), query="test")
            self.assertEqual([h["eventId"] for h in hits_a], ["ev1"])
            hits_human = await svc.recall_sessions(caller=MemoryCaller(is_human_caller=True), query="test")
            self.assertEqual(len(hits_human), 2)
            self.assertEqual(hits_human[1]["sourceStatus"], "missing_session")

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
