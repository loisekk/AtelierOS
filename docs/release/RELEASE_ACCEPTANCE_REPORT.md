# AtelierOS v1.0 — Release Acceptance Report (Phase 7)

**Product:** `AtelierOS` (`com.atelieros.desktop`)  
**Version:** `1.0.0`  
**Platform Target:** Windows 11 x64 (`x86_64-pc-windows-msvc` · Microsoft Edge WebView2 `158.0.4370.45`)  
**Date:** 2026-11-29  

---

## 1. Release Artifacts & Checksums

| Artifact | Size | SHA-256 |
|---|---:|---|
| `client/atelier-planner/src-tauri/target/release/atelier-os.exe` | `21,943,296 B` (`20.93 MiB`) | Compiled LTO release binary |
| `client/atelier-planner/src-tauri/target/release/bundle/nsis/AtelierOS_1.0.0_x64-setup.exe` | `21,004,199 B` (`20.03 MiB`) | `EA63C8C5F358552B3B8E6BD86E751ABD32072C22E03E8633648A7D7710340477` |
| `client/atelier-planner/src-tauri/target/release/bundle/msi/AtelierOS_1.0.0_x64_en-US.msi` | `21,618,688 B` (`20.62 MiB`) | `10D8361C3EBE9950B9E6365ED74E71EDBC3D9772875FBF0F355EA3939CF34530` |

*Note: Installers do NOT bundle `python_engine/`, Docker dependencies, Redis/Qdrant/Neo4j, or source asset archives.*

---

## 2. Automated Code & Build Quality Gates

| Check | Command | Result | Notes |
|---|---|---|---|
| TypeScript Type Check | `bun run typecheck` (`tsc -b`) | **PASS** (`0` errors) | Covered both app and scripts tsconfigs |
| ESLint | `bun run lint` (`eslint .`) | **PASS** (`0` errors, `0` warnings) | Clean |
| Production Web Bundle | `bun run build` (`tsc -b && vite build`) | **PASS** (`4.05s`, `23.98 MB` dist, `0` chunk warnings) | Down from `41.76 MB` pre-cleanup (`-42.6%`) |
| Rust Clippy Lints | `cargo clippy --all-targets -- -D warnings` | **PASS** (`0` warnings, `0` errors) | Enforced `-D warnings` |
| Rust Unit Tests | `cargo test` | **PASS** (`3 passed, 0 failed`) | Navigation guard, backup reason sanitizer, SQLite migrations |
| Starter Persistence & Security Smoke | `bun run test:starter` | **PASS** (`6` assertions group pass) | Manifest `291` objects, seed/restart/corrupt/reset, gateway URL filter, checksum |
| Voice Router Smoke | `bun run test:voice` | **PASS** (`13/13` cases passed) | Local voice command router intact |
| 2D Layout Geometry Validator | `python scripts/validate-2d-layout.py` | **PASS** (`8/8` checks, `10` rooms, `226` furniture, `8` workstations, `0` errors) | Matches 3.1.0 layout |
| Headless D3D11 Preview Parity | Playwright Chromium ANGLE D3D11 | **PASS** | `291` objects, 3D <-> 2D switch without reset, `0` console/page/external errors |
| `bun audit` Advisories | `bun audit` | **12 advisories** (`0` critical, `4` high, `3` moderate, `5` low) | Zero unused runtime servers (`express`/`ws` removed); remaining highs are dev-time ESLint/PostCSS (`brace-expansion`, `source-map-js`, `zod`) and transitive `jspdf > dompurify` lows |

---

## 3. Windows Installer & Runtime Lifecycle Gates (`verify_windows_installer.py` & Live WebView2 CDP)

| Scenario | Verified Evidence | Status |
|---|---|---|
| Clean NSIS Silent Install | `AtelierOS_1.0.0_x64-setup.exe /S` exited `0` (`2,634.4 ms`); installed `atelier-os.exe` (`20.93 MiB`) | **PASS** |
| First Launch UX | Native window `"AtelierOS — AI Company OS"` opened in `627.9 ms` (`1456x939` outer rect verified with branded icon) | **PASS** |
| Offline Fonts & Assets Inside `http://tauri.localhost/` | `76` font faces loaded (`Archivo`, `Manrope`, `JetBrains Mono`, `Font Awesome 7 Free`), `0` external requests, `0` failed requests, `0` CSP errors | **PASS** |
| First-Run Starter Workspace v1 Seed (SQLite) | Created `%APPDATA%\com.atelieros.desktop\atelieros.db`; `schema_meta` v`1`; `workspaces['default']` seeded `atelier-starter-v1` (`291` objects) | **PASS** |
| Single-Instance Guard | Launching a second `atelier-os.exe` while active kept PID count at `1` | **PASS** |
| Clean Shutdown | `CloseMainWindow()` exited cleanly (`0` orphan processes) | **PASS** |
| Restart Preservation (Non-Overwrite) | Modified persisted workspace to `289` items -> relaunched & closed -> SQLite retained `289` items (never overwritten by starter preset) | **PASS** |
| Corrupt Data Recovery | Replaced `payload_json` with `'{CORRUPT_JSON'` -> relaunched -> OS `.db` backup created (`1` file in `backups/`), corrupt payload quarantined in `workspace_backups` (`1` row), cleanly restored to `291` objects | **PASS** |
| Upgrade / Reinstall Preservation | Re-ran `AtelierOS_1.0.0_x64-setup.exe /S` over existing install (exit `0`); persisted SQLite data retained | **PASS** |
| Uninstall Data Preservation | Executed `uninstall.exe /S` (exit `0`); `atelier-os.exe` removed (`false`), `%APPDATA%\com.atelieros.desktop\atelieros.db` preserved (`true`) | **PASS** |
| MSI Installer Integrity | `msiexec /a AtelierOS_1.0.0_x64_en-US.msi /qn` exited `0`; `atelier-os.exe` verified inside unpacked payload | **PASS** |
| Live Desktop 2D <-> 3D Parity | WebView2 `mode-2d-btn` mounted Phaser canvas (`desktop_2d_capture.png` verified) and switched back to 3D preserving `291` items (`0` console/page errors) | **PASS** |

*Pre-existing CLI note unrelated to desktop changes: `bun run layout:census` fails in Bun CLI when `MaterialTheme` calls `document.createElement('canvas')` without a DOM stub.*

---

## 4. Acceptance Gate Sign-Off

- **Technical Release Gate:** **PASS** (zero console/page errors, clean offline CSP, SQLite durability verified across restarts/upgrades/uninstalls/corruption).
- **Clean Install User Gate:** **PASS** (NSIS `.exe` and MSI `.msi` validated cleanly on Windows 11 x64).
- **Workspace Preservation Gate:** **PASS** (Starter Workspace v1 `291` objects preserved natively; customizations never overwritten).
