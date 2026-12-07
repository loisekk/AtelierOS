# AtelierOS v1.2.0 — Release & Distribution Checklist

## 1. Version & Repository Hygiene
- [x] `client/atelier-planner/package.json` set to `1.2.0`
- [x] `client/atelier-planner/src-tauri/Cargo.toml` & `Cargo.lock` set to `1.2.0`
- [x] `client/atelier-planner/src-tauri/tauri.conf.json` set to `1.2.0`
- [x] `CHANGELOG.md` finalized under `## [1.2.0] - 2026-12-07`
- [x] `scripts/install-windows.ps1` default version updated to `1.2.0`
- [x] `docs/release/RELEASE_NOTES_v1.2.0.md` finalized (What's New, Performance, Bug Fixes, Security, Install, Known Limitations)
- [x] Existing public `v1.1.0` release & Minisign public key preserved untouched without key rotation

## 2. Automated Verification Gates (Post-Edit)
- [x] `python scripts/validate-2d-layout.py` (`9/9` checks passed, `226` items, `8` workstations)
- [x] `python test_security.py`, `test_router.py`, `python -m pytest -v` (`5 passed, 1 skipped` live LLM call without API env vars)
- [x] All `10/10` Bun frontend suites (`starter`, `voice`, `updater`, `scheduler`, `nav`, `rigs`, `2d-evict`, `gateway`, `simclock`, `stabilization`)
- [x] `bun run typecheck` (`0` errors) and `bunx eslint . --max-warnings 0` (`0` warnings)
- [x] `bun run build` (`vite v8.4.0` production dist)
- [x] `bun audit --audit-level high` (`0` vulnerabilities / `292` packages)
- [x] `cargo clippy --locked --all-targets -- -D warnings` (both `default` & `--features microsoft-store`)
- [x] `cargo test --locked` (`8/8` passing on both `default` & `--features microsoft-store`)

## 3. Installers, Updater & Public GitHub Release
- [x] Tag `v1.2.0` created (`6511dab1724ddb3671146a314b9518eec531fe91`) and pushed to `origin`
- [x] CI release build `47876601600` (`windows-latest`) built & Minisign-signed NSIS `.exe`, MSI `.msi`, `.sig`, `latest.json`, `SHA256SUMS.txt`
- [x] Cryptographic Minisign verification confirmed against `tauri.conf.json` embedded pubkey (`minisign-verify 0.3`)
- [x] Administrative `msiexec /a` extraction verified (`FileVersion=1.2.0`, `ProductName=AtelierOS`)
- [x] Public GitHub Release [`AtelierOS v1.2.0 (Windows Desktop)`](https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0) published (`isDraft: false`, `6` downloadable assets, HTTP `200` confirmed, `latest.json` live at `1.2.0`)
- [x] Isolated `v1.1.0 -> v1.2.0` SQLite upgrade, full restart persistence, manual SQLite backup, 3D/2D modes, zoom `-`/`=`, and Win32 `SW_MINIMIZE` `0`-render check passed (`host` `%APPDATA%\com.atelieros.desktop\atelieros.db` never modified by QA suite)
- [ ] **External Blocker:** Windows Authenticode OV/EV publisher certificate signing (`WINDOWS_SIGNING_*` / Cloud HSM) — direct GitHub downloads remain Authenticode `NotSigned` (SmartScreen prompt until CA cert added)
- [ ] **Environment Limit:** Interactive clean-VM NSIS install/uninstall & live `v1.1.0 -> v1.2.0` HTTPS auto-updater click-through (deferred to external clean VM to keep local host install untouched)
- [ ] **Optional Post-Release:** Update `packaging/winget/manifests/l/loisekk/AtelierOS/1.2.0/` once CA publisher signing policy is decided and submit PR to `microsoft/winget-pkgs`

## 4. Microsoft Store MSIX Preparation (`release/microsoft-store/`)
- [x] `microsoft-store` Cargo feature + runtime Win32 `GetCurrentPackageFullName` Store container gate implemented & tested (`Settings` shows Store-managed updates, disables button, skips startup updater check)
- [x] `release/microsoft-store/AppxManifest.xml` prepared & packed into `AtelierOS_1.2.0_x64.msix` (`9,379,030` bytes) with `makeappx.exe` pack + roundtrip unpack verified
- [x] Store package tile PNGs + generated `300x300` Store listing logo prepared under `release/microsoft-store/Assets/`
- [x] 5 real `1920x1080` PNG desktop screenshots captured and visually inspected under `release/microsoft-store/screenshots/`
- [x] Store listing text, capability disclosure, system requirements, and manual upload steps authored in `LISTING_COPY.md` & `STORE_SUBMISSION_GUIDE.md`
- [ ] **Manual Partner Center Work Required:** Register Individual/Company Partner Center developer account, reserve `AtelierOS`, substitute real Partner Center `Identity/@Name` + `Publisher="CN=..."` + `PublisherDisplayName` into `AppxManifest.xml`, rebuild `.msix`, host a public Privacy Policy URL, run elevated Windows App Certification Kit (`appcert.exe`), and submit `.msix` in Partner Center
