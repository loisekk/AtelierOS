# Phase 5 Implementation & Verification Report (`P5-00` .. `P5-07`)

- **Branch:** `feat/core-engine-phase-5` (branched from committed Phase 4 baseline `0caa4e1` on `feat/core-engine-phase-4`)
- **Date:** 2026-12-15
- **Host Integrity:** `C:\Users\yashb\AppData\Roaming\com.atelieros.desktop\atelieros.db` verified untouched (`SHA-256: 68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`). `0` lines modified in `client/atelier-planner/src/features/canvas/`, `client/atelier-planner/src/features/office2d/`, or pre-existing user untracked assets (`AGENTS.md`, `.agents/`, `AtelierOS Pixel 2d-v1.png`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`).

---

## 1. Delivered Architecture & Capabilities

1. **Unified `Home` Organizer & Dedicated Workspaces (`P5-01`):**
   - `LeftPanel.tsx` & `phase4Contracts.ts` organize navigation into collapsible groups **`A · HOME / OFFICE`**, **`B · AGENT WORKSPACE`**, **`C · CAPABILITIES`**, **`D · WORKSPACE`**, and **`E · SETTINGS`** with WAI-ARIA `aria-expanded` toggles, keyboard focus support, CSS `grid-template-rows` transitions, reduced-motion overrides, and configurable desktop hover reveal (`navHoverRevealEnabled`).
   - Lazy-loaded `WorkspaceStageHost.tsx` mounts only the active dedicated workspace over the preserved/paused 2D/3D office (`home` routes reset cleanly without destroying 3D/2D canvases).

2. **Durable Task Management, `v5` Migrations & FTS5 Search (`P5-02`):**
   - `migrations.rs` adds forward-only schema `v5`: management/verification/dependency/error columns on `tasks`, `parent_run_id` on `process_runs`, `inbox_items` table + indexes, and `ENABLE_FTS5`-checked `tasks_fts` / `inbox_items_fts` virtual tables + sync triggers (with indexed `LIKE` fallback if compiled without FTS5).
   - Enforces DAG dependency validation (`validate_task_dependencies_and_cycles`), blocked-dependency dispatch prevention (`check_dependencies_satisfied`), retry preservation of prior `process_runs`, and task verification state (`TasksWorkspace.tsx`).

3. **Durable Inbox Projector & Triage (`P5-03`):**
   - `migrations.rs` + `rpc.rs` + `lib.rs` project actionable runtime events and approvals idempotently via `dedup_key UNIQUE` (`project_approval_to_inbox_conn`, `project_event_to_inbox_conn`), auto-resolve approval items on decision, suppress raw terminal-chunk storms, and drive `InboxWorkspace.tsx` (`unread`/`read`/`acknowledged`/`resolved`/`archived`, filters, search, and source deep links) plus live `unreadInboxCount` badges in `LeftPanel`.

4. **Supervised Process Monitor & Safe Controls (`P5-04`):**
   - `ProcessesWorkspace.tsx` + `lib.rs` (`runtime_interrupt_process`, `runtime_terminate_process`, `db_list_process_runs` lifecycle filters) display real Rust-supervised runs under Windows Job Objects, require confirmation for termination, resolve supervisor `session_id`/`run_id` safely (never raw PID kills), and never fabricate CPU/memory metrics.

5. **Right Panel Command Desk Redesign & Task Propagation (`P5-05`):**
   - `RightPanel.tsx` & `App.tsx`: Removed redundant `hud-tr` overlay, expanded `Company Status` with separate `Desktop Runtime`, `Gateway`, `Provider`, `Agent`, `Active Tasks`, and `Floor Staff` rows (fixed `.status-stat-row` flex layout in 3D mode), built aligned **Command Desk** (`Task Instruction`, `Agent + Model`, `Execution Mode + Workspace`, `Dispatch Task + Save Draft`) backed by the canonical `tasks` store, and propagated `taskId` through `orchestrator.py` and `runtime_service.py`.

6. **Separated Settings, Offline JetBrains Mono & OTel GenAI Usage Ledger (`P5-06`):**
   - `appearanceSettings.ts` + `fonts.css` + `index.css` + `desktopBridge.ts` + `lib.rs`: Bundled `@fontsource/jetbrains-mono` weight `700` alongside `400/500/600` and `public/licenses/JETBRAINS_MONO_OFL_1.1.txt` (SIL OFL 1.1); persisted `atelier.appearance.v1` in `app_settings` controlling interface/Mono fonts, font scale, UI panel scale, density (`compact`/`comfortable`/`spacious`), reduced motion, Home hover reveal, and technical readability.
   - `WorkspaceStageHost.tsx` (`settings_runtime`) & `phase4Contracts.ts` (`extractAgentUsageLedger`): Displays agent-to-provider model policy clarity and an OTel GenAI usage ledger separating **CLI-Native Subscription** vs **Gateway API** metering with `provider_reported` / `adapter_reported` / `locally_inferred` / `unknown` confidence and strict `'Unknown'` rendering when unemitted (never `'0'`), while keeping `fetchRuntimeCapabilities()` lazy (`runtimeSupervisor.ts`) unless `{ ensureSidecar: true }` is explicitly requested.

---

## 2. Final Verification Results (Post-Final-Edit)

All checks below ran cleanly **after the final code edit** (`runtimeSupervisor.ts` & `RuntimeTerminalWorkspace.tsx`) unless explicitly noted:

| Suite / Command | Scope & Result | Notes |
|---|---|---|
| `cargo test` (`client/atelier-planner/src-tauri`) | **PASS (`0`)** — `36 passed; 0 failed` | Includes Phase 5 `v3/v4 -> v5` migration, FTS5, dependency cycles, inbox idempotency & process lifecycle tests |
| `cargo test --features microsoft-store` | **PASS (`0`)** — `36 passed; 0 failed` | Microsoft Store feature parity verified |
| `cargo clippy --all-targets -- -D warnings` | **PASS (`0`)** | 0 errors, 0 warnings |
| `cargo check --features microsoft-store` | **PASS (`0`)** | Clean check |
| Python tests (`python_engine\venv\Scripts\python.exe`) | **PASS (`0`)** — All `10/10` modules (`test_adapters_p2_04.py`, `test_approvals_breakers_p3_03.py`, `test_gateway_p1_03.py`, `test_lifecycle_p3_01.py`, `test_opencode_p2_03.py`, `test_orchestrator_p3_02.py`, `test_router.py`, `test_security.py`, `test_sidecar_p1_04.py`, `test_supervisor_integration_p2_05.py`) | `test_router.py` prints `[skip] live completion requires configured API credentials` (no live API keys set) |
| `python scripts\validate-2d-layout.py` | **PASS (`0`)** — `9` checks, `10` rooms, `226` furniture, `8` workstations | Zero layout regressions |
| `bun run typecheck` (`tsc -b`) | **PASS (`0`)** | 0 errors |
| `bunx eslint . --max-warnings 0` | **PASS (`0`)** | 0 errors, 0 warnings |
| All `12` Bun unit/smoke scripts (`test:starter` .. `test:phase4`) | **PASS (`0`)** — `12/12` passed | Extended `test:phase4` covers `appearanceSettings` & `extractAgentUsageLedger` |
| `bun run tauri build --no-bundle --features test-isolation` | **PASS (`0`)** | Built `atelier-os.exe` (`14,508,032` bytes) with bundled `dist/` & `JETBRAINS_MONO_OFL_1.1.txt` |
| Isolated Native Desktop E2E (`verify_p5_release_desktop.py`) | **PASS (`0`)** | Verified `0` idle Python procs on fresh boot, agent registration, Command Desk draft -> Tasks FTS5 search, native `ponytail` skills scan, Appearance persistence in SQLite `v5`, and restart hydration |
| Isolated Desktop Benchmarks (`benchmark_desktop.py --runs 1`) | **PASS (`0`)** | `0` idle Python procs, `781.9 MB` idle WS, `0` idle WebGL submits, `136.87 FPS` drag (`-0.29%` vs Phase 4), constant `1,357` DOM nodes across 10x 2D/3D switch (`1,333` post-GC); see `03_PERFORMANCE_BASELINE.md` §7 |
| Core Playwright UI Suites (`7` scripts: `verify_p4_desktop_ui.py`, `verify_p3_orchestration_ui.py`, `verify_p2_runtime_ui.py`, `verify_02c_employee_control.py`, `verify_02e_lifecycle.py`, `verify_02f_04b_ui_transition.py`, `verify_stage_d_p2.py`) | **PASS (`0`)** — `7/7` passed | Clean Playwright console/page error checks across all 7 suites |
| Pre-Existing Legacy Playwright Suites (`verify_02d_helper_bots.py`, `verify_stage_d_p3.py`) | **FAIL (`1`)** *(observed in pre-final-edit pass `task-1170` & standalone `task-1180`/`1191`)* | Pre-existing Phase 4 baseline failures (`verify_02d_helper_bots.py:143` assist timing under headless SwiftShader & `verify_stage_d_p3.py:196` `minZoom` settle check vs extended campus bounds in `OfficeScene.ts`); unchanged from Phase 4 |
| Not Run / Out of Scope | **DEFERRED** | NSIS/MSI/MSIX installer bundling (`--no-bundle` used cleanly); live API-billed Gateway LLM execution (`ANTHROPIC_API_KEY`/`OPENAI_API_KEY` absent); live `gemini` CLI ConPTY session (binary not installed on host); `verify_3d.py` / `verify_floor_reconstruction.py` / `verify_stage_a_architecture.py` / `verify_stage_c_world.py` |

---

## 3. Changed & Created Files (`git status --short`)

- **Modified (`23` files):**
  `client/atelier-planner/scripts/test-phase4-ui-contracts.ts`, `client/atelier-planner/src-tauri/src/{lib.rs, migrations.rs, runtime_supervisor/rpc.rs}`, `client/atelier-planner/src/app/App.tsx`, `client/atelier-planner/src/platform/{desktopBridge.ts, orchestration.ts, runtimeSupervisor.ts}`, `client/atelier-planner/src/styles/{fonts.css, index.css}`, `client/atelier-planner/src/features/workspace/{phase4Contracts.ts, components/{AgentInspectorView.tsx, AgentOrchestrationWorkspace.tsx, CapabilitiesCenter.tsx, LeftPanel.tsx, RightPanel.tsx, RuntimeTerminalWorkspace.tsx}}`, `python_engine/{lifecycle.py, orchestrator.py, runtime_service.py, supervisor_client.py, test_lifecycle_p3_01.py}`, `scripts/verify_p4_desktop_ui.py`.
- **Created (`9` Phase 5 files/dirs, excl. user untracked assets & temporary `test-results/`):**
  `client/atelier-planner/public/licenses/JETBRAINS_MONO_OFL_1.1.txt`, `client/atelier-planner/src/features/workspace/{appearanceSettings.ts, components/{InboxWorkspace.tsx, ProcessesWorkspace.tsx, TasksWorkspace.tsx, WorkspaceStageHost.tsx}}`, `docs/core-engine/{P5-00_REPOSITORY_AND_BASELINE_AUDIT.md, PHASE_5_ARCHITECTURE_AND_DESIGN.md, PHASE_5_IMPLEMENTATION_REPORT.md}`.
