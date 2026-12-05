# AtelierOS Phase 2 — Desktop Security, Dependency & Packaging Forensics

**Audit Target:** Branch `feat/v1.1-performance-desktop-updater` (`src-tauri/`, `client/atelier-planner/`, `python_engine/`, packaged `atelier-os.exe`, live host environment)

---

## 1. Risk Summary Matrix

| ID | Severity | Component | Finding | Status |
|---|---|---|---|---|
| SEC-01 | **Critical** | `python_engine/venv` | `certifi 2026.7.22` (`CVE-2026-144304` / `GHSA-6q48-6c7w-9gw2`, compromised emSign intermediate CA roots) | **Not shipped** in Tauri desktop |
| SEC-02 | **High** | `python_engine/main.py`, `graph.py` | Unauthenticated `/ws/cognitive` & `/analytics/costs`, hardcoded Neo4j `("neo4j", "password")`, bypassable `DANGEROUS_PATTERNS` regex before unhardened `docker.containers.run("alpine", ...)` | Optional local engine |
| SEC-03 | **High** | `python_engine/venv` | `langgraph-sdk 0.4.2` (`CVE-2026-104873` / `GHSA-fvww-7h3r-vfhp` auth ignore) & `GHSA-3fx2-cqw9-xr3c` | Dev engine only |
| SEC-04 | **Medium** | `src-tauri/Cargo.lock` | `libsqlite3-sys 0.30.1` (`RUSTSEC-2026-0459` / `CVE-2026-119375`, CVSS 4.0) & `rsa 0.9.10` (`RUSTSEC-2023-0071` / `CVE-2023-49092` Marvin Attack via transitive `sqlx-mysql`) | Ships inside `atelier-os.exe` |
| SEC-05 | **Medium** | `src-tauri/capabilities/default.json` | Broad `sql:default` + `sql:allow-execute` capability exposes raw SQL execution if any XSS occurs in WebView | Ships inside `atelier-os.exe` |
| SEC-06 | **Medium** | `src-tauri/tauri.conf.json:39` | Strict `connect-src` (`'self' ipc: http://ipc.localhost blob: data:`) breaks local `ws://127.0.0.1:8000` Cognitive Gateway connectivity in packaged release builds | Verified live (`onerror_or_csp`) |
| SEC-07 | **Medium** | `python_engine/.venv`, `requirements.txt` | Unpinned `requirements.txt` omits `fastmcp` imported by `main.py:9`; `.venv` `fastmcp 4.0.11` carries `GHSA-7xgj-8392-5q4r`, `GHSA-vqqp-x5qm-5qp4` + `Authlib 1.8.0` / `joserfc` / `dnspython` CVEs | Dev engine only |
| SEC-08 | **Low** | `src-tauri/src/lib.rs:110,194` | `app_data_dir()` ignores Windows `%APPDATA%` overrides (Win32 KnownFolder), risking test leakage to user DB; `fs::copy` backs up active SQLite without `VACUUM INTO` / lock | Verified live (`task-1512`) |
| SEC-09 | **Low** | `client/atelier-planner` | `bun audit`: `minimatch@11.0.9` (`GHSA-3924-r96c-gp9w`) in devDependencies (`eslint` / `typescript-eslint`); stale `1.1.0` installer artifacts (`2026-12-03`) in `target/release/bundle/` | Dev/build hygiene |

---

## 2. Desktop Tauri & WebView2 Security Controls (`src-tauri/`)

### Verified Hardening Controls (Working Well)
1. **Navigation & Prototype Hardening ([`tauri.conf.json`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L13-L46), [`lib.rs:68-88`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs#L68-L88)):** `withGlobalTauri: false`, `devtools: false`, and custom `navigation-guard` `on_navigation` strictly whitelist `tauri://`, `http(s)://tauri.localhost`, `http(s)://asset.localhost`, `about:blank`, `blob:`, `data:` (and `localhost:5173` only under `cfg!(debug_assertions)`), blocking arbitrary `https://` and `file:///` navigations.
2. **Signed Updater ([`tauri.conf.json:52-60`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L52-L60), [`lib.rs:336-367`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs#L336-L367)):** Enforces HTTPS GitHub release endpoints (`loisekk/AtelierOS`) with an embedded Minisign Ed25519 public key verified by unit tests (`updater_config_contains_valid_minisign_pubkey_and_https_endpoints`).
3. **Command & Path Hygiene ([`lib.rs:90-108`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs#L90-L108)):** `sanitize_backup_reason` strips path separators (`../../etc/passwd -> etc_passwd`, capped at 32 chars) and `tauri_plugin_single_instance` prevents concurrent multi-instance DB lock contention.

### Tauri Gaps Identified
1. **CSP `connect-src` Mismatch (`tauri.conf.json:39`):** `"connect-src": "'self' ipc: http://ipc.localhost blob: data:"` safely prevents remote exfiltration, **but** live probe (`ws://127.0.0.1:18765/ws/cognitive`) confirmed Chromium CSP blocks the local Python cognitive gateway (`useGateway.ts:17`).
2. **Permissive `sql:allow-execute` (`capabilities/default.json:27-28`):** Granting full SQL execute directly to the main WebView increases blast radius of any renderer injection (`tauri.conf.json:35` also enables `'unsafe-inline'` in `style-src`). Moving schema reads/writes behind typed Rust `#[tauri::command]` handlers would isolate SQLite completely.
3. **Windows `%APPDATA%` Isolation Bypass (`lib.rs:110-124`) & Raw Backup (`lib.rs:194`):** Tauri uses `SHGetKnownFolderPath` on Windows (`task-1512` confirmed `APPDATA=...` env overrides still hit real `%APPDATA%\com.atelieros.desktop\atelieros.db`, though preserving all `291` `atelier-starter-v1` items). `backup_workspace_database` uses `fs::copy` rather than SQLite `VACUUM INTO`, risking torn pages if concurrent SQL writes occur.

---

## 3. Cognitive Engine Security Audit (`python_engine/`)

*(Note: Packaged `atelier-os.exe` does **not** bundle or spawn `python_engine`, Redis, Qdrant, or Neo4j; audited via source inspection for optional developer gateway deployments.)*

1. **Hardcoded Default Database Secret ([`graph.py:56`](file:///c:/Users/yashb/Desktop/open-agents/python_engine/graph.py#L56)):** `GraphDatabase.driver("bolt://localhost:7687", auth=("neo4j", "password"))` hardcodes Neo4j credentials instead of requiring `NEO4J_URI`/`NEO4J_PASSWORD` from `.env`.
2. **Unauthenticated Control & Execution Endpoints ([`main.py:215, 271`](file:///c:/Users/yashb/Desktop/open-agents/python_engine/main.py#L215-L276)):** Neither `/ws/cognitive` (which accepts task `dispatch` payloads feeding LLM prompts + Docker command execution) nor `/analytics/costs` validates a bearer token, Origin header, or client identity.
3. **Bypassable Regex Command Filter & Unconstrained Container Sandbox ([`main.py:31-59`](file:///c:/Users/yashb/Desktop/open-agents/python_engine/main.py#L31-L59)):**
   - `DANGEROUS_PATTERNS = [r"rm\s+-rf", r"DROP\s+TABLE", r"sudo", r"chmod\s+777", r"DELETE\s+FROM"]` is trivially bypassed via `rm -r -f`, `rm -fr`, quoting (`r'm' -rf`), Python/shell one-liners, or `sh -c` base64 pipes.
   - `docker_client.containers.run("alpine", command, remove=True, ...)` lacks `cap_drop=["ALL"]`, `security_opt=["no-new-privileges"]`, `network_disabled=True`, `read_only=True`, `mem_limit`, `pids_limit`, and execution timeout.

---

## 4. Dependency Vulnerability Scan Results (Observed Live via OSV & `bun audit`)

- **Frontend (`bun audit v1.4.0`, `client/atelier-planner/`):** `1` **Low** devDependency advisory: `minimatch@11.0.9` (`GHSA-3924-r96c-gp9w` prototype/cache-key bypass inside `eslint` / `typescript-eslint`). Runtime production dependencies had `0` reported advisories.
- **Rust (`Cargo.lock`, `572` crates queried against `api.osv.dev`):**
  - `libsqlite3-sys 0.30.1` (`sqlx-sqlite 0.8.6`): **`RUSTSEC-2026-0459` / `RUSTSEC-2026-0502` / `CVE-2026-119375`** (`CVSS:4.0/AV:L/AC:L/.../VC:H`).
  - `rsa 0.9.10` (`sqlx-mysql 0.8.6` transitive dep): **`RUSTSEC-2023-0071` / `CVE-2023-49092` / `GHSA-c38w-74pg-36hr`** (Marvin Attack RSA PKCS#1 v1.5 timing side-channel — dead code unless MySQL feature invoked).
  - Unmaintained crate notices: `chrono 0.4.45` (`RUSTSEC-2026-0543`), `zvariant 5.15.1` (`RUSTSEC-2026-0370`), `zbus_names 4.3.5` (`RUSTSEC-2026-0371`), `zvariant_derive 5.15.1` (`RUSTSEC-2026-0372`).
- **Python Environments (`python_engine/venv` & `python_engine/.venv` vs `requirements.txt`):**
  - [`requirements.txt`](file:///c:/Users/yashb/Desktop/open-agents/python_engine/requirements.txt) lists `12` unpinned packages (`0` `==` pins) and omits `fastmcp` (required by [`main.py:9`](file:///c:/Users/yashb/Desktop/open-agents/python_engine/main.py#L9)).
  - `python_engine/venv` (`55` installed packages): `certifi 2026.7.22` (`GHSA-6q48-6c7w-9gw2` / `CVE-2026-144304` **Critical**), `langgraph-sdk 0.4.2` (`GHSA-fvww-7h3r-vfhp` **High**, `GHSA-3fx2-cqw9-xr3c` Moderate), `langgraph 1.2.11` (`GHSA-3fx2-cqw9-xr3c`), `pip 26.1.2` (`GHSA-qwm4-qh6w-59xr`), `urllib3 2.7.0` (`GHSA-8988-9cw3-xx77`, `GHSA-gh4c-6fx4-qh6g`, `GHSA-vxq7-64xx-v4gw`).
  - `python_engine/.venv` (`68` installed packages): `fastmcp 4.0.11` & `fastmcp-slim 4.0.11` (`GHSA-7xgj-8392-5q4r`, `GHSA-vqqp-x5qm-5qp4` Moderate), `Authlib 1.8.0` (`GHSA-6v38-4h7w-rj9h` etc.), `dnspython 2.8.0` (`GHSA-45c3-73f7-pv4m`, `GHSA-vvf4-9x63-8xvv`), `joserfc 1.7.5` (`GHSA-9pg5-8c7x-5hfx`), `opentelemetry-api 1.45.0` (`GHSA-mf5v-w3w3-f6cg`, `GHSA-xcq7-p3pf-p88h`).

---

## 5. Host & Persistence Verification

- Checked Windows startup persistence & binaries: `0` AtelierOS `schtasks`, `0` AtelierOS Windows services (`sc.exe query state= all`), `0` `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` AtelierOS keys, `0` `.env*` secret files committed in repository, and packaged `atelier-os.exe` spawns only the `7`–`8` standard Tauri + WebView2 processes.
- **Release Hygiene Reminder (from Stage 1 Audit):** Rebuild NSIS/MSI installers in `client/atelier-planner/src-tauri/target/release/bundle/` before shipping `v1.1.0`—current `1.1.0` installers (`2026-12-03`) predate Phase 1 optimizations, while `v1.0.0` remains untouched.

---

## 6. Ranked Remediation Plan

| Rank | Remediation | Severity | Cost | Risk |
|---:|---|---|---|---|
| 1 | Rotate/upgrade Python `venv`/`.venv` (`certifi`, `langgraph`, `langgraph-sdk`, `fastmcp`, `urllib3`, `Authlib`), pin `requirements.txt` with hashes, add missing `fastmcp`. | **Critical / High** | Low | Very Low |
| 2 | Require auth token + Origin check on `python_engine/main.py` WS/HTTP, remove hardcoded Neo4j password (`graph.py:56`), harden `docker_client.containers.run` (`cap_drop=["ALL"]`, `network_disabled=True`, `read_only=True`, mem/cpu/pid limits, timeout) + explicit allowlist. | **High** | Low–Med | Low |
| 3 | Update `sqlx` / `libsqlite3-sys` in `Cargo.toml`/`Cargo.lock` (resolving `CVE-2026-119375`; disable default `mysql` feature if pulled transitively to drop vulnerable `rsa 0.9.10`), and narrow `sql:allow-execute` behind typed Rust commands. | **Medium** | Low–Med | Low |
| 4 | Add explicit loopback `ws://127.0.0.1:8000` / `http://127.0.0.1:8000` (or IPC bridge) in `tauri.conf.json` if cognitive gateway is supported in release desktop. | **Medium** | Low | Low |
| 5 | Use `VACUUM INTO` in `backup_workspace_database` (`lib.rs:194`) and clean stale `bundle/` installers before releasing `v1.1.0`. | **Low** | Low | Very Low |
