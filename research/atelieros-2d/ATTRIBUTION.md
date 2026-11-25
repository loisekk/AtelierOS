# AtelierOS 2D Asset Attribution & Licensing Documentation

**Version:** 4.0.0  
**Phase:** Phase D / Problem 02 — Professional Asset Library Integration, Furniture Reconstruction, Character Refinement & Pet Companions  
**Date:** 2026-11-25  

---

## 1. LimeZu Modern Interiors & Modern Office (Primary Interior Tilesets)

A primary portion of AtelierOS's interior furniture, storage, desks, chairs, sofas, lamps, computers, and office accessories is mined cleanly at native 16x16 / 32x32 / 48x48 pixel alignment from LimeZu's artwork as licensed in `research/munder-difflin/src/renderer/src/assets/tilesets/`.

- **Author / Artist:** LimeZu (<https://limezu.itch.io/moderninteriors>)
- **Collections Included:** `office-tileset.png` (256x512), `interiors.png` (256x1424), `a5-office-floors-walls.png` (256x512)
- **License Terms:** Complete Version License (`LIMEZUASSETS-LICENSE.txt`, purchased 2026-08-20)
  - Permitted: Edit and use in commercial and non-commercial projects.
  - Prohibited: Reselling or redistributing the standalone or edited asset pack.
  - Mandatory Credit: Link to <https://limezu.itch.io/>.
- **Mandatory Attribution Notice:**  
  `"Modern Interiors / Modern Office tilesets by LimeZu (https://limezu.itch.io/), used under the Complete Version License."`

---

## 2. 100 Fantasy Trees (The Higalina Vault — Selective Pixel-Converted Reuse)

- **Listing:** <https://www.fab.com/listings/c3a85f51-b01c-41d7-9804-22309ed4545f>
- **Author:** The Higalina Vault
- **Source Package:** `atelierOS 2d assets/trees_icons.zip` (audited locally; raw archive excluded from public build)
- **License:** Fab Standard License (<https://www.fab.com/eula>)
  - Listing Disclosure: Marked AI-generated on Fab; **Allows usage with AI: No**.
  - Policy: Strictly excluded from any generative-AI training, fine-tuning, or ML dataset workflows. Only ordinary project asset integration under the Fab Standard License.
- **Audit Scope:** All 100 trees inspected (`research/atelieros-2d/tree-pack-audit.md`). 90 pine/snowy/dead/corrupted/autumn/exotic trees rejected; 8 green deciduous oaks (`#09, #12, #15, #18, #52, #57, #62, #67`) and 2 green/flowering shrubs (`#36, #38`) downsampled and palette-quantized onto AtelierOS pixel-art clusters and split into trunk/canopy layers.

---

## 3. FrostDog & Forest Sprite Friends (DaddyDarko — Timing Reference Only)

- **FrostDog Listing:** <https://www.fab.com/listings/b98aa56c-a5b6-4849-ac84-f196b890da35> (`atelierOS 2d assets/frostdog_fab_v10.zip`)
- **Forest Sprite Friends:** `atelierOS 2d assets/forest_sprite_friends_fab_v10.zip`
- **License:** Fab Standard License (<https://www.fab.com/eula>) — Credit appreciated: *"FrostDog by DaddyDarko"*
- **Audit & Integration Status:** Side-view sprites rejected for direct placement in AtelierOS's 3/4 top-down campus (perspective mismatch; frost breath/attack unfit for office pets). `FrostDog/Animation_Data.json` frame timing, loop flags, and foot-anchor schema reused as timing architecture for AtelierOS's original top-down 4-direction **Office Dog** and **Office Cat** companion spritesheets.

---

## 4. Free Stylized Arena Backgrounds (CyberVanStudio — Rejected)

- **Listing:** <https://www.fab.com/listings/adf16c65-0fc0-403d-ab47-6bb6aada0ad7> (`atelierOS 2d assets/freebgspack.zip`)
- **License:** Fab Standard License (<https://www.fab.com/eula>)
- **Audit & Integration Status:** Verified as 26 full-scene 3D-rendered arena illustrations (1920x1080 / 1080x1920), NOT a modular pixel-art tileset. **Rejected** from runtime assets to preserve AtelierOS pixel-art integrity.

---

## 5. Munder Difflin Reference Architecture

- **Repository:** <https://github.com/HarnessMD/munder-difflin> (local reference in `research/munder-difflin/`)
- **License:** MIT License
- **Usage:** Theme configuration data patterns and attribution discipline only. Phaser 3 remains AtelierOS's 2D engine; no *The Office* television character likenesses or PixiJS runtime code imported.

---

## 6. AtelierOS Native Pixel-Art IP

- **Author:** AtelierOS Team
- **License:** MIT / CC-BY-4.0
- **Scope:** 10-room spatial architecture, 5-layer floors, doors, curved signature hero sprites (CEO Brain Core rotunda consoles, luminous cerebral Brain artwork, curved Command Hub console, circular Agent pods, Reception crescent counter, billiards/arcade lounge sprites), 8 original AtelierOS character archetypes + coworkers + AI bots (48x48 4-dir sheets), top-down Office Cat & Office Dog companion sheets, 10 dark gold-framed room nameplates, and campus pond/bridge/kiosk/lamps.
