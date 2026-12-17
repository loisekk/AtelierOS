# P6-00 — Baseline & Phase 5 Architecture Audit

- **Audit Date:** 2026-12-15
- **Active Branch / `HEAD`:** `feat/core-engine-phase-5` at `0caa4e1` (`feat(core-engine): complete Phase 4 operational inspector, multi-session terminal, and capabilities center`)
- **Remote `origin`:** `https://github.com/loisekk/AtelierOS.git`
- **Target Phase 6 Branch (DEFERRED):** `feat/core-engine-phase-6` *(not created yet per Section 1.2 P5 protection gate)*
- **Gate Verdict:** **STOP BEFORE `P6-01` / BRANCH CREATION** — Phase 5 (`24` modified tracked files + `9` new Phase 5 untracked files) is completely uncommitted on `feat/core-engine-phase-5` (`0` files staged) and directly overlaps the Rust, Python, SQLite, and TypeScript contracts Phase 6 must extend.

---

## 1. Git Working Tree Inventory (P5 Protection Gate)

Verified via `git branch -a`, `git status --short --untracked-files=all`, `git diff --cached --stat`, and `git diff --numstat`:

- **Staged files (`git diff --cached --stat`):** `0`
- **Deleted tracked files:** `0`
- **Total working-tree entries:** `57` (`24` modified tracked + `33` untracked: `9` Phase 5 files, `13` pre-existing protected user files, and `11` transient screenshot/benchmark files/dirs expanded to `24` files under `test-results/`)
- **Target branch `feat/core-engine-phase-6`:** Not present (`git branch -a`).

### 1.1 Modified Tracked Phase 5 Files (`24` files, `+4,644 / -1,275`)

| File | `+Ins` | `-Del` | Role in Phase 5 & Phase 6 Overlap Risk |
|---|---:|---:|---|
| `client/atelier-planner/scripts/test-phase4-ui-contracts.ts` | 224 | 1 | Contract checks for `phase4Contracts`, `appearanceSettings`, `extractAgentUsageLedger` |
| `client/atelier-planner/src-tauri/src/lib.rs` | 984 | 2 | **High overlap:** `63` Tauri IPC handlers, `ALLOWED_SETTING_KEYS`, `capabilities_scan_workspace` |
| `client/atelier-planner/src-tauri/src/migrations.rs` | 1,103 | 75 | **High overlap:** `LATEST_SCHEMA_VERSION = 5`, `tasks`/`inbox_items` FTS5, `process_runs` |
| `client/atelier-planner/src-tauri/src/runtime_supervisor/rpc.rs` | 55 | 4 | **High overlap:** `/supervisor/db/*` single-writer SQLite HTTP RPC |
| `client/atelier-planner/src/app/App.tsx` | 148 | 692 | Hosts `WorkspaceStageHost`, `LeftPanel`, `RightPanel` |
| `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx` | 27 | 14 | 11-section operational inspector (`embedded` mode) |
| `client/atelier-planner/src/features/workspace/components/AgentOrchestrationWorkspace.tsx` | 34 | 21 | Agents & Approvals workspace (`embedded` mode) |
| `client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx` | 35 | 20 | **Overlap:** renders `mcp`, `skills`, `tools`, `memory`, `agent` capability views |
| `client/atelier-planner/src/features/workspace/components/LeftPanel.tsx` | 407 | 204 | Unified expandable `Home` organizer (`A–E`), unread Inbox badge |
| `client/atelier-planner/src/features/workspace/components/RightPanel.tsx` | 360 | 164 | Command Desk dispatch (`upsertTask` + `dispatchOrchestratorTask`) + Company Status |
| `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` | 21 | 8 | Multi-session ConPTY + ACP terminal (`embedded` mode) |
| `client/atelier-planner/src/features/workspace/phase4Contracts.ts` | 489 | 28 | **Overlap:** `HOME_NAV_GROUPS`, session lifecycle, OTel GenAI usage ledger |
| `client/atelier-planner/src/platform/desktopBridge.ts` | 1 | 0 | Adds `atelier.appearance.v1` to `DESKTOP_SETTING_KEYS` |
| `client/atelier-planner/src/platform/orchestration.ts` | 306 | 0 | **Overlap:** typed IPC wrappers for tasks, inbox, process runs, workspace capabilities |
| `client/atelier-planner/src/platform/runtimeSupervisor.ts` | 9 | 1 | Lazy `fetchRuntimeCapabilities` guard (`sidecar_status` check) |
| `client/atelier-planner/src/styles/fonts.css` | 8 | 0 | Imports `@fontsource/jetbrains-mono` weight `700` alongside `400/500/600` |
| `client/atelier-planner/src/styles/index.css` | 170 | 8 | Dedicated workspace shell CSS & `.status-stat-row` layout |
| `docs/core-engine/03_PERFORMANCE_BASELINE.md` | 19 | 0 | Phase 5 Section 7 desktop benchmark table |
| `python_engine/lifecycle.py` | 29 | 0 | **Overlap:** `LifecycleStore`, task/agent state machines, `projectWorkspace` |
| `python_engine/orchestrator.py` | 51 | 7 | **Overlap:** Direct vs LangGraph execution split, `latestRunId`, `taskId` |
| `python_engine/runtime_service.py` | 14 | 2 | **Overlap:** `RuntimeSessionManager`, `PERSISTED_AUDIT_EVENT_TYPES`, `taskId` |
| `python_engine/supervisor_client.py` | 67 | 0 | **Overlap:** `RustSupervisorClient` async RPC client for `/supervisor/db/*` |
| `python_engine/test_lifecycle_p3_01.py` | 12 | 0 | Phase 5 `taskId` & `latestRunId` lifecycle checks |
| `scripts/verify_p4_desktop_ui.py` | 71 | 24 | Updated Playwright selectors for Phase 5 dedicated shell |

### 1.2 New Untracked Phase 5 Files (`9` files)

1. `client/atelier-planner/public/licenses/JETBRAINS_MONO_OFL_1.1.txt`
2. `client/atelier-planner/src/features/workspace/appearanceSettings.ts`
3. `client/atelier-planner/src/features/workspace/components/InboxWorkspace.tsx`
4. `client/atelier-planner/src/features/workspace/components/ProcessesWorkspace.tsx`
5. `client/atelier-planner/src/features/workspace/components/TasksWorkspace.tsx`
6. `client/atelier-planner/src/features/workspace/components/WorkspaceStageHost.tsx`
7. `docs/core-engine/P5-00_REPOSITORY_AND_BASELINE_AUDIT.md`
8. `docs/core-engine/PHASE_5_ARCHITECTURE_AND_DESIGN.md`
9. `docs/core-engine/PHASE_5_IMPLEMENTATION_REPORT.md`

### 1.3 Protected Pre-Existing User Assets & Transient Test Outputs

All pre-existing user assets remain untouched (`git status --porcelain -- AGENTS.md .agents/ "AtelierOS Pixel 2d-v1.png" research/`):
- `AGENTS.md` (Ponytail discipline + SQLite / Starter Workspace v1 / release guardrails)
- `AtelierOS Pixel 2d-v1.png`
- `research/atelier-starter-v1/starter_v1_walkthrough.webm`
- `10` files under `.agents/skills/` (`ponytail/{SKILL.md,LICENSE}`, `ponytail-{audit,debt,gain,help,review}/SKILL.md`, `testsprite-{ci,onboard,verify}/SKILL.md`)
- `research/munder-difflin/` (gitignored via `.gitignore`)
- Transient test outputs (`24` files under `test-results/p4-screenshots/`, `test-results/p5-bench-screenshots/`, `test-results/p5-bench-final-screenshots/`, `test-results/p5-desktop-benchmark.json`, `test-results/p5-desktop-benchmark-final.json`)

### 1.4 2D / 3D Geometry Integrity Check

- `git status --short -- client/atelier-planner/src/features/canvas client/atelier-planner/src/features/office2d` returned empty (`0` changes).
- `python scripts/validate-2d-layout.py` exited `0` (`9` checks passed, `10` rooms, `226` furniture, `8` workstations).

---

## 2. Database, Persistence & Host SQLite Audit

### 2.1 Live Host Database (`%APPDATA%\com.atelieros.desktop\atelieros.db`)

Inspected strictly read-only (`sqlite3` `file:...?mode=ro`, verified identical before and after all baseline tests):

- **Size:** `151,552` bytes
- **SHA-256:** `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`
- **Applied `schema_migrations`:** `(2, 'core_engine_v2_provider_configs')`, `(3, 'core_engine_v3_runtime_sessions')` — **live host DB is at schema `v3`** (isolated Phase 3/4/5 runs never mutated the host DB).
- **Existing tables (`11`):** `agent_sessions`, `agents`, `app_settings`, `execution_events`, `process_runs`, `provider_configs`, `schema_meta`, `schema_migrations`, `sqlite_sequence`, `workspace_backups`, `workspaces`.
- **Starter Workspace v1 invariant:** `workspaces` contains `('default', 293)`.
- **AppData directory contents (`%APPDATA%\com.atelieros.desktop`):** `.window-state.json`, `atelieros.db`, `atelieros.db-shm`, `atelieros.db-wal`, `backups/`. No `memory/` directory or `langgraph_checkpoints.db` exists on the host yet.

### 2.2 Repository Schema `v5` & FTS5 Audit (`migrations.rs` & `Cargo.lock`)

- **`LATEST_SCHEMA_VERSION = 5`** (`rusqlite` `0.43.0`, `libsqlite3-sys` `0.40.0`).
- **FTS5 Verification:** `SELECT sqlite_compileoption_used('ENABLE_FTS5'), sqlite_compileoption_used('FTS5')` returned `(1, 0)`. `migrations.rs:449` (`sqlite_fts5_available`) checks `ENABLE_FTS5 == 1 OR FTS5 == 1`, cleanly enabling FTS5 on bundled Windows SQLite builds while retaining an indexed `LIKE` fallback.
- **Schema `v2..v5` Inventory:**
  - `v2`: `schema_migrations`, `provider_configs`
  - `v3`: `agents`, `agent_sessions`, `process_runs`, `execution_events`
  - `v4`: `ALTER TABLE agents` (`parent_agent_id`, `policy_profile`, `budget_profile`, `last_transition_reason`), `tasks`, `approval_requests`
  - `v5`: `ALTER TABLE tasks` (`project_workspace`, `model_override`, `checkpoint_thread_id`, `latest_run_id`, `created_source`, `error_summary`, `reviewed_at`), `ALTER TABLE process_runs` (`parent_run_id`), `inbox_items`, and FTS5 external-content virtual tables + sync triggers `tasks_fts` and `inbox_items_fts`.
- **LangGraph Checkpoints (`python_engine/checkpoint_store.py`):** Isolated WAL database `<ATELIEROS_DATA_DIR>/langgraph_checkpoints.db` (or `%APPDATA%/com.atelieros.desktop/langgraph_checkpoints.db`) using `JsonPlusSerializer(pickle_fallback=False)` and `LANGGRAPH_STRICT_MSGPACK=true`. Must remain strictly separate from `atelieros.db` and long-term memory.
- **Legacy Docker Memory Placeholder (`python_engine/graph.py`):** Optional lazy initializers `get_redis_client()`, `get_qdrant_client()`, `get_neo4j_driver()` gated on `ATELIER_ENABLE_DOCKER_MEMORY=1` / `NEO4J_PASSWORD`. When enabled, `decompose_task` uses a hardcoded dummy 4D vector `[0.1, 0.2, 0.3, 0.4]`; when disabled (default), returns `"No prior context found."`.

---

## 3. Existing Codebase, Runtime & Obsidian Audit

### 3.1 Three-Plane State & Ownership Boundaries

1. **UI Plane (`client/atelier-planner/src/`):**
   - `platform/orchestration.ts`, `platform/runtimeSupervisor.ts`, `platform/desktopBridge.ts`, `features/workspace/phase4Contracts.ts`, `appearanceSettings.ts`: strict typed Tauri IPC wrappers; no direct SQL, no shell access, no supervisor/gateway secrets in JS.
   - `CapabilitiesCenter.tsx`: `memory` tab displays `"Vector/RAG Store Planned (Phase 6)"` with live SQLite counts (`agents`, `tasks`, `persistedSessions`); `mcp` and `skills` tabs invoke `capabilities_scan_workspace`.
   - `AgentInspectorView.tsx` & `RuntimeTerminalWorkspace.tsx`: inspect real `execution_events`, `process_runs`, `agent_sessions`, `approval_requests`, ConPTY transcripts, and separated `cliNative` vs `gatewayApi` telemetry (`Unknown` when unemitted).
   - **Phase 10 UI Rule:** No workspace layout or visual redesign in Phase 6 (`Home` organizer, `LeftPanel`, `RightPanel`, `TopBar`, `Office 2D/3D`, and existing operational layouts remain unchanged).

2. **Rust Host Plane (`client/atelier-planner/src-tauri/src/`):**
   - `lib.rs`: `63` registered Tauri commands (`tauri::generate_handler!`), `11` allowlisted `ALLOWED_SETTING_KEYS`, `scan_workspace_capabilities_dir` (scans `.agents/skills/*/SKILL.md` and `.claude/skills/*/SKILL.md`, max `60` entries / `128 KiB`, simple line parser for `name`/`description` only; parses `.mcp.json` up to `256 KiB` / `50` servers and strips `env` values to `envKeys` only).
   - `vault.rs`: Windows Credential Manager (`CredWriteW`/`CredReadW`/`CredDeleteW`) storing `AtelierOS/provider/{id}` with `atelier:provider:{id}` refs and `ZeroizingSecret`.
   - `sidecar.rs`: lazy Python FastAPI/uvicorn sidecar with CSPRNG 256-bit `ATELIER_GATEWAY_TOKEN` + scoped `ATELIER_UI_WS_TOKEN`, `1 MiB` HTTP limit, `64 KiB` WS limit, Job Object lifecycle.
   - `runtime_supervisor/`: `discovery.rs`, `environment.rs` (minimal child env allowlist scrubbing `ATELIER_*`, API keys, cloud keys), `job.rs` (`CREATE_SUSPENDED` + `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), `workspace.rs` (canonicalization + traversal/junction block), `process.rs` (2 MiB ring + rotated logs), `pty.rs` (ConPTY), `redactor.rs`, `rpc.rs` (`/supervisor/{health,clis,workspace/canonicalize,processes/*,db/*}` authenticated via `X-Atelier-Supervisor-Token`).

3. **Python Runtime Plane (`python_engine/`):**
   - Installed dependencies verified in `python_engine/venv`: `mcp==2.3.0` (`mcp-types==2.3.0`, `fastmcp==4.2.7`), `langgraph==1.2.25`, `langgraph-checkpoint==4.3.2`, `litellm==1.112.2`, `jsonschema==4.26.0`, `pydantic==2.13.4`, `httpx==0.28.1`, `httpx2==2.18.0`, `tiktoken==0.14.0`. Note: `mcp` is currently pulled transitively by `fastmcp`; Phase 6 should pin `mcp==2.3.0` explicitly in `requirements.txt`.
   - `mcp==2.3.0` provides native `mcp.Client`, `mcp.client.streamable_http.streamable_http_client`, and low-level `mcp.client.session.ClientSession` compatible with MCP `2026-07-28` (stateless header negotiation) and earlier protocol versions.
   - `endpoint_security.py`: SSRF defense (`validate_endpoint_url`, `ssrf_safe_request`) blocking cloud metadata hosts, link-local IPs, DNS rebinding to loopback, unconfirmed LAN HTTP, and cross-origin auth header leaks across redirects.
   - `runtime_service.py`: `RuntimeSessionManager` manages live ACP/NDJSON/ConPTY sessions and persists `PERSISTED_AUDIT_EVENT_TYPES` + `session_id`/`run_id`/`task_id` via `RustSupervisorClient`.
   - `orchestrator.py`: `AsyncOrchestrator` (`DEFAULT_MAX_CONCURRENT_AGENTS=2`, clamp `1..4`, queue limit `32`) routing `direct` tasks to CLI adapters and `langgraph` tasks to `compile_durable_cognitive_app(checkpointer)`.
   - `approvals.py` & `policy.py`: `ApprovalGateService` + `PolicyEngine` (`read_only`, `workspace_approve_writes`, `supervised_auto_edits`) enforcing single-use `actionDigest` SHA-256 consumption and `allow_once` only in ACP (`select_acp_permission_outcome`).
   - `verifier.py`: exit code, workspace git diff, artifact containment, and safe allowlisted test runner verification.

4. **Obsidian Vault Audit (`C:\Users\yashb\Desktop\OBSIDIAN\AtelierOS\`):**
   - Inspected `01_Core_Engine_Master_Plan.md`, `Phase_5_Tasks_Inbox_Processes.md`, `Phase_6_Memory_Capabilities.md`, `2026-12-15_Phase_5_Execution_Log.md`, `2026-12-15_Phase_5_Test_Matrix.md`, `2026-12-15_Phase_5_Benchmarks.md`, and `ADR-0001`..`ADR-0007`.
   - `Phase_6_Memory_Capabilities.md` aligns with local-first Markdown/SQLite FTS5 memory, provenance + promotion/approval gating, Context Builder telemetry/compaction, and unified Capabilities catalog under one policy gate while keeping Qdrant/Neo4j opt-in.

---

## 4. Reference Architecture Synthesis (Section 2)

| Reference | Patterns Adopted in Phase 6 | Explicitly Excluded / Adapted |
|---|---|---|
| **Hermes Agent** (`NousResearch/hermes-agent`) | Separate durable curated memory (user/project/agent) from procedural `SKILL.md` skills and FTS5 historical session recall; progressive disclosure (Level 0/1/2); staged candidate approval; prevent silent fact overwrite. | Do not use global unauthenticated `~/.hermes` writes or fixed Hermes character caps; enforce Rust canonical SQLite scopes & configurable token budgets. |
| **Munder Difflin** (`research/munder-difflin`: `HIVE.md`, `ARCHITECTURE.md`, `memory.ts`, `memoryGate.ts`, `reflect.ts`) | Per-agent vs explicitly shared team knowledge isolation; single-writer/lock discipline (`memoryGate.ts`); deterministic budget-triggered archiving/consolidation preserving source evidence (`reflect.ts`); event-plane separation. | Do not adopt Electron/Pixi/Zustand/`node-pty`, unguarded CLI `mempalace` daemon dependencies, or `MEMORY_GRAPH_SPEC.md` graph visualization UI. |
| **DeepSeek Harness** (`deepseek-ai/deepseek-harness`) | Typed capability contract (`contract` + `provider` + `consumer` seams), structured JSON Schema validation, scoped invocation pipeline, cancellation, and result recording/redaction. | Do not replace AtelierOS three-plane runtime with Node/Cordis or open dynamic plugin marketplace code execution. |
| **LangGraph** (`add-memory`, `persistence`) | Strict split between short-term thread checkpointer (`langgraph_checkpoints.db`) and cross-thread long-term namespaced memory store; context injected cleanly at graph/turn invocation. | Never merge long-term memory into `langgraph_checkpoints.db` or write directly from Python into `atelieros.db`. |
| **Agent Skills** (`agentskills.io`) | `SKILL.md` directory convention (`name` 1–64 lowercase `[a-z0-9-]` matching dir, `description` 1–1024, optional `scripts/`, `references/`, `assets/`), progressive loading. | Untrusted skills never execute `scripts/` automatically; writes staged behind validation, injection scans, lock flags, and approval. |
| **MCP `2026-07-28` & SDK v2 (`mcp==2.3.0`)** | `mcp.Client` / `streamable_http_client` supporting `2026-07-28` stateless + legacy negotiation; deterministic `server_id::tool_name` namespacing; lazy connections; metadata/annotations treated as untrusted hints. | Reject deprecated legacy HTTP+SSE for new servers; forbid unmanaged Python STDIO child spawning (STDIO requires Rust-managed structured pipe bridge or honest `unsupported_transport` state). |
| **SQLite FTS5** | Compiled-in `ENABLE_FTS5=1` external-content tables (`content=...`, `bm25()`, insert/update/delete triggers, transactional commits, `LIKE` fallback). | Zero mandatory external vector/cache DBs (no Redis/Qdrant/Postgres dependency). |

---

## 5. Target Phase 6 Data-Flow Architecture

```text
+---------------------------------------------------------------------------------+
| Plane 1: React / TypeScript UI (Preserved Phase 5 Shell; Phase 10 UI Unchanged) |
|  - Existing Task/Inbox/Processes/Inspector/Terminal/CapabilitiesCenter routes   |
|  - Typed Tauri IPC only (no SQL, no secrets, no raw process/MCP spawning)       |
+---------------------------------------+-----------------------------------------+
                                        | Typed Tauri IPC (`invoke`)
+---------------------------------------v-----------------------------------------+
| Plane 2: Rust Host & Canonical Persistence Owner (`src-tauri/src/`)             |
|  - Canonical SQLite Writer (`atelieros.db` v6, WAL, ENABLE_FTS5=1)              |
|    * Memory: `memories`, `memory_revisions`, `memory_candidates`, `memory_fts`  |
|    * Episodic Recall: `execution_events_fts` (over `execution_events` rows)     |
|    * Skills & Capabilities: `skill_registry`, `skill_write_candidates`,         |
|      `agent_capability_profiles`, `capability_grants`, `mcp_servers`              |
|  - Windows Credential Manager (`vault.rs`, `atelier:provider:*` / `atelier:mcp:*`)|
|  - Workspace Canonicalizer + Safe File Root Isolation + Transcript Redactor     |
|  - Native Process Supervisor (`runtime_supervisor/`) + Job Objects + RPC        |
+---------------------------------------+-----------------------------------------+
                                        | Authenticated Loopback RPC
                                        | (`X-Atelier-Supervisor-Token`)
+---------------------------------------v-----------------------------------------+
| Plane 3: Python Agent Runtime Plane (`python_engine/`)                          |
|  - `memory_service.py`: Scoped retrieval (FTS5 + optional local/gateway embed), |
|    episodic session recall, bounded prompt context assembly & untrusted tagging |
|  - `reflection_service.py`: Opt-in bounded post-run extraction, injection/secret|
|    scan, dedup, conflict check -> stages `memory_candidates` (`pending_review`) |
|  - `skills_service.py`: Agent Skills validator, Level 0/1/2 progressive loader, |
|    canonical reference reader, staged `skill_write_candidates` + lock check     |
|  - `capability_registry.py`: Typed manifests, provider interface (Built-in,     |
|    Knowledge, MCP), per-agent deny-by-default profile, immutable run snapshot   |
|  - `invocation_pipeline.py`: Lookup -> JSON Schema -> Scope -> Policy/Grant ->  |
|    Single-Use `actionDigest` -> Invoke -> Timeout/Cancel -> Redact -> Audit     |
|  - `mcp_runtime.py`: `mcp==2.3.0` Streamable HTTP client (SSRF-guarded, lazy)   |
|  - `checkpoint_store.py`: Isolated `langgraph_checkpoints.db` (System A state)  |
+---------------------------------------------------------------------------------+
```

---

## 6. Adapter Feature Compatibility Matrix (Section 1.1 & 13)

Current codebase truth audited across `python_engine/adapters/{base,acp_client,opencode,gemini,antigravity}.py`, `orchestrator.py`, and `provider_service.py`:

| Feature Flag | `gateway_api` (`LangGraph` / `ProviderGateway`) | `opencode` (`acp` primary) | `opencode` (`ndjson` / `conpty`) | `agy` (`acp` primary) | `agy` (`stream_json` / `conpty`) | `gemini_cli` (`gemini --acp` / `conpty`) |
|---|---|---|---|---|---|---|
| **Local Host Status (`2026-12-15`)** | Ready (with vault key) | Ready (`opencode.exe`) | Ready (`opencode.exe`) | Ready (`agy.EXE`) | Ready (`agy.EXE`) | `not_installed` |
| `supports_custom_context` | **Yes** (full system/message control) | **Yes** (bounded prompt context block) | **Partial** (`ndjson` prompt preamble / no structured ConPTY) | **Yes** (bounded prompt context block) | **Partial** (`stream_json` prompt / no structured ConPTY) | **Yes (ACP)** / No (ConPTY) |
| `supports_memory_context` | **Yes** (ContextBuilder) | **Yes** (bounded reference injection) | **Partial** (`ndjson` turn preamble only) | **Yes** (bounded reference injection) | **Partial** (`stream_json` turn preamble only) | **Yes (ACP)** (when installed) |
| `supports_tool_schema_injection` | **Yes** (Phase 6 capability tool loop) | **No** (CLI owns built-in tools; uses MCP) | **No** | **No** (CLI owns built-in tools; uses MCP) | **No** | **No** |
| `supports_native_mcp` | **Yes** (via Atelier `mcp_runtime.py`) | **Partial** (`session/new` `mcpServers` field; currently `[]`) | **No** (CLI config only; never silently mutated) | **Partial** (`session/new` `mcpServers` field; currently `[]`) | **No** (CLI config only) | **Partial (ACP)** (`session/new` `mcpServers`) |
| `supports_skill_injection` | **Yes** (Level 0/1/2 via ContextBuilder + tools) | **Yes** (Level 0/1 prompt injection + native `.agents/skills`) | **Partial** (`ndjson` prompt only) | **Yes** (Level 0/1 prompt injection + native `.agents/skills`) | **Partial** (`stream_json` prompt only) | **Yes (ACP)** (when installed) |
| `supports_permission_interception` | **Yes** (full Phase 6 invocation pipeline) | **Partial** (`acp_permission_hook` on ACP `request_permission`; internal non-ACP CLI tools unintercepted) | **No** (`not_intercepted_headless_or_pty`) | **Partial** (`acp_permission_hook` on ACP `request_permission`; internal non-ACP tools unintercepted) | **No** (`not_intercepted_headless_or_pty`) | **Partial (ACP)** / No (ConPTY) |
| `supports_usage_telemetry` | **Yes** (`provider_reported` LiteLLM usage) | **Yes** (`usage_update` / `step_finish.tokens`) | **Yes** (`step_finish.tokens`) | **Yes** (`usage_update` / `result.usage`) | **Yes** (`result.usage`) | **No** (`supports_usage_telemetry=False`) |
| `supports_cancellation` | **Yes** (`asyncio.Task.cancel`) | **Yes** (`session/cancel`) | **Yes** (`terminate` / `interrupt`) | **Yes** (`session/cancel`) | **Yes** (`terminate` / `interrupt`) | **Yes** (`session/cancel` / `interrupt`) |

*Honesty rule:* AtelierOS never claims per-call interception of internal CLI tools in headless (`ndjson`/`stream_json`) or interactive `conpty` modes, and never silently edits external CLI configuration files on disk.

---

## 7. Exact Forward-Only SQLite `v6` Migration Plan

- **Target Schema Version:** `LATEST_SCHEMA_VERSION = 6` (`core_engine_v6_memory_capabilities`).
- **Pre-Migration Guard:** Automatic non-overwriting `VACUUM INTO` snapshot (`atelieros-pre-migration-v6-<epoch>.db`) with `PRAGMA integrity_check` and row count checks (`workspaces`, `app_settings`) before running `MIGRATION_V6_SQL`.
- **Upgrades Required in Tests (`P6-02` & `P6-10`):** Isolated copies of **`v1`**, **`v2`**, **`v3`** (real host DB copy), **`v4`**, and **`v5`** -> **`v6`**.
- **Planned Normalized Tables (Subject to `P6-01` Design Lock):**
  1. **Long-Term Semantic Memory:**
     - `memories`: `id` (PK), `scope_type` (`user_global` | `project` | `agent_private` | `shared`), `scope_id`, `category`, `title`, `content`, `normalized_hash`, `source_type`, `source_id`, `created_by`, `review_status` (`active` | `archived` | `superseded` | `deleted`), `sensitivity` (`standard` | `restricted`), `trust_class` (`user_authored` | `verified_task` | `agent_approved`), `superseded_by` (nullable self-FK), `revision` (INTEGER NOT NULL DEFAULT 1), `expires_at`, `last_accessed_at`, `last_verified_at`, `created_at`, `updated_at`, `deleted_at`. Unique active dedup index on `(scope_type, scope_id, normalized_hash) WHERE deleted_at IS NULL AND review_status = 'active'`.
     - `memory_revisions`: `id` (PK), `memory_id` (FK -> `memories.id`), `revision` (INTEGER), `operation` (`create` | `patch` | `archive` | `supersede` | `delete` | `restore`), `previous_hash`, `new_hash`, `title`, `content`, `actor_id`, `reason`, `candidate_id`, `created_at`.
     - `memory_candidates`: `id` (PK), `target_memory_id` (nullable FK -> `memories.id`), `target_revision`, `target_hash`, `operation` (`create` | `patch` | `archive` | `supersede`), `scope_type`, `scope_id`, `category`, `title`, `proposed_content`, `normalized_hash`, `source_type`, `source_id`, `proposer_agent_id`, `extraction_confidence`, `security_scan_status` (`passed` | `flagged` | `rejected`), `security_findings_json`, `status` (`candidate` | `pending_review` | `approved` | `rejected` | `expired`), `decided_by`, `decision_reason`, `expires_at`, `created_at`, `decided_at`.
     - `memory_embeddings` (optional local vector metadata only; never mandatory): `memory_id` (PK/FK), `model_id`, `dimensions`, `content_hash`, `vector_blob`, `updated_at`.
     - `memory_fts` (guarded by `sqlite_fts5_available`): external-content FTS5 over `memories` (`title`, `content`, `category`, `scope_type`, `scope_id`, `tokenize='unicode61'`) with `INSERT`/`UPDATE`/`DELETE` triggers removing archived/deleted entries from searchable content (plus indexed `LIKE` fallback if FTS5 unavailable).
  2. **Episodic Session Recall (Zero Transcript Duplication):**
     - Reuse canonical `agent_sessions`, `process_runs`, `tasks`, and `execution_events`.
     - Add `execution_events_fts` (guarded by `sqlite_fts5_available`): external-content FTS5 over `execution_events` (`event_type`, `source`, `payload_json`, `content='execution_events'`, `content_rowid='seq'`, `tokenize='unicode61'`) + sync triggers + rebuild, plus `idx_events_task_seq` index for fast surrounding context slices scoped by `agent_id` / `project` workspace.
  3. **Skills Metadata & Staged Writes:**
     - `skill_registry`: `id` (PK), `slug`, `name`, `description`, `origin` (`bundled` | `user_created` | `project_local` | `agent_specific` | `imported`), `source_root`, `skill_dir`, `content_hash`, `version`, `enabled`, `locked`, `trust_state` (`trusted` | `unverified` | `flagged` | `blocked`), `validation_status`, `validation_errors_json`, `adapter_compat_json`, `last_validated_at`, `last_used_at`, `created_at`, `updated_at`. (Canonical `SKILL.md`, `scripts/`, `references/`, `assets/` remain on disk.)
     - `skill_write_candidates`: `id` (PK), `skill_id`, `slug`, `target_root`, `operation` (`create` | `update`), `base_content_hash`, `proposed_files_json`, `diff_text`, `proposer_agent_id`, `security_scan_status`, `security_findings_json`, `status` (`pending_review` | `approved` | `rejected` | `expired`), `decided_by`, `decision_reason`, `created_at`, `decided_at`.
  4. **Capability Registry, Profiles, Grants & MCP Runtime State:**
     - `mcp_servers`: `id` (PK), `workspace_root`, `display_name`, `transport` (`streamable_http` | `stdio_unsupported` | `stdio_supervised`), `endpoint_or_target`, `secret_ref`, `protocol_version`, `enabled`, `trust_state`, `connection_state`, `tool_list_hash`, `tools_manifest_json`, `last_error`, `last_discovered_at`, `created_at`, `updated_at`.
     - `capability_registry`: `capability_id` (PK), `provider_id`, `kind` (`builtin` | `mcp` | `knowledge` | `provider`), `name`, `display_name`, `description`, `version`, `input_schema_json`, `output_schema_json`, `source_ref`, `trust_state`, `availability`, `required_scopes_json`, `risk_class`, `approval_policy`, `timeout_ms`, `enabled`, `updated_at`.
     - `agent_capability_profiles`: `agent_id` (PK/FK -> `agents.id`), `allowed_capabilities_json`, `denied_capabilities_json`, `allowed_mcp_servers_json`, `allowed_skills_json`, `allowed_memory_scopes_json`, `allowed_workspace_roots_json`, `default_approval_level`, `updated_at`.
     - `capability_grants`: `id` (PK), `capability_id`, `provider_version`, `agent_id` (FK -> `agents.id`), `workspace_root`, `allowed_operations_json`, `resource_scope`, `approval_policy`, `granted_by`, `revoked_at`, `expires_at`, `created_at`.
     - `run_capability_snapshots`: `run_id` (PK), `agent_id`, `task_id`, `snapshot_digest`, `snapshot_json`, `created_at`.

---

## 8. Independent Baseline Verification Results (`2026-12-15`)

All checks below ran cleanly in `P6-00` without mutating `%APPDATA%\com.atelieros.desktop\atelieros.db` (SHA-256 `68D13458...` verified identical before and after):

| Check | Exact Command | Exit Code | Observed Result |
|---|---|---:|---|
| **Rust Unit Tests (Default)** | `cargo test --locked` | `0` | `36 passed; 0 failed` (`3.35s`) |
| **Rust Unit Tests (Store)** | `cargo test --locked --features microsoft-store` | `0` | `36 passed; 0 failed` (`2.70s`) |
| **Rust Clippy (Strict)** | `cargo clippy --locked --all-targets -- -D warnings` | `0` | `0` warnings, `0` errors |
| **Rust Store Compile** | `cargo check --locked --features microsoft-store` | `0` | Clean |
| **Python Engine Suites (`10/10`)** | `python_engine\venv\Scripts\python.exe` on all `test_*.py` | `0` | `10/10` passed (`test_router.py` skips live completion without API env vars) |
| **2D Layout Validator** | `python scripts\validate-2d-layout.py` | `0` | `9` checks passed (`10` rooms, `226` furniture, `8` workstations) |
| **TypeScript Typecheck** | `bun run typecheck` (`tsc -b`) | `0` | Clean |
| **ESLint Strict Gate** | `bunx eslint . --max-warnings 0` | `0` | `0` errors, `0` warnings |
| **Bun Unit & Contract Suites (`12/12`)** | `test:starter`, `test:voice`, `test:updater`, `test:scheduler`, `test:nav`, `test:rigs`, `test:2d-evict`, `test:gateway`, `test:provider-ui`, `test:simclock`, `test:stabilization`, `test:phase4` | `0` | All `12/12` passed |
| **Deferred during P6-00** | Playwright UI suites, packaged `atelier-os.exe` release E2E, `benchmark_desktop.py` | — | Not re-run in P6-00 read-only audit; reported in `PHASE_5_IMPLEMENTATION_REPORT.md` |

---

## 9. P5 Protection Gate — Safe Baseline Decision Required

Per Section 1.2 of the Phase 6 Master Prompt:

> **Stop condition:** If Phase 5 is still uncommitted, do not silently start Phase 6 on top of its changes. Produce an inventory and request a safe baseline decision before creating the new feature branch or modifying code.

Why `P6-01` cannot begin before an explicit decision:
1. `feat/core-engine-phase-5` holds `24` modified tracked files (`+4,644 / -1,275` lines) and `9` new Phase 5 files uncommitted on disk (`0` staged).
2. Phase 6 directly extends `migrations.rs`, `lib.rs`, `rpc.rs`, `runtime_service.py`, `orchestrator.py`, `lifecycle.py`, `supervisor_client.py`, `orchestration.ts`, `phase4Contracts.ts`, and `CapabilitiesCenter.tsx`. Mixing uncommitted Phase 5 code with Phase 6 work would make independent diff review impossible.

### Baseline Resolution Options

- **Option A (Recommended):** Review and commit the Phase 5 implementation cleanly on `feat/core-engine-phase-5` (including `P6-00_BASELINE_AUDIT.md` or keeping it for Phase 6, while excluding the `13` pre-existing user untracked files and transient `test-results/` artifacts), then create `feat/core-engine-phase-6` from that clean Phase 5 commit before starting `P6-01`.
- **Option B:** Explicitly authorize creating `feat/core-engine-phase-6` directly from the current working tree (or stashing/worktree-isolating Phase 5) while documenting the uncommitted Phase 5 carry-over boundary.

**Status: Stopped at P5 Protection Gate. No code files edited, no branch created, no commits or pushes executed, and host SQLite DB untouched.**
