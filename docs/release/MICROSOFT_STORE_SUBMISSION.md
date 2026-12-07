# AtelierOS — Microsoft Store Submission & Packaging Guide (`v1.2.0`)

**Target Format:** Windows Desktop Bridge **MSIX** (`x64`, `Windows.FullTrustApplication`)  
**Minimum OS:** Windows 10 version 2004 (`10.0.19041.0`) / Windows 11 (`x64`)  
**Channel Isolation:** `--features microsoft-store` + `client/atelier-planner/src-tauri/tauri.microsoftstore.conf.json`

---

## 1. Account & Format Decisions Before Creating Partner Center Listing

1. **Partner Center Account Type (`Individual` vs. `Company`):**
   - Microsoft Partner Center offers **free Individual developer onboarding** (no initial registration fee; government/identity verification still required) alongside Company accounts.
   - **Critical Warning:** Account type (`Individual` vs. `Company`) **cannot be converted later** after registration. Choose `Individual` if publishing personally or `Company` if publishing under a registered legal entity whose name should appear as the Store publisher.
2. **MSIX vs. Win32 `.exe`/`.msi` Submission:**
   - **Use MSIX (`packaging/msix/AppxManifest.xml`):** Requires **zero third-party Authenticode certificate**. Upload the packed `.msix`; after Store certification, **Microsoft re-signs the package free of charge** and handles automatic installation/updates.
   - Do **not** submit the GitHub NSIS/MSI installer directly as a Store Win32 EXE/MSI unless an independent commercial CA Authenticode certificate signs it and `webviewInstallMode` is switched to `offlineInstaller`.

---

## 2. How Store vs. GitHub Channels Are Enforced in Code

Store packages must never download executable installers from GitHub Releases inside the app (Store Policy `10.2.1`):

- **Rust Compile + Runtime Gate (`src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`):**
  - Feature flag `microsoft-store` compiles out `tauri_plugin_updater` registration completely.
  - Runtime Win32 `GetCurrentPackageFullName` probe detects MSIX package identity (`ERROR_INSUFFICIENT_BUFFER` / `0`) even if launched without compile-time UI env variables, returning `distribution_channel: "microsoft-store"` from `get_desktop_runtime_info`.
- **Frontend UI & Scheduler Gate (`updaterService.ts`, `App.tsx`):**
  - `isStoreManagedChannel()` checks both `VITE_ATELIER_DISTRIBUTION_CHANNEL === 'microsoft-store'` and `runtimeInfo.distributionChannel === 'microsoft-store'`.
  - When active, startup/6-hour `checkForDesktopUpdate()` polling is suppressed, `checkForDesktopUpdate()` returns `{ kind: 'unavailable' }`, and Settings displays `"Updates are managed automatically by Microsoft Store"` with a disabled `Managed by Store` button.
- **Bundler Overlay (`tauri.microsoftstore.conf.json`):**
  - Disables Minisign updater artifact creation (`createUpdaterArtifacts: false`) and configures WebView2 `offlineInstaller` mode.

---

## 3. Product Identity Setup & Build Sequence

1. **Reserve Name & Copy Identity in Partner Center:**
   - Reserve **`AtelierOS`** under Apps and games.
   - Open **Product management -> Product Identity** and copy exact values into [AppxManifest.xml](../../packaging/msix/AppxManifest.xml):
     - `Package/Identity/@Name` (e.g., `12345YourPublisher.AtelierOS`)
     - `Package/Identity/@Publisher` (`CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX` — must match Partner Center verbatim; keep `"CN=00000000-..."` placeholder only for offline prototype packing checks)
     - `Properties/DisplayName` (`AtelierOS`) and `Properties/PublisherDisplayName` (must match your verified Partner Center account display name)
     - `Version="1.2.0.0"` (`Major.Minor.Build.Revision` 4-part Store version matching `1.2.0`)
2. **Build Store Binary & Pack `.msix`:** Follow the exact staging and `makeappx.exe` commands in [packaging/msix/README.md](../../packaging/msix/README.md).
3. **Run Local Windows App Certification Kit (`appcert.exe`):**
   - Windows App Cert Kit requires an installed/signed test MSIX (sign locally only with an ephemeral self-signed dev cert whose `Subject` matches `Identity/@Publisher`, install cert into `LocalMachine\TrustedPeople`, never commit the test `.pfx` to git).
   - Verify launch, SQLite first-run creation under `%APPDATA%` / MSIX virtualized AppData, `3D <-> 2D` switching, resize stability, and clean exit pass WACK.
4. **Upload Unsigned `.msix` to Partner Center:** Upload the clean `makeappx.exe` output (not test-signed) to your Store submission.

---

## 4. Store Listing & Certification Copy Reference

| Field | Ready-to-Paste Value |
|---|---|
| **App Name** | `AtelierOS` |
| **Category** | **Developer tools** (Primary) / **Productivity** (Secondary) |
| **Short Summary (`<= 250` chars)** | Local-first Spatial AI Company OS workspace uniting an interactive 3D Three.js headquarters and a 2D Phaser pixel-art office with persistent offline SQLite storage and adaptive hardware scaling across integrated and dedicated GPUs. |
| **Description** | AtelierOS Desktop brings visual workspace organization, real-time agent floor simulation, and integrated local command views into one self-contained Windows application.<br><br>Key capabilities:<br>- **Starter Workspace v1 Ready Offline:** Launches directly into a 291-object, 139-seat headquarters persisted safely in SQLite (`atelieros.db`) with automatic crash-safe recovery backups.<br>- **Dual 3D & 2D Views:** Smoothly explore an interactive Three.js 3D campus (`Overview`, `CEO FPP`, `Command`, `Knowledge`, `Top View`) or switch to a crisp 2D Phaser 3 pixel-art office floorplan with instant room jumping and furniture customization.<br>- **Universal Laptop Compatibility:** Profiles graphics hardware at launch across **Auto (Eco / Balanced / High)** and **Manual** presets with configurable frame pacing (`60`, `30`, or `Native` FPS) and zero-GPU minimize pause.<br>- **Optional Local Gateway:** Operates offline out of the box; users may optionally connect a local AI Gateway (`127.0.0.1:8000` / `localhost:8000`). |
| **Release Notes (`1.2.0`)** | Interactive scrolling & 3D/2D camera zoom fixes, Win32 minimize GPU pause (`0%` minimized GPU), Auto vs Manual graphics mode with `60`/`30`/`Native` target FPS, lazy Bloom allocation and shader pre-warming, warm 2D transition veil with background preload, and persisted quality preferences. |
| **License & Attributions** | First-party source: MIT License; bundled visual asset notices & attributions preserved in [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) (LimeZu Complete Version Commercial License; The Higalina Vault Fab Standard License — No AI/ML Training). |
| **Repository / Support URL** | `https://github.com/loisekk/AtelierOS` · `https://github.com/loisekk/AtelierOS/issues` |
| **Privacy Statement Note** | AtelierOS operates locally with SQLite persistence on the user's device and collects no analytics telemetry; optional local WebSocket gateway connections stay on loopback (`127.0.0.1:8000` / `localhost:8000`) and external update endpoints are disabled in the Microsoft Store edition. *(Host a public `PRIVACY.md` / URL before publishing submission.)* |
| **Capabilities Disclosure (`runFullTrust`)** | Required for Tauri WebView2 native desktop window lifecycle, local SQLite (`atelieros.db`) database persistence/backups, and optional loopback developer gateway IPC. |
| **System Requirements** | Minimum: 64-bit Windows 10/11 (`10.0.19041.0+`), WebView2-compatible x64 CPU, 4 GB RAM, DirectX 11 / WebGL2 iGPU (`Auto Eco`). Recommended: 8+ GB RAM, Intel Iris Xe / AMD Radeon / NVIDIA GTX/RTX GPU. |
| **Age Rating (IARC)** | Generally **3+ / Everyone** (productivity/developer tool workspace with cartoon pixel/3D avatars; answer IARC questionnaire accurately reflecting no violence, gambling, user-to-user public chat, or data collection). |

### Store Visual Assets Status
- **Existing Package Tile Icons (`client/atelier-planner/src-tauri/icons/`):** `Square44x44Logo.png`, `Square71x71Logo.png`, `Square150x150Logo.png`, and `StoreLogo.png` (`50x50`) are wired cleanly in `AppxManifest.xml`; scaled tiles (`Square30x30Logo`, `Square89x89Logo`, `Square107x107Logo`, `Square142x142Logo`, `Square284x284Logo`, `Square310x310Logo`, `icon.png` `512x512`, `app-icon-source.png` `1024x1024`) also exist (`Square310x310Logo` is omitted from `DefaultTile` unless a `310x150` `Wide310x150Logo` is also supplied, per `makeappx.exe` validation `0x80080204`).
- **Remaining Partner Center Storefront Assets Needed at Upload:**
  - Desktop Storefront Screenshots (`1366x768` or `1920x1080` PNG, up to 9 captures showing 3D Headquarters, 2D Top View, Customize Mode, Settings Graphics Controls, and Command View).
  - Optional `16:9` / `2:3` Partner Center Poster Art (`720x1080` / `1920x1080`) cropped from official branding (`app-icon-source.png` + desktop capture).

---

## 5. External Blockers Preventing Immediate Store Submission

1. Microsoft Partner Center account registration & identity verification (must be completed by project owner — `Individual` vs `Company` choice).
2. App name reservation (`AtelierOS`) & populating real Partner Center `Identity Name` / `CN=...` Publisher GUID into `AppxManifest.xml`.
3. Public privacy policy URL linked in Partner Center listing & captured Storefront `1920x1080` PNG screenshots.
4. Interactive local WACK (`appcert.exe`) validation run on the clean Store-built `.msix` before Partner Center upload.
