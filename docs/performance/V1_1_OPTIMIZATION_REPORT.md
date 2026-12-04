# AtelierOS Desktop `v1.1.0` Performance, Layout & Signed Updater Report

**Branch:** `feat/v1.1-performance-desktop-updater`  
**Measured Build:** `client/atelier-planner/src-tauri/target/release/atelier-os.exe` (`1.1.0`)  
**Benchmark Harness:** `scripts/benchmark_desktop.py --runs 3` (**DevTools completely closed** for Pass 1A/1B CPU/RAM/PDH GPU; **Headless CDP WebSocket** with DevTools UI closed for Pass 2 WebGL & DOM telemetry)  
**Test Hardware:** Intel Core i5-12450HX (12 logical threads), Intel UHD Graphics (`ANGLE D3D11 vs_5_0 ps_5_0`), 1920×1080 display, Windows 11 26H2.

---

## 1. Before vs. After Benchmark Summary (3-Run Medians, DevTools Closed)

| Scenario / Metric | `v1.0.0` Baseline | `v1.1.0` Optimized | Delta |
|---|---:|---:|---|
| **Static 3D Idle GPU (`Intel UHD`)** | **58.92%** (restored) / **69.03%** active | **0.00%** median (`0.5%` CPU p95) | **~100% idle GPU eliminated** |
| **Static 3D Idle Machine CPU** | **8.35%** (`4.28%` restored) | **0.00%** median (`0.5%` p95) | **~100% idle CPU eliminated** |
| **Minimized GPU (`Intel UHD`)** | **59.53%** (63.46% peak) | **0.00%** median | **~100% minimized GPU eliminated** |
| **Minimized Machine CPU** | **4.26%** (`51.15%` 1-core) | **0.00%** median (`0.75%` p95) | **~100% minimized CPU eliminated** |
| **Static 2D Idle GPU (`Intel UHD`)** | **48.95%** (68.81% peak) | **0.00%** median (isolated check: `0.00%` med, `0.45%` pk) | **~100% 2D idle GPU eliminated** |
| **Static 2D Idle Machine CPU** | **4.42%** (10.01% w/ patrol) | **0.00%** median (`1.5%` p95) | **~100% 2D idle CPU eliminated** |
| **Warm Boot (10s Machine CPU / GPU)** | **7.35%** CPU / **17.72%** GPU | **1.12%** CPU / **0.00%** GPU | **-84.8% CPU**, **-100% med GPU** |
| **Working Set RAM (Restored/Minimized)** | `2,216.6–2,267.8 MB` | `1,890.4–1,966.6 MB` | **~300–375 MB lower** |
| **WebGL Draw Calls / Frame (3D)** | **3,950** | **1,688** | **-57.3% draw calls** |
| **WebGL Geometries in Memory** | **3,882** | **1,522** | **-60.8% geometries** |
| **`THREE.InstancedMesh` Batches** | **13** | **90** | **+592% batched instancing** |
| **Point Lights in 3D Scene** | **29** | **12** | **-58.6% fragment light cost** |
| **Default Quality Profile** | `high` (unthrottled) | `balanced` (`Eco / Balanced / Ultra`) | Conservative laptop default |
| **3D Camera Drag Interactive FPS** | **12.04 FPS** (`p50=48.7ms`, 28 jank) | **130.8 FPS** (`p50=6.9ms`, 2 jank) | **+10.9× smoother framing** |
| **2D Compositor FPS / 2D Listeners** | **52.64 FPS** (`2,999` listeners) | **144.02 FPS** (`1,618` listeners) | **0 jank**, **-46% listeners** |
| **Default Window Launch Bounds** | `1440×900` floating window | `1920×1080` maximized borderless (`dwm_rect == work_area`) | Preserves Windows taskbar |
| **Startup Workspace Hydration** | Blank floor until GLB finishes | `291` objects / `139` seats / `7` staff immediately hydrated | Zero `0 Employees / 0 Seats` |

> **Demand-Driven Proof (Live CDP Check):** Over a 3.0s static 3D idle interval, `renderer.info.render.frame` advanced **`0` frames**. Triggering *Start Standup* immediately woke rendering to **`225` frames in 2.0s** until motion settled.

---

## 2. Implemented Changes

### Performance & Rendering (`Eco / Balanced / Ultra`)
- **Three.js On-Demand Rendering (`AtelierEngine.ts`, `AgentController.ts`):** Stops scheduling `requestAnimationFrame` when camera damping, agent paths/standup motion, door animations, pulse rings, and simulation state are idle; pauses immediately when `document.hidden` or switched to 2D; wakes on pointer/keyboard/resize/1.5s ambient clock heartbeat.
- **2D Phaser Sleep Loop & 30 FPS Cap (`OfficeScene.ts`, `Office2DCanvas.tsx`):** Eliminated continuous idle patrol/standing wake locks (`meetN >= 2` / passive bots), stopped redundant 200ms React state emissions when idle, capped active hardware 2D rendering at `30 FPS` (`10 FPS` software fallback), and sleeps `game.loop` cleanly once motion settles.
- **GPU Draw-Call & Shader Reduction (`StaticBatcher.ts`, `catalog.ts`, `GlassPresets.ts`, `PostFX.ts`, `RightPanel.tsx`):**
  - Replaced `transmission` physical glass passes with non-transmissive architectural glass materials so Three.js never renders a double full-scene refraction FBO pass.
  - Added `StaticBatcher` (`THREE.InstancedMesh` grouping identical static furniture sub-meshes with full picking & drag exclusion) plus shared catalog geometry/material caching.
  - Removed 17 redundant fixture `PointLight` instances on pendant lamps.
  - Bypassed `EffectComposer` when bloom is off (`eco` / software fallback) and stopped `VoiceWave`'s idle 60 FPS canvas loop.
- **Quality Tiers (`qualitySettings.ts`, `App.tsx`):** Implemented `Eco` (Low Power), `Balanced` (Recommended default), and `Ultra` (High Quality) with one-time legacy `'high' -> 'balanced'` migration and live WebGL hardware adapter reporting in Settings.
- **Instant Hydration (`useAtelier.ts`, `AtelierEngine.ts`, `App.tsx`):** Synchronously pre-hydrates catalog seats and workspace items from `loadOrInitializeWorkspace()` before GLB finish and displays a dark non-blocking initialization overlay instead of an unpopulated plinth.

### Desktop Chrome, Startup Sizing & Frameless Layout
- **Borderless Maximized Launch preserving Taskbar (`tauri.conf.json`, `lib.rs`, `desktopBridge.ts`, `TopBar.tsx`, `index.css`):**
  - Enabled `"decorations": false`, `"visible": false`, `"maximized": true`, `"fullscreen": false`, `"minWidth": 1024`, `"minHeight": 680`, and `"title": "AtelierOS"`.
  - Added `tauri-plugin-window-state` configured strictly with `StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED` (excluding `VISIBLE | DECORATIONS | FULLSCREEN` so upgraded installs never restore old native borders or stay hidden).
  - Reveals the window cleanly after the first painted React frame (`revealDesktopWindow()` + Rust 6s failsafe) and re-runs `ResizeObserver` / `engine.resize()`, verified across both `1920×1080` maximized and `1440×900` restored states with zero black borders.
  - Replaced `"AI Company OS"` subtitle with clean `AtelierOS` + `BETA` badge, draggable top header (`data-tauri-drag-region` + double-click maximize), and native-parity Minimize / Maximize-or-Restore / Close controls.

### Signed Tauri v2 Updater & Branded Updating Experience
- **Updater Pipeline (`tauri.conf.json`, `lib.rs`, `capabilities/default.json`, `release-windows.yml`):**
  - Integrated `tauri-plugin-updater` + `tauri-plugin-process` with `bundle.createUpdaterArtifacts: true` and passive Windows installer handoff (`installMode: "passive"`).
  - Generated Ed25519 Minisign keypair out-of-repo (`~/.tauri/atelieros-updater.key`); embedded only the **public key** (`key_id: 2a4d8f07d7d23337`) in `tauri.conf.json`.
  - Updated `.github/workflows/release-windows.yml` to build & sign installers via GitHub secrets (`TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) and publish signed `latest.json` manifests without affecting the `v1.0.0` tag.
- **UI & Persistence Safety (`updaterService.ts`, `UpdatePromptCard.tsx`, `UpdatingScreen.tsx`, `App.tsx`):**
  - Passive non-blocking startup (4.5s post-boot) & periodic 6h checks, manual Settings update button, **Remind me later** persistence, bottom-right notification card, and full-window dark updating screen with honest byte-accurate progress and timestamped real event logs.
  - Flushes & snapshots SQLite to `pre-update` backup before launching the Windows installer, keeping `%APPDATA%\com.atelieros.desktop\atelieros.db` intact (`291` objects, `7` staff verified before and after all tests).

---

## 3. Release Verification Checklist & Signing Secret Setup
- Built & cryptographically verified (`Ed25519`/`blake2b` Minisign check against embedded `pubkey`):
  - `AtelierOS_1.1.0_x64-setup.exe` (`20.75 MiB`, SHA256 prefix `9a5f1cd44cf7c463`) — signature verified & 1-byte tamper rejected.
  - `AtelierOS_1.1.0_x64_en-US.msi` (`21.49 MiB`, SHA256 prefix `33e58d8172f1194d`) — signature verified & 1-byte tamper rejected.
- To enable signed GitHub Release auto-updates in CI, add repository secrets:
  - `TAURI_SIGNING_PRIVATE_KEY`: contents of private Minisign key file (`~/.tauri/atelieros-updater.key`, never committed to git).
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: key passphrase (if set).
