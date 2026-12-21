# AtelierOS Phase 10.1 (M4.1) — UI Control Audit

Every visible office toolbar control was mapped to its callback, state owner, and underlying visual effect before removal or relocation. No core capability or configuration portability feature was destroyed.

---

## 1. Top Office Toolbar (`TopBar.tsx`)

| Control | Original Callback / State | Action Taken | Rationale & Preserved Equivalent |
|---|---|---|---|
| **Speak + Chevron** | `toggleListening()` / `useVoice` drawer | **Kept** | Core voice access; also surfaced prominently inside the bottom `OfficeCommandComposer`. |
| **Office / CEO Brain / 2D / 3D / CEO VIEW** | `setView(...)` / `handleToggleCeoView` | **Kept** | Essential office mode and camera navigation controls. |
| **Brand Color Swatch** | `prompt(...)` -> `handleBrand(c)` | **Moved to Settings -> Appearance & UI** (`WorkspaceStageHost.tsx`) | User-invoked optional customization; no longer occupies persistent toolbar space. Core `#141110` / `#d4622b` / `#a855f7` tokens preserved. |
| **Labels** | `toggleLabels()` -> `labelsVisible` | **Kept & Renamed `Room Labels`** | Now controls **room labels/plaques only**. Decoupled from `AgentBadgeOverlay`, so **agent labels remain always visible** in both 2D and 3D. |
| **Fullscreen (`fa-expand`)** | `toggleFullscreen2d()` | **Kept (Single Instance)** | Removed duplicate fullscreen icon from bottom HUD. |
| **Fire (`fa-route`)** | `handleToggleFire()` -> `engine.toggleFireEgress(show)` | **Removed (+ Dedicated Effect Disabled)** | Removed button from TopBar and disabled continuous `egressArrows` tube/cone animation loop inside `AtelierEngine.ts` (`toggleFireEgress` safely disposes any legacy group without allocating arrows). |
| **Sim Clock (`10:15`)** | `simulationTime` popover | **Kept** | Compact ambient lighting/shift schedule control. |
| **Usage** | `loadUsageSummaryLazy()` | **Upgraded (`UsagePopover.tsx`)** | Truthful read-only provider usage popover with honest `Available` / `Refreshing` / `Stale` / `Not available` / `Not authenticated` / `Not installed` / `Unsupported` / `Unknown` states and no fabricated quotas. |
| **Export (`fa-file-arrow-down`)** | `setExportOpen(true)` -> `jsPDF` floor-plan modal | **Removed from Office Toolbar** | Removed visible toolbar button and unused `jsPDF` bundle dependency (`vendor-pdf` `630.14 kB` chunk eliminated). Secret-free MCP config export, agent profile export, and Core Engine backup/import remain completely intact. |
| **Shortcuts (`fa-keyboard`)** | `setHelpOpen(true)` | **Upgraded (`SHORTCUT_CATALOG`)** | Searchable categorized shortcut palette listing only real, implemented keyboard bindings. |
| **Settings (`fa-gear`)** | `handleSelectHomeNav('settings_runtime')` | **Kept** | Direct access to System, Voice, Appearance & Brand Accent settings. |
| **Window Controls** | Native minimize / maximize / close | **Kept** | Standard desktop window chrome. |

---

## 2. Bottom Office HUD (`App.tsx` `office-bottom-hud`)

| Control | Original Callback | Action Taken | Rationale |
|---|---|---|---|
| **Home (`fa-house`)** | `sendCameraCmd('overview')` / `handleFocusRoom3D('overview')` | **Removed** | Duplicate of LeftPanel Home navigation and `R` / `0` keyboard reset. |
| **Zoom In (`fa-magnifying-glass-plus`)** | `zoomIn` / `zoomBy(0.8)` | **Removed** | Redundant with mouse wheel zoom and `+` / `=` shortcut. |
| **Zoom Out (`fa-magnifying-glass-minus`)** | `zoomOut` / `zoomBy(1.25)` | **Removed** | Redundant with mouse wheel zoom and `-` shortcut. |
| **Crosshairs (`fa-crosshairs`)** | Focus selected entity or center campus frame | **Removed** | Identified during audit as redundant target/re-center button duplicating entity selection & overview reset (`R` / `0`). |
| **Top Dollhouse (`fa-paper-plane`, 3D only)** | `handleView('top')` | **Removed** | Non-essential ortho dollhouse toggle; 2D top view provides crisp floor overview. |
| **Fullscreen (`fa-expand`, 2D only)** | `toggleFullscreen2d()` | **Removed** | Duplicate of TopBar Fullscreen button. |
| **Zones (`fa-layer-group`)** | `toggleZones()` | **Kept** | Unique spatial room-zone overlay toggle. |
| **Labels (`fa-tags`)** | `toggleLabels()` | **Removed** | Duplicate of TopBar `Room Labels` button. |
| **Start Standup** | `handleStartMeeting()` | **Kept** | Meaningful team orchestration action. |
| **Seat Count (`139 Seats`)** | `placedItems.reduce(seats)` | **Kept** | Truthful layout capacity readout. |
| **Cognitive Engine Status** | `isConnected` | **Kept** | Truthful Gateway connection indicator (`Cognitive Engine Online` / `Engine Offline`). |
