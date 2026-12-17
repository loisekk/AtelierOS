# Phase 9 Change Manifest

- **Branch:** `feat/core-engine-phase-9` (`HEAD = 0caa4e1a6ca131f225759d57af5f9a0f111add62`, created cleanly atop uncommitted Phase 8 tree without resets/commits/pushes)
- **Baseline Snapshot Preserved:** `C:\Users\yashb\.gemini\antigravity\brain\2efe6a93-b8c2-4ac8-8dcd-9e0647b0eda2\scratch\p8-baseline-snapshot-20261217T091324Z\` (`p8_baseline_sha256.json`, `p8_tracked.patch`, `pre_p9_screenshots/01..06`, `post_p9_screenshots/01..06`)
- **Preserved Prior Manifests:** `PHASE_6_CHANGE_MANIFEST.md`, `PHASE_7_CHANGE_MANIFEST.md`, `PHASE_8_CHANGE_MANIFEST.md`
- **File Accounting:** `8` tracked files clean at P8 modified in P9 (`3` source + `1` benchmark script + `4` core-engine docs), `23` inherited Phase 5–8 files extended in P9, `15` new Phase 9 files created (`11` code/skill/test/spec + `4` Phase 9 reports), and `122` carried-over P5–P8 files byte-for-byte untouched.
- **2D/3D Building Geometry Preservation:** Zero geometry, room, furniture, door, or camera physics edits (`validate-2d-layout.py` `9/9`, `10` rooms, `226` furniture, `8` workstations; `AtelierOS Pixel 2d-v1.png` SHA-256 unchanged).

---

## 1. Tracked Files Clean at P8 Modified in Phase 9 (`8` Files)

| File | Phase 9 Change |
|---|---|
| [RoomBoards.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/RoomBoards.ts) | Live projector binding renderer supporting selected source (`terminal`, `tasks`, `trace`, `team`, `logs`, `memory`, `diff`, `summary`) & owner identity while defaulting read-only |
| [Office2DRenderer.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/renderer/Office2DRenderer.ts) | Synced projector selection highlight / owner parity indicator in fallback 2D renderer |
| [hitTest.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/renderer/hitTest.ts) | Added `wall_screen` / `projector_screen` spatial hit-testing (`hitTestScreen`) for 2D office clicks |
| [benchmark_desktop.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/benchmark_desktop.py) | Fixed `launch_atelier` to enforce temporary isolated `ATELIEROS_DATA_DIR`, `WEBVIEW2_USER_DATA_FOLDER`, and `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` fail-closed guard |
| [02_THREAT_MODEL.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/02_THREAT_MODEL.md) | Appended Section 8 Phase 9 isolation guard, read-only Git redaction, checker evidence, and read-only projector boundaries |
| [03_PERFORMANCE_BASELINE.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/03_PERFORMANCE_BASELINE.md) | Appended Section 11 Phase 9 3-run isolated desktop metrics and `291` vs `293` geometry parity note |
| [04_ADAPTER_AND_EVENT_CONTRACTS.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/04_ADAPTER_AND_EVENT_CONTRACTS.md) | Appended Section 9 Phase 9 IPCs, checker review contracts, settings key `"atelier.projectorBindings.v1"`, and `task.review.completed` event |
| [05_PHASE_PLAN_AND_ACCEPTANCE.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/05_PHASE_PLAN_AND_ACCEPTANCE.md) | Added Milestone 3 (Phase 9 completed & verified) and strict Phase 10 visual redesign boundary |

---

## 2. Inherited Phase 5–8 Files Extended in Phase 9 (`23` Files)

| File | Phase 9 Delta |
|---|---|
| [lib.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs) | Fail-closed `validate_isolated_launch_guard`, window-state skip when isolated, `atelier.projectorBindings.v1` setting allowlist, read-only `workspace_git_status` (canonicalized + redacted) + unit test, `orchestrator_request_review`, `db_get_team_task_meta` |
| [sidecar.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/sidecar.rs) | Propagates isolated `ATELIEROS_DATA_DIR` cleanly into spawned Python sidecar environment |
| [App.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/app/App.tsx) | Wires projector selection/persistence (`atelier.projectorBindings.v1`), child-worker spatial state, `onPinToProjector`, and unified workspace callbacks across 2D & 3D |
| [AtelierEngine.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts) | Adds interactive 3D picking/focus for `wall_screen` / `projector_screen` items and syncs projector bindings |
| [Office2DCanvas.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/Office2DCanvas.tsx) | Forwards projector bindings, click selection, and subagent hierarchy overlay state in fallback 2D mode |
| [OfficeScene.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts) | Adds Phaser pointer hit-testing for `wall_screen` / `projector_screen` screens while preserving tile/camera physics |
| [agentBadgeModel.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/agentBadgeModel.ts) | Extends badge projection model with real Phase 7 parent-child worker nodes and hierarchy relationships |
| [AgentBadgeOverlay.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentBadgeOverlay.tsx) | Renders real clickable child-worker pills and parent-child SVG tethers inside existing throttled `useSyncExternalStore` projection |
| [AgentInspectorView.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentInspectorView.tsx) | Reorganized into 12 `CollapsibleInspectorSection` panels with Git status, memory, capabilities, child subagents, checker findings, and honest adapter-gated controls |
| [AgentOrchestrationWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentOrchestrationWorkspace.tsx) | Hosts the new `AgentWorkbench` inside the canonical `agents` tab using shared helpers |
| [AgentPermissionsSection.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentPermissionsSection.tsx) | Supports external `selectedAgentId` linking from `AgentWorkbench` and inspector views |
| [CapabilitiesCenter.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx) | Replaces Phase 6 Memory placeholder with `MemoryWorkspace` and inline Projects list with `ProjectsWorkspace` |
| [InboxWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/InboxWorkspace.tsx) | Adds 6 audience channels (`All Channels`, `Ask Me`, `Your Team`, `Everyone`, `Outside`, `Alerts`), separated approvals callout, and team composer |
| [RightPanel.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/RightPanel.tsx) | Removes fake/duplicate runtime details card; adds collapsible Subagents/Quick-Navigate sections, `projector-inspector-card`, and `child-worker-inspector-card` |
| [RuntimeTerminalWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/RuntimeTerminalWorkspace.tsx) | Adds multi-tab session bar, pin/unpin, close, rail collapse, read-only Split Compare pane, Mode A/B/C headers, redacted `Copy Transcript`, and `Projector` binding |
| [TasksWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/TasksWorkspace.tsx) | Adds inline assignee dropdown, parent/subtask linking, `Request Independent Review` button, checker verdict panel, and `Approve & Complete` flow |
| [WorkspaceStageHost.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/WorkspaceStageHost.tsx) | Threads `onPinToProjector`, provider lists, and preselected agent IDs cleanly through dedicated workspace routes |
| [phase4Contracts.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/phase4Contracts.ts) | Promotes `memory` tab contract status from `'planned'` to `'active'` |
| [desktopBridge.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/platform/desktopBridge.ts) | Syncs `atelier.projectorBindings.v1` and adds `getDesktopSetting`/`setDesktopSetting` helpers |
| [orchestration.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/platform/orchestration.ts) | Adds Phase 9 TypeScript types, IPC wrappers (`workspace_git_status`, `orchestrator_request_review`, `db_get_team_task_meta`, memory/lease/usage helpers), `parseProjectorBindings`, `classifyInboxChannel`, and `parseCheckerReviewFromTask` |
| [delegation_service.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/delegation_service.py) | Adds `parent_task_id` on `DelegationTaskSpec` and `request_independent_review(...)` non-overwriting checker workflow with evidence enforcement |
| [main.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/main.py) | Adds authenticated `POST /api/orchestrator/tasks/{task_id}/request-review` endpoint |
| [verify_p8_desktop_isolated.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/verify_p8_desktop_isolated.py) | Enforces `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` and `WEBVIEW2_USER_DATA_FOLDER` fail-closed isolation checks |

---

## 3. Newly Created Phase 9 Files (`15` Files)

| Category | Files | Purpose |
|---|---|---|
| **Frontend Workspaces & Helpers (`5`)** | [AgentWorkbench.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentWorkbench.tsx), [MemoryWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/MemoryWorkspace.tsx), [ProjectsWorkspace.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/ProjectsWorkspace.tsx), [OperationalInspectorSections.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/OperationalInspectorSections.tsx), [inspectorHelpers.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/inspectorHelpers.ts) | Per-agent 6-tab Workbench + Temps view, live SQLite FTS5 Memory workspace, Git/Lease Projects view, shared accordion/pill primitives |
| **Built-In Spatial Skill (`2`)** | [SKILL.md](file:///c:/Users/yashb/Desktop/open-agents/python_engine/builtin_skills/spatial-office-ui/SKILL.md), [2d-3d-parity-checklist.md](file:///c:/Users/yashb/Desktop/open-agents/python_engine/builtin_skills/spatial-office-ui/references/2d-3d-parity-checklist.md) | Declarative `spatial-office-ui` package (zero scripts) documenting 2D/3D parity & geometry locks |
| **Test & Verification Suites (`3`)** | [test-phase9-ui-contracts.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/scripts/test-phase9-ui-contracts.ts), [test_phase9_review_and_skill.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/test_phase9_review_and_skill.py), [verify_p9_desktop_isolated.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/verify_p9_desktop_isolated.py) | Frontend P9 pure contract checks, Python checker-review + skill checks, isolated desktop Workflows A–D & restart E2E |
| **Phase 9 Documentation (`5`)** | [PHASE_9_ARCHITECTURE_AND_DESIGN.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_9_ARCHITECTURE_AND_DESIGN.md), [PHASE_9_IMPLEMENTATION_REPORT.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_9_IMPLEMENTATION_REPORT.md), [PHASE_9_CHANGE_MANIFEST.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_9_CHANGE_MANIFEST.md), [PHASE_9_TEST_MATRIX.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_9_TEST_MATRIX.md), [PHASE_9_BENCHMARKS.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_9_BENCHMARKS.md) | 88-entry UI coverage audit, architecture spec, implementation summary, manifest, test matrix, and benchmark parity report |

---

## 4. Protected User Assets & Host Database Verification (`SHA-256`)

- **Host SQLite Database (`%APPDATA%\com.atelieros.desktop\atelieros.db`, v8, `293` Starter items):** `E203028F7BA3FE58F3881E7642DCC625186F48135633A705ED44B6BAF720BA92` *(unchanged)*
- **`v3` Pre-Migration Backup (`atelieros-pre-migration-v4-1797448060.db`):** `33A6F0EE6A3A51644840D47C2B2A2F0971959C04FE26038051BF6A32603C94C6` *(unchanged)*
- **`AGENTS.md`:** `B5EC5ECF676796BDFFDEC9871A5033C88E95389D9EFA0A2C8C0D83FBB1D6DBAD` *(unchanged)*
- **`AtelierOS Pixel 2d-v1.png`:** `F8A42916CCF9E1E8CFE3FBC98FE19FF3BED1CBCD906A707CCFB9835AD2BA07A4` *(unchanged)*
- **`research/atelier-starter-v1/starter_v1_walkthrough.webm`:** `E10F8E33A09284C31BB1906F04DAC81019F7CEAC396870DC33BBFE3365D22BD2` *(unchanged)*
- **`.agents/skills/ponytail/*` (`7` files) & `.agents/skills/testsprite*/*` (`3` files):** all `10/10` SHA-256 hashes identical to Phase 8 baseline (`PHASE_8_CHANGE_MANIFEST.md`).
- **Git Discipline:** Zero commits, zero pushes, zero destructive resets/cleanups executed.
