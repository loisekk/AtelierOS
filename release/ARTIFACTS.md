# AtelierOS v2.0.0 — Release & Store Artifacts Manifest

**Updated:** `2026-12-21`  
**Target Release:** `v2.0.0` (GitHub Direct Windows x64) / `2.0.0.0` (Microsoft Store MSIX `Loisekk.AtelierOS`, `9MSPJGC54T24`)  
**Status:** **All `v2.0.0` packages built & verified locally — awaiting user final review before pushing `main` / `v2.0.0` tag or Partner Center upload.**

## 1. Local `v2.0.0` Release Candidate Artifacts (`dist/releases/v2.0.0/`, gitignored)

| Artifact | Size (B) | PE Version | Signing Status | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_2.0.0_x64-setup.exe` | `12,271,752` | `2.0.0` | Unsigned locally (CI signs Minisign `.sig` via `TAURI_SIGNING_PRIVATE_KEY`; no CA Authenticode cert) | `C39E1AABBC2C038711313B4EB4AD4233B9883F4A0570801E153E8D6DCAB038B3` |
| `AtelierOS_2.0.0_x64_en-US.msi` | `14,557,184` | MSI | Unsigned locally (same as above) | `F961836EAB0D5DB0A30650B4E39EDF31A2B1C28632EF8A6ED93D98C65C429141` |
| `atelier-os-v2.0.0-github.exe` | `16,186,368` | `2.0.0` | **Internal local build artifact** (not uploaded as a public release asset by `release-windows.yml`; `tauri_plugin_updater=True`, `--force-high-performance-gpu=True`) | `E6CBDFBF5E6941F1A44A7BDBED1A89FB50F26E10325C202C9BE244AE1F426C24` |
| `SHA256SUMS.txt` | — | — | Covers public installers (`.exe` setup and `.msi`); CI regenerates over final CI-built assets incl. `.sig` and `latest.json` | — |
| `test-results/bin/atelier-os-v2.0.0-iso.exe` | `16,186,880` | `2.0.0` | Internal isolated test binary (`--features test-isolation`, `exit 78` fail-closed guard verified) | `6909601CB1DF7F9EF734E293E4766C9ABA010350704B1DA84980C7085D80D725` |

*Note: Administrative extraction (`msiexec /a`) of `AtelierOS_2.0.0_x64_en-US.msi` succeeded (`exit 0`, `0` ML/voice weights) yielding `atelier-os.exe` (`16,186,368` B, `FILE_VER=2.0.0`, SHA-256 `53C80E57BDF38AED1E560A7AD3421769FAEC5F53620684ED99C763EF6D4571BE`) and `atelier_os_lib.dll` (`1,594,368` B).*

## 2. Microsoft Store MSIX (`release/microsoft-store/`, `9MSPJGC54T24`)

| Artifact | Size (B) | Identity / Version | Binary Markers | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_2.0.0_x64.msix` (gitignored) | `10,520,325` | `Loisekk.AtelierOS` / `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` / **`2.0.0.0`** | Packed & unpack-verified via `makeappx.exe`; inner `atelier-os.exe` `14,627,840` B (`tauri_plugin_updater=False`, `--force-high-performance-gpu=True`, `-1.56 MB` vs GitHub binary) | `D035D93C67A8A21C688F8BBFC9F911C7420E5B7B44F31788F4A0685813C34021` |

*Partner Center re-signs uploaded `.msix` packages during certification.*

## 3. Preserved Legacy Release Artifacts

- `v1.2.1` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (untouched)
- `v1.2.0` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0 (untouched)
- `v1.1.0` GitHub Release: https://github.com/loisekk/AtelierOS/releases/tag/v1.1.0 (untouched)
- `v1.0.0` GitHub Release & tags (untouched)
- Store `AtelierOS_1.2.1_x64.msix` and `AtelierOS_1.2.2_x64.msix` preserved untouched in `release/microsoft-store/`.
