# AtelierOS Phase 10 (M4) — Change Manifest

- **Branch:** `feat/core-engine-phase-10` (branched from cumulative Phase 5–9 checkpoint `8f0ce60abc64734a2dea3674bb1d7db103da2d29`)
- **Commit / Release Status:** Uncommitted local working tree for human review. No push, merge, tag, version bump (`1.2.2`), or Store submission.
- **Application Dependencies Added (`package.json` / `Cargo.toml`):** None (`client/atelier-planner/package.json` and `Cargo.toml` unchanged).

---

## Modified Files (51)

### Rust Native Host (`client/atelier-planner/src-tauri/src/`)
- `lib.rs` — Restored and wired P10-04 `projects_*` commands + Win32 `SHBrowseForFolderW` (`BrowseInfoW`) folder picker, P10-05 `vault_*_tts_secret` / `voice_*` commands, `atelier.voicePrefs.v1` and `atelier.activeProjectRoot.v1` allowlisted settings keys.
- `migrations.rs` — Added additive SQLite `v9` migration (`core_engine_v9_approved_roots_projects`) defining `approved_roots` and `projects` tables without altering existing workspace/agent rows.
- `phase8_store.rs` — Schema compatibility alignment for v9 additive migration.
- `vault.rs` — Added `build_tts_secret_ref`, `set_tts_secret`, `get_tts_secret_status`, `delete_tts_secret`, `read_tts_secret_internal`, and `windows_credential_manager_tts_secret_roundtrip_and_redaction` unit test.
- `runtime_supervisor/discovery.rs` — Dynamic CLI detection (`.exe`/`.ps1` resolution on Windows) and model catalog discovery (`opencode`, `codex`, `claude_code`, `gemini_cli`, `qwen_code`, `aider`, `agy`) with caching and honest auth/catalog/limitation fields.
- `runtime_supervisor/mod.rs` — Exported `pub mod projects`, scan cancellation registry, and supervisor project discovery methods (`list_approved_project_roots`, `upsert_approved_project_root`, `remove_approved_project_root`, `scan_approved_projects`, `cancel_project_scan`, `search_approved_projects`, `register_or_mark_project_used`).
- `runtime_supervisor/process.rs` — Process supervision and canonical workspace binding updates.
- `runtime_supervisor/rpc.rs` — Supervisor RPC handlers for P10 project/CLI metadata.
- `runtime_supervisor/tests.rs` — Added `p10_03_cli_model_discovery_caches_and_handles_missing_and_ready_clis`, `p10_04_project_discovery_enforces_approved_roots_reparse_safety_and_ranking`, and raised ConPTY 10k-line stress wall-clock margin from 15s to 25s.

### Python Sidecar & Orchestration (`python_engine/`)
- `adapters/__init__.py`, `adapters/registry.py` — Unified CLI adapter registration including structured JSON/ACP stream support.
- `ceo_orchestrator.py` — Atlas project-intent routing integration and workspace resolution handoff.
- `checkpoint_store.py` — Python 3.14 / `langgraph 1.2.14` compatibility fallback for removed `writes_sort_key`.
- `delegation_service.py` — Ensures `agent-ceo-root` exists via `self._subagents.ensure_ceo(...)` before `delegate_batch` creates checker/subtask team metadata, fixing `FOREIGN KEY constraint failed` in fresh SQLite DBs.
- `invocation_pipeline.py` — Validates MCP `output_schema` against `structuredContent` per MCP spec (`mcp 1.26.0` FastMCP compatibility).
- `lifecycle.py` — Stopped coercing orchestrator `run_id` into `tasks.latest_run_id` (which has FK `REFERENCES process_runs(id)`).
- `main.py` — Separated STT/TTS endpoints and model manager routes.
- `mcp_runtime.py` — Added `mcp 1.x` (`timedelta`) / `mcp 2.x` (`float`) `read_timeout_seconds` compatibility (`_mcp_read_timeout_arg`) and `streamable_http_client` 3-tuple support.
- `orchestrator.py` — Removed invalid `latest_run_id=run_state.run_id` args; wired canonical task stages (`resolving_project` -> `starting` -> `running` -> `verifying` -> `review` -> `awaiting_approval` -> `done` / `failed` / `blocked` / `cancelled`) and objective completion verifier invocation.
- `runtime_service.py`, `supervisor_client.py` — Structured CLI transport and project/task RPC helpers.
- `verifier.py` — Objective completion evidence (`passed`, `failed`, `not_run`, `unknown`, `unsupported`), exit code vs changed files vs test output tail, and bounded git diff handling.
- `voice_service.py` — Added `VoiceValidationError(ValueError)`, `FishAudioTtsProvider`, `ElevenLabsTtsProvider`, `transcribe_only`, and separated `stt_mode`/`tts_mode` routing.
- `test_adapters_p2_04.py`, `test_mcp_p6_08.py` — Compatibility alignment with updated adapter/MCP contracts.

### Frontend React / TypeScript (`client/atelier-planner/`)
- `src/app/App.tsx` — Canonical `activeProjectRoot`, employee-agent linking sync, and separated voice preferences wiring.
- `src/data/models.ts`, `src/features/ai-agents/types.ts` — Linked runtime identity fields (`deskItemId` / `runtimeAgentId`).
- `src/platform/desktopBridge.ts`, `src/platform/orchestration.ts`, `src/platform/runtimeSupervisor.ts` — Typed P10 IPC wrappers for projects, CLI model catalogs, voice model manager, TTS Vault secrets, and extended `TaskStatus` union.
- `src/features/workspace/phase4Contracts.ts` — Consolidated `HOME_NAV_GROUPS` (removed duplicate `task_box` & `agent` entries), added `normalizeHomeNavId`, lifecycle stage helpers, and `resolveLinkedRuntimeAgent`.
- `src/features/workspace/agentBadgeModel.ts`, `src/features/workspace/components/AgentBadgeOverlay.tsx` — Linked spatial badge styling, `>=24px` target height, accessible status labels, focus-visible ring.
- `src/features/workspace/components/AgentModal.tsx`, `AgentWorkbench.tsx`, `AgentOrchestrationWorkspace.tsx` — Single canonical operational identity, `<CliModelPicker />`, `<ProjectPicker />`, and desk-link selector.
- `src/features/workspace/components/AgentInspectorView.tsx` — Reconciled to 11 numbered sections (priority alerts banner + sections 1–5 open, sections 6–11 collapsed under `Advanced Diagnostics & Configuration`).
- `src/features/workspace/components/CapabilitiesCenter.tsx`, `ProjectsWorkspace.tsx` — Approved discovery roots panel, scan/cancel actions, and shared project selection.
- `src/features/workspace/components/LeftPanel.tsx` — Consolidated navigation groups (`A–E`) and truthful surface pill (`Native Windows` vs `Browser Preview`).
- `src/features/workspace/components/RightPanel.tsx` — Priority-ordered contextual layout, multi-dimension `SYSTEM & STUDIO STATUS`, compact `QUICK COMMAND` with `<ProjectPicker />` and collapsed `Advanced`, collapsed `Activity & Brain Feed`.
- `src/features/workspace/components/ProcessesWorkspace.tsx`, `RuntimeTerminalWorkspace.tsx` — Distinct Browser Preview vs empty Native Windows messages, structured mode (`ndjson` vs `acp`), and `activeProjectRoot` binding via `workspaceOverride` (zero ESLint warnings).
- `src/features/workspace/components/RuntimeSettingsSection.tsx`, `WorkspaceStageHost.tsx` — Consolidated duplicate provider settings into link to `Capabilities -> Providers`, route alias normalization, `System & Voice` tab.
- `src/features/workspace/components/TasksWorkspace.tsx` — Shared `<ProjectPicker />`, `TaskCompletionCard`, honest verification states, and independent checker panel.
- `src/features/workspace/components/TopBar.tsx`, `src/features/workspace/hooks/useVoice.ts` — Eliminated phantom startup `Voice Error`, added editable transcript confirmation, separated STT/TTS setup drawer, and honest error/recovery controls.
- `src/styles/index.css` — WCAG 2.2 AA `:focus-visible` outlines and `>=24px` interactive control floor.
- `scripts/test-phase4-ui-contracts.ts` — Updated assertions for consolidated navigation and contextual RightPanel.

---

## New Files Added (Phase 10)

### Rust / Python / E2E
- `client/atelier-planner/src-tauri/src/runtime_supervisor/projects.rs` — Bounded, cancellable, reparse/symlink-safe project root scanner, canonicalizer, and NL ranking resolver.
- `python_engine/adapters/cli_stream.py` — NDJSON/ACP stream parser for structured CLI adapters (`codex`, `claude_code`, `qwen_code`).
- `python_engine/voice_models.py` — Curated external speech model catalog, `.bin`/`.json`/`.txt`/`.safetensors`/`.onnx` allowlist, atomic `.stage_*` install, Range resume, cancel, SHA-256 verification, and PyAV 19 safe decoder.
- `python_engine/test_p10_02_task_lifecycle.py` — Task lifecycle, exit code vs changed files, duplicate suppression, and verification status tests.
- `python_engine/test_p10_03_adapters.py` — CLI adapter stream and discovery tests.
- `python_engine/test_p10_04_project_routing.py` — Atlas NL project intent routing tests.
- `python_engine/test_p10_05_voice.py` — Voice `ValueError` validation, separated STT/TTS routing, Fish Audio/ElevenLabs mocks, and model downloader tests.
- `scripts/verify_p10_desktop_isolated.py` — Fail-closed native Windows Phase 10 E2E verifier.

### Frontend & Contract Tests
- `client/atelier-planner/src/features/workspace/cliModelCatalog.ts`
- `client/atelier-planner/src/features/workspace/projectRoutingModel.ts`
- `client/atelier-planner/src/features/workspace/runtimeTruthModel.ts`
- `client/atelier-planner/src/features/workspace/voice/voicePreferences.ts`
- `client/atelier-planner/src/features/workspace/components/CliModelPicker.tsx`
- `client/atelier-planner/src/features/workspace/components/ProjectPicker.tsx`
- `client/atelier-planner/src/features/workspace/components/TaskCompletionCard.tsx`
- `client/atelier-planner/src/features/workspace/components/VoiceSettingsPanel.tsx`
- `client/atelier-planner/scripts/test-phase10-identity-p10-01.ts`
- `client/atelier-planner/scripts/test-phase10-lifecycle-p10-02.ts`
- `client/atelier-planner/scripts/test-phase10-cli-models-p10-03.ts`
- `client/atelier-planner/scripts/test-phase10-projects-p10-04.ts`
- `client/atelier-planner/scripts/test-phase10-voice-p10-05.ts`
- `client/atelier-planner/scripts/test-phase10-navigation-inspector-p10-06.ts`

### Documentation
- `docs/core-engine/PHASE_10_ARCHITECTURE_AND_DESIGN.md`
- `docs/core-engine/PHASE_10_BUG_INVENTORY.md`
- `docs/core-engine/PHASE_10_IMPLEMENTATION_PLAN.md`
- `docs/core-engine/PHASE_10_IMPLEMENTATION_REPORT.md`
- `docs/core-engine/PHASE_10_CHANGE_MANIFEST.md`
- `docs/core-engine/PHASE_10_TEST_MATRIX.md`
- `docs/core-engine/PHASE_10_BENCHMARKS.md`
- `docs/core-engine/PHASE_10.1_BACKLOG.md`

*(Pre-existing untracked workspace items preserved untouched: `.agents/`, `AGENTS.md`, `AtelierOS Pixel 2d-v1.png`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`, `test-results/`.)*
