# AtelierOS Phase 10.1 (M4.1) — Architecture and Design

**Branch:** `feat/core-engine-phase-10` (uncommitted local working tree layered on top of preserved Phase 10 snapshot; base checkpoint `8f0ce60abc64734a2dea3674bb1d7db103da2d29`).  
**Application Dependencies Added:** Zero (`package.json` and `Cargo.toml` unchanged).

---

## 1. Centralized `PerformanceGovernor`

`client/atelier-planner/src/features/simulation/PerformanceGovernor.ts` separates three distinct concerns:
1. **Office visual simulation** (walking mixers, brain rotation/waves, campus/pet motion, ambient timers).
2. **Office rendering** (Three.js `SingleFrameScheduler` WebGL submissions, Phaser 3.90 scene `update`/`render` loop).
3. **Real agent and process execution** (Rust ConPTY/Job Objects, Python orchestration, SQLite event persistence).

### Four Priority-Ordered Modes
| Mode | Condition | Visual Sim | Rendering | Real Agents / IPC |
|---|---|---|---|---|
| `background_hidden` | `document.hidden` or native window minimized (`atelier://window-visibility`) | Paused | Stopped (`setBlocked(true)` / Phaser `sleep`) | **Continues** |
| `workspace_foreground` | `activeWorkspace !== 'office_home'` (Terminal, Processes, Tasks, Inbox, etc.) | Paused (`mixer.timeScale = 0`, `brain.setPaused(true)`) | Stopped (last static frame preserved; `0` WebGL submits) | **Continues** |
| `modal_interaction` | Blocking dialog open over office | Paused | Suspended (Three.js frozen; Phaser `pause` keeps static frame) | **Continues** |
| `office_interactive` | Office visible, no covering workspace/modal | Active | Demand-driven (`0` WebGL submits when static) | **Continues** |

On resume to `office_interactive`, `AtelierEngine` resets `simClock` and `lastFrameTime` before calling `invalidateRender(2)` so agents and the brain never jump forward across elapsed wall-clock time. Native Tauri `atelier://window-visibility` emissions in `src-tauri/src/lib.rs` are deduplicated with an `AtomicU8` so drag/resize events do not spam IPC.

---

## 2. Terminal Streaming & xterm.js Flow Control

- **Rust ConPTY (`src-tauri/src/runtime_supervisor/pty.rs`, `process.rs`):**
  - Adaptive coalescing window: `12 ms` fast-path for small interactive echoes (`< 4 KiB`) after `>= 120 ms` idle, and strictly `<= 15 Hz` (`68 ms` / `256 KiB`) coalesced bursts during sustained streams (`conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly` passes in `4.49 s`).
  - Bounded pre-coalesce raw queue (`PTY_MAX_QUEUE_BYTES = 4 MiB`): the reader thread drains OS pipes unconditionally (never deadlocks), dropping oldest bytes and recording `dropped_bytes` in `OutputRing` when backlogged.
- **Frontend xterm.js (`RuntimeTerminalWorkspace.tsx`, `terminalFlowControl.ts`):**
  - `viewingHistoricalId` moved to a ref so switching between live and historical sessions never destroys/recreates the `Terminal` instance.
  - Watermark flow control (`128 KiB` high, `32 KiB` low, `16 KiB` batched ack interval) merges chunks per poll page into a single `term.write()`.
  - Adaptive `setTimeout` pump (`16 ms` active / `90 ms` idle, paused while hidden, flow-paused, or on ACP tab).
  - Explicit amber ANSI truncation notice printed whenever `page.droppedBytes` increases.
  - Scrollback bounded at `3,000` lines; resize events coalesced through `requestAnimationFrame`.

---

## 3. Spatial Office, Command Composer & Projectors

- **Independent Labels:** Room Labels (`labelsVisible` in TopBar / `L` hotkey) control only room banners/plaques; `AgentBadgeOverlay` is decoupled so agent labels remain always visible in both 2D and 3D while the office is shown.
- **Studio Rooms:** Defaults collapsed (`office_rooms: false`) on every launch, expands on hover/keyboard focus with `180 ms` leave debounce (zero flicker, WCAG 2.2 hover/focus compliant), dismisses on `Escape`, supports click-to-pin.
- **Central Brain (`NeuralBrainCore.BASE_SCALE = 1.15`):** +15% visual scale without altering building geometry, dais, or camera physics.
- **Bottom Command Composer (`OfficeCommandComposer.tsx`):** Bottom-centered above the minimal bottom HUD using solid dark glass (`rgba(20, 17, 16, 0.94)` — intentionally **no** `backdrop-filter: blur(...)` to avoid Chromium WebGL readback stalls). Supports Atlas/agent selection, explicit `Direct Message` / `Dispatch Task` / `Office Command` routing explanation, `<ProjectPicker />`, validated file/folder attachment references, hold-to-talk `Ctrl + Alt + Space`, and live canonical `Working · Waiting · Idle` summary.
- **Safe Voice/NL Agent Creation:** `parseOfficeNlIntent` converts phrases such as `"Atlas, create a new research agent"` into a pre-filled `AgentModal` draft with an explicit review/approval notice — never auto-creating agents or widening permission profiles.
- **Automatic Room Projectors (`projectorActivity.ts`, `RoomBoards.ts`):** Associates `runtimeAgents` via canonical `deskItemId` mapping, cycles 3 redacted read-only activity cards every `10 s` strictly while `office_interactive` and work is active, and keeps manual pin / `Resume Auto` parity via `atelier.projectorBindings.v1`.
- **Startup Deferral:** Local SQLite reads defer past initial frame (`rAF + 250 ms`); passive `probeCliRuntimes(false)` is **strictly on-demand** (zero startup timer — triggered only when opening `Usage`, `Agents`, `Terminals`, `Providers`, `Integrations`, or `System & Voice`), preventing CLI subprocesses (`opencode.exe`, `agy.exe`, `codex.exe`, `conhost.exe`) from spawning during startup or idle.
