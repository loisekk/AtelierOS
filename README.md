<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&height=220&color=0:141110,100:D4622B&text=ATELIER%20OS&fontSize=72&fontColor=F5EFEA&fontAlignY=38&desc=Local-First%20Windows%20AI-Agent%20Operating%20Environment&descSize=18&descAlignY=60&animation=fadeIn" alt="AtelierOS banner" width="100%" />

<br/>

![Release Target](https://img.shields.io/badge/Version-2.0.1-D4622B?style=for-the-badge)
![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078D4?style=for-the-badge&logo=windows&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Coming%20Soon%20(Not%20Yet%20Supported)-57534E?style=for-the-badge&logo=apple&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri_2-Rust-FFC131?style=for-the-badge&logo=tauri&logoColor=141110)
![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white)
![Phaser](https://img.shields.io/badge/Phaser_3-2D_Pixel_HQ-7C3AED?style=for-the-badge)
![License](https://img.shields.io/badge/License-Apache--2.0-2E7D32?style=for-the-badge)

<br/>

**[Install](#-installation) · [Screenshots](#-screenshots) · [Features](#-features) · [Security & Privacy](#-security--privacy) · [Architecture](#-architecture) · [Performance](#-performance) · [Upgrade Guide](#-upgrade--compatibility) · [Developer Setup](#-developer-setup) · [Contributing](CONTRIBUTING.md)**

</div>

<br/>

## What Is AtelierOS?

**AtelierOS** (`com.atelieros.desktop`) is a local-first **Windows desktop AI-agent operating environment** that pairs an interactive **3D Three.js architectural headquarters** and **2D Phaser 3 pixel-art office** with real Windows ConPTY terminals, coding-CLI discovery, capability-aware ACP sessions, persistent agents, task routing, approvals, memory, MCP tools, and an Operational Inspector.

You run AtelierOS as a native desktop app—no Python, Node.js, Bun, Rust, or Docker required to launch the Starter Workspace (`291` placed objects across `10` rooms, `139` seats) or the bundled **Python 3.12 Core Engine** (**Providers**, **MCP Servers**, **Integrations**, and **Gateway**), with JetBrains Mono default typography and local SQLite persistence (`atelieros.db`).

---

## Release Channels

| Distribution | Release Version | Package | Status |
|---|---|---|---|
| **GitHub Direct** | [`v2.0.1`](https://github.com/loisekk/AtelierOS/releases/tag/v2.0.1) | Windows x64 NSIS (`.exe`) & MSI (`.msi`) | **Primary desktop release** (`v2.0.0` & `v1.2.1` preserved) |
| **Microsoft Store** | [`9MSPJGC54T24`](https://apps.microsoft.com/detail/9MSPJGC54T24) | Windows x64 MSIX (`Loisekk.AtelierOS`, `2.0.1.0`) | `2.0.1.0` package built — pending Partner Center upload & certification (`2.0.0.0` superseded prior to upload) |
| **macOS** | — | Not yet available | **Unsupported in v2.0.1** (see [Platform Support](#-platform-support)) |

> GitHub direct installers and Microsoft Store MSIX packages are built independently with separate update channels: GitHub builds use Minisign-verified in-app updates, while Microsoft Store builds omit the GitHub updater and receive updates exclusively through Microsoft Store.

---

## Installation

### Windows — Direct GitHub Installer

1. Open **[AtelierOS v2.0.1 Releases](https://github.com/loisekk/AtelierOS/releases/tag/v2.0.1)** and download `AtelierOS_2.0.1_x64-setup.exe` (per-user NSIS, no Admin required) or `AtelierOS_2.0.1_x64_en-US.msi`.
2. Verify the SHA-256 digest against the release's `SHA256SUMS.txt` before running.
3. Or run the PowerShell helper (downloads over HTTPS, verifies `SHA256SUMS.txt`, closes any running AtelierOS cleanly, preserves `%APPDATA%\com.atelieros.desktop\atelieros.db`, and installs per-user; supports `-VerifyOnly` and `-Interactive`):

```powershell
irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.1/scripts/install-windows.ps1 | iex
```

> **Windows SmartScreen note:** Direct GitHub `.exe`/`.msi` releases are Minisign-signed for the in-app updater, but currently lack a commercial CA Authenticode certificate (`NotSigned`), so SmartScreen may show an "Unknown publisher" prompt on direct downloads. Inspect [`scripts/install-windows.ps1`](scripts/install-windows.ps1) before piping.

### Windows — Microsoft Store

Install or update through the Microsoft Store listing (`Loisekk.AtelierOS`, Product ID `9MSPJGC54T24`) once `2.0.0.0` passes Partner Center certification:

- Listing: <https://apps.microsoft.com/detail/9MSPJGC54T24>
- Protocol: `ms-windows-store://pdp/?productid=9MSPJGC54T24`

### Platform Support

- **Supported:** Windows 10 (Build 19041+) and Windows 11, **64-bit (`x64`)**.
- **macOS (Coming Soon / Unsupported in v2.0.0):** There is **no** macOS build, DMG, or `install-macos.sh` script for `v2.0.0`. AtelierOS's privileged supervisor currently depends on 9 Windows-native modules (ConPTY, Win32 Job Objects, Windows Credential Manager/DPAPI, NTFS junction checks, `SHBrowseForFolderW`, WebView2 GPU preferences, `GetCurrentPackageFullName`, Windows shell/CLI discovery, and Win32 sidecar teardown). macOS support requires native PTY, keychain, process-group, and Apple Developer ID signing/notarization work on macOS hardware.

### System Requirements

| Requirement | Minimum |
|---|---|
| **OS** | Windows 10 (19041+) or Windows 11, `x64` |
| **Runtime** | Microsoft Edge WebView2 Runtime (bootstrapped or offline-bundled by installer) |
| **Graphics** | Direct3D 11 / WebGL2 GPU (integrated Intel UHD or discrete RTX/RX) |
| **Memory / Disk** | `4 GB` RAM (`8 GB+` recommended) · `~550 MB` free disk space (includes bundled Python 3.12 Core Engine) |
| **Optional** | Installed coding CLIs (`opencode`, `claude`, `codex`, `agy`, `qwen`, etc.) & external API credentials (Python is **already bundled** for end users) |

---

## Screenshots

Real captures from the verified Windows desktop release candidate (`1920×1080`, zero mockups):

| 3D Headquarters | 2D Pixel Headquarters |
|---|---|
| ![AtelierOS 3D Headquarters](assets/3d-AtelierOS.png) | ![AtelierOS 2D Pixel Headquarters](assets/2d-AtelierOS.png) |

| Mode A — Interactive Shell (ConPTY) | Mode B — CLI TUI Launcher |
|---|---|
| ![Mode A Shell](assets/v2/04_terminal_cmd_interactive.png) | ![Mode B Launcher](assets/v2/05b_terminal_cli_tui_launcher.png) |

| Mode B — Full-Viewport OpenCode TUI | Mode B — Maximized (`Ctrl+Shift+M`) |
|---|---|
| ![OpenCode TUI Full Viewport](assets/v2/05c_terminal_opencode_tui_full.png) | ![Maximized OpenCode TUI](assets/v2/05d_terminal_maximized.png) |

| Mode C — Capability-Aware ACP Setup | Integrations & AI Tools Discovery |
|---|---|
| ![Mode C ACP Empty State](assets/v2/05e_terminal_acp_empty.png) | ![Integrations AI Tools](assets/v2/06_integrations_ai_tools_logos.png) |

| Operational Inspector (6 Canonical State Dimensions) |
|---|
| ![Operational Inspector](assets/v2/07_operational_inspector.png) |

---

## Features

- **Synchronized 3D + 2D Office Views:** Toggle seamlessly between the Three.js architectural HQ (including **CEO First-Person View**, animated doors/pets, and **immersive 3D focus mode** via `F` / `Esc`) and the Phaser 3 pixel-art office. Move between `Start Standup`, `2D Room Zones`, and `Attach Context` from a streamlined HUD.
- **Three Independent Terminal Modes (One Canonical Viewport):**
  - **Mode A — Shell:** Windows PowerShell, `pwsh`, or Command Prompt (`cmd.exe`) defaulting to `%USERPROFILE%`, powered by Rust-supervised ConPTY + Tauri v2 `Channel` streaming + watermark backpressure + jet-fast interactive echo.
  - **Mode B — CLI TUI:** Full-viewport interactive coding CLIs (`OpenCode`, `Codex CLI`, `Claude Code`, `Antigravity CLI (agy)`, `Qwen Code`, plus honest `Not installed` states for `Gemini CLI` / `Aider`) with alternate-screen, truecolor, mouse reporting, and `ResizePseudoConsole`.
  - **Mode C — ACP Session:** Structured Agent Client Protocol conversations (streaming updates, tool calls/diffs, plans, permissions, auth guidance, missing-session recovery) strictly gated on negotiated agent capabilities. On this host, only **OpenCode**, **Antigravity (`agy`)**, and **Gemini CLI** declare ACP support; `Codex`, `Claude Code`, `Qwen Code`, and `Aider` run in Mode B.
- **Maximize / Restore & Safe Session Management:** Expand Shell, CLI TUI, or ACP edge-to-edge with `Ctrl+Shift+M` (without hijacking `Escape` inside terminal apps). Organize sessions under **Running**, **Stopped**, and **Recent history**, rename or soft-archive sessions, clear finished entries, and delete local records while preserving referenced audit history (`process_runs`, `approval_requests`, `inbox_items`, `execution_events`). Remote ACP deletion runs only if advertised (OpenCode `1.19.6` returns `-32601 Method not found`, so AtelierOS offers local archive/removal only).
- **Persistent Agents, Tasks, Inbox & Approvals:** Manage runtime agents with isolated identities (`agent-console-<adapter>` for standalone Mode B/C launches; shell-only agents cannot be dispatched as coding agents), route tasks to explicit project workspaces, inspect single-use approval gates, and review verifier/checker verdicts.
- **Operational Inspector & Grouped Alerts:** Displays 6 separate state dimensions (**Agent**, **Process**, **Task**, **Session**, **ACP**, **Checker**), correlates events by canonical IDs (`agentId`, `taskId`, `runId`, `sessionId`), suppresses legacy cancelled `task.failed` noise, classifies operator-terminated exit `1` truthfully as `closed`, and loads sidecar metadata out-of-band so SQLite telemetry renders immediately (`Live (2.5s updates)`).
- **Capabilities, Memory, Projects & Voice:** Built-in views for MCP servers, Skills, Integrations (with honest auth states), Memory search/candidates, Approved Roots / project routing, Automation schedules, Usage limits popover, Active Sessions popover, and optional Voice settings. Voice/ML model weights are **never** bundled into the installer.
- **Offline Typography & Adaptive Graphics:** Defaults to locally bundled **JetBrains Mono** (preserving any explicit saved font preference) and supports `Auto` / `Manual` quality tiers (`Eco` / `Balanced` / `High` / `Ultra`) plus Win32 minimize pause (`0%` GPU).

### Important Prerequisites & Limitations

- **External providers require your own credentials:** AtelierOS ships zero API keys and zero bundled LLM/voice weights. External APIs, paid CLI turns, OAuth connectors, and remote MCP servers require user configuration and network access.
- **Host-supervised execution is NOT an OS sandbox:** ConPTY terminals and most host-supervised CLI runs have your Windows user's filesystem/network access unless a specific CLI supports and enables its own sandbox flag.
- **No silent remote claims:** Uninstalled CLIs show `Not installed`; unsupported ACP methods show honest limitations; local history removal never claims remote deletion.

---

## Security & Privacy

- **Local-First Storage:** Workspaces, agents, tasks, approvals, memory, and session metadata live locally in `%APPDATA%\com.atelieros.desktop\atelieros.db` (WAL mode, rolling backups in `backups/`).
- **OS Credential Vault:** API keys, OAuth tokens, and TTS secrets stay in Windows Credential Manager (`CredWriteW`) — never stored plaintext in SQLite or React state.
- **Transcript Redaction:** Live ConPTY display avoids swallowing single-character typing prefixes, while on-disk transcripts run `StreamRedactor` with split-secret holdback across chunk boundaries.
- **Host Authority & Default-Deny Gates:** Rust enforces approved-root canonicalization, NTFS junction rejection, executable PE/vendor-path validation, `Job Object` process-tree teardown, single-use exact-action approval tokens, strict CSP (`default-src 'self'`), and navigation guards.
- **What Leaves Your Machine:** Nothing unless you explicitly configure an external AI provider, coding CLI, MCP server, OAuth integration, or GitHub update check. See [`PRIVACY.md`](PRIVACY.md).

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 + TypeScript + xterm.js"] <--> ENG3D["Three.js 3D HQ"]
    UI <--> ENG2D["Phaser 3 2D HQ"]
    UI <-->|"Tauri v2 IPC + Channels"| RUST["Rust Host Authority\n(ConPTY · Job Objects · Vault · SQLite v10)"]
    RUST <--> DB[("AppData SQLite\natelieros.db + backups")]
    RUST <-->|"Loopback Auth RPC"| PY["Python Sidecar (Optional / Lazy)\n(Orchestrator · ACP · MCP · Verifier)"]
```

- **Frontend (`client/atelier-planner/src/`):** Presentation, typed IPC wrappers, Three.js/Phaser scenes, xterm.js viewport pool, and structured ACP event rendering.
- **Rust Host (`client/atelier-planner/src-tauri/src/`):** Privileged OS authority — ConPTY & Job Object supervision, Windows Credential Manager vault, canonical SQLite (`rusqlite`, schema v10), approved-root enforcement, single-instance lock, updater channel separation, and authenticated loopback sidecar lifecycle.
- **Python Engine (`python_engine/`):** Lazy-started orchestration, task lifecycle, provider/ACP adapters, MCP runtime bridge, verification/checker loops, and voice services.

---

## Performance

Measured on Windows 11 (`x64`, Intel Core i5-12450HX, 16 GB RAM, RTX 3050 6GB + Intel UHD, `1920×1080` at `144 Hz`) using isolated test builds (`--features test-isolation`, `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, DevTools closed for Pass 1). Detailed numbers and methodology live in [`docs/core-engine/PHASE_10.2_BENCHMARKS.md`](docs/core-engine/PHASE_10.2_BENCHMARKS.md) and `test-results/`.

| Metric | Measured Result |
|---|---|
| **ConPTY CMD interactive echo** | `p50 = 0.21 ms`, `p95 = 0.30 ms` |
| **10,000-line ConPTY stress (`430 KiB`)** | `0.520 s` (`7` chunks, `~828 KB/s`, bounded buffers) |
| **Cold / Warm startup (median)** | `2,502.5 ms` / `980.5 ms` (`0` passive CLI subprocesses across all 6 runs) |
| **3D Idle / 2D Idle (settled) / Minimized** | `144.01` / `144.02` / `144.02 FPS` rAF (`0` WebGL submits, `0` jank >`16 ms`, `0.0%` 3D/min CPU) |
| **3D Camera Drag / Active Standup Agents** | `131.78 FPS` (`p50=7.0 ms`, `p99=14.1 ms`) / `123.80 FPS` (`p50=7.0 ms`) |
| **Terminal Foreground (1.5 s)** | `0` WebGL renders (`PerformanceGovernor` suspended) |
| **10× 2D↔3D Switch (post-GC)** | `1,539` DOM nodes · `1,113` listeners · `38.3 MB` JS heap |

---

## Upgrade & Compatibility

- **Schema v10 (forward-only):** Upgrading from `v1.0.0`–`v1.2.2` preserves all existing Starter Workspace data, custom layouts, agents, tasks, projects, approved roots, settings, and session records while adding `agent_sessions.display_label` and `agent_sessions.archived_at`.
- **Automatic Backups:** Rolling SQLite backups are stored under `%APPDATA%\com.atelieros.desktop\backups\`.
- **Uninstall Safety:** Uninstalling removes binaries/shortcuts while keeping `%APPDATA%\com.atelieros.desktop\atelieros.db` intact.
- **Downgrade Warning:** Schema v10 is forward-only; downgrading to an older binary against a migrated v10 database is **not** supported or tested. Keep a pre-upgrade backup before downgrading.

---

## Developer Setup

See **[CONTRIBUTING.md](CONTRIBUTING.md)** for full architecture guidelines, commit style, and PR expectations.

### Prerequisites

- **Bun** `1.x` · **Rust** `stable-x86_64-pc-windows-msvc` + VS 2022 C++ Build Tools · **Python** `3.10+`

### Quick Start

```powershell
# Frontend dev (browser preview — native ConPTY/Vault/SQLite require Tauri desktop)
cd client/atelier-planner
bun install
bun run dev

# Verification checks
bun run typecheck
bunx eslint . --max-warnings 0
Get-ChildItem scripts/test-*.ts | ForEach-Object { bun $_.FullName }
bun run test:starter; bun run test:voice; bun run test:updater

# Layout + Python + Rust checks (from repo root)
python scripts/validate-2d-layout.py
python -m unittest discover -s python_engine -p "test_*.py" -v
cd client/atelier-planner/src-tauri
cargo clippy --locked --all-targets -- -D warnings
cargo check --locked --features microsoft-store
cargo test --locked -- --test-threads=1

# Production Windows installers (NSIS + MSI)
cd ../..
bun run tauri build
```

---

## Troubleshooting

- **Windows SmartScreen "Unknown publisher" warning:** Direct GitHub `.exe`/`.msi` releases are Minisign-signed for the in-app updater, but lack a commercial CA Authenticode certificate (`NotSigned`). Verify the downloaded file's SHA-256 against `SHA256SUMS.txt` from the official release page before running, or install through the Microsoft Store once `2.0.0.0` is certified.
- **WebView2 Runtime missing or outdated:** GitHub installers bootstrap Microsoft Edge WebView2 automatically (requires internet on first setup if absent); the Microsoft Store MSIX bundles the offline WebView2 installer.
- **Installed coding CLI shows `Not installed` or `Auth: unknown`:** Click refresh in **AI Tools / Integrations** or **Mode B — CLI TUI**. AtelierOS checks `%PATH%` and standard vendor install locations only on demand (zero startup CLI subprocesses). Authenticate the CLI directly inside its own interactive terminal if required.
- **ACP remote delete fails / unavailable:** Remote session deletion runs only when advertised by the agent. OpenCode `1.19.6` returns `-32601 Method not found`, so AtelierOS truthfully offers local archive/record removal only.
- **Inspector / database recovery:** User data and rolling backups live in `%APPDATA%\com.atelieros.desktop\` (`atelieros.db` and `backups\`). Never downgrade an older binary onto a migrated schema `v10` database; restore from a pre-upgrade backup if needed.
- **Terminal input / alternate-screen sizing glitches:** Toggle Maximize (`Ctrl+Shift+M`) or switch tabs once to trigger double-rAF `FitAddon.fit()` -> `ResizePseudoConsole`. Report reproducible bugs with redacted logs at <https://github.com/loisekk/AtelierOS/issues>.

---

## License & Acknowledgements

AtelierOS first-party source code is licensed under the **Apache License 2.0** ([`LICENSE`](LICENSE)). Third-party libraries, offline fonts (`Archivo`, `Manrope`, `JetBrains Mono` — OFL 1.1; Font Awesome 7), brand marks, and mandatory visual asset attributions (**LimeZu** [Modern Interiors](https://limezu.itch.io/moderninteriors) and **The Higalina Vault** non-AI-training terms) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`docs/release/ASSET_LICENSE_AUDIT.md`](docs/release/ASSET_LICENSE_AUDIT.md).
