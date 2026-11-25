# Asset License Attribution & Intellectual Property Report
**Project:** AtelierOS — Phase D / Problem 02 Asset Integration  
**Document ID:** A2D-LIC-2026-002  
**Date:** November 25, 2026  

---

## 1. Commercial & Redistribution Compliance Matrix

| Source | Author / Licensor | License Type | Commercial Use | Modification | Standalone Pack Resale | AI Training Allowed | Attribution Required | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Modern Interiors / Office / A5** | LimeZu (`https://limezu.itch.io/`) | Complete Version Commercial License | YES | YES | NO | N/A | **YES (Live Link)** | **Integrated** (Mined into `furniture/extracted/`) |
| **100 Fantasy Trees** | The Higalina Vault (Fab) | Fab Standard License | YES | YES | NO | **NO (Strictly Prohibited)** | Recommended | **Selective Reuse** (10 pixel-converted green variants only) |
| **FrostDog** | DaddyDarko (Fab) | Fab Standard License | YES | YES | NO | N/A | Appreciated | **Timing Ref Only** (Side-view sprite rejected) |
| **Forest Sprite Friends** | DaddyDarko (Fab) | Fab Standard License | YES | YES | NO | N/A | Appreciated | **Rejected** (Side-view fantasy creatures) |
| **26 Arena Backgrounds** | CyberVanStudio (Fab) | Fab Standard License | YES | YES | NO | N/A | Per EULA | **Rejected** (Not a pixel tileset) |
| **Munder Difflin Architecture** | HarnessMD / Chaitanya Giri | MIT License | YES | YES | YES (w/ notice) | N/A | YES | **Pattern Ref Only** |
| **AtelierOS Native Art & Engine** | AtelierOS Team | MIT / CC-BY-4.0 | YES | YES | YES | YES | YES | **Integrated** |

---

## 2. Raw Package Handling Policy

- Source archives in `atelierOS 2d assets/*.zip` are treated as local evaluation packages only and are **never** copied wholesale into `client/atelier-planner/public/`.
- Only audited, verified, game-ready sprites (cropped LimeZu props, 10 pixel-converted green tree/shrub variants, and original AtelierOS hero/character/pet sheets) are placed in `client/atelier-planner/public/assets/pixel-world/`.
- No generative-AI training, model fine-tuning, or synthetic dataset pipeline touches any third-party Fab or LimeZu artwork.
