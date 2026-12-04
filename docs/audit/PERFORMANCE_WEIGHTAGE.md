# AtelierOS — Live Performance Weightage & Recording Investigation Report (Phase 0)

> **Important Scope Separation:** Measurements are strictly separated across (1) Dev Browser `http://localhost:5173/` (`bun run dev`, React `StrictMode` active), (2) Production Browser `vite preview` (`dist/`, no `StrictMode`), and (3) Packaged Windows Tauri `atelier-os.exe` (`v1.1.0` build on disk, DevTools closed + headless WebView2 CDP). Software WebGL (`SwiftShader`) vs Hardware GPU (`NVIDIA RTX 3050` / `Intel UHD`) are also reported separately.

---

## 1. Executive Comparison Across Runtime Environments

| Metric / Probe | Dev Chrome/Edge (`localhost:5173`, RTX 3050 GPU) | Prod `vite preview` (`dist/`, RTX 3050 GPU) | Packaged Tauri `atelier-os.exe` (DevTools CLOSED / CDP on Intel UHD) |
|---|---|---|---|
| **Renderer Mode** | Vite ESM Dev + **React `StrictMode`** | Bundled `dist/` (no StrictMode) | WebView2 Production Protocol (`http://tauri.localhost/`) |
| **Window Visible Latency** | Instant browser tab | Instant browser tab | `2,804.8 ms` cold / `1,490.1 ms` warm |
| **3D Scene Ready Latency** | Engine #1: `~7.8s` (disposed!) -> Engine #2: **`21.57s`** (`ready_s=21.6s`) | Single engine: `9.27s` restore -> **`18.79s`** interactive post-shader-compile | Pass 2 `hydration_first_nonempty`: **`9,856.0 ms` (`9.86s`)** |
| **JS Heap (3D Idle)** | **`284.9 MB`** (peaks `318.5 MB` across switches) | **`132.4 MB`** | **`131.95 MiB` (`138.4 MB`)** |
| **JS Heap (2D Phaser)** | `265.6–286.6 MB` | `146.5–158.1 MB` | `147.0 MiB` (`154.2 MB`) |
| **Total OS Process-Tree RAM** | Not isolated (browser shared) | Not isolated (browser shared) | **`1,923.5–2,008.5 MB` (~`1.95 GB`)** (`webview_gpu`: `1.04–1.21 GB`, `webview_renderer`: `458–522 MB`, `main_rust`: `42–46 MB`) |
| **Idle CPU% (3D / 2D / Min)** | Low once settled; double-spikes at boot | Low once settled | **`0.00%`** median machine CPU (`0.0%` GPU 3D engine idle) |
| **WebGL Complexity (`3D`)** | `1,516–1,518` geoms, `127` tex, `47–50` progs | `1,517–1,518` geoms, `127` tex, `47–50` progs | **`1,688` draw calls**, **`2,006,443` tris/frame**, `1,521` geoms, `127` tex, `77` progs, `12` PointLights, `90` InstancedMeshes |
| **DOM Nodes (3D -> Switches)** | `1,241–1,253` -> **`3,602`** (`576` live DOM; `1,422` post-GC) | `1,153` -> `2,219` across 3 switches | `1,171` (3D) -> `1,706` (after 1× 2D switch) |
| **JSEventListeners (3D -> Switches)** | `332–404` -> **`9,332`** in 4 switches -> **`282` post-GC** | `389` -> `2,959` across 3 switches | `481` (3D) -> `1,618` (after 1× 2D switch) |

---

## 2. Packaged Tauri Desktop Benchmarks (`atelier-os.exe`, DevTools Closed, `--runs 1`)

*Run safely via `scripts/benchmark_desktop.py --runs 1` with `db_before == db_after` verified strictly read-only (`291` items, `7` staff, `77,824` B SQLite DB untouched).*

| Scenario (`Pass 1A / 1B`) | CPU Machine Median | CPU Machine Worst | RAM Working Set Median | Private RAM Median | Intel UHD 3D GPU Median | Notes |
|---|---:|---:|---:|---:|---:|---|
| **Cold Startup (10s window)** | `8.27%` (`99.25%` 1-core) | `8.27%` | `1,923.5 MB` | `1,484.0 MB` | `1.81%` | Window visible at `2,804.8 ms`; `webview_gpu` uses `1,037.3 MB` |
| **Warm Startup (10s window)** | `0.88%` (`10.5%` 1-core) | `0.88%` | `2,008.5 MB` | `1,695.7 MB` | `3.81%` | Window visible at `1,490.1 ms` |
| **Static 3D Idle** | `0.00%` | `0.00%` | `1,995.4 MB` | `1,661.6 MB` | `0.00%` | Demand-driven WebGL sleep holds idle CPU/GPU at `0%` |
| **Camera Pan & Zoom (3D)** | `0.00%` | `0.00%` | `1,928.0 MB` | `1,609.6 MB` | `0.00%` | Pass 2 drag jank: `frame_max_ms = 208.4 ms` (`1` frame >33ms) |
| **Minimized** | `0.00%` | `0.00%` | `1,931.7 MB` | `1,611.7 MB` | `0.00%` | Tab-hidden cancels rAF cleanly |
| **Switch 3D -> 2D** | `1.51%` | `1.51%` | `2,004.4 MB` | `1,701.7 MB` | N/A | Async `phaser` + `OfficeScene` parse + `rebake()` + `360+` PNG preloads |
| **Static 2D Idle** | `0.00%` | `0.00%` (`9.1%` peak) | `2,007.5 MB` | `1,668.8 MB` | N/A | Pass 2 `2D` jank: `frame_max_ms = 76.5 ms`; `willReadFrequently` warnings on internal Canvas2D readbacks |
| **Employee Meeting Walk (3D)** | `0.00%` | `10.54%` | `1,961.3 MB` | `1,611.7 MB` | N/A | Animates characters + doors on demand |

> **Key Hardware Finding:** Notice `atelier-os.exe` WebView2 bound to integrated **`Intel(R) UHD Graphics`** (`2.0 GB` system RAM working set), whereas standalone Chrome/Edge used **`NVIDIA GeForce RTX 3050 6GB`**! On single-memory laptops, WebView2's `1.04–1.21 GB` GPU process shares physical RAM directly with OS memory!

---

## 3. Forensic Root-Cause Analysis of the 4 Behaviors in User's 140s `localhost:5173` Chrome Recording

### Anomaly 1: `Preparing 3D Office Workspace...` Still Visible at 10–20 Seconds
- **Root Causes (Directly Observed via V8 CPU Profiler + Console Timestamps on `localhost:5173`):**
  1. **`React.StrictMode` Double-Engine Race + Missing Disposal Check (`src/main.tsx:29`, `AtelierEngine.ts:446`):**
     In dev (`bun run dev` on `localhost:5173`), `<React.StrictMode>` mounts `useAtelier`, constructs **`AtelierEngine` #1**, unmounts/disposes `#1`, and immediately constructs **`AtelierEngine` #2**. However, `loadBuildingGLB('/models/agent-build-v1.glb').then(...)` (`AtelierEngine.ts:446`) has **no `if (this.disposed) return;` guard**!
     - Measured on RTX 3050 at `localhost:5173`: Engine `#1` completed GLB doorway carving (`79,269` tris carved) and workspace restore at **`7.80s`**, while Engine `#2` ran a **second full parse, triangle carve, material shader compile, and 291-object build**, completing at **`21.57s`**!
  2. **Cold Boot V8 CPU Bottlenecks (`10,477` 2ms samples = `20.95s` CPU time on `localhost:5173`):**
     - **`37.8%` (`3,963` samples):** `onFirstUse` inside Three.js — synchronous GLSL->DXBC/SPIR-V shader compilation (`MaterialTheme.ts` custom triplanar shader binding `9` PBR map uniforms + `origMap` across `47–77` shader programs). Even in bundled production (`vite preview`), first-frame shader compile blocked the main thread from `9.27s` to `~18.8s` on cold Playwright launch!
     - **`15.7%` (`1,599` samples):** `PBRTextures.ts` running **synchronously at module import time** (`MaterialTheme.ts:59` `export const AtelierWarmMaterials = createMaterialRegistry()`), generating **`12` material sets × `3` maps = `36` `512×512` procedural Canvas textures** (`PBRTextures.ts:298-431`) before `<App />` even begins loading!
     - **`14.0%` (`1,467` samples):** `WallSurfaceIndex.ts` (`raycastHorizontal` + constructor DDA binning) + `GlassArchitecture.ts` (`shoot` probing wall voids across `1,878,665` GLB triangles).
     - **`~4–5%` (`carveMeshGeometry` + matrix math):** `BuildingDoorCarver.ts` iterating `1,878,665` triangles in JS to slice doorway/stair cutouts.

### Anomaly 2: Full-Screen Pixelation Around ~60 Seconds
- **Root Cause (`PixelTransitionOverlay.tsx` + `App.tsx`):**
  - **Intended UI Transition, NOT a rendering bug:** `PixelTransitionOverlay.tsx` covers `100vw × 100vh` in `28×28`px terracotta/purple/obsidian mosaic squares (`COVER_MS = 230`, `HOLD_MS = 80`, `REVEAL_MS = 250`, plus `910ms` safety cleanup timer) on every `3D <-> 2D` view switch.
  - Captured live at `180ms` post-click (`dev_5173_2d_transition_180ms.png`): visually matches the user's ~60s frame 1:1. *(Caveat: if `OfficeScene` dynamic import / rebake stalls on the main thread during `HOLD`, the full-screen mosaic stays frozen slightly longer until the `TOTAL_MS + 350ms` safety timer expires.)*

### Anomaly 3: `100% CPU`, `458 MB JS Heap`, `2,202 DOM Nodes`, and `17,075 JS Event Listeners` (~120s) + Reconciliation with AGY's `1,618`
- **How `1,618` vs `17,075` Event Listeners & `2,202` DOM Nodes Reconcile (Empirically Reproduced):**
  - **AGY's `1,618` listeners (`tauri_bench_v11.json` confirms `481` in 3D -> `1,618` in 2D):** Measured in `benchmark_desktop.py` **right after a SINGLE 3D -> 2D switch** cleanly after startup (`+1,137` listeners added by one 2D mount + Phaser Loader).
  - **Why switching modes repeatedly in Chrome (`localhost:5173`) drives Blink `Nodes` -> `2,202–3,602` and `JSEventListeners` -> `9,332..17,075`:**
    1. Every switch into `2D` mounts `Office2DCanvas.tsx` fresh (and switching back to `3D` calls `game.destroy(true)` instead of pausing/hiding a cached Phaser instance).
    2. Each `OfficeScene.preload()` allocates **~380+ Phaser Loader `HTMLImageElement`/`XHR` objects** (including `168` unrendered furniture sprites + `9` duplicate aliases + `44` tree sprites + tiles/plaques), registering ~1,000–2,000 internal load/error `EventListener`s and offscreen `Image` DOM objects.
    3. We measured live on `localhost:5173` (`task-479`): across just **4 `2D <-> 3D` toggles**, Blink `Nodes` climbed **`1,241 -> 3,602`** (while live `document.querySelectorAll('*')` stayed `567–576`!) and `JSEventListeners` climbed **`332 -> 593 -> 2,114 -> 4,303 -> 6,138 -> 8,196 -> 9,332`**! Calling `HeapProfiler.collectGarbage` immediately collapsed them back to **`1,421` nodes and `282` listeners** (`9,050` listeners were uncollected detached DOM/Loader closures!). In a 140s dev Chrome session with Performance Monitor / DevTools Console open (retaining logs/objects) and `6–8` interactions, **`17,075` listeners & `2,202` nodes** occur naturally before a major GC sweep!
    4. Additionally, **`add=319, rem=156` (`+163` net `addEventListener` surplus across 3 switches)** reflects cumulative `ScaleManager` / DOM listener registrations & detached Phaser/React event targets retained prior to GC (`Office2DCanvas.tsx:288-296` and `OfficeScene.ts:770-778` *do* explicitly unregister their `visibilitychange`, `resize`, wake pointer, and `keydown` listeners on unmount).
  - **Why Dev Chrome JS Heap reaches `285–458 MB` (vs `132 MB` in `vite preview` / `138 MB` in Tauri):** Dev `localhost:5173` serves unbundled Vite modules (`~125+` ESM files + source maps) + React `StrictMode` double `AtelierEngine` objects (`~1.88M`-tri GLB geometry buffers duplicated during boot until collected), starting at **`285 MB`** vs **`132 MB`** in production `dist/`!

### Anomaly 4: Empty Dark Grid + `Engine Offline` Near End of Recording
- **Two Separate Mechanisms Verified:**
  1. **`Engine Offline` (`App.tsx:1059`):** Displays `{isConnected ? 'Cognitive Engine Online' : 'Engine Offline'}` purely from `useGateway.ts` WebSocket state (`ws://127.0.0.1:8000/ws/cognitive`). It is **always red/`Engine Offline` whenever `python_engine` is not connected**, completely independent of 3D WebGL health.
  2. **Empty Dark Grid (`App.tsx:861` `<div className="blueprint-grid stage-full" />`):** The dark `#141110` 24px/120px CSS grid sits **directly underneath** Three.js's `<canvas>`. Notice:
     - When `WEBGL_lose_context` fires in current `App.tsx:884`, it displays the dark blurred `"3D Graphics Context Paused"` modal (`after_webgl_loss.png`).
     - **Without** that modal (`pre-context-loss` builds, or if Three.js `<canvas>` backbuffer is cleared/unpainted while `AtelierEngine` sleeps with `preserveDrawingBuffer: false` at `AtelierEngine.ts:295`, or during initial boot / StrictMode `#1` vs `#2` SwiftShader failure where `render` stayed at `frame: 2` / canvas failed to draw), the underlying dark `.blueprint-grid` + bottom `Engine Offline` bar appears cleanly across the center viewport!
     - **Secondary Observation:** In headless SwiftShader (`profile_dev_5173.json`), StrictMode Engine `#1` called `onSceneReady()` cleanly while Engine `#2` rendered an empty sky (`calls: 9, triangles: 108`) and stalled at `frame: 2`, demonstrating how fragile the unguarded StrictMode async boot is under GPU pressure.

---

## 4. Measured Code-Level Performance Hotspots Summary

1. **No `disposed` guard on `loadBuildingGLB().then()` (`AtelierEngine.ts:446`):** Causes full double GLB carving + double scene graph under React `StrictMode` (`localhost:5173`).
2. **Synchronous `PBRTextures` synthesis on import (`MaterialTheme.ts:59`, `15.7%` of cold boot CPU):** Synthesizes `12 × 3 = 36` `512×512` procedural Canvas maps (`PBRTextures.ts:298-431`) at module import time (even breaking non-DOM Bun CLI scripts unless stubbed!).
3. **`1,878,665`-tri GLB runtime carving + 2M+ rendered tris/frame + `onFirstUse` shader compile (`37.8%` of cold boot CPU):** Scanning 1.88M triangles in JS + compiling custom triplanar 9-PBR-uniform shader variants stalls main thread for `7–10s` even in production builds.
4. **Phaser 2D uncached mount/destroy cycle + `176` unrendered/fallback PNG preloads + Canvas2D readback warnings:** Recreating `Phaser.Game` and re-fetching ~380 images on every `3D <-> 2D` toggle produces ~1,100–2,000 temporary DOM/Loader listeners per switch and triggers `willReadFrequently` warnings from Phaser's internal Canvas2D pooling (no direct `getImageData` exists in TS `src/`).
5. **Static `jsPDF` import (`App.tsx:2`):** Adds `781.4 KB` of JS parsing at startup.
