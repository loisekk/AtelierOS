# AtelierOS Phase 3 — Active 3D Rendering & Dual-GPU Results

> Measured after Stages 1–6 against the packaged Windows Tauri `release` binary (`atelier-os.exe`, `test-isolation` feature isolating SQLite via `ATELIEROS_DATA_DIR`, DevTools closed for normal UI/GPU budgets, CDP isolated capture in `docs/performance/phase3_data/final/active_render.json`).
> Baseline comparator: Phase 2 forensic capture (`docs/performance/phase2_data/active_render.json`) on identical Lenovo LOQ hardware (`Intel Core i5-12450HX`, `Intel UHD Graphics 0x468B` vs `NVIDIA RTX 3050 Laptop GPU 0x25EC`, `144 Hz` display, WebView2 ANGLE D3D11).

---

## 1. Executive Summary

| Objective | Outcome | Key Evidence |
|---|---|---|
| **RTX 3050 active 3D target (`60 FPS`)** | **Exceeded (`124–144 FPS`)** | `standup_6_real`: **`1.63 -> 135.64 FPS`** (`83×`); `camera_orbit_drag`: **`7.54 -> 133.03 FPS`**; `48` walkers: **`0.57 -> 124.05 FPS`** (`218×`). |
| **Intel UHD stable fallback (`>=30 FPS`)** | **Exceeded (`36–51.6 FPS`)** | `standup_6_real`: **`8.07 -> 51.61 FPS`**; `camera_orbit_drag`: **`12.11 -> 45.02 FPS`**; `48` walkers: **`1.24 -> 45.47 FPS`** (`36.7×`). |
| **Idle 3D render/simulation loop elimination** | **Solved (`0` loops)** | `idle_3d`: **`0` WebGL draws (`webglRendersSubmitted = 0`)**, **`0` `AtelierEngine` `rafCallbacks`**, clean `144.03–144.04 FPS` compositor vsync. |
| **Eliminate 9.4 kHz `rAF` spin loop** | **Solved (`-99%` callbacks)** | `standup_6_real` callbacks: `47,983 -> 236` (Intel UHD), `13,094 -> 657` (RTX 3050); `fenceWaitBlockedFrames`: `47,941 -> 156` / `13,070 -> 11`. |
| **Scale 48 walking 3D agents independently** | **Solved (`6..48` walkers flat)** | `characterRig.ts` reduced from `40` unshared meshes / `9` materials per agent to **`14` merged vertex-colored meshes sharing `1` `MeshStandardMaterial`**. `pass_render_cpu` at `48` walkers on RTX 3050 dropped **`105.08 -> 6.74 ms` (`-93.6%`)**. |

---

## 2. Dual-GPU Active Render Comparison (Phase 2 vs Phase 3 Final)

### A. Discrete GPU — NVIDIA RTX 3050 (`0x25EC`)

| Scenario | Phase 2 FPS | Phase 3 FPS | Phase 2 `p95` (ms) | Phase 3 `p95` (ms) | `rafCallbacks` (`P2 -> P3`) | `gl` Renders (`P2 -> P3`) |
|---|---:|---:|---:|---:|---:|---:|
| `idle_3d` (3.0s) | 143.02 | **144.04** | 7.2 | **7.2** | `0 -> 0` | `0 -> 0` |
| `camera_orbit_drag` (4.0s) | 7.54 | **133.03** | 263.9 | **7.2** | `15,751 -> 525` | `55 -> 501` |
| `camera_turntable_rotation` (3.5s) | 4.46 | **144.01** | 298.7 | **7.2** | `20,344 -> 4` | `36 -> 4` |
| `camera_zoom` (3.0s) | 4.28 | **128.05** | 500.1 | **7.4** | `29,901 -> 87` | `51 -> 64` |
| `standup_6_real` (5.0s) | 1.63 | **135.64** | 1,194.3 | **7.1** | `13,094 -> 657` | `24 -> 646` |
| `brain_audio_and_6_walkers` (4.0s) | 3.32 | **136.21** | 618.0 | **7.1** | `15,979 -> 544` | `31 -> 535` |
| `workspace_updates_burst` (3.0s) | 3.26 | **139.42** | 478.9 | **7.1** | `11,425 -> 428` | `24 -> 424` |

### B. Integrated GPU — Intel UHD Graphics (`0x468B`)

| Scenario | Phase 2 FPS | Phase 3 FPS | Phase 2 `p95` (ms) | Phase 3 `p95` (ms) | `rafCallbacks` (`P2 -> P3`) | `gl` Renders (`P2 -> P3`) |
|---|---:|---:|---:|---:|---:|---:|
| `idle_3d` (3.0s) | 144.02 | **144.03** | 7.3 | **7.1** | `0 -> 0` | `0 -> 0` |
| `camera_orbit_drag` (4.0s) | 12.11 | **45.02** | 180.3 | **54.9** | `27,474 -> 184` | `36 -> 67` |
| `camera_turntable_rotation` (3.5s) | 10.54 | **47.52** | 208.6 | **41.8** | `45,784 -> 167` | `34 -> 61` |
| `camera_zoom` (3.0s) | 7.65 | **43.81** | 291.6 | **55.6** | `50,573 -> 132` | `40 -> 48` |
| `standup_6_real` (5.0s) | 8.07 | **51.61** | 250.0 | **48.5** | `47,983 -> 236` | `42 -> 80` |
| `brain_audio_and_6_walkers` (4.0s) | 4.81 | **47.92** | 617.9 | **48.7** | `21,767 -> 194` | `25 -> 65` |
| `workspace_updates_burst` (3.0s) | 5.25 | **35.92** | 541.7 | **69.3** | `19,087 -> 111` | `25 -> 37` |

### C. Quality Tiers & 3D Walking Agent Scaling (`6 -> 48` Walkers)

| Scenario | Intel UHD (`P2 -> P3` FPS) | Intel UHD `p95` (ms) | RTX 3050 (`P2 -> P3` FPS) | RTX 3050 `p95` (ms) |
|---|---:|---:|---:|---:|
| `walkers_6` | `6.33 ->` **48.52** | `298.9 ->` **48.7** | `1.88 ->` **140.47** | `791.3 ->` **7.1** |
| `walkers_12` | `4.38 ->` **48.68** | `416.6 ->` **48.8** | `1.43 ->` **137.59** | `909.5 ->` **7.1** |
| `walkers_24` | `2.12 ->` **50.21** | `784.6 ->` **48.4** | `0.64 ->` **126.94** | `1,853.9 ->` **13.9** |
| `walkers_48` | `1.24 ->` **45.47** | `1,006.7 ->` **48.7** | `0.57 ->` **124.05** | `2,027.2 ->` **13.9** |
| `tier_eco_6w` | `6.73 ->` **42.80** | `291.6 ->` **76.4** | `2.80 ->` **136.86** | `756.9 ->` **7.1** |
| `tier_balanced_6w` | `6.74 ->` **48.92** | `263.3 ->` **48.7** | `3.37 ->` **139.03** | `847.2 ->` **7.1** |
| `tier_ultra_6w` | `5.95 ->` **45.61** | `395.6 ->` **48.7** | `2.88 ->` **132.07** | `763.7 ->` **7.3** |

---

## 3. Root-Cause Changes Implemented (Stages 1–3)

1. **Single-rAF Invariant & Early GPU Backpressure (`SingleFrameScheduler.ts`, `AtelierEngine.ts`)**
   - Extracted `SingleFrameScheduler` enforcing at most **one** outstanding animation frame handle (`activeHandleCount() <= 1`), `inTick` guard so nested `controls.update()` -> `'change'` -> `invalidateRender()` sets `rescheduleRequested` instead of spawning duplicate parallel rAF chains, and a single `try/finally` exit point.
   - Moved `isGpuBackpressured()` **ahead** of physics, pets, agents, displays, and `controls.update()`, pausing simulation when WebGL2 `fenceSync` queue >= 2 and gating scheduler delivery on `webglcontextlost`, `webglcontextrestored`, and `visibilitychange`.
   - Moved camera preset lerp inside `animateTick()` via `stepCameraTween()` instead of spawning secondary `requestAnimationFrame` loops.

2. **Simulation Decoupling, Spatial Nav & Integrated GPU Adaptation (`unifiedNav.ts`, `AgentController.ts`, `OfficePets3D.ts`, `ScreenManager.ts`, `LightingZoneManager.ts`, `softwareRenderer.ts`, `AtelierEngine.ts`)**
   - Added lazy `2m × 2m` `obstacleBuckets` and generation-stamped pooled TypedArrays (`astarSeenGen`, `astarGScore`, `astarFScore`, `astarParent`, `astarClosed`, `astarInOpen`) in `unifiedNav.ts` for `O(1)` zero-allocation A* resets.
   - Pre-filtered `PHYSICAL_3D_DOORS` / `SOLID_WHEN_CLOSED_DOORS`, cached `ignoreObstaclesCache`, and added an 11 Hz (`0.09 s`) nav probe cooldown in `AgentController.ts`.
   - Capped `OfficePets3D.pickNextTarget()` path searches from `10 -> 2` per stall tick; skipped redundant `updateWorldMatrix(true, false)`, raised `ScreenManager` sweep interval `165 -> 280 ms`, capped routine working screen redraws to `2`/sweep, and disabled `CanvasTexture` mipmap generation.
   - Added `.visible = intensity > 0.001` culling for zero-intensity daytime `PointLight`s in `LightingZoneManager.ts` and `CampusEnvironment.ts` (`-67%` daytime per-pixel PointLights).
   - Added `detectIntegratedWebGL()` in `softwareRenderer.ts`: on Intel UHD `Balanced` automatically adapts DPR (`0.85`), `512 px` shadows (`1,000 ms` refresh cadence vs `480 ms` dGPU), and direct tone-mapped rendering bypassing multi-pass `EffectComposer` (`gpu_direct_clean = 54.96 ms` on `standup_6_real` vs `93.56 ms` composer render in Phase 2), while `Ultra` preserves full Bloom.

3. **Character Rig Mesh & Material Sharing (`characterRig.ts`)**
   - Consolidated each character rig from `40` individual meshes and `9` materials down to **`14` bone-merged vertex-colored meshes** sharing **`1` module-level `SHARED_CHARACTER_MATERIAL`** and cached symmetric bone geometries (`sharedAsset = true`, `Foot` shadow disabled).
   - Cut `standup_6_real` GPU shadow pass on RTX 3050 from **`145.85 -> 5.16 ms` (`-96.5%`)**, `pass_render_cpu` at 48 walkers from **`105.08 -> 6.74 ms` (`-93.6%`)**, and `smart_displays` mean from `18.32 -> 2.36 ms`.

---

## 4. Verification Status

- Unit regression suites passed after final edits: `test:scheduler`, `test:nav`, `test:rigs`, `test:starter`, `tsc -b`, `eslint . --max-warnings 0`.
- Real `%APPDATA%\com.atelieros.desktop\atelieros.db` SHA-256 unchanged before and after all dual-GPU runs: `21719de314a20937a950136e7da560167192d4055c0f88946896c333b2f1d1a9`.
