# AtelierOS v1.0.0 — Production Distribution & Final Release Report

**Product:** AtelierOS Desktop (`com.atelieros.desktop`)  
**Version:** `1.0.0`  
**Release Tag:** `v1.0.0` ([GitHub Release](https://github.com/loisekk/AtelierOS/releases/tag/v1.0.0))  
**Repository:** `https://github.com/loisekk/AtelierOS` (`main` branch)  
**Target Platform:** Windows 10 (19041+) / Windows 11 (64-bit x64 · WebView2 Evergreen Runtime)

---

## 1. Completed vs Remaining Scope

### Completed
- **Desktop Architecture (`Tauri 2.13.0` + Rust):** Native `atelier-os.exe` serving compiled production Vite/React/Three.js/Phaser 3 assets via internal Tauri protocol (`http://tauri.localhost/`), requiring zero user setup for Node.js, Bun, Python, Rust, or `localhost`.
- **Windows Installers & Checksums:** Built and verified both `AtelierOS_1.0.0_x64-setup.exe` (`NSIS` per-user) and `AtelierOS_1.0.0_x64_en-US.msi` (`WiX` MSI), published with `SHA256SUMS.txt` on GitHub Releases (`v1.0.0`).
- **One-Command Windows Install & WinGet Tooling:**
  - Created HTTPS + TLS 1.2+ SHA-256 verifying installer [scripts/install-windows.ps1](../../scripts/install-windows.ps1) (tested live against GitHub Release `v1.0.0` + tested negative mismatch abort).
  - Created & locally validated WinGet `1.9.0` manifests under [packaging/winget/manifests/l/loisekk/AtelierOS/1.0.0/](../../packaging/winget/manifests/l/loisekk/AtelierOS/1.0.0/) (`winget validate` succeeded).
- **Dependency Security Remediation:** Updated lockfile dependencies cleanly (`bun audit` reduced from `12` remaining advisories -> **`0 vulnerabilities` across `290` packages**).
- **Repository Production Cleanup:** Removed redundant tracked duplicates (`assets/2d-atelier-os.png` `-2.40 MB`, `assets/pixel-world/` `130` redundant duplicate/GIF files) and untracked duplicate `atelier-office-layout-1795937832266.json` while keeping all required attribution files ([THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md), [ASSET_LICENSE_AUDIT.md](./ASSET_LICENSE_AUDIT.md), `research/atelieros-2d/attribution.md`) and `README.md` screenshots intact.
- **Desktop-First Documentation:** Rewrote [README.md](../../README.md) with user installation, checksum verification, system requirements, AppData SQLite storage details, security posture, third-party attribution, separated developer build guide, and roadmap.
- **GitHub Actions CI & Release Workflows:** Added [ci.yml](../../.github/workflows/ci.yml) and [release-windows.yml](../../.github/workflows/release-windows.yml), plus fixed a hardcoded Windows workspace path in [scripts/validate-2d-layout.py](../../scripts/validate-2d-layout.py) surfaced by GitHub Actions CI run `46258257064`.

### Remaining / External Actions (Not Claimed Live)
1. **WinGet Public Publication:** Manifests pass `winget validate` locally, but `winget install AtelierOS` is **not active yet** until a PR merges those manifests into [`microsoft/winget-pkgs`](https://github.com/microsoft/winget-pkgs).
2. **Authenticode Code Signing:** Installers are unsigned open-source binaries (`SHA256SUMS.txt` provides cryptographic verification); an EV/OV Authenticode certificate is still needed to clear Windows SmartScreen "Unknown publisher" warnings.
3. **Marketing Website & Optional Cognitive Backend:** Standalone official website download page and live multi-provider CLI/MCP backend integration (`python_engine/`) remain future milestones.

---

## 2. Release Artifacts & Cryptographic Checksums

| Artifact | Size | SHA-256 |
|---|---:|---|
| `atelier-os.exe` (release LTO executable) | `21,952,512 B` (`20.94 MiB`) | Compiled binary embedded in installers |
| `AtelierOS_1.0.0_x64-setup.exe` (NSIS currentUser) | `21,012,713 B` (`20.04 MiB`) | `96074A8B5E699660C60C0BAF799AD77F959DBD6B75D34FC8761121AD7504912F` |
| `AtelierOS_1.0.0_x64_en-US.msi` (WiX MSI) | `21,626,880 B` (`20.62 MiB`) | `0F01A62568C7929652B76BD8D5DF521F785B837439375349954BC43C76A10A7E` |
| `SHA256SUMS.txt` | Text checksum list | Attached cleanly to GitHub Release `v1.0.0` |

---

## 3. Verification & Quality Matrix

| Gate | Command / Harness | Verified Outcome |
|---|---|---|
| Layout Geometry Validator | `python scripts/validate-2d-layout.py` | **PASS** (`8/8` checks, `10` rooms, `226` furniture, `8` workstations, `0` errors) |
| Starter Persistence & Security Smoke | `bun run test:starter` | **PASS** (`291`-object manifest, seed/restart/corrupt/reset, gateway URL validation, checksum) |
| Voice Router Smoke | `bun run test:voice` | **PASS** (`13/13` cases) |
| TypeScript Check | `bun run typecheck` | **PASS** (`0` errors) |
| ESLint | `bun run lint` | **PASS** (`0` errors, `0` warnings) |
| Frontend Bundle (`dist/`) | `bun run build` | **PASS** (`23.98 MB` shipped payload, `0` chunk warnings; down `-42.6%` from `41.76 MB`) |
| Rust Clippy & Unit Tests | `cargo clippy --all-targets -- -D warnings` + `cargo test` | **PASS** (`0` warnings; `3/3` Rust tests passed) |
| Dependency Security Audit | `bun audit` | **PASS** (`0 vulnerabilities` across `290` packages) |
| WinGet Manifest Validation | `winget validate --manifest packaging\winget\manifests\l\loisekk\AtelierOS\1.0.0` | **PASS** (`Manifest validation succeeded.`) |
| Installed Desktop Lifecycle (`verify_v1_distribution.py`) | Real NSIS `/S` install (`2,810.6 ms`), launch (`414.0 ms`), shortcuts, icon, window controls, WebView2 CDP, SQLite, upgrade, MSI, uninstall | **PASS** — Desktop & Start Menu `.lnk` verified (`32x32` PE icon extracted); minimize/restore/maximize/restore verified; single-instance PID `1`; `291` objects in 3D & 2D (`0` console/page/external requests); restart preserved edited `288` items; corrupt SQLite quarantined & restored (`291`); upgrade preserved DB; uninstall removed EXE + shortcuts while keeping AppData SQLite; `msiexec /a` confirmed EXE |
| Live GitHub Download & Hash Verification | `scripts/install-windows.ps1 -Version 1.0.0 -VerifyOnly` + zeroed-hash abort check | **PASS** (`96074A8B...` verified over HTTPS from live `v1.0.0` release; mismatch aborted cleanly) |

*Note on machine state during verification:* One pre-existing background user Vite dev server (`node` on port `5173`) remained running undisturbed on the test workstation; live WebView2 CDP network inspection confirmed `atelier-os.exe` issued `0` external/localhost requests (`externalRequests: []`) and runs strictly over internal `http://tauri.localhost/` / `http://ipc.localhost`.

---

## 4. Security & Persistence Summary

- **Strict Offline CSP:** `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' ipc: http://ipc.localhost blob: data:`, `img-src 'self' asset: http://asset.localhost blob: data:`, `object-src 'none'`, `frame-ancestors 'none'`, `withGlobalTauri: false`, `"devtools": false`.
- **Native Rust Navigation Guard:** `navigation-guard` plugin blocks any external `http://` / `https://` / `file://` navigation attempts outside internal Tauri schemes (with `localhost:5173` allowed only in debug builds).
- **Least-Privilege Capabilities:** Grants scoped SQLite (`sql:default`, `sql:allow-execute`) and window management only; zero shell execution or broad filesystem plugins.
- **SQLite Durability:** Data persists in `%APPDATA%\com.atelieros.desktop\atelieros.db` across restarts, upgrades, and uninstalls, with rolling DB backups (`backups/`) and automatic corrupt-payload quarantine/recovery.

---

## 5. GitHub Release & Distribution Usage

- **GitHub Release URL:** [https://github.com/loisekk/AtelierOS/releases/tag/v1.0.0](https://github.com/loisekk/AtelierOS/releases/tag/v1.0.0)
- **End-User Direct Install:** Run `AtelierOS_1.0.0_x64-setup.exe` (no Admin required) or `AtelierOS_1.0.0_x64_en-US.msi`.
- **End-User Verified PowerShell Install:**
  ```powershell
  irm https://raw.githubusercontent.com/loisekk/AtelierOS/main/scripts/install-windows.ps1 | iex
  ```
