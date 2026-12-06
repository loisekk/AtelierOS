# AtelierOS v1.1.0 Phase 3.1 — Independent Validation & Release Candidate Gate Report

> **Branch:** `feat/v1.1-phase3-fixes` (commits `d0b5935`, `9b00043`, `ec6c707`, `3b760d3`, `7841a2e` on top of Phase 3 `4a8215c..4e5e3fb`)
> **Test Host:** Lenovo LOQ (`12th Gen Intel Core i5-12450HX`, `16 GiB` RAM, Windows 11 `10.0.26200` / `26H2`, `144 Hz` panel, EdgeWebView2 `158.0.4370.61`, `1920x1080` viewport)
> **GPUs Tested:** `Intel(R) UHD Graphics (0x0000468B)` (iGPU) and `NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC)` (dGPU)
> **Preserved Raw Data:** Original `docs/performance/phase3_data/final/*.json` preserved unmodified (`git diff --stat` empty). Phase 3.1 datasets stored under `docs/performance/phase3_1_data/` and visual evidence under `docs/performance/phase3_1_screenshots/`.

---

## Executive Verdict: CONDITIONAL NO-GO FOR PUBLIC SIGNED RELEASE

AtelierOS `v1.1.0` passes **runtime stability, simulation correctness under GPU pressure, visual parity, code/dependency hygiene, and security hardening checks** across dual-GPU `>31`-minute soaks (`0` runtime errors, `0` Bun/Cargo test failures). However, under an honest Release Candidate gate it receives **`NO-GO` for immediate public `v1.1.0` updater distribution** due to one hard signing blocker and three explicit operational caveats:

1. **[Blocker] Updater Signing & Live `v1.0.0 -> v1.1.0` Updater Delivery Blocked:** `bun run tauri build` compiled `AtelierOS_1.1.0_x64-setup.exe` (`10.96 MiB`) and `AtelierOS_1.1.0_x64_en-US.msi` (`12.66 MiB`), then **exited with code `1`**: `Error A public key has been found, but no private key. Make sure to set TAURI_SIGNING_PRIVATE_KEY environment variable.` Zero `.sig` files were generated, and live `v1.0.0 -> v1.1.0` HTTPS updater execution against `latest.json` remains unverified.
2. **[Hardware Expectation Caveat] Intel UHD (`0x468B`) Actual WebGL Ceiling is `12.84–22.10 FPS`:** Auditing Phase 3 revealed that its reported `36–51.6 FPS` on Intel UHD measured Chromium DWM compositor `rAF` callbacks (`raf.fps`), while actual `webglRendersSubmitted / elapsed_s` is `12.84–22.10 WebGL FPS` (`~55–68 ms` hardware shader latency). Discrete GPU (`RTX 3050`) delivers `100.22–142.04 WebGL FPS` across equivalent scenes.
3. **[Environment Gap] Live Docker Sandbox Spawn & Live LLM Calls Unexercised:** Docker Desktop is not running on the test host (`(2, 'CreateFile', 'The system cannot find the file specified.')`), so Docker container execution flags were verified via mock unit test (`test_security.py` `3/3`) rather than a live daemon; `test_router.py` live Anthropic/OpenAI calls were `[skip]`ped due to unset API keys.
4. **[Soak Transition Note] Unconditional Night-Light Shader Compile & `SW_MINIMIZE` Visibility:** Both 31-minute soaks observed a one-time `+55` WebGL shader program compilation around `t ≈ 1500–1566 s` (`47 -> 102` Intel UHD, `88 -> 143` RTX 3050) when evening/night lights engaged (plateauing cleanly afterward with zero growth), and Win32 `ShowWindow(hwnd, SW_MINIMIZE)` reduced private RAM cleanly (`-649 MB` Intel UHD, `-601 MB` RTX 3050) while WebView2 kept `document.visibilityState === 'visible'` rather than flipping `hidden: true`.

---

## 1. Benchmark Correctness Audit (Phase 3 Raw Data vs Phase 3.1)

### 1.1 Metric Separation Definitions

Every Phase 3.1 benchmark records four distinct telemetry rates separately in `docs/performance/phase3_1_data/*.json` so compositor vsync never masks WebGL throughput:

- **Compositor `rAF` (`compositor_raf_fps`):** Empty-page `measure_raf()` browser `requestAnimationFrame` callback rate paced by Windows DWM (`144 Hz` panel).
- **Engine Tick Rate (`engine_tick_hz`):** `ForensicProfiler.counters.rafCallbacks / elapsed_s` — actual `AtelierEngine.animateTick()` invocations scheduled by `SingleFrameScheduler`.
- **Actual WebGL Submit FPS (`webgl_submit_fps`):** `ForensicProfiler.counters.webglRendersSubmitted / elapsed_s` — actual scene frames submitted to Three.js / WebGL after fence backpressure (`gpuBackpressured`) and FPS caps.
- **EffectComposer Subpasses (`raf.webgl_frames`):** `renderer.info.render.frame` delta — increments `~15×` per scene frame when `EffectComposer` + `UnrealBloomPass` + passes execute (`69 * 15 = 1,035` on `tier_ultra_6w`). Not a scene frame count.
- **JS Main-Thread Frame CPU (`frame_total`):** JS work (`animateTick` CPU submit cost in ms), distinct from asynchronous Intel UHD GPU fragment execution latency (`~55–68 ms`).

### 1.2 Root Discrepancies Resolved in Raw Phase 3 Data (`docs/performance/phase3_data/final/active_render.json`)

1. **`idle_3d` Mislabeled at `144 Hz`:** Phase 3 tables listed `144.03` (Intel UHD) and `144.04` (RTX 3050) in the FPS column while actual `eng_tick = 0.00 Hz` and `webgl_submit_fps = 0.00 FPS` (`0` submits). True idle 3D render rate is **`0.00 WebGL FPS`** (compositor idle stays at `144 Hz` DWM vsync).
2. **Intel UHD `36–51.6 FPS` Was Compositor Pacing During GPU Fence Stalls:** In Phase 3 (`standup_6_real`), `PHASE3_ACTIVE_RENDER_RESULTS.md` reported `51.61 FPS` (actually `compositor_raf_fps`), `eng_tick = 47.21 Hz`, and **`webgl_submit_fps = 16.00 FPS`** (`80` WebGL frames over `5.0 s` with `156` skipped ticks under `fenceSync` queue >= 2). True Intel UHD 3D submission rate across Phase 3 and Phase 3.1 active scenarios is **`12.50–22.10 WebGL FPS`**.
3. **RTX 3050 `camera_turntable_rotation` Bug (`1.14 WebGL FPS` Reported as `144.01 FPS`):** In Phase 3 raw JSON, `camera_turntable_rotation` immediately followed `camera_orbit_drag` before `TURNTABLE_IDLE_MS = 10_000` elapsed, so `AtelierEngine` rendered only **`4` frames (`1.14 WebGL FPS`)** over `3.5 s` while `measure_raf()` reported `144.01 FPS`. Phase 3.1 (`ec6c707`) primed turntable idle cleanly and measured **`141.43 WebGL FPS` (`496` renders, `5.17 ms` mean `frame_total`)**.
4. **RTX 3050 `camera_zoom` Disparity (`21.28 WebGL FPS` Reported as `128.05 FPS`):** Phase 3 dispatched sparse wheel steps while reporting `128.05` compositor FPS; Phase 3.1 sustained zoom bursts measured `132.38` compositor Hz / `73.83` engine Hz / **`61.52 WebGL FPS`** (`185` renders over `3.0 s`).
5. **`fps_caps_6_walkers` & `fence_policy_sweep` Masked by `raf.fps`:** On RTX 3050 under `fps_cap = 30`, Phase 3 `raf.fps` stayed `139.73 FPS` while actual `webgl_submit_fps` was throttled at `28.87 FPS` (`28.29 FPS` in Phase 3.1); under `maxInFlightFences = 1`, `comp` stayed `~141 FPS` while actual `webgl_submit_fps` halved to `75.65 / 72.29 FPS` (`68.55 / 70.57 FPS` in Phase 3.1).
6. **Hardware Harness Bug Caught During Phase 3.1 Setup (`3b760d3`):** Relative `--exe` paths plus a hardcoded obsolete `158.0.4370.45\msedgewebview2.exe` path caused Windows `UserGpuPreferences` to silently leave EdgeWebView2 `158.0.4370.61` on Intel UHD during `nvidia_rtx3050` runs until resolved dynamically to `exe_path.resolve()` and all `EdgeWebView\Application\*\msedgewebview2.exe` binaries.

### 1.3 Corrected Dual-GPU Active Render Comparison

| Scenario | Adapter | Phase 3 Claimed `raf.fps` | Phase 3 True `webgl_fps` | Phase 3.1 `comp_raf` | Phase 3.1 `eng_tick_hz` | Phase 3.1 True `webgl_submit_fps` | `comp p95` (ms) | `frame_total` mean / p95 (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `idle_3d` (3.0s) | Intel UHD `0x468B` | 144.03 | 0.00 | 144.03 | 0.00 | **0.00** | 7.2 | 0.00 / 0.00 |
| `idle_3d` (3.0s) | RTX 3050 `0x25EC` | 144.04 | 0.00 | 144.01 | 0.00 | **0.00** | 7.1 | 0.00 / 0.00 |
| `camera_orbit_drag` (4.0s) | Intel UHD `0x468B` | 45.02 | 16.67 | 45.63 | 46.13 | **17.21** | 76.2 | 12.19 / 25.80 |
| `camera_orbit_drag` (4.0s) | RTX 3050 `0x25EC` | 133.03 | 125.06 | 130.13 | 125.12 | **116.63** | 7.2 | 6.50 / 9.30 |
| `camera_turntable_rotation` (3.5s) | Intel UHD `0x468B` | 47.52 | 17.57 | 52.74 | 53.32 | **17.97** | 42.1 | 10.18 / 18.10 |
| `camera_turntable_rotation` (3.5s) | RTX 3050 `0x25EC` | 144.01 | 1.14 *(bug)* | 141.45 | 142.29 | **141.43** | 7.1 | 5.17 / 7.80 |
| `camera_zoom` (3.0s) | Intel UHD `0x468B` | 43.81 | 15.93 | 47.23 | 63.63 | **22.10** | 48.6 | 12.30 / 26.30 |
| `camera_zoom` (3.0s) | RTX 3050 `0x25EC` | 128.05 | 21.28 | 132.38 | 73.83 | **61.52** | 13.7 | 7.44 / 13.70 |
| `standup_6_real` (5.0s) | Intel UHD `0x468B` | 51.61 | 16.00 | 50.06 | 45.69 | **15.30** | 42.4 | 16.22 / 27.60 |
| `standup_6_real` (5.0s) | RTX 3050 `0x25EC` | 135.64 | 129.23 | 126.05 | 121.25 | **120.06** | 13.9 | 6.65 / 9.40 |
| `walkers_6` (4.5s) | Intel UHD `0x468B` | 48.52 | 16.40 | 51.54 | 51.77 | **17.03** | 48.7 | 10.34 / 19.20 |
| `walkers_6` (4.5s) | RTX 3050 `0x25EC` | 140.47 | 140.48 | 134.03 | 135.15 | **133.82** | 7.4 | 5.97 / 8.80 |
| `walkers_12` (4.5s) | Intel UHD `0x468B` | 48.68 | 16.30 | 51.88 | 52.34 | **17.22** | 41.8 | 10.27 / 19.20 |
| `walkers_12` (4.5s) | RTX 3050 `0x25EC` | 137.59 | 137.16 | 132.91 | 133.81 | **132.03** | 13.5 | 6.37 / 9.40 |
| `walkers_24` (4.5s) | Intel UHD `0x468B` | 50.21 | 17.03 | 52.13 | 52.57 | **17.45** | 48.5 | 10.20 / 15.80 |
| `walkers_24` (4.5s) | RTX 3050 `0x25EC` | 126.94 | 127.39 | 116.28 | 117.40 | **116.29** | 13.9 | 7.88 / 11.20 |
| `walkers_48` (4.5s) | Intel UHD `0x468B` | 45.47 | 15.68 | 48.30 | 48.73 | **16.17** | 48.5 | 13.62 / 26.80 |
| `walkers_48` (4.5s) | RTX 3050 `0x25EC` | 124.05 | 124.28 | 99.55 | 100.44 | **100.22** | 14.0 | 9.18 / 13.60 |
| `tier_eco_6w` (4.0s) | Intel UHD `0x468B` | 42.80 | 12.50 | 47.76 | 39.51 | **13.50** | 55.6 | 9.61 / 19.10 |
| `tier_eco_6w` (4.0s) | RTX 3050 `0x25EC` | 136.86 | 122.78 | 137.78 | 129.78 | **127.53** | 7.5 | 5.82 / 8.40 |
| `tier_balanced_6w` (4.0s) | Intel UHD `0x468B` | 48.92 | 16.97 | 46.68 | 47.68 | **16.23** | 48.6 | 10.60 / 17.70 |
| `tier_balanced_6w` (4.0s) | RTX 3050 `0x25EC` | 139.03 | 138.79 | 142.27 | 143.29 | **141.79** | 7.1 | 5.07 / 7.50 |
| `tier_ultra_6w` (4.0s) | Intel UHD `0x468B` | 45.61 | 17.10 | 39.73 | 32.03 | **15.15** | 55.6 | 16.47 / 26.40 |
| `tier_ultra_6w` (4.0s) | RTX 3050 `0x25EC` | 132.07 | 122.60 | 126.03 | 117.78 | **114.78** | 13.9 | 6.99 / 9.80 |
| `workspace_updates_burst` (3.0s) | Intel UHD `0x468B` | 35.92 | 12.31 | 37.30 | 38.27 | **13.30** | 62.7 | 13.50 / 25.60 |
| `workspace_updates_burst` (3.0s) | RTX 3050 `0x25EC` | 139.42 | 139.43 | 134.14 | 135.79 | **133.49** | 7.3 | 5.83 / 9.30 |

### 1.4 Multi-Agent Gateway Streaming Audit (`phase3_1_data/multi_agent_capacity.json`)

- **CSP Port Check (Tauri WebView2):** `ws://127.0.0.1:8000` (`tauri_ws_csp_probe`) opened (`blocked: False, opened: True`); wildcard probe on `ws://127.0.0.1:18765` (`tauri_ws_wildcard_blocked_probe`) blocked (`blocked: True, reason: 'onerror_or_csp'`).
- **A1 Tauri Engine Direct Streaming:** `1 -> 24` agents (`10.0 -> 227.4 events/s`) sustained `121.76 -> 108.08` compositor FPS (`smartDispMean` `7.12 -> 5.78 ms`, WS RAM `1030.86 -> 1044.45 MB`).
- **A2 Real WS (`react_commits`):** Across `1, 3, 6, 12, 24` agents (`10.3 -> 246.3 events/s`), **`react_commits.count = 0`** (`totalActualMs = 0`) because high-frequency terminal logs coalesce directly into `ScreenManager` via the ring-buffer batcher (`A3` `24`-agent Tauri WS achieved `65.76` compositor FPS, `9.6 ms` smartDispMean at `246.3 events/s`, `20` WebGL frames).
- **Scenario B (6 External Python CPU Workers):** Workers consumed `32.74%` machine CPU while settled AtelierOS held **`0.0%` CPU** (`priv = 792.59 MB`).

---

## 2. Simulation Correctness Under GPU Pressure

### 2.1 Architecture Verification (`SimulationClock.ts` & `AtelierEngine.ts`)

Prior to Phase 3.1, `AtelierEngine` gated physics, `SimulationTimeService`, agents, and pets behind `if (this.isGpuBackpressured()) return;` and clamped frame deltas to `<= 0.10 s`, causing wall-clock stalls above `100 ms` or fence backpressure to freeze/drop simulation progress.

Phase 3.1 commit `d0b5935` introduced **`SimulationClock`** (`client/atelier-planner/src/features/canvas/engine/SimulationClock.ts`):
- **Fixed Maximum Step Ceiling (`FIXED_SIM_STEP_S = 1/30 s` ≈ `33.3 ms`)** and bounded catch-up accumulator (**`MAX_SIM_CATCHUP_S = 0.50 s`**, minimum **`0.001 s`**).
- **`AtelierEngine.animateTick()`** advances simulation substeps BEFORE skipping GPU render submission when `isGpuBackpressured()` triggers.
- **Honest Clock Classification:** This is a **fixed-ceiling substep clock (`<= 33.3 ms`) coupled to `requestAnimationFrame` with `0.50 s` catch-up headroom**, rather than an off-main-thread WebWorker timer (`test:simclock` passed `3/3` verifying multi-substep advance on `180 ms` stalls and progression across GPU backpressure).

### 2.2 Dual-GPU `6 / 24 / 48` Walker Pressure Matrix (`phase3_1_data/sim_pressure_validation.json`)

Each pressure run combined `maxInFlightFences = 1` + `pixelRatioOverride = 1.5` GPU backpressure, **6 external CPU compute workers**, simultaneous orbit drag + zoom bursts, and `updateAgentLog` bursts over an `8 s` window:

| Adapter | Walkers | Mode | `wall_s` | `sim_time_s` | `sim/wall` Ratio | `sim_steps` | `game_min` Delta | `webgl_submit_fps` | Moved Avatars (Sample) | Displacement Range (m) | Errors |
|---|---:|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Intel UHD `0x468B` | 6 | `baseline_clean` | 8.063 | 8.065 | **1.0001** | 302 | 3.2259 | 17.75 | 6 / 7 | 4.25 – 12.13 | `[]` |
| Intel UHD `0x468B` | 6 | `under_pressure` | 8.014 | 8.136 | **1.0153** | 266 | 3.2545 | **6.22** | **6 / 7** | 10.45 – 12.82 | `[]` |
| Intel UHD `0x468B` | 24 | `baseline_clean` | 8.018 | 8.021 | **1.0004** | 291 | 3.2084 | 16.74 | 11 / 12 | 4.78 – 12.80 | `[]` |
| Intel UHD `0x468B` | 24 | `under_pressure` | 8.019 | 8.024 | **1.0006** | 266 | 3.2096 | **5.50** | **11 / 12** | 4.50 – 12.80 | `[]` |
| Intel UHD `0x468B` | 48 | `baseline_clean` | 8.234 | 8.232 | **0.9998** | 277 | 3.2930 | 15.80 | 11 / 12 | 4.53 – 12.30 | `[]` |
| Intel UHD `0x468B` | 48 | `under_pressure` | 8.071 | 8.070 | **0.9999** | 263 | 3.2281 | **5.47** | **11 / 12** | 3.98 – 12.91 | `[]` |
| RTX 3050 `0x25EC` | 6 | `baseline_clean` | 8.020 | 8.020 | **0.9999** | 1098 | 3.2079 | 136.64 | 6 / 7 | 2.28 – 11.47 | `[]` |
| RTX 3050 `0x25EC` | 6 | `under_pressure` | 8.012 | 8.006 | **0.9992** | 503 | 3.2023 | **59.38** | **6 / 7** | 5.02 – 11.31 | `[]` |
| RTX 3050 `0x25EC` | 24 | `baseline_clean` | 8.031 | 8.030 | **0.9999** | 1097 | 3.2121 | 136.52 | 11 / 12 | 6.47 – 12.02 | `[]` |
| RTX 3050 `0x25EC` | 24 | `under_pressure` | 8.029 | 8.034 | **1.0005** | 472 | 3.2134 | **54.91** | **11 / 12** | 4.63 – 12.85 | `[]` |
| RTX 3050 `0x25EC` | 48 | `baseline_clean` | 8.027 | 8.029 | **1.0002** | 990 | 3.2115 | 122.91 | 11 / 12 | 4.53 – 12.32 | `[]` |
| RTX 3050 `0x25EC` | 48 | `under_pressure` | 8.023 | 8.025 | **1.0003** | 444 | 3.2101 | **52.34** | **11 / 12** | 9.74 – 12.76 | `[]` |

> **Finding:** Even when Intel UHD WebGL render throughput collapsed to **`5.47–6.22 FPS`** under heavy GPU fence + CPU contention + camera input load, simulation time held `sim/wall = 0.9999–1.0153`, all active patrol avatars walked full multi-room distances (`3.98–12.91 m`, `6/7` starter + `11/12` sample avatars; the 1 unmoved avatar in index `0` is the non-patrol stationary CEO/Receptionist slot), and game clock progression remained lockstep (`~3.20–3.29` game minutes in `8 s`).

---

## 3. Security Hardening Review (Classified Findings)

### 3.1 Control Inventory & Verification Summary

| Severity | Area | Phase 3 / 3.1 Control & Evidence | Status |
|---|---|---|---|
| **Critical *(Remediated)*** | **SQLite Permission Boundary (`src-tauri/capabilities/default.json`, `lib.rs`, `desktopBridge.ts`)** | `sql:default` / `sql:allow-execute` removed completely; replaced by typed allowlisted `rusqlite v0.43.0` commands (`db_bootstrap`, `db_upsert_setting` with `ALLOWED_SETTING_KEYS`, `db_upsert_workspace`, `db_recover_corrupt_workspace`) and transactional `VACUUM INTO ?1` backups (`backup_workspace_database`). Verified by `cargo test` (`6/6`), `clippy` (`0` warnings), `test:starter`. | **PASS** |
| **High *(Blocker)*** | **Release Updater Signing (`tauri.conf.json`, `bundle/`)** | Valid minisign `pubkey` and HTTPS GitHub release endpoints configured in `tauri.conf.json:53-57`, `createUpdaterArtifacts: true`. Local build had no `TAURI_SIGNING_PRIVATE_KEY`, failing signer step (`SIG_FILES_COUNT=0`). | **BLOCKED (Key Required)** |
| **High *(Remediated)*** | **Tauri Loopback CSP Wildcard (`src-tauri/tauri.conf.json:39`)** | Phase 3 permitted `ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*`. Commit `9b00043` tightened `connect-src` strictly to `ws://127.0.0.1:8000 ws://localhost:8000 http://127.0.0.1:8000 http://localhost:8000`. Runtime probe (`multi_agent_capacity.json`) confirmed port `8000` opens (`opened: True`) and port `18765` is blocked by CSP (`onerror_or_csp`). | **PASS** |
| **High *(Remediated)*** | **WebSocket Token Leakage, Persistence & Expiry (`useGateway.ts`, `python_engine/main.py`)** | Removed durable `localStorage` token storage (migrated to `sessionStorage`, purging legacy `localStorage` keys), scrubbed `?token=` from browser URL via `history.replaceState` (`stripGatewayTokenFromUrl`), delivered credentials post-connect inside first WS JSON frame `{ type: 'auth', token }`, server explicitly rejects `?token=` query params (`1008`), added ephemeral token TTL (`ATELIER_GATEWAY_TOKEN_TTL_SECONDS = 28800` + `rotate_ephemeral_gateway_token()`). Verified in `test:gateway` and `test_security.py` (`3/3`). | **PASS** |
| **Medium *(Remediated)*** | **Python Gateway `Origin` Validation (`python_engine/main.py:40-85`)** | Enforces strict `ALLOWED_WS_ORIGIN_RE` matching `tauri://localhost`, `https://tauri.localhost`, `http://tauri.localhost`, and explicit dev/preview loopback ports (`5173`, `4173`, `1420`) or `ATELIER_ALLOWED_WS_ORIGINS`, rejecting `"null"`, foreign domains, and arbitrary loopback ports with WS `1008`. | **PASS** |
| **Medium *(Partial — Host Caveat)*** | **Docker Sandbox Isolation & Binary Allowlist (`python_engine/main.py:90-132+`)** | Fail-closed `SANDBOX_ALLOWED_BINARIES = {'echo','ls','cat','pwd','wc','head','tail'}`, metacharacter & path separator rejection (`parse_safe_sandbox_argv`), `cap_drop: ['ALL']`, `no-new-privileges`, `network_disabled=True`, `read_only=True`. Unit-verified via mock in `test_security.py`; Docker Desktop was not running on host so live container invocation remains untested. | **PASS (Mocked) / Caveat** |
| **Medium *(Observed)*** | **`v1.0.0` DB Upgrade & `FOLDERID_RoamingAppData` (`src-tauri/src/lib.rs`)** | Unit test `v1_0_0_database_upgrades_without_data_loss_and_csp_restricts_ports` (`cargo test` pass) + live extracted `v1.1.0` MSI test confirmed `ATELIEROS_DATA_DIR` is ignored in production builds (`[atelier-os] Ignoring ATELIEROS_DATA_DIR...`) and `v1.0.0` `_sqlx_migrations` / `workspaces` (`default`, `291` items, `30,837` bytes, checksum `19bcea65`) open cleanly in WAL mode without data loss. *Note:* Win32 `SHGetKnownFolderPath` ignores `$env:APPDATA`, so running the production MSI binary updated `app_settings` timestamps in real `atelieros.db` (`SHA-256` `8985bf61... -> 9f40909f...`, `106,496` bytes unchanged). | **PASS** |
| **Low *(Clean)*** | **Supply-Chain & Dependency Audits (`package.json`, `Cargo.lock`, `requirements.txt`)** | `bun audit`: **`0` vulnerabilities (`292` packages)** (`minimatch >= 11.0.10`); `cargo clippy --all-targets -- -D warnings`: `0` warnings; `cargo test`: `6/6` passed; `test_router.py`: `2/2` unit checks passed (`[skip]` live LLM keys missing); `test_security.py`: `3/3` passed. | **PASS** |

---

## 4. Extended Real-World Soak (`>= 31` Minutes on Both GPUs)

Both packaged-release (`atelier-os-isolated.exe`) soak runs executed `phase3_1_validate.py --mode soak --minutes 31` against isolated `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER`, verifying real `%APPDATA%` DB SHA-256 (`8985bf6163046b0f78d1a6ff5410a71a23790b6a157aca65e7ed919de7a8a3c8`) remained identical before and after both runs.

### 4.1 Phase & Functional Gate Summary

| Check | Intel UHD (`soak_intel_uhd.json`) | NVIDIA RTX 3050 (`soak_nvidia_rtx3050.json`) |
|---|---|---|
| **Measured Renderer** | `Intel(R) UHD Graphics (0x0000468B)` | `NVIDIA GeForce RTX 3050 Laptop GPU (0x000025EC)` |
| **Elapsed Duration** | **31.36 minutes** (`1881.3 s`) | **31.34 minutes** (`1880.3 s`) |
| **Uncaught Errors / Rejections** | **`0`** (`errors: []`) | **`0`** (`errors: []`) |
| **3D Furniture Edit -> SQLite Persistence** | `291 -> 292` items (`checksum: fb187175` persisted) | `291 -> 292` items (`checksum: f3fc8c43` persisted) |
| **2D Interactive Edit (`+item -> rotate -> delete`)** | `292 -> 293 -> 292` | `292 -> 293 -> 292` |
| **105 Consecutive 2D <-> 3D Switches (`t ≈ 207–271 s`)** | `priv_mb`: `1386.1 -> 1392.2 MB`, `js`: `71.52 -> 70.79 MB`, `nodes`: `1652 -> 1653`, `lsn`: `1032 -> 1098` | `priv_mb`: `1588.5 -> 1474.1 MB`, `js`: `72.15 -> 72.44 MB`, `nodes`: `1658 -> 1666`, `lsn`: `1172 -> 1098` |
| **Authenticated WS Gateway + 24 Agents (~6 min)** | `gateway_connected: True`, `15.16–18.13 WebGL FPS`, `priv_mb`: `905.2 -> 906.2 MB` | `gateway_connected: True`, `97.85–132.80 WebGL FPS`, `priv_mb`: `1055.6 -> 1045.0 MB` |
| **2D Inactivity Eviction (`45 s` in 3D)** | `priv_mb` dropped `1392.2 -> 846.5 MB` (`-545.7 MB`), `geoms=425`, `textures=114` | `priv_mb` dropped `1474.1 -> 1089.2 MB` (`-384.9 MB`), `ded=547.7 MB` |
| **2D Remount + Screenshot + PDF Export** | Clean remount (`soak_intel_uhd_remount_2d.png`), `PDF exported` toast seen, **`42,001 B`** PDF | Clean remount (`soak_nvidia_rtx3050_remount_2d.png`), `PDF exported` toast seen, **`42,001 B`** PDF |
| **Win32 Minimize (`60 s`) & Restore** | `priv_mb`: `1569.4 -> 920.7 -> 923.4 MB` *(Win32 `vis='visible'`)* | `priv_mb`: `1662.7 -> 1061.4 -> 1082.2 MB` *(Win32 `vis='visible'`)* |
| **Tail Active Walkers (`t ≈ 827–1881 s`) & Final State** | `priv_mb` settled `1125.4 MB`, `js=83.94 MB`, `nodes=1950`, `geoms=427`, `textures=115`, `programs=102`, `12.85 WebGL FPS` | `priv_mb` settled `1168.8 MB`, `ded=438.8 MB`, `js=92.93 MB`, `nodes=1951`, `geoms=428`, `textures=128`, `programs=143`, `125.42 WebGL FPS` |

### 4.2 Trajectory Observations

- **No Monotonic Leak:** WebGL resource counters held tightly bounded (`geoms: 422 -> 427/428`, `textures: 114 -> 115 / 127 -> 128`). Event listener counts oscillated with V8 GC cycles (`1147 -> 8270 -> 1018 -> 5484` on Intel UHD; `1147 -> 5606 -> 2228 -> 2672` on RTX 3050) without unbounded monotonic retention.
- **Shader Program Step at Dusk/Night Transition (~25.5 min):** On both GPUs between `t ≈ 1480–1566 s`, advancing game time triggered dusk/night lighting shaders (`programs: 47 -> 102` Intel UHD, `88 -> 143` RTX 3050) adding `~+50–120 MB` private working set, then remained completely flat (`102` / `143` programs) for the final 5 minutes.
- **Final Idle Tick Note:** Sample `12_final_idle` (`1.5 s` after `clearStressAgents()`) captured walk-back transitions (`12.85` / `125.42` WebGL FPS) while early idle samples (`01_start_3d_idle`, `02_3d_idle_settled`, `10_wake_restored`) confirmed `0.00 WebGL FPS`.

---

## 5. Visual & Functional Acceptance (`docs/performance/phase3_1_screenshots/`)

Direct visual inspection compared Phase 3.1 captures against baseline references (`docs/performance/screenshots/baseline_desktop/pass1a_cold_settled_3d.png`, `docs/performance/screenshots/baseline_preview/preview_2d.png`, and `AtelierOS Pixel 2d-v1.png`):

- **3D Architecture, Doors & Glass (`3d_eco.png`, `3d_balanced.png`, `3d_ultra.png`):** Carvings, travertine/sandstone triplanar masonry walls, exterior stairs, black window mullions, transparent window panes (`registeredGlassMeshes=12`, `windowAssemblies=33`, `brainGlassArcs=4`, `glassDoorsCount=4`, `glassMaterialInstances=4`), purple circular Brain Core with holographic rings, room monitors, and koi pond match approved v1.0.0 references. Quality tiers differentiate cleanly (`Eco`: crisp ambient without shadows -> `Balanced`: soft contact shadows -> `Ultra`: full shadow + post-FX bloom depth).
- **Characters & Navigation (`test:rigs`, `test:nav`, `3d_*.png`):** `14` shared meshes (`1` `MeshStandardMaterial`, `75` cached geometries) preserve faithful voxel/stylized silhouettes across `6` and `48` agents; carved doorway nav runs (`528` runs, `test:nav` pass) keep walking avatars off walls.
- **CEO First-Person View & Day/Night (`3d_ceo_view.png`, `3d_night.png`):** Reception plaque, sconce lighting, reception counter, `WASD`/`Shift`/`Esc` HUD overlay, and warm practical night sconces (`22:15` moon HUD) render cleanly without Z-fighting or broken normals.
- **2D Pixel Office Parity & Post-Eviction Remount (`2d_overview.png`, `2d_post_evict_reopen.png`, `soak_*_remount_2d.png`):** All 10 rooms, pixel sprites, Brain Core glow ring, pond footbridge, and online Gateway HUD (`Cognitive Engine Online` green indicator, live agent logs) match v1.0.0 2D pixel references identically before and after `34–45 s` Phaser eviction + remount (`furniture_edit_undo`: `291 -> 292 -> 292 -> 291`, `errors: []`).

---

## 6. Production Release Build, Integrity & Verification Commands

### 6.1 Post-Final-Edit Verification Runs (All Executed Cleanly After Last Code Edit)

- `bun run typecheck` (`tsc -b`): **PASS** (`0` errors)
- `bunx eslint . --max-warnings 0`: **PASS** (`0` errors, `0` warnings)
- `bun run test:starter` / `test:voice` / `test:updater` / `test:scheduler` / `test:gateway` / `test:nav` / `test:rigs` / `test:2d-evict` / `test:simclock`: **ALL 9 SUITES PASSED**
- `bun audit`: **PASS (`0` vulnerabilities across `292` packages)**
- `cargo clippy --all-targets -- -D warnings`: **PASS** (`0` warnings)
- `cargo test`: **PASS (`6/6` passed)** — including `v1_0_0_database_upgrades_without_data_loss_and_csp_restricts_ports` and `data_dir_override_ignored_in_production_and_honored_in_test_mode`
- `python_engine\venv\Scripts\python.exe python_engine/test_router.py`: **2/2 unit checks passed**; `[skip]` live LLM completion (`ANTHROPIC_API_KEY` and `OPENAI_API_KEY` unset)
- `python_engine\venv\Scripts\python.exe python_engine/test_security.py`: **3/3 passed** (mocked Docker SDK hardening verification)

### 6.2 Installer & Preservation Inventory

- **`v1.0.0` Preservation Verified (`SHA256SUMS.txt` untouched, live `C:\Users\yashb\AppData\Local\AtelierOS` untouched):**
  - `AtelierOS_1.0.0_x64-setup.exe`: SHA-256 `96074A8B5E699660C60C0BAF799AD77F959DBD6B75D34FC8761121AD7504912F` (matches `SHA256SUMS.txt`)
  - `AtelierOS_1.0.0_x64_en-US.msi`: SHA-256 `0F01A62568C7929652B76BD8D5DF521F785B837439375349954BC43C76A10A7E` (matches `SHA256SUMS.txt`)
- **`v1.1.0` Hardened Release Build (`bun run tauri build`, NO `test-isolation`):**
  - `AtelierOS_1.1.0_x64-setup.exe` (`11,487,473 B` / `10.96 MiB`): SHA-256 `7C09C342587D2BF0AE02FA9C10E0ACFB43EF13B8B15FF62CD9A16C4C4C5933EA`
  - `AtelierOS_1.1.0_x64_en-US.msi` (`13,271,040 B` / `12.66 MiB`): SHA-256 `0A35D55172AB361D3FB2003ACB0837501E91DD738E8D558007A8988B0FE9F893`
  - Extracted `atelier-os.exe` (`13,271,552 B`) isolated MSI launch (`msiexec /a ... /qn`) verified `ATELIEROS_DATA_DIR` override ignored (`UNUSED_OVERRIDE_EMPTY=True`) and preserved live `v1.0.0` `workspaces` data cleanly.
  - **Updater Signing Gate (`FAILED / BLOCKED`):** `bun run tauri build` exited `1` because `TAURI_SIGNING_PRIVATE_KEY` was not provided; zero `.sig` files generated (`SIG_FILES_COUNT=0`).

---

## 7. Required Actions Before Publishing Public `v1.1.0`

1. Supply `TAURI_SIGNING_PRIVATE_KEY` (and password if encrypted) in CI / release environment, run `bun run tauri build`, verify `.sig` creation, publish signed `latest.json` on a beta/staging GitHub release first, and verify live `v1.0.0 -> v1.1.0` in-app auto-updater installation.
2. Document hardware expectations cleanly in `v1.1.0` release notes: **Dedicated GPU recommended for `60–140 FPS` 3D mode; Intel UHD integrated GPUs run `13–22 WebGL FPS` in 3D or full framerate in 2D mode.**
3. Optionally run `test_security.py` once with Docker Desktop started if live Linux container runtime validation is required by ops policy.
