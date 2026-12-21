# ADR-0002: Persistence Owner, Schema Migrations & Memory Storage

- **Status:** Accepted (Phase 0 Architecture Lock)
- **Date:** 2026-12-13
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md)

---

## Context

Code inspection of `client/atelier-planner/src-tauri/src/lib.rs`, `client/atelier-planner/src/platform/desktopBridge.ts`, and `%APPDATA%\com.atelieros.desktop\atelieros.db` established:
1. Rust `rusqlite` (`0.43`, bundled SQLite) is the **sole active owner** of `atelieros.db` (`WAL` mode, `5s` busy timeout, `synchronous = NORMAL`). `@tauri-apps/plugin-sql` (`sqlx`) was already removed in v1.1 (`tauri.conf.json:49` retains only an unused `"sql": { "preload": [] }` block).
2. Existing tables are `schema_meta`, `workspaces`, `workspace_backups`, and `app_settings`. Host verification on 2026-12-13 confirmed `default` workspace (`atelier-starter-v1`, `293` items, checksum `d654eb25`) and `8` settings rows.
3. Three persistence hardening gaps exist in current code:
   - `desktopBridge.ts` computes `computeRecordChecksum()` (`FNV-1a 32-bit`) on `upsertWorkspaceRow()` (`line 114`), but `bootstrapDesktopPersistence()` (`lines 247-258`) neither selects nor validates `checksum` on read.
   - `parseWorkspaceRecord()` (`workspacePersistence.ts:113-162`) accepts empty `items: []` without triggering backup recovery.
   - `bootstrapDesktopPersistence(2500)` races SQLite hydration against a `2.5s` timeout (`desktopBridge.ts:288-296`).
4. `python_engine/graph.py` currently attempts module-import connections to Redis (`:6379`), Qdrant (`:6333`), and Neo4j (`:7687`), falling back to in-memory dummy 4-D vectors or no-op warnings.

---

## Decision

1. **Single Authoritative SQLite Owner (`rusqlite` in Rust host)**
   - Rust (`src-tauri`) remains the **single schema migration owner and primary writer** for `%APPDATA%\com.atelieros.desktop\atelieros.db`.
   - WebView JS (`desktopBridge.ts`) continues calling typed Tauri commands only (never raw SQL).
   - The Python Core Engine sidecar **must not** open a second independent read-write connection to `atelieros.db` with competing DDL/migrations. Python persists runtime state either:
     - Through typed local persistence RPC calls to the Rust DB owner (preferred for canonical `agents`, `agent_sessions`, `tasks`, `process_runs`, `provider_configs`, `approval_requests`, `execution_events`), **or**
     - Via a dedicated append-only runtime telemetry/FTS store (`atelier_runtime.db` in the same resolved app directory, with explicit Rust-coordinated backup hooks) **only** if high-throughput event logging benchmarks show IPC contention. Canonical agent/task/session state stays in `atelieros.db` behind one writer queue/connection pool.

2. **Forward-Only Versioned SQLite Migrations (`schema_meta` + `schema_migrations`)**
   - Preserve existing `workspaces`, `workspace_backups`, `app_settings`, `schema_meta`, and any legacy `_sqlx_migrations` tables untouched (guaranteed by `v1_0_0_database_upgrades_without_data_loss_and_csp_restricts_ports`).
   - Add an idempotent Rust migration runner (`MIGRATIONS: &[(i64, &str, &str)]`) recording checksums and timestamps in `schema_migrations` inside transactions:
     - **Migration `v2` (Phase 1 Scope Only):** Create `schema_migrations` and `provider_configs`. Do **not** create unimplemented Phase 2–3 tables prematurely.
     - **Migrations `v3+` (Phases 2–3 Scope):** Add `agent_sessions`, `process_runs`, `execution_events`, `agents`, `tasks`, and `approval_requests` when those phases ship.
   - Automatic `VACUUM INTO` pre-migration snapshot in `<db_dir>/backups/atelieros-pre-migration-v{N}-{ts}.db` (verifying backup integrity before mutating schema, never overwriting existing backups) before applying any pending migration.
   - Preserve Starter Workspace v1 (`291` manifest items / all `293` live DB items) and fix `checksum` verification + non-empty workspace recovery semantics in `bootstrapDesktopPersistence()` (never flagging an intentionally empty custom workspace as corrupt solely for `items.length === 0`, while validating checksum integrity and Starter invariants).

3. **Canonical State vs. Append-Only Event Log**
   - **Canonical current state** (`agents`, `agent_sessions`, `tasks`, `process_runs`, `provider_configs`, `approval_requests`) is persisted transactionally on every state transition.
   - **Append-only `execution_events`** records bounded payloads (`<= 16 KiB` per event, redacted secrets) for history replay, diagnostics, and audit trails — never as the sole source of current lifecycle status.
   - **Terminal output buffering:** Live PTY byte chunks coalesce in memory and persist as bounded session transcript chunks (`max_bytes` / rotation cap per session) rather than writing one SQLite row per byte/token.

4. **Local-First Memory Before Docker Services**
   - Phase 0–6 agent/shared memory uses **Markdown files** under `<app_data_dir>/memory/` (per-agent and shared scopes with explicit provenance metadata) + **SQLite FTS5** full-text indexing.
   - Redis, Qdrant, and Neo4j in `docker-compose.yml` remain **strictly optional developer extensions**, never required for desktop boot or Phase 0–4 functionality. Module-level import connections in `python_engine/graph.py` must be converted to lazy, opt-in adapters.

---

## Consequences

- **Positive:** Zero `SQLITE_BUSY` multi-writer races between Rust and Python; guaranteed upgrade safety for live `v1.0.0`–`v1.2.2` users (`%APPDATA%\com.atelieros.desktop\atelieros.db`); zero Docker requirement for desktop users.
- **Negative / Trade-off:** Python sidecar writes to canonical tables traverse local Rust IPC (must be batched/measured for event throughput in Phase 2/3 benchmarks).
- **Compliance Check:** Preserves `AGENTS.md` guardrail on `%APPDATA%\com.atelieros.desktop\atelieros.db` and Starter Workspace v1 invariants.
