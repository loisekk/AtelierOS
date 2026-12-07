# WinGet Package Manifest — `loisekk.AtelierOS` (`1.0.0` / `1.1.0` / `1.2.0` prep)

This directory contains the WinGet `1.9.0` multi-file manifests for [`microsoft/winget-pkgs`](https://github.com/microsoft/winget-pkgs) under `1.0.0` (initial) and `1.1.0` (latest published).

> **Publication & Trust Status:**
> - **WinGet (`microsoft/winget-pkgs`):** Not yet submitted/published; `winget install --id loisekk.AtelierOS ...` will work only after a version manifest matching a live GitHub Release installer + SHA-256 is accepted into `microsoft/winget-pkgs`.
> - **Windows Authenticode vs. Tauri Minisign:** GitHub Releases currently include Tauri Minisign updater `.sig` files (`TAURI_SIGNING_PRIVATE_KEY`), whereas Windows Authenticode publisher signing (`WINDOWS_SIGNING_PFX_BASE64` + `WINDOWS_SIGNING_PFX_PASSWORD` in `release-windows.yml`) requires a CA-issued OV/EV code-signing certificate (external blocker). Even valid new Authenticode signatures build SmartScreen reputation over time; for zero download warnings via Microsoft re-signing, Microsoft Store MSIX packaging/submission is the recommended long-term path.

## Local Validation Command

```powershell
winget validate --manifest packaging\winget\manifests\l\loisekk\AtelierOS\1.1.0
```

## Submitting `1.2.0` to WinGet (`microsoft/winget-pkgs`) After Signed Release

1. Merge PR #3 after all CI and manual verification gates pass, push tag `v1.2.0`, and publish GitHub Release `v1.2.0` with the Authenticode-signed `AtelierOS_1.2.0_x64-setup.exe` asset.
2. Compute the real SHA-256 from the published `AtelierOS_1.2.0_x64-setup.exe` (`Get-FileHash ... -Algorithm SHA256`), create `manifests/l/loisekk/AtelierOS/1.2.0/*.yaml` pointing to `https://github.com/loisekk/AtelierOS/releases/download/v1.2.0/AtelierOS_1.2.0_x64-setup.exe`, and verify `winget validate --manifest ...`.
3. Submit those YAML manifests via PR to `microsoft/winget-pkgs` (`wingetcreate submit` or fork PR) and verify `winget install --id loisekk.AtelierOS --exact --source winget --silent --accept-source-agreements --accept-package-agreements` on a clean Windows machine before advertising the command.
