# ADR-0005: Security Boundaries, Workspace Containment & IPC Trust Model

- **Status:** Accepted (Phase 0 Architecture Lock)
- **Date:** 2026-12-13
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md), [ADR-0002](ADR-0002-persistence-and-migrations.md), [ADR-0003](ADR-0003-provider-gateway-vs-cli-auth.md), [ADR-0004](ADR-0004-cli-adapters-and-pty-supervision.md)

---

## Context

Enabling AtelierOS to spawn coding CLIs (`opencode`, `gemini`, `agy`) turns the desktop application from a read/visualize workspace into a **privileged local execution controller**. Threat vectors audited in `02_THREAT_MODEL.md` include arbitrary command execution, prompt injection from repository files/MCP outputs, path traversal/symlink escape, environment credential inheritance, unauthenticated local WebSockets/HTTP endpoints, SSRF via custom provider URLs, and orphaned child processes.

Existing security controls verified in Phase 0:
- `tauri.conf.json`: `withGlobalTauri: false`, `devtools: false`, strict CSP (`connect-src` restricted to `'self'`, `ipc:`, `ws/http://127.0.0.1:8000` & `localhost:8000`), `navigation-guard` plugin blocking external URLs.
- `lib.rs`: allowlisted `ALLOWED_SETTING_KEYS`, sanitized `workspace_id` / `backup_reason`, `ATELIEROS_DATA_DIR` disabled in release builds.
- `python_engine/main.py`: ephemeral/configured bearer token (`hmac.compare_digest`), origin regex allowlist, query-string `?token=` rejection, `MAX_WS_MESSAGE_BYTES = 65_536`.
- Known gaps: `client/atelier-planner/server/` mock server is unauthenticated (`cmd /c`); `python_engine/main.py` HITL demo uses hardcoded `rm -rf /tmp/test_cache`; Rust currently has no workspace canonicalization, secret vault, or process allowlist.

---

## Decision

1. **Deny-by-Default Execution & Permission Policy**
   - Every agent receives an explicit `PolicyProfile` (`read_only`, `workspace_write_with_approval`, `supervised_auto_edits`, etc.).
   - **Never** pass `--dangerously-skip-permissions`, `--auto`, or `--yolo` by default; enabling any auto-approve mode requires explicit per-agent user opt-in and a visible warning badge.
   - Separate permission scopes: `fs_read`, `fs_write`, `shell_exec`, `network_egress`, `mcp_tools`, `external_integrations`, and `projector_control` (projector defaults to `read_only`).

2. **Exact-Action Bound Human Approval Gate**
   - When an adapter (ACP `request_permission`) or tool policy requests approval, create an `ApprovalRequest` record bound to:
     - `approvalId`, `agentId`, `runId`, `sessionId`
     - `actionType`, `workspaceRoot`, canonical target path(s) or exact command/argv hash (`actionDigest`)
     - `riskClass` (`low` | `medium` | `high` | `critical`), `expiresAt`
   - Approvals are **single-use and digest-bound**: approving `git status` or editing `src/foo.ts` cannot be replayed for a different command or out-of-root path.

3. **Workspace Canonicalization & Environment Minimization**
   - Resolve and canonicalize `workspaceRoot` on registration and again on every supervised file/process action (`std::fs::canonicalize`), verifying target paths remain strictly under `workspaceRoot` (blocking `..` traversal and symlinks pointing outside root).
   - Executables (`opencode`, `gemini`, `agy`) must be resolved via explicit user-confirmed/allowlisted binary paths (never `PATH`-hijacked relative `.` binaries on Windows).
   - Child processes receive a **minimal allowlisted environment** (`PATH`, `SYSTEMROOT`, `COMSPEC`, `TEMP`, `TMP`, `USERPROFILE`, `HOME`, `LANG`, `TERM`, plus adapter-explicit non-secret overrides). **Never** inherit `ATELIER_GATEWAY_TOKEN`, unrelated cloud keys (`AWS_*`, `ANTHROPIC_API_KEY`, etc.), or host secrets unless explicitly granted to that specific run.

4. **Private Authenticated Sidecar Channel & Narrow Tauri IPC**
   - The Rust host spawns `python_engine` lazily with a per-launch cryptographically random master secret (`ATELIER_GATEWAY_TOKEN`, `>= 256` bits entropy) passed via child environment (never CLI arguments or URL query params), bound strictly to `127.0.0.1` on a private loopback port.
   - **Trust Split Between UI and Sidecar:** Keep the master sidecar token strictly inside the Rust <-> Python boundary; **never** expose the master sidecar token to WebView JS (`sessionStorage` / `useGateway.ts`). UI provider operations use typed Tauri IPC through Rust; if `/ws/cognitive` streams directly to the UI, authenticate it with a separately scoped, short-lived UI transport credential or Rust-mediated IPC.
   - Tauri IPC commands remain strictly typed and scoped to `main` window (`capabilities/default.json`); WebView JS **never** gets an unconstrained `run_shell(cmd: String)` or `read_any_file(path: String)` command.

5. **Output Redaction & Terminal Safety**
   - Run streaming regex/entropy redaction (`sk-...`, `Bearer ...`, `xoxb-...`, `AIza...`, `ghp_...`, known vault secret values) across `terminal.output`, `ExecutionEvent` payloads, persisted transcripts, and exported diagnostics.
   - Never persist raw keystrokes typed into an interactive terminal during password/login prompts when input echo is suppressed or marked sensitive.

---

## Consequences

- **Positive:** Prevents compromised prompts/MCP tools from silently mutating out-of-workspace files, exfiltrating provider keys, or hijacking local WebSocket listeners.
- **Negative / Trade-off:** Adds explicit approval friction and path canonicalization checks in Phase 2/3, plus careful Windows path-casing/UNC-prefix handling (`\\?\C:\...` from `std::fs::canonicalize`).
- **Compliance:** Enforces Non-Negotiable Product Rule #7 and Section 13 Security Baseline Controls `1`–`14`.
