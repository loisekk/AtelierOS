# Phase 6 Change Manifest

- **Branch:** `feat/core-engine-phase-6`
- **Base Commit (`HEAD`):** `0caa4e1` (`feat(core-engine): complete Phase 4 operational inspector, multi-session terminal, and capabilities center`)
- **Baseline Authority:** Option B authorized — Phase 5 working-tree changes are frozen and carried over unmodified as the Phase 5 baseline; Phase 6 changes are tracked independently below.
- **External Phase 5 Backup Snapshot:** `<appDataDir>/brain/9787c04a-a559-423e-bf9a-26dc2a22bb22/scratch/p5-baseline-snapshot/` (`p5_tracked.patch`, `p5_status.txt`, `untracked_p5/`, `protected_assets_sha256.json`)
- **Host DB Baseline SHA-256 (`%APPDATA%/com.atelieros.desktop/atelieros.db`):** `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D` (`151,552` bytes, schema `v3`)

---

## 1. Frozen Inherited Phase 5 Working Tree (Pre-Phase 6)

### Modified Tracked Phase 5 Files (`24` files)

- `client/atelier-planner/scripts/test-phase4-ui-contracts.ts`
- `client/atelier-planner/src-tauri/src/lib.rs`
- `client/atelier-planner/src-tauri/src/migrations.rs`
- `client/atelier-planner/src-tauri/src/runtime_supervisor/rpc.rs`
- `client/atelier-planner/src/app/App.tsx`
- `client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx`
- `client/atelier-planner/src/features/workspace/components/AgentOrchestrationWorkspace.tsx`
- `client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx`
- `client/atelier-planner/src/features/workspace/components/LeftPanel.tsx`
- `client/atelier-planner/src/features/workspace/components/RightPanel.tsx`
- `client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx`
- `client/atelier-planner/src/features/workspace/phase4Contracts.ts`
- `client/atelier-planner/src/platform/desktopBridge.ts`
- `client/atelier-planner/src/platform/orchestration.ts`
- `client/atelier-planner/src/platform/runtimeSupervisor.ts`
- `client/atelier-planner/src/styles/fonts.css`
- `client/atelier-planner/src/styles/index.css`
- `docs/core-engine/03_PERFORMANCE_BASELINE.md`
- `python_engine/lifecycle.py`
- `python_engine/orchestrator.py`
- `python_engine/runtime_service.py`
- `python_engine/supervisor_client.py`
- `python_engine/test_lifecycle_p3_01.py`
- `scripts/verify_p4_desktop_ui.py`

### Untracked Phase 5 Files (`9` files)

- `client/atelier-planner/public/licenses/JETBRAINS_MONO_OFL_1.1.txt`
- `client/atelier-planner/src/features/workspace/appearanceSettings.ts`
- `client/atelier-planner/src/features/workspace/components/InboxWorkspace.tsx`
- `client/atelier-planner/src/features/workspace/components/ProcessesWorkspace.tsx`
- `client/atelier-planner/src/features/workspace/components/TasksWorkspace.tsx`
- `client/atelier-planner/src/features/workspace/components/WorkspaceStageHost.tsx`
- `docs/core-engine/P5-00_REPOSITORY_AND_BASELINE_AUDIT.md`
- `docs/core-engine/PHASE_5_ARCHITECTURE_AND_DESIGN.md`
- `docs/core-engine/PHASE_5_IMPLEMENTATION_REPORT.md`

### Protected User Assets (`13` files + `research/munder-difflin/` + `canvas/` + `office2d/` — Never Modified)

- `AGENTS.md`
- `AtelierOS Pixel 2d-v1.png`
- `research/atelier-starter-v1/starter_v1_walkthrough.webm`
- `.agents/skills/ponytail/{LICENSE,SKILL.md}`
- `.agents/skills/ponytail-{audit,debt,gain,help,review}/SKILL.md`
- `.agents/skills/testsprite-{ci,onboard,verify}/SKILL.md`
- `client/atelier-planner/src/features/canvas/**`
- `client/atelier-planner/src/features/office2d/**`
- `research/munder-difflin/**` (gitignored)

---

## 2. Phase 6 Additions & Modifications

*Finalized for `P6-01` through `P6-10` (`feat/core-engine-phase-6`).*

### Docs (`docs/core-engine/`)
- `docs/core-engine/P6-00_BASELINE_AUDIT.md` — Repository, SQLite, dependency, and P5 gate baseline audit
- `docs/core-engine/PHASE_6_CHANGE_MANIFEST.md` — Phase 5 vs Phase 6 change separation & protected asset manifest
- `docs/core-engine/PHASE_6_ARCHITECTURE_AND_DESIGN.md` — Locked P6 three-plane architecture, `v6` DDL, state machines, and contracts
- `docs/core-engine/PHASE_6_MEMORY_MODEL.md` — Four knowledge systems, scopes, revisions, FTS5 triggers, ranking, security & reflection
- `docs/core-engine/PHASE_6_CAPABILITY_REGISTRY.md` — Capability contracts, deny-by-default profiles, snapshots & invocation pipeline
- `docs/core-engine/PHASE_6_MCP_INTEGRATION.md` — Streamable HTTP (`mcp==2.3.0`), SSRF/vault isolation, and STDIO honesty boundary
- `docs/core-engine/PHASE_6_IMPLEMENTATION_REPORT.md` — Complete honest deliverable status, verification & measured performance summary
- Modified docs: `02_THREAT_MODEL.md`, `03_PERFORMANCE_BASELINE.md`, `04_ADAPTER_AND_EVENT_CONTRACTS.md`, `05_PHASE_PLAN_AND_ACCEPTANCE.md`

### Rust Host Plane (`client/atelier-planner/src-tauri/`)
- **New:** `src/phase6_store.rs` — Pure-Rust SHA-256, `memories` / `memory_revisions` / `memory_candidates` / `memory_embeddings` CRUD + scope isolation + FTS5/LIKE search + episodic recall + skills/capabilities/profiles/grants/snapshots/MCP DB ops + unit tests
- **Modified:** `src/migrations.rs` (`LATEST_SCHEMA_VERSION = 6`, `MIGRATION_V6_SQL`, `ensure_v6_fts5_indexes`), `src/vault.rs` (`atelier:mcp:*` OS Credential Vault helpers), `src/runtime_supervisor/rpc.rs` (URL percent-decoding + Phase 6 `/supervisor/db/*` & `/supervisor/secrets/mcp/*`), `src/lib.rs` (`mod phase6_store` + 22 Phase 6 Tauri IPC commands)

### Frontend TypeScript Contracts (`client/atelier-planner/`)
- **Modified:** `src/platform/orchestration.ts` (typed Phase 6 IPC wrappers/contracts only; zero UI redesigns)

### Python Runtime Plane (`python_engine/`)
- **New (`9` runtime modules):** `memory_security.py`, `memory_service.py`, `reflection_service.py`, `skills_service.py`, `capability_registry.py`, `invocation_pipeline.py`, `builtin_capabilities.py`, `mcp_runtime.py`, `context_assembler.py`
- **New (`6` test suites):** `test_memory_p6_02.py`, `test_retrieval_p6_03.py`, `test_skills_p6_05.py`, `test_capabilities_p6_06.py`, `test_mcp_p6_08.py`, `test_integration_p6_09.py`
- **Modified:** `requirements.txt` (`mcp==2.3.0`), `supervisor_client.py`, `adapters/{base,opencode,gemini,antigravity}.py`, `graph.py`, `orchestrator.py`, `main.py`
