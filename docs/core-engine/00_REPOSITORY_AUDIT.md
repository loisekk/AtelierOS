# 00 — AtelierOS Repository Audit (Phase 0 Baseline)

- **Audit Date:** 2026-12-13
- **Checked-Out Branch:** `fix/store-v1.2.2-performance-parity` (`ab9539d`) — *not switched; Master Plan reference branch `feat/hybrid-2d-3d-office` is legacy v1.0 (`cd832b3`)*
- **Worktree State Before Phase 0:** Dirty (`7` modified files for Store v1.2.2 GPU parity + version bumps `1.2.2` / `1.2.2.0`; untracked `ATELIEROS_STORE_V1.2.2_RELEASE_NOTES.md`, `STORE_VS_GITHUB_V1.2.1_PERFORMANCE_AUDIT.md`, `AtelierOS Pixel 2d-v1.png`, `.agents/`, `AGENTS.md`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`, and `release/microsoft-store/*` — while `ATELIEROS_PRODUCTION_PACKAGING_AUDIT.md` is tracked at `HEAD`)
- **Production Code Changes in Phase 0:** None (`docs/core-engine/**` only)

---

## 1. Repository Integrity & Stale Audit Corrections

Direct inspection of `HEAD` (`ab9539d` + worktree) shows that several earlier `docs/audit/*` notes from v1.1 are **out of date**:

| Earlier `docs/audit/*` Claim | Verified Current Reality (`2026-12-13`) |
|---|---|
| Uses `@tauri-apps/plugin-sql` (`sqlx`) | Replaced in v1.1 by native Rust `rusqlite` `0.43` (`bundled`); `tauri.conf.json` only carries an unused `"sql": { "preload": [] }` config key |
| 2D `hitTestWorldPoint` uses raw 3D coordinates | Fixed via `projectItems3DTo2D` in `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts:2846` |
| `fastmcp` missing from `python_engine/requirements.txt` | Present (`fastmcp>=4.2.7`) in `python_engine/requirements.txt` |
| Eager static `jsPDF` import in bundle | Dynamically loaded (`await import('jspdf')`) in `client/atelier-planner/src/app/App.tsx:1012` |
| `dist/` bundles `117` font files | Verified `dist/assets/` contains `15` Latin `.woff2` fonts + `solid.min.css` |

---

## 2. Architecture by Layer (File & Symbol Inventory)

### 2.1 Desktop Native Host (`client/atelier-planner/src-tauri/`)
- **Manifest (`Cargo.toml`):** Package `atelier-os` `1.2.2`, `tauri 2`, `rusqlite 0.43` (`bundled`), `serde`, `serde_json`, `tauri-plugin-window-state 2.5.1`, `tauri-plugin-updater 2.14.1`, `tauri-plugin-process 2.4.0`, `tauri-plugin-single-instance 2`, dev-dep `minisign-verify 0.3`. Feature flags: `default`, `test-isolation`, `microsoft-store`. Release profile: `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`.
- **Tauri Config & Security (`tauri.conf.json`, `tauri.microsoftstore.conf.json`, `capabilities/default.json`):**
  - App ID `com.atelieros.desktop`; `withGlobalTauri: false`; `devtools: false`; borderless maximized main window (`decorations: false`, `visible: false`, `maximized: true`).
  - Strict CSP `connect-src 'self' ipc: http://ipc.localhost ws://127.0.0.1:8000 http://127.0.0.1:8000 ws://localhost:8000 http://localhost:8000 blob: data:`.
  - Updater public key `37333D2D7078F4D2`, endpoint GitHub `latest.json`, NSIS `currentUser` install mode; Store config overrides updater settings cleanly (`isStoreManagedChannel` in `updaterService.ts`).
  - Capabilities ACL restricts permissions strictly to `main` window (`core:*:default`, window actions, `window-state:default`, `updater:default`, `process:default`) with **no** shell or arbitrary filesystem plugins.
- **Rust Implementation (`src/lib.rs`, `1072` lines):**
  - Exposes `7` typed IPC commands: `get_desktop_runtime_info`, `db_bootstrap`, `db_upsert_setting`, `db_upsert_workspace`, `db_recover_corrupt_workspace`, `backup_workspace_database`, `set_window_fullscreen`.
  - Restricts settings keys to `10` `ALLOWED_SETTING_KEYS`; sanitizes `workspace_id` / `backup_reason`; gates `ATELIEROS_DATA_DIR` behind debug assertions or `feature = "test-isolation"`.
  - Runs `navigation-guard` plugin, emits `atelier://window-visibility`, applies `--force-high-performance-gpu` on Windows via `merge_high_performance_gpu_browser_args`, and defines `9` unit tests.
  - **Missing Core Engine capabilities:** No child process spawning, no ConPTY/PTY, no Job Object tree termination, no path canonicalization helper, no OS credential vault, and no `externalBin`/sidecar supervisor for `python_engine`.

### 2.2 Persistence Layer & Live Host DB
- **Authoritative DB Owner:** Rust `rusqlite 0.43` managing `%APPDATA%\com.atelieros.desktop\atelieros.db` (`WAL` mode).
- **Live Host Verification (`2026-12-13`, read-only):** `98,304` bytes, `WAL`, `5` tables (`schema_meta`, `workspaces`, `workspace_backups`, `app_settings`, plus sqlite internals), `default` workspace (`atelier-starter-v1`) holding `293` placed items with checksum `d654eb25`, `0` backups, `8` `app_settings` rows.
- **Hardening Gaps Found:**
  1. `client/atelier-planner/src/platform/desktopBridge.ts` computes FNV-1a `computeRecordChecksum` on `upsertWorkspaceRow()`, but `bootstrapDesktopPersistence()` (`lines 247-258`) neither selects nor verifies `checksum` on read.
  2. `parseWorkspaceRecord()` (`client/atelier-planner/src/data/starter-workspace/workspacePersistence.ts`) accepts `items: []` without triggering backup recovery.
  3. `bootstrapDesktopPersistence(2500)` uses a `2.5s` timeout race against SQLite hydration.

### 2.3 Frontend UI & Spatial Offices (`client/atelier-planner/src/`)
- **Dependencies (`package.json`):** React `^19.3.1`, Three `^0.185.1`, Phaser `3`, jsPDF `^4.2.1`, `@tauri-apps/{api ^2.13.0, plugin-process ^2.4.0, plugin-updater ^2.14.1, plugin-window-state ^2.5.1}`, TypeScript `~6.0.3`, Vite `^8.4.0`. `bun audit --audit-level high` passed with `0` vulnerabilities across `292` packages.
- **Design System & Ponytail Clarification:** `AGENTS.md` establishes that **Ponytail** (`.agents/skills/ponytail/`) is strictly an agent engineering skill/ruleset (`MIT`), never a UI package or dependency in `package.json`. Actual UI tokens live in `src/styles/index.css` & `pixel-theme.css`: `--bg: #141110`, `--accent: #d4622b`, `--brain-accent: #a855f7`, `--surface: rgba(24,19,18,0.78)`, `.glass-card`, `.glass-chip`, `.btn`, `.nav-item-pixel`.
- **Spatial Engines (Preserved):**
  - 3D: `AtelierEngine.ts`, `AgentController.ts`, `ScreenManager.ts`, `SmartScreenRenderer.ts`, `RoomBoards.ts`, `SingleFrameScheduler.ts`, `softwareRenderer.ts`, `SpatialConfig.ts`, `qualitySettings.ts`.
  - 2D: `Office2DCanvas.tsx`, `evictionController.ts`, `OfficeScene.ts`, `hitTest.ts`.
- **State Theater / Unwired Core Gaps Audited:**
  1. `LeftPanel.tsx:172-175`: Hardcodes static `"Online"` status on `You (CEO)`.
  2. `RightPanel.tsx:663-670`: Contains synthetic `"Simulate Status (OODA Test)"` control.
  3. `App.tsx:672`: Dispatched tasks become local `'running'` even when gateway WebSocket is offline; `appVersionRef` defaults `'1.2.0'` despite `1.2.2` manifests.
  4. `AgentModal.tsx:52,56,60-77`: Collects `apiKey` password field and discards it; defaults model to `'glm-4'` (not in `data/models.ts` `MODEL_REGISTRY`).
  5. `useGateway.ts`: Connects to `ws://127.0.0.1:8000/ws/cognitive` with token in `sessionStorage` + first-frame auth (`GatewayStreamBatcher` `120ms` / `200`-log cap), but `sendMessage()` silently drops outbound frames when disconnected.

### 2.4 Python Engine & Dev Server (`python_engine/`, `client/atelier-planner/server/`)
- **`python_engine/main.py`:** FastAPI WS server (`hmac.compare_digest` bearer token, origin regex, `?token=` query rejection, `MAX_WS_MESSAGE_BYTES = 65_536`). Limitations: sequential `run_task` blocks the WS receive loop; HITL gate simulates hardcoded `rm -rf /tmp/test_cache`; `FastMCP()` is instantiated but unmounted.
- **`python_engine/graph.py`:** LangGraph workflow attempts module-import connections to Redis (`:6379`), Qdrant (`:6333`), Neo4j (`:7687`) defined in `docker-compose.yml`, falling back to simulated offline results and dummy 4-D vectors.
- **`python_engine/router.py`:** `litellm.acompletion()` over a static 6-model registry (`FAST`, `SMART`, `HEAVY` for `anthropic`/`openai`) checking `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`; in-memory `CostTracker` only; lacks vault lookup, model discovery, SSRF checks, or `Retry-After` handling.
- **Python Environments Split:** `python_engine\venv` (Python `3.13.14`) holds `requirements.txt` packages (no `pytest`); `python_engine\.venv` lacks `pip`; global Python `3.14.5` holds `pytest 9.0.3` and Playwright.
- **`client/atelier-planner/server/`:** Unauthenticated Bun dev mock (`mockAgent.ts`) invoking `cmd /c` strings; must be disabled/removed from any desktop packaging and deprecated cleanly in Phase 2.

---

## 3. Local Toolchain, Environment & Coding CLIs (`2026-12-13`)

| Component | Status | Verified Path / Version & Findings |
|---|---|---|
| **Rust / Cargo** | **Toolchain Blocker** | `rustc 1.100.1`, `cargo 1.100.1`; `cargo clippy` fails exit `101` (`linker 'link.exe' not found`: VS Build Tools / Windows SDK uninstalled `2026-12-09`) |
| **Bun / Node** | Installed | `bun 1.4.0`, `node v24.22.3` |
| **Python** | Installed (Split venvs) | `python_engine\venv` (`3.13.14`), global (`3.14.5`) |
| **Docker** | Stopped | Binary installed; daemon stopped (`python_engine` falls back offline) |
| **OpenCode CLI** | **Installed** | `opencode 1.19.6` (`C:\Users\yashb\.opencode\bin\opencode.exe`); exposes `run --format json` (`-s`, `-c`, `-m`, `--variant`, `--dir`) & `acp`; `10` entries in `~\.local\share\opencode\auth.json` + `OPENROUTER_API_KEY` (secrets NOT inspected) |
| **Antigravity CLI** | **Installed** | `agy 1.5.30` (`C:\Users\yashb\AppData\Local\agy\bin\agy.EXE`); exposes `agy acp --stdio --process-per-session --sandbox` & `agy -p --input-format stream-json --output-format stream-json --model --effort --mode --print-timeout` |
| **Gemini CLI** | **Not Installed** | `gemini` not found in `PATH`, npm globals, or bun globals (`GeminiCliAdapter` must handle missing install cleanly) |
| **Claude CLI** | Installed (Out-of-Milestone-Order) | `claude 2.1.220` (`C:\Users\yashb\.local\bin\claude.exe`) |

---

## 4. Baseline Verification Matrix (Before Core Engine Edits)

| Check Command | Result | Scope & Exact Observations |
|---|---|---|
| `bun run test:starter` .. `test:stabilization` (`10` scripts) | **PASS** | All `10` scripts green (`tsc -b` & `eslint . --max-warnings 0` clean) |
| `bun audit --audit-level high` | **PASS** | `0` vulnerabilities across `292` packages |
| `python scripts/validate-2d-layout.py` | **PASS** | `9/9` checks (`10` rooms, `226` furniture, `8` workstations) |
| `python_engine\venv\Scripts\python.exe test_security.py` | **PASS** | `3/3` security checks passed |
| `python_engine\venv\Scripts\python.exe test_router.py` | **PARTIAL PASS** | `scoring` & `classify` passed; `live completion` **SKIPPED** (no `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`) |
| `cargo clippy --locked --all-targets -- -D warnings` | **FAIL (Env Blocker)** | Exit `101` — `linker 'link.exe' not found` (VS Build Tools / Windows SDK missing locally) |
| `python scripts/verify_02f_04b_ui_transition.py` | **PASS** | `0` page errors |
| `python scripts/verify_02e_lifecycle.py` | **PASS** | `0` page errors |
| `python scripts/verify_02c_employee_control.py` | **PASS** | `0` page errors |
| `python scripts/verify_02d_helper_bots.py` (standalone) | **FAIL (Pre-existing)** | Deterministic `AssertionError` at `line 173` (`BOT DRAG ARRIVED: None`, failed waiting for `bot_as_emid` drag arrival at `Knowledge Hub`); init stats, duck check, inspector, and `bot_as_sw` summon passed |
| Headless `vite preview` Playwright 3D/TopBar smoke (`1280x800`, SwiftShader) | **3D/TopBar PASS** | `isSceneReady()` `true` in `1525.3 ms`, `13` TopBar buttons (`Dispatch Task`..`Settings`), `canvasCount: 2`, `0` page/console errors, `0` warnings, `3D` return remained ready; `2D` debug hook (`window.__office2d`) not exposed on prod preview build (covered by `verify_02f` above) |
