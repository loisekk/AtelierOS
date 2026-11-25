# AtelierOS Phase D / Problem 02 — Source Pack & 100 Fantasy Trees Audit

**Date:** 2026-11-25  
**Scope:** Full provenance, license, perspective, resolution, and style audit of all candidate source packages on disk before asset integration.

---

## 1. Source Inventory & Verdict Summary

| Source ID | Package | Location on Disk | License | Style / Perspective | Verdict | Integration Policy |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Source A** | **Munder Difflin** | `research/munder-difflin/` | MIT (code) / Separate LimeZu art | 16x16 RPG top-down | **Partial Reuse** | Reuse `ThemeConfig` data-driven concepts, `portraitArt.ts` design patterns, and `ATTRIBUTION.md` structure. Keep Phaser 3 renderer. Do not copy PixiJS app or *The Office* TV likenesses. |
| **Source B** | **LimeZu Modern Interiors / Office / A5** | `research/munder-difflin/src/renderer/src/assets/tilesets/` (`office-tileset.png`, `interiors.png`, `a5-office-floors-walls.png`) | LimeZu Complete Version (`LIMEZUASSETS-LICENSE.txt`, purchased 2026-08-20) | 16x16 / 32x32 / 48x48 3/4 top-down pixel art | **PRIMARY REUSE** | Fix previous 8–16px crop offsets in `mine_munder_difflin_props.py` and expand extraction to all compatible desks, chairs (4-dir), sofas, bookshelves, monitors, laptops, lamps, clocks, plants, globes, world maps, rugs, and break-room props. |
| **Source C** | **100 Fantasy Trees** (The Higalina Vault) | `atelierOS 2d assets/trees_icons.zip` (200 PNGs: `shadow/` & `without_shadow/`) | Fab Standard License (AI-generated; **Allows usage with AI: No**) | High-res painterly (`594x1293` to `1235x1235`) 3/4 view | **SELECTIVE PIXEL-CONVERTED REUSE** | Audited all 100 trees below. Selected 8 green deciduous oaks + 2 lush shrubs (`#09, #12, #15, #18, #36, #38, #52, #57, #62, #67`). Rejected 90 pine/snowy/dead/autumn/fantasy/corrupted trees. Downsampled & quantized selected silhouettes to crisp AtelierOS foliage/bark pixel clusters with trunk/canopy split; strictly excluded from AI/ML datasets. |
| **Source D** | **Free Stylized Arena Backgrounds (26 Pack)** (CyberVanStudio) | `atelierOS 2d assets/freebgspack.zip` (26 PNGs, `1920x1080` / `1080x1920`) | Fab Standard License | High-res 3D-rendered full-scene arena backdrops | **REJECTED** | Confirmed NOT a tileset or modular atlas. Incompatible painterly 3D style and full-scene framing. Kept out of runtime assets; palette/lighting study only. |
| **Source E1** | **FrostDog** (DaddyDarko) | `atelierOS 2d assets/frostdog_fab_v10.zip` (54 files, 64x64 sheets + `Animation_Data.json`) | Fab Standard License (AI-assisted + hand Aseprite) | Strict side-scroller view (`idle`, `walk`, `run`, `frost_breath`, etc.) | **REFERENCE ONLY (SPRITE REJECTED)** | Side-view perspective clashes with 3/4 top-down campus; frost breath / attack states unfit for office pet. Reused timing pattern (`durationsMs`, loop flags, foot anchors) to author a compatible 4-direction top-down **Office Dog** companion sprite. |
| **Source E2** | **Forest Sprite Friends** (DaddyDarko) | `atelierOS 2d assets/forest_sprite_friends_fab_v10.zip` (83 files, 64x64 sheets + `animations.json`) | Fab Standard License (no generative AI) | Strict side-view fantasy creatures (Aurora Dino, Deer, Green Bobcat, Forest Creature) | **REJECTED** | Side-view only (`face right; flip horizontally`), fantasy biome creatures. Kept out of office world; timing/anchor structure documented. |

---

## 2. Full 100-Tree Classification (`atelierOS 2d assets/trees_icons.zip`)

All 100 designs (`tree_medium_01..100.png` and shadow variants `tree_medium_s_01..100.png`) were visually inspected on a 10x10 contact sheet (`audit_100_trees.png`):

| Tree IDs | Classification | Biome / Foliage | Decision | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| `#01, #03, #05, #07` | Conifer / Pine (Tall) | Dark/sage/blue-green pine needles | **Rejected** | Conifer silhouette does not match rounded deciduous oak campus in `AtelierOS Pixel 2d-v1.png`. |
| `#02, #04, #06, #08` | Snowy Conifer | Snow-capped pine needles | **Rejected** | Winter biome incompatible with spring/summer campus. |
| `#10, #11, #13, #14, #16, #17, #19, #20, #22, #23, #25, #26, #28, #29, #31, #32, #34, #35, #45, #46, #50, #51, #55, #56, #60, #61, #65, #66, #70, #71, #73, #74, #76, #77, #79, #80, #82, #83, #85, #86, #88, #89, #91, #92, #94, #95, #96, #97, #98, #99, #100` | Bare / Winter-Frosted / Dead / Corrupted / Spooky | Leafless branches, snow branches, thorny/dark corrupted trunks | **Rejected** | Dead/winter/corrupted fantasy silhouettes conflict with lush green AtelierOS campus. |
| `#27, #30, #33, #40, #41` | Autumn Foliage / Snowy Autumn | Orange/amber/red autumn leaves & snowy shrubs | **Rejected** | Wrong season; shifts campus palette from vibrant emerald green to fall orange. |
| `#42, #43, #44, #72, #75, #78, #81, #84, #90` | Fantasy / Exotic / Sakura | Cyan-teal, cherry-blossom pink, glowing violet, swirl fantasy canopies | **Rejected** | Fantasy/magic color palette conflicts with realistic lush green park trees. |
| `#21, #24, #48, #49, #53, #54, #58, #59, #63, #64, #68, #69, #87, #93` | Deciduous Variants (Willow / Fruit / Yellow-Gold) | Weeping willow (`#24`), yellow oak (`#21, #87, #93`), citrus/apple/plum fruit trees | **Rejected** | Weeping/fruit/golden variants introduce excess visual noise vs clean oak groves (`#24` kept as optional future botanical note). |
| `#09` | **Large Gnarled Wide Oak** (`1176x1045`) | Multi-lobed olive-emerald canopy, sturdy roots | **SELECTED (Large Oak A)** | Best match for massive gnarled NW/SW foreground oaks in `AtelierOS Pixel 2d-v1.png`. |
| `#12` | **Large Dense Canopy Oak** (`1048x1107`) | Deep woodland shaded foliage, thick trunk | **SELECTED (Large Oak B)** | Ideal for shaded north forest backdrop & deep grove depth variation. |
| `#15` | **Large Sunlit Crown Oak** (`1159x1120`) | Bright lime-emerald broad foliage | **SELECTED (Large Oak C)** | Adds sunlit canopy highlight contrast along east pond & south lawn. |
| `#57` | **Large Triple-Cluster Oak** (`1064x1095`) | Crisp 3-lobed vibrant green oak crown | **SELECTED (Large Oak D)** | Closest structural silhouette to `AtelierOS Pixel 2d-v1.png` classic oak clusters. |
| `#18` | **Medium Tiered Round Oak** (`872x1098`) | Tight layered dark-to-bright green foliage | **SELECTED (Medium Oak A)** | Natural mid-scale filler between large oaks along perimeter paths. |
| `#52` | **Medium Deep-Forest Tree** (`875x1127`) | Rich emerald-forest spherical leaf clusters | **SELECTED (Medium Oak B)** | Provides darker foliage tone contrast for overlapping canopy groups. |
| `#62` | **Medium Classic Oak** (`931x1103`) | Balanced sunlit green canopy | **SELECTED (Medium Oak C)** | Ideal for east pond shore and NE/SE lawn pockets. |
| `#67` | **Small-Medium Rounded Oak** (`925x1137`) | Compact dense rounded crown | **SELECTED (Small Oak)** | Fits tighter curb pockets beside exterior walls without blocking walkways. |
| `#36` | **Lush Green Shrub** (`614x451`) | Low wide multi-mound green bush | **SELECTED (Shrub Green)** | Replaces repetitive single-shape `bush_cluster.png` around kiosk & walkways. |
| `#38` | **Flowering Garden Shrub** (`412x366`) | Green bush dotted with crimson blossoms | **SELECTED (Shrub Blossom)** | Natural decorative accent near Reception forecourt planters & pond trail. |

> **Pixel-Art Quality Control Note:** Raw `trees_icons.zip` files are ~900–1200px painterly renders. Direct insertion at raw resolution would violate AtelierOS's crisp pixel-art aesthetic. Therefore, each selected tree (`#09, #12, #15, #18, #52, #57, #62, #67, #36, #38`) is processed via deterministic box-downsampling, palette-quantized onto the AtelierOS 5-tone foliage & 4-tone bark ramps with crisp 1px dark outlines, and split into `trunk` (ground-contact depth) + `canopy` (overhead canopy depth) layers. **Zero raw or processed files from this pack are used for AI/ML training.**
