# Phase 7 — CEO Delegation, Team Task Board, Mailbox & Workspace Isolation (`P7-03`, `P7-04`, `P7-05`)

- **Modules:** `python_engine/ceo_orchestrator.py`, `python_engine/delegation_service.py`, `python_engine/team_board.py`, `python_engine/mailbox.py`, `python_engine/workspace_isolation.py`, `client/atelier-planner/src-tauri/src/phase7_store.rs`.

---

## 1. CEO Orchestration & Structured Output Verification (`P7-03`)

`CeoOrchestrator.handle_user_turn(...)` routes requests through one persistent session:

1. **Direct vs Delegated Decision:** Simple requests resolve directly without spawning child workers (`_should_delegate_heuristically` / explicit caller control). Complex multi-area tasks decompose into `DelegationTaskSpec` DAG nodes with explicit `depends_on`, `read_only` / `write_scope`, `requires_tests`, and `budget_tokens`.
2. **Resource Admission (`ResourceAdmissionController`):** Checks active child worker slots (`max_concurrent_workers = 2` default), host available physical RAM floor via Win32 `GlobalMemoryStatusEx` (`DEFAULT_MIN_FREE_RAM_MB = 768.0` MB), workspace leases, and root/global token budget before admitting workers. Excess tasks queue cleanly.
3. **Structured Output & Verification:** Worker outputs must satisfy all `REQUIRED_RESULT_FIELDS` (`status`, `summary`, `artifacts`, `files_changed`, `tests`, `evidence`, `blockers`, `risk_notes`, `usage`). Invalid JSON/schema outputs get bounded correction retries (`max_retries = 1` default). Claims asserting file edits or tests pass only when artifacts/diffs/exit codes corroborate them; partial worker failures preserve surviving evidence and never falsely claim full success.

---

## 2. Canonical Team Task Board (`P7-04`, `team_board.py`)

Instead of introducing a competing task table, Phase 7 extends Phase 5 `tasks`:

- **Optimistic Claims & Leases:** Rust `claim_team_task` / `release_team_task` enforce `WHERE id = ? AND revision = ?`, binding ownership (`claimed_by_activation_id`, `owner_agent_id`, `claimed_at`, `lease_expires_at`) and preventing dual simultaneous claims under race conditions.
- **DAG Dependency & Cycle Guard:** `detect_dependency_cycle` rejects cycles prior to dispatch and holds dependent tasks until upstream tasks reach `done`.

---

## 3. Durable Agent-to-Agent Mailbox (`P7-04`, `mailbox.py`)

`agent_messages` stores traceable inter-agent speech acts:

- **Validated Routing:** Rust verifies sender, recipient, and shared ancestry (`root_agent_id`); unauthorized cross-tree messages fail closed (`403`).
- **Delivery & Anti-Livelock Guarantees:** Supports `idempotency_key` deduplication, explicit delivery states (`pending -> delivered -> acknowledged` plus `failed`/`expired`), retry tracking, secret redaction before SQLite persistence, and a strict `max_hops = 6` anti-ping-pong cap.
- **CEO Context Efficiency:** Event-driven async waiters (`asyncio.Event`) wake waiting parents on high-signal messages (`clarification_request`, `completion_delivery`, `failure_report`, `escalation`, `task_handoff`) while granular transcripts remain in Inspector storage.

---

## 4. Safe Workspace & Windows Git Worktree Isolation (`P7-05`, `workspace_isolation.py`)

1. **Git Inspection First:** Runs `git rev-parse --is-inside-work-tree`, `HEAD`, and `git status --porcelain=v1` inside canonicalized `workspaceRoot`.
2. **Isolation Mode Selection:**
   - **Read-only (`read_only_shared`):** Inspection/research workers share canonical workspace safely.
   - **Clean Git Repo (`worktree_isolated`):** Creates an isolated Windows Git worktree inside a canonicalized non-escaping path, handling `.git` lock checks and safe cleanup after completion/cancellation.
   - **Dirty Working Tree Protection:** When user uncommitted edits or untracked files exist, AtelierOS **never** discards or copies them blindly into stale worktrees; write tasks use `validate_write_scopes` (canonical path containment blocking `..` / junction escapes) + exclusive/scoped `workspace_leases` serialization in SQLite `v7`.
3. **Human Integration Gate:** Child changes stay in patches/branches for parent diff/test inspection; auto-commit and push remain disabled unless explicitly authorized.
