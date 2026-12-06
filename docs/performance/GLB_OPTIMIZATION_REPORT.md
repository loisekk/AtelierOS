# AtelierOS GLB Optimization & Offline Asset Pipeline Report (Phase 1 — P1)

> **Preservation Guarantee:** The original Tripo source GLB is preserved byte-for-byte unmodified at `client/atelier-planner/assets-src/models/agent-build-v1.glb` (`14,567,240` bytes, `1,878,665` triangles, `1,027,241` vertices, embedded `4096x4096` JPEG). Runtime loads only the offline-prepared artifact at `client/atelier-planner/public/models/agent-build-v1-opt.glb` paired with `client/atelier-planner/public/models/agent-build-v1-opt.meta.json`.

---

## 1. Root Cause Removed at Startup

Before Phase 1 (`0fa529e`), `loadBuildingGLB('/models/agent-build-v1.glb')` executed the following heavy pipeline on the UI thread at **every application launch**:

1. Transferred and decoded `14,567,240` bytes (`EXT_meshopt_compression` + `KHR_mesh_quantization`) plus a `2,840,777`-byte `4096x4096` embedded JPEG texture (`64 MB` uncompressed RGBA GPU upload — even though `MaterialTheme.ts` only samples its normalized luminance for crevice AO).
2. Traversed `1,027,241` vertices (`Box3().setFromObject`) twice to scale (`width = 45`, `scale = 46.013855`), center XZ, and align `min.y = 0`.
3. Cast 7 vertical raycasts across all `1,878,665` triangles (`detectFloorHeight`) to measure `floorY = 10.688221`.
4. Scanned all `1,878,665` triangles inside `carveDoorwaysAndBakeWalls()`, subtracting doorway boxes, spine curbs, and Reception relief slabs (`79,269` triangles affected/clipped) and rebuilding geometry buffers.
5. Sliced chest-height walls across `1.88M` triangles (`49,575` raw segments) into `UnifiedNavGrid`.
6. Constructed `WallSurfaceIndex` by binning all wall-band triangles from the full-resolution mesh.

---

## 2. Reproducible Offline Pipeline (`scripts/prepare_building_glb.ts`)

`scripts/prepare_building_glb.ts` executes every preparation step **once offline** using shared TypeScript carving and detection helpers (`BuildingDoorCarver.ts`):

1. **Exact Meshopt Decode:** Decodes source `POSITION`, `NORMAL`, `TEXCOORD_0`, and `indices` in Bun directly via Three.js `MeshoptDecoder.decodeGltfBuffer` without re-quantizing input positions.
2. **Pre-Normalized Geometry:** Bakes `scale = 46.013855` and offset `[0.001404, 9.772749, -0.011936]` straight into vertices so the exported GLB uses an identity node transform.
3. **Exact Offline Carve:** Runs `detectFloorHeight()` (`10.688221`) and `carveDoorwaysInPlace()` (`79,269` clipped/removed triangles), producing crisp permanent doorway openings matching `AUTHORITATIVE_DOORS` while keeping all `DoorMeshManager` dynamic hinged frames/leaf doors interactive.
4. **Compact Navigation Run Encoding (`0` Cell Diff):** Slices chest-height walls (`49,575` raw segments) and compacts them into `528` horizontal cell runs (`navWallSegments`), verified against `UnifiedNavGrid.bakeWallMaskFromSegments` with **0 differing grid cells**.
5. **Low-Poly Wall Proxy (`WallSurfaceIndex`):** Extracts wall-band triangles (`floorY + 0.1` to `floorY + 4.4`, `|n.y| <= 0.72`; `530,283` tris) and simplifies with `gltfpack` into an `Int16`-quantized proxy for `WallSurfaceIndex.fromPrecomputedProxy()`.
6. **Albedo Texture Downscaling:** Resizes the embedded `4096x4096` luminance/AO map (`2,840,777` bytes JPEG) to `1024x1024` WebP (`112,958` bytes, `EXT_texture_webp`; `-96.0%` binary texture bytes and `16x` lower decoded GPU texture footprint).

Note on toolchain availability: the `gltfpack 1.3` Node/WASM build used via `bunx --bun gltfpack` does not bundle WebP (`-tw`) or BasisU (`-tc`) native encoders (`node.js builds do not support WebP/BasisU`), so Pillow handles `1024x1024` WebP encoding prior to binary `EXT_texture_webp` glTF packing.

---

## 3. Wall Proxy Evaluation (40 Cardinal Interior Ray Probes)

| Candidate | Triangles | Vertices | Matched Probes | Missed Probes | Mean Dist Error (m) | Max Dist Error (m) | Selected |
|---|---:|---:|---:|---:|---:|---:|:---:|
| `proxy_sa_03` (`-si 0.03 -sa`) | 15,891 | 11,587 | 40 / 40 | 0 | 0.0084 | 0.0991 | No |
| `proxy_si_03` (`-si 0.03 -se 0.05`) | 15,891 | 11,587 | 40 / 40 | 0 | 0.0084 | 0.0991 | No |
| **`proxy_sa_05` (`-si 0.05 -sa`)** | **26,500** | **19,276** | **40 / 40** | **0** | **0.0045** | **0.0158** | **Yes** |

- Final companion metadata (`public/models/agent-build-v1-opt.meta.json`): **`379,317` bytes** (`379 KB` raw JSON containing normalization, bounds, `floorY`, 10 room bounds, `528` nav runs, and `26,500`-tri quantized `wallProxy`).
- Runtime verification (`bun scripts/test-building-meta.ts`): `WallSurfaceIndex.fromPrecomputedProxy` + `UnifiedNavGrid` initialization completed in **`13.42–13.82 ms`**.

---

## 4. Simplification & Visual Comparison Matrix

All candidates were compressed with `gltfpack` using `-c -kn -ke` (Meshopt vertex/index compression) and `-slb` (locked border vertices to keep doorway edges sealed). Three simplified WebP candidates were inspected live inside Chrome `vite preview` (`1600x960`) from both overview and close-up `ceo` Brain Core rotunda camera angles (`docs/performance/screenshots/glb_compare/`):

| Variant | File Size (Bytes) | Building Tris | Building Verts | Embedded Texture | Total Scene Tris (incl. furniture) | Scene Calls | Drag Wall (6 steps) | Notes |
|---|---:|---:|---:|---|---:|---:|---:|---|
| Baseline Uncarved (`agent-build-v1.glb`) | 14,567,240 | 1,878,665 (pre-carve) | 1,027,241 | 4096x4096 JPEG (2,840,777 B) | 2,005,879 | 1,677 | 50,601.5 ms (RTX 3050) | Runtime carves 79,269 tris every boot |
| `carved_100pct_4kjpg` | 11,335,528 | 1,807,295 | 990,877 | 4096x4096 JPEG (2,840,777 B) | — | — | — | Offline carve only |
| `carved_100pct_1kjpg` | 8,695,692 | 1,807,295 | 990,877 | 1024x1024 JPEG (200,947 B) | — | — | — | No mesh decimation |
| `carved_100pct_1kwebp` | 8,607,676 | 1,807,295 | 990,877 | 1024x1024 WebP (112,958 B) | — | — | — | No mesh decimation |
| `carved_50pct_1kjpg` | 4,995,008 | 903,647 | 531,542 | 1024x1024 JPEG (200,947 B) | — | — | — | — |
| `carved_50pct_1kwebp` | 4,906,992 | 903,647 | 531,542 | 1024x1024 WebP (112,958 B) | 1,102,163 | 1,682 | 24,353.4 ms | Visually identical; still >900K building tris |
| `carved_25pct_1kjpg` | 2,887,900 | 451,823 | 288,328 | 1024x1024 JPEG (200,947 B) | — | — | — | — |
| `carved_25pct_1kwebp` | 2,799,884 | 451,823 | 288,328 | 1024x1024 WebP (112,958 B) | 650,491 | 1,684 | 16,401.3 ms | Crisp geometry; heavier than 15% |
| `carved_15pct_1kjpg` | 1,954,492 | 271,093 | 183,625 | 1024x1024 JPEG (200,947 B) | — | — | — | Slightly larger than WebP |
| **`carved_15pct_1kwebp` (Selected)** | **1,866,480** | **271,093** | **183,625** | **1024x1024 WebP (112,958 B)** | **469,617–469,761** | **1,683–1,684** | **5,319.4 ms (RTX 3050)** | **-87.2% GLB bytes, -85.6% building tris, crisp doorway/rotunda edges** |

### Visual Fidelity Check
- Overview comparison: `docs/performance/screenshots/glb_compare/carved_50pct_1kwebp_overview.png`, `carved_25pct_1kwebp_overview.png`, `carved_15pct_1kwebp_overview.png`.
- Close-up Brain Core rotunda comparison: `carved_50pct_1kwebp_ceo.png`, `carved_25pct_1kwebp_ceo.png`, `carved_15pct_1kwebp_ceo.png`.
- Curved rotunda masonry rings, doorway jambs, window mullions, coping stones, Reception switchback stairs, and crevice AO shading remained visually indistinguishable at normal and close camera distances with **`carved_15pct_1kwebp`**, while cutting vertex count by **82.1%** (`1,027,241 -> 183,625`), building triangles by **85.6%** (`1,878,665 -> 271,093`), and GLB bytes by **87.2%** (`14.57 MB -> 1.87 MB`).

---

## 5. Stage P1 Runtime Preview Measurement (`stage1_glb_preview.json`)

Measured in Playwright Chrome `vite preview` immediately after P1 alone (prior to P2 PBR/shader optimization and P3/P5 loop separation):

| Metric | P0 Baseline (`baseline_preview.json`, RTX 3050) | Stage P1 (`stage1_glb_preview.json`, Intel UHD active) | Delta |
|---|---:|---:|---|
| GLB payload size | 14,567,240 B | 1,866,480 B (+ 379,317 B meta) | **-84.6% combined asset bytes** |
| Cold scene ready | 5,375.2 ms | 3,029.6 ms | **-43.6%** (even on iGPU) |
| Warm scene ready | 3,448.7 ms | 1,688.6 ms | **-51.0%** |
| Total HTTP transfer | 15,539,284 B | 3,070,622 B | **-80.2%** |
| Total rendered triangles | 2,005,879 | 469,761 | **-76.6%** |
| Switch stress post-GC JS heap | 151.46 MB | 48.20 MB | **-68.2%** |
| Camera drag wall time (6 steps) | 50,601.5 ms (RTX 3050) | 10,714.0 ms (Intel UHD) | **-78.8%** |
