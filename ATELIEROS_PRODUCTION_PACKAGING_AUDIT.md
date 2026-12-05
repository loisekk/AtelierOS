# AtelierOS — Production Packaging & Asset Audit

> **Audit Scope & Methodology:** Strict read-only repository inspection at `feat/v1.1-performance-desktop-updater` (`HEAD = d366bd7`). Zero existing source, build, configuration, or asset files were modified, compressed, moved, or rebuilt during this audit. Existing compiled artifacts (`client/atelier-planner/dist/` and `client/atelier-planner/src-tauri/target/release/atelier-os.exe`) were inspected directly on disk as left by verified Phase 1 commit `6408a0a`.
>
> **Classifications Used:**
> - **CONFIRMED:** Directly verified from configuration files, source code, or file-system/header inspection.
> - **LIKELY:** Strong empirical or structural evidence, pending isolated runtime/bundler verification.
> - **UNKNOWN:** Insufficient evidence without running an interactive build, memory profiler, or signing verification.

---

## 1. Executive Summary

- **CONFIRMED — Clean Installer Isolation of Research/Dev Directories:** Tauri v2 (`client/atelier-planner/src-tauri/tauri.conf.json`) bundles only `build.frontendDist` (`../dist`), the five listed files under `src-tauri/icons/` (`194,091 B`), `LICENSE` (`1,102 B`), and the WebView2 Evergreen Bootstrapper (`embedBootstrapper`). None of the `~1.34 GB` of top-level development/research assets (`research/`, `atelierOS 2d assets/`, `python_engine/`, `.testsprite/`, `docs/`, `.playwright-mcp/`, `.verify/`, `client/atelier-planner/assets-src/`, `client/atelier-planner/server/`, `assets/`) enter `dist/` or the NSIS/MSI installers (`tauri.conf.json` has no `bundle.resources` array).
- **CONFIRMED — Major Packaging Waste Lives Inside `client/atelier-planner/public/`:** On disk, `public/` contains `8,198,608 B` (`7.82 MB`, `602` files), all copied verbatim into `dist/` (`12,531,534 B` = `11.95 MB`, `628` files) and embedded into `atelier-os.exe` (`13,509,120 B`). Of those `602` files, **`203` files totaling `4,479,409 B` (`4.27 MB` — `54.6%` of `public/` and `35.7%` of `dist/`) have zero runtime references anywhere in `client/atelier-planner/src/`**. Additionally, `1` animated registry entry (`public/assets/pixel-world/effects/monitor_telemetry_sheet.png`, `302 B`) is declared in `ATELIER_ASSET_TABLE` (`client/atelier-planner/src/features/office2d/assets/atelierAssetData.ts:6604-6608`) but never loaded by `OfficeScene.ts`.
- **CONFIRMED — Internal Duplication Inside `public/`:** SHA-256 hashing across `public/` reveals **`141` duplicate hash groups (`169` redundant extra file copies totaling `1,744,314 B` / `1.66 MB`)**, dominated by `building_base.png` ≡ `building_overview.png` (`1,542,329 B` × 2), `rotunda_shell.png` ≡ `rooms/brain_chamber.png` (`129,537 B` × 2), a complete unreferenced mirror directory `public/assets/pixel-world/furniture/extracted/` (`150` files, `60,844 B`), and `14` intra-folder `limezu_*` / `prop_*` / `v1_*` alias hash pairs (`5,768 B`) inside `public/assets/pixel-world/furniture/`.
- **CONFIRMED — Metrics Separation (Installer vs. Download vs. RAM vs. VRAM):**
  - **Executable Size (on-disk embedded release binary):** `atelier-os.exe` is `13,509,120 B` (`12.88 MB`, built `2026-12-04T22:24:55` via `--no-bundle`). Existing installers under `src-tauri/target/release/bundle/` include `1.0.0` (`AtelierOS_1.0.0_x64-setup.exe` `21,012,713 B`, `AtelierOS_1.0.0_x64_en-US.msi` `21,626,880 B`) and stale pre-Phase-1 `1.1.0` artifacts (`21,753,645 B` NSIS / `22,536,192 B` MSI, mtime `2026-12-03T18:31`); current Phase 1 `1.1.0` NSIS/MSI installer size is **UNKNOWN** (not built under read-only constraints).
  - **Initial 3D Web Download / Asset Transfer Size (`after_preview.json`):** `3,851,142 B` (`3.67 MB`) HTTP transfer on normal 3D launch (`index.html`, CSS, main/three chunks, GLB, GLB `.meta.json`, 36 PBR WebPs, Latin `.woff2` fonts). Phaser (`1,194,299 B` raw / `318.37 kB` gzip) and `jspdf` (`vendor-pdf` `630,149 B` raw / `188.30 kB` gzip) are deferred.
  - **Runtime Desktop RAM (`after_desktop.json`):** `1,254.6 MB` median working set and `979.2 MB` private memory on static 3D idle (`39.69 MB` JS heap used), driven primarily by WebView2 multi-process overhead and native/GPU allocations rather than V8 heap.
  - **Estimated Decoded CPU/GPU Texture Footprint (Uncompressed RGBA8, separate from disk WebP/PNG bytes):** The `36` PBR `.webp` files (`820,212 B` on disk) decode to `20,447,232 B` (`19.50 MB` RGBA8, `~26.00 MB` with mipmaps); the `1024x1024` GLB WebP (`112,958 B` compressed in GLB) decodes to `4.00 MB` RGBA8 (`5.33 MB` with mipmaps); all `560` pixel-world `.png` files (`4,934,775 B` on disk) would decode to `27.81 MB` if all loaded (`8.50 MB` RGBA8 of that comes solely from the unused `building_base.png` + `building_overview.png` pair).
- **CONFIRMED — Security Note:** No API keys, passwords, private updater keys, or `.env*` files exist in the scanned workspace tree (and no secrets are included in this report). `tauri.conf.json` contains only the **public** minisign key (`plugins.updater.pubkey`).

---

## 2. Detected Project Architecture and Build Pipeline

- **Monorepo Layout (CONFIRMED):**
  - **Frontend (`client/atelier-planner/`):** React `19.3.1` + TypeScript `~6.0.3` + Vite `8.4.0` (Rolldown bundler) + Tailwind CSS `3.4.19` + Three.js `0.185.1` (3D viewport) + Phaser `3.90.0` (dynamically imported 2D pixel-art viewport). Defined in [package.json](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/package.json) and [vite.config.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/vite.config.ts).
  - **Desktop Host (`client/atelier-planner/src-tauri/`):** Tauri v2 (`2.13.0`), Rust crate `atelier-os` (`version = "1.1.0"`, [Cargo.toml](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/Cargo.toml)), plugins `tauri-plugin-sql` (`sqlite:atelieros.db`), `tauri-plugin-updater` (`2.14.1`), `tauri-plugin-window-state` (`2.5.1`), `tauri-plugin-process` (`2.4.0`), `tauri-plugin-single-instance` (`2`).
  - **Optional / Auxiliary Subprojects (Outside Desktop Bundle, CONFIRMED):**
    - `client/atelier-planner/server/`: Dev Bun project (`29,063,499 B`, dominated by `node_modules/@types/{bun,node}`; `src/{index.ts,mockAgent.ts,types.ts}`, `task_*.txt`).
    - `python_engine/`: Optional FastAPI/LangGraph gateway (`224,923,335 B`, dominated by `venv/` `152.23 MB` and `.venv/` `62.07 MB`; `12` unpinned packages in [requirements.txt](file:///c:/Users/yashb/Desktop/open-agents/python_engine/requirements.txt)) + root [docker-compose.yml](file:///c:/Users/yashb/Desktop/open-agents/docker-compose.yml) (Redis, Qdrant, Neo4j).
- **Frontend Production Build Pipeline (`bun run build` -> `tsc -b && vite build`, CONFIRMED):**
  1. `vite` compiles TS/TSX/CSS/woff2 modules from `src/` into `dist/assets/` using Rolldown `manualChunks` (`phaser`, `three`, `vendor-pdf` for `jspdf|html2canvas|dompurify`) in [vite.config.ts:18-22](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/vite.config.ts#L18-L22).
  2. Vite copies the entire `client/atelier-planner/public/` tree (`602` files, `8,198,608 B`) verbatim to `dist/` without tree-shaking, hashing, deduplication, or exclusion rules.
  3. Existing `dist/` on disk totals **`12,531,534 B` (`11.95 MB`, `628` files)**: `602` files from `public/` (`8,198,608 B`) + `26` compiled files (`4,332,926 B`: `9` `.js` chunks `3,885,811 B`, `15` `.woff2` fonts `340,124 B`, `1` `.css` `106,275 B`, `1` `index.html` `716 B`).
- **Desktop Packaging & CI/Release Pipeline (CONFIRMED):**
  - Local dev/build entry: [tauri.conf.json:6-11](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L6-L11) invokes `beforeBuildCommand: "bun run build"` and consumes `frontendDist: "../dist"`.
  - [build.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/build.rs) runs `tauri_build::build()`. Release profile uses `panic = "abort"`, `codegen-units = 1`, `lto = true`, `opt-level = "s"`, `strip = true` ([Cargo.toml:31-36](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/Cargo.toml#L31-L36)).
  - GitHub Actions CI ([ci.yml](file:///c:/Users/yashb/Desktop/open-agents/.github/workflows/ci.yml)) runs `validate-2d-layout.py`, `test:starter`, `test:voice`, `test:updater`, `typecheck`, `lint`, `vite build`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`.
  - Release workflow ([release-windows.yml](file:///c:/Users/yashb/Desktop/open-agents/.github/workflows/release-windows.yml)) enforces tag/version parity across `package.json` & `tauri.conf.json`, runs `bun run tauri build` with minisign signing secrets (`TAURI_SIGNING_PRIVATE_KEY*`), generates `latest.json` + `SHA256SUMS.txt`, and publishes NSIS/MSI assets cleanly on new `v*.*.*` tags (never overwriting existing tags).
  - Windows installation helpers: [install-windows.ps1](file:///c:/Users/yashb/Desktop/open-agents/scripts/install-windows.ps1) (HTTPS + SHA-256 verification) and [packaging/winget/](file:///c:/Users/yashb/Desktop/open-agents/packaging/winget/README.md) (`1.0.0` local manifests, not yet submitted to `microsoft/winget-pkgs`).

---

## 3. Tauri Installer Configuration

Audited in [tauri.conf.json](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json), [capabilities/default.json](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/capabilities/default.json), and [src-tauri/src/lib.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs):

| Setting | Configured Value | Finding / Impact | Status |
|---|---|---|---|
| Product / Identifier / Version | `AtelierOS` · `com.atelieros.desktop` · `1.1.0` | Matches `package.json` and `Cargo.toml` (`1.1.0`) | CONFIRMED |
| Frontend Embed Source | `build.frontendDist = "../dist"` | Embeds **all** `628` files (`12,531,534 B`) into Rust binary | CONFIRMED |
| Extra `bundle.resources` | **None** (`resources` key absent) | Zero unconfigured folders are copied as external files | CONFIRMED |
| Bundle Targets / Updater | `["nsis", "msi"]`, `createUpdaterArtifacts: true` | Produces per-user NSIS `.exe` + `.sig`, WiX `.msi`, updater payload | CONFIRMED |
| NSIS Install Mode | `currentUser`, `installerIcon: "icons/icon.ico"`, no language selector | Avoids UAC admin prompt; preserves `%APPDATA%\com.atelieros.desktop\atelieros.db` | CONFIRMED |
| WebView2 Bootstrapper | `webviewInstallMode.type = "embedBootstrapper"` | Embeds Evergreen WebView2 bootstrapper into installers rather than full offline fixed runtime | CONFIRMED |
| License File | `"../../../LICENSE"` | Resolves to root MIT [LICENSE](file:///c:/Users/yashb/Desktop/open-agents/LICENSE) (`1,102 B`) | CONFIRMED |
| Configured Icons (`bundle.icon`) | `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.ico`, `icon.png` | `194,091 B` across `5` files; `13` other files in `src-tauri/icons/` (`900,958 B`, incl. `icon.icns` `495,921 B` and `app-icon-source.png` `237,803 B`) are not listed in `bundle.icon` | CONFIRMED |
| Main Window / CSP / SQL | `visible: false`, `devtools: false`, CSP locked to `'self'`, SQLite preload `sqlite:atelieros.db` | Frameless reveal on ready + `6s` Rust failsafe (`lib.rs:265-273`), least-privilege ACL (`default.json`), HTTPS updater pubkey | CONFIRMED |

---

## 4. Production Asset Inventory

### 4.1 Total Repository Disk Breakdown (Read-Only Scan)

Total repository workspace on disk = **`19,977,046,499 B` (`18.61 GB`)**, dominated by build caches:
- `client/atelier-planner/src-tauri/target/`: `17,766,474,371 B` (`16.55 GB`, `25,877` files) — Rust incremental/release build artifacts (**gitignored**).
- `client/atelier-planner/node_modules/`: `427,459,900 B` (`407.66 MB`, `23,908` files) — npm/Bun packages (**gitignored**).
- `.git/`: `316,797,492 B` (`302.12 MB`).

### 4.2 Production `public/` Tree (`client/atelier-planner/public/` — `8,198,608 B` / `7.82 MB`, `602` Files)

| Subtree | Files | Bytes | Share of `public/` | Runtime Role & Notes | Classification |
|---|---:|---:|---:|---|---|
| `public/assets/pixel-world/architecture/` | 4 | `3,241,818 B` (`3.09 MB`) | 39.5% | `building_base.png` (`1,542,329 B`), `building_overview.png` (`1,542,329 B`, exact duplicate), `rotunda_shell.png` (`129,537 B`, duplicate of `rooms/brain_chamber.png`), `entrance_stairs.png` (`27,623 B`). **0 references in `src/`.** | CONFIRMED |
| `public/models/` | 2 | `2,245,797 B` (`2.14 MB`) | 27.4% | `agent-build-v1-opt.glb` (`1,866,480 B`, `271,093` tris, embedded `1024x1024` WebP) + `agent-build-v1-opt.meta.json` (`379,317 B`, `26,500`-tri `wallProxy`, `528` nav runs). Used by 3D (`BuildingLoader.ts`), shared nav metadata conceptually with 2D. | CONFIRMED |
| `public/assets/pixel-world/rooms/` | 10 | `993,717 B` (`970.43 KB`) | 12.1% | 10 pre-rendered room PNGs (`70–130 KB` each). **0 references in `src/`** (generated by legacy build scripts). | CONFIRMED |
| `public/assets/textures/pbr/` | 36 | `820,212 B` (`800.99 KB`) | 10.0% | `12` material sets × `{_map,_normal,_rough}.webp` (`14` × `512x512` + `22` × `256x256`). Dynamically loaded by `PBRTextures.ts:108-118`. | CONFIRMED |
| `public/assets/pixel-world/furniture/` | 408 | `202,194 B` (`197.46 KB`) | 2.5% | **`258`** files in root (`141,350 B`, all registered in `ATELIER_ASSET_TABLE`) + **`150`** unreferenced files in `furniture/extracted/` (`60,844 B`). | CONFIRMED |
| `public/data/atelieros-2d-layout.json` | 1 | `181,525 B` (`177.27 KB`) | 2.2% | 2D scene layout (`version: "3.1.0"`, `10` rooms, `226` furniture, `8` workstations). Loaded by `OfficeScene.ts:358`. | CONFIRMED |
| `public/assets/pixel-world/tilesets/` | 5 | `159,335 B` (`155.60 KB`) | 1.9% | `interiors.png` (`134,462 B`), `office-tileset.png` (`18,602 B`), `a5-office-floors-walls.png` (`3,751 B`), `floor_tileset.png` (`1,704 B`), `wall_tileset.png` (`816 B`). **0 references in `src/`.** (`OfficeScene.ts:1010` creates procedural `floor_tileset_16x16` instead.) | CONFIRMED |
| `public/assets/pixel-world/characters/` | 44 | `134,979 B` (`131.82 KB`) | 1.6% | `12` loaded `spritesheet.png` files (`125,155 B`) + `32` unreferenced `{front,back,left,right}.png` frames (`9,824 B`). | CONFIRMED |
| `public/assets/pixel-world/campus/` | 68 | `116,242 B` (`113.52 KB`) | 1.4% | `66` static PNGs (`static + FAB_CAMPUS_TEXTURES`) + `2` animated sheets (`pond_water_sheet.png` `31,282 B`, `pond_koi_sheet.png` `7,605 B`). All `68` matched in `OfficeScene.ts`/`campusExterior.ts`. | CONFIRMED |
| `public/assets/pixel-world/ui/` | 10 | `33,742 B` (`32.95 KB`) | 0.4% | 10 room plaque PNGs (`2,705–3,878 B`). Dynamically loaded by `OfficeScene.ts:336` (`ui/${r}_plaque.png`). | CONFIRMED |
| `public/assets/pixel-world/pets/` | 7 | `28,862 B` (`28.19 KB`) | 0.4% | 7 pet/wildlife spritesheets (`pet_cat_*`, `pet_dog_*`, `wildlife_*`). Dynamically loaded by `OfficeScene.ts:376`. | CONFIRMED |
| `public/assets/pixel-world/effects/` | 5 | `28,524 B` (`27.86 KB`) | 0.3% | Used: `ceo_brain_pulse_sheet.png`, `ceo_brain_large.png`, `ai_club_neon.png`. Unused: `ceo_brain_pulse.gif` (`4,638 B`) and `monitor_telemetry_sheet.png` (`302 B`, animated registry stub never loaded by `OfficeScene.ts`). | CONFIRMED |
| `public/assets/pixel-world/manifests/` | 1 | `9,233 B` (`9.02 KB`) | 0.1% | `manifest.json` — offline sprite manifest copy; **0 references in `src/`.** | CONFIRMED |
| `public/favicon.svg` | 1 | `2,428 B` (`2.37 KB`) | 0.03% | Referenced by `client/atelier-planner/index.html:5`. | CONFIRMED |

### 4.3 Production Compiled Assets (`dist/` — `12,531,534 B` / `11.95 MB`, `628` Files)

| Artifact Category | Files | Total Bytes | Top Items & Chunk Roles | Classification |
|---|---:|---:|---|---|
| Copied `.png` from `public/` | 560 | `4,934,775 B` | `#1` `building_overview.png` (`1,542,329 B`), `#2` `building_base.png` (`1,542,329 B`), `#3` `interiors.png` (`134,462 B`) | CONFIRMED |
| Compiled `.js` chunks | 9 | `3,885,811 B` | Eager: `index-*.js` (`846,534 B`), `three-*.js` (`739,752 B`). Lazy: `phaser-*.js` (`1,194,299 B`), `OfficeScene-*.js` (`294,882 B`), `index.es-*.js` (`151,305 B`, `@tauri-apps`/`three` shared or zip/exporter helper), `Office2DCanvasFallback-*.js` (`26,174 B`), `hitTest-*.js` (`1,930 B`), `rolldown-runtime-*.js` (`770 B`). Deferred export: `vendor-pdf-*.js` (`630,149 B`). | CONFIRMED |
| 3D `.glb` model | 1 | `1,866,480 B` | `dist/models/agent-build-v1-opt.glb` | CONFIRMED |
| PBR `.webp` textures | 36 | `820,212 B` | `dist/assets/textures/pbr/*.webp` (`14` × `512x512`, `22` × `256x256`) | CONFIRMED |
| JSON metadata/layout | 3 | `570,075 B` | `agent-build-v1-opt.meta.json` (`379,317 B`), `atelieros-2d-layout.json` (`181,525 B`), unused `manifest.json` (`9,233 B`) | CONFIRMED |
| Fonts (`.woff2`) | 15 | `340,124 B` | Latin subset (`Archivo` ×6, `Manrope` ×5, `JetBrains Mono` ×3) + `fa-solid-900-*.woff2` (`119,488 B`) | CONFIRMED |
| CSS, HTML, GIF, SVG | 4 | `114,057 B` | `index-*.css` (`106,275 B`), unused `ceo_brain_pulse.gif` (`4,638 B`), `favicon.svg` (`2,428 B`), `index.html` (`716 B`) | CONFIRMED |

---

## 5. Research and Development Asset Inventory

Every directory/file below was verified **NOT** to enter `dist/`, `atelier-os.exe`, or NSIS/MSI installers (`CONFIRMED`):

| Directory / File | Size on Disk | Files | Git / Ignore Status | Purpose & Pipeline Exclusion Proof |
|---|---:|---:|---|---|
| `research/` (`munder-difflin`, `atelieros-2d`, `atelier-starter-v1`, `atelier-h`) | `758,133,551 B` (`723.01 MB`) | 5,848 | `research/munder-difflin/` gitignored; rest tracked except `.webm` | Reference codebase (`598.5 MB`), 2D demos/screenshots (`104.3 MB`), walkthrough videos (`20.2 MB`), Phase H leak notes. Outside `client/atelier-planner/{src,public}`. |
| `python_engine/` (incl. `venv/` `152.2 MB`, `.venv/` `62.1 MB`) | `224,923,335 B` (`214.50 MB`) | 12,155 | `venv/` / `.venv/` gitignored | Optional FastAPI/LangGraph gateway + unpinned `requirements.txt` (`12` pkgs). Never invoked or bundled by `tauri.conf.json`. |
| `atelierOS 2d assets/` | `216,886,519 B` (`206.84 MB`) | 4 | Gitignored (`atelierOS 2d assets/`, `*.zip`) | Raw commercial source ZIPs (`trees_icons.zip` `147.7 MB`, `freebgspack.zip` `68.8 MB`, etc.). |
| `.testsprite/` | `83,772,771 B` (`79.89 MB`) | 169 | Gitignored | Historical TestSprite runs/artifacts. |
| `docs/` (`performance/`, `audit/`, `phase14/`, `release/`) | `64,328,873 B` (`61.35 MB`) | 70 | Tracked | Phase 0/1 benchmarks, screenshots (`58.3 MB`), architecture/audit CSVs & docs, release notes. |
| `client/atelier-planner/server/` | `29,063,499 B` (`27.72 MB`) | 652 | `node_modules/` gitignored | Standalone dev mock agent server (`@types/bun`, `@types/node`), excluded by Vite/Tauri. |
| `.playwright-mcp/` (+ `client/atelier-planner/.playwright-mcp/`) | `22,447,248 B` (`21.41 MB`) | 64 | Gitignored | Console logs & page snapshots from dev verification. |
| `.verify/` | `16,703,589 B` (`15.93 MB`) | 46 | Gitignored | Historical Playwright/phase screenshots and dev logs. |
| `client/atelier-planner/assets-src/` | `14,567,240 B` (`13.89 MB`) | 1 | Tracked (preserved original GLB) | Untouched `agent-build-v1.glb` (`1,878,665` tris, `4096x4096` JPEG). Outside `public/`, never copied by Vite. |
| Root images + `assets/` (`3d-model-atelierOS.png`, `AtelierOS Pixel 2d*.png`) | `9,872,148 B` (`9.41 MB`) | 5 | `AtelierOS Pixel 2d-v1.png` untracked | Top-level concept/reference PNGs & empty `assets/pixel-world/` dir; excluded from `client/atelier-planner/`. |
| Root `scripts/` + `client/atelier-planner/scripts/` | `940,716 B` (`918.67 KB`) | 44 | Tracked | Asset build pipelines, layout validator, benchmarks, smoke tests; excluded by `tsconfig.app.json` / Vite entry graph. |
| `client/atelier-planner/src-tauri/icons/` (non-bundled subset) | `900,958 B` (`879.84 KB`) | 13 | Tracked | `icon.icns` (`495,921 B`), `app-icon-source.png` (`237,803 B`), Store/UWP Square logos (`167,234 B`); not referenced in `tauri.conf.json` `bundle.icon` on Windows. |
| `memory-bank/` | `115,160 B` (`112.46 KB`) | 7 | Gitignored | Project engineering context notes. |
| `atelier-office-layout-1795937869911.json` + `.playwright-mcp` + `.agents/` + `AGENTS.md` | ~`115 KB` | — | `.agents/` & `AGENTS.md` untracked | Root exported sample JSON + agent rules/skills (strictly dev-only per `AGENTS.md`). |

---

## 6. Asset Dependency and Usage Findings

- **CONFIRMED — Initial 3D Scene Boot Assets (`AtelierEngine.ts` + `BuildingLoader.ts` + `PBRTextures.ts`):**
  - `AtelierEngine.ts:465` fetches `/models/agent-build-v1-opt.glb` (`1,866,480 B`) decoded with bundled WASM `MeshoptDecoder` (`BuildingLoader.ts:3,36`), alongside inferred `/models/agent-build-v1-opt.meta.json` (`379,317 B`, `BuildingLoader.ts:26,39`).
  - `PBRTextures.ts:108-118` asynchronously loads `36` `.webp` maps (`820,212 B`) after seeding `2x2` placeholder `Canvas` textures so shader compilation (`compileAsync()` at `AtelierEngine.ts:556`) does not stall initial reveal.
  - Fonts/icons: `src/styles/fonts.css` + `src/main.tsx` load only `15` Latin `.woff2` files (`340,124 B`) and `solid.min.css` (`fa-solid-900`), omitting unused `fa-brands` (`115,420 B`), `fa-regular` (`19,512 B`), `fa-v4compatibility` (`4,168 B`), legacy `.woff`, and Cyrillic/Greek/Vietnamese subsets.
- **CONFIRMED — Lazy-Loaded JS Features:**
  - Opening 2D Mode dynamically imports `phaser-*.js` (`1,194,299 B`) and `OfficeScene-*.js` (`294,882 B`), then hibernates a single Phaser instance (`Office2DCanvas.tsx`) rather than destroying on 3D toggle. If Phaser init fails, `Office2DCanvasFallback-*.js` (`26,174 B`) + `hitTest-*.js` (`1,930 B`) load via `React.lazy`.
  - PDF export (`App.tsx:776`) dynamically imports `vendor-pdf-*.js` (`jspdf`, `html2canvas`, `dompurify` — `630,149 B`).
- **CONFIRMED — 2D Runtime Loading Paths (`OfficeScene.ts:321-404` & `1625-1655`):**
  - **Core Always-Preloaded in 2D (`58` unique files):** `10` room plaques (`ui/${r}_plaque.png`, line `336`), `1` layout JSON (`/data/atelieros-2d-layout.json`, line `358`), `12` character spritesheets (`characters/${c}/spritesheet.png`, line `395`), `7` pet sheets (`pets/${petSheet}.png`, line `376`), `3` effects (`ceo_brain_pulse_sheet.png`, `ai_club_neon.png`, `ceo_brain_large.png`, lines `361,386,387`), `p2_ai_bot_sheet.png` (line `364`), `2` animated campus sheets (`pond_water_sheet.png`, `pond_koi_sheet.png`, lines `380,383`), plus `22` static `campus/*.png` base keys (note: `campusSprites` at lines `340-347` also spreads `44` `FAB_CAMPUS_TEXTURES` = `66` static campus sprites preloaded unconditionally in `OfficeScene.ts:401-403`).
  - **Layout-Driven Preload + On-Demand Lazy Furniture (`302` matched registry/campus/effect entries):** `getLayoutAssetTexturesForPreload()` (`atelierAssetRegistry.ts:75`, called at `OfficeScene.ts:353`) preloads only the **`92`** non-animated registry assets present in `atelieros-2d-layout.json`; the remaining **`233`** catalog assets load lazily via `this.load.image` (`OfficeScene.ts:1639-1652`) only when a user places custom furniture.
- **CONFIRMED — Dead / Unreferenced Code Module (`src/`):** `client/atelier-planner/src/features/canvas/architecture/buildingGenerator.ts` has `0` imports across `src/` (already tree-shaken by Vite/Rolldown, though remaining in repo source).
- **CONFIRMED — Dependency Inspection (`package.json` & `bun.lock`):**
  - Direct dependencies (`14`): `@fontsource/{archivo,jetbrains-mono,manrope}`, `@fortawesome/fontawesome-free`, `@tauri-apps/{api,plugin-process,plugin-sql,plugin-updater,plugin-window-state}`, `jspdf`, `phaser`, `react`, `react-dom`, `three`.
  - Notable transitive `node_modules` weight: `@types/three` depends on `@dimforge/rapier3d-compat` (`7.17 MB` on disk, TypeScript types/dev dependency only — **not** imported by runtime code or bundled into `dist/`). Audio uses procedural Web Audio API (`AudioContext` in `useVoice.ts:61`); zero `.mp3`/`.wav`/`.ogg` audio files are shipped.

---

## 7. Potentially Unused or Duplicate Assets

### 7.1 Confirmed Unreferenced Files Inside `public/` (Reclaimed by Removing from `public/`, Total = `4,479,711 B` / `4.27 MB`)

| Asset / Folder in `public/` | File Count | Bytes | Duplicate Relationship / Evidence | Classification |
|---|---:|---:|---|---|
| `assets/pixel-world/architecture/building_overview.png` | 1 | `1,542,329 B` | Exact SHA-256 duplicate of `building_base.png` (`1290x864`); `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/architecture/building_base.png` | 1 | `1,542,329 B` | Legacy composite backdrop (`1290x864`); `OfficeScene` builds floors procedurally (`rebake()`); `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/architecture/rotunda_shell.png` | 1 | `129,537 B` | Exact SHA-256 duplicate of `rooms/brain_chamber.png` (`314x236`); `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/architecture/entrance_stairs.png` | 1 | `27,623 B` | `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/rooms/*.png` (`10` rooms) | 10 | `993,717 B` | Pre-rendered room images generated by `build_phase2_complete.py`; `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/tilesets/*` (`5` files) | 5 | `159,335 B` | `interiors.png` (`134,462 B`) etc.; offline Python tileset inputs; `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/furniture/extracted/*` | 150 | `60,844 B` | 100% unreferenced extraction staging folder duplicating `furniture/*.png`; `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/characters/*/{back,front,left,right}.png` | 32 | `9,824 B` | `8` roles × `4` static frames; `OfficeScene.ts:395` loads only `spritesheet.png` | CONFIRMED unused |
| `assets/pixel-world/manifests/manifest.json` | 1 | `9,233 B` | Build-time manifest snapshot; `src/` uses compiled `atelierAssetData.ts` | CONFIRMED unused |
| `assets/pixel-world/effects/ceo_brain_pulse.gif` | 1 | `4,638 B` | Superseded by `ceo_brain_pulse_sheet.png`; `0` refs in `src/` | CONFIRMED unused |
| `assets/pixel-world/effects/monitor_telemetry_sheet.png` | 1 | `302 B` | Registered in `atelierAssetData.ts:6604` (`animated: true`) so preload skips it, and `OfficeScene.ts` never loads it | CONFIRMED unused in 2D runtime |

### 7.2 Duplicated Files Within Referenced Folders (Require Code Aliasing Before Removal)

- **CONFIRMED — `14` Intra-Folder SHA-256 Duplicate Pairs Inside `public/assets/pixel-world/furniture/` (`16` redundant files, `5,768 B`):** Both filenames are referenced as separate IDs in `ATELIER_ASSET_TABLE` (e.g., `limezu_potted_monstera_plant.png` ≡ `prop_plant_monstera_large.png`, `844 B`; `limezu_conference_table_long.png` ≡ `limezu_desk_oak_executive.png` ≡ `limezu_espresso_coffee_bar.png`, `220 B`). Removing files without preserving `id` lookup aliases in `OfficeScene.ts:1626` would break saved/custom layouts (`LIKELY` user breakage if naively deleted).
- **CONFIRMED — Cross-Folder `effects/` vs `furniture/` Duplicates (`5,836 B`):** `effects/ceo_brain_large.png` (`4,200 B`) ≡ `furniture/p2_brain_holo.png` (`4,200 B`), and `effects/ai_club_neon.png` (`1,636 B`) ≡ `furniture/p2_ai_club_neon.png` (`1,636 B`). Both paths are referenced independently (`OfficeScene.ts:386-387` vs `ATELIER_ASSET_TABLE`).

---

## 8. Installer Inclusion and Exclusion Findings

- **CONFIRMED Included in Production `dist/` & Embedded EXE/Installers:**
  - All `26` Vite-compiled outputs (`index.html`, `index-*.css`, `9` JS chunks, `15` `.woff2` fonts = `4,332,926 B`).
  - All `602` files in `client/atelier-planner/public/` (`8,198,608 B`), **including the `4,479,711 B` (`4.27 MB`, `204` files) of unused/unreferenced pixel-world files**.
  - On Windows (`tauri.conf.json`), the 5 listed icon assets (`194,091 B`), `LICENSE` (`1,102 B`), compiled Rust Tauri host + WebView2 Evergreen bootstrapper (~`1.0 MB` delta over raw `dist/` inside stripped release binary `atelier-os.exe` `13,509,120 B`, exact MSI/NSIS compression delta `UNKNOWN` for current Phase 1 commit since `--no-bundle` was used).
- **CONFIRMED Excluded from Production `dist/` & Installers:**
  - `client/atelier-planner/assets-src/models/agent-build-v1.glb` (`14,567,240 B`), `client/atelier-planner/server/` (`29.06 MB`), `research/` (`723.01 MB`), `python_engine/` (`214.50 MB`), `atelierOS 2d assets/` (`206.84 MB`), `.testsprite/` (`79.89 MB`), `docs/` (`61.35 MB`), `.playwright-mcp/` (`21.41 MB`), `.verify/` (`15.93 MB`), root `scripts/` (`839 KB`), `assets/` (`3.96 MB`), and root screenshots/JSON.
- **CONFIRMED Stale Build Artifact Hazard on Disk:**
  - `client/atelier-planner/src-tauri/target/release/bundle/{msi,nsis}/AtelierOS_1.1.0_*` (`22.54 MB` MSI, `21.75 MB` NSIS, timestamp `2026-12-03T18:31`) pre-date Phase 1 (`6408a0a`) and must NOT be mistaken for Phase 1 installer sizes or uploaded without a fresh `bun run tauri build`. `v1.0.0` installers (`2026-11-29`) remain intact.

---

## 9. Runtime Memory and GPU Optimization Opportunities

> **Crucial Separation:** File bytes on disk (`WebP`/`PNG`/`GLB`) do **not** equal runtime CPU heap or GPU VRAM. WebView2 runs a multi-process Chromium tree (browser, renderer, GPU, utility) alongside the Rust host, and Chromium uploads decoded RGBA8 bitmaps + mipmaps (`width × height × 4 × 1.33`) unless GPU block-compressed textures (`KTX2`/BasisU BC7/DXT) are used.

| Area | Directly Observed Code / Asset Evidence | Disk Size vs. Estimated GPU/RAM Impact | Finding Status |
|---|---|---|---|
| **PBR `.webp` GPU Texture Footprint (`KTX2` Opportunity)** | `PBRTextures.ts:64-119` loads 36 `.webp` files (`14`×`512²`, `22`×`256²`) with `generateMipmaps` default `true`, plus `1024²` WebP inside `agent-build-v1-opt.glb` | Disk: `820 KB` + `113 KB` → Decoded GPU RGBA8 + mipmaps: **`~26.00 MB`** (PBR) + **`~5.33 MB`** (GLB AO) = **`~31.33 MB` VRAM/shared GPU memory** (BC7 `KTX2` would cut ~4× to `~7.8 MB`!) | **CONFIRMED** (`KTX2` visual quality & adapter savings `UNKNOWN`, needs test) |
| **Post-Processing & Render Targets** | `PostFX.ts:47-61` allocates HDR `EffectComposer` + `RenderPass` + half-res `UnrealBloomPass` mip chain + `OutputPass`; `AtelierEngine.ts:397-410` allocates `PMREMGenerator` `RoomEnvironment` cubemap + directional shadow map (`sunLight.shadow.mapSize`) | Allocates GPU HDR FBOs & mip ping-pong buffers + native GPU driver memory; doubles per-frame bandwidth on Integrated Intel UHD during drag/standup | **CONFIRMED** (exact per-pass ms & FBO byte telemetry `UNKNOWN` — Phase 2 target) |
| **Native WebView2 / Multi-Process RAM Gap** | `after_desktop.json`: `39.69 MB` V8 JS heap vs `979.2 MB` private bytes / `1,254.6 MB` working set on static 3D idle | `~940 MB` private RAM lives outside JS heap (WebView2 renderer/GPU/browser native heaps, ANGLE D3D11 driver/shader buffers, decoded image caches, Three.js native TypedArrays & `EffectComposer` targets) | **CONFIRMED** (per-PID attribution `UNKNOWN` — Phase 2 target) |
| **Sleeping Phaser Residency in 2D↔3D** | `Office2DCanvas.tsx` keeps Phaser scene sleeping; `after_desktop.json` reports `56.44 MB` 2D heap & `256` resources loaded (`66` static campus sprites preloaded even though `92` layout items + sheets + pets + characters remain resident) | Saves destroy/recreate CPU churn (`114–282 ms` toggle), at the trade-off of keeping Phaser WebGL context, `Canvas` floor atlas (`floor_tileset_16x16`), and sprites resident (`~17 MB` JS delta observed post-switch vs static 3D) | **CONFIRMED** (long-soak `50–100` cycle plateau `UNKNOWN`) |
| **CPU Image Decoding & Campus Preload Trimming** | `OfficeScene.ts:340-348,401-403` preloads all `66` static campus sprites (`22 + 44` `FAB_CAMPUS_TEXTURES`) unconditionally instead of only campus items instantiated | Low disk (`116 KB`), modest texture slots (`pond_water_sheet` + `pond_koi_sheet` = `880x380` each → `2.55 MB` RGBA8 combined) | **CONFIRMED** |
| **Shared Geometry / Material Disposal Hygiene** | `AtelierEngine.ts:3331-3407` disposes composer, `StaticBatcher`, `Campus`, `DoorMeshManager`, `LightingZones`, `NeuralBrainCore`, `AgentController`, `OfficePets3D`, and skips shared PBR textures safely; `LightingZoneManager.ts:711-720` disposes local housing geo | Good baseline cleanup; isolated `dispose()` leaks across quality switches, shadow-map resizes, or 100× toggles require soak verification | **CONFIRMED** in code; **UNKNOWN** under soak |

---

## 10. Risks and Functionality That Must Be Preserved

1. **Starter Workspace v1 & Saved User Layout Compatibility (CRITICAL):**
   - Preserve all IDs in `ATELIER_ASSET_TABLE` (`atelierAssetData.ts`) and `ALIAS_TO_CANONICAL` (`OfficeScene.ts:1626-1636`). Even duplicate-hash PNGs like `limezu_conference_table_long.png` and `limezu_desk_oak_executive.png` must keep working ID lookups if saved user SQLite workspaces (`%APPDATA%\com.atelieros.desktop\atelieros.db`, `291` objects, checksum-protected) reference either ID.
2. **2D Lazy Placement Catalog (CRITICAL):**
   - The `233` catalog-only PNGs under `public/assets/pixel-world/furniture/` are small (`~70–1,100 B` each; entire `furniture/` root is only `141,350 B` / `138 KB`) and are loaded dynamically by `OfficeScene.ts:1640-1650` during Customize Mode / user object placement. They must **NOT** be removed as "unused."
3. **Visual Richness & Dynamic Systems (HIGH):**
   - Preserve the optimized `1.87 MB` GLB + `26,500`-tri `wallProxy` + original `14.57 MB` archive in `assets-src/`, all 12 procedural PBR maps, `NeuralBrainCore`, lighting zones, animated pets/helpers, hinged doors, and pixel-world campus (`THIRD_PARTY_NOTICES.md` LimeZu + Higalina Vault No-AI attribution rules).
4. **Release Continuity & Data Preservation (CRITICAL):**
   - Never modify `v1.0.0` release tags/installers, never commit updater private keys, and never disturb user SQLite persistence migrations (`sqlite_migrations()` v1 in `lib.rs`).

---

## 11. Recommended Safe Optimization Roadmap

> **Ordering aligned with Phase 2 Mandate:** Complete Phase 2 diagnostics (`PHASE2_*` reports) before touching rendering pipelines or asset formats so every change targets a measured bottleneck.

1. **Zero-Risk Dead Asset Pruning inside `public/` (`~4.27 MB` Immediate Binary & `dist/` Win):**
   - Verify no external scripts rely on `public/` paths for runtime serving, then relocate or archive outside `public/` the `203` strictly unreferenced files (`building_base.png`, `building_overview.png`, `rotunda_shell.png`, `entrance_stairs.png`, `rooms/`, `tilesets/`, `furniture/extracted/`, `characters/*/{front,back,left,right}.png`, `manifests/manifest.json`, `ceo_brain_pulse.gif`) + orphaned `monitor_telemetry_sheet.png`. Keeps 100% feature parity while cutting `dist/` by **`35.7%`** (`11.95 MB -> ~7.68 MB`) and trimming `~4.27 MB` from `atelier-os.exe` and Windows installers.
2. **Phase 2 Forensic Profiling First (`Active 3D FPS` & `979 MB` RAM Attribution):**
   - Attribute per-PID WebView2 memory (browser/renderer/GPU/utility), GPU pass timings (`EXT_disjoint_timer_query_webgl2`), fence-wait/skip rates, and simulation CPU across `Intel UHD` vs `NVIDIA RTX 3050` before tuning Bloom/Shadows/Fence caps or `AgentController`.
3. **GPU Texture Compression Experiment (`KTX2` / BasisU):**
   - Prototype `KTX2Loader` for the `36` PBR maps + GLB AO map *only after* verifying visual fidelity (normals/roughness precision) and measuring real GPU VRAM delta (`~31.3 MB` RGBA8 -> projected `~7.8 MB` BC7) and D3D11 load times.
4. **Alias Deduplication & Campus Preload Hygiene (Low Priority, Small Byte Impact):**
   - Map the `14` identical `furniture/` root hash groups + `effects`/`furniture` pairs via `ALIAS_TO_CANONICAL` (`~11.6 KB` disk save) and trim unplaced `FAB_CAMPUS_TEXTURES` if not rendered.
5. **Packaging & Build Hygiene (`src-tauri/icons/` & Validator/Release Sync):**
   - Clean stale pre-Phase-1 `bundle/*1.1.0*` local artifacts before cutting any real release tag via CI (`release-windows.yml`); trim non-Windows icon assets only if non-macOS packaging is intentionally dropped (verify cross-platform plan first).

---

## 12. Missing Information and Items Requiring Manual Verification

- **Current Phase 1 Compressed NSIS/MSI Installer Sizes (`UNKNOWN`):** `6408a0a` built only `atelier-os.exe` (`--no-bundle`); compressed NSIS/MSI output sizes and WebView2 bootstrapper contribution after Phase 1 require running `bun run tauri build` cleanly.
- **Process-Level Memory Attribution (`UNKNOWN`):** Splitting `979.2 MB` private / `1,254.6 MB` working set across Rust host, WebView2 browser, renderer, GPU process, and utility PIDs requires Windows ETL/Process/PDH + CDP memory instrumentation (Phase 2).
- **Real GPU Pass Timing & Adapter Selection (`UNKNOWN`):** Per-pass GPU execution cost (`RenderPass` vs `UnrealBloomPass` vs shadows) and controlled single-build `Intel UHD 0x468B` vs `NVIDIA RTX 3050 0x25EC` comparison on `atelier-os.exe` have not yet been captured.
- **50–100 Switch Long-Duration Memory Curve & Texture Pool Limits (`UNKNOWN`):** Whether sleeping Phaser + Three.js resources plateau or drift over `30+` minutes / `100` switches remains unverified.
- **Layout Validator Version Mismatch (`CONFIRMED` Warning, Root Cause Pending Phase 2 Check):** `python scripts/validate-2d-layout.py` emits `"Expected version 2.0.0, got 3.1.0"` against `public/data/atelieros-2d-layout.json` (`"version": "3.1.0"`).
- **Rust & Python Dependency CVE Audits (`UNKNOWN`):** `cargo audit`, `pip-audit` (for `python_engine/requirements.txt`), and final lockfile `bun audit` have not been run in this audit.
- **Code Signing & Winget (`UNKNOWN`):** Windows Authenticode certificate status for SmartScreen (separate from Tauri minisign updater signing) and `winget-pkgs` PR status cannot be verified offline.

---

## Verification Summary (Stage 1 Read-Only Audit)

- Confirmed `c:\Users\yashb\Desktop\open-agents\ATELIEROS_PRODUCTION_PACKAGING_AUDIT.md` created as the sole output of Stage 1.
- Confirmed zero modifications to existing repository source, config, or assets (`git status` only shows previously untracked files + this report).
- Confirmed all 12 sections present, `CONFIRMED`/`LIKELY`/`UNKNOWN` tags applied consistently, and zero secrets/credentials/env contents exposed.
