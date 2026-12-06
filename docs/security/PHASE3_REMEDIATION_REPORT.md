# AtelierOS Phase 3 — Security & Dependency Remediation Report

> Follows `docs/security/PHASE2_DESKTOP_SECURITY_AUDIT.md`. Covers Tauri desktop capabilities, native SQLite command replacement, Python Cognitive Engine authentication/sandbox hardening, dependency remediation (`Cargo.lock`, `bun.lock`, Python `venv`/`.venv`), and packaged release hygiene.

---

## 1. Executive Summary

| Domain | Phase 2 Finding | Phase 3 Remediation | Verification Result |
|---|---|---|---|
| **Tauri SQLite Permissions** | `capabilities/default.json` granted `"sql:default"` & `"sql:allow-execute"` allowing arbitrary SQL from webview JS. | **Removed `@tauri-apps/plugin-sql` (`sql:default` / `sql:allow-execute`)** completely; replaced with 4 typed, allowlisted, parameterized Rust commands backed by `rusqlite`. | `cargo test` (`5/5`), `cargo clippy --all-targets -- -D warnings`, `test:starter`, and all runtime SQLite suites pass. |
| **SQLite Hot-Backup Integrity** | `backup_workspace_database` used `fs::copy()` on live WAL-mode `atelieros.db`. | Replaced with transactional **`VACUUM INTO ?1`** snapshot (`vacuum_database_snapshot`) producing a self-contained checkpointed backup. | Verified in `typed_sqlite_commands_roundtrip_and_vacuum_backup` unit test. |
| **Rust Dependency Advisories** | `Cargo.lock` contained `libsqlite3-sys v0.30.1` (`RUSTSEC-2026-0459` / `CVE-2026-119375`) and transitive `rsa v0.9.10` (`RUSTSEC-2023-0071`). | Migrated to **`rusqlite v0.43.0` (`libsqlite3-sys v0.40.0`)**; eliminated `sqlx`, `sqlx-mysql`, `tauri-plugin-sql`, and **`rsa`** from `Cargo.lock`. | OSV crates.io scan confirms **0 security CVEs** (`RUSTSEC-2026-0459` and `RUSTSEC-2023-0071` absent; remaining 4 informational entries are unused Linux `zbus`/`zvariant` or unbuilt `chrono` notices). |
| **Python Engine Credentials** | Hardcoded Neo4j credentials `auth=("neo4j", "password")` in `python_engine/graph.py:56`. | Removed default password completely; requires `NEO4J_PASSWORD` env var (`neo4j_driver = None` fail-safe with safe no-op logging when unset), plus `try/except` Redis persistence guard. | `test_neo4j_no_hardcoded_default_password` passes cleanly. |
| **Python Gateway Auth & Origin** | `/ws/cognitive` and `/analytics/costs` unauthenticated with unrestricted WebSocket Origin. | Enforced `hmac.compare_digest` bearer/`?token=` verification (ephemeral `secrets.token_urlsafe(32)` fallback if `ATELIER_GATEWAY_TOKEN` unset) + strict loopback/Tauri `Origin` allowlist (`ALLOWED_WS_ORIGIN_RE`) + WS message size bounds (`64 KiB`). | `test_analytics_and_websocket_auth_and_origin` confirms `401` on unauthorized HTTP and close `1008` on invalid WS token or foreign `Origin`. |
| **Docker Sandbox & Blacklist** | Bypassable regex `DANGEROUS_PATTERNS` blacklist (`rm -rf`, `sudo`) & unhardened `docker.containers.run("alpine", command)`. | Replaced with fail-closed binary allowlist (`SANDBOX_ALLOWED_BINARIES`), metacharacter rejection (`parse_safe_sandbox_argv`), direct argv `entrypoint=[]`, and hardened container flags (`cap_drop=["ALL"]`, `no-new-privileges:true`, `network_disabled=True`, `read_only=True`, `tmpfs` `noexec,nosuid`, `mem_limit="128m"`, `pids_limit=64`, `user="65534:65534"`, `15s` timeout + `remove(force=True)`). | `test_sandbox_allowlist_and_docker_hardening` passes cleanly. |
| **Python & JS Packages** | Outdated `pip`, `certifi`, `langgraph`, `langgraph-sdk`, `urllib3`, `fastmcp`, `Authlib`, `dnspython`, `joserfc`, `opentelemetry-api`, `litellm`, and `minimatch <=11.0.9`. | Upgraded packages in both `python_engine/venv` and `python_engine/.venv`, pinned lower bounds in `python_engine/requirements.txt` (adding `fastmcp>=4.2.7`, `litellm>=1.112.2`), and added `"minimatch": ">=11.0.10"` override in `package.json`. | OSV PyPI scans on both `venv` (`[]`) and `.venv` (`[]`) report **0 vulnerabilities**; `bun audit` reports **0 vulnerabilities (`292 packages`)**. |
| **Packaging & Test Isolation** | Stale pre-Phase-3 `1.1.0` NSIS/MSI installers in `target/release/bundle`; test runs risking production DB mutation. | Removed stale `AtelierOS_1.1.0_*` installers while keeping **`v1.0.0`** artifacts & `SHA256SUMS.txt` intact; feature-gated `ATELIEROS_DATA_DIR` under `test-isolation` so hardened production builds ignore the override. | Production `data_dir_override_ignored_in_production_and_honored_in_test_mode` passes; real DB SHA-256 unchanged (`21719de3...1d1a9`). |

---

## 2. Typed Rust SQLite Boundary (`src-tauri/src/lib.rs`, `desktopBridge.ts`)

Instead of granting the WebView general SQL execution (`sql:allow-execute`), all runtime persistence routes through four constrained Tauri commands preserving the existing SQLite schema (`schema_meta`, `workspaces`, `workspace_backups`, `app_settings`):

1. **`db_bootstrap(app_schema_version, now_iso)`** — Initializes idempotent `CREATE TABLE IF NOT EXISTS` schema + WAL mode (`busy_timeout = 5s`), updates `schema_meta` only when version changes, and returns current settings + workspace rows.
2. **`db_upsert_setting(key, value, now_iso)`** — Validates `key` against explicit `ALLOWED_SETTING_KEYS` allowlist before parameterized insert/upsert (`?1, ?2, ?3`), rejecting arbitrary keys.
3. **`db_upsert_workspace(record, backup_reason, now_iso)`** — Sanitizes `workspace_id` (`sanitize_workspace_id`), records pre-change backups (`workspace_backups`), prunes older snapshots above `12`, and upserts `workspaces` atomically inside one SQLite `transaction()`.
4. **`db_recover_corrupt_workspace(workspace_id, corrupt_payload, now_iso)`** — Quarantines corrupt JSON payloads and returns up to `5` prior valid snapshots for safe client recovery.
5. **`backup_workspace_database(reason)`** — Produces a consistent snapshot via `VACUUM INTO ?1` while pruning old backup files beyond `10`.

Frontend `client/atelier-planner/src/platform/desktopBridge.ts` removes `@tauri-apps/plugin-sql` completely while preserving every exported type, localStorage atomic sync helper, and Starter Workspace v1 guarantee (`291` objects).

---

## 3. Dependency Vulnerability Scan Results (Post-Remediation)

- **`bun audit` (`client/atelier-planner/bun.lock`)**: `No vulnerabilities found (checked 292 packages)` (`minimatch` updated to `>=11.0.10`).
- **Rust (`client/atelier-planner/src-tauri/Cargo.lock` via `api.osv.dev/v1/querybatch`)**:
  - Removed: `libsqlite3-sys v0.30.1` (`RUSTSEC-2026-0459`), `rsa v0.9.10` (`RUSTSEC-2023-0071`), `sqlx v0.8.6`, `sqlx-mysql v0.8.6`, `tauri-plugin-sql v2.6.0`.
  - Installed: `rusqlite v0.43.0` -> **`libsqlite3-sys v0.40.0`**.
  - `cargo tree -i chrono` / `cargo tree -i rsa`: zero active matches on Windows target.
- **Python (`python_engine/venv` & `python_engine/.venv` via `api.osv.dev/v1/querybatch`)**:
  - `venv` packages upgraded (`certifi 2026.11.20`, `langgraph 1.2.25`, `langgraph-sdk 0.4.14`, `urllib3 2.8.0`, `pip 26.3`, plus `fastmcp 4.2.7` & `litellm 1.112.2`): **`[]` (0 OSV advisories)**.
  - `.venv` packages upgraded (`Authlib 1.9.11`, `dnspython 2.9.2`, `fastmcp 4.2.7`, `joserfc 1.8.0`, `opentelemetry-api 1.46.1`, `cryptography 51.0.1`): **`[]` (0 OSV advisories)**.
  - *(Note: System-wide global Python outside repo `.venv`/`venv` was not modified to avoid altering user system packages.)*

---

## 4. Security Verification Commands Executed

- `cargo clippy --all-targets -- -D warnings`: **0 errors, 0 warnings**
- `cargo test`: **5/5 passed** (`typed_sqlite_commands_roundtrip_and_vacuum_backup`, `data_dir_override_ignored_in_production_and_honored_in_test_mode`, `navigation_guard_allows_local_protocol_and_blocks_external_hosts`, `sanitize_backup_reason_rejects_traversal_and_special_chars`, `updater_config_contains_valid_minisign_pubkey_and_https_endpoints`)
- Clean production binary (`bun run tauri build --no-bundle`, `12.66 MB`, DevTools closed) verified logging `[atelier-os] Ignoring ATELIEROS_DATA_DIR in hardened production build.`, `priv_mb = 751.34 MB`, `cpu_pct = 0.0%`, and preserving real SQLite `default` row (`atelier-starter-v1`, `291` items, `30,837` payload bytes).
- `python_engine/venv/Scripts/python.exe python_engine/test_security.py`: **3/3 passed**
- `bun run typecheck && bunx eslint . --max-warnings 0 && bun run test:starter && bun run test:updater && bun run test:gateway`: **all passed** (`test_router.py` pre-existing `classify()` `'tier'` key mismatch noted outside scope).
