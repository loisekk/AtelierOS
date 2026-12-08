# AtelierOS v1.2.1 — Release & Distribution Checklist

## 1. Version & Repository Hygiene
- [x] `client/atelier-planner/package.json` bumped to `1.2.1`
- [x] `client/atelier-planner/src-tauri/Cargo.toml` & `Cargo.lock` synced to `1.2.1`
- [x] `client/atelier-planner/src-tauri/tauri.conf.json` bumped to `1.2.1`
- [x] `CHANGELOG.md` updated under `## [1.2.1] - 2026-12-08`
- [x] `scripts/install-windows.ps1` default version updated to `1.2.1`
- [x] `docs/release/RELEASE_NOTES_v1.2.1.md` finalized and `v1.2.0` / `v1.1.0` / `v1.0.0` releases & Minisign key preserved untouched

## 2. Automated Verification Gates (Post-Edit)
- [x] `python scripts/validate-2d-layout.py` (`9/9` checks, `10` rooms, `226` items, `8` workstations)
- [x] `python test_security.py`, `test_router.py`, `python -m pytest -v` (`5 passed, 1 skipped` live LLM call without API keys)
- [x] All `10/10` Bun test suites (`starter`, `voice`, `updater`, `scheduler`, `nav`, `rigs`, `2d-evict`, `gateway`, `simclock`, `stabilization` `7/7` incl. Suite 7 ortho bounds & input isolation)
- [x] `bun run typecheck` (`0` errors) and `bunx eslint . --max-warnings 0` (`0` warnings)
- [x] `bun run build` (`vite v8.4.0`, `370` modules)
- [x] `bun audit --audit-level high` (`0` vulnerabilities / `292` packages)
- [x] `cargo clippy --locked --all-targets -- -D warnings` (`default` & `--features microsoft-store`)
- [x] `cargo test --locked` (`8/8` passing on both `default` & `--features microsoft-store`)

## 3. Privacy Policy, Installers & Public GitHub Release (`v1.2.1`)
- [x] Factual privacy policy audited & published at `PRIVACY.md`, `release/microsoft-store/PRIVACY_POLICY.md`, and live GitHub Pages https://loisekk.github.io/AtelierOS/privacy.html (`HTTP 200`, run `48012093235` `success`)
- [x] Fixed `pwsh` `$LASTEXITCODE` bug in `.github/workflows/release-windows.yml` (`2b07ae4`)
- [x] Tag `v1.2.1` pushed; CI workflow `48027891520` (`success` in `9m36s`) auto-built, Minisign-signed, and published https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (`6` assets live at `HTTP 200`, `latest.json` live at `1.2.1`)
- [x] Cryptographic `minisign-verify` check confirmed `.exe`, `.msi`, and `latest.json` against `tauri.conf.json` pubkey; `msiexec /a` confirmed `FileVersion=1.2.1`
- [x] Isolated `release_121_qa.py` verified Store `291`-object offline seeding, Store UI suppression, 3D perspective zoom, 3D ortho zoom `[0.28, 4.0]`, 2D Phaser zoom, and editable input isolation (`0.0` drift, host `atelieros.db` byte-identical)
- [ ] **External Blocker:** Windows Authenticode OV/EV publisher certificate signing for direct `.exe`/`.msi` downloads (`NotSigned` SmartScreen prompt)

## 4. Microsoft Store `1.2.1.0` Submission (`9MSPJGC54T24`)
- [x] Exact reserved Partner Center Identity (`Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`) applied to both `AppxManifest.xml` files
- [x] Production `release/microsoft-store/AtelierOS_1.2.1_x64.msix` (`9,378,964` bytes) built & `makeappx.exe` roundtrip unpack-verified
- [x] Updated `LISTING_COPY.md`, `STORE_SUBMISSION_GUIDE.md`, and refreshed `04_settings_graphics_updater.png` (`v1.2.1` Store UI)
- [ ] **Owner Action (`WACK`):** Run elevated Admin PowerShell script in `release/microsoft-store/WACK_REPORT.md` if pre-upload local WACK is desired (`appcert.exe` requires UAC elevation)
- [ ] **Owner Action (`Partner Center Auth`):** Enable `chrome://inspect/#remote-debugging`, sign into Partner Center `9MSPJGC54T24`, and authorize final package upload / IARC Age Rating / Submit
