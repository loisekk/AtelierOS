# AtelierOS Phase 10 (M4) — Benchmarks & Resource Report

- **Date:** `2026-12-19`
- **Branch / Binary:** `feat/core-engine-phase-10` -> `atelier-os.exe` (`16,325,632` bytes, `bun run tauri build --no-bundle --features test-isolation`)
- **Hardware:** Intel Core i5-12450HX, 15.71 GiB RAM, NVIDIA GeForce RTX 3050 6GB Laptop GPU + Intel UHD Graphics, Windows 11 Home Single Language (`26H2`)
- **Isolation Proof:** `benchmark_desktop.py --runs 3` executed against isolated `ATELIEROS_DATA_DIR` & `WEBVIEW2_USER_DATA_FOLDER`. Host `%APPDATA%\com.atelieros.desktop\atelieros.db` SHA-256 unchanged: `AB053401D719BA61015A4F24B91D010ECD0427C9D2CBE21EF7B1D875775EDB34` before & after (`sha_equal: True`).
- **Raw Artifact:** [p10-benchmark.json](file:///c:/Users/yashb/Desktop/open-agents/test-results/p10-benchmark.json)

---

## 1. Phase 10 vs Phase 9 Desktop Benchmarks (`--runs 3` DevTools Closed + Pass 2 CDP)

| Metric | Phase 9 Baseline | Phase 10 Measured | Delta / Status |
|---|---:|---:|---|
| **Cold Window Visible (`cold_startup`)** | `1,963.2 ms` median (`min 1,945.7`, `worst 1,991.9`) | **`2,670.4 ms` median** (`min 2,451.6`, `worst 3,100.0`) | **`+36.0%` slower** (host RAM 76–89% + initial mount probes; logged in Phase 10.1 backlog) |
| **Warm Window Visible (`warm_startup`)** | `842.4 ms` median (`min 773.3`, `worst 1,811.4`) | **`1,012.2 ms` median** (`min 995.9`, `worst 1,182.0`) | **`+20.2%` median** (lower worst-case `1,182.0` vs `1,811.4`; logged in Phase 10.1) |
| **Static 3D Idle (`fps_3d_idle`, Pass 2)** | `144.0 FPS` (`p50=6.9 ms`, `p95=7.3 ms`) | **`144.02 FPS`** (`p50=6.9 ms`, `p95=7.1 ms`, `p99=7.2 ms`, `max=8.8 ms`, `0` WebGL submits, `0` jank) | **PASS (`0.0%` delta, 144 Hz ceiling)** |
| **3D Orbit Drag (`fps_3d_drag`, Pass 2)** | `134.03 FPS` (`p50=7.0 ms`, `p95=7.4 ms`) | **`132.53 FPS`** (`p50=7.0 ms`, `p95=7.3 ms`, `p99=14.0 ms`, `2,760` WebGL renders) | **PASS (`-1.12%`, within `<=5%` gate)** |
| **Active Walking Agents 3D (`fps_3d_active_agents`)** | `139.17 FPS` (`p50=6.9 ms`, `p95=7.3 ms`) | **`134.29 FPS`** (`p50=6.9 ms`, `p95=7.3 ms`, `p99=13.9 ms`, `3,285` WebGL renders) | **PASS (`-3.51%`, within `<=5%` gate)** |
| **Minimized 3D (`fps_3d_minimized`, Pass 2)** | `144.01 FPS` (`0` WebGL submits) | **`143.68 FPS`** (`p50=7.0 ms`, `p95=7.3 ms`, `p99=7.5 ms`, `0` WebGL submits, `0` jank) | **PASS** |
| **Static 2D Idle (`fps_2d_idle`, Pass 2)** | `144.01 FPS` (`p50=6.9 ms`, `p95=7.3 ms`) | **`144.02 FPS`** (`p50=7.0 ms`, `p95=7.3 ms`, `p99=7.5 ms`, `max=7.7 ms`, `0` WebGL submits, `0` jank) | **PASS (`0.0%` delta, `0.0%` CPU median)** |
| **Three.js Geometry (`rendererInfo`)** | `590` calls / `484,421` tris (`423` geoms, `127` textures) | **`590` calls / `484,421` tris (`423` geoms, `127` textures)** | **PASS (`0.0%` geometry change)** |
| **10x 2D <-> 3D Stress Post-GC (`switch_stress_post_gc`)** | `1,365` nodes / `1,120` listeners / `38.53 MB` JS heap | **`1,407` nodes / `1,307` listeners / `37.99 MB` JS heap** | **PASS heap (`-0.54 MB`);** note pre-GC listeners stepped `2,792 -> 3,816` (`+92`/switch) before collapsing to `1,307` post-GC |
| **Idle Process Footprint** | `7` procs, `0` Python/MCP | **`7` procs (`0` Python, `0` MCP, `0` Whisper/speech)**; `static_3d_idle` `787.3 MB` WS, `0.24%` CPU | **PASS** (transient `agy.exe` `2.5 MB` + `conhost.exe` `6.7 MB` observed only during `warm_startup` async CLI probe) |

*Note on collector noise:* During Pass 1A and Pass 1B, two `typeperf \GPU Engine(*)\Utilization Percentage` subprocess calls hit their `15.0s` timeout under host load (`Thread-19`, `Thread-40`); FPS/frame-time/CPU/RAM/process-tree/integrity checks completed normally (`exit_code=0`).

---

## 2. Local Speech-to-Text CPU Benchmark (Phase 10.5)

Measured offline on CPU using cached `Systran/faster-whisper-tiny` snapshot (`d90ca5fe...`) via `scratch/bench_stt.py`:

| Metric / Utterance | Result | Notes |
|---|---|---|
| **Model Load Time** | `219.6 ms` | Lazy on-demand load only; never loaded at app startup |
| **Resident Memory Delta** | `+79.0 MB` RSS | Unloaded cleanly when voice disabled (`0` idle speech processes) |
| `en__open_project` (`5.69s` audio) | `344.1 ms` inference | Correctly transcribed technical terms `"AtelierOS"` and `"OpenCode"` |
| `auto__hinglish_cmd` (`6.93s` audio) | `1,076.5 ms` inference | Degraded accuracy on synthetic Windows SAPI English voice (`Microsoft David`) reading Romanized Hindi (`'Atlas, Maradisk, TopPA, Rlayer, Wise...'`) |
| `hi__hindi_cmd` | Skipped (`46` bytes) | Windows SAPI on host has no Hindi voice installed (`David en-US`, `Hazel en-GB`, `Zira en-US` only) |

*(Real multilingual Indian English / Hindi / Hinglish microphone recordings remain recommended for future model selection validation — logged in `PHASE_10.1_BACKLOG.md`.)*
