# Phase 6 — Memory Architecture & Retrieval Model

- **Document:** `PHASE_6_MEMORY_MODEL.md`
- **Canonical Writer:** `client/atelier-planner/src-tauri/src/migrations.rs` & `phase6_store.rs` (SQLite `v6`, `ENABLE_FTS5=1`)
- **Runtime Client & Ranking Engine:** `python_engine/memory_service.py`, `memory_security.py`, `reflection_service.py`, `context_assembler.py`

---

## 1. Four-System Boundary

1. **System A — Short-Term Working Memory (`checkpoint_store.py`):** Thread/session checkpoints stored in isolated `langgraph_checkpoints.db` (`JsonPlusSerializer`, strict msgpack). Never mixed into `memories`.
2. **System B — Long-Term Semantic Memory (`atelieros.db` v6):** Normalized tables `memories`, `memory_revisions`, `memory_candidates`, `memory_fts`, and optional `memory_embeddings`.
3. **System C — Episodic Recall (`execution_events_fts`):** Zero-duplication FTS5 external-content search over existing canonical `execution_events`, joined with `agent_sessions`, `process_runs`, and `tasks`, strictly scope-filtered by caller identity and project workspace.
4. **System D — Procedural Skills (`skills_service.py`):** Validated `SKILL.md` directories stored on disk and metadata-indexed in `skill_registry` / `skill_write_candidates`.

---

## 2. Scope Enforcement Rules

Enforced in Rust `phase6_store.rs::check_scope_access`:

| Scope Type | `scope_id` Convention | Read / Write Boundary |
|---|---|---|
| `user_global` | `'global'` | Requires explicit inclusion in `agent_capability_profiles.allowed_memory_scopes_json` (or `is_human_caller = true`). Unregistered agents are denied by default. |
| `project` | `ws_<sha256[:16]>` derived from normalized canonical workspace root | Cross-project access fails closed whenever caller `projectWorkspace`/`projectScopeId` differs. |
| `agent_private` | Owning `agent_id` | Readable and mutable only by the owning agent (`caller_agent_id == scope_id`) or human IPC audit. |
| `shared` | `'global'`, `<project_scope_id>`, or `'shared:<project_scope_id>'` | Requires explicit shared scope grant + matching workspace context; never inferred from co-location. |

---

## 3. Revision, Optimistic Concurrency & Approval State Machine

- Every committed memory row carries `revision >= 1` and canonical SHA-256 `normalized_hash` over `(category, normalized_title, normalized_content)`.
- Every change appends an immutable row to `memory_revisions` (`create`, `patch`, `archive`, `supersede`, `delete`, `restore`).
- `patch`, `archive`, and `supersede` reject stale edits whenever `expected_revision` or `expected_hash` mismatches current state.
- Conflicting truths use `supersede`, setting `review_status = 'superseded'` and `superseded_by = <new_memory_id>` while preserving historical audit revisions.
- **FTS5 Sync Triggers:** `memory_fts_ai`, `memory_fts_ad`, `memory_fts_au_del`, `memory_fts_au_ins` filter `WHEN review_status = 'active' AND deleted_at IS NULL`, immediately purging archived, superseded, and deleted entries from `memory_fts`. When `sqlite_fts5_available == false`, `search_memories_conn` falls back to escaped `LIKE` matching.
- **Candidate Approval Binding:** `memory_candidates` stores `change_digest = sha256(operation | target_memory_id | target_revision | target_hash | scope_type | scope_id | category | normalized_hash)`. `decide_memory_candidate_conn` rejects agent self-approval (`decided_by == proposer_agent_id`, `decided_by.starts_with("agent:")`, or `!is_human_caller`), expired candidates, security-rejected items, and digest mismatches.

---

## 4. Relevance Ranking, Security Scan & Optional Embeddings

- **Deterministic Baseline Score (`compute_memory_rank_score`):**
  `0.45 * bm25_norm + 0.18 * scope_weight + 0.12 * category_weight + 0.10 * trust_weight + 0.10 * exp(-age_days / 90) + 0.05 * exact_title_bonus`.
  `extraction_confidence` is explicitly isolated from `trust_weight`.
- **Optional Embeddings (`EmbeddingProvider`):** Defaults to `DisabledEmbeddingProvider`. Local or consent-gated gateway embeddings validate `(model_id, dimensions)` consistency in `memory_embeddings`, exclude `sensitivity = 'restricted'` from remote embedding, and degrade cleanly to pure `fts5_bm25` on failure.
- **Security Scanner (`memory_security.py`):** Scans memory proposals and skills for API keys/tokens, PEM private keys, Unicode bidi/zero-width overrides, control chars, and prompt-injection imperatives; tags injected context in `<untrusted_memory_context ...>` delimiters.
- **Reflection & Consolidation (`reflection_service.py`):** Opt-in (`ReflectionConfig.enabled = False` by default), deduplicated per `task_id:run_id`, skips honestly when disabled or unconfigured, never runs an always-on daemon, and stages consolidation proposals non-destructively.
