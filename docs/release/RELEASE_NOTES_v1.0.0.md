# AtelierOS v1.0.0 (Windows Desktop Release)

**Release Tag:** `v1.0.0`  
**Application Identifier:** `com.atelieros.desktop`  
**Supported Platforms:** Windows 10 (19041+) / Windows 11 (64-bit x64)

AtelierOS v1.0.0 marks the transition from local developer web setup to a standalone Windows desktop product built on **Tauri 2 + Rust + Microsoft Edge WebView2**, preserving both the interactive **3D Three.js architectural office** and **Phaser 3 2D pixel-art headquarters** offline with **no Node.js, Bun, Python, Docker, or `localhost` server required**.

---

## Downloads & SHA-256 Checksums

| Installer | Size | SHA-256 |
|---|---:|---|
| **`AtelierOS_1.0.0_x64-setup.exe`** *(Recommended per-user NSIS setup)* | `20.04 MiB` (`21,012,713 B`) | `96074A8B5E699660C60C0BAF799AD77F959DBD6B75D34FC8761121AD7504912F` |
| **`AtelierOS_1.0.0_x64_en-US.msi`** *(Enterprise MSI package)* | `20.62 MiB` (`21,626,880 B`) | `0F01A62568C7929652B76BD8D5DF521F785B837439375349954BC43C76A10A7E` |
| **`SHA256SUMS.txt`** | Text digest list | Verified digests for both installers |

---

## Installation Instructions

### Option A — Standard Download
1. Download **`AtelierOS_1.0.0_x64-setup.exe`** above.
2. Verify checksum in PowerShell (optional but recommended):
   ```powershell
   (Get-FileHash .\AtelierOS_1.0.0_x64-setup.exe -Algorithm SHA256).Hash
   # Expect: 96074A8B5E699660C60C0BAF799AD77F959DBD6B75D34FC8761121AD7504912F
   ```
3. Run the installer (per-user `%LOCALAPPDATA%\AtelierOS`, no administrator elevation required) and launch **AtelierOS** from your Desktop or Start Menu shortcut.

### Option B — PowerShell Verified One-Command Install
Downloads over HTTPS, checks `SHA256SUMS.txt` strictly before executing, and installs per-user:
```powershell
irm https://raw.githubusercontent.com/loisekk/AtelierOS/main/scripts/install-windows.ps1 | iex
```

---

## Highlights Included in v1.0.0

- **Starter Workspace v1 Bundled (`291` Objects · `139` Seats):** Fresh installations seed immediately with the full customized AtelierOS HQ across all 10 rooms, Brain Core dais elevations, staff stations, campus trees, and interactive doors.
- **Durable Local SQLite Persistence (`%APPDATA%\com.atelieros.desktop\atelieros.db`):** Workspaces, preferences, and rotating pre-reset backups persist across restarts, upgrades, and uninstalls, with corrupt-payload quarantine and automatic backup recovery.
- **100% Offline Desktop Runtime:** Fonts (`Archivo`, `Manrope`, `JetBrains Mono`) and `Font Awesome` glyphs are bundled locally under strict `default-src 'self'` CSP with native navigation blocking against external hosts.
- **Dual 3D + 2D Engine Parity:** Seamless instant toggle between the interactive 3D diorama (including CEO First-Person View) and Phaser 3 2D pixel-art headquarters without losing state.
- **Single-Instance & Recovery Guard:** Launching a second shortcut focuses the active window; top-level error boundary + `webglcontextlost` recovery keep workspaces safe.

---

## Upgrading & Uninstalling

- **Upgrading:** Close AtelierOS and run the newer installer; user workspace data in `%APPDATA%\com.atelieros.desktop\atelieros.db` is preserved and never overwritten by starter defaults.
- **Uninstalling:** Removing AtelierOS via Windows Settings or `uninstall.exe` removes binaries and shortcuts while keeping `%APPDATA%\com.atelieros.desktop\` intact.

---

## Known Limitations

- **Authenticode Signing:** v1.0.0 installers are unsigned open-source builds (`SHA256SUMS.txt` provided for integrity verification); Windows SmartScreen may show an "Unknown publisher" prompt on first download until EV/OV code signing is added.
- **Platform Scope:** v1.0.0 builds and tests target **Windows 10/11 x64** (`macOS`/`Linux` desktop packaging is planned for future releases).
- **Optional Cognitive Backend (`python_engine/`):** Standalone desktop runs offline by default; real multi-LLM / Docker container orchestration remains an optional developer gateway toggle in Settings (`ws://127.0.0.1:8000`).
- **WinGet Registry Status:** Validated WinGet manifests exist under `packaging/winget/` and await submission/merge into `microsoft/winget-pkgs` after `v1.0.0` assets are live.
