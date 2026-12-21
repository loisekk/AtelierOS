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


---

## 5. Phase 6 Added Security Boundaries (`T-03`, `T-04`, `T-05`, `T-09` Extensions)

1. **Scoped Memory Isolation (`phase6_store.rs`):** Enforces `agent_private`, `project` (`ws_<hash>`), `shared`, and `user_global` boundaries deterministically in Rust before returning records, preventing cross-agent or cross-project leakage independent of LLM compliance.
2. **Candidate Anti-Self-Approval & Digest Binding (`phase6_store.rs`):** Agent-staged `memory_candidates` and `skill_write_candidates` bind to immutable SHA-256 `change_digest`; agents cannot approve their own staged changes or mutate approved targets after staging without triggering stale conflict rejection.
3. **Memory & Skill Injection Scanner (`memory_security.py`):** Rejects embedded API keys, PEM keys, Unicode bidi/zero-width overrides, control chars, and prompt-injection/exfiltration directives; wraps injected reference blocks inside explicit `<untrusted_memory_context>` / `<skill_instructions>` delimiters (`executable_scripts="false"`).
4. **Deny-by-Default Capability Snapshots & Authoritative MCP Policy (`capability_registry.py`, `invocation_pipeline.py`, `mcp_runtime.py`):** Locks immutable per-run `RunCapabilitySnapshot` digests, ignores untrusted server hints (`readOnlyHint`), requires single-use `actionDigest` consumption for write/destructive/external MCP tools, validates remote endpoints against SSRF, resolves `atelier:mcp:*` secrets exclusively inside Rust for enabled trusted servers, and keeps unmanaged Python STDIO child spawning disabled (`stdio_unsupported`).

---

## 6. Phase 7 Added Security Boundaries (`T-01`, `T-02`, `T-03`, `T-04`, `T-07`, `T-08`, `T-10` Extensions)

1. **Subagent Depth, Concurrency & Capability Intersection (`phase7_store.rs`, `subagent_manager.py`, `delegation_service.py`):** Enforces `DEFAULT_MAX_SPAWN_DEPTH = 1` (`MAX_CONFIGURED_SPAWN_DEPTH = 2`), `DEFAULT_MAX_CONCURRENT_CHILDREN = 2`, global `delegation_enabled` kill switch, and `intersect_capability_profiles` + `_strictest_approval` so children never widen parent capability bounds or bypass single-use `actionDigest` approvals (including via CEO voice commands).
2. **Backend-Validated Subagent Mailbox (`phase7_store.rs`, `mailbox.py`):** Verifies shared ancestry (`root_agent_id`) before inserting `agent_messages` (unauthorized cross-tree messages fail closed), redacts embedded secrets prior to persistence, and caps routing hops (`max_hops = 6`) to prevent infinite bounce loops.
3. **Dirty Working Tree & Write-Scope Containment (`workspace_isolation.py`):** Inspects Git status before creating isolated Windows Git worktrees; when uncommitted user changes exist, worktrees do not silently drop/copy them and write tasks synchronize through canonicalized non-escaping `validate_write_scopes` + `workspace_leases`; auto-commit/push remain disabled.
4. **WebView2 Microphone Permission Gate & Raw Audio Exclusion (`lib.rs`, `useVoice.ts`, `voice_service.py`):** `MicPermissionGate` keeps microphone permission denied by default and arms capture only after explicit `Speak` user interaction via `voice_arm_microphone`; audio tracks release immediately on stop/cancel/error and raw audio buffers are never written to SQLite or event logs.
5. **Mode A Shell Boundary (`discovery.rs`, `process.rs`, `usage_telemetry.py`):** The general interactive `shell` adapter launches `pwsh.exe`/`powershell.exe`/`cmd.exe` inside Windows ConPTY + Job Objects with minimal user `PATH` and stripped internal `ATELIER_*` secrets; `usage_telemetry.py` uses read-only documented CLI commands only (never scraping auth credentials or injecting keystrokes into active user PTYs).

---

## 7. Phase 8 Added Security Boundaries (`T-01`, `T-02`, `T-04`, `T-06`, `T-08`, `T-10` Extensions)

1. **Rust-Supervised MCP `stdio_supervised` Bridge (`discovery.rs`, `environment.rs`, `process.rs`, `runtime_supervisor/mod.rs`, `mcp_runtime.py`):** Python never spawns unmanaged local MCP child processes directly. All local `stdio` servers route through `RuntimeSupervisor::spawn_process` (`session_kind = "mcp_stdio"`). `validate_mcp_stdio_command` rejects shell interpreters (`cmd`, `powershell`, `pwsh`, `bash`, `sh`, `wsl`), empty/control-char arguments, and unverified executables; `build_mcp_child_env` strips internal `ATELIER_*` variables and resolves `envRefs` (`atelier:mcp-env:<serverId>:<ENV_KEY>`) exclusively inside Rust from Windows Credential Vault only when the target server is enabled and trusted (`is_forbidden_secret_key` enforced). Children run inside Win32 Job Objects with kill-on-close cleanup (`TerminateJobObject`).
2. **Secret-Free MCP Configuration Import/Export (`mcp_runtime.py`):** Versioned JSON (`configVersion = 1`, `personal` and `project` scopes, bounded by `MAX_MCP_CONFIG_BYTES = 262,144` and `MAX_MCP_SERVERS = 50`) rejects inline plaintext secret keys (`env`, `headers`, `authorization`, `apiKey`, `token`, `secret`, `password`, `accessToken`), rejects legacy `sse` transport, validates `streamable_http` URLs against SSRF via `endpoint_security.validate_endpoint_url`, caps MCP tool responses at `MAX_MCP_RESPONSE_BYTES = 131,072`, redacts detected secrets from outputs, and exports only opaque `atelier:*` references.
3. **OAuth 2.0 PKCE & OS Vault Token Isolation (`integrations_service.py`, `phase8_store.rs`, `vault.rs`, `rpc.rs`, `lib.rs`):** Integration access tokens, refresh tokens, client secrets, and PATs are persisted solely inside Rust OS Credential Vault (`atelier:integration:*`, `atelier:integration-refresh:*`). During OAuth 2.0 PKCE (`S256`), `OAuthPkceMemoryStore` keeps `code_verifier` solely in Rust heap memory (never written to SQLite), paired with single-use `oauth_pkce_states` (`10`-minute TTL, state + `integration_id` verification). External authorization links validate HTTPS schemes via `open_external_https_url`. Tokens never appear in SQLite, exported JSON, execution events, or WebView props.
4. **Unified Capability Intersection & External-Action Approval Gates (`capability_registry.py`, `invocation_pipeline.py`, `tool_loop.py`, `integrations_service.py`):** Both CEO turns (`ceo_orchestrator.py`) and subagent workers (`subagent_manager.py`) execute permitted built-in, MCP, knowledge, and integration capabilities through `RunCapabilitySnapshot` and `ToolInvocationPipeline` (default-deny). Non-read-only profiles permit `network_egress`/`external_integrations` policy scopes for approved `extension`/`mcp` tools unless explicitly denied, while consequential write / external-send capabilities (`github_create_issue`, `gmail_send_message`, `calendar_create_event`, `linkedin_create_post`, `zapier_trigger_webhook`, `outlook_send_mail`, `slack_post_message`, `notion_append_block`) remain behind explicit human approval + single-use SHA-256 `actionDigest` consumption.
5. **Protected Skill Assets & Path Containment (`skills_service.py`, `.agents/skills/`):** Protected repository assets (`AGENTS.md`, `AtelierOS Pixel 2d-v1.png`, `starter_v1_walkthrough.webm`, `.agents/skills/ponytail*`, `.agents/skills/testsprite*`) remain immutable and byte-for-byte untouched. Progressive skill resource inspection (`load_level2_resource`) canonicalizes paths inside each package root to prevent directory/symlink escapes.
6. **Incoming Webhook HMAC-SHA256 & Replay Prevention (`automation_service.py`, `phase8_store.rs`):** Webhook triggers require `X-Atelier-Signature` (or `X-Hub-Signature-256`), `X-Atelier-Timestamp`, and `X-Atelier-Nonce` (or `X-Delivery-ID`). Verification validates bounded timestamp skew (`maxSkewSeconds = 300` default), checks constant-time `hmac.compare_digest` over `<timestamp>.<nonce>.<raw_body>` against the Rust Vault secret (`atelier:webhook:*`), and atomically inserts single-use `(automation_id, nonce)` records into SQLite `webhook_nonces` to block replays (`409 Conflict`).

---

## 8. Phase 9 Added Security & Isolation Boundaries (`T-02`, `T-03`, `T-08`, `T-11` Extensions)

1. **Fail-Closed Test & Benchmark Database Isolation (`lib.rs` `validate_isolated_launch_guard`, `sidecar.rs`):** Any test/benchmark setting `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` aborts before SQLite, window-state, or WebView2 initialization (`exit(78)`) unless `--features test-isolation` (or debug build) is active AND both `ATELIEROS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER` are distinct non-host directories outside `%APPDATA%\com.atelieros.desktop` and `%LOCALAPPDATA%\com.atelieros.desktop`. Isolated mode also skips `tauri_plugin_window_state` persistence and forwards `ATELIEROS_DATA_DIR` explicitly into `python_engine`.
2. **Read-Only Workspace Git Inspection (`lib.rs` `workspace_git_status`):** Canonicalizes workspace roots through `canonicalize_workspace_root`, runs `git` with `CREATE_NO_WINDOW` and strict read-only subcommands (`rev-parse`, `status --porcelain`, `diff --unified=3`), caps diff output at `24 KiB`, passes every output line through `StreamRedactor` (blocking vault/runtime secrets), and never executes commits, merges, or destructive resets.
3. **Read-Only Independent Checker Review Gate (`delegation_service.py`, `main.py`):** Checker reviews spawn a read-only `reviewer` subagent (`prefer_worktree = False`), never overwrite the original worker's `ownerAgentId`, `resultSummary`, `artifactsJson`, or `verificationJson`, downgrade empty/rubber-stamp `PASS` verdicts lacking concrete artifact/verification evidence to `FAIL`, and require explicit human completion approval before marking canonical tasks `done`.
4. **Read-Only Room Projector Bindings (`RoomBoards.ts`, `AtelierEngine.ts`, `desktopBridge.ts`, `lib.rs`):** Selectable projector sources (`terminal`, `tasks`, `trace`, `team`, `logs`, `memory`, `diff`, `summary`) persist strictly inside existing allowlisted `"atelier.projectorBindings.v1"` (`readOnly: true` by default; no direct interactive PTY injection).
