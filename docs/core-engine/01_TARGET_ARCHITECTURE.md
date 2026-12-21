# 01 — AtelierOS Core Engine Target Architecture

- **Status:** Phase 0 Architecture Lock
- **Date:** 2026-12-13
- **Branch Context:** Audited against `fix/store-v1.2.2-performance-parity` (`ab9539d` + uncommitted v1.2.2 Store parity patch)
- **Governing ADRs:** [ADR-0001](decisions/ADR-0001-runtime-boundaries.md), [ADR-0002](decisions/ADR-0002-persistence-and-migrations.md), [ADR-0003](decisions/ADR-0003-provider-gateway-vs-cli-auth.md), [ADR-0004](decisions/ADR-0004-cli-adapters-and-pty-supervision.md), [ADR-0005](decisions/ADR-0005-security-and-ipc-trust-model.md)

---

## 1. Architectural Thesis

AtelierOS already possesses its spatial core: a Three.js 3D architectural office (`AtelierEngine.ts`) and a Phaser 3 2D pixel-art office (`Office2DCanvas.tsx`, `OfficeScene.ts`) hosted inside a locked-down Tauri 2 shell (`client/atelier-planner/src-tauri/`) with local `rusqlite` persistence.

The Core Engine architecture adds **real local-first multi-agent execution** strictly **underneath and beside** that working spatial shell — never replacing the 2D/3D office, top bar, or SQLite user data. Every architectural layer derives from five constraints:

1. **Preserve the office identity:** Zero structural changes to 3D room geometry, doors, furniture, helper bots, 2D Phaser layout, top bar (`TopBar.tsx`), or `SingleFrameScheduler` idle-sleep budgets.
2. **Real state over UI theater:** Eliminate hardcoded presence (`LeftPanel.tsx` `Online` badge), fake offline dispatch (`App.tsx` marking offline tasks `'running'`), discarded secrets (`AgentModal.tsx` dropping `apiKey`), and hardcoded simulation commands (`python_engine/main.py` HITL demo). All operational UI binds to persisted canonical records + typed `RuntimeEvent` streams.
3. **Strict plane separation:** React UI renders state and dispatches typed user intent; Rust owns native OS boundaries (SQLite, Windows ConPTY, Job Objects, Credential Vault, path canonicalization, sidecar supervision); Python owns LLM provider gateway (`litellm`), LangGraph stateful workflows, adapter protocol parsing, memory/context assembly, and policy evaluation.
4. **Local-first by default:** Desktop execution uses SQLite (`atelieros.db`) + Markdown memory + local CLIs (`opencode`, `gemini`, `agy`). Docker services (`redis`, `qdrant`, `neo4j` in `docker-compose.yml`) remain strictly opt-in developer extensions.
5. **Milestone discipline (Phases 0–4 first):** Ship real provider gateway -> real CLI adapters & ConPTY -> agent lifecycle & dispatcher -> real inspector, terminal pop-outs, and read-only room projectors before Phases 5–8 automations/connectors.

---

## 2. Three-Plane Target Topology

```text
+----------------------------------------------------------------------------------+
| AtelierOS Desktop Shell (Existing Tauri 2 Application — com.atelieros.desktop)   |
|                                                                                  |
|  +----------------------------------------------------------------------------+  |
|  | Plane 1: React 19 + TypeScript UI (client/atelier-planner/src/)            |  |
|  |  - Preserved: TopBar, 3D AtelierEngine canvas, 2D Office2DCanvas, Settings |  |
|  |  - Progressive Left Navigation: Home | Agents | Tasks | Inbox | Processes  |  |
|  |    | Memory | Capabilities | Integrations | Settings (Phases 1-8)          |  |
|  |  - Right Inspector: bound to real Agent + Session + ProcessRun + Events    |  |
|  |  - Floating Anchored Terminal Pop-outs (bound to agentId + sessionId)      |  |
|  |  - Room Projector Display Source Picker (read-only by default)             |  |
|  +-----------------------------------+----------------------------------------+  |
|                                      | Typed Tauri IPC (invoke / listen)          |
|                                      | + Auth WS/HTTP (via per-launch token)      |
|  +-----------------------------------v----------------------------------------+  |
|  | Plane 2: Native Host & Runtime Supervisor — Rust (src-tauri/src/)          |  |
|  |  - Authoritative SQLite Owner (rusqlite 0.43 + v2..vN migrations + VACUUM) |  |
|  |  - Windows ConPTY & Stdio Pipe Supervisor (CreatePseudoConsole / args[])   |  |
|  |  - Process-Tree Isolation (CreateJobObjectW + KILL_ON_JOB_CLOSE)           |  |
|  |  - OS Credential Vault (Windows Credential Manager / DPAPI — write/mask)   |  |
|  |  - Workspace Canonicalizer (realpath + symlink boundary check)             |  |
|  |  - Python Core Engine Sidecar Supervisor (lazy launch, health, token)      |  |
|  +-----------------------------------+----------------------------------------+  |
|                                      | Authenticated Loopback RPC / Named Pipe    |
|  +-----------------------------------v----------------------------------------+  |
|  | Plane 3: Agent Core & Gateway — Python (python_engine/)                    |  |
|  |  - ProviderGatewayService (LiteLLM, capability discovery, single retry)    |  |
|  |  - AgentRegistry & Lifecycle State Machine                                 |  |
|  |  - TaskDispatcher + LangGraph Checkpointed Workflows                       |  |
|  |  - RuntimeAdapters (OpenCodeAdapter, GeminiCliAdapter, AntigravityAdapter) |  |
|  |  - PolicyEngine + Exact-Action Approval Gate + Redaction Pipeline          |  |
|  |  - ContextBuilder + Local Markdown/SQLite-FTS Memory Service               |  |
|  |  - EventNormalizer -> RuntimeEvent<T> v1 Envelope                          |  |
|  +----------------------------------------------------------------------------+  |
|                                                                                  |
|  Local Persistence (%APPDATA%\com.atelieros.desktop\)                            |
|   ├── atelieros.db (workspaces, schema_migrations, agents, sessions, tasks...)   |
|   ├── backups/ (VACUUM INTO pre-migration & manual snapshots)                    |
|   ├── transcripts/ (bounded rotated PTY transcripts per sessionId)               |
|   └── memory/ (agent-local & shared Markdown files + SQLite FTS5 index)          |
+----------------------------------------------------------------------------------+
```

---

## 3. Language & Layer Ownership Matrix

Per [ADR-0001](decisions/ADR-0001-runtime-boundaries.md):

| Language | Primary Responsibility | Explicitly Forbidden |
|---|---|---|
| **Python** (`python_engine/`) | LangGraph workflows, direct task orchestration, LiteLLM API gateway, capability validation, ACP/NDJSON protocol adapters (`OpenCodeAdapter`, `GeminiCliAdapter`, `AntigravityCliAdapter`), context assembly, Markdown + FTS memory, tool/MCP policy engine, `RuntimeEvent` emission | Unmanaged `subprocess` spawning outside Rust supervisor in desktop mode; unauthenticated non-loopback sockets; blocking WebSocket loops; mandatory Docker connections at import time |
| **Rust** (`client/atelier-planner/src-tauri/`) | Tauri windowing, `rusqlite` DB ownership + migrations, OS credential storage, ConPTY / stdio process creation, Windows Job Objects, path canonicalization, CLI path allowlist probing, Python sidecar launch/token/shutdown, native hotkey/notifications | LLM prompt assembly, model routing/retries, duplicating LangGraph DAGs, reimplementing Python MCP/AI ecosystem without a measured benchmark bottleneck |
| **TypeScript / React** (`client/atelier-planner/src/`) | 2D/3D spatial office, TopBar, declarative furniture/desk sync, Left/Right UI panels, terminal view rendering (virtualized/ANSI), forms, client-side validation & typed Tauri/WS bindings | Plaintext secret storage (`localStorage`/`sessionStorage`), shell execution, raw SQL queries, hardcoded `"Online"` / fake `'running'` states, per-frame React state updates |
| **Node / Bun** (`client/atelier-planner/server/`) | **Dev-only legacy mock artifact**; slated for archival/removal once Phase 2 adapters work. Only reconsidered as a narrow `@opencode/sdk` bridge if Phase 2A proves CLI JSON/ACP inadequate on measured criteria | Becoming a second desktop shell, shipping by default without packaging/security gate, or duplicating Python orchestrator |

---

## 4. Mapping Existing Assets to Target Planes

### 4.1 What Is Preserved Unchanged (Spatial Identity & Release Packaging)
- **3D Engine:** `AtelierEngine.ts`, `AgentController.ts`, `ScreenManager.ts`, `SmartScreenRenderer.ts`, `SingleFrameScheduler.ts`, `softwareRenderer.ts`, `SpatialConfig.ts`, `qualitySettings.ts`.
- **2D Engine:** `Office2DCanvas.tsx`, `evictionController.ts`, `OfficeScene.ts` (including `projectItems3DTo2D` coordinates fix), `hitTest.ts`.
- **TopBar & Windowing:** `TopBar.tsx` (2D/3D view toggle, Fullscreen, Store/Updater channels, branding), native window controls, GPU high-performance flags in `lib.rs`.
- **Starter Workspace v1:** `%APPDATA%\com.atelieros.desktop\atelieros.db` migration invariant guaranteeing all `291+` (`293` observed locally) Starter Workspace v1 items survive intact.

### 4.2 Existing Code Evolving into Real Planes
1. **`RoomBoards.ts` (`RoomLiveContext`) -> Projection Consumer:**
   - Currently accepts `updateRoomLiveContext` snapshots. In Phase 4, room displays bind to an explicit `ProjectorSource` (`{ kind: 'agent_terminal' | 'task_board' | 'process_trace' | 'diff', agentId?, sessionId?, taskId?, runId?, readOnly: true }`), updating cleanly via coalesced events rather than synthetic loops.
2. **`useGateway.ts` & `GatewayStreamBatcher` -> Real Event Stream Transport:**
   - Keep `GatewayStreamBatcher` (`120ms` batch interval / `200` bounded log ring design) and extend the wire envelope to carry typed `RuntimeEvent<T>` records with correlation IDs and sequence cursors. Fix offline `sendMessage()` silent drops so UI surfaces explicit transport errors and transitions unreachable sessions accurately.
3. **`useAtelier.ts` & `desktopBridge.ts` -> Integrity-Verified State Bridge:**
   - Keep SQLite + Tauri commands as source of truth; fix `bootstrapDesktopPersistence()` to verify the FNV-1a `checksum` column already written by `upsertWorkspaceRow()` and reject corrupted empty `items: []` records into backup recovery.
4. **`python_engine/main.py`, `router.py`, `graph.py` -> Core Engine Services:**
   - Split monolithic `main.py` WebSocket handler into async supervisor tasks (so agent runs never block `ws.receive_json()`), replace hardcoded HITL simulation with real `ApprovalRequest` queues, convert `graph.py` Redis/Qdrant/Neo4j globals into lazy optional adapters, and refactor `router.py` into `ProviderGatewayService` backed by Rust's Credential Vault.

---

## 5. Design System & UI Integration Strategy

Research baseline `AtelierOS_Core_Engine_Feature_Inventory.docx` catalogs **88 control/action types** from a 3m 44s Munder Difflin v0.6.3 walkthrough. As audited in Phase 0, two clarifications govern how those controls enter AtelierOS:
1. **Milestone Scope:** Do **not** build all 88 controls before the core execution loop works. Phases 1–4 implement the foundation controls; Phases 5–8 add full task Kanban, inbox routing, automations, deep memory, sub-agents, and SaaS connectors.
2. **Design System Reality Check (`Ponytail` Clarification):** While the external Feature Inventory brief referred to *"the project's Ponytail skill/design system for all UI styling"*, repository inspection of `AGENTS.md` and `.agents/skills/ponytail/SKILL.md` confirms **Ponytail is strictly an engineering coding discipline** (`MIT` ruleset: minimal diff, zero unneeded wrappers, zero npm dependency in `package.json`). The actual AtelierOS **visual design system** lives in:
   - `client/atelier-planner/src/styles/index.css` & `pixel-theme.css`
   - Palette: warm dark architectural stone (`--bg: #141110`), translucent obsidian cards (`--surface: rgba(24,19,18,0.78)`, `.glass-card`, `.glass-chip`), warm orange primary actions (`--accent: #d4622b`), purple AI/brain accents (`--brain-accent: #a855f7`), crisp hairline borders, shared `.btn` and `.nav-item-pixel` primitives.

### 5.1 Progressive Placement Across Existing Shell Regions

| Region | Preserved Baseline | Phase 1–4 Additions (Milestone 1) | Phase 5–8 Additions (Milestone 2) |
|---|---|---|---|
| **TopBar** (`TopBar.tsx`) | Workspace selector, 2D/3D toggle, Fullscreen, Settings button, Updates | Optional compact non-intrusive gateway/sidecar health chip only if consistent with existing density | No major layout changes; preserve skyline strip |
| **Left Panel** (`LeftPanel.tsx`) | Existing Home / Roster list (`You` profile fixed to show real gateway/sidecar status instead of fake `Online`) | Progressive nav items matching `.nav-item-pixel`: `Home`, `Agents` (real roster + status), `Processes` (live runs), `Settings` (AI Providers & Gateway tab) | `Tasks` (Kanban/queue), `Inbox` (Ask me / agent routing / outside), `Memory`, `Capabilities` (Skills/MCPs/Templates), `Integrations`, `Automations`, `Projects`, `Temps / Sub-agents`, `Help` |
| **Right Panel** (`RightPanel.tsx`) | Furniture/room context + agent header (remove mock `Simulate Status (OODA Test)` in production or gate strictly behind dev flag) | **Selected Agent Inspector** with progressive accordion sections: Identity, State & Health, Runtime (separate `API Gateway` vs `CLI Runtime` fields), Terminal quick preview + pop-out trigger, Tool Activity & inline Approve/Deny, Budget & Policy, Controls (`Interrupt`, `Stop`, `Restart`, `Pause Tools` *if supported*) | Full Task & Handoff, Capabilities chips + manage, Agent Memory provenance, Sub-agent tree, Files & Git branch/diff/IDE handoff, Export/Import agent file, Compact context |
| **Floating Terminal Pop-Outs** | *(New — bound to `agentId + sessionId`)* | Multiple openable, focusable, stackable, collapsible terminal cards rendered with virtualized ANSI view, header badge (`agentId`, adapter, CLI model/account, `ProcessRun` state), optional camera-aware thin tether line to 3D owner (degrades cleanly in 2D), copy redacted transcript | Send to Room Projector action, split/tabbed views, remote projector input toggle (explicit permission) |
| **Room Projector Display** | `RoomBoards.ts` + `SmartScreenRenderer.ts` (`updateRoomLiveContext`) | Explicit `ProjectorSource` selector bound to an `agentId` / `sessionId` live terminal or status board, **read-only by default** with visible owner/runtime badge | Task board, process trace, memory search result, code diff view, multi-agent room summary |
| **3D Sub-Agents** | Existing employees + helper bots intact | **None added prematurely** (no fake sub-agent bots) | Real child `Agent` worker entities attached visually to parent agent only after Phase 7 spawns real child processes (`parentAgentId`, `parentTaskId`) |

### 5.2 Complete Discoverability Rule for UI Parity
No Phase 1–8 capability is considered complete without its full UI lifecycle:
`Discover / Add -> Configure -> Test / Validate (loading/error/success) -> Assign & Scope Permissions -> Monitor Live State -> Disable / Revoke / Remove`.

Every control that depends on adapter capabilities (e.g., `Pause tools`, `Stop after step`, `Effort`, `Model`, `Token Usage`, `Cost`) reads `RuntimeCapabilities` and disables unsupported actions with a clear tooltip explaining why rather than faking capability support.

---

## 6. Lifecycle & Sidecar Startup Strategy

1. **Lazy Core Engine Startup:** Normal AtelierOS 2D/3D spatial viewing does **not** force immediate heavyweight LLM gateway initialization. When the user opens `Settings -> Providers`, creates/launches a runtime agent, or connects the Cognitive Core, the Rust host spawns (or connects to a supervised) `python_engine` process on `127.0.0.1:<port>` with an ephemeral `256-bit` `ATELIER_GATEWAY_TOKEN`.
2. **Crash & Shutdown Guarantees:** On Tauri app exit (`RunEvent::Exit` / window close), the Rust host cleanly shuts down active runtime sessions (graceful cancel -> bounded timeout -> Job Object kill), signals the Python sidecar to flush state transitions to `atelieros.db`, and waits/terminates child Job Objects so zero processes linger in Task Manager.
3. **Desktop Packaging Evolution (Phase 2 Gate):** Because Windows end users do not install Python or Node globally, Phase 2 includes verifying a self-contained sidecar packaging strategy (PyInstaller one-dir / embedded Python runtime via Tauri `externalBin` or resources) **with signed NSIS + Microsoft Store MSIX compatibility tests** before shipping Milestone 1.
