# AtelierOS Phase 10.2 (M4.2) — Release Readiness & Merge Checklist (`v2.0.0`)

**Updated:** 2026-12-21  
**Decision Status:** **LOCAL `v2.0.0` RELEASE PACKAGES BUILT, VERIFIED, AND READY FOR OWNER FINAL PUSH / PARTNER CENTER UPLOAD.**  
Owner authorized: (1) **Apache License 2.0** canonical unification, (2) **Windows-only `v2.0.0`** (macOS honestly documented as planned/unsupported), and (3) **local commits + local merge into `main`, stopping before `git push` / `v2.0.0` tag / Partner Center upload**.

## Verified Gates
- Rust: `cargo test --locked -- --test-threads=1` **PASS (`58/58`, `1 ignored`)**, `clippy --locked --all-targets -- -D warnings` **PASS (`0`)**, `cargo check --locked --features microsoft-store` **PASS (`0`)**.
- Python: **PASS (`45/45` — `test_mcp_p6_08.py` verified with `NO_PROXY=127.0.0.1,localhost`)**, packaged venv **PASS (`3/3`)**.
- Frontend: `tsc -b` **0**, ESLint `--max-warnings 0` **0**, **24/24** Bun contract suites + `test:starter` + `test:voice` + `test:updater`, `validate-2d-layout.py` **9/9**.
- Isolated Native Windows E2E (`atelier-os-v2.0.0-iso.exe`, `task-668`): **PASS** (`0` console/page errors, `exit 78`, `host_db_unchanged: true`, full OpenCode `1.19.6` TUI, Maximize `1648×1012`, Mode C ACP empty state, Inspector `Live (2.5s updates)` + 6 dims).
- Repaired 3-Run Isolated Benchmark (`v2_0_0-verified-benchmark.json`, `task-673`): **PASS** (Pass 1A + Pass 2 + Pass 1B complete: `144.01` 3D idle, `144.02` settled 2D idle, `144.02` minimized, `131.78` drag `p50=7.0 ms`, `123.80` active Standup, warm `980.5 ms`, cold `2,502.5 ms`, `0` passive CLIs across 6 boots).
- Build Artifacts (`release/ARTIFACTS.md`): NSIS `AtelierOS_2.0.0_x64-setup.exe`, MSI `AtelierOS_2.0.0_x64_en-US.msi`, raw `atelier-os-v2.0.0-github.exe`, Store MSIX `AtelierOS_2.0.0_x64.msix` (`2.0.0.0`, `tauri_plugin_updater=False`), isolated `atelier-os-v2.0.0-iso.exe` (`exit 78`).
- Public Docs: `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `docs/release/RELEASE_NOTES_v2.0.0.md`, `docs/release/ASSET_LICENSE_AUDIT.md`, `scripts/install-windows.ps1`, `.github/workflows/{ci,release-windows}.yml`.

## Remaining External / Manual Actions (User Boundary)
1. Push reviewed `main` + `v2.0.0` tag (triggers GitHub Actions `release-windows.yml` to build, sign `.sig` with `TAURI_SIGNING_PRIVATE_KEY`, generate `latest.json` + `SHA256SUMS.txt`, and publish GitHub Release `v2.0.0`).
2. Test direct installer in a disposable Windows user profile or VM (do **not** test prod binary against primary `%APPDATA%` DB).
3. Upload `release/microsoft-store/AtelierOS_2.0.0_x64.msix` in Microsoft Partner Center (`9MSPJGC54T24`) and track certification -> publication.
4. Optionally obtain a CA Authenticode certificate (`WINDOWS_SIGNING_PFX_BASE64`) to remove SmartScreen warnings on direct GitHub downloads.
5. Re-authenticate OpenCode Console API key if running paid live turns.
