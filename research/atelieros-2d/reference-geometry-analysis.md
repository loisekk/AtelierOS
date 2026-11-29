# AtelierOS Phase D — Problem 01 Architectural Blueprint Audit & Comparison Report

**Authoritative Reference:** `AtelierOS Pixel 2d-v1.png` (`research/atelieros-2d/reference_v1_master.png`)  
**Native Dimensions:** `1522 × 1033 px` · **Origin:** `(724.5, 480.0)` px · **Scale:** `20.0 px / world unit`  
**Stage:** Phase D Problem 01 (`planGeometry.ts`, `architecturalComponents.ts`, `doorSystem.ts`, `paintPremiumPlan.ts`, `paintFloorLayers.ts`, `floorTileLibrary.ts`, `floorMaterials.ts`, `OfficeScene.ts`)

---

## 1. Root-Cause Audit Findings (Stage C Baseline vs. Reference v1)

Direct grid-overlay inspection (`v1_audit/audit_crop_*.png`) and pixel scanline sampling across `AtelierOS Pixel 2d-v1.png` exposed 7 architectural mismatches in the Stage C baseline:

1. **Under-scaled wall mass & elevation:** `WALL_HEIGHT = 0.46u` (`9px`) and `INT_T = 0.36u` (`7px`) left horizontal walls ~40% thinner than the reference's `0.56–0.62u` sandstone coping + `0.72u` (`14–15px`) 2-course extruded elevation face.
2. **Missing exterior silhouette jogs & north roof buttresses:** West (`z = -12.40`) and East (`z = -11.60`) walls lacked the `0.50–0.55u` outward step jogs from the upper offices down to the mid/south wings; Home Workspace & Showcase north walls lacked twin projecting roof buttress piers and recessed stone cornices.
3. **Brain Chamber circular squash & shallow inner wall:** `ROTUNDA_2D` used a pure circle centered at `(-0.05, -13.45, r=7.45)` that bulged past the Command Hub wall (`-6.48`) and flattened against the north coping (`-20.45`), while its concave inner masonry wall (`0.41u`) lacked the deep `1.48u` curved stone interior and 5 arched console alcoves.
4. **Reception arch curvature & forecourt mismatch:** Stage C used `cz=20.15, r=8.55` with boxy `sideEndZ=19.30` wings and `33px`-short twin exterior stairs (`maxZ=20.55`), instead of the true circular sagitta arch (`cz=20.29, R=9.19`) spanning `(-6.32, 13.60) → (0, 11.10) → (+6.28, 13.60)`, stepped forecourt balustrades to `gateZ=21.35`, recessed side alcoves, and full `z=17.15..22.15` exterior stairs with framed upper transom windows.
5. **Doorway positions & corridor portal artifacts:** `door_hw_agent` (`-14.80` vs `-12.625`), `door_agent_know` (`-14.60` vs `-10.925`), `door_sc_office` (`16.35` vs `15.075`), `door_ch_brain` (`-6.48` vs `-7.35`), and `door_rec_entrance` (`20.50` vs `21.35`) were shifted `17–74 px`, while `side_portal` doors cut artificial white gaps into solid corridor masonry.
6. **Shallow south plinth & missing chamfer basement windows:** `drawSouthFacadePlinth` used `1.95u` drop instead of `2.65u` multi-tier masonry with a projecting bright belt-course molding ledge and diagonal chamfer basement window transoms.
7. **Floor inset mismatches:** `command_hub_central_mat` (`[-2.45..2.45]`) and `meeting_room_walnut_inlay` (`minZ=4.10`) were misaligned relative to reference room interiors, and `buildRotundaFloorBuffers` needed elliptical perspective mapping matching the rotunda coping.

---

## 2. Room-by-Room Architectural Comparison

| Room ID | Reference Bounds `[minX, maxX] × [minZ, maxZ]` | Width × Depth | Problem 01 Status & Architectural Details |
| :--- | :---: | :---: | :--- |
| `home_workspace` | `[-22.05, -8.32] × [-20.60, -8.15]` | `13.73u × 12.45u` | NW corner jog (`-19.70`), west outward jog (`z=-12.40`), twin north roof buttresses + cornice, south door at `x=-12.625` |
| `brain_chamber` | `[-8.32, 8.15] × [-20.60, -7.28]` | Elliptical Rotunda (`rx=7.55, ry=6.50`) | North keystone pier, `1.48u` deep concave inner masonry wall with 5 arched telemetry alcoves, elliptical dais (`rx=4.30, ry=3.30`), south piers + door (`z=-7.35`) |
| `showcase` | `[8.15, 24.00] × [-20.60, -7.45]` | `15.85u × 13.15u` | NE corner jog (`22.10`), east outward jog (`z=-11.60`), twin north roof buttresses + cornice, south door at `x=15.075` |
| `agent_space` | `[-22.55, -7.75] × [-8.15, 4.25]` | `14.80u × 12.40u` | Aligns cleanly along outward west envelope (`-22.55`) and west corridor wall (`-7.75`), south door at `x=-10.925` |
| `command_hub` | `[-5.35, 5.35] × [-7.28, 2.45]` | `10.70u × 9.73u` | Framed cleanly below Brain Chamber (`-7.28`), expanded central dispatch mat (`[-3.45..3.45] × [-0.65..1.72]`), south door at `(0, 2.45)` |
| `office_floor` | `[7.80, 24.55] × [-7.45, 3.55]` | `16.75u × 11.00u` | Aligns along outward east envelope (`24.55`) and east corridor wall (`7.80`), south door at `x=16.175` |
| `knowledge_hub` | `[-22.55, -8.32] × [4.25, 17.15]` | `14.23u × 12.90u` | SW 45° chamfer (`(-22.55, 13.45)→(-19.15, 17.15)`), `2.65u` multi-tier south plinth + chamfer/wing basement windows + facade pilaster |
| `meeting_room` | `[-5.35, 5.35] × [2.45, 12.15]` | `10.70u × 9.70u` | Clipped cleanly above Reception arch curve (`11.05..13.60`), walnut inlay (`[-3.85..3.85] × [4.40..10.35]`), south door at `(0, 11.15)` |
| `ai_club` | `[8.42, 24.55] × [3.55, 17.15]` | `16.13u × 13.60u` | SE 45° chamfer (`(24.55, 13.50)→(21.15, 17.15)`), `2.65u` multi-tier south plinth + chamfer/wing windows + pilaster |
| `reception` | `[-6.32, 6.28] × [11.05, 21.85]` | Curved Dome (`R=9.19`) | True sagitta arch, `0.92u` concave inner dome, stepped forecourt balustrades, twin 3-step interior vestibule stairs, octagonal `'A'` emblem, recessed flanking alcoves, twin exterior stairs (`z=17.15..22.15`), front double gate (`z=21.35`) |

---

## 3. Verification Gates & Measurements

- `python scripts/build_v1_layout.py`: **PASS** (`177` items across `10` rooms synced to Problem 01 bounds, `137` catalog assets)
- `python scripts/validate-2d-layout.py`: **PASS** (`9/9` checks, `0` errors, `0` warnings)
- `npm --prefix client/atelier-planner run typecheck` (`tsc -b`): **PASS** (`0` errors)
- `npm --prefix client/atelier-planner run lint` (`eslint .`): **PASS** (`0` errors)
- `npm --prefix client/atelier-planner run build` (`tsc -b && vite build`): **PASS** (`304` modules, `6.46s`)
- `python scripts/verify_stage_a_architecture.py`: **PASS**
  - `connected: true`, `18` doors registered, `0` unreachable rooms
  - Door toggle & walkability barrier verified (`hwBlockedClosed: true`, `hwBlockedOpen: false`, `door_rec_entrance` toggle verified)
  - `page_errors: []`, `failed_assets: []`
  - Wall coping IoU (strict pale sandstone): `26.7%` (`35,057 / 131,436` px)
  - Visual comparison artifacts inspected:
    - [stage_d_p1_arch_doors_live.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_arch_doors_live.png)
    - [stage_d_p1_registration_overlay.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_registration_overlay.png)
    - [stage_d_p1_architecture_comparison.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_architecture_comparison.png)
    - [stage_d_p1_brain_comparison.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_brain_comparison.png)
    - [stage_d_p1_reception_comparison.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_reception_comparison.png)
    - [stage_d_p1_full_world.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_full_world.png)
    - [stage_d_p1_live_ui.png](file:///c:/Users/yashb/Desktop/open-agents/research/atelieros-2d/stage_d_p1_live_ui.png)
