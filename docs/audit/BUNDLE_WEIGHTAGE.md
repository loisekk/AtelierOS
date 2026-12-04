# AtelierOS — Bundle & Artifact Weightage Report (Phase 0)

> **Important Scope Separation:** This report measures **static bundle & packaged disk weightage** (`client/atelier-planner/dist/` + `src-tauri/target/release/`). Runtime CPU, GPU, DOM nodes, heap, and event listener consumption are measured separately in [PERFORMANCE_WEIGHTAGE.md](file:///c:/Users/yashb/Desktop/open-agents/docs/audit/PERFORMANCE_WEIGHTAGE.md).

---

## 1. Frontend Build Composition (`client/atelier-planner/dist/`)

**Total Compiled Payload:** `691` files · `25,236,687` bytes (`24.07 MB` / `24,645.2 KB`).

| Payload Component | Files | Exact Bytes | Human Size | Share of `dist/` | Gzip Bytes | Runtime Load Timing & Assessment |
|---|---:|---:|---:|---:|---:|---|
| **`models/agent-build-v1.glb`** | `1` | `14,567,240` | `13.89 MB` | **57.72%** | N/A (binary Meshopt) | Eager fetch on 3D boot (`4096×4096` JPEG + `1.88M` tris) |
| **`pixel-world` (Dead Legacy/Extracted)** | `203` | `4,479,409` | `4.27 MB` | **17.75%** | N/A (PNG/GIF/JSON) | **NEVER FETCHED:** `architecture/` (`3.09 MB`), `rooms/` (`970 KB`), `tilesets/` (`156 KB`), `furniture/extracted/` (`59 KB`), `characters/*/{front..}.png`, `manifests/`, `ceo_brain_pulse.gif` |
| **`assets/*.js` (7 JS chunks)** | `7` | `3,873,203` | `3.69 MB` | **15.35%** | `1,055,743` (`1.01 MB`) | Split across main boot (`2.33 MB` raw) and 2D Phaser async (`1.49 MB` raw) |
| **Webfonts (`@fontsource` + Font Awesome)** | `117` | `1,466,172` | `1.40 MB` | **5.81%** | N/A | Over-bundled: `.woff` + `.woff2` + Cyrillic/Greek/Vietnamese/Latin-ext + all FA styles (`fa-brands-400`, `fa-regular-400`) |
| **`pixel-world` (Active / Preloaded PNGs)** | `359` | `469,237` | `458.2 KB` | **1.86%** | N/A (PNG) | Includes `183` active rendered 2D sprites (`350.2 KB`), `168` preloaded-unrendered furniture PNGs (`74.5 KB`: `167` unplaced + `1` skipped `floor_art`), and `8` fallback/unplayed (`33.6 KB`) |
| **CSS Bundle (`assets/index-*.css`)** | `1` | `196,757` | `192.1 KB` | **0.78%** | `69,832` (`68.2 KB`) | Tailwind + Font Awesome CSS + Fontsource `@font-face` declarations |
| **`data/atelieros-2d-layout.json`** | `1` | `181,525` | `177.3 KB` | **0.72%** | `13,608` (`13.3 KB`) | Fetched when 2D Phaser scene boots |
| **`index.html` + `favicon.svg`** | `2` | `3,144` | `3.1 KB` | **0.01%** | `~1.8 KB` | Shell HTML + favicon |
| **Total `dist/`** | **691** | **25,236,687** | **24.07 MB** | **100.00%** | — | **17.75%+ of `dist/` is strictly dead files; ~781 KB JS is eager PDF bloat** |

---

## 2. JavaScript & CSS Chunk Breakdown (`dist/assets/*.{js,css}`)

### Main Eager Boot Chunks vs Async On-Demand Chunks

| Chunk File | Raw Bytes | Raw KB | Gzip KB | Load Strategy | Primary Contents & Attribution |
|---|---:|---:|---:|---|---|
| **`phaser-*.js`** | `1,194,299` | `1,166.3 KB` | `310.9 KB` | **Lazy Async** (only on 2D switch) | Phaser `3.90.0` (`Office2DCanvas.tsx` `import('phaser')`) |
| **`index-*.js`** | `867,546` | `847.2 KB` | `248.4 KB` | **Eager Main Entry** | React 19, `App.tsx`, `AtelierEngine.ts`, all 3D modules, `RoomFurnisher` (`10` room builders), `ArchitecturalDiagnostics` (`944` lines), `Office2DRenderer` Canvas fallback |
| **`three-*.js`** | `736,005` | `718.8 KB` | `183.9 KB` | **Eager Main Entry** | Three.js `0.185.1` (`GLTFLoader`, `MeshoptDecoder`, `PostFX`, `OrbitControls`, `PointerLockControls`) |
| **`vendor-pdf-*.js`** | `630,115` | `615.3 KB` | `183.7 KB` | **Eager Main Entry** (via static `App.tsx:2` import!) | **`jsPDF` `4.2.1`** — statically imported by `App.tsx` so Vite modulepreloads/loads it on every boot! |
| **`OfficeScene-*.js`** | `293,149` | `286.3 KB` | `55.9 KB` | **Lazy Async** (only on 2D switch) | `OfficeScene.ts`, `atelierAssetData.ts` (`6,763` lines / `194 KB` source), `planGeometry.ts`, `floorTileLibrary.ts`, `architecturalComponents.ts` |
| **`index.es-*.js`** | `151,310` | `147.8 KB` | `47.7 KB` | **Eager/Sub-chunk of `jsPDF`** | `canvg` / SVG-to-Canvas helper pulled in by `jsPDF` |
| **`rolldown-runtime-*.js`** | `779` | `0.8 KB` | `0.4 KB` | Eager | Vite/Rolldown ESM runtime helper |
| **`index-*.css`** | `196,757` | `192.1 KB` | `68.2 KB` | **Eager Main Entry** | `index.css` + `pixel-theme.css` + Tailwind + FA 7 all-styles CSS + Fontsource CSS |

---

## 3. Native Desktop Executable & Installer Weightage (`src-tauri/target/release/`)

| Built Artifact | Exact Bytes | Human Size | Notes |
|---|---:|---:|---|
| **`atelier-os.exe`** (LTO + `opt-level="s"` stripped Rust + embedded `dist/` + `icons/`) | `23,606,272` | `22.51 MB` | Current `1.1.0` build on disk (compared to `21,952,512` B `v1.0.0` reported in `V1_PRODUCTION_RELEASE_REPORT.md` — `v1.1` added updater UI/crates + `StaticBatcher`) |
| **`bundle/nsis/AtelierOS_1.1.0_x64-setup.exe`** | `21,753,645` | `20.75 MB` | Compressed NSIS per-user installer (`v1.0.0` was `21,012,713` B / `20.04 MB`) |
| **`bundle/msi/AtelierOS_1.1.0_x64_en-US.msi`** | `22,536,192` | `21.49 MB` | WiX MSI installer (`v1.0.0` was `21,626,880` B / `20.62 MB`) |
| **Updater `.sig` payloads (`.nsis.sig`, `.msi.sig`)** | `440` | `440 B` each | Local Minisign signature files in `target/release/bundle/`; live public GitHub manifest + CI signing secret not yet verified |

---

## 4. Highest-Leverage Safe Bundle Reductions Identified (Evidence-Backed)

1. **Purge `public/assets/pixel-world/` Dead Directories (`architecture/`, `rooms/`, `tilesets/`, `furniture/extracted/`, `characters/*/{front..}.png`, `manifests/`, `ceo_brain_pulse.gif`):** `-4,479,409` B (`-4.27 MB`, **-17.75% of `dist/`**). **Important Script Guard:** relocate/refactor `scripts/build_p2_layout.py:829` & `scripts/build_p2_assets.py:89` (which currently open `furniture/extracted/`) as well as `scripts/build_phase2_complete.py` & `scripts/build_reference_reconstruction.py` (`tilesets/`, `rooms/`) BEFORE removing any `public/assets/pixel-world/` folder!
2. **Switch `import { jsPDF } from 'jspdf'` (`App.tsx:2`) to dynamic `await import('jspdf')` inside `handleExportPDF`:** Removes `781.4 KB` (`231.4 KB` gzip) from initial boot parse/execution while preserving PDF export 100%.
3. **Restrict `@fontsource/*` to `latin` `.woff2` CSS & remove legacy `.woff` + `cyrillic`/`greek`/`vietnamese`/`latin-ext` (or Font Awesome unused `brands`/`regular`):** Saves ~`950 KB–1.1 MB` of webfont assets and shrinks CSS font rules.
4. **Evaluate Decimating / Splitting `agent-build-v1.glb` (`14.57 MB`, `1.88M` tris):** Even modest offline Blender/glTF decimation/retopology + baking carved doorways offline would dramatically shrink both the `13.89 MB` binary payload and runtime CPU/GPU startup parsing.
5. **Lazy-Load or Strip Console-Only Diagnostics & Fallback Legacy Renderers:** Moving `ArchitecturalDiagnostics.ts` (`944` lines), `RoomScanner` debug mesh, `RoomFurnisher` (`10` preset builders), and `Office2DRenderer` fallback behind dynamic `import()` shrinks the main synchronous `index-*.js` chunk without losing functionality.
