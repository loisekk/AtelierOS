# AtelierOS Desktop — Privacy Policy

**Last Updated:** 2026-12-08  
**Application:** AtelierOS Desktop (`com.atelieros.desktop` / Microsoft Store `Loisekk.AtelierOS`, Product ID `9MSPJGC54T24`)  
**Repository & Support:** https://github.com/loisekk/AtelierOS · https://github.com/loisekk/AtelierOS/issues

This privacy policy accurately describes how AtelierOS Desktop handles data based on direct inspection of its source code. AtelierOS is designed as a **local-first desktop workspace**.

---

## 1. Data Stored Locally on Your Device

When you run AtelierOS Desktop, the application stores your workspace and configuration locally on your computer:

- **Workspace & Settings Database (`atelieros.db`):** Your office layouts, furniture placements, agent configurations, simulation time state, graphics preferences (`Auto`/`Manual` tier, target FPS), and active workspace ID are stored locally in a bundled SQLite database (`%APPDATA%\com.atelieros.desktop\atelieros.db`, or the Windows MSIX app-data container directory for Microsoft Store installs).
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

### B. Optional Developer AI Gateway & External AI Models (`python_engine`)
- Out of the box, AtelierOS runs completely **offline** (`Engine: Offline`) in Starter Workspace v1.
- The standalone MSIX/desktop installer does **not** bundle or start external LLM requests automatically. If you enable **Optional Developer Gateway** in Settings (`ws://127.0.0.1:8000/ws/cognitive` or `localhost:8000` enforced by Tauri CSP), AtelierOS connects strictly to your **local machine's loopback interface**.
- If you separately install and run the optional open-source `python_engine` backend on your machine and configure your own API credentials (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`) or local services (Redis, Qdrant, Neo4j, Docker), prompts you dispatch are routed by your local backend directly to your configured provider (OpenAI / Anthropic) under your own account and their respective privacy policies.

### C. Local PDF Export
- Exporting a floorplan PDF generates `atelier-hq-floorplan.pdf` strictly locally in memory on your device and saves it to your local filesystem.

---

## 5. Children's Privacy & User Control

AtelierOS does not knowingly collect personal information from children or any user. You retain full control over all local data and can inspect, back up, reset, or delete `%APPDATA%\com.atelieros.desktop\atelieros.db` (or uninstall the Microsoft Store app to clear packaged app storage) at any time.

## 6. Contact

For privacy questions or support requests, open an issue on the official repository: https://github.com/loisekk/AtelierOS/issues.

