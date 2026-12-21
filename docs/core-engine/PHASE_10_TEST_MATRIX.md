# AtelierOS Phase 10 (M4) — Test Matrix

All automated checks were executed locally on Windows 11 Home Single Language (`26H2`, x86_64) against branch `feat/core-engine-phase-10` without modifying host `%APPDATA%\com.atelieros.desktop\atelieros.db`.

---

## 1. Automated Verification Suites

| Layer | Command / Suite | Result | Exact Evidence |
|---|---|---|---|
| **Rust Clippy** | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | `clippy=0` (fixed `projects.rs` 4 lints: `ProjectUpsertSpec`, `ProjectDbRow`, `is_multiple_of(25)`, `if/else`) |
| **Rust Unit & Integration** | `cargo test --locked` | **PASS** | `54 passed; 0 failed; 0 ignored` (`11.45s`), including `p10_03`, `p10_04`, `windows_credential_manager_tts_secret_roundtrip_and_redaction`, `supervisor_live_mcp_stdio_bridge_discovery`, `conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly` |
| **Rust Store Feature Check** | `cargo check --locked --features microsoft-store` | **PASS** | `msstore=0` (`2.55s`) |
| **Python Full Engine Suite** | All 28 `python_engine/test_*.py` modules (native runner) | **PASS** | `PY_SUMMARY total=28 passed=28 failed=0 failed_list=[]` |
| **Python Post-FK-Fix Targeted** | `test_lifecycle_p3_01`, `test_orchestrator_p3_02`, `test_approvals_breakers_p3_03`, `test_delegation_p7_03`, `test_p10_02_task_lifecycle`, `test_phase9_review_and_skill`, `test_integration_p6_09` | **PASS** | `PY_FK_FIX_OK=0` (verifies `latest_run_id` and `ensure_ceo` fixes) |
| **MCP Cross-Version Compat** | `python` (`mcp 1.26.0`, `timedelta`) & `python_engine\venv` (`float`) | **PASS** | `MCP_COMPAT global=0 venv=0` (`VENV_TIMEOUT_TYPE <class 'float'>`) |
| **Frontend Build & Typecheck** | `bun run build` (`tsc -b && vite build`) | **PASS** | `BUILD=0` (`9.29s` / `11.99s` in Tauri `beforeBuildCommand`) |
| **Frontend ESLint Gate** | `bunx eslint src --max-warnings 0` | **PASS** | `LINT=0` (zero errors, zero warnings after `RuntimeTerminalWorkspace.tsx` `workspaceOverride` fix) |
| **Frontend Contract Suites** | `test-phase10-navigation-inspector-p10-06.ts`, `test-phase4-ui-contracts.ts`, `test-phase9-ui-contracts.ts` | **PASS** | `PHASE10_NAVIGATION_INSPECTOR_P10_06_OK`, `PASS: test-phase4-ui-contracts`, `PASS: test-phase9-ui-contracts` (`FE_GATES tsc=0 eslint=0 nav=0 p4=0 p9=0`) |
| **2D Spatial Layout Validator** | `validate-2d-layout.py` | **PASS** | `checks_passed: 9, rooms_checked: 10, total_furniture: 226, workstations_verified: 8, errors: []` |

---

## 2. Isolated Native Windows Desktop E2E (`scripts/verify_p10_desktop_isolated.py`)

- **Binary:** `client/atelier-planner/src-tauri/target/release/atelier-os.exe` (`16,325,632` bytes, built via `bun run tauri build --no-bundle --features test-isolation`)
- **Artifact:** `test-results/p10-desktop-verification.json` + 8 PNG screenshots in `test-results/p10-desktop-screenshots/`
- **Result:** **PASS (`exit_code=0`)**

| Check | Status | Observed Output |
|---|---|---|
| Fail-closed isolation guard | **PASS** | Un-isolated launch without `ATELIEROS_DATA_DIR` exited with code **`78`** |
| Host DB unchanged during E2E | **PASS** | `AB053401D719BA61015A4F24B91D010ECD0427C9D2CBE21EF7B1D875775EDB34` before **==** after |
| Startup Voice status | **PASS** | `startup_voice_status: ""`, zero `voice-error-banner`, `models_catalog_count: 4`, `loaded_at_startup: 0` |
| Truthful surface & nav consolidation | **PASS** | `surface_truth_pill: "Native Windows"`, `home-nav-tasks == 1`, `home-nav-agents == 1`, `task_box == 0`, `agent == 0` |
| Real CLI probe & model catalogs | **PASS** | `opencode 1.19.6` (auth, `683` models), `codex-cli 0.177.4` (auth ChatGPT free, `3` models), `claude 2.1.220` (auth, `5` aliases, `unsupported` live list note), `qwen 0.21.0` (`1` entry), `agy 1.6.0` (auth, `9` entries), `gemini_cli`/`aider` (`not_installed`) |
| Approved-root project discovery | **PASS** | `root_a8e78fc8b1ce0e3d`, `found_projects: 1`, `skipped_reparse: 0`, `search_status: "matched"`, `top_match: "p10-demo-calc"` |
| Employee <-> Agent linking | **PASS** | `agent-mxu6835l-et2r` linked to `desk_item_id: "swv1_role_01"` in SQLite |
| Inspector reconciliation | **PASS** | `inspector_section_count: 11`, zero browser-preview notice, sections 1–5 open, 6–11 collapsed |
| Empty-native Terminal honesty | **PASS** | `"No supervised or persisted terminal sessions recorded yet. Launch a shell or managed CLI above."` |
| Live coding task dispatch (`opencode`) | **PASS (honest failure path)** | Real ACP session ran in `p10-demo-calc` and honestly reported expired upstream key (`"This API key has expired..."`); `calc.py` stayed unmodified |
| Objective `unittest` verification | **PASS (honest failure path)** | Executed `python -m unittest test_calc.py`, captured `testExitCode: 1`, `AssertionError: -1 != 5`, `testStatus: "failed"` |
| Independent read-only checker | **PASS (honest failure path)** | `ok: true`, spawned `worker-4d2df3-chk-9ef8d06f` (`readOnly: true`), returned `verdict: "FAIL"` (`missing_gateway_provider`) without overwriting worker output/owner |
| SQLite v9 & restart persistence | **PASS** | `schema_version: 9`, `approved_roots: 4`, `projects: 1`, `agents_persisted: 1`, `inbox_items: 3`, `restart_persistence_verified: true` |
| Errors & orphan process cleanup | **PASS** | `console_errors: []`, `page_errors: []`, `leftover_processes: []` |

---

## 3. Not Tested / Pending Live Credentials

- **Successful live coding edit (`calc.py` -> `a + b`, `testsPassed: true`, approval -> `done`):** `Not tested` live with an active API key because OpenCode's configured key on this host was expired during Run 1 (synthetic end-to-end passing lifecycle is covered in `python_engine/test_p10_02_task_lifecycle.py`).
- **Live cloud TTS APIs (Fish Audio, ElevenLabs, OpenAI):** `Not tested` live (no user API keys configured in host Vault); deterministic mock transports pass in `test_p10_05_voice.py`.
- **Native Hindi SAPI / Indic Devanagari STT audio:** `Not tested` on native Hindi speech (Windows SAPI on this host only exposes `David en-US`, `Hazel en-GB`, `Zira en-US`).
- **Headless Browser Preview (`vite preview`) E2E screenshot pass:** `Not re-run` after the final `RuntimeTerminalWorkspace.tsx` edit (verified via `tsc`, `eslint`, and unit contracts).
- **Real GPU/CPU live `whisper-small` / `whisper-base` download E2E from Hugging Face inside UI:** `Not tested` end-to-end over WAN during this run (atomic staging/hash/Range/cancel/delete covered by unit tests; local CPU inference benchmarked on cached `Systran/faster-whisper-tiny`).
