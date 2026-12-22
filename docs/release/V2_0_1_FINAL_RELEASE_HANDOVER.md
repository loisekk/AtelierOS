# AtelierOS v2.0.1 — Final Release Handover

**Generated:** `2026-12-23`  
**Repository:** https://github.com/loisekk/AtelierOS  
**Release Tag & Commit:** `v2.0.1` → **`3c6a995`** (annotated tag; prior `v2.0.0` → `0a5c8cb` preserved untouched)  
**GitHub Release URL:** https://github.com/loisekk/AtelierOS/releases/tag/v2.0.1  
**Microsoft Store Target:** `Loisekk.AtelierOS` · `Store ID: 9MSPJGC54T24` · Version `2.0.1.0`  
**Canonical License:** Apache License 2.0  
**Supported Platform:** Windows 10 (19041+) / Windows 11 `x64` only (macOS unsupported/planned)

---

## Status Separation Matrix

`BUILT ≠ TESTED ≠ COMMITTED ≠ PUSHED ≠ RELEASED ≠ STORE UPLOADED ≠ STORE CERTIFIED ≠ STORE PUBLISHED`

| Lifecycle Stage | GitHub Direct (`v2.0.1`) | Microsoft Store (`2.0.1.0`) |
|---|---|---|
| **BUILT** | **YES** (CI `windows-latest` run [`50995786529`](https://github.com/loisekk/AtelierOS/actions/runs/50995786529)) | **YES** (`AtelierOS_2.0.1_x64.msix` built from `001ac68`, app code identical to `3c6a995`) |
| **TESTED** | **YES** (CI `50994340826` + `50995786529` + Python-free port-`8000`-blocked E2E + `msiexec /a` smoke + `install-windows.ps1 -VerifyOnly`) | **PARTIAL** (unpack/binary/manifest/`PATH=System32` Python smoke PASS; clean-device sideload & WACK not run) |
| **COMMITTED** | **YES** (`001ac68`, `3044a1b`, `3c6a995` on `main`) | **YES** (`AppxManifest.xml` & source committed) |
| **PUSHED** | **YES** (`origin/main` + tag `v2.0.1`) | **NOT APPLICABLE** (MSIX binary is gitignored) |
| **RELEASED** | **YES** (public at `2026-12-22T07:26:36Z`, 6 assets verified) | **NO** (`2.0.0.0` superseded prior to upload) |
| **STORE UPLOADED** | **NOT APPLICABLE** | **NO** (pending owner Partner Center upload) |
| **STORE CERTIFIED** | **NOT APPLICABLE** | **NO** (not submitted) |
| **STORE PUBLISHED** | **NOT APPLICABLE** | **NO** (prior Store listing unaffected) |

---

## 1. Completed Engineering Work (`v2.0.0 → v2.0.1`)

- **Self-Contained Bundled Python 3.12 Core Engine (`001ac68`, `3044a1b`):** Added `scripts/build-python-engine.ps1`, `python_engine/requirements.runtime.txt`, and `python_engine/requirements.runtime.lock.txt` bundling PSF Authenticode-signed CPython `3.12.10`, pinned `cp312-win_amd64` wheels, non-test `python_engine/*.py`, the `adapters/` subpackage, and `builtin_skills/` (`16,495` files, `394.04 MiB` uncompressed) via Tauri `bundle.resources` and MSIX staging. Wired into both `ci.yml` and `release-windows.yml`. Put `..` ahead of `python312.zip` in `python312._pth` so `python_engine/mailbox.py` is never shadowed by stdlib `mailbox`, suppressed `Write-Progress`, and made the forbidden-file check immune to Windows 8.3 `RUNNER~1` short paths.
- **Sidecar Lifecycle, Drained Stderr & Loopback CSP (`001ac68`):** `SidecarManager` resolves strictly from Tauri's trusted `resource_dir()` / install directory in production (zero CWD or `PATH` Python fallback), continuously drains a bounded redacted stderr ring buffer (`64` lines / `16 KiB`), retries ephemeral loopback binds up to 3 times on conflict, emits typed diagnostics (missing resources, missing interpreter, missing dependency, spawn failure, startup exit, HTTP `401`/`403`, health timeout), and narrows `connect-src` CSP to loopback dynamic ports (`ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*`) so fallback ports work when port `8000` is occupied.
- **Restart Reconciliation States (`001ac68`):** `reconcile_stale_runtime_state_conn` marks unrecovered sessions and `process_runs` as `interrupted` (not `crashed`/`failed`); `classifyProcessLifecycle` classifies legacy `v2.0.0` `reconciled_after_restart` rows as `Interrupted (reconciled)` and orphan `running` rows without live handles as `Interrupted (no live process)`; `ProcessesWorkspace` renders `Running` / `Unavailable (reconciled)` / `Unknown (ended)` instead of `Running / Unknown`; `AgentInspectorView` downgrades restart reconciliation alerts from error to warning.
- **Accessibility & Skills Scan Scope (`001ac68`):** Added `htmlFor`/`id` labels on the 3 Inspector `<select>` controls, explicit `aria-label` attributes on terminal inputs (including `shell-profile-select`, xterm helper textarea) and `voice-confirm-transcript-toggle`, semantic `<main>` landmarks on Office/Inspector/Settings views, and an explicit `Scan Workspace` label + active scope line in `SkillsCenterPanel`.
- **Windows Server CI ConPTY Unicode Test Split (`3c6a995`):** Split UTF-8 stdin echo (`नमसत_日本語`) from combining-mark ConPTY output (`ATELIER_CM_नमस्ते` via pure ASCII `[char]` literals) in `runtime_supervisor/tests.rs` because Windows Server `conhost.exe`/`PSReadLine` drops Devanagari combining marks on stdin echo (local Windows 11 passed unmodified).

---

## 2. Tests & Verification Results

| Gate | Status | Evidence |
|---|---|---|
| **GitHub Actions `CI Validation` (`50994340826`, `3c6a995`)** | **PASS** | `8m15s` — all JS/Bun, Python, TypeScript, ESLint, Vite, bundled Python build, Clippy, Store check & Rust unit tests green |
| **GitHub Actions `Release Windows Desktop` (`50995786529`, `v2.0.1`)** | **PASS** | `27m06s` — PSF Authenticode verified, `16,495` files / `394.04 MiB`, `46` Python tests, all `24` Bun suites, `tsc -b`, `eslint --max-warnings 0`, `clippy -D warnings`, `cargo check --features microsoft-store`, **`61/61` Rust tests** (`1` ignored), NSIS/MSI + Minisign `.sig` + `latest.json` + `SHA256SUMS.txt` published |
| **Isolated Python-Free Port-`8000`-Blocked E2E (`task-1366`)** | **PASS** | `PATH=C:\Windows\System32;C:\Windows`, port `8000` held open → fallback port `54161`, `sidecar_exe_in_clean_app_dir: true`, Providers/MCP/Integrations (`8` connectors) ready, `47` skill cards (`7` built-in + workspace), `Interrupted (reconciled)` / `Unavailable (reconciled)` rendered, `csp_errors: []`, `console_errors: []`, `page_errors: []`, `orphan_processes_after_exit: "NONE"`, **`unlabeledCount: 0`, `missingAlt: 0`, full landmarks on all 5 views** |
| **Published Asset Digest & `msiexec /a` Payload Audit (`task-1486`)** | **PASS** | All 6 assets match `SHA256SUMS.txt`; `latest.json` BOM-free `2.0.1`; `LATEST_SIG_MATCHES_NSIS_SIG=True`; extracted MSI `atelier-os.exe` (`16,160,256` B, `FILE_VER=2.0.1`), `python_engine\runtime\python.exe`, `adapters\base.py`, `7` `builtin_skills/`; `PATH=C:\Windows\System32` import of all `42` modules / `89` routes `RC=0` |
| **Public `install-windows.ps1 -VerifyOnly` from tag `v2.0.1` (`task-1488`)** | **PASS** | `INSTALL_VERIFY_ONLY_RC=0`, SHA-256 `9A4554A1...6B42` verified over HTTPS |
| **Store `2.0.1.0` MSIX Unpack & Python Smoke (`task-1421`)** | **PASS** | `EXE_BYTES=14,636,544`, `FILE_VER=2.0.1`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`, `adapters/base.py` present, `PATH=C:\Windows\System32` import `routes: 89`, `modules: 42`, `builtinSkills: 7` |
| **Disposable VM NSIS/MSI Clean Install & GUI Upgrade** | **NOT RUN** | Host is Windows 11 Home Single Language (no Sandbox/VM) |
| **Local WACK (`appcert.exe`) & Local MSIX Sideload** | **NOT RUN** | Requires Admin elevation / Developer Mode; deprecated/optional per Microsoft; official certification runs in Partner Center |
| **NVDA / Narrator Manual Screen-Reader Walkthrough** | **NOT RUN** | Requires manual human auditory testing |

---

## 3. Commit & GitHub Release Information

- **Release Commit (tagged `v2.0.1`):** `3c6a995` (`546` genuine commits on `main` at tag point):
  - `001ac68` — `fix(release): bundle CPython 3.12 engine, harden sidecar/CSP/reconciliation/a11y for v2.0.1`
  - `3044a1b` — `fix(ci): match site-packages segment immune to Windows 8.3 RUNNER~1 paths`
  - `3c6a995` — `test(conpty): split UTF-8 stdin and combining-mark output checks for Windows Server CI`
- **Previous Releases Preserved Untouched:** `v2.0.0` (`0a5c8cb`), `v1.2.1`, `v1.2.0`, `v1.1.0`, `v1.0.0`.
- **Public Release Page:** https://github.com/loisekk/AtelierOS/releases/tag/v2.0.1
- **Updater Feed:** https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json
- **PowerShell Installer Command:**
  ```powershell
  irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.1/scripts/install-windows.ps1 | iex
  ```
- **5 Untracked Local Workspace Items (preserved untouched, never committed):** `.agents/`, `AGENTS.md`, `AtelierOS Pixel 2d-v1.png`, `research/atelier-starter-v1/starter_v1_walkthrough.webm`, `test-results/`.

---

## 4. Verified Public GitHub Download Assets (`v2.0.1`)

| Asset | Size (B) | SHA-256 | Notes |
|---|---:|---|---|
| `AtelierOS_2.0.1_x64-setup.exe` | `110,911,465` | `9A4554A186AA77FD3D3BF7DF91930CD99A7DEFBEEF3868FABE8E5EF947AF6B42` | Per-user NSIS, `FILE_VER=2.0.1`, `NotSigned` (Authenticode) |
| `AtelierOS_2.0.1_x64-setup.exe.sig` | `440` | `9CEB22346AB6C47397288E1EBD23541E4D654AA0938A26A220F21FA6F125D6FC` | Minisign signature (matches `latest.json`) |
| `AtelierOS_2.0.1_x64_en-US.msi` | `158,286,840` | `D25A51B1C9CC29709B4D9749351E2714AFD403176FA63477E0F00DBF5610AA45` | WiX MSI, `NotSigned` (Authenticode), `msiexec /a` verified |
| `AtelierOS_2.0.1_x64_en-US.msi.sig` | `440` | `C3ACE9DD43091A57A217CB0C5C532257A1FEBBE9D01C6F4A55E5EE53C9AC7600` | Minisign signature |
| `latest.json` | `4,668` | `6A6766F453554655EFCB78E324B6CF2BAD7BF75164296794049F358EE40043F7` | Tauri updater manifest (`2.0.1`, BOM-free UTF-8) |
| `SHA256SUMS.txt` | `475` | `CDDFADE05823908130C3657C155852FF787C47BBCE9D2523677B9BFA7892A7FE` | Digest manifest for the 5 assets above |

---

## 5. Exact Microsoft Store Package Details

- **Filename:** `AtelierOS_2.0.1_x64.msix`
- **Full Local Path:** `c:\Users\yashb\Desktop\open-agents\release\microsoft-store\AtelierOS_2.0.1_x64.msix`
- **Built From Commit:** `001ac68` (production app code identical to tagged `3c6a995`; diff is only 2 lines in `scripts/build-python-engine.ps1` and 12 lines in `runtime_supervisor/tests.rs`)
- **Size:** `160,807,409` bytes (`153.36 MiB`)
- **SHA-256:** `A5C36D83138430DE163BB252A7C5639306A0E9DE8BD4F14B4899E0BAF30E709C`
- **Identity:** `Loisekk.AtelierOS` · Publisher: `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` · Display: `Loisekk` · Version: **`2.0.1.0`** · Arch: `x64` · Capability: `runFullTrust`
- **Inner Binary:** `atelier-os.exe` (`14,636,544` B, `FILE_VER=2.0.1`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`)
- **Superseded Package:** Do **not** upload `AtelierOS_2.0.0_x64.msix` (`1A9EE571...8FD6`). Upload `AtelierOS_2.0.1_x64.msix`.
- **`.msix` vs `.msixupload`:** Partner Center accepts `.msix` directly for Desktop Bridge submissions. Do **not** rename `.msix` to `.msixupload`.

---

## 6. Step-by-Step Partner Center Upload Instructions

1. Sign in to **[Microsoft Partner Center](https://partner.microsoft.com/dashboard)** with the owner Microsoft account.
2. Open **Apps and games → AtelierOS** (`Store ID: 9MSPJGC54T24`).
3. Click **Start update** (creates a new submission alongside the current Store listing).
4. Open **Packages** and upload **`c:\Users\yashb\Desktop\open-agents\release\microsoft-store\AtelierOS_2.0.1_x64.msix`**.
   - Verify Partner Center parses: `Loisekk.AtelierOS`, `2.0.1.0`, `x64`, `Windows.Desktop (10.0.19041.0+)`, no validation errors.
5. Verify **Properties**, **Age ratings**, **Pricing and availability**, and **Store listings (English US)** using the checklist below.
6. Set **Publishing options** (recommended: **Hold release** until certification passes, then **Publish now**).
7. Click **Submit to the Store**. Track `Pre-processing → Certification → Published`.

---

## 7. Manual Verification Checklist (Owner Actions)

- [ ] Confirm **App name** (`AtelierOS`), **Category** (`Developer tools`), **Privacy URL** (`https://loisekk.github.io/AtelierOS/privacy.html`), **Support URL** (`https://github.com/loisekk/AtelierOS/issues`).
- [ ] Paste **What's new in v2.0.1** from [`docs/release/RELEASE_NOTES_v2.0.1.md`](RELEASE_NOTES_v2.0.1.md).
- [ ] Confirm `2.0.0.0` MSIX is **not** selected for submission.
- [ ] Verify Store screenshots and `300×300` logo (`Assets/StoreListingLogo300x300.png`).
- [ ] *(Optional post-launch)* Run a clean-VM install/upgrade check and manual NVDA/Narrator screen-reader pass.
- [ ] After Partner Center publishes `2.0.1.0`, update `README.md` and `release/microsoft-store/STORE_PUBLICATION_STATUS.md` to `Published`.

---

## 8. Remaining Limitations

- **Direct GitHub Authenticode (`WINDOWS_SIGNING_PFX_BASE64`):** Not configured — direct GitHub `.exe`/`.msi` are `NotSigned` (SmartScreen may prompt). Minisign `.sig` verifies updater integrity only, not Windows publisher identity.
- **Installer size (`~106–153 MiB`):** Reflects the self-contained CPython `3.12.10` runtime + pinned wheels (`litellm 167.1 MB`, `botocore 21.1 MB`, `numpy`/`numpy.libs 39.9 MB` via `qdrant-client`). Optional `av` (PyAV) and test-only `fastmcp` are excluded.
- **`install-windows.ps1` PowerShell 5.1 progress bar:** Works cleanly (`INSTALL_VERIFY_ONLY_RC=0`), but took `~3m15s` on a `105.8 MiB` download without `$ProgressPreference = 'SilentlyContinue'`.
- **Windows-only:** macOS builds/DMG/notarization are not yet supported.
- **Host-supervised execution & credentials:** ConPTY terminals/CLIs are not OS sandboxes; external APIs/OAuth/MCP require user credentials (`0` providers configured and `Auth: unknown` on unverified CLIs are expected on fresh installs).

---

## 9. Final Release Checklist

- [x] `origin/main` synchronized (`3c6a995` tagged `v2.0.1`; `v2.0.0` untouched at `0a5c8cb`)
- [x] `CI Validation` (`50994340826`) & `Release Windows Desktop` (`50995786529`) GREEN (`46` Python, `24` Bun, `61/61` Rust)
- [x] All 6 public `v2.0.1` assets downloaded & SHA-256 verified against `SHA256SUMS.txt`
- [x] Published MSI `msiexec /a` extraction & `PATH=C:\Windows\System32` Python import of all `42` modules PASS
- [x] `latest.json` BOM-free `2.0.1` & `install-windows.ps1 -VerifyOnly` from tag `v2.0.1` PASS
- [x] Store MSIX `2.0.1.0` built & unpack-verified (`tauri_plugin_updater=0`, `ft-store=1`, Python `3.12.10` smoke PASS)
- [x] Obsidian vault notes synced (`LEARNINGS.md` §111 + `Phase_10.2_Release_Stabilization_and_Repairs.md`)
- [ ] Partner Center manual upload, certification & publish (owner-only)
