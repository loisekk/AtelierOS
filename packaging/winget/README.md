# WinGet Package Manifest — `loisekk.AtelierOS` (`1.0.0`)

This directory contains the WinGet `1.9.0` multi-file manifest prepared for submission to [`microsoft/winget-pkgs`](https://github.com/microsoft/winget-pkgs).

> **Publication Status:** These manifests are prepared and validated locally via `winget validate`, **not yet published** to the community `microsoft/winget-pkgs` repository. `winget install loisekk.AtelierOS` will work for end users once a PR submitting these manifests to `microsoft/winget-pkgs` is merged.

## Local Validation Command

```powershell
winget validate --manifest packaging\winget\manifests\l\loisekk\AtelierOS\1.0.0
```

## Submitting to WinGet (`microsoft/winget-pkgs`)

1. Publish GitHub Release `v1.0.0` containing `AtelierOS_1.0.0_x64-setup.exe` so the `InstallerUrl` is publicly reachable over HTTPS.
2. Re-run `winget validate --manifest packaging\winget\manifests\l\loisekk\AtelierOS\1.0.0` (and test via `winget install --manifest ...` with `LocalManifestFiles` enabled if desired).
3. Copy `manifests/l/loisekk/AtelierOS/1.0.0/*.yaml` into a fork of `microsoft/winget-pkgs` or submit using `wingetcreate submit`.
