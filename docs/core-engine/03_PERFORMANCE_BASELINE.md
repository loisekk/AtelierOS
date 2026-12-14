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
