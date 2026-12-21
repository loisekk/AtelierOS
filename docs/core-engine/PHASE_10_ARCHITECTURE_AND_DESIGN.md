# AtelierOS Phase 10 (M4) — Architecture and Design

**Branch:** `feat/core-engine-phase-10`  
**Base Checkpoint:** `8f0ce60abc64734a2dea3674bb1d7db103da2d29` (`feat/core-engine-phase-9` cumulative local Phase 5–9 checkpoint)  
**Prerequisite Verification:** Pre-checkpoint tests passed (32 Python unittest OK, `tsc -b` + `eslint --max-warnings 0` OK, 50 Rust unit tests OK, `validate-2d-layout.py` 9/9 checks OK) and host DB/asset SHA-256 hashes verified intact.

---

## 1. Architectural Posture & Boundaries

Phase 10 makes AtelierOS's existing Phase 0–9 Core Engine reliable, understandable, and end-to-end operational on Windows without rewriting the three-plane engine or altering the 2D/3D office geometry (`room` bounds, furniture placement, camera physics, `atelier.projectorBindings.v1` read-only boundary).

Core invariants preserved across Phase 10:
- **Three-plane separation:** React UI (`client/atelier-planner/src/`) never spawns processes or touches raw credentials; Rust Supervisor & SQLite (`client/atelier-planner/src-tauri/src/`) owns SQLite (`schema v8` -> additive `v9` only if needed), Windows Credential Vault, Job-Object/ConPTY supervision, path/symlink/reparse validation, and HTTP RPC; Python Core Engine (`python_engine/`) owns CLI protocol adapters, task lifecycle, verification, independent checker, Atlas project intent parsing, and voice pipeline.
- **Fail-closed security:** All secrets (Gateway, MCP, Integrations, ElevenLabs, Fish Audio) stay exclusively in OS Credential Vault (`vault.rs`) using opaque `atelier:...` references. Zero credential scraping from CLI auth stores (`~/.local/share/opencode/auth.json`, `~/.codex/auth*`, `~/.claude/*`, etc.).
- **Test isolation:** Native E2E tests and benchmarks run exclusively against `test-isolation` builds with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, temp `ATELIEROS_DATA_DIR`, and temp `WEBVIEW2_USER_DATA_FOLDER`. Production verification uses clean builds without `test-isolation`.
- **Installer & memory hygiene:** Speech models (STT & TTS) remain outside the desktop binary/installer, never auto-download, and never keep idle speech processes/models loaded at startup.

---

## 2. Subsystem Designs (`P10-01` .. `P10-07`)

### 2.1 P10-01 — Canonical Operational Identity (Employee <-> Runtime Agent)
**Current Gap Verified by Audit:**
- Host `%APPDATA%\com.atelieros.desktop\atelieros.db` (`v8`) contains `1` workspace (`default`, 293 items including 9 staff desks `swv1_role_00..06`, `bzj90vsip`, `ox8q54mr5`) while `agents` table has `0` rows.
- `App.tsx` (`handleHire`, `handleUpdateAgent`, `onOpenOrchestration`) updates `PlacedItemMeta` in `workspaces` without linking/syncing `agents.desk_item_id`. `RightPanel.tsx` and `AgentBadgeOverlay` fall back to `selectedEmployee.id` (`swv1_role_01`) and `PlacedItemMeta.config`, displaying `"OpenCode · claude-haiku"` while Agent Orchestrator shows `0 persistent agents`.

**Canonical Model:**
- **Single source of truth for execution:** SQLite `agents` row (`agentId`) owns runtime execution identity (`runtimeAdapter`, `providerId`, `modelPreference`, `workspaceRoot`, `isolationMode`, `state`, `deskItemId`).
- **Visual/spatial persona:** `PlacedItemMeta` (`deskItemId`) owns room/desk coordinates, avatar appearance, role label, and spatial selection in 2D/3D.
- **Explicit link (`desk_item_id`):**
  1. When linking or creating/configuring an operational employee from the Office (`AgentModal` / Inspector / Workbench), Rust & UI resolve `linkedAgent = runtimeAgents.find(a => a.deskItemId === employee.id || a.id === employee.id)`.
  2. Creating/configuring an employee as an operational agent explicitly creates/updates its canonical `agents` row with `deskItemId = employee.id` and mirrors display summary cleanly—without overwriting an existing distinct link or inventing a second registry.
  3. Unlinked floor desks explicitly display **`Not linked`** (never claiming CLI/task readiness) with a one-click **`Link / Enable Runtime Agent`** action.
  4. Opening Workbench, Inspector, Terminal, or Tasks from a linked employee resolves `linkedAgent.id` (never passing raw furniture `swv1_role_*` IDs as `agentId` to SQLite/RPC queries).
  5. Temporary subagents remain tracked solely via canonical `subagent_activations` (`parent_agent_id`, `root_agent_id`).

### 2.2 P10-02 — Real Coding-Task Lifecycle & Evidence
**Canonical Observable Lifecycle:**
Reuses SQLite `tasks` statuses with canonical granular substages recorded in `execution_events` + `tasks.evidence_json`:
- UI/lifecycle display progression: `queued -> resolving_project -> starting -> running -> verifying -> review -> awaiting_approval -> done` (mapping cleanly to SQLite persistent `tasks.status` values: `queued`, `doing` [with active substage `resolving_project | starting | running | verifying`], `review` [including `awaiting_approval` when pending `approval_requests` row exists], `done`, `blocked`, `failed`, `cancelled`).
- Avoiding schema churn: keep existing SQLite `tasks.status` (`todo`, `queued`, `doing`, `blocked`, `review`, `done`, `failed`, `cancelled`) intact or additive column/substage metadata in `evidence_json`, preserving backward compatibility with all Phase 4–9 contracts.

**Objective Evidence Collection (`orchestrator.py` + `verifier.py` + `migrations.rs`):**
- Adapter execution captures real agent text output (`output_summary` / stdout transcript excerpt), exit status, stopReason, sessionId, runId, project workspace, worktree/branch metadata, changed files list, bounded redacted `git status`/`git diff` summary.
- Verification (`verifier.py`) records structured test status enum per suite: `passed | failed | not_run | unknown | unsupported` (never reporting `passed` if tests did not run, and never failing solely because optional test tooling is missing).
- Independent read-only checker reviews concrete evidence against `acceptance_criteria` without writing to worker artifacts/workspace/ownership.
- Pending approval (`approval_requests` + single-use `actionDigest`) and task completion events project idempotently into `inbox_items` (`task.review_required`, `task.completed`, `task.failed`, `task.blocked`) and render in one shared Task Completion Detail Drawer/Card accessible from Office, Agent Workbench, and Tasks.
- Process crash, sidecar restart, and duplicate completion-event idempotency are enforced via sequence/correlation checks and `reconcile_stale_runtime_state_conn`.

### 2.3 P10-03 — Dynamic CLI Discovery & Unified Model Registry
**Verified Host CLI Protocols (Probed Live on Target Windows Machine):**

| Adapter ID | Binary Discovery on Windows | Version Probe | Auth / Connectivity Check (No Secret Scraping) | Model Discovery Mechanism | Default / Auto Handling |
|---|---|---|---|---|---|
| `opencode` | `opencode.exe` (`~/.opencode/bin`, `%LOCALAPPDATA%`, `PATH`) | `opencode --version` (`1.19.6`) | `opencode providers list` (credential provider names & env var names only, never raw tokens) | `opencode models --verbose` (returns provider/model IDs, name, family, cost, limits, reasoning/tool caps scoped to active providers) | Project-aware provider filter + `CLI Default` |
| `codex` | Safe Node entrypoint resolution via npm/Win package path or `codex.exe` (`0.177.4`) without shell `cmd /c` | Resolved script `--version` | `codex app-server --stdio` JSON-RPC `account/read` (`type`, `planType`, `requiresOpenaiAuth`; redact email/userId in UI) | `codex app-server --stdio` JSON-RPC `initialize` -> `initialized` -> `model/list` (`id`, `displayName`, `supportedReasoningEfforts`, `defaultReasoningEffort`, `inputModalities`) | `CLI Auto / Default`; catalog entries explicitly tagged as `catalog_listed` (not entitlement-verified until turn succeeds) |
| `claude_code` | `claude.exe` (`~/.local/bin`, `%LOCALAPPDATA%`, `PATH`) | `claude --version` (`2.1.220`) | `claude auth status --json` (strictly allowlist `loggedIn`, `authMethod`, `apiProvider`, `subscriptionType`) | No non-interactive account-scoped model catalog endpoint exists in v2.1.220 -> expose documented aliases (`default`, `sonnet`, `opus`, `haiku`) + `Auto / CLI Default` (never claim enumerated account entitlement) | `default` (`Auto / CLI Default`) |
| `gemini_cli` | `gemini.exe` / safe npm Node entrypoint | `--version` | Reported missing when not installed; auth unknown until verified run or documented status | Documented `/model` & `Auto` mode when installed; track top-level vs subagent distinction | `Auto` |
| `qwen_code` | Safe Node entrypoint via npm `node_modules/@qwen-code/...` (`0.21.0`) | `--version` | Inspect non-secret key structure / env var presence (`env` / `modelProviders` provider IDs & names in `~/.qwen/settings.json` / `.qwen/settings.json`, **never reading secret values**) | Parse documented `modelProviders` + `model` config + `CLI Default`; mark dynamic catalog unsupported cleanly when absent | `CLI Default` |
| `aider` | `aider.exe` (`PATH`, user Scripts) | `--version` | Inspect non-secret provider readiness flags | Supported `--list-models` when installed; mark catalog as unverified list | `CLI Default` |
| `agy` | `agy.exe` / `agy.EXE` (`%LOCALAPPDATA%\agy\bin`) | `agy --version` (`1.6.0`) | Explicit auth state (`unknown` or verified from ACP/status response, not assumed from binary) | `agy models` + ACP config options (`--stdio`) | `CLI Auto / Default` |

**Unified Model Registry Contract (`CliModelEntry`):**
`id`, `displayName`, `provider`, `adapterId`, `discoverySource` (`cli_catalog` | `app_server` | `config_file` | `documented_alias` | `cli_default`), `projectScope`, `authStatus`, `entitlementState` (`catalog_listed` | `verified_by_run` | `auto_default` | `unknown`), `isDefault`, `supportsReasoningEfforts`, `capabilities`, `lastRefreshedAt`, `limitationNote`.
- Background non-blocking async probe with local cache and manual **Refresh Catalog** button.
- Honest multi-state badge separates: Missing / Installed / Version Detected / Auth Unknown / Auth Confirmed / Catalog Loaded / Model Verified / Session Running / Failed.

### 2.4 P10-04 — Atlas Project Discovery & Safe Canonical Routing
- **Additive SQLite `approved_roots` & `projects` registry (Schema v9):**
  - `approved_roots`: user-approved root folders (`Desktop`, `Documents`, `Dev/Projects` preset suggestions requiring explicit user toggle/grant or folder picker; zero blind whole-drive scan).
  - `projects`: canonicalized project path (`canonical_path`), `display_name`, `project_type` (`node`, `rust`, `python`, `dotnet`, `git`, `workspace`), `git_branch`, `last_used_at`, `approved_root_id`, `confidence_meta`.
- **Rust-Controlled Safe Scanner & Resolver:**
  - Bounded depth (default 4) & entry count cap, async cancellable job with progress events, skips `node_modules`, `.git/objects`, `target`, `.venv`, `venv`, `dist`, `build`, `__pycache__`, AppData/OS dirs.
  - Detects trusted markers (`.git`, `package.json`, `Cargo.toml`, `pyproject.toml`, `*.sln`, `*.csproj`, `.atelier.json`).
  - Canonicalizes paths (`dunce`/`std::fs::canonicalize`), verifies ancestor membership inside an `approved_roots` entry, rejects Windows junctions / symlinks / reparse-point escapes (`FILE_ATTRIBUTE_REPARSE_POINT` check).
- **Atlas Structured Resolution Pipeline:**
  `User NL message / search query` -> `Structured ProjectQuery` (`name_tokens`, `location_hint`, `recency_hint`) -> `Rust search_approved_projects(query)` -> ranked `ProjectCandidate[]` -> ambiguity check (if multiple close matches or confidence below threshold, Atlas asks user to pick rather than guessing or dispatching writes) -> pre-execution confirmation card (`Project`, `Location`, `Agent`, `Model`, `Validation status`) -> shared `projectId` / canonical path used across Agent creation, Workbench, Inspector, Tasks, Command Desk, Terminal, Projects, and Voice.

### 2.5 P10-05 — Voice Fix & Separated STT / TTS Architecture
**Verified Voice Root Causes:**
1. **Frontend WebView2/Browser race (`useVoice.ts:319-346` + `App.tsx:1012-1019`):** Clicking `Speak` triggers `webkitSpeechRecognition` simultaneously with `MediaRecorder`. In Edge WebView2 (native desktop) or browser preview without WebSpeech service, `recognition` exits silently (`onerror` swallowed, `onend` calls `stopListening()`), and because `App.tsx` only passes `sttProviderId` when `activeCeoProvider.providerType === 'openai'`, `useVoice.ts` hits line `319` (`"Speech recognition did not detect words and no remote STT provider is configured..."`) and leaves `'Voice Error'` sticky in TopBar.
2. **Backend `ValueError` & validation gaps (`python_engine/voice_service.py:323-348`):** Empty/whitespace payloads raise `ValueError("Either transcriptText or audioBase64 must be provided")` (HTTP 400); unvalidated base64 padding/size/MIME/empty short clips raise unhandled `binascii.Error` (subclass of `ValueError`) or cryptic 502s; `AudioContext`/PCM/resampling & cancellation error recovery lack structured UI actions.

**Separated Voice Architecture:**
- **STT Configuration (Independent):**
  - Options: `Local Offline Whisper (Optional Download)` | `Cloud OpenAI-Compatible STT` | `Browser Speech (When Supported)` | `Text Input Only`.
  - Reference Handy architecture (`cjpais/Handy`): optional user-downloaded local model stored in `%APPDATA%/com.atelieros.desktop/voice_models/` (outside installer), unloaded cleanly when disabled, zero startup autoload, 16 kHz mono float32/PCM16 normalization, RMS/energy VAD + minimum duration guard, editable transcript preview before dispatching coding actions.
  - Benchmark candidates explicitly on English, Hindi, and Hinglish/code-switched commands (e.g., `whisper-small` / `whisper-base` multilingual q5_1 via `whisper.cpp` / `sherpa-onnx` or Python-free native binary vs Parakeet's 25-European-language limit).
- **TTS Configuration (Independent):**
  - Options: `Disabled (Text Only)` | `Fish Audio (BYO API Key in Vault)` | `ElevenLabs (BYO API Key in Vault)` | `Local Offline TTS (Optional Download)` | `System / Browser Speech (Fallback)`.
  - Vault stores `elevenlabs` and `fish_audio` API keys exclusively (`vault.rs`). Provider UI accurately discloses live tier caveats:
    - ElevenLabs Free plan includes limited monthly credits and does **not** permit API use of community Voice Library voices (pre-made / own instant clones only).
    - Fish Audio Creator tier and Developer API are separate; `s3-pro-free` has fair-use limits and no TTFA/uptime SLA compared to paid `s3-pro`.
  - Local TTS candidates evaluated rigorously (`Oomni/mithi-tiny` <10MB Apache-2.0 EN/HI, `Oomni/mithi-v1-flash`, `IndicF5`, `Kokoro-82M` EN-focused) and exposed in model downloader ONLY where license, language coverage, and runtime execution actually succeed.
- **Optional Integrity-Verified Model Manager:**
  - User-initiated Download -> progress stream -> Cancel / Retry -> SHA-256 + byte-size verification -> Atomic rename install -> Load / Unload / Delete. Zero bundle bloat, zero unused sidecar processes.

### 2.6 P10-06 & P10-07 — Simplified LeftPanel, Contextual RightPanel, Truthful Status, Accessibility
- **LeftPanel Navigation Cleanup:**
  - Consolidate duplicate `Tasks & Verification` (`tasks`) & `Task Box` (`task_box`) into one `Tasks` entry (keeping `'task_box'` route alias redirecting cleanly to `tasks` for backwards compatibility), eliminate redundant tiny `Agent` tab in `CapabilitiesCenter` in favor of canonical `Agents` / linked Employee card, and separate `AI Gateways` (`providers`) vs `CLIs & Runtime` (`settings_runtime`) cleanly without duplicate full forms.
  - Organize into clear, non-technical groups (`Studio`, `Work`, `Runtime`, `Capabilities`, `Workspace`, `Settings`).
- **Contextual RightPanel & Unified Inspector:**
  - Replace the simultaneous 8-card stack with one priority-ordered contextual panel:
    1. Selected Employee/Agent Identity & Honest Linkage Status (`AgentName · Linked/Not Linked · Status · CLI & Human-Readable Model · Project`)
    2. Primary Actions (`Open Workbench`, `Open Terminal`, `New / View Task`, `Interrupt` when running)
    3. Current Execution & Evidence (active task progress, pending approval/error banners prominent — never buried)
    4. Compact Quick Command Desk (Atlas project selector + Agent selector + instruction -> reuses agent's configured CLI/model; expandable advanced overrides)
    5. Progressive Disclosure (`Show Advanced`: live activity, AI brain response, capabilities, MCP/Skills, memory, child workers, budgets, files/git, helper bots, projector when selected).
  - Reconcile Inspector header & code comments (`AgentInspectorView.tsx`) so numbering (`1..11` exact count of rendered sections) matches documentation 100%, with operational summary on top and technical sections collapsed under Advanced by default.
- **Truthful Multi-Dimension Status Panel:** Replace overloaded single `Connected` badge with explicit dimensions (`Surface: Browser Preview | Native Host`, `Sidecar`, `Gateway`, `CLI Installed / Auth / Catalog`, `Active Sessions`, `Automations`).
- **WCAG 2.2 AA & Fluent 2 Polish:** Keyboard navigation & focus rings (`:focus-visible`), `>= 24x24px` targets, text+icon labels alongside color status dots, Settings Scale/Density/Reduced-Motion verification, responsive behavior on smaller laptop/split-screen viewports while preserving `#141110`, `#d4622b`, `#a855f7`, Manrope/Archivo/JetBrains Mono tokens and 2D/3D office geometry/144 FPS performance.

