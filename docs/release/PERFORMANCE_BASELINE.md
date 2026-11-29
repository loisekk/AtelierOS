# AtelierOS v1.0 — Performance & Security Baseline (Phases 3 & 4)

**Date:** 2026-11-29  
**Hardware / GPU:** Intel Core i5-12450HX · 16 GB RAM · `ANGLE (Intel, Intel(R) UHD Graphics (0x0000468B) Direct3D11 vs_5_0 ps_5_0, D3D11)`  
**Runtime target:** Vite `8.4.0` production build (`dist/` = `23.98 MB`)

---

## 1. Startup, Switching & Memory Baseline (Measured via `vite preview` + Chromium D3D11)

| Metric | Measured Result | Notes |
|---|---:|---|
| DOM Content Loaded | `537 ms` | Bundled local JS/CSS + local fonts (`@fontsource/*`) |
| Window `load` event | `542 ms` | Zero external HTTPS requests |
| Cold boot to 3D interactive (`291` objects placed) | `8,011.3 ms` | Includes `13.89 MB` Meshopt GLB load, doorway carving, campus setup & Starter Workspace v1 seed |
| Initial 3D Scene Geometries / Textures | `3,882` geometries · `129` textures | PostFX EffectComposer final pass active (`1` fullscreen blit pass after scene renders) |
| JS Heap Memory (`performance.memory`) | `347.14 MB` used / `391.01 MB` total | Combined Three.js scene + PBR textures + Starter Workspace |
| 3D -> 2D Switch Latency | `1,331.5 ms` (includes `1,200 ms` settle window; ~`131.5 ms` UI swap + dynamic Phaser import) | 3D canvas hidden cleanly via CSS without engine disposal |
| 2D -> 3D Switch Latency | `1,120.5 ms` (includes `1,000 ms` settle window; ~`120.5 ms` reactivate) | Preserves all `291` placed items (`0` state reset) |
| 3D Idle/Post-Load Frame Sample (`2s` rAF window) | `18.7 fps` (`53.39 ms` avg frame, `1,150 ms` max init hitch) | Measured on integrated Intel UHD Graphics in headless Chromium immediately post-boot |
| 2D Canvas Frame Sample (`2s` rAF window) | `23.5 fps` (`42.55 ms` avg frame, `1,216.6 ms` max atlas upload hitch) | Headless GPU initialization spike included in window |

---

## 2. Stability & Offline Isolation Verification

- **Console errors on boot & 2D/3D switches:** `0`
- **Uncaught page exceptions (`pageerror`):** `0`
- **External network requests (`https://` CDNs, fonts, analytics):** `0`
- **Failed network requests (`requestfailed` including WebSocket reconnect spam):** `0`
- **Crash recovery implemented:**
  - React top-level `AppErrorBoundary` (`src/app/AppErrorBoundary.tsx`) catches render failures, creates an SQLite DB backup (`backup_workspace_database('ui_error_boundary')`), and offers safe reload recovery.
  - WebGL `webglcontextlost` / `webglcontextrestored` handlers (`AtelierEngine.ts`) pause rendering cleanly without crashing and offer a non-destructive 2D fallback / reload card.
  - GLB load failures report cleanly via `onEngineError` instead of silent black screens.

---

## 3. Desktop Security Hardening Summary (`src-tauri/`)

1. **Strict Offline CSP (`tauri.conf.json`):**
   - `default-src 'self'`
   - `script-src 'self' 'wasm-unsafe-eval'` (required exclusively for Meshopt WASM decoder)
   - `style-src 'self' 'unsafe-inline'`
   - `font-src 'self' data:` (zero external Google/Cloudflare font CDNs)
   - `img-src 'self' asset: http://asset.localhost blob: data:`
   - `connect-src 'self' ipc: http://ipc.localhost blob: data:` (zero external remote endpoints)
   - `object-src 'none'`, `frame-ancestors 'none'`, `freezePrototype: false` (required by Three.js/Phaser class prototype initialization), `withGlobalTauri: false`, `"devtools": false` on `main` window.
2. **Native Navigation Guard (`src-tauri/src/lib.rs`):**
   - `navigation-guard` plugin inspects every `on_navigation` event; allows only `tauri://`, `http(s)://tauri.localhost`, `http(s)://asset.localhost`, `about:blank`, `blob:`, `data:` (and `localhost:5173` in debug builds only), blocking external hosts and `file://` URLs. Verified by `cargo test`.
3. **Least-Privilege Capabilities (`src-tauri/capabilities/default.json`):**
   - Grants `sql:default`, `sql:allow-execute` (parameterized `$1..$N` queries against `sqlite:atelieros.db`), window title/fullscreen/focus, core path/event/app defaults. Zero shell execution, zero arbitrary `fs` read/write scope, zero network fetch plugins.
4. **Zero XSS / Injection Sinks (`src/`):**
   - Verified zero uses of `<a href>`, `window.open`, `location.href =`, `eval`, `new Function`, `dangerouslySetInnerHTML`, or `innerHTML`.
5. **Gateway Isolation (`useGateway.ts`):**
   - Standalone desktop defaults offline with zero `127.0.0.1:8000` WebSocket polling. Optional developer toggle validates URLs strictly (`wss://` or loopback `ws://127.0.0.1` / `ws://localhost` / `ws://::1` only).
