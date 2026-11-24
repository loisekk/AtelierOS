# AtelierOS Stage C (Problem 03) — Complete Campus, Furniture & Validation Report

**Commits in Sequence:**
- **Stage A (`37198d7`)**: Asymmetric full-campus bounds, 10-room proportions, radial Brain Core rotunda, arched Reception dome + stairs, south plinth & 18-door interactive circulation system.
- **Stage B (`e385a1f`)**: Synchronized 5-layer floor stack (`92.5%` mean exposed-floor similarity across `64,935` pixels, MAE `19.03`).
- **Stage C (Current)**: Complete 10-room `v1` interior reconstruction, fixed LimeZu props + handcrafted pixel hero sprites, Phaser `Tilemap` outdoor campus, layered pond/bridge/kiosk/lamps/trees, ground-contact depth sorting, and collision/walkability verification.

**Authoritative Target:** `AtelierOS Pixel 2d-v1.png` ([reference_v1_master.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/reference_v1_master.png), `1522×1033`)

---

## 1. Quantitative 1:1 Comparison (`1522×1033` Full-World & Per-Room)

Metrics computed against `reference_v1_master.png` on [stage_c_full_world.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_c_full_world.png) with UI overlays hidden (`setVerificationMode('full_campus')`, recorded in [stage_c_metrics.json](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_c_metrics.json)):

| Scope | MAE | Visual Similarity | Notes |
| :--- | :---: | :---: | :--- |
| **Full World (`1522×1033`)** | **52.54** | **79.40%** | Full building interior + exterior campus terrain, pond, bridge & forest |
| **Building Interior** | **57.21** | **77.56%** | 10-room architecture + 5-layer floors + 174 rendered furniture/prop sprites |
| **Outdoor Campus Exterior** | **48.06** | **81.15%** | Extruded `32×32` `TilemapLayer` + 168 campus sprites (pond, bridge, kiosk, lamps, trees) |

| Room ID | MAE | Visual Similarity | Bounds (`px`) |
| :--- | :---: | :---: | :--- |
| `home_workspace` | 57.25 | 77.55% | `[278, 71, 558, 325]` |
| `brain_chamber` | 54.27 | 78.72% | `[558, 71, 888, 350]` |
| `showcase` | 61.65 | 75.82% | `[888, 71, 1216, 332]` |
| `agent_space` | 56.54 | 77.83% | `[278, 325, 570, 566]` |
| `command_hub` | 59.42 | 76.70% | `[618, 350, 832, 529]` |
| `office_floor` | 59.58 | 76.63% | `[882, 332, 1216, 552]` |
| `knowledge_hub` | 62.58 | 75.46% | `[278, 566, 558, 824]` |
| `meeting_room` | 56.72 | 77.76% | `[618, 529, 832, 713]` |
| `ai_club` | 50.94 | 80.03% | `[888, 552, 1216, 824]` |
| `reception` | 63.62 | 75.05% | `[594, 712, 854, 891]` |

*(Note: Honest MAE metrics include pixel-level illustration variance between hand-illustrated AI pixel texture noise and crisp deterministic RPG tiles/furniture sprites.)*

---

## 2. Key Technical Reconstructions & Fixes

1. **Audited & Fixed Broken Tileset Extractions ([mine_munder_difflin_props.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/mine_munder_difflin_props.py)):**
   - Inspected numbered `16×16` grid overlays on `office-tileset.png`, `interiors.png`, and `a5-office-floors-walls.png` to fix 41 LimeZu crop rects (replacing previously shifted blank/wrong-tile crops like `prop_chair_swivel_*`, `prop_bookshelf_*`, `prop_plant_monstera_large`, `prop_table_cafe_round`, `limezu_cyber_dual_monitor`).
2. **Handcrafted Stage C Hero & Outdoor Sprite Suite ([generate_v1_sprites.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/generate_v1_sprites.py)):**
   - Generated **68 pixel-art sprites**: hero interior furniture (`v1_reception_crescent`, `v1_brain_north_arc`, `ceo_brain_large`, `v1_command_curved_wall`, `v1_showcase_table_long`, `v1_knowledge_globe_shelf`, `v1_meeting_table`, `v1_ai_club_neon`/`v1_pool_table`, `v1_ceo_exec_desk`, `v1_sofa_blue`/`v1_sofa_blue_v`, `v1_ginger_cat`, `v1_ai_bot_npc`), plus outdoor campus sprites (extruded `32×32` `outdoor_tileset.png`, `pond_water`, `pond_lilies_koi`, `bridge_wooden`, `west_info_kiosk`, `flowerbed_planter`, `flower_hedge_strip`, `park_bench_h/v`, `lamp_post_amber/white` + `lamp_glow`, and separated `tree_oak_{lg,md,sm}_{trunk,canopy}`).
3. **Standalone Phaser `Tilemap` + Extruded Atlas & Walkability ([campusExterior.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/campusExterior.ts), [OfficeScene.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts)):**
   - Built standalone `Phaser.Tilemaps.Tilemap` + `TilemapLayer` at `depth 0.02` (never nested inside a `Container`) using `1px`-extruded `32×32` tiles (`margin=1, spacing=2`), `setSkipCull(true)`, and disabled `cam.setRoundPixels(false)` (fixing `MultiPipeline.batchTexture` integer meter flooring) while maintaining `pixelArt: true, antialias: false, FilterMode.NEAREST`.
   - Made `paintExteriorAndFoundation` transparent outside building drop shadows ([paintPremiumPlan.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/paintPremiumPlan.ts)).
   - Added continuous ground-contact depth sorting (`groundContactDepth` in `[2.00, 6.00]`, overhanging canopies in `[6.50, 6.95]`, wall mounts in `[1.55, 1.92]`) and frame-synced agent Y-depth sorting + `isWorldPointWalkable(x, z)` covering doors (`door_hw_agent` toggle tested), pond basin, bridge crossing, kiosk, and tree trunks.
4. **Canonical Layout & Documentation Synchronization ([build_v1_layout.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/build_v1_layout.py)):**
   - Populated `atelieros-2d-layout.json` with **177 interior items across all 10 rooms**, verified all 8 workstation roles (`ceo`, `engineering`, `qa`, `design`, `operations`, `research`, `marketing`, `receptionist`), and synced `reference-object-inventory.json`, `object-asset-mapping.json`, `asset-catalog.json`, and `room-object-inventory.md`.

---

## 3. Verification Results

- `python scripts/validate-2d-layout.py`: **PASS** (`9/9` checks, `10` rooms, `177` furniture, `8` workstations, `0` errors, `0` warnings)
- `npm --prefix client/atelier-planner run typecheck`: **PASS**
- `npm --prefix client/atelier-planner run lint`: **PASS**
- `npm --prefix client/atelier-planner run build`: **PASS** (`304` modules, `2.49s`)
- `python scripts/verify_stage_c_world.py`: **PASS** (`page_errors: []`, `failed_assets: []`, `connected: true`, `doorCount: 18`, `tileLayerExists: true`, `tileNotInContainer: true`, `pondWalkable: false`, `bridgeWalkable: true`, `kioskBlocked: true`, `blockedWhileDefault: true`, `toggled: true`, `blockedAfterToggle: false`, `pixelArt: true`, `furnitureSprites: 174`, `campusEntities: 168`)
- `python scripts/verify_3d.py`: **PASS** (`Canvas count: 2`, `Page errors: 0 []`)

Visual comparison artifacts:
- [stage_c_full_world.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_c_full_world.png) & [live_stage_c_ui.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/live_stage_c_ui.png)
- [stage_c_side_by_side.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_c_side_by_side.png) & [stage_c_full_heatmap.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_c_full_heatmap.png)
- [stage_c_room_comparison_strip.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/diff/stage_c_room_comparison_strip.png) & [stage_c_sprite_sheet.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/v1_audit/stage_c_sprite_sheet.png)
