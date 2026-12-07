# AtelierOS v1.2.0 — Public Release Report

**Version:** `1.2.0` (`com.atelieros.desktop`)  
**Release Tag & Commit SHA:** `v1.2.0` -> `6511dab1724ddb3671146a314b9518eec531fe91` (branch `main`; PR `#3` merged at `eedcada7bb9ac170b0650553d6611c915eeb6e36`)  
**Public GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0 (`AtelierOS v1.2.0 (Windows Desktop)`, `isDraft: false`, `isPrerelease: false`)  
**CI Build Workflow Run:** https://github.com/loisekk/AtelierOS/actions/runs/47876601600 (`windows-latest` / `windows-2025-vs2026`, `secrets.TAURI_SIGNING_PRIVATE_KEY` Minisign active)  
**Version Selection Note:** GitHub Release `v1.1.0` (`d207e56db6c890831d5bf9b2ce90f02e0620c972`) was already published on `2026-12-06`; repository metadata (`package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `CHANGELOG.md`) targeted `v1.2.0` stabilization, so `v1.2.0` was validated and released without touching `v1.1.0`.

---

## 1. Environment & Build Commands

- **Host Validation Environment:** Windows 11 Home Single Language (`26H2` x64), Intel Core i5-12450HX, Intel UHD Graphics (`0x0000468B`) + NVIDIA GeForce RTX 3050 6GB Laptop GPU (`0x000025EC`), Rust stable, Bun `1.4.0` / Vite `8.4.0`, Python `3.14.5`, Windows SDK `10.0.26100.0` (`makeappx.exe`, `signtool.exe`, `appcert.exe`).
- **CI Release Build Environment:** GitHub Actions `windows-latest` (`10.0.26100` Datacenter, PowerShell 7 `pwsh`), workflow `.github/workflows/release-windows.yml`.
- **Note on Workflow Step 14 Fix:** CI run `47876601600` passed all verification gates, built/signed all 6 Windows artifacts, and uploaded `AtelierOS-Windows-1.2.0`, but stopped at step `Check if release already exists for tag` because `gh release view v1.2.0 2>$null` returned exit code `1` under `pwsh`'s default `ErrorActionPreference = 'Stop'`. Those exact verified CI artifacts were published directly to tag `v1.2.0` via `gh release create v1.2.0`, verified live at HTTP `200`, and step 14 in `.github/workflows/release-windows.yml` was fixed on `main` afterward for future tag pushes.
- **Commands Used:**
  - GitHub Desktop Installers: `bun run tauri build` (in CI with `TAURI_SIGNING_PRIVATE_KEY` secret; locally tested with `$env:USERPROFILE\.tauri\atelieros-updater.key`)
  - Store Desktop Channel Binary: `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store bun run tauri build --config src-tauri\tauri.microsoftstore.conf.json --features microsoft-store --no-bundle`
  - MSIX Container Pack/Unpack: `makeappx.exe pack /d ... /p release\microsoft-store\AtelierOS_1.2.0_x64.msix /o`

---

## 2. Verification & QA Results (Run After Code/Doc Edits)

| Gate / Check | Command | Outcome | Notes / Coverage |
|---|---|---|---|
| **2D Floorplan Layout** | `python scripts/validate-2d-layout.py` | **PASS (`9/9`)** | `10` rooms, `226` furniture items, `8` workstations, `0` errors |
| **Python Security & Router** | `python test_security.py`, `python test_router.py`, `python -m pytest -v` | **PASS (`5 passed, 1 skipped`)** | `test_neo4j_no_hardcoded_default_password`, `test_sandbox_allowlist_and_docker_hardening`, `test_analytics_and_websocket_auth_and_origin`, `test_scoring`, `test_classify` passed; `test_live_completion` skipped cleanly (no `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` env vars) |
| **Frontend Test Suites (`10/10`)** | `bun run test:{starter,voice,updater,scheduler,nav,rigs,2d-evict,gateway,simclock,stabilization}` | **PASS (`10/10`)** | Covers Starter `291`-item seeding, SQLite recovery/checksums, voice routing, updater SemVer/Minisign/Store gating, scheduler FPS pacing, spatial A*, character rig sharing, 2D eviction safety, gateway batching, `SimulationClock`, and `6/6` v1.2 stabilization suites |
| **TypeScript & ESLint** | `bun run typecheck && bunx eslint . --max-warnings 0` | **PASS (`0` / `0`)** | Zero TypeScript or ESLint warnings/errors |
| **Production Frontend Build** | `bun run build` | **PASS (`6.64 s`)** | Vite `8.4.0` production bundle |
| **Frontend Security Audit** | `bun audit --audit-level high` | **PASS (`0` CVEs)** | Checked `292` packages |
| **Rust Clippy (GitHub + Store)** | `cargo clippy --locked [--features microsoft-store] --all-targets -- -D warnings` | **PASS (`0` warnings)** | Verified both feature profiles |
| **Rust Tests (GitHub + Store)** | `cargo test --locked [--features microsoft-store]` | **PASS (`8/8` x2)** | Covers SQLite `v1.0.0`->`v1.2.0` upgrade preservation, CSP ports `:8000`, `ATELIEROS_DATA_DIR` production guard, Minisign reject/accept, navigation host blocks, and Store channel detection |
| **Minisign `.sig` Cryptographic Check** | `minisign_check` (`minisign-verify 0.3`) against `tauri.conf.json` pubkey | **PASS** | Verified both CI `AtelierOS_1.2.0_x64-setup.exe` + `.exe.sig` and `AtelierOS_1.2.0_x64_en-US.msi` + `.msi.sig` (`trusted_comment=timestamp:1796664369 version:1.2.0`) |
| **Live Public Endpoints Check** | `urllib` / `Invoke-WebRequest -Method Head` on live GitHub Release URLs | **PASS (`HTTP 200`)** | Verified live `latest.json` (`6,057` bytes, SHA-256 `509EDFC5...`, `version=1.2.0`), `.exe` (`11,495,464` bytes), `.msi` (`12,333,056` bytes), `SHA256SUMS.txt` |
| **MSI Extraction (`msiexec /a`)** | `msiexec /a AtelierOS_1.2.0_x64_en-US.msi TARGETDIR=... /qn` | **PASS (`ExitCode 0`)** | Extracted `atelier-os.exe` (`FileVersion=1.2.0`, `ProductName=AtelierOS`) cleanly from CI `.msi` |
| **Isolated Runtime QA, Upgrade & Restart** | `release_qa_suite.py` (`tauri build --no-bundle --features test-isolation[,microsoft-store]`, EXEs deleted after test) | **PASS** | `292` items (`31,124` bytes) preserved from `v1.1.0` DB copy; `Manual Balanced / 30 FPS` persisted across full shutdown/restart; manual backup `.db` created; 3D zoom `52.74 -> 65.92 -> 52.74`; 2D `active` (`0` context losses); Win32 `SW_MINIMIZE` `0` WebGL renders (`90` on restore); Store channel disabled updater + hid prompt; 5 `1920x1080` PNG shots verified |

---

## 3. Signing, Updater & Known Limitations

- **Tauri Minisign Auto-Updater (`ACTIVE`):** Uses the exact same trusted Minisign public key from `v1.0.0`/`v1.1.0` (`37333D2D7078F4D2A` in `client/atelier-planner/src-tauri/tauri.conf.json`). Key was **not** rotated and private keys were **not** exposed. Existing `v1.1.0` installations querying `https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json` receive `1.2.0` seamlessly.
- **Windows Authenticode PE Signing (`NOT CONFIGURED — KNOWN LIMITATION`):** `WINDOWS_SIGNING_PFX_*` / Cloud HSM publisher secrets are not configured in the repository or host environment (`Get-AuthenticodeSignature -> NotSigned`). Windows Defender SmartScreen will display an **"Unknown publisher"** warning on direct `.exe`/`.msi` downloads (**More info -> Run anyway**) until an OV/EV Cloud HSM Authenticode certificate or SignPath Foundation enrollment is configured, or users install via Microsoft Store MSIX.
- **Clean VM Install & Elevated WACK:** Clean separate Windows VM interactive install/uninstall and elevated Windows App Certification Kit (`appcert.exe`, requires Administrator UAC elevation) were not executed on this single developer host to preserve the active local `%LOCALAPPDATA%\AtelierOS` installation and user `%APPDATA%\com.atelieros.desktop\atelieros.db`. Uninstall file preservation relies on standard NSIS/MSI install-dir removal behavior (`%APPDATA%\com.atelieros.desktop\` untouched) plus isolated sandbox testing.
- **Microsoft Store Submission (`PREPARED FOR MANUAL UPLOAD`):** Complete `.msix`, `AppxManifest.xml`, logos (including `300x300` PNG), 5 `1920x1080` PNG screenshots, and listing docs live in `release/microsoft-store/` with Partner Center `Identity Name`/`Publisher CN=`/`Privacy Policy URL` placeholders documented clearly without fabrication.
