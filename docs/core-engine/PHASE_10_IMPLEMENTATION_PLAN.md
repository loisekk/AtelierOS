# AtelierOS Phase 10 (M4) — Implementation Plan

**Execution Rule:** Work strictly in increments (`P10-01` -> `P10-08`). Run focused Rust, Python, TypeScript/ESLint/Bun tests after each increment. Never mutate host `%APPDATA%\com.atelieros.desktop\atelieros.db`. Keep Phase 10.1 enhancements strictly logged in `PHASE_10.1_BACKLOG.md` (unimplemented).

---

## Step-by-Step Delivery Sequence

### Step 1 (`P10-01`) — Canonical Agent & Employee Identity
- **Touchpoints:** `App.tsx`, `RightPanel.tsx`, `AgentModal.tsx`, `AgentWorkbench.tsx`, `agentBadgeModel.ts`, `RuntimeTerminalWorkspace.tsx`, `migrations.rs` (verify additive `desk_item_id` lookup/update helpers — no breaking migration).
- **Work:**
  1. Introduce one canonical lookup helper (`resolveCanonicalAgentForEmployee`) matching `runtimeAgents` by `deskItemId === employee.id || id === employee.id` without spoofing unlinked desk IDs.
  2. Update `RightPanel`, `AgentBadgeOverlay`, `AgentModal`, `AgentWorkbench`, `RuntimeTerminalWorkspace`, and `App.tsx` handlers (`handleHire`, `handleUpdateAgent`, `handleOpenInspector`, `onOpenOrchestration`) so linked employees operate on their canonical `agentId` (`RuntimeAgentRecord`), edits synchronize cleanly between floor desk metadata and SQLite `agents`, and unlinked desks clearly state **`Not linked`** with a one-click **`Enable as Runtime Agent`** link flow.
- **Verification:** Add contract/component tests verifying 0-agent DB + 9-desk workspace renders honest `Not linked` states cleanly, linking populates `desk_item_id` without losing coordinates/furniture, and config edits reflect across Office card, Workbench, Inspector, Terminal, and Tasks.

### Step 2 (`P10-02`) — Coding-Task Lifecycle, Objective Evidence & End-to-End Verification
- **Touchpoints:** `python_engine/orchestrator.py`, `python_engine/verifier.py`, `python_engine/lifecycle.py`, `python_engine/main.py`, `src-tauri/src/migrations.rs` (verify `inbox_items` completion projection & recovery), `TasksWorkspace.tsx`, `AgentWorkbench.tsx`.
- **Work:**
  1. Fix `orchestrator.py` transport/protocol selection per adapter (`acp`, `ndjson`, `stream_json`, `exec_json`, `conpty`) instead of hardcoding `stdio_structured`/`acp`.
  2. Capture real agent output text, changed files, bounded redacted git status/diff summary, and structured verification suite status (`passed | failed | not_run | unknown | unsupported`) into canonical task evidence.
  3. Ensure read-only independent checker reads evidence without overwriting worker artifacts/ownership; ensure Inbox receives idempotent completion/review notifications (`task.review_required`, `task.completed`, `task.failed`, `task.blocked`); harden crash, duplicate completion event, cancellation, empty output, and restart persistence.
  4. Render unified **Task Completion & Verification Report** component shared across Tasks workspace, Workbench, and Inbox link-through.
- **Verification:** Python tests (crash, duplicate events, missing/failing tests, read-only checker isolation, restart recovery) + real isolated E2E coding task dispatching a genuine CLI (`opencode` / `codex` / `claude`) inside an isolated test Git repo through verification, checker review, approval, Inbox alert, and app restart.

### Step 3 (`P10-03`) — Dynamic CLI Discovery & Unified Model Registry
- **Touchpoints:** `src-tauri/src/runtime_supervisor/discovery.rs`, `src-tauri/src/runtime_supervisor/mod.rs`, `src-tauri/src/lib.rs`, `python_engine/adapters/*` (existing + documented adapters for `codex`, `claude_code`, `qwen_code`, `aider`), `AgentWorkbench.tsx`, `AgentModal.tsx`, `TasksWorkspace.tsx`, `RuntimeSettingsSection.tsx`.
- **Work:**
  1. Extend `discovery.rs` to detect native `.exe` AND safe resolved Node script entrypoints (matching the existing `npx.cmd` -> `node.exe` + script pattern, zero `cmd /c`) for: `opencode`, `codex`, `claude_code`, `gemini_cli`, `qwen_code`, `aider`, `agy`.
  2. Implement non-secret CLI auth & catalog probes + 1 typed unified model registry (`CliModelDiscoveryResult`) cached asynchronously with user-triggered Refresh:
     - OpenCode (`opencode models --verbose`, `opencode providers list`, project-aware filtering)
     - Codex (`codex app-server --stdio` JSON-RPC `model/list` + `account/read`, clearly tagging catalog vs account entitlement)
     - Claude Code (`claude auth status --json` allowlisted keys + documented aliases/`Auto`, never scraping interactive TUI)
     - Gemini CLI & Aider (documented CLI flags when installed)
     - Qwen Code (inspect non-secret `modelProviders` structure/names & default fallback cleanly, never reading raw keys)
     - AGY (`agy models` + ACP config options)
  3. Replace raw `"Model ID or Default"` free-text requirement with human-readable Model Selector + `Auto / CLI Default` + honest status diagnostics (advanced raw override collapsed cleanly).
- **Verification:** Rust discovery tests, Python adapter/catalog parsing tests with real CLI outputs & deterministic mocks, native Windows probe test confirming live installed CLI detection & model dropdowns.

### Step 4 (`P10-04`) — Atlas Project Discovery & Safe Workspace Routing
- **Touchpoints:** `src-tauri/src/migrations.rs` (additive schema v9: `approved_roots`, `projects`), `src-tauri/src/runtime_supervisor/workspace.rs`, `src-tauri/src/lib.rs`, `python_engine/ceo_orchestrator.py`, `ProjectsWorkspace.tsx`, `RightPanel.tsx`, `AgentWorkbench.tsx`, `TasksWorkspace.tsx`.
- **Work:**
  1. Add additive SQLite v9 tables `approved_roots` & `projects` + Rust commands to manage user-approved roots (`Desktop`, `Documents`, custom folders via native folder picker) and run bounded, cancellable, symlink/reparse-safe discovery for `.git`, `package.json`, `Cargo.toml`, `pyproject.toml`, `*.sln`, `*.csproj`, `.atelier.json`.
  2. Implement Rust `search_approved_projects(query)` returning ranked candidates with canonical paths, types, git branch, and confidence.
  3. Connect Atlas intent parsing (`ceo_orchestrator.py`) to Rust project resolution with explicit ambiguity disambiguation prompt and pre-coding confirmation preview card (`Project · Location · Agent · Model · Validated`).
  4. Replace independent `.` manual path inputs across Agent creation, Linking, Workbench, Command Desk, Tasks, Terminal, Projects, and Voice with one shared canonical Project Picker.
- **Verification:** Rust tests for symlink/junction/reparse-point defense, bounded skip lists (`node_modules`, `target`, `.venv`), and cancellation; Python ambiguity & safe routing tests; native E2E resolving a real Desktop/Workspace project via Atlas without typing paths.

### Step 5 (`P10-05`) — Fix Voice Error, Separate STT/TTS, Optional Model Manager & Cloud TTS
- **Touchpoints:** `useVoice.ts`, `TopBar.tsx`, `App.tsx`, `python_engine/voice_service.py`, `python_engine/main.py`, `src-tauri/src/vault.rs`, `src-tauri/src/lib.rs`, Voice Settings/Manager panel components.
- **Work:**
  1. Fix `useVoice.ts` mic state machine & WebView2 `SpeechRecognition` silent-exit race, add explicit audio validation/VAD/duration bounds in `voice_service.py`, handle `ValueError`/base64/empty/short audio with clear user recovery actions, and stop persistent `Voice Error` trapping.
  2. Separate **STT** and **TTS** pipelines completely in config, IPC, Python backend, and UI.
  3. Implement optional user-initiated STT/TTS Model Downloader in Rust/Python (`%APPDATA%/com.atelieros.desktop/voice_models/`, SHA-256 + byte-size verification, progress, cancel, atomic install, load, unload, delete — **never** bundled into installer or auto-loaded at startup). Benchmark local STT (`whisper-small`/`whisper-base` multilingual EN/HI/Hinglish vs Parakeet limitation) and verify local TTS candidates (`Mithi Tiny`, `Mithi v1 Flash`, `Kokoro-82M`) strictly on real audio & licensing.
  4. Implement Vault-backed **Fish Audio** & **ElevenLabs** cloud TTS adapters + voice list fetching + preview + `Text-Only / TTS Disabled` option with accurate plan disclosures (`ElevenLabs` Free Voice Library API block; `Fish Audio` `s3-pro-free` no SLA/creator separation).
- **Verification:** Voice regression suite covering all 13 audio/error failure modes, real multilingual EN/HI/Hinglish transcription benchmark metrics, integrity-checked download/cancel/delete unit tests, zero idle speech processes on startup/text-only mode.

### Step 6 (`P10-06`) — LeftPanel, RightPanel, Inspector & Truthful Connection Status
- **Touchpoints:** `phase4Contracts.ts`, `LeftPanel.tsx`, `RightPanel.tsx`, `WorkspaceStageHost.tsx`, `CapabilitiesCenter.tsx`, `AgentInspectorView.tsx`, `TopBar.tsx`, `RuntimeTerminalWorkspace.tsx`, `ProcessesWorkspace.tsx`.
- **Work:**
  1. Streamline `LeftPanel` groups (`Studio`, `Work`, `Runtime`, `Capabilities`, `Workspace`, `Settings`), remove duplicate `Task Box` / `Agent` / duplicate Provider entries cleanly while keeping internal compatibility aliases.
  2. Transform `RightPanel` into one priority-ordered contextual panel + compact **Command Desk** (Project Picker + Agent Selector + Instruction -> uses agent's default model; advanced overrides collapsed).
  3. Fix `AgentInspectorView.tsx` section numbering (`1..11` exact match across comments, titles, docs), put Identity/Linkage/Status/Task/Approvals/Errors up front, and collapse telemetry/capabilities/memory/files/git into Advanced disclosure.
  4. Deploy truthful multi-dimension runtime indicators distinguishing Browser Preview vs Native Host vs Sidecar vs Gateway vs CLI Auth/Catalog vs Active Session.

### Step 7 (`P10-07`) — Spatial Office Usability & WCAG 2.2 / Fluent 2 Polish
- **Touchpoints:** `AgentBadgeOverlay.tsx`, `agentBadgeModel.ts`, global CSS & component focus/ARIA/responsive layouts, Settings Scale/Density/Reduced-Motion bindings.
- **Work:**
  1. Show honest linked status badges, parent/child tethers, and current task/project hints in 2D/3D without modifying room geometry, furniture coordinates, doors/walls, camera physics, `atelier.projectorBindings.v1` read-only default, or throttled `useSyncExternalStore` anchor publishing.
  2. Enforce WCAG 2.2 (`>=24px` target sizes, `:focus-visible` rings, Escape/modal focus return, non-color status text labels, responsive narrow-window layout) preserving `#141110`, `#d4622b`, `#a855f7`, Manrope/Archivo/JetBrains Mono.

### Step 8 (`P10-08`) — Full Regression, Benchmarks, Clean Production Verify & Docs/Obsidian Sync
- Harden `conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly` deadline flakiness (`tests.rs`).
- Execute complete Rust (`cargo test --locked`, `cargo test --features microsoft-store`, `cargo clippy`), Python (`unittest`), TypeScript (`tsc -b`), ESLint (`--max-warnings 0`), Bun tests, `validate-2d-layout.py`, Playwright UI, and isolated native Windows E2E (`atelier-os.exe --features test-isolation` against clean temp data dir & project).
- Run multi-run DevTools-closed benchmarks on non-test production build verifying `144 FPS` ceiling, `<= 5%` drag/frame regression, warm start vs `842.4 ms`, zero idle Python/speech processes, zero installer model bloat.
- Produce `PHASE_10_IMPLEMENTATION_REPORT.md`, `PHASE_10_CHANGE_MANIFEST.md`, `PHASE_10_TEST_MATRIX.md`, `PHASE_10_BENCHMARKS.md`, `PHASE_10.1_BACKLOG.md` (deferred ideas only), update threat/adapter/master docs where changed, and sync Obsidian vaults (`C:\Users\yashb\Desktop\OBSIDIAN\AtelierOS\` and `C:\Users\yashb\Desktop\OBSIDIAN\OPENML\`) **with zero Git push, merge, tag, version bump, or Phase 10 auto-commit**.

