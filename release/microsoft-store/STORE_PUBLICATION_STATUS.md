# AtelierOS — Microsoft Store Publication Status (`2.0.0.0` Rebuilt from `0a5c8cb`)

**Updated:** `2026-12-21`  
**Owner Reservation Active:** Yes (`Store ID: 9MSPJGC54T24`, `Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`)

| Component | Status | Evidence / Notes |
|---|---|---|
| **`2.0.0.0` Store MSIX Built & Unpack-Verified** | **LOCAL PACKAGE BUILT (`0a5c8cb`)** | `release/microsoft-store/AtelierOS_2.0.0_x64.msix` (`10,519,772` B, SHA-256 `1A9EE5719BB1BE88D0A6699A65F8C1465164C01FC2392F09998C8B0741DD8FD6`), `--features microsoft-store`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`, inner `atelier-os.exe` `14,627,840` B (`FILE_VER=2.0.0`). Includes the `cabbd8b`/`0a5c8cb` Windows 8.3 & `PSMODULEPATH` fixes matching GitHub `v2.0.0`. |
| **Store Manifest (`AppxManifest.xml`)** | **UPDATED (`2.0.0.0`)** | `packaging/msix/AppxManifest.xml` & `release/microsoft-store/AppxManifest.xml` preserve exact reserved identity |
| **Public Privacy Policy** | **LIVE (`HTTP 200`)** | https://loisekk.github.io/AtelierOS/privacy.html (deployed by `pages.yml` run `50814341506`; `Local PDF Export` removed) |
| **Local WACK Pre-Check** | **BLOCKED (Admin-only / Optional)** | `appcert.exe` exists under Windows Kits 10 (`C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe`), requires Admin elevation, and is deprecated/optional per Microsoft; official certification runs in Partner Center |
| **Package Format (`.msix` vs `.msixupload`)** | **`.msix` READY** | Partner Center accepts `.msix` directly for Desktop Bridge apps (no `.appxsym` crash symbols generated outside Visual Studio). Do **not** rename `.msix` to `.msixupload`. |
| **Partner Center Upload** | **NOT UPLOADED (PENDING OWNER LOGIN)** | Owner must upload manually in Partner Center (`9MSPJGC54T24`) |
| **Store Certification** | **NOT SUBMITTED** | Do not claim Certified |
| **Store Listing Published** | **NOT PUBLISHED** | Prior `1.2.1` & `1.2.2` MSIX files remain preserved locally |
