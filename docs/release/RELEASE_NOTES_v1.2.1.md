# AtelierOS v1.2.1 — Windows Desktop & Microsoft Store Release

AtelierOS `v1.2.1` coordinates the verified GitHub Desktop and Microsoft Store (`Loisekk.AtelierOS`, `9MSPJGC54T24`) builds on identical code, tightening orthographic 3D zoom bounds, text-input shortcut isolation, and Store compliance documentation while preserving full `v1.0.0`–`v1.2.0` `atelieros.db` workspace compatibility.

## What's New

- **Coordinated Windows Desktop & Microsoft Store Builds:** Configures verified Microsoft Partner Center MSIX identity (`Loisekk.AtelierOS` / `Loisekk.AtelierOS_25h00r23592d4`) while maintaining the existing GitHub Minisign desktop updater channel on NSIS/MSI builds.
- **Public Privacy Policy:** Added an accurate, audited privacy policy covering local SQLite storage, optional loopback AI Gateway usage, optional user-configured model providers, and optional browser speech permissions (`PRIVACY.md` and GitHub Pages).

## Performance & Interaction Improvements

- **Orthographic Top-View Wheel Bounds:** `OrbitControls` now enforces `minZoom = 0.28` and `maxZoom = 4.0` in orthographic `Top Dollhouse View` (`ORTHO_ZOOM_LIMITS`), matching keyboard/button `zoomBy()` limits cleanly without over-zooming or getting stuck.
- **Input Field Keyboard Isolation (`isEditableKeyboardTarget`):** Guards `Delete`, `Backspace`, `Ctrl/Cmd+Z`, `+`, `=`, `-`, `R`, `0`, `Q`, `E`, `F`, and 2D WASD/Arrow panning across `INPUT`, `TEXTAREA`, `SELECT`, and `contentEditable` elements so typing in modals or inputs never modifies the workspace or camera.
- Inherits all `v1.2.0` GPU and 2D stabilization gains (`60 FPS` VSync target, Win32 minimize `0%` GPU pause, lazy Bloom memory savings, `-169.66 MB` dedicated VRAM on 2D Phaser `preserveDrawingBuffer: false`, non-passive wheel listener, and synchronous pre-loss 2D eviction).

## Bug Fixes

- Fixed Three.js `OrbitControls` missing `minZoom`/`maxZoom` bounds when switched to `orthoCamera` (`Top Dollhouse View`).
- Fixed `Delete`, `Backspace`, and `Ctrl+Z` listeners in `App.tsx` firing outside modals when an editable field held focus.
- Fixed `.github/workflows/release-windows.yml` step `Check if release already exists for tag` failing under PowerShell `ErrorActionPreference = 'Stop'` on new release tags.

## Installation & Upgrade Instructions

1. **Direct Windows x64 Installer:** Download `AtelierOS_1.2.1_x64-setup.exe` or `AtelierOS_1.2.1_x64_en-US.msi` and verify checksums against `SHA256SUMS.txt`.
2. **Existing `v1.1.0` / `v1.2.0` Desktop Users:** Click **Update Now** inside the in-app updater or run the installer directly; existing `%APPDATA%\com.atelieros.desktop\atelieros.db` data is preserved automatically.
3. **Microsoft Store Edition:** Distributed separately as an MSIX package under Product ID `9MSPJGC54T24` with Store-managed automatic updates.

## Known Limitations

- **Direct GitHub Authenticode Signing:** Direct GitHub `.exe`/`.msi` installers remain Minisign `.sig` verified only (`NotSigned` for external CA Authenticode), so Windows Defender SmartScreen may show an "Unknown publisher" prompt on direct downloads (**More info -> Run anyway**). Microsoft Store `.msix` packages are re-signed cleanly by Microsoft during certification.
- **Upgrade Verification Scope:** Fresh-install/upgrade behavior on direct `.exe`/`.msi` builds was validated via administrative `msiexec /a` extraction and isolated `ATELIEROS_DATA_DIR` runtime tests rather than a separate clean Windows VM to protect host `atelieros.db` state.

