# AtelierOS — Complete Feature Inventory & Classification (Phase 0)

> **Machine-Readable Feature Mapping:** [FEATURE_FILE_MAP.csv](file:///c:/Users/yashb/Desktop/open-agents/docs/audit/FEATURE_FILE_MAP.csv) (`27` major application features & developer subsystems mapped to UI triggers, hooks, renderers, persistence, and classifications).
> **Note:** Classifications strictly reflect code inspection, CI smoke verification, and runtime evidence from this Phase 0 audit. Any feature relying on external services or unshipped release manifests is explicitly flagged `IMPLEMENTED_NOT_VERIFIED`.

---

## Classification Legend
- **`WORKING_VERIFIED`** — Active user-facing feature backed by reachable production code and verified behavior/smoke tests.
- **`WORKING_PARTIALLY`** — Functional in core scope, but has structural splits (e.g., 3D Customize Mode doesn't update 2D; voice depends on host SpeechRecognition; layout presets are console-only).
- **`IMPLEMENTED_NOT_VERIFIED`** — Implemented across client/Rust/backend, not yet live-proven end-to-end (e.g., v1.1 signed auto-updater against live GitHub release, external Python/Bun AI gateways).
- **`PLACEHOLDER`** — Static stub/registry without live backing.
- **`INACTIVE_OR_UNREACHABLE`** — Dead source code with zero imports (`0` callers).
- **`LEGACY_DUPLICATE`** — Superseded implementation still compiled into production bundle (e.g., Phase 14.5 Canvas 2D fallback).
- **`UNKNOWN`** — Requires further live harness probe.

---

## 1. Core Spatial Workspace & Rendering Features

| Feature | Classification | Trigger / UI Surface | Key Files | Findings & Architectural Reality |
|---|---|---|---|---|
| **3D Office Viewport & Camera Controls** | `WORKING_VERIFIED` | Default viewport, `TopBar.tsx` camera presets (`Orbit`, `Top View`, `Command`, `Knowledge`), pointer drag/wheel | `useAtelier.ts`, `AtelierEngine.ts`, `PostFX.ts`, `AtmosphericSky.ts`, `LightingZoneManager.ts` | Hybrid carved GLB + procedural world. **Critical finding:** `main.tsx` wraps `<App />` in `<React.StrictMode>`, causing dev browser (`localhost:5173`) to construct `AtelierEngine` and parse the GLB twice simultaneously! |
| **GLB Building Shell + Procedural Hybridization** | `WORKING_VERIFIED` | Automatic on 3D boot (`Preparing 3D Office Workspace...`) | `BuildingLoader.ts`, `BuildingDoorCarver.ts`, `MaterialTheme.ts`, `GlassArchitecture.ts`, `ArchitecturalSeals.ts`, `WallSurfaceIndex.ts` | Loads 14.57 MB Tripo GLB (`1,878,665` tris), carves doorway triangles in JS at boot, applies custom triplanar GLSL shader (`9` PBR uniforms + `origMap` backed by `12×3=36` procedural canvases), and layers procedural doors, 32 glass windows, Brain glass arcs, and floor seals. Missing `if (this.disposed)` / abort guard in `BuildingLoader.ts:78` & `AtelierEngine.ts:446`. |
| **2D Pixel-Art Office (Phaser 3)** | `WORKING_VERIFIED` | `TopBar.tsx` `2D / 3D` toggle, keyboard `V` | `Office2DCanvas.tsx`, `OfficeScene.ts`, `AgentSprite.ts`, `HelperBotManager.ts`, `PetCompanion.ts`, `premium/*.ts` | Dynamically code-split (`phaser` + `OfficeScene` chunks). Preloads `176` unrendered/fallback PNGs (`167` unplaced furniture + `1` skipped `floor_art` + `2` unplayed/fallback anims + `6` fallback campus) + `9` duplicate aliases (`3` active layout PNGs double-loaded). **Bug found:** `OfficeScene.ts:614, 683` passes 3D `placedItems` coordinates into 2D `hitTestWorldPoint`. |
| **2D / 3D Pixel Transition Curtain** | `WORKING_VERIFIED` | Triggered during every 3D <-> 2D switch | `PixelTransitionOverlay.tsx`, `App.tsx` | Intentionally renders a 28×28px full-screen pixelation curtain (`COVER 230ms` + `HOLD 80ms` + `REVEAL 250ms`, `910ms` safety timeout). Directly matches the ~60s "pixelated screen" frame in user recording! |
| **2D Canvas Fallback (Phase 14.5)** | `LEGACY_DUPLICATE` | Triggered only if dynamic `import('phaser')` fails | `Office2DCanvasFallback.tsx`, `Office2DRenderer.ts`, `Camera2D.ts`, `renderer/painters/*.ts` | Draws blueprint glyphs from 3D `placedItems` (asymmetrical vs Phaser's static layout JSON). Statically bundled into main `index` JS chunk even when Phaser loads; shares `hitTest.ts` (`Camera2D` type dep) and `theme.ts` (`P2D`, `STATUS_2D`) with Phaser. |
| **CEO First-Person Mode (Camera B)** | `WORKING_VERIFIED` | `TopBar.tsx` `CEO View`, key `F`, `CeoHudOverlay.tsx` | `CEOFirstPersonController.ts`, `CEOPlayerEntity.ts`, `ceoSync.ts`, `CeoHudOverlay.tsx` | PointerLock + drag-look fallback + `[E]` interactive door/pet/screen focus; projects pose onto 2D plan via `map3DTo2DCeoPose`. |

---

## 2. Customization, Persistence & Export Features

| Feature | Classification | Trigger / UI Surface | Key Files | Findings & Architectural Reality |
|---|---|---|---|---|
| **Customize Mode (Place / Rotate / Delete / Undo / Reset)** | `WORKING_PARTIALLY` | `TopBar.tsx` `Customize`, `LeftPanel.tsx`, `RotationHud.tsx`, `Del` / `Ctrl+Z` / `Q` / `E` / `R` | `AtelierEngine.ts`, `LeftPanel.tsx`, `RotationHud.tsx`, `catalog.ts` | Fully working and persisted in **3D + SQLite/localStorage**, but **split-brained from 2D**: 2D Phaser reads frozen `/data/atelieros-2d-layout.json` and ignores all furniture edits/deletes made in Customize Mode (`RoomScanner.ts` is console-debug-only via `window.atelierEngine.debugRooms()`). |
| **Starter Workspace v1 & Atomic SQLite Persistence** | `WORKING_VERIFIED` | Boot hydration, `TopBar` Reset Workspace (`default`), automatic save on mutation | `starterWorkspaceV1.ts`, `workspacePersistence.ts`, `desktopBridge.ts`, `atelieros-starter-workspace-v1.json`, `src-tauri/src/lib.rs` | `291` objects (`139` seats, **`$116,610`**). Native SQLite (`%APPDATA%\com.atelieros.desktop\atelieros.db`) mirrors into `localStorage` with corrupt JSON quarantine; **caveat:** `checksum` is written on upsert but NOT re-verified on `SELECT` in `bootstrapDesktopPersistence()` (`desktopBridge.ts:315-331`), `items: []` passes JSON validation, `2500ms` bootstrap timeout races `main.tsx:24`, and `workspace_backups` rows are written only on `pre_reset` / `initial_migration`. |
| **Multi-Workspace Switching** | `WORKING_VERIFIED` | URL `?workspace=<id>`, `AtelierEngine.switchWorkspace()`, `RightPanel.tsx` | `workspacePersistence.ts`, `AtelierEngine.ts`, `desktopBridge.ts` | Per-workspace SQLite/localStorage scoping works; 2D layout stays static per app rather than per workspace. |
| **Export Floorplan PDF Sheet** | `WORKING_VERIFIED` | Export modal (`exportOpen`) -> `Generate PDF` button (`App.tsx:1262`) | `App.tsx` (`handleExport`), `jspdf` | Exports A4 floorplan vector diagram + itemized inventory PDF via `jsPDF` (no PNG or JSON UI export; console `exportLayout()` only). **Heavy bloat impact:** top-level static `import { jsPDF } from 'jspdf'` forces `781.4 KB` (`vendor-pdf` + `index.es`) into initial bundle load. |
| **Procedural Layout Presets & Console Debug APIs** | `WORKING_PARTIALLY` | Browser console `window.atelierEngine.resetOffice('dense'|'sparse'|'standard')`, `setArchitecturalDiagnostics`, `debugRooms`, `dumpObjectRegistry` | `RoomFurnisher.ts`, `layout/rooms/*.ts`, `builders.ts`, `coords.ts`, `ArchitecturalDiagnostics.ts` (`944` lines), `RoomScanner.ts`, `ObjectRegistry.ts` | No UI buttons expose these; compiled into main production JS bundle solely for dev/console inspection or programmatic preset reset. |

---

## 3. Agent Workforce, AI Gateway & Simulation Features

| Feature | Classification | Trigger / UI Surface | Key Files | Findings & Architectural Reality |
|---|---|---|---|---|
| **Hire, Configure & Offboard AI Employees** | `WORKING_VERIFIED` | `TopBar` / `RightPanel` Hire, click agent -> `AgentModal.tsx`, Remove -> Offboard confirm | `AgentModal.tsx`, `RightPanel.tsx`, `src/data/models.ts`, `AgentController.ts`, `characterRig.ts`, `OfficeScene.ts` | Adds/removes/updates staff across both 3D articulated rigs and 2D Phaser spritesheets and persists to `placedItems`. (`MODEL_REGISTRY` in `src/data/models.ts` lists Anthropic/OpenAI/Gemini options, whereas `AgentModal.tsx:52` & `AtelierEngine.ts` default/seed `'glm-4'`/`'claude-3-5-sonnet'`/`'o1-preview'`/`'gpt-4o-mini'` outside `MODEL_REGISTRY`.) |
| **Task Dispatch & Gateway Execution** | `WORKING_PARTIALLY` | `DispatchModal.tsx`, `App.tsx`, `useGateway.ts`, `AgentController.ts`, `RoomBoards.ts`, `SmartScreenRenderer.ts` | `DispatchModal.tsx`, `App.tsx`, `useGateway.ts`, `RightPanel.tsx` | Sends task over WebSocket when connected (`python_engine` / mock server). **Offline caveat:** when Gateway is offline (`RightPanel.tsx:527`: *"Engine offline — no simulated live activity"*), `handleDispatch` marks a task `'running'` locally and `sendMessage()` silently no-ops rather than running mock AI execution or screen telemetry. |
| **Voice Commands & Speech Synthesis** | `WORKING_PARTIALLY` | `TopBar` Mic button, `RightPanel` voice toggle | `useVoice.ts`, `voiceCommands.ts`, `useAgentSpeech.ts` | Intent routing (`VIEW`, `MEETING`, `LAYOUT`, `MOVE`, `STATUS`, `DISPATCH`) verified cleanly by `test:voice` (`13` assertions); live recognition requires host Web Speech API support. |
| **Interactive Doors, Autonomous Idle Walks & Team Standups** | `WORKING_VERIFIED` | Click doors (3D/2D), `[E]` in CEO View, Standup / Walk-To triggers, 60–120s idle timer | `doorGraph.ts`, `BuildingDoorCarver.ts`, `doorSystem.ts`, `IdleWalkManager.ts`, `unifiedNav.ts`, `navigation2d.ts` | Single shared `doorRegistry` toggles both 3D hinged meshes & 2D door sprites plus grid walkability (`paused_door` -> auto-open -> traverse). |
| **Simulation Clock, Day-Night Lighting & Quality Tiers** | `WORKING_VERIFIED` | `RightPanel` / `Settings` modal (Dawn/Day/Sunset/Night, Eco/Balanced/Ultra) | `SimulationTimeService.ts`, `qualitySettings.ts`, `shiftSchedule.ts`, `LightingZoneManager.ts`, `AtmosphericSky.ts`, `PostFX.ts` | Controls directional sun/sky color temperature, `InstancedMesh` campus density, `dpr` cap, `UnrealBloomPass` toggle, and agent shift schedules. |
| **Smart Desk Monitors & Live Room Wall Boards** | `WORKING_VERIFIED` | Automatic in 3D workstations (`ws: true`) & corridor boards | `ScreenManager.ts`, `SmartScreenRenderer.ts`, `RoomBoards.ts` | Frustum + wall-occlusion culling avoids redrawing off-camera `512×256` canvases. |
| **Office Pets (3D/2D) & 2D Helper Bots / Wildlife** | `WORKING_VERIFIED` | Automatic world entities; click to interact | `OfficePets3D.ts`, `PetCompanion.ts`, `HelperBotManager.ts` | Both 3D & 2D share 4 indoor pets (`Pixel`, `Mochi`, `Biscuit`, `Frost`). 2D adds `3` outdoor wildlife creatures + **`6` Helper Bots** (`Unit-01 Atlas`..`Unit-06 Host`). |
| **Human-in-the-Loop Approval Gate Modal** | `IMPLEMENTED_NOT_VERIFIED` | `App.tsx` `approvalData` modal on `approval_required` WS event | `App.tsx`, `useGateway.ts`, `python_engine/main.py` | UI modal renders & responds cleanly when driven by gateway event; depends on external LangGraph engine. |

---

## 4. Desktop Native Shell, Auto-Updater & External Backends

| Feature | Classification | Trigger / UI Surface | Key Files | Findings & Architectural Reality |
|---|---|---|---|---|
| **Tauri 2 Native Window, Single Instance & Security Guard** | `WORKING_VERIFIED` | Packaged EXE / MSI (`atelier-os.exe`) | `src-tauri/src/lib.rs`, `main.rs`, `tauri.conf.json`, `capabilities/default.json` | Single-instance lock, frameless BETA window controls, `F11` fullscreen IPC, external link navigation block, SQLite AppData persistence, 6s window-show failsafe. |
| **In-App Signed Auto-Updater (v1.1 Beta)** | `IMPLEMENTED_NOT_VERIFIED` | Settings "Check for Updates", `UpdatePromptCard.tsx`, `UpdatingScreen.tsx` | `updaterService.ts`, `UpdatePromptCard.tsx`, `UpdatingScreen.tsx`, `.github/workflows/release-windows.yml` | Semver logic, progress tracking, and error classification tested offline via `test:updater`; live GitHub `latest.json` + `.sig` verification NOT live-tested. **Release blocker found:** `.github/workflows/release-windows.yml:159` expects `docs/release/RELEASE_NOTES_v1.1.0.md` (currently missing!), and line `101` silently skips `.sig` / `latest.json` if `TAURI_SIGNING_PRIVATE_KEY` is unset. |
| **Python LangGraph / LiteLLM Gateway (`python_engine/`)** | `IMPLEMENTED_NOT_VERIFIED` | Opt-in WebSocket `ws://127.0.0.1:8000/ws/cognitive` via Settings | `python_engine/main.py`, `graph.py`, `router.py`, `docker-compose.yml` | External optional service (`Cognitive Engine Online` vs `Engine Offline`). `requirements.txt` misses `fastmcp`; `main.py:20` instantiates `mcp = FastMCP()` without mounting it onto FastAPI `app`. |
| **Bun Dev Mock WS Server (`client/atelier-planner/server/`)** | `IMPLEMENTED_NOT_VERIFIED` | Manual dev run (`ws://localhost:8787`) | `server/src/index.ts`, `mockAgent.ts`, `types.ts` | Dev mock server spawning `cmd /c echo`; left committed `task_*.txt` files. |
| **Legacy Dead Modules** | `INACTIVE_OR_UNREACHABLE` | None (`0` imports) | `buildingGenerator.ts`, `templates.ts` | Safe cleanup candidates after user sign-off. |
