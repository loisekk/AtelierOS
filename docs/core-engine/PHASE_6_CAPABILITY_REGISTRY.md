# Phase 6 — Modular Capability Registry & Tool Invocation Pipeline

- **Document:** `PHASE_6_CAPABILITY_REGISTRY.md`
- **Modules:** `python_engine/capability_registry.py`, `invocation_pipeline.py`, `builtin_capabilities.py`, `skills_service.py`, `agent_capability_profiles` / `capability_grants` / `run_capability_snapshots` in `phase6_store.rs`

---

## 1. Capability Architecture & Providers

Capabilities follow a strict contract/provider/consumer boundary without importing the agent orchestrator:

| Provider ID | Kind | Capabilities Exposed | Authoritative Policy Default |
|---|---|---|---|
| `builtin_workspace` | `builtin` | `builtin.workspace.read_file`, `list_dir`, `write_file`, `git_status` | `read_only_local` (`auto_allow`) / `workspace_write` (`grant_or_approve`) |
| `knowledge_core` | `knowledge` | `knowledge.memory.search`, `memory.propose`, `recall.search`, `skills.load`, `skills.read_reference` | Read-only search/load (`auto_allow`); memory & skill writes enter candidate staging queues (`pending_review`) |
| `mcp_runtime` | `mcp` | `<server_id>::<tool_name>` (Streamable HTTP MCP servers only) | `external_write` (`grant_or_approve`); external `readOnlyHint` ignored |

Every manifest declares `capability_id`, `provider_id`, `kind`, `version`, validated JSON root (`type: "object"`) `input_schema`, optional `output_schema`, `source_ref`, authoritative `risk_class`, `approval_policy`, and `timeout_ms`.

---

## 2. Deny-by-Default Profiles & Immutable Run Snapshots

1. **Profile Enforcement (`AgentCapabilityProfile`):**
   - Unconfigured agents have empty `allowed_capabilities`, `allowed_mcp_servers`, `allowed_mcp_tools`, and `allowed_skills` (`deny_all` by default).
   - `denied_capabilities` always overrides allowed entries.
   - `allowed_workspace_roots` restricts canonical path targets alongside workspace containment.
2. **Snapshot Lock (`RunCapabilitySnapshot`):**
   - Built once at run start via `CapabilityRegistry.build_run_snapshot(...)`.
   - Filters manifests by `permits_manifest`, captures matching active non-revoked/non-expired `CapabilityGrant`s bound to `(capability_id, provider_version, agent_id, workspace_root)`, computes SHA-256 `snapshot_digest`, and persists to SQLite `run_capability_snapshots` + `capability.snapshot.locked` audit event.
   - Newly discovered tools or mid-run profile changes never inject into an in-flight `RunCapabilitySnapshot`.

---

## 3. Nine-Stage Tool Invocation Pipeline (`ToolInvocationPipeline.invoke`)

1. **Snapshot Lookup:** Reject any capability absent from `snapshot.manifests`.
2. **Argument Bounds & JSON Schema Validation (`jsonschema`):** Reject non-objects, >128 KiB arguments, unexpected fields, or invalid schemas.
3. **Canonical Workspace Containment:** Resolve path parameters against `allowed_workspace_roots` via `resolve_within_workspace`; fail closed on traversal or escapes.
4. **Action Classification:** Bind SHA-256 `actionDigest` over `(agent_id, run_id, session_id, workspace_root, scope, capability_id, version, canonical_targets, exact_arguments)`.
5. **Policy & Bounded Grant Decision:** Check authoritative `approval_policy` (`deny` / `always_approve` / `grant_or_approve` / `auto_allow`) and `PolicyEngine`. Destructive, sensitive, or external-write operations reject downgrading via server hints.
6. **Single-Use Exact `actionDigest` Approval Gate (`ApprovalGateService`):** Creates explicit `approval_requests` row or atomically consumes single-use approval via Rust `consume_approved_action_conn` (rejecting parameter mutation or replay).
7. **Timeout & Cancellation Execution:** Runs `provider.invoke(...)` under `asyncio.wait_for`, calling `provider.cancel(invocation_id)` on timeout or `CancelledError`.
8. **Output Validation & Secret Redaction:** Enforces 128 KiB response cap, validates optional `output_schema`, redacts matched secrets (`redact_detected_secrets`).
9. **Durable Audit Trail:** Appends redacted `tool.invocation.{completed,denied,approval_required,failed,cancelled}` record to `execution_events`.
