# AtelierOS v1.2.0 — Microsoft Store Readiness & Compliance Report

**Package Directory:** `release/microsoft-store/`  
**Package Format:** Windows Desktop Bridge **MSIX** (`x64`, `Windows.FullTrustApplication`)  
**Prepared Artifact:** `release/microsoft-store/AtelierOS_1.2.0_x64.msix` (`9,379,030` bytes / `8.94 MiB`, SHA-256 `038F5E71A2FE6FBB50FD13129F1274C1DE7C6637BF61E16A25AD1EF191BCB5A9`, gitignored locally)  
**Target Account Action:** Prepared for manual Microsoft Partner Center onboarding & submission by project owner (no Partner Center account or submission performed automatically).

---

## 1. Technical Store Architecture Implemented & Verified

1. **Microsoft Store Policy `10.2.1` (No Third-Party Binary Self-Updater):**
   - Store binary compiled with `--features microsoft-store` (`Cargo.toml`), `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store`, and `client/atelier-planner/src-tauri/tauri.microsoftstore.conf.json` (`createUpdaterArtifacts: false`).
   - Rust (`src-tauri/src/lib.rs`) omits `tauri_plugin_updater` at compile time and also probes Win32 `GetCurrentPackageFullName` at runtime so MSIX container launches always report `distributionChannel: "microsoft-store"`.
   - Frontend (`updaterService.ts`, `App.tsx`) suppresses automatic update polling, returns `{ kind: 'unavailable' }`, hides update prompts, and shows `"Updates are managed automatically by Microsoft Store"` with disabled `"Managed by Store"` button in Settings — **verified live** in isolated Store runtime QA (`store_qa`).
2. **Code Signing Economics (Why MSIX):**
   - Per official Microsoft Learn documentation, Store **MSIX** uploads **do not require a commercial CA Authenticode certificate**: Microsoft Store re-signs passed `.msix` packages free of charge using Microsoft's Store root certificate and delivers Store-managed automatic updates.
   - By contrast, direct Win32 `.exe`/`.msi` Store listings still reject self-signed builds and require CA-issued Authenticode signing plus WebView2 `offlineInstaller` and silent switches (`/S` or `/quiet`).
3. **WebView2 Compatibility:**
   - The `.msix` package relies on Windows 11 / modern Windows 10 **Evergreen WebView2 Runtime** (`10.0.19041.0+` MinVersion, `10.0.26100.0` MaxVersionTested), keeping `.msix` size compact (`8.94 MiB` vs `+100–250 MB` Fixed Version runtime). Ensure Partner Center submission notes state WebView2 Evergreen requirement cleanly if Windows 10 2004 clean-image testing flags WebView2 absence (or bundle Tauri `offlineInstaller` via Win32 Store MSI/EXE only if switching formats later with an Authenticode cert).
4. **Manifest Structure & Windows SDK Validation:**
   - `release/microsoft-store/AppxManifest.xml` verified cleanly via `makeappx.exe pack` and `makeappx.exe unpack` (`0` warnings/errors). Scopes `<uap:DefaultTile>` to `Square71x71Logo.png` alongside `Square44x44Logo.png`, `Square150x150Logo.png`, and `StoreLogo.png` (avoids SDK validation error `0x80080204` requiring `Wide310x150Logo` when `Square310x310Logo` is declared).
5. **Restricted Capability (`rescap:runFullTrust`):**
   - Required by Tauri WebView2 Desktop Bridge executables for local SQLite storage (`atelieros.db`) and optional loopback WebSocket gateway (`127.0.0.1:8000` / `localhost:8000`). Requires concise Store certification justification explaining offline local storage (included in `LISTING_COPY.md`).

---

## 2. Prepared Store Assets (`release/microsoft-store/`)

| Deliverable | Status | Path / Details |
|---|---|---|
| **MSIX Package Archive** | **Built & Unpack-Tested (`makeappx.exe`)** | `release/microsoft-store/AtelierOS_1.2.0_x64.msix` (`8.94 MiB`; uses placeholder `Identity` until rebuilt with Partner Center IDs) |
| **Manifest Template** | **Ready (Placeholders Marked)** | `release/microsoft-store/AppxManifest.xml` (`Name="OpenMLFlow.AtelierOS"`, `Publisher="CN=00000000-0000-0000-0000-000000000000"`, `Version="1.2.0.0"`, `ProcessorArchitecture="x64"`) |
| **Package & Store Logos (`12` PNGs)** | **Ready** | `Assets/StoreLogo.png` (`50x50`), `Square44x44Logo.png`, `Square71x71Logo.png`, `Square150x150Logo.png`, scaled tile PNGs, plus generated **`StoreListingLogo300x300.png` (`300x300` PNG)** for Partner Center PDP |
| **Desktop Screenshots (`5` PNGs, `1920x1080`)** | **Captured & Visually Inspected** | `screenshots/01_3d_headquarters_overview.png`, `02_2d_pixel_office_topview.png`, `03_customize_floorplan_mode.png`, `04_settings_graphics_updater.png`, `05_ceo_first_person_view.png` |
| **Listing Copy & Guide** | **Ready** | `LISTING_COPY.md` (short/full descriptions, features, 1.2.0 release notes, system requirements, draft privacy policy text, IARC notes) & `STORE_SUBMISSION_GUIDE.md` |

---

## 3. Remaining Prerequisites Before Submitting to Partner Center

1. **Developer Account Registration:** Register an **Individual** (free onboarding) or **Company** account in Microsoft Partner Center (**account type cannot be switched later**) and complete identity verification.
2. **Reserve App Name & Replace Placeholders:** Reserve **`AtelierOS`**, copy exact `Package/Identity/@Name`, `Publisher="CN=..."`, and `PublisherDisplayName` into `AppxManifest.xml`, rebuild `.msix` using the PowerShell block in `STORE_SUBMISSION_GUIDE.md`, and keep **unsigned by external CAs** for upload.
3. **Host Public Privacy Policy URL:** Publish a public HTTPS `PRIVACY.md` (draft wording in `LISTING_COPY.md`) and paste its URL into Partner Center.
4. **Run Elevated Windows App Certification Kit (`appcert.exe`):** Local WACK check failed to start cleanly without UAC elevation (`The requested operation requires elevation`). Once real Partner Center IDs are filled in, test-sign with a temporary dev cert trusted in `LocalMachine\TrustedPeople` and run WACK from an **Administrator** shell before uploading the clean unsigned `.msix` to Partner Center.
