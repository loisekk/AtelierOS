# Phase 6 — Implementation Report: Memory & Capability Core

- **Date:** 2026-12-15
- **Target Branch:** `feat/core-engine-phase-6` (branched from `0caa4e1` with frozen uncommitted Phase 5 carry-over preserved; zero git commits or pushes executed)
- **Schema Target:** SQLite `v6` (`core_engine_v6_memory_capabilities`, `ENABLE_FTS5=1`)
- **Host Database Safety:** `%APPDATA%\com.atelieros.desktop\atelieros.db` remained **100% untouched** (`151,552` bytes, SHA-256 `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`, schema `v3`). All tests and benchmarks ran under isolated temp `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER`.

---

## 1. Feature Classification Matrix (Honest Status Accounting)

| Capability / Component | Implementation Status | Verification Evidence |
|---|---|---|
| **SQLite `v6` Schema & Non-Destructive Upgrade (`v1..v5 -> v6`)** | **Implemented and verified** | `phase6_store.rs::upgrades_from_v1_v2_v3_v4_and_v5_to_v6_preserving_starter_data` + isolated desktop boot on clone of real `v3` DB (`11 -> 44` tables+FTS structures, `293` starter items + `9` employees preserved) |
| **Long-Term Semantic Memory (`memories`, `memory_revisions`, `memory_candidates`, scopes, optimistic concurrency, anti-self-approval)** | **Implemented and verified** | `phase6_store.rs` + `test_memory_p6_02.py` (cross-agent/cross-project blocking, stale `revision`/`hash` conflict rejection, `change_digest` binding, anti-self-approval, supersede/archive/delete/restore) |
| **FTS5 Retrieval, BM25 Deterministic Ranking & `LIKE` Fallback** | **Implemented and verified** | Verified `ENABLE_FTS5=1`, conditional `memory_fts` delete triggers removing archived/deleted rows, `0.70 ms` p50 (`0.965 ms` p95) on 1,000 rows, token budget trimming (`test_retrieval_p6_03.py`) |
| **Episodic Session Recall (`execution_events_fts`, slices, missing-source reporting)** | **Implemented and verified** | `phase6_store.rs` + `test_retrieval_p6_03.py` (agent/project isolation + surrounding context slice + `missing_session` detection) |
| **Optional Pluggable `EmbeddingProvider` (`DisabledEmbeddingProvider`, Local, Consent-Gated Gateway)** | **Implemented and verified** (mock/local vectors; live gateway embed API not live-tested without keys) | Verified hybrid ranking, dimension/model mismatch rejection, remote-consent fail-closed (`test_retrieval_p6_03.py` + `phase6_store.rs`) |
| **Opt-in Memory Reflection, Security Scanning & Consolidation** | **Implemented and verified** (synthetic extractor tested; live LLM extractor not live-tested without API keys) | `reflection_service.py` + `memory_security.py` (`skipped_disabled`/`skipped_unconfigured`, run dedup, secret/bidi/injection rejection, consolidation candidates) |
| **Agent Skills Registry, Validation, Precedence, Progressive Level 0/1/2 & Staged Writes** | **Implemented and verified** | `skills_service.py` + `test_skills_p6_05.py` (validated all `9` local `.agents/skills/` SKILL.md entries; symlink/traversal block, lock enforcement, atomic staged write) |
| **Modular Capability Registry, Deny-by-Default Profiles & Immutable `RunCapabilitySnapshot`** | **Implemented and verified** | `capability_registry.py` + `test_capabilities_p6_06.py` (`0.108 ms` snapshot median) |
| **Single-Use `actionDigest` Tool Invocation Pipeline (`jsonschema`, grants, cancellation, redaction)** | **Implemented and verified** | `invocation_pipeline.py` + `test_capabilities_p6_06.py` (parameter tamper fail, replay fail, timeout cancel, leak redaction) |
| **MCP `v2` (`mcp==2.3.0`) Streamable HTTP Runtime + Windows Vault (`atelier:mcp:*`)** | **Implemented and verified** | `mcp_runtime.py` + `vault.rs` + `test_mcp_p6_08.py` (live loopback `MCPServer` Streamable HTTP v2 Bearer auth, SSRF block, `readOnlyHint` ignored, revocation) |
| **Local STDIO MCP Server Process Execution** | **Unsupported by architecture (`unsupported_transport`)** | Deliberately blocked in Python (`stdio_unsupported`); local STDIO requires a Rust-supervised structured stdin/stdout pipe bridge (**Deferred**) |
| **Adapter Capability Integration (`gateway_api` vs ACP `opencode`/`agy`/`gemini_cli`)** | **Partially / Truthfully implemented (`gateway_api` offline simulated router without API keys; CLI live runs not re-triggered)** | `adapters/{base,opencode,antigravity,gemini}.py` + `orchestrator.py` + `context_assembler.py` + `test_integration_p6_09.py` (`test_router.py` skipped live completion without env API keys; `gemini` absent on host) |
| **Phase 10 UI Screens (`CapabilitiesCenter`, `Memory` panels, Settings forms)** | **Deferred (by design per Section 4.1)** | Only typed IPC helpers added in `orchestration.ts` / `lib.rs`; `canvas/`, `office2d/`, and all Phase 5 layouts untouched (`0` geometry changes) |

---

## 2. Verification Summary (`2026-12-15`)

| Check | Exact Scope & Result | Exit Code |
|---|---|---:|
| `cargo test --locked` | **`39` passed, `0` failed** (`36` Phase 1–5 + `3` new Phase 6 suites covering `sha256`, `v1..v5 -> v6` upgrades, scope isolation, FTS triggers, recall, embeddings) | `0` |
| `cargo test --locked --features microsoft-store` | **`39` passed, `0` failed** | `0` |
| `cargo clippy --locked --all-targets -- -D warnings` | **`0` warnings, `0` errors** | `0` |
| `cargo check --locked --features microsoft-store` | Clean | `0` |
| All `16` Python `test_*.py` suites | **`16/16` passed** (`6` new Phase 6 suites + `10` Phase 0–5 suites; `test_router.py` skipped live completion without `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`) | `0` |
| `bun run typecheck` (`tsc -b`) | Clean (`0` errors) | `0` |
| `bunx eslint . --max-warnings 0` | Clean (`0` errors, `0` warnings) | `0` |
| All `12` Bun unit/contract scripts (`test:starter` .. `test:phase4`) | **`12/12` passed** | `0` |
| `python_engine\venv\Scripts\python.exe scripts/validate-2d-layout.py` | **`9` checks passed** (`10` rooms, `226` furniture, `8` workstations) | `0` |
| `python scripts/verify_p4_desktop_ui.py` | **PASS** (Playwright UI & console/page error check) | `0` |
| `bun run tauri build --no-bundle --features test-isolation` | Built `atelier-os.exe` (`15,176,704` bytes) cleanly in `8m 28s` (`vite build`: `10.56s`) | `0` |
| `python scripts/benchmark_desktop.py --runs 1` (isolated `ATELIEROS_DATA_DIR`, DevTools closed) | Pass 1A/2/1B complete: **`138.03 FPS` 3D drag**, **`144.01 FPS` 3D idle (`0` WebGL submits)**, **`144.02 FPS` 2D idle**, constant **`1,360` DOM nodes**, `v3 -> v6` clone upgrade verified | `0` |
| Fresh-boot idle Python check (`ATELIEROS_DATA_DIR` clean) | **`0` idle Python child processes** (`IDLE_PYTHON_CHILDREN=0` at `t+6s`) | `0` |
| Protected assets & host SQLite DB integrity check | **Host DB SHA-256 unchanged (`68D13458...`)**, **`13/13` protected assets SHA-256 matched**, **`0` `canvas/`/`office2d/` modifications** | `0` |
