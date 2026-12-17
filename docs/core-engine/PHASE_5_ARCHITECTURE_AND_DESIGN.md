# AtelierOS — Phase 5 Architecture & Design Lock (Management & Control)

- **Milestone:** Milestone 2 · Phase 5 (`P5-01` – `P5-07`)
- **Design Lock Date:** 2026-12-15
- **Prerequisite Gate:** Complete `P5-00` baseline decision (`feat/core-engine-phase-4` resolved before creating `feat/core-engine-phase-5`)
- **Primary Reference Inputs:** Munder Difflin (`research/munder-difflin/docs/ARCHITECTURE.md`, `HIVE.md`, `SPEC.md`, `DESIGN.md`, renderer component hierarchy, `src/main/tokenUsage.ts`), AtelierOS Phases 0–4 ADRs & contracts (`docs/core-engine/`), live Phase 4 UI screenshots (`01`–`05` + `AtelierOS Pixel 2d-v1.png`), Obsidian architecture notes (`Target_Architecture.md`, `Process_and_Terminal_Transport.md`, `Security_Threat_Model.md`), bundled SQLite `libsqlite3-sys 0.40.0` (`-DSQLITE_ENABLE_FTS5`), OpenTelemetry GenAI semantic conventions, SIL OFL 1.1 (`@fontsource/jetbrains-mono`), WAI-ARIA Accordion / reduced-motion guidelines.

---

## 1. Current Three-Plane Architecture Map

AtelierOS separates responsibilities cleanly across three planes (`ADR-0001`, `ADR-0005`, `ADR-0006`):

1. **React / TypeScript UI Plane (`client/atelier-planner/src/`)**
   - **Home / Office Renderers (MUST NOT BE DUPLICATED):** Three.js 3D (`features/canvas/OfficeScene.ts`) and Phaser 3 2D (`features/office2d/phaser/OfficeScene.ts`), swapped seamlessly via `<canvas>` container in `App.tsx` with `SingleFrameScheduler`.
   - **Application Shell:** `TopBar.tsx` (viewport switch, clock, sole `Speak` button, settings/export/help/window controls), `LeftPanel.tsx` (`Home` 3-group / 16-entry organizer + separate `NAV_ITEMS` [10 rooms] + `DEPARTMENTS` [6 depts] + `Hire Employee` + customize furniture), `RightPanel.tsx` (`Company Status`, `DispatchTaskCard`, `HelperBot`, `Employee Workstation`, `Live Activity`, `AI Brain Response`), plus floating `hud-tr` (`System Health` pill in `App.tsx:1501-1513` when in 3D mode).
   - **Existing Operational Surfaces (Currently `.export-modal` Overlays):**
     - `AgentOrchestrationWorkspace.tsx` (`export-modal open`, tabs `agents` | `tasks` | `approvals`)
     - `AgentInspectorView.tsx` (`export-modal open`, 11-section context inspector)
     - `CapabilitiesCenter.tsx` (`export-modal open`, 11 tabs: `providers` | `mcp` | `skills` | `tools` | `integrations` | `task_box` | `automations` | `memory` | `stepper` | `projects` | `agent`)
     - `RuntimeTerminalWorkspace.tsx` (`fixed inset-0` overlay, ConPTY `@xterm/xterm` + structured ACP stream)
     - Combined `Settings & Analytics` modal in `App.tsx:1812` mixing Office Layout, Updater, Gateway toggle, `RuntimeSettingsSection`, Orchestrator launch, Brain presets, Time & Atmosphere, Graphics Quality, and `ProviderSettingsSection`.
   - **Typed IPC Clients:** `desktopBridge.ts`, `providerGateway.ts`, `runtimeSupervisor.ts`, `orchestration.ts`, `phase4Contracts.ts`.

2. **Rust / Tauri Native Host Plane (`client/atelier-planner/src-tauri/src/`)**
   - **Canonical SQLite Writer & Migrations (`lib.rs`, `migrations.rs`):** `rusqlite 0.43.0` + `libsqlite3-sys 0.40.0` (`WAL`, `foreign_keys = ON`, `5s` busy timeout, `-DSQLITE_ENABLE_FTS5` compiled-in). Holds `LATEST_SCHEMA_VERSION = 4` (tables: `schema_meta`, `workspaces`, `workspace_backups`, `app_settings`, `schema_migrations`, `provider_configs`, `agents`, `agent_sessions`, `process_runs`, `execution_events`, `tasks`, `approval_requests`). *Note: Live host `%APPDATA%\com.atelieros.desktop\atelieros.db` is currently at `v3`.*
   - **Tauri IPC Surface (`lib.rs:2210-2267`):** `56` registered commands spanning desktop settings/backups, vault secrets, sidecar lifecycle, gateway proxy, CLI discovery/overrides, workspace path canonicalization, ConPTY terminal streaming, ACP session lifecycle, orchestrator proxy, capabilities scan (`.mcp.json` env keys redacted), and DB CRUD (`agents`, `tasks`, `approvals`, `sessions`, `runs`, `events`).
   - **Runtime Supervisor & Job Objects (`runtime_supervisor/`):** `discovery.rs`, `environment.rs`, `job.rs` (Windows Job Object tree termination), `process.rs` (2 MiB ring buffer, coalescing), `pty.rs` (Windows ConPTY), `redactor.rs`, `workspace.rs` (canonical root + traversal/junction rejection), `rpc.rs` (authenticated loopback HTTP RPC for `/supervisor/health`, `/clis`, `/workspace/canonicalize`, `/processes/*`, `/db/{agents,tasks,approvals,sessions,runs,events,reconcile}`).

3. **Python Agent Runtime Plane (`python_engine/`)**
   - **FastAPI Sidecar (`main.py`, started lazily):** HTTP endpoints `/health`, `/api/providers/*`, `/analytics/costs`, `/api/runtimes/*`, `/api/orchestrator/*`, `/api/approvals/*`, plus `/ws/cognitive`.
   - **Runtime & Orchestration Engine:** `runtime_service.py` (ACP/NDJSON `RuntimeSessionManager` -> Rust RPC DB persistence), `lifecycle.py`, `orchestrator.py` (bounded async dispatch, retries, backoff), `graph.py` & `checkpoint_store.py` (LangGraph execution threads & durable checkpoints), `approvals.py` (single-use SHA-256 `actionDigest` evaluator/consumer), `policy.py`, `verifier.py`, `provider_service.py` (LiteLLM), `adapters/{base,acp_client,opencode,gemini,antigravity}.py`.

---

## 2. Structural Gaps & Defect Inventory Identified in Source Audit

Phase 5 preserves Phases 1–4 foundations and specifically fixes these verified source-level defects:

1. **Modal Cramming (`App.tsx`, `AgentOrchestrationWorkspace`, `CapabilitiesCenter`, `AgentInspectorView`, `RuntimeTerminalWorkspace`):** Verified directly in Phase 4 screenshots (`02_inspector.png`, `03_terminal_sessions.png`, `04_capabilities_center.png`, `05_orchestration_agents.png`): every operational view renders inside a centered `.export-modal.open` or `fixed inset-0` overlay instead of dedicated workspace views inside the shell. `CapabilitiesCenter` bundles 11 disparate items under pill tabs, and `Settings & Analytics` mixes UI appearance/atmosphere with API keys and CLI binaries.
2. **Split Left Navigation (`LeftPanel.tsx`, `01_home_nav_right_dispatch.png`):** `NAV_ITEMS` (`10` rooms), `DEPARTMENTS` (`6` departments), and `Hire Employee` sit in a separate card below `Home`, forcing users to hunt between two lists. Smooth hover reveal / ARIA accordion semantics / reduced-motion handling are missing.
3. **Right Panel Control Clutter & Validation Gaps (`RightPanel.tsx`, `01_home_nav_right_dispatch.png`):** Visually verified clipping (`"No registered agev"` inside narrow native `<select>`), unstyled native chevron controls, cramped uppercase headers, silent `.` default workspace input (`01_home_nav_right_dispatch.png` & `03_terminal_sessions.png`), missing `Model` selector (not checking `supports_model_selection` or provider catalogues), and missing double-dispatch/idempotency locking beyond button `busy` state. On backend, `tasks` lacks `project_workspace`, `model_override`, `checkpoint_thread_id`, `latest_run_id`, `created_source`, `error_summary`, and `reviewed_at`, while `runtime_service.py:340-353` omits `"taskId"` from `sup.db_upsert_run(...)`.
4. **Missing Domain Surfaces (`Inbox` & `Processes`):** No durable `inbox_items` table or actionable message/handoff workflow exists; no dedicated `Processes` workspace exists exposing Rust-supervised `process_runs` + live handles + safe interrupt/terminate controls.
5. **Telemetry & Resource Gaps:** `phase4Contracts.ts` distinguishes `cliNative` vs `gatewayApi` and renders `Unknown` safely, but needs explicit `cacheReadInputTokens`, `responseModel`, `usageSource` (`provider_reported | adapter_reported | locally_inferred | unknown`), monotonic per-session delta aggregation (inspired by `tokenUsage.ts` so cumulative usage frames are never double-counted), and clear CLI-native vs API-billing attribution across AI Runtime & Providers Settings + Inspector.
6. **Redundant `System Health` HUD (`App.tsx:1501-1513`, `01_home_nav_right_dispatch.png`):** The floating `hud-tr` `System Health: Offline | 6 Agents` badge over the top-right 3D scene duplicates `RightPanel`'s `Company Status` and uses one ambiguous `"Offline"` label even when local native CLIs can operate with gateway stopped.
7. **Font Weights & License Bundling:** `fonts.css` misses weight `700` for `@fontsource/jetbrains-mono`, and `LICENSE` (SIL OFL 1.1) is not copied into packaged release assets yet. Also Appearance settings (`uiFont`, `monoFont`, `fontScale`, `uiScale`, `density`, `reducedMotion`, `navHoverMode`) are not allowlisted in `ALLOWED_SETTING_KEYS` (`lib.rs:24-35`) or `DESKTOP_SETTING_KEYS` (`desktopBridge.ts:20-30`).

---

## 3. Domain Model & Core Entity Separation

AtelierOS preserves strict identity separation across four core domain entities linked by foreign keys and immutable `execution_events`:

```
Workspace / Project
  └── Task (canonical unit of work; Tasks ledger)
        ├── parent_task_id (dependency / subtask tree; cycle-checked)
        ├── checkpoint_thread_id (LangGraph thread ID when mode='langgraph')
        ├── owner_agent_id ──▶ Agent
        ├── latest_run_id  ──▶ ProcessRun (1..N attempts; retry preserves prior runs)
        │                        ├── session_id ──▶ AgentSession (ConPTY / ACP transcript)
        │                        └── parent_run_id ──▶ ProcessRun
        ├── ApprovalRequest (exact-action human authorization; never duplicated)
        │     ├── action_digest + canonical_paths_json + consumed_at + expires_at
        └── Verification evidence (verification_json tied to run_id; exit 0 != verified)

InboxItem (user-attention pointer; NEVER a copy of a Task, Approval, or Run)
  ├── source_type ('task' | 'approval' | 'run' | 'agent' | 'system')
  ├── source_id / source_event_id / dedup_key (idempotent projection)
  └── refs: agent_id, task_id, run_id, session_id, approval_id
```

### 3.1 Task vs Run Lifecycle State Machines

To preserve `100%` backward compatibility with verified Phase 3 tests (`migrations.rs`, `test_lifecycle_p3_01.py`, `test_orchestrator_p3_02.py`) while exposing clean Phase 5 management workflows:

- **Task Canonical Wire Statuses (`tasks.status`, preserved + optional explicit `'draft'`/`'dispatched'` compatibility mapping):**
  - Keep existing persisted statuses `'todo'` *(Draft / Unqueued UI label when unqueued)*, `'queued'`, `'doing'` *(In Progress / Dispatched)*, `'blocked'`, `'review'` *(Needs Review)*, `'done'` *(Completed)*, `'failed'`, `'cancelled'`, **or** add `'draft'` alongside `'todo'` only if `is_known_task_status` accepts both (`'draft' -> 'todo'|'queued'|'cancelled'`).
  - Keeping `'todo' | 'queued' | 'doing' | 'blocked' | 'review' | 'done' | 'failed' | 'cancelled'` plus `'draft'` guarantees zero breakage in Phase 3 Rust/Python suites while cleanly expressing the full lifecycle (`Draft` -> `Queued` -> `Doing/Dispatched` -> `Blocked` | `Review` -> `Done` | `Failed` | `Cancelled`).
  - **Retry semantics:** Retrying a `failed` or `blocked` task transitions `failed -> queued` (never overwriting existing `process_runs` rows) and allocates a fresh `run_id`, updating `tasks.latest_run_id` while retaining all prior attempt rows and `execution_events`.
  - **Verification semantics:** `verification_json` stores `{ status: 'not_verified' | 'requested' | 'running' | 'passed' | 'failed' | 'unavailable', runId, checkedAt, summary, checks[] }`. A `0` exit code moves an awaiting task to `'review'` (`Needs Review`) unless explicit verification (`verifier.py`) has passed.

- **Process / Execution Run Lifecycle (`process_runs.lifecycle_state`):**
  - Remains independent from `tasks.status`: `'queued' | 'starting' | 'running' | 'waiting_input' | 'waiting_approval' | 'stopping' | 'exited' | 'terminated' | 'completed' | 'failed' | 'interrupted' | 'timed_out'`.
  - Supervisor live registry remains authoritative for active OS handles/PIDs; on startup or workspace switch, `reconcile_stale_runtime_state_conn` reconciles crashed OS PIDs honestly rather than leaving phantom `'running'` rows.

### 3.2 Dependencies (Lightweight Cycle-Safe Support)
- Validate `dependencies_json` (`Vec<String>`) inside Rust `upsert_task_conn` and task dispatch inside a single SQLite `IMMEDIATE` transaction:
  - Reject unknown referenced IDs (`NOT FOUND`), self-references (`task_id == dep_id`), and cycles (bounded DFS/BFS graph check over `tasks.dependencies_json`).
  - Block dispatching (`status -> 'doing'`) if any upstream dependency is not `'done'`; allow surface rendering of exact blocking dependency IDs/titles.

---

## 4. Database Migrations (`LATEST_SCHEMA_VERSION = 5`) & Ownership

- **Single Canonical Writer:** Rust (`src-tauri`) remains the sole SQLite writer and migration owner (`WAL` mode, `foreign_keys = ON`, `busy_timeout = 5000ms`). Python writes ONLY through Rust authenticated loopback RPC (`/db/*`).
- **Pre-Migration Backup:** `apply_pending_migrations` continues calling `vacuum_into_verified_snapshot` before applying `v5` when upgrading `v1..v4` databases.

### 4.1 Forward-Only `MIGRATION_V5_SQL` Plan

```sql
-- 1. Extend tasks for canonical Right Panel + Task workspace parity
ALTER TABLE tasks ADD COLUMN project_workspace TEXT;
ALTER TABLE tasks ADD COLUMN model_override TEXT;
ALTER TABLE tasks ADD COLUMN checkpoint_thread_id TEXT;
ALTER TABLE tasks ADD COLUMN latest_run_id TEXT REFERENCES process_runs(id);
ALTER TABLE tasks ADD COLUMN created_source TEXT NOT NULL DEFAULT 'ui';
ALTER TABLE tasks ADD COLUMN error_summary TEXT;
ALTER TABLE tasks ADD COLUMN reviewed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_status_updated ON tasks(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_latest_run ON tasks(latest_run_id);

-- 2. Extend process_runs for parent/child traceability & wait reasons
ALTER TABLE process_runs ADD COLUMN parent_run_id TEXT REFERENCES process_runs(id);
CREATE INDEX IF NOT EXISTS idx_runs_task_started ON process_runs(task_id, started_at DESC);

-- 3. Durable Inbox table (links to real records; never duplicates Tasks/Approvals/Runs)
CREATE TABLE IF NOT EXISTS inbox_items (
    id              TEXT PRIMARY KEY,
    item_type       TEXT NOT NULL,     -- 'agent_message' | 'handoff' | 'clarification' | 'completion_report' | 'verification_result' | 'process_failed' | 'execution_blocked' | 'escalation' | 'approval_required' | 'system_notice'
    source_type     TEXT NOT NULL,     -- 'task' | 'approval' | 'run' | 'agent' | 'system'
    source_id       TEXT NOT NULL,
    source_event_id TEXT,
    dedup_key       TEXT NOT NULL UNIQUE,
    agent_id        TEXT REFERENCES agents(id),
    task_id         TEXT REFERENCES tasks(id),
    run_id          TEXT REFERENCES process_runs(id),
    session_id      TEXT REFERENCES agent_sessions(id),
    approval_id     TEXT REFERENCES approval_requests(id),
    severity        TEXT NOT NULL DEFAULT 'normal', -- 'low' | 'normal' | 'high' | 'critical'
    title           TEXT NOT NULL,
    summary         TEXT NOT NULL,
    payload_ref     TEXT NOT NULL DEFAULT '{}',     -- Bounded redacted snippet / pointers
    status          TEXT NOT NULL DEFAULT 'unread', -- 'unread' | 'read' | 'acknowledged' | 'resolved' | 'archived'
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    read_at         TEXT,
    acknowledged_at TEXT,
    resolved_at     TEXT,
    archived_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_inbox_status_created ON inbox_items(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_agent_status ON inbox_items(agent_id, status);
CREATE INDEX IF NOT EXISTS idx_inbox_task ON inbox_items(task_id);

-- 4. FTS5 Search Virtual Tables (guarded via sqlite_compileoption_used('FTS5') check / conditional DDL in Rust migrator)
CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
    title, description, acceptance_criteria, result_summary,
    content='tasks', content_rowid='rowid', tokenize='unicode61'
);
CREATE VIRTUAL TABLE IF NOT EXISTS inbox_items_fts USING fts5(
    title, summary,
    content='inbox_items', content_rowid='rowid', tokenize='unicode61'
);
```
*(Triggers keep `tasks_fts` and `inbox_items_fts` synchronized on `INSERT`/`UPDATE`/`DELETE`, with initial `INSERT INTO ... VALUES('rebuild')` during `v5` migration. If a test harness builds SQLite without FTS5, the Rust migration helper detects `sqlite_compileoption_used('FTS5') == 0`, skips FTS5 virtual table creation, and Rust search queries fall back transparently to indexed `LIKE` queries.)*

### 4.2 Upgrade Verification Requirement
- Unit tests MUST upgrade isolated snapshots from **`v1`**, **`v2`**, **`v3` (`%APPDATA%\com.atelieros.desktop\atelieros.db` copy — never live host file!)**, and **`v4`** -> `v5`, verifying `293` starter items + `workspaces` + existing settings/providers/agents/sessions survive byte-intact.

---

## 5. Event Model, Idempotency & Inbox Projection

1. **Idempotent Execution Events:** Retain `execution_events.event_id UNIQUE`, `correlation_id`, `schema_version = 1`, redacted `<= 16 KiB` JSON payload (`redact_and_cap_event_payload`), and monotonic `seq`.
2. **Traceable Process Binding Fix:** Pass `taskId` when starting ACP/process runs (`runtime_service.py` -> supervisor RPC `/db/runs` and `/db/sessions`) and record `latest_run_id` atomically on `tasks`.
3. **Bounded Inbox Projector (`migrations.rs` / Rust transaction):**
   - **Actionable sources ONLY** (never raw `pty.chunk` or debug ticks):
     - `approval_requests` creation (`decision = 'pending'`) -> `item_type = 'approval_required'` (`dedup_key = "approval:{approval_id}"`). Resolving the approval auto-updates linked `inbox_items` (`status -> 'resolved'`), while Inbox UI navigates directly to Approvals for decision.
     - Terminal/blocked/handoff/clarification/review events (`agent.waiting_approval`, `agent.waiting` / clarification needed, `agent.completed` requiring review, `agent.failed`, `process.failed`, `verification.completed` fail/needs-review, explicit `agent.handoff` / `agent.escalation`, critical breaker/system failures) -> `dedup_key = "{source_type}:{source_id}:{category}"` (using `ON CONFLICT(dedup_key) DO NOTHING` or state update so replayed/reconnected events never duplicate Inbox cards).

---

## 6. UI Navigation Architecture & Dedicated Workspace Shell

Inspired by Munder Difflin's separation between the visual office floor and dedicated operational views while keeping **100% of AtelierOS's dark warm visual language** (`#141110`, `#d4622b`, `#a855f7`, `.glass-card`, `.glass-chip`, `.btn`, `.nav-item-pixel`):

### 6.1 Unified Expandable `Home` Organizer (`LeftPanel.tsx`)
All primary navigation consolidates inside one WAI-ARIA compliant expandable `Home` organizer (`aria-expanded`, `aria-controls`, `role="region"`, arrow/Home/End/Escape keyboard traversal):
- **Group A — Home / Office:**
  - Explicit **Office Floor (Home)** reset button returning from any dedicated workspace without tearing down the 3D/2D scene.
  - All `10` existing room destinations (`Home Workspace`, `Office`, `Agent Space`, `Command Hub`, `CEO Brain`, `Workspace Showcase`, `Knowledge Hub`, `Meeting Room`, `AI Club Lounge`, `Reception`), `6` `DEPARTMENTS` (`Engineering`, `Research`, `Design`, `QA / Security`, `Operations`, `Marketing`), `Customize Office Layout`, and `Hire Employee` preserved cleanly inside collapsible sub-sections.
- **Group B — Agent Workspace:** `Agents`, `Tasks & Verification`, `Inbox`, `Approvals`, `Processes`, `Terminals & Sessions`, `Inspectors`.
- **Group C — Capabilities:** `Providers`, `MCP Servers`, `Skills`, `Tools`, `Integrations` *(each opens its own dedicated workspace rather than tabs inside one modal)*.
- **Group D — Workspace:** `Task Box`, `Automations` *(Ph.8 status)*, `Memory` *(Ph.6 status)*, `Stepper`, `Projects`, `Agent` *(preserving exact semantics without duplicating Group B routes)*.
- **Group E — Settings:** `Appearance & UI`, `AI Runtime & Providers` *(two completely separate routes)*.

**Hover + Click Interaction:**
- Desktop pointer hover opens a crisp lightweight flyout/sub-list reveal (`180ms` CSS `opacity` + `translateY`/`grid-template-rows` transition; zero animation libraries), click-to-pin expands inline & keeps keyboard/touch parity cleanly, `prefers-reduced-motion: reduce` + Appearance `reducedMotion` disables transforms/durations immediately.

### 6.2 Dedicated Workspace Shell (Replacing `.export-modal` Overlays)
- Preserve `TopBar` (`Speak` sole voice control, `2D`/`3D` switch, window chrome) and `LeftPanel`.
- Introduce a lazy-loaded `WorkspaceStageHost` filling the operational center stage (`flex-1` / positioned workspace plane over paused/hidden office canvas when `activeRoute !== 'office_home'`), with shared header chrome: breadcrumb (`Home -> <Group> -> <Workspace>`), page title, concise description, primary action, filter/search controls, master-detail split/board/table layout tailored to each screen, clear empty/loading/error/unavailable states, and instant `Back to Office Home` button (`Esc` optional shortcut).
- Critical invariant: Keep active Three.js / Phaser 3 instances mounted-but-paused (`renderSuspended = true` when a full workspace covers the office) so returning to Home Office is instantaneous (`0` asset reload, `0` idle WebGL submits, `0` leaked canvases).

### 6.3 Right Panel Command Desk (`RightPanel.tsx`) & Floating HUD Cleanup
- Remove floating `hud-tr` `System Health` pill (`App.tsx:1501-1513`). Surface precise status breakdown in `Company Status` / top metrics: `Desktop Runtime`, `Gateway`, `Provider`, `Agent`, `Active Tasks`.
- Redesign `RightPanel` top surface as a crisp **Command Desk**:
  1. **Task Instruction** (dominant multi-line `<textarea>`, accessible label, clean placeholder)
  2. **Agent** + **Model** (aligned row; Model options dynamically populated from selected agent's adapter capabilities `supports_model_selection` + gateway/catalog models; if adapter uses native CLI account/config without model override, render read-only/disabled with explicit explanation)
  3. **Execution Mode** + **Project / Workspace** (aligned row; selectable registered workspace roots + validated native folder selection or canonical path check — **never** silently fallback to `'.'`; explain `Direct CLI (ACP)` vs `LangGraph (Gateway)` accurately without claiming nonexistent containers)
  4. **Dispatch Task** CTA (+ optional **Save to Queue / Draft** action using the same `upsertTask` API) with explicit double-click/in-flight guard and clear validation/loading/queued/error states.
- Audit secondary Right Panel cards: keep concise `Company Status`, contextual `Selected Employee / Helper Bot` quick actions, and condensed recent `Live Activity` with deep-link buttons to `Inspector`, `Processes`, and `Terminals` rather than cramming duplicate logs.

### 6.4 Two Separate Settings Workspaces + Offline JetBrains Mono
- **Appearance & UI (`settings_appearance`):** Interface font (`Manrope` / `System Sans` / `JetBrains Mono`), Technical/Mono font (`JetBrains Mono` bundled locally with `400/500/600/700`), Font scale (`0.9x`–`1.2x`), UI scale, Density (`Compact` | `Comfortable`), Existing Theme / Brain Neural Preset / Time & Atmosphere / Office Graphics Quality & FPS cap, `Reduced Motion`, Navigation hover reveal toggle. All persisted via allowlisted `ALLOWED_SETTING_KEYS` in `app_settings` (`sqlite`) + `localStorage` fallback. Copy `@fontsource/jetbrains-mono/LICENSE` (SIL OFL 1.1) into packaged `dist/licenses/JETBRAINS_MONO_OFL_1.1.txt` and Tauri resources.
- **AI Runtime & Providers (`settings_runtime`):** Composes `ProviderSettingsSection` + `RuntimeSettingsSection` + CLI readiness/auth checks + Model catalog/override matrix + Truthful Token Telemetry Ledger (`Agent`, `Provider/Adapter`, `gen_ai.response.model` / reported model, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens`, `Total Tokens`, `Session/Run link`, `Timestamp`, `Usage Source` (`provider_reported` | `adapter_reported` | `locally_inferred` | `unknown`), separating CLI native subscription usage from Gateway API usage; **never displaying `0` when unavailable**).

---

## 7. Security, Authorization & Permission Model

- Preserve all Phase 0–3 invariants (`T-01`..`T-11`):
  - **Workspace validation:** Every task `project_workspace` and Right Panel selection passes Rust `supervisor_canonicalize_workspace` at creation AND re-validation at execution time (rejecting `..`, uncaught symlinks, and NTFS junctions outside permitted boundaries).
  - **Approvals never bypassed:** Inbox displays approval notifications (`approval_required`) with a deep link to `Approvals`; Inbox NEVER embeds a one-click silent auto-approve for unverified contexts or consumes tokens without exact `action_digest` + non-expired single-use `consume_approved_action_conn` checks.
  - **Process authorization:** React invokes only typed Tauri `process_interrupt` / `process_terminate` using stable supervisor IDs (`sessionId` / `runId`), never PID-only kills or arbitrary shell args, requiring confirmation on destructive terminate and keeping Windows Job Object tree cleanup intact.
  - **Untrusted content safety:** Incoming agent messages/inbox summaries render strictly as escaped React text nodes (`never dangerouslySetInnerHTML`), separated clearly from user commands.
  - **MCP & secrets hygiene:** Capabilities (`MCP Servers`) continues scanning config structure without executing servers or leaking `env` secret values (`.mcp.json` secrets stripped to `envKeys` in Rust); vault secrets never leave Rust/Python memory.

---

## 8. Performance Risk Analysis & Budgets

Anchored to Phase 4 release numbers (`docs/core-engine/03_PERFORMANCE_BASELINE.md`: `2,380.1 ms` cold / `949.8 ms` warm, `0` idle Python procs, `778.8 MB` idle WS, `137.27 FPS` 3D drag CDP, `144.01–144.02 rAF FPS` with `1–2` ConPTY sessions, `3,372.0 MB` peak tree RSS with 2 `opencode` sessions):

| Risk | Mitigation in Phase 5 |
|---|---|
| Eager bundle bloat & slow cold start | Keep every dedicated workspace (`Tasks`, `Inbox`, `Processes`, 5 Capability views, 2 Settings views, `Inspector`, `Terminal`) code-split with `React.lazy`. |
| Idle WebGL/Phaser draw waste behind workspaces | Explicitly pause Three.js/Phaser canvas frame submissions whenever a full workspace route hides the Office Home (`0` idle WebGL submits). |
| Eager Python sidecar boot on Settings/Nav open | Reading cached CLI status, providers, tasks, inbox, and process runs goes through direct **Rust SQLite IPC**; Python sidecar only boots on Gateway test/discover, LangGraph/ACP dispatch, or explicit Runtime action. |
| Poll storms / duplicate event subscriptions | Gate polling purely to visible active workspace (`!document.hidden` + `!minimized`), stop intervals cleanly on workspace switch/unmount, debounce search inputs (`200ms`), cap table queries (`LIMIT 50`/`100` paginated). |
| Excessive glass blur layers | Restrict `backdrop-filter` to floating Left/Right panels and HUD chips on Office Home; dedicated full workspaces use clean solid `#141110` / `#1e1816` layered surfaces (`--bg` / `--bg-2`). |
| Process RSS creep (`3.37 GB` under 2 agents) | Processes page polls **zero** background telemetry tickers; refreshes on IPC lifecycle events + manual/bounded active-tab cadence. |

Comparable `< 5%` regression target must be benchmarked against Phase 4 using identical DevTools-closed Pass 1A / CDP Pass 2 methods in `P5-07`.

---

## 9. Sequential Work Packages, Dependencies & Scope Budget

| Package | Scope Summary | Depends On | Primary Gate |
|---|---|---|---|
| **P5-01** | Unified expandable `Home` organizer (`A–E`), hover+click WAI-ARIA + reduced motion, dedicated workspace routing (`WorkspaceStageHost`) with paused background Office Home | P5-00 approval | Every nav destination opens its dedicated surface without duplicates or 2D/3D leaks |
| **P5-02** | Rust `v5` task columns + `tasks_fts` (`LIKE` fallback), dependency cycle checks, `Tasks` workspace (board + compact list views, filters, search, priority, verification evidence, retry history) | P5-01 | Tasks persist across restart; invalid transitions/cycles rejected; Phase 3 tests pass |
| **P5-03** | Rust `v5` `inbox_items` + `inbox_items_fts` + idempotent event projector; dedicated `Inbox` workspace (unread/read/ack/resolve/archive, filters, search, deep links to Task/Approval/Process/Inspector) | P5-02 | Inbox is durable, deduplicated on reconnect, and traceable without copying tasks/approvals |
| **P5-04** | Connect `Processes` workspace to Rust `RuntimeSupervisor` + `process_runs` (`parent_run_id`, honest state/timestamps/CPU-mem only when collected, safe confirmed interrupt/terminate, missing/stale handling) | P5-02 | Real Rust-supervised processes & zero orphaned descendants verified |
| **P5-05** | Wire `RightPanel` Command Desk -> canonical `tasks` ledger, propagate `taskId` in `runtime_service.py`, dynamic adapter/provider Model selector, validated workspace selection, double-dispatch lock | P5-02, P5-04 | End-to-end Right Panel dispatch -> Tasks -> Process -> Terminal -> Inbox -> Inspector works coherently |
| **P5-06** | Finalize Command Desk layout polish, remove `hud-tr` duplicate `System Health`, split `Appearance & UI` + bundle OFL license + JetBrains Mono `700`, `AI Runtime & Providers` + OTel GenAI telemetry, split 5 dedicated Capability workspaces | P5-01, P5-05 | Offline fonts render, settings persist in `app_settings`, `Unknown` telemetry never `0`, all 5 capability workspaces truthful |
| **P5-07** | Full verification (Rust default+Store Clippy/tests, Python, TS, ESLint, Bun, fixed Playwright runner cleanup, isolated native Windows desktop E2E, `v1/v2/v3/v4 -> v5` migration checks, comparable perf benchmarks, docs & Obsidian sync) | P5-06 | Zero orphan procs, host DB untouched, `<5%` 3D perf regression, full Phase 5 report |

**File-Scope Discipline (Section 22):**
To respect the `~25` changed/created file threshold while still delivering `10+` clean dedicated screens, share clean helper primitives rather than creating excessive wrapper layers:
- Group related capability views inside cohesive directory modules or parameterized dedicated view components where shared chrome applies cleanly without collapsing distinct workspace routes.
- Track file count continuously per package (`git status --short`); if expanding beyond `25` files, explicitly itemize and justify every extra file prior to broad edits.

---

## 10. Explicitly Deferred Scope (Phases 6–8 — Do Not Start)

- **Phase 6:** Long-term markdown/semantic memory backend, vector DBs, knowledge graphs, cross-agent memory retrieval, capability marketplace install backend (`Memory` / `MCP` / `Skills` workspaces show only real existing SQLite counts and host files cleanly).
- **Phase 7:** Recursive subagents, hierarchical agent teams, worktree spawning engine.
- **Phase 8:** Scheduled automations, webhooks, inbound SaaS triggers (`Automations` / `Integrations` show honest unavailable/Phase 8 status only).
