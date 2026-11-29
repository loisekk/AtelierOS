# AtelierOS — Phase H Architectural Gap Detection, Structural Sealing & Visibility Leak Report

**Status**: **PASSED (`0` unresolved leaks across static and live WebGL audits)**  
**Floor Elevation (`floorY`)**: `10.6882`  
**Branch**: `feat/hybrid-2d-3d-office`  

---

## 1. Executive Summary

Prior Phase G verification checked placement bounds for furniture objects without verifying geometric continuity of the underlying `agent-build-v1.glb` architectural shell. Because `agent-build-v1.glb` is a hollow exterior/interior shell rendered `DoubleSide` over a `10.69m` vertical envelope without a structural subfloor beneath walls, baseboards, structural piers, carved door cutouts, or exterior window mullions, unintended floor drops and wall-base crevices exposed lower stories (`-1.8m` to `-10.6m` below `floorY`).

Phase H built:
1. A **Central Architectural Opening Registry** ([ArchitecturalOpeningRegistry.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalOpeningRegistry.ts)) registering all `75` legitimate architectural openings (doors, corridor arches, glass walls, facade windows, exterior entrances, staircase openings, and open-top cutaways).
2. A **Whole-Building 3D Visibility-Leak Scanner** ([WallSurfaceIndex.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts) & [ArchitecturalDiagnostics.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalDiagnostics.ts)) performing 3D DDA raycasting across exterior perimeter facades and corners, 24 bidirectional interior room boundaries, a dense `0.16m` floor continuity grid, 35 interior `24x6` eye-level rayfans, closed opaque door checks, and `BufferGeometry` health validation.
3. A **Reusable PBR Structural Seal Library** ([ArchitecturalSeals.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalSeals.ts)) with `FrontSide` world-planar UV solids and extruded diagonal chamfer polygons (`addPolygonFloorSlabSeal`), paired with root-cause architectural repairs in [BuildingDoorCarver.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts) and [GlassArchitecture.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/GlassArchitecture.ts).

---

## 2. Before vs. After Quantitative Metrics

| Metric | Baseline (Static) | Final (Static) | Final (Live WebGL Browser) |
|---|---:|---:|---:|
| **Timestamp (ISO)** | `2026-11-28T21:14:12.125Z` | `2026-11-29T05:35:23.852Z` | `2026-11-29T05:36:58.421Z` |
| **Scan Complete** | `true` | `true` | `true` |
| **Rooms Scanned** | `10` | `10` | `10` |
| **Exterior Boundaries Scanned** | `9` (N/S/E_wings/E_reception/W + 4 corners) | `9` | `9` |
| **Registered Legitimate Openings** | `52` | `75` | `75` |
| **Structural Meshes** | `547` | `735` | `736` |
| **Triangles** | `1,814,014` | `1,817,034` | `1,817,045` |
| **Geometry Health Issues** | `0` | `0` | `0` |
| **Total Raw Leaks** | `5,573` | **`0`** | **`0`** |
| **Clustered Leak Groups** | `1,013` | **`0`** | **`0`** |
| **Critical Leaks** | `884` | **`0`** | **`0`** |
| **Major Leaks** | `129` | **`0`** | **`0`** |
| **Minor Leaks** | `0` | **`0`** | **`0`** |
| **Audit Passed** | `false` | **`true`** | **`true`** |

### Baseline Defect Breakdown by Category
- `A_WALL_MISSING_FACE`: `86`
- `B_FLOOR_WALL_GAP`: `576`
- `C_CORNER_JUNCTION_SEAM`: `50`
- `D_THRESHOLD_ARCHITECTURAL_LEAK`: `158`
- `E_BACKFACE_CULL_OR_NORMAL_LEAK`: `14`
- `F_MISSING_STRUCTURAL_CLOSURE`: `129`

### Baseline Defect Breakdown by Source
- `floor_continuity`: `599`
- `room_boundary`: `150`
- `exterior_perimeter`: `129`
- `eye_level_rayfan`: `120`
- `closed_door_opacity`: `15`
- `buffer_geometry`: `0`

### Baseline Defect Breakdown by Zone
- `corridor_spine`: `159`, `knowledge_hub`: `156`, `brain_chamber`: `150`, `reception`: `76`, `ai_club`: `73`, `hall_south_east`: `66`, `command_hub`: `61`, `home_workspace`: `51`, `showcase`: `49`, `office_floor`: `44`, `hall_north_east`: `38`, `agent_space`: `37`, `meeting_room`: `29`, `exterior`: `24`.

### Final Registered Opening Breakdown (`75` total)
- `window`: `32`
- `intentional-cutaway`: `16`
- `door`: `9`
- `glass-wall`: `8`
- `open-arch`: `6`
- `exterior-entrance`: `2`
- `stair-opening`: `2`

---

## 3. Root-Cause Repairs Implemented

1. **Carved Doorways & Threshold Subfloors (`BuildingDoorCarver.ts`)**: Expanded carved doorway replacement depth and added flush subfloor backing (`-0.012m..-0.018m`) plus raised granite transition saddles (`arch_ne_x11_saddle`, `arch_se_x11_saddle` at `yTopRel = +0.005`) so Door CT scans never leave dark gaps or coplanar Z-fighting.
2. **Reception Perimeter & Terrace Closures (`BuildingDoorCarver.ts`)**: Widened Reception stone floor slab, added NW/SW column corner wainscot/wall seals and subfloors (`rec_hall_corner_subfloor_nw/sw`), portico base plinths, return baseboard closures, and East terrace masonry foundation skirts down into the plinth mass.
3. **Spine Corridors, Wing Corners & Partition Junctions (`BuildingDoorCarver.ts`)**: Extended North/South spine floor slabs and corner seals (`Z=±15.72..17.45`), closed missing Knowledge Hub South end wall corner (`X=11.0, Z=15.22..16.36`), sealed Spine-to-Wing T-junctions (`(-2.90, -7.2)` and `(+6.65)`), and added bronze floor tracks + subfloor seals beneath Home/Agent and Showcase/Office glass partitions (`X=-9.65`).
4. **Brain Chamber Circular Moat & Vestibule (`BuildingDoorCarver.ts`)**: Added annular stone moat/spandrel subfloor closure around the circular rotunda under the `+0.73m` dais so curved walls meet floor slabs without radial drop slivers.
5. **Continuous Structural Subfloor Bands & Polygonal East-Wing Chamfers (`BuildingDoorCarver.ts` & `ArchitecturalSeals.ts`)**: Placed continuous structural subfloor backing (`yTopRel = -0.022`) beneath interior and perimeter GLB wall runs and built extruded 5-vertex polygonal slabs (`east_wing_ne_subfloor` within `X - Z <= 33.55`, `east_wing_se_subfloor` within `X + Z <= 32.95`) so 45-degree chamfered East wings seal completely without protruding outside exterior cornices.
6. **Exterior Glazing Closure (`GlassArchitecture.ts`)**: Tightened perimeter facade scanning (`step: 0.22m`, bays `>= 0.36m`) and glazed all previously unsealed curved Brain West bays, West louver bays, North/South NW/SW bays, and East KH/AI Club side bays (`32` total registered exterior windows).

---

## 4. Post-Final-Edit Verification Results

All checks below ran cleanly after the final edit to `BuildingDoorCarver.ts` and `ArchitecturalSeals.ts`:

| Check | Result | Notes |
|---|---|---|
| `bun run typecheck` (`tsc -b`) | **Passed (exit 0)** | Zero TypeScript errors |
| `bun run lint` (`eslint .`) | **Passed (exit 0)** | Zero ESLint errors or warnings |
| `bun run build` (`tsc -b && vite build`) | **Passed (exit 0)** | `341` modules bundled in `3.63s` |
| Static `run_phase_c_scan.ts final` | **Passed (exit 0)** | `735` meshes, `1,817,034` tris, `0` leaks, `75` openings |
| Live Browser `verify_after_phase_h.py` | **Passed (exit 0)** | `736` meshes, `0` leaks, `2,376` legacy probes (`0` drops), `32` WebGL shots, `0` page errors |
| `scripts/validate-2d-layout.py` | **Passed (exit 0)** | `8/8` checks, `10` rooms, `226` furniture items, `8` workstations, `0` errors |
| `scripts/verify_02c_employee_control.py` | **Passed (exit 0)** | Employee inspection, drag isolation, A*, blocked-door recovery passed |
| `scripts/verify_02d_helper_bots.py` | **Passed (exit 0)** | Helper bots and wildlife navigation checks passed |

### Unmodified Legacy Script Environment Caveat (Observed Earlier)
When run unmodified on Windows without `--use-gl=angle --use-angle=d3d11`, Playwright's default headless SwiftShader WebGL renderer stalls Chromium's compositor stability check over the `1.817M`-triangle 3D start screen:
- `scripts/verify_02e_lifecycle.py` timed out at `30000ms` waiting for `Page.click('button:has-text("2D")')`.
- `scripts/verify_02f_04b_ui_transition.py` passed checks 1–4 (`PixelTransitionOverlay`, `Labels`, `Fullscreen`, frosted glass panels) before timing out at `15000ms` on the reduced-motion second context load.
- `scripts/verify_3d.py` timed out at `30000ms` waiting for `Locator.click("button:has-text('3D')")`.

---

## 5. Key Artifacts

- Summary JSON: [phase-h-summary-report.json](file:///c:/Users/yashb/Desktop/open-agents/research/atelier-h/phase-h-summary-report.json)
- Live WebGL JSON: [live-browser-leak-report.json](file:///c:/Users/yashb/Desktop/open-agents/research/atelier-h/live-browser-leak-report.json)
- Opening Registry: [ArchitecturalOpeningRegistry.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalOpeningRegistry.ts)
- Seal Library: [ArchitecturalSeals.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalSeals.ts)
- Spatial Ray Index: [WallSurfaceIndex.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts)
- Diagnostic Scanner: [ArchitecturalDiagnostics.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/ArchitecturalDiagnostics.ts)
- Structural Seals & Carving: [BuildingDoorCarver.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts)
- Exterior Glazing: [GlassArchitecture.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/GlassArchitecture.ts)
- Engine Wiring: [AtelierEngine.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts)
