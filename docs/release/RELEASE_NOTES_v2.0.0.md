# AtelierOS v2.0.0 — Windows Desktop & Microsoft Store Release

**Release Target:** `v2.0.0` (GitHub Direct Windows x64) / `2.0.0.0` (Microsoft Store MSIX `Loisekk.AtelierOS`, `9MSPJGC54T24`)  
**License:** Apache License 2.0  
**Platform:** Windows 10 (19041+) / Windows 11 (`x64`) — **Windows-only** (macOS is not yet supported)

## Highlights

- **Three Independent Terminal Modes (One Viewport):** **Mode A — Shell** (`cmd.exe` / PowerShell / `pwsh` in `%USERPROFILE%`), **Mode B — CLI TUI** (full-screen interactive `OpenCode`, `Codex CLI`, `Claude Code`, `Antigravity CLI`, `Qwen Code`), and **Mode C — ACP Session** (structured Agent Client Protocol stream with tool diffs, plans, permissions, and missing-session recovery). Pooled xterm instances preserve inactive buffers with zero overlapping layers.
- **Terminal Maximize / Restore (`Ctrl+Shift+M`) & Safe Session Management:** Edge-to-edge maximize (never hijacks `Escape` inside terminals), SQLite v10 soft-archive/rename/delete (`display_label`, `archived_at`), grouped **Running / Stopped / Recent history** rail, and audit-preserving deletion.
- **ConPTY Streaming & Reliability Fixes:** Fixed `StreamRedactor` live prefix holdback, replaced idle-time gating with rolling byte-rate burst coalescing over Tauri v2 `Channel` streaming, normalized `TERM=xterm-256color`/`COLORTERM=truecolor`, fixed the `next_seq` off-by-one dropping alternating chunks, and allowed auto-discovered vendor CLIs inside `%USERPROFILE%`.
- **Agent Lifecycle & Non-Blocking Operational Inspector:** Dedicated `agent-console-<adapter>` identities (`INSERT OR IGNORE`), `cancelled -> task.cancelled`, `shell` dispatch block, operator-terminated exit `1` classified as `closed`, 6 canonical state dimensions, grouped incident alerts, and out-of-band sidecar/CLI probing eliminating stuck `Syncing…`.
- **Workspace Polish & Typography:** Simplified HUD (`Start Standup`, `2D Room Zones`, `Attach Context`), portaled popovers (`UsagePopover`, `ActiveSessionsPopover`), `F`/`Esc` immersive 3D focus mode, official offline Antigravity & Codex SVG logos, and **JetBrains Mono** default font (saved preferences preserved).

## Installation & Upgrades

1. **GitHub Direct (`x64`):** Download `AtelierOS_2.0.0_x64-setup.exe` or `AtelierOS_2.0.0_x64_en-US.msi`, verify SHA-256 against `SHA256SUMS.txt`, or run:
   ```powershell
   irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.0/scripts/install-windows.ps1 | iex
   ```
2. **Microsoft Store:** Install/update via `9MSPJGC54T24` once `2.0.0.0` completes Partner Center certification.
3. **Existing `v1.0.0`–`v1.2.2` Users:** Upgrades run forward-only SQLite migration to schema `v10` while preserving all workspace items, settings, agents, tasks, projects, approvals, and sessions (`%APPDATA%\com.atelieros.desktop\atelieros.db`).

## Known Limitations

- Direct GitHub `.exe`/`.msi` installers lack a commercial CA Authenticode certificate (Minisign updater `.sig` verified when signing key is supplied).
- OpenCode `1.19.6` does not implement remote ACP `session/delete` (`-32601`); AtelierOS offers local archive/record removal only.
- External AI providers, paid CLI turns, and remote MCP connectors require user-supplied credentials.
- Host-supervised ConPTY runs are not OS sandboxes.
- First-Standup cold shadow-shader compile measures `~3.46 s` once on a fresh WebView2 profile (`~6.78 ms` on subsequent Standups).
- macOS is unsupported in `v2.0.0`.
