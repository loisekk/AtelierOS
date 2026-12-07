# AtelierOS — Microsoft Store Product Listing Copy (`v1.2.0`)

Use the exact validated text below when filling out **Store listings** in **Microsoft Partner Center** for `AtelierOS`. Fields that require personal account setup (`Privacy Policy URL`, `Publisher` GUID) are explicitly marked **ACTION REQUIRED** rather than fabricated.

---

## Listing Identity & Metadata

| Field | Value / Requirement |
|---|---|
| **Product Name** | `AtelierOS` |
| **Package / Identity Name** | **ACTION REQUIRED:** Copy exact `Package/Identity/@Name` generated when reserving `AtelierOS` in Partner Center -> Product Management -> Product Identity (placeholder in manifest: `OpenMLFlow.AtelierOS`). |
| **Package / Identity Publisher** | **ACTION REQUIRED:** Copy exact `CN=...` publisher ID from Partner Center Product Identity (placeholder: `CN=00000000-0000-0000-0000-000000000000`). |
| **Publisher Display Name** | **ACTION REQUIRED:** Must match your verified Partner Center developer account display name verbatim (placeholder: `OpenML Flow Contributors`). |
| **Version (`AppxManifest.xml`)** | `1.2.0.0` (`Major.Minor.Build.Revision`) |
| **Architecture** | `x64` (`Windows.Desktop`, MinVersion `10.0.19041.0` / Windows 10 2004+, MaxVersionTested `10.0.26100.0` / Windows 11 24H2) |
| **Primary Category** | **Developer tools** |
| **Secondary Category** | **Productivity** |
| **Pricing & Availability** | Free (`0.00`) |
| **Privacy Policy URL** | **ACTION REQUIRED (External):** Partner Center requires a live public HTTPS privacy statement URL before public Store release. Draft wording ready below; host as `https://github.com/loisekk/AtelierOS/blob/main/PRIVACY.md` (or on project docs site) prior to final certification submission. |
| **Support Contact / URL** | **Public Issue Tracker Ready:** `https://github.com/loisekk/AtelierOS/issues` *(also supply your personal/project support email if Partner Center requires a direct support email field)* |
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

## Release Notes — What's New in `v1.2.0`

- Explicit Auto vs. Manual graphics presets and VSync-aligned target FPS pacing (60 / 30 / Native FPS).
- Win32 minimize detection pauses 3D and 2D rendering completely while minimized.
- Reduced 2D/3D GPU memory usage with lazy Bloom allocation, async sun-shadow shader prewarming, and preserveDrawingBuffer optimization.
- Restored independent UI panel scrolling while keeping smooth 3D/2D canvas zoom, pinch controls, and keyboard shortcuts.
- Eliminated passive wheel listener errors, eviction context-lost warnings, and checkerboard 2D transition flashes.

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
3. **Draft Privacy Statement Text (Publish to Public URL Before Submission):**
   > *AtelierOS Desktop stores user workspaces, settings, and crash-recovery backups locally in SQLite on your device. AtelierOS collects no behavioral analytics, crash telemetry, or advertising identifiers. In the Microsoft Store edition, external GitHub update checks are disabled; optional user-initiated connections to a local AI Gateway operate solely over loopback (`127.0.0.1:8000` / `localhost:8000`).*
4. **Age Rating (IARC):** Complete the Partner Center IARC questionnaire cleanly (utility/productivity software; no violence, gambling, unmoderated public UGC, or location/telemetry harvesting; typically rates **Everyone / 3+**).
