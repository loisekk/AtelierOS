# AtelierOS v1.1.0 — Windows Desktop Release Notes

AtelierOS `v1.1.0` upgrades performance, hardware compatibility across integrated and dedicated GPUs, SQLite security boundaries, simulation accuracy, and update delivery while preserving full backward compatibility with `v1.0.0` user workspaces (`atelieros.db`).

## Highlights

- **Universal GPU Compatibility (`Eco`, `Balanced`, `High`, `Ultra` + Auto-Profiling):** Detects WebGL capabilities at startup (`detectHardwareCapabilities`) and automatically chooses the right rendering profile — disabling `8x` MSAA (`preferAntialias = false`), switching on lightweight PBR shading (`fastPBR`), and capping DPR cleanly on integrated GPUs (`Intel UHD`, `Iris Xe`, AMD Radeon APUs) and software fallback (`SwiftShader`), while unlocking full bloom, high-res shadows, and clearcoat glazing on `NVIDIA` / `AMD` discrete GPUs.
- **`+128%` to `+154%` Faster Active 3D on Intel UHD Laptops:** Decoupled 52-ray `WallSurfaceIndex` visibility sweeps from log bursts and high-frequency orbit drags (`ScreenManager`) and tuned iGPU fillrate — lifting `Intel(R) UHD Graphics (0x0000468B)` from `13.5–17.9 WebGL FPS` up to **`37.4–43.0 WebGL FPS`** (`41.12–41.72 FPS` across 6–48 walking agents) while holding **idle 3D at `0.00 WebGL FPS` (`0.27%` CPU)**.
- **Adaptive Runtime Hysteresis (`AdaptiveQualityController`):** Automatically steps down one tier if sustained frame times exceed `38 ms` over `4.5 s` (`>= 24` samples, `15 s` cooldown) without overwriting saved preferences on transient spikes.
- **Simulation Decoupled from Render Stalls (`SimulationClock`):** Fixed-ceiling (`<= 33.3 ms`) substep clock keeps agent walking, doors, pets, CEO first-person exploration, and day/night lighting advancing cleanly (`sim/wall = 0.999–1.007`) even under heavy GPU fence saturation.
- **Typed Rust SQLite Layer & `v1.0.0` Upgrade Safety:** Replaced `@tauri-apps/plugin-sql` (`sql:allow-execute`, `sqlx`, `rsa`) with parameterized `rusqlite v0.43.0` commands, transactional `VACUUM INTO ?1` hot backups, and `ALLOWED_SETTING_KEYS` including `"atelier.activeWorkspaceId.v1"`. Preserves existing `v1.0.0` `%APPDATA%\com.atelieros.desktop\atelieros.db` data automatically.
- **Prebaked Offline Assets & 2D Memory Eviction:** `agent-build-v1-opt.glb` (`14.57 MB / 1.88M tris -> 1.87 MB / 271k tris`) + `26.5k` wall proxy, `36` baked WebP PBR textures, `14`-mesh shared character rigs, 30s inactive Phaser 2D heap eviction with lossless remount, and coalesced `GatewayStreamBatcher` (`0` React commits at `240 events/s`).
- **Signed Auto-Updater UX & Installer Size Reduction:** Bottom-right non-blocking update notification (`What's New`, `Later`, `Update Now` -> `Restart to Update`) with active-work deferral, Settings `Check for Updates` status, pre-update SQLite WAL hot backups, Minisign `.sig` cryptographic verification, and **`-45.3%`** smaller installer (`AtelierOS_1.1.0_x64-setup.exe` `10.96 MiB` vs `20.04 MiB` in `v1.0.0`).

## Checksums (`SHA256`)

Verify via `dist/releases/v1.1.0/SHA256SUMS.txt` (`Get-FileHash <file> -Algorithm SHA256`).
