---
name: spatial-office-ui
description: Design and verify AtelierOS's synchronized 3D Three.js and 2D Phaser spatial office interfaces, camera projection anchors, room projectors, and subagent hierarchy overlays without altering protected geometry or art assets.
---

# Spatial Office UI & 2D/3D Parity

Use this skill when connecting runtime agent state, subagent hierarchies, or room projectors (`wall_screen`, `projector_screen`) to AtelierOS's 3D Three.js engine and 2D Phaser canvas.

## Non-Negotiable Preservation Rules

1. **Zero geometry or art tampering.** Never alter building dimensions, room coordinates, furniture placement schemas, doors, wall meshes, or protected texture assets (including `AtelierOS Pixel 2d-v1.png`, starter layout items, and Ponytail/TestSprite assets).
2. **Preserve camera physics and render budgets.** Keep the Phase 8 baseline targets (`<=5%` steady-state FPS delta, baseline `628` Three.js draw calls and `499,783` triangles untouched when no new 3D geometry is required).
3. **Never embed React state inside render ticks.** Render engines publish throttled screen-space anchors (`>=60ms` or `>=2px` delta) via external store subscriptions (`useSyncExternalStore` with cached snapshots), never triggering per-frame React root rerenders.

## Architecture & Projection Rules

- **3D Scene (`AtelierEngine`, `ScreenManager`, `RoomBoards`, `SmartScreenRenderer`):**
  - Agents and displays anchor to canonical `Object3D` world transforms projected through the active Three.js camera frustum (`Vector3.project(camera)`).
  - Room displays (`wall_screen`, `projector_screen`) redraw only when bound source payloads change or explicit source selection updates.
- **2D Scene (`OfficeScene`, `Office2DCanvas`, `hitTestWorldPoint`):**
  - Respect installed Phaser 3 camera APIs (`camera.worldView`, zoom, scrollX/scrollY) using existing canvas-to-client coordinate projection. Do not copy API signatures from unverified Phaser major versions.
  - Maintain consistent world-space hit-testing priority: agents > bots > pets > workstations > room displays > rooms.
- **Parent-Child Subagent Visualization:**
  - Anchor child worker indicators strictly to verified `SubagentActivationRecord` rows keyed by canonical `agentId` + `activationId` + `sessionId`.
  - Keep visual tethers decorative; clicking a child indicator opens the unified inspector for that worker's real runtime state.
- **Room Projector Source Selection:**
  - Default every projector display to read-only rendering anchored to `displayId` plus stable runtime IDs (`agentId`, `sessionId`, `taskId`, `roomId`).
  - Terminal input via a projector requires an explicit separate confirmation/permission gate.

## Verification Gates

See `references/2d-3d-parity-checklist.md` for mandatory verification commands and screenshot checkpoints before completing spatial UI work.
