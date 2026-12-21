# AtelierOS Phase 10.1 (M4.1) — Change Manifest

Layered on top of the preserved uncommitted Phase 10 working tree (`feat/core-engine-phase-10`, base commit `8f0ce60abc64734a2dea3674bb1d7db103da2d29`). Snapshot backup: `C:\Users\yashb\AppData\Local\AtelierOSBackups\phase10-baseline-20261220T082947Z`.

**Dependency manifests modified:** None (`package.json`, `bun.lock`, `Cargo.toml`, `Cargo.lock` untouched).

---

## New Files Created in Phase 10.1
| Path | Purpose |
|---|---|
| `client/atelier-planner/src/features/simulation/PerformanceGovernor.ts` | Centralized 4-mode visual/render/simulation policy governor |
| `client/atelier-planner/src/features/workspace/terminalFlowControl.ts` | Watermark-based xterm.js flow controller + truncation banner formatter |
| `client/atelier-planner/src/features/workspace/shortcutCatalog.ts` | Categorized searchable catalog of verified working shortcuts |
| `client/atelier-planner/src/features/workspace/projectorActivity.ts` | Canonical `deskItemId` room-activity summary builder with secret redaction & rotation |
| `client/atelier-planner/src/features/workspace/components/UsagePopover.tsx` | Truthful read-only provider usage & CLI availability popover |
| `client/atelier-planner/src/features/workspace/components/OfficeCommandComposer.tsx` | Bottom-centered unified Atlas/agent/task/file/folder/voice composer |
| `client/atelier-planner/scripts/test-phase10-1-contracts.ts` | Phase 10.1 unit + static UI contract tests (incl. on-demand CLI probe check) |
| `scripts/verify_p10_1_desktop_isolated.py` | Isolated native Windows E2E verifier (fail-closed `exit(78)`, tracks only spawned PID) |
| `docs/core-engine/PHASE_10.1_ARCHITECTURE_AND_DESIGN.md` | Architecture & design spec |
| `docs/core-engine/PHASE_10.1_UI_CONTROL_AUDIT.md` | Complete TopBar & bottom HUD control audit |
| `docs/core-engine/PHASE_10.1_IMPLEMENTATION_REPORT.md` | Implementation summary |
| `docs/core-engine/PHASE_10.1_CHANGE_MANIFEST.md` | This manifest |
| `docs/core-engine/PHASE_10.1_TEST_MATRIX.md` | Test results matrix |
| `docs/core-engine/PHASE_10.1_BENCHMARKS.md` | Measured performance & forensic breakdowns |
| `docs/core-engine/PHASE_10.1_KNOWN_LIMITATIONS.md` | Pending live verification, external creds, and hardware notes |

---

## Existing Files Modified in Phase 10.1
| Path | Summary of Change |
|---|---|
| `client/atelier-planner/src-tauri/src/lib.rs` | Deduplicated `atelier://window-visibility` emission via `AtomicU8` static |
| `client/atelier-planner/src-tauri/src/runtime_supervisor/process.rs` | Added `OutputRing::add_dropped_bytes` |
| `client/atelier-planner/src-tauri/src/runtime_supervisor/pty.rs` | Bounded `PTY_MAX_QUEUE_BYTES = 4 MiB` drop-oldest queue; idle-gated `12 ms` interactive echo + `68 ms` (`<= 15 Hz`) burst coalescer |
| `client/atelier-planner/src/app/App.tsx` | Wired `PerformanceGovernor`, `OfficeCommandComposer`, searchable `shortcuts-modal`, `handleRunOfficeNlIntent`, decoupled `AgentBadgeOverlay`, cleaned bottom HUD, deferred SQLite reads (`rAF+250ms`), removed passive `12 s` CLI probe timer (on-demand via `TopBar` & workspace open), 10 s active-only projector rotation |
| `client/atelier-planner/src/features/canvas/brain/NeuralBrainCore.ts` | `BASE_SCALE = 1.15` (+15% visual scale), `setPaused` / `isPaused` |
| `client/atelier-planner/src/features/canvas/engine/AgentController.ts` | `setAnimationsPaused` / `areAnimationsPaused` (`mixer.timeScale = 0/1`) |
| `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` | `setPerformanceMode`, `getPerformanceState`, `webglRenderCount`, `lastWebglRenderAt`, suspended `animateTick` & `idleHeartbeatTimer`, disposed legacy `egressGroup` |
| `client/atelier-planner/src/features/canvas/engine/RoomBoards.ts` | Canonical `deskItemId` room-to-agent association + `buildAutoRoomActivityCard` |
| `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` | `setPerformanceMode` / `getPerformanceState` using Phaser 3.90 `sleep`/`pause`/`wake`/`resume` |
| `client/atelier-planner/src/features/office2d/Office2DCanvas.tsx` | Threaded `performanceMode` prop into `OfficeScene` |
| `client/atelier-planner/src/features/workspace/components/TopBar.tsx` | Removed Brand/Export/Fire; renamed `Room Labels`; wired `UsagePopover` + `onEnsureCliProbe` |
| `client/atelier-planner/src/features/workspace/components/LeftPanel.tsx` | `office_rooms: false` default collapsed, hover/focus/Escape/pin disclosure (`180 ms` debounce) |
| `client/atelier-planner/src/features/workspace/components/RightPanel.tsx` | Renamed `room_default` to `Auto Activity / Room Default`, added `Resume Auto` |
| `client/atelier-planner/src/features/workspace/components/WorkspaceStageHost.tsx` | Added `appearance-brand-section` color swatches inside `settings_appearance` |
| `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx` | Ref-backed `viewingHistoricalId`/`clearedSeqBySession` (zero remounts), `scrollback: 3000`, `TerminalFlowController`, merged `write()`, truncation banner, adaptive pump, rAF resize |
| `client/atelier-planner/src/features/workspace/components/AgentModal.tsx` | Added optional `suggestedName`, `draftNotice`, `agent-draft-approval-notice` |
| `client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx` | Hid duplicate inner `Back to Office` when embedded; passed `providers`, `installations`, `onNavigateTab` to `IntegrationsCenterPanel` |
| `client/atelier-planner/src/features/workspace/components/InboxWorkspace.tsx` | Tucked raw JSON/metadata inside collapsed `<details data-testid="inbox-raw-details">` |
| `client/atelier-planner/src/features/workspace/components/IntegrationsCenterPanel.tsx` | 4-tab bar (`Apps & Services`, `AI Providers`, `Keys & Secrets`, `AI Tools`), honest IDE vs CLI separation |
| `client/atelier-planner/src/features/workspace/components/PixelTransitionOverlay.tsx` | Cleaned up nested `safetyFinishTimer` / `completeTimer` |
| `client/atelier-planner/src/features/workspace/voice/voiceCommands.ts` | Added `parseOfficeNlIntent` deterministic NL office command parser |
