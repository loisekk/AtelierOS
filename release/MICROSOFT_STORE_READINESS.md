# AtelierOS v1.2.1 (`1.2.1.0`) — Microsoft Store Readiness & Compliance Report

**Package Directory:** `release/microsoft-store/`  
**Partner Center Product:** https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview (`Store ID: 9MSPJGC54T24`)  
**Package Format:** Windows Desktop Bridge **MSIX** (`x64`, `Windows.FullTrustApplication`)  
**Reserved Identity Applied:** `Name="Loisekk.AtelierOS"`, `Publisher="CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3"`, `PublisherDisplayName="Loisekk"`, PFN `Loisekk.AtelierOS_25h00r23592d4`  
**Prepared Artifact:** `release/microsoft-store/AtelierOS_1.2.1_x64.msix` (`9,378,964` bytes / `8.94 MiB`, SHA-256 `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4`, gitignored locally)  
**Public Privacy Policy URL:** https://loisekk.github.io/AtelierOS/privacy.html (`HTTP 200` verified live)

---

## 1. Technical Store Architecture Verified

1. **Microsoft Store Policy `10.2.1` (No Third-Party Binary Self-Updater):**
   - Built with `--features microsoft-store`, `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store`, and `client/atelier-planner/src-tauri/tauri.microsoftstore.conf.json`.
   - Rust (`src-tauri/src/lib.rs`) compiles out `tauri_plugin_updater` and probes Win32 `GetCurrentPackageFullName` at runtime.
   - Live isolated runtime verification (`release_121_qa.py`) confirmed Settings renders `AtelierOS Desktop v1.2.1`, `"Updates are managed automatically by Microsoft Store"`, and `"Managed by Store"` (`hasCheckForUpdatesBtn = false`).
2. **Code Signing:** Direct Partner Center `.msix` upload requires **no** commercial CA Authenticode cert; Microsoft Store signs the certified `.msix` free of charge under its Store trust root.
3. **Manifest & Asset Validation (`makeappx.exe` `10.0.26100.0`):**
   - Packed and roundtrip-unpacked cleanly (`0` errors), matching Partner Center Product Identity verbatim.
   - Screenshot #4 (`release/microsoft-store/screenshots/04_settings_graphics_updater.png`) refreshed from the live `v1.2.1` Store build (`654,077` bytes).
4. **Offline First-Run & Zoom Compliance:**
   - Seeds `291`-object `atelier-starter-v1` offline (`["default", "atelier-starter-v1", 291]`), with full 3D perspective, 3D orthographic (`minZoom=0.28`, `maxZoom=4`), and 2D Phaser zoom + text-input shortcut isolation verified live.

---

## 2. Final Owner Interactive Steps Needed in Partner Center & Local Admin Shell

1. **Optional Local WACK Check (Administrator PowerShell):** Run the script in [WACK_REPORT.md](./microsoft-store/WACK_REPORT.md) as Administrator to test `AtelierOS_1.2.1_x64.msix` via `appcert.exe` locally (Partner Center cloud certification also runs WACK automatically on MSIX upload).
2. **Chrome Remote Debugging + Partner Center Authentication:** Enable remote debugging at `chrome://inspect/#remote-debugging` (`DevToolsActivePort` missing in non-enabled Chrome) and sign in to https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview, then let the agent resume Partner Center submission prep (`Pricing`, `Properties`, `AtelierOS_1.2.1_x64.msix` upload, `LISTING_COPY.md`, screenshots, `StoreListingLogo300x300.png`, IARC Age Rating verification with owner, and owner final Submit approval).
