pub mod discovery;
pub mod environment;
pub mod job;
pub mod process;
pub mod pty;
pub mod redactor;
pub mod rpc;
pub mod workspace;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::migrations::{current_utc_iso, reconcile_stale_runtime_state_conn};
use crate::open_workspace_connection;
use crate::vault::ZeroizingSecret;
use discovery::{discover_all_clis, discover_single_cli, validate_cli_executable, RuntimeInstallation};
use process::{
    validate_adapter_launch_for_transport, IsolationClass, ProcessEventsPage,
    ProcessLifecycleState, SupervisedProcess, SupervisedSessionInfo, TransportMode,
};
use pty::SupervisedConpty;
use rpc::{start_rpc_server, RpcServerHandle};
use workspace::{canonicalize_workspace_root, resolve_within_workspace, CanonicalWorkspace};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnProcessRequest {
    pub session_id: String,
    pub adapter_id: String,
    #[serde(default)]
    pub executable_override: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    pub workspace_root: String,
    #[serde(default = "default_transport_mode")]
    pub transport_mode: TransportMode,
    #[serde(default = "default_isolation_class")]
    pub isolation_class: IsolationClass,
    #[serde(default)]
    pub extra_env: Option<HashMap<String, String>>,
    #[serde(default)]
    pub job_memory_limit_bytes: Option<usize>,
    #[serde(default)]
    pub cols: Option<u16>,
    #[serde(default)]
    pub rows: Option<u16>,
    #[serde(default)]
    pub known_secrets: Option<Vec<String>>,
    #[serde(default)]
    pub transcript_dir: Option<String>,
}

fn default_transport_mode() -> TransportMode {
    TransportMode::StdioStructured
}

fn default_isolation_class() -> IsolationClass {
    IsolationClass::HostSupervised
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalWorkspaceResponse {
    pub workspace_root: String,
    pub resolved_target: Option<String>,
}

pub fn validate_session_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 80 {
        return Err("sessionId must be between 1 and 80 characters".to_string());
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("sessionId may contain only ASCII letters, digits, '-' and '_'".to_string());
    }
    Ok(trimmed.to_string())
}

enum SupervisedSession {
    Stdio(SupervisedProcess),
    Conpty(SupervisedConpty),
}

impl SupervisedSession {
    fn info(&self) -> SupervisedSessionInfo {
        match self {
            Self::Stdio(p) => p.info(),
            Self::Conpty(p) => p.info(),
        }
    }

    fn write_stdin(&self, bytes: &[u8], sensitive: bool) -> Result<(), String> {
        match self {
            Self::Stdio(p) => p.write_stdin(bytes),
            Self::Conpty(p) => p.write_stdin(bytes, sensitive),
        }
    }

    fn interrupt(&self) -> Result<(), String> {
        match self {
            Self::Stdio(p) => p.interrupt(),
            Self::Conpty(p) => p.interrupt(),
        }
    }

    fn terminate(&self, grace_ms: u64) -> Result<SupervisedSessionInfo, String> {
        match self {
            Self::Stdio(p) => p.terminate(grace_ms),
            Self::Conpty(p) => p.terminate(grace_ms),
        }
    }

    fn poll_events(&self, after_seq: u64, wait_ms: u64) -> ProcessEventsPage {
        match self {
            Self::Stdio(p) => p.poll_events(after_seq, wait_ms),
            Self::Conpty(p) => p.poll_events(after_seq, wait_ms),
        }
    }

    fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        match self {
            Self::Stdio(_) => Err("Resize is only supported on ConPTY terminal sessions".to_string()),
            Self::Conpty(p) => p.resize(cols, rows),
        }
    }
}

struct SupervisorInner {
    cli_cache: Option<Vec<RuntimeInstallation>>,
    cli_overrides: HashMap<String, PathBuf>,
    sessions: HashMap<String, Arc<SupervisedSession>>,
    terminal_db_synced: HashSet<String>,
}

pub struct RuntimeSupervisor {
    inner: Mutex<SupervisorInner>,
    rpc: Mutex<Option<RpcServerHandle>>,
    db_path: Mutex<Option<PathBuf>>,
    reconciled_db_path: Mutex<Option<PathBuf>>,
}

impl Default for RuntimeSupervisor {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for RuntimeSupervisor {
    fn drop(&mut self) {
        self.shutdown_all();
    }
}

impl RuntimeSupervisor {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(SupervisorInner {
                cli_cache: None,
                cli_overrides: HashMap::new(),
                sessions: HashMap::new(),
                terminal_db_synced: HashSet::new(),
            }),
            rpc: Mutex::new(None),
            db_path: Mutex::new(None),
            reconciled_db_path: Mutex::new(None),
        }
    }

    pub fn attach_db_path(&self, path: PathBuf) {
        if let Ok(mut guard) = self.db_path.lock() {
            *guard = Some(path.clone());
        }
        let needs_reconcile = self
            .reconciled_db_path
            .lock()
            .map(|g| g.as_ref() != Some(&path))
            .unwrap_or(false);
        if needs_reconcile {
            if let Ok(mut conn) = open_workspace_connection(&path) {
                let secrets = self.collected_runtime_secrets();
                let live = self.live_pids();
                let now_iso = current_utc_iso();
                if reconcile_stale_runtime_state_conn(&mut conn, &live, &now_iso, &secrets).is_ok() {
                    if let Ok(mut g) = self.reconciled_db_path.lock() {
                        *g = Some(path);
                    }
                }
            }
        }
    }

    pub fn default_transcript_dir(&self) -> Option<PathBuf> {
        let guard = self.db_path.lock().ok()?;
        let db = guard.as_ref()?;
        db.parent().map(|p| p.join("transcripts"))
    }

    pub fn with_db_conn<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&mut rusqlite::Connection) -> Result<T, String>,
    {
        let db_path = self
            .db_path
            .lock()
            .map_err(|_| "RuntimeSupervisor db_path mutex poisoned".to_string())?
            .clone()
            .ok_or_else(|| "Supervisor database path has not been attached yet".to_string())?;
        let mut conn = open_workspace_connection(&db_path)?;
        f(&mut conn)
    }

    pub fn live_pids(&self) -> HashSet<u32> {
        let Ok(guard) = self.inner.lock() else {
            return HashSet::new();
        };
        guard
            .sessions
            .values()
            .filter_map(|s| {
                let info = s.info();
                match info.state {
                    ProcessLifecycleState::Starting
                    | ProcessLifecycleState::Running
                    | ProcessLifecycleState::Stopping => {
                        if info.pid > 0 {
                            Some(info.pid)
                        } else {
                            None
                        }
                    }
                    _ => None,
                }
            })
            .collect()
    }

    pub fn collected_runtime_secrets(&self) -> Vec<String> {
        let mut redaction_secrets = Vec::new();
        for env_key in [
            "ATELIER_GATEWAY_TOKEN",
            "ATELIER_SUPERVISOR_TOKEN",
            "ATELIER_UI_WS_TOKEN",
        ] {
            if let Ok(val) = std::env::var(env_key) {
                if !val.trim().is_empty() {
                    redaction_secrets.push(val);
                }
            }
        }
        if let Ok(rpc_guard) = self.rpc.lock() {
            if let Some(ref rpc) = *rpc_guard {
                redaction_secrets.push(rpc.token.as_str().to_string());
            }
        }
        redaction_secrets
    }

    pub fn ensure_rpc_started(self: &Arc<Self>) -> Result<(String, ZeroizingSecret), String> {
        let mut guard = self
            .rpc
            .lock()
            .map_err(|_| "RuntimeSupervisor RPC lock poisoned".to_string())?;
        if let Some(ref handle) = *guard {
            return Ok((
                handle.base_url.clone(),
                ZeroizingSecret::new(handle.token.as_str().to_string()),
            ));
        }
        let handle = start_rpc_server(Arc::clone(self))?;
        let url = handle.base_url.clone();
        let tok = ZeroizingSecret::new(handle.token.as_str().to_string());
        *guard = Some(handle);
        Ok((url, tok))
    }

    pub fn probe_clis(&self, refresh: bool) -> Result<Vec<RuntimeInstallation>, String> {
        if !refresh {
            if let Ok(guard) = self.inner.lock() {
                if let Some(ref cached) = guard.cli_cache {
                    return Ok(cached.clone());
                }
            }
        }

        let overrides = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?
            .cli_overrides
            .clone();

        let probed = discover_all_clis(&overrides);
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
        guard.cli_cache = Some(probed.clone());
        Ok(probed)
    }

    pub fn set_cli_override(
        &self,
        adapter_id: &str,
        executable_path: Option<&str>,
    ) -> Result<RuntimeInstallation, String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;

        match executable_path {
            Some(raw) if !raw.trim().is_empty() => {
                let valid = validate_cli_executable(
                    std::path::Path::new(raw.trim()),
                    adapter_id,
                    None,
                    true,
                )?;
                guard.cli_overrides.insert(adapter_id.to_string(), valid);
            }
            _ => {
                guard.cli_overrides.remove(adapter_id);
            }
        }
        guard.cli_cache = None;
        let override_path = guard.cli_overrides.get(adapter_id).cloned();
        drop(guard);

        let info = discover_single_cli(adapter_id, override_path.as_deref(), None);
        Ok(info)
    }

    pub fn canonicalize_workspace(
        &self,
        workspace_root: &str,
        target_path: Option<&str>,
    ) -> Result<CanonicalWorkspaceResponse, String> {
        let ws: CanonicalWorkspace = canonicalize_workspace_root(workspace_root)?;
        let resolved_target = if let Some(target) = target_path {
            let resolved = resolve_within_workspace(&ws.canonical_root, target)?;
            Some(resolved.to_string_lossy().to_string())
        } else {
            None
        };
        Ok(CanonicalWorkspaceResponse {
            workspace_root: ws.display_root,
            resolved_target,
        })
    }

    pub fn spawn_process(&self, req: SpawnProcessRequest) -> Result<SupervisedSessionInfo, String> {
        let session_id = validate_session_id(&req.session_id)?;
        let isolation_class = validate_adapter_launch_for_transport(
            &req.adapter_id,
            &req.args,
            req.isolation_class,
            req.transport_mode,
        )?;
        let ws = canonicalize_workspace_root(&req.workspace_root)?;

        let override_from_state = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
            if guard.sessions.contains_key(&session_id) {
                return Err(format!("Session '{session_id}' already exists in supervisor"));
            }
            guard.cli_overrides.get(&req.adapter_id).cloned()
        };

        let exe_path = if let Some(ref raw_override) = req.executable_override {
            validate_cli_executable(
                std::path::Path::new(raw_override.trim()),
                &req.adapter_id,
                Some(&ws.canonical_root),
                true,
            )?
        } else if let Some(ref state_override) = override_from_state {
            validate_cli_executable(
                state_override,
                &req.adapter_id,
                Some(&ws.canonical_root),
                true,
            )?
        } else {
            let found = discover_single_cli(&req.adapter_id, None, Some(&ws.canonical_root));
            match (found.installation_state.as_str(), found.executable_path) {
                ("ready", Some(path)) => validate_cli_executable(
                    std::path::Path::new(&path),
                    &req.adapter_id,
                    Some(&ws.canonical_root),
                    false,
                )?,
                (state, _) => {
                    return Err(format!(
                        "Runtime '{}' is {} ({})",
                        req.adapter_id,
                        state,
                        found
                            .install_hint
                            .unwrap_or_else(|| "executable unavailable".to_string())
                    ));
                }
            }
        };

        if req.cols == Some(0) || req.rows == Some(0) {
            return Err("Terminal dimensions cols/rows must be greater than zero".to_string());
        }

        let mut redaction_secrets: Vec<String> = req.known_secrets.unwrap_or_default();
        redaction_secrets.extend(self.collected_runtime_secrets());

        let transcript_path = req
            .transcript_dir
            .as_deref()
            .filter(|d| !d.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| self.default_transcript_dir())
            .map(|dir| dir.join(format!("{session_id}.log")));

        let session_handle = match req.transport_mode {
            TransportMode::StdioStructured => {
                Arc::new(SupervisedSession::Stdio(SupervisedProcess::spawn_stdio_suspended(
                    session_id.clone(),
                    req.adapter_id,
                    &exe_path,
                    &req.args,
                    &ws.canonical_root,
                    isolation_class,
                    req.extra_env.as_ref(),
                    req.job_memory_limit_bytes,
                    redaction_secrets,
                    transcript_path,
                )?))
            }
            TransportMode::Conpty => {
                let cols = req.cols.unwrap_or(120);
                let rows = req.rows.unwrap_or(32);
                Arc::new(SupervisedSession::Conpty(SupervisedConpty::spawn_suspended(
                    session_id.clone(),
                    req.adapter_id,
                    &exe_path,
                    &req.args,
                    &ws.canonical_root,
                    isolation_class,
                    req.extra_env.as_ref(),
                    req.job_memory_limit_bytes,
                    cols,
                    rows,
                    redaction_secrets,
                    transcript_path,
                )?))
            }
        };

        let info = session_handle.info();
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
        guard.sessions.insert(session_id, session_handle);
        Ok(info)
    }

    fn get_session(&self, session_id: &str) -> Result<Arc<SupervisedSession>, String> {
        let valid_id = validate_session_id(session_id)?;
        let guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
        guard
            .sessions
            .get(&valid_id)
            .cloned()
            .ok_or_else(|| format!("Unknown supervisor session '{valid_id}'"))
    }

    fn sync_session_exit_if_terminal(&self, info: &SupervisedSessionInfo) {
        let (session_status, run_state) = match info.state {
            ProcessLifecycleState::Exited => ("closed", "exited"),
            ProcessLifecycleState::Terminated => ("closed", "killed"),
            ProcessLifecycleState::Failed => ("crashed", "failed"),
            _ => return,
        };
        let already_synced = self
            .inner
            .lock()
            .map(|g| g.terminal_db_synced.contains(&info.session_id))
            .unwrap_or(false);
        if already_synced {
            return;
        }
        let ended = info.ended_at.clone().unwrap_or_else(current_utc_iso);
        let synced = self.with_db_conn(|conn| {
            let _ = conn.execute(
                "UPDATE agent_sessions
                 SET status = ?1, exit_code = COALESCE(?2, exit_code), ended_at = COALESCE(ended_at, ?3)
                 WHERE id = ?4 AND status IN ('starting', 'active', 'idle')",
                rusqlite::params![session_status, info.exit_code, &ended, &info.session_id],
            );
            let _ = conn.execute(
                "UPDATE process_runs
                 SET lifecycle_state = ?1, exit_code = COALESCE(?2, exit_code), ended_at = COALESCE(ended_at, ?3)
                 WHERE session_id = ?4 AND lifecycle_state IN ('spawning', 'running', 'interrupting')",
                rusqlite::params![run_state, info.exit_code, &ended, &info.session_id],
            );
            let _ = conn.execute(
                "UPDATE agents
                 SET state = 'ready', updated_at = ?1
                 WHERE id = (SELECT agent_id FROM agent_sessions WHERE id = ?2)
                   AND state = 'working'
                   AND NOT EXISTS (
                       SELECT 1 FROM agent_sessions s2
                       WHERE s2.agent_id = agents.id AND s2.status IN ('starting', 'active')
                   )",
                rusqlite::params![&ended, &info.session_id],
            );
            Ok(())
        });
        if synced.is_ok() {
            if let Ok(mut g) = self.inner.lock() {
                g.terminal_db_synced.insert(info.session_id.clone());
            }
        }
    }

    pub fn list_sessions(&self) -> Result<Vec<SupervisedSessionInfo>, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
        Ok(guard.sessions.values().map(|s| s.info()).collect())
    }

    pub fn session_info(&self, session_id: &str) -> Result<SupervisedSessionInfo, String> {
        let info = self.get_session(session_id)?.info();
        self.sync_session_exit_if_terminal(&info);
        Ok(info)
    }

    pub fn poll_session_events(
        &self,
        session_id: &str,
        after_seq: u64,
        wait_ms: u64,
    ) -> Result<ProcessEventsPage, String> {
        let sess = self.get_session(session_id)?;
        let page = sess.poll_events(after_seq, wait_ms);
        if matches!(
            page.state,
            ProcessLifecycleState::Exited
                | ProcessLifecycleState::Terminated
                | ProcessLifecycleState::Failed
        ) {
            self.sync_session_exit_if_terminal(&sess.info());
        }
        Ok(page)
    }

    pub fn write_session_stdin_with_options(
        &self,
        session_id: &str,
        bytes: &[u8],
        sensitive: bool,
    ) -> Result<(), String> {
        self.get_session(session_id)?.write_stdin(bytes, sensitive)
    }

    #[allow(dead_code)] // Convenience wrapper used in tests and simple callers
    pub fn write_session_stdin(&self, session_id: &str, bytes: &[u8]) -> Result<(), String> {
        self.write_session_stdin_with_options(session_id, bytes, false)
    }

    pub fn interrupt_session(&self, session_id: &str) -> Result<(), String> {
        self.get_session(session_id)?.interrupt()
    }

    pub fn terminate_session(
        &self,
        session_id: &str,
        grace_ms: u64,
    ) -> Result<SupervisedSessionInfo, String> {
        let info = self.get_session(session_id)?.terminate(grace_ms)?;
        self.sync_session_exit_if_terminal(&info);
        Ok(info)
    }

    pub fn resize_session(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.get_session(session_id)?.resize(cols, rows)
    }

    pub fn shutdown_all(&self) {
        let sessions = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            guard.sessions.drain().map(|(_, s)| s).collect::<Vec<_>>()
        };

        for session in sessions {
            if let Ok(info) = session.terminate(150) {
                self.sync_session_exit_if_terminal(&info);
            }
            drop(session);
        }

        if let Ok(mut rpc_guard) = self.rpc.lock() {
            if let Some(handle) = rpc_guard.take() {
                handle.shutdown();
            }
        }
    }
}
