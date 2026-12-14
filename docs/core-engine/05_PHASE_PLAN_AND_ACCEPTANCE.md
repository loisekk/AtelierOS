# 05 — AtelierOS Core Engine Ranked Phase Plan & Acceptance Backlog

- **Plan Scope:** Phases `0–8` (`Milestone 1 = Phases 0–4`; `Milestone 2 = Phases 5–8`)
- **Date:** 2026-12-13
- **Governing Rule:** Execute one small, reviewable, tested increment at a time. Run before/after tests and update repo docs + Obsidian notes after each increment.

---

## Milestone 1 — Core Foundation (Phases 0–4)

*Definition of Done for Milestone 1:* A user configures an API provider securely, creates an agent, launches a real coding CLI (`OpenCode`, `Gemini CLI`, or `Antigravity CLI`) in a supervised process/ConPTY session, sends a task, sees real streamed structured events + terminal output, handles an exact-action approval gate, stops the agent cleanly without orphans, and reopens persisted history across app restart — while existing 2D/3D office, TopBar, and Store/GitHub installer regressions remain green.

### Phase 0 — Full Repository Audit & Architecture Lock (`COMPLETED` with docs in `docs/core-engine/`)
- [x] Verify git branch/worktree, manifests, IPC surface, persistence DB, Python sidecar, local CLIs, baseline tests, and smoke telemetry.
- [x] Lock ADRs (`ADR-0001` through `ADR-0005`), Security Threat Model, Performance Baseline, Contracts, and Obsidian Vault mirror (`<vault>/AtelierOS/`).
- **Pre-Phase 1 Operator Prerequisites (Tracked):**
  - Confirm git strategy for uncommitted Store v1.2.2 parity changes before starting Phase 1 code edits.
  - Restore Visual Studio C++ Build Tools (`link.exe`) + Windows SDK locally (or validate CI Rust runner) before editing `src-tauri/`.

### Phase 1 — Provider Registry, OS Credential Vault & LLM Gateway (`COMPLETED` — `2026-12-13`)
| Rank | Task ID | Small Increment | Depends On | Key Files / Modules | Acceptance Criteria |
|---|---|---|---|---|---|
| 1 | `P1-01` | **[x] Persistence Integrity & `v2` Migration Foundation:** Verified `checksum` + `item_count` on `db_bootstrap`, guarded intentional empty custom workspaces, added idempotent `v2` SQLite migration + verified non-overwriting `VACUUM INTO` snapshot (`schema_migrations`, `provider_configs`) | Phase 0 | `src-tauri/src/migrations.rs`, `src-tauri/src/lib.rs`, `desktopBridge.ts`, `starter-persistence-smoke.ts` | Preserves all `293` Starter Workspace v1 items + settings; corrupt checksum triggers backup recovery; Rust + `test:starter` pass (`PASS`) |
| 2 | `P1-02` | **[x] OS Credential Vault in Rust:** Store/mask/delete API keys via Windows Credential Manager (`advapi32` `CredWriteW`/`CredReadW`/`CredDeleteW`); write-only/masked IPC (`vault_set_provider_secret`, `vault_delete_provider_secret`, `vault_status`) | `P1-01` | `src-tauri/src/vault.rs`, `lib.rs` | Plaintext secret never leaves Rust to JS, never touches SQLite/logs; live Windows Credential Manager roundtrip + binary DB scan pass (`PASS`) |
| 3 | `P1-03` | **[x] Python `ProviderGatewayService` (`router.py` evolution):** Added all 10 providers (OpenAI, Anthropic, Gemini API, DeepSeek, Groq, OpenRouter, Ollama, LM Studio, vLLM, OpenAI-compat); capability testing; SSRF/DNS/redirect endpoint guard; single retry owner (`Retry-After`); usage/cost source tracking | `P1-02` | `python_engine/endpoint_security.py`, `gateway_types.py`, `provider_service.py`, `router.py`, `test_gateway_p1_03.py` | Deterministic mock HTTP suite (`test_gateway_p1_03.py`) PASS; live OpenRouter connection (`434` models) + streaming (`ttft_ms: 869.0 ms`) PASS |
| 4 | `P1-04` | **[x] Private Sidecar Supervision & Auth Bridge:** Lazy-start `python_engine` from Rust with CSPRNG 256-bit `ATELIER_GATEWAY_TOKEN` + scoped `ATELIER_UI_WS_TOKEN`, Win32 Job Object `KILL_ON_JOB_CLOSE`, `1 MB` body limit, `0.99 s` lazy-import bootstrap | `P1-01` | `src-tauri/src/sidecar.rs`, `python_engine/main.py`, `useGateway.ts`, `test_sidecar_p1_04.py` | Unauthorized HTTP/WS returns `401`; closing Tauri terminates sidecar with `0` orphans (`17/17` Rust tests + `test_sidecar_p1_04.py` PASS) |
| 5 | `P1-05` | **[x] Provider Settings UI & Gateway Removal of Fake States:** Added `Providers & Vault` tab in Settings + Vault key controls + Test Connection / Model Discovery / Capability & Fallback UI; replaced `LeftPanel` `"Online"` theater; removed `AgentModal` `glm-4`/discarded `apiKey` trap; unified `models.ts`; added explicit disconnected errors in `useGateway.ts`/`App.tsx` | `P1-03`, `P1-04` | `ProviderSettingsSection.tsx`, `providerGateway.ts`, `AgentModal.tsx`, `LeftPanel.tsx`, `models.ts`, `App.tsx`, `test-provider-gateway-p1-05.ts` | Typecheck, ESLint (`0` warnings), all `11` Bun tests, `validate-2d-layout.py`, Playwright UI/2D/3D regressions PASS |

### Phase 2 — Real CLI Adapters, Process Supervisor & ConPTY Terminal
| Rank | Task ID | Small Increment | Depends On | Key Files / Modules | Acceptance Criteria |
|---|---|---|---|---|---|
| 6 | `P2-01` | **Rust Native Runtime Supervisor + Workspace Containment:** Binary allowlist probe, `Command` argument-array runner, canonicalized `workspaceRoot` symlink guard, minimal child env allowlist, Windows Job Objects (`KILL_ON_JOB_CLOSE`), crash recovery | `P1-04` | `src-tauri/src/runtime_supervisor/` | Injection & traversal security tests fail closed; killing test parent terminates nested child process tree |
| 7 | `P2-02` | **Windows ConPTY Adapter + Coalesced Streaming + Redaction:** Add ConPTY (`CreatePseudoConsole` / `portable-pty`), resize/input/output, regex + vault secret redaction, `<= 15 Hz` coalesced channel, bounded `2 MiB` ring + transcript rotation | `P2-01` | `src-tauri/src/runtime_supervisor/pty.rs`, redactor | Interactive shell/CLI resize works; `10,000`-line burst stays within UI latency budget and preserves responsive 3D panning; redacted secret test passes |
| 8 | `P2-03` | **`OpenCodeAdapter` (POC — CLI JSON/ACP First):** Implement `RuntimeAdapter` contract via `opencode run --format json` / `opencode acp`, session continuation (`-s`/`-c`), capability probe, normalization to `RuntimeEvent<T>` | `P2-01` | `python_engine/adapters/opencode.py` | Mock binary + live local `opencode 1.19.6` integration run executes prompt, streams structured events, stops cleanly |
| 9 | `P2-04` | **`GeminiCliAdapter` & `AntigravityCliAdapter`:** Implement `gemini --acp` (clean `not_installed` state on missing binary) and `agy acp --stdio --process-per-session` + `-p --output-format stream-json` | `P2-03` | `python_engine/adapters/gemini.py`, `antigravity.py` | Contract tests pass against ACP fixtures; live `agy 1.5.30` probe/execution works; missing `gemini` reports structured `not_installed` + install link |
| 10 | `P2-05` | **Terminal UI + History Persistence + Packaging Gate:** Virtualized ANSI terminal component bound to `sessionId`, `agent_sessions` / `process_runs` / `execution_events` SQLite `v3` tables, crash-safe reload; resolve packaged Python sidecar + Store/NSIS bundling strategy; deprecate `client/atelier-planner/server/` | `P2-02`, `P2-04` | Frontend terminal component, `src-tauri/`, `packaging/` | Close & reopen AtelierOS restores prior session transcript & exited status with zero orphan processes |

### Phase 3 — Agent Lifecycle & Orchestrator
| Rank | Task ID | Small Increment | Depends On | Key Files / Modules | Acceptance Criteria |
|---|---|---|---|---|---|
| 11 | `P3-01` | **Persistent Agent & Task Schema + State Machine:** Canonical lifecycle (`draft..archived`) with explicit transitions, startup reconciliation (crashed/stale `working` -> `exited`/`failed`), stable `agentId`/`runId`/`sessionId` | `P2-05` | `src-tauri/`, `python_engine/lifecycle.py` | Restarting app after unclean termination reconciles stale running agents accurately |
| 12 | `P3-02` | **Async Orchestrator, Direct Dispatcher & LangGraph Split:** Decouple `main.py` WS loop from running tasks; direct dispatcher for simple CLI prompts; checkpointed LangGraph only for multi-step/approval flows; fix lazy Docker connections in `graph.py` | `P3-01` | `python_engine/main.py`, `graph.py`, `orchestrator.py` | Multiple agents run concurrently without freezing WebSocket comms or requiring Redis/Qdrant/Neo4j |
| 13 | `P3-03` | **Exact-Action Approval Gate, Budgets & Circuit Breakers:** Implement `approval_requests` (`actionDigest` single-use verification), token/step/hop budgets, repeated-error loop breaker, and verifier step for code tasks | `P3-02` | `python_engine/policy.py`, `approvals.py` | Approving action A cannot authorize action B; exceeding loop/budget threshold halts run cleanly with audit event |

### Phase 4 — Real Inspector, Anchored Terminals & Room Projectors
| Rank | Task ID | Small Increment | Depends On | Key Files / Modules | Acceptance Criteria |
|---|---|---|---|---|---|
| 14 | `P4-01` | **Left Operational Navigation & Real Agent Roster:** Progressive LeftPanel additions (`Agents`, `Processes`, real status badges), matching `index.css`/`pixel-theme.css` tokens | `P3-01` | `LeftPanel.tsx`, workspace views | Clicking any 2D agent, 3D character, or LeftPanel agent selects the same real `Agent` state |
| 15 | `P4-02` | **Right Selected-Agent Inspector (Progressive Disclosure):** Identity, Health, Separate `API Gateway` vs `CLI Runtime` readout, Live Tool Activity + Approve/Deny inline controls, Capability-gated toolbar buttons (`Interrupt`, `Stop`, `Restart`, disabled `Pause tools` when unsupported), Workspace/Budget section | `P3-03`, `P4-01` | `RightPanel.tsx`, inspector subcomponents | Unsupported adapter buttons show clear disabled tooltip; real tool approvals work inline; zero `"OODA Test"` mock in release |
| 16 | `P4-03` | **Anchored Multi-Terminal Pop-Outs & 3D Tether:** Multiple pinned/collapsed/focused floating terminals bound strictly to `(agentId, sessionId)`, camera-aware thin tether line to 3D agent (cleanly omitted in 2D), copy redacted transcript | `P2-05`, `P4-02` | Floating terminal manager + overlay | Open/focus/collapse 2 terminals while panning 3D office with `< 5%` FPS regression |
| 17 | `P4-04` | **Read-Only Room Projector Binding:** Bind `RoomBoards.ts` (`ProjectorSource`) to selectable live agent terminal or status board, `readOnly: true` by default with visible owner badge | `P4-03` | `RoomBoards.ts`, `SmartScreenRenderer.ts`, UI picker | Selecting room screen binds live read-only agent output; visual & 2D/3D/installer regression suite passes |

---

## Milestone 2 — Expanded Operations & Automation (Phases 5–8)

*Do not promote Milestone 2 screens into LeftPanel until Milestone 1 is verified end-to-end.*

| Phase | Core Deliverables & Acceptance Gate |
|---|---|
| **Phase 5 — Tasks, Inbox, Approvals & Process Monitor** | Left-rail `Tasks` board (`todo/queued/doing/blocked/review/done/failed/cancelled`), agent assignment, acceptance criteria; `Inbox` (`Ask me`, `Your Team`, `Everyone`, `Outside`); dedicated `Processes` timeline view & safe checkpoint retry. Gate: full inbox approval & task lifecycle persisted end-to-end. |
| **Phase 6 — Memory, Context Builder & Capabilities** | Local Markdown memory (`<app_data_dir>/memory/`) + SQLite `FTS5` search; provenance & shared-memory promotion review; `Capabilities` catalog (Skills, MCP servers, Plugins, Tools) passing one policy gate; verified context compaction & model-specific window limits. Optional Qdrant/Neo4j only after eval benchmarks justify them. |
| **Phase 7 — Bounded Sub-Agents & 3D Worker Entities** | Parent/child `Agent` workers (`parentAgentId`, `parentTaskId`, narrow workspace/tool scope, worktree/serialized edits, structured handoff verification). **Only here** add real 3D sub-agent bot visuals projected strictly from live child runtime state. |
| **Phase 8 — Automations, Integrations & Deep Observability** | Durable scheduled/context/webhook automations with quiet thresholds, idempotency, retries & dead-letter queue; scoped external connectors (`Integrations` tabs, HMAC webhook verification); full LLM -> route -> tool -> verification trace export (redacted). |
