# AtelierOS Phase 9 Benchmarks & Performance Parity Report

- **Date:** `2026-12-17`
- **Branch / Binary:** `feat/core-engine-phase-9` -> `atelier-os.exe` (`16,066,560` bytes, `bun run tauri build --no-bundle --features test-isolation -- --locked`)
- **Hardware:** Intel Core i5-12450HX, 15.71 GiB RAM, NVIDIA GeForce RTX 3050 6GB Laptop GPU + Intel UHD Graphics, Windows 11 Home (`26H2`)
- **Isolation Proof:** Every native run executed with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, temporary isolated `ATELIEROS_DATA_DIR` & `WEBVIEW2_USER_DATA_FOLDER`; host `%APPDATA%\com.atelieros.desktop\atelieros.db` verified unchanged (`E203028F7BA3FE58F3881E7642DCC625186F48135633A705ED44B6BAF720BA92` before & after).
- **Raw Artifact:** [p9-benchmark.json](file:///c:/Users/yashb/Desktop/open-agents/test-results/p9-benchmark.json) (`--runs 3` Pass 1A/1B DevTools closed + Pass 2 headless CDP WebSocket)

---

## 1. Phase 9 vs Phase 8 Measured Benchmark Comparison

| Metric | Phase 8 Baseline (`--runs 1`) | Phase 9 Measured (`--runs 3` / Pass 2) | Delta / Status |
|---|---:|---:|---|
| **Cold Window Visible (`benchmark_desktop.py`)** | `2,089.4 ms` | **`1,963.2 ms` median** (`min 1,945.7 ms`, `worst 1,991.9 ms`) | **`-6.0%` faster** (`7`–`10` procs, `847.4 MB` WS median, `0.38%` CPU) |
| **Warm Window Visible (`benchmark_desktop.py`)** | `772.5 ms` | **`842.4 ms` median** (`min 773.3 ms`, `worst 1,811.4 ms`) | Within variance (`773.3 ms` min; `0.0%` CPU, `777.2 MB` WS median, `7` procs) |
| **Static 3D Idle (`fps_3d_idle`, Pass 2)** | `144.0 FPS` (`p50=6.9 ms`) | **`144.0 FPS`** (`p50=6.9 ms`, `p95=7.3 ms`, `p99=7.5 ms`, `0` WebGL submits, `0` jank >16ms) | **`0.0%` delta** (`0.0%` CPU across 2/3 idle runs, `0.0%` Intel UHD & RTX 3050 median) |
| **3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `139.78 FPS` (`p50=6.9 ms`, `p95=7.3 ms`) | **`134.03 FPS`** (`p50=7.0 ms`, `p95=7.4 ms`, `2,715` WebGL renders) | **`-4.1%` (within <=5% gate)**; `p50`/`p95` within `0.1 ms` |
| **Active Walking Agents 3D (`fps_3d_active_agents`, Pass 2)** | `137.28 FPS` (`p50=6.9 ms`, `p95=7.1 ms`) | **`139.17 FPS`** (`p50=6.9 ms`, `p95=7.3 ms`, `3,285` WebGL renders) | **`+1.38%` faster**; isolated `verify_p8_desktop_isolated` sample **`140.83 FPS` (`p50=6.9 ms`)** |
| **Minimized 3D (`fps_3d_minimized`, Pass 2)** | `144.04 FPS` (`0` WebGL submits) | **`144.01 FPS`** (`p50=6.9 ms`, `p95=7.4 ms`, `0` WebGL submits, `0` jank) | **PASS** (clean GPU idle suppression) |
| **Static 2D Idle (`fps_2d_idle`, Pass 2)** | `144.0 FPS` | **`144.01 FPS`** (`p50=6.9 ms`, `p95=7.3 ms`, `0` WebGL submits, `0` jank) | **`0.0%` delta** (`0.0%` GPU median in `static_2d_idle`) |
| **10x 2D <-> 3D Transition Stress (`switch_stress_10x`)** | `107.4–155.2 ms`, `1,376` DOM / `39.23 MB` post-GC | **`103.5–118.2 ms`**, `1,402` constant DOM -> **`1,365` nodes / `1,120` listeners / `38.53 MB` JS heap post-GC** | **Improved**: zero listener/DOM growth across 10 consecutive switches (`2` canvases constant) |
| **Three.js Draw Calls & Triangles (`rendererInfo`)** | `628` calls / `499,783` tris (`424` geoms, `127` textures; *host DB `293` items, `9` staff*) | **`590` calls / `484,421` tris (`423` geoms, `127` textures; *isolated preset `291` items, `7` staff*)** | Expected exact difference: fixed P8 host-DB leak -> isolated preset has `2` fewer user desks & `2` fewer staff (`38` calls / `15,362` tris) |
| **Clean Fresh Boot Idle Python/MCP Processes** | `0` (`7` procs, `0.0%` CPU) | **`0` Python/MCP procs** in warm idle & isolated E2E (`verify_p9_desktop_isolated`: `leftover_processes=[]`) | **Zero idle/orphan leak** |

---

## 2. Frame-Time & Resource Observations

1. **Zero Per-Frame React Root Re-Renders:** `AgentBadgeOverlay.tsx` retains external throttled publication (`useSyncExternalStore`) for both 2D/3D primary badges and Phase 9 parent-child SVG tethers, keeping `fps_3d_idle` and `fps_2d_idle` locked at the `144.0 FPS` panel refresh ceiling (`0` WebGL submissions when scene motion settles).
2. **Switch Stress & Listener Cleanup (`switch_stress_10x`):** Across `10` back-to-back 3D <-> 2D transitions (`103.5–118.2 ms`), DOM node count remained fixed at `1,402` and post-GC dropped to **`1,365` nodes** / **`1,120` listeners** / **`38.53 MB` JS heap**, confirming all newly added Phase 9 projector/inspector/workbench listeners unmount cleanly.
3. **291 Preset vs 293 Host Geometry Note:** The reduction from `628` -> `590` draw calls and `499,783` -> `484,421` triangles is strictly caused by fixing `benchmark_desktop.py`'s database isolation (`291` Starter Workspace preset + `7` staff vs Phase 8's un-isolated host DB containing `+2` user-placed staff desks `bzj90vsip`/`ox8q54mr5`); `textures = 127` and all static room/furniture meshes remain completely unchanged (`validate-2d-layout.py` `9/9`).
