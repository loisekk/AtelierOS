# AtelierOS Windows Desktop Performance Baseline (`v1.0.0` Pre-Optimization)

Measured on the clean, unmodified `v1.0.0` Windows Tauri release build (`client/atelier-planner/src-tauri/target/release/atelier-os.exe`, `21,964,288` bytes) via [benchmark_desktop.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/benchmark_desktop.py).

---

## 1. Test Machine & GPU Environment

| Component | Measured Value |
|---|---|
| **OS** | Windows 11 Home Single Language (`10.0.26300` / Build `26H2`) |
| **CPU** | 12th Gen Intel Core i5-12450HX (12 logical threads @ 4.50 GHz) |
| **RAM** | 15.71 GiB |
| **Display** | 1920 × 1080 @ 96 DPI (100% scale) |
| **WebView2 Runtime** | `158.0.4370.45` |
| **DXGI Adapters Present** | `Intel(R) UHD Graphics` (`0x8086:0x468b`, driver `32.0.101.7088`, LUID `0x00000000_0x00010459`), `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`0x10de:0x25ec`, driver `32.0.15.8186`, 6,002 MB VRAM, LUID `0x00000000_0x0001161a`), `Microsoft Basic Render Driver` (`flags: 2`, software) |
| **Active WebGL Renderer** | `ANGLE (Intel, Intel(R) UHD Graphics (0x0000468B) Direct3D11 vs_5_0 ps_5_0, D3D11)` (`Google Inc. (Intel)`) |
| **Software WebGL Fallback?** | **No** (`isSoftwareRenderer = false`; `Microsoft Basic Render Driver` GPU usage = `0.0%` across all runs) |
| **Database Integrity Guard** | `atelieros.db`: `default` workspace (`atelier-starter-v1`), `291` items, `7` staff (`139` computed seats) intact before & after |

**Hardware Acceleration Verdict:** Hardware WebGL via ANGLE Direct3D 11 **is active** — WebView2 is **not** falling back to SwiftShader. However, Windows hybrid graphics schedules `msedgewebview2.exe` on the integrated **Intel(R) UHD Graphics** rather than the discrete RTX 3050, meaning real laptop users hit integrated-GPU shading and draw-call limits unless the scene is lightweight and demand-driven.

---

## 2. Pass 1 Results — Real Process & GPU Counters (**DevTools CLOSED**, `N = 3` runs)

Each Pass 1 run launched `atelier-os.exe` with **zero** browser/debugging flags (`DevTools CLOSED`) and isolated temporary `WEBVIEW2_USER_DATA_FOLDER` caches. CPU% is normalized to total machine logical threads (`100%` = all 12 threads; single-core equivalent also shown). GPU% is measured live per PID via Windows PDH `typeperf "\GPU Engine(*)\Utilization Percentage"` mapped by DXGI adapter LUID.

| Scenario | Window Visible (med / worst) | Machine CPU % (med / worst) | 1-Core Equiv CPU % | Working Set RAM (med / max) | Private RAM (med) | Intel UHD 3D GPU % (med / worst) | Process Count |
|---|---|---|---|---|---|---|---|
| **A. Cold Startup** (`0–12s`, clean cache) | `87.3 ms` / `97.8 ms` | `8.53%` / `9.00%` | `102.35%` | `2,024.2` / `2,037.5 MB` | `1,692.2 MB` | `0.97%` / `1.11%` *(CPU shader compile stalled GPU)* | `7` |
| **B. Warm Startup** (`0–12s`, warm cache) | `158.0 ms` / `165.9 ms` | `7.35%` / `7.45%` | `88.20%` | `2,198.7` / `2,205.4 MB` | `1,860.8 MB` | `17.72%` / `17.98%` | `7` |
| **C1. Cold Post-Boot 3D** (`12–22s`, still compiling shaders) | — | `8.35%` / `8.57%` | `100.15%` | `2,102.6` / `2,119.8 MB` | `1,821.7 MB` | `0.08%` / `0.11%` | `7` |
| **C2. Static 3D Idle** *(steady-state, post-restore)* | — | `4.28%` / `4.50%` | `51.40%` | `2,240.8` / `2,255.3 MB` | `2,008.1 MB` | **`58.92%` / `60.82%`** | `7` |
| **D. 3D Camera Pan & Zoom** | — | `7.95%` / `8.12%` | `95.35%` | `2,207.7` / `2,207.9 MB` | `1,947.8 MB` | `48.61%` / `55.40%` | `7` |
| **E. Switch 3D → 2D** | — | `4.62%` / `7.96%` | `55.50%` | `2,228.5` / `2,247.1 MB` | `2,008.4 MB` | `60.25%` / `80.33%` | `7` |
| **F. Static 2D Idle** | — | `4.42%` / `8.09%` | `53.00%` | `2,232.6` / `2,246.3 MB` | `2,004.5 MB` | **`48.95%` / `69.01%`** | `7` |
| **G. Switch 2D → 3D** | — | `4.42%` / `4.95%` | `53.05%` | `2,269.1` / `2,273.5 MB` | `2,027.8 MB` | `67.70%` / `77.70%` | `7` |
| **H. Employee Standup / Walk (3D)** | — | `4.33%` / `4.50%` | `51.95%` | `2,273.9` / `2,282.6 MB` | `2,025.3 MB` | **`69.03%` / `69.42%`** *(peak `91.96%`)* | `7` |
| **I. Minimized (`SW_MINIMIZE`)** | — | `4.26%` / `4.40%` | `51.15%` | `2,233.0` / `2,247.9 MB` | `1,986.0 MB` | **`59.53%` / `60.68%`** | `7` |

**Per-Process Breakdown (`webview_gpu` vs `webview_renderer` vs Rust host):**
- `atelier-os.exe` (Rust host): `0.00%` median CPU, `51.7–51.8 MB` RAM.
- `msedgewebview2.exe --type=gpu-process`: **`7.74–8.12%` CPU (`~95%` of 1 core)** during cold shader compilation, `1.38–1.77%` steady-state, and **`1,170–1,443 MB` working set RAM**!
- `msedgewebview2.exe --type=renderer`: `2.06–3.27%` CPU steady-state (`~539–580 MB` RAM).

---

## 3. Pass 2 Results — Headless CDP Internals & Scene Cost

Collected via WebView2 `--remote-debugging-port` WebSocket with the DevTools inspector UI **closed**:

| Metric | 3D Mode (`default` workspace) | 2D Mode (`default` workspace) | Minimized |
|---|---|---|---|
| **Active `qualityTier` / DPR** | `'high'` ("Ultra Campus") / `1.0` | `1.0` | `'high'` / `1.0` |
| **Main Scene `RenderPass` Draw Calls** | **`3,950` calls / frame** | — | Keeps rendering! |
| **Main Scene Triangles / Frame** | **`2,035,703` tris / frame** | — | — |
| **Geometries / Textures / Programs** | `3,882` geoms, `129` texs, **`78` shader programs** | — | — |
| **Scene Meshes & Lights** | **`4,048` separate `Mesh`es**, `13` `InstancedMesh`, **`29` `PointLight`s** | — | — |
| **Measured rAF FPS** | **`17.88 FPS`** idle (`p95 = 166.6 ms`, `max = 346.8 ms`) | `52.64 FPS` idle (`max = 201.2 ms`) | **`16.68 FPS`** *(never paused!)* |
| **Active Camera Orbit Drag FPS** | **`12.04 FPS`** (`p50 = 48.7 ms`, `p95 = 270.7 ms`, `max = 333.4 ms`) | — | — |
| **Chromium DOM `Nodes`** | `1,128` | `1,675` | — |
| **Chromium `JSEventListeners`** | `253` | **`2,999`** *(+2,746 spike on 2D init)* | — |
| **Chromium `JSHeapUsedSize`** | `145.91 MB` (`151.26 MB` total) | `166.36 MB` (`228.86 MB` total) | — |
| **Loaded `Resources` Count** | `142` | `518` *(+376 local 2D sprites)* | — |
| **Window & Client Bounds** | `1440 × 900` floating (`is_maximized: false`, `outer: 1456 × 939`) | `1440 × 900` | Minimized |

---

## 4. Root Causes Identified (Empirically Verified)

1. **Continuous Full-Pipeline Rendering Even When Static or Minimized (`58.9%–59.5%` Intel UHD GPU, `16.7–17.9 FPS`):**
   - `AtelierEngine.animate()` submits `EffectComposer` (`RenderPass` + `UnrealBloomPass` + `OutputPass`) + `0.45` transmission pre-pass on every `requestAnimationFrame` tick even with `0` active walking agents, stationary camera, or a minimized window (`fps_3d_minimized = 16.68 FPS`, `59.53%` GPU).
   - Switching to 2D pauses Three.js rendering, but Phaser `OfficeScene` immediately runs `~52.6 FPS` redrawing clear-and-stroke `Graphics` (`fx.clear()`) while `VoiceWave` in `RightPanel.tsx` runs an unconditional 60 FPS gradient canvas `requestAnimationFrame` loop -> keeping Intel UHD at **`48.95%` median (`69.01%` worst)** in idle 2D mode.
2. **Massive Draw-Call, Triangle, Geometry, and Light Multiplication (`3,950` draw calls, `2.04M` tris, `29` `PointLight`s, `78` shaders, `1.44 GB` GPU RAM):**
   - `29` active `THREE.PointLight`s (17 from `pendant` fixtures in `catalog.ts` alone) bloat every PBR fragment shader, causing **78 HLSL shaders** to compile for **~22 seconds** on cold WebView2 startup (`webview_gpu` pinned at `~100%` of 1 core!).
   - `4,048` independent `THREE.Mesh`es and `3,882` geometries (`23` bookshelves × ~35 meshes, `77` plants, `76` path lights, `20` workstations, `18` chairs without shared geometry/material caches or `InstancedMesh`) generate **3,950 draw calls/frame** and over **2.0 million triangles/frame**.
   - Default `QualityTier` is `'high'` ("Ultra Campus") instead of Balanced, forcing full post-processing and transmission passes onto integrated GPUs.
3. **22-Second Cold "Empty Floor + 0 Employees / 0 Seats" Bug (`pass1a_cold_settled_3d.png`, `pass1a_cold_idle22s_3d.png`):**
   - Verified in DevTools-closed screenshots at `t = 2s`, `t = 12s`, and `t = 22s`: during cold shader compilation + async `loadBuildingGLB`, `AtelierEngine` draws only the brown plinth slab + brain holo card while `placedItems` remains `[]` (`loadWorkspaceOnBoot()` runs inside `.then()` only *after* GLB finishes!). Consequently, the HUD displays **`0 Employees`**, **`0 Agents`**, **`0 Seats`**, and an **empty brown tiled floor** for up to ~22+ seconds on cold boot — **not** because SQLite data was lost (`atelieros.db` had all 291 items & 7 staff), but because UI workspace stats wait on 3D GLB/shader readiness and workspace hydration is coupled to GLB completion.
4. **Desktop Presentation & Sizing Defects:**
   - Main window launches immediately at `~87 ms` (`visible` before WebView2 paints) in a floating `1440 × 900` window (`maximized: false`, native OS titlebar `"AtelierOS — AI Company OS"`). Missing `width: 100%` on root layout containers and no `ResizeObserver` on 3D/2D canvas hosts leave resizing/startup sizing fragile, while side panels slightly crowd dense layouts.
5. **2D Mode Listener Jump (`253 -> 2,999` JSEventListeners):**
   - Initializing 2D mode loads 376 individual textures and attaches `setInteractive` + UI listeners (`2,999` Blink listeners, `228.9 MB` JS heap total).

---

## 5. Ranked Optimization Plan (Executing Next)

| Priority | Target Fix | Expected Impact |
|---|---|---|
| **P0** | **Render-on-demand (3D & 2D) + Pause when Minimized / Hidden + Gate `VoiceWave` rAF** | Drop steady idle 3D/2D GPU from `49%–60%` to `~0–2%` and idle CPU to `< 2%` |
| **P0** | **Eliminate 17 Pendant `PointLight`s + Cache Shared Geometries/Materials + `InstancedMesh` Repeated Furniture + Simplify/Gate Transmission** | Cut draw calls (`3,950 -> < 400`), triangles (`2.04M -> < 500K`), shader count (`78 -> ~20`), cold shader stall (`22s -> < 3s`), GPU RAM (`1.44 GB -> << 600 MB`), and raise interactive drag FPS from `12 FPS` to `45–60 FPS` |
| **P1** | **Immediate SQLite Workspace Stats Hydration + Pre-GLB Loading Experience + `Eco / Balanced / Ultra` Quality Tiers (`Balanced` default)** | Zero "empty floor / 0 seats / 0 employees" state on cold launch |
| **P1** | **Show-on-Ready Maximized Frameless Desktop Window + Custom `BETA` Titlebar + `ResizeObserver` Canvas Sync** | Proper full-workarea desktop presentation with zero native branding or startup flash |
| **P2** | **Reduce 2D `JSEventListeners` (`2,999 -> < 600`) & Idle Redraws + Signed Tauri 2 Updater (`tauri-plugin-updater` + dark full-screen update UI)** | Lean 2D memory/CPU + safe production updates |
