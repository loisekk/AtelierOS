# 02 — AtelierOS Core Engine Security & Trust Model

- **Status:** Phase 0 Architecture Lock
- **Date:** 2026-12-13
- **Branch Context:** `fix/store-v1.2.2-performance-parity` (`ab9539d` + uncommitted v1.2.2 Store parity patch)
- **Governing ADR:** [ADR-0005](decisions/ADR-0005-security-and-ipc-trust-model.md)
- **Related Prior Audit:** `docs/security/V1.1.0_FINAL_SECURITY_AUDIT.md`

---

## 1. Security Posture Shift

Prior to Milestone 1 (through `v1.2.2`), AtelierOS operated primarily as a **local spatial scene + JSON workspace editor** with strict Tauri 2 isolation (`withGlobalTauri: false`, `devtools: false`, explicit CSP, `navigation-guard`, allowlisted `ALLOWED_SETTING_KEYS`).

Introducing real CLI coding agents (`opencode`, `gemini`, `agy`), interactive ConPTY sessions, LLM provider API keys, and MCP/tool integrations converts AtelierOS into a **privileged local code-execution orchestrator**. A coding agent CLI executes host binaries, reads/writes project repositories, fetches remote data, and spawns child processes. Convenience cannot override security boundaries.

---

## 2. Verified Current Controls & Open Gaps (Phase 0 Audit)

### 2.1 Existing Controls Verified in Code
| Layer | Verified File & Control | Guarantee |
|---|---|---|
| **Tauri Config & Caps** | `client/atelier-planner/src-tauri/tauri.conf.json` & `capabilities/default.json` | `withGlobalTauri: false`, `devtools: false`, CSP `connect-src 'self' ipc: http://ipc.localhost ws://127.0.0.1:8000 http://127.0.0.1:8000 ws://localhost:8000 http://localhost:8000 blob: data:`, `main`-only window ACL, **no** shell/fs Tauri plugins exposed to JS |
| **Tauri Navigation & Test Dir** | `client/atelier-planner/src-tauri/src/lib.rs` | `navigation-guard` rejects unexpected external navigations; `ATELIEROS_DATA_DIR` compiled only under `debug_assertions` or `feature = "test-isolation"`; `workspace_id` / `backup_reason` character sanitization; `ALLOWED_SETTING_KEYS` strict 10-key allowlist |
| **Python Sidecar Auth** | `python_engine/main.py` & `test_security.py` | Ephemeral 32-byte token when `ATELIER_GATEWAY_TOKEN` unset, `hmac.compare_digest` verification on WebSocket first-frame `{type:'auth'}`, query-string `?token=` explicitly rejected, strict local origin regex, `MAX_WS_MESSAGE_BYTES = 65_536` |
| **JS Gateway Client** | `client/atelier-planner/src/features/workspace/hooks/useGateway.ts` | Auth token read from `sessionStorage` and transmitted via first WebSocket message rather than URL query params |
| **Frontend Supply Chain** | `client/atelier-planner/package.json` (`bun audit`) | `0` high/critical vulnerabilities reported across `292` packages on `2026-12-13` |

### 2.2 Audited Gaps Before Phase 1–4 Implementation
1. **Plaintext API Key Trap (`AgentModal.tsx`):** Modal collects `apiKey` in an `<input type="password">` and silently discards it on Save; there is **no OS Credential Vault** in Rust or Python yet.
2. **Legacy Mock Server (`client/atelier-planner/server/src/index.ts`, `mockAgent.ts`):** Unauthenticated Bun HTTP/WebSocket server on dev ports executing shell-style `cmd /c echo ...` strings; must never be packaged and should be archived/disabled once Phase 2 lands.
3. **Hardcoded HITL Theater (`python_engine/main.py`):** Emits a simulated `rm -rf /tmp/test_cache` approval gate rather than binding real tool/ACP approvals to exact action digests.
4. **Checksum Ignored on Read (`desktopBridge.ts`):** Writes FNV-1a `checksum` on workspace save (`upsertWorkspaceRow`) but does not verify `checksum` during `bootstrapDesktopPersistence()`, and `parseWorkspaceRecord()` accepts empty `items: []`.
5. **Unprotected Loopback HTTP/MCP:** `python_engine/main.py` `FastMCP` instance is unmounted and `/api/*` health/gateway routes need strict shared token + request schema bounds when enabled.
6. **Zero Child-Process Sandbox / Job Object Supervision (`src-tauri/`):** Rust currently has no binary path validation, env allowlisting, workspace canonicalization, or Windows Job Object cleanup.

---

## 3. Threat Model Matrix

| ID | Threat Vector | Attack Surface / Failure Mode | Severity | Mandatory Control (Phase Owner) |
|---|---|---|---|---|
| **T-01** | **Arbitrary Command / Shell Injection** | Unvalidated `command` strings passed to `cmd /c` / `sh -c`, or `PATH` hijacking (e.g., rogue `opencode.exe` in repo root) | **Critical** | Argument arrays only (`Command::new(abs_exe).args(argv)`); explicit allowlisted/user-confirmed binary paths; canonicalized binary lookup; remove `cmd /c` (`Phase 2`, Rust) |
| **T-02** | **Workspace Traversal & Symlink Escape** | Agent/tool accesses `..\..\.ssh`, `%USERPROFILE%`, or follows an NTFS junction/symlink out of assigned `workspaceRoot` | **Critical** | Canonicalize `workspaceRoot` on assignment and re-canonicalize target path before every host-mediated operation (`std::fs::canonicalize`, strip/normalize `\\?\`); reject out-of-root symlinks (`Phase 2–3`, Rust) |
| **T-03** | **Secret Exposure (Keys & Tokens)** | API keys stored in SQLite/JSON/`localStorage`, echoed in PTY/terminal transcripts, leaked in Python tracebacks, or exposed via inherited `os.environ` | **Critical** | Store secrets strictly in Windows Credential Manager / DPAPI; child CLIs receive minimal allowlisted env (`NO` `ATELIER_GATEWAY_TOKEN` or unrelated cloud keys); redact `sk-`/`AIza`/`ghp_`/`Bearer`/known vault strings across events & transcripts (`Phase 1–2`, Rust + Python) |
| **T-04** | **Prompt Injection -> Tool Abuse** | Untrusted READMEs, issues, web pages, MCP payloads, or terminal output trick CLI/orchestrator into running destructive/exfiltrating commands | **High** | Deny-by-default permissions; disable `--dangerously-skip-permissions` / `--yolo` by default; exact-action single-use `ApprovalRequest` bound to `actionDigest` + `workspaceRoot` (`Phase 2–3`, Python + UI) |
| **T-05** | **SSRF via Custom Provider Endpoints** | Attacker or untrusted preset sets provider endpoint to cloud metadata (`169.254.169.254`) or unintended internal network services | **High** | Parse/validate scheme (`https` default; explicit `http://127.0.0.1` / `localhost` allowlist for Ollama/LM Studio/vLLM with user confirmation for custom LAN IPs; block link-local metadata ranges) (`Phase 1`, Python) |
| **T-06** | **Local IPC / Sidecar Hijack** | Unauthenticated local process connects to `127.0.0.1:8000` WebSocket or HTTP API to dispatch rogue agents or read secrets | **High** | Loopback `127.0.0.1` bind only; Rust passes per-launch 256-bit `ATELIER_GATEWAY_TOKEN` via private bootstrap env (never CLI args/URLs); `hmac.compare_digest` verification; strict schema & size caps (`Phase 1–2`, Rust + Python) |
| **T-07** | **Orphaned & Runaway Child Processes** | Desktop crash/close leaves headless CLI trees running and mutating files, or an agent fans out infinite sub-agents/retries | **High** | Windows Job Objects (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), graceful interrupt -> bounded `3s–5s` timeout -> `TerminateJobObject`, single retry owner, hop/depth/step/budget caps, circuit breaker (`Phase 2–3`, Rust + Python) |
| **T-08** | **Malformed Tauri IPC / Over-Privileged Renderer** | Compromised WebView script or stale window invokes dangerous filesystem/process primitives | **High** | Narrow typed IPC (`start_supervised_session` takes validated `agentId` + `sessionConfig`, never raw `cmd: String`); keep `capabilities/default.json` restricted to `main`; keep CSP tight (`Phase 2`, Rust) |
| **T-09** | **Malicious / Unverified MCP or Plugin** | Third-party MCP server exfiltrates workspace files or executes silent network calls | **High** | Explicit permission scopes per agent (`fs_read`, `fs_write`, `shell_exec`, `network_egress`, `mcp_tools`, `projector_control`), trust labels, command/origin provenance, audit logs (`Phase 3 & 6`, Python + UI) |
| **T-10** | **False Sandbox Assurance** | Treating Windows ConPTY or Job Objects as a filesystem/network security boundary | **Medium** | Label execution mode honestly everywhere in contracts and UI: `host_supervised` vs `cli_sandbox` (`agy --sandbox`) vs `container_sandbox` (`Phase 2 & 4`, UI + Contracts) |
| **T-11** | **Uncontrolled Projector Input** | Room projector exposes interactive stdin to unintended clicks/observers | **Medium** | Room projectors default strictly to `readOnly: true` projection; remote input requires explicit permission (`Phase 4`, UI + State) |

---

## 4. Baseline Security Engineering Rules (Mandatory Verification Gates)

1. **Deny-by-default Policy Profiles:** Every agent starts with an explicit policy profile (`read_only`, `workspace_approve_writes`, `supervised_auto_edits` — never `--dangerously-skip-permissions` or `--yolo` unless explicitly opted in with a persistent warning badge).
2. **Exact-Action Single-Use Approvals:** An `ApprovalRequest` captures `(agentId, runId, sessionId, actionType, workspaceRoot, canonicalPaths, argvDigest, riskClass, expiresAt)`. Approving one command/path hash never unlocks subsequent unrelated commands.
3. **Minimal Child Environment Allowlist (Windows):**
   - Inherited by default ONLY: `SYSTEMROOT`, `COMSPEC`, `WINDIR`, `TEMP`, `TMP`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`, `PATHEXT`, `APPDATA`, `LOCALAPPDATA`, `LANG`, `TERM`, `COLORTERM`, plus sanitized `PATH`.
   - Scrubbed unconditionally: `ATELIER_GATEWAY_TOKEN`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `AWS_*`, `AZURE_*`, unless the agent's explicit bridge configuration grants a single scoped token to that exact session.
4. **Secret Redaction Pipeline:** Before persisting `ExecutionEvent` payloads, `transcripts/`, or diagnostic bundles, pass text through deterministic pattern + active-vault-secret matchers replacing matched values with `[REDACTED:<key_hint>]`. Never persist suppressed-echo terminal password prompts.
5. **Security Regression Test Suite (Required in CI before Phase 2/3 merge):**
   - Path traversal (`..`, mixed slashes `../..\`, NTFS junction symlink escape outside root).
   - Command injection (`; calc.exe`, `& whoami`, `$(...)` inside prompts/args).
   - Forged/missing sidecar auth token & disallowed WebSocket Origin header.
   - SSRF link-local metadata IP (`169.254.169.254`) rejection in provider validation.
   - Secret grep verification across SQLite rows, JSON exports, UI stores, and log buffers.
   - Forced process termination orphan check (`tasklist` / Job Object cleanup after simulated crash).
