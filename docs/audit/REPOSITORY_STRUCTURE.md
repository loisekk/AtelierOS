# AtelierOS — Repository Structure & Complete Inventory Report (Phase 0 Audit)

> **Strict Read-Only Phase 0 Audit** · Active Branch: `feat/v1.1-performance-desktop-updater` · Backup Tag: `v1.0.0` / `v1.0-pre-desktop-backup`
> Complete per-file CSV inventory: [FILE_INVENTORY.csv](file:///c:/Users/yashb/Desktop/open-agents/docs/audit/FILE_INVENTORY.csv) (`7,628` rows, `17` columns including AST static/dynamic import links and dist contribution).

---

## 1. Executive Summary & Git Working Tree State

- **Active Git Branch:** `feat/v1.1-performance-desktop-updater` (uncommitted v1.1 beta desktop/updater & rendering changes preserved intact)
- **Git Tracking Breakdown (excluding separately enumerated toolchain/VCS caches):**
  - Tracked clean: **1,049** files
  - Tracked modified (uncommitted): **30** files
  - Untracked: **21** files
  - Gitignored workspace files (dist, research/munder-difflin, zip archives, verification artifacts, tauri/gen): **6,528** files
  - **Total project workspace files scanned in CSV:** **7,628** files (**888.49 MB** / `931,650,028` bytes)
- **Heavy Ignored Toolchain / VCS / Target Directories (enumerated separately):** **9** directories, **62,728** files (**17.73 GB** / `19,033,570,986` bytes)
- **Source-Code Totals (TS/TSX/JS/Python/Rust/CSS/HTML/PS1, excluding `research/` & `dist/`):** `175` files, `2,767,728` bytes (`2.64 MB`). Core desktop runtime source (`client/src` + `src-tauri/src` + `index.html`): `127` files, `1,902,848` bytes (`1.81 MB`).
- **Asset Totals (excluding `research/`, `dist/`, archives):** `586` files (`1` GLB `14,567,240` B, `584` images `15,927,239` B, `1` SVG `2,428` B) = `30,496,907` bytes (`29.08 MB`). Plus `4` local ZIP source archives in `atelierOS 2d assets/` (`216,886,519` B / `206.84 MB`).
- **Shipped Frontend Payload (`client/atelier-planner/dist/`):** `691` files, `25,236,687` bytes (`24.07 MB`).
- **Sensitive Filename / Secret Scan:** `0` `.env`, `.pem`, `.key`, `.p12`, `.pfx`, `id_rsa`, or credential files detected anywhere in the repository or Tauri bundle (`taurikey`/signing keys stay outside the repo).
- **Uncommitted Workspace Highlights (`30` modified, `21` untracked):** Includes modified desktop/updater/renderer modules (`AtelierEngine.ts`, `OfficeScene.ts`, `StaticBatcher.ts` [new], `updaterService.ts` [new], `UpdatingScreen.tsx` [new], `UpdatePromptCard.tsx` [new], `src-tauri/src/lib.rs`, `AGENTS.md`, `.agents/skills/*`, `docs/performance/*`, `scripts/benchmark_desktop.py`, `AtelierOS Pixel 2d-v1.png`).

---

## 2. Workspace Top-Level Structure

| Top-Level Path | Role / Subsystem | Files | Bytes | Human Size | Tracked | Untracked | Gitignored |
|---|---|---:|---:|---:|---:|---:|---:|
| `research` | Reference repos (`munder-difflin`), 2D reconstruction & video evidence (`atelieros-2d`, `atelier-starter-v1`, `atelier-h`) | 5,819 | 532,013,818 | 507.37 MB | 277 | 1 | 5541 |
| `atelierOS 2d assets` | Local source asset ZIP packs (Fab trees, FrostDog, Forest Sprites, Arena BGs) | 4 | 216,886,519 | 206.84 MB | 0 | 0 | 4 |
| `.testsprite` | Local TestSprite screenshots, recordings, and HTML failure snapshots | 169 | 83,772,771 | 79.89 MB | 0 | 0 | 169 |
| `client` | Main Tauri 2 + React + Three.js + Phaser 3 desktop app (`atelier-planner/`) & mock WS server (`server/`) | 1,454 | 48,701,234 | 46.45 MB | 741 | 5 | 708 |
| `.playwright-mcp` | Local Playwright MCP verification screenshots & 12 MB historical console log | 51 | 22,402,709 | 21.36 MB | 0 | 0 | 51 |
| `.verify` | Verification artifacts (PNG/JSON/HTML) | 46 | 16,703,589 | 15.93 MB | 0 | 0 | 46 |
| `<root>` | Repo root docs, `AGENTS.md`, `docker-compose.yml`, stale exported layout JSON, root PNG previews | 9 | 5,782,431 | 5.51 MB | 7 | 2 | 0 |
| `assets` | README screenshots (`3d-model-atelierOS.png`, `AtelierOS Pixel 2d.png`) + empty `pixel-world/` dir | 2 | 4,156,575 | 3.96 MB | 2 | 0 | 0 |
| `scripts` | 2D sprite/layout builders, benchmark script (`benchmark_desktop.py`), CI layout validator, verification scripts, `install-windows.ps1` | 27 | 684,272 | 0.65 MB | 26 | 1 | 0 |
| `docs` | Phase 14 census docs, v1.0 release audit reports, v1.1 optimization report, Phase 0 `docs/audit/` | 13 | 227,940 | 0.22 MB | 11 | 2 | 0 |
| `memory-bank` | Cline/assistant historical session memory markdown files | 7 | 115,160 | 0.11 MB | 0 | 0 | 7 |
| `python_engine` | FastAPI + LangGraph + LiteLLM + Neo4j/Qdrant/Redis + FastMCP local cognitive backend | 6 | 102,810 | 0.10 MB | 6 | 0 | 0 |
| `.agents` | Ponytail & TestSprite agent skill definitions | 10 | 64,873 | 0.06 MB | 0 | 10 | 0 |
| `.github` | CI & Windows release workflows + legacy `.github/agents/*.md|mmd` docs | 5 | 31,296 | 0.03 MB | 5 | 0 | 0 |
| `packaging` | WinGet `1.9.0` manifests (`1.0.0`) & packaging README | 4 | 3,355 | 0.00 MB | 4 | 0 | 0 |
| `.vscode` | Local VS Code MCP & editor settings | 2 | 676 | 0.00 MB | 0 | 0 | 2 |

---

## 3. Separately Enumerated Ignored / Generated / VCS Directories

These directories are excluded from `FILE_INVENTORY.csv` per audit scope rules and measured separately:

| Directory | Files | Exact Bytes | Human Size | Purpose |
|---|---:|---:|---:|---|
| `.git` | 170 | 251,743,040 | 240.08 MB | Git object database & pack history |
| `client/atelier-planner/node_modules` | 23,905 | 427,411,038 | 407.61 MB | Frontend npm/Bun dependencies & binaries |
| `client/atelier-planner/server/node_modules` | 642 | 29,057,615 | 27.71 MB | Nested mock server `@types/bun` / TypeScript dev dependencies |
| `client/atelier-planner/src-tauri/target` | 25,830 | 17,874,338,999 | 16.65 GB | Rust/Cargo incremental build cache, debug/release objects, `atelier-os.exe` (`22.51 MB`), v1.0 & v1.1 NSIS/MSI installers |
| `python_engine/.venv` | 4,256 | 65,084,165 | 62.07 MB | Active `.venv` used for running `uvicorn` / FastAPI cognitive engine |
| `python_engine/__pycache__` | 8 | 111,143 | 108.54 KB | Python bytecode cache |
| `python_engine/venv` | 7,887 | 159,625,217 | 152.23 MB | Duplicate older/alternate Python virtual environment |
| `research/munder-difflin/.git` | 29 | 226,119,733 | 215.64 MB | Nested reference repository `.git` history |
| `scripts/__pycache__` | 1 | 80,036 | 78.16 KB | Python bytecode cache |

> **Notable Duplication Found Here:** `python_engine/` carries **two separate virtualenvs** (`venv/` at `152.23 MB` and `.venv/` at `62.07 MB` = `214.30 MB` combined), while `client/atelier-planner/src-tauri/target/` consumes `16.65 GB` of Rust incremental artifacts.

---

## 4. File Category Breakdown (`FILE_INVENTORY.csv`)

| Category | File Count | Exact Bytes | Human Size |
|---|---:|---:|---:|
| `research_reference` | 5,819 | 532,013,818 | 507.37 MB |
| `local_source_archive` | 4 | 216,886,519 | 206.84 MB |
| `verification_artifact` | 266 | 122,879,069 | 117.19 MB |
| `build_output` | 691 | 25,236,687 | 24.07 MB |
| `asset_image` | 584 | 15,927,239 | 15.19 MB |
| `asset_3d` | 1 | 14,567,240 | 13.89 MB |
| `source_ts_js` | 138 | 1,947,415 | 1.86 MB |
| `config_or_data` | 34 | 721,191 | 0.69 MB |
| `source_python` | 29 | 714,829 | 0.68 MB |
| `generated_tauri` | 4 | 341,594 | 0.33 MB |
| `docs` | 37 | 295,471 | 0.28 MB |
| `source_style_html` | 4 | 86,203 | 0.08 MB |
| `source_rust` | 3 | 13,947 | 0.01 MB |
| `other` | 12 | 11,044 | 0.01 MB |
| `script` | 1 | 5,334 | 0.01 MB |
| `asset_svg` | 1 | 2,428 | 0.00 MB |

---

## 5. Entry Points & Nested Subprojects

| Subproject / Surface | Runtime Entry Point(s) | Build / Config Files | Distributed to End User? |
|---|---|---|---|
| **Frontend App (`client/atelier-planner`)** | `index.html` -> `src/main.tsx` -> `src/app/App.tsx`; async chunk `src/features/office2d/Office2DCanvas.tsx` -> `OfficeScene.ts` | `package.json`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `tailwind.config.js`, `postcss.config.js`, `eslint.config.js` | **YES** (compiled into `dist/` -> embedded in `atelier-os.exe`) |
| **Desktop Shell (`client/atelier-planner/src-tauri`)** | `src/main.rs` -> `src/lib.rs` (`atelier_os_lib::run`) | `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `capabilities/default.json`, `build.rs` | **YES** (`atelier-os.exe`, NSIS setup, WiX MSI) |
| **Dev Mock Gateway (`client/atelier-planner/server`)** | `server/src/index.ts` (Bun WS `:8787`, imports `mockAgent.ts` spawning `cmd /c echo/dir/git`) | `server/package.json`, `server/tsconfig.json`, `server/bun.lock` | **NO** (dev-only standalone server) |
| **Cognitive Engine (`python_engine/`)** | `python_engine/main.py` (`uvicorn` `:8000` FastAPI WS + `/mcp` FastMCP) -> `graph.py` & `router.py` | `requirements.txt`, root `docker-compose.yml` (Redis/Qdrant/Neo4j) | **NO** (optional local/dev service; not bundled in desktop EXE) |
| **Client CLI / Verification Scripts (`client/atelier-planner/scripts/`)** | `starter-persistence-smoke.ts`, `voice-router-smoke.ts`, `updater-quality-smoke.ts`, `layout-census.ts`, `generate-census.ts`, `_floorplan-probe.ts`, `_glbinfo.ts`, `_map-ruler.ts` | `tsconfig.scripts.json` | **NO** (CI / local developer tooling) |
| **Root Automation & Benchmarks (`scripts/`)** | `validate-2d-layout.py`, `build_starter_workspace_v1.ts`, `benchmark_desktop.py`, `install-windows.ps1`, plus Phase 2/P2 reconstruction & Playwright verification scripts | CI workflows (`.github/workflows/ci.yml`, `release-windows.yml`) | Only `install-windows.ps1` is a public user install script; build/verify scripts are **NO** |

### Notable Unreferenced / Unexpected Files Surfaced in Structure Scan
- `client/atelier-planner/src/features/canvas/architecture/buildingGenerator.ts` (`9,288` B, `181` L) — **0 importers** anywhere in `src/`, `scripts/`, or `server/` (orphaned procedural building generator superseded by GLB + hybrid carver).
- `client/atelier-planner/src/features/furniture/templates.ts` (`2,627` B, `76` L) — **0 importers** anywhere (`TEMPLATES` for Bistro/Co-working/Bar Lounge).
- Root `atelier-office-layout-1795937869911.json` (`45,450` B, `TRACKED_CLEAN`) — raw timestamped layout export committed at repo root, superseded by `client/atelier-planner/src/data/starter-workspace/atelieros-starter-workspace-v1.json`.
- Root `AtelierOS Pixel 2d-v1.png` (`3,199,862` B, `UNTRACKED`) and root `AtelierOS Pixel 2d.png` (`2,515,711` B, `TRACKED_CLEAN`, byte-identical to `assets/AtelierOS Pixel 2d.png` used by `README.md`).
- `client/atelier-planner/server/task_jw7r9lgpu.txt` and `task_ozhx7f110.txt` (`49` B each, `TRACKED_CLEAN`) — artifact files created on disk by `mockAgent.ts` (`cmd /c echo ... > task_<id>.txt`) that were accidentally committed to Git.
- `client/atelier-planner/public/assets/pixel-world/{architecture,rooms,tilesets,manifests}` (`4.40 MB` total across `20` files) and `public/assets/pixel-world/furniture/extracted/` (`150` duplicate PNGs) & `characters/*/{front,back,left,right}.png` (`32` PNGs) — legacy/extraction artifacts copied verbatim into shipped `dist/` without runtime loading by `OfficeScene.ts`.

---

## 6. Largest 30 Directories (Project Workspace)

| # | Directory | Files | Exact Bytes | Human Size |
|---:|---|---:|---:|---:|
| 1 | `research` | 5,819 | 532,013,818 | 507.37 MB |
| 2 | `research/munder-difflin` | 5,541 | 401,453,502 | 382.86 MB |
| 3 | `research/munder-difflin/docs` | 2,568 | 235,886,451 | 224.96 MB |
| 4 | `atelierOS 2d assets` | 4 | 216,886,519 | 206.84 MB |
| 5 | `research/munder-difflin/docs/blog` | 2,262 | 151,321,482 | 144.31 MB |
| 6 | `research/munder-difflin/blog` | 2,123 | 140,822,482 | 134.30 MB |
| 7 | `research/munder-difflin/blog/src` | 2,100 | 140,567,953 | 134.06 MB |
| 8 | `research/munder-difflin/blog/src/assets` | 1,716 | 136,296,659 | 129.98 MB |
| 9 | `research/munder-difflin/docs/blog/assets` | 1,716 | 136,296,659 | 129.98 MB |
| 10 | `research/atelieros-2d` | 260 | 109,346,461 | 104.28 MB |
| 11 | `.testsprite` | 169 | 83,772,771 | 79.89 MB |
| 12 | `.testsprite/results` | 160 | 83,757,838 | 79.88 MB |
| 13 | `research/munder-difflin/docs/media` | 37 | 60,383,969 | 57.59 MB |
| 14 | `client` | 1,454 | 48,701,234 | 46.45 MB |
| 15 | `client/atelier-planner` | 1,454 | 48,701,234 | 46.45 MB |
| 16 | `research/atelieros-2d/recordings` | 12 | 25,762,823 | 24.57 MB |
| 17 | `.testsprite/results/eb18d057` | 41 | 25,281,829 | 24.11 MB |
| 18 | `client/atelier-planner/dist` | 691 | 25,236,687 | 24.07 MB |
| 19 | `.testsprite/results/eb18d057/steps` | 38 | 23,432,775 | 22.35 MB |
| 20 | `.playwright-mcp` | 51 | 22,402,709 | 21.36 MB |
| 21 | `research/atelier-starter-v1` | 15 | 21,196,477 | 20.21 MB |
| 22 | `.testsprite/results/final-c46af52e` | 35 | 20,234,645 | 19.30 MB |
| 23 | `client/atelier-planner/public` | 565 | 19,699,839 | 18.79 MB |
| 24 | `.testsprite/results/final-c46af52e/steps` | 33 | 19,297,000 | 18.40 MB |
| 25 | `research/atelieros-2d/v1_audit` | 43 | 18,570,293 | 17.71 MB |
| 26 | `.verify` | 46 | 16,703,589 | 15.93 MB |
| 27 | `research/munder-difflin/docs/pr-evidence` | 83 | 15,981,317 | 15.24 MB |
| 28 | `research/munder-difflin/docs/media/demo` | 11 | 14,900,392 | 14.21 MB |
| 29 | `client/atelier-planner/dist/models` | 1 | 14,567,240 | 13.89 MB |
| 30 | `client/atelier-planner/public/models` | 1 | 14,567,240 | 13.89 MB |

---

## 7. Largest Source Modules (All Languages, Excl. `research/` & `dist/`)

| # | Source File | Lines | Exact Bytes | Human Size | Subsystem | Dist Impact |
|---:|---|---:|---:|---:|---|---|
| 1 | `client/atelier-planner/src/features/office2d/assets/atelierAssetData.ts` | 6763 | 193,866 | 189.32 KB | `2d_phaser_office` | `YES (async chunk)` |
| 2 | `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` | 3252 | 137,141 | 133.93 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 3 | `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` | 2900 | 117,920 | 115.16 KB | `2d_phaser_office` | `YES (async chunk)` |
| 4 | `scripts/build_phase2_complete.py` | 1418 | 89,703 | 87.60 KB | `repo_scripts` | `NO` |
| 5 | `client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts` | 1908 | 78,082 | 76.25 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 6 | `client/atelier-planner/src/app/App.tsx` | 1592 | 74,891 | 73.14 KB | `app_shell` | `YES (main bundle)` |
| 7 | `scripts/build_reference_reconstruction.py` | 1309 | 69,522 | 67.89 KB | `repo_scripts` | `NO` |
| 8 | `scripts/build_p2_layout.py` | 975 | 67,844 | 66.25 KB | `repo_scripts` | `NO` |
| 9 | `python_engine/index.html` | 845 | 59,631 | 58.23 KB | `python_cognitive_gateway` | `NO` |
| 10 | `scripts/build_p2_assets.py` | 1135 | 57,955 | 56.60 KB | `repo_scripts` | `NO` |
| 11 | `scripts/generate_v1_sprites.py` | 1156 | 53,819 | 52.56 KB | `repo_scripts` | `NO` |
| 12 | `scripts/benchmark_desktop.py` | 1277 | 53,418 | 52.17 KB | `repo_scripts` | `NO` |
| 13 | `client/atelier-planner/src/features/canvas/engine/AgentController.ts` | 1114 | 45,405 | 44.34 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 14 | `scripts/build_v1_layout.py` | 453 | 45,185 | 44.13 KB | `repo_scripts` | `NO` |
| 15 | `client/atelier-planner/src/features/workspace/components/RightPanel.tsx` | 812 | 45,000 | 43.95 KB | `workspace_ui` | `YES (main bundle)` |
| 16 | `scripts/build_p2_characters_pets.py` | 807 | 43,316 | 42.30 KB | `repo_scripts` | `NO` |
| 17 | `client/atelier-planner/src/features/canvas/architecture/ArchitecturalDiagnostics.ts` | 944 | 40,849 | 39.89 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 18 | `client/atelier-planner/src/features/canvas/architecture/CampusEnvironment.ts` | 945 | 40,202 | 39.26 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 19 | `client/atelier-planner/src/features/office2d/phaser/premium/architecturalComponents.ts` | 1082 | 39,612 | 38.68 KB | `2d_phaser_office` | `YES (async chunk)` |
| 20 | `client/atelier-planner/src/features/simulation/doorGraph.ts` | 988 | 33,885 | 33.09 KB | `simulation_quality` | `YES (main bundle)` |
| 21 | `client/atelier-planner/src/features/furniture/catalog.ts` | 661 | 29,847 | 29.15 KB | `furniture_catalog` | `YES (main bundle)` |
| 22 | `client/atelier-planner/src/features/furniture/factories/characterRig.ts` | 580 | 27,177 | 26.54 KB | `furniture_catalog` | `YES (main bundle)` |
| 23 | `client/atelier-planner/src/features/office2d/phaser/premium/campusExterior.ts` | 580 | 26,135 | 25.52 KB | `2d_phaser_office` | `YES (async chunk)` |
| 24 | `client/atelier-planner/src/features/simulation/unifiedNav.ts` | 700 | 25,965 | 25.36 KB | `simulation_quality` | `YES (main bundle)` |
| 25 | `client/atelier-planner/src/features/canvas/architecture/GlassArchitecture.ts` | 711 | 25,807 | 25.20 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 26 | `client/atelier-planner/src/features/canvas/engine/RoomBoards.ts` | 577 | 25,548 | 24.95 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 27 | `client/atelier-planner/src/features/canvas/engine/CEOFirstPersonController.ts` | 694 | 25,456 | 24.86 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 28 | `client/atelier-planner/src/features/office2d/phaser/premium/floorTileLibrary.ts` | 696 | 25,422 | 24.83 KB | `2d_phaser_office` | `YES (async chunk)` |
| 29 | `client/atelier-planner/src/features/office2d/phaser/premium/planGeometry.ts` | 676 | 24,695 | 24.12 KB | `2d_phaser_office` | `YES (main bundle)` |
| 30 | `client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts` | 713 | 24,594 | 24.02 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 31 | `scripts/scan_reference_objects.py` | 315 | 24,090 | 23.53 KB | `repo_scripts` | `NO` |
| 32 | `client/atelier-planner/src/features/canvas/engine/ScreenManager.ts` | 663 | 24,067 | 23.50 KB | `3d_canvas_engine` | `YES (main bundle)` |
| 33 | `client/atelier-planner/src/features/office2d/phaser/premium/paintFloorLayers.ts` | 620 | 23,721 | 23.17 KB | `2d_phaser_office` | `YES (async chunk)` |
| 34 | `client/atelier-planner/src/features/office2d/phaser/HelperBotManager.ts` | 676 | 23,630 | 23.08 KB | `2d_phaser_office` | `YES (async chunk)` |
| 35 | `client/atelier-planner/scripts/generate-census.ts` | 514 | 23,624 | 23.07 KB | `client_scripts` | `NO` |

---

## 8. Largest GLB & Media/Binary Assets

### 3D GLB Models
| Path | Bytes | Triangles | Nodes / Meshes / Materials | Extensions | Texture Payload |
|---|---:|---:|---|---|---|
| `client/atelier-planner/dist/models/agent-build-v1.glb` | 14,567,240 (`13.89 MB`) | 1,878,665 | 1 node / 1 mesh / 1 prim / 1 mat (`tripo_node_22cabdfa-4e7e-43bd-bf4b-060983432a1b_material`) | `EXT_meshopt_compression, KHR_mesh_quantization` | 1 embedded JPEG `4096x4096` (`2,840,777` B) |
| `client/atelier-planner/public/models/agent-build-v1.glb` | 14,567,240 (`13.89 MB`) | 1,878,665 | 1 node / 1 mesh / 1 prim / 1 mat (`tripo_node_22cabdfa-4e7e-43bd-bf4b-060983432a1b_material`) | `EXT_meshopt_compression, KHR_mesh_quantization` | 1 embedded JPEG `4096x4096` (`2,840,777` B) |

### Largest Image / Video / Binary Assets (Top 30 Project Workspace, Excl. `dist/` & `node_modules`)
| # | Path | Category | Exact Bytes | Human Size | Git Status |
|---:|---|---|---:|---:|---|
| 1 | `atelierOS 2d assets/trees_icons.zip` | `local_source_archive` | 147,686,480 | 140.84 MB | `GITIGNORED` |
| 2 | `atelierOS 2d assets/freebgspack.zip` | `local_source_archive` | 68,776,024 | 65.59 MB | `GITIGNORED` |
| 3 | `research/munder-difflin/docs/media/munder-difflin-053.mp4` | `research_reference` | 15,202,058 | 14.50 MB | `GITIGNORED` |
| 4 | `client/atelier-planner/public/models/agent-build-v1.glb` | `asset_3d` | 14,567,240 | 13.89 MB | `TRACKED_CLEAN` |
| 5 | `research/atelier-starter-v1/starter_v1_walkthrough.webm` | `research_reference` | 7,409,560 | 7.07 MB | `UNTRACKED` |
| 6 | `research/atelier-starter-v1/starter_v1_walkthrough.mp4` | `research_reference` | 7,003,514 | 6.68 MB | `TRACKED_CLEAN` |
| 7 | `research/atelieros-2d/recordings/demo_03_assets_and_wildlife.mp4` | `research_reference` | 5,452,020 | 5.20 MB | `TRACKED_CLEAN` |
| 8 | `research/munder-difflin/docs/media/office-looks.mp4` | `research_reference` | 5,304,918 | 5.06 MB | `GITIGNORED` |
| 9 | `research/munder-difflin/docs/media/hero-demo.mp4` | `research_reference` | 4,919,893 | 4.69 MB | `GITIGNORED` |
| 10 | `research/atelieros-2d/recordings/demo_06_living_world_animations.mp4` | `research_reference` | 4,560,857 | 4.35 MB | `TRACKED_CLEAN` |
| 11 | `research/munder-difflin/docs/media/demo/setup.mp4` | `research_reference` | 4,211,009 | 4.02 MB | `GITIGNORED` |
| 12 | `research/munder-difflin/docs/media/hero-demo-9x16.mp4` | `research_reference` | 4,033,005 | 3.85 MB | `GITIGNORED` |
| 13 | `research/munder-difflin/blog/src/assets/media/meta-muse-grok-bot-privacy/lead.gif` | `research_reference` | 3,942,930 | 3.76 MB | `GITIGNORED` |
| 14 | `research/munder-difflin/docs/blog/assets/media/meta-muse-grok-bot-privacy/lead.gif` | `research_reference` | 3,942,930 | 3.76 MB | `GITIGNORED` |
| 15 | `research/munder-difflin/blog/src/assets/media/meta-muse-alternatives/lead.gif` | `research_reference` | 3,941,308 | 3.76 MB | `GITIGNORED` |
| 16 | `research/munder-difflin/docs/blog/assets/media/meta-muse-alternatives/lead.gif` | `research_reference` | 3,941,308 | 3.76 MB | `GITIGNORED` |
| 17 | `research/atelieros-2d/stage_d_p2_side_by_side.png` | `research_reference` | 3,903,507 | 3.72 MB | `TRACKED_CLEAN` |
| 18 | `research/munder-difflin/blog/src/assets/media/meta-muse-vs-grok-bot/lead.gif` | `research_reference` | 3,887,466 | 3.71 MB | `GITIGNORED` |
| 19 | `research/munder-difflin/docs/blog/assets/media/meta-muse-vs-grok-bot/lead.gif` | `research_reference` | 3,887,466 | 3.71 MB | `GITIGNORED` |
| 20 | `research/atelieros-2d/stage_c_side_by_side.png` | `research_reference` | 3,849,469 | 3.67 MB | `TRACKED_CLEAN` |
| 21 | `research/atelieros-2d/stage_d_p1_architecture_comparison.png` | `research_reference` | 3,814,525 | 3.64 MB | `TRACKED_CLEAN` |
| 22 | `research/atelieros-2d/recordings/demo_02_robot_assistance.mp4` | `research_reference` | 3,520,039 | 3.36 MB | `TRACKED_CLEAN` |
| 23 | `research/atelieros-2d/v1_audit/world_coord_grid.png` | `research_reference` | 3,492,445 | 3.33 MB | `TRACKED_CLEAN` |
| 24 | `research/munder-difflin/docs/media/demo/features.mp4` | `research_reference` | 3,490,511 | 3.33 MB | `GITIGNORED` |
| 25 | `research/atelieros-2d/stage_a_architecture_comparison.png` | `research_reference` | 3,470,314 | 3.31 MB | `TRACKED_CLEAN` |
| 26 | `research/atelieros-2d/floor_side_by_side.png` | `research_reference` | 3,412,156 | 3.25 MB | `TRACKED_CLEAN` |
| 27 | `research/munder-difflin/docs/media/demo/orchestrator.mp4` | `research_reference` | 3,303,521 | 3.15 MB | `GITIGNORED` |
| 28 | `research/munder-difflin/docs/media/hero.webm` | `research_reference` | 3,233,856 | 3.08 MB | `GITIGNORED` |
| 29 | `AtelierOS Pixel 2d-v1.png` | `asset_image` | 3,199,862 | 3.05 MB | `UNTRACKED` |
| 30 | `research/atelieros-2d/reference_v1_master.png` | `research_reference` | 3,199,862 | 3.05 MB | `TRACKED_CLEAN` |

---

## 9. Largest 100 Files (Entire Project Workspace, Excl. Ignored Toolchains)

| # | Relative Path | Category | Exact Bytes | Human Size | Git Status |
|---:|---|---|---:|---:|---|
| 1 | `atelierOS 2d assets/trees_icons.zip` | `local_source_archive` | 147,686,480 | 140.84 MB | `GITIGNORED` |
| 2 | `atelierOS 2d assets/freebgspack.zip` | `local_source_archive` | 68,776,024 | 65.59 MB | `GITIGNORED` |
| 3 | `research/munder-difflin/docs/media/munder-difflin-053.mp4` | `research_reference` | 15,202,058 | 14.50 MB | `GITIGNORED` |
| 4 | `client/atelier-planner/dist/models/agent-build-v1.glb` | `build_output` | 14,567,240 | 13.89 MB | `GITIGNORED` |
| 5 | `client/atelier-planner/public/models/agent-build-v1.glb` | `asset_3d` | 14,567,240 | 13.89 MB | `TRACKED_CLEAN` |
| 6 | `.playwright-mcp/console-2026-08-17T15-35-33-235Z.log` | `verification_artifact` | 12,766,124 | 12.17 MB | `GITIGNORED` |
| 7 | `research/atelier-starter-v1/starter_v1_walkthrough.webm` | `research_reference` | 7,409,560 | 7.07 MB | `UNTRACKED` |
| 8 | `research/atelier-starter-v1/starter_v1_walkthrough.mp4` | `research_reference` | 7,003,514 | 6.68 MB | `TRACKED_CLEAN` |
| 9 | `research/atelieros-2d/recordings/demo_03_assets_and_wildlife.mp4` | `research_reference` | 5,452,020 | 5.20 MB | `TRACKED_CLEAN` |
| 10 | `research/munder-difflin/docs/media/office-looks.mp4` | `research_reference` | 5,304,918 | 5.06 MB | `GITIGNORED` |
| 11 | `research/munder-difflin/docs/media/hero-demo.mp4` | `research_reference` | 4,919,893 | 4.69 MB | `GITIGNORED` |
| 12 | `research/atelieros-2d/recordings/demo_06_living_world_animations.mp4` | `research_reference` | 4,560,857 | 4.35 MB | `TRACKED_CLEAN` |
| 13 | `research/munder-difflin/docs/media/demo/setup.mp4` | `research_reference` | 4,211,009 | 4.02 MB | `GITIGNORED` |
| 14 | `research/munder-difflin/docs/media/hero-demo-9x16.mp4` | `research_reference` | 4,033,005 | 3.85 MB | `GITIGNORED` |
| 15 | `research/munder-difflin/blog/src/assets/media/meta-muse-grok-bot-privacy/lead.gif` | `research_reference` | 3,942,930 | 3.76 MB | `GITIGNORED` |
| 16 | `research/munder-difflin/docs/blog/assets/media/meta-muse-grok-bot-privacy/lead.gif` | `research_reference` | 3,942,930 | 3.76 MB | `GITIGNORED` |
| 17 | `research/munder-difflin/blog/src/assets/media/meta-muse-alternatives/lead.gif` | `research_reference` | 3,941,308 | 3.76 MB | `GITIGNORED` |
| 18 | `research/munder-difflin/docs/blog/assets/media/meta-muse-alternatives/lead.gif` | `research_reference` | 3,941,308 | 3.76 MB | `GITIGNORED` |
| 19 | `research/atelieros-2d/stage_d_p2_side_by_side.png` | `research_reference` | 3,903,507 | 3.72 MB | `TRACKED_CLEAN` |
| 20 | `research/munder-difflin/blog/src/assets/media/meta-muse-vs-grok-bot/lead.gif` | `research_reference` | 3,887,466 | 3.71 MB | `GITIGNORED` |
| 21 | `research/munder-difflin/docs/blog/assets/media/meta-muse-vs-grok-bot/lead.gif` | `research_reference` | 3,887,466 | 3.71 MB | `GITIGNORED` |
| 22 | `research/atelieros-2d/stage_c_side_by_side.png` | `research_reference` | 3,849,469 | 3.67 MB | `TRACKED_CLEAN` |
| 23 | `research/atelieros-2d/stage_d_p1_architecture_comparison.png` | `research_reference` | 3,814,525 | 3.64 MB | `TRACKED_CLEAN` |
| 24 | `research/atelieros-2d/recordings/demo_02_robot_assistance.mp4` | `research_reference` | 3,520,039 | 3.36 MB | `TRACKED_CLEAN` |
| 25 | `research/atelieros-2d/v1_audit/world_coord_grid.png` | `research_reference` | 3,492,445 | 3.33 MB | `TRACKED_CLEAN` |
| 26 | `research/munder-difflin/docs/media/demo/features.mp4` | `research_reference` | 3,490,511 | 3.33 MB | `GITIGNORED` |
| 27 | `research/atelieros-2d/stage_a_architecture_comparison.png` | `research_reference` | 3,470,314 | 3.31 MB | `TRACKED_CLEAN` |
| 28 | `research/atelieros-2d/floor_side_by_side.png` | `research_reference` | 3,412,156 | 3.25 MB | `TRACKED_CLEAN` |
| 29 | `research/munder-difflin/docs/media/demo/orchestrator.mp4` | `research_reference` | 3,303,521 | 3.15 MB | `GITIGNORED` |
| 30 | `research/munder-difflin/docs/media/hero.webm` | `research_reference` | 3,233,856 | 3.08 MB | `GITIGNORED` |
| 31 | `AtelierOS Pixel 2d-v1.png` | `asset_image` | 3,199,862 | 3.05 MB | `UNTRACKED` |
| 32 | `research/atelieros-2d/reference_v1_master.png` | `research_reference` | 3,199,862 | 3.05 MB | `TRACKED_CLEAN` |
| 33 | `research/atelieros-2d/v1_audit/stage_a_wireframe_check.png` | `research_reference` | 3,096,816 | 2.95 MB | `TRACKED_CLEAN` |
| 34 | `research/atelieros-2d/v1_audit/ruler_grid.png` | `research_reference` | 3,059,868 | 2.92 MB | `TRACKED_CLEAN` |
| 35 | `research/atelieros-2d/stage_d_p1_registration_overlay.png` | `research_reference` | 2,897,913 | 2.76 MB | `TRACKED_CLEAN` |
| 36 | `research/munder-difflin/docs/media/demo/agents.mp4` | `research_reference` | 2,707,241 | 2.58 MB | `GITIGNORED` |
| 37 | `research/atelieros-2d/stage_a_registration_overlay.png` | `research_reference` | 2,678,834 | 2.55 MB | `TRACKED_CLEAN` |
| 38 | `research/munder-difflin/docs/media/office-halloween.mp4` | `research_reference` | 2,602,640 | 2.48 MB | `GITIGNORED` |
| 39 | `AtelierOS Pixel 2d.png` | `asset_image` | 2,515,711 | 2.40 MB | `TRACKED_CLEAN` |
| 40 | `assets/AtelierOS Pixel 2d.png` | `asset_image` | 2,515,711 | 2.40 MB | `TRACKED_CLEAN` |
| 41 | `research/atelieros-2d/recordings/demo_01_employee_control.mp4` | `research_reference` | 2,456,240 | 2.34 MB | `TRACKED_CLEAN` |
| 42 | `research/atelieros-2d/stage_c_full_heatmap.png` | `research_reference` | 2,389,967 | 2.28 MB | `TRACKED_CLEAN` |
| 43 | `.testsprite/results/4f2f9429/video.webm` | `verification_artifact` | 2,376,084 | 2.27 MB | `GITIGNORED` |
| 44 | `research/munder-difflin/blog/src/assets/media/chatgpt-dots-alternatives/lead.gif` | `research_reference` | 2,281,853 | 2.18 MB | `GITIGNORED` |
| 45 | `research/munder-difflin/docs/blog/assets/media/chatgpt-dots-alternatives/lead.gif` | `research_reference` | 2,281,853 | 2.18 MB | `GITIGNORED` |
| 46 | `.testsprite/results/final-c5178693/steps/009.png` | `verification_artifact` | 2,086,298 | 1.99 MB | `GITIGNORED` |
| 47 | `.testsprite/results/final-c5178693/steps/008.png` | `verification_artifact` | 2,084,131 | 1.99 MB | `GITIGNORED` |
| 48 | `.testsprite/results/final-c5178693/steps/002.png` | `verification_artifact` | 2,084,109 | 1.99 MB | `GITIGNORED` |
| 49 | `.testsprite/results/eb18d057/steps/001.png` | `verification_artifact` | 2,083,987 | 1.99 MB | `GITIGNORED` |
| 50 | `.testsprite/results/e438ab50/steps/002.png` | `verification_artifact` | 2,083,780 | 1.99 MB | `GITIGNORED` |
| 51 | `.testsprite/results/4f2f9429/steps/001.png` | `verification_artifact` | 2,083,771 | 1.99 MB | `GITIGNORED` |
| 52 | `.testsprite/results/final-c46af52e/steps/002.png` | `verification_artifact` | 2,083,307 | 1.99 MB | `GITIGNORED` |
| 53 | `.testsprite/results/eb18d057/steps/002.png` | `verification_artifact` | 2,083,291 | 1.99 MB | `GITIGNORED` |
| 54 | `.testsprite/results/4f2f9429/steps/002.png` | `verification_artifact` | 2,083,284 | 1.99 MB | `GITIGNORED` |
| 55 | `.testsprite/results/final-c5178693/steps/007.png` | `verification_artifact` | 2,080,736 | 1.98 MB | `GITIGNORED` |
| 56 | `research/atelieros-2d/recordings/demo_04_employee_lifecycle.mp4` | `research_reference` | 2,079,188 | 1.98 MB | `TRACKED_CLEAN` |
| 57 | `research/munder-difflin/blog/src/assets/media/grok-bot-pricing/lead.gif` | `research_reference` | 2,078,287 | 1.98 MB | `GITIGNORED` |
| 58 | `research/munder-difflin/docs/blog/assets/media/grok-bot-pricing/lead.gif` | `research_reference` | 2,078,287 | 1.98 MB | `GITIGNORED` |
| 59 | `.testsprite/results/final-c46af52e/steps/003.png` | `verification_artifact` | 2,063,930 | 1.97 MB | `GITIGNORED` |
| 60 | `.testsprite/results/final-c46af52e/steps/004.png` | `verification_artifact` | 2,063,928 | 1.97 MB | `GITIGNORED` |
| 61 | `.testsprite/results/eb18d057/steps/003.png` | `verification_artifact` | 2,063,799 | 1.97 MB | `GITIGNORED` |
| 62 | `.testsprite/results/eb18d057/steps/004.png` | `verification_artifact` | 2,063,074 | 1.97 MB | `GITIGNORED` |
| 63 | `research/munder-difflin/docs/media/office-real.mp4` | `research_reference` | 2,008,145 | 1.92 MB | `GITIGNORED` |
| 64 | `research/atelieros-2d/diff/p2_10_rooms_comparison.png` | `research_reference` | 1,963,194 | 1.87 MB | `TRACKED_CLEAN` |
| 65 | `research/atelieros-2d/recordings/demo_05_pixel_transition.mp4` | `research_reference` | 1,906,788 | 1.82 MB | `TRACKED_CLEAN` |
| 66 | `research/munder-difflin/docs/media/pro-stapler.mp4` | `research_reference` | 1,877,655 | 1.79 MB | `GITIGNORED` |
| 67 | `research/munder-difflin/docs/evidence/usage-cache-fix-before.mp4` | `research_reference` | 1,647,365 | 1.57 MB | `GITIGNORED` |
| 68 | `assets/3d-model-atelierOS.png` | `asset_image` | 1,640,864 | 1.56 MB | `TRACKED_CLEAN` |
| 69 | `client/atelier-planner/dist/assets/pixel-world/architecture/building_base.png` | `build_output` | 1,542,329 | 1.47 MB | `GITIGNORED` |
| 70 | `client/atelier-planner/dist/assets/pixel-world/architecture/building_overview.png` | `build_output` | 1,542,329 | 1.47 MB | `GITIGNORED` |
| 71 | `client/atelier-planner/public/assets/pixel-world/architecture/building_base.png` | `asset_image` | 1,542,329 | 1.47 MB | `TRACKED_CLEAN` |
| 72 | `client/atelier-planner/public/assets/pixel-world/architecture/building_overview.png` | `asset_image` | 1,542,329 | 1.47 MB | `TRACKED_CLEAN` |
| 73 | `research/munder-difflin/docs/media/hero.mp4` | `research_reference` | 1,524,413 | 1.45 MB | `GITIGNORED` |
| 74 | `research/atelieros-2d/side_by_side_verification.png` | `research_reference` | 1,439,915 | 1.37 MB | `TRACKED_CLEAN` |
| 75 | `research/atelieros-2d/recordings/demo_02_robot_assistance_frame.png` | `research_reference` | 1,415,895 | 1.35 MB | `TRACKED_CLEAN` |
| 76 | `research/atelier-starter-v1/after_fresh_install_overview.png` | `research_reference` | 1,413,097 | 1.35 MB | `TRACKED_CLEAN` |
| 77 | `research/munder-difflin/blog/src/assets/media/munder-difflin-vs-chatgpt-dots/note-1.gif` | `research_reference` | 1,353,887 | 1.29 MB | `GITIGNORED` |
| 78 | `research/munder-difflin/docs/blog/assets/media/munder-difflin-vs-chatgpt-dots/note-1.gif` | `research_reference` | 1,353,887 | 1.29 MB | `GITIGNORED` |
| 79 | `.testsprite/results/4f2f9429/steps/004.png` | `verification_artifact` | 1,326,631 | 1.27 MB | `GITIGNORED` |
| 80 | `research/atelieros-2d/diff/stage_c_room_comparison_strip.png` | `research_reference` | 1,317,143 | 1.26 MB | `TRACKED_CLEAN` |
| 81 | `research/atelieros-2d/recordings/demo_01_employee_control_frame.png` | `research_reference` | 1,300,079 | 1.24 MB | `TRACKED_CLEAN` |
| 82 | `research/munder-difflin/docs/media/floor.png` | `research_reference` | 1,272,844 | 1.21 MB | `GITIGNORED` |
| 83 | `client/atelier-planner/dist/assets/phaser-Bj7sBN6X.js` | `build_output` | 1,194,299 | 1.14 MB | `GITIGNORED` |
| 84 | `research/atelier-starter-v1/before_sw_corridor_overhead.png` | `research_reference` | 1,193,309 | 1.14 MB | `TRACKED_CLEAN` |
| 85 | `research/atelieros-2d/recordings/demo_03_assets_and_wildlife_frame.png` | `research_reference` | 1,175,157 | 1.12 MB | `TRACKED_CLEAN` |
| 86 | `.verify/phase14-3-2d-zoomout.png` | `verification_artifact` | 1,173,598 | 1.12 MB | `GITIGNORED` |
| 87 | `research/atelieros-2d/stage_d_p1_live_ui.png` | `research_reference` | 1,165,210 | 1.11 MB | `TRACKED_CLEAN` |
| 88 | `research/munder-difflin/.claude/skills/ian-xiaohei-illustrations/assets/examples/14-trust-bridge.png` | `research_reference` | 1,164,218 | 1.11 MB | `GITIGNORED` |
| 89 | `research/munder-difflin/.claude/skills/ian-xiaohei-illustrations/assets/examples/09-common-pits-no-title.png` | `research_reference` | 1,160,863 | 1.11 MB | `GITIGNORED` |
| 90 | `research/atelieros-2d/recordings/demo_06_living_world_animations_frame.png` | `research_reference` | 1,131,527 | 1.08 MB | `TRACKED_CLEAN` |
| 91 | `research/munder-difflin/docs/pr-evidence/after-blog-mg-kit.png` | `research_reference` | 1,125,284 | 1.07 MB | `GITIGNORED` |
| 92 | `research/munder-difflin/.claude/skills/ian-xiaohei-illustrations/assets/examples/04-one-fish-many-uses.png` | `research_reference` | 1,121,158 | 1.07 MB | `GITIGNORED` |
| 93 | `research/atelieros-2d/stage_d_p2_live_ui.png` | `research_reference` | 1,115,540 | 1.06 MB | `TRACKED_CLEAN` |
| 94 | `research/atelieros-2d/stage_d_p3_live_ui.png` | `research_reference` | 1,112,881 | 1.06 MB | `TRACKED_CLEAN` |
| 95 | `research/atelieros-2d/contact-sheets/sheet_all_100_fantasy_trees.png` | `research_reference` | 1,100,731 | 1.05 MB | `TRACKED_CLEAN` |
| 96 | `research/munder-difflin/blog/src/assets/media/meta-muse-grok-bot-privacy/lead.mp4` | `research_reference` | 1,079,073 | 1.03 MB | `GITIGNORED` |
| 97 | `research/munder-difflin/docs/blog/assets/media/meta-muse-grok-bot-privacy/lead.mp4` | `research_reference` | 1,079,073 | 1.03 MB | `GITIGNORED` |
| 98 | `.verify/phase14-3-2d-after-toggles.png` | `verification_artifact` | 1,075,767 | 1.03 MB | `GITIGNORED` |
| 99 | `.verify/phase14-3-2d-fit.png` | `verification_artifact` | 1,075,598 | 1.03 MB | `GITIGNORED` |
| 100 | `research/munder-difflin/.claude/skills/ian-xiaohei-illustrations/assets/examples/10-information-well.png` | `research_reference` | 1,075,561 | 1.03 MB | `GITIGNORED` |
