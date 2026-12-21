# AtelierOS v2.0.0 — Release & Store Artifacts Manifest

**Updated:** `2026-12-21`  
**Published GitHub Release:** [`v2.0.0`](https://github.com/loisekk/AtelierOS/releases/tag/v2.0.0) (tag `v2.0.0` -> commit `0a5c8cb`, published `2026-12-21T15:48:30Z`, workflow run [`50835229410`](https://github.com/loisekk/AtelierOS/actions/runs/50835229410))  
**Microsoft Store MSIX (`9MSPJGC54T24`, `2.0.0.0`):** **BUILT & VERIFIED FROM `0a5c8cb` — PENDING PARTNER CENTER UPLOAD**

## 1. Public CI-Published GitHub Release Assets (`v2.0.0` — `0a5c8cb`)

All 6 assets downloaded from GitHub Releases and verified against `SHA256SUMS.txt` (`ALL_SUMS_MATCH=True`), GitHub API digests, and `scripts/install-windows.ps1 -VerifyOnly`:

| Asset | Size (B) | Signing / Authenticode | SHA-256 |
|---|---:|---|---|
| `AtelierOS_2.0.0_x64-setup.exe` | `12,422,794` | Minisign `.sig` (`440` B); Authenticode `NotSigned` (`FILE_VER=2.0.0`, `PROD_VER=2.0.0`) | `44A740D82E09EB3ADAA7E80BAE56D7CC1985051A5E56B7EF9175DFD320200895` |
| `AtelierOS_2.0.0_x64-setup.exe.sig` | `440` | Minisign detached signature (matches `latest.json`) | `1CE8C514231E3D2AF33E3EEA50E77E421E20CC497FBA373B6B815CE9729899EF` |
| `AtelierOS_2.0.0_x64_en-US.msi` | `13,570,048` | Minisign `.sig` (`440` B); Authenticode `NotSigned` | `8C87AA964AE3F2F48AC1BC9A0D5AAB7805C13C874DB9AF70D797987720919B41` |
| `AtelierOS_2.0.0_x64_en-US.msi.sig` | `440` | Minisign detached signature | `412A6478A19062CB07023345D07611CF9FB684B081DB6EB4612A7FC5D3FCE0AD` |
| `latest.json` | `4,269` | BOM-free UTF-8 (`version: "2.0.0"`, `pub_date: "2026-12-21T15:48:13Z"`, HTTPS URL) | `F077D229E1872ABCEFC9C6AE49C596963B2C033BB8CCE41B6328FF4C743BCDAC` |
| `SHA256SUMS.txt` | `475` | Covers the 5 assets above | `E6E53359BF63B927562C181886D94B71B507BF7CE90F6220BF14AC4342A49519` |

*Zero internal executables (`atelier-os-v2.0.0-github.exe`, `atelier-os-v2.0.0-iso.exe`) were uploaded to GitHub Releases.*

## 2. Microsoft Store MSIX (`release/microsoft-store/`, rebuilt from `0a5c8cb`)

| Artifact | Size (B) | Identity / Version | Binary Markers | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_2.0.0_x64.msix` (gitignored) | `10,519,772` | `Loisekk.AtelierOS` / `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` / **`2.0.0.0`** (`x64`, `runFullTrust`) | Packed & unpack-verified via `makeappx.exe` (`7` files incl. `AppxBlockMap.xml`); inner `atelier-os.exe` `14,627,840` B (`tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`, `FILE_VER=2.0.0`) | `1A9EE5719BB1BE88D0A6699A65F8C1465164C01FC2392F09998C8B0741DD8FD6` |

*Prior preflight `2.0.0.0` MSIX (`D035D93C...4021`, built at `1956751` before the `cabbd8b`/`0a5c8cb` Windows 8.3 & `PSMODULEPATH` fixes) was superseded by the `0a5c8cb` rebuild above. Partner Center re-signs uploaded `.msix` packages during certification.*

## 3. Historical Local Preflight Artifacts (`dist/releases/v2.0.0/`, gitignored — NOT published)

Retained locally from the pre-CI preflight build (`1956751`) — superseded for public distribution by the CI-published `v2.0.0` assets in Section 1:
- `AtelierOS_2.0.0_x64-setup.exe`: `12,271,752` B (`C39E1AABBC2C038711313B4EB4AD4233B9883F4A0570801E153E8D6DCAB038B3`)
- `AtelierOS_2.0.0_x64_en-US.msi`: `14,557,184` B (`F961836EAB0D5DB0A30650B4E39EDF31A2B1C28632EF8A6ED93D98C65C429141`; `msiexec /a` verified `0` ML weights, inner exe `53C80E57...71BE`)
- `atelier-os-v2.0.0-github.exe`: `16,186,368` B (`E6CBDFBF5E6941F1A44A7BDBED1A89FB50F26E10325C202C9BE244AE1F426C24`, internal build artifact)
- `test-results/bin/atelier-os-v2.0.0-iso.exe`: `16,186,880` B (`6909601CB1DF7F9EF734E293E4766C9ABA010350704B1DA84980C7085D80D725`, `--features test-isolation`, `exit 78`)

## 4. Preserved Legacy Release Artifacts

- `v1.2.1` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (untouched)
- `v1.2.0` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0 (untouched)
- `v1.1.0` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.1.0 (untouched)
- `v1.0.0` GitHub Release & tags (untouched)
- Store `AtelierOS_1.2.1_x64.msix` and `AtelierOS_1.2.2_x64.msix` preserved untouched in `release/microsoft-store/`.
