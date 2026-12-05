# AtelierOS Phase 2 — Process, System RAM & GPU Memory Attribution (`Intel UHD` vs `RTX 3050`)

**Raw Dataset:** [`memory_attribution.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/memory_attribution.json)  
**Measurement Method:** Isolated Tauri release `atelier-os.exe` per adapter (`GpuPreference=1;` Intel UHD vs `GpuPreference=2;` NVIDIA RTX 3050 6 GB), collecting OS `psutil` per-PID WS / Private Commit, Windows PDH (`typeperf`) `\GPU Process Memory(*)\{Dedicated Usage, Shared Usage}`, Chrome DevTools DOM counters, JS Heap, and `collectThreeMemoryInventory()`.

---

## 1. Executive Verdict & Key Discoveries

1. **Pure 3D Desktop Footprint Is Reasonable on dGPU, Heavy on UMA (`908–926 MB` Private Commit):** Three.js scene assets account for **`127.86 MB`** estimated GPU textures (`127` textures) + **`9.63 MB`** geometries (`697`), with JS heap at **`42.2–42.8 MB`**. On RTX 3050 (`443.75 MB` Dedicated VRAM), Working Set is **`708.62 MB`** (`926.40 MB` Private). On Intel UHD (UMA), GPU textures spill into system `gpuShared` (`501.81 MB`), inflating OS Working Set to **`1,168.17 MB`** (`908.00 MB` Private).
2. **Phaser 2D More Than Doubles Memory Permanently (+`962 MB` Dedicated VRAM / +`1,243 MB` Private / +`123 MB` JS):** Clicking the `2D` tab once triggers [`bakeStaticPlan.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/bakeStaticPlan.ts#L10-L34) + [`paintPremiumPlan.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/paintPremiumPlan.ts#L165-L185) + [`paintFloorLayers.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/paintFloorLayers.ts#L261-L271) to allocate **seven full-campus `2,435 × 1,653` RGBA canvases** (`1 exterior + 5 floorLayers + 1 architecture`), an independent WebGL2 context with `preserveDrawingBuffer: true` ([`Office2DCanvas.tsx:290`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/Office2DCanvas.tsx#L290)), and preloaded atlases. Opening 2D drives peak process footprint to **`2,050.4 MB` WS / `2,151.0 MB` Private (`908.6 MB` GPU Shared)** on Intel UHD and **`1,008.3 MB` WS / `1,928.0 MB` Private (`962.0 MB` Dedicated VRAM)** on RTX 3050.
3. **Sleeping Phaser Releases Zero Memory When Returning to 3D:** Switching back to 3D, minimizing for 120s, and triggering V8 GC leaves **`1,974.86 MB` WS / `1,974.62 MB` Private / `888.12 MB` GPU Shared (`165.74 MB` JS Heap)** on Intel UHD, and **`1,015.99 MB` WS / `1,853.00 MB` Private / `786.20 MB` Dedicated VRAM (`169.27 MB` JS Heap)** on RTX 3050.
4. **Startup WebGL Context Fragility on Optimus (`task-1482`):** Concurrent DXGI GPU counter enumeration at `t=2s` caused [`AtelierEngine.ts:312`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L312) (`new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })`) to throw `Error creating WebGL context with your selected attributes`, permanently leaving 3D dead ([`useAtelier.ts:54-70`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/hooks/useAtelier.ts#L54-L70)) even though `canvas.getContext('webgl2')` returned `true`. And in that **3D-absent** state, opening 2D *by itself* consumed **`+461.72 MB` Dedicated VRAM (`177.7 -> 639.4 MB`)**, **`+1,221 MB` Private Commit**, and **`+123.1 MB` JS Heap**!

---

## 2. Lifecycle Snapshots (`A`–`L`) — Intel UHD vs. NVIDIA RTX 3050

| Snapshot | Intel WS (MB) | Intel Priv (MB) | Intel GPU Sh (MB) | Intel JS (MB) | RTX WS (MB) | RTX Priv (MB) | RTX GPU Ded (MB) | RTX GPU Sh (MB) | RTX JS (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `B` Launch (~2s) | 1,024.3* | 787.6* | — | — | 641.1 | 852.2 | — | — | — |
| `C` 30s Idle 3D | 1,147.2 | 891.3 | 499.0 | 40.62 | 700.1 | 935.6 | 461.4 | 72.2 | 40.70 |
| `D` 120s Idle Plateau | 1,144.1 | 881.9 | 501.7 | 41.97 | 690.7 | 903.9 | 441.6 | 72.2 | 41.99 |
| `E` Active 3D | 1,168.2 | 908.0 | 501.8 | 42.87 | 708.6 | 926.4 | 443.8 | 72.8 | 42.75 |
| `F` **After Opening 2D** | **2,050.4** | **2,151.0** | **908.6** | **165.73** | **1,008.3** | **1,928.0** | **962.0** | **94.0** | **165.85** |
| `G` Return to 3D | 1,939.0 | 1,951.5 | 941.4 | 167.62 | 1,002.1 | 1,815.6 | 845.3 | 54.0 | 167.15 |
| `H` During Standup | 1,941.8 | 1,945.0 | 941.6 | 172.30 | 1,005.0 | 1,831.8 | 779.7 | 52.2 | 176.31 |
| `I` Camera Drag | 1,950.3 | 1,953.3 | 954.9 | 172.67 | 1,037.2 | 1,825.9 | 784.9 | 54.8 | 185.03 |
| `J` Minimized (~2.5s) | 1,987.2 | 1,989.9 | 955.5 | 184.28 | 1,062.8 | 1,801.9 | 771.3 | 53.3 | 182.75 |
| `K` Minimized 120s | 2,034.2 | 2,034.1 | 878.5 | 173.51 | 1,220.6 | 1,925.9 | 750.9 | 55.7 | 196.07 |
| `L` Panels + `GC()` | **1,974.9** | **1,974.6** | **888.1** | **165.74** | **1,016.0** | **1,853.0** | **786.2** | **55.7** | **169.27** |

*\*Intel `B` value taken from initial run [`task-1419`]; `C`–`L` from unified PDH-verified run [`task-1492`]. Total system available memory before launch remained unaffected externally.*

---

## 3. Process-Tree Attribution (`Snapshot E` 3D-Only vs `Snapshot L` 3D+2D Post-GC)

WebView2 spawns `7` processes in 3D (`8` once 2D mounts audio service). **Zero background Python, Qdrant, Neo4j, Redis, or MCP processes exist.**

| Process Role | 3D-Only (`E`) Intel WS / Priv | 3D+2D (`L`) Intel WS / Priv | 3D-Only (`E`) RTX WS / Priv / DedVRAM | 3D+2D (`L`) RTX WS / Priv / DedVRAM |
|---|---:|---:|---:|---:|
| `webview_gpu` (`--type=gpu-process`) | 736.5 / 723.8 MB | **1,302.8 / 1,604.1 MB** (`888.1` GPU Sh) | 268.8 / 731.9 / **443.8 MB** | 201.7 / **1,076+ MB** / **786.2 MB** |
| `webview_renderer` (`--type=renderer`) | 190.9 / 125.5 MB | **390.3 / 289.5 MB** | 188.7 / 123.9 / 0 MB | 278.5+ / 184.8+ / 0 MB |
| `webview_browser` | 140.8 / 39.7 MB | 144.3 / 40.7 MB | 140.7 / 39.6 / 0 MB | 143.6 / 40.6 / 0 MB |
| `main_rust` (`atelier-os.exe`) | **34.7–40.2 / 7.2–7.7 MB** | 36.0 / 8.2 MB | **34.7 / 7.2 MB** | 36.0 / 8.2 MB |
| `utility` (Network, Storage, Audio) + Crashpad | ~75.8 / 23.9 MB | ~101.5 / 32.2 MB | ~75.8 / 23.9 MB | ~101.5 / 32.2 MB |

*(Exact per-PID RTX `L` rows from `task-1492` [`steps/1496/output.txt`]: `E` vs `L` `webview_gpu` carries `80–82%` of total Private Commit and `100%` of GPU memory.)*

---

## 4. Three.js Texture & Buffer Breakdown (`E_after_opening_3d`, 1920×1080)

Observed via `collectThreeMemoryInventory()`: **`127` WebGL textures (`127.86 MB` est. GPU bytes)**, **`697` geometries (`9.63 MB`)**, **`85` shader programs**:

| Component | Est. GPU Bytes (MB) | Share of 3D Assets | Specific Allocation Source |
|---|---:|---:|---|
| **Smart Display Textures (`1024×512` + mips)** | **38.67 MB** | 30.2% | 11+ Canvas2D screens (`ScreenManager.ts`) × `2.67 MB` each (`RGBA8 + mipmap chain`) |
| **EffectComposer + Bloom RenderTargets** | **35.26 MB** | 27.6% | `EffectComposer.rt1` (`1920×1080` `HalfFloat16` = `15.82 MB`) + `rt2` (`15.82 MB`) + bloom mip chain |
| **36 PBR WebP Materials (`512²` / `256²` + mips)** | **26.67 MB** | 20.9% | `14×` `512²` (`1.33 MB` each) + `22×` `256²` (`0.33 MB` each) decoded to uncompressed RGBA8 + mipmaps |
| **Other Scene Materials / Sprites** | **11.93 MB** | 9.3% | Room plaques, campus/UI `1024×320` canvases (`1.67 MB` each) |
| **PMREM Environment (`PMREM.cubeUv`)** | **6.00 MB** | 4.7% | `768×1024` cube-UV procedural HDR target |
| **GLB Embedded Albedo (`1024×1024` + mips)** | **5.33 MB** | 4.2% | `tripo_rgb_*` architectural texture |
| **Sun Shadow Map (`1024×1024` depth)** | **4.00 MB** | 3.1% | `sunLight.shadow.map` (`Balanced`) |

**Why `webview_gpu` shows `723–738 MB` Private Commit for `137.5 MB` of Three.js assets:** ANGLE D3D11 maintains driver/CPU staging shadows, swap-chain backbuffers, shader DXBC caches, and Chromium GPU Skia/Viz tile caches alongside `137.5 MB` of active WebGL surfaces.

---

## 5. Why Phaser 2D Consumes `~1 GB` Private Commit & `+462–518 MB` VRAM

All `560` PNGs on disk under `public/assets/pixel-world/` total only **`27.81 MB` decoded RGBA8** (only a `92`-entry subset preloaded). The `~1 GB` Private Commit / `~462–518 MB` Dedicated VRAM / `+123 MB` JS Heap spike on clicking `2D` comes from **procedural full-campus canvas baking**:
1. [`bakeStaticPlan.ts:10-34`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/bakeStaticPlan.ts#L10-L34) sets `PLAN_PPU = 32` over `76.10u × 51.65u` -> **`2,435 × 1,653 px`** (`15.35 MB` raw RGBA8 per layer).
2. [`paintPremiumPlan.ts:165-185`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/paintPremiumPlan.ts#L165-L185) + [`paintFloorLayers.ts:261-271`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/premium/paintFloorLayers.ts#L261-L271) allocate **`1` exterior + `5` floor layers + `1` architecture = `7` full-world `2,435 × 1,653` HTMLCanvases** (`107.5 MB` raw RGBA + logical `16-PPU` staging canvases `l1..l5` + Phaser WebGL uploads + ANGLE D3D11 staging + Skia compositor tiles).
3. [`Office2DCanvas.tsx:290`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/Office2DCanvas.tsx#L290) sets `preserveDrawingBuffer: true` on the Phaser WebGL2 swap chain and never tears down or evicts 2D GPU textures when switching back to 3D (`game.loop.sleep()` retains all GPU allocations).

---

## 6. Ranked Optimization Plan

| Rank | Fix | Expected Savings | Impl. Cost | Risk | Confidence |
|---:|---|---|---|---|---|
| 1 | **Collapse 7× full-campus `2,435×1,653` canvases into 1 composite (or tight room crops) + destroy/evict Phaser 2D GPU textures after leaving 2D >30s:** Reuse [`bakeStaticPlan`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/bakeStaticPlan.ts#L22) composite (already proven for software renderer at `OfficeScene.ts:1014`) or `destroy(true)` after an idle grace timer while keeping 2D asset metadata cached. | **-400 to -518 MB Dedicated VRAM**, **-800 to -1,000 MB Private**, **-120 MB JS Heap** | Medium | Low–Med | Very High (verified by `F -> L` diff) |
| 2 | **WebGLRenderer fallback + auto-retry (`AtelierEngine.ts:312` & `useAtelier.ts`):** Retry without `antialias: true` / `powerPreference: 'high-performance'` (and delay 1 frame) on transient DXGI context error. | Eliminates `3D Scene Initialization Issue` crash under Optimus switch | Low | Very Low | High (`task-1482` repro) |
| 3 | **Halve Smart Display canvas size (`1024×512 -> 512×256` + `generateMipmaps=false` or `ClampToEdge`) & disable unused `EffectComposer` second target in `Eco` / direct tone-mapped path:** | **-29 MB GPU Smart Displays** + **-16 to -35 MB RT VRAM** (~`-40%` 3D GPU texture bytes) | Low | Low | Very High |
| 4 | **KTX2 / BasisU UASTC/BC7 GPU-compressed textures for 36 PBR maps & 1k GLB albedo:** (`S3TC` + `BPTC` verified supported on both GPUs!) | **4×–6× smaller GPU texture footprint (`26.7 -> ~5 MB`)** | High | Medium | High |
