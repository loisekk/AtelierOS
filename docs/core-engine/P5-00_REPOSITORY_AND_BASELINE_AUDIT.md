# P5-00 — Repository & Phase 4 Baseline Audit

- **Audit Date:** 2026-12-15
- **Active Branch / `HEAD`:** `feat/core-engine-phase-4` at `2ef21bc728b67645ffbc09441aafecc90d7c275b` (`feat(core-engine): complete Phase 3 persistent agent lifecycle, async orchestrator, and exact-action approvals`)
- **Remote `origin`:** `https://github.com/loisekk/AtelierOS.git`
- **Target Phase 5 Branch (DEFERRED):** `feat/core-engine-phase-5` *(not created yet per Section 2 gate)*
- **Gate Verdict:** **STOP BEFORE `P5-01` / BRANCH CREATION** — Phase 4 (`18` files: `13` modified tracked + `5` new untracked) is uncommitted on disk and directly overlaps the shared files required by Phase 5.

---

## 1. Git Working Tree Inventory

Command evidence: `git status --short --untracked-files=all`, `git diff --cached --stat`, `git diff --numstat`, `git branch -vv`.

- **Staged changes (`git diff --cached --stat`):** `0` files staged.
- **Deleted tracked files:** `0`.
- **Total working-tree entries (`git status --short --untracked-files=all`):** `31` entries (`13` modified tracked + `18` untracked; `0` ignored changes).

### 1.1 Modified Tracked Phase 4 Files (`13` files, `+2,950 / -1,176`)

| File | `+Ins` | `-Del` | Role in Phase 4 |
|---|---:|---:|---|
| `client/atelier-planner/package.json` | 1 | 0 | Adds `"test:phase4": "bun scripts/test-phase4-ui-contracts.ts"` |
| `client/atelier-planner/src-tauri/src/lib.rs` | 349 | 0 | Adds `db_list_execution_events`, `db_list_process_runs`, `runtime_list_live_sessions`, `capabilities_scan_workspace` (redacted `.mcp.json` env values) & registration in `generate_handler!` |
| `client/atelier-planner/src-tauri/src/migrations.rs` | 114 | 19 | Adds read helpers (`list_execution_events_conn`, `list_process_runs_conn`) and Phase 4 unit tests |
| `client/atelier-planner/src/app/App.tsx` | 241 | 30 | Adds `activeHomeNav`, `handleSelectHomeNav`, `handleOpenInspector`, `AgentInspectorView`, `CapabilitiesCenter`, `refreshPhase4State` |
| `client/atelier-planner/src/features/workspace/components/AgentOrchestrationWorkspace.tsx` | 39 | 17 | Connects orchestration workspace to Inspector/Terminal navigation |
| `client/atelier-planner/src/features/workspace/components/LeftPanel.tsx` | 180 | 13 | Adds expandable `Home` organizer (`HOME_NAV_GROUPS`: 3 groups, 16 items) + `Gate` button |
| `client/atelier-planner/src/features/workspace/components/RightPanel.tsx` | 858 | 599 | Replaces duplicate mock/voice cards with `DispatchTaskCard` (`upsertTask` + `dispatchOrchestratorTask`), `HelperBot` card, `Employee` card, `Live Activity` |
| `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` | 1045 | 493 | Adds multi-session switcher (`UnifiedSessionRow`), history restore, clear-view offset, `Ctrl+F` search, ACP/ConPTY tab preservation |
| `client/atelier-planner/src/features/workspace/components/TopBar.tsx` | 2 | 7 | Removes `Dispatch Task` from `TopBar`, preserves sole `Speak` button |
| `client/atelier-planner/src/platform/orchestration.ts` | 91 | 0 | Adds TypeScript IPC wrappers for events, process runs, live sessions, and workspace capabilities |
| `docs/core-engine/03_PERFORMANCE_BASELINE.md` | 17 | 0 | Records Section 6 Phase 4 benchmark measurements |
| `docs/core-engine/05_PHASE_PLAN_AND_ACCEPTANCE.md` | 8 | 5 | Marks `P4-00`–`P4-04` `[x]` with deferred 3D tether/projector scope note |
| `python_engine/runtime_service.py` | 6 | 1 | Expands `PERSISTED_AUDIT_EVENT_TYPES` and propagates `self._session_tasks.get(...)` onto polled events |

### 1.2 New Untracked Phase 4 Files (`5` files)

1. `client/atelier-planner/scripts/test-phase4-ui-contracts.ts`
2. `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx`
3. `client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx`
4. `client/atelier-planner/src/features/workspace/phase4Contracts.ts`
5. `scripts/verify_p4_desktop_ui.py`

### 1.3 Pre-Existing Protected User Untracked Files (`13` files + gitignored reference clone)

All `13` user files remain untouched and must NEVER be discarded, overwritten, or removed by `git clean`:
- `AGENTS.md` (Ponytail mode rules & SQLite/Starter Workspace v1/release guardrails)
- `AtelierOS Pixel 2d-v1.png` (`3,199,862` bytes)
- `research/atelier-starter-v1/starter_v1_walkthrough.webm` (`7,409,560` bytes)
- `10` skill files under `.agents/skills/`:
  - `.agents/skills/ponytail/SKILL.md`, `.agents/skills/ponytail/LICENSE`
  - `.agents/skills/ponytail-audit/SKILL.md`, `.agents/skills/ponytail-debt/SKILL.md`, `.agents/skills/ponytail-gain/SKILL.md`, `.agents/skills/ponytail-help/SKILL.md`, `.agents/skills/ponytail-review/SKILL.md`
  - `.agents/skills/testsprite-ci/SKILL.md`, `.agents/skills/testsprite-onboard/SKILL.md`, `.agents/skills/testsprite-verify/SKILL.md`
- `research/munder-difflin/` is gitignored via `.gitignore:82`.

---

## 2. 2D & 3D Office Geometry Integrity

- `git status --short -- client/atelier-planner/src/features/canvas client/atelier-planner/src/features/office2d` returned **empty** (`0` modified, `0` untracked, `0` deleted files).
- `python scripts/validate-2d-layout.py` exited `0`: **9 checks passed** (`10` rooms, `226` furniture items, `8` workstations).

---

## 3. Dependencies, Lockfiles, SQLite Features & Bundled Fonts

- **Lockfiles cleanly unmodified in git status:**
  - `client/atelier-planner/bun.lock` (`69,255` bytes)
  - `client/atelier-planner/src-tauri/Cargo.lock` (`128,170` bytes)
  - `python_engine/requirements.txt` (`312` bytes)
- **Key Native & Runtime Versions (`Cargo.lock`):**
  - `tauri` `2.13.0`
  - `rusqlite` `0.43.0`
  - `libsqlite3-sys` `0.40.0` — Cargo registry `build.rs:129` compiles bundled `sqlite3.c` with `-DSQLITE_ENABLE_FTS5`, `-DSQLITE_DEFAULT_FOREIGN_KEYS=1`, and `-DSQLITE_THREADSAFE=1`. FTS5 is available natively in the bundled Windows binary without external extensions.
- **JetBrains Mono Offline Fonts & Licensing:**
  - `@fontsource/jetbrains-mono` (`^5.3.0`) is installed in `client/atelier-planner/package.json`.
  - `client/atelier-planner/src/styles/fonts.css` imports weights `400`, `500`, and `600` (`latin-*-normal.woff2`), and `bun run build` emits `dist/assets/jetbrains-mono-latin-{400,500,600}-normal-*.woff2` cleanly for offline desktop builds.
  - **Phase 5 gap identified:** Weight `700` is not imported in `fonts.css` yet, and the SIL Open Font License 1.1 text (`client/atelier-planner/node_modules/@fontsource/jetbrains-mono/LICENSE`) is not yet copied into packaged resources (`public/` or `tauri.conf.json` `bundle.resources`) for distribution compliance.

---

## 4. Antigravity Pending-Review State & Host SQLite Database Audit

### 4.1 Antigravity Review State
- `C:\Users\yashb\AppData\Roaming\Antigravity\User\settings.json` is not present on disk. Per Phase 4 execution log (`C:\Users\yashb\Desktop\OBSIDIAN\AtelierOS\05_Engineering_Log\2026-12-14_Phase_4_Execution_Log.md`), prior Phase 2/3 hunks were auto-accepted into `state.vscdb` under `antigravity.autoAcceptOnChat`, while the current `18` Phase 4 files sit uncommitted in the git working tree (`feat/core-engine-phase-4`) pending explicit user review/commit.

### 4.2 Live Host SQLite Database (`%APPDATA%\com.atelieros.desktop\atelieros.db`)
Inspected read-only (`sqlite3` `mode=ro`):
- **File size:** `151,552` bytes
- **SHA-256 (verified before & after all P5-00 test runs):** `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D` *(0 bytes mutated)*
- **Applied `schema_migrations`:**
  - `(2, 'core_engine_v2_provider_configs')`
  - `(3, 'core_engine_v3_runtime_sessions')`
- **Existing tables:** `schema_meta`, `workspaces`, `workspace_backups`, `sqlite_sequence`, `app_settings`, `schema_migrations`, `provider_configs`, `agents`, `agent_sessions`, `process_runs`, `execution_events`.
- **CRITICAL MIGRATION FINDING:** The live host database is currently at schema **`v3`**, NOT `v4` (`tasks` and `approval_requests` are NOT yet created on `%APPDATA%\com.atelieros.desktop\atelieros.db`, because Phase 3 and Phase 4 release E2E runs used isolated `ATELIEROS_DATA_DIR` paths). Any Phase 5 `v5` migration must be tested cleanly against real copies of **`v1`**, **`v2`**, **`v3`** (host DB fixture), and **`v4`** databases.

---

## 5. Independent Reproduction of Phase 4 Verification Matrix

Compared against `C:\Users\yashb\Desktop\OBSIDIAN\AtelierOS\07_Test_Reports\2026-12-14_Phase_4_Test_Matrix.md`:

| Check / Gate | Command Run in P5-00 Audit | Result | Observed Evidence & Notes |
|---|---|---|---|
| **Rust Tests (Default)** | `cargo test --locked` | **PASS (`0`)** | `33 passed; 0 failed` (`2.50s`) |
| **Rust Tests (Store)** | `cargo test --locked --features microsoft-store` | **PASS (`0`)** | `33 passed; 0 failed` (`1.93s`) |
| **Rust Clippy (Default)** | `cargo clippy --locked --all-targets -- -D warnings` | **PASS (`0`)** | Zero warnings, zero errors |
| **Rust Clippy (Store)** | `cargo clippy --locked --features microsoft-store --all-targets -- -D warnings` | **PASS (`0`)** | Zero warnings, zero errors |
| **Python Engine Suites (`10`)** | `python_engine\venv\Scripts\python.exe` across `test_security.py`, `test_router.py`, `test_gateway_p1_03.py`, `test_sidecar_p1_04.py`, `test_opencode_p2_03.py`, `test_adapters_p2_04.py`, `test_supervisor_integration_p2_05.py`, `test_lifecycle_p3_01.py`, `test_orchestrator_p3_02.py`, `test_approvals_breakers_p3_03.py` | **PASS (`0`)** | All `10/10` exited `0` (`test_router.py` skips live completion check when `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` absent) |
| **2D Layout Validator** | `python scripts/validate-2d-layout.py` | **PASS (`0`)** | `9` checks passed (`10` rooms, `226` furniture, `8` workstations) |
| **TypeScript Check** | `bun run typecheck` (`tsc -b`) | **PASS (`0`)** | Clean strict typecheck |
| **ESLint Strict Gate** | `bunx eslint . --max-warnings 0` | **PASS (`0`)** | `0` errors, `0` warnings |
| **Frontend Prod Build** | `bun run build` (`tsc -b && vite build`) | **PASS (`0`)** | `382` modules built in `4.74s`; lazy chunks verified (`AgentInspectorView`, `CapabilitiesCenter`, `RuntimeTerminalWorkspace`, `AgentOrchestrationWorkspace`, `@xterm/xterm`) |
| **Bun Unit Suites (`12`)** | `test:starter`, `test:voice`, `test:updater`, `test:scheduler`, `test:nav`, `test:rigs`, `test:2d-evict`, `test:gateway`, `test:provider-ui`, `test:simclock`, `test:stabilization`, `test:phase4` | **PASS (`0`)** | All `12/12` exited `0` |
| **Phase 4 UI Playwright** | `python -u scripts/verify_p4_desktop_ui.py` (screenshots routed to `$env:TEMP`) | **PASS (`0`)** | Verified Home nav, Right Dispatch, Inspector, Terminal & Sessions, Capabilities Center |
| **Phase 2 Runtime UI** | `python -u scripts/verify_p2_runtime_ui.py` | **PASS (`0`)*** | *Failed initially (`ERROR: Vite failed to boot`) due to Vite 8 `vite:command-lock` conflict caused by orphaned child `node.exe` left by `verify_p4_desktop_ui.py` (`PID 25076`). Passed cleanly once orphaned Vite child process was cleared.* |
| **Phase 3 Orch UI** | `python -u scripts/verify_p3_orchestration_ui.py` | **PASS (`0`)** | `[P3-UI] PASS: {"ok": true, "consoleErrors": 0, "pageErrors": 0, "verifiedTabs": ["tasks", "agents", "approvals"]}` |
| **2D Control (`02c`)** | `python -u scripts/verify_02c_employee_control.py` | **PASS (`0`)** | Cleanly passed drag, A*, closed-door recovery & desk return |
| **2D Lifecycle (`02e`)** | `python -u scripts/verify_02e_lifecycle.py` | **PASS (`0`)** | Cleanly passed hire, deactivate, reactivate & offboard |
| **2D Transition (`02f`/`04b`)** | `python -u scripts/verify_02f_04b_ui_transition.py` | **PASS (`0`)** | Verified frosted glass styles, label toggle & radial pixel transition |
| **2D Helper Bots (`02d`)** | `python -u scripts/verify_02d_helper_bots.py` | **FAIL (`1`)** | **Reproduced (env/timing):** Line `143` (previously failed in Phase 4) *passed* here (`bot_as_sw` arrived in `assisting`); timed out at line `173` (`BOT DRAG ARRIVED: None` after `65 * 400ms` = `26s`) due to headless SwiftShader frame cadence. `0` diff lines in `office2d/`. |
| **Stage D Camera (`d_p3`)** | `python -u scripts/verify_stage_d_p3.py` (`OUT_DIR` redirected to `$env:TEMP`) | **FAIL (`1`)** | **Reproduced (pre-existing test/camera gap):** Line `189` passed (`zoom=22.5 == overviewZoom`), then failed at line `196` (`abs(fs_after["zoom"] - fs_after["minZoom"]) < 0.2`) where `camMinZoom = 13.714` and a single `mouse.wheel(0, 600)` + `450ms` lerp does not reach `13.714`. `0` diff lines in `office2d/`. |
| **Not Re-Run in P5-00** | `verify_3d.py`, `verify_release_desktop_p4.py`, `benchmark_desktop.py`, installers, live `gemini` CLI / live ACP API-key permission click | **NOT RUN** | Deferred to `P5-07` after Phase 4 baseline decision; Phase 4 execution report documents their earlier runs. |

### 5.1 Root-Cause Finding for Windows Vite Runner Cleanup
Several legacy Playwright harnesses (`verify_p2_runtime_ui.py`, `verify_02c/02d/02e/02f`, `verify_p4_desktop_ui.py`, `verify_stage_d_p3.py`) spawn `bun run dev ...` and call `proc.terminate()` on cleanup (except `verify_02d` which uses `taskkill /F /T`). On Windows, `proc.terminate()` kills only `bun.exe`, stranding the grandchild `node.exe` Vite dev server, which holds Vite 8's `vite:command-lock` and blocks subsequent `verify_*.py` scripts unless tree-killed (`taskkill /F /T /PID`). `P5-07` should fix cleanup or pass `--bypass-lock` only on isolated test ports alongside tree kill.

---

## 6. Overlap Analysis & Phase 4 Baseline Stop-Gate

Phase 4 is high quality and verified cleanly on automated gates, **but remains uncommitted on `feat/core-engine-phase-4` (`2ef21bc`)**.

Why Phase 5 (`P5-01`) **cannot** start directly on top of the dirty working tree without a baseline decision:
1. Phase 5 must modify **at least `11` of the `13` already-modified Phase 4 files** (`App.tsx`, `LeftPanel.tsx`, `RightPanel.tsx`, `TopBar.tsx`, `AgentOrchestrationWorkspace.tsx`, `RuntimeTerminalWorkspace.tsx`, `orchestration.ts`, `lib.rs`, `migrations.rs`, `runtime_service.py`, `package.json`) plus **4 of the 5 untracked Phase 4 files** (`phase4Contracts.ts`, `AgentInspectorView.tsx`, `CapabilitiesCenter.tsx`, `test-phase4-ui-contracts.ts`).
2. Starting `feat/core-engine-phase-5` directly from `2ef21bc` with those Phase 4 edits uncommitted (or carrying Phase 4 diffs into Phase 5 edits) would interleave `+2,950 / -1,176` lines of Phase 4 changes with Phase 5 work, violating Section 2 (`Do not mix Phase 4 and Phase 5 changes so that they become impossible to review independently`).

### Recommended Resolution Options (Requires Explicit User Decision)
- **Option A (Recommended):** Review the uncommitted Phase 4 diff on `feat/core-engine-phase-4`, authorize committing Phase 4 cleanly (excluding the `13` user untracked files unless requested), and then create `feat/core-engine-phase-5` from that clean Phase 4 commit before starting `P5-01`.
- **Option B:** Keep `feat/core-engine-phase-4` uncommitted in its own stash/worktree, or explicitly authorize branching `feat/core-engine-phase-5` on top of an accepted Phase 4 snapshot first.

**No code changes will begin until an explicit Phase 4 baseline decision is provided.**
