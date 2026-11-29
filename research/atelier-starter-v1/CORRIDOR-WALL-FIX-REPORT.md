# AtelierOS South-West Reception / South-East Hallway Wall Fix Report

**Defect:** Protruding corner pier (`seamBase`, `seamWall`, `seamCap`) jutting south into `South-East Hallway` (`hall_south_east`)  
**Files Changed:**
- `client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts`
- `client/atelier-planner/src/features/simulation/unifiedNav.ts`

**Status:** **FIXED & VERIFIED (0 Phase H Leaks + Unobstructed Corridor Navigation)**

---

## 1. Root Cause Analysis

Measured vertices of the scaled GLB mesh (`agent-build-v1.glb`, `floorY = 10.6882`):

| Structure | Measured GLB `X` Range | Measured GLB `Z` Range |
|---|---|---|
| Reception NW Pier | `15.904 .. 16.924` | `-4.982 .. -2.611` |
| Meeting Room North Wall | `12.0 .. 15.8` | `-4.979 .. -4.432` |
| Reception SW Pier | `15.904 .. 16.924` | `+2.603 .. +4.234` |
| Meeting Room South Wall | `12.0 .. 15.8` | `+3.688 .. +4.228` (Coping: `+3.772 .. +4.176`) |
| `South-East Hallway` (`hall_south_east`) | `1.35 .. 20.4` | `+4.30 .. +6.10` |

Because the NW and SW wings of `agent-build-v1.glb` are asymmetric along `Z`, the original symmetric loop (`seamZ = sideZ * 4.18`, `depth = 1.58 / 1.24 / 1.32`) stayed tucked inside the NW pier (`Z = -4.97 .. -3.39`), while on the SW (`sideZ = +1`) side it protruded **`+0.74m` to `+0.77m` South** (`seamBase` up to `Z = +4.97`, `seamWall` up to `Z = +4.80`, `seamCap` up to `Z = +4.84`) directly across `South-East Hallway` opposite the corridor `waiting_bench` at `(13.54, 5.74)`.

---

## 2. Geometry & Collision Fix

In `BuildingDoorCarver.ts` (`sideZ > 0`), the SW corner seal elements now terminate flush with the Meeting Room South Wall & GLB SW pier (`Z <= +4.23`):

| Mesh | Before (`Z` span) | After (`Z` span) | Max Protrusion Past `+4.23` |
|---|---|---|---|
| `seamBase` (walnut wainscot) | `3.39 .. 4.97` (`center 4.18, d=1.58`) | **`3.39 .. 4.23`** (`center 3.81, d=0.84`) | **0.000m** |
| `seamWall` (sandstone body) | `3.56 .. 4.80` (`center 4.18, d=1.24`) | **`3.56 .. 4.21`** (`center 3.885, d=0.65`) | **0.000m** |
| `seamCap` (stone coping) | `3.52 .. 4.84` (`center 4.18, d=1.32`) | **`3.52 .. 4.22`** (`center 3.87, d=0.70`) | **0.000m** |

- World-planar UVs (`applyWorldPlanarBoxUVs`) are recomputed around each trimmed mesh center so sandstone brick courses, walnut wainscot planks, and coping grout remain aligned.
- The invisible subfloor backup seal (`rec_hall_corner_subfloor_sw`, `yTopRel = -0.014`, `Z = 3.70..5.65`) was retained underneath the oak hallway floor to guarantee zero downward architectural visibility leaks.
- `unifiedNav.ts` (`solidWalls`) tightened the SW pier collider from `maxZ: 4.4` to `maxZ: 4.23` (and NW `minZ: -4.4` -> `-4.95`) to stay synchronized with 3D geometry.

---

## 3. Before / After & Leak Audit Verification

- **Visual Comparison:**
  - Before: `research/atelier-starter-v1/before_sw_corridor_overhead.png`, `before_sw_corridor_angled.png` (and `Screenshot 2026-11-29 114843.png`) show the `+0.77m` masonry bump obstructing half the South-East Hallway.
  - After: `research/atelier-starter-v1/after_sw_corridor_overhead.png`, `after_sw_corridor_angled.png`, and `after_ceo_fpv_corridor.png` show a flush corner matching the opposite `North-East Hallway` geometry cleanly.
- **Corridor Clearance & Pathfinding (`verification-results.json`):**
  - At `X = 16.4`, `South-East Hallway` is unobstructed across `Z = 4.7, 4.9, 5.1, 5.3, 5.5` (`isNavPointWalkable === true`).
  - `probeNavRoute(8.0, 5.2, 18.2, 0.0, true)` (`hall_south_east` -> `reception`) returns `reachable: true` cleanly via `(16.7, 4.7) -> (18.2, 0.0)`.
- **Whole-Building Leak Scan (`runWholeBuildingLeakAudit`):**
  - Static (`run_phase_c_scan.ts sw_corridor_fix`): **`0` raw leaks, `0` clustered leaks, `0` geometry health issues (`PASSED: true`)**.
  - Live Browser (`verify_starter_v1_and_corridor.py` + `verify_after_phase_h.py`): **`0` raw leaks, `0` clustered leaks, `2,480` legacy surface probes `0` drops, `0` page errors (`passed: true`)**.
