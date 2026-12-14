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
    list_session_events_conn, list_tasks_conn, reconcile_stale_runtime_state_conn,
    transition_runtime_agent_conn, transition_task_conn, upsert_agent_session_conn,
    upsert_process_run_conn, upsert_runtime_agent_conn, upsert_task_conn, AgentSessionRecord,
    ApprovalRequestRecord, ConsumeApprovalInput, DecideApprovalInput, ExecutionEventInput,
    ProcessRunRecord, RuntimeAgentRecord, TaskRecord, TransitionAgentInput, TransitionTaskInput,
};
use crate::sidecar::generate_entropy_hex_256;
use crate::vault::ZeroizingSecret;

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

fn parse_query_params(query: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            out.insert(k.to_string(), v.to_string());
        } else {
            out.insert(pair.to_string(), "1".to_string());
        }
    }
    out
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
            let limit = query
                .get("limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(100);
            match supervisor.with_db_conn(|conn| list_tasks_conn(conn, owner, status, limit)) {
                Ok(tasks) => (200, "OK", serde_json::json!({ "tasks": tasks })),
                Err(e) => to_api_err(500, e),
            }
        }
        ("POST", "/supervisor/db/tasks") => {
            let Ok(rec) = serde_json::from_slice::<TaskRecord>(body_bytes) else {
                return to_api_err(400, "Invalid task JSON body".to_string());
            };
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
        _ => {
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
