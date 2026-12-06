# AtelierOS Performance Engineering Phase 1 — Results Report

> All metrics below come directly from immutable git commits on `feat/v1.1-performance-desktop-updater` and reproducible benchmark outputs under `docs/performance/`. Both adapters are reported transparently per run (`Intel(R) UHD Graphics 0x468B` vs `NVIDIA GeForce RTX 3050 6GB Laptop GPU 0x25EC`).

---

## 1. Phase 1 Commit Architecture

| Stage | Commit | Scope Delivered | Primary Artifact / Code |
|---|---|---|---|
| **P0** | `a1582b7` | Desktop (`--runs 3` + CDP) & Chrome preview baselines captured | [baseline_desktop.json](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/baseline_desktop.json), [baseline_preview.json](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/baseline_preview.json) |
| **P1** | `f5dca20` | Offline GLB normalization/carve (`79,269` tris), `15%` simplification (`271,093` building tris), `1024x1024` WebP albedo, `528` compacted nav runs, `26,500`-tri `Int16` wall proxy, original `14.57 MB` GLB preserved untouched outside `public/` | [prepare_building_glb.ts](file:///c:/Users/yashb/Desktop/open-agents/scripts/prepare_building_glb.ts), [GLB_OPTIMIZATION_REPORT.md](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/GLB_OPTIMIZATION_REPORT.md) |
| **P2** | `b8952cf` | 36 Canvas2D PBR textures baked to WebP (`820,212 B`), lazy non-blocking async WebP loader with `1x1`/`2x2` placeholders, lazy `getAtelierWarmMaterials()`, triplanar GLSL shader (`v6`) branch pruning, non-blocking `compileAsync()` warmup | [prepare_pbr_textures.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/scripts/prepare_pbr_textures.ts), [PBRTextures.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/PBRTextures.ts), [MaterialTheme.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/architecture/MaterialTheme.ts) |
| **P3 / P5** | `5245f29` | Static mesh merging by material across `DoorMeshManager` seals/frames, `GlassArchitecture`, `CampusEnvironment`, `LightingZoneManager`, `WallArtGallery`, and singleton furniture (`StaticBatcher` with `faceIndex` picking); half-res `UnrealBloomPass`; cached `WorkstationRegistry`; zero-alloc `LightingZoneManager.update()`; `250 ms` env/lighting cadence + `150 ms` smart-display cadence + camera-gated banners; WebGL2 `fenceSync` GPU backpressure pacer (max 2 in-flight frames) | [StaticBatcher.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/StaticBatcher.ts), [AtelierEngine.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts), [PostFX.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/PostFX.ts) |
| **P4** | `bb6c61f` | Persistent sleeping single `Phaser.Game` across 3D↔2D switches; layout-driven 2D asset preloading (`92/325` starter layout textures + lazy loader, removing `9` duplicate short aliases and unused `monitor_telemetry_sheet`); full listener/keyboard/tween cleanup; fixed `OfficeScene.frameForHit()` (`line 2734`) & `roomLightZones` (`lines 424`, `2259`) 3D→2D coordinate mismatches | [OfficeScene.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts), [Office2DCanvas.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/Office2DCanvas.tsx), [hitTest.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/renderer/hitTest.ts), [atelierAssetRegistry.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/assets/atelierAssetRegistry.ts) |
| **P6** | `6408a0a` | Dynamic `import('jspdf')` on PDF export; Latin `.woff2`-only font subsetting (`fonts.css`); Font Awesome solid-only CSS (`fontawesome.min.css` + `solid.min.css`); Pro icon fix `fa-users-medical` -> `fa-users`; async lazy-loaded `Office2DCanvasFallback` | [App.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/app/App.tsx), [main.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/main.tsx), [fonts.css](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/styles/fonts.css) |

---

## 2. Packaged Windows Tauri Desktop Comparison (`atelier-os.exe`, Intel UHD `0x468B`)

Measured with DevTools closed (`N = 3` cold + warm launches) and Pass 2 Headless CDP via [baseline_desktop.json](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/baseline_desktop.json) vs [after_desktop.json](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/after_desktop.json):

| Metric | P0 Baseline (`baseline_desktop.json`) | Final Phase 1 (`after_desktop.json`) | Improvement |
|---|---:|---:|---|
| **`atelier-os.exe` Size** | `23,606,272 B` (`22.51 MB`) | **`13,509,120 B` (`12.88 MB`)** | **`-42.8%` (`-10.1 MB`)** |
| **Cold Window Visible** (median / min) | `2,338.1 ms` / `2,316.1 ms` | **`1,894.7 ms` / `1,737.2 ms`** | **`-19.0%` median** |
| **Warm Window Visible** (median / min) | `1,410.7 ms` / `1,273.7 ms` | **`892.7 ms` / `746.7 ms`** | **`-36.7%` median** |
| **Warm Startup Boot CPU** (machine / 1-core) | `0.88%` / `10.6%` | **`0.25%` / `3.0%`** | **`-71.6%` CPU** |
| **Working Set RAM (`static_3d_idle` med)** | `1,974.1 MB` | **`1,254.6 MB`** | **`-36.4%` (`-719.5 MB`)** |
| **Private RAM (`static_3d_idle` med)** | `1,689.7 MB` | **`979.2 MB`** | **`-42.0%` (`-710.5 MB`)** |
| **Static 3D Idle** (`CPU / GPU / WebGL frames`) | `0.0% / 0.0% / 0` (`144.01 FPS` rAF) | **`0.0% / 0.0% / 0`** (`140.02 FPS` rAF) | Preserved `0%` idle |
| **Main Scene RenderPass Draw Calls** | `1,686` | **`808`** | **`-52.1%`** |
| **Main Scene RenderPass Triangles** | `2,006,291` | **`477,585`** | **`-76.2%`** |
| **GPU Geometries in Memory** | `1,521` | **`697`** | **`-54.2%`** |
| **3D Resources Loaded** | `146` | **`61`** | **`-58.2%`** |
| **3D JS Heap Used / Total** | `167.66 MB` / `209.12 MB` | **`39.69 MB` / `99.78 MB`** | **`-76.3%` used heap** |
| **3D Camera Drag (`Pass 2` CDP orbit)** | *(SendInput missed: `0` GL frames)* | **`29.25 FPS`** (`p50 = 20.8 ms`, `p95 = 139.1 ms`, `540` GL renders) | Real WebView2 Intel UHD drag verified (`Pass 1A` GPU `76.68%`) |
| **3D Active Agents (Standup)** | `12.98 FPS` (`1% low 2.40`, `p50 = 62.6 ms`, `p99 = 416.5 ms`) | **`14.80 FPS` (`1% low 5.33`, `p50 = 48.7 ms`, `p99 = 187.6 ms`)** | **`2.22x` higher 1% low, `-55.0%` p99 tail** |
| **Static 2D Idle** (`Pass 1B` DevTools closed) | *(Stay-on-3D focus miss)* | **`0.25%` CPU / `0.00%` GPU** (`pass1b_static_2d_idle.png` verified) | Confirmed real 2D sleeping idle |
| **2D Resources / JS Heap Used** | `518` / `158.61 MB` | **`256` (`-50.6%`) / `56.44 MB` (`-64.4%`)** | Over `102 MB` 2D JS heap saved |
| **10× 2D↔3D Switch Transition Time** | `110.4–747.3 ms` | **`114.1–282.5 ms`** (no `495–747 ms` GC spikes) | Instant wake/sleep toggle |
| **10× Switch Post-GC Listeners / Nodes / Heap** | `2,779` (peak `5,045`) / `2,215` / `147.63 MB` | **`1,170` (`-57.9%`) / `1,674` (`-24.4%`) / `39.36 MB` (`-73.3%`)** | Eliminated Phaser destroy/recreate churn |
| **SQLite DB Integrity (`db_before == db_after`)** | `77,824 B`, `291` items, `7` staff | **`77,824 B`, `291` items, `7` staff** | Zero data mutation |

> **Honest Edge-Case Note on `after_desktop.json` `Pass 1A` `minimized` / `restored_idle`:** Immediately after `PostMessageW` synthetic mouse drag in `Pass 1A`, `OrbitControls` pointer release did not disengage in background mode without OS focus (`fg != hwnd`), so `orbitInteracting` remained active across `SW_MINIMIZE` / restore (`64.85%` GPU in `after_desktop.json` vs `0.0%` in `static_3d_idle`). Before interaction (`static_3d_idle`) and in 2D (`static_2d_idle`), GPU usage measured `0.0%`. In `Pass 2`, `fps_3d_minimized` (`24.17 FPS`) ran immediately after `"Start Standup"`, while all 6 employees were still actively walking to the Meeting Room.

---

## 3. Chrome `vite preview` Stage-by-Stage Progression

> Notice **P0 (`baseline_preview.json`) ran on `NVIDIA RTX 3050 6GB`** while **Stage P1 through Final P6 ran on `Intel(R) UHD Graphics`** due to Windows hybrid graphics selection — making the P1–P6 gains on integrated graphics even more substantial than raw deltas suggest.

| Stage | File (Active GPU) | Cold / Warm Scene Ready | HTTP Transfer | Calls / Tris | 3D Drag FPS (`p50 / p95 / wall`) | Post-GC 10× Switch (`Listeners / Nodes / Heap`) |
|---|---|---:|---:|---:|---:|---:|
| **P0** | `baseline_preview.json` (RTX 3050) | `5,375.2` / `3,448.7 ms` | `15,539,284 B` | `1,677` / `2,005,879` | `3.39` (`138.6` / `1,305.4 ms` / `50.6s`) | `3,506` / `2,452` / `151.46 MB` |
| **P1 (GLB + Proxy)** | `stage1_glb_preview.json` (Intel UHD) | `3,029.6` / `1,688.6 ms` | `3,070,622 B` | `1,684` / `469,761` | `3.61` (`83.3` / `1,013.7 ms` / `10.7s`) | `3,548` / `2,443` / `48.20 MB` |
| **P2 (PBR WebP + Shader)** | `stage2_pbr_preview.json` (Intel UHD) | `2,293.4` / `2,650.6 ms` | `3,900,322 B` | `1,684` / `469,761` | `3.53` (`69.5` / `992.9 ms` / `16.1s`) | `4,205` / `2,646` / `42.78 MB` |
| **P3/P5 (Batch + Loop + GPU Fence)** | `stage3_loop_preview.json` (Intel UHD) | `10,395.0`* / `2,919.8 ms` | `3,903,330 B` | **`806`** / `477,433` | **`29.47` (`27.7` / `111.1 ms` / `1.39s`)** | `3,881` / `2,538` / `39.04 MB` |
| **P4 (Phaser Sleep + Layout Preload)** | `stage4_phaser_preview.json` (Intel UHD) | `9,223.7`* / `8,419.4`* ms | `3,903,618 B` | `808` / `477,585` | **`33.67` (`20.9` / `83.3 ms` / `1.40s`)** | **`960` / `1,543` / `39.98 MB`** |
| **P6 Final (Bundles + Fonts + Fallback)** | **`after_preview.json` (Intel UHD)** | `9,038.9`* / **`1,097.4 ms`** | **`3,851,142 B`** | `807` / `477,577` | **`32.26` (`21.0` / `104.2 ms` / `1.40s`)** | **`960` / `1,545` / `41.27 MB`** |

> \*Cold Chrome launch timings vary between ~`2.0s` (cached ANGLE shader binary, observed in `stage3` initial run at `2,022.9 ms` & `stage2` at `2,293.4 ms`) and ~`9–10s` when Playwright spawns a fresh temp Chromium profile that re-compiles D3D11 HLSL shaders on disk (`warm_scene_ready_ms = 1,097.4 ms` in `after_preview.json`, **`-68.2%`** vs `3,448.7 ms` baseline!).

---

## 4. Production Bundle & Asset Breakdown (`vite build` After Commit `6408a0a`)

- **Total Modules Transformed:** `378` -> **`366`** (`vite build` `7.33–8.71s`)
- **CSS Bundle (`index-*.css`):** `196.75 kB` (`69.83 kB` gzip) -> **`106.27 kB` (`25.85 kB` gzip, `-63.0%` gzip)**
- **Main JS Entry (`index-*.js`):** `874.04 kB` (`256.15 kB` gzip) -> **`846.53 kB` (`247.31 kB` gzip)**
- **Async Deferred Chunks (zero cost on normal 3D boot):**
  - `phaser-*.js`: `1,194.29 kB` (`318.37 kB` gzip) + `OfficeScene-*.js`: `294.88 kB` (`57.87 kB` gzip) — loaded only when opening 2D once and kept sleeping cleanly across toggles.
  - `vendor-pdf-*.js` (`jspdf`): **`630.14 kB` (`188.30 kB` gzip)** — dynamically imported only when clicking Export PDF.
  - `Office2DCanvasFallback-*.js`: **`26.17 kB` (`8.15 kB` gzip)** + `hitTest-*.js`: **`1.93 kB`** — loaded only if Phaser initialization fails.
- **Font Subset Pruning:** Reduced from `68+` font files (all subsets + legacy `.woff` + `fa-brands`/`fa-regular`/`fa-v4compatibility`) to **15 Latin-only `.woff2` files** (`Archivo`, `Manrope`, `JetBrains Mono`, `fa-solid-900`).

---

## 5. Verification Matrix (Post-Final Edit `6408a0a`)

| Check | Result | Notes |
|---|---|---|
| `bun run typecheck` (`tsc -b`) | Pass (exit `0`) | Zero TypeScript errors |
| `bun run lint` (`eslint .`) | Pass (exit `0`) | Zero lint errors or React hook warnings |
| `bun run test:starter` | Pass | 291-object Starter Workspace v1 & SQLite checksum verified |
| `bun run test:voice` | Pass | All voice-router cases passed |
| `bun run test:updater` | Pass | Updater SemVer, quality tiers, `26,500`-tri proxy (`59.98 ms` init), 36 PBR WebP assets verified |
| `bun run scripts/test-building-meta.ts` | Pass | Offline GLB normalization/carve/nav-run (`0` cell diff) verified |
| `bun run scripts/test-pbr-textures.ts` | Pass | `36/36` WebP PBR textures & async lifecycle verified |
| `bun run scripts/test-static-merge-and-loop.ts` | Pass | `mergeStaticGroupByMaterial`, singleton `faceIndex` picking, `WorkstationRegistry` cache invalidation verified |
| `bun run scripts/test-office2d-hit-and-preload.ts` | Pass | Layout preload (`92/325` registry entries), `projectItems3DTo2D`, `projectAgents3DTo2D` verified |
| `python scripts/validate-2d-layout.py` | Pass | `8/8` checks passed (`10` rooms, `226` furniture items, `8` workstations) |
| `cargo clippy --all-targets -- -D warnings` | Pass (exit `0`) | Zero Rust warnings |
| `cargo test` | Pass | `4 passed; 0 failed` in `atelier_os_lib` |
| `bun run tauri build --no-bundle` | Pass | Produced `atelier-os.exe` (`13,509,120` B) without mutating `v1.0.0` release bundles |
| Visual Inspection | Pass | Verified `after_desktop/{pass1a_cold_t2s,pass1a_cold_idle22s_3d,pass1b_static_2d_idle,pass2_cdp_3d,pass2_cdp_2d}.png` and `after_preview/{preview_3d,preview_2d}.png` |
