# AtelierOS — 3D (GLB vs Procedural) & 2D (Phaser vs Legacy) Architecture Audit (Phase 0)

---

## 1. Definitive 3D Rendering & Scene Composition Audit

### Question Answered: Complete GLB, Procedural Engine, or Hybrid?
AtelierOS 3D (`AtelierEngine.ts`) uses a **Hybrid Architecture (Monolithic AI-Generated GLB Shell + Heavy Runtime Geometry Carving + Procedural Sealing/Glazing/Furniture/Campus/Agents)**, while an older purely procedural building generator (**`buildingGenerator.ts`**) sits dead and unimported (`0` callers).

1. **Base GLB Inspection (`client/atelier-planner/public/models/agent-build-v1.glb`):**
   - Exact size: `14,567,240` bytes (`13.89 MB`), compressed via `EXT_meshopt_compression` + `KHR_mesh_quantization`.
   - Internal scene graph: **`1` scene, `1` node (`tripo_node_22cabdfa-...`), `1` mesh, `1` primitive, `1` material, `1` embedded `4096×4096` JPEG (`2,840,777` bytes), `0` animations**, containing **`1,878,665` triangles** in one monolithic unsplit mesh.
2. **Runtime Boot Pipeline (`AtelierEngine.ts:446-520`):**
   - `BuildingLoader.loadBuildingGLB()` decodes `agent-build-v1.glb`, computes floor height (`floorY`), replaces the single Tripo material in `MaterialTheme.ts` (`applyMaterialTheme`) with a custom GLSL triplanar PBR `onBeforeCompile` shader sampling `9` custom PBR texture uniforms (from `PBRTextures.ts`'s `12` sets × `3` = `36` procedural `512×512` canvases) plus `origMap`, and runs **`carveDoorwaysAndBakeWalls()`** across ~1.88M triangles in JS to slice out doorways, archways, Reception east stair mounds, and Brain Rotunda transitions.
   - Next, **`WallSurfaceIndex`** indexes wall triangles into a 2D DDA grid, and **`DoorMeshManager` (`BuildingDoorCarver.ts`)**, **`GlassArchitecture.ts`**, **`ArchitecturalSeals.ts`**, **`WallArtGallery.ts`**, **`CampusEnvironment.ts`**, **`LightingZoneManager.ts`**, **`NeuralBrainCore.ts`**, **`OfficePets3D.ts`**, **`CEOPlayerEntity.ts`**, and **`StaticBatcher` + `catalog.ts`** procedurally construct all openings, glazing, interior floor seals, furniture, vegetation, pets, avatars, and screens on top.
3. **Orphaned Legacy Overlap:** `src/features/canvas/architecture/buildingGenerator.ts` (`181` lines, `createBuilding`) procedurally generates an entire 10-room masonry building from scratch; verified **0 imports and 0 callers** across the codebase (`LEGACY_DUPLICATE`).

### 3D Scene Component Origin & Cost Table

| Architectural Component | GLB Geometry? | Procedural Mesh? | Controlling Modules | Runtime Cost / Impact |
|---|---|---|---|---|
| **Exterior Walls & Facade** | **Primary** (monolithic GLB masonry shell, chamfered SW/SE corners) | **Patching** (T-junction corner seams, baseboard shoes, coping seals) | `BuildingLoader.ts`, `MaterialTheme.ts`, `BuildingDoorCarver.ts`, `ArchitecturalSeals.ts` | ~1.88M GLB tris scanned once on boot; custom triplanar shader on every fragment |
| **Interior Walls & Partitions** | **Primary** (GLB interior walls + central spine) | **Carved + Patched** (12+ doorways/archways triangle-carved out at boot; jambs, headers, walnut wainscot, Brain glass curve partitions added) | `BuildingDoorCarver.ts` (`carveDoorwaysAndBakeWalls`, `DoorMeshManager`), `GlassArchitecture.ts` | Heavy boot CPU loop scanning `1,878,665` tris + CSG-like triangle slicing & rebaking |
| **Floors & Plinth** | **Partial** (GLB concrete floor slab + plinth base) | **Extensive Seals** (granite Brain moat ring, Brain chamber spandrel oak deck, 45° chamfered East Wing polygonal walnut/oak subfloors, glass tracks, `plinth` slab) | `ArchitecturalSeals.ts` (`addFloorSlabSeal`, `addAnnularFloorSeal`, `addPolygonFloorSlabSeal`), `BuildingDoorCarver.ts`, `AtelierEngine.ts` | Medium mesh count; seals z-fighting/voids in GLB floor slab |
| **Doors & Stairs** | Removed / carved out from GLB where overlapping | **100% Procedural** (`DoorMeshManager` hinged oak/glass double & single doors, 4-step Brain Rotunda sandstone/brass stairs, East Reception switchback stair) | `BuildingDoorCarver.ts`, `doorGraph.ts` (`AUTHORITATIVE_DOORS`, `doorRegistry`) | Interactive animations + dynamic `unifiedNav3D` obstacle toggling |
| **Windows & Glazing** | Open voids/cutouts in GLB wall mesh | **100% Procedural** (perimeter window frames, mullions, transoms, `tinted` glass panes placed by DDA wall probe + Curved Brain glass partitions) | `GlassArchitecture.ts`, `GlassPresets.ts`, `WallSurfaceIndex.ts` | `32` perimeter windows + Brain arcs (`transparent` glass passes) |
| **Roof / Ceiling** | **None (Open Cutaway)** | **None on HQ** (dollhouse cutaway; only West campus Info Kiosk has a procedural 4-sided pyramid roof `kioskRoof`) | `CampusEnvironment.ts:257` | N/A |
| **Furniture & Equipment** | **None** | **100% Procedural** (`catalog.ts` multi-part meshes for 291 objects, screens, wall TVs, racks; repeated static parts batched via `StaticBatcher` into GPU `InstancedMesh`) | `catalog.ts`, `StaticBatcher.ts`, `WorkstationRegistry.ts`, `ScreenManager.ts`, `RoomBoards.ts` | `StaticBatcher` reduces draw calls on repeated static furniture; `SmartScreen` uses `512×256` dynamic `CanvasTexture`s |
| **Trees & Outdoor Campus** | **None** | **100% Procedural** (`310×310m` undulating meadow mesh, horizon cylinder, cobblestone paths, Koi pond shader/fish, wooden bridge, perimeter trees & grass) | `CampusEnvironment.ts`, `PBRTextures.ts`, `AtmosphericSky.ts` | High geometry/shader cost on `balanced`/`ultra` (`eco` caps trees/grass) |
| **Agents, CEO & Pets** | **None** | **100% Procedural Articulated Rigs** (`characterRig.ts` hierarchical bone groups + `AnimationMixer`; `CEOPlayerEntity`; `OfficePets3D` 4 indoor pets) | `characterRig.ts`, `AgentController.ts`, `CEOPlayerEntity.ts`, `OfficePets3D.ts` | Animation updates only when dirty / walking / awake |
| **Brain Chamber** | GLB curved rotunda base + dais carved/patinated | **100% Procedural Core** (`NeuralBrainCore.ts` pulsing lobes, neural nodes/edges, rotating holographic rings + Brain HUD mesh) | `NeuralBrainCore.ts`, `ScreenManager.ts` | Emissive + Bloom target (`PostFX.ts`) |

---

## 2. Full 2D Architecture Investigation (Phaser vs Canvas Fallback vs 3D Parity)

### Intended Product Architecture
- **Active 2D Mode (`WORKING_VERIFIED`):** Built on **Phaser 3 (`3.90.0`)** (`OfficeScene.ts`, `2,900` lines), **dynamically lazy-loaded** via `Promise.all([import('phaser'), import('./phaser/OfficeScene')])` in `Office2DCanvas.tsx:248` when the user switches to `2D` (`viewMode === '2d'`). **Preserving 2D pixel-art mode is an explicit product goal.**
- **Legacy Canvas 2D Mode (`LEGACY_DUPLICATE` / Fallback Only):** Phase 14.5 custom Canvas 2D implementation (`Office2DCanvasFallback.tsx`, `Office2DRenderer.ts`, `Camera2D.ts`, `renderer/painters/{architecture,walls,furniture,agents}.ts`) renders an architectural blueprint diagram fallback **strictly if the Phaser dynamic import throws** (`importErr ? <Office2DCanvasFallback .../> : ...`).
  - *Cross-coupling detail:* `OfficeScene.ts:3-4` & `Office2DCanvas.tsx:8` import `hitTestWorldPoint` / `HitTarget` from `renderer/hitTest.ts` (which imports `type Camera2D` from `./Camera2D`), while `AgentSprite.ts:2` & `blobAvatar.ts:1` import `P2D` and `STATUS_2D` from `renderer/theme.ts`. Everything else under `renderer/` (`Office2DRenderer`, `Camera2D`, `painters/*` = ~45 KB) sits statically bundled in the main JS entry purely for `.catch()`.

### 2D Runtime Pipeline Diagram

```mermaid
flowchart TD
    App["App.tsx (viewMode === '2d')"] -->|"mounts"| O2DC["Office2DCanvas.tsx"]
    O2DC -->|"dynamic import()"| Phaser["phaser chunk (1.19 MB) + OfficeScene.ts (293 KB)"]
    O2DC -.->|"only on import() error"| Fallback["Office2DCanvasFallback.tsx -> Office2DRenderer.ts + painters/* (statically in index chunk)"]
    Phaser -->|"preload()"| Assets["562 public/ PNGs (168 unrendered furniture + 6 fallback + 2 unplayed anims + 9 alias keys) + /data/atelieros-2d-layout.json"]
    Phaser -->|"rebake()"| ProceduralCanvas["Offscreen Canvas Bakes: floorTileLibrary + paintFloorLayers + architecturalComponents + doorSystem"]
    Phaser -->|"live frame push (useEffect / poll)"| Sync["Shared Live State: Agents, Walks, Doors, Brain, SimTime, CEO Pose"]
    Phaser -->|"idle sleep controller"| Idle["wakeLoop() / sleepLoop() (30fps / 10fps software)"]
    Phaser -->|"import (coupled utilities)"| LegacyUtils["renderer/hitTest.ts & renderer/theme.ts"]
```

### 2D Current vs Legacy Implementation Table

| Subsystem | Active 2D (Phaser 3) | Legacy Canvas Fallback (`renderer/`) | Relationship / Verdict |
|---|---|---|---|
| **Entry Component** | `Office2DCanvas.tsx` | `Office2DCanvasFallback.tsx` | Fallback stays statically in main JS bundle solely for import error |
| **Scene / Loop Engine** | `phaser/OfficeScene.ts` (demand-driven wake/sleep loop) | `renderer/Office2DRenderer.ts` (`requestAnimationFrame`) | `Office2DRenderer` is legacy Phase 14.5 loop |
| **Camera / Pan / Zoom** | Phaser `Cameras.Scene2D.Camera` + wheel/drag handlers | `renderer/Camera2D.ts` | Legacy `Camera2D` used by fallback + `hitTest.ts` |
| **Architecture & Walls** | Procedural pixel-art canvas bake (`architecturalComponents.ts`, `paintPremiumPlan.ts`) | `renderer/painters/architecture.ts`, `walls.ts` | Static PNGs in `public/assets/pixel-world/architecture/` & `rooms/` are completely bypassed by BOTH! |
| **Floors & Materials** | `floorMaterials.ts` -> `floorTileLibrary.ts` -> `paintFloorLayers.ts` (`16x16` extruded atlas) | `renderer/theme.ts` (`ROOM_FLOOR_2D`, `P2D`, `STATUS_2D`) | `OfficeScene` helpers (`AgentSprite.ts`, `blobAvatar.ts`) still import `P2D` & `STATUS_2D` from `renderer/theme.ts` |
| **Furniture & Layout** | `public/data/atelieros-2d-layout.json` (`226` items + `8` workstations) + `atelierAssetData.ts` | `renderer/painters/furniture.ts` (reads 3D `placedItems` geometric glyphs!) | **Major divergence:** Fallback draws from 3D `placedItems`; active Phaser ignores 3D `placedItems`! |
| **Agents & Navigation** | `AgentSprite.ts`, `blobAvatar.ts`, `navigation2d.ts`, `HelperBotManager.ts`, `PetCompanion.ts` | `renderer/painters/agents.ts` | Active 2D adds **6 Helper Bots** (`Unit-01`..`Unit-06`) & 3 outdoor wildlife creatures absent from 3D |
| **Picking / Hit-testing** | `OfficeScene.ts` calls `hitTestWorldPoint` (`renderer/hitTest.ts`) + sprite pointer handlers | `renderer/hitTest.ts` (`hitTest`) | `hitTest.ts` shared across both |

---

## 3. 2D vs 3D Shared Data vs Divergence Report

| Domain | Shared Source of Truth? | Exact Synchronized Data vs Divergence |
|---|---|---|
| **Employee Roster & AI State** | **Shared** | Both 3D & 2D read React `placedItems.filter(isStaffEmployee)` + `AgentStatus` + active task/selected ID (`App.tsx`). |
| **Agent Movement Commands** | **Shared (via Bridge)** | `AtelierEngine.subscribeWalkCommands` broadcasts walk goals (`room`/`point`/`desk`) to `Office2DCanvas`, though 2D resolves coordinates on its own rotated `planGeometry.ts` + `navigation2d.ts` grid. |
| **Doors (`doorGraph.ts`)** | **Shared Registry** | Both toggle and read `doorRegistry`, though geometry/angles differ (`AUTHORITATIVE_DOORS` vs `DOOR_DEFS_2D`). |
| **Simulation Clock & Day Phase** | **Shared** | `SimulationTimeService.ts` drives both 3D lighting (`LightingZoneManager`) and 2D dusk/lamp glow (`OfficeScene`). |
| **CEO First-Person Pose** | **Shared Adapter** | `ceoSync.ts` (`map3DTo2DCeoPose`) projects 3D CEO FPS position onto the 2D floorplan. |
| **Furniture & Custom Edits** | **DIVERGENT (Split-Brain!)** | **3D** boots from `atelieros-starter-workspace-v1.json` (`291` objects, persisted in SQLite/`localStorage`). **2D** boots from `public/data/atelieros-2d-layout.json` (`226` objects, static fetch) rotated **+90° around Y** (`+X_3D -> +Z_2D`, `-Z_3D -> +X_2D` per `ceoSync.ts:60-62`). **Any furniture added, moved, rotated, or deleted in Customize Mode updates 3D + SQLite only — 2D ignores it (though `OfficeScene.ts:614, 683` passes 3D `placedItems` into 2D `hitTestWorldPoint`, causing workstation click/hover coordinate mismatch!).** |
| **Autonomous Companions & Bots** | **DIVERGENT** | 3D simulates `4` indoor pets (`OfficePets3D.ts`). 2D simulates `4` indoor pets + `3` outdoor wildlife (`sparrow`, `duck`, `squirrel`) + **`6` Helper Bots** (`HelperBotManager.ts`, `Unit-01`..`Unit-06`) that have zero 3D representation. |
| **Preset Layouts (`RoomFurnisher`)** | **3D Furniture Only (Staff Syncs to 2D)** | `resetOffice('standard' \| 'dense' \| 'sparse')` rebuilds 3D furniture without changing 2D furniture, **but ALSO clears and re-spawns default staff (`spawnDefaultTeam(false)`) and overwrites SQLite**, replacing the active 2D staff sprites and destroying saved workspace customizations. |
