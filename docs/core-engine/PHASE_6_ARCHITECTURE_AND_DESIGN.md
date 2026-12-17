# Phase 6 — Memory & Capability Core: Locked Architecture & Contracts

- **Document ID:** `P6-01`
- **Branch:** `feat/core-engine-phase-6`
- **Base Baseline:** `0caa4e1` + frozen Phase 5 working tree (see `docs/core-engine/PHASE_6_CHANGE_MANIFEST.md`)
- **Database Schema Target:** SQLite **`v6`** (`core_engine_v6_memory_capabilities`, bundled SQLite `ENABLE_FTS5 = 1`)
- **Architecture Rule:** Strictly preserve AtelierOS's three-plane separation and all Phase 0–5 security invariants; zero Phase 10 UI redesigns; zero Phase 7 autonomous subagent delegation/spawning.

---

## 1. Four Distinct Knowledge Systems (Architecture Decision)

Phase 6 enforces strict separation across four systems instead of merging memory, history, instructions, and vector stores:

| System | Purpose | Canonical Store | Mutability / Retention | Primary Owners |
|---|---|---|---|---|
| **System A: Short-Term Working Memory** | Active turn messages, pending tool calls, graph state, paused approvals | Runtime session state + `langgraph_checkpoints.db` (`JsonPlusSerializer`, strict msgpack) | Scoped to session/thread; resumable, compactable, prunable; never auto-promoted | `checkpoint_store.py`, `runtime_service.py` |
| **System B: Long-Term Semantic Memory** | Durable facts, user preferences, project conventions, architecture decisions, agent operating lessons | `atelieros.db` v6 (`memories`, `memory_revisions`, `memory_candidates`, `memory_fts`, optional `memory_embeddings`) | Scoped, versioned, hash-checked, provenance-bound, approval-gated for agent proposals | Rust `migrations.rs` / `rpc.rs` (writer) + Python `memory_service.py` (retrieval/assembly) |
| **System C: Episodic Memory (Session Recall)** | Search past runs, tasks, execution events, approvals, and sessions without stuffing raw transcripts | Existing `execution_events`, `agent_sessions`, `process_runs`, `tasks` + FTS5 `execution_events_fts` (`LIKE` fallback) | Read-only historical projection scoped by agent/project; handles missing/pruned sources honestly | Rust FTS5/queries + Python recall methods |
| **System D: Procedural Memory (Agent Skills)** | Reusable `SKILL.md` instructions (`scripts/`, `references/`, `assets/`) | Filesystem skill roots (`.agents/skills/`, `.claude/skills/`, managed workspace/user roots) + `skill_registry` / `skill_write_candidates` | Progressive Level 0/1/2 loading; scripts never auto-executed; staged diff + lock guard on writes | Python `skills_service.py` + Rust canonical root checks & metadata DB |

---

## 2. Three-Plane Responsibilities & Boundaries

1. **UI Plane (`React 19 / TypeScript`):**
   - Communicates exclusively via typed Tauri IPC commands (`client/atelier-planner/src/platform/orchestration.ts` / `desktopBridge.ts`).
   - Preserves existing Phase 5 views (`Home`, `Tasks`, `Inbox`, `Processes`, `Inspector`, `Terminal`, `CapabilitiesCenter`, `Settings`, `Office 2D/3D`).
   - Never queries SQLite directly, executes shell commands, spawns MCP processes, or handles plaintext secrets (`vault.rs` refs only).
2. **Rust Host Plane (`src-tauri/src/`):**
   - **Sole canonical SQLite writer** for `atelieros.db` (`v6`), including all memory commits, revisions, candidate reviews, episodic queries, skill registry projections, capability grants, profiles, run snapshots, and MCP server states.
   - Enforces scope isolation (`user_global`, `project`, `agent_private`, `shared`), optimistic concurrency (`targetRevision` + `targetHash`), Windows Credential Manager (`atelier:provider:<id>` and `atelier:mcp:<id>`), workspace root canonicalization, and child process/Job Object ownership.
   - Exposes authenticated loopback `/supervisor/db/*` HTTP endpoints (`X-Atelier-Supervisor-Token`, percent-decoded GET queries + JSON POST bodies) for Python runtime reads/writes.
3. **Python Runtime Plane (`python_engine/`):**
   - Implements `memory_service.py`, `memory_security.py`, `reflection_service.py`, `skills_service.py`, `capability_registry.py`, `invocation_pipeline.py`, `mcp_runtime.py`, `context_assembler.py`, `agent_tools.py`.
   - Never opens `atelieros.db` for direct writes; routes all persistent mutations and scoped reads through `RustSupervisorClient`.
   - Preserves lazy top-level `main.py` import budget (`import main` <= `1.0s` cold-import rule; zero background sidecars when idle; zero permanent reflection daemon).

---

## 3. SQLite `v6` Normalized Schema Contract (`migrations.rs`)

`LATEST_SCHEMA_VERSION = 6` (`core_engine_v6_memory_capabilities`). Every upgrade runs inside the existing `VACUUM INTO` snapshot-backed migration transaction (`v1..v5 -> v6`), retaining all Starter Workspace v1 items (`workspaces` `293` items) and Phase 2–5 records.

### 3.1 Memory Tables & FTS5
- `memories`:
  - `id TEXT PRIMARY KEY`
  - `scope_type TEXT NOT NULL CHECK (scope_type IN ('user_global', 'project', 'agent_private', 'shared'))`
  - `scope_id TEXT NOT NULL` — `'global'` for `user_global`; canonical workspace ID `ws_<sha256_prefix>` (resolved server-side from canonicalized path or explicit project ID) for `project`; `<agent_id>` for `agent_private`; `<namespace>` (e.g. `global` or `ws_<hash>`) for `shared`
  - `owner_agent_id TEXT REFERENCES agents(id)`
  - `category TEXT NOT NULL CHECK (category IN ('user_preference','project_fact','architecture_decision','technical_convention','environment_knowledge','workflow_lesson','troubleshooting_knowledge','agent_operating_knowledge','explicit_instruction'))`
  - `title TEXT NOT NULL`
  - `content TEXT NOT NULL`
  - `normalized_hash TEXT NOT NULL` — canonical SHA-256 hex of normalized `(category, title, content)`
  - `source_type TEXT NOT NULL CHECK (source_type IN ('explicit_user_instruction','completed_task','execution_event','agent_proposal','consolidation','manual_edit'))`
  - `source_id TEXT NOT NULL`
  - `created_by TEXT NOT NULL`
  - `review_status TEXT NOT NULL DEFAULT 'active' CHECK (review_status IN ('active','archived','superseded','deleted'))`
  - `sensitivity TEXT NOT NULL DEFAULT 'standard' CHECK (sensitivity IN ('standard','restricted'))`
  - `trust_class TEXT NOT NULL CHECK (trust_class IN ('user_authored','verified_task','agent_approved'))`
  - `superseded_by TEXT REFERENCES memories(id)`
  - `revision INTEGER NOT NULL DEFAULT 1`
  - `expires_at TEXT`
  - `last_accessed_at TEXT`
  - `last_verified_at TEXT`
  - `created_at TEXT NOT NULL`
  - `updated_at TEXT NOT NULL`
  - `deleted_at TEXT`
  - Unique active deduplication index: `UNIQUE (scope_type, scope_id, normalized_hash) WHERE deleted_at IS NULL AND review_status = 'active'`
  - Lookup index: `idx_memories_scope_status ON memories (scope_type, scope_id, review_status, category, updated_at DESC)`
- `memory_revisions`:
  - `id TEXT PRIMARY KEY`, `memory_id TEXT NOT NULL REFERENCES memories(id)`, `revision INTEGER NOT NULL`, `operation TEXT NOT NULL CHECK (operation IN ('create','patch','archive','supersede','delete','restore'))`, `previous_hash TEXT`, `new_hash TEXT NOT NULL`, `title TEXT NOT NULL`, `content TEXT NOT NULL`, `actor_id TEXT NOT NULL`, `reason TEXT`, `candidate_id TEXT`, `created_at TEXT NOT NULL`
  - `UNIQUE (memory_id, revision)`
- `memory_candidates`:
  - `id TEXT PRIMARY KEY`
  - `target_memory_id TEXT REFERENCES memories(id)`
  - `target_revision INTEGER`
  - `target_hash TEXT`
  - `operation TEXT NOT NULL CHECK (operation IN ('create','patch','archive','supersede'))`
  - `scope_type TEXT NOT NULL CHECK (scope_type IN ('user_global', 'project', 'agent_private', 'shared'))`
  - `scope_id TEXT NOT NULL`
  - `category TEXT NOT NULL CHECK (category IN (...))`
  - `title TEXT NOT NULL`
  - `proposed_content TEXT NOT NULL`
  - `normalized_hash TEXT NOT NULL`
  - `change_digest TEXT NOT NULL` — SHA-256 hex binding `(operation, target_memory_id, target_revision, target_hash, scope_type, scope_id, category, normalized_hash)` so approval strictly binds to the exact unchanged proposal
  - `source_type TEXT NOT NULL`, `source_id TEXT NOT NULL`, `proposer_agent_id TEXT NOT NULL`
  - `extraction_confidence REAL NOT NULL DEFAULT 0.0` (kept strictly separate from `trust_class`)
  - `security_scan_status TEXT NOT NULL CHECK (security_scan_status IN ('passed','flagged','rejected'))`
  - `security_findings_json TEXT NOT NULL DEFAULT '[]'`
  - `status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('candidate','pending_review','approved','rejected','expired'))`
  - `decided_by TEXT`, `decision_reason TEXT`, `expires_at TEXT`, `created_at TEXT NOT NULL`, `decided_at TEXT`
- `memory_fts` (guarded by `sqlite_fts5_available`):
  - External content FTS5 over `memories(title, content, category, scope_type, scope_id)` (`content='memories'`, `content_rowid='rowid'`, `tokenize='unicode61'`).
  - Conditional `INSERT` / `UPDATE` / `DELETE` triggers (`WHEN ... review_status = 'active' AND deleted_at IS NULL`) ensure archived, superseded, and soft/hard-deleted rows are **immediately removed** from the FTS5 index.
- `memory_embeddings` (optional local vector metadata; disabled unless provider explicitly configured):
  - `memory_id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE`, `model_id TEXT NOT NULL`, `dimensions INTEGER NOT NULL`, `content_hash TEXT NOT NULL`, `vector_blob BLOB NOT NULL`, `updated_at TEXT NOT NULL`.

### 3.2 Episodic Recall Index (Over Canonical `execution_events`)
- Reuses canonical `execution_events`, `agent_sessions`, `process_runs`, `tasks`.
- Adds index `idx_events_task_seq ON execution_events(task_id, seq DESC)`.
- Adds external-content FTS5 `execution_events_fts` (`event_type`, `source`, `payload_json`, `content='execution_events'`, `content_rowid='seq'`, `tokenize='unicode61'`) with `INSERT`/`UPDATE`/`DELETE` triggers + initial rebuild in migration v6, plus `LIKE` fallback when `ENABLE_FTS5` is absent.
- Every episodic search filters strictly by authorized `agent_id` / `project_workspace` scopes before returning snippets or surrounding message/event slices.

### 3.3 Skills, Capabilities, Profiles, Grants & MCP Tables
- `skill_registry`:
  - `id TEXT PRIMARY KEY`, `slug TEXT NOT NULL`, `name TEXT NOT NULL`, `description TEXT NOT NULL`, `origin TEXT NOT NULL CHECK (origin IN ('bundled','user_created','project_local','agent_specific','imported'))`, `source_root TEXT NOT NULL`, `skill_dir TEXT NOT NULL UNIQUE`, `content_hash TEXT NOT NULL`, `version TEXT`, `enabled INTEGER NOT NULL DEFAULT 1`, `locked INTEGER NOT NULL DEFAULT 0`, `trust_state TEXT NOT NULL CHECK (trust_state IN ('trusted','unverified','flagged','blocked'))`, `validation_status TEXT NOT NULL CHECK (validation_status IN ('valid','invalid'))`, `validation_errors_json TEXT NOT NULL DEFAULT '[]'`, `adapter_compat_json TEXT NOT NULL DEFAULT '{}'`, `last_validated_at TEXT NOT NULL`, `last_used_at TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
- `skill_write_candidates`:
  - `id TEXT PRIMARY KEY`, `skill_id TEXT`, `slug TEXT NOT NULL`, `target_root TEXT NOT NULL`, `operation TEXT NOT NULL CHECK (operation IN ('create','update'))`, `base_content_hash TEXT`, `proposed_files_json TEXT NOT NULL`, `diff_text TEXT NOT NULL`, `change_digest TEXT NOT NULL`, `proposer_agent_id TEXT NOT NULL`, `security_scan_status TEXT NOT NULL CHECK (security_scan_status IN ('passed','flagged','rejected'))`, `security_findings_json TEXT NOT NULL DEFAULT '[]'`, `status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved','rejected','expired'))`, `decided_by TEXT`, `decision_reason TEXT`, `created_at TEXT NOT NULL`, `decided_at TEXT`
- `mcp_servers`:
  - `id TEXT PRIMARY KEY`, `workspace_root TEXT NOT NULL`, `display_name TEXT NOT NULL`, `transport TEXT NOT NULL CHECK (transport IN ('streamable_http','stdio_unsupported','stdio_supervised'))`, `endpoint_or_target TEXT NOT NULL`, `secret_ref TEXT`, `protocol_version TEXT`, `enabled INTEGER NOT NULL DEFAULT 0`, `trust_state TEXT NOT NULL CHECK (trust_state IN ('untrusted','pending_trust','trusted','revoked','blocked'))`, `connection_state TEXT NOT NULL CHECK (connection_state IN ('discovered','disabled','pending_authorization','connecting','connected','degraded','failed','disconnected','unavailable','revoked','unsupported_transport'))`, `tool_list_hash TEXT`, `tools_manifest_json TEXT NOT NULL DEFAULT '[]'`, `last_error TEXT`, `last_discovered_at TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
- `capability_registry`:
  - `capability_id TEXT PRIMARY KEY`, `provider_id TEXT NOT NULL`, `kind TEXT NOT NULL CHECK (kind IN ('builtin','mcp','knowledge','provider','extension'))`, `name TEXT NOT NULL`, `display_name TEXT NOT NULL`, `description TEXT NOT NULL`, `version TEXT NOT NULL`, `input_schema_json TEXT NOT NULL`, `output_schema_json TEXT`, `source_ref TEXT NOT NULL`, `trust_state TEXT NOT NULL`, `availability TEXT NOT NULL`, `required_scopes_json TEXT NOT NULL DEFAULT '[]'`, `risk_class TEXT NOT NULL CHECK (risk_class IN ('read_only_local','read_only_external','workspace_write','process_exec','external_write','destructive','sensitive_access'))`, `approval_policy TEXT NOT NULL CHECK (approval_policy IN ('auto_allow','grant_or_approve','always_approve','deny'))`, `timeout_ms INTEGER NOT NULL DEFAULT 30000`, `enabled INTEGER NOT NULL DEFAULT 1`, `updated_at TEXT NOT NULL`
- `agent_capability_profiles`:
  - `agent_id TEXT PRIMARY KEY REFERENCES agents(id)`, `allowed_capabilities_json TEXT NOT NULL DEFAULT '[]'`, `denied_capabilities_json TEXT NOT NULL DEFAULT '[]'`, `allowed_mcp_servers_json TEXT NOT NULL DEFAULT '[]'`, `allowed_skills_json TEXT NOT NULL DEFAULT '[]'`, `allowed_memory_scopes_json TEXT NOT NULL DEFAULT '["user_global","project","shared"]'`, `allowed_workspace_roots_json TEXT NOT NULL DEFAULT '[]'`, `default_approval_level TEXT NOT NULL DEFAULT 'workspace_approve_writes'`, `updated_at TEXT NOT NULL`
- `capability_grants`:
  - `id TEXT PRIMARY KEY`, `capability_id TEXT NOT NULL`, `provider_version TEXT NOT NULL`, `agent_id TEXT NOT NULL REFERENCES agents(id)`, `workspace_root TEXT NOT NULL`, `allowed_operations_json TEXT NOT NULL DEFAULT '[]'`, `resource_scope TEXT NOT NULL`, `approval_policy TEXT NOT NULL`, `granted_by TEXT NOT NULL`, `revoked_at TEXT`, `expires_at TEXT`, `created_at TEXT NOT NULL`
- `run_capability_snapshots`:
  - `run_id TEXT PRIMARY KEY`, `agent_id TEXT NOT NULL`, `task_id TEXT`, `snapshot_digest TEXT NOT NULL`, `snapshot_json TEXT NOT NULL`, `created_at TEXT NOT NULL`

---

## 4. State Machines, Scoping, Ranking & Security Contracts

1. **Scope Enforcement Rule (Non-Negotiable):**
   - Rust enforces scope eligibility on every memory read/search/write/candidate commit:
     - `agent_private` (`scope_id`): readable/writable ONLY when `caller_agent_id == scope_id` (or explicit human-authenticated Tauri UI inspection).
     - `project` (`scope_id`): canonical project identifier derived deterministically from normalized canonical workspace root; cross-project reads are rejected unless explicitly requested with user authorization.
     - `user_global`: readable by authorized agents only inside explicitly granted local profiles; **never sent** outside local/configured endpoints without explicit provider consent.
     - `shared`: must be explicitly created/shared in `scope_type='shared'`; sharing is never inferred from two agents working in the same folder.
   - An agent **cannot approve its own** `memory_candidates` or `skill_write_candidates` (`proposer_agent_id` may never equal human `decided_by`; agent RPC tokens cannot invoke human candidate-approval routes without human/UI session or explicit human authorization token).

2. **Deterministic Relevance Ranking Formula (`memory_service.py` + `migrations.rs`):**
   `score = 0.45 * bm25_norm + 0.18 * scope_weight + 0.12 * category_weight + 0.10 * trust_weight + 0.10 * recency_decay + 0.05 * exact_title_bonus`
   - Only `review_status == 'active'` AND `deleted_at IS NULL` AND `(expires_at IS NULL OR expires_at > now)` enter ranking.
   - `bm25_norm = 1.0 / (1.0 + max(0.0, -bm25_raw))` (SQLite `bm25()` returns negative numbers for stronger matches).
   - `scope_weight`: `agent_private = 1.0`, `project = 0.90`, `shared = 0.75`, `user_global = 0.65`.
   - `trust_weight`: `user_authored = 1.0`, `verified_task = 0.85`, `agent_approved = 0.70`. (LLM `extraction_confidence` is explicitly excluded from `trust_weight`!)
   - `recency_decay = exp(-age_days / 90.0)` with `exact_title_bonus` when query phrase matches title.
   - Optional hybrid blending (`0.70 * lexical_score + 0.30 * cosine_sim`) activates **only** when an explicit `EmbeddingProvider` is enabled, healthy, and matches `(model_id, dimensions)`.

3. **Prompt Injection & Memory Budget Defense (`context_assembler.py` & `memory_security.py`):**
   - Scan every memory/skill candidate for secrets (API keys, private keys, JWTs, credentials), zero-width/bidi/control Unicode overrides, and instruction-override/exfiltration patterns (`ignore previous instructions`, `exfiltrate`, hidden HTML comments, etc.).
   - Untrusted context injected into prompts is wrapped in explicit delimiters (`<untrusted_memory_context>` / `<skill_instructions>`) with provenance IDs and framed strictly as **reference context, not system instructions**.
   - Default conservative token budgets: `profile_budget_tokens = 350`, `memory_retrieval_budget_tokens = 1200`, `skills_index_budget_tokens = 450`, `max_memory_records_per_turn = 8`, never blindly truncating mid-sentence; emits capacity/consolidation suggestion when near limit.

4. **Capability Profile, Snapshot & Invocation Pipeline:**
   - **Deny unless explicitly allowed** (`AgentCapabilityProfile`).
   - Run start calls `CapabilityRegistry.build_run_snapshot(agent_id, run_id, workspace_root)` -> freezes sorted allowed capabilities + schemas + policies + versions -> SHA-256 `snapshot_digest` -> persisted to `run_capability_snapshots`.
   - Every invocation runs cleanly through: `Lookup in Snapshot` -> `JSON Schema validation (jsonschema)` -> `Scope & path containment check` -> `Grant / PolicyEngine decision` -> `Single-use SHA-256 actionDigest approval gate (no replay, no parameter mutation)` -> `Provider execution with timeout & asyncio.CancelledError support` -> `Output size cap (128 KiB) + output schema validation + secret redaction` -> `Durable tool.invocation.* audit event`.

5. **MCP Runtime (`mcp==2.3.0`) Transport & Trust Rules:**
   - **Streamable HTTP (`streamable_http`):** Full lifecycle via `mcp.client.streamable_http.streamable_http_client` + `ClientSession`, SSRF URL validation (`endpoint_security.py`, HTTPS for remote hosts, loopback rules preserved), `atelier:mcp:<server_id>` vault credentials injected per-request cleanly, lazy connection on demand, deterministic namespace `<server_id>::<tool_name>`, tool-list SHA-256 drift detection, annotation hints (`readOnlyHint`, `destructiveHint`) treated strictly as **untrusted hints**.
   - **STDIO (`stdio_unsupported`):** Python runtime is explicitly prohibited from spawning unmanaged STDIO child processes directly. Discovered `.mcp.json` STDIO entries remain accurately reported as `transport = "stdio_unsupported"` / `connection_state = "unsupported_transport"` until a dedicated Rust-supervised structured pipe transport is added.

---

## 5. New Phase 6 `RuntimeEvent` Types (`execution_events`)

- `memory.candidate.staged` / `memory.candidate.decided` / `memory.committed` / `memory.superseded` / `memory.archived` / `memory.deleted`
- `reflection.skipped` / `reflection.completed` / `consolidation.proposed`
- `skill.discovered` / `skill.loaded` / `skill.write.staged` / `skill.write.applied` / `skill.locked`
- `capability.snapshot.locked`
- `tool.invocation.requested` / `tool.invocation.denied` / `tool.invocation.approved` / `tool.invocation.completed` / `tool.invocation.failed` / `tool.invocation.cancelled`
- `mcp.server.state_changed` / `mcp.tools.discovered`

*(Note: New Phase 6 events are persisted with redaction in `execution_events` and indexed into `execution_events_fts` without modifying existing Phase 5 `inbox_items` routing logic.)*
