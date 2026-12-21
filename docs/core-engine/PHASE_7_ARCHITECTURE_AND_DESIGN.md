# Phase 7 — Multi-Agent Collaboration, CEO Orchestration, Voice & Observability Architecture

- **Document ID:** `P7-01`
- **Branch:** `feat/core-engine-phase-7`
- **Baseline:** `P7-00_BASELINE_AUDIT.md` (Phase 6 `v6` preserved; zero Phase 8 automations; zero Phase 10 UI redesigns)
- **Database Schema Target:** SQLite **`v7`** (`core_engine_v7_multi_agent_teams`)
- **Primary Architecture References:** Hermes Agent (`delegate_task`, depth/concurrency caps, bounded summary), Munder Difflin (`HIVE.md`, shared task ledger, mailbox speech-acts + hop caps, single-committer isolation), DeepSeek Harness (`SubagentProvider` / `SubagentManager` / `packages/team` ownership seams), LangGraph (checkpointed root/subgraph supervisor), OpenAI Voice Agents (chained STT -> Agent -> TTS + optional Realtime seam)

---

## 1. Two Strictly Separated Execution Modes

| Dimension | **Mode A — User-Operated General Terminal** | **Mode B — AtelierOS-Managed Multi-Agent Execution** |
|---|---|---|
| **Trigger** | User opens a terminal tab and enters any shell command (`opencode`, `claude`, `agy`, `gemini`, `codex`, `git`, custom tools) | CEO or operator dispatches a managed agent/subagent task via Orchestrator |
| **Process Ownership** | Rust ConPTY + Windows Job Object running the user's configured interactive shell (`pwsh.exe` / `powershell.exe` / `cmd.exe`) | Rust Supervisor (`stdio_structured` ACP/NDJSON or `conpty`) or `ProviderGatewayService` LLM loop |
| **Executable Resolution** | Resolved by the user's shell from sanitized `PATH`; **never** installs/downloads/modifies external CLIs | Allowlisted registered runtime adapters or configured Gateway API providers |
| **Control & Tool Interception** | None over internal CLI tool calls; user controls stdin directly | Bounded `RunCapabilitySnapshot`, `PolicyEngine`, `ApprovalGateService` (`actionDigest`), budget & depth caps |
| **Observability** | OS process-tree detection, duration, RSS/CPU, plus read-only source-attributed CLI telemetry where supported (`Unknown` otherwise) | Full `subagent_activations`, `agent_messages`, `tasks`, `execution_events`, structured results, and Gateway/CLI usage attribution |
| **UI Labeling** | Explicitly labeled **`User Shell (Unmanaged CLI)`** | Explicitly labeled **`Managed Agent`** / **`Managed Subagent`** |

---

## 2. Root CEO Identity & Responsibilities

- **Canonical Root Identity:** One persistent root CEO agent record (`is_root = 1`, deterministic ID `agent-ceo-root` or adopted existing persistent CEO row linked to `ceo_desk`), never duplicated per UI surface.
- **Persistent Session:** Unified thread (`ceo-root-session-<agentId>`) stored in `agent_sessions` + `langgraph_checkpoints.db`, shared across text commands and Speak voice turns.
- **Decision Flow:**
  1. Simple queries, UI navigation, or single-step questions -> handled directly without spawning child workers.
  2. Multi-faceted / parallelizable / specialist requests -> CEO creates/updates canonical `tasks` (with DAG dependencies and write scopes), delegates via `DelegationService`, monitors completion/inbox escalations, verifies structured outputs + evidence, and synthesizes one unified response.
- **Security Ceiling:** CEO cannot self-approve destructive `ApprovalRequest`s, widen child capability envelopes beyond `parent_allowed ∩ child_profile_allowed`, skip `actionDigest` gates, or auto-commit/push user changes.

---

## 3. Centralized Subagent Manager & Activation Lifecycle (`P7-02`)

Replaces fragmented spawning with one canonical **`SubagentManager`** (`python_engine/subagent_manager.py`) backed by pluggable **`SubagentProvider`** implementations (`ManagedCliSubagentProvider`, `GatewayLlmSubagentProvider`) and Rust SQLite persistence (`subagent_activations`):

```text
created -> queued -> starting -> running
                                   |-- waiting_for_input
                                   |-- waiting_for_approval
                                   |-- blocked
                                   v
                               completing -> completed | failed | cancelled | interrupted | timed_out
```

- **Strict State Separation:** `subagent_activations.status` tracks activation execution independently from `tasks.status` (`todo..cancelled`) and `agents.state` (`draft..archived`).
- **Fresh Child Context Contract:** Children receive ONLY objective, task details, acceptance criteria, constraints, project instructions, approved `project`/`shared`/own-`agent_private` memories, matched skills, allowed capabilities, workspace scope, and output JSON schema. Parent transcript and sibling private memories are excluded.
- **Limits Enforced in Runtime:**
  - `max_spawn_depth = 1` default (user-configurable up to `2`); enforced in Rust + Python before queueing.
  - `DEFAULT_MAX_CONCURRENT_AGENTS = 2` (aligned with measured `3.37 GB` two-OpenCode process-tree RSS); excess requests queue deterministically.
  - Global delegation kill switch (`delegation_enabled`).
  - Idempotent activation creation via `idempotency_key`.
  - Startup timeout, execution timeout, inactivity heartbeat monitoring, and descendant cancellation propagation (`cancel_descendants`).

---

## 4. Team Task Board, Mailbox & Verification (`P7-03`, `P7-04`)

- **Canonical Task Reuse:** Extends Phase 5 `tasks` (`team_id`, `root_agent_id`, `assigned_workspace`, `write_scope_json`, `expected_output_schema_json`, `evidence_json`, `revision`, `claimed_by_activation_id`, `claimed_at`, `lease_expires_at`).
- **Optimistic Claim & Dependencies:** Rust `phase7_store.rs` enforces `WHERE id = ? AND revision = ?` on task claim/release/reassign; Phase 5 DAG cycle detection prevents cyclic dependencies and blocks dispatch until upstream dependencies reach `done`.
- **Durable Mailbox (`agent_messages`):**
  - Traceable sender/recipient/root/task/activation IDs, `idempotency_key`, `message_type` (`task_handoff`, `clarification_request`, `progress_update`, `completion_delivery`, `failure_report`, `escalation`, `direct_message`, `reply`), redacted `payload_json`, `delivery_state` (`pending`, `delivered`, `acknowledged`, `failed`, `expired`), `retry_count`, and anti-livelock `hops` counter (`max_hops = 6`).
  - Backend ancestry authorization rejects unauthorized cross-tree messages (`403`).
- **Structured Result Verification:** Worker results conform to `{status, summary, artifacts, files_changed, tests, evidence, blockers, risk_notes, usage}`. Invalid outputs get bounded correction attempts (max `1` retry by default). Parent/verifier checks file changes and test exit codes before accepting completion.

---

## 5. Safe Workspace & Windows Git Worktree Isolation (`P7-05`)

- **Pre-Dispatch Inspection:** Always inspects `git status --porcelain` and untracked files before selecting isolation mode.
- **Modes (`workspace_leases`):**
  1. `read_only_shared`: Read-only inspection/review workers share the canonical workspace root safely.
  2. `worktree_isolated`: On clean Git repos, creates an isolated `git worktree` in a canonicalized non-escaping path; verified on Windows (handling junctions, locked `.git/index.lock`, interrupted cleanup).
  3. `exclusive_write_lease` / `serialized`: When the user's working tree contains uncommitted edits, AtelierOS **never** discards or blindly copies them; concurrent write tasks either acquire non-overlapping `write_scope_json` folder/file leases or serialize via task dependencies.
- **Integration Gate:** Children never auto-merge, auto-commit, or push; parent inspects diff/conflicts/tests and surfaces patch readiness to the user.

---

## 6. General-Purpose Terminal & Provider-Neutral Telemetry (`P7-06`)

- **General Shell Adapter (`"shell"`):** Rust `discovery.rs` / `process.rs` adds an allowlisted interactive Windows shell launcher (`pwsh.exe` -> `powershell.exe` -> `cmd.exe` from trusted OS paths, canonicalized `workspaceRoot`, sanitized user `PATH` preserving non-Atelier env, zero `ATELIER_*` secrets).
- **Four Separate Usage Measurement Contracts (`usage_telemetry.py`):**
  1. **Session Consumption:** `inputTokens`, `outputTokens`, `reasoningTokens`, `cachedInputTokens`, `cacheWriteTokens`, `totalTokens`, `costUsd`, `model`, `sessionId`, `durationMs`
  2. **Context Window:** `contextUsedTokens`, `contextCapacityTokens`, `contextRemainingTokens`, `compacted`
  3. **Provider Plan Quota:** `buckets[]` (`window`, `remainingFraction`, `resetTime`, `planName`)
  4. **Monetary / Account Usage:** `spendUsd`, `balanceUsd`, `billingSource`, `localBudgetLimitUsd`
- **Registered Usage Providers (Honesty First):**
  - `GatewayUsageProvider`: reads `usage_ledger` (accurate Gateway API counts; official account balance `Unknown` unless provider API exposes it; separate `localBudgetLimitUsd`).
  - `AntigravityUsageProvider`: runs read-only `agy usage --json` (version-checked, cached, rate-limited; unavailable when using raw Gemini API key).
  - `OpenCodeUsageProvider`: runs read-only `opencode session list --format json` / `opencode export <id>` / stats where supported; account quota explicitly **`Unknown`**.
  - `ClaudeCodeUsageProvider`, `CodexUsageProvider`, `GeminiCliUsageProvider`: conservative version/session detection; reports **`Unknown`** / documented interactive limitation rather than scraping auth files or injecting commands into active user PTYs.
  - `GenericProcessUsageProvider`: tracks PID tree, duration, CPU/RSS; tokens/quota = **`Unknown`**.
- **TopBar Compact Indicator:** Single lightweight chip near existing TopBar controls displaying active model/session count, reported usage, quota reset freshness, and click popover (no TopBar layout redesign).

---

## 7. CEO Voice Interaction (`P7-07`)

- **WebView2 Microphone Gate (`lib.rs`):** `tauri::Builder::on_permission_request` denies `PermissionKind::Microphone` by default and opens (`Default` prompt or user-authorized capture) **only** when `voice_arm_microphone(true)` is invoked by an explicit `Speak` button click. Audio tracks are released immediately on stop/cancel.
- **State Machine:** `idle -> requesting_microphone -> listening -> transcribing -> thinking -> delegating -> speaking -> interrupted | error`.
- **Chained Core + Realtime Seam (`voice_service.py`):**
  - **STT:** OpenAI `gpt-4o-transcribe` / `whisper-1` (with Hindi/English/Hinglish code-switching & AtelierOS technical prompt hints) or browser `SpeechRecognition` local fallback.
  - **Reasoning:** Routes strictly through the root CEO session (`CeoOrchestrator`) with full approvals/capabilities intact.
  - **TTS:** OpenAI `gpt-4o-mini-tts` / `tts-1` or Web `SpeechSynthesis` local fallback, with instant stop/barge-in (`interrupted`).
  - **Optional `RealtimeVoiceProvider`:** Clean interface seam without making Realtime mandatory.
  - **Privacy & Telemetry:** Raw audio is never saved to disk by default; `sttUsage`, `llmUsage`, `ttsUsage` logged separately; external audio processing disclosed before use.

---

## 8. Agent Name Labels, Hover Preview & Click-to-Pin (`P7-08`)

- **Spatial Identity Contract (`agentBadgeModel.ts`):**
  - Badges appear **only** on registered agent identities (`runtimeAgents` or linked staff agents, never ordinary non-agent props).
  - Default collapsed badge: derived initials (`Clara Diana` -> `CD`, deterministic disambiguation on duplicate names, keyed by stable `agent.id`) + live status indicator dot.
  - Hover over badge/agent/workstation: smoothly expands badge to full name (`Clara Diana`) and displays temporary preview in `RightPanel` (status, active task, active session/terminal, adapter, model).
  - Mouse leave: collapses badge back to initials and restores previously pinned selection in `RightPanel`.
  - Click: pins agent persistently in `RightPanel` with direct links to its task, terminal, and Inspector.
  - **2D/3D Parity:** Implemented in both `AtelierEngine.ts` (projected lightweight HTML/CSS overlay badges synchronized on render/camera updates with zero 3D geometry edits) and `OfficeScene.ts` / `AgentSprite.ts` (Phaser floating initials pill + hover expand with zero 2D layout edits).

---

## 9. SQLite `v7` Forward-Only Schema (`migrations.rs`)

- **`LATEST_SCHEMA_VERSION = 7`** (`core_engine_v7_multi_agent_teams`), preserving all `v1..v6` tables, FTS5 indexes, and `293` Starter Workspace v1 items.
- **Extended Tables:** `agents` (`is_root`, `root_agent_id`, `depth`, `role_profile_id`, `delegation_policy_json`, `usage_budget_json`), `tasks` (`team_id`, `root_agent_id`, `assigned_workspace`, `write_scope_json`, `expected_output_schema_json`, `evidence_json`, `revision`, `claimed_by_activation_id`, `claimed_at`, `lease_expires_at`).
- **New Normalized Tables:** `role_profiles`, `subagent_activations`, `agent_messages`, `workspace_leases`, `usage_ledger`, `cli_quota_snapshots`.

---

## 10. Phase 7 `RuntimeEvent` Extensions (`execution_events`)

- `agent.activation.created` / `agent.activation.started` / `agent.activation.waiting` / `agent.activation.completed` / `agent.activation.failed` / `agent.activation.cancelled` / `agent.activation.interrupted` / `agent.activation.timed_out`
- `agent.message.created` / `agent.message.delivered` / `agent.message.acknowledged` / `agent.message.failed`
- `delegation.requested` / `delegation.accepted` / `delegation.rejected` / `delegation.completed`
- `team.task.claimed` / `team.task.reassigned` / `team.task.completed` / `team.task.blocked`
- `agent.usage.updated` / `agent.budget.warning` / `agent.budget.exhausted`
- `voice.session.started` / `voice.session.transcribed` / `voice.session.completed` / `voice.session.interrupted` / `voice.session.failed`

All payloads are bounded (`<= 16 KiB`), redacted in Rust/Python, and exclude raw audio, API keys, and CLI credentials.
