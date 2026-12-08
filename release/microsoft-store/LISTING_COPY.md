# AtelierOS — Microsoft Store Product Listing Copy (`v1.2.1`)

Use the exact validated text below in **Microsoft Partner Center** for **AtelierOS** (`Store ID: 9MSPJGC54T24`). All Product Identity attributes match the reserved Partner Center package identity verbatim.

---

## Listing Identity & Metadata

| Field | Value / Requirement |
|---|---|
| **Product Name** | `AtelierOS` |
| **Store ID / Product ID** | `9MSPJGC54T24` (`https://apps.microsoft.com/detail/9MSPJGC54T24`) |
| **Package / Identity Name** | `Loisekk.AtelierOS` |
| **Package / Identity Publisher** | `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` |
| **Publisher Display Name** | `Loisekk` |
| **Package Family Name (PFN)** | `Loisekk.AtelierOS_25h00r23592d4` |
| **Version (`AppxManifest.xml`)** | `1.2.1.0` (`Major.Minor.Build.Revision`) |
| **Architecture** | `x64` (`Windows.Desktop`, MinVersion `10.0.19041.0` / Windows 10 2004+, MaxVersionTested `10.0.26100.0` / Windows 11 24H2) |
| **Primary Category** | **Developer tools** |
| **Secondary Category** | **Productivity** |
| **Pricing & Availability** | Free (`0.00`) — All Markets |
| **Privacy Policy URL** | `https://loisekk.github.io/AtelierOS/privacy.html` (source in repo: `PRIVACY.md` and `release/microsoft-store/PRIVACY_POLICY.md`) |
| **Support Contact / URL** | `https://github.com/loisekk/AtelierOS/issues` |
| **Repository URL** | `https://github.com/loisekk/AtelierOS` |
| **License & Attributions** | MIT License ([`LICENSE`](https://github.com/loisekk/AtelierOS/blob/main/LICENSE)) + mandatory bundled asset notices ([`THIRD_PARTY_NOTICES.md`](https://github.com/loisekk/AtelierOS/blob/main/THIRD_PARTY_NOTICES.md)) |

---

## Short Description (`<= 250` characters)

Spatial AI Company OS desktop workspace uniting an interactive 3D Three.js headquarters and a 2D Phaser pixel-art office with persistent offline SQLite storage and adaptive hardware scaling across integrated and dedicated GPUs.

---

## Full Store Description

AtelierOS Desktop brings spatial workspace layout, real-time agent floor simulation, and interactive command views into a standalone Windows desktop application.

Key Features:
- Starter Workspace v1 Ready Offline: Launches directly into a pre-configured 291-object headquarters workspace stored locally in SQLite (atelieros.db) with atomic crash-recovery snapshots.
- Dual 3D and 2D Views: Seamlessly switch between an interactive Three.js 3D headquarters (Overview, CEO First-Person, Command, Knowledge, Top View) and a crisp 2D Phaser pixel-art architectural floorplan.
- Floorplan Customization & Room Navigation: Drag, rotate, place, or remove furniture and agents across 10 specialized office zones with undo support and instant camera focus.
- Universal Laptop Compatibility: Profiles your graphics hardware automatically across Auto (Eco / Balanced / High) and Manual presets with configurable frame pacing (60, 30, or Native FPS) and zero-GPU minimize pause.
- Local-First Architecture: Works standalone offline out of the box, with optional loopback AI Gateway integration (127.0.0.1:8000 / localhost:8000). Microsoft Store updates are delivered automatically by the Store without bundled third-party self-updaters.

---

## Release Notes — What's New in `v1.2.1`

- Enforced smooth orthographic zoom limits in 3D Top Dollhouse View for wheel, HUD, and keyboard zoom controls.
- Fixed keyboard input isolation so typing inside Settings or Agent inputs never triggers canvas zoom, delete, or undo shortcuts.
- Includes all v1.2.0 performance improvements: Auto/Manual graphics presets, 60/30/Native FPS pacing, Win32 minimize zero-GPU pause, lazy Bloom allocation, and independent UI panel scrolling alongside 2D/3D canvas zoom.

---

## Search Terms (up to 7)

`spatial workspace`, `ai agents`, `office planner`, `3d floorplan`, `pixel art office`, `developer tools`, `sqlite workspace`

---

## Screenshot Captions (`1920x1080` Desktop Screenshots)

1. `01_3d_headquarters_overview.png` — Interactive 3D headquarters overview with zone navigation and hardware-scaled lighting.
2. `02_2d_pixel_office_topview.png` — Synchronized 2D Phaser pixel-art architectural floorplan with zoom and room focus controls.
3. `03_customize_floorplan_mode.png` — Live spatial edit mode with furniture placement, rotation, and property inspection.
4. `04_settings_graphics_updater.png` — Graphics quality presets (Auto / Eco / Balanced / High / Ultra), FPS pacing, and Store channel status.
5. `05_ceo_first_person_view.png` — First-person CEO walkthrough perspective across the 291-object Starter Workspace.

---

## System Requirements (Hardware & Software)

| Tier | Operating System | Architecture | CPU / Memory | Graphics | WebView2 Runtime |
|---|---|---|---|---|---|
| **Minimum** | Windows 10 version 2004 (`10.0.19041.0`) or newer | `x64` | 64-bit x64 dual-core CPU, `4 GB` RAM | DirectX 11 / WebGL2 integrated GPU (`Auto Eco`) | Microsoft Edge WebView2 Evergreen Runtime (pre-installed on Windows 11 & modern Windows 10) |
| **Recommended** | Windows 11 (`x64`) | `x64` | Quad-core CPU, `8+ GB` RAM | Intel Iris Xe, AMD Radeon APU, or NVIDIA GeForce GTX/RTX (`Balanced` / `High` / `Ultra`) | Evergreen WebView2 Runtime |

---

## Capabilities, Privacy & Certification Notes

1. **Restricted Capability (`rescap:runFullTrust`):** Required because AtelierOS is a Win32 Tauri 2 / WebView2 Desktop Bridge executable writing persistent local SQLite databases (`atelieros.db`), creating hot database backups, and optionally connecting to a local developer WebSocket engine on `127.0.0.1:8000` / `localhost:8000`. Prepare to mention this single sentence in Partner Center submission notes if prompted for capability justification.
2. **Microsoft Store Policy `10.2.1` Compliance:** Built with `--features microsoft-store` and runtime `GetCurrentPackageFullName` MSIX detection (`distributionChannel = "microsoft-store"`), completely omitting `tauri_plugin_updater` and suppressing GitHub binary self-update downloads so Microsoft Store handles all updates.
3. **Hosted Privacy Policy URL (`https://loisekk.github.io/AtelierOS/privacy.html`):**
   > *AtelierOS Desktop stores user workspaces, settings, and crash-recovery backups locally in SQLite on your device. AtelierOS collects no behavioral analytics, crash telemetry, or advertising identifiers. In the Microsoft Store edition, external GitHub update checks are disabled; optional user-initiated connections to a local AI Gateway operate solely over loopback (`127.0.0.1:8000` / `localhost:8000`).*
4. **Certification Testing Notes:**
   > *No login, account credentials, or remote server setup are required to review AtelierOS. Upon launch, the application opens offline directly into Starter Workspace v1 (pre-seeded local SQLite workspace). Interactive zoom works via mouse wheel, trackpad pinch, bottom toolbar zoom buttons (+ / - / Home), and keyboard shortcuts (+ / = / - / R / 0) in both 3D Overview / Top Dollhouse and 2D Phaser modes.*
5. **Age Rating (IARC):** Utility/productivity spatial editor (`Developer tools` / `Productivity`); no violence, gambling, unmoderated public UGC, or personal data harvesting (`Everyone / 3+`).
