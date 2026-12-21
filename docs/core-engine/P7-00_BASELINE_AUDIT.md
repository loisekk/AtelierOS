# P7-00 — Baseline Audit, Phase 6 Protection & Cold-Import Discrepancy Report

- **Audit Date:** 2026-12-15
- **Source Branch:** `feat/core-engine-phase-6` (uncommitted P5 carry-over + P6 implementation on `HEAD 0caa4e1`)
- **Created Phase 7 Branch:** `feat/core-engine-phase-7` (branched cleanly from current working state; zero resets, zero stashes, zero commits/pushes)
- **Canonical SQLite Schema Version in Repo:** `LATEST_SCHEMA_VERSION = 6` (`core_engine_v6_memory_capabilities`, `ENABLE_FTS5 = 1`)
- **Host Database (`%APPDATA%\com.atelieros.desktop\atelieros.db`):** `151,552` bytes, schema `v3`, SHA-256 `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D` (**100% untouched**)

---

## 1. Git Working Tree, Branch & External Snapshot Protection

| Check | Observed Value |
|---|---|
| **Active `HEAD`** | `0caa4e1` (`feat(core-engine): complete Phase 4 operational inspector, multi-session terminal, and capabilities center`) |
| **Created Branch** | `feat/core-engine-phase-7` (`git checkout -b feat/core-engine-phase-7`) |
| **Staged Files (`git diff --cached`)** | `0` |
| **Deleted Tracked Files** | `0` |
| **Modified Tracked Files (`35`)** | `24` inherited P5 modified files + `11` files additionally/exclusively modified in P6 (`lib.rs`, `migrations.rs`, `rpc.rs`, `vault.rs`, `orchestration.ts`, `02_THREAT_MODEL.md`, `03_PERFORMANCE_BASELINE.md`, `04_ADAPTER_AND_EVENT_CONTRACTS.md`, `05_PHASE_PLAN_AND_ACCEPTANCE.md`, `adapters/{base,antigravity,gemini,opencode}.py`, `graph.py`, `main.py`, `orchestrator.py`, `requirements.txt`, `supervisor_client.py`) |
| **Untracked Files (`70`)** | `9` P5 files + `24` P6 files (`phase6_store.rs`, `9` Python runtime modules, `6` P6 test suites, `8` P6 docs/manifests) + `13` protected user assets + `24` transient `test-results/` screenshots/benchmarks |
| **Preserved P5 External Snapshot** | `C:\Users\yashb\.gemini\antigravity\brain\9787c04a-a559-423e-bf9a-26dc2a22bb22\scratch\p5-baseline-snapshot\` |
| **New P6 Full Baseline Snapshot** | `C:\Users\yashb\.gemini\antigravity\brain\0d6047f6-c2c2-4047-8777-0f86c8f13a68\scratch\p6-baseline-snapshot\` (`p6_status.txt`, `p6_tracked.patch` `962,342` bytes, `tracked_modified/`, `untracked_files/`, `p6_baseline_sha256.json`) |
| **Preserved P6 Change Manifest** | `docs/core-engine/PHASE_6_CHANGE_MANIFEST.md` (untouched) |

### 1.1 Protected Asset & Office Geometry Verification

- `git status --short -- client/atelier-planner/src/features/canvas client/atelier-planner/src/features/office2d` returned **empty (`0` changes)**.
- All `13/13` protected user assets matched their Phase 5 baseline SHA-256 digests (`AGENTS.md`, `AtelierOS Pixel 2d-v1.png`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`, `7` `.agents/skills/ponytail*` files, `3` `.agents/skills/testsprite*` files).
- Host DB `%APPDATA%\com.atelieros.desktop\atelieros.db` verified unchanged (`68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`).

---

## 2. Installed Dependencies & Local CLI Inventory (`2026-12-15`)

- **Rust (`Cargo.toml` / `Cargo.lock`):** `tauri = 2` (`2.13.0`), `rusqlite = 0.43` (`bundled`, `ENABLE_FTS5=1`), `serde = 1`, `serde_json = 1`, `tauri-plugin-window-state = 2.5.1`, `tauri-plugin-updater = 2.14.1`, `tauri-plugin-process = 2.4.0`, `webview2-com = 0.39.1` + `windows = 0.62.2` (already in `Cargo.lock`).
- **Frontend (`client/atelier-planner/package.json`):** React `19.3.1`, Vite `8.4.0`, TypeScript `~6.0.3`, Three.js `0.185.1`, Phaser `3`, `@xterm/xterm 6.0.0`, `@xterm/addon-fit 0.11.0`, `@tauri-apps/api 2.13.0`.
- **Python (`python_engine/venv`):** `fastapi==0.141.1`, `uvicorn==0.52.1`, `pydantic==2.13.4`, `langgraph==1.2.25`, `langgraph-checkpoint==4.3.2`, `litellm==1.112.2`, `openai==3.65.0`, `mcp==2.3.0`, `fastmcp==4.2.7`, `httpx==0.28.1`, `jsonschema==4.26.0`, `tiktoken==0.14.0`, `websockets==15.0.1`, `cryptography==51.0.1`, `pywin32==312`.
- **Local CLIs Probed (Read-Only):**
  - `opencode`: `C:\Users\yashb\.opencode\bin\opencode.exe` (`1.19.6`) — Note: `opencode stats` supports `--days/--models/--tools/--project/--pure` (does **not** have `--json` in `1.19.6`), whereas `opencode session list --format json` emits structured JSON.
  - `agy`: `C:\Users\yashb\AppData\Local\agy\bin\agy.EXE` (`1.5.30`) — `agy usage --json` works natively and returns structured quota buckets (`weekly` / `5h` `remaining_fraction`, `reset_time`, `groups`).
  - `claude`: `C:\Users\yashb\.local\bin\claude.exe` (`2.1.220 (Claude Code)`).
  - `codex`: `C:\Users\yashb\AppData\Roaming\npm\codex.ps1` (`codex-cli 0.177.4`, includes `codex app-server`).
  - `gemini`: `NOT_FOUND` (returns `not_installed`).

---

## 3. Baseline Regression Verification (Pre-Phase 7 Edits)

| Suite | Command | Exact Result |
|---|---|---|
| Rust unit tests | `cargo test --locked` | **`39` passed, `0` failed** (`8.99s` exec / `59.18s` compile) |
| Python test suites (`16/16`) | `python_engine\venv\Scripts\python.exe test_*.py` | **`16/16` passed** (`test_router.py` skipped live LLM completion without API env keys) |
| TypeScript & ESLint | `bun run typecheck` + `bunx eslint . --max-warnings 0` | **`0` errors, `0` warnings** |
| Bun unit/contract suites (`12/12`) | `test:starter` .. `test:phase4` | **`12/12` passed** |
| 2D layout validator | `python scripts/validate-2d-layout.py` | **`9` checks passed** (`10` rooms, `226` furniture, `8` workstations) |

---

## 4. Investigation: Python Cold `import main` Discrepancy (`0.99 s` vs `~3.32 s`)

Phase 1 recorded `0.99 s` for `import main`, whereas Phase 6 reported `~3.32 s` (`3,200–3,442 ms`). Fresh measurements on the Phase 6 tree (`2026-12-15`, host memory ~89% used):

- **3 warmed subprocess runs (`python.exe -c "import main"`):** `2,860 ms`, `2,670 ms`, `2,946 ms` (mean **`2,825 ms`**; inner Python timer from `-c` start: **`2,249.2 ms`**; `-X importtime` cumulative sum: **`1,824.8 ms`**).
- **Root causes identified empirically (zero Phase 6 module bloat):**
  1. **`fastapi==0.141.1` + `pydantic==2.13.4` + `pydantic.v1` (`~1,043 ms` cumulative):** `fastapi.routing` + `fastapi.openapi.models` (`271 ms`) + `fastapi.exceptions` (`322 ms`) + `pydantic` (`213 ms`) + transitive `pydantic.v1` (`103 ms`) dominate import time.
  2. **`httpx==0.28.1` via `provider_service.py` (`192–280 ms`):** `httpx` eagerly imports `httpx._main` (`173 ms`), which pulls `rich.console`/`rich.progress`/`rich.syntax` + `pygments` CLI modules plus `anyio` (`168 ms`).
  3. **`main.py` route/schema growth (`546` lines in P1 -> `1,110` lines in P6, `135–165 ms` self-time):** Adding dozens of Pydantic models and FastAPI routes evaluates OpenAPI/Pydantic annotations at import time. *(Audit finding: 4 Phase 6 routes at `main.py:943–1025` were accidentally duplicated at lines `1084–1168` and `1228–1309` during Phase 6 integration, multiplying FastAPI route registration overhead!)*
  4. **Interpreter + `site` (`pywin32_bootstrap` `11.6 ms`) + `asyncio` (`177 ms`) + cold NTFS disk cache (`+400–600 ms` on first cold launch -> `~3.32 s`).**
  5. **Phase 6 lazy isolation check:** **0** Phase 6 modules (`memory_service`, `skills_service`, `capability_registry`, `invocation_pipeline`, `mcp_runtime`, `context_assembler`, `reflection_service`) appear in `-X importtime` — all remain strictly lazy.

### Phase 7 Target Rule

- Retain the `<= 1.0 s` cold-import goal as the architectural north star for lightweight core bootstrap, while benchmarking Phase 7 against the **truthful Phase 6 baseline (`2,825 ms` warmed / `~3,320 ms` cold)** rather than falsely comparing against the Phase 1 `546`-line tree.
- Keep **100% of new Phase 7 Python modules** (subagent manager, delegation, team board, mailbox, worktree manager, CLI usage providers, voice adapters) strictly lazy-imported inside route/method handlers (`0 ms` added to `import main`), and safely deduplicate the redundant Phase 6 FastAPI route definitions in `main.py` without removing any endpoint.
