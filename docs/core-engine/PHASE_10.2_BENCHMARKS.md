# AtelierOS v2.0.0 (Phase 10.2 Final) — Benchmarks

**Updated:** 2026-12-21  
**Host hardware:** Windows 11 Home Single Language (26H2), 12th Gen Intel Core i5-12450HX, 15.71 GiB RAM, NVIDIA GeForce RTX 3050 6GB Laptop GPU + Intel UHD Graphics, `1920×1080` (`144 Hz`).  
**Isolated binary:** `test-results/bin/atelier-os-v2.0.0-iso.exe` (`16,186,880` B, `FILE_VER=2.0.0`, SHA-256 `6909601CB1DF7F9EF734E293E4766C9ABA010350704B1DA84980C7085D80D725`, `GUARD_EXIT_CODE=78`).

## 1. ConPTY Interactive Echo, Bulk Streaming & Live CLI Matrix

| Metric | Phase 10.1 | `v2.0.0` (Verified) | Notes |
|---|---|---|---|
| **CMD echo (`sgxAB_ECHO`, incl. former swallowed `'s','g','x','A','B'`)** | Broken (chars swallowed) | **`p50 = 0.21 ms`, `p95 = 0.30 ms`** | `p10_2_conpty_interactive_cmd_powershell_python_and_echo_latency` |
| **10,000-line ConPTY stress (`430,131` B)** | `4.49 s` | **`0.520 s` (`7` chunks, max `101,910` B, `~828 KB/s`)** | **8.6× faster**, zero dropped bytes, bounded ring |
| **Live 15 s ConPTY CLI TUI matrix** | `codex` `TERM=dumb` (`192` B) | **`opencode 1.19.6`, `claude_code 2.1.220`, `agy 1.6.1`, `codex 0.177.4`, `qwen_code 0.21.0`** | All 5 `esc=true`, `resize=true`, zero orphans; `gemini_cli` & `aider` `NOT_INSTALLED` |

## 2. Repaired Three-Run Isolated Desktop GUI Benchmark (`test-results/v2_0_0-verified-benchmark.json`, `task-673`)

All three passes (`Pass 1A`, `Pass 2`, and `Pass 1B`) completed cleanly with `host_db_unchanged: true` (`F9840915...2AB06`). `benchmark_desktop.py` was updated to target `[data-testid="topbar-standup-btn"]` (`Start Standup`) and wait for cold Phaser 2D mount + 2 steady rAF frames + `1.5 s` settle before timing `fps_2d_idle`.

| Metric | Phase 10.1 Reference | **`v2.0.0` Final (3-Run)** | Delta / Notes |
|---|---:|---:|---|
| **Cold startup `t_window_visible_ms` (median)** | `2,480.4 ms` | **`2,502.5 ms`** (`[2569.9, 2486.3, 2502.5]`) | `+0.9%` (within noise) |
| **Warm startup `t_window_visible_ms` (median)** | `1,138.1 ms` | **`980.5 ms`** (`[999.3, 980.5, 968.7]`) | **`-13.8%` faster** |
| **Passive CLI subprocesses in `boot_10s` (6/6 runs)** | Cold had `opencode.exe` | **`None` in all 6 runs (`7` procs)** | Zero passive startup probing |
| **`fps_3d_idle` (rAF / 1% low / WebGL / jank)** | `144.02` / — / `0` / `0` | **`144.01` / `135.14` / `0` / `0`** (`p50=6.9`, `p95=7.1`, `max=7.7 ms`, `0.0%` CPU, `740.5 MB` WS) | Refresh ceiling, `0` WebGL submits |
| **`fps_2d_idle` (settled)** | `143.80` / — / `0` / `0` | **`144.02` / `133.63` / `0` / `0`** (`p50=6.9`, `p95=7.2`, `max=7.6 ms`, `0.24%` CPU, `915.8 MB` WS) | Refresh ceiling (cold-mount spike resolved in harness) |
| **`fps_3d_minimized`** | `143.68` / — / `0` / `0` | **`144.02` / `133.69` / `0` / `0`** (`p50=6.9`, `p95=7.1`, `max=7.6 ms`, `0.0%` CPU, `727.5 MB` WS) | Suspended cleanly |
| **`fps_3d_drag` (4 s orbit)** | `133.52` (P10) / `120.41` (forensics) | **`131.78 FPS`** (`p50=7.0`, `p95=13.8`, `p99=14.1`, `max=82.8 ms`, `2,700` renders) | Prior `264 ms` transient spike did **not** recur |
| **`fps_3d_active_agents` (`Start Standup`)** | `138.88` (P10) / `60.43` (P10.1 pre-tweak) | **`123.80 FPS`** (`p50=7.0`, `p95=13.8`, `p99=20.8`, `max=104.2 ms`, `3,165` renders) | `+105%` vs P10.1 pre-tweak; `10.48%` CPU (`8` procs, `917.3 MB` WS) |
| **Terminal foreground WebGL delta (`1.5 s`, E2E `task-668`)** | `0` | **`0`** | Verified in `verify_p10_2_desktop_isolated.py` |
| **10× 2D↔3D switch post-GC** | `1,086` listeners / `36.77 MB` | **`1,539` nodes / `1,113` listeners / `38.30 MB`** | Bounded, zero leak across 10 switches |

## 3. Forensic GPU Spike & First-Standup Shadow Stall (`forensic_v2.py`, `task-590`)
- **3D Drag (`DRAG_FORENSIC`):** `frame_total` **`p50=5.3 ms`, `p95=11.3 ms`, `max=20.6 ms`**; `gpu_render_clean` `p50=4.42 ms`, `max=66.22 ms`, `shadowRefreshTriggers: 0`. The earlier `264 ms` frame spike was a transient GPU/shader warm-up event and did not recur.
- **First Standup (`STANDUP_1_FORENSIC`):** `gpu_render_shadow` `count: 7`, `p50: 6.34 ms`, **`max: 3,459.00 ms`** (`frame_total` `max: 3,817.7 ms`).
- **Second Standup (`STANDUP_2_FORENSIC`):** `gpu_render_shadow` `count: 4`, `p50: 6.41 ms`, **`max: 6.78 ms`** (`frame_total` **`p50=4.2 ms`, `p95=6.9 ms`, `max=10.4 ms`**).
- **Root cause:** One-time cold ANGLE/D3D11 depth-shader compilation inside a fresh empty WebView2 user-data profile (`compileAsync` warms color shaders rather than `PCFShadowMap` depth passes); every subsequent shadow refresh takes `6.3–6.8 ms` (**510× faster**). Left unmodified for `v2.0.0` to avoid risking visual lighting/shadow regressions.
