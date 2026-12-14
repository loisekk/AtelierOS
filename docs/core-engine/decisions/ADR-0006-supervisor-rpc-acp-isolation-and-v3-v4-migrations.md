# ADR-0006: Supervisor Private RPC, Per-Agent ACP Isolation, and SQLite v3/v4 Migration Split

- **Status:** Accepted (Phase 2 Architecture Lock)
- **Date:** 2026-12-14
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md), [ADR-0002](ADR-0002-persistence-and-migrations.md), [ADR-0004](ADR-0004-cli-adapters-and-pty-supervision.md), [ADR-0005](ADR-0005-security-and-ipc-trust-model.md)

---

## Context

Phase 1 delivered SQLite `v2` (`schema_migrations`, `provider_configs`), Windows Credential Manager (`vault.rs`), `ProviderGatewayService` (`provider_service.py`), and lazy Python sidecar supervision (`sidecar.rs` with 256-bit `ATELIER_GATEWAY_TOKEN` + `ATELIER_UI_WS_TOKEN`).

Moving into Phase 2 (Real CLI Runtime & Windows Process Supervision) and Phase 3 (Multi-Agent Orchestration) requires resolving four concrete implementation questions:
1. How the Python Core Engine asks Rust to spawn, stream, resize, interrupt, and terminate child CLI processes without giving React raw process control or weakening sidecar auth.
2. Whether `opencode acp` / `agy acp` should run one shared CLI process across all agents or one isolated process per logical session.
3. How SQLite migrations `v3` and `v4` should order foreign keys between `agents`, `agent_sessions`, `process_runs`, `tasks`, `approval_requests`, and `execution_events`.
4. How Rust implements Windows Job Objects + ConPTY (`CreatePseudoConsole`) without introducing unmaintained or non-atomic PTY crates.

---

## Decision

1. **Private Authenticated Rust Supervisor RPC (`X-Atelier-Supervisor-Token`)**
   - Rust embeds an internal loopback HTTP/NDJSON supervisor RPC server (`127.0.0.1:<ephemeral_port>`) spawned lazily with the Python sidecar, authenticated by a separate CSPRNG 256-bit `ATELIER_SUPERVISOR_TOKEN` passed strictly via `python_engine` child environment (never exposed to WebView JS or CLI children).
   - Python runtime adapters call Rust supervisor endpoints to:
     - Probe installed CLIs (`GET /supervisor/clis`)
     - Canonicalize/validate workspaces (`POST /supervisor/workspace/canonicalize`)
     - Spawn supervised `stdio_structured` or `conpty` child processes (`POST /supervisor/processes/spawn`)
     - Write stdin/resize/interrupt/terminate (`POST /supervisor/processes/{sessionId}/{stdin,resize,interrupt,terminate}`)
     - Poll or stream coalesced buffered chunks (`GET /supervisor/processes/{sessionId}/events?cursor=...` or local SSE/WS)
     - Execute canonical SQLite state transitions and bounded redacted `execution_events` appends through Rust's single SQLite writer lock (`POST /supervisor/db/...`).

2. **Dedicated Process-Per-Agent-Session Isolation for ACP CLIs**
   - Even though `opencode acp` can host multiple ACP sessions in one process, AtelierOS spawns **one dedicated supervised CLI process per active agent session** (`agy acp --stdio --process-per-session`, `opencode acp`, `gemini --acp`).
   - Rationale: Each agent owns an independent `workspaceRoot` containment boundary, minimal environment allowlist, Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), memory cap, and clean single-session crash/kill blast radius.

3. **Two-Step Forward-Only Migration Sequence (`v3` then `v4`)**
   - **Migration `v3` (Phase 2 scope):** Creates `agents` (minimal runtime identity), `agent_sessions`, `process_runs` (`task_id TEXT` nullable), and `execution_events`, plus indexes (`idx_agents_state`, `idx_sessions_agent`, `idx_runs_session`, `idx_events_agent_seq`, `idx_events_corr`, `idx_events_session_seq`).
   - **Migration `v4` (Phase 3 scope):** Expands `agents` (`ALTER TABLE agents ADD COLUMN ...` for `parent_agent_id`, `policy_profile`, `budget_profile`, `last_transition_reason`), and creates `tasks` and `approval_requests` plus `idx_tasks_owner_status`, `idx_approvals_decision`, `idx_approvals_agent`.
   - Every pending migration triggers a verified, non-overwriting `VACUUM INTO` backup before applying DDL.

4. **Native Zero-Crate Win32 ConPTY & Suspended-Launch Job Object Supervision**
   - `src-tauri/src/runtime_supervisor/` binds `kernel32` APIs directly via `extern "system"` (consistent with `vault.rs` and `sidecar.rs`), avoiding external `portable-pty` bloat and enabling `CREATE_SUSPENDED` -> `AssignProcessToJobObject` -> `ResumeThread` before a child process executes a single user-mode instruction.

5. **LangGraph Checkpoint Isolation**
   - When LangGraph checkpointing is active in Phase 3, Python stores workflow checkpoints in `<app_data_dir>/langgraph_checkpoints.db` with `LANGGRAPH_STRICT_MSGPACK=true` enabled rather than competing with Rust on `atelieros.db`.

---

## Consequences

- **Positive:** Zero `Cargo.lock` churn, atomic Job Object containment from instruction zero, zero SQLite lock contention between Rust and Python, clean foreign-key dependency graph between `v3` and `v4`, and full isolation between concurrent agent workspaces.
- **Negative / Trade-off:** Python -> Rust local loopback RPC adds ~0.2–0.5 ms per control call and requires draining pipe readers on `ClosePseudoConsole`; offset by Rust coalescing output chunks (`<= 15 Hz`) and persisting canonical transitions transactionally in Rust.

