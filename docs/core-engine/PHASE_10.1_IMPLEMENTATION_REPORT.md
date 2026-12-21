# AtelierOS Phase 10.1 (M4.1) — Implementation Report

**Date:** 2026-12-20  
**Branch:** `feat/core-engine-phase-10` (uncommitted local working tree layered on top of preserved Phase 10 snapshot; base checkpoint `8f0ce60abc64734a2dea3674bb1d7db103da2d29`).  
**Git policy honored:** Zero commits, pushes, merges, tags, version bumps (`1.2.2` preserved), or releases performed.  
**New npm / Cargo dependencies:** Zero (`package.json` and `Cargo.toml` unchanged).

---

## Summary of Delivered Work

### P10.1-00 — Protected Baseline & Audit
- Audited `feat/core-engine-phase-10`, staged/unstaged changes, untracked files, and Phase 10 manifest parity.
- Saved external baseline snapshot (`94` files, `git_diff_unstaged.patch`, `sha256_manifest.json`, `host_db_baseline.json`, and backed-up Phase 10 production binary `atelier-os-phase10-prod.exe`) at `C:\Users\yashb\AppData\Local\AtelierOSBackups\phase10-baseline-20261220T082947Z`.
- Built isolated Phase 10 baseline executable (`test-results/bin/atelier-os-p10-iso.exe`) and recorded 3-run baseline benchmark (`test-results/p10_1-baseline-benchmark.json`).

### P10.1-01 — Centralized `PerformanceGovernor` & Background Render Suspension
- Added `client/atelier-planner/src/features/simulation/PerformanceGovernor.ts` with 4 priority-ordered modes: `background_hidden`, `workspace_foreground`, `modal_interaction`, `office_interactive`.
- Updated `AgentController.ts` (`setAnimationsPaused`, `mixer.timeScale = 0/1`), `NeuralBrainCore.ts` (`setPaused`), `AtelierEngine.ts` (`setPerformanceMode`, `getPerformanceState`, `webglRenderCount`, `lastWebglRenderAt`, `isRenderBlocked` honors policy, `idleHeartbeatTimer` gated on `allowOfficeSimulation`, `animateTick` returns `{ continueLoop: false }` when suspended), `OfficeScene.ts` (`sleep`/`pause`/`wake`/`resume` for Phaser `3.90.0`), `Office2DCanvas.tsx` (`performanceMode` prop), `PixelTransitionOverlay.tsx` (cleanup of nested timers), and `src-tauri/src/lib.rs` (`AtomicU8` deduplication for `atelier://window-visibility`).
- Live E2E (`verify_p10_1_desktop_isolated.py`) verified opening Terminal switches governor to `workspace_foreground` with `animations_paused: true`, `brain_paused: true`, `scheduler_blocked: true`, and **`webgl_render_delta_1_5s: 0`**, while returning to Office resumes cleanly with zero animation jump. Real CLI processes, ConPTY sessions, and Python orchestration continue unaffected outside the renderer.

### P10.1-02 — Terminal Streaming, Bounded Buffering & xterm.js Flow Control
- Added `client/atelier-planner/src/features/workspace/terminalFlowControl.ts` (`TerminalFlowController`: `128 KiB` high / `32 KiB` low / `16 KiB` batched ack + `formatTruncationBanner`).
- Updated `src-tauri/src/runtime_supervisor/process.rs` (`OutputRing::add_dropped_bytes`) and `pty.rs` (`PTY_MAX_QUEUE_BYTES = 4 MiB` dropping oldest bytes without stalling the OS pipe reader).
- **Bug caught and fixed by Rust test suite:** Initial adaptive `12 ms` fast-path (`< 4 KiB`) + `45 ms` burst window triggered ~80 Hz chunks (`641` chunks / `12.15 s`) during sustained 10,000-line output. Fixed by gating the `12 ms` interactive fast-path on `last_flush.elapsed() >= 120 ms` (idle echo only) and setting `PTY_BURST_INTERVAL = 68 ms` (`<= 15 Hz` ceiling). Re-verified `conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly` **PASS in `4.49 s`**.
- Updated `RuntimeTerminalWorkspace.tsx`: moved `viewingHistoricalId` and `clearedSeqBySession` to refs (no `Terminal` remount on session/history toggle), `scrollback: 3000`, chunk coalescing into a single `write()`, watermark flow control, explicit truncation notice banner, adaptive `16 ms / 90 ms` pump, and rAF-coalesced resize.

### P10.1-03..05 — Toolbar Cleanup, Label Decoupling, Studio Rooms & Brain Scale
- Removed from `TopBar.tsx` / bottom HUD (`App.tsx`): standalone Brand swatch (relocated to `Settings -> Appearance & UI` in `WorkspaceStageHost.tsx`), office `Export` PDF button (eliminated unused `vendor-pdf` `630.14 kB` chunk; MCP/agent/backup exports untouched), `Fire` button + continuous `egressArrows` loop, duplicate bottom `Labels` button, duplicate bottom `Fullscreen`, `Home`, `Zoom In/Out`, `Crosshairs`, and `Dollhouse`. See [PHASE_10.1_UI_CONTROL_AUDIT.md](./PHASE_10.1_UI_CONTROL_AUDIT.md).
- Decoupled **Room Labels** (`labelsVisible` toggle, `L` hotkey) from **Agent Labels** (`AgentBadgeOverlay` always visible in 2D and 3D while in Office view). Live E2E confirmed `6 -> 6` badges visible in 3D and `6` in 2D with Room Labels hidden.
- `LeftPanel.tsx`: Studio Rooms defaults collapsed (`office_rooms: false`), expands on hover/focus with `180 ms` debounce, click-to-pin, and `Escape` dismiss (WCAG 2.2 hover/focus compliant).
- `NeuralBrainCore.ts`: scaled central brain visual by **`+15%`** (`BASE_SCALE = 1.15`) without changing building geometry, dais, or camera physics.

### P10.1-06..09 — Command Composer, Projectors, Usage, Shortcuts, Inbox & Integrations
- Created `OfficeCommandComposer.tsx` (solid dark glass `rgba(20, 17, 16, 0.94)` — no `backdropFilter` blur; `transition-colors` instead of `transition-all`): Atlas/agent selector, `Direct Message` / `Dispatch Task` / `Office Command` routing explanation, `<ProjectPicker />`, validated file/folder attachments, hold-to-talk `Ctrl + Alt + Space`, and live canonical `Working · Waiting · Idle` counts.
- Added `parseOfficeNlIntent` in `voiceCommands.ts`; agent creation requests (e.g., `"Atlas, create a new research agent"`) open a pre-filled `AgentModal` draft with `agent-draft-approval-notice` — never auto-creating agents or granting permissions silently.
- Created `projectorActivity.ts` + wired `RoomBoards.ts` (`deskItemId` canonical mapping, secret redaction, 3 rotating cards every `10 s` strictly while `office_interactive` + active work) and `RightPanel.tsx` (`Resume Auto` control via `atelier.projectorBindings.v1`).
- Created `UsagePopover.tsx` with truthful availability badges (`Available`, `Refreshing`, `Stale`, `Not available`, `Not authenticated`, `Not installed`, `Unsupported`, `Unknown`), fixed `vcodex-cli` version prefix bug, and wired `onEnsureCliProbe` so CLI probing runs on-demand when opening Usage.
- Created `shortcutCatalog.ts` + searchable categorized `shortcuts-modal` listing only working shortcuts.
- `InboxWorkspace.tsx`: raw JSON/metadata tucked inside collapsed `<details data-testid="inbox-raw-details">`.
- `IntegrationsCenterPanel.tsx`: 4-tab structure (`Apps & Services`, `AI Providers`, `Keys & Secrets`, `AI Tools`) with VS Code/Cursor honestly presented as IDEs rather than CLI agents.

### P10.1-11 — Startup Remediation & 2D/3D Listener Churn
- Deferred initial SQLite read hydration past initial paint (`rAF + 250 ms`).
- Eliminated the passive `12 s` startup `probeCliRuntimes(false)` timer in `App.tsx` (strictly on-demand on opening `Usage`, `Agents`, `Terminals`, `Providers`, `Integrations`, or `System & Voice`) after `compare_forensics.py` and benchmark timing showed the timer fired inside `boot_10s` (cold runs) and right during post-boot `fps_3d_drag`.
- Controlled A/B startup test (`task-376`) measured **cold `-8.9%`** (`2,722.7 -> 2,480.4 ms` median) and **warm `-27.4%`** (`1,568.5 -> 1,138.1 ms` median).
- 10x 2D/3D switch stress pre-GC listeners dropped from `+1,296` (`2,691 -> 3,987`) to **net negative** (`2,178 -> 1,797`), post-GC JS heap `38.04 -> 36.77 MB`.
- `ForensicProfiler` (`task-338`) confirmed `P10_1_FINAL` drag frame time (`mean=8.516 ms`, `p50=5.600 ms`, `120.41 FPS`) is **faster** than `P10_BASE` (`mean=9.258 ms`, `p50=6.300 ms`, `116.41 FPS`) before the removed timer fired.

## Final Build & Verification Status
- Final isolated release build (`test-results/bin/atelier-os-p10_1-iso.exe`): **`16,117,760` bytes** (`-207,872` bytes vs Phase 10), SHA-256 `22E0585E38BC6C3B98C38E0030B954819D5D18A6A54DFE6E3AB662F14579D28A`.
- Automated unit/static suites: **ALL PASS** (`tsc -b`, `eslint --max-warnings 0`, `10/10` Bun suites, `42/42` Python tests, `validate-2d-layout.py` `9/9`, Rust `clippy`, `msstore` check, `53/54` full Rust suite + fixed `conpty_10000_line_stress` `PASS` in `4.49 s`).
- Live E2E & 3-run benchmark on the **rebuilt post-tweak** binary (`15:28:08`) are pending user closing their active `cargo run` debug instance (`target\debug\atelier-os.exe`, PID `19440`, started `15:25:15`), because `tauri_plugin_single_instance` exits any second instance cleanly (`0`). See [PHASE_10.1_KNOWN_LIMITATIONS.md](./PHASE_10.1_KNOWN_LIMITATIONS.md).
