# AtelierOS — Microsoft Store Publication Status (`2.0.1.0` Bundled Python Engine)

**Updated:** `2026-12-23`  
**Owner Reservation Active:** Yes (`Store ID: 9MSPJGC54T24`, `Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`)

| Component | Status | Evidence / Notes |
|---|---|---|
| **`2.0.1.0` Store MSIX Built & Unpack-Verified** | **LOCAL PACKAGE BUILT (`001ac68`, app code identical to `3c6a995`)** | `release/microsoft-store/AtelierOS_2.0.1_x64.msix` (`160,807,409` B, SHA-256 `A5C36D83138430DE163BB252A7C5639306A0E9DE8BD4F14B4899E0BAF30E709C`), `--features microsoft-store`, inner `atelier-os.exe` `14,636,544` B (`FILE_VER=2.0.1`, `tauri_plugin_updater=0`, `GetCurrentPackageFullName=0`, `ft-store=1`, `--force-high-performance-gpu=1`). Unpacked `python_engine/runtime/python.exe` passed `PATH=C:\Windows\System32` smoke test (`3.12.10`, `routes: 89`, `modules: 42`, `builtinSkills: 7`, `adapters/base.py` present). Diff from `001ac68` to tagged `3c6a995` is only `2` lines in `scripts/build-python-engine.ps1` and `12` lines in `runtime_supervisor/tests.rs`. |
| **Store Manifest (`AppxManifest.xml`)** | **UPDATED (`2.0.1.0`)** | `packaging/msix/AppxManifest.xml` & `release/microsoft-store/AppxManifest.xml` preserve exact reserved identity (`Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `x64`, `runFullTrust`) |
| **Public Privacy Policy** | **LIVE (`HTTP 200`)** | https://loisekk.github.io/AtelierOS/privacy.html (deployed by `pages.yml` run `50814341506`; `Local PDF Export` removed) |
| **Local WACK Pre-Check** | **NOT RUN (Admin-only / Optional)** | `appcert.exe` requires Admin elevation and is deprecated/optional per Microsoft; official certification runs in Partner Center |
| **Package Format (`.msix` vs `.msixupload`)** | **`.msix` READY** | Partner Center accepts `.msix` directly for Desktop Bridge apps (no `.appxsym` crash symbols generated outside Visual Studio). Do **not** rename `.msix` to `.msixupload`. |
| **Superseded `2.0.0.0` MSIX** | **PRESERVED LOCALLY (DO NOT UPLOAD)** | `AtelierOS_2.0.0_x64.msix` (`1A9EE571...8FD6`) lacked the bundled Python Core Engine; upload `2.0.1.0` instead |
| **Partner Center Upload** | **NOT UPLOADED (PENDING OWNER LOGIN)** | Owner must upload manually in Partner Center (`9MSPJGC54T24`) |
| **Store Certification** | **NOT SUBMITTED** | Do not claim Certified |
| **Store Listing Published** | **NOT PUBLISHED** | Prior `1.2.1`, `1.2.2`, and `2.0.0` MSIX files remain preserved locally |
