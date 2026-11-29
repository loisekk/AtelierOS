# AtelierOS v1.0 — Asset & Bundle Optimization Report (Phase 2)

**Date:** 2026-11-29  
**Target:** `client/atelier-planner/dist/` (shipped payload inside Tauri 2 Windows installer)

---

## 1. Before / After Bundle Summary

| Metric | Before Cleanup | After Cleanup + Chunking | Change |
|---|---:|---:|---|
| Shipped `dist/` payload (`vite build` + offline fonts/FA) | `41.76 MB` (`40.21 MB` pre-offline assets) | `23.98 MB` | **`-17.78 MB` (`-42.6%`)** |
| Main JS chunk (`dist/assets/index-*.js`) | `1,923.02 kB` (`548.86 kB` gzip) | `786.74 kB` (`230.91 kB` gzip) | **`-59.1%` initial JS chunk** |
| Rolldown `> 1500 kB` chunk warnings | `1` warning | `0` warnings | Eliminated |
| ESLint errors / warnings | — | `0` errors, `0` warnings | Clean |

---

## 2. Removed Unreferenced & Redundant Shipped Assets

Verified zero runtime, TypeScript, CSS, script, or manifest references before removal:

1. **`public/models/agentmodel-v1.glb`** (`8.36 MB`) — Legacy intermediate GLB superseded by `agent-build-v1.glb`.
2. **`public/models/agent model.glb`** (`7.90 MB`) — Unreferenced legacy GLB copy.
3. **`public/assets/reference/`** (`AtelierOS Pixel 2d.png`, `central_canvas.png` · `1.35 MB`) — Development reference mockups shipped unnecessarily in `dist/`.
4. **`public/textures/background.png`** (`0.07 MB`) — Unreferenced texture file.
5. **`public/app/App.tsx`** (`0.03 MB`) & **`public/icons.svg`** (`0.005 MB`) — Stale template/copy files inside `public/`.
6. **`public/assets/pixel-world/animations/*.gif`** (`33` files · `0.08 MB`) — Unused preview GIFs (`OfficeScene.ts` consumes PNG `spritesheet.png` sheets directly).
7. **`src/App.css`, `src/assets/`** (`hero.png`, `react.svg`, `vite.svg`) — Unused Vite starter boilerplate.
8. **Loose debug/duplicate workspace clutter cleaned:** `assets/3d-atelierOS.png` (untracked byte-identical SHA-256 `FC35AD15...` duplicate of `assets/3d-model-atelierOS.png`), `.floorplan-*`, `.glbinfo.log`, `.glbmeta.json`, `user-layout.json`, `*.log`.

---

## 3. JS Chunk & Asset Quality Decisions (`vite.config.ts`)

- Added explicit Rolldown `manualChunks` separation in `client/atelier-planner/vite.config.ts`:
  - `phaser` (`1,194.29 kB` · `318.37 kB` gzip) & `OfficeScene` (`289.47 kB` · `56.30 kB` gzip) remain lazily loaded only when switching into 2D mode.
  - `three` (`735.99 kB` · `188.36 kB` gzip) isolated cleanly from application React logic.
  - `vendor-pdf` (`626.73 kB` · `186.86 kB` gzip: `jspdf`, `html2canvas`, `dompurify`) isolated cleanly from core startup paths.
  - `index` (`786.74 kB` · `230.91 kB` gzip) handles React shell & orchestration.
- **No lossy recompression applied to runtime media:**
  - `public/models/agent-build-v1.glb` (`13.89 MB`) already uses **Meshopt compression** (`MeshoptDecoder`), preserving architectural seal geometry and material fidelity.
  - `public/assets/pixel-world/**/*.png` (`563` crisp nearest-neighbor pixel-art textures, `6.13 MB`) kept bit-exact lossless.
- **Added offline fonts & icons (`@fontsource/archivo`, `manrope`, `jetbrains-mono`, `@fortawesome/fontawesome-free`):** eliminates runtime external HTTPS CDN requests while keeping `dist/` compact (`23.98 MB` total).
