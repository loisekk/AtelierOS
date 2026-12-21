# AtelierOS v2.0.0 — Final Pre-Launch Validation & Release Closure

**Generated:** `2026-12-21`  
**Branch / Base Release Merge:** `main` at `5365a5d` (`537` genuine commits; `ahead 16`, `behind 0` vs `origin/main`; `v2.0.0` tag does **not** exist locally or remotely)  
**Target Versions:** `2.0.0` (GitHub Direct Windows x64) / `2.0.0.0` (Microsoft Store MSIX `Loisekk.AtelierOS`, `9MSPJGC54T24`)  
**Canonical License:** Apache License 2.0  
**Supported Platform:** Windows 10 (19041+) / Windows 11 `x64` only (macOS unsupported/planned)  
**Status Vocabulary:** Strictly `PASS` · `FAIL` · `BLOCKED` · `NOT RUN` · `NOT APPLICABLE`

> **Publication Boundary:** Nothing has been pushed to GitHub, tagged `v2.0.0`, published as a GitHub Release, uploaded to Microsoft Partner Center, or submitted for certification.

---

## Executive Decision — **CONDITIONAL GO (Ready for Owner Final Review & Publication Sequence)**

All automated tests, static checks, isolated native Windows E2E, repaired 3-run `144 Hz` benchmarks, direct MSI extraction, isolated `v9 → v10` SQLite upgrade + restart persistence, Store MSIX binary/manifest checks, secret scan, and doc reconciliations are **`PASS`** with **zero `FAIL` defects**. The only remaining **`BLOCKED`** items are environment-bound checks requiring a clean Windows VM/Sandbox (not present on Windows 11 Home Single Language without admin elevation), a commercial CA Authenticode certificate (optional for GitHub downloads; not required for Store MSIX), and owner-only Partner Center login/submission.

---

## 1. Phase A — Exact Git State & Untracked File Classification

- **Status:** **`PASS`**
- **HEAD:** `5365a5d` (`Merge branch 'feat/core-engine-phase-10' for AtelierOS v2.0.0`), `origin/main` reconciled via FF (`2c5c838`), 8 coherent release-preparation commits (`0d61ad5`..`1956751`), `537` genuine commits on `main`.
- **Divergence:** `origin/main...HEAD` = `0 16` (`16` commits ahead of `origin/main`, `0` behind).
- **Tags:** `v2.0.0` absent locally and remotely (`git tag -l 'v2.0.0*'` and `git ls-remote --tags origin 'refs/tags/v2.0.0*'` both empty).
- **Running processes:** Zero `atelier-os.exe` processes active.
- **Primary Host DB (read-only hash check):** `3B1324B472ECC397D2FC541BC51B318B51F99AE6CDC295E67DA333F5F87A9DD8` (`774,144` B). Never mutated by pre-launch scripts; earlier E2E (`task-668`) and benchmark (`task-673`) verified `before == after` (`F9840915...2AB06`).

### Untracked Workspace Items (Preserved Untouched — Not Deleted or Staged)

| Path | Type / Size | Last Modified (UTC) | Classification |
|---|---|---|---|
| `.agents/` | Dir (`10` files, `0.06 MB`, `skills/`) | `2026-12-02` | Local agent instructions/skills config (keep untracked; not release payload) |
| `AGENTS.md` | File (`3,333` B) | `2026-12-03` | Local agent engineering rules (keep untracked; not release payload) |
| `AtelierOS Pixel 2d-v1.png` | File (`3.05 MB`) | `2026-11-24` | Early local art scratch asset (keep untracked) |
| `research/atelier-starter-v1/starter_v1_walkthrough.webm` | File (`7.07 MB`) | `2026-11-29` | Local walkthrough video artifact (keep untracked; too large for Git) |
| `test-results/` | Dir (`148` files, `229.87 MB`) | `2026-12-21` | Essential local release evidence (isolated binaries, raw JSON benchmarks, E2E screenshots, pre-merge snapshot `v2_0_0-premerge-20261221T073725Z`); keep gitignored/untracked locally |

---

## 2. Phase B — Production Installer Acceptance & Accessibility

Host capability check: **Windows 11 Home Single Language (`CoreSingleLanguage`, `26H2`)**, `IS_ADMIN=False`, `WindowsSandbox.exe` absent, `VBoxManage.exe` absent, `qemu` absent, `7z` absent, Developer Mode registry unset. Primary user profile was **never** used to run production binaries.

| Check | Status | Evidence / Reason |
|---|---|---|
| **B1. NSIS clean install (`AtelierOS_2.0.0_x64-setup.exe`) in disposable VM/profile** | **`BLOCKED`** | No Windows Sandbox, VM, or separate disposable Windows user profile available on this host (`CoreSingleLanguage`, `IS_ADMIN=False`). Binary verified statically: `12,271,752` B, PE `2.0.0`, `NotSigned`, SHA-256 `C39E1AABBC2C038711313B4EB4AD4233B9883F4A0570801E153E8D6DCAB038B3`. |
| **B2a. MSI administrative extraction (`msiexec /a`)** | **`PASS`** | Extracted cleanly (`exit 0`, zero system changes): `PFiles\AtelierOS\atelier-os.exe` (`16,186,368` B, `FILE_VER=2.0.0`, `PROD=AtelierOS`, SHA-256 `53C80E57BDF38AED1E560A7AD3421769FAEC5F53620684ED99C763EF6D4571BE`), `atelier_os_lib.dll` (`1,594,368` B), **`0` ML/voice weights** (`.onnx`/`.gguf`/`.pt`/`.pth`/`.safetensors`/`.wav`), no Node/Bun/Python/Docker bundled. *(SHA differs from standalone `atelier-os-v2.0.0-github.exe` due to Tauri WiX resource/icon embedding.)* |
| **B2b. MSI clean install in disposable VM/profile** | **`BLOCKED`** | Same VM/Sandbox limitation as B1. |
| **B3a. Real in-place GUI installer upgrade (`v1.2.1` → `v2.0.0`)** | **`BLOCKED`** | Prior `v1.1.0`/`v1.2.0`/`v1.2.1` installers exist locally in `dist/releases/`, but no disposable VM/profile exists to install and upgrade safely without touching primary `%APPDATA%`. |
| **B3b. Isolated `v9 → v10` SQLite upgrade + restart persistence (`atelier-os-v2.0.0-iso.exe`)** | **`PASS`** | `upgrade_iso_v9_to_v10.py` seeded simulated `v9` DB (real PK/FK DDL lacking `display_label`/`archived_at`, saved `interfaceFont: "manrope"`, `qualityTier: "balanced"`, `atelier.customMarker.v1 = "keep-me-v121"`, `agent-upgrade-keep`, `sess-pre-v10`, `291` items). Launch #1 migrated cleanly to **`schema_version = 10`**, created **`backups/atelieros-pre-migration-v10-1797857730.db`**, `PRAGMA integrity_check = "ok"`, `PRAGMA foreign_key_check = []`, kept `Manrope` saved font (vs fresh-seed `JetBrains Mono`), preserved agent/session/setting/workspace items across Launch #2 restart, `0` console errors. |
| **B4a. Main user journeys (isolated native E2E)** | **`PASS`** | `verify_p10_2_desktop_isolated.py` (`task-668`): 3D office, HUD, immersive 3D focus, Usage/Sessions portals, Terminal Mode A (`echo sgxAB_ATELIER_OK`), Mode B (OpenCode `1.19.6` full TUI, Maximize `1648×1012`), Mode C (ACP empty state), Shell buffer restoration, Inspector (`Live 2.5s updates`, 6 dims), AI Tools logos, `0` console/page errors, `host_db_unchanged: true`. |
| **B4b. Keyboard navigation & basic ARIA audit (`a11y_smoke_v2.py`)** | **`PASS` (with non-blocking v2.0.1 polish notes)** | `lang="en"`, `missingAlt: 0`, `<header>` + `<nav>` landmarks present, `Tab` traversed agent badges → `Speak` → `Start Standup` → `Office`, `Ctrl+Shift+M` maximized/restored cleanly. Non-blocking polish logged for `v2.0.1`: 3 Inspector `<select>` labels lack `htmlFor`/`id`, `terminals` has 1 unlabeled input, `office_3d`/`inspector`/`settings_modal` lack `<main>` landmark, and collapsed accordion `.nav-item-pixel` buttons report empty `innerText` while hidden. |
| **B4c. Real screen-reader walkthrough (NVDA / Narrator)** | **`NOT RUN`** | Manual assistive-tech testing requires human auditory review before claiming full screen-reader certification. |

---

## 3. Phase C — Microsoft Store MSIX Validation (`AtelierOS_2.0.0_x64.msix`)

| Check | Status | Actual Evidence |
|---|---|---|
| **Exact SHA-256 & Size match `release/ARTIFACTS.md`** | **`PASS`** | `10,520,325` B, `D035D93C67A8A21C688F8BBFC9F911C7420E5B7B44F31788F4A0685813C34021` (exact match) |
| **Unpacked `AppxManifest.xml` identity** | **`PASS`** | `Name="Loisekk.AtelierOS"`, `Publisher="CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3"`, `PublisherDisplayName="Loisekk"`, `Version="2.0.0.0"`, `ProcessorArchitecture="x64"`, `TargetDeviceFamily="Windows.Desktop" 10.0.19041.0..10.0.26100.0`, `rescap:Capability Name="runFullTrust"` only, `6` payload files (`4` icons + `AppxManifest.xml` + `atelier-os.exe`). |
| **Unpacked executable version & offline WebView2 config** | **`PASS`** | `FILE_VER=2.0.0`, `PROD_VER=2.0.0`, `PROD_NAME=AtelierOS`, `14,627,840` B (`-1.56 MB` vs GitHub binary). `tauri.microsoftstore.conf.json` sets `createUpdaterArtifacts: false` and `webviewInstallMode.type: "offlineInstaller"`. |
| **Store-channel updater omission (`tauri_plugin_updater=False`)** | **`PASS`** | `tauri_plugin_updater = 0`, `GetCurrentPackageFullName = 0` (short-circuited by `cfg!(feature = "microsoft-store")`), `--force-high-performance-gpu = 1`, LLVM `opt-level="s"` emitted `"microsoft-store"` as `movabs` chunks (`ft-store = 1`, identical pattern to verified Store `v1.2.2`). `cargo test --locked --features microsoft-store distribution_channel_matches_build_and_packaging_mode` **PASS (`1/1`)**. `WorkspaceStageHost.tsx:1111,1132` shows `"Updates are managed automatically by Microsoft Store"` with no broken check button. |
| **Privacy policy alignment & public URL** | **`PASS`** | Updated `PRIVACY.md`, `release/microsoft-store/PRIVACY_POLICY.md`, and `docs/pages/privacy.html` (`2026-12-21`) to reflect SQLite v10, Windows Credential Manager, redacted transcripts, optional CLIs/ACP/MCP, and removed obsolete `Local PDF Export`. Live URL: `https://loisekk.github.io/AtelierOS/privacy.html` (updates live after `main` is pushed). |
| **MSIX package signature (local vs Store)** | **`NOT APPLICABLE` (local) / `BLOCKED` (install)** | `Get-AuthenticodeSignature` = `NotSigned` (expected; Microsoft Partner Center re-signs submitted Store MSIX free of charge). Local sideload blocked without Admin trust/Developer Mode. |
| **Local WACK (`appcert.exe`)** | **`BLOCKED`** | Installed at `C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe`, requires Admin elevation (`IS_ADMIN=False`). Per current Microsoft guidance, WACK is deprecated/optional; Partner Center performs authoritative certification. |
| **Partner Center Upload / Certification / Listing** | **`NOT RUN`** | Strictly withheld per stop condition. |

### Partner Center Owner Verification Checklist (`9MSPJGC54T24`)
- App name (`AtelierOS`), description, `v2.0.0` release notes (`docs/release/RELEASE_NOTES_v2.0.0.md`), category (`Developer tools`), pricing/availability, age rating, `5` verified screenshots (refresh Store screenshots with `assets/v2/` if showcasing Terminal/Inspector), `300×300` logo (`Assets/StoreListingLogo300x300.png`), privacy URL (`https://loisekk.github.io/AtelierOS/privacy.html`), support URL (`https://github.com/loisekk/AtelierOS/issues`), and identity (`Loisekk.AtelierOS` / `2.0.0.0`).

---

## 4. Phase D — GitHub Distribution, Workflow & Signing Audit

| Check | Status | Actual Evidence |
|---|---|---|
| **Tag trigger & verification gates (`.github/workflows/release-windows.yml`)** | **`PASS`** | Triggers on `v*.*.*` push (exact match for `v2.0.0`); verifies `package.json` + `tauri.conf.json` match tag; runs `validate-2d-layout.py`, full `python -m unittest discover`, all `24` `test-*.ts` + `starter`/`voice`/`updater`, `typecheck`, `eslint --max-warnings 0`, `cargo clippy --locked -- -D warnings`, `cargo check --locked --features microsoft-store`, `cargo test --locked -- --test-threads=1`. |
| **Minisign updater secret & public key match** | **`PASS`** | `gh secret list --repo loisekk/AtelierOS` confirms **`TAURI_SIGNING_PRIVATE_KEY`** exists (updated `2026-12-06T10:51:40Z`; value never read/printed). `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is absent (fine if key is passwordless; workflow removes empty env var). Public key in `tauri.conf.json` matches prior `v1.0.0`–`v1.2.1` releases (`37333D2D7078F4D2A`). |
| **`latest.json`, `.sig`, `SHA256SUMS.txt` & asset naming** | **`PASS`** | Workflow publishes `*-setup.exe`, `*-setup.exe.sig`, `*.msi`, `*.msi.sig`, `latest.json`, and `SHA256SUMS.txt` (overwrites prevented by `check_release`). Raw `atelier-os-v2.0.0-github.exe` explicitly classified as internal local artifact in `release/ARTIFACTS.md`. **Note:** Tag-triggered CI generates the final public binaries — verify downloaded public assets/hashes after CI completes. |
| **`scripts/install-windows.ps1`** | **`PASS`** | Default `$Version = '2.0.0'`, example URL points to `v2.0.0` tag, enforces TLS 1.2+/HTTPS, strict SHA-256 verification against `SHA256SUMS.txt` before execution (aborts on missing/mismatch), supports `-VerifyOnly` & `-Interactive`, closes running `atelier-os` cleanly, preserves `%APPDATA%\com.atelieros.desktop\atelieros.db`. Zero stale `v1.2.1` defaults. |
| **Commercial CA Authenticode (`WINDOWS_SIGNING_PFX_BASE64`)** | **`BLOCKED`** | Secret not configured on GitHub; local `.exe`/`.msi` show `NotSigned`. **Minisign is NOT Authenticode**: Windows SmartScreen / Smart App Control may warn or block unsigned direct browser downloads until a commercial CA (or Azure Trusted Signing) certificate is configured. Store MSIX signing is separate and handled by Microsoft. |
| **macOS build / `install-macos.sh`** | **`NOT APPLICABLE`** | `v2.0.0` is intentionally **Windows-only** (`9` Windows-native modules in `src-tauri`; no macOS hardware/Apple certs). Zero fake macOS command published. |

---

## 5. Phase E — Documentation Consistency & Security Scan

- **Secret Scan (`git diff 8f0ce60..5365a5d`):** **`PASS`** — `0` real secrets, private keys, or API tokens. All `6` regex matches (`sk-`) are synthetic unit-test fixtures (`test-phase10-1-contracts.ts:111,117` redaction check, `test-phase10-voice-p10-05.ts`, `test_p10_02_task_lifecycle.py`).
- **Local paths / personal emails in public docs:** **`PASS`** — `0` `C:\Users\` or personal emails in public docs.
- **License reconciliation:** **`PASS`** — **Apache License 2.0** consistent across `LICENSE`, `README.md`, `CONTRIBUTING.md`, `Cargo.toml`, `tauri.conf.json`, `THIRD_PARTY_NOTICES.md`, and `ASSET_LICENSE_AUDIT.md`.
- **Stale doc wording fixed in Phase E/F:**
  - Added `> Historical Snapshot` banners to `PHASE_10.2_IMPLEMENTATION_REPORT.md`, `PHASE_10.2_TEST_MATRIX.md`, `PHASE_10.2_CHANGE_MANIFEST.md`, `PHASE_10.2_KNOWN_LIMITATIONS.md`, and `PHASE_10.2_BUG_INVENTORY.md` (distinguishing historical `1.2.2` checkpoints from merged `v2.0.0`).
  - Updated `PRIVACY.md`, `release/microsoft-store/PRIVACY_POLICY.md`, and `docs/pages/privacy.html` (`2026-12-21`, removed obsolete `Local PDF Export`, added OS Vault / redacted transcripts / optional CLIs & ACP).
  - Clarified `atelier-os-v2.0.0-github.exe` as internal build artifact and recorded `msiexec /a` payload SHA-256 in `release/ARTIFACTS.md`.

---

## 6. Discovered Defects & Repairs This Pass

- **Zero release-blocking product defects (`FAIL = 0`).**
- **Doc/policy defects repaired:** Stale `2026-12-08` Privacy Policy (`PRIVACY.md`, `PRIVACY_POLICY.md`, `docs/pages/privacy.html`) containing obsolete `Local PDF Export` claim; ambiguous status headers on 5 historical Phase 10.2 markdown reports; internal-vs-public classification of `atelier-os-v2.0.0-github.exe` in `release/ARTIFACTS.md`.
- **Deferred non-blocking polish (`v2.0.1`):** Inspector `<label htmlFor>` links (3 selects), `<main>` landmark on Office/Inspector/Settings views, 1 unlabeled terminal input, human NVDA/Narrator screen-reader walkthrough, and optional `compileAsync` shadow-depth warmup (`STANDUP_1` one-time cold `3.46 s` compile).

---

## 7. Remaining Owner-Only Actions (Launch Sequence)

1. *(Optional recommended before public launch)* Run clean-install & `v1.2.1 → v2.0.0` upgrade tests of `AtelierOS_2.0.0_x64-setup.exe` / `.msi` in a separate disposable Windows VM/profile.
2. Push local `main` and create/push tag `v2.0.0`:
   ```powershell
   git push origin main
   git tag -a v2.0.0 -m "AtelierOS v2.0.0"
   git push origin v2.0.0
   ```
3. Wait for `Release Windows Desktop` GitHub Actions (`release-windows.yml`) to pass, verify public release assets, `SHA256SUMS.txt`, `latest.json`, and run `irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.0/scripts/install-windows.ps1 | iex -VerifyOnly` (or download and pass `-VerifyOnly`).
4. Upload `release/microsoft-store/AtelierOS_2.0.0_x64.msix` to Partner Center (`9MSPJGC54T24`), review the checklist above, and submit for certification (optionally using a publishing hold).
5. *(Optional)* Add commercial CA Authenticode signing (`WINDOWS_SIGNING_PFX_BASE64`) in CI to eliminate SmartScreen warnings on direct GitHub downloads.
