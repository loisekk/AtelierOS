<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&height=240&color=0:F1E7D8,100:B96D3D&text=ATELIER%20OS&fontSize=72&fontColor=3B2A1E&fontAlignY=38&desc=Spatial%203D%20%2B%202D%20Workspace%20for%20Autonomous%20AI%20Teams&descSize=18&descAlignY=60&animation=fadeIn" alt="AtelierOS banner" width="100%" />

<br/>

![Version](https://img.shields.io/badge/Version-v1.1.0-D4622B?style=for-the-badge)
![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078D4?style=for-the-badge&logo=windows&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri_2-Rust-FFC131?style=for-the-badge&logo=tauri&logoColor=141110)
![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white)
![Phaser](https://img.shields.io/badge/Phaser_3-2D_Pixel_HQ-7C3AED?style=for-the-badge)
![SQLite](https://img.shields.io/badge/SQLite-Local_Persistence-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-2E7D32?style=for-the-badge)

<br/>

**[Download](#-windows-installation) · [Features](#-desktop-features) · [Screenshots](#-see-it-in-action) · [Architecture](#-windows-desktop-architecture) · [Persistence & Security](#-local-data--security) · [Developer Setup](#-developer-setup--source-build) · [Roadmap](#-roadmap)**

</div>

<br/>

## 🏛️ What Is AtelierOS?

**AtelierOS** (`v1.1.0`, `com.atelieros.desktop`) is a local-first **Windows desktop workspace** that turns multi-agent company operations into an inspectable **3D Three.js architectural headquarters** and **2D Phaser 3 pixel-art office**.

End users launch AtelierOS like any standard Windows application—complete with the bundled **Starter Workspace v1** (`291` placed objects across `10` rooms, `139` seats, `$116,610` layout catalog value), offline bundled typography/icons, persistent AppData SQLite storage, and zero requirement to install Node.js, Bun, Python, Rust, Docker, or run a `localhost` server.

<br/>

## 🔄 Latest Versions by Distribution Channel

| Distribution | Latest version | Package | Status | Link |
|---|---|---|---|---|
| **GitHub** | `v1.2.1` | Windows EXE / MSI | Published | [GitHub `v1.2.1` Release](https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1) |
| **Microsoft Store** | `v1.2.2` (`1.2.2.0`) | Windows MSIX (`9MSPJGC54T24`) | Pending certification | [Microsoft Store Listing](https://apps.microsoft.com/detail/9MSPJGC54T24) |

- The GitHub and Microsoft Store distribution channels are packaged independently and can carry separate release versions.
- **Microsoft Store `v1.2.2`** (currently pending certification) is a Store-specific MSIX hotfix addressing hybrid-GPU WebView2 adapter selection on Windows laptops.
- **GitHub `v1.2.1`** remains the latest GitHub EXE/MSI release; **GitHub `v1.2.2` has not been released**.

<br/>

## 📦 Windows Installation

### Option 1 — Download Official Windows Installer *(Recommended)*

1. Visit **[GitHub Releases (`v1.1.0`)](https://github.com/loisekk/AtelierOS/releases/tag/v1.1.0)**.
2. Download **`AtelierOS_1.1.0_x64-setup.exe`** (`10.96 MiB`, per-user NSIS setup — no Admin privileges required) or **`AtelierOS_1.1.0_x64_en-US.msi`** (`12.69 MiB`, Windows Installer package).
3. *(Recommended)* Verify the SHA-256 digest before running:
   ```powershell
   (Get-FileHash .\AtelierOS_1.1.0_x64-setup.exe -Algorithm SHA256).Hash
   # Expected: 88693BAA43EA65E0045F4CB269D05253362B0CFE2E96D9FDF4A83DA80E0F7224
   ```
4. Double-click the installer, then open **AtelierOS** from your Desktop or Start Menu shortcut.

### Option 2 — Secure PowerShell Install Command

Downloads the official GitHub Release NSIS installer over HTTPS (TLS 1.2+), verifies its SHA-256 checksum against `SHA256SUMS.txt` before execution, handles clean upgrades, and installs per-user:

```powershell
irm https://raw.githubusercontent.com/loisekk/AtelierOS/main/scripts/install-windows.ps1 | iex
```

> Inspect [`scripts/install-windows.ps1`](scripts/install-windows.ps1) directly before piping. You can also pass `-VerifyOnly` to download and verify the SHA-256 hash without installing, or check [WinGet packaging status](packaging/winget/README.md) (`loisekk.AtelierOS` manifests are validated locally and prepared for submission to `microsoft/winget-pkgs`).

### System Requirements

| Requirement | Minimum Specification |
|---|---|
| **Operating System** | Windows 10 (Build 19041+) or Windows 11, **64-bit (x64)** |
| **Runtime** | Microsoft Edge **WebView2 Runtime** (automatically bootstrapped by installer if missing) |
| **Graphics** | Direct3D 11 / WebGL-capable GPU (integrated or discrete) |
| **Memory & Disk** | `4 GB` RAM (`8 GB+` recommended) · `~150 MB` free disk space |
| **Network** | **Offline-ready** after install (optional local Python developer gateway disabled by default) |

<br/>

## 🎬 See It In Action

<div align="center">

### 🧭 2D Pixel Headquarters
<img src="assets/2d-AtelierOS.png" alt="AtelierOS 2D Pixel Office View" width="92%" />
<br/><sub>Top-down Phaser 3 office across 10 rooms, 18 doors, interactive desks, animated agents, roaming pets, and fullscreen lock (`F`).</sub>

<br/><br/>

### 🏢 3D Cinematic Headquarters
<img src="assets/3d-AtelierOS.png" alt="AtelierOS 3D Architectural View" width="92%" />
<br/><sub>Interactive Meshopt GLB 3D headquarters with PBR lighting, dynamic day/night time simulation, CEO First-Person Mode, and customizable layout placement.</sub>

</div>

<br/>

## ✨ Desktop Features

- **Dual Synchronized 3D + 2D Views:** Seamlessly toggle between the **Three.js 3D architectural HQ** (including **CEO First-Person View** walk-through & interactive doors) and the **Phaser 3 2D pixel-art headquarters** without resetting workspace state.
- **Bundled Starter Workspace v1:** Clean installations open directly into a curated 10-room office (`284` furniture & environmental props + `7` staff/CEO role anchors, `139` seats) ready for inspection, hiring, customization, and PDF export.
- **Persistent Customization & Floorplan Tools:** Customize layout placement (`Customize Mode`), rotate/drag furniture (`Q`/`E`, `R`), re-anchor the **CEO Brain Core** palette, scrub simulation time of day, monitor department metrics, and export PDF inventory reports (`jsPDF`).
- **Crash & Context Recovery:** Includes a React error boundary, WebGL context-loss pause/restore overlay with 2D fallback, single-instance window focus protection, and automatic corrupt SQLite recovery.

<br/>

## 🧱 Windows Desktop Architecture & Stack

AtelierOS v1.1 ships compiled production assets directly inside a native **Tauri 2 + Rust** binary over Tauri's internal protocol—no external HTTP localhost server is spawned at runtime for end users, and adaptive 4-tier graphics scaling (`Eco` / `Balanced` / `High` / `Ultra`) automatically adapts to integrated or dedicated GPUs.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#F1E7D8','primaryTextColor':'#3B2A1E','primaryBorderColor':'#B96D3D','lineColor':'#B96D3D'}}}%%
flowchart LR
    UI["React 19 + TypeScript UI"] <--> ENG3D["Three.js 3D Engine (Meshopt GLB)"]
    UI <--> ENG2D["Phaser 3 2D Engine (Pixel HQ)"]
    UI <-->|"Tauri IPC (Least-Privilege Capabilities)"| RUST["Rust Core (Single Instance · Nav Guard)"]
    RUST <--> DB[("AppData SQLite\natelieros.db + backups")]
    UI -.->|"Optional Dev Opt-In Only"| PY["python_engine\n(Future Phase 13 Gateway)"]
```

| Layer | Technology | Purpose |
|---|---|---|
| **Desktop Shell** | Tauri `2.13.0` + Rust + WebView2 | Native Windows window lifecycle, single-instance guard, offline CSP, installer bundling (`NSIS` & `MSI`) |
| **UI & Styling** | React `19.3`, TypeScript `6.0`, Tailwind CSS `3.4`, bundled `Archivo`/`Manrope`/`JetBrains Mono` & `Font Awesome 7` | Full-bleed dark glass HUD with zero runtime CDN requests |
| **3D Engine** | Three.js `0.185.1` + Meshopt WASM + PBR + PostFX | Interior GLB model, doorway carving, dynamic day/night shaders, Canvas wall monitors & CEO FPP |
| **2D Engine** | Phaser `3.90.0` | Pixel-art architectural rendering, sprite animations, lighting & camera presets |
| **Persistence** | `tauri-plugin-sql` (SQLite) + synchronous boot cache | AppData SQLite database with migrations & pre-reset snapshots |

<br/>

## 💾 Local Data & Persistence

- **Storage Location:** `%APPDATA%\com.atelieros.desktop\atelieros.db` (plus rolling `.db` safety snapshots under `%APPDATA%\com.atelieros.desktop\backups\`).
- **Installed Binaries:** Per-user NSIS installs into `%LOCALAPPDATA%\AtelierOS\` (`atelier-os.exe`) with Desktop & Start Menu shortcuts.
- **Upgrade & Uninstall Safety:** Upgrading preserves your customized workspace database; Starter Workspace v1 never overwrites an already-initialized workspace. Uninstalling removes binaries and shortcuts while keeping `%APPDATA%\com.atelieros.desktop\atelieros.db` intact.

<br/>

## 🛡️ Security & Privacy

- **100% Offline Standalone Runtime:** All fonts, icons, 2D sprites, and 3D Meshopt GLB assets ship inside the binary (`0` external requests on launch).
- **Locked-Down WebView2 Boundary:** Enforces strict CSP (`default-src 'self'`), blocks navigation outside internal `tauri://` / `tauri.localhost` schemes via native Rust `on_navigation`, disables release DevTools and prototype globals, and restricts IPC to scoped SQLite + window commands.
- **Zero Telemetry & Zero Bundled Credentials:** AtelierOS collects no analytics/telemetry and requires no API keys. An optional loopback `ws://127.0.0.1:8000/ws/cognitive` toggle in Settings stays **disabled by default** in desktop releases and accepts only `wss://` or loopback `ws://` URLs.

<br/>

## 📜 Third-Party Attribution

Source code in this repository is licensed under the **MIT License** ([`LICENSE`](LICENSE)). Third-party runtime libraries, offline fonts, and visual art packs—including mandatory **LimeZu** attribution ([https://limezu.itch.io/moderninteriors](https://limezu.itch.io/moderninteriors)) and **The Higalina Vault** non-AI-training terms—are preserved in:

- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)
- [`docs/release/ASSET_LICENSE_AUDIT.md`](docs/release/ASSET_LICENSE_AUDIT.md)
- [`research/atelieros-2d/asset-license-report.md`](research/atelieros-2d/asset-license-report.md)

<br/>

## 🛠️ Developer Setup & Source Build

*(Required only for contributors developing AtelierOS or building Windows installers from source—end users should follow [Windows Installation](#-windows-installation).)*

### Prerequisites

- **Bun** `1.x` (or Node `20+` for web frontend dev)
- **Rust** (`stable-x86_64-pc-windows-msvc`) & Visual Studio 2022 C++ Build Tools (for Tauri desktop compilation)
- **Python** `3.10+` *(for `scripts/validate-2d-layout.py` and optional `python_engine/`)*

### Commands

```bash
cd client/atelier-planner
bun install

# Web frontend dev server (browser mode)
bun run dev

# Verification checks
bun run typecheck
bun run lint
bun run test:starter
bun run test:voice
bun run build

# Build native Windows Desktop app + NSIS (.exe) & MSI (.msi) installers
bun run tauri build
```

From the repository root:

```powershell
python scripts/validate-2d-layout.py
cd client/atelier-planner/src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

<details>
<summary><b>Optional Developer Cognitive Backend (`python_engine/`) — Not Required for Desktop v1.1</b></summary>

`python_engine/` provides an experimental **FastAPI + LangGraph + LiteLLM + Docker Alpine** orchestration server (`ws://127.0.0.1:8000/ws/cognitive`) backed by `docker-compose.yml` (`Redis`, `Qdrant`, `Neo4j`). It is **excluded from the v1.1 Windows installer** and remains disabled unless explicitly toggled inside Settings -> Desktop Storage & Runtime -> Optional Developer Gateway.

```bash
docker compose up -d
cd python_engine
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

</details>

<br/>

## 🗺️ Roadmap

- [x] **v1.0.0 Windows Desktop Release:** Tauri 2 + Rust shell, AppData SQLite persistence & corrupt recovery, bundled Starter Workspace v1 (`291` objects), NSIS & MSI installers, CI/release workflows, offline CSP/security hardening, verified SHA-256 PowerShell install & WinGet manifests
- [x] **v1.1.0 Universal Hardware & Performance Release:** Adaptive 4-tier GPU engine (`Eco`/`Balanced`/`High`/`Ultra` + `AdaptiveQualityController`), `37.4–43.0` WebGL FPS on Intel UHD (`0.00` idle), decoupled `SimulationClock`, offline prebaked GLB/PBR assets, 2D eviction lifecycle, typed `rusqlite` SQLite commands, and Minisign-signed NSIS/MSI bundles (`10.96 MiB`)
- [ ] **WinGet & Code Signing:** Merge validated `loisekk.AtelierOS` manifest into `microsoft/winget-pkgs` (`winget install AtelierOS`) and add EV/OV Authenticode signing for SmartScreen reputation
- [ ] **Phase 13 · Real Agent CLI & Gateway Integration:** Wire live coding CLI runners (`opencode`, `claude`), workspace MCP tools, and multi-provider routing into desktop Settings
- [ ] **Phase 14 · Navmesh & Cross-Platform Releases:** Crowd pathfinding upgrades plus signed `macOS` (`.dmg`) & `Linux` (`.AppImage`/`.deb`) desktop builds
