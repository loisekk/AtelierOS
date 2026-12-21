# ADR-0007: Orchestrator Concurrency Caps, Single-Use Approval Digest Binding, and Verifier Evidence Rules

- **Status:** Accepted (Phase 3 Architecture Lock)
- **Date:** 2026-12-14
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md), [ADR-0002](ADR-0002-persistence-and-migrations.md), [ADR-0003](ADR-0003-provider-gateway-vs-cli-auth.md), [ADR-0005](ADR-0005-security-and-ipc-trust-model.md), [ADR-0006](ADR-0006-supervisor-rpc-acp-isolation-and-v3-v4-migrations.md)

---

## Context

Phase 3 turns AtelierOS into an asynchronous multi-agent orchestrator supervising real coding CLIs (`OpenCode`, `Gemini CLI`, `Antigravity`). This raises four concrete operational & safety decisions:
1. How many concurrent coding CLI agent sessions should run simultaneously by default on target desktop hardware (`16 GiB RAM`, Intel Core `i5-12450HX`, `RTX 3050 6 GB`)?
2. How the Python Core Engine persists LangGraph durable checkpoints alongside Rust's canonical `atelieros.db` without schema conflicts or `pickle` deserialization risk.
3. How ACP `session/request_permission` requests map into persistent `ApprovalRequest` rows without enabling blanket `allow_always` escalation or replay.
4. When a code-changing task may transition from `review` to `done`.

---

## Decision

1. **Calibrated Bounded Concurrency (`DEFAULT_MAX_CONCURRENT_AGENTS = 2`, Clamp `1..4`)**
   - `AsyncOrchestrator` enforces an `asyncio.Semaphore(max_concurrent)` defaulted to `2` (clamped `1..4`), an explicit queue cap (`DEFAULT_MAX_QUEUE_SIZE = 32`), and per-agent `asyncio.Lock` serialization.
   - Rationale: Phase 2 Windows ConPTY desktop benchmarks showed `2` simultaneous OpenCode process trees reaching `4,254 MB` median / `5,967.2 MB` peak RSS across `62` child processes on `16 GiB RAM`, while asyncio concurrency benchmarks (6 × 150ms tasks) scaled execution time from `1.048s` (`cap=1`) to `0.581s` (`cap=2`) and `0.372s` (`cap=3`). Keeping default `2` preserves headroom for WebView2 + 3D rendering (~`1.14 GiB`) cleanly.

2. **Direct CLI Dispatch vs Selective Durable LangGraph Split**
   - Single-turn agent tasks follow `User -> Task -> Selected Agent -> RuntimeAdapter -> Coding CLI` (`authContext = "cli_native"`) without inserting an extra LLM planning loop.
   - Multi-step checkpointed workflows run on LangGraph (`compile_durable_cognitive_app`) backed by `ProviderGatewayService` (`authContext = "gateway_api"`) and `SqliteCheckpointSaver` targeting a separate SQLite file (`<app_data_dir>/langgraph_checkpoints.db`, WAL mode) with `LANGGRAPH_STRICT_MSGPACK=true` (`JsonPlusSerializer(pickle_fallback=False)`). Rust remains sole owner of canonical `atelieros.db`.

3. **Single-Use `actionDigest`-Bound Approvals (Zero `allow_always`)**
   - `policy.py` evaluates explicit profiles (`read_only`, default `workspace_approve_writes`, `supervised_auto_edits`) across 7 explicit scopes (`fs_read`, `fs_write`, `shell_exec`, `network_egress`, `mcp_tools`, `external_integrations`, `projector_control`) and fails closed on workspace traversal and sensitive config paths (`.env`, `.git/hooks`).
   - `approvals.py` binds each `ApprovalRequest` via SHA-256 `actionDigest` to `(agentId, runId, sessionId, workspaceRoot, scope, toolKind, canonicalTargets, commandDigest, rawInputHash)` with explicit expiration (`expiresAt`). Approval consumption uses Rust SQLite atomic `db_consume_approval`, selecting strictly `allow_once` in ACP (`select_acp_permission_outcome`), never `allow_always`, and rejecting replays or mismatched digests/bindings.
   - Honest disclosure: ACP hooks (`acp_permission_hook`) enforce gating on emitted `session/request_permission` frames; headless stream modes and internal non-ACP CLI operations are explicitly disclosed as not per-call intercepted.

4. **Strict Sidecar `/health` Status Validation & Evidence-Based Completion Verification**
   - `sidecar.rs` requires HTTP `200 OK` from loopback `/health` probes (rejecting stale/unauthorized `401` listeners).
   - `verifier.py` checks exit status, git diff / artifact containment inside canonical workspace root, and safe argv-allowlisted test execution only when explicitly authorized (`authorize_test_run=True`), keeping tasks at `review` whenever required tests did not execute and marking `failed` when tests fail.

5. **Native CLI vs Gateway Usage Separation**
   - CLI-native token telemetry (`cliNativeUsage`) remains `None` (`usageKnown = false`) when omitted by upstream protocols and is never conflated with `ProviderGatewayService` API billing (`gatewayApiUsage`).

---

## Consequences

- **Positive:** Bounded RAM footprint on 16 GiB laptops, zero Rust/Python SQLite lock contention, cryptographic single-use protection against confused-deputy and replay attacks, and honest completion states.
- **Negative / Trade-off:** `LangGraph` checkpoints live in `langgraph_checkpoints.db` alongside `atelieros.db` rather than inside a single database file; direct single-turn tasks complete cleanly into `review` until verified rather than auto-promoting on CLI chat output alone.
