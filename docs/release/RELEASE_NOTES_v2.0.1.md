# AtelierOS v2.0.1 — Bundled Python Core Engine & Reliability Patch

**Release Target:** `v2.0.1` (GitHub Direct Windows x64) / `2.0.1.0` (Microsoft Store MSIX `Loisekk.AtelierOS`, `9MSPJGC54T24`)  
**License:** Apache License 2.0  
**Platform:** Windows 10 (19041+) / Windows 11 (`x64`) — **Windows-only** (macOS is not yet supported)

## Fixes & Improvements

- **Self-Contained Bundled Python 3.12 Core Engine (P1 Fix):** Bundles the official PSF Authenticode-signed CPython `3.12.10` embeddable runtime, pinned `win_amd64` `cp312` runtime wheels (`python_engine/requirements.runtime.lock.txt`), non-test `python_engine/` modules, and `builtin_skills/` directly inside both GitHub NSIS/MSI installers (`bundle.resources`) and the Microsoft Store `2.0.1.0` MSIX. End users no longer need Python, Node.js, Bun, Rust, or Docker installed for **Start Engine**, **Providers**, **MCP Servers**, or **Integrations**.
- **Deterministic Sidecar Resolution, Drained Stderr & Loopback CSP (P1 Fix):** Production builds resolve the Python Engine strictly from Tauri's trusted `resource_dir()` / app install directory (no CWD or `PATH` Python fallback), continuously drain a bounded redacted stderr ring buffer (preventing child deadlocks on sustained output), retry ephemeral loopback binds on conflict, distinguish missing resources / missing interpreter / missing dependency / auth failure / startup timeout diagnostics, and scope Tauri `connect-src` CSP narrowly to loopback dynamic ports (`ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*`) so fallback ports work when port `8000` is occupied.
- **Process & Session Restart Reconciliation (P2 Fix):** Reconciles unrecovered sessions and `process_runs` across restarts as **`interrupted`** (`reconciled_after_restart`) instead of falsely marking them `crashed`/`failed`, classifies legacy `v2.0.0` reconciled rows cleanly as `Interrupted (reconciled)`, and displays truthful `Exit Code` states (`Running` / `Unavailable (reconciled)` / `Unknown (ended)`) instead of `Running / Unknown`.
- **Accessibility & Skills Scan Scope (P2 Fix):** Added `htmlFor`/`id` labels on the three Inspector context `<select>` controls, explicit `aria-label` attributes on terminal inputs (including xterm's helper textarea), semantic `<main>` landmarks on Office, Inspector, and Settings views, and a visible `Scan Workspace` label + active scope line on the Skills page.

## Installation & Upgrades

1. **GitHub Direct (`x64`):** Download `AtelierOS_2.0.1_x64-setup.exe` or `AtelierOS_2.0.1_x64_en-US.msi`, verify SHA-256 against `SHA256SUMS.txt`, or run:
   ```powershell
   irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.1/scripts/install-windows.ps1 | iex
   ```
2. **Microsoft Store:** Install/update via `9MSPJGC54T24` once `2.0.1.0` completes Partner Center certification (`2.0.0.0` was intentionally superseded before Store submission).
3. **Existing `v1.0.0`–`v2.0.0` Users:** Forward-compatible with SQLite schema `v10`; preserves `%APPDATA%\com.atelieros.desktop\atelieros.db`, workspaces, agents, tasks, settings, approved roots, and Windows Credential Manager entries. Prior `v2.0.0` GitHub release and tag remain preserved untouched.

## Known Limitations

- Direct GitHub `.exe`/`.msi` installers are Minisign-verified for in-app updates but lack a commercial CA Authenticode certificate (`NotSigned`; SmartScreen prompt possible).
- External AI providers, paid CLI turns, and remote MCP connectors require user-supplied credentials (`0` providers configured and `Auth: unknown` on unverified CLIs are expected on a fresh install).
- Optional OGG/Opus voice decoding (`av`) and `fastmcp` (test-only) are excluded from the core desktop runtime bundle (`numpy` is included transitively via `qdrant-client`).
- Host-supervised ConPTY runs are not OS sandboxes; macOS is unsupported in `v2.0.1`.
