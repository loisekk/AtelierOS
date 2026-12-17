# AtelierOS Phase 9 — Architecture, UI Coverage Matrix & Component Specification

- **Phase:** `Phase 9 (M3 — Unified Agent Workbench, Operational UI & Spatial Workspace Experience)`
- **Branch:** `feat/core-engine-phase-9` (branched cleanly from uncommitted `feat/core-engine-phase-8` on `HEAD 0caa4e1a6ca131f225759d57af5f9a0f111add62`)
- **Date:** 2026-12-17
- **Strict Boundary:** Phase 9 connects the Phase 0–8 Core Engine into one cohesive AtelierOS operating environment while preserving the existing visual tokens (`#141110`, `#d4622b`, `#a855f7`, glass cards/chips, Manrope/Archivo/JetBrains Mono), 2D/3D office geometry (`canvas/`, `office2d/`), and protected user assets. Full visual redesign remains strictly scoped to **Phase 10**.

---

## 1. P9-00 Protected Baseline, Host DB Reconciliation & Fail-Closed Isolation

### 1.1 Baseline Audit & External Snapshot
- **External Snapshot:** `C:\Users\yashb\.gemini\antigravity\brain\2efe6a93-b8c2-4ac8-8dcd-9e0647b0eda2\scratch\p8-baseline-snapshot-20261217T091324Z\` (`48` modified tracked files, `136` untracked files, `13` protected assets, `p8_tracked.patch`, `p8_baseline_sha256.json`).
- **Host SQLite Database (`%APPDATA%\com.atelieros.desktop\atelieros.db`):**
  - Verified at schema **`v8`** (`622,592` bytes, SHA-256 `E203028F7BA3FE58F3881E7642DCC625186F48135633A705ED44B6BAF720BA92`).
  - Pre-migration `v3` backup preserved at `%APPDATA%\com.atelieros.desktop\backups\atelieros-pre-migration-v4-1797448060.db` (`151,552` bytes, SHA-256 `33A6F0EE6A3A51644840D47C2B2A2F0971959C04FE26038051BF6A32603C94C6`).
- **Reconciliation of `291` Isolated Fixture vs `293` Live Starter Workspace Items:**
  - `client/atelier-planner/src/data/starter-workspace/atelieros-starter-workspace-v1.json` (generated from `atelier-office-layout-1795937869911.json` by `scripts/build_starter_workspace_v1.ts`) contains **`291`** baseline items (`284` furniture items + `7` starter staff desks `swv1_role_00..06`). Isolated fresh-boot tests seed this exact `291`-item preset.
  - The host database `workspaces('default')` contains **`293`** items (`9` staff): all `291` Starter Workspace v1 items **plus `2` user-placed staff desks** (`bzj90vsip`: `research_desk` / `Research` at `x=0.386, z=13.802`; `ox8q54mr5`: `qa_desk` / `QA` at `x=0.414, z=11.171`). All `293` real user items remain untouched.

### 1.2 Critical Fail-Closed Database & WebView2 Isolation Guard
- **Root Cause Fixed:** Phase 8's `scripts/benchmark_desktop.py` isolated `WEBVIEW2_USER_DATA_FOLDER` but omitted `ATELIEROS_DATA_DIR`, causing `atelier-os.exe` to write to `%APPDATA%\com.atelieros.desktop\atelieros.db`. Additionally, `tauri_plugin_window_state` always created/updated `%APPDATA%\com.atelieros.desktop\.window-state.json`.
- **Permanent Fail-Closed Controls Implemented:**
  1. **Rust Startup Guard (`lib.rs` `validate_isolated_launch_guard`):** When `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` is set, startup aborts (`exit(78)`) BEFORE initializing SQLite, window-state, or WebView2 unless:
     - `active_test_data_dir()` is active (`debug_assertions` or `--features test-isolation`),
     - Both `ATELIEROS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER` are absolute, non-empty paths, and
     - Neither overlaps `%APPDATA%\com.atelieros.desktop` or `%LOCALAPPDATA%\com.atelieros.desktop`.
  2. **Window-State & Directory Isolation (`lib.rs`, `sidecar.rs`):** When `override_dir` is active, Rust skips registering `tauri_plugin_window_state` and skips creating host `app_config_dir`/`app_data_dir`, and forwards `ATELIEROS_DATA_DIR` explicitly to `python_engine`. `DesktopRuntimeInfo` exposes `isolatedDataMode` and `activeDataDir`.
  3. **Python Harnesses (`scripts/benchmark_desktop.py`, `scripts/verify_p8_desktop_isolated.py`, `scripts/verify_p9_desktop_isolated.py`):** Verify directory isolation pre-launch, set `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`, fail immediately on early exit `78`, and verify host DB SHA-256 immutability before and after every run.

---

## 2. P9-01 — Complete 88-Entry UI Control Coverage Matrix

Derived directly from `AtelierOS_Core_Engine_Feature_Inventory.docx` (`88` catalogued entries across Groups A–H):

### Summary Matrix (High-Level Areas)
| Feature / Control Area | Phase 0–8 Status | Phase 9 Action | Verification Target |
|---|---|---|---|
| **Agent Workspaces (`#10, #11, #16–26`)** | Partial (`AgentOrchestrationWorkspace` + separate `AgentModal`) | Build unified **Agent Workbench** (`Inbox`, `Tasks`, `Terminal`, `History`, `Knowledge` tabs + create/edit/templates + Temps/Workers) over canonical `agents`/`tasks`/`agent_messages`/`memories` | UI + Desktop E2E |
| **Agent Inspector (`#33–45`)** | Partial (11-section `AgentInspectorView` + duplicated runtime card in `RightPanel`) | Unify `RightPanel.tsx` + `AgentInspectorView.tsx` with shared collapsible 12-section progressive disclosure & honest adapter-gated controls | Unit + Desktop E2E |
| **Multi-Session Terminals (`#18, #27–31`)** | Partial (`RuntimeTerminalWorkspace` single active view + session list) | Multi-tab session switcher (`agentId + sessionId`), pin/unpin, stack/collapse, side-by-side split view, Mode A/B/ACP distinction, redacted copy, FitAddon resize | Process/Session E2E |
| **Tasks, Inbox & Checker (`#02–03, #46–52`)** | Partial (`TasksWorkspace` + `InboxWorkspace` without categories/composer/checker) | Add 5 Inbox categories (`Ask Me`, `Your Team`, `Everyone`, `Outside`, `Alerts`), Inbox composer, separated Approval queue, and read-only **Independent Checker/Reviewer** DAG flow | Workflow + Approval E2E |
| **Capabilities, MCP, Skills & Integrations (`#06–07, #59–79`)** | Built in P8 (`CapabilitiesCenter` tabs) | Connect into Agent Workbench & Inspector (per-agent MCP/skill/integration assignment & recent activity); add `spatial-office-ui` built-in skill | Capability + MCP E2E |
| **Memory & Knowledge (`#05, #20, #58`)** | Backend P6 built; UI stubbed (`"Planned Phase 6"`) | Replace stub with live `MemoryWorkspace` (`memories`, `memory_candidates`, `memory_revisions`, `episodic recall`) + Agent Workbench `Knowledge` tab | Search/Revision E2E |
| **Temporary Workers & Hierarchy (`#12, #6.4`)** | Backend P7 built (`subagent_activations`); no UI view | Build **Temps / Workers** workspace view + 2D/3D real child-worker badge visualization & compact child inspector | Lifecycle + 2D/3D E2E |
| **Projects & Workspace Ops (`#13–14, #38–39`)** | Partial (`projects` tab lists raw paths only) | Build `ProjectsWorkspace` + safe read-only `workspace_git_status` IPC (branch, changed files, bounded diff, worktree leases, project memory) | Git/Project E2E |
| **Room Projectors & 2D/3D Parity (`#6.3`)** | Partial (3D `RoomBoards.ts` hardcoded per room; non-selectable) | Make `wall_screen` / `projector_screen` selectable in 2D & 3D with persisted `ProjectorSourceBinding` (`atelier.projectorBindings.v1`), read-only default + 2D/3D parity | 2D/3D Parity E2E |

### Full 88-Entry Inventory Classification

#### Group A — Global Navigation & Workspace Entry (`#01–#15`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 01 | `Home` | Already Implemented & Verified | `LeftPanel` `Back to Studio Floor` + `WorkspaceStageHost` home return |
| 02 | `Tasks` | Partially Implemented -> P9 Enhanced | `TasksWorkspace` + subtask hierarchy + independent checker workflow |
| 03 | `Inbox` | Partially Implemented -> P9 Enhanced | `InboxWorkspace` + 5 categories + separated approvals + composer |
| 04 | `Automations` | Already Implemented & Verified | `AutomationsCenterPanel` (P8) + linked from Agent Workbench |
| 05 | `Memory` | Missing & In P9 Scope | Replace `"Planned (Phase 6)"` placeholder with live `MemoryWorkspace` |
| 06 | `Capabilities` | Partially Implemented -> P9 Enhanced | Connect `McpCenterPanel`/`SkillsCenterPanel`/`AgentPermissionsSection` into agent context |
| 07 | `Integrations` | Partially Implemented -> P9 Enhanced | Connect `IntegrationsCenterPanel` to agent activity & permissions |
| 08 | `Stapler` | Deferred to P10 / N/A | AtelierOS retains `TopBar` `Speak` CEO Voice drawer (`#80–84` deferred/N/A) |
| 09 | `Add an agent` | Partially Implemented -> P9 Enhanced | Unified creation/edit drawer in `AgentWorkbench` (`Agents`) + `AgentModal` link |
| 10 | `Agents` | Partially Implemented -> P9 Enhanced | Expandable/searchable agent roster + full Agent Workbench |
| 11 | `Agent roster card` | Partially Implemented -> P9 Enhanced | Shows status, adapter, model, active task, child count, open workbench/inspector/terminal |
| 12 | `Temps` | Missing & In P9 Scope | Dedicated `Temps / Workers` tab/view in `Agents` backed by `subagent_activations` |
| 13 | `Projects` | Missing & In P9 Scope | Dedicated `ProjectsWorkspace` with Git status/branch/diff, leases, tasks, runs, memories |
| 14 | `assets / HarnessAgents` | Partially Implemented -> P9 Enhanced | Surfaced as canonical workspace roots inside `ProjectsWorkspace` |
| 15 | `Help / Settings / profile` | Already Implemented & Verified | `TopBar` Help + `settings_appearance` & `settings_runtime` (profile polish P10) |

#### Group B — Agent Workspace, Messaging & Runtime Controls (`#16–#33`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 16 | `Inbox tab` (Agent) | Missing & In P9 Scope | `AgentWorkbench` Inbox tab (`agent_messages` + `ceo_turn` / `subagent_send_message`) |
| 17 | `Tasks tab` (Agent) | Missing & In P9 Scope | `AgentWorkbench` Tasks tab (owned tasks, subtasks, blockers, criteria, review) |
| 18 | `Terminal tab` (Agent) | Partially Implemented -> P9 Enhanced | Embedded `RuntimeTerminalWorkspace` filtered/anchored to `agentId + sessionId` |
| 19 | `History tab` (Agent) | Missing & In P9 Scope | `AgentWorkbench` History tab (`process_runs`, `execution_events`, `usage_ledger`, transcripts) |
| 20 | `Knowledge tab` (Agent) | Missing & In P9 Scope | `AgentWorkbench` Knowledge tab (`agent_private` + `project`/`shared` memories & candidates) |
| 21 | `Open agent` | Missing & In P9 Scope | Jump from Inbox/Tasks/Inspector/2D-3D badge directly into `AgentWorkbench` |
| 22 | `Message composer` | Missing & In P9 Scope | Agent Workbench & Inbox composer routing real tasks/messages (`ceo_turn`, `subagent_send_message`, `upsertTask`) |
| 23 | `Attach file` (context ref) | Missing & In P9 Scope | Workspace-contained file path reference attachment (validated via canonical root) |
| 24 | `Model selector` | Already Implemented & Verified | Unified provider/model selector in Composer, `AgentModal`, and Workbench |
| 25 | `Effort selector` | Partially Implemented -> P9 Enhanced | Wired to agent `effortPreference` (`low`/`normal`/`high`/`xhigh`) when supported |
| 26 | `Send` | Missing & In P9 Scope | Dispatches real message/turn/task cleanly without duplicate chat stores |
| 27 | `Pause tools / Allow tools` | Missing & In P9 Scope (Honesty-Gated) | Exposed ONLY when adapter `supports_pause_tools` is true; otherwise clearly labeled unsupported |
| 28 | `Stop after this step` | Missing & In P9 Scope (Honesty-Gated) | Exposed ONLY when adapter `supports_stop_after_step` is true; otherwise clearly labeled unsupported |
| 29 | `Stop` | Already Implemented & Verified | `cancelOrchestratorTask` / `terminateSupervisedProcess` / `interrupt` |
| 30 | `IDE` | Missing & In P9 Scope | Safe "Copy Workspace Path" / "Open Workspace Folder" (optional host launcher if safe) |
| 31 | `Panel / layout toggle` | Partially Implemented -> P9 Enhanced | Terminal multi-tab split / collapse / stack toggle |
| 32 | `Wake` | Partially Implemented -> P9 Enhanced | Transition `stopped`/`paused`/`idle` agent to `ready` (`transitionRuntimeAgent`) & resume session if supported |
| 33 | `Restart now / Edit config` | Missing & In P9 Scope | Edit agent config with explicit restart requirement warning if live sessions exist |

#### Group C — Agent Identity, Engine, Workspace & Safety Inspector (`#34–#45`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 34 | `Name / Role / Goal` | Partially Implemented -> P9 Enhanced | `RightPanel` + `AgentInspectorView` Identity section (`goal` now editable & persisted) |
| 35 | `Provider selector` | Already Implemented & Verified | Persisted `providerId` + CLI-native vs Gateway distinction |
| 36 | `Model selector` | Already Implemented & Verified | Persisted `modelPreference` |
| 37 | `Command field` | Partially Implemented -> P9 Enhanced | Read-only display of resolved executable path + transport command (never arbitrary shell string) |
| 38 | `Workspace folder` | Already Implemented & Verified | Canonicalized `workspaceRoot` |
| 39 | `Branch / Changes / IDE` | Missing & In P9 Scope | Section 12 `Files and Git` powered by read-only Rust `workspace_git_status` IPC |
| 40 | `Capability chips / Manage` | Partially Implemented -> P9 Enhanced | Inspector Section 7 `Capabilities` showing allowed MCPs/skills/tools + jump to manage |
| 41 | `Token limit period / value` | Partially Implemented -> P9 Enhanced | Section 11 `Budget and Policy` editable/inspectable `budgetProfileJson` & `usageBudgetJson` |
| 42 | `Compact context` | Not Applicable / Honesty-Gated | Exposed only when runtime supports explicit compaction; no fake compaction button |
| 43 | `Export agent file` | Missing & In P9 Scope | Export secret-free JSON agent profile (`configVersion = 1`) via UI download |
| 44 | `Update from a file` | Missing & In P9 Scope | Import secret-free JSON agent profile into canonical `upsertRuntimeAgent` form |
| 45 | `Archive this agent` | Already Implemented & Verified | `transitionRuntimeAgent(id, 'archived')` with lifecycle confirmation |

#### Group D — Tasks, Inbox, Automations & Memory (`#46–#58`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 46 | `Search messages` | Already Implemented & Verified | `InboxWorkspace` FTS5 search |
| 47 | `Ask me` | Missing & In P9 Scope | Inbox category filter for `approval_required` + `clarification_request` |
| 48 | `Your Team` | Missing & In P9 Scope | Inbox category filter for individual agent conversations (`agent_message`, `agent_handoff`) |
| 49 | `All routed messages` | Partially Implemented -> P9 Enhanced | `Everyone` category across team/routed messages |
| 50 | `Slack` (Outside) | Partially Implemented -> P9 Enhanced | Grouped under `Outside` category (`integration_event` / webhook / external feeds) |
| 51 | `Webhooks` (Outside) | Partially Implemented -> P9 Enhanced | Grouped under `Outside` category + `AutomationsCenterPanel` webhook runs |
| 52 | `Write a message / Send` | Missing & In P9 Scope | Direct Inbox composer dispatching to `subagent_send_message` / `ceo_turn` |
| 53 | `Automation scope tabs` | Partially Implemented -> P9 Enhanced | Scope filter pills (`All`, `Scheduled`, `Event/Context`, `Webhooks`, `History`) in `AutomationsCenterPanel` |
| 54 | `New automation` | Already Implemented & Verified | `AutomationsCenterPanel` form |
| 55 | `Automation enabled toggle` | Already Implemented & Verified | `automation_upsert` enabled toggle |
| 56 | `Cadence / quiet threshold` | Already Implemented & Verified | Cron/interval/IANA timezone config (`quiet` metadata supported) |
| 57 | `Delete automation` | Already Implemented & Verified | `automation_delete` |
| 58 | `Memory search + categories` | Missing & In P9 Scope | Full `MemoryWorkspace` with scope + category filters, revisions, and candidate approvals |

#### Group E — Capabilities Catalog (`#59–#66`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 59 | `Marketplace / Installed / Templates` | Partially Implemented -> P9 Enhanced | `SkillsCenterPanel` + `AgentTemplates` selector in Agent Creation; external unverified marketplace excluded for security |
| 60 | `Open agent templates` | Missing & In P9 Scope | Role profile templates (`role_profiles` from Phase 7 SQLite!) in Agent Creation |
| 61 | `Capability search` | Partially Implemented -> P9 Enhanced | Search across skills, MCP servers, tools |
| 62 | `Catalog type filters` | Already Implemented & Verified | Dedicated tabs/filters (`Providers`, `MCP`, `Skills`, `Tools`, `Integrations`) |
| 63 | `Engine filter` | Partially Implemented -> P9 Enhanced | Filter skills/tools by adapter/compatibility in `SkillsCenterPanel` |
| 64 | `Purpose / alpha / reviewed` | Partially Implemented -> P9 Enhanced | Origin/trust filters (`bundled`, `user_created`, `project_local`, `protected`) |
| 65 | `Refresh installed` | Already Implemented & Verified | Live refresh & workspace scan |
| 66 | `Manage skills` | Already Implemented & Verified | Enable/disable + Level 0/1/2 inspector + agent assignment |

#### Group F — Integrations & Provider Connectivity (`#67–#79`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 67 | `Apps and services` | Already Implemented & Verified | `IntegrationsCenterPanel` (`8` official connectors) |
| 68 | `AI providers` | Already Implemented & Verified | `ProviderSettingsSection` |
| 69 | `Keys and secrets` | Already Implemented & Verified | Rust OS Credential Vault (`vault.rs`, never exposed to JS) |
| 70 | `AI tools` | Already Implemented & Verified | `Tools` tab + `AgentPermissionsSection` |
| 71 | `Events coming in` | Already Implemented & Verified | `AutomationsCenterPanel` `integration_event` + HMAC `webhook` |
| 72 | `Agents can use` | Partially Implemented -> P9 Enhanced | Connected to Agent Workbench / Inspector capabilities + recent tool trace |
| 73 | `Custom API integration` | Already Implemented & Verified | `ProviderSettingsSection` OpenAI-compatible + MCP `streamable_http` |
| 74 | `Connect using Nango` | Not Applicable to AtelierOS | AtelierOS implements direct official OAuth 2.0 PKCE + Rust Vault (no third-party Nango proxy) |
| 75 | `Preset service connectors` | Already Implemented & Verified | 8-connector catalog (`github`, `gmail`, `google_calendar`, `linkedin`, `zapier`, `microsoft_365`, `slack`, `notion`) |
| 76 | `App tiles` | Already Implemented & Verified | Connector cards with honest 6-state badges |
| 77 | `Add a webhook` | Already Implemented & Verified | `AutomationsCenterPanel` webhook trigger + Vault HMAC secret |
| 78 | `Save / Discard` | Already Implemented & Verified | Explicit save controls per form |
| 79 | `Get Pro / connection gate` | Not Applicable to AtelierOS | AtelierOS is local-first OSS without SaaS paywall gating |

#### Group G — Stapler Floating Assistant (`#80–#84`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 80–84 | `Screenshot / Record msg / Meeting / Invisible / Computer use` | Deferred to P10 / N/A | AtelierOS provides CEO Voice (`Speak`) in `TopBar`; desktop screen-capture/computer-use not in P9 scope |

#### Group H — App Settings & Simulation (`#85–#88`)
| # | Control / Feature | Classification | Phase 9 Target / Notes |
|---|---|---|---|
| 85 | `Settings categories` | Already Implemented & Verified | `settings_appearance` & `settings_runtime` |
| 86 | `Settings controls` | Already Implemented & Verified | Typography, density, reduced-motion, quality tier, FPS, brain preset |
| 87 | `Default model / local endpoints` | Already Implemented & Verified | `ProviderSettingsSection` (`Ollama`, `LM Studio`, `vLLM`, cloud gateways) |
| 88 | `Simulation gallery / Light-Dark` | Deferred to P10 | Multi-theme office gallery & full visual redesign deferred to Phase 10 |

---

## 3. Component Architecture & Three-Plane Data Flow (`P9-02` – `P9-10`)

```text
+---------------------------------------------------------------------------------------------------+
| PLANE 1: React / TypeScript UI (Preserved AtelierOS Glass & Pixel Tokens)                         |
|                                                                                                   |
|  LeftPanel.tsx ──► WorkspaceStageHost.tsx                                                         |
|                     ├─ Agents -> AgentWorkbench.tsx                                               |
|                     │    ├─ Agent Roster + Create/Edit (from RoleProfile Templates / JSON Import) |
|                     │    ├─ Tabs (bound by canonical agentId + sessionId):                        |
|                     │    │   [Inbox] [Tasks] [Terminal] [History] [Knowledge]                     |
|                     │    └─ [Temps / Workers] (real subagent_activations lifecycle)                 |
|                     ├─ Tasks -> TasksWorkspace.tsx (List/Kanban + Checker Review + Parent/Deps)   |
|                     ├─ Inbox -> InboxWorkspace.tsx (AskMe/Team/Everyone/Outside/Alerts + Compose) |
|                     ├─ Processes -> ProcessesWorkspace.tsx                                        |
|                     ├─ Terminals -> RuntimeTerminalWorkspace.tsx (Multi-tab + Split + Pin)        |
|                     ├─ Inspectors -> AgentInspectorView.tsx (12 Sections, shared w/ RightPanel)   |
|                     ├─ Memory -> MemoryWorkspace.tsx (Search/Create/Revisions/Candidates/Episodic)|
|                     ├─ Projects -> ProjectsWorkspace.tsx (Git status/diff/leases/tasks/memory)    |
|                     └─ CapabilitiesCenter.tsx (MCP, Skills, Tools, Integrations, Automations)     |
|                                                                                                   |
|  Spatial Stage (2D Phaser + 3D Three.js, ZERO Geometry Edits)                                     |
|   ├─ AgentBadgeOverlay.tsx ◄── useSyncExternalStore(agentBadgeModel)                              |
|   │   ├─ Registered agent anchors + Real child subagent worker anchors & parent-child tethers     |
|   ├─ RoomBoards.ts (3D) + OfficeScene.ts (2D) ◄── ProjectorSourceBinding (atelier.projectorBindings.v1)
|   └─ RightPanel.tsx ──► Progressive-disclosure Inspector + Projector Picker + Child Worker Card   |
+-----------------------------------------------+---------------------------------------------------+
                                                | Typed Tauri IPC (`invoke`, `listen`)
+-----------------------------------------------v---------------------------------------------------+
| PLANE 2: Rust Host & Canonical SQLite Owner (`src-tauri/src/`)                                    |
|  - Canonical `atelieros.db` (`v8`, NO schema v9 needed — projector bindings in `app_settings`)    |
|  - Fail-closed `validate_isolated_launch_guard` (`ATELIEROS_REQUIRE_ISOLATED_DATA_DIR`)          |
|  - New read-only `workspace_git_status` command (`git status --porcelain=v1 -b`, `git diff`)      |
|  - Existing P1–P8 stores (`migrations.rs`, `phase6_store.rs`, `phase7_store.rs`, `phase8_store.rs`)|
|  - Windows Credential Vault (`vault.rs`), ConPTY + Job Objects (`runtime_supervisor/`)            |
+-----------------------------------------------+---------------------------------------------------+
                                                | Authenticated Loopback RPC (`X-Atelier-Supervisor-Token`)
+-----------------------------------------------v---------------------------------------------------+
| PLANE 3: Python Runtime Engine (`python_engine/`)                                                 |
|  - `ceo_orchestrator.py` + `delegation_service.py` + `subagent_manager.py`                        |
|    * New Independent Checker helper (`request_independent_review` -> read-only reviewer child)     |
|  - `memory_service.py`, `skills_service.py` (+ new `builtin_skills/spatial-office-ui/`),          |
|    `mcp_runtime.py`, `integrations_service.py`, `automation_service.py`                           |
+---------------------------------------------------------------------------------------------------+
```

### Key Non-Duplication & State Integrity Rules
1. **No Schema v9 Migration:** Projector bindings persist cleanly via `db_upsert_setting("atelier.projectorBindings.v1", ...)` in existing `app_settings`.
2. **Single Source of Truth:**
   - Conversations/Inbox use `agent_messages`, `inbox_items`, `ceo_turn`, `subagent_send_message`.
   - Tasks & Subtasks use `tasks` (`parentTaskId`, `dependenciesJson`, `verificationJson`).
   - Temporary Workers use `subagent_activations` (never UI-invented state).
   - Terminals anchor strictly on `agentId + sessionId`.
   - Operational Inspector sections share one modular component (`OperationalInspectorSections.tsx`) across `RightPanel.tsx` and `AgentInspectorView.tsx`.
3. **2D/3D State Preservation:** Switching `viewMode` (`3D <-> 2D`) never touches `AtelierEngine`, `RuntimeSupervisor`, `SidecarManager`, `AgentWorkbench`, `RuntimeTerminalWorkspace`, or `ProjectorSourceBinding` stores.
