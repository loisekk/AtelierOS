# AtelierOS v1.2.0 — Windows Desktop Release

AtelierOS `v1.2.0` is a stabilization, GPU efficiency, interaction, and distribution release building directly on `v1.1.0` while preserving full `atelieros.db` workspace backward compatibility.

## What's New

- **Explicit Auto vs. Manual Graphics Modes & Target FPS Cap:** Separated `Auto (Recommended)` GPU profiling (`Eco` / `Balanced` / `High`) from `Manual` quality selection in Settings alongside configurable VSync-aligned frame pacing (`60` default, `30`, `Native`). Manual quality tiers are never silently overwritten under load.
- **Native Win32 Minimize Render Pause (`atelier://window-visibility`):** Pauses both Three.js 3D WebGL submits and Phaser 2D loops immediately when the desktop window is minimized (`0.0%` GPU / `0.0 WebGL FPS`), resolving WebView2 `document.hidden === false` background rendering.
- **Microsoft Store Dual-Channel Architecture:** Added `--features microsoft-store` and runtime `GetCurrentPackageFullName` container detection alongside MSIX packaging templates (`packaging/msix/`, `release/microsoft-store/`) while preserving Minisign auto-updates for GitHub Desktop installs.

## Performance Improvements

- **Idle & Active GPU Reduction:** Lazy allocation/disposal of offscreen Bloom (`EffectComposer` / `UnrealBloomPass` / `OutputPass`) reduced shared Intel UHD GPU memory from `~423–426 MB` to `~309–312 MB`. Synchronized RTX 3050 active throughput stays paced cleanly within `60 FPS` (`52.25–59.27 WebGL FPS` at `18.9%–21.9%` GPU 3D engine), and DevTools-closed 60s idle holds `0.0%` GPU 3D engine (`0.0%–0.07%` CPU).
- **Shader Pre-Warm & Shadow Culling:** Extended async `compileAsync` warmup to `sunLight.shadow.camera` and culled small non-role shadow casters, cutting cold RTX orbit shadow pass cost from `5,841.88 ms` (`5.84 s`) to `29.25 ms` (`8.23–11.20 ms` settled).
- **2D VRAM Optimization & Smooth Transition Veil:** Switched 2D Phaser WebGL context to `preserveDrawingBuffer: false` (`-169.66 MB` dedicated VRAM on RTX 3050: `492.61 MB` vs `662.27 MB`), added `#171312` crossfade transition veil gated on `OfficeScene` first `postrender`, and background-preloaded 2D assets after 3D startup.

## Bug Fixes

- Eliminated repeated `Unable to preventDefault inside passive event listener invocation` DevTools errors by removing Phaser's passive wheel cancellation and binding one `{ passive: false }` wheel listener directly on the 2D canvas.
- Eliminated false-positive `WebGL Context lost. Renderer disabled` warnings during 30s inactive-2D memory eviction by calling synchronous `game.runDestroy()` prior to `WEBGL_lose_context.loseContext()`, plus unexpected active context-loss recovery tracking.
- Restored independent scrollbar scrolling inside sidebars, Settings, Customize drawers, and modals without camera zoom drift (`overscroll-behavior: contain` + canvas-target wheel gating).
- Expanded 3D/2D camera zoom-out range (`CAMERA_LIMITS.maxDistance = 136`, orthographic zoom `[0.28, 4.0]`, unlocked 2D `full_campus` zoom, trackpad pinch, uniform `+`/`=`/`-`/`R`/`0` keys).
- Fixed discrete GPU mis-tiering, `applyQualityConfiguration` overwriting `qualityMode`, Vite watcher `EBUSY` reloads during Cargo builds, and SQLite settings persistence for `atelier.qualityTier.migratedV2`, `atelier.qualityMode.v1`, and `atelier.targetFps.v1`.

## Security & Reliability Improvements

- Preserves hardened Tauri CSP (`ws://127.0.0.1:8000` / `ws://localhost:8000`), typed `rusqlite` allowlisted commands (`ALLOWED_SETTING_KEYS`), pre-update SQLite backups, `devtools: false`, and Minisign updater signature verification against the existing public key (`v1.1.0` -> `v1.2.0` automatic in-app update compatible).

## Installation Instructions

1. **Direct Windows x64 Installer:** Download `AtelierOS_1.2.0_x64-setup.exe` (or `AtelierOS_1.2.0_x64_en-US.msi`) from the release assets below and verify its digest against `SHA256SUMS.txt`.
2. **PowerShell Verified Installer:**
   ```powershell
   irm https://raw.githubusercontent.com/loisekk/AtelierOS/main/scripts/install-windows.ps1 | iex
   ```
3. **Existing `v1.0.0` / `v1.1.0` Users:** Upgrading preserves all workspaces and settings in `%APPDATA%\com.atelieros.desktop\atelieros.db`, or you can click **Update Now** in the bottom-right in-app update prompt inside `v1.1.0`.

## Known Limitations

- **No Commercial CA Authenticode Signature Yet:** Release executables are cryptographically signed for Tauri Minisign auto-updates (`.sig`), **not** Authenticode-signed with a commercial OV/EV code-signing certificate (`WINDOWS_SIGNING_PFX_*` not configured). Windows Defender SmartScreen may display an "Unknown publisher" prompt on first manual download (**More info -> Run anyway**). A separate Microsoft Store **MSIX** submission package (`release/microsoft-store/`) is prepared for zero-warning Microsoft Store distribution via Partner Center re-signing.
- **Upgrade Verification Scope:** Preserved SQLite upgrade compatibility was tested in isolated sandboxes (`msiexec /a` administrative extraction + isolated `ATELIEROS_DATA_DIR` runtime copy of `v1.1.0` data) rather than a separate clean Windows VM so existing host installations remain untouched.
