# AtelierOS Phase 10.2 (M4.2) — Change Manifest

> **Historical Snapshot:** Lists Phase 10.2 edits layered onto `8f0ce60` when the version was `1.2.2`. Subsequent `v2.0.0` version/license/doc commits are merged locally on `main` (`5365a5d`). See [`docs/release/V2_0_0_FINAL_PRELAUNCH_ACCEPTANCE.md`](../release/V2_0_0_FINAL_PRELAUNCH_ACCEPTANCE.md).

All changes layered cleanly on top of uncommitted Phase 10 / 10.1 working tree on `feat/core-engine-phase-10` (base commit `8f0ce60abc64734a2dea3674bb1d7db103da2d29`). Zero new npm or Cargo dependencies added. Version remains `1.2.2`.

## Modified Files (Phase 10.2)
- `client/atelier-planner/src-tauri/src/runtime_supervisor/redactor.rs` — added `StreamRedactor::redact_live_chunk` (no trailing prefix holdback for live ConPTY display).
- `client/atelier-planner/src-tauri/src/runtime_supervisor/pty.rs` — dual redaction (live vs disk transcript), rolling byte-rate burst detector (`1 KiB` / `2 KiB per 150 ms` / `400 ms` hold / `2 ms` interactive fast path).
- `client/atelier-planner/src-tauri/src/runtime_supervisor/discovery.rs` — added allowlisted `resolve_shell_profile` (`auto`, `powershell`, `pwsh`, `cmd`).
- `client/atelier-planner/src-tauri/src/runtime_supervisor/mod.rs` — added `stream_generations` (`begin_terminal_stream`, `is_terminal_stream_current`, `stop_terminal_stream`).
- `client/atelier-planner/src-tauri/src/lib.rs` — added `resolve_user_home_workspace` (`%USERPROFILE%`), `shell_profile` in `StartTerminalSessionInput`, `runtime_stream_terminal_output` (`tauri::ipc::Channel`), and `runtime_stop_terminal_stream`.
- `client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs` — added `p10_2_conpty_interactive_cmd_powershell_python_and_echo_latency` and chunk-stats diagnostics on `conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly`.
- `python_engine/adapters/acp_client.py` — added `AcpSessionMissingError`, `_looks_like_session_missing`, `normalize_acp_prompt_blocks`, paginated capability-gated `list_sessions`, absolute `cwd` validation, and `cwd`/`replayMode`/`agentCapabilities` event metadata.
- `python_engine/runtime_service.py` — immediately persists updated `upstreamSessionId` to SQLite in `send_prompt`.
- `client/atelier-planner/src/platform/runtimeSupervisor.ts` — added `ShellProfileId`, `streamConptyTerminalOutput` (`Channel`), and `stopConptyTerminalStream`.
- `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` — serialized FIFO `drainInputQueue`, Tauri `Channel` streaming with watermark backpressure, `shellProfile` selector, `%USERPROFILE%` default cwd, `Shift+Insert`, `inXterm` Escape guard, `mousedown` focus, `acp-missing-session-recovery`, `limit=200`, `ProviderLogo`, JetBrains Mono default.
- `client/atelier-planner/src/features/workspace/components/UsagePopover.tsx` — portaled to `document.body`, `ProviderLogo`, Escape + outside-click refs.
- `client/atelier-planner/src/features/workspace/components/TopBar.tsx` — added `ActiveSessionsPopover`, portaled `ceo-voice-popover` and `time-popover` to `document.body`.
- `client/atelier-planner/src/features/workspace/components/OfficeCommandComposer.tsx` — fixed `messageType: 'direct_message'`, dynamic `rootAgentId`/`senderAgentId` lookup, guarded `dispatch_task` against `shell` adapter.
- `client/atelier-planner/src/features/workspace/components/AgentWorkbench.tsx` — fixed `messageType: 'note'` -> `'direct_message'`.
- `client/atelier-planner/src/features/workspace/components/InboxWorkspace.tsx` — fixed `messageType: 'operator_message'` -> `'direct_message'` and dynamic `rootAgentId`/`senderAgentId`.
- `client/atelier-planner/src/features/workspace/components/CliModelPicker.tsx` — added `ProviderLogo`.
- `client/atelier-planner/src/features/workspace/components/IntegrationsCenterPanel.tsx` — added `ProviderLogo` in AI Tools tab.
- `client/atelier-planner/src/features/workspace/components/AgentModal.tsx` — added `ProviderLogo` next to harness label.
- `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx` — added `ProviderLogo` next to adapter label.
- `client/atelier-planner/src/app/App.tsx` — wired `ActiveSessionsPopover` props (`liveSessions`, `onSelectSession`, `onOpenTerminals`) to `TopBar`; removed `'.'` workspace fallback.
- `client/atelier-planner/src/features/workspace/appearanceSettings.ts` — changed default `interfaceFont` to `'jetbrains_mono'`.
- `client/atelier-planner/src/styles/index.css` — switched `--font-ui`, `.font-display`, `.panel-title`, `.stat-value`, `.panel-section-title`, `.office2d-tooltip-title`, `.office2d-tooltip` to JetBrains Mono / `var(--font-ui)`.
- `client/atelier-planner/src/styles/pixel-theme.css` — switched to `var(--font-ui, 'JetBrains Mono', ui-monospace, monospace)`.
- `client/atelier-planner/src/app/AppErrorBoundary.tsx` — switched fallback UI font to JetBrains Mono.
- `client/atelier-planner/src/features/canvas/engine/ScreenManager.ts`, `src/features/office2d/renderer/painters/architecture.ts`, `src/features/office2d/renderer/painters/agents.ts`, `src/features/office2d/phaser/AgentSprite.ts` — switched canvas label defaults to JetBrains Mono.

## Added Files (Phase 10.2)
- `client/atelier-planner/src/assets/logos/antigravity-icon.svg` (5,301 B — official Google Antigravity full-color icon).
- `client/atelier-planner/src/assets/logos/codex-icon.svg` (1,769 B — Codex color SVG mark from `@lobehub/icons-static-svg`).
- `client/atelier-planner/src/features/workspace/providerLogoModel.ts` — pure logo-kind resolver.
- `client/atelier-planner/src/features/workspace/components/ProviderLogo.tsx` — accessible local SVG logo renderer with fallback.
- `client/atelier-planner/src/features/workspace/components/ActiveSessionsPopover.tsx` — portaled canonical Active Sessions popover.
- `client/atelier-planner/scripts/test-phase10-2-contracts.ts` — Phase 10.2 static/logic contract suite.
- `python_engine/test_p10_2_acp_repairs.py` — ACP block normalization, pagination, auth error, and missing-session tests.
- `scripts/verify_p10_2_desktop_isolated.py` — isolated native Windows E2E verification script.
- `docs/core-engine/PHASE_10.2_*.md` — Phase 10.2 engineering and release-readiness documents.

## Follow-Up Modifications (`P10.2-FU-01`..`10`)
- `client/atelier-planner/src-tauri/src/runtime_supervisor/pty.rs` — defaults `TERM=xterm-256color` (when unset or `"dumb"`) and `COLORTERM=truecolor` for ConPTY children.
- `client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs` — added `p10_2_fu01_conpty_vt_altscreen_truecolor_and_cli_tui_launch_policy` and `#[ignore]` `p10_2_fu01_live_installed_cli_tuis_conpty_smoke`.
- `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` — split into **Mode A · Shell**, **Mode B · CLI TUI** (truthful launcher catalogue), and **Mode C · ACP Session**; wired `term.onBinary`, `term.onTitleChange`, pre-launch `fitAddon.fit()`, and `Shell Console` label.
- `client/atelier-planner/src/features/workspace/components/TopBar.tsx` — added `Start Standup` immediately left of `Office`; updated focus button tooltip/aria-label.
- `client/atelier-planner/src/features/workspace/components/LeftPanel.tsx` — relocated `Toggle Room Zones` as `2D Room Zones` (`viewMode === '2d'`).
- `client/atelier-planner/src/features/workspace/components/RightPanel.tsx` — added canonical `Seats Placed`, truthful `Cognitive Engine` status, lazy-loaded `Transcripts & Activity` drawer, `shell`-adapter dispatch guard, non-`shell` default agent selection, and `lastTransitionReason` surfacing.
- `client/atelier-planner/src/features/workspace/components/OfficeCommandComposer.tsx` — unified file/folder/project-ref attachments into single `Attach Context` popover and defaulted recipient away from `shell` agents.
- `client/atelier-planner/src/features/workspace/phase4Contracts.ts` — changed `buildRuntimeAgentInputFromEmployee` default `fallbackWorkspaceRoot` from `'.'` to `''`.
- `client/atelier-planner/src/features/workspace/components/AgentWorkbench.tsx` — seeded new/imported agents with `activeProjectRoot || defaultWorkspaceRoot` (`%USERPROFILE%`), surfaced `lastTransitionReason`, disabled `Mark Ready` during active PIDs.
- `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx` — disabled `Reset Ready` while a live process is running.
- `client/atelier-planner/src/styles/pixel-theme.css` — added `.immersive-3d-active` chrome-hiding rules and `.immersive-focus-hint`.
- `client/atelier-planner/src/app/App.tsx` — removed `office-bottom-hud` and unused `seats` var, wired `onStartMeeting` & `zonesVisible`/`onToggleZones`, enabled `F` / `Esc` immersive 3D focus mode with `2.8 s` transient hint, passed `%USERPROFILE%` fallback to employee-agent sync helpers.
- `client/atelier-planner/scripts/test-phase10-1-contracts.ts`, `test-phase10-2-contracts.ts`, `scripts/verify_p10_2_desktop_isolated.py` — updated contracts and expanded isolated native E2E script for `FU-01`..`FU-05`.

## Final Stabilization Additions (`P10.2-FINAL-01`..`13`)
- `client/atelier-planner/src-tauri/src/migrations.rs` — added `MIGRATION_V10_SQL` (`agent_sessions.display_label`, `archived_at`), `LATEST_SCHEMA_VERSION = 10`, `ensure_runtime_agent_with_identity_conn`, `list_agent_sessions_filtered_conn`, `rename_agent_session_conn`, `set_agent_session_archived_conn`, `archive_finished_agent_sessions_conn`, `delete_or_archive_local_session_conn` (audit-preserving soft-archive when referenced).
- `client/atelier-planner/src-tauri/src/lib.rs` — stopped `runtime_start_terminal_session` from overwriting existing agent `runtime_adapter`/`role`/`display_name`/`state`; fixed `runtime_stream_terminal_output` cursor off-by-one (`page.next_seq.saturating_sub(1)`, preventing every second ConPTY chunk from being dropped); added `db_rename_runtime_session`, `db_archive_runtime_session`, `db_clear_finished_runtime_sessions`, `db_delete_runtime_session`; added `p10_2_final_session_management_and_agent_identity_protection` unit test.
- `client/atelier-planner/src-tauri/src/runtime_supervisor/discovery.rs` — updated `validate_cli_executable` to allow auto-discovered expected vendor-dir binaries inside `%USERPROFILE%` when `workspace_root == %USERPROFILE%` and `!is_explicit_override` (still rejects non-vendor paths, explicit overrides, and binaries inside non-home repo workspaces).
- `client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs` — expanded `p10_2_fu01_live_installed_cli_tuis_conpty_smoke` to `15 s` readiness window with `resize_session` and `interrupt_session` checks; added `p10_2_final_vendor_dir_under_home_and_output_ring_cursor` covering `OutputRing` cursor continuity and `%USERPROFILE%` vendor-dir rules.
- `client/atelier-planner/src-tauri/src/phase6_store.rs` — updated `AgentSessionRecord` literal for v10 fields.
- `python_engine/lifecycle.py` — fixed `TASK_STATUS_EVENT_MAP["cancelled"]` from `"task.failed"` -> `"task.cancelled"`.
- `python_engine/orchestrator.py` — blocked `runtimeAdapter == "shell"` in `dispatch_task` before queuing/failing.
- `python_engine/adapters/acp_client.py` — added `supports_remote_delete`, capability-gated `delete_remote_session`, structured `plan` & `locations` event forwarding.
- `python_engine/adapters/opencode.py`, `gemini.py`, `antigravity.py`, `runtime_service.py` — propagated and persisted negotiated `agentCapabilities`, `authMethods`, and `replayMode` into `agent_sessions.capabilities_json`.
- `python_engine/test_p10_2_acp_repairs.py` — added `test_delete_capability_gate_cancelled_event_and_shell_dispatch_guard`.
- `client/atelier-planner/src/platform/runtimeSupervisor.ts` — added `SessionRemovalResult`, `renameRuntimeSession`, `archiveRuntimeSession`, `clearFinishedRuntimeSessions`, `deleteLocalRuntimeSession`.
- `client/atelier-planner/src/features/workspace/phase4Contracts.ts` — added `terminationReason` handling in `classifySessionLifecycleState` so operator-terminated Win32 processes (exit `1`) report `Closed`/`Stopped` instead of `Failed`.
- `client/atelier-planner/src/styles/index.css` — added `.workspace-stage-maximized` layout rule.
- `client/atelier-planner/src/features/workspace/components/WorkspaceStageHost.tsx` — added terminal Maximize/Restore (`Ctrl+Shift+M`) and stopped `Escape` from leaving `terminals`.
- `client/atelier-planner/src/features/workspace/components/AcpEventStreamView.tsx` — new structured ACP renderer (coalesced messages, collapsed reasoning, tool cards/diffs, plans, permissions, auth guidance, expandable raw JSON).
- `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` — refactored to mutually exclusive single canonical viewport with per-session pooled xterm instances (`termPoolRef`), double-rAF `FitAddon.fit()` + `ResizePseudoConsole`, per-mode active session memory, dedicated `agent-console-<adapter>` IDs for standalone Mode B/C launches, full-viewport Mode B launcher, beginner-friendly Mode C ACP empty state, header metadata (`terminalTitle`, classification, `PID`) gated on `showConptySurface`, grouped session rail (`Running`/`Stopped`/`Recent history`), compact `⋯` menus, and single Maximize/Restore button.
- `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx` — fixed `loadSeqRef` + ref-stabilized `agents`/`tasks` (no 3s polling cancellation), moved `probeCliRuntimes()` and sidecar-backed RPCs (`mcp_list_servers`, `skills_catalog_list`, `capabilities_list_permissions`) out-of-band so local SQLite state renders immediately (`Live (2.5s updates)` with zero stuck `Syncing…`), added 6-dimension state matrix, strict canonical ID event correlation (`showAllAgentEvents` opt-in), `terminationReason` propagation, legacy cancelled `task.failed` suppression, grouped incident alerts with expandable technical diagnostics, and honest `Reset Ready` guard.
- `client/atelier-planner/scripts/test-phase10-2-contracts.ts` — added P10.2-FINAL-01..06 assertions.
- `scripts/verify_p10_2_desktop_isolated.py` — updated for Mode A → Mode B launcher → full OpenCode `1.19.6` TUI wait (`Ask anything`/`1.19.6`) → Maximize/Restore → Mode C ACP empty state → Mode A buffer restore → Inspector `Syncing…` cleared & live session verification.
