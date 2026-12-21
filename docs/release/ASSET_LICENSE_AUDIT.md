# AtelierOS v1.0 — Asset & License Provenance Audit (Phase 2)

**Date:** 2026-11-29  
**Reference sources:** `LICENSE`, `research/atelieros-2d/asset-license-report.md`, `research/atelieros-2d/attribution.md`, `client/atelier-planner/package.json`, `client/atelier-planner/src-tauri/Cargo.lock`

---

## 1. Visual Asset Provenance Matrix

| Asset Group | Location | Source / Author | License | Shipped in Windows Installer? | Compliance Verification |
|---|---|---|---|---|---|
| 3D HQ Architecture (`agent-build-v1.glb`) | `client/atelier-planner/public/models/agent-build-v1.glb` | AtelierOS 3D Workspace Model | First-party Apache-2.0 (`LICENSE`) | **Yes** (`13.89 MB`) | Validated active runtime reference in `AtelierEngine.ts` -> `BuildingLoader.ts` |
| Unused legacy GLBs (`agentmodel-v1.glb`, `agent model.glb`) | Removed from `public/models/` | AtelierOS dev iterations | Apache-2.0 | **No (Removed)** | Confirmed `0` code/script references (`-16.26 MB` dist bloat removed) |
| 2D Office Furniture, Interiors & Characters | `client/atelier-planner/public/assets/pixel-world/` | **LimeZu** (`https://limezu.itch.io/moderninteriors`) | Commercial Pack License | **Yes** | Attributed in `THIRD_PARTY_NOTICES.md` & `research/atelieros-2d/attribution.md`; standalone resale prohibited |
| 2D Exterior Green Trees (`10` variants) | `client/atelier-planner/public/assets/pixel-world/campus/` | **The Higalina Vault** (`100 Fantasy Trees`) | Fab Standard License | **Yes** | Attributed in `THIRD_PARTY_NOTICES.md`; explicit **No AI/ML Training** notice preserved |
| Rejected Evaluation Packs (`DaddyDarko`, `CyberVanStudio`, raw ZIP archives) | Local dev/untracked (`atelierOS 2d assets/*.zip`, gitignored) | DaddyDarko / CyberVanStudio / Source Packs | Vendor / Fab | **No (Excluded)** | Not committed, not copied to `dist/`, not bundled |
| Reference Mockups & Animation Preview GIFs | Removed from `public/assets/reference/`, `public/assets/pixel-world/animations/*.gif` | AtelierOS dev pipeline | Apache-2.0 / LimeZu derived | **No (Removed)** | Confirmed `0` runtime references (`Phaser` uses PNG `spritesheet.png`) |
| Research & Verification Artifacts | `research/atelieros-2d/`, `research/atelier-starter-v1/`, `research/atelier-h/` | Project R&D + attribution logs | Mixed | **No (Excluded)** | Kept outside `client/atelier-planner/dist/` so license docs stay intact in repo without bloating installer |
| Official Desktop Icons & SVG Favicon | `src-tauri/icons/`, `public/favicon.svg` | AtelierOS First-Party Branding | Apache-2.0 | **Yes** | Generated cleanly from AtelierOS TopBar brain emblem |

---

## 2. Software Dependency License Summary

### Runtime Frontend Dependencies (`client/atelier-planner/package.json`)
- **Zero copyleft (`GPL`/`AGPL`) production dependencies.** All bundled frontend packages are `MIT`, `Apache-2.0`, `OFL-1.1`, or `CC-BY-4.0 AND OFL-1.1 AND MIT` (`@fortawesome/fontawesome-free` — webfonts used cleanly under OFL-1.1/MIT, full multi-license metadata included in `THIRD_PARTY_NOTICES.md`).
- Unused `express` & `ws` removed (eliminating 1 critical & 4 high/moderate advisories).

### Native Rust / Tauri Dependencies (`client/atelier-planner/src-tauri/Cargo.lock`)
- Core Tauri 2 stack (`tauri`, `tauri-build`, `wry`, `tao`, `tauri-plugin-sql`, `tauri-plugin-single-instance`, `sqlx`, `serde`) is dual-licensed `MIT OR Apache-2.0` (`tokio` MIT), with `libsqlite3-sys` embedding Public Domain SQLite 3.

---

## 3. Compliance Actions Completed
1. Added root [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) covering LimeZu link attribution, The Higalina Vault no-AI clause, offline Fontsource/Font Awesome notices, JS libraries, and Rust crates.
2. Configured Tauri bundler metadata in `src-tauri/tauri.conf.json` and `Cargo.toml` with `"license": "Apache-2.0"` and `"licenseFile": "../../../LICENSE"`. (Historical v1.0 audit originally referenced MIT before `LICENSE` was updated to Apache 2.0 in `f1eb6d6`; reconciled in `v2.0.0`.)
3. Ensured zero commercial source ZIP archives (`atelierOS 2d assets/`, `*.zip`) or research packs (`research/`) enter `client/atelier-planner/dist/` or the Windows installer.
