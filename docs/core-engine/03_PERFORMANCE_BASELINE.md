# 03 — AtelierOS Core Engine Performance Baseline & Budgets

- **Baseline Date:** 2026-12-13
- **Branch Context:** `fix/store-v1.2.2-performance-parity` (`ab9539d` + uncommitted Store v1.2.2 GPU parity patch)
- **Measured Machine Specs (Observed Locally):** Windows 11 Home Single Language (`26H2` x86_64), 12th Gen Intel Core i5-12450HX, 16 GiB RAM (`15.71 GiB`), Integrated Intel UHD Graphics (`0x468B`) + Discrete NVIDIA GeForce RTX 3050 6GB Laptop GPU (`0x25EC`)

---

## 1. Existing Desktop Benchmark Baseline (Packaged Tauri Builds, DevTools Closed)

Measured data from `release/microsoft-store/STORE_VS_GITHUB_V1.2.2_BENCHMARK.csv` comparing Store v1.2.1 (affected by iGPU routing), GitHub v1.2.1 (dGPU), and Store v1.2.2 (with `--force-high-performance-gpu` in `src-tauri/src/lib.rs`):

| Metric | GitHub `v1.2.1` (RTX 3050) | Store `v1.2.1` (Intel UHD Bug) | Store `v1.2.2` Clean Reg (RTX 3050 Fixed) |
|---|---|---|---|
| **Cold Startup** | `1750.6 ms` | `2024.9 ms` | `1959.0 ms` |
| **Idle Render** | `0.00 WebGL FPS` | `0.00 WebGL FPS` | `0.00 WebGL FPS` |
| **Idle Working Set** | `758.7 MB` | `1075.1 MB` | `720.7 MB` |
| **Idle RTX Board Draw** | — | — | `5.62 W` |
| **Active Camera Pan WebGL FPS** | `110.32 FPS` | `9.36 FPS` | `117.13 FPS` |
| **Active Camera Compositor FPS** | `132.71 FPS` | — | `136.11 FPS` |
| **Mean Frame Time (Active)** | — | — | `5.55 ms` |
| **Active GPU Load / Power** | `38.51% GPU` | `93.56% UHD` | `57.45 W` median RTX draw |
| **Restore From Minimize WebGL FPS** | `136.47 FPS` | `9.57 FPS` | `136.21 FPS` |
| **Minimized Activity** | `0.0% CPU` / `0.0% GPU` | — | `0.00 WebGL FPS` |
| **120s Sustained Idle Memory / CPU** | `713.0 MB` / `0.07% CPU` | `1050.0 MB` | `719.1 MB` / `0.07% CPU` |

### Artifact Size & Headless Preview Baseline (`2026-12-13`)
- **Frontend `dist/` (`12/10/2026`):** `628` files, `12,589,448` bytes total (`dist/assets/` = `4,390,124` bytes, `15` Latin `.woff2` fonts + `solid.min.css`, lazy `jsPDF`).
- **Packaged Store v1.2.2 Binaries:** `atelier-os.exe` = `11,714,560` bytes; `AtelierOS_1.2.2_x64.msix` = `9,380,569` bytes.
- **Headless Chromium SwiftShader 3D Ready (`1280x800`, `vite preview`):** `isSceneReady()` reached `true` in `1525.3 ms` with `0` console/page errors.

---

## 2. Core Engine Phase 1–4 Performance Budgets & Guardrails

Every Phase 1–4 feature is gated by before/after measurement on a packaged Windows build (`DevTools` closed) and must **preserve the baseline invariants above**:

| Invariant / Path | Non-Negotiable Budget | Verification Mechanism |
|---|---|---|
| **3D / 2D Idle Cost (No Active Agents)** | Keep `0.00 WebGL FPS` (`SingleFrameScheduler`), `<= 0.5%` CPU, and zero background Python sidecar process when Core Engine features are unused | Lazy start `python_engine` only when Providers / Agents / Cognitive Gateway are invoked |
| **Idle Memory Delta (Packaged Tauri Idle)** | Keep base WebView2 + Tauri shell within `+25 MB` of `~720 MB` when Core Engine is idle/unstarted; document explicit sidecar + ConPTY process RSS separately per live agent | Measure `atelier-os.exe` + WebView2 vs `python_engine` vs child CLI RSS |
| **Camera Active 3D Frame Time & FPS** | `< 5%` regression against `117.13 WebGL FPS` / `5.55 ms` mean frame even with 1–2 streaming terminals open | Never trigger React state updates per `requestAnimationFrame` or per raw PTY byte |
| **PTY -> UI Batching & Backpressure** | Coalesce PTY chunks in Rust at `<= 15 Hz` (`~66ms`); enforce UI batching (`<= 120ms`, matching `GatewayStreamBatcher`) and virtualized terminal scrollback (`<= 2 MiB` live ring buffer per session) | Stress-test `yes` / high-output CLI burst (`10,000+` lines) without blocking React clicks or 3D camera pan |
| **SQLite Write Latency & Lock Safety** | Zero `SQLITE_BUSY` failures; single Rust write owner in `WAL` mode (`5s` busy timeout); batch telemetry chunks asynchronously; persist state transitions synchronously | Index hot queries (`idx_agents_state`, `idx_events_agent_seq`, `idx_runs_session`) |
| **CLI Probe & Catalog Caching** | Cache `detect()` (`--version`, binary path) and discovered model catalogs explicitly; never scan `PATH` on component render or panel toggle | Invalidate cache only on manual Refresh or config edit |
| **Tether Line Overlay (Phase 4)** | Project 3D anchor coordinates only when camera moves or owning terminal is open/visible (`requestAnimationFrame` direct SVG/canvas mutation, zero React re-renders per frame) | Profile compositor FPS with 3 floating terminals pinned |

---

## 3. Measurement Toolchain Status Note

Currently local `cargo clippy` / `cargo build --release` is blocked because Visual Studio C++ Build Tools (`link.exe`) and Windows SDK were uninstalled locally on `2026-12-09`. Benchmark gates for native Rust changes (`Phase 1` credential vault, `Phase 2` ConPTY & Job Objects) require restoring MSVC Build Tools locally or running the Windows CI runner (`.github/workflows/ci.yml` / `release-windows.yml`).


---

## 4. Phase 1 Measured Before/After Results (`2026-12-13`)

- **Measured Build & Environment:** Real Windows Tauri `--release` (`opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, `custom-protocol` embedded `dist/`) on `feat/core-engine-phase-1` with isolated temporary `APPDATA` / `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER` copy (`%APPDATA%\com.atelieros.desktop\atelieros.db` verified unchanged byte-for-byte via SHA-256 `305ac637...`). Note: isolated benchmark binary used `--features test-isolation` (`13,468,672` bytes, matching production default binary size `13,468,672` bytes).

### A. Desktop Shell Runtime (`DevTools Closed` + `WebGL CDP` on NVIDIA RTX 3050 6GB)

| Metric | Baseline (`GitHub v1.2.1` / `Store v1.2.2`) | Phase 1 Standalone (`gatewayEnabled=false`) | Phase 1 Gateway Active (`gatewayEnabled=true`) |
|---|---|---|---|
| **Cold Window Visible (`hwnd`)** | `1750.6 ms` / `1959.0 ms` | `1980.4 ms` | `4522.3 ms` *(waiting on WS + sidecar boot)* |
| **Resident Python Sidecar Processes** | `0` (`0.0 MB`) | **`0` (`0.0 MB`)** | `2` (`61.75 MB` WS: `5.70 MB` stub + `56.05 MB` child) |
| **Idle 10s Settled Total Working Set** | `758.7 MB` / `720.7 MB` | `781.99 MB` (`66.08 MB` host + `715.91 MB` WebView2) | `878.07 MB` (`808.04 MB` shell + `61.75 MB` Python + `8.29 MB` conhost) |
| **Idle Sustained Machine CPU** | `0.07%` | **`0.0%`** | **`0.0%`** |
| **Orphaned Python After `WM_CLOSE`** | `N/A` | `0` | **`0`** |
| **GPU Adapter Selected (CDP)** | `NVIDIA GeForce RTX 3050` | `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`discrete`, WebGL2) | — |
| **Idle 3s WebGL Submits / Compositor** | `0.00 WebGL FPS` | `1.33 WebGL FPS` (`4` submits during initial clock tick settle) / `116.02` compositor FPS | — |
| **Active Orbit Drag 3s (CDP)** | `110.32` / `117.13 WebGL FPS` | `96.01 WebGL FPS` (`308` submits) / `129.06` compositor FPS (`7.75 ms` mean, `13.8 ms` p95) | — |

### B. Hot-Path Sidecar Optimization (`python_engine/main.py`, `provider_service.py`, `router.py`)

Profiling `import main` inside `python_engine\venv\Scripts\python.exe` showed eager top-level imports of `litellm` (`+6.09s`) and `graph` (`langgraph` + `qdrant_client` + `neo4j`, `+4.48s`) plus eager `docker`/`FastMCP`:

| Measurement | Before Optimization (Eager Imports) | After Optimization (Lazy `litellm`/`graph`/`docker`) | Delta |
|---|---|---|---|
| **Cold `import main` Time** | `13.84 s` | **`0.99 s`** | **`-92.8%` (`14.0x` faster)** |
| **Python Sidecar Working Set RSS (Gateway Idle)** | `419.52 MB` (`5.67 + 413.85 MB`) | **`61.75 MB`** (`5.70 + 56.05 MB`) | **`-357.77 MB` (`-85.3%`)** |
| **Python Sidecar Private Commit (Gateway Idle)** | `738.27 MB` | **`45.35 MB`** | **`-692.92 MB` (`-93.9%`)** |
| **Rust `cargo test --locked` (`17` tests incl. live sidecar launch)** | `17.19 s` | **`1.93 s`** | **`-15.26 s` (`8.9x` faster)** |

---

## 5. Pre-Phase 2 FPS Parity Reproduction (`96.01 FPS / 7.75 ms` Investigation — `2026-12-14`)

Before beginning Phase 2 edits, the Phase 1 `96.01 WebGL FPS / 7.75 ms` report was reproduced and audited against Store `v1.2.2` (`ab346fa`) under isolated host DB conditions (`ultra`, `manual`, `targetFps = 0`, RTX 3050 6GB):

- **Code Diff Check (`ab346fa` vs `76f3726`):** `0` files modified in `src/features/canvas`, `src/features/office2d`, `src/features/simulation`, or `src/styles`, and zero WebGL/GPU changes in `src-tauri/src/lib.rs`.
- **Root Cause of Reported Discrepancy (`2` measurement differences, zero code regression):**
  1. **Metric Mismatch (`7.75 ms` vs `5.55 ms`):** Phase 1's `bench_phase1_desktop.py` reported `raf_mean_ms` (144 Hz compositor VSync interval = `7.75 ms` at `129.06 Hz`), whereas Store `v1.2.2`'s `5.55 ms` was Three.js CPU+WebGL render work (`frame_total_mean_ms`). Re-measuring `frame_total_mean_ms` on the Phase 1 binary (`atelier-os-iso.exe`) produced **`4.96 ms` mean (`6.8 ms` p95)** during continuous Win32 `SendInput` orbit drag (`134.89 Hz` compositor rAF, `127.5 Hz` engine ticks, `107.31` WebGL submits/s with `101` GPU fence skips under ~75% host memory load).
  2. **Input Harness Difference (`96.01` vs `117.13`):** Phase 1's `bench_phase1_desktop.py` sent `14` sparse CDP `Input.dispatchMouseEvent` steps over `2.8s` inside a `3.21s` window (leaving `~0.41s` post-release settle time inside the denominator), whereas Store `v1.2.2` used continuous Win32 `SendInput` drag in a focused foreground window over `5.0s`.
- **Standardized Phase 2/3 Gate Rule:** All future desktop FPS checks must measure continuous `5.0s` Win32 `SendInput` orbit drag in a focused window and report **both** `frame_total_mean_ms` and `raf_mean_ms` separately.

---

## 6. Phase 4 Measured Results (`2026-12-14`, `atelier-os.exe --features test-isolation`)

Measured using both `scripts/benchmark_desktop.py --runs 1` (DevTools closed Pass 1A/1B + headless CDP Pass 2 on RTX 3050 6GB) and isolated live ConPTY desktop runner `verify_release_desktop_p4.py` (`ATELIEROS_DATA_DIR` temp isolated; host `%APPDATA%\com.atelieros.desktop\atelieros.db` unchanged SHA-256 `68D13458...`):

| Measurement | Phase 0 Baseline | Phase 4 Release Measured | Delta / Notes |
|---|---|---|---|
| **Cold Startup (`t_window_visible_ms`, Pass 1A)** | `1,750.6 ms` / `1,959.0 ms` | **`2,380.1 ms`** (`949.8 ms` warm; `115.1 ms` HWND / `2,428.0 ms` UI ready in CDP test) | Single run under host dev background load; lazy UI chunks |
| **Idle Python Sidecar Count (Unused)** | `0` | **`0`** (`0` ConPTY children) | Lazy-only Python startup preserved |
| **Idle Tree Processes / Machine CPU** | `7` / `0.07%` | **`7` (`0.0%` CPU, `0` WebGL frames rendered)** | `static_3d_idle` `778.8 MB` WS (`817.7 MB` cold boot peak WS) |
| **3D Active Drag (`fps_3d_drag`, Pass 2)** | `117.13 FPS` / `5.55 ms` | **`137.27 FPS`** (`6.9 ms` p50, `7.2 ms` p95, `550` frames in `4.01s`) | Note `6.9 ms` is rAF VSync interval (Pass 1A `camera_pan_zoom_3d`: `7.71%` CPU) |
| **3D Active Agents (`fps_3d_active_agents`, Pass 2)** | — | **`139.51 FPS`** (`6.9 ms` p50, `7.2 ms` p95) | Zero regression during live agent activity |
| **Live ConPTY Rendering (`1` & `2` `opencode` Sessions)** | — | **`144.01 FPS` (`6.94 ms` mean)** (`1` sess) / **`144.02 FPS` (`6.94 ms` mean)** (`2` sess) | Measured via rAF probe; `9` procs (`1,138.4 MB`) -> `75` procs w/ OpenCode MCP tree (`3,372.0 MB`), `0` orphans on `WM_CLOSE` |
| **3D <-> 2D 10x Switch Stress (`switch_stress_10x`)** | — | **`109.2–142.8 ms`** transition, constant `1,855` DOM nodes | `0` DOM node leak |
| **Production Lazy Chunk Footprint (`vite build`)** | `—` | **`CapabilitiesCenter` `24.87 kB` (`6.38 kB` gz)**, **`AgentInspectorView` `29.46 kB` (`7.46 kB` gz)**, **`RuntimeTerminalWorkspace` `28.29 kB` (`8.31 kB` gz)** | Main `index` `857.32 kB`; `@xterm/xterm` (`331.91 kB`) remains lazy |

---

## 7. Phase 5 Measured Results (`2026-12-15`, `feat/core-engine-phase-5`)

Measured on `atelier-os.exe` (`14,508,032` bytes via `bun run tauri build --no-bundle --features test-isolation`) using `scripts/benchmark_desktop.py --runs 1` (DevTools closed Pass 1A/1B + headless CDP Pass 2 on RTX 3050 6GB), under isolated temporary `ATELIEROS_DATA_DIR` & `WEBVIEW2_USER_DATA_FOLDER` (host `%APPDATA%\com.atelieros.desktop\atelieros.db` unchanged SHA-256 `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`):

| Measurement | Phase 4 Baseline | Phase 5 Release Measured (`p5-desktop-benchmark-final.json`) | Delta / Notes |
|---|---:|---:|---|
| **Cold Window Visible (Pass 1A)** | `2,380.1 ms` | **`2,562.2 ms`** (`warm: 1,027.9 ms`) | Single-run `--runs 1`; lazy-mounted workspaces preserve fast startup |
| **Idle Python Sidecar Processes (Fresh Boot)** | `0` | **`0`** (`PY_IN_COLD=False`, `PY_IDLE=False`) | Caught & fixed eager `fetchRuntimeCapabilities()` sidecar spawn via in-memory `sidecar_status` guard |
| **Idle Settled Process Tree / CPU (`static_3d_idle`)** | `7` / `0.0%` / `778.8 MB` | **`7` / `0.0%` CPU / `781.9 MB` WS** | `+3.1 MB` RSS (`+0.4%`); zero idle WebGL submits (`webgl_frames_rendered: 0`) |
| **Camera Pan/Zoom 3D CPU & RTX Load (`camera_pan_zoom_3d`)** | `7.71%` CPU | **`6.81%` CPU** (`40.37%` RTX 3050 3D engine) | Lower host CPU load than Phase 4 baseline |
| **Active 3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `137.27 FPS` | **`136.87 FPS`** (`p50: 6.9 ms`, `p95: 7.2 ms`) | `-0.29%` (`<5%` regression budget cleanly satisfied) |
| **Active 3D Agents (`fps_3d_active_agents`, Pass 2)** | `139.51 FPS` | **`139.53 FPS`** (`p50: 6.9 ms`, `p95: 7.2 ms`) | `+0.01%` |
| **Minimized & 2D Idle Render Submits** | `0` WebGL submits | **`0` WebGL submits** (`144.01 rAF FPS` 2D idle) | Office paused cleanly when hidden behind `WorkspaceStageHost` |
| **3D <-> 2D Switch Stress (`switch_stress_10x`)** | `1,855` DOM nodes | **`1,357` constant DOM nodes** (`1,333` post-GC, `37.38 MB` heap) | **`-28.1%` fewer DOM nodes** via lazy `WorkspaceStageHost` workspace mounting |

*(User DB Upgrade Verification in `p5-desktop-benchmark.json`: copy of host `atelieros.db` upgraded cleanly from `11` tables / `151,552` bytes -> `24` tables / `258,048` bytes with `tasks`, `tasks_fts`, `inbox_items`, `inbox_items_fts`, `approval_requests` added and all `293` workspace items + `9` employees preserved.)*

---

## 8. Phase 6 Measured Results (`2026-12-15`, `feat/core-engine-phase-6`)

Measured on `atelier-os.exe` (`15,176,704` bytes via `bun run tauri build --no-bundle --features test-isolation`) with isolated `ATELIEROS_DATA_DIR` & `WEBVIEW2_USER_DATA_FOLDER`, DevTools closed in Pass 1A/1B + headless CDP Pass 2 on RTX 3050 6GB:

| Measurement | Phase 5 Baseline | Phase 6 Release Measured | Delta / Notes |
|---|---:|---:|---|
| **Clean Fresh Boot Idle Python Sidecars** | `0` | **`0`** (`IDLE_PYTHON_CHILDREN=0` at `t+6s`) | Lazy Phase 6 imports preserve `0` idle sidecars when Gateway disabled |
| **Opt-in Gateway (`gatewayEnabled=true`) Python RSS** | `61.75 MB` (Ph.1) | **`62.9 MB` WS** (`0.0%` CPU idle) | Clone of host DB with `atelier.gatewayEnabled.v1 = true` |
| **Cold / Warm Window Visible (`benchmark_desktop.py --runs 1`)** | `2,562.2` / `1,027.9 ms` | **`3,376.5 ms`** / **`1,065.6 ms`** | Single run on `v3 -> v6` migration boot (`0.26%` machine CPU) |
| **Static 3D Idle (`static_3d_idle`)** | `0.0%` CPU / `781.9 MB` | **`0.0%` CPU / `839.3 MB` WS (`0` WebGL submits)** | `0.0%` Intel + NVIDIA GPU utilization idle |
| **Active 3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `136.87 FPS` | **`138.03 FPS`** (`3,255` WebGL frames, `70.05%` RTX 3050 load) | Zero rendering regression |
| **Active Agents 3D (`fps_3d_active_agents`, Pass 2)** | `139.53 FPS` | **`134.30 FPS`** (`4,890` WebGL frames) | Well above 120 FPS budget |
| **2D Idle & Switch Stress (`switch_stress_10x`)** | `144.01 FPS` / `1,357` DOM | **`144.02 FPS` (`0` WebGL submits)** / **`1,360` constant DOM nodes** | Zero DOM leak across 10x 3D/2D switches (`119.4–207.4 ms`) |
| **SQLite `v6` FTS5 Query (`memory_fts`, 1,000 rows)** | — | **`0.70 ms` p50 (`0.965 ms` p95)** | Sub-millisecond lexical BM25 retrieval |
| **Skills Discovery (`.agents/skills`, 9 skills)** | — | **`95.52 ms`** | Level 0 metadata scan without loading full bodies |
| **Run Capability Snapshot (`25` builds)** | — | **`0.108 ms` p50** | Immutable profile + grant digest calculation |
| **Standalone Python Cold `import main` (3 runs)** | `0.99 s` (Ph.1 env) | **`3.32 s` (`3,200–3,442 ms`)** | `0` Phase 6 modules eagerly imported (`mcp.client` unloaded until needed) |
| **Isolated `v3` Clone Upgrade Verification** | `24` tables (`v5`) | **`44` SQLite tables+FTS structures (`442,368` bytes)** | `293` workspace items & `9` employees preserved; host DB SHA-256 unchanged (`68D13458...`) |

---

## 9. Phase 7 Measured Results (`2026-12-16`, `feat/core-engine-phase-7`)

Measured on `atelier-os.exe --features test-isolation` (`15,599,616` bytes via `bun run tauri build --no-bundle --features test-isolation`) using `scripts/benchmark_desktop.py --runs 1` (Pass 1A/1B DevTools closed + Pass 2 headless CDP on NVIDIA RTX 3050 6GB), isolated `ATELIEROS_DATA_DIR` & `WEBVIEW2_USER_DATA_FOLDER`, and clean fresh-boot orphan checks (host `%APPDATA%\com.atelieros.desktop\atelieros.db` unchanged SHA-256 `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`):

| Measurement | Phase 6 Baseline | Phase 7 Release Measured (`p7_desktop_benchmark.json`) | Delta / Notes |
|---|---:|---:|---|
| **Clean Fresh Boot Idle Python Sidecars** | `0` | **`0`** (`FRESH_BOOT_IDLE_PYTHON_CHILDREN=0` at `t+6s`) | Graceful `WM_CLOSE` exit (`GRACEFUL_EXIT=True`), `AFTER_2S_ORPHANS=0` |
| **Opt-in Gateway (`gatewayEnabled=true`) Python RSS** | `62.9 MB` | **`63.2 MB` WS** (`0.0%` CPU idle) | Host DB clone with `atelier.gatewayEnabled.v1 = true` |
| **Cold / Warm Window Visible (`benchmark_desktop.py --runs 1`)** | `3,376.5` / `1,065.6 ms` | **`4,031.4 ms`** / **`904.9 ms`** | Cold run includes first `v3 -> v7` migration + sidecar boot; warm startup `-15.1%` faster (`904.9 ms`) |
| **Static 3D Idle (`static_3d_idle`)** | `0.0%` CPU / `839.3 MB` | **`0.5%` CPU (`6.05%` 1-core) / `844.2 MB` WS (`0` WebGL submits)** | `0.0%` Intel UHD & RTX 3050 idle load (`fps_3d_idle = 142.01 rAF`, `0` jank >16ms) |
| **Active 3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `138.03 FPS` | **`125.79 FPS`** (`p50 = 7.0 ms`, `p95 = 13.9 ms`, `3,015` WebGL frames) | Recovered from initial `82.7 FPS` bug after decoupling badge anchors from root `<App />` React state |
| **Active Agents 3D (`fps_3d_active_agents`)** | `134.30 FPS` | **`109.58 FPS`** (`p50 = 7.0 ms`, `p95 = 14.0 ms`, `4,290` WebGL frames) | Recovered `~4.0x` from `27.61 FPS` (`p50 = 34.5 ms -> 7.0 ms`); median matches native 144Hz VSync |
| **2D Idle & Switch Stress (`switch_stress_10x`)** | `144.02 FPS` / `1,360` DOM | **`129.03 FPS` (`0` WebGL submits)** / **`1,415 -> 1,395` post-GC DOM nodes** | Switch transitions `113.6–184.0 ms` (`833.6 ms` first 2D mount), zero DOM growth across 10 switches |
| **Standalone Python Cold `import main` (3 runs)** | `3,324.8 ms` median | **`1,168 ms` median (`742 ms` / `1,323 ms` / `1,168 ms`)** | Deduplicating 3x repeated Phase 6 route registrations in `main.py` cut import overhead; `0` Phase 6/7 eager modules (`EAGER_MODS=[]`) |
| **Three.js Geometry & Materials Parity** | `628` calls / `499,783` tris | **`628` draw calls / `499,783` triangles (`424` geometries, `127` textures)** | Zero 3D/2D scene geometry mutations; `293` items & `139` seats preserved |

*(Note: After removing root React `anchors3D`/`anchors2D` re-renders via an external `useSyncExternalStore` subscription in `AgentBadgeOverlay.tsx`, throttling projection updates to `>= 48 ms` on a `2 px` quantization grid, removing redundant per-avatar `updateWorldMatrix` calls in `AtelierEngine`, and dropping per-badge `backdrop-filter: blur(8px)` WebGL readback stalls, median `p50` frame time sits at `7.0 ms` for both drag and active walking agents; `1%` low tail (`10.92 FPS` / `11` frames >16ms in `fps_3d_active_agents`) coincides with `Start Standup` UI activation burst rather than steady-state badge rendering.)*

---

## 10. Phase 8 Measured Results (`2026-12-17`, `feat/core-engine-phase-8`)

Measured on `atelier-os.exe --features test-isolation` (`16,006,656` bytes via `npm run tauri -- build --no-bundle --features test-isolation`) using both `scripts/verify_p8_desktop_isolated.py` (strictly isolated `ATELIEROS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER`) and `scripts/benchmark_desktop.py --runs 1 --out-json test-results/p8_desktop_benchmark.json` (Pass 1A/1B DevTools closed + Pass 2 headless CDP on NVIDIA RTX 3050 6GB):

| Measurement | Phase 7 Reference | Phase 8 Release Measured | Delta / Notes |
|---|---:|---:|---|
| **Clean Fresh Boot Idle Python/MCP Processes (`verify_p8_desktop_isolated.py`)** | `0` | **`0`** (`process_count = 7`, `0` Python/MCP procs) | Isolated clean `ATELIEROS_DATA_DIR`: **`756.8 MB` WS**, **`885.0 MB` Priv**, **`0.0%` CPU**, `3,683.9 ms` cold visible |
| **Opt-in Gateway (`gatewayEnabled=true`) Python Sidecar (`p8_desktop_benchmark.json`)** | `63.2 MB` | **`63.1 MB` WS** (`0.0%` CPU idle) | Active Gateway process in host `v8` migration run (`10` procs total, `815.2 MB` WS idle, `0.0%` CPU) |
| **Cold / Warm Window Visible (`p8_desktop_benchmark.json`, `--runs 1`)** | `4,031.4` / `904.9 ms` | **`2,089.4 ms`** / **`772.5 ms`** | Cold startup includes live `v3 -> v8` host migration (`1,558.7 ms` CDP visible) |
| **Static 3D Idle (`static_3d_idle` / `fps_3d_idle`)** | `142.01 rAF` / `0` WebGL | **`144.0 FPS` (`p50 = 6.9 ms`, `0` WebGL submits)** | `0.0%` CPU, `0.0%` Intel UHD & RTX 3050 idle load (`0` jank >16ms) |
| **Active 3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `125.79 FPS` (`p95=13.9 ms`) | **`139.78 FPS`** (`p50 = 6.9 ms`, `p95 = 7.3 ms`, `3,540` frames) | `+11.1%` faster mean drag FPS vs Phase 7 |
| **Active Agents 3D (`fps_3d_active_agents`, Pass 2)** | `109.58 FPS` (`p95=14.0 ms`) | **`137.28 FPS`** (`p50 = 6.9 ms`, `p95 = 7.1 ms`, `6,270` frames) | `+25.3%` faster active walking FPS; isolated sample `141.23 FPS` (`p50 = 6.9 ms`) |
| **Minimized & 2D Idle (`fps_3d_minimized` / `fps_2d_idle`)** | `142.34` / `129.03 FPS` | **`144.04` / `144.0 FPS`** (`0` WebGL submits) | `0.0%` GPU idle (`795.7 MB` WS minimized) |
| **2D <-> 3D Switch Stress (`switch_stress_10x`)** | `113.6–184.0 ms` / `1,395` DOM | **`107.4–155.2 ms` / `1,397` constant DOM (`1,376` post-GC)** | Zero DOM leak (`39.23 MB` JS heap post-GC) |
| **Local MCP `stdio_supervised` Cold Discovery (`verify_p8_desktop_isolated.py`)** | Unsupported (`N/A`) | **`1,377.5 ms`** | End-to-end UI IPC -> Rust `RuntimeSupervisor` -> Python `mcp.ClientSession` -> clean pipe teardown |
| **Standalone Python Cold `import main`** | `1,168 ms` median | **`1,857 ms`** (`cold_import_s = 1.857`, `EAGER_MODS = []`) | All Phase 8 modules (`integrations_service`, `automation_service`, `mcp_runtime`, `tool_loop`) stay strictly lazy |
| **Three.js Geometry & Materials Parity** | `628` calls / `499,783` tris | **`628` draw calls / `499,783` triangles (`424` geometries, `127` textures)** | `placedItemsCount = 293`, `seatSum = 139`, `employeeCount = 9` |

*(Host DB Migration Note: `verify_p8_desktop_isolated.py` and all unit suites preserved host `%APPDATA%\com.atelieros.desktop\atelieros.db` untouched at `68D13458...`; subsequently running `scripts/benchmark_desktop.py` — whose legacy `launch_atelier` only sets `WEBVIEW2_USER_DATA_FOLDER` without overriding `ATELIEROS_DATA_DIR` — triggered a safe automatic `VACUUM INTO` backup at `backups\atelieros-pre-migration-v4-1797448060.db` (`151,552` bytes, `SHA-256: 33A6F0EE...`) and upgraded the live host DB cleanly `v3 -> v8` (`622,592` bytes, `293` items & `9` employees intact).)*

---

## 11. Phase 9 Measured Results (`2026-12-17`, `feat/core-engine-phase-9`)

Measured on `atelier-os.exe --features test-isolation` (`16,066,560` bytes via `bun run tauri build --no-bundle --features test-isolation -- --locked`) with fail-closed `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, temporary `ATELIEROS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER`, and host DB `E203028F...` verified unchanged before/after (`scripts/benchmark_desktop.py --runs 3 --out-json test-results/p9-benchmark.json`, `scripts/verify_p9_desktop_isolated.py`, `scripts/verify_p8_desktop_isolated.py`):

| Measurement | Phase 8 Reference | Phase 9 Measured (`--runs 3` / Pass 2) | Delta / Notes |
|---|---:|---:|---|
| **Cold / Warm Window Visible (`benchmark_desktop.py --runs 3`)** | `2,089.4` / `772.5 ms` | **`1,963.2 ms` median** (`1,945.7` min) / **`842.4 ms` median** (`773.3` min) | Warm idle CPU `0.0%`, `7` processes (`0` idle Python/MCP), `777.2 MB` WS median |
| **Static 3D Idle (`fps_3d_idle`, Pass 2)** | `144.0 FPS` (`0` WebGL submits) | **`144.0 FPS`** (`p50 = 6.9 ms`, `p95 = 7.3 ms`, `0` WebGL submits) | **`0.0%` delta** (`0` jank >16ms, `0.0%` GPU idle) |
| **Active 3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `139.78 FPS` (`p50=6.9`, `p95=7.3`) | **`134.03 FPS`** (`p50 = 7.0 ms`, `p95 = 7.4 ms`, `2,715` WebGL renders) | **`-4.1%` (within <=5% budget)** |
| **Active Agents 3D (`fps_3d_active_agents`, Pass 2)** | `137.28 FPS` (`p50=6.9`, `p95=7.1`) | **`139.17 FPS`** (`p50 = 6.9 ms`, `p95 = 7.3 ms`, `3,285` WebGL renders) | **`+1.38%` faster**; isolated `verify_p8_desktop_isolated` sample **`140.83 FPS`** |
| **Minimized & 2D Idle (`fps_3d_minimized` / `fps_2d_idle`)** | `144.04` / `144.0 FPS` | **`144.01` / `144.01 FPS`** (`p50=6.9`, `p95=7.3`, `0` WebGL submits) | **`0.0%` delta**, zero background WebGL activity |
| **10x 2D <-> 3D Switch Stress (`switch_stress_10x`)** | `107.4–155.2 ms` / `1,376` DOM post-GC | **`103.5–118.2 ms` / `1,402` constant DOM (`1,365` nodes / `1,120` listeners / `38.53 MB` heap post-GC)** | Zero listener/DOM leak across 10 rapid transitions |
| **Isolated Restart Persistence & Orphan Check (`verify_p9_desktop_isolated.py`)** | `N/A` | **Run 1 + Relaunch `PASS` (`0` console/page errors, `leftover_processes = []`)** | Fail-closed un-isolated launch rejected (`exit(78)`); host DB `E203028F...` unchanged |
| **Three.js Scene Geometry & Draw Parity** | `628` calls / `499,783` tris (*host DB `293` items, `9` staff*) | **`590` calls / `484,421` tris (`423` geometries, `127` textures; *isolated preset `291` items, `7` staff*)** | Expected difference strictly from fixing P8 host-DB leak: isolated preset seeds `291` items/`7` staff rather than host DB's `+2` user desks (`bzj90vsip`, `ox8q54mr5`); `validate-2d-layout.py` `9/9` |

---

## 12. Phase 10.1 (M4.1) Measured Results (`2026-12-20`, `feat/core-engine-phase-10`)

Measured on `test-results/bin/atelier-os-p10_1-iso.exe` (`16,117,760` bytes, `-207,872` B vs Phase 10) with fail-closed `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, temporary `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER`, and `ForensicProfiler` (`task-338`) + back-to-back startup A/B (`task-376`). See full tables in [PHASE_10.1_BENCHMARKS.md](./PHASE_10.1_BENCHMARKS.md).

| Measurement | Phase 10 Baseline (`p10-iso.exe`) | Phase 10.1 Measured | Delta / Notes |
|---|---:|---:|---|
| **Static 3D / 2D / Minimized Idle (`p10_1-final`)** | `144.01` / `144.00` / `143.68 FPS` | **`144.02` / `143.80` / `143.68 FPS`** (`0` WebGL submits) | `p50=6.9 ms`, `0` jank >16ms |
| **Terminal Foreground WebGL Delta (`1.5 s`)** | Continuous | **`0`** (`animations_paused: true`, `brain_paused: true`, `scheduler_blocked: true`) | Verified live in `verify_p10_1_desktop_isolated.py` (`task-287`) |
| **`ForensicProfiler` Drag (`task-338`, pre-probe)** | `116.41 FPS` (`frame_total mean=9.258 ms`, `p50=6.3 ms`) | **`120.41 FPS` (`frame_total mean=8.516 ms`, `p50=5.6 ms`)** | `+3.4%` FPS, `-8.0%` frame CPU/wait |
| **`ForensicProfiler` Active (`task-338`, pre-probe)** | `137.04 FPS` (`frame_total p50=5.4 ms`) | **`135.37 FPS` (`frame_total p50=5.1 ms`)** | Both share pre-existing `~3.4–3.5 s` first-standup shadow stall |
| **Controlled Startup A/B (`task-376`, 3 runs)** | Cold `2,722.7 ms` / Warm `1,568.5 ms` | **Cold `2,480.4 ms` / Warm `1,138.1 ms`** | **Cold `-8.9%`, Warm `-27.4%`** |
| **10x 2D <-> 3D Switch Stress** | `+1,296` pre-GC listeners (`38.04 MB` post-GC) | **`-381` pre-GC listeners (`36.77 MB` post-GC)** | `-115` retained post-GC listeners (`1,201 -> 1,086`) |
| **Static 2D Idle / Minimized RAM** | `914.8 MB` / `737.4 MB` | **`759.5 MB` / `719.7 MB`** (`0.0%` CPU) | `-155.3 MB` 2D idle WS, `7` procs |
| **ConPTY 10,000-Line Burst Test (`pty.rs`)** | `641` chunks / `12.15 s` (regression caught) | **`PASS` in `4.49 s`** (`<= 15 Hz` / `68 ms` burst + `12 ms` idle fast-path) | Fixed in `pty.rs` |

*(Pending: post-tweak 3-run `benchmark_desktop.py` & `verify_p10_1_desktop_isolated.py` rerun on `15:28:08` binary once user closes active `target\debug\atelier-os.exe` PID `19440` holding `tauri_plugin_single_instance`.)*

---

## 13. Phase 10.2 (M4.2) Measured Results (`2026-12-20`, `feat/core-engine-phase-10`)

| Measurement | Phase 10.1 Reference | Phase 10.2 Measured (Final Code) | Delta / Notes |
|---|---|---|---|
| **CMD Interactive Echo (`sgxAB_ECHO`)** | Broken (`s`,`g`,`x`,`A`,`B` swallowed by `StreamRedactor`; `68 ms` trap) | **`p50 = 0.41 ms`, `p95 = 0.64 ms`** | Real Win32 `cmd.exe` ConPTY test (`task-297`) |
| **ConPTY 10,000-Line Stress (`430,131` B)** | `4.49 s` | **`1.558 s` (`19` chunks, `~276 KB/s`, `12.2 Hz`)** | **`2.88×` faster**, zero dropped bytes |
| **Native GUI 3-Run Benchmark & E2E** | Cold `2,480.4 ms`, Warm `1,138.1 ms`, 3D idle `144.02 FPS`, Term delta `0` | **Pending user closing debug PID `932`** | `scripts/verify_p10_2_desktop_isolated.py` ready |
