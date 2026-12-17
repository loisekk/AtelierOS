# 04 — Adapter, Event, Persistence & IPC Contracts

- **Status:** Phase 0 Architecture Lock
- **Date:** 2026-12-13
- **Governing ADRs:** [ADR-0001](decisions/ADR-0001-runtime-boundaries.md), [ADR-0002](decisions/ADR-0002-persistence-and-migrations.md), [ADR-0003](decisions/ADR-0003-provider-gateway-vs-cli-auth.md), [ADR-0004](decisions/ADR-0004-cli-adapters-and-pty-supervision.md), [ADR-0005](decisions/ADR-0005-security-and-ipc-trust-model.md)

---

## 1. Versioned Event Envelope (`RuntimeEvent<T>`)

Every UI-visible runtime update flows through one versioned, deduplicable, correlated envelope:

```typescript
export type RuntimeEventVersion = 1;

export interface RuntimeEvent<TPayload = unknown> {
  schemaVersion: RuntimeEventVersion;
  eventId: string;        // ULID/UUIDv7, unique & deduplicable
  type: RuntimeEventType;
  occurredAt: string;     // ISO-8601 UTC timestamp
  agentId: string;
  runId?: string;
  sessionId?: string;
  processId?: number;
  parentAgentId?: string;
  taskId?: string;
  correlationId: string;  // Connects request -> spawn -> tool calls -> completion
  source: string;         // e.g., 'rust.supervisor', 'python.orchestrator', 'adapter.opencode'
  payload: TPayload;
}

export type RuntimeEventType =
  | 'agent.created'
  | 'agent.ready'
  | 'agent.started'
  | 'agent.waiting'
  | 'agent.paused'
  | 'agent.stopping'
  | 'agent.stopped'
  | 'agent.completed'
  | 'agent.failed'
  | 'agent.exited'
  | 'session.created'
  | 'session.resumed'
  | 'session.closed'
  | 'terminal.output'
  | 'terminal.input'
  | 'terminal.resized'
  | 'terminal.closed'
  | 'model.requested'
  | 'model.routed'
  | 'model.fallback'
  | 'model.completed'
  | 'model.failed'
  | 'tool.requested'
  | 'tool.approval_required'
  | 'tool.approved'
  | 'tool.denied'
  | 'tool.started'
  | 'tool.completed'
  | 'tool.failed'
  | 'task.created'
  | 'task.assigned'
  | 'task.started'
  | 'task.blocked'
  | 'task.review_required'
  | 'task.completed'
  | 'task.failed';
```

### Delivery & Persistence Rules
1. **Canonical state beats event replay:** Every lifecycle transition updates the canonical SQLite row transactionally first, then appends a bounded/redacted record to `execution_events` (`<= 16 KiB` payload) and broadcasts `RuntimeEvent`.
2. **Coalesced UI streaming:** High-frequency `terminal.output` chunks coalesce inside Rust (`<= 15 Hz` / `~66ms`) and flow into React via existing `GatewayStreamBatcher` discipline (`120ms` UI batching, bounded log ring), never triggering React re-renders per token or per 3D frame.
3. **Never persist secrets:** Redaction runs in Rust/Python *before* emitting `terminal.output` or inserting into `execution_events`. Terminal password/echo-off inputs are flagged non-persistent (`persist: false`).

---

## 2. Canonical SQLite Schema Extensions (`v2` Migration Plan)

**Authoritative Owner:** `client/atelier-planner/src-tauri/src/lib.rs` (`rusqlite 0.43`, WAL mode, `5s` busy timeout).  
**Existing Tables (Preserved Unchanged):** `schema_meta`, `workspaces`, `workspace_backups`, `app_settings` (plus legacy `_sqlx_migrations` if present on upgraded `v1.0.0` DBs).

Migration `v2` (**Phase 1 scope**) runs atomically after an automatic verified `VACUUM INTO` pre-migration backup snapshot (`schema_migrations` + `provider_configs` only):

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version      INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  checksum     TEXT NOT NULL,
  applied_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_configs (
  id                TEXT PRIMARY KEY,
  provider_type     TEXT NOT NULL,     -- 'openai' | 'anthropic' | 'gemini' | 'deepseek' | 'groq' | 'openrouter' | 'ollama' | 'lmstudio' | 'vllm' | 'openai_compat'
  display_name      TEXT NOT NULL,
  endpoint_url      TEXT,
  secret_ref        TEXT,              -- Vault reference key only; NEVER raw secret
  model_catalogue   TEXT NOT NULL,     -- JSON array of discovered/configured models + capabilities
  default_model     TEXT,
  routing_policy    TEXT NOT NULL,     -- JSON routing/retry/fallback settings
  budget_policy     TEXT NOT NULL,     -- JSON request/token/cost limits
  health_state      TEXT NOT NULL,     -- 'untested' | 'healthy' | 'degraded' | 'error'
  last_checked_at   TEXT,
  enabled           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
```

Future migrations (`v3+`, **Phases 2–3 scope**, amended per [ADR-0006](decisions/ADR-0006-supervisor-rpc-acp-isolation-and-v3-v4-migrations.md) to enforce clean foreign-key ordering across phases):

### Migration `v3` (`core_engine_v3_runtime_sessions` — Phase 2 Scope)

```sql
CREATE TABLE IF NOT EXISTS agents (
  id                TEXT PRIMARY KEY,
  display_name      TEXT NOT NULL,
  role              TEXT NOT NULL,
  goal              TEXT NOT NULL DEFAULT '',
  department        TEXT,
  runtime_adapter   TEXT NOT NULL,     -- 'opencode' | 'gemini_cli' | 'antigravity_cli' | 'gateway_api'
  provider_id       TEXT REFERENCES provider_configs(id),
  model_preference  TEXT,
  effort_preference TEXT,
  workspace_root    TEXT NOT NULL,
  isolation_mode    TEXT NOT NULL DEFAULT 'host_supervised',
  state             TEXT NOT NULL DEFAULT 'ready',
  desk_item_id      TEXT,              -- Optional link to PlacedItemMeta in workspaces
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id                    TEXT PRIMARY KEY,
  agent_id              TEXT NOT NULL REFERENCES agents(id),
  adapter               TEXT NOT NULL,
  transport_mode        TEXT NOT NULL DEFAULT 'stdio_structured', -- 'stdio_structured' | 'conpty' | 'headless_json'
  upstream_session_id   TEXT,
  process_id            INTEGER,
  working_directory     TEXT NOT NULL,
  model_resolved        TEXT,
  auth_mode             TEXT NOT NULL, -- 'cli_native' | 'gateway_bridge'
  isolation_mode        TEXT NOT NULL DEFAULT 'host_supervised',
  status                TEXT NOT NULL, -- 'starting' | 'active' | 'idle' | 'closed' | 'crashed'
  exit_code             INTEGER,
  last_event_cursor     INTEGER NOT NULL DEFAULT 0,
  transcript_path       TEXT,
  capabilities_json     TEXT NOT NULL DEFAULT '{}',
  started_at            TEXT NOT NULL,
  ended_at              TEXT
);

CREATE TABLE IF NOT EXISTS process_runs (
  id                  TEXT PRIMARY KEY,
  agent_id            TEXT NOT NULL REFERENCES agents(id),
  session_id          TEXT REFERENCES agent_sessions(id),
  task_id             TEXT,
  adapter_id          TEXT NOT NULL,
  executable_path     TEXT NOT NULL,
  executable_version  TEXT,
  isolation_mode      TEXT NOT NULL,   -- 'host_supervised' | 'cli_sandbox' | 'container_sandbox'
  transport_mode      TEXT NOT NULL DEFAULT 'stdio_structured',
  process_id          INTEGER,
  lifecycle_state     TEXT NOT NULL,   -- 'spawning'|'running'|'interrupting'|'exited'|'killed'|'failed'
  exit_code           INTEGER,
  error_code          TEXT,
  resource_summary    TEXT,            -- JSON peak RSS / duration / tokens if known
  started_at          TEXT NOT NULL,
  ended_at            TEXT
);

CREATE TABLE IF NOT EXISTS execution_events (
  seq               INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id          TEXT NOT NULL UNIQUE,
  schema_version    INTEGER NOT NULL,
  correlation_id    TEXT NOT NULL,
  agent_id          TEXT NOT NULL,
  run_id            TEXT,
  session_id        TEXT,
  task_id           TEXT,
  event_type        TEXT NOT NULL,
  source            TEXT NOT NULL,
  occurred_at       TEXT NOT NULL,
  payload_json      TEXT NOT NULL,     -- Redacted, bounded <= 16 KiB
  redacted          INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_agents_state ON agents(state);
CREATE INDEX IF NOT EXISTS idx_sessions_agent ON agent_sessions(agent_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_session ON process_runs(session_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_agent_seq ON execution_events(agent_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_events_session_seq ON execution_events(session_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_events_corr ON execution_events(correlation_id);
```

### Migration `v4` (`core_engine_v4_orchestration_approvals` — Phase 3 Scope)

```sql
ALTER TABLE agents ADD COLUMN parent_agent_id TEXT REFERENCES agents(id);
ALTER TABLE agents ADD COLUMN policy_profile TEXT NOT NULL DEFAULT '{"profile":"workspace_approve_writes"}';
ALTER TABLE agents ADD COLUMN budget_profile TEXT NOT NULL DEFAULT '{}';
ALTER TABLE agents ADD COLUMN last_transition_reason TEXT;

CREATE TABLE IF NOT EXISTS tasks (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL DEFAULT '',
  description         TEXT NOT NULL,
  acceptance_criteria TEXT,
  owner_agent_id      TEXT REFERENCES agents(id),
  parent_task_id      TEXT REFERENCES tasks(id),
  priority            INTEGER NOT NULL DEFAULT 2,
  status              TEXT NOT NULL,   -- 'todo'|'queued'|'doing'|'blocked'|'review'|'done'|'failed'|'cancelled'
  execution_mode      TEXT NOT NULL DEFAULT 'direct', -- 'direct' | 'langgraph'
  dependencies_json   TEXT NOT NULL DEFAULT '[]',
  artifacts_json      TEXT NOT NULL DEFAULT '[]',
  verification_json   TEXT NOT NULL DEFAULT '{}',
  result_summary      TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  completed_at        TEXT
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id                   TEXT PRIMARY KEY,
  agent_id             TEXT NOT NULL REFERENCES agents(id),
  run_id               TEXT REFERENCES process_runs(id),
  session_id           TEXT REFERENCES agent_sessions(id),
  task_id              TEXT REFERENCES tasks(id),
  action_type          TEXT NOT NULL,     -- 'fs_write' | 'shell_exec' | 'acp_permission' | 'network' | 'mcp_tool'
  workspace_root       TEXT NOT NULL,
  canonical_paths_json TEXT NOT NULL DEFAULT '[]',
  command_digest       TEXT,
  request_summary      TEXT NOT NULL,
  action_digest        TEXT NOT NULL,     -- SHA-256 of exact operation + workspaceRoot + agent/run/session; single-use
  risk_class           TEXT NOT NULL,     -- 'low' | 'medium' | 'high' | 'critical'
  decision             TEXT NOT NULL DEFAULT 'pending', -- 'pending'|'approved'|'denied'|'expired'
  decided_by           TEXT,
  consumed_at          TEXT,
  created_at           TEXT NOT NULL,
  expires_at           TEXT NOT NULL,
  decided_at           TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_owner_status ON tasks(owner_agent_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_decision ON approval_requests(decision, created_at);
CREATE INDEX IF NOT EXISTS idx_approvals_agent ON approval_requests(agent_id, decision);
```

### Existing Integrity Fixes Paired with Migration `v2` (Phase 1)
- Fix `desktopBridge.ts` `bootstrapDesktopPersistence()` to verify the existing `checksum` column (`FNV-1a`) on read and invoke backup recovery before hydrating workspace state.
- Update workspace validation according to actual workspace identity and recovery semantics so corruption triggers recovery without misclassifying an intentionally empty custom workspace.

---

## 3. Runtime Adapter Protocol & CLI Matrix (Python Core Plane)

```python
from typing import AsyncIterator, Literal, Protocol
from pydantic import BaseModel

class RuntimeCapabilities(BaseModel):
    adapter_id: str
    supports_acp: bool
    supports_pty: bool
    supports_json_stream: bool
    supports_cancel_turn: bool
    supports_pause_tools: bool
    supports_stop_after_step: bool
    supports_session_resume: bool
    supports_model_selection: bool
    supports_effort_selection: bool
    supports_usage_telemetry: bool
    supports_cli_sandbox: bool

class RuntimeInstallation(BaseModel):
    adapter_id: str
    installed: bool
    executable_path: str | None = None
    version: str | None = None
    auth_status: Literal["ready", "unauthenticated", "unknown", "not_installed"]
    install_url: str | None = None
    diagnostic: str | None = None

class StartSessionConfig(BaseModel):
    agent_id: str
    run_id: str
    workspace_root: str
    transport: Literal["stdio_structured", "conpty"]
    model: str | None = None
    effort: str | None = None
    resume_session_id: str | None = None
    sandbox_mode: Literal["host_supervised", "cli_sandbox"] = "host_supervised"

class RuntimeAdapter(Protocol):
    adapter_id: str
    async def detect(self) -> RuntimeInstallation: ...
    async def probe(self) -> RuntimeCapabilities: ...
    async def start(self, config: StartSessionConfig) -> dict: ...
    async def prompt(self, session_id: str, prompt: str) -> None: ...
    async def stream_events(self, session_id: str) -> AsyncIterator[dict]: ...
    async def interrupt(self, session_id: str) -> None: ...
    async def stop(self, session_id: str) -> dict: ...
    async def get_status(self, session_id: str) -> dict: ...
```

### Target Adapter Contract Matrix (from Phase 0 Local & Research Audit)
| Adapter ID | Binary & Verified Local Version | Primary Protocol (Machine Truth) | Interactive / One-Shot Fallback | Session / Cancel / Effort | Permission Default |
|---|---|---|---|---|---|
| `opencode` | `opencode.exe` (`1.19.6` verified locally) | `opencode run --format json` (Phase 2A proof) & `opencode acp` | ConPTY attach or `@opencode/sdk` ONLY if CLI protocol benchmark fails | `-s <id>` / `-c`, `--variant`, `-m provider/model`, `--dir` | Never auto-bypass; honour workspace root |
| `gemini_cli` | `gemini` (**NOT INSTALLED** locally) | `gemini --acp` (JSON-RPC 2.0 stdio) | Interactive ConPTY | `session/new`, `session/load`, `session/prompt`, `session/cancel` | Handle ACP `session/request_permission` via `ApprovalRequest` |
| `antigravity_cli` | `agy.EXE` (`1.5.30` verified locally) | `agy acp --stdio --process-per-session` | `agy -p --input-format stream-json --output-format stream-json` | `--model`, `--effort` (`low`..`xhigh`), `--print-timeout` | Explicit `--mode`; **never** `--dangerously-skip-permissions` by default; `agy --sandbox` surfaces `cli_sandbox` |

---

## 4. Provider Gateway Contract (Phase 1)

Existing `python_engine/router.py` evolves into `ProviderGatewayService` (`Router` + LiteLLM):

- **Distinguish Auth Sources:**
  - `GatewayRoute`: `{ gatewayMode: 'atelier_gateway', providerId, modelId, endpointUrl, hasSecret, secretHint, routingStrategy }`
  - `CliRuntimeRoute`: `{ gatewayMode: 'cli_native' | 'gateway_bridge', adapterId, version, reportedModel, reportedAccount, authStatus }`
- **Unified Telemetry Per Completion:**
  - `requestId`, `providerId`, `modelResolved`, `ttftMs`, `durationMs`, `promptTokens` (`int | None`), `completionTokens` (`int | None`), `costUsd` (`float | None`), `costSource` (`'provider_reported' | 'pricing_table_estimate' | 'unknown'`), `fallbackChain: list[str]`, `errorCode`.
- **Single Retry Owner:** Retry `429` (honoring `Retry-After`), `502`/`503`/`504`, and socket timeouts with bounded jitter; **zero** retries on `400`, `401`, `403`, `404`, policy denial, or context-length errors.

---

## 5. Rust Native Supervisor & Vault Boundary (`src-tauri`)

### 5.1 Tauri IPC Surface (UI <-> Rust Host)
UI interacts with native OS capabilities exclusively through narrow, validated Tauri commands (replacing mock stubs incrementally):
- `vault_set_provider_secret(provider_id, secret_value)` -> stores in Windows Credential Manager, returns `{ hasSecret: true, maskedHint }`.
- `vault_delete_provider_secret(provider_id)` -> removes vault entry.
- `vault_status(provider_id)` -> returns `{ hasSecret, maskedHint }` (never returns plaintext secret to JS).
- `supervisor_probe_clis()` -> cached CLI binary resolution & `--version` probe using explicit allowlist.
- `supervisor_canonicalize_workspace(path)` -> validates directory exists and resolves canonical root.
- `sidecar_ensure_running()` / `sidecar_status()` -> manages lazy Python Core Engine sidecar lifecycle + ephemeral per-launch token delivery (loopback `127.0.0.1` only; token never exposed in URLs).
- `terminal_attach(session_id, cols, rows)` / `terminal_resize(session_id, cols, rows)` / `terminal_send_input(session_id, data)` -> interactive ConPTY pipe (only for authenticated active sessions).

### 5.2 Python <-> Rust Supervisor Private RPC
Python orchestrator calls the Rust Native Supervisor over an authenticated loopback IPC / named-pipe socket (`X-Atelier-Supervisor-Token`, 256-bit ephemeral secret):
- `spawn_supervised_process({ agentId, runId, sessionId, executablePath, argv, workspaceRoot, transportMode, envOverrides, cols, rows })` -> validates binary + workspace containment, constructs Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), returns `{ processId, jobHandleId }`.
- `write_process_stdin(sessionId, payloadBytes)`
- `resize_pty(sessionId, cols, rows)`
- `interrupt_process(sessionId)` -> protocol cancel / `CTRL_C_EVENT`
- `terminate_process_tree(sessionId, graceMs)` -> bounded wait then `TerminateJobObject`.
- Canonical SQLite mutation commands (`db_tx_*`) batched via Rust writer queue so Python never competes on `atelieros.db` locks.

### 5.3 Bridging Existing Spatial State (`PlacedItemMeta` & `RoomBoards`)
- Existing `PlacedItemMeta` and `AtelierEngine` stay untouched for furniture placement and 3D/2D movement.
- Optional linkage: an `Agent.desk_item_id` references a furniture/bot entity ID (`id` in `workspaces`), and `RoomLiveContext` in `RoomBoards.ts` subscribes to real `RuntimeEvent` summaries filtered by `ProjectorSource` (read-only by default).

---

## 6. Phase 6 Extensions (Memory, Skills, Capabilities, MCP & Adapter Flags)

1. **`RuntimeCapabilities` Extended Flags (`python_engine/adapters/base.py`):**
   Added `supports_custom_context`, `supports_memory_context`, `supports_tool_schema_injection`, `supports_native_mcp`, `supports_skill_injection`, `supports_permission_interception`, and `supports_cancellation`. ACP adapters (`opencode`, `antigravity_cli`, `gemini_cli`) expose custom context/memory/skills/native-MCP/ACP permission hooks truthfully (`supports_tool_schema_injection=False`, noting headless/ConPTY internal tool calls remain unintercepted).
2. **Phase 6 Audit Events (`execution_events` + `execution_events_fts`):**
   Added `memory.{committed,patched,archived,superseded,deleted,restored}`, `memory.candidate.{staged,decided}`, `reflection.{skipped,completed}`, `consolidation.proposed`, `skill.{loaded,write.applied}`, `capability.snapshot.locked`, `tool.invocation.{approval_required,approved,denied,completed,failed,cancelled}`, and `mcp.server.state_changed`.
3. **Private Loopback Supervisor Routes (`runtime_supervisor/rpc.rs`):**
   Added percent-decoded query parsing plus `/supervisor/db/{memories*,memory-candidates*,memory-embeddings*,recall/*,skills*,skill-candidates*,mcp-servers*,capabilities*,capability-profiles*,capability-grants*,capability-snapshots*}` and `/supervisor/secrets/mcp/<server_id>` (trusted+enabled gated).

---

## 7. Phase 7 Extensions (CEO Root, Subagents, Mailbox, Mode A Shell, Telemetry & Voice)

1. **Mode A vs Mode B Contract:**
   - **Mode A (`user_shell_unmanaged_cli`):** ConPTY `"shell"` adapter in `discovery.rs`/`process.rs` + Win32 `SessionProcessTree` (`GET /supervisor/processes/trees`, Tauri `runtime_list_session_process_trees`). Tracks PID tree, detected executable, duration, RSS, and source-attributed CLI telemetry (`Unknown` when unsupported).
   - **Mode B (Managed Subagents):** Centralized `SubagentManager` (`subagent_activations`, `role_profiles`, `agent_messages`, `workspace_leases`, `usage_ledger`, `cli_quota_snapshots`) backed by SQLite `v7` (`migrations.rs`, `phase7_store.rs`).
2. **Phase 7 `execution_events` Event Types:**
   `agent.activation.{created,started,waiting,completed,failed,cancelled,interrupted,timed_out}`, `agent.message.{created,delivered,acknowledged,failed}`, `delegation.{requested,accepted,rejected,completed}`, `team.task.{claimed,reassigned,completed,blocked}`, `agent.usage.{updated}`, `agent.budget.{warning,exhausted}`, `voice.session.{started,transcribed,completed,interrupted,failed}`.
3. **Phase 7 Tauri IPC & Sidecar HTTP Surface:**
   - **Tauri Commands (`lib.rs`):** `voice_arm_microphone`, `db_ensure_root_ceo`, `db_list_agent_hierarchies`, `db_set_agent_hierarchy`, `db_list_role_profiles`, `db_upsert_role_profile`, `db_list_subagent_activations`, `db_list_agent_messages`, `db_ack_agent_message`, `db_list_workspace_leases`, `db_list_usage_ledger`, `db_list_cli_quota_snapshots`, `runtime_list_session_process_trees`, `ceo_turn`, `ceo_voice_turn`, `ceo_delegate_batch`, `subagent_cancel`, `subagent_send_message`, `usage_refresh_cli_quotas`, `usage_summary`.
   - **Sidecar Endpoints (`python_engine/main.py`):** `/api/ceo/turn`, `/api/voice/turn`, `/api/voice/turn/{turn_id}/cancel`, `/api/delegation/batch`, `/api/subagents`, `/api/subagents/{activation_id}`, `/api/subagents/{activation_id}/cancel`, `/api/messages`, `/api/usage/refresh`, `/api/usage/summary`.

---

## 8. Phase 8 Extensions (MCP v2, Integrations Catalog, Skills & Automations)

1. **SQLite `v8` Canonical Schema (`migrations.rs`, `phase8_store.rs`):**
   - Extends `mcp_servers` with `config_version`, `scope` (`personal` | `project`), `args_json`, `env_refs_json`, `settings_json`, `allowed_tools_json`, `permission_meta_json`, `last_health_at`, and `active_pid`.
   - Adds `integrations` (honest 6-state status: `available` | `not_configured` | `requires_auth` | `connected` | `unsupported` | `error`), `oauth_pkce_states`, `automations` (`manual` | `interval` | `cron` | `event` | `task_completed` | `integration_event` | `webhook`), `automation_runs` (`queued` | `waiting_approval` | `running` | `retrying` | `completed` | `failed` | `cancelled` | `dead_letter`, unique `idempotency_key`), and `webhook_nonces`.
2. **Rust Supervisor RPC & Vault Extensions (`runtime_supervisor/rpc.rs`, `vault.rs`):**
   - Adds `session_kind = "mcp_stdio"` supervised pipe spawning on `/supervisor/processes/spawn`.
   - Adds `/supervisor/db/phase8/{integrations,integrations/{id},oauth-pkce/start,oauth-pkce/consume,automations,automations/{id},automation-runs,automation-runs/update,automation-runs/{id},webhooks/verify-nonce}` and Vault endpoints `/supervisor/secrets/{mcp,integration,integration-refresh,webhook}/*`.
3. **Phase 8 Tauri IPC & Sidecar HTTP Surface:**
   - **Tauri Vault & Read Commands (`lib.rs`):** `vault_set_mcp_env_secret`, `vault_delete_mcp_env_secret`, `vault_mcp_env_status`, `db_delete_mcp_server`, `vault_set_integration_secret`, `vault_delete_integration_secret`, `vault_integration_status`, `vault_set_integration_refresh_secret`, `vault_delete_integration_refresh_secret`, `vault_integration_refresh_status`, `vault_set_webhook_secret`, `vault_delete_webhook_secret`, `vault_webhook_status`, `db_list_integrations`, `db_list_automations`, `db_list_automation_runs`, `open_external_https_url`.
   - **Tauri Sidecar Control Commands (`lib.rs`):** `mcp_{list_servers,upsert_server,set_server_enabled,delete_server,discover_server,health_check_server,disconnect_server,import_config,export_config}`, `integrations_list_catalog`, `integration_{configure,start_oauth,poll_oauth,complete_oauth,test_connection,disconnect}`, `skills_catalog_{list,inspect}`, `skill_set_enabled`, `capabilities_list_permissions`, `automations_list`, `automation_{upsert,delete,run_now,cancel_run,resume_run,scheduler_tick}`.
   - **Sidecar Endpoints (`python_engine/main.py`):** `/api/mcp/{servers,servers/{id},servers/{id}/enable,servers/{id}/discover,servers/{id}/health,servers/{id}/disconnect,config/import,config/export}`, `/api/integrations`, `/api/integrations/{id}/{configure,oauth/start,oauth/poll,oauth/complete,test,disconnect}`, `/api/skills/{catalog,{slug},{skill_id}/enable}`, `/api/capabilities/permissions`, `/api/automations{,/{id},/{id}/run,/scheduler/tick,/runs/{run_id}/cancel,/runs/{run_id}/resume,/webhook/{id}}`.
4. **Execution Events, Persistence & Scheduler Semantics (`automation_runs`, `tasks`, `execution_events`):**
   - Automations create real canonical `tasks` rows (`tasks.status` transitions `queued/todo -> done/failed/cancelled`) and `approval_requests` gates, tracking run states in `automation_runs` (`queued`, `waiting_approval`, `running`, `retrying`, `completed`, `failed`, `cancelled`, `dead_letter`) alongside MCP/Skill/Tool `execution_events` (`mcp.server.state_changed`, `skill.loaded`, `skill.write.applied`, `tool.invocation.*`) and executing through `CeoOrchestrator`, `AsyncOrchestrator`, and `SubagentManager`.
   - Scheduled/interval/cron evaluation explicitly carries `executionScope: "in_app_while_running"` (evaluates while AtelierOS is active; no background OS daemon installed).

---

## 9. Phase 9 Extensions (Unified Agent Workbench, Checker Review, Projects Git & Spatial Projector Bindings)

1. **Tauri Settings & Fail-Closed Test Guard ([lib.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs), [desktopBridge.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/platform/desktopBridge.ts)):**
   - Added `"atelier.projectorBindings.v1"` to `ALLOWED_SETTING_KEYS` and exposed generic `getDesktopSetting` / `setDesktopSetting` helpers over existing `db_get_setting` / `db_set_setting` (requiring no SQLite `v9` migration).
   - Added startup `validate_isolated_launch_guard()` returning process exit code `78` whenever `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` lacks valid non-host `ATELIEROS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER` paths.
2. **Phase 9 Tauri IPC & Sidecar Surface:**
   - **Tauri Commands (`lib.rs`):** `workspace_git_status(workspaceRoot)` (canonicalized read-only Git branch/HEAD/status/diff with `StreamRedactor`), `orchestrator_request_review(taskId, objective?, reviewerAgentId?, approvalMode?)`, `db_get_team_task_meta(taskId)`.
   - **Python Sidecar Endpoint (`python_engine/main.py`, `delegation_service.py`):** `POST /api/orchestrator/tasks/{task_id}/request-review` invoking `DelegationService.request_independent_review(...)`.
3. **Checker Review & Spatial Contracts (`orchestration.ts`, `phase6_store.rs`):**
   - **Independent Checker Output (`team_tasks_meta.evidence_json` + `execution_events`):** Persists structured `"checkerReview"` (`verdict: "PASS" | "FAIL"`, `insufficientEvidence`, `reviewerAgentId`, `findings[]`, `evidenceRefs[]`, `checkedAt`) without altering worker `ownerAgentId`/`resultSummary`/`artifactsJson`; emits `task.review.completed`.
   - **Memory Enum Alignment (`MemoryWorkspace.tsx`, `phase6_store.rs`):** Direct memory authoring enforces Rust `ALLOWED_MEMORY_CATEGORIES` (`architecture_decision`, `technical_convention`, `project_fact`, `user_preference`, `environment_knowledge`, `workflow_lesson`, `troubleshooting_knowledge`, `agent_operating_knowledge`, `explicit_instruction`), valid `sourceType: "explicit_user_instruction"`, and deterministic `scopeId` resolution.
   - **Projector Source Binding (`ProjectorSourceBinding`):** Keyed by stable display/furniture ID (`wall_screen` / `projector_screen`) with `{ screenId, sourceKind, agentId?, sessionId?, taskId?, projectRoot?, label, readOnly }` synced identically across 3D (`AtelierEngine.ts`, `RoomBoards.ts`) and 2D (`OfficeScene.ts`, `Office2DRenderer.ts`, `hitTest.ts`).
