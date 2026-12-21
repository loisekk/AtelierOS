# AtelierOS — Microsoft Store Publication Status (`2.0.0.0` Local Package Prepared)

**Updated:** `2026-12-21`  
**Owner Reservation Active:** Yes (`Store ID: 9MSPJGC54T24`, `Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`)

| Component | Status | Evidence / Notes |
|---|---|---|
| **`2.0.0.0` Store MSIX Built & Unpack-Verified** | **LOCAL PACKAGE BUILT** | `release/microsoft-store/AtelierOS_2.0.0_x64.msix` (`10,520,325` B, SHA-256 `D035D93C67A8A21C688F8BBFC9F911C7420E5B7B44F31788F4A0685813C34021`), `--features microsoft-store`, `tauri_plugin_updater=False` (`14,627,840` B unpacked exe) |
| **Store Manifest (`AppxManifest.xml`)** | **UPDATED (`2.0.0.0`)** | `packaging/msix/AppxManifest.xml` & `release/microsoft-store/AppxManifest.xml` preserve exact reserved identity |
| **Public Privacy Policy** | **LIVE (`HTTP 200`)** | https://loisekk.github.io/AtelierOS/privacy.html |
| **Local WACK Pre-Check** | **BLOCKED (Admin-only / Optional)** | `appcert.exe` exists under Windows Kits 10 (`C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe`), requires Admin elevation, and is deprecated/optional per Microsoft; official certification runs in Partner Center |
| **Package Format (`.msix` vs `.msixupload`)** | **`.msix` READY** | Partner Center accepts `.msix` directly for Desktop Bridge apps (no `.appxsym` crash symbols generated outside Visual Studio). Do **not** rename `.msix` to `.msixupload`. |
| **Partner Center Upload** | **PENDING OWNER LOGIN** | Not uploaded yet |
| **Store Certification** | **NOT SUBMITTED** | Do not claim Certified or Published |
| **Store Listing Published** | **NOT PUBLISHED** | Prior `1.2.2.0` MSIX remains preserved locally |
