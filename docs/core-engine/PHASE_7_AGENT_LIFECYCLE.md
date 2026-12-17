# Phase 7 — Agent Identity & Subagent Activation Lifecycle (`P7-02`)

- **Scope:** Root CEO identity, `role_profiles`, centralized `SubagentManager`, `SubagentProvider` contracts, activation lifecycle state machine, fresh child context assembly, bounded concurrency/depth limits, and durable crash reconciliation.
- **Database Schema:** SQLite `v7` (`migrations.rs`, `phase7_store.rs`).

---

## 1. Root CEO Identity & Anti-Duplication

- **Canonical Root Agent (`agent-ceo-root`):** Provisioned via Rust `ensure_root_ceo_agent()` (or adopting an existing root/CEO row) in `agents` with `is_root = 1`, `root_agent_id = id`, and `depth = 0`.
- **Single User-Facing Session:** All text turns and Speak voice turns route through one shared CEO coordinator (`CeoOrchestrator` in `python_engine/ceo_orchestrator.py`), using session `ceo-root-session-<agentId>` rather than spinning up separate disconnected agent instances per frontend surface.
- **Security Ceiling:** The CEO cannot approve its own `ApprovalRequest` items, widen child capability snapshots beyond `parent_allowed ∩ child_profile_allowed`, bypass `actionDigest` verification, or auto-commit/push user changes.

---

## 2. Subagent Identity & Role Profiles (`role_profiles`)

Each child activation links one stable `agents` record to a dedicated row in `subagent_activations`:

| Field / Column | Responsibility |
|---|---|
| `id` (`activation_id`) | Unique activation run ID |
| `parent_agent_id` | Direct caller (`agent-ceo-root` or level-1 parent when configured depth = 2) |
| `root_agent_id` | Root coordinator (`agent-ceo-root`) |
| `child_agent_id` | Stable child identity in `agents` with `depth = parent.depth + 1` |
| `role_profile_id` | Selected `role_profiles` entry (`researcher`, `engineer`, `reviewer`, `tester`, `documentation_agent`, or user-configured profile) |
| `task_id` | Linked canonical Phase 5 `tasks.id` |
| `run_id`, `session_id` | Isolated runtime run and session IDs |
| `workspace_root`, `lease_id` | Canonicalized workspace / worktree / write-scope lease reference |
| `capability_snapshot_id` | Frozen intersection `RunCapabilitySnapshot` ID |
| `provider_id`, `adapter_id`, `model` | Explicitly selected execution runtime |
| `idempotency_key` | Unique deduplication key preventing duplicate child dispatches |

Role profiles do **not** bypass capability profiles; every child still runs through `intersect_capability_profiles(parent, child, child_agent_id=...)` and `_strictest_approval(...)`.

---

## 3. Activation State Machine

Activation state is strictly separated from `tasks.status` and `agents.state`:

```text
created -> queued -> starting -> running
                                   |-- waiting_for_input
                                   |-- waiting_for_approval
                                   |-- blocked
                                   v
                               completing -> completed | failed | cancelled | interrupted | timed_out
```

Implemented transitions are enforced deterministically in `phase7_store.rs` (`create_subagent_activation`, `transition_subagent_activation`). Startup recovery (`reconcile_stale_subagents` invoked during `migrations::apply_migrations` and supervisor bootstrap) marks orphaned non-terminal `queued`/`starting`/`running`/`waiting_*`/`completing` activations as `interrupted` so stale records never falsely display as `running` after process restarts.

---

## 4. Fresh Child Context & Resource Limits

- **Bounded Child Context (`subagent_manager.py` + `context_assembler.py`):** Children never inherit the parent's full chat transcript or other agents' `agent_private` memories. Each child receives only its objective, acceptance criteria, constraints, approved `project`/`shared`/own-`agent_private` memories, matched skills, intersected capability snapshot, workspace scope, and structured output JSON schema (`REQUIRED_RESULT_FIELDS`).
- **Enforced Runtime Limits:**
  - `DEFAULT_MAX_SPAWN_DEPTH = 1` (children are leaves by default; max configurable depth `MAX_CONFIGURED_SPAWN_DEPTH = 2`).
  - `DEFAULT_MAX_CONCURRENT_CHILDREN = 2` (matched to measured multi-CLI ~3.37 GB RSS safety envelope).
  - Global delegation kill switch (`delegation_enabled` setting).
  - Startup (`DEFAULT_STARTUP_TIMEOUT_S = 30.0`), execution (`DEFAULT_CHILD_TIMEOUT_S = 180.0`), inactivity heartbeat (`DEFAULT_HEARTBEAT_INTERVAL_S = 5.0`), and cascading `cancel_descendants`.
  - Managed CLI children always spawn through Rust Supervisor RPC + Windows ConPTY / Job Objects, never unmanaged from Python.
