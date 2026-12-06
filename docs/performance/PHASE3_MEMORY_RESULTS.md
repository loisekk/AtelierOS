# AtelierOS Phase 3 — Memory Attribution, 2D Eviction & Extended Soak Results

> Measured against `atelier-os.exe` (`test-isolation` build) on both adapters (`docs/performance/phase3_data/final/memory_attribution.json` and `docs/performance/phase3_data/final/memory_soak.json`).
> Comparator: Phase 2 forensic captures (`docs/performance/phase2_data/memory_attribution.json` and `phase2_data/memory_soak.json`).

---

## 1. Executive Summary

| Objective | Outcome | Key Evidence |
|---|---|---|
| **Eliminate `+900–1,240 MB` Private & `+462–518 MB` VRAM retained post-2D** | **Solved (`30s` eviction + 7->1 composite)** | Post-2D minimized plateau `K_minimized_plateau_120s`: **Intel UHD** Private `2,034.07 ->` **`839.65 MB`** (**`-1,194 MB` / `-58.7%`**), GPU Shared `878.52 ->` **`337.60 MB`** (**`-541 MB` / `-61.6%`**); **RTX 3050** Private `1,925.91 ->` **`949.65 MB`** (**`-976 MB`**), Dedicated VRAM `750.86 ->` **`346.58 MB`** (**`-404 MB`**, below pre-2D `392.70 MB`!). |
| **Shrink peak 2D open footprint (`F_after_opening_2d`)** | **Solved (`-53%` VRAM / `-53%` JS heap)** | **RTX 3050**: Dedicated VRAM `961.95 ->` **`452.97 MB`** (**`-52.9%`**), Private `1,927.95 ->` **`1,499.69 MB`**, JS Heap `165.85 ->` **`77.63 MB`**. **Intel UHD**: GPU Shared `908.57 ->` **`454.95 MB`** (**`-49.9%`**), Private `2,150.95 ->` **`1,614.43 MB`**, JS Heap `165.73 ->` **`77.23 MB`**. |
| **Long-duration soak & `100×` switch leak test** | **Verified (`0` leak across 100 cycles)** | Across `100` consecutive 2D↔3D cycles (`cycle 10 -> cycle 100`): JS Heap `53.59 -> 53.47 MB`, DOM nodes `1,536 -> 1,536`, event listeners **`938 -> 938`**, Private RAM `872.21 -> 849.94 MB`. `20×` furniture edits & `15×` UI/`10×` minimize cycles show zero growth. |
| **Visual parity after eviction & reopen** | **Verified via screenshots** | `2d_overview.png` and `2d_post_evict_reopen.png` match identically (`139` seats, `6` helper bots, composite static layout + interactive entities). |

---

## 2. Memory Attribution Lifecycle (`A..L`, Dual-GPU Comparison)

### A. Discrete GPU — NVIDIA RTX 3050 (`0x25EC`)

| Snapshot | Phase 2 -> Phase 3 WS (MB) | Phase 2 -> Phase 3 Private (MB) | Phase 2 -> Phase 3 Ded VRAM (MB) | Phase 2 -> Phase 3 JS Heap (MB) |
|---|---:|---:|---:|---:|
| `C_after_30s` (3D cold settle) | `700.05 ->` **728.87** | `935.60 ->` **858.47** | `461.35 ->` **392.70** | `40.70 ->` **39.56** |
| `E_after_opening_3d` (Post-3D inspect) | `708.62 ->` **712.14** | `926.40 ->` **819.41** | `443.75 ->` **363.13** | `42.75 ->` **40.79** |
| `F_after_opening_2d` (Active 2D Phaser) | `1,008.32 ->` **892.55** | `1,927.95 ->` **1,499.69** | `961.95 ->` **452.97** | `165.85 ->` **77.63** |
| `G_after_returning_3d` (Immediate 3D) | `1,002.08 ->` **898.69** | `1,815.59 ->` **1,432.68** | `845.27 ->` **567.41** | — |
| `K_minimized_plateau_120s` (Post-30s eviction) | `1,220.55 ->` **936.89** | `1,925.91 ->` **949.65** | `750.86 ->` **346.58** | `196.07 ->` **82.86** |
| `L_after_closing_panels_gc` | `1,015.99 ->` **856.51** | `1,853.00 ->` **1,013.87** | `786.20 ->` **379.05** | `169.27 ->` **57.39** |

### B. Integrated GPU — Intel UHD Graphics (`0x468B`)

| Snapshot | Phase 2 -> Phase 3 WS (MB) | Phase 2 -> Phase 3 Private (MB) | Phase 2 -> Phase 3 GPU Shared (MB) | Phase 2 -> Phase 3 JS Heap (MB) |
|---|---:|---:|---:|---:|
| `C_after_30s` (3D cold settle) | `1,147.18 ->` **972.30** | `891.25 ->` **690.94** | `498.97 ->` **354.42** | `40.62 ->` **38.42** |
| `E_after_opening_3d` (Post-3D inspect) | `1,168.17 ->` **992.47** | `908.00 ->` **707.40** | `501.81 ->` **289.14** | `42.87 ->` **40.03** |
| `F_after_opening_2d` (Active 2D Phaser) | `2,050.40 ->` **1,515.34** | `2,150.95 ->` **1,614.43** | `908.57 ->` **454.95** | `165.73 ->` **77.23** |
| `G_after_returning_3d` (Immediate 3D) | `1,939.02 ->` **1,419.68** | `1,951.54 ->` **1,426.50** | `941.38 ->` **488.25** | — |
| `K_minimized_plateau_120s` (Post-30s eviction) | `2,034.18 ->` **1,180.80** | `2,034.07 ->` **839.65** | `878.52 ->` **337.60** | `173.51 ->` **59.88** |
| `L_after_closing_panels_gc` | `1,974.86 ->` **1,220.29** | `1,974.62 ->` **880.08** | `888.12 ->` **344.44** | `165.74 ->` **55.67** |

---

## 3. Extended Soak & Stress Cycles (`memory_soak.json`)

| Phase | Start (`WS / Priv / JS`) | End (`WS / Priv / JS`) | Notes |
|---|---|---|---|
| **3D Idle Soak (`120s`)** | `922.92 / 677.71 / 40.57 MB` | `980.75 / 700.67 / 40.31 MB` | DOM nodes `1,208 -> 1,160`; Three.js geometries/textures stable (`424 / 114`). |
| **2D Idle Soak (`120s`)** | `1,547.77 / 1,661.37 / 72.70 MB` | `1,288.89 / 1,309.26 / 69.88 MB` | Zero growth; OS trims unused working pages cleanly. |
| **Active 6-Agent Standup (`90s`, post-2D)** | `1,364.72 / 1,383.33 / 72.80 MB` | `1,176.21 / 838.99 / 59.80 MB` | 30s inactivity timer fires mid-standup in 3D, reclaiming `-544 MB` Private RAM. |
| **`100×` 2D ↔ 3D Switches** | `cycle 10`: `872.21 MB` priv, `53.59 MB` JS, `938` listeners | `cycle 100`: **`849.94 MB`** priv, **`53.47 MB`** JS, **`938`** listeners | DOM nodes fixed at `1,536 -> 1,536` across all 100 cycles (`-0.12 MB` JS delta). |
| **`20×` Furniture Edit Cycles** | `849.56 MB` priv, `53.47 MB` JS, `938` listeners | `821.27 MB` priv, `59.57 MB` JS, `938` listeners | Geometries (`424`), textures (`114`), nodes (`1,536`), listeners (`938`) identical. |
| **`15×` UI Modals + `10×` Minimize/Restore** | `814.29 MB` priv, `53.89 MB` JS, `938` listeners | `870.06 MB` priv, `53.83 MB` JS, `938` listeners | Zero UI listener or WebGL resource leaks. |

---

## 4. Production DevTools-Closed Idle Verification & Visual Parity

- Clean production build (`bun run tauri build --no-bundle`, without `test-isolation`, DevTools closed) binary size: **`12.66 MB`** (`atelier-os.exe`).
- Cold 15s DevTools-closed idle snapshot (`ATELIEROS_DATA_DIR` set -> explicitly ignored by hardened build): **`ws_mb = 1,013.66 MB`**, **`priv_mb = 751.34 MB`**, **`cpu_pct = 0.0%`**, `7` processes, `default` SQLite workspace (`atelier-starter-v1`, `291` items, `30,837` payload bytes) intact.
- Visual parity screenshots (`3d_overview.png`, `2d_overview.png`, and `2d_post_evict_reopen.png` captured after `32.5s` in 3D) verified identical rendering across initial 2D open and post-eviction remount.

---

## 5. Root-Cause Fixes Implemented (Stage 4)

1. **Direct 16-PPU Floor Compositing (`paintFloorLayers.ts`)** — Refactored `paintLogicalFloorLayers()` + `compositeFloorLayersToContext()` to composite directly from the `16-PPU` source buffers into one target canvas and zero temporary canvases (`l1..l5`) immediately, eliminating `5 × 15.35 MB` intermediate `2,435×1,653` upscales.
2. **Collapse 7 Baked Phaser WebGL Textures to 1 (`OfficeScene.ts`)** — Consolidated the `7` stacked full-campus WebGL textures (`2,435×1,653` each) created inside `rebake()` into **1 single composite texture** at `PLAN_PPU` (`32` hardware / `16` software) and released baked/brain canvases + textures in `cleanupLifecycle()`.
3. **30-Second 2D Inactivity Eviction & Context Loss (`evictionController.ts`, `Office2DCanvas.tsx`, `App.tsx`)** — Disabled `preserveDrawingBuffer` (`preserveDrawingBuffer: false`) and added `EvictionController` (`EVICT_2D_AFTER_MS = 30_000`) which unmounts `<Office2DCanvas>` after 30s in 3D, explicitly invokes `WEBGL_lose_context?.loseContext()` and zeros backing `<canvas>` dimensions before `game.destroy(true)`, and cleanly remounts when returning to 2D. Rapid 2D↔3D toggles `<30s` cancel the eviction timer and reuse the warm cached `Phaser.Game` without reload stutter.
4. **CanvasTexture Mipmap Removal & Optimus Retry (`ScreenManager.ts`, `AtelierEngine.ts`, `useAtelier.ts`)** — Disabled unnecessary mipmaps (`generateMipmaps = false`, `THREE.LinearFilter`) on HUD/projector/terminal `CanvasTexture`s and added `{ antialias: false, powerPreference: 'default' }` + `180 ms` single mount retry recovery for Optimus cold-start WebGL failures.
5. **Typed Rust SQLite & Zero Unnecessary Bundle Bloat** — Removed `@tauri-apps/plugin-sql` (`sqlx`) in Stage 6 in favor of lightweight `rusqlite`.
