# AtelierOS v1.2.0 — Windows Desktop Release Notes (Pre-Release / Signing Pending)

> **Distribution Status:** All `v1.2.0` stabilization changes are merged into `main` (`eedcada7bb9ac170b0650553d6611c915eeb6e36`).  
> **Public Release Hold:** Public GitHub Release `v1.2.0` installers, Minisign `latest.json` rollout, and `loisekk.AtelierOS` WinGet `1.2.0` manifests are intentionally **not published yet** until Windows Authenticode signing (`WINDOWS_SIGNING_*` / Store MSIX certification) is completed. Existing public **`v1.1.0`** remains active and untouched.

---

## Highlights

- **Explicit Auto vs. Manual Graphics Modes & Target FPS Cap (`60` / `30` / `Native`):**
  - Separates `Auto (Recommended)` (profiling Intel UHD / Iris Xe / SwiftShader -> `Eco`/`Balanced`, NVIDIA RTX / AMD RX discrete GPUs -> `High`) from explicit `Manual` quality choices so manually selected tiers are **never** silently overwritten on lag spikes (displays only a brief advisory toast on sustained lag).
  - Adds VSync-aligned frame pacing (`60 FPS` default, `30 FPS`, `Native` monitor refresh) in `SingleFrameScheduler.ts`. Verified RTX 3050 active throughput stays paced at **`52.25–59.27 WebGL FPS`** (`18.9%–21.9%` GPU 3D engine) instead of running uncapped, while **DevTools-closed idle drops to `0.0%` GPU 3D engine and `0.0%–0.07%` CPU**.
- **Native Win32 Minimize Pause (`atelier://window-visibility`):**
  - Pauses both Three.js 3D WebGL submits and Phaser 2D rendering immediately when the desktop window is minimized (`0.0 WebGL FPS`, `0.0%` GPU on Intel UHD & RTX 3050), closing the WebView2 `document.hidden === false` gap.
- **GPU Load, Shader Pre-Warm & `preserveDrawingBuffer: false` VRAM Reduction:**
  - Lazily allocates and disposes post-processing `EffectComposer` / `UnrealBloomPass` resources only when bloom is active (cutting shared Intel UHD GPU memory from `~423–426 MB` to `~309–312 MB`).
  - Extends async `compileAsync` shadow pre-warming and culls shadows on small non-role props, cutting `gpu_render_shadow` from `5,841.88 ms` (`5.84 s`) on cold RTX orbit down to **`29.25 ms` cold / `8.23–11.20 ms` settled**.
  - Verified `preserveDrawingBuffer: false` in `Office2DCanvas.tsx` saves **`-169.66 MB`** dedicated RTX 3050 VRAM (`492.61 MB` vs `662.27 MB`) with zero blank frames on resize.
- **UI Scrolling & Bidirectional 3D/2D Camera Zoom Fixes:**
  - Restores independent wheel scrolling inside sidebars, Settings (`+613 px`), Customize drawers (`+960 px`), and modals with `0.0` camera drift, while preserving canvas pointer-centered zoom in 3D and 2D (`+` / `=` / `-` / `R` / `0`, trackpad `ctrlKey` pinch, `maxDistance: 136`, unlocked 2D `full_campus` overview zoom).
- **Clean 2D Transition Veil & Zero Console Errors:**
  - Eliminates `Unable to preventDefault inside passive event listener` and false-positive `WebGL Context lost. Renderer disabled` Phaser teardown warnings via one dedicated non-passive canvas wheel listener and synchronous pre-loss Phaser cleanup.
  - Replaces the dark checkerboard flash with a warm `#171312` crossfade (`Preparing 2D Top View...`) gated on `OfficeScene`'s actual first `postrender` frame, plus background preloading after 3D ready.
- **SQLite Settings Upgrade & Store Channel Readiness:**
  - Persists `atelier.qualityTier.migratedV2`, `atelier.qualityMode.v1`, and `atelier.targetFps.v1` through `ALLOWED_SETTING_KEYS`, preserving all `v1.0.0` / `v1.1.0` `atelieros.db` workspace data seamlessly.
  - Adds `--features microsoft-store` compile-time & Win32 `GetCurrentPackageFullName` runtime channel detection plus `tauri.microsoftstore.conf.json` and `packaging/msix/AppxManifest.xml` for Store MSIX packaging.

---

## Installer & Verification Checksums (`SHA256`)

- *GitHub Releases (`v1.2.0`):* **Pending Windows Authenticode certificate configuration.** Checksums (`SHA256SUMS.txt`) and `latest.json` will be attached directly by `.github/workflows/release-windows.yml` once signed release publishing is triggered.
- *Upgrade Compatibility:* Tested locally via isolated `v1.1.0 -> v1.2.0` SQLite upgrade (`291` workspace objects, settings migration, zero data loss).
