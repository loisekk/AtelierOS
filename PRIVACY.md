# AtelierOS Desktop — Privacy Policy

**Last Updated:** 2026-12-21  
**Application:** AtelierOS Desktop (`com.atelieros.desktop` / Microsoft Store `Loisekk.AtelierOS`, Product ID `9MSPJGC54T24`)  
**Repository & Support:** https://github.com/loisekk/AtelierOS · https://github.com/loisekk/AtelierOS/issues

This privacy policy accurately describes how AtelierOS Desktop handles data based on direct inspection of its source code. AtelierOS is designed as a **local-first desktop workspace**.

---

## 1. Data Stored Locally on Your Device

When you run AtelierOS Desktop, the application stores your workspace and configuration locally on your computer:

- **Workspace & Settings Database (`atelieros.db`, schema v10):** Your office layouts, furniture placements, agent configurations, tasks, approvals, memory entries, session metadata, simulation time state, graphics preferences (`Auto`/`Manual` tier, target FPS), and active workspace ID are stored locally in a bundled SQLite database (`%APPDATA%\com.atelieros.desktop\atelieros.db`, or the Windows MSIX app-data container directory for Microsoft Store installs).
- **OS Credential Vault:** User-supplied API keys, OAuth tokens, and optional TTS secrets are stored exclusively in **Windows Credential Manager** (`CredWriteW`), never in plaintext SQLite rows or browser storage.
- **Redacted Terminal Transcripts:** Supervised local ConPTY terminal logs stored under `transcripts/` run through `StreamRedactor` to redact detected secret patterns before writing to disk.
- **Automatic Local Backups:** Before applying desktop updates or when you click **Backup DB** in Settings, AtelierOS creates local backup snapshots (`backups/*.db`) on your device.
- **UI & Updater Preferences (`localStorage` / `sessionStorage`):** WebView2 local storage holds non-sensitive UI state (quality presets, gateway toggle, last update check timestamp, and dismissed update version on GitHub builds). Any optional local AI Gateway bearer token is stored only in temporary `sessionStorage` and scrubbed from URLs.

AtelierOS does **not** upload your workspace layouts, SQLite database, settings, or backups to any developer server.

---

## 2. Telemetry, Analytics & Tracking

AtelierOS contains **no** analytics SDKs, crash-reporting telemetry uploads, behavioral tracking beacons, advertising identifiers, or telemetry endpoints. Application performance telemetry (frame timings and GPU diagnostics in DevTools/benchmarks) stays local in memory unless manually saved by the user.

---

## 3. Software Updates (Microsoft Store vs. GitHub Editions)

- **Microsoft Store Edition (`Loisekk.AtelierOS`):** In-app update checks and external update downloads are **completely disabled** (`tauri-plugin-updater` omitted at compile time and gated at runtime). All updates are handled directly by the Microsoft Store under Microsoft's privacy terms.
- **Direct GitHub Release Edition (`.exe` / `.msi`):** Periodically queries GitHub Releases at `https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json` solely to check if a newer signed version is available. That HTTPS request is governed by GitHub's standard server logging / Privacy Statement.

---

## 4. Optional Features Initiated by You

### A. Optional Microphone & Voice Commands (**Speak**)
- **Only when you click Speak**, AtelierOS requests browser/OS microphone access via WebView2 (`navigator.mediaDevices.getUserMedia`) and invokes the WebView2/Edge browser Speech API (`SpeechRecognition` / `SpeechSynthesis`).
- AtelierOS itself does not record, store, or transmit voice audio to any AtelierOS server. Depending on your Windows and Microsoft Edge WebView2 configuration, OS/browser speech recognition services provided by Microsoft may process voice audio in accordance with Microsoft's privacy settings.
- Clicking Stop releases the microphone immediately (`MediaStreamTrack.stop()`).

### B. Optional Coding CLIs, ACP Agents, MCP Servers & Local Python Engine
- Out of the box, AtelierOS opens **offline** in the Starter Workspace without making external LLM requests or launching passive CLI processes.
- If you explicitly launch a local shell, installed coding CLI (`OpenCode`, `Codex CLI`, `Claude Code`, `Antigravity CLI`, `Qwen Code`, etc.), ACP session, or MCP server, commands run locally under your Windows user context and any prompts you send go directly to the provider or endpoint configured inside that tool under its own account and privacy terms.
- If you use the optional local `python_engine` backend with your own credentials stored in Windows Credential Manager (or local services), requests route directly from your machine to your selected provider.

---

## 5. Children's Privacy & User Control

AtelierOS does not knowingly collect personal information from children or any user. You retain full control over all local data and can inspect, back up, reset, or delete `%APPDATA%\com.atelieros.desktop\atelieros.db` (or uninstall the Microsoft Store app to clear packaged app storage) at any time.

## 6. Contact

For privacy questions or support requests, open an issue on the official repository: https://github.com/loisekk/AtelierOS/issues.

