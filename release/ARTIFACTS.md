# AtelierOS v2.0.1 — Release & Store Artifacts Manifest

**Updated:** `2026-12-23`  
**Published GitHub Release:** [`v2.0.1`](https://github.com/loisekk/AtelierOS/releases/tag/v2.0.1) (tag `v2.0.1` -> commit `3c6a995`, published `2026-12-22T07:26:36Z`, workflow run [`50995786529`](https://github.com/loisekk/AtelierOS/actions/runs/50995786529))  
**Microsoft Store MSIX (`9MSPJGC54T24`, `2.0.1.0`):** **BUILT & UNPACK-VERIFIED (`001ac68`, app code identical to `3c6a995`) — PENDING PARTNER CENTER UPLOAD**

## 1. Public CI-Published GitHub Release Assets (`v2.0.1` — `3c6a995`)

All 6 assets independently downloaded from GitHub Releases and verified against `SHA256SUMS.txt` (`ALL_SUMS_MATCH=True`), GitHub API digests, `msiexec /a` payload inspection, and `scripts/install-windows.ps1 -VerifyOnly` fetched directly from tag `v2.0.1` (`INSTALL_VERIFY_ONLY_RC=0`):

| Asset | Size (B) | Signing / Authenticode | SHA-256 |
|---|---:|---|---|
| `AtelierOS_2.0.1_x64-setup.exe` | `110,911,465` | Minisign `.sig` (`440` B); Authenticode `NotSigned` (`FILE_VER=2.0.1`, `PROD_VER=2.0.1`) | `9A4554A186AA77FD3D3BF7DF91930CD99A7DEFBEEF3868FABE8E5EF947AF6B42` |
| `AtelierOS_2.0.1_x64-setup.exe.sig` | `440` | Minisign detached signature (matches `latest.json`) | `9CEB22346AB6C47397288E1EBD23541E4D654AA0938A26A220F21FA6F125D6FC` |
| `AtelierOS_2.0.1_x64_en-US.msi` | `158,286,840` | Minisign `.sig` (`440` B); Authenticode `NotSigned` (`msiexec /a` verified `atelier-os.exe` `16,160,256` B `FILE_VER=2.0.1`, `python_engine\runtime\python.exe`, `adapters\base.py`, `7` `builtin_skills/`, and `PATH=C:\Windows\System32` import of all `42` modules / `89` routes) | `D25A51B1C9CC29709B4D9749351E2714AFD403176FA63477E0F00DBF5610AA45` |
| `AtelierOS_2.0.1_x64_en-US.msi.sig` | `440` | Minisign detached signature | `C3ACE9DD43091A57A217CB0C5C532257A1FEBBE9D01C6F4A55E5EE53C9AC7600` |
| `latest.json` | `4,668` | BOM-free UTF-8 (`version: "2.0.1"`, `pub_date: "2026-12-22T07:26:08Z"`, HTTPS URL) | `6A6766F453554655EFCB78E324B6CF2BAD7BF75164296794049F358EE40043F7` |
| `SHA256SUMS.txt` | `475` | Covers the 5 assets above | `CDDFADE05823908130C3657C155852FF787C47BBCE9D2523677B9BFA7892A7FE` |

*Zero internal executables (`atelier-os-v2.0.1-iso.exe`) were uploaded to GitHub Releases. The installer size jump from `v2.0.0` (`~12–13 MB`) to `v2.0.1` (`~106–151 MB`) is the bundled self-contained PSF-signed CPython `3.12.10` Core Engine (`16,495` files, `394.04 MiB` uncompressed).*

## 2. Microsoft Store MSIX (`release/microsoft-store/`, built from `001ac68`)

| Artifact | Size (B) | Identity / Version | Binary & Bundled Runtime Markers | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_2.0.1_x64.msix` (gitignored) | `160,807,409` | `Loisekk.AtelierOS` / `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` / **`2.0.1.0`** (`x64`, `runFullTrust`) | Unpack-verified via `makeappx.exe`; inner `atelier-os.exe` `14,636,544` B (`FILE_VER=2.0.1`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`); bundled `python_engine\runtime\python.exe` passed `PATH=C:\Windows\System32` smoke test (`3.12.10`, `routes: 89`, `modules: 42`, `builtinSkills: 7`, `adapters/base.py` present) | `A5C36D83138430DE163BB252A7C5639306A0E9DE8BD4F14B4899E0BAF30E709C` |

*Diff between `001ac68` and tagged `3c6a995` is strictly `2` lines in `scripts/build-python-engine.ps1` (8.3 short-path regex for CI) and `12` lines in `client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs` (Windows Server `PSReadLine` test split) — zero production app code difference. Partner Center re-signs uploaded `.msix` packages during certification.*

## 3. Local Verification Binary (gitignored — NOT published)

- `test-results/bin/atelier-os-v2.0.1-iso.exe`: `16,200,704` B (`FILE_VER=2.0.1`, `--features test-isolation`, `SHA-256: 5B0F56A6EB6CF0ADA0C39E162139D1D50A3CF6CA9A4A6A28541644FDD2B6AAC8`)

## 4. Preserved Legacy Release Artifacts

- `v2.0.0` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v2.0.0 (tag `v2.0.0` -> `0a5c8cb`, untouched)
  - `AtelierOS_2.0.0_x64-setup.exe` (`12,422,794` B, `44A740D82E09EB3ADAA7E80BAE56D7CC1985051A5E56B7EF9175DFD320200895`)
  - `AtelierOS_2.0.0_x64_en-US.msi` (`13,570,048` B, `8C87AA964AE3F2F48AC1BC9A0D5AAB7805C13C874DB9AF70D797987720919B41`)
- `v1.2.1`, `v1.2.0`, `v1.1.0`, and `v1.0.0` GitHub Releases & tags (untouched)
- Store `AtelierOS_1.2.1_x64.msix`, `AtelierOS_1.2.2_x64.msix`, and superseded `AtelierOS_2.0.0_x64.msix` (`1A9EE571...8FD6`) preserved untouched in `release/microsoft-store/`.
