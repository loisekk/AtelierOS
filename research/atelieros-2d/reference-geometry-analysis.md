# AtelierOS v1 Reference Geometry & Architectural Analysis
**Authoritative Reference:** `AtelierOS Pixel 2d-v1.png` (`research/atelieros-2d/reference_v1_master.png`)  
**Native Dimensions:** `1522 × 1033 px` (Aspect `1.47338 : 1`)  
**Canonical Mapping:** Origin `(724.5, 480.0)` px · Scale `20.0 px / world unit` · Logical Atlas `16 px/u` · Bake `32 px/u`  
**Stage:** Problem 01 Corrective Patch (`planGeometry.ts`, `architecturalComponents.ts`, `doorSystem.ts`)

---

## 1. Campus & Building Coordinate Envelope

| Landmark | Pixel Range (`1522×1033`) | Canonical World Coordinates (`20 px/u`) | Span |
| :--- | :---: | :---: | :---: |
| **Complete Campus World (`CAMPUS_WORLD`)** | `X ∈ [0, 1522]`, `Y ∈ [0, 1033]` | `X ∈ [-36.225, 39.875]`, `Z ∈ [-23.80, 27.85]` | `76.10u × 51.65u` |
| **Building Outer Envelope (`BOUNDS_2D`)** | `X ∈ [277.5, 1215.5]`, `Y ∈ [71, 891]` | `X ∈ [-22.35, 24.55]`, `Z ∈ [-20.45, 20.55]` | `46.90u × 41.00u` |
| **Wing South Walls** | `Y = 824 px` | `Z = +17.20u` (plinth base `+19.35u`) | Chamfer + Plinth |
| **SW 45° Chamfer (`Knowledge Hub`)** | `(277.5, 755)` → `(341.5, 824)` | `(-22.35, 13.75)` → `(-19.15, 17.20)` | `3.20u × 3.45u` |
| **SE 45° Chamfer (`AI Club Lounge`)** | `(1215.5, 755)` → `(1151.5, 824)` | `(24.55, 13.75)` → `(21.35, 17.20)` | `3.20u × 3.45u` |
| **Twin Exterior Reception Stairs** | West `[527.5..567.5]`, East `[880.5..920.5]` | `[-9.85..-7.85]`, `[7.80..9.80]`, `Z ∈ [17.20..20.55]` | Flanking Terraces |

---

## 2. True Room Proportions (Non-Uniform Tri-Column Layout)

| Room ID | Label | World Bounds `[minX, maxX] × [minZ, maxZ]` | Width × Depth |
| :--- | :--- | :---: | :---: |
| `home_workspace` | Home Workspace | `[-22.35, -8.35] × [-20.45, -7.75]` | `14.00u × 12.70u` |
| `agent_space` | Agent Space | `[-22.35, -7.75] × [-7.75, 4.30]` | `14.60u × 12.05u` |
| `knowledge_hub` | Knowledge Hub | `[-22.35, -8.35] × [4.30, 17.20]` (+ chamfer) | `14.00u × 12.90u` |
| `brain_chamber` | CEO Brain Core | Center `(-0.05, -13.55)`, `rOuter = 7.55u`, `rDais = 4.95u` | Radial Circle |
| `command_hub` | Command Hub | `[-5.35, 5.35] × [-6.48, 2.45]` | `10.70u × 8.93u` |
| `meeting_room` | Meeting Room | `[-5.35, 5.35] × [2.45, 11.65]` | `10.70u × 9.20u` |
| `reception` | Reception | `[-6.50, 6.45] × [11.60, 20.55]` (Arch `R = 8.55u`) | Curved Dome |
| `showcase` | Workspace Showcase | `[8.20, 24.55] × [-20.45, -7.42]` | `16.35u × 13.03u` |
| `office_floor` | Office Floor | `[7.85, 24.55] × [-7.42, 3.62]` | `16.70u × 11.04u` |
| `ai_club` | AI Club Lounge | `[8.20, 24.55] × [3.62, 17.20]` (+ chamfer) | `16.35u × 13.58u` |

---

## 3. Architectural Doors & Navigation Connectivity (`DOOR_DEFS_2D`)

Eight arched front-facing wooden doors match every doorway visible in `AtelierOS Pixel 2d-v1.png` (`door_rec_entrance` double door, `door_rec_meeting`, `door_mr_command`, `door_ch_brain`, `door_hw_agent`, `door_agent_know`, `door_sc_office`, `door_office_aiclub`), complemented by 10 vertical corridor portal doors linking West Spine Corridor (`[-8.35/-7.75 .. -5.35]`) and East Spine Corridor (`[5.35 .. 7.85/8.20]`) with rooms and stepped terrace wings. Every door defines `id`, `fromRoom`, `toRoom`, `axis`, world `(x, z)`, `width`, `height`, `kind`, `defaultState`, `collisionBounds`, `interactionPoint`, and `navEdge`.
