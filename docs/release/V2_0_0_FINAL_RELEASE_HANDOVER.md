# AtelierOS v2.0.0 — Final Release Handover

**Generated:** `2026-12-21`  
**Repository:** https://github.com/loisekk/AtelierOS  
**Release Tag & Commit:** `v2.0.0` → **`0a5c8cb`** (annotated tag; `main` carries subsequent handover/manifest docs only)  
**GitHub Release URL:** https://github.com/loisekk/AtelierOS/releases/tag/v2.0.0  
**Microsoft Store Target:** `Loisekk.AtelierOS` · `Store ID: 9MSPJGC54T24` · Version `2.0.0.0`  
**Canonical License:** Apache License 2.0  
**Supported Platform:** Windows 10 (19041+) / Windows 11 `x64` only (macOS unsupported/planned)

---

## Status Separation Matrix

`BUILT ≠ TESTED ≠ COMMITTED ≠ PUSHED ≠ RELEASED ≠ STORE CERTIFIED ≠ STORE PUBLISHED`

| Lifecycle Stage | GitHub Direct (`v2.0.0`) | Microsoft Store (`2.0.0.0`) |
|---|---|---|
| **BUILT** | **YES** (CI `windows-latest` run [`50835229410`](https://github.com/loisekk/AtelierOS/actions/runs/50835229410)) | **YES** (`AtelierOS_2.0.0_x64.msix` rebuilt from `0a5c8cb`) |
| **TESTED** | **YES** (CI `50821477054` + `50835229410` + isolated E2E/benchmark/upgrade) | **PARTIAL** (unpack/binary/manifest/feature test PASS; clean-device sideload & WACK `BLOCKED`) |
| **COMMITTED** | **YES** (`0a5c8cb` on `main`) | **YES** (`AppxManifest.xml` & source at `0a5c8cb`) |
| **PUSHED** | **YES** (`origin/main` + tag `v2.0.0`) | **NOT APPLICABLE** (MSIX binary is gitignored) |
| **RELEASED** | **YES** (public at `2026-12-21T15:48:30Z`, 6 assets verified) | **NO** (not uploaded to Partner Center) |
| **STORE CERTIFIED** | **NOT APPLICABLE** | **NO** (not submitted) |
| **STORE PUBLISHED** | **NOT APPLICABLE** | **NO** (prior Store listing unaffected) |

---

## 1. Completed Engineering Work

Consolidates Phases 1–10.2 plus the final CI/production stabilization fixes discovered on clean `windows-latest`:

- **Phase 10.2 Core Stabilization:** Three mutually exclusive terminal modes (**Mode A — Shell**, **Mode B — CLI TUI**, **Mode C — ACP Session**) in one canonical pooled viewport; `Ctrl+Shift+M` Maximize/Restore; ConPTY live vs disk `StreamRedactor` split + rolling burst coalescing over Tauri v2 `Channel` + `next_seq` off-by-one fix; `%USERPROFILE%` vendor-dir launch validation; SQLite schema `v10` session management (`display_label`, `archived_at`, soft-archive); dedicated `agent-console-<adapter>` identities; `cancelled → task.cancelled`; `shell` dispatch block; 6-dimension Operational Inspector with out-of-band CLI/sidecar probing; HUD cleanup, portaled popovers, official offline logos, and `JetBrains Mono` default font.
- **Release & Documentation Fixes (`f9964b6`):** Added README Troubleshooting section, clarified `v2.0.0` GitHub vs pending Store status, updated `packaging/msix/README.md` (`1.2.1 → 2.0.0`), and corrected `STORE_PUBLICATION_STATUS.md` (`appcert.exe` Admin-only/optional + `.msix` accepted directly).
- **Clean-Runner CI & Production Fixes (`33a5543`, `cabbd8b`, `0a5c8cb`):**
  1. `python_engine/capability_registry.py` (`33a5543`): normalized grant/workspace/scope paths via `os.path.realpath` so Windows 8.3 short names (`RUNNER~1` vs `runneradmin`) match pipeline paths.
  2. `python_engine/test_p10_05_voice.py` (`33a5543`): split optional PyAV/NumPy OGG/Opus decode into its own `@unittest.skipUnless` method while always running cases 1–8.
  3. `python_engine/test_phase8_engine.py` & `test_phase9_review_and_skill.py` (`33a5543`): gated untracked local `.agents/skills/*` assertions (`ponytail`, `testsprite-verify`) behind `.is_dir()`, matching `test_skills_p6_05.py`.
  4. `client/atelier-planner/src-tauri/src/phase6_store.rs` (`cabbd8b`): canonicalized stored event/session workspace paths in `search_episodic_history_conn` for Windows 8.3 parity.
  5. `client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs` (`cabbd8b`, `0a5c8cb`): fell back from `python_engine/venv` to `PATH` Python in `find_test_python()`, added split-token evaluation markers + `25s` timeout + `Ctrl+C`/state diagnostics to the PowerShell ConPTY test (respecting the `-NoProfile` security policy).
  6. `client/atelier-planner/src-tauri/src/runtime_supervisor/environment.rs` (`0a5c8cb`): added `PSMODULEPATH` to `WINDOWS_BASE_ALLOWLIST`, resolving the `windows-latest` (`Windows Server 2025`) PowerShell ConPTY hang and speeding up local PowerShell ConPTY tests (`3.75s → 2.55s`).

---

## 2. Tests & Verification Results

| Gate | Status | Evidence |
|---|---|---|
| **GitHub Actions `CI Validation` (`50821477054`, `0a5c8cb`)** | **PASS** | `11m44s` — `validate-2d-layout.py`, all 24 Bun contract suites, `test:starter`, `test:voice`, `test:updater`, `bun audit --audit-level high`, all 45 Python tests, `tsc -b`, `eslint . --max-warnings 0`, `vite build`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo check --locked --features microsoft-store`, **`58/58` Rust tests** (`1` ignored manual live-CLI smoke) |
| **GitHub Actions `Release Windows Desktop` (`50835229410`, `v2.0.0`)** | **PASS** | `16m26s` — full verification gate + Tauri NSIS/MSI build + Minisign `.sig` + `latest.json` + `SHA256SUMS.txt` + GitHub Release publication |
| **GitHub Actions `pages.yml` (`50814341506`, `main`)** | **PASS** | `https://loisekk.github.io/AtelierOS/privacy.html` verified `HTTP 200`, `Local PDF Export` removed |
| **Isolated Native Desktop E2E (`verify_p10_2_desktop_isolated.py`, `task-668`)** | **PASS** | `0` console/page errors, `exit 78` guard, Mode A/B/C, OpenCode `1.19.6` full TUI, Maximize `1648×1012`, Inspector `Live (2.5s updates)`, `host_db_unchanged: true` |
| **Repaired 3-Run GUI Benchmark (`test-results/v2_0_0-verified-benchmark.json`, `task-673`)** | **PASS** | 3D idle `144.01 FPS`, settled 2D idle `144.02 FPS`, minimized `144.02 FPS` (`0` WebGL, `0.0%` CPU), drag `131.78 FPS` (`p50=7.0 ms`), active Standup `123.80 FPS` (`p50=7.0 ms`), warm startup `980.5 ms` (`-13.8%`), cold `2,502.5 ms`, `0` passive CLIs, 10× post-GC `38.3 MB` |
| **Isolated `v9 → v10` SQLite Upgrade + Restart (`task-728`)** | **PASS** | `schema_version=10`, backup `backups/atelieros-pre-migration-v10-*.db`, `integrity_check="ok"`, `foreign_key_check=[]`, saved `Manrope` font & `291` items preserved across restart |
| **Live Public `latest.json` & `install-windows.ps1 -VerifyOnly`** | **PASS** | `HTTP 200`, BOM-free UTF-8, `version: "2.0.0"`, `LATEST_SIG_MATCHES_NSIS_SIG=True`, SHA-256 verified end-to-end |
| **Store MSIX Rebuild & Unpack Check (`0a5c8cb`)** | **PASS** | `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`, `FILE_VER=2.0.0`, `7` files |
| **Keyboard / Basic ARIA Smoke (`task-724`)** | **PASS** (minor `v2.0.1` polish) | `lang="en"`, `missingAlt=0`, `Tab` & `Ctrl+Shift+M` OK; 3 Inspector `<select>` labels & `<main>` landmark deferred to `v2.0.1` |
| **Disposable VM NSIS/MSI Clean Install & `v1.2.1 → v2.0.0` GUI Upgrade** | **BLOCKED** | Host is Windows 11 Home Single Language (`IS_ADMIN=False`, no Windows Sandbox/VM) |
| **Local WACK (`appcert.exe`) & Local MSIX Sideload** | **BLOCKED** | Requires Admin elevation / Developer Mode; deprecated/optional per Microsoft; Partner Center performs official certification |
| **NVDA / Narrator Manual Screen-Reader Walkthrough** | **NOT RUN** | Requires manual human auditory testing |

---

## 3. Commit & GitHub Release Information

- **Release Commit (tagged `v2.0.0`):** `0a5c8cb` (`fix(conpty): allowlist PSMODULEPATH for PowerShell and add CI diagnostics`) — **`542` genuine commits** on `main` at tag point (`21` commits ahead of prior `origin/main` `2c5c838`, zero artificial/empty/rewritten commits).
- **Previous Unpublished `v2.0.0` Tag Note:** Initial tag `v2.0.0` (`43c2796` → `f9964b6`) failed CI before creating any release (`release not found`); it was deleted and recreated cleanly on `0a5c8cb` before publishing. Zero prior releases (`v1.0.0`–`v1.2.1`) were touched.
- **Public Release Page:** https://github.com/loisekk/AtelierOS/releases/tag/v2.0.0
- **Updater Feed:** https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json
- **PowerShell Installer Command:**
  ```powershell
  irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.0/scripts/install-windows.ps1 | iex
  ```
- **5 Untracked Local Workspace Items (preserved untouched, never committed):** `.agents/`, `AGENTS.md`, `AtelierOS Pixel 2d-v1.png`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`, `test-results/`.

---

## 4. Verified Public GitHub Download Assets (`v2.0.0`)

Independently downloaded from GitHub Releases and verified against `SHA256SUMS.txt` (`ALL_SUMS_MATCH=True`):

| Asset | Size (B) | SHA-256 | Notes |
|---|---:|---|---|
| `AtelierOS_2.0.0_x64-setup.exe` | `12,422,794` | `44A740D82E09EB3ADAA7E80BAE56D7CC1985051A5E56B7EF9175DFD320200895` | Per-user NSIS, `FILE_VER=2.0.0`, `NotSigned` (Authenticode) |
| `AtelierOS_2.0.0_x64-setup.exe.sig` | `440` | `1CE8C514231E3D2AF33E3EEA50E77E421E20CC497FBA373B6B815CE9729899EF` | Minisign signature (matches `latest.json`) |
| `AtelierOS_2.0.0_x64_en-US.msi` | `13,570,048` | `8C87AA964AE3F2F48AC1BC9A0D5AAB7805C13C874DB9AF70D797987720919B41` | WiX MSI, `NotSigned` (Authenticode) |
| `AtelierOS_2.0.0_x64_en-US.msi.sig` | `440` | `412A6478A19062CB07023345D07611CF9FB684B081DB6EB4612A7FC5D3FCE0AD` | Minisign signature |
| `latest.json` | `4,269` | `F077D229E1872ABCEFC9C6AE49C596963B2C033BB8CCE41B6328FF4C743BCDAC` | Tauri updater manifest (`2.0.0`) |
| `SHA256SUMS.txt` | `475` | `E6E53359BF63B927562C181886D94B71B507BF7CE90F6220BF14AC4342A49519` | Digest manifest for the 5 assets above |

---

## 5. Exact Microsoft Store Package Details

- **Filename:** `AtelierOS_2.0.0_x64.msix`
- **Full Local Path:** `c:\Users\yashb\Desktop\open-agents\release\microsoft-store\AtelierOS_2.0.0_x64.msix`
- **Built From Commit:** `0a5c8cb` (matches live GitHub `v2.0.0` source including Windows 8.3 & `PSMODULEPATH` fixes)
- **Size:** `10,519,772` bytes (`10.03 MiB`)
- **SHA-256:** `1A9EE5719BB1BE88D0A6699A65F8C1465164C01FC2392F09998C8B0741DD8FD6`
- **Identity:** `Loisekk.AtelierOS` · Publisher: `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` · Display: `Loisekk` · Version: **`2.0.0.0`** · Arch: `x64` · Capability: `runFullTrust`
- **Inner Binary:** `atelier-os.exe` (`14,627,840` B, `FILE_VER=2.0.0`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`)
- **`.msix` vs `.msixupload`:** Partner Center accepts `.msix` directly for Desktop Bridge submissions (`.msixupload` is only needed when bundling `.appxsym` crash symbols from Visual Studio). **Do not rename `.msix` to `.msixupload`.**

---

## 6. Step-by-Step Partner Center Upload Instructions

1. Sign in to **[Microsoft Partner Center](https://partner.microsoft.com/dashboard)** with the owner Microsoft account.
2. Open **Apps and games → AtelierOS** (`Store ID: 9MSPJGC54T24`).
3. Click **Start update** (creates a new submission alongside the current Store listing).
4. Open **Packages**:
   - Remove the old `1.2.2.0` package row if replacing (Partner Center replaces lower versions automatically once `2.0.0.0` validates).
   - Drag/upload **`c:\Users\yashb\Desktop\open-agents\release\microsoft-store\AtelierOS_2.0.0_x64.msix`**.
   - Verify Partner Center parses: `Loisekk.AtelierOS`, `2.0.0.0`, `x64`, `Windows.Desktop (10.0.19041.0+)`, no validation errors.
5. Open **Properties**, **Age ratings**, **Pricing and availability**, and **Store listings (English US)** — verify every field in Section 7 below.
6. Set **Publishing options** (recommended: **Hold release** until you verify certification passed, then click **Publish now**).
7. Click **Submit to the Store**. Record the real status (`Pre-processing → Certification → Published`).

---

## 7. Manual Verification Checklist (Owner Actions)

- [ ] Confirm **App name** (`AtelierOS`), **Category** (`Developer tools`), **Privacy URL** (`https://loisekk.github.io/AtelierOS/privacy.html`), **Support URL** (`https://github.com/loisekk/AtelierOS/issues`).
- [ ] Paste **What's new in v2.0.0** from [`docs/release/RELEASE_NOTES_v2.0.0.md`](RELEASE_NOTES_v2.0.0.md).
- [ ] Optionally refresh Store screenshots with `assets/v2/` (3D HQ, 2D HQ, Mode B OpenCode TUI, Mode C ACP, Operational Inspector) and confirm trademark comfort for any vendor logos visible.
- [ ] Verify **`300×300` Store logo** (`Assets/StoreListingLogo300x300.png`) and **Age rating** remain valid.
- [ ] *(Recommended post-launch/VM)* Test clean NSIS/MSI install + `v1.2.1 → v2.0.0` GUI upgrade in a disposable Windows VM/profile, and run a human NVDA/Narrator screen-reader pass.
- [ ] After Partner Center publishes `2.0.0.0`, update `README.md` and `release/microsoft-store/STORE_PUBLICATION_STATUS.md` to reflect `Published` (do not claim `Published` beforehand).

---

## 8. Remaining Limitations

- **Direct GitHub Authenticode (`WINDOWS_SIGNING_PFX_BASE64`):** Not configured — direct GitHub `.exe`/`.msi` show `NotSigned` (SmartScreen/Smart App Control may prompt). Minisign updater `.sig` verifies integrity only, **not** Windows publisher identity.
- **Windows-only:** macOS builds/DMG/notarization are not yet supported (`9` Windows-native modules in `src-tauri`).
- **OpenCode `1.19.6` ACP remote delete:** Returns `-32601 Method not found`; AtelierOS truthfully provides local archive/record removal only.
- **First-Standup cold shadow-shader compile:** `~3.46 s` once on a fresh WebView2 profile (`6.78 ms` on subsequent Standups).
- **Host-supervised execution:** ConPTY terminals/CLIs are not OS sandboxes; external APIs/OAuth/MCP require user credentials.
- **Minor `v2.0.1` accessibility polish:** 3 Inspector `<select>` labels lack `htmlFor`/`id`, 1 unlabeled terminal input, `<main>` landmark missing on Office/Inspector/Settings.

---

## 9. Final Release Checklist

- [x] `origin/main` synchronized (`0a5c8cb` tagged `v2.0.0`, clean tracked tree after handover commit)
- [x] `CI Validation` (`50821477054`) GREEN on `windows-latest` (`45` Python, `24` Bun, `58/58` Rust)
- [x] `Release Windows Desktop` (`50835229410`) GREEN & GitHub Release `v2.0.0` live
- [x] All 6 public release assets downloaded & SHA-256 verified against `SHA256SUMS.txt`
- [x] `latest.json` BOM-free UTF-8 `HTTP 200` (`version: "2.0.0"`) & `install-windows.ps1 -VerifyOnly` PASS
- [x] Privacy Policy live (`HTTP 200`, `Local PDF Export` removed)
- [x] Store MSIX `2.0.0.0` rebuilt from `0a5c8cb` & binary-verified (`tauri_plugin_updater=0`)
- [x] Obsidian vault notes synced
- [ ] Partner Center manual upload, certification & publish (owner-only)
