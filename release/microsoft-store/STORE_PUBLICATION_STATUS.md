# AtelierOS — Microsoft Store Publication Status (`v1.2.1` / `1.2.1.0`)

**Updated:** `2026-12-08`  
**Owner Reservation Active:** Yes (`Store ID: 9MSPJGC54T24`)

---

## 1. Reserved Partner Center Identity (Applied in Manifests)

| Partner Center Field | Exact Verified Value |
|---|---|
| **Product Name** | `AtelierOS` |
| **Store ID / Product ID** | `9MSPJGC54T24` |
| **Partner Center Overview** | https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview |
| **Public Microsoft Store URL** | https://apps.microsoft.com/detail/9MSPJGC54T24 *(pending Store certification & publish)* |
| **Store Protocol Link** | `ms-windows-store://pdp/?productid=9MSPJGC54T24` |
| **Package / Identity Name** | `Loisekk.AtelierOS` |
| **Package / Identity Publisher** | `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` |
| **Publisher Display Name** | `Loisekk` |
| **Package Family Name (PFN)** | `Loisekk.AtelierOS_25h00r23592d4` |
| **Package SID** | `S-1-15-2-3857650028-3705693336-3486866441-3758509859-2313994526-2889984690-1995519559` |
| **MSA App Id** | `b8708818-a98f-4b2a-be08-446f97211296` |

---

## 2. Publication Checklist & Live Status

| Component | Status | Evidence / Action |
|---|---|---|
| **GitHub `v1.2.1` Desktop Release** | **LIVE (`HTTP 200`)** | https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (`6` Minisign-verified assets, CI `48027891520` `success`, `v1.2.0` & `v1.1.0` preserved) |
| **MSIX `1.2.1.0` Package Build** | **READY (`makeappx` Verified)** | `release/microsoft-store/AtelierOS_1.2.1_x64.msix` (`9,378,964` bytes, SHA-256 `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4`, gitignored locally) |
| **Store Policy `10.2.1` Channel Gate** | **VERIFIED LIVE** | `--features microsoft-store` omits `tauri_plugin_updater` (`Managed by Store`, `hasCheckForUpdatesBtn = false`) |
| **Public Privacy Policy (GitHub Pages)** | **LIVE (`HTTP 200`)** | https://loisekk.github.io/AtelierOS/privacy.html (workflow `48012093235` `success`; repo source in `PRIVACY.md` & `PRIVACY_POLICY.md`) |
| **Store Screenshots (`5` x `1920x1080`) & `300x300` Logo** | **READY & INSPECTED** | `release/microsoft-store/screenshots/01..05` (`04_settings_graphics_updater.png` refreshed from `v1.2.1` Store build, `654,077` bytes) + `Assets/StoreListingLogo300x300.png` (`58,169` bytes) |
| **Listing Copy & Certification Notes** | **READY** | `release/microsoft-store/LISTING_COPY.md` & `STORE_SUBMISSION_GUIDE.md` updated with exact Partner Center values |
| **Local WACK Pre-Check (`appcert.exe`)** | **ELEVATION REQUIRED** | `appcert.exe` requires Administrator UAC elevation; exact Admin PowerShell commands documented in `WACK_REPORT.md` |
| **Partner Center Portal Upload & Submit** | **AWAITING BROWSER DEBUGGER + OWNER AUTH** | `browser` subagent hit missing Chrome `DevToolsActivePort`. Enable `chrome://inspect/#remote-debugging`, sign into Partner Center, and reply so submission prep can resume cleanly |
