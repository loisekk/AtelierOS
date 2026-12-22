# Changelog

All notable changes to **AtelierOS Desktop** (`com.atelieros.desktop`) are documented in this file.

## [2.0.1] - 2026-12-22

Critical packaging & reliability patch making the Windows desktop app genuinely self-contained by bundling the Python Core Engine runtime inside both GitHub installers and the Microsoft Store MSIX, plus loopback CSP, restart reconciliation, accessibility, and Skills scope fixes.

### Fixed
- **Bundled Self-Contained Python 3.12 Core Engine (P1):** Added `scripts/build-python-engine.ps1`, `python_engine/requirements.runtime.txt`, and `python_engine/requirements.runtime.lock.txt` packaging the PSF Authenticode-signed CPython `3.12.10` embeddable runtime, pinned `cp312-win_amd64` runtime wheels, non-test `python_engine/` modules, and `builtin_skills/` via Tauri `bundle.resources` and MSIX staging. Wired into both `ci.yml` and `release-windows.yml`.
- **Deterministic Sidecar Resolution, Drained Stderr & Diagnostics (P1):** `SidecarManager` now resolves strictly from Tauri's trusted `resource_dir()` / install directory in production (no CWD or `PATH` Python fallback), continuously drains a bounded redacted stderr ring buffer so sustained stderr never blocks the child process, retries ephemeral loopback binds up to 3 times on conflict, and distinguishes missing resources, missing interpreter, missing dependency, spawn failure, startup exit, auth failure (`401`/`403`), and health timeout diagnostics.
- **Dynamic Sidecar Port vs Loopback CSP (P1):** Updated `tauri.conf.json` `connect-src` from single-port `:8000` to narrowly scoped loopback dynamic ports (`ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*`) so WebView HTTP/WebSocket traffic succeeds when port `8000` is occupied (zero external wildcards or `0.0.0.0`).
- **Process & Session Restart Reconciliation (P2):** `reconcile_stale_runtime_state_conn` now marks unrecovered sessions and `process_runs` as `interrupted` (not `crashed`/`failed`), `classifyProcessLifecycle` surfaces legacy `v2.0.0` `reconciled_after_restart` rows as `Interrupted (reconciled)` (and orphan `running` rows without live handles as `Interrupted`), `ProcessesWorkspace` replaces `Running / Unknown` with truthful `Running` / `Unavailable (reconciled)` / `Unknown (ended)`, and `AgentInspectorView` downgrades restart reconciliation alerts from error to warning.
- **Accessibility & Skills Scan Scope (P2):** Added `htmlFor`/`id` associations for the three Inspector context `<select>` controls, explicit `aria-label` attributes on terminal inputs (including xterm's helper textarea), semantic `<main>` landmarks on Office, Inspector, and Settings views, and a visible `Scan Workspace` label + active scan scope note in `SkillsCenterPanel`.

## [2.0.0] - 2026-12-21

Major Windows desktop release consolidating Phases 1–10.2 into a unified local-first AI-agent operating environment with independent terminal modes, capability-aware ACP workflows, persistent agents and orchestration, operational diagnostics, and hardened Windows packaging.

### Major Improvements
- **Three Mutually Exclusive Terminal Modes (One Canonical Viewport):** Rebuilt `RuntimeTerminalWorkspace` into **Mode A — Shell** (`cmd.exe` / PowerShell / `pwsh` defaulting to `%USERPROFILE%`), **Mode B — CLI TUI** (full-viewport interactive coding CLIs with alternate-screen, truecolor, mouse reporting, and `ResizePseudoConsole`), and **Mode C — ACP Session** (structured Agent Client Protocol conversations). Pooled per-session xterm instances eliminate overlapping layers and preserve inactive buffers across switches, with double-rAF `FitAddon.fit()` -> `ResizePseudoConsole`.
- **Single Terminal Maximize / Restore (`Ctrl+Shift+M`):** Expands Shell, CLI TUI, or ACP edge-to-edge without stealing `Escape` from terminal applications.
- **Session Management & SQLite Schema v10:** Added `agent_sessions.display_label` and `archived_at`, grouped **Running / Stopped / Recent history** rail, compact `⋯` menus (Rename, Stop, Stop & Remove, Reopen, Restore History, Remove from Recent, Delete Local Record, Clear Finished Sessions, Show Archived), and audit-preserving soft-archive when referenced by runs, approvals, inbox items, or events.

### New Functionality
- **Capability-Aware ACP Workflow & Event Stream (`AcpEventStreamView`):** Beginner-friendly ACP empty state listing compatible agents (`OpenCode`, `Antigravity`, `Gemini CLI`), negotiated `agentCapabilities` / `authMethods` persistence, structured streaming messages/tool diffs/plans/permissions, missing-session recovery without fabricated history, and capability-gated remote deletion (OpenCode `1.19.6` truthfully reports unsupported `-32601`).
- **Dynamic CLI Discovery & Provider Branding:** Honest `ready` / `not_installed` / `Auth: unknown` reporting for `OpenCode`, `Codex CLI`, `Claude Code`, `Antigravity CLI (agy)`, `Qwen Code`, `Gemini CLI`, and `Aider`, bundled local official Antigravity & Codex SVG marks, and on-demand CLI model discovery.
- **Persistent Agents, Tasks, Inbox, Memory, Projects & Capabilities:** Full local-first orchestration stack (Rust host authority + lazy Python engine), approved-root project routing, MCP server registry, Skills catalog, Integrations center, single-use exact-action approvals, independent checker verdicts, and optional Voice settings (zero ML/voice weights bundled).
- **HUD Simplification & Immersive 3D Focus:** Removed redundant bottom HUD, moved `Start Standup` left of `Office`, moved `Seats Placed` / `Cognitive Engine` / `Transcripts & Activity` to `RightPanel`, moved `2D Room Zones` to `LeftPanel` (2D only), unified attachments into `Attach Context`, portaled `UsagePopover` / `ActiveSessionsPopover` / voice / time popovers, and added `F` / `Esc` immersive 3D focus mode.
- **Default Typography (`JetBrains Mono`):** Switched UI/terminal/canvas defaults to offline bundled `@fontsource/jetbrains-mono` while preserving explicit saved user font preferences.

### Performance Improvements
- **ConPTY Streaming & Typing Latency:** Split `StreamRedactor::redact_live_chunk` (no prefix holdback during live keystroke echo) from on-disk `TranscriptWriter` split-secret holdback; replaced idle-time gating with rolling byte-rate burst coalescing over Tauri v2 `Channel` streaming; normalized `TERM=xterm-256color` / `COLORTERM=truecolor`. Verified CMD echo `p50=0.21 ms / p95=0.30 ms` and 10k-line stress in `0.520 s` (`7` chunks, `~828 KB/s`).
- **Startup & Idle Efficiency:** Removed passive startup CLI polling (`0` CLI subprocesses in cold/warm `boot_10s`), kept `PerformanceGovernor` suspending 3D WebGL (`0` renders in Terminal foreground, `0.0%` idle/minimized CPU), and verified `34.0 MB` post-GC JS heap (`976` listeners) after 10× 2D↔3D switches.

### Terminal, Lifecycle & Operational Diagnostics Fixes
- Fixed `runtime_stream_terminal_output` `page.next_seq.saturating_sub(1)` off-by-one that dropped every second ConPTY output chunk.
- Fixed `validate_cli_executable` rejecting vendor-installed CLIs inside `%USERPROFILE%` when `workspace_root` defaults to `%USERPROFILE%` (while keeping non-vendor, explicit-override, and repo-workspace binaries rejected).
- Fixed `runtime_start_terminal_session` overwriting existing agent identity (`INSERT OR IGNORE` + dedicated `agent-console-<adapter>` IDs).
- Fixed `TASK_STATUS_EVENT_MAP["cancelled"]` (`task.failed` -> `task.cancelled`), blocked `shell` dispatch in `orchestrator.dispatch_task`, classified operator-terminated Win32 exit `1` as `closed`, added 6-dimension state matrix + grouped alerts, and moved `probeCliRuntimes()` + sidecar RPCs out-of-band in `AgentInspectorView` (fixing stuck `Syncing…`).
- Fixed `message_type` HTTP 400 (`'instruction'`/`'note'`/`'operator_message'` -> `'direct_message'`).

### Security, Licensing & Packaging
- Reconciled canonical license across `LICENSE`, `README.md`, `CONTRIBUTING.md`, `Cargo.toml`, `tauri.conf.json`, and `THIRD_PARTY_NOTICES.md` to **Apache License 2.0**.
- Preserved OS Credential Manager secret storage, `Job Object` teardown, strict CSP, approved-root canonicalization, and Microsoft Store (`Loisekk.AtelierOS`, `2.0.0.0`) channel separation.
- Updated `scripts/install-windows.ps1` default target to `v2.0.0` and updated CI/release workflows to run all 24 Bun contract suites, full Python `unittest discover`, `cargo clippy --locked`, `cargo check --features microsoft-store`, and `cargo test --locked -- --test-threads=1`.

### Upgrade & Compatibility
- Forward-only SQLite migration to schema `v10` preserves all `v1.0.0`–`v1.2.2` workspaces, settings, agents, tasks, projects, approvals, and sessions with rolling backups in `%APPDATA%\com.atelieros.desktop\backups\`. Downgrading older binaries against a migrated v10 DB is unsupported.

### Known Limitations
- **Windows-only release:** macOS builds/DMG/notarization are not yet available.
- **Direct GitHub Authenticode:** Direct `.exe`/`.msi` installers use Minisign updater signatures only without a commercial CA Authenticode certificate (SmartScreen prompt possible).
- **OpenCode `1.19.6` ACP remote delete:** Returns `-32601 Method not found`; local archive/removal only.
- **First-Standup cold shadow-shader compile:** Measured at `3.46 s` once on a fresh WebView2 profile (`STANDUP_1`), dropping to `6.78 ms` max on `STANDUP_2`.

## [1.2.1] - 2026-12-08

### Added
- **Orthographic 3D Zoom Bounds & Text Input Shortcut Protection (`keyboardUtils.ts`, `AtelierEngine.ts`, `App.tsx`, `OfficeScene.ts`, `test-v12-stabilization.ts`):** Extracted shared `isEditableKeyboardTarget` and `ORTHO_ZOOM_LIMITS` (`0.28–4.0`) helpers so Three.js `OrbitControls` enforces consistent `[0.28, 4.0]` bounds in orthographic `Top Dollhouse View` mouse-wheel zoom and global `Delete`/`Backspace`/`Ctrl+Z`/`+`/`=`/`-`/`R`/`0`/WASD shortcuts never fire while typing inside inputs, textareas, selects, or `contentEditable` elements (`7/7` stabilization tests).
- **Microsoft Store Partner Center Identity & Public Privacy Policy (`AppxManifest.xml`, `PRIVACY.md`, `docs/pages/`):** Configured verified Partner Center identity (`Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`, Store ID `9MSPJGC54T24`) alongside a public GitHub Pages Privacy Policy and verified Store screenshots/assets.

### Fixed
- **Release Workflow Tag Existence Check (`.github/workflows/release-windows.yml`):** Wrapped `gh release view` inside `ErrorActionPreference = 'Continue'` so pushing a brand-new `v*.*.*` tag never fails step 14 before reaching `softprops/action-gh-release`, and ensured UTF-8 encoding when loading `RELEASE_NOTES_*.md`.

## [1.2.0] - 2026-12-07

### Added
- **Auto vs. Manual Graphics Modes & Target FPS Cap (`qualitySettings.ts`, `SingleFrameScheduler.ts`, `App.tsx`):** Separated explicit `Auto (Recommended)` (`auto`) and `Manual` (`manual`) graphics modes alongside configurable VSync-aligned frame pacing (`60` default, `30`, `Native`) in Settings. Manual tier selection never auto-downgrades silently and displays only a non-intrusive advisory toast under sustained lag (`checkManualLagAdvisory`).
- **Tauri Win32 Minimize Pause Event (`src-tauri/src/lib.rs`, `useAtelier.ts`, `AtelierEngine.ts`, `Office2DCanvas.tsx`):** Listens to Tauri window resize/focus events and emits `atelier://window-visibility` (`{ minimized }`), halting 3D WebGL submits and 2D Phaser loops immediately even when WebView2 reports `document.hidden === false`.
- **Microsoft Store MSIX Channel Separation (`src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `updaterService.ts`, `App.tsx`, `packaging/msix/AppxManifest.xml`):** Added the `microsoft-store` Cargo feature (`tauri.microsoftstore.conf.json` + runtime Win32 `GetCurrentPackageFullName` detection) so Store MSIX packages disable the GitHub self-updater and show Store-managed update status while standard GitHub desktop installers preserve Minisign auto-updates.
- **v1.2 Stabilization Verification Suite (`scripts/test-v12-stabilization.ts`, `.github/workflows/{ci.yml,release-windows.yml}`):** Added `bun run test:stabilization` (`6/6` suites covering scheduler FPS pacing, GPU/Auto-Manual heuristics, passive-wheel non-cancellation on overlays, and synchronous Phaser eviction teardown order) and wired it into CI and release verification gates alongside optional CA-issued `WINDOWS_SIGNING_PFX_BASE64` Authenticode pre-Minisign signing support.

### Changed
- **GPU Load, Shader Pre-Warm & Offscreen PostFX Lifecycle (`PostFX.ts`, `AtelierEngine.ts`, `MaterialTheme.ts`, `SpatialConfig.ts`):**
  - Lazily allocates and releases `EffectComposer` / `UnrealBloomPass` / `OutputPass` only when bloom is active, reducing shared GPU memory on Intel UHD `0x468B` from `~423–426 MB` to `~309–312 MB`.
  - Extended asynchronous `compileAsync` warmup to include `sunLight.shadow.camera`, culled shadow casting on small non-role props (`891` casters), sets `environmentIntensity = 0` in `fastPBR`, and yields under >`8 ms` backpressure — cutting `gpu_render_shadow` from `5,841.88 ms` (`5.84 s`) to `29.25 ms` on cold forced-RTX orbit (`8.23–11.20 ms` settled).
  - Verified desktop throughput with synchronized telemetry at `60 FPS` target cap: **RTX 3050** sustains **`52.25–59.27 WebGL FPS`** (`157–178` submits in `3.003–3.007 s` across `Ultra` + `6/24/48` `Auto High` walkers at `18.92%–21.90%` GPU 3D engine; `0.0%` GPU 3D engine and `0.0%–0.07%` CPU across a 60s DevTools-closed idle run); **Intel UHD `0x468B`** (`Auto Eco`) sustains `47.39–50.60 WebGL FPS` (`20.85–21.63 ms` direct frame GPU) across `6–48` walkers, and `0.0 WebGL FPS` (`0.0%` GPU) minimized on both GPUs.
- **3D & 2D Camera Zoom-Out, Pinch & Keyboard Controls (`SpatialConfig.ts`, `AtelierEngine.ts`, `OfficeScene.ts`, `App.tsx`):** Expanded 3D perspective `CAMERA_LIMITS.maxDistance` (`88 -> 136`), broadened orthographic zoom `[0.28, 4.0]` (`1.0 -> 0.416` tested), decoupled 2D `camMinZoom` from `camOverviewZoom` (`17.224 -> 13.714`), unlocked zoom in `full_campus`, added trackpad `ctrlKey` pinch scaling, and bound uniform `+`/`=`/`-`/`R`/`0` camera controls.
- **2D Chunk Preload, `preserveDrawingBuffer: false` VRAM A/B & Warm Transition Veil (`PixelTransitionOverlay.tsx`, `Office2DCanvas.tsx`, `OfficeScene.ts`, `App.tsx`):** Replaced the dark-purple checkerboard transition grid with a `#171312` crossfade veil (`Preparing 2D Top View...`) gated on `OfficeScene`'s actual first `postrender` emission (`firstFramePaintedRef`), background-preloaded `OfficeScene` after `sceneReady`, and kept `preserveDrawingBuffer: false` after A/B profiling showed `-169.66 MB` lower dedicated VRAM on RTX 3050 (`492.61 MB` vs `662.27 MB`) with zero resize flicker (`5.56%` / `5.53%` dark ratio on 720p resize).

### Fixed
- **Phaser Passive Wheel Error & Duplicate Listener (`OfficeScene.ts:718`, `evictionController.ts`):** Removed `domEv.preventDefault()` inside Phaser's `{ passive: true }` `input.on('wheel')` listener and replaced it plus the duplicate passive wake listener with one non-passive (`{ passive: false }`) `attachCanvasWheelListener` directly on `canvas`, matching cleanup options and eliminating repeated `Unable to preventDefault inside passive event listener invocation` DevTools errors.
- **Phaser `WebGL Context lost. Renderer disabled` on 2D Eviction (`Office2DCanvas.tsx`, `evictionController.ts`):** Executed synchronous `Phaser.Game.runDestroy()` teardown while the inactive 2D loop was sleeping so `WebGLRenderer.destroy()` removes `contextLostHandler` before `WEBGL_lose_context.loseContext()`, eliminating false-positive `WebGL Context lost. Renderer disabled` warnings while adding active unexpected-loss recovery/remount tracking.
- **Vite Watcher `EBUSY` & Tauri Target Reloads (`vite.config.ts`):** Excluded `**/src-tauri/target/**`, `**/src-tauri/gen/**`, `*.exe`, `*.pdb`, and `*.dll` from `server.watch.ignored`, keeping `src/` HMR active while stopping background Cargo/Tauri builds from triggering reload/file-lock errors.
- **Discrete GPU Mis-Tiering & SQLite Settings Persistence (`softwareRenderer.ts`, `qualitySettings.ts`, `desktopBridge.ts`, `src-tauri/src/lib.rs`):** Kept discrete RTX GPUs defaulting to `Auto (High)` instead of `Eco`/`Balanced`, fixed `applyQualityConfiguration` overwriting `qualityMode` back to `'manual'`, and persisted `atelier.qualityTier.migratedV2`, `atelier.qualityMode.v1`, and `atelier.targetFps.v1` through `syncDesktopSetting` and `ALLOWED_SETTING_KEYS` so manual graphics/FPS selections survive full restarts.
- **UI Panel Wheel Scroll & Zero Canvas Zoom Leakage (`styles/index.css`, `AtelierEngine.ts`, `OfficeScene.ts`):** Restored visible thin scrollbars with `overscroll-behavior: contain` and `min-height: 0`, disabled Phaser's global `preventDefaultWheel`, and gated canvas wheel listeners strictly to canvas targets (`e.target === domElement` / `canvasEl`), restoring independent `1280x720` panel scrolling (`left +376 px`, `right +78 px`, `settings +613 px`, `customize +960 px`, `agent modal +16 px`) with `0.0` camera drift.

## [1.1.0] - 2026-12-06

### Added
- **Universal Hardware Compatibility & Adaptive 4-Tier Quality Engine (`Eco`, `Balanced`, `High`, `Ultra`):** Added pre-context capability profiler (`detectHardwareCapabilities`) inspecting WebGL2 support, unmasked renderer/vendor, `maxTextureSize`, `maxSamples`, `maxVertexTextureUnits`, CPU cores, and device memory to pick an optimal default tier (`Eco` on budget Intel UHD / software WebGL, `Balanced` on Iris Xe / RDNA2+ APUs / unknown WebGL2, `High` on RTX / RX discrete GPUs).
- **Runtime Adaptive Quality Hysteresis (`AdaptiveQualityController`):** Monitors active 3D frame pacing (`38 ms` threshold, `4.5 s` sustained window, `>= 24` samples, `15 s` cooldown, `Eco` floor) to step down gracefully under sustained thermal/GPU load without triggering on transient spikes or overwriting saved preferences.
- **Typed Rust SQLite IPC Layer (`rusqlite v0.43.0`):** Replaced `@tauri-apps/plugin-sql` (`sql:allow-execute`, `sqlx`, `rsa`) with typed, allowlisted, parameterized Rust commands (`db_bootstrap`, `db_upsert_setting`, `db_upsert_workspace`, `db_recover_corrupt_workspace`) and transactional `VACUUM INTO ?1` hot backups.
- **Simulation / Render Decoupling (`SimulationClock`):** Fixed-ceiling (`<= 33.3 ms`) simulation clock with `0.50 s` catch-up budget ensuring deterministic agent locomotion, doors, pets, CEO FPP navigation, and day-cycle progression during GPU fence stalls (`Sim/Wall` ratio `0.999–1.007` across 6/24/48 walkers).
- **Minisign Auto-Updater UI & Channel Hygiene:** In-app update dialog, SemVer comparator, streaming download progress tracking, signature/HTTP/offline error classification, and remind-me-later persistence.

### Changed
- **Integrated GPU 3D Optimization (+128% to +154% Real WebGL FPS on Intel UHD `0x468B`):** Disabled costly hardware MSAA on integrated/software GPUs (`preferAntialias = false`), added lightweight `fastPBR` normal-detail uniform (`uEnableNormalDetail`) in `MaterialTheme`, tuned per-tier iGPU pixel ratio caps (`0.56x` Eco / `0.68x` Balanced / `0.85x` High), and decoupled 52-ray `WallSurfaceIndex` visibility sweeps from incoming log bursts and high-frequency orbit drags in `ScreenManager` — raising active Intel UHD WebGL throughput from `13.5–17.9 FPS` (Phase 3.1) to **`37.4–43.0 WebGL FPS`** while holding idle WebGL/CPU near zero (`0.00 WebGL FPS`, `0.27%` CPU).
- **Prebaked Offline Assets & 2D Eviction Lifecycle:** Offline carved `agent-build-v1-opt.glb` (`14.57 MB / 1.88M tris -> 1.87 MB / 271k tris`) + `26.5k` triangle wall proxy (`0.59 cm` mean probe error across 630 rays), `36` pre-baked WebP PBR textures, shared character geometry rigs, and 30s inactive Phaser 2D heap eviction with lossless remount.
- **High-Frequency Gateway Coalescing:** `GatewayStreamBatcher` ring buffer pushes terminal log streams directly to `ScreenManager` (`react_commits = 0` at `240–246 events/s` across 24 agents).
- **CI & Release Workflows:** Updated `.github/workflows/ci.yml` and `.github/workflows/release-windows.yml` to run all 9 frontend unit/simulation/nav suites, `eslint --max-warnings 0`, `bun audit`, `python_engine/test_security.py`, `python_engine/test_router.py`, `cargo clippy`, `cargo test`, and `validate-2d-layout.py`.

### Fixed
- **SQLite Workspace Switch Persistence Bug (`src-tauri/src/lib.rs`):** Added missing `"atelier.activeWorkspaceId.v1"` key (matching `workspacePersistence.ts`) to `ALLOWED_SETTING_KEYS`, fixing silent rejection of active-workspace switches against SQLite.
- **GPU Backpressure FPP/Idle-Staff Stall (`AtelierEngine.ts`):** Stepped `SimulationClock`, lighting, doors, and `ceoController` during `gpuBackpressured` ticks whenever interactive camera/FPP/agent motion is active.
- **Iris(R) Xe Classifier Regex (`softwareRenderer.ts`):** Updated `HIGH_PERF_IGPU_PATTERN` to match `Intel(R) Iris(R) Xe` trademark tokens accurately (`Recommended: Balanced`).
- **Tauri Security & Data Protection:** Restricted Tauri `connect-src` CSP strictly to `127.0.0.1:8000` / `localhost:8000`, removed hardcoded Neo4j credentials, hardened Docker Alpine sandbox to fail-closed allowlist + least privilege, fixed `test_router.py::test_classify` & `pytest` async compatibility, and gated `ATELIEROS_DATA_DIR` strictly under `#[cfg(any(debug_assertions, feature = "test-isolation"))]`.

## [1.0.0] - 2026-11-29

### Added
- Initial public Windows desktop release (`AtelierOS 1.0.0`) with offline Starter Workspace v1 (`291` objects, `139` seats), SQLite persistence (`atelieros.db`), 3D Three.js headquarters, 2D Phaser pixel-art office, NSIS/MSI installers, and WinGet manifest.
