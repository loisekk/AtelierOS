# AtelierOS Phase 10.1 (M4.1) — Benchmarks & Forensic Analysis

**Hardware:** Windows 11 Home (26H2), 12th Gen Intel Core i5-12450HX, 16 GB RAM (81–87% occupied during session), NVIDIA GeForce RTX 3050 6GB Laptop GPU + Intel UHD Graphics.  
**Isolation:** All runs used `--features test-isolation` executables with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` and temp `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER`.

---

## 1. Three-Run Benchmark History (`scripts/benchmark_desktop.py --runs 3`)

Source files: `test-results/p10_1-baseline-benchmark.json` (P10 baseline), `test-results/p10_1-post-benchmark.json` (P10.1 with composer blur), `test-results/p10_1-final-benchmark.json` (P10.1 without composer blur, *before* removing the `12 s` passive CLI probe timer).

| Metric | P10 Baseline (`p10-iso.exe`) | P10.1 Mid (`post`, w/ blur) | P10.1 Pre-tweak (`final`, no blur) | Notes |
|---|---:|---:|---:|---|
| `fps_3d_idle` (rAF / WebGL submits) | `144.01` / `0` | `144.01` / `0` | **`144.02` / `0`** | `p50=6.9 ms`, `p95=7.2 ms`, `0` jank >16ms |
| `fps_2d_idle` (rAF / WebGL submits) | `144.00` / `0` | `144.02` / `0` | **`143.80` / `0`** | `p50=6.9 ms`, `p95=7.2 ms`, `0` jank >16ms |
| `fps_3d_minimized` (rAF / WebGL submits) | `143.68` / `0` | `144.01` / `0` | **`143.68` / `0`** | `0.0%` CPU / GPU |
| `fps_3d_drag` (Pass 2, after `15.8 s` settle) | `133.52` (`p50=6.9`, `webgl=2700`) | `64.40` (`p50=13.9`, `webgl=2565`) | `69.14` (`p50=13.8`, `webgl=2685`) | Half-rate VSync during `12 s` CLI probe burst — see §2 |
| `fps_3d_active_agents` (Pass 2) | `138.88` (`p50=6.9`, `webgl=3315`) | `62.90` (`p50=13.9`, `webgl=2670`) | `60.43` (`p50=13.9`, `webgl=2670`) | Half-rate VSync during probe burst — see §2 |
| `static_2d_idle` Working Set | `914.8 MB` (`8` procs) | `910.1 MB` (`8` procs) | **`759.5 MB` (`7` procs)** | `-155.3 MB` RAM, `0.0%` CPU |
| `minimized` Working Set | `737.4 MB` (`0.0%` CPU) | `727.3 MB` (`0.0%` CPU) | **`719.7 MB` (`0.0%` CPU)** | `-17.7 MB` RAM |
| `switch_stress_10x` pre-GC listeners | `2,691 -> 3,987` (`+1,296`) | — | **`2,178 -> 1,797` (`-381`)** | Net negative pre-GC churn |
| `switch_stress_post_gc` JS heap | `38.04 MB` (`1,201` listeners) | — | **`36.77 MB` (`1,086` listeners)** | `-1.27 MB`, `-115` retained listeners |
| Cold startup `t_window_visible_ms` (uncontrolled) | `2,183.8 ms` | `2,604.3 ms` | `2,638.3 ms` | Host RAM/thermal drift — see §3 controlled A/B |
| Warm startup `t_window_visible_ms` (uncontrolled) | `834.7 ms` | `984.3 ms` | `986.3 ms` | Host RAM/thermal drift — see §3 controlled A/B |
| `boot_10s` warm CLI subprocesses | `agy.exe`, `conhost.exe` | `agy.exe`, `node.exe`, `opencode.exe`, `conhost.exe` | **`None`** (`main_rust` + `webview_*` only) | Cold still caught `opencode.exe` at ~12.9 s before `12 s` timer was removed |
| Terminal open WebGL delta (`1.5 s`) | Continuous | **`0`** | **`0`** | Verified in `verify_p10_1_desktop_isolated.py` |
| Scene parity (`three_info`) | `590` calls / `484,421` tris | `590` calls / `484,421` tris | **`590` calls / `484,421` tris** | `423` geometries, `127` textures, `291` items, `139` seats |
| Binary size (`test-isolation`) | `16,325,632` B | — | **`16,117,760` B** | **`-207,872` B** (`vendor-pdf` `630.14 kB` eliminated) |

---

## 2. Root-Cause `ForensicProfiler` Comparison (`task-338`)

Measured directly with `window.atelierEngine.enableForensics(true)` at `1920x1079`, `dpr=1`, dragging **before** the `12 s` passive CLI probe timer fired:

| Stage | `P10_BASE` Drag | `P10_1_FINAL` Drag | `P10_BASE` Active | `P10_1_FINAL` Active |
|---|---:|---:|---:|---:|
| External rAF FPS | `116.41` (`p50=6.9 ms`) | **`120.41` (`p50=6.9 ms`)** | `137.04` (`p50=7.0 ms`) | `135.37` (`p50=6.9 ms`) |
| `webglRendersSubmitted` | `137` | `141` | `161` | `160` |
| `frame_total` mean / p50 | `9.258` / `6.300 ms` | **`8.516` / `5.600 ms`** | `27.058` / `5.400 ms` | `27.704` / **`5.100 ms`** |
| `gpu_render_clean` mean / p50 | `6.673` / `4.494 ms` | **`5.858` / `4.503 ms`** | `5.716` / `4.940 ms` | `5.829` / `4.940 ms` |
| `neural_brain` mean | `0.012 ms` | **`0.011 ms`** | `0.009 ms` | `0.014 ms` |
| `agent_total` mean | `0.238 ms` | **`0.228 ms`** | `0.238 ms` | `0.258 ms` |
| `room_labels` mean | `0.018 ms` | **`0.011 ms`** | `0.002 ms` | `0.005 ms` |
| `pass_render_shadow_cpu` max | — | — | `3,406.0 ms` (pre-existing) | `3,498.6 ms` (pre-existing) |

**Root causes identified:**
1. The `+15%` Brain scale, `OfficeCommandComposer`, and Room Label decoupling added **zero** frame-time regression (`frame_total` actually dropped `9.258 -> 8.516 ms`).
2. Half-rate VSync (`p50 = 13.8–13.9 ms`) in the `p10_1-final` `benchmark_desktop.py` run coincided with the `12 s` passive `probeCliRuntimes(false)` timer firing right at `t ≈ 14–16 s` (and `opencode.exe` appearing at the tail of `boot_10s`). That timer has now been **removed completely** (strictly on-demand CLI probing) and compiled into `test-results/bin/atelier-os-p10_1-iso.exe` (`15:28:08`).
3. Both P10 and P10.1 share a pre-existing **`~3.4–3.5 s` first-standup shadow-map refresh stall** (`pass_render_shadow_cpu` max) logged as a Phase 10.2 optimization item.

---

## 3. Controlled Back-to-Back Startup A/B (`task-376`)

Measured back-to-back on identical host state (`3` cold + `3` warm runs each, temp isolated dirs):

| Binary | Cold Runs (ms) | Cold Median | Warm Runs (ms) | Warm Median |
|---|---|---:|---|---:|
| `P10_BASE` (`atelier-os-p10-iso.exe`) | `[2914.7, 2722.7, 2519.4]` | `2,722.7 ms` | `[1568.5, 1578.4, 1558.4]` | `1,568.5 ms` |
| `P10_1_CUR` (`atelier-os-p10_1-iso.exe`) | `[2480.4, 2874.5, 2354.4]` | **`2,480.4 ms` (`-8.9%`)** | `[1138.1, 1146.6, 1074.3]` | **`1,138.1 ms` (`-27.4%`)** |

*Note: Post-tweak 3-run `benchmark_desktop.py` rerun (confirming zero `opencode.exe` in cold `boot_10s` and restored `133–139 FPS` drag/active) is pending the user closing their active `cargo run` debug window (PID `19440`).*
