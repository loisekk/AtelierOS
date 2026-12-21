# AtelierOS Phase 10 (M4) — Implementation Report

- **Date:** `2026-12-19`
- **Branch:** `feat/core-engine-phase-10` (branched cleanly from cumulative Phase 5–9 checkpoint `8f0ce60abc64734a2dea3674bb1d7db103da2d29`)
- **Git / Release Boundary:** Local uncommitted working tree ready for review. No push, merge, release tag (`v1.0.0`, `v1.1.0`, `v1.2.0`, `v1.2.1` intact), version bump (`1.2.2`), Store submission, or automatic Phase 10 commit.
- **Production Release Executable (without `test-isolation`):** `client/atelier-planner/src-tauri/target/release/atelier-os.exe` (`16,325,632` bytes, built `2026-12-19T09:05:56.9140754Z`, `PROD_BUILD_EXIT=0`, `BUNDLED_VOICE_MODELS=0`).

---

## 1. Executive Summary

Phase 10 delivered all eight tracks (`P10-00` through `P10-08`) on top of the existing Phase 0–9 Core Engine without replacing the desktop architecture, adding application dependencies to `package.json`/`Cargo.toml`, or altering 2D/3D office geometry or default read-only projector boundaries.

### Key Deliverables by Track
- **P10-00 (Audit & Baseline):** Documented `PHASE_10_ARCHITECTURE_AND_DESIGN.md`, `PHASE_10_BUG_INVENTORY.md` (`P10-BUG-01..15`), and `PHASE_10_IMPLEMENTATION_PLAN.md` from recording notes, read-only SQLite checks, and native reproductions.
- **P10-01 (Canonical Identity):** Linked office staff desks explicitly to persistent runtime agents via `desk_item_id`. Unlinked desks report `Not linked` instead of masquerading as active runtime agents. Verified in isolated SQLite (`agent-mxu6835l-et2r -> swv1_role_01`).
- **P10-02 (Coding-Task Lifecycle & Verification):** Extended canonical lifecycle (`queued -> resolving_project -> starting -> running -> verifying -> review -> awaiting_approval -> done`, plus `blocked`/`failed`/`cancelled`), added `TaskCompletionCard`, objective verification statuses (`passed`/`failed`/`not_run`/`unknown`/`unsupported`), and fixed two SQLite FK bugs caught by live native E2E (`lifecycle.py` `latest_run_id` coercion and `delegation_service.py` `ensure_ceo` before checker metadata writes).
- **P10-03 (Dynamic CLI & Model Discovery):** Implemented Windows `.exe`/`.ps1` probing and scoped model catalogs in `runtime_supervisor/discovery.rs`, `adapters/cli_stream.py`, and `<CliModelPicker />` with Auto/default support and honest auth/catalog/limitation states. Live probes returned:
  - `opencode 1.19.6`: `authenticated` (`10 configured provider(s)`), `loaded`, `opencode_models`, `683` models.
  - `codex-cli 0.177.4`: `authenticated` (`chatgpt · free plan`), `loaded`, `codex_app_server`, `3` models.
  - `claude 2.1.220`: `authenticated` (`api_key · firstParty`), `unsupported` live catalog, `5` documented aliases (no TUI scraping).
  - `qwen 0.21.0`: `ready`, `qwen_settings`, `1` entry.
  - `agy 1.6.0`: `authenticated`, `loaded`, `cli_models`, `9` entries.
  - `gemini_cli`, `aider`: `not_installed`.
- **P10-04 (Atlas Project Discovery & Safe Routing):** Added additive SQLite `v9` (`approved_roots`, `projects`), bounded cancellable reparse/symlink-safe Rust scanner (`runtime_supervisor/projects.rs`), Win32 `SHBrowseForFolderW` picker (`lib.rs`), and shared `<ProjectPicker />`. Verified `p10-demo-calc` discovered (`found_projects: 1`, `skipped_reparse: 0`, `search_status: "matched"`).
- **P10-05 (Voice Error Fix & Separated STT/TTS):** Fixed phantom startup `Voice Error` (`startup_voice_status: ""`), added `VoiceValidationError(ValueError)` guards, editable transcript confirmation, Vault-backed BYO keys for Fish Audio & ElevenLabs (`vault.rs`), and external integrity-verified speech model manager (`voice_models.py`, `.bin`/`.json`/`.txt`/`.safetensors`/`.onnx` allowlist, atomic `.stage_*` swap, Range resume, cancel, SHA-256 check, `loaded_at_startup: 0`). Benchmarked cached `Systran/faster-whisper-tiny` on CPU (`219.6 ms` load, `+79.0 MB` RSS, `344.1 ms` EN `"AtelierOS"`/`"OpenCode"`, `1,076.5 ms` Romanized Hinglish via SAPI David; Hindi SAPI voice absent on host).
- **P10-06/07 (Navigation, Contextual RightPanel, 11-Section Inspector & A11y):** Consolidated duplicate `task_box -> tasks` and `agent -> agents` (with `normalizeHomeNavId`), moved duplicate provider config to `Capabilities -> Providers`, rebuilt RightPanel into priority-ordered contextual layout with multi-dimension `runtimeTruthModel.ts` status, reconciled `AgentInspectorView` to `11` numbered sections (`1–5` open, `6–11` under `Advanced Diagnostics & Configuration`), and applied WCAG 2.2 AA `:focus-visible` + `>=24px` target floor while preserving `#141110`, `#d4622b`, `#a855f7`.
- **P10-08 (Regression, Native E2E, Benchmarks & Docs):** Also resolved `mcp 1.26.0` (`timedelta` + `structuredContent` output schema) vs `python_engine\venv` `mcp 2.x` (`float`) compatibility and `langgraph 1.2.14` `writes_sort_key` removal.

---

## 2. Verification & Benchmark Highlights

- **Rust:** `clippy=0` (`--all-targets -- -D warnings`), `cargo test --locked` **`54 passed; 0 failed`**, `microsoft-store` check `0`.
- **Python:** **`28/28`** native runner suites passed, plus **`7/7`** targeted post-FK-fix suites (`PY_FK_FIX_OK=0`), plus **`MCP_COMPAT global=0 venv=0`**.
- **Frontend & Layout:** `tsc -b` + `vite build` `0`, `eslint src --max-warnings 0` `0`, contract suites `PASS`, `validate-2d-layout.py` **`9/9`** (`10` rooms, `226` furniture, `8` workstations).
- **Isolated Native Windows E2E (`scripts/verify_p10_desktop_isolated.py`):** `exit_code=0`, fail-closed exit **`78`**, schema **`v9`**, `inspector_section_count: 11`, `agent-mxu6835l-et2r -> swv1_role_01`, `inbox_items: 3`, `restart_persistence_verified: true`, `console_errors: []`, `page_errors: []`, `leftover_processes: []`, host DB SHA-256 unchanged during run (`AB053401D719BA61015A4F24B91D010ECD0427C9D2CBE21EF7B1D875775EDB34`).
  - *Honest live failure path:* `opencode` ACP session dispatched in `p10-demo-calc`, returned its real expired API key error, `unittest` captured `AssertionError: -1 != 5` (`testStatus: "failed"`), and read-only checker returned `FAIL` (`missing_gateway_provider`) without overwriting worker output.
- **Benchmarks (`test-results/p10-benchmark.json`, `--runs 3`, `test-isolation` binary):** `fps_3d_idle` **`144.02 FPS`**, `fps_2d_idle` **`144.02 FPS`**, `fps_3d_minimized` **`143.68 FPS`**, `fps_3d_drag` **`132.53 FPS`** (`-1.12%` vs P9), `fps_3d_active_agents` **`134.29 FPS`** (`-3.51%` vs P9), `590` draw calls / `484,421` tris (`0%` geometry change), `switch_stress_post_gc` `1,407` nodes / `1,307` listeners / `37.99 MB` JS heap, `0` idle Python/MCP/speech processes.
  - *Known startup delta:* `cold_startup` median `2,670.4 ms` (`+36.0%` vs P9 `1,963.2 ms`) and `warm_startup` median `1,012.2 ms` (`+20.2%` vs P9 `842.4 ms`), plus transient `agy.exe`/`conhost.exe` during warm-start CLI probing. Tracked for post-first-paint deferral in `PHASE_10.1_BACKLOG.md`.

---

## 3. Acceptance & Unresolved Limitations Summary

- **Complete & Verified:** Branching/checkpoint boundary, identity linking, consolidated navigation, contextual RightPanel, 11-section Inspector, truthful native/preview status model, dynamic CLI/model discovery, approved-root project routing, FK-safe task lifecycle + honest failure evidence + checker isolation, voice startup error fix, external integrity-verified STT manager (`BUNDLED_VOICE_MODELS=0`), 2D/3D spatial parity, zero idle speech/Python processes, clean production binary build, and synchronized docs + Obsidian vaults.
- **Pending Live External Credentials / Deferred to Phase 10.1:**
  - Live *passing* coding-task edit (`calc.py` -> `a + b` -> `done`) awaits a non-expired OpenCode API key (or active Codex/Claude structured turn).
  - Live Fish Audio / ElevenLabs / OpenAI cloud TTS calls await user-supplied Vault keys (mock transports verified).
  - Local TTS engines (`mithi-tiny`, `kokoro-82m`) remain intentionally marked `runtimeSupported=False` pending runtime integration and license/audio verification.
  - Native human Hindi / Hinglish speech STT evaluation awaits real recorded audio (no Hindi SAPI voice installed on host).
  - Deferred UI/perf polish items are recorded unimplemented in [PHASE_10.1_BACKLOG.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10.1_BACKLOG.md).

---

## 4. Companion Artifacts
- [PHASE_10_ARCHITECTURE_AND_DESIGN.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_ARCHITECTURE_AND_DESIGN.md)
- [PHASE_10_BUG_INVENTORY.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_BUG_INVENTORY.md)
- [PHASE_10_IMPLEMENTATION_PLAN.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_IMPLEMENTATION_PLAN.md)
- [PHASE_10_CHANGE_MANIFEST.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_CHANGE_MANIFEST.md)
- [PHASE_10_TEST_MATRIX.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_TEST_MATRIX.md)
- [PHASE_10_BENCHMARKS.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10_BENCHMARKS.md)
- [PHASE_10.1_BACKLOG.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_10.1_BACKLOG.md)
