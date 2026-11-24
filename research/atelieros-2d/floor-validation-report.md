# AtelierOS Problem 02/07 — Reference-Accurate Pixel-Art Flooring Validation Report

**Phase:** Problem 02/07 — Reference-Accurate Pixel-Art Flooring Reconstruction  
**Master Visual Target:** `AtelierOS Pixel 2d.png` (`research/atelieros-2d/reference_central_viewport.png`)  
**Baseline Reference Commit:** `7b7bb47` (Problem 01/07 architectural walls preserved intact)  
**Evaluation Method:** Isolated 5-layer Phaser floor render aligned 1:1 to reference building bounds (`X ∈ [38, 675]`, `Y ∈ [56, 600]`) and evaluated exclusively inside audited exposed-floor masks (walls, pillars, plaques, furniture, foliage, characters, and exterior excluded).

---

## 1. Before-vs-After Floor-Only Metrics (All 10 Rooms)

| Room ID | Room Name | Audited Floor Pixels | Problem 01 MAE | Problem 01 Sim | Problem 02 MAE | Problem 02 Sim | Improvement |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `home_workspace` | Home Workspace | 6,841 | 53.28 | 79.1% | **11.98** | **95.3%** | **+16.2%** |
| `brain_chamber` | CEO Brain Core | 1,453 | 51.31 | 79.9% | **26.09** | **89.8%** | **+9.9%** |
| `showcase` | Workspace Showcase | 7,164 | 64.14 | 74.8% | **11.76** | **95.4%** | **+20.5%** |
| `agent_space` | Agent Space | 4,637 | 56.43 | 77.9% | **14.68** | **94.2%** | **+16.4%** |
| `command_hub` | Command Hub | 1,810 | 45.41 | 82.2% | **28.97** | **88.6%** | **+6.4%** |
| `office_floor` | Office Floor | 5,410 | 56.07 | 78.0% | **15.19** | **94.0%** | **+16.0%** |
| `knowledge_hub` | Knowledge Hub | 5,990 | 59.05 | 76.8% | **13.81** | **94.6%** | **+17.7%** |
| `meeting_room` | Meeting Room | 2,535 | 34.73 | 86.4% | **27.06** | **89.4%** | **+3.0%** |
| `ai_club` | AI Club Lounge | 4,625 | 25.39 | 90.0% | **10.08** | **96.0%** | **+6.0%** |
| `reception` | Reception | 889 | 26.29 | 89.7% | **18.55** | **92.7%** | **+3.0%** |
| **Average** | **All 10 Rooms** | **41,354** | **47.21** | **81.5%** | **17.82** | **93.0%** | **+11.5%** |

---

## 2. Root Causes Identified & Resolved

1. **Unintended 45% Dark Zone Fog (`App.tsx` line 50):** `zonesVisible` defaulted to `true`, which painted a `0x201F2B` fill at `alpha = 0.45` across the entire building interior (`OfficeScene.ts`), dragging warm `#C8946E` oak floors down to `#7E5F4E`. Fixed default to `false` (preserving the manual `Toggle Zones` button).
2. **Wrong Plank Direction & Single-Pattern Stamping:** Problem 01 painted repetitive horizontal strokes across wooden rooms, whereas `AtelierOS Pixel 2d.png` uses **vertical 8px running-bond wooden planks** (`~0.5u` wide) inside rooms and **horizontal planks** along longitudinal/transverse corridors.
3. **Reception Medallion Depth Collision (`OfficeScene.ts`):** `rec_floor_medallion` (`role: "floor_art"`) previously rendered on top of the reception desk at depth 3. Handled `floor_art` cleanly in the 5-layer floor stack beneath furniture and sorted furniture by `item.depth`, preserving all 130 canonical items in `atelieros-2d-layout.json`.
4. **45° Chamfer & Brain Spandrel Leakage:** `knowledge_hub` and `ai_club` previously leaked rectangular corners past the southern bevel walls, and `brain_chamber` painted dark purple across the 4 outer spandrel corners outside the rotunda. All 5 floor layers now clip cleanly to the chamfered building polygon and circular rotunda inner wall.
5. **Nearest-Neighbor Filtering:** Enabled `Phaser.Textures.FilterMode.NEAREST` on all exterior, floor layer, architecture, and floor tileset atlas textures with `imageSmoothingEnabled = false` on the 16×16 logical pixel buffer.

---

## 3. Room-by-Room Floor Material Mapping

| Room / Zone | Material ID | Base Token | Floor Treatment |
| :--- | :--- | :---: | :--- |
| `home_workspace` | `wood_home_workspace` | `#C8946E` | Warm golden honey oak vertical planks (`v_std_a/b`, `v_long`, `v_split`, `v_light`, `v_shadow`, `v_grain`, `v_knot`) |
| `brain_chamber` | `specialized_brain_rotunda` | `#2E1C44` | 8×8 dark plum-violet pavers, concentric lavender rings, raised stone dais rim, segmented outer ring, wood spandrels |
| `showcase` | `wood_showcase` | `#BA8058` | Warm oak vertical planks (`#C89471` ramp) with subtle staggered horizontal joints |
| `agent_space` | `wood_agent_space` | `#BE865E` | Studio oak vertical planks (`#C69068` ramp) with non-periodic board selection |
| `command_hub` | `wood_command_hub` + `carpet_command_mat` | `#B88258` | Warm timber vertical planks + central woven charcoal-plum bordered mat (`#59474F`) |
| `office_floor` | `wood_office_floor` | `#C28C64` | Office parquet vertical planks (`#C48F69` ramp) with subtle grain streaks |
| `knowledge_hub` | `wood_knowledge_hub` | `#B67E54` | Deeper warm library oak vertical planks clipped cleanly to SW 45° chamfer |
| `meeting_room` | `wood_meeting_room` + `parquet_meeting_inlay` | `#C08860` | Honey oak perimeter + chamfered walnut parquet boardroom inlay (`#95623C`) |
| `ai_club` | `wood_ai_club` | `#684848` | Dark burgundy-walnut vertical planks (`#644D49` ramp), subtle north moss accent & NE purple neon spill |
| `reception` | `wood_reception` + `stone_reception_vestibule` | `#DECBB1` | Sandstone-oak vertical planks + central slate-limestone ashlar vestibule (`#716362`) with Atelier `'A'` chevron emblem |
| Corridors & Passages | `wood_corridor` | `#B88A68` | Horizontal running-bond corridor planks (`h_std_a/b`, `h_long`, `h_split`, `h_light`, `h_shadow`) |

---

## 4. Remaining Honest Mismatches & Follow-up Backlog

1. **Central Column Slight Horizontal Offset in Reference:** In `AtelierOS Pixel 2d.png`, the hand-illustrated central rooms (`command_hub`, `meeting_room`, `reception`) sit ~4–6px left of the strict mathematical midpoint `x = 0.0`, causing minor border-offset peaks in `command_hub` (`MAE 28.97`) and `meeting_room` (`MAE 27.06`). Preserved `planGeometry.ts` symmetry per Problem 02 scope (`DO NOT reposition room boundaries`).
2. **Furniture & Wall Cast Shadows (Out of Problem 02 Scope):** The reference contains furniture-cast ambient shadows and curved Reception north walls (`#wall` scope from Problem 01 and furniture scope from Problem 03+). Recorded in backlog; not modified in Problem 02.
3. **AI Club North-Shelf Carpet/Mat & Ambient Spill:** Minor local floor shadows beneath bookcases and billiards table will align further once Problem 03 furniture density & sprites are reconstructed.

---

## 5. Verification Artifacts Generated

- `research/atelieros-2d/live_2d_rendered.png` — Live browser 2D view
- `research/atelieros-2d/live_floor_only.png` — Isolated 5-layer floor render
- `research/atelieros-2d/floor_layers_breakdown.png` — Layer 01–05 individual inspection strip
- `research/atelieros-2d/floor_side_by_side.png` — Aligned reference vs live full vs live floor-only
- `research/atelieros-2d/floor_only_heatmap.png` — Global exposed-floor difference heatmap
- `research/atelieros-2d/crops/floor_ref_*.png`, `floor_live_only_*.png`, `floor_live_full_*.png` — All 10 room crops
- `research/atelieros-2d/diff/floor_overlay_*.png`, `floor_heatmap_*.png`, `floor_comparison_*.png` — Per-room mask overlays, heatmaps, and 4-panel comparisons
- `research/atelieros-2d/floor-validation-metrics.json` — Raw per-room before/after measurements
- `research/atelieros-2d/live_3d_verified.png` — 3D WebGL regression verification
