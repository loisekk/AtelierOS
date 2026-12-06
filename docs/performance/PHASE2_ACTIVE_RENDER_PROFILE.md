# AtelierOS Phase 2 — Active 3D Render Profile (`Intel UHD` vs `NVIDIA RTX 3050`)

**Branch:** `feat/v1.1-performance-desktop-updater`  
**Binary Tested:** Packaged Windows Tauri Release `atelier-os.exe` (`13,509,120 B`, WebView2 `158.0.4370.45`) with gated telemetry (`?forensics=1`, zero overhead when disabled)  
**Raw Datasets:** [`active_render.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/active_render.json), [`wall_proxy_validation.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/wall_proxy_validation.json)  
**Hardware Matrix:**
- **CPU / RAM / OS:** Intel Core i5-12450HX (8+4 cores @ 4.50 GHz), 15.71 GiB RAM, Windows 11 Home (26H2), 1920×1080 panel (`dpr = 1`, native `144 Hz`, tested at `144 Hz` & `60 Hz`).
- **iGPU (`GpuPreference=1;`):** `ANGLE (Intel, Intel(R) UHD Graphics (0x0000468B) Direct3D11 vs_5_0 ps_5_0, D3D11)` — `EXT_disjoint_timer_query_webgl2 = true`, `maxSamples = 8`.
- **dGPU (`GpuPreference=2;`):** `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC) Direct3D11 vs_5_0 ps_5_0, D3D11)` — `EXT_disjoint_timer_query_webgl2 = true`, `maxSamples = 8`.

---

## 1. Executive Verdict

Idle 3D rendering is verified at **0 WebGL submissions** and **`143.0–144.0 FPS` panel responsiveness** (`~0.5–2.6%` CPU). However, active 3D workloads collapse to **`1.6–8.1 FPS`** on **both** the integrated Intel UHD iGPU and the discrete 6 GB RTX 3050 despite the RTX 3050 rasterizing the clean 3D pass **~9.7× faster** (`9.69 ms` vs `93.56 ms`).

Forensic tracing proved that active 3D slowness is **not** a single GLB or post-processing problem—it is caused by **three compounding Phase 1 bottlenecks**:

1. **Exponential `requestAnimationFrame` Spin Bug (CRITICAL — ~9,400–25,000 callbacks/s):** Clearing `this.animFrameId = 0` at the top of `animate()` and then calling `controls.update()` (whose `'change'` listener schedules a rAF via `scheduleAnimateFrame()`) before unconditionally calling `this.animFrameId = requestAnimationFrame(this.animate)` at the bottom of `animate()` spawns parallel uncancelled rAF chains every frame. In `standup_6_real` (`5.0s`), `animate()` fired **`47,983` times** (`47,941` fence-blocked spins) on Intel UHD and **`13,094` times** (`13,070` fence-blocked spins) on RTX 3050. Adding a simple `fps_cap_30/60` early-return guard recovers main-thread responsiveness from **`6.48 -> 26.52 FPS`** on Intel UHD and **`2.19 -> 45.45 FPS`** on RTX 3050 cleanly without changing any shaders.
2. **Fragment / Shadow Pass Dominance on Intel UHD (`gpu_render_clean` `93.56 ms`, `gpu_render_shadow` `112.81 ms`):** Hardware GPU timer queries (`EXT_disjoint_timer_query_webgl2`) prove that `RenderPass` geometry/fragment shading (`>95%` of GPU time) is the sole GPU limiter on Intel UHD, while `UnrealBloomPass` (`2.73 ms`, `2.8%`) and `OutputPass` (`1.85 ms`, `1.9%`) combined cost under `4.6 ms`.
3. **Unbatched Character Rig Draw Calls & Per-Tick Navigation Scanning:** Each avatar built by [`characterRig.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/furniture/factories/characterRig.ts#L418-L495) creates **30 unshared geometries**, **31 individual `Mesh` parts**, and **9 unique `MeshStandardMaterial` instances**. Scaling from `24 -> 48` walking agents spikes `PostFX.render()` CPU submission **7.7×** (`12.98 ms -> 99.60 ms` on Intel UHD; `52.58 ms -> 105.44 ms` at `p95` frame collapse), while [`AgentController.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AgentController.ts#L1030-L1039) + `isPointWalkable` / `runAStar` burned **`40.3%` of sampled V8 CPU** during the rAF spin storm.

---

## 2. Intel UHD vs. RTX 3050 Side-by-Side Matrix (`Balanced`, 1920×1080)

All values directly from [`active_render.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/active_render.json) (`glSub` = composed `PostFX.render()` calls; `webgl_frames` increments by `15` per `EffectComposer` frame due to internal bloom mip passes):

| Scenario | Intel UHD rAF FPS | Intel p95 (ms) | Intel `rafCb` | Intel `gpuClean` (ms) | Intel `gpuShad` (ms) | RTX 3050 rAF FPS | RTX p95 (ms) | RTX `rafCb` | RTX `gpuClean` (ms) | RTX `gpuShad` (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `idle_3d` (3s) | 144.02 | 7.3 | 0 | 0.00 | 0.00 | 143.02 | 7.2 | 0 | 0.00 | 0.00 |
| `camera_orbit_drag` (4s) | 12.11 | 180.3 | 27,474 | 99.29 | 0.00 | 7.54 | 263.9 | 15,751 | 26.10 | 0.00 |
| `camera_turntable_rotation` | 10.54 | 208.6 | 45,784 | 95.21 | 93.53 | 4.46 | 298.7 | 20,344 | 19.08 | 0.00 |
| `camera_zoom` (3s) | 7.65 | 291.6 | 50,573 | 104.77 | 107.92 | 4.28 | 500.1 | 29,901 | 33.55 | 116.61 |
| `standup_6_real` (5s) | 8.07 | 250.0 | 47,983 | 93.56 | 112.81 | 1.63 | 1,194.3 | 13,094 | 9.69 | 145.85 |
| `agent_scaling.6` | 6.33 | 298.9 | 34,421 | 96.06 | 96.03 | 1.88 | 791.3 | 11,898 | 9.44 | 100.20 |
| `agent_scaling.12` | 4.38 | 416.6 | 24,492 | 89.56 | 100.30 | 1.43 | 909.5 | 8,835 | 9.34 | 112.97 |
| `agent_scaling.24` | 2.12 | 784.6 | 14,776 | 88.44 | 110.92 | 0.64 | 1,853.9 | 6,794 | 11.80 | 297.57 |
| `agent_scaling.48` | 1.24 | 1,006.7 | 9,395 | 86.38 | 178.02 | 0.57 | 2,027.2 | 5,731 | 14.21 | 220.42 |
| `brain_audio_and_6_walkers` | 4.81 | 617.9 | 21,767 | 110.30 | 143.55 | 3.32 | 618.0 | 15,979 | 6.23 | 51.45 |
| `fps_caps_6_walkers.30` | **26.52** | **90.8** | 91,569 (`91,537` skip) | 92.94 | 101.79 | **45.45** | **76.5** | 137,469 (`137,373` skip) | 13.43 | **19.68** |
| `fps_caps_6_walkers.60` | **23.53** | **104.2** | 81,855 (`81,804` skip) | 95.87 | 105.37 | **23.26** | **97.3** | 72,305 (`72,204` skip) | 15.32 | **21.52** |
| `fps_caps_6_walkers.0` (uncapped) | 6.48 | 291.6 | 24,967 (`0` skip) | 96.89 | 105.23 | 2.19 | 1,159.6 | 9,033 (`0` skip) | 9.69 | 85.71 |
| `refresh_rate.144Hz.walkers_6` | 6.31 | 264.1 | 23,637 | 89.39 | 101.45 | 2.89 | 937.3 | 11,349 | 10.17 | 49.34 |
| `refresh_rate.60Hz.walkers_6` | 3.41 | 527.8 | 25,513 | 102.03 | 122.09 | 1.48 | 1,194.4 | 13,023 | 11.27 | 115.23 |

*Note on Optimus Presentation Overhead:* On the muxless Lenovo laptop (where Intel UHD drives the internal eDP panel), RTX 3050 frames cross PCIe to DWM (`PostFX` CPU submission `pass_render_cpu` is **`24.5–35.5 ms`** on RTX 3050 vs **`8.3–10.5 ms`** on Intel UHD), and unthrottled fence polling + timer-query contention inflated shadow pass timing on RTX 3050 from `19.68 ms` (`fps_cap=30`) up to `145.85–297.57 ms` (`fps_cap=0`).

---

## 3. Root Causes with Exact File & Line Evidence

### Root Cause 1 (CRITICAL): Exponential Duplicate `requestAnimationFrame` Spin Loop
- **Mechanism & Line Chain:**
  1. [`AtelierEngine.ts:3202`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L3202): `animate` immediately sets `this.animFrameId = 0;`.
  2. [`AtelierEngine.ts:3317`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L3317): `this.controls.update()` runs while damping/turntable/zoom is active, synchronously firing `'change'`.
  3. [`AtelierEngine.ts:387-389`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L387-L389) & [`L1515-L1525`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L1515-L1525): `'change'` calls `invalidateRender(3)` -> `scheduleAnimateFrame()`, which sees `animFrameId === 0` and schedules **rAF #1** (`this.animFrameId = requestAnimationFrame(this.animate)`). (Agent callbacks inside `animate()` at `L2853/2914/3016` do the same.)
  4. [`AtelierEngine.ts:3433`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L3433): At the bottom of `animate()`, `this.animFrameId = requestAnimationFrame(this.animate)` executes **without checking `if (this.animFrameId === 0 && this.frameYieldTimer === null)`**, queueing **rAF #2** and overwriting `this.animFrameId`.
  5. Next VSync, both rAFs run back-to-back (`2 -> 4 -> 8 -> ...`), saturating CPU with `raf_delta mean = 0.111 ms`! Every duplicate callback still runs `stepEnvironmentAndLighting`, `doorRegistry.step`, `agentController.update`, `officePets.update`, `neuralBrain.update`, and `controls.update` (`L3244-L3347`) before hitting `isGpuBackpressured()` (`L3371`).
- **Observed Proof:** Under `fps_cap_0`, Intel UHD spent `2,564.9 ms` (`agent_total`) + `1,229.8 ms` (`office_pets`) across `47,983` callbacks in `5s`; flipping `fps_cap = 60` skipped `81,804/81,855` callbacks early, collapsing `agent_total` from **`2,455.4 ms -> 26.0 ms` (-98.9%)** and `office_pets` from **`735.7 ms -> 2.2 ms` (-99.7%)**, lifting FPS from **`6.48 -> 23.53 FPS`**.

### Root Cause 2 (HIGH): Intel UHD Main-Pass Raster & Shadow Cost (`>95%` of GPU Time)
- **Hardware GPU Pass Breakdown (`standup_6_real`, Intel UHD `1920×1080`):**
  - `gpu_render_clean`: **`93.56 ms`** mean (`pass_render_clean_cpu = 7.71 ms`)
  - `gpu_render_shadow`: **`112.81 ms`** mean (`pass_render_shadow_cpu = 9.99 ms`, shadow refresh triggered every `240 ms` whenever `agentsMoving` at [`AtelierEngine.ts:3379`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L3379))
  - `gpu_bloom`: **`2.73 ms`** (`pass_bloom_cpu = 0.22 ms`)
  - `gpu_output`: **`1.85 ms`** (`pass_output_cpu = 0.04 ms`)
- **Quality Tier & Pass Ablation (`Intel UHD`, 6 walkers):**
  - `tier_eco` (`6.73 FPS`), `tier_balanced` (`6.74 FPS`), `tier_ultra` (`5.95 FPS`), `no_bloom` (`7.86 FPS`), `no_shadows` (`7.16 FPS`), `direct_render_no_composer` (`6.38 FPS`), `dpr_1_0` (`7.10 FPS`) were all throttled by the **same rAF spin bug (`25,343–30,834 rafCb`)** during this run; only once rAF spin is eliminated (`fps_cap` proxy) can clean GPU tier savings realize `30–60 FPS` on Intel UHD.
- **GPU Fence Policy Sweep (`Intel UHD`):**
  - `maxInFlightFences = 1` (`2.37 FPS`), `2` (`2.25 FPS`), `3` (`1.90 FPS`), `4` (`1.34 FPS`), **`999` (`TimeoutError` / WebGL renderer hang)**. Confirms the `2`-fence cap prevents D3D11 TDR stalls, though spin-checking fences in `isGpuBackpressured()` without single-rAF scheduling wastes CPU.

### Root Cause 3 (HIGH): Navigation Per-Frame Scanning & Unbatched 31-Mesh Character Rigs
- **V8 CPU Hotspots (`standup_6_real` & `walkers_24`, RTX 3050 & Intel UHD):**
  - `isPointWalkable` ([`unifiedNav.ts:310-349`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/simulation/unifiedNav.ts#L310-L349)): **`21.38%` (`standup_6`) / `21.05%` (`walkers_24` RTX) / `27.32%` (`walkers_24` Intel)** self-time—called every tick per moving agent in [`AgentController.ts:1030`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AgentController.ts#L1030-L1039), linearly scanning closed `AUTHORITATIVE_DOORS` + all `dynamicObstacles` and triggering `replanInterruptedAgents()` (`runAStar` `7.23–8.59%`, allocating `Float32Array`/`Int32Array` over ~16,000 grid cells!).
  - Bone animation (`slerpFlat` `5.64–8.21%`, `setFromRotationMatrix` `4.95–6.48%`).
- **48-Agent CPU Draw-Call Cliff (`walkers_24 -> walkers_48`):**
  - Intel UHD `pass_render_cpu`: `8.30 ms` (6) -> `9.58 ms` (12) -> `12.98 ms` (24) -> **`99.60 ms` (48)** (`pass_render_shadow_cpu` **`113.27 ms`**, `gpu_render_shadow` **`178.02 ms`**).
  - Caused by [`characterRig.ts:418-495`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/furniture/factories/characterRig.ts#L418-L495) creating `30` non-shared geometries, `31` `makePart` child `THREE.Mesh` draw calls, and `9` unshared `MeshStandardMaterial`s per spawned agent (`48 × 31 ≈ 1,488` extra dynamic draw calls, doubled on shadow frames).

---

## 4. Extended Wall Proxy Validation (`630` Probes vs. Carved 1.88M Source)

Evaluated by [`validate_wall_proxy_extended.ts`](file:///c:/Users/yashb/Desktop/open-agents/scripts/validate_wall_proxy_extended.ts) comparing the shipped `26,512`-tri `wallProxy` in [`agent-build-v1-opt.meta.json`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/public/models/agent-build-v1-opt.meta.json) and shipped `271,093`-tri `agent-build-v1-opt.glb` against the exact runtime-carved `1,878,665`-tri source GLB (`agent-build-v1.glb`):

| Probe Battery | Probes ($N$) | Both Hit | Both Miss | Hit/Miss Mismatch | Mean Err (cm) | p95 Err (cm) | Max Err (cm) | Min Normal Dot |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `cardinal_baseline` | 40 | 30 | 10 | 0 | 0.60 | 1.52 | 1.59 | 0.927 |
| `oblique_room_rays` (15°–345°, 10 rooms, 2 heights) | 400 | 347 | 53 | 0 | 0.61 | 1.74 | 5.62 | 0.708 |
| `room_corners` (4 corners × 10 rooms × 2 heights) | 80 | 66 | 13 | 1 | 0.69 | 1.73 | 2.37 | 0.924 |
| `window_heights` (y +0.5/+1.2/+1.7/+2.3 m) | 56 | 47 | 8 | 1 | 0.44 | 1.22 | 1.38 | 0.943 |
| `doorway_openings` (`AUTHORITATIVE_DOORS`) | 18 | 10 | 8 | 0 | 0.49 | 1.87 | 1.87 | 0.914 |
| `doorway_jambs` (±width/2 + 0.35 m) | 36 | 10 | 26 | 0 | 0.35 | 0.74 | 0.74 | 0.958 |
| **Total (`wallProxy` vs Carved 1.88M)** | **630** | **510** | **118** | **2 (0.32%)** | **0.59** | **1.64** | **5.62** | **0.708** |
| **Control (`optGlb` 271k vs Carved 1.88M)** | **630** | **510** | **118** | **2 (0.32%)** | **0.21** | **0.53** | **15.96** | — |

**Conclusion:** **Keep the precomputed `271k`-tri opt GLB + `26.5k`-tri `wallProxy`.** Sub-2 cm `p95` accuracy holds across all corners, window sills, jambs, and oblique room angles.

---

## 5. Ranked Optimization Plan

| Rank | Fix | Expected Impact | Impl. Cost | Risk | Confidence | Dependencies |
|---:|---|---|---|---|---|---|
| 1 | **Guard `scheduleAnimateFrame` / single-rAF invariant in [`AtelierEngine.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L3433):** Route *all* reschedules (`L3212, L3238, L3433`) through `scheduleAnimateFrame()`, cancel pending rAF if switching to `frameYieldTimer`, and skip sim steps when `isGpuBackpressured()`. | **-98% wasted CPU spin**, **~4×–20× active FPS gain** immediately (`24–45 FPS` Intel, `60+ FPS` RTX) | Low (~15 lines) | Low | Very High (verified by `fps_cap` ablation) | None |
| 2 | **Decouple sim clock & step throttle (`30 Hz` sim ticks + reuse A\* typed arrays in `unifiedNav.ts`):** Stop running `agentController.update`, `officePets`, and `isPointWalkable` more than once per rendered step; pool `runAStar` buffers. | Eliminates `40%` V8 CPU nav/GC spikes | Low–Med | Low | High | Rank 1 |
| 3 | **Share Geometries & Materials across `characterRig.ts` (`geoCache` / shared palette materials per role):** Eliminate 30 duplicate geometries & 9 duplicate materials per avatar; add `InstancedMesh` or merged static torso/head per role or LOD. | Cuts `walkers_48` `pass_render_cpu` from **100 ms -> <15 ms** | Medium | Low | High | None |
| 4 | **Throttle shadow refreshes during agent walk (`240 ms -> 500 ms` on Intel/Balanced, disable character `castShadow` on small trims / glasses):** | Saves **~112 ms** Intel shadow pass on 75–85% of active frames | Low | Low (subtle shadow cadence) | High | Rank 1 |
| 5 | **Adaptive resolution / DPR (`0.85x` active interaction scaling on Intel UHD UMA) + `OutputPass` merge when Bloom is off:** | Cuts fragment load `-28%` on `1080p` Intel UHD (`~93 -> 65 ms` clean pass) | Low | Low | High | Rank 1 |
