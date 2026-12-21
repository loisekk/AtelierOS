# AtelierOS Phase 10.2 (M4.2) — Architecture & Design

**Base branch:** `feat/core-engine-phase-10`  
**Base checkpoint:** `8f0ce60abc64734a2dea3674bb1d7db103da2d29`  
**Pre-change snapshot:** `C:\Users\yashb\AppData\Local\AtelierOSBackups\phase10_2-prechange-20261220T160033Z` (`122` files + DB backup)  
**Prior baseline verified:** `phase10-baseline-20261220T082947Z` (`94/94` manifest entries OK, `0` mismatches)

## 1. ConPTY Interactive Input & Streaming Pipeline

### Dual-Path Secret Redaction
Phase 10.1 routed live ConPTY display bytes through `StreamRedactor::push_chunk`, which holds back trailing partial prefixes matching `TOKEN_PREFIXES` (`"sk-"`, `"AIza"`, `"ghp_"`, `"gho_"`, `"ghu_"`, `"ghs_"`, `"github_pat_"`, `"xoxb-"`, `"xoxp-"`, `"xoxa-"`, `"AKIA"`, `"ATELIER_..."`) and `"Bearer "`. Consequently, typing `'s'`, `'g'`, `'x'`, `'A'`, or `'B'` vanished from the live terminal echo until subsequent bytes arrived.

Phase 10.2 splits redaction in `src-tauri/src/runtime_supervisor/pty.rs`:
- **Live Display Stream (`OutputRing` -> WebView):** calls `StreamRedactor::redact_live_chunk`, immediately redacting exact vault secrets, complete token/assignment patterns, and `suppress_until_newline` no-echo lines with **zero** prefix holdback.
- **Disk Transcript Stream (`TranscriptWriter`):** keeps a dedicated `StreamRedactor::push_chunk` instance with full cross-chunk split-secret holdback so split secrets never reach disk.

### Hysteresis Burst Coalescing
Replaced `last_flush.elapsed() >= 120 ms` (which forced normal 8–10 chars/sec typing onto the `68 ms` burst interval) with a rolling byte-rate burst detector (`pty.rs`):
- Interactive echo (`< 1 KiB` pending and `< 2 KiB` per `150 ms` window): flushes within `0–2 ms` (`PTY_INTERACTIVE_INTERVAL = 2 ms`).
- Sustained bulk output (`>= 1 KiB` pending or `>= 2 KiB` in `150 ms`): enters `68 ms` (`<= 15 Hz`) coalescing up to `256 KiB` with `400 ms` idle holdoff (`PTY_BURST_HOLD`).
- Bounded raw queue remains `4 MiB` with explicit `dropped_bytes` accounting and visible xterm truncation banners.

### Ordered Tauri v2 `Channel` Transport & FIFO Input Queue
- Added `runtime_stream_terminal_output` (`tauri::ipc::Channel<ProcessEventsPage>`) and `runtime_stop_terminal_stream` backed by per-session `stream_generations` inside `RuntimeSupervisor`, eliminating the Phase 10.1 `90 ms` JS poll timer while keeping `runtime_poll_terminal_output` for backward compatibility and tests.
- Added a serialized FIFO `drainInputQueue` (iterative `while` loop) in `RuntimeTerminalWorkspace.tsx` so rapid typing and ANSI escape sequences arrive at ConPTY strictly in order without artificial delay.
- Added `Shift+Insert` paste, `inXterm` guard on `Escape` so interactive CLIs receive Escape, and reliable `xterm.focus()` on container `mousedown`.

## 2. ACP Protocol Normalization & Session History Recovery

- Added `normalize_acp_prompt_blocks` in `python_engine/adapters/acp_client.py` enforcing standard ACP v1 content block types (`text`, `image`, `audio`, `resource`, `resource_link`). Rejects unsupported block types such as `{"type": "instruction"}` before transmission. Capability-gates `image`, `audio`, `resource` (`embeddedContext`), and separate `systemPrompt` field (falling back to `[System Context]` inside a compatible text block when not advertised).
- Added capability-gated, cursor-paginated `AcpSessionDriver.list_sessions(cwd)` checking `sessionCapabilities.list` and requiring `os.path.isabs(cwd)`.
- Added `AcpSessionMissingError` and `_looks_like_session_missing` (matching OpenCode 1.19.6 `-32603` `data.service == "session"` and missing-session strings). Complete paginated `session/list` misses fail cleanly with preserved metadata and zero fabricated history; incomplete pagination falls through to `session/resume`/`session/load`.
- Persists `upstreamSessionId` back to SQLite immediately on change inside `RuntimeSessionManager.send_prompt`.
- Never directly opens or writes OpenCode's private SQLite database.

## 3. Canonical Message Dispatch Fix (`HTTP 400`)

`migrations.rs` (`agent_messages.message_type CHECK`) and `phase7_store.rs` (`ALLOWED_MESSAGE_TYPES`) allow only: `task_handoff`, `clarification_request`, `progress_update`, `completion_delivery`, `failure_report`, `escalation`, `direct_message`, `reply`.

Fixed all three frontend callers sending unsupported types:
- `OfficeCommandComposer.tsx`: `'instruction'` -> `'direct_message'`, added guard rejecting `dispatch_task` targeting `runtime_adapter === 'shell'`.
- `AgentWorkbench.tsx`: `'note'` -> `'direct_message'`.
- `InboxWorkspace.tsx`: `'operator_message'` -> `'direct_message'`.
- Resolved recipient's own `rootAgentId` via `listAgentHierarchies()` (falling back to recipient ID for standalone rootless agents) with `payload.sentBy = 'desktop_operator'`, avoiding FK failures when `agent-ceo-root` has not yet been seeded.

## 4. Portal Popovers, Default Home CWD, Official Brand Logos & Typography

- **TopBar Popover Clipping Fix:** `.topbar-scroll` (`overflow-x: auto`) and `.glass-chip` (`backdrop-filter: blur(18px)`) created a clipping/containing block trapping `position: fixed` and `position: absolute` popovers. Moved `UsagePopover`, `ActiveSessionsPopover` (new dedicated button + panel wired to canonical `liveSessions` + lazy `listPersistedRuntimeSessions`), `ceo-voice-popover`, and `time-popover` into `createPortal(..., document.body)` anchored via `getBoundingClientRect()` with `zIndex: 1200`, viewport clamping, outside-click panel refs, and `Escape` dismissal.
- **Default Windows Home Directory:** Added `resolve_user_home_workspace` in `src-tauri/src/lib.rs` preferring `%USERPROFILE%` (then `app.path().home_dir()`), canonicalizing and stripping `\\?\`, used by `get_desktop_runtime_info().default_workspace_root` and blank/`. ` fallbacks in `runtime_start_terminal_session`. Added allowlisted `shellProfile` (`auto | powershell | pwsh | cmd`) in `discovery.rs` and `RuntimeTerminalWorkspace.tsx`. Standalone shells default to `%USERPROFILE%`; coding-agent sessions prefer an explicit selected project; restored sessions preserve their saved workspace.
- **Official Brand Logos:** Bundled locally in `src/assets/logos/` with zero runtime hotlinking and zero new dependencies: `antigravity-icon.svg` (from `https://antigravity.google/assets/image/brand/antigravity-icon__full-color.svg`) and `codex-icon.svg` (from `@lobehub/icons-static-svg` `codex-color.svg`). Wired via `ProviderLogo.tsx` + `providerLogoModel.ts` across `UsagePopover`, `ActiveSessionsPopover`, `CliModelPicker`, `IntegrationsCenterPanel`, `AgentModal`, `AgentInspectorView`, and `RuntimeTerminalWorkspace`.
- **Default Typography (`JetBrains Mono`):** Switched `DEFAULT_APPEARANCE_PREFERENCES.interfaceFont` to `'jetbrains_mono'`, updated `--font-ui`, `.font-display`, `.office2d-tooltip-title`, `pixel-theme.css`, `AppErrorBoundary.tsx`, terminal font, and 2D/3D canvas text defaults to offline `@fontsource/jetbrains-mono` (weights 400–700 already bundled locally; OFL 1.1 license at `public/licenses/JETBRAINS_MONO_OFL_1.1.txt`). Preserves existing users' explicitly saved `interfaceFont` preferences.
