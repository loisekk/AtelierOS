# Asset License Attribution & Intellectual Property Report
**Project:** AtelierOS — Reference-Accurate 2D Office Reconstruction  
**Document ID:** A2D-LIC-2026-001  
**Audit Standard:** Commercial Distribution & Source IP Compliance  
**Date:** November 22, 2026  
**Auditor:** Antigravity Principal Systems Architect

---

## 1. Executive Summary

This report establishes the intellectual property provenance, licensing frameworks, and commercial redistribution rights for all visual, architectural, and behavioral assets utilized in the AtelierOS 2D reconstruction.

All integrated assets satisfy three foundational legal requirements:
1. **Commercial Clearance:** All tilesets, character sprites, and sound/visual effects are cleared for unrestricted commercial deployment.
2. **Attribution Codification:** Formal copyright and authorship credits are codified in the source tree and runtime about/license dialogs.
3. **No DRM or Gate Circumvention:** No assets were harvested using unauthorized scraper bypasses, paywall penetration, or credential spoofing.

---

## 2. Granular Asset Provenance Breakdown

### A. Munder Difflin Engine Core
- **Repository:** `https://github.com/HarnessMD/munder-difflin`
- **Copyright:** (c) 2026 Chaitanya Giri
- **License:** **MIT License**
- **Permissions:** Unrestricted commercial use, modification, combination, sublicensing, and distribution.
- **Components Utilized:**
  - `TiledMapRenderer.ts` (Map parsing logic and tile layer compositing)
  - `pathfinding.ts` (A* grid navigation adapted for 10-room office graph)
  - `costumes.ts` (Procedural character wardrobe generation pipeline)
- **Legal Compliance:** The MIT license text is preserved in the repository root and bundled dependencies.

### B. Modern Interiors Tileset Collection
- **Author:** LimeZu (`https://limezu.itch.io/`)
- **Package:** *Modern Interiors - RPG Tileset [16X16] Complete Edition*
- **License:** **LimeZu Commercial License (Complete Collection)**
- **Permissions:**
  - Explicitly authorized for commercial and personal interactive software and games.
  - Authorized for cropping, recoloring, scaling, and hybrid sprite composition.
- **Prohibitions:**
  - Standalone resale or redistribution of raw asset files as independent asset packs.
- **Assets Integrated:**
  - `limezu_executive_mahogany_desk.png`
  - `limezu_conference_table_long.png`
  - `limezu_espresso_coffee_bar.png`
  - `limezu_server_rack_dual.png`
  - `limezu_cyber_dual_monitor.png`
  - `limezu_bookshelf_oak_tall.png`
  - `limezu_bookshelf_scrolls.png`
  - `limezu_potted_monstera_plant.png`
  - `interiors.png` & `a5-office-floors-walls.png`
- **Mandatory Attribution Notice:**  
  `"Modern Interiors tileset created by LimeZu (https://limezu.itch.io/), licensed under the LimeZu Complete Collection Commercial License."`

### C. AtelierOS Native & Procedural IP
- **Author:** AtelierOS Architecture Team
- **License:** **MIT / AtelierOS Proprietary Native IP**
- **Assets Integrated:**
  - Architectural 10-Room Spatial Plan (`SpatialConfig.ts`, `atelieros-2d-layout.json`)
  - CEO Brain Rotunda concentric floor pattern and dais geometry
  - Animated neural hologram shader effect (`ceo_brain_pulse_sheet.png`)
  - Real-time telemetry monitor effect (`monitor_telemetry_sheet.png`)
  - Violet neon disc insignia (`ai_club_neon.png`)
  - 10 Room Plaque UI Badges (`public/assets/pixel-world/ui/*_plaque.png`)
  - 8 Archetype Character Animation Sequences (`ceo`, `engineering`, `research`, `design`, `qa`, `operations`, `marketing`, `receptionist`)

---

## 3. Commercial Audit & Redistribution Matrix

| Asset Family | Author / Licensor | License Type | Commercial Use | Modification | Standalone Resale | Attribution Required |
|:---|:---|:---|:---:|:---:|:---:|:---:|
| **Engine Glue & Tools** | Chaitanya Giri / Open-Agents | MIT | YES | YES | YES (with text) | YES |
| **Tilesets & Office Props** | LimeZu | Complete Comm. | YES | YES | NO (Bundled Only) | YES |
| **Character Archetypes** | AtelierOS / MD Base | MIT / CC0 | YES | YES | YES | YES |
| **Rotunda & Spatial Plan** | AtelierOS Core | MIT / Native | YES | YES | YES | YES |
| **UI Badges & Holograms** | AtelierOS Core | MIT / Native | YES | YES | YES | YES |

---

## 4. Verification Checksum & Sign-off

- **Registry Path:** `research/atelieros-2d/asset-catalog.json`
- **Contact Sheet:** `research/atelieros-2d/asset-contact-sheet.png`
- **Layout Specification:** `client/atelier-planner/public/data/atelieros-2d-layout.json`
- **Status:** **FULLY COMPLIANT & APPROVED FOR PRODUCTION DEPLOYMENT**
