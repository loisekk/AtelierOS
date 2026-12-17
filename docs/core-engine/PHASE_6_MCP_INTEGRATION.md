# Phase 6 — MCP Runtime Integration (`mcp==2.3.0`)

- **Document:** `PHASE_6_MCP_INTEGRATION.md`
- **Pinned Dependency:** `mcp==2.3.0` (`python_engine/requirements.txt`) supporting MCP specification `2026-07-28` and backward-compatible protocol negotiation
- **Implementation:** `python_engine/mcp_runtime.py`, `client/atelier-planner/src-tauri/src/vault.rs` (`atelier:mcp:*`), `phase6_store.rs` (`mcp_servers`), `rpc.rs` (`/supervisor/secrets/mcp/<id>`)

---

## 1. Transport Support & Honest Architecture Boundaries

| Transport Mode | Support Status | Enforcement & Rationale |
|---|---|---|
| **Streamable HTTP (`streamable_http`)** | **Implemented & verified** | Uses `mcp.client.streamable_http.streamable_http_client` (`httpx2.AsyncClient`, `follow_redirects=False`, same-origin redirect protection, 1 MiB max SSE event size, 128 KiB tool response cap). URL validated by `endpoint_security.validate_endpoint_url` against cloud metadata hosts, link-local IPs, credentials-in-URL, and DNS rebinding. |
| **Local STDIO (`stdio_unsupported`)** | **Truthfully unsupported (`unsupported_transport`)** | Rust owns native Win32 Job Object / process supervision. Python is explicitly prohibited from spawning unmanaged child STDIO servers outside Rust supervision, and ConPTY is reserved for interactive terminals rather than structured JSON-RPC stdio streams. Deferred pending a dedicated Rust-supervised structured pipe bridge. |
| **Legacy HTTP+SSE (`sse`)** | **Deprecated / Rejected** | Classified as `unsupported_transport` per MCP `2026-07-28` deprecation guidance. |

---

## 2. Lazy Connection Lifecycle & Trust Boundaries

- **Identity:** Deterministic `server_id = mcp_<slug>_<sha256(workspace_root|key)[:12]>` stored in SQLite `mcp_servers` (never keyed on mutable display names).
- **Discovery Only at Startup:** `discover_workspace_config` reads `.mcp.json` safely, strips all `env` values before persistence, sets `enabled = false`, `trust_state = 'pending_trust'` / `'untrusted'`, and NEVER opens network connections eagerly.
- **Lifecycle States:** `discovered` → `pending_authorization` → `disconnected` → `connecting` → `connected` → `degraded` / `failed` → `disabled` / `revoked` / `unsupported_transport`.
- **Credential Security:** Remote tokens are stored exclusively in Windows Credential Manager (`AtelierOS/mcp/<server_id>`, opaque `secret_ref = 'atelier:mcp:<server_id>'`). Python fetches the token over loopback `GET /supervisor/secrets/mcp/<server_id>`, where Rust verifies BOTH `X-Atelier-Supervisor-Token` AND `mcp_servers.enabled = 1 AND trust_state = 'trusted'` before releasing the token to memory only. Secrets never enter SQLite, React IPC, `.mcp.json`, or logs.
- **Tool Namespacing & Untrusted Metadata:** Discovered tools map to `<server_id>::<tool_name>`, compute `tool_list_hash` for change detection, validate `inputSchema`/`outputSchema`, sanitize/cap descriptions (<=512 chars), and ignore server `readOnlyHint`/`destructiveHint` annotations during authorization.
