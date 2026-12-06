# Changelog

All notable changes to **AtelierOS Desktop** (`com.atelieros.desktop`) are documented in this file.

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
