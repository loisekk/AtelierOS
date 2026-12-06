# AtelierOS Phase 1 Performance Baseline (`P0` — Pre-Optimization `0fa529e` / `a1582b7`)

> Captures the dual-environment **P0 baseline** immediately prior to Phase 1 asset/rendering engineering, measured with [benchmark_desktop.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/benchmark_desktop.py) (packaged Windows Tauri `atelier-os.exe`, DevTools closed + Pass 2 CDP) and [benchmark_preview.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/benchmark_preview.py) (Playwright Chromium against production `vite preview`).

---

## 1. Test Machine & GPU Hardware Separation

| Component | Measured Value |
|---|---|
| **OS / CPU / RAM** | Windows 11 Home Single Language (`26H2`) · 12th Gen Intel Core i5-12450HX (`12` threads @ `4.50 GHz`) · `15.71 GiB` RAM · `1920x1080` |
| **DXGI Adapters** | `Intel(R) UHD Graphics` (`0x8086:0x468b`, `128 MB` dedicated, `is_software: false`), `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`0x10de:0x25ec`, `6,002 MB` VRAM, `is_software: false`), `Microsoft Basic Render Driver` (`is_software: true`) |
| **Packaged WebView2 (`baseline_desktop.json`)** | Active GPU: **`Intel(R) UHD Graphics (0x0000468B)`** via ANGLE D3D11 (`isSoftwareRenderer = false`) — Windows Hybrid Graphics routes `msedgewebview2.exe` to integrated graphics by default. |
| **Chrome `vite preview` (`baseline_preview.json`)** | Active GPU: **`NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC)`** via ANGLE D3D11 (`isSoftwareRenderer = false`) when `chrome.exe` matches high-performance preference, switching to `Intel(R) UHD Graphics` on subsequent runs depending on OS policy. |
| **Database Guard** | User SQLite DB (`%APPDATA%\com.atelieros.desktop\atelieros.db`, `77,824` bytes) verified read-only before & after: `default` workspace (`atelier-starter-v1`), `291` items, `7` staff. |

---

## 2. Historical `v1.0.0` vs Pre-Phase-1 `v1.1` (`0fa529e`) Desktop Delta

Prior to Phase 1, the pre-Phase-1 desktop work (`0fa529e`) had already introduced demand-driven 3D/2D idle sleeping (`58.92% -> 0.00%` idle GPU), cut draw calls (`3,950 -> 1,686`), and added frameless show-on-ready startup. However, the **core startup, asset, shader, draw-call, interactive drag, and 2D switching bottlenecks** remained unaddressed at commit `a1582b7`:

| Metric (`atelier-os.exe` on Intel UHD `0x468B`) | Historical `v1.0.0` | Phase 1 `P0` Baseline (`a1582b7`) | Remaining Bottleneck at P0 |
|---|---:|---:|---|
| **Exe Binary Size** | `21,964,288 B` | `23,606,272 B` (`22.51 MB`) | Bundled `14.57 MB` GLB + full fonts/FA + synchronous JS libs |
| **Cold Startup Window Visible** (`med / worst`) | `87.3 ms` *(pre-paint flash)* | `2,338.1 ms` / `2,420.4 ms` | `loadBuildingGLB` + 1.88M-tri carve + 36 sync PBR canvas textures |
| **Warm Startup Window Visible** (`med / worst`) | `158.0 ms` *(pre-paint flash)* | `1,410.7 ms` / `1,414.2 ms` | Runtime geometry carving + sync texture generation repeat on every launch |
| **Working Set / Private RAM (`static_3d_idle`)** | `2,240.8 / 2,008.1 MB` | `1,974.1 / 1,689.7 MB` | `4096x4096` GLB JPEG + 1.88M-tri CPU buffers + duplicated 2D sprites |
| **Static 3D Idle GPU / CPU / WebGL Frames** | `58.92%` GPU / `4.28%` CPU | `0.00%` GPU / `0.00%` CPU / `0` frames | Idle sleeping working, but first active frame stalls |
| **Main Scene RenderPass (`calls / tris`)** | `3,950 / 2,035,703` | **`1,686 / 2,006,291`** | Still >`2.0M` tris & `1,686` unmerged static architectural/campus draw calls |
| **Geometries / Textures / Shaders** | `3,882 / 129 / 78` | `1,521 / 127 / 80` | `80` shader programs compiled eagerly; `DoorMeshManager`/`Campus`/`Glass` unmerged |
| **3D JS Heap Used / ArrayBuffers** | `145.91 MB` | `167.66 MB` (`6,311` ArrayBuffers) | Full-res geometry + canvas textures + JS allocations |
| **Active Agent Walk 3D FPS** (`Pass 2`) | — | **`12.98 FPS`** (`1% low 2.40 FPS`, `p95 = 118.1 ms`, `p99 = 416.5 ms`) | Coupled per-frame lighting/displays + full-res bloom + 1,686 draw calls |
| **2D Mode Loaded `Resources` / `JSEventListeners`** | `518 / 2,999` | `518 / 1,834` | `359+` 2D PNGs loaded unconditionally (`~176` unused/duplicate/fallback) |
| **10× 2D↔3D Switch Stress (Post-GC)** | — | **`2,215` nodes, `2,779` listeners** (peak `5,045`), `147.63 MB` heap | Unmounting & destroying `Phaser.Game` on every toggle churned listeners & WebGL contexts |

---

## 3. Chrome `vite preview` P0 Baseline (`baseline_preview.json`, RTX 3050 Active)

| Metric | P0 Value (`baseline_preview.json`) | Root Cause Identified |
|---|---|---|
| **GPU Renderer** | `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`0x25EC`) | Discrete GPU active on Chrome |
| **Cold `isSceneReady()`** | **`5,375.2 ms`** | `14.57 MB` GLB download/decode + runtime 1.88M-tri carve + 36 sync 512² PBR canvases |
| **Warm `isSceneReady()`** | **`3,448.7 ms`** | CPU carving + PBR canvas loops still repeat on warm reload |
| **HTTP Transfer / Resources** | **`15,539,284 B`** / `17` resources | Unsimplified `14.57 MB` GLB dominates initial network payload |
| **Main Pass (`calls / tris / geoms`)** | **`1,677` / `2,005,879` / `1,521`** | Unbatched doors (`465`), glass (`284`), campus (`277`), lighting (`118`), singleton furniture |
| **3D Camera Drag (6 steps, 144Hz monitor)** | **`3.39 FPS`** (`1% low 0.77 FPS`, `p50 = 138.6 ms`, **`p95 = 1,305.4 ms`**), **`50,601.5 ms`** dispatch wall, `2,205` WebGL renders | Unpaced 144Hz `requestAnimationFrame` flooded ANGLE/D3D11 command queue with `postfx.render()` + per-frame `LightingZoneManager`/`updateSmartDisplays` |
| **3D Active Agents (Standup)** | `44.13 FPS` (`p50 = 20.9 ms`, `p95 = 27.9 ms`, `p99 = 76.4 ms`) | Even on RTX 3050, drops well below 60 FPS under `1,677` draw calls + 2M tris |
| **10× 2D↔3D Switch Stress** | `1,023–1,331 ms`/switch; peak **`7,055`** listeners; post-GC **`3,506`** listeners, `2,452` nodes, **`151.46 MB`** heap | `Office2DCanvas` destroyed/recreated `Phaser.Game` + reloaded all 2D PNGs every switch |

---

## 4. Architectural Bottlenecks Diagnosed in P0

1. **Runtime GLB Processing (`BuildingLoader.ts` / `BuildingDoorCarver.ts`):** Every boot downloaded `14,567,240` bytes (`4096x4096` JPEG embedded), traversed `1,027,241` vertices twice, cast 7 full-mesh raycasts, clipped `79,269` doorway triangles out of `1,878,665` triangles at runtime, and built `UnifiedNavGrid` + `WallSurfaceIndex` over the high-poly mesh.
2. **Synchronous PBR Generation (`PBRTextures.ts` / `MaterialTheme.ts`):** `createMaterialRegistry()` generated 36 `512x512` procedural Canvas2D textures (`map`, `normal`, `roughness` × 12) synchronously on initial access, while the triplanar GLSL shader (`v5`) performed wasted texture fetches on non-sandstone/floor materials.
3. **Unbatched Draw Calls & GPU Queue Flood (`AtelierEngine.ts` / `PostFX.ts` / `LightingZoneManager.ts` / `StaticBatcher.ts`):** Static doors/seals (`465`), glass/signage (`284`), campus props (`277`), lighting fixtures (`118`), wall art (`27`), and singleton furniture (`entries.length === 1`) produced `~1,680` draw calls; `UnrealBloomPass` ran at full native resolution; `animate()` ran environment/lighting evaluation and `updateSmartDisplays()` (`~5.4 ms`) every frame; and 144Hz rAF lacked non-blocking WebGL2 fence backpressure, saturating D3D11 on interactive drags.
4. **Phaser Lifecycle & 2D Asset Over-Preloading (`App.tsx` / `Office2DCanvas.tsx` / `OfficeScene.ts`):** Switching to 3D unmounted `<Office2DCanvas>` and called `game.destroy(true)`, forcing full asset preload (`325` registry sprites + `9` short aliases + unused `monitor_telemetry_sheet`) on every switch back to 2D while retaining DOM/event-listener churn. In addition, `OfficeScene.frameForHit()` (`line 2734`) and `roomLightZones` (`lines 424`, `2259`) compared 2D pointer/world coordinates against unprojected 3D coordinates.
5. **Eager Bundle Bloat (`App.tsx` / `main.tsx` / `Office2DCanvas.tsx`):** `jspdf` (`630 kB`), `Office2DCanvasFallback` (`26 kB`), non-Latin/legacy `.woff` `@fontsource` files, and full Font Awesome (`all.min.css` incl. `fa-brands` & `fa-regular`, plus broken Pro icon `fa-users-medical`) were pulled eagerly into startup bundles.
