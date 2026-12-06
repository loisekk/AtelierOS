# AtelierOS — Forensic Asset Inventory, Duplication & License Report (Phase 0)

> **Complete CSV:** [ASSET_INVENTORY.csv](file:///c:/Users/yashb/Desktop/open-agents/docs/audit/ASSET_INVENTORY.csv) (`588` project asset rows audited across `client/atelier-planner/public/`, `src-tauri/icons/`, `assets/`, and repo root — plus ZIP archive manifests in `atelierOS 2d assets/` and bundled webfont counts from `dist/`).

---

## 1. Executive Breakdown by Verification Status (`588` Project Asset Files)

| Usage Classification | Files | Exact Bytes | Human Size | Shipped in `dist/`? | Audit Verdict |
|---|---:|---:|---:|---|---|
| **`ACTIVELY_RENDERED_3D`** (`public/models/agent-build-v1.glb`) | `1` | `14,567,240` | `13.89 MB` | **YES** (`57.7%` of `dist/`) | **Active core 3D base shell** (`1,878,665` tris monolithic Tripo mesh + embedded `4096×4096` JPEG) |
| **`REPO_ROOT_REFERENCE_OR_DUPLICATE`** (`AtelierOS Pixel 2d.png`, `AtelierOS Pixel 2d-v1.png`) | `2` | `5,715,573` | `5.45 MB` | NO | Repo bloat (`AtelierOS Pixel 2d.png` is byte-identical SHA-256 copy of `assets/AtelierOS Pixel 2d.png`; `-v1.png` is untracked) |
| **`DOCS_README_ONLY`** (`assets/3d-model-atelierOS.png`, `assets/AtelierOS Pixel 2d.png`) | `2` | `4,156,575` | `3.96 MB` | NO | Used only in GitHub `README.md` (`assets/pixel-world/` is an empty directory) |
| **`DEAD_UNREFERENCED_IN_DIST`** (`architecture/`, `rooms/`×9, `a5-office-floors-walls.png`, `manifest.json`) | `15` | `4,118,982` | `3.93 MB` | **YES (DEAD)** | **Never loaded by runtime!** Superseded by procedural Phaser canvas architecture (`floorTileLibrary`, `doorSystem`) |
| **`PACKAGED_NATIVE_ICON`** (`src-tauri/icons/*`) | `18` | `1,095,049` | `1.04 MB` | Bundled in EXE/MSI | Active Tauri desktop icons & store tiles |
| **`ACTIVELY_RENDERED_2D`** (`90` placed `furniture/` + `p2_ai_bot_sheet`, `campus/`, `12` `characters/*/spritesheet.png`, `pets/`, `ui/`, active `effects/`) | `183` | `358,581` | `350.2 KB` | **YES** | Actually instantiated/rendered in 2D mode |
| **`DEAD_IN_DIST_SCRIPT_ONLY`** (`rooms/brain_chamber.png`, `floor_tileset.png`, `interiors.png`, `office-tileset.png`, `wall_tileset.png`) | `5` | `285,121` | `278.4 KB` | **YES (DEAD)** | Referenced ONLY by offline Python scripts (`scripts/build_*.py`), never fetched at runtime! |
| **`ACTIVELY_LOADED_2D_DATA`** (`public/data/atelieros-2d-layout.json`) | `1` | `181,525` | `177.3 KB` | **YES** | Active 2D room/furniture/workstation/pet JSON (`226` room items across `10` rooms + `60` `campus_tree` stubs + `6` bots + `7` pets) |
| **`PRELOADED_VRAM_UNUSED_IN_2D_LAYOUT`** (`public/assets/pixel-world/furniture/*`) | `167` | `75,635` | `73.9 KB` | **YES** | Preloaded via `OfficeScene.preload()` into Phaser textures & WebGL GPU VRAM on every 2D switch, **but `0` instances exist in `atelieros-2d-layout.json`** |
| **`DEAD_EXTRACTED_DUPLICATE_IN_DIST`** (`public/assets/pixel-world/furniture/extracted/*`) | `150` | `60,844` | `59.4 KB` | **YES (DEAD)** | Byte-for-byte duplicate mirror of parent `furniture/*.png`; zero entries in `ATELIER_ASSET_TABLE`, zero preloads (**note: still read by `scripts/build_p2_layout.py:829` & `build_p2_assets.py:89`**) |
| **`REPO_ROOT_STALE_EXPORT`** (`atelier-office-layout-1795937869911.json`) | `1` | `45,450` | `44.4 KB` | NO | Stale timestamped export committed at root (`291` items, superseded by `atelieros-starter-workspace-v1.json`) |
| **`PRELOADED_UNUSED_IN_2D_LAYOUT`** (`ceo_brain_pulse_sheet.png`, `monitor_telemetry_sheet.png`) | `2` | `18,050` | `17.6 KB` | **YES** | `ceo_brain_pulse_sheet` is fallback-only (`OfficeScene.ts:1762` when `ceo_brain_large` fails); `monitor_telemetry` animation (`OfficeScene.ts:796`) has **0 play call sites** |
| **`FALLBACK_TEXTURE_ONLY_2D`** (`pond_water`, `pond_lilies_koi`, `tree_oak_lg/*`, `tree_oak_md/*`) | `6` | `16,368` | `16.0 KB` | **YES** | Loaded into VRAM (`OfficeScene.preload`), bypassed at runtime by animated pond sheets and explicit `CAMPUS_TREES_2D` variants (`87` placed trees) |
| **`DEAD_LEGACY_FRAME_IN_DIST`** (`characters/*/{front,back,left,right}.png`) | `32` | `9,824` | `9.6 KB` | **YES (DEAD)** | Raw single-direction PNGs (not in `atelierAssetData.ts`), skipped by `OfficeScene.preload()` (which loads `spritesheet.png` only) |
| **`DEAD_SHIPPED_IN_DIST_UNREFERENCED`** (`effects/ceo_brain_pulse.gif`) | `1` | `4,638` | `4.5 KB` | **YES (DEAD)** | Overlooked `.gif` outside `animations/*.gif` (`ASSET_OPTIMIZATION_REPORT.md:28` only reported removing `animations/*.gif`) |
| **`ACTIVELY_RENDERED_UI`** (`public/favicon.svg`) | `1` | `2,428` | `2.4 KB` | **YES** | Referenced by `index.html` |
| **`PRELOADED_SKIPPED_FLOOR_ART_2D`** (`furniture/reception_floor_medallion.png`) | `1` | `603` | `603 B` | **YES** | Preloaded **twice** (incl. `reception_medallion` alias), placed with `role: "floor_art"`, and explicitly skipped by `OfficeScene.ts:1597` (`paintFloorLayers.ts:395` paints procedural medallion instead) |

### Summary of Dead / Wasted Payload Shipped Inside `client/atelier-planner/public/` -> `dist/`
- **Hard Dead Files Never Loaded by Runtime (`15 + 5 + 150 + 32 + 1 = 203` files):** **`4,479,409` bytes (`4.27 MB`, `17.75%` of entire `dist/` payload!)**.
  - `assets/pixel-world/architecture/` (`4` files): `3,241,818` B (`building_base.png` `1.47 MB`, byte-identical `building_overview.png` `1.47 MB`, `rotunda_shell.png` `126.5 KB`, `entrance_stairs.png` `27.0 KB`).
  - `assets/pixel-world/rooms/` (`10` files): `993,717` B (`agent_space`, `ai_club`, `brain_chamber`, `command_hub`, `home_workspace`, `knowledge_hub`, `meeting_room`, `office_floor`, `reception`, `showcase` — `brain_chamber.png` is byte-identical to `rotunda_shell.png`).
  - `assets/pixel-world/tilesets/` (`5` files): `159,335` B (`interiors.png` `131.3 KB`, `office-tileset.png`, `a5-office-floors-walls.png`, `floor_tileset.png`, `wall_tileset.png`).
  - `assets/pixel-world/furniture/extracted/` (`150` files): `60,844` B exact SHA-256 duplicates of parent `furniture/` sprites.
  - `assets/pixel-world/characters/*/{front,back,left,right}.png` (`32` files): `9,824` B.
  - `assets/pixel-world/manifests/manifest.json`: `9,233` B.
  - `assets/pixel-world/effects/ceo_brain_pulse.gif`: `4,638` B.
- **Preloaded Unrendered / Unused / Fallback Textures in 2D Phaser VRAM (`176` files = `167 + 1 + 2 + 6`):** `110,656` B (`108.1 KB`) compressed PNGs -> generates extra HTTP/IPC fetches and GPU RGBA texture allocations whenever 2D View mounts.
- **Short-Alias Double Loads in `OfficeScene.preload()` (`385-393`):** Loads `9` alias keys pointing to PNGs already registered via `ATELIER_ASSET_TABLE`. Only **`3`** unique placed furniture PNGs (`limezu_server_rack_dual`, `limezu_bookshelf_oak_tall` [aliased twice: `p2_bookshelf_oak` + `p2_bookshelf_glass`], `limezu_potted_monstera_plant`) are active layout assets (`4` alias keys); the remaining `5` alias keys duplicate unrendered textures in VRAM (`limezu_exec_desk`, `limezu_conf_table`, `limezu_espresso_bar`, `library_globe`, `reception_medallion`).

---

## 2. Exact Duplicate & Near-Duplicate Analysis

### Exact SHA-256 Duplicates Across Project Assets
1. **`building_base.png` == `building_overview.png`** (`1,542,329` B × 2) inside `public/assets/pixel-world/architecture/` (both dead in `dist/`).
2. **`rotunda_shell.png` == `rooms/brain_chamber.png`** (`129,537` B × 2) (both dead in `dist/`).
3. **`AtelierOS Pixel 2d.png` (root) == `assets/AtelierOS Pixel 2d.png`** (`2,515,711` B × 2).
4. **`effects/ceo_brain_large.png` == `furniture/p2_brain_holo.png`** (`4,200` B × 2) — active `effects/ceo_brain_large` vs unused-in-layout `p2_brain_holo`.
5. **`effects/ai_club_neon.png` == `furniture/p2_ai_club_neon.png`** (`1,636` B × 2) — same pattern.
6. **`furniture/extracted/*` mirrors `furniture/*` (`150` pairs):** Almost the entire `extracted/` directory consists of byte-identical SHA-256 duplicates of parent files.
7. **Same-folder Semantic Alias Duplicates (`furniture/`):** Several semantically distinct furniture IDs have **byte-identical PNG contents**, e.g.:
   - `limezu_conference_table_long.png` == `limezu_desk_oak_executive.png` == `limezu_espresso_coffee_bar.png` (`220` B × 3 [× 2 w/ `extracted/`])
   - `limezu_potted_monstera_plant.png` == `prop_plant_monstera_large.png` (`844` B × 2)
   - `limezu_bookshelf_scrolls.png` == `prop_bookshelf_scrolls.png` (`732` B × 2)
   - `limezu_bookshelf_oak_tall.png` == `prop_bookshelf_dark_tall.png` (`727` B × 2)
   - `library_globe_pedestal.png` == `limezu_globe_brass_stand.png` (`590` B × 2)
   - `limezu_cyber_dual_monitor.png` == `prop_pc_workstation_lit.png` (`429` B × 2)
   - `prop_filing_cabinet_tall.png` == `prop_server_rack_small.png` (`364` B × 2)
   - `prop_monitor_wide_lit.png` == `prop_pc_monitor_lit.png` (`356` B × 2)
   - `prop_monitor_wide_dark.png` == `prop_pc_monitor_dark.png` (`312` B × 2)
   - `limezu_counter_modern_long.png` == `prop_counter_modern_grey.png` (`222` B × 2)
   - `limezu_coffee_table_oak.png` == `prop_table_cafe_round.png` (`221` B × 2)
   - `v1_bar_stool.png` == `v1_dark_stool.png` (`211` B × 2)
   - `prop_chair_guest_wood.png` == `prop_stool_round_wood.png` (`181` B × 2)
   - `limezu_armchair_slate.png` == `prop_chair_lounge_blue.png` (`139` B × 2)
   *(Notice how earlier sprite extraction aliases created 2–3 filenames with identical pixel data — and `OfficeScene.preload()` loads all distinct `ATELIER_ASSET_TABLE` IDs separately!)*

### Visual Near-Duplicates (`dHash` Hamming Distance `<= 2`)
- Perceptual `dHash` across PNGs surfaced `1,110` near-duplicate pairs (primarily due to `32×32` character frame variants differing only by 1–2 pixel directional shading/tie colors, `lamp_post_amber` vs `lamp_post_white` [`dHash=0`], small `2-color` props like oak trunk sprites `oak_fab_12_trunk` vs `oak_fab_58_trunk`, and all exact SHA pairs above).

### Local Archives (`atelierOS 2d assets/*.zip`, Gitignored)
| Archive | Compressed Bytes | Entries | Uncompressed Bytes | Shipped? |
|---|---:|---:|---:|---|
| `atelierOS 2d assets/trees_icons.zip` | `147,686,480` (`140.84 MB`) | `203` | `148,164,243` | NO |
| `atelierOS 2d assets/freebgspack.zip` | `68,776,024` (`65.59 MB`) | `26` | `68,750,070` | NO (Rejected in `ATTRIBUTION.md`) |
| `atelierOS 2d assets/frostdog_fab_v10.zip` | `231,532` (`226.1 KB`) | `54` | `425,221` | NO (Timing ref only) |
| `atelierOS 2d assets/forest_sprite_friends_fab_v10.zip` | `192,483` (`188.0 KB`) | `83` | `189,564` | NO (Rejected in `ASSET_LICENSE_AUDIT`) |

---

## 3. Font & Webfont Assets (Compiled into `dist/assets/`)
- `@fontsource/{archivo,manrope,jetbrains-mono}`: `113` `.woff`/`.woff2` files totaling `1,207,584` B (`1.15 MB`), because full multi-script CSS (`cyrillic`, `greek`, `vietnamese`, `latin-ext`, `latin`) plus both `.woff` and `.woff2` formats are bundled.
- `@fortawesome/fontawesome-free`: `4` `.woff2` files totaling `258,588` B (`252.5 KB`: `fa-solid-900` `119.5 KB`, `fa-brands-400` `115.4 KB`, `fa-regular-400` `19.5 KB`, `fa-v4compatibility` `4.2 KB`), even though UI source uses only `fa-solid` classes (`0` `fa-brands`/`fa-regular`, while `App.tsx:1051` mistakenly references Pro-only `fa-users-medical`).

---

## 4. License & Attribution Compliance Discrepancy Found

- **LimeZu Modern Interiors (`Complete Version License`):** Properly attributed in `THIRD_PARTY_NOTICES.md` and `ATTRIBUTION.md`. However, two compliance defects exist: (a) `dist/` ships the raw sprite sheets (`interiors.png`, `office-tileset.png`, `a5-office-floors-walls.png`) inside `public/assets/pixel-world/tilesets/`, conflicting with pack-redistribution terms; and (b) `scripts/build_p2_layout.py:829,846-851` determines LimeZu licensing strictly by checking whether a sprite exists in `furniture/extracted/`, causing `limezu_executive_mahogany_desk.png` (absent from `extracted/`) to be mislabeled `"AtelierOS Native IP (MIT / CC-BY-4.0)"` inside `atelierAssetData.ts`.
- **The Higalina Vault — 100 Fantasy Trees (`Fab Standard License`, No AI Training Allowed):**
  - **DOCUMENTATION DRIFT DETECTED:** `research/atelieros-2d/ATTRIBUTION.md` (line 32), `asset-license-report.md:13`, and `docs/release/ASSET_LICENSE_AUDIT.md:15` state `8` green deciduous oaks + `2` shrubs (`10` total).
  - **ACTUAL RUNTIME CODE (`campusExterior.ts:151-293`):** Preloads and places **`87` `CAMPUS_TREES_2D` items across `21` Fab tree variants + `tree_oak_sm` + `2` shrubs (`44` Fab textures)**, explicitly placing pines (`pine_fab_01/03/05`), willow (`willow_fab_24`), saplings (`sapling_fab_47/48`), and `15` oak variants! `ATTRIBUTION.md` / `THIRD_PARTY_NOTICES.md` / `ASSET_LICENSE_AUDIT.md` are out of date.
- **3D Model (`agent-build-v1.glb`):** Embedded mesh/material/texture names (`tripo_node_22cabdfa-4e7e-43bd-bf4b-060983432a1b`, `tripo_rgb_...`) indicate a Tripo 3D AI-generated base mesh; `THIRD_PARTY_NOTICES.md` omits Tripo provenance while `ASSET_LICENSE_AUDIT.md:12` asserts `"First-party MIT"`. Additionally, `THIRD_PARTY_NOTICES.md:45-46` cites stale React `19.2.8` (instead of `^19.3.1`) and omits `v1.1.0` updater/window-state/process packages & Rust crates (`minisign-verify`, `tauri-plugin-*`).
