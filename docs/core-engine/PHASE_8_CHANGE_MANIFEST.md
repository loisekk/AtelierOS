# Phase 8 Change Manifest

- **Branch:** `feat/core-engine-phase-8` (`HEAD = 0caa4e1`, branched cleanly from uncommitted Phase 7 working tree without resets, stashes, commits, or pushes)
- **Baseline Snapshot Preserved:** `C:\Users\yashb\.gemini\antigravity\brain\8ae71320-db73-428f-aaa8-927ec511f3c8\scratch\p7-baseline-snapshot-20261216T172542Z\` (`p7_baseline_sha256.json` covering `141` P5/P6/P7 modified + untracked files, `p7_status.txt`, `p7_tracked.patch` `703,346` bytes, `head.txt`, `source_branch.txt`)
- **Preserved Prior Manifests:** [PHASE_6_CHANGE_MANIFEST.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_6_CHANGE_MANIFEST.md), [PHASE_7_CHANGE_MANIFEST.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_7_CHANGE_MANIFEST.md) (SHA-256 `4D0EFF9D88A5F36FA2A175FCD2C73AC89D0DCD167C2B92141EAF7E5668414DF5` unchanged)
- **Phase 8 File Accounting (`54` Phase 8 files):** `3` tracked files modified cleanly from P7 (`environment.rs`, `runtime_supervisor/tests.rs`, `sidecar.rs`), `18` inherited dirty tracked files extended (`14` source/test/script files + `4` core-engine architecture docs), `7` inherited untracked files extended, `24` newly created code/skill/test/script files, and `2` new Phase 8 report/manifest docs (`PHASE_8_IMPLEMENTATION_REPORT.md`, `PHASE_8_CHANGE_MANIFEST.md`); `95` carried-over P5/P6/P7 files remain byte-for-byte untouched.
- **Office Geometry Preservation:** Zero files in `client/atelier-planner/src/features/canvas/` or `client/atelier-planner/src/features/office2d/` were modified in Phase 8 (`validate-2d-layout.py` `9/9` checks pass; `10` rooms, `226` furniture, `8` workstations).

---

## 1. Phase 8 Modified Tracked Files (`3` Clean at P7 + `18` Inherited P5–P7 Extensions)

### 1.1 Tracked Files Clean at P7 Baseline (`3` Files)

| File | Phase 8 Scope |
|---|---|
| [environment.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/environment.rs) | Added `build_mcp_child_env`, `is_forbidden_secret_key`, and minimal base env filtering stripping internal `ATELIER_*` vars before spawning supervised MCP `stdio` children |
| [tests.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/tests.rs) | Added live `supervisor_live_mcp_stdio_bridge_discovery` and security validation tests proving real Python MCP `stdio_supervised` spawn, JSON-RPC discovery/invocation, and cleanup |
| [sidecar.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/sidecar.rs) | Added `startup_lock: Mutex<()>` serializing `SidecarManager::ensure_running()` so concurrent Phase 8 Tauri UI requests never race sidecar boot |

### 1.2 Inherited Tracked Files Extended in Phase 8 (`18` Files)

| File | Phase 8 Delta |
|---|---|
| [lib.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/lib.rs) | Registered `phase8_store`, `open_external_https_url`, Vault credential commands (`vault_{set,delete,*}` for MCP env, integration, refresh, webhook), DB read commands, `encode_query_component`, and `33` Phase 8 IPC commands (`mcp_*`, `integration*`, `skills_catalog_*`, `skill_set_enabled`, `capabilities_list_permissions`, `automation*`) |
| [migrations.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/migrations.rs) | Forward-only `LATEST_SCHEMA_VERSION = 8` (`core_engine_v8_integrations_mcp_automations`): extended `mcp_servers` (`9` columns) and added `integrations`, `oauth_pkce_states`, `automations`, `automation_runs`, `webhook_nonces` |
| [discovery.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/discovery.rs) | Added `validate_mcp_stdio_command` rejecting shells (`cmd`, `powershell`, `pwsh`, `bash`, `sh`, `wsl`), empty/control-char args, and unsafe executables |
| [mod.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/mod.rs) | Added `session_kind = "mcp_stdio"` supervised process spawn validation, `env_refs` Vault resolution (enabled+trusted gated), and cleanup |
| [process.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/process.rs) | Added `spawn_stdio_supervised_with_env_pairs` & pipe readers bridging newline-delimited JSON-RPC over supervised Win32 Job Object stdio pipes |
| [rpc.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/runtime_supervisor/rpc.rs) | Added `/supervisor/db/phase8/*` persistence routes and `/supervisor/secrets/{mcp,integration,integration-refresh,webhook}/*` Vault RPCs |
| [vault.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/vault.rs) | Added integration token, refresh token, MCP env ref, and webhook HMAC Vault key builders and secret storage helpers |
| [CapabilitiesCenter.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/CapabilitiesCenter.tsx) | Wired real `McpCenterPanel`, `IntegrationsCenterPanel`, `SkillsCenterPanel`, `AgentPermissionsSection`, and `AutomationsCenterPanel`; resolved `.` workspace via `defaultWorkspaceRoot` |
| [phase4Contracts.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/phase4Contracts.ts) | Promoted `mcp`, `skills`, `tools`, `integrations`, `automations` capabilities tabs to `'active'` (leaving `memory` unchanged) |
| [orchestration.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/platform/orchestration.ts) | Added Phase 8 TypeScript contracts, `33` Tauri IPC wrappers, and shared `formatIpcError()` helper |
| [main.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/main.py) | Fixed `_resolve_ui_workspace` (`NameError: Path` + relative `.` resolution) and registered `/api/mcp/*`, `/api/integrations/*`, `/api/skills/*`, `/api/capabilities/permissions`, and `/api/automations/*` |
| [orchestrator.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/orchestrator.py) | Connected Phase 8 integration/skill/MCP/automation initialization hooks into `AsyncOrchestrator` runtime lifecycle |
| [supervisor_client.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/supervisor_client.py) | Added authenticated HTTP client helpers for `/supervisor/db/phase8/*` and `/supervisor/secrets/*` |
| [verify_p4_desktop_ui.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/verify_p4_desktop_ui.py) | Updated Playwright UI test expectations for newly active Integrations & Automations panels |
| [02_THREAT_MODEL.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/02_THREAT_MODEL.md) | Documented Section 7 Phase 8 security boundaries (MCP `stdio_supervised`, secret-free JSON config, OAuth PKCE, capability intersection, HMAC webhooks) |
| [03_PERFORMANCE_BASELINE.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/03_PERFORMANCE_BASELINE.md) | Appended Section 10 measured Phase 8 isolated desktop performance, startup, and MCP discovery latency |
| [04_ADAPTER_AND_EVENT_CONTRACTS.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/04_ADAPTER_AND_EVENT_CONTRACTS.md) | Appended Section 8 SQLite `v8` contracts, Rust/Python/Tauri endpoints, and `in_app_while_running` scheduler semantics |
| [05_PHASE_PLAN_AND_ACCEPTANCE.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/05_PHASE_PLAN_AND_ACCEPTANCE.md) | Updated Phase 8 milestone acceptance gate status |

---

## 2. Inherited Untracked Files Extended in Phase 8 (`7` Files)

| File | Phase 8 Delta |
|---|---|
| [phase6_store.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/phase6_store.rs) | Extended `mcp_servers` persistence struct/SQL for `config_version`, `scope`, `args_json`, `env_refs_json`, `settings_json`, `allowed_tools_json`, `permission_meta_json`, `last_health_at`, `active_pid`, plus `delete_mcp_server_conn` |
| [phase7_store.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/phase7_store.rs) | Shared SQLite/supervisor interop used by CEO/subagent capability execution |
| [ceo_orchestrator.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/ceo_orchestrator.py) | Wired live `RunCapabilitySnapshot` + `ToolInvocationPipeline` tool-calling loop (`tool_loop.py`) for CEO turns |
| [invocation_pipeline.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/invocation_pipeline.py) | Coordinated `_manifest_to_policy_kind` external/extension/mcp scope gating without weakening JIT/always-approve gates or `read_only` deny bounds |
| [mcp_runtime.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/mcp_runtime.py) | Implemented `stdio_supervised` structured pipe bridge with clean stream-close teardown, versioned secret-free `configVersion=1` import/export, health check, enable/disable, and disconnect lifecycle |
| [skills_service.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/skills_service.py) | Registered built-in skill packages (`python_engine/builtin_skills/`) and `.agents/skills/` (preserving Ponytail & TestSprite read-only/locked) + enable/disable persistence |
| [subagent_manager.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/subagent_manager.py) | Wired intersected parent/role `RunCapabilitySnapshot` + `ToolInvocationPipeline` execution into managed subagent runs |

---

## 3. Newly Created Phase 8 Files (`26` Files Total)

| Category | Files | Purpose |
|---|---|---|
| **Rust Store (`1`)** | [phase8_store.rs](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/src/phase8_store.rs) | Canonical SQLite `v8` store for `integrations`, `oauth_pkce_states` (+ `OAuthPkceMemoryStore`), `automations`, `automation_runs`, `webhook_nonces`, startup reconciliation, and v8 migration tests |
| **Python Engine Services (`3`)** | [integrations_service.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/integrations_service.py), [automation_service.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/automation_service.py), [tool_loop.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/tool_loop.py) | 8-provider official catalog + OAuth 2.0 PKCE + capability execution, durable cron/interval/event/webhook automation engine (`in_app_while_running`), and shared CEO/subagent gateway tool loop |
| **Built-In Skill Packages (`12`)** | `python_engine/builtin_skills/` (`presentation-pptx/`, `research-verification/`, `software-engineering/`, `technical-documentation/`, `testing-debugging/`, `ui-ux-design/`, each with `SKILL.md` + `references/` or `templates/`) | 6 original reusable progressive-loading `SKILL.md` packages complementing the preserved `.agents/skills/ponytail*` package |
| **Frontend React Panels (`5`)** | [McpCenterPanel.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/McpCenterPanel.tsx), [IntegrationsCenterPanel.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/IntegrationsCenterPanel.tsx), [SkillsCenterPanel.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/SkillsCenterPanel.tsx), [AutomationsCenterPanel.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AutomationsCenterPanel.tsx), [AgentPermissionsSection.tsx](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/components/AgentPermissionsSection.tsx) | Functional UI controls wired directly to Tauri/Sidecar APIs (no fake connected states or redesign of existing shell) |
| **Test & Verification Suites (`3`)** | [test_phase8_engine.py](file:///c:/Users/yashb/Desktop/open-agents/python_engine/test_phase8_engine.py), [test-phase8-ui-contracts.ts](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/scripts/test-phase8-ui-contracts.ts), [verify_p8_desktop_isolated.py](file:///c:/Users/yashb/Desktop/open-agents/scripts/verify_p8_desktop_isolated.py) | Backend Phase 8 unit/integration tests, frontend 33-command IPC contract verification, and isolated release desktop E2E suite |
| **Phase 8 Deliverables (`2`)** | [PHASE_8_IMPLEMENTATION_REPORT.md](file:///c:/Users/yashb/Desktop/open-agents/docs/core-engine/PHASE_8_IMPLEMENTATION_REPORT.md), `PHASE_8_CHANGE_MANIFEST.md` (this file) | Architecture summary, verification record, honest gap disclosure, and file manifest |

---

## 4. Protected User Assets & Host Database Integrity Record

- **Host SQLite Database History:**
  - Across `cargo test --locked`, `cargo test --locked --features microsoft-store`, Python suites, Playwright UI tests, and isolated native desktop E2E (`verify_p8_desktop_isolated.py`), `C:\Users\yashb\AppData\Roaming\com.atelieros.desktop\atelieros.db` remained byte-for-byte untouched at its `v3` baseline (`151,552` bytes, `SHA-256`: `68D1345806BAA87FF0AE846F4F64293F3245EE3179C05C595F31E518648B4F9D`).
  - Subsequently, running `scripts/benchmark_desktop.py --runs 1` (whose pre-existing `launch_atelier()` isolates `WEBVIEW2_USER_DATA_FOLDER` without overriding `ATELIEROS_DATA_DIR`) ran `atelier-os.exe --features test-isolation` against the default data dir. `migrations.rs` automatically saved a verified `VACUUM INTO` `v3` pre-migration snapshot at `C:\Users\yashb\AppData\Roaming\com.atelieros.desktop\backups\atelieros-pre-migration-v4-1797448060.db` (`151,552` bytes, `SHA-256`: `33A6F0EE6A3A51644840D47C2B2A2F0971959C04FE26038051BF6A32603C94C6`) and upgraded `atelieros.db` forward-only `v3 -> v8` (`622,592` bytes, `SHA-256`: `E203028F7BA3FE58F3881E7642DCC625186F48135633A705ED44B6BAF720BA92`) with `workspaces` (`293` Starter Workspace items, `9` employees), `agents`, and `provider_configs` preserved cleanly.
- **95 Carried-Over P5/P6/P7 Files:** Byte-for-byte unchanged relative to `p7_baseline_sha256.json`.
- **13 Protected User Assets (`SHA-256` verified):**
  - `AGENTS.md`: `B5EC5ECF676796BDFFDEC9871A5033C88E95389D9EFA0A2C8C0D83FBB1D6DBAD`
  - `AtelierOS Pixel 2d-v1.png`: `F8A42916CCF9E1E8CFE3FBC98FE19FF3BED1CBCD906A707CCFB9835AD2BA07A4`
  - `research/atelier-starter-v1/starter_v1_walkthrough.webm`: `E10F8E33A09284C31BB1906F04DAC81019F7CEAC396870DC33BBFE3365D22BD2`
  - `.agents/skills/ponytail/LICENSE`: `FB1BC6909AC3EF82D5C22106E32EF682B0CFF66788FA915FB9B53B15C9D2F3AB`
  - `.agents/skills/ponytail/SKILL.md`: `9BADD22A32E19CB884E46DFA8D3AAE82BB81DFA5484105B8B4F0262DF823A509`
  - `.agents/skills/ponytail-audit/SKILL.md`: `19DF282541B8E7E658C1587A04BC0A9A39598632A7A9881158902033F73C5C4A`
  - `.agents/skills/ponytail-debt/SKILL.md`: `B5EC2762F6BA8C4AF9EA7173AA6C9F91B88655A25E43F9DE0264F6CE8722B25F`
  - `.agents/skills/ponytail-gain/SKILL.md`: `231034A896D6762E4B5C8468287083422C56B499119976EC9F76821F7D083090`
  - `.agents/skills/ponytail-help/SKILL.md`: `86AB0CE0AF70CBEEEEF499D5C884873B393F87F86401DCC45553662CE2C1EFF9`
  - `.agents/skills/ponytail-review/SKILL.md`: `33FE4EBE22A460924E5D4A261E223DF22E409CC94AB76182BEE9FB91A3EF022E`
  - `.agents/skills/testsprite-ci/SKILL.md`: `4EF1FA4700A81F3D31176B3F807A9C3B1C695BBBB98C2A52C146BCECD999AA4E`
  - `.agents/skills/testsprite-onboard/SKILL.md`: `470318E03577BD2FC9E27122F3D75E6C222ADCDA5070F9C4B98D7B69E9F9E4D0`
  - `.agents/skills/testsprite-verify/SKILL.md`: `7813DD7D486EC298A6CC508A66BD6D2DD7362AABFC5104E98E6CC0122A5AA8C8`
- **Git Discipline:** Zero commits, zero pushes, zero `git reset --hard`, zero `git clean -fd`, zero destructive stashes or checkouts executed.
