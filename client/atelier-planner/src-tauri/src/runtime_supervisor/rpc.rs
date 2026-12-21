use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use serde::Deserialize;

use super::{RuntimeSupervisor, SpawnProcessRequest};
use crate::migrations::{
    append_execution_event_conn, consume_approved_action_conn, create_approval_request_conn,
    current_utc_iso, decide_approval_request_conn, get_agent_session_conn, get_task_conn,
    list_agent_sessions_conn, list_approval_requests_conn, list_runtime_agents_conn,
    list_session_events_conn, search_inbox_items_conn, search_tasks_conn,
    reconcile_stale_runtime_state_conn, transition_inbox_item_conn,
    transition_runtime_agent_conn, transition_task_conn, upsert_agent_session_conn,
    upsert_process_run_conn, upsert_runtime_agent_conn, upsert_task_conn, AgentSessionRecord,
    ApprovalRequestRecord, ConsumeApprovalInput, DecideApprovalInput, ExecutionEventInput,
    ProcessRunRecord, RuntimeAgentRecord, TaskRecord, TransitionAgentInput, TransitionInboxInput,
    TransitionTaskInput,
};
use crate::phase6_store::{
    clear_memory_embeddings_conn, create_memory_conn, decide_memory_candidate_conn,
    delete_mcp_server_conn, get_agent_capability_profile_conn, get_mcp_server_conn,
    get_memory_conn, get_run_capability_snapshot_conn, insert_run_capability_snapshot_conn,
    is_mcp_server_trusted_and_enabled, list_capability_grants_conn, list_capability_registry_conn,
    list_mcp_servers_conn, list_memory_candidates_conn, list_memory_embeddings_conn,
    list_memory_revisions_conn, list_skill_registry_conn, list_skill_write_candidates_conn,
    mutate_memory_conn, read_episodic_slice_conn, search_episodic_history_conn,
    search_memories_conn, set_skill_flags_conn, sha256_bytes, stage_memory_candidate_conn,
    upsert_agent_capability_profile_conn, upsert_capability_grant_conn,
    upsert_capability_registry_conn, upsert_mcp_server_conn, upsert_memory_embedding_conn,
    upsert_skill_registry_conn, upsert_skill_write_candidate_conn, AgentCapabilityProfileRecord,
    CapabilityGrantRecord, CapabilityRegistryRecord, CreateMemoryInput, DecideMemoryCandidateInput,
    McpServerRecord, MemoryCallerContext, MutateMemoryInput, ReadEpisodicSliceInput,
    RunCapabilitySnapshotRecord, SearchEpisodicInput, SearchMemoriesInput, SkillRegistryRecord,
    SkillWriteCandidateRecord, StageMemoryCandidateInput, UpsertMemoryEmbeddingInput,
};
use crate::phase7_store::{
    acquire_workspace_lease_conn, claim_task_conn, create_subagent_activation_conn,
    ensure_root_ceo_agent_conn, get_agent_hierarchy_conn, get_role_profile_conn,
    get_subagent_activation_conn, get_team_task_meta_conn, heartbeat_subagent_activation_conn,
    list_agent_hierarchies_conn, list_agent_messages_conn, list_cli_quota_snapshots_conn,
    list_role_profiles_conn, list_subagent_activations_conn, list_usage_ledger_conn,
    list_workspace_leases_conn, record_usage_conn, release_task_claim_conn,
    release_workspace_lease_conn, seed_default_role_profiles_conn, send_agent_message_conn,
    set_agent_hierarchy_conn, transition_agent_message_state_conn,
    transition_subagent_activation_conn, update_task_team_meta_conn,
    upsert_cli_quota_snapshot_conn, upsert_role_profile_conn, AcquireWorkspaceLeaseInput,
    ClaimTaskInput, CliQuotaSnapshotRecord, CreateActivationInput, EnsureRootCeoInput,
    RecordUsageInput, RoleProfileRecord, SendAgentMessageInput, SetAgentHierarchyInput,
    TransitionActivationInput, UpdateTeamTaskMetaInput,
};
use crate::phase8_store::{
    consume_oauth_pkce_state_conn, create_automation_run_conn, create_oauth_pkce_state_conn,
    delete_automation_conn, delete_integration_conn, get_automation_conn,
    get_automation_run_conn, get_integration_conn, list_automation_runs_conn,
    list_automations_conn, list_integrations_conn, record_webhook_nonce_conn,
    update_automation_run_conn, upsert_automation_conn, upsert_integration_conn,
    CreateAutomationRunInput, CreateOAuthPkceStateInput, UpdateAutomationRunInput,
    UpsertAutomationInput, UpsertIntegrationInput,
};
use super::workspace::canonicalize_workspace_root;
use crate::sidecar::generate_entropy_hex_256;
use crate::vault::{
    delete_integration_refresh_secret, delete_integration_secret, delete_mcp_env_secret,
    delete_mcp_secret, delete_tts_secret, delete_webhook_secret,
    get_integration_refresh_secret_status, get_integration_secret_status,
    get_mcp_env_secret_status, get_tts_secret_status, get_webhook_secret_status,
    make_mcp_env_vault_id, read_integration_refresh_secret_internal,
    read_integration_secret_internal, read_mcp_env_secret_internal, read_mcp_secret_internal,
    read_tts_secret_internal, read_webhook_secret_internal, set_integration_refresh_secret,
    set_integration_secret, set_mcp_env_secret, set_mcp_secret, set_tts_secret, set_webhook_secret,
    ZeroizingSecret,
};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 1024 * 1024;

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if !cleaned.len().is_multiple_of(4) {
        return Err("Invalid base64 payload length".to_string());
    }
    let (chunks, _) = cleaned.as_chunks::<4>();
    let mut out = Vec::with_capacity(chunks.len() * 3);
    for chunk in chunks {
        let mut vals = [0_u8; 4];
        let mut pad = 0usize;
        for (i, &b) in chunk.iter().enumerate() {
            if b == b'=' {
                if i < 2 {
                    return Err("Invalid base64 padding position".to_string());
                }
                pad += 1;
                vals[i] = 0;
            } else {
                if pad > 0 {
                    return Err("Unexpected character after base64 padding".to_string());
                }
                vals[i] = match b {
                    b'A'..=b'Z' => b - b'A',
                    b'a'..=b'z' => b - b'a' + 26,
                    b'0'..=b'9' => b - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err("Invalid base64 character".to_string()),
                };
            }
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if pad < 2 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if pad == 0 {
            out.push((vals[2] << 6) | vals[3]);
        }
    }
    Ok(out)
}

fn encode_base64url_nopad(input: &[u8]) -> String {
    const CHARS: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(CHARS[(b0 >> 2) as usize] as char);
        out.push(CHARS[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(CHARS[(((b1 & 0x0F) << 2) | (b2 >> 6)) as usize] as char);
        }
        if i + 2 < input.len() {
            out.push(CHARS[(b2 & 0x3F) as usize] as char);
        }
        i += 3;
    }
    out
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartPkceReq {
    integration_id: String,
    redirect_uri: String,
    #[serde(default)]
    scopes_json: Option<String>,
    #[serde(default)]
    ttl_seconds: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConsumePkceReq {
    state: String,
    integration_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecretWriteReq {
    #[serde(default)]
    secret: Option<String>,
    #[serde(default)]
    generate: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyNonceReq {
    automation_id: String,
    nonce: String,
    #[serde(default)]
    ttl_seconds: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApprovedRootUpsertReq {
    label: String,
    canonical_path: String,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectScanReq {
    #[serde(default)]
    scan_id: Option<String>,
    #[serde(default)]
    root_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectSelectReq {
    canonical_path: String,
    #[serde(default)]
    mark_used: Option<bool>,
}

pub struct RpcServerHandle {
    pub port: u16,
    pub base_url: String,
    pub token: ZeroizingSecret,
    stop_flag: Arc<AtomicBool>,
    accept_thread: Option<JoinHandle<()>>,
}

impl RpcServerHandle {
    pub fn shutdown(mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        // Wake blocking TcpListener::accept cleanly on loopback.
        let _ = TcpStream::connect(("127.0.0.1", self.port));
        if let Some(t) = self.accept_thread.take() {
            let _ = t.join();
        }
    }
}

pub fn start_rpc_server(supervisor: Arc<RuntimeSupervisor>) -> Result<RpcServerHandle, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("Failed binding loopback supervisor RPC: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed inspecting supervisor RPC address: {e}"))?
        .port();
    let token_str = generate_entropy_hex_256()?;
    let expected_token = Arc::new(ZeroizingSecret::new(token_str.clone()));
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let sup_clone = Arc::clone(&supervisor);

    let accept_thread = std::thread::spawn(move || {
        while !stop_clone.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _addr)) => {
                    if stop_clone.load(Ordering::SeqCst) {
                        break;
                    }
                    let sup = Arc::clone(&sup_clone);
                    let tok = Arc::clone(&expected_token);
                    std::thread::spawn(move || {
                        handle_client(stream, &sup, tok.as_str());
                    });
                }
                Err(_) => {
                    if stop_clone.load(Ordering::SeqCst) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        }
    });

    Ok(RpcServerHandle {
        port,
        base_url: format!("http://127.0.0.1:{port}"),
        token: ZeroizingSecret::new(token_str),
        stop_flag,
        accept_thread: Some(accept_thread),
    })
}

fn send_json_response(stream: &mut TcpStream, status: u16, reason: &str, body: &serde_json::Value) {
    let json_bytes = body.to_string().into_bytes();
    let headers = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        json_bytes.len()
    );
    let _ = stream.write_all(headers.as_bytes());
    let _ = stream.write_all(&json_bytes);
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Write);
}

fn handle_client(mut stream: TcpStream, supervisor: &RuntimeSupervisor, expected_token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let Ok(read_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(read_stream);

    let mut request_line = String::new();
    match reader.read_line(&mut request_line) {
        Ok(0) | Err(_) => return,
        Ok(n) if n > 4096 => {
            send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Request line too long" }));
            return;
        }
        Ok(_) => {}
    }

    let mut parts = request_line.split_whitespace();
    let Some(method) = parts.next() else {
        send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Malformed request line" }));
        return;
    };
    let Some(raw_target) = parts.next() else {
        send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Missing request target" }));
        return;
    };

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut header_bytes = request_line.len();
    let mut line = String::new();
    loop {
        line.clear();
        let n = match reader.read_line(&mut line) {
            Ok(n) => n,
            Err(_) => {
                send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Failed reading headers" }));
                return;
            }
        };
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        header_bytes = header_bytes.saturating_add(n);
        if header_bytes > MAX_HEADER_BYTES {
            send_json_response(&mut stream, 431, "Request Header Fields Too Large", &serde_json::json!({ "error": "Headers exceed limit" }));
            return;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let provided_tok = headers
        .get("x-atelier-supervisor-token")
        .map(|s| s.as_str())
        .unwrap_or("");
    if !constant_time_eq(provided_tok.as_bytes(), expected_token.as_bytes()) {
        send_json_response(
            &mut stream,
            401,
            "Unauthorized",
            &serde_json::json!({ "error": "Invalid or missing X-Atelier-Supervisor-Token" }),
        );
        return;
    }

    let content_len = match headers.get("content-length") {
        Some(raw_len) => match raw_len.parse::<usize>() {
            Ok(len) if len <= MAX_BODY_BYTES => len,
            Ok(_) => {
                send_json_response(&mut stream, 413, "Payload Too Large", &serde_json::json!({ "error": "Request body exceeds 1 MiB limit" }));
                return;
            }
            Err(_) => {
                send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Malformed Content-Length header" }));
                return;
            }
        },
        None => 0,
    };

    let mut body_bytes = vec![0_u8; content_len];
    if content_len > 0 && reader.read_exact(&mut body_bytes).is_err() {
        send_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({ "error": "Incomplete HTTP request body" }));
        return;
    }

    let (status, reason, payload) = dispatch_route(supervisor, method, raw_target, &body_bytes);
    send_json_response(&mut stream, status, reason, &payload);
}

fn url_decode_component(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                if let Some(val) = hex.and_then(|s| u8::from_str_radix(s, 16).ok()) {
                    out.push(val);
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_params(query: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            out.insert(url_decode_component(k), url_decode_component(v));
        } else {
            out.insert(url_decode_component(pair), "1".to_string());
        }
    }
    out
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryGetReq {
    memory_id: String,
    #[serde(default)]
    caller: MemoryCallerContext,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddingListReq {
    model_id: String,
    dimensions: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseClaimReq {
    task_id: String,
    activation_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransitionMsgReq {
    message_id: String,
    action: String,
    #[serde(default)]
    error_detail: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseLeaseReq {
    lease_id: String,
    #[serde(default)]
    next_status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SkillFlagsReq {
    skill_id: String,
    enabled: Option<bool>,
    locked: Option<bool>,
    trust_state: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CanonicalizeReq {
    workspace_root: String,
    #[serde(default)]
    target_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StdinReq {
    data: String,
    #[serde(default)]
    is_base64: bool,
    #[serde(default)]
    sensitive: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminateReq {
    #[serde(default = "default_grace_ms")]
    grace_ms: u64,
}

fn default_grace_ms() -> u64 {
    500
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResizeReq {
    cols: u16,
    rows: u16,
}

fn to_api_err(status: u16, msg: String) -> (u16, &'static str, serde_json::Value) {
    let reason = match status {
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        500 => "Internal Server Error",
        _ => "Error",
    };
    (status, reason, serde_json::json!({ "error": msg }))
}

fn dispatch_route(
    supervisor: &RuntimeSupervisor,
    method: &str,
    raw_target: &str,
    body_bytes: &[u8],
) -> (u16, &'static str, serde_json::Value) {
    let (path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));
    let query = parse_query_params(query_str);

    match (method, path) {
        ("GET", "/supervisor/health") => {
            let active = supervisor.list_sessions().map(|v| v.len()).unwrap_or(0);
            (200, "OK", serde_json::json!({ "ok": true, "activeSessions": active }))
        }
        ("GET", "/supervisor/clis") => {
            let refresh = query
                .get("refresh")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false);
            match supervisor.probe_clis(refresh) {
                Ok(clis) => (200, "OK", serde_json::json!({ "clis": clis })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("GET", "/supervisor/cli-models") => {
            let adapter_id = query.get("adapterId").cloned().unwrap_or_default();
            if adapter_id.trim().is_empty() {
                return to_api_err(400, "Missing adapterId query parameter".to_string());
            }
            let workspace_root = query.get("workspaceRoot").map(String::as_str);
            let refresh = query
                .get("refresh")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false);
            match supervisor.probe_cli_models(&adapter_id, workspace_root, refresh) {
                Ok(catalog) => (200, "OK", serde_json::json!(catalog)),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/workspace/canonicalize") => {
            let Ok(req) = serde_json::from_slice::<CanonicalizeReq>(body_bytes) else {
                return to_api_err(400, "Invalid canonicalize JSON body".to_string());
            };
            match supervisor.canonicalize_workspace(&req.workspace_root, req.target_path.as_deref()) {
                Ok(res) => (200, "OK", serde_json::json!(res)),
                Err(e) => to_api_err(403, e),
            }
        }
        ("GET", "/supervisor/processes") => match supervisor.list_sessions() {
            Ok(sessions) => (200, "OK", serde_json::json!({ "sessions": sessions })),
            Err(e) => to_api_err(500, e),
        },
        ("GET", "/supervisor/processes/trees") => match supervisor.list_session_process_trees() {
            Ok(trees) => (200, "OK", serde_json::json!({ "trees": trees })),
            Err(e) => to_api_err(500, e),
        },
        ("POST", "/supervisor/processes/spawn") => {
            let Ok(req) = serde_json::from_slice::<SpawnProcessRequest>(body_bytes) else {
                return to_api_err(400, "Invalid process spawn JSON body".to_string());
            };
            match supervisor.spawn_process(req) {
                Ok(info) => (200, "OK", serde_json::json!(info)),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/agents") => {
            match supervisor.with_db_conn(|conn| list_runtime_agents_conn(conn)) {
                Ok(agents) => (200, "OK", serde_json::json!({ "agents": agents })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/agents") => {
            let Ok(rec) = serde_json::from_slice::<RuntimeAgentRecord>(body_bytes) else {
                return to_api_err(400, "Invalid runtime agent JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_runtime_agent_conn(conn, &rec)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": rec.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/agents/transition") => {
            let Ok(req) = serde_json::from_slice::<TransitionAgentInput>(body_bytes) else {
                return to_api_err(400, "Invalid agent transition JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| transition_runtime_agent_conn(conn, &req)) {
                Ok(agent) => (200, "OK", serde_json::json!({ "ok": true, "agent": agent })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/tasks") => {
            let owner = query.get("ownerAgentId").map(|s| s.as_str());
            let status = query.get("status").map(|s| s.as_str());
            let q = query.get("q").map(|s| s.as_str());
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(100);
            match supervisor.with_db_conn(|conn| search_tasks_conn(conn, q, owner, status, limit)) {
                Ok(tasks) => (200, "OK", serde_json::json!({ "tasks": tasks })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("GET", "/supervisor/db/tasks/search") => {
            let owner = query.get("ownerAgentId").map(|s| s.as_str());
            let status = query.get("status").map(|s| s.as_str());
            let q = query.get("q").map(|s| s.as_str());
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(100);
            match supervisor.with_db_conn(|conn| search_tasks_conn(conn, q, owner, status, limit)) {
                Ok(tasks) => (200, "OK", serde_json::json!({ "tasks": tasks })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/tasks") => {
            let Ok(mut rec) = serde_json::from_slice::<TaskRecord>(body_bytes) else {
                return to_api_err(400, "Invalid task JSON body".to_string());
            };
            if let Some(ws) = rec.project_workspace.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                match canonicalize_workspace_root(ws) {
                    Ok(canon) => rec.project_workspace = Some(canon.display_root),
                    Err(e) => return to_api_err(400, e),
                }
            } else {
                rec.project_workspace = None;
            }
            match supervisor.with_db_conn(|conn| upsert_task_conn(conn, &rec)) {
                Ok(task) => (200, "OK", serde_json::json!({ "ok": true, "task": task })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/tasks/transition") => {
            let Ok(req) = serde_json::from_slice::<TransitionTaskInput>(body_bytes) else {
                return to_api_err(400, "Invalid task transition JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| transition_task_conn(conn, &req)) {
                Ok(task) => (200, "OK", serde_json::json!({ "ok": true, "task": task })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/approvals") => {
            let decision = query.get("decision").map(|s| s.as_str());
            let agent_id = query.get("agentId").map(|s| s.as_str());
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(100);
            match supervisor.with_db_conn(|conn| list_approval_requests_conn(conn, decision, agent_id, limit)) {
                Ok(approvals) => (200, "OK", serde_json::json!({ "approvals": approvals })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/approvals") => {
            let Ok(rec) = serde_json::from_slice::<ApprovalRequestRecord>(body_bytes) else {
                return to_api_err(400, "Invalid approval request JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| create_approval_request_conn(conn, &rec)) {
                Ok(approval) => (200, "OK", serde_json::json!({ "ok": true, "approval": approval })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/approvals/decide") => {
            let Ok(req) = serde_json::from_slice::<DecideApprovalInput>(body_bytes) else {
                return to_api_err(400, "Invalid approval decision JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| decide_approval_request_conn(conn, &req)) {
                Ok(approval) => (200, "OK", serde_json::json!({ "ok": true, "approval": approval })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/inbox") => {
            let item_type = query.get("itemType").map(|s| s.as_str());
            let status = query.get("status").map(|s| s.as_str());
            let agent_id = query.get("agentId").map(|s| s.as_str());
            let task_id = query.get("taskId").map(|s| s.as_str());
            let q = query.get("q").map(|s| s.as_str());
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(100);
            match supervisor.with_db_conn(|conn| {
                search_inbox_items_conn(conn, q, item_type, status, agent_id, task_id, limit)
            }) {
                Ok(items) => (200, "OK", serde_json::json!({ "items": items })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/inbox/transition") => {
            let Ok(req) = serde_json::from_slice::<TransitionInboxInput>(body_bytes) else {
                return to_api_err(400, "Invalid inbox transition JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| transition_inbox_item_conn(conn, &req)) {
                Ok(item) => (200, "OK", serde_json::json!({ "ok": true, "item": item })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/approvals/consume") => {
            let Ok(req) = serde_json::from_slice::<ConsumeApprovalInput>(body_bytes) else {
                return to_api_err(400, "Invalid approval consume JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| consume_approved_action_conn(conn, &req)) {
                Ok(approval) => (200, "OK", serde_json::json!({ "ok": true, "approval": approval })),
                Err(e) => to_api_err(403, e),
            }
        }
        ("GET", "/supervisor/db/sessions") => {
            let agent_id = query.get("agentId").map(|s| s.as_str());
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(50);
            match supervisor.with_db_conn(|conn| list_agent_sessions_conn(conn, agent_id, limit)) {
                Ok(sessions) => (200, "OK", serde_json::json!({ "sessions": sessions })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/sessions") => {
            let Ok(rec) = serde_json::from_slice::<AgentSessionRecord>(body_bytes) else {
                return to_api_err(400, "Invalid agent session JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_agent_session_conn(conn, &rec)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": rec.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/runs") => {
            let Ok(rec) = serde_json::from_slice::<ProcessRunRecord>(body_bytes) else {
                return to_api_err(400, "Invalid process run JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_process_run_conn(conn, &rec)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": rec.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/events") => {
            let Ok(ev) = serde_json::from_slice::<ExecutionEventInput>(body_bytes) else {
                return to_api_err(400, "Invalid execution event JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| append_execution_event_conn(conn, &ev, &secrets)) {
                Ok(Some(inserted)) => (200, "OK", serde_json::json!({ "inserted": true, "event": inserted })),
                Ok(None) => (200, "OK", serde_json::json!({ "inserted": false, "deduplicated": true })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/reconcile") => {
            let secrets = supervisor.collected_runtime_secrets();
            let live = supervisor.live_pids();
            let now = current_utc_iso();
            match supervisor.with_db_conn(|conn| {
                reconcile_stale_runtime_state_conn(conn, &live, &now, &secrets)
            }) {
                Ok(report) => (200, "OK", serde_json::json!(report)),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/memories/search") => {
            let Ok(req) = serde_json::from_slice::<SearchMemoriesInput>(body_bytes) else {
                return to_api_err(400, "Invalid memory search JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| search_memories_conn(conn, &req)) {
                Ok(results) => (200, "OK", serde_json::json!({ "results": results })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/memories/get") => {
            let Ok(req) = serde_json::from_slice::<MemoryGetReq>(body_bytes) else {
                return to_api_err(400, "Invalid memory get JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| get_memory_conn(conn, &req.memory_id, &req.caller)) {
                Ok(Some(memory)) => (200, "OK", serde_json::json!({ "memory": memory })),
                Ok(None) => to_api_err(404, format!("Memory '{}' not found", req.memory_id)),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/memories/revisions") => {
            let Ok(req) = serde_json::from_slice::<MemoryGetReq>(body_bytes) else {
                return to_api_err(400, "Invalid memory revisions JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| list_memory_revisions_conn(conn, &req.memory_id, &req.caller)) {
                Ok(revisions) => (200, "OK", serde_json::json!({ "revisions": revisions })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/memories") => {
            let Ok(req) = serde_json::from_slice::<CreateMemoryInput>(body_bytes) else {
                return to_api_err(400, "Invalid create memory JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| create_memory_conn(conn, &req, &secrets)) {
                Ok(memory) => (200, "OK", serde_json::json!({ "ok": true, "memory": memory })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/memories/mutate") => {
            let Ok(req) = serde_json::from_slice::<MutateMemoryInput>(body_bytes) else {
                return to_api_err(400, "Invalid mutate memory JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| mutate_memory_conn(conn, &req, &secrets)) {
                Ok(memory) => (200, "OK", serde_json::json!({ "ok": true, "memory": memory })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("GET", "/supervisor/db/memory-candidates") => {
            let status = query.get("status").map(|s| s.as_str());
            let scope_type = query.get("scopeType").map(|s| s.as_str());
            let limit = query.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(100);
            match supervisor.with_db_conn(|conn| list_memory_candidates_conn(conn, status, scope_type, limit)) {
                Ok(candidates) => (200, "OK", serde_json::json!({ "candidates": candidates })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/memory-candidates") => {
            let Ok(req) = serde_json::from_slice::<StageMemoryCandidateInput>(body_bytes) else {
                return to_api_err(400, "Invalid memory candidate JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| stage_memory_candidate_conn(conn, &req, &secrets)) {
                Ok(candidate) => (200, "OK", serde_json::json!({ "ok": true, "candidate": candidate })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/memory-candidates/decide") => {
            let Ok(req) = serde_json::from_slice::<DecideMemoryCandidateInput>(body_bytes) else {
                return to_api_err(400, "Invalid memory candidate decision JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| decide_memory_candidate_conn(conn, &req, &secrets)) {
                Ok((candidate, committed)) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "candidate": candidate, "memory": committed }),
                ),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/memory-embeddings") => {
            let Ok(req) = serde_json::from_slice::<UpsertMemoryEmbeddingInput>(body_bytes) else {
                return to_api_err(400, "Invalid memory embedding JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_memory_embedding_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/memory-embeddings/list") => {
            let Ok(req) = serde_json::from_slice::<EmbeddingListReq>(body_bytes) else {
                return to_api_err(400, "Invalid memory embedding list JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| list_memory_embeddings_conn(conn, &req.model_id, req.dimensions)) {
                Ok(embeddings) => (200, "OK", serde_json::json!({ "embeddings": embeddings })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/memory-embeddings/clear") => {
            match supervisor.with_db_conn(|conn| clear_memory_embeddings_conn(conn)) {
                Ok(deleted) => (200, "OK", serde_json::json!({ "ok": true, "deleted": deleted })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/recall/search") => {
            let Ok(req) = serde_json::from_slice::<SearchEpisodicInput>(body_bytes) else {
                return to_api_err(400, "Invalid episodic recall search JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| search_episodic_history_conn(conn, &req)) {
                Ok(hits) => (200, "OK", serde_json::json!({ "hits": hits })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/recall/slice") => {
            let Ok(req) = serde_json::from_slice::<ReadEpisodicSliceInput>(body_bytes) else {
                return to_api_err(400, "Invalid episodic slice JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| read_episodic_slice_conn(conn, &req)) {
                Ok(events) => (200, "OK", serde_json::json!({ "events": events })),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("GET", "/supervisor/db/skills") => {
            match supervisor.with_db_conn(|conn| list_skill_registry_conn(conn)) {
                Ok(skills) => (200, "OK", serde_json::json!({ "skills": skills })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/skills") => {
            let Ok(req) = serde_json::from_slice::<SkillRegistryRecord>(body_bytes) else {
                return to_api_err(400, "Invalid skill registry JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_skill_registry_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": req.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/skills/flags") => {
            let Ok(req) = serde_json::from_slice::<SkillFlagsReq>(body_bytes) else {
                return to_api_err(400, "Invalid skill flags JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| {
                set_skill_flags_conn(conn, &req.skill_id, req.enabled, req.locked, req.trust_state.as_deref())
            }) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/skill-candidates") => {
            let status = query.get("status").map(|s| s.as_str());
            match supervisor.with_db_conn(|conn| list_skill_write_candidates_conn(conn, status)) {
                Ok(candidates) => (200, "OK", serde_json::json!({ "candidates": candidates })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/skill-candidates") => {
            let Ok(req) = serde_json::from_slice::<SkillWriteCandidateRecord>(body_bytes) else {
                return to_api_err(400, "Invalid skill candidate JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_skill_write_candidate_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": req.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/mcp-servers") => {
            match supervisor.with_db_conn(|conn| list_mcp_servers_conn(conn)) {
                Ok(servers) => (200, "OK", serde_json::json!({ "servers": servers })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/mcp-servers") => {
            let Ok(req) = serde_json::from_slice::<McpServerRecord>(body_bytes) else {
                return to_api_err(400, "Invalid MCP server JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_mcp_server_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": req.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/capabilities") => {
            match supervisor.with_db_conn(|conn| list_capability_registry_conn(conn)) {
                Ok(capabilities) => (200, "OK", serde_json::json!({ "capabilities": capabilities })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/capabilities") => {
            let Ok(req) = serde_json::from_slice::<CapabilityRegistryRecord>(body_bytes) else {
                return to_api_err(400, "Invalid capability record JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_capability_registry_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "capabilityId": req.capability_id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/capability-profiles") => {
            let Ok(req) = serde_json::from_slice::<AgentCapabilityProfileRecord>(body_bytes) else {
                return to_api_err(400, "Invalid agent capability profile JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_agent_capability_profile_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "agentId": req.agent_id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/capability-grants") => {
            let agent_id = query.get("agentId").map(|s| s.as_str());
            match supervisor.with_db_conn(|conn| list_capability_grants_conn(conn, agent_id)) {
                Ok(grants) => (200, "OK", serde_json::json!({ "grants": grants })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/capability-grants") => {
            let Ok(req) = serde_json::from_slice::<CapabilityGrantRecord>(body_bytes) else {
                return to_api_err(400, "Invalid capability grant JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_capability_grant_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "id": req.id })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/capability-snapshots") => {
            let Ok(req) = serde_json::from_slice::<RunCapabilitySnapshotRecord>(body_bytes) else {
                return to_api_err(400, "Invalid run capability snapshot JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| insert_run_capability_snapshot_conn(conn, &req)) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "runId": req.run_id })),
                Err(e) => to_api_err(400, e),
            }
        }
        // ---------- Phase 7: CEO, Subagents, Teams, Mailbox, Leases, Telemetry ----------
        ("POST", "/supervisor/db/phase7/ceo/ensure") => {
            let Ok(req) = serde_json::from_slice::<EnsureRootCeoInput>(body_bytes) else {
                return to_api_err(400, "Invalid CEO ensure JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| ensure_root_ceo_agent_conn(conn, &req)) {
                Ok(ceo) => (200, "OK", serde_json::json!({ "ok": true, "ceo": ceo })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/hierarchies") => {
            match supervisor.with_db_conn(|conn| list_agent_hierarchies_conn(conn)) {
                Ok(hierarchies) => (200, "OK", serde_json::json!({ "hierarchies": hierarchies })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase7/hierarchies") => {
            let Ok(req) = serde_json::from_slice::<SetAgentHierarchyInput>(body_bytes) else {
                return to_api_err(400, "Invalid agent hierarchy JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| set_agent_hierarchy_conn(conn, &req)) {
                Ok(h) => (200, "OK", serde_json::json!({ "ok": true, "hierarchy": h })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/role-profiles") => {
            match supervisor.with_db_conn(|conn| list_role_profiles_conn(conn)) {
                Ok(profiles) => (200, "OK", serde_json::json!({ "profiles": profiles })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase7/role-profiles/seed") => {
            match supervisor.with_db_conn(|conn| seed_default_role_profiles_conn(conn)) {
                Ok(profiles) => (200, "OK", serde_json::json!({ "ok": true, "profiles": profiles })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase7/role-profiles") => {
            let Ok(req) = serde_json::from_slice::<RoleProfileRecord>(body_bytes) else {
                return to_api_err(400, "Invalid role profile JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_role_profile_conn(conn, &req)) {
                Ok(profile) => (200, "OK", serde_json::json!({ "ok": true, "profile": profile })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/activations") => {
            let parent_id = query.get("parentAgentId").map(|s| s.as_str());
            let root_id = query.get("rootAgentId").map(|s| s.as_str());
            let task_id = query.get("taskId").map(|s| s.as_str());
            let status = query.get("status").map(|s| s.as_str());
            let limit = query.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(100);
            match supervisor.with_db_conn(|conn| {
                list_subagent_activations_conn(conn, parent_id, root_id, task_id, status, limit)
            }) {
                Ok(activations) => (200, "OK", serde_json::json!({ "activations": activations })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/activations") => {
            let Ok(req) = serde_json::from_slice::<CreateActivationInput>(body_bytes) else {
                return to_api_err(400, "Invalid create activation JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| create_subagent_activation_conn(conn, &req)) {
                Ok((activation, deduplicated)) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "activation": activation, "deduplicated": deduplicated }),
                ),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/phase7/activations/transition") => {
            let Ok(req) = serde_json::from_slice::<TransitionActivationInput>(body_bytes) else {
                return to_api_err(400, "Invalid activation transition JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| transition_subagent_activation_conn(conn, &req)) {
                Ok(activation) => (200, "OK", serde_json::json!({ "ok": true, "activation": activation })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/tasks/team-meta") => {
            let Ok(req) = serde_json::from_slice::<UpdateTeamTaskMetaInput>(body_bytes) else {
                return to_api_err(400, "Invalid team task meta JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| update_task_team_meta_conn(conn, &req)) {
                Ok(meta) => (200, "OK", serde_json::json!({ "ok": true, "teamTask": meta })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/tasks/claim") => {
            let Ok(req) = serde_json::from_slice::<ClaimTaskInput>(body_bytes) else {
                return to_api_err(400, "Invalid task claim JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| claim_task_conn(conn, &req)) {
                Ok(meta) => (200, "OK", serde_json::json!({ "ok": true, "teamTask": meta })),
                Err(e) => {
                    let status = if e.starts_with("Conflict:") {
                        409
                    } else if e.starts_with("Forbidden:") {
                        403
                    } else {
                        400
                    };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/phase7/tasks/release") => {
            let Ok(req) = serde_json::from_slice::<ReleaseClaimReq>(body_bytes) else {
                return to_api_err(400, "Invalid task release JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| {
                release_task_claim_conn(conn, &req.task_id, &req.activation_id)
            }) {
                Ok(meta) => (200, "OK", serde_json::json!({ "ok": true, "teamTask": meta })),
                Err(e) => {
                    let status = if e.starts_with("Conflict:") { 409 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("GET", "/supervisor/db/phase7/messages") => {
            let recipient_id = query.get("recipientAgentId").map(|s| s.as_str());
            let root_id = query.get("rootAgentId").map(|s| s.as_str());
            let task_id = query.get("taskId").map(|s| s.as_str());
            let delivery_state = query.get("deliveryState").map(|s| s.as_str());
            let limit = query.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(100);
            match supervisor.with_db_conn(|conn| {
                list_agent_messages_conn(conn, recipient_id, root_id, task_id, delivery_state, limit)
            }) {
                Ok(messages) => (200, "OK", serde_json::json!({ "messages": messages })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/messages") => {
            let Ok(req) = serde_json::from_slice::<SendAgentMessageInput>(body_bytes) else {
                return to_api_err(400, "Invalid agent message JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| send_agent_message_conn(conn, &req, &secrets)) {
                Ok((message, deduplicated)) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "message": message, "deduplicated": deduplicated }),
                ),
                Err(e) => {
                    let status = if e.starts_with("Forbidden:") { 403 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/phase7/messages/transition") => {
            let Ok(req) = serde_json::from_slice::<TransitionMsgReq>(body_bytes) else {
                return to_api_err(400, "Invalid message transition JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| {
                transition_agent_message_state_conn(
                    conn,
                    &req.message_id,
                    &req.action,
                    req.error_detail.as_deref(),
                )
            }) {
                Ok(message) => (200, "OK", serde_json::json!({ "ok": true, "message": message })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/leases") => {
            let ws = query.get("workspaceRoot").map(|s| s.as_str());
            let status = query.get("status").map(|s| s.as_str());
            match supervisor.with_db_conn(|conn| list_workspace_leases_conn(conn, ws, status)) {
                Ok(leases) => (200, "OK", serde_json::json!({ "leases": leases })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/leases/acquire") => {
            let Ok(req) = serde_json::from_slice::<AcquireWorkspaceLeaseInput>(body_bytes) else {
                return to_api_err(400, "Invalid workspace lease JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| acquire_workspace_lease_conn(conn, &req)) {
                Ok(lease) => (200, "OK", serde_json::json!({ "ok": true, "lease": lease })),
                Err(e) => {
                    let status = if e.starts_with("Conflict:") { 409 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("POST", "/supervisor/db/phase7/leases/release") => {
            let Ok(req) = serde_json::from_slice::<ReleaseLeaseReq>(body_bytes) else {
                return to_api_err(400, "Invalid lease release JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| {
                release_workspace_lease_conn(conn, &req.lease_id, req.next_status.as_deref())
            }) {
                Ok(lease) => (200, "OK", serde_json::json!({ "ok": true, "lease": lease })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/usage") => {
            let agent_id = query.get("agentId").map(|s| s.as_str());
            let source_kind = query.get("sourceKind").map(|s| s.as_str());
            let limit = query.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(200);
            match supervisor.with_db_conn(|conn| list_usage_ledger_conn(conn, agent_id, source_kind, limit)) {
                Ok(entries) => (200, "OK", serde_json::json!({ "entries": entries })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase7/usage") => {
            let Ok(req) = serde_json::from_slice::<RecordUsageInput>(body_bytes) else {
                return to_api_err(400, "Invalid usage ledger JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| record_usage_conn(conn, &req, &secrets)) {
                Ok(entry) => (200, "OK", serde_json::json!({ "ok": true, "entry": entry })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase7/quotas") => {
            match supervisor.with_db_conn(|conn| list_cli_quota_snapshots_conn(conn)) {
                Ok(snapshots) => (200, "OK", serde_json::json!({ "snapshots": snapshots })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase7/quotas") => {
            let Ok(req) = serde_json::from_slice::<CliQuotaSnapshotRecord>(body_bytes) else {
                return to_api_err(400, "Invalid CLI quota snapshot JSON body".to_string());
            };
            let secrets = supervisor.collected_runtime_secrets();
            match supervisor.with_db_conn(|conn| upsert_cli_quota_snapshot_conn(conn, &req, &secrets)) {
                Ok(snapshot) => (200, "OK", serde_json::json!({ "ok": true, "snapshot": snapshot })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase8/integrations") => {
            match supervisor.with_db_conn(|conn| list_integrations_conn(conn)) {
                Ok(integrations) => (200, "OK", serde_json::json!({ "integrations": integrations })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase8/integrations") => {
            let Ok(req) = serde_json::from_slice::<UpsertIntegrationInput>(body_bytes) else {
                return to_api_err(400, "Invalid integration JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_integration_conn(conn, &req)) {
                Ok(integration) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "integration": integration }),
                ),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase8/oauth-pkce/start") => {
            let Ok(req) = serde_json::from_slice::<StartPkceReq>(body_bytes) else {
                return to_api_err(400, "Invalid OAuth PKCE start JSON body".to_string());
            };
            let state_hex = match generate_entropy_hex_256() {
                Ok(h) => h,
                Err(e) => return to_api_err(500, e),
            };
            let verifier_hex = match generate_entropy_hex_256() {
                Ok(h) => h,
                Err(e) => return to_api_err(500, e),
            };
            let state = format!("st_{}", &state_hex[..32]);
            let code_challenge = encode_base64url_nopad(&sha256_bytes(verifier_hex.as_bytes()));
            let ttl = req.ttl_seconds.unwrap_or(600).clamp(60, 1800);
            if let Err(e) = supervisor.pkce_store().insert(
                &state,
                &req.integration_id,
                ZeroizingSecret::new(verifier_hex),
                ttl,
            ) {
                return to_api_err(500, e);
            }
            let input = CreateOAuthPkceStateInput {
                state: state.clone(),
                integration_id: req.integration_id.clone(),
                code_challenge: code_challenge.clone(),
                redirect_uri: req.redirect_uri,
                scopes_json: req.scopes_json,
                ttl_seconds: Some(ttl),
            };
            match supervisor.with_db_conn(|conn| create_oauth_pkce_state_conn(conn, &input)) {
                Ok(rec) => (
                    200,
                    "OK",
                    serde_json::json!({
                        "ok": true,
                        "state": rec.state,
                        "codeChallenge": rec.code_challenge,
                        "codeChallengeMethod": "S256",
                        "redirectUri": rec.redirect_uri,
                        "expiresAt": rec.expires_at,
                    }),
                ),
                Err(e) => {
                    let _ = supervisor.pkce_store().take(&state, &req.integration_id);
                    to_api_err(400, e)
                }
            }
        }
        ("POST", "/supervisor/db/phase8/oauth-pkce/consume") => {
            let Ok(req) = serde_json::from_slice::<ConsumePkceReq>(body_bytes) else {
                return to_api_err(400, "Invalid OAuth PKCE consume JSON body".to_string());
            };
            let consumed = match supervisor
                .with_db_conn(|conn| consume_oauth_pkce_state_conn(conn, &req.state, &req.integration_id))
            {
                Ok(r) => r,
                Err(e) => return to_api_err(400, e),
            };
            match supervisor.pkce_store().take(&consumed.state, &consumed.integration_id) {
                Ok(verifier) => (
                    200,
                    "OK",
                    serde_json::json!({
                        "ok": true,
                        "state": consumed.state,
                        "integrationId": consumed.integration_id,
                        "redirectUri": consumed.redirect_uri,
                        "scopesJson": consumed.scopes_json,
                        "codeVerifier": verifier.as_str(),
                    }),
                ),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase8/automations") => {
            match supervisor.with_db_conn(|conn| list_automations_conn(conn)) {
                Ok(automations) => (200, "OK", serde_json::json!({ "automations": automations })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/phase8/automations") => {
            let Ok(req) = serde_json::from_slice::<UpsertAutomationInput>(body_bytes) else {
                return to_api_err(400, "Invalid automation JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| upsert_automation_conn(conn, &req)) {
                Ok(automation) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "automation": automation }),
                ),
                Err(e) => to_api_err(400, e),
            }
        }
        ("GET", "/supervisor/db/phase8/automation-runs") => {
            let auto_id = query.get("automationId").map(|s| s.as_str());
            let limit = query.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(50);
            match supervisor.with_db_conn(|conn| list_automation_runs_conn(conn, auto_id, limit)) {
                Ok(runs) => (200, "OK", serde_json::json!({ "runs": runs })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase8/automation-runs") => {
            let Ok(req) = serde_json::from_slice::<CreateAutomationRunInput>(body_bytes) else {
                return to_api_err(400, "Invalid automation run JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| create_automation_run_conn(conn, &req)) {
                Ok((run, created)) => (
                    200,
                    "OK",
                    serde_json::json!({ "ok": true, "run": run, "created": created }),
                ),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase8/automation-runs/update") => {
            let Ok(req) = serde_json::from_slice::<UpdateAutomationRunInput>(body_bytes) else {
                return to_api_err(400, "Invalid automation run update JSON body".to_string());
            };
            match supervisor.with_db_conn(|conn| update_automation_run_conn(conn, &req)) {
                Ok(run) => (200, "OK", serde_json::json!({ "ok": true, "run": run })),
                Err(e) => to_api_err(400, e),
            }
        }
        ("POST", "/supervisor/db/phase8/webhooks/verify-nonce") => {
            let Ok(req) = serde_json::from_slice::<VerifyNonceReq>(body_bytes) else {
                return to_api_err(400, "Invalid webhook nonce JSON body".to_string());
            };
            let ttl = req.ttl_seconds.unwrap_or(600);
            match supervisor.with_db_conn(|conn| {
                record_webhook_nonce_conn(conn, &req.automation_id, &req.nonce, ttl)
            }) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                Err(e) => {
                    let status = if e.contains("replay") { 409 } else { 400 };
                    to_api_err(status, e)
                }
            }
        }
        ("GET", "/supervisor/db/projects/roots") => match supervisor.list_approved_project_roots() {
            Ok(roots) => (200, "OK", serde_json::json!({
                "roots": roots,
                "suggested": supervisor.list_suggested_project_roots()
            })),
            Err(e) => to_api_err(500, e),
        },
        ("POST", "/supervisor/db/projects/roots") => {
            let Ok(req) = serde_json::from_slice::<ApprovedRootUpsertReq>(body_bytes) else {
                return to_api_err(400, "Invalid approved root JSON body".to_string());
            };
            match supervisor.upsert_approved_project_root(
                &req.label,
                &req.canonical_path,
                req.source.as_deref().unwrap_or("user_selected"),
                req.enabled.unwrap_or(true),
            ) {
                Ok(root) => (200, "OK", serde_json::json!({ "root": root })),
                Err(e) => to_api_err(403, e),
            }
        }
        ("GET", "/supervisor/db/projects") => match supervisor.list_discovered_projects() {
            Ok(projects) => (200, "OK", serde_json::json!({ "projects": projects })),
            Err(e) => to_api_err(500, e),
        },
        ("GET", "/supervisor/db/projects/search") => {
            let q = query.get("q").map(String::as_str).unwrap_or("");
            let limit = query
                .get("limit")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(10);
            match supervisor.search_approved_projects(q, limit) {
                Ok(result) => (200, "OK", serde_json::json!(result)),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/projects/scan") => {
            let req = serde_json::from_slice::<ProjectScanReq>(body_bytes).unwrap_or(ProjectScanReq {
                scan_id: None,
                root_id: None,
            });
            let sid = req.scan_id.unwrap_or_else(|| format!("rpc_scan_{}", current_utc_iso()));
            match supervisor.scan_approved_projects(&sid, req.root_id.as_deref(), |_| {}) {
                Ok(summary) => (200, "OK", serde_json::json!(summary)),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/projects/select") => {
            let Ok(req) = serde_json::from_slice::<ProjectSelectReq>(body_bytes) else {
                return to_api_err(400, "Invalid project select JSON body".to_string());
            };
            match supervisor.register_or_mark_project_used(&req.canonical_path, req.mark_used.unwrap_or(true)) {
                Ok(proj) => (200, "OK", serde_json::json!({ "project": proj })),
                Err(e) => to_api_err(403, e),
            }
        }
        _ => {
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase7/hierarchies/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_agent_hierarchy_conn(conn, rest)) {
                        Ok(Some(h)) => (200, "OK", serde_json::json!(h)),
                        Ok(None) => to_api_err(404, format!("Agent hierarchy '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase7/role-profiles/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_role_profile_conn(conn, rest)) {
                        Ok(Some(p)) => (200, "OK", serde_json::json!(p)),
                        Ok(None) => to_api_err(404, format!("Role profile '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase7/activations/") {
                let segments: Vec<&str> = rest.split('/').collect();
                return match (method, segments.as_slice()) {
                    ("GET", [act_id]) => {
                        match supervisor.with_db_conn(|conn| get_subagent_activation_conn(conn, act_id)) {
                            Ok(Some(a)) => (200, "OK", serde_json::json!(a)),
                            Ok(None) => to_api_err(404, format!("Activation '{act_id}' not found")),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    ("POST", [act_id, "heartbeat"]) => {
                        match supervisor.with_db_conn(|conn| heartbeat_subagent_activation_conn(conn, act_id)) {
                            Ok(a) => (200, "OK", serde_json::json!({ "ok": true, "activation": a })),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    _ => to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'")),
                };
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase7/tasks/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_team_task_meta_conn(conn, rest)) {
                        Ok(Some(t)) => (200, "OK", serde_json::json!(t)),
                        Ok(None) => to_api_err(404, format!("Team task '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/mcp-servers/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => match supervisor.with_db_conn(|conn| get_mcp_server_conn(conn, rest)) {
                            Ok(Some(srv)) => (200, "OK", serde_json::json!(srv)),
                            Ok(None) => to_api_err(404, format!("MCP server '{rest}' not found")),
                            Err(e) => to_api_err(400, e),
                        },
                        "DELETE" => {
                            let existing = supervisor.with_db_conn(|conn| get_mcp_server_conn(conn, rest));
                            match supervisor.with_db_conn(|conn| delete_mcp_server_conn(conn, rest)) {
                                Ok(deleted) => {
                                    let _ = delete_mcp_secret(rest);
                                    if let Ok(Some(srv)) = existing {
                                        if let Ok(env_map) =
                                            serde_json::from_str::<HashMap<String, String>>(&srv.env_refs_json)
                                        {
                                            for k in env_map.keys() {
                                                let _ = delete_mcp_env_secret(rest, k);
                                            }
                                        }
                                    }
                                    (200, "OK", serde_json::json!({ "ok": true, "deleted": deleted }))
                                }
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        _ => to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase8/integrations/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => match supervisor.with_db_conn(|conn| get_integration_conn(conn, rest)) {
                            Ok(Some(rec)) => (200, "OK", serde_json::json!(rec)),
                            Ok(None) => to_api_err(404, format!("Integration '{rest}' not found")),
                            Err(e) => to_api_err(400, e),
                        },
                        "DELETE" => match supervisor.with_db_conn(|conn| delete_integration_conn(conn, rest)) {
                            Ok(deleted) => {
                                let _ = delete_integration_secret(rest);
                                let _ = delete_integration_refresh_secret(rest);
                                (200, "OK", serde_json::json!({ "ok": true, "deleted": deleted }))
                            }
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase8/automations/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => match supervisor.with_db_conn(|conn| get_automation_conn(conn, rest)) {
                            Ok(Some(rec)) => (200, "OK", serde_json::json!(rec)),
                            Ok(None) => to_api_err(404, format!("Automation '{rest}' not found")),
                            Err(e) => to_api_err(400, e),
                        },
                        "DELETE" => match supervisor.with_db_conn(|conn| delete_automation_conn(conn, rest)) {
                            Ok(deleted) => {
                                let _ = delete_webhook_secret(rest);
                                (200, "OK", serde_json::json!({ "ok": true, "deleted": deleted }))
                            }
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/phase8/automation-runs/") {
                if method == "GET" && !rest.is_empty() && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_automation_run_conn(conn, rest)) {
                        Ok(Some(rec)) => (200, "OK", serde_json::json!(rec)),
                        Ok(None) => to_api_err(404, format!("Automation run '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/secrets/mcp/") {
                let segments: Vec<&str> = rest.split('/').collect();
                match (method, segments.as_slice()) {
                    ("GET", [server_id]) => {
                        let allowed = match supervisor.with_db_conn(|conn| is_mcp_server_trusted_and_enabled(conn, server_id)) {
                            Ok(ok) => ok,
                            Err(e) => return to_api_err(400, e),
                        };
                        if !allowed {
                            return to_api_err(403, format!("MCP server '{server_id}' is not trusted and enabled"));
                        }
                        return match read_mcp_secret_internal(server_id) {
                            Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                            Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    ("POST", [server_id]) => {
                        let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                            return to_api_err(400, "Invalid MCP secret JSON body".to_string());
                        };
                        let raw = req.secret.as_deref().unwrap_or("");
                        return match set_mcp_secret(server_id, raw) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    ("DELETE", [server_id]) => {
                        return match delete_mcp_secret(server_id) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    ("GET", [server_id, "env", env_key]) => {
                        let status_only = query.get("statusOnly").map(|s| s == "true").unwrap_or(false);
                        if status_only {
                            return match get_mcp_env_secret_status(server_id, env_key) {
                                Ok(status) => (200, "OK", serde_json::json!({ "status": status })),
                                Err(e) => to_api_err(400, e),
                            };
                        }
                        let allowed = match supervisor.with_db_conn(|conn| is_mcp_server_trusted_and_enabled(conn, server_id)) {
                            Ok(ok) => ok,
                            Err(e) => return to_api_err(400, e),
                        };
                        if !allowed {
                            return to_api_err(403, format!("MCP server '{server_id}' is not trusted and enabled"));
                        }
                        let vid = match make_mcp_env_vault_id(server_id, env_key) {
                            Ok(v) => v,
                            Err(e) => return to_api_err(400, e),
                        };
                        return match read_mcp_env_secret_internal(&vid) {
                            Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                            Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    ("POST", [server_id, "env", env_key]) => {
                        let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                            return to_api_err(400, "Invalid MCP env secret JSON body".to_string());
                        };
                        let raw = req.secret.as_deref().unwrap_or("");
                        return match set_mcp_env_secret(server_id, env_key, raw) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    ("DELETE", [server_id, "env", env_key]) => {
                        return match delete_mcp_env_secret(server_id, env_key) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        };
                    }
                    _ => return to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'")),
                }
            }
            if let Some(rest) = path.strip_prefix("/supervisor/secrets/integration/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => {
                            if query.get("statusOnly").map(|s| s == "true").unwrap_or(false) {
                                return match get_integration_secret_status(rest) {
                                    Ok(status) => (200, "OK", serde_json::json!({ "status": status })),
                                    Err(e) => to_api_err(400, e),
                                };
                            }
                            match read_integration_secret_internal(rest) {
                                Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                                Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "POST" => {
                            let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                                return to_api_err(400, "Invalid integration secret JSON body".to_string());
                            };
                            match set_integration_secret(rest, req.secret.as_deref().unwrap_or("")) {
                                Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "DELETE" => match delete_integration_secret(rest) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/secrets/integration-refresh/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => {
                            if query.get("statusOnly").map(|s| s == "true").unwrap_or(false) {
                                return match get_integration_refresh_secret_status(rest) {
                                    Ok(status) => (200, "OK", serde_json::json!({ "status": status })),
                                    Err(e) => to_api_err(400, e),
                                };
                            }
                            match read_integration_refresh_secret_internal(rest) {
                                Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                                Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "POST" => {
                            let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                                return to_api_err(400, "Invalid integration refresh secret JSON body".to_string());
                            };
                            match set_integration_refresh_secret(rest, req.secret.as_deref().unwrap_or("")) {
                                Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "DELETE" => match delete_integration_refresh_secret(rest) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/secrets/webhook/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => {
                            if query.get("statusOnly").map(|s| s == "true").unwrap_or(false) {
                                return match get_webhook_secret_status(rest) {
                                    Ok(status) => (200, "OK", serde_json::json!({ "status": status })),
                                    Err(e) => to_api_err(400, e),
                                };
                            }
                            match read_webhook_secret_internal(rest) {
                                Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                                Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "POST" => {
                            let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                                return to_api_err(400, "Invalid webhook secret JSON body".to_string());
                            };
                            let generated = if req.generate {
                                match generate_entropy_hex_256() {
                                    Ok(h) => Some(format!("whsec_{h}")),
                                    Err(e) => return to_api_err(500, e),
                                }
                            } else {
                                None
                            };
                            let secret_to_store = generated.as_deref().unwrap_or_else(|| req.secret.as_deref().unwrap_or(""));
                            match set_webhook_secret(rest, secret_to_store) {
                                Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "DELETE" => match delete_webhook_secret(rest) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/secrets/tts/") {
                if !rest.is_empty() && !rest.contains('/') {
                    return match method {
                        "GET" => {
                            if query.get("statusOnly").map(|s| s == "true").unwrap_or(false) {
                                return match get_tts_secret_status(rest) {
                                    Ok(status) => (200, "OK", serde_json::json!({ "status": status })),
                                    Err(e) => to_api_err(400, e),
                                };
                            }
                            match read_tts_secret_internal(rest) {
                                Ok(Some(secret)) => (200, "OK", serde_json::json!({ "hasSecret": true, "secret": secret.as_str() })),
                                Ok(None) => (200, "OK", serde_json::json!({ "hasSecret": false, "secret": serde_json::Value::Null })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "POST" => {
                            let Ok(req) = serde_json::from_slice::<SecretWriteReq>(body_bytes) else {
                                return to_api_err(400, "Invalid TTS secret JSON body".to_string());
                            };
                            match set_tts_secret(rest, req.secret.as_deref().unwrap_or("")) {
                                Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                                Err(e) => to_api_err(400, e),
                            }
                        }
                        "DELETE" => match delete_tts_secret(rest) {
                            Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "status": status })),
                            Err(e) => to_api_err(400, e),
                        },
                        _ => to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'")),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor secret endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/capability-profiles/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_agent_capability_profile_conn(conn, rest)) {
                        Ok(Some(profile)) => (200, "OK", serde_json::json!(profile)),
                        Ok(None) => to_api_err(404, format!("Capability profile for '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/capability-snapshots/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_run_capability_snapshot_conn(conn, rest)) {
                        Ok(Some(snapshot)) => (200, "OK", serde_json::json!(snapshot)),
                        Ok(None) => to_api_err(404, format!("Run snapshot '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/tasks/") {
                if method == "GET" && !rest.contains('/') {
                    return match supervisor.with_db_conn(|conn| get_task_conn(conn, rest)) {
                        Ok(Some(task)) => (200, "OK", serde_json::json!(task)),
                        Ok(None) => to_api_err(404, format!("Task '{rest}' not found")),
                        Err(e) => to_api_err(400, e),
                    };
                }
                return to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'"));
            }
            if let Some(rest) = path.strip_prefix("/supervisor/db/sessions/") {
                let segments: Vec<&str> = rest.split('/').collect();
                return match (method, segments.as_slice()) {
                    ("GET", [session_id]) => {
                        match supervisor.with_db_conn(|conn| get_agent_session_conn(conn, session_id)) {
                            Ok(Some(rec)) => (200, "OK", serde_json::json!(rec)),
                            Ok(None) => to_api_err(404, format!("Session '{session_id}' not found")),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    ("GET", [session_id, "events"]) => {
                        let after_seq = query
                            .get("afterSeq")
                            .and_then(|s| s.parse::<i64>().ok())
                            .unwrap_or(0);
                        let limit = query
                            .get("limit")
                            .and_then(|s| s.parse::<usize>().ok())
                            .unwrap_or(200);
                        match supervisor.with_db_conn(|conn| {
                            list_session_events_conn(conn, session_id, after_seq, limit)
                        }) {
                            Ok(events) => (200, "OK", serde_json::json!({ "events": events })),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    _ => to_api_err(404, format!("Unknown supervisor DB endpoint '{method} {path}'")),
                };
            }
            if let Some(rest) = path.strip_prefix("/supervisor/processes/") {
                let segments: Vec<&str> = rest.split('/').collect();
                match (method, segments.as_slice()) {
                    ("GET", [session_id]) => match supervisor.session_info(session_id) {
                        Ok(info) => (200, "OK", serde_json::json!(info)),
                        Err(e) => to_api_err(404, e),
                    },
                    ("GET", [session_id, "events"]) => {
                        let after_seq = query
                            .get("afterSeq")
                            .and_then(|s| s.parse::<u64>().ok())
                            .unwrap_or(0);
                        let wait_ms = query
                            .get("waitMs")
                            .and_then(|s| s.parse::<u64>().ok())
                            .unwrap_or(0);
                        match supervisor.poll_session_events(session_id, after_seq, wait_ms) {
                            Ok(page) => (200, "OK", serde_json::json!(page)),
                            Err(e) => to_api_err(404, e),
                        }
                    }
                    ("POST", [session_id, "stdin"]) => {
                        let Ok(req) = serde_json::from_slice::<StdinReq>(body_bytes) else {
                            return to_api_err(400, "Invalid stdin JSON body".to_string());
                        };
                        let bytes = if req.is_base64 {
                            match decode_base64(&req.data) {
                                Ok(b) => b,
                                Err(e) => return to_api_err(400, e),
                            }
                        } else {
                            req.data.into_bytes()
                        };
                        match supervisor.write_session_stdin_with_options(
                            session_id,
                            &bytes,
                            req.sensitive,
                        ) {
                            Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    ("POST", [session_id, "interrupt"]) => {
                        match supervisor.interrupt_session(session_id) {
                            Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    ("POST", [session_id, "terminate"]) => {
                        let grace_ms = if body_bytes.is_empty() {
                            500
                        } else {
                            serde_json::from_slice::<TerminateReq>(body_bytes)
                                .map(|r| r.grace_ms)
                                .unwrap_or(500)
                        };
                        match supervisor.terminate_session(session_id, grace_ms) {
                            Ok(info) => (200, "OK", serde_json::json!(info)),
                            Err(e) => to_api_err(404, e),
                        }
                    }
                    ("POST", [session_id, "resize"]) => {
                        let Ok(req) = serde_json::from_slice::<ResizeReq>(body_bytes) else {
                            return to_api_err(400, "Invalid resize JSON body".to_string());
                        };
                        match supervisor.resize_session(session_id, req.cols, req.rows) {
                            Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                            Err(e) => to_api_err(400, e),
                        }
                    }
                    _ => to_api_err(404, format!("Unknown supervisor endpoint '{method} {path}'")),
                }
            } else {
                to_api_err(404, format!("Unknown supervisor endpoint '{method} {path}'"))
            }
        }
    }
}
