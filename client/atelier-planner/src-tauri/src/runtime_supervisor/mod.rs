pub mod discovery;
pub mod environment;
pub mod job;
pub mod process;
pub mod projects;
pub mod pty;
pub mod redactor;
pub mod rpc;
pub mod workspace;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::migrations::{current_utc_iso, reconcile_stale_runtime_state_conn};
use crate::open_workspace_connection;
use crate::phase6_store::{get_mcp_server_conn, is_mcp_server_trusted_and_enabled};
use crate::phase8_store::{get_integration_conn, OAuthPkceMemoryStore};
use crate::vault::{
    build_mcp_env_secret_ref, build_mcp_secret_ref, make_mcp_env_vault_id,
    read_integration_secret_internal, read_mcp_env_secret_internal, read_mcp_secret_internal,
    ZeroizingSecret,
};
use discovery::{
    discover_all_clis, discover_single_cli, probe_cli_models as probe_cli_models_sync,
    resolve_cli_launch_target, validate_cli_executable, validate_mcp_stdio_command,
    CliModelCatalogResponse, RuntimeInstallation,
};
use environment::build_mcp_child_env;
use process::{
    validate_adapter_launch_for_transport, IsolationClass, ProcessEventsPage,
    ProcessLifecycleState, SupervisedProcess, SupervisedSessionInfo, TransportMode,
};
use projects::{
    ensure_default_approved_roots_if_empty, list_discovered_projects as list_discovered_projects_db,
    register_project_explicit, remove_approved_root as remove_approved_root_db,
    scan_approved_roots_bounded, search_approved_projects as search_approved_projects_db,
    suggest_default_user_roots, upsert_approved_root as upsert_approved_root_db,
    ApprovedRootRecord, DiscoveredProjectRecord, ProjectResolutionResult, ProjectScanProgress,
    ProjectScanSummary, SuggestedUserRoot,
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
    #[serde(default)]
    pub mcp_server_id: Option<String>,
    #[serde(default)]
    pub mcp_env_refs: Option<HashMap<String, String>>,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessTreeEntry {
    pub pid: u32,
    pub parent_pid: u32,
    pub exe_name: String,
    pub rss_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionProcessTree {
    pub session_id: String,
    pub adapter_id: String,
    pub root_pid: u32,
    pub state: ProcessLifecycleState,
    pub execution_mode_label: String,
    pub detected_cli: Option<String>,
    pub total_rss_bytes: u64,
    pub processes: Vec<ProcessTreeEntry>,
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
    cli_model_cache: HashMap<String, CliModelCatalogResponse>,
    cli_overrides: HashMap<String, PathBuf>,
    sessions: HashMap<String, Arc<SupervisedSession>>,
    terminal_db_synced: HashSet<String>,
    scan_cancels: HashMap<String, Arc<AtomicBool>>,
    stream_generations: HashMap<String, u64>,
}

pub struct RuntimeSupervisor {
    inner: Mutex<SupervisorInner>,
    rpc: Mutex<Option<RpcServerHandle>>,
    db_path: Mutex<Option<PathBuf>>,
    reconciled_db_path: Mutex<Option<PathBuf>>,
    pkce_store: Arc<OAuthPkceMemoryStore>,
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
                cli_model_cache: HashMap::new(),
                cli_overrides: HashMap::new(),
                sessions: HashMap::new(),
                terminal_db_synced: HashSet::new(),
                scan_cancels: HashMap::new(),
                stream_generations: HashMap::new(),
            }),
            rpc: Mutex::new(None),
            db_path: Mutex::new(None),
            reconciled_db_path: Mutex::new(None),
            pkce_store: Arc::new(OAuthPkceMemoryStore::new()),
        }
    }

    pub fn begin_terminal_stream(&self, session_id: &str) -> Result<u64, String> {
        let valid_id = validate_session_id(session_id)?;
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
        let next = guard
            .stream_generations
            .get(&valid_id)
            .copied()
            .unwrap_or(0)
            .wrapping_add(1);
        guard.stream_generations.insert(valid_id, next);
        Ok(next)
    }

    pub fn is_terminal_stream_current(&self, session_id: &str, generation: u64) -> bool {
        let Ok(guard) = self.inner.lock() else {
            return false;
        };
        guard.stream_generations.get(session_id).copied() == Some(generation)
    }

    pub fn stop_terminal_stream(&self, session_id: &str) {
        if let Ok(valid_id) = validate_session_id(session_id) {
            if let Ok(mut guard) = self.inner.lock() {
                let next = guard
                    .stream_generations
                    .get(&valid_id)
                    .copied()
                    .unwrap_or(0)
                    .wrapping_add(1);
                guard.stream_generations.insert(valid_id, next);
            }
        }
    }

    pub fn pkce_store(&self) -> Arc<OAuthPkceMemoryStore> {
        Arc::clone(&self.pkce_store)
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
        guard.cli_model_cache.clear();
        let override_path = guard.cli_overrides.get(adapter_id).cloned();
        drop(guard);

        let info = discover_single_cli(adapter_id, override_path.as_deref(), None);
        Ok(info)
    }

    pub fn probe_cli_models(
        &self,
        adapter_id: &str,
        workspace_root: Option<&str>,
        refresh: bool,
    ) -> Result<CliModelCatalogResponse, String> {
        let canon_ws = match workspace_root.map(str::trim).filter(|s| !s.is_empty() && *s != ".") {
            Some(raw) => Some(canonicalize_workspace_root(raw)?.canonical_root),
            None => None,
        };
        let cache_key = format!(
            "{}::{}",
            adapter_id.trim().to_ascii_lowercase(),
            canon_ws
                .as_ref()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| "global".to_string())
        );

        let override_path = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "RuntimeSupervisor mutex poisoned".to_string())?;
            if refresh {
                guard.cli_model_cache.remove(&cache_key);
            } else if let Some(cached) = guard.cli_model_cache.get(&cache_key) {
                let mut hit = cached.clone();
                hit.cached = true;
                return Ok(hit);
            }
            guard.cli_overrides.get(adapter_id).cloned()
        };

        let result = probe_cli_models_sync(adapter_id, canon_ws.as_deref(), override_path.as_deref());
        if let Ok(mut guard) = self.inner.lock() {
            guard.cli_model_cache.insert(cache_key, result.clone());
            if let Some(ref mut clis) = guard.cli_cache {
                for item in clis.iter_mut() {
                    if item.adapter_id == result.adapter_id {
                        item.auth_state = result.auth_state.clone();
                        item.auth_detail = result.auth_detail.clone();
                        item.catalog_state = result.catalog_state.clone();
                        item.supports_auto_mode = result.supports_auto_mode;
                    }
                }
            }
        }
        Ok(result)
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

        let mut effective_args = req.args.clone();
        let mut mcp_resolved_secrets: Vec<(String, String)> = Vec::new();
        let mut verified_mcp_server_id: Option<String> = None;

        let exe_path = if req.adapter_id == "mcp_stdio" {
            let server_id = req
                .mcp_server_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    "Local MCP stdio spawn requires a trusted, enabled mcpServerId".to_string()
                })?;

            let (db_server, trusted_enabled) = self.with_db_conn(|conn| {
                let trusted = is_mcp_server_trusted_and_enabled(conn, server_id)?;
                let server = get_mcp_server_conn(conn, server_id)?;
                Ok((server, trusted))
            })?;
            if !trusted_enabled {
                return Err(format!(
                    "Security policy rejected spawn for MCP server '{server_id}': server is disabled or untrusted"
                ));
            }
            let server = db_server.ok_or_else(|| format!("Unknown MCP server '{server_id}'"))?;
            if server.transport != "stdio_supervised" {
                return Err(format!(
                    "MCP server '{server_id}' uses '{}' transport, not stdio_supervised",
                    server.transport
                ));
            }

            if let Some(ref raw_override) = req.executable_override {
                if raw_override.trim() != server.endpoint_or_target.trim() {
                    return Err(format!(
                        "Security policy forbids overriding command for registered MCP server '{server_id}'"
                    ));
                }
            }
            if effective_args.is_empty() && !server.args_json.trim().is_empty() {
                if let Ok(parsed_args) = serde_json::from_str::<Vec<String>>(&server.args_json) {
                    effective_args = parsed_args;
                }
            }

            let (canon_exe, mut prefix_args) =
                validate_mcp_stdio_command(&server.endpoint_or_target, Some(&ws.canonical_root))?;
            if !prefix_args.is_empty() {
                prefix_args.extend(effective_args);
                effective_args = prefix_args;
            }

            let mut env_refs: HashMap<String, String> =
                serde_json::from_str(&server.env_refs_json).unwrap_or_default();
            if let Some(ref extra_refs) = req.mcp_env_refs {
                for (k, v) in extra_refs {
                    env_refs.insert(k.clone(), v.clone());
                }
            }

            for (env_key, vault_ref) in env_refs {
                let trimmed_ref = vault_ref.trim();
                let expected_env_ref = build_mcp_env_secret_ref(server_id, &env_key)?;
                let expected_srv_ref = build_mcp_secret_ref(server_id)?;
                let secret_opt = if trimmed_ref == expected_env_ref {
                    let vid = make_mcp_env_vault_id(server_id, &env_key)?;
                    read_mcp_env_secret_internal(&vid)?
                } else if trimmed_ref == expected_srv_ref {
                    read_mcp_secret_internal(server_id)?
                } else if let Some(int_id) = trimmed_ref.strip_prefix("atelier:integration:") {
                    let allowed_int = self.with_db_conn(|conn| {
                        match get_integration_conn(conn, int_id)? {
                            Some(rec) => Ok(rec.enabled && rec.mcp_server_id.as_deref() == Some(server_id)),
                            None => Ok(false),
                        }
                    })?;
                    if !allowed_int {
                        return Err(format!(
                            "MCP server '{server_id}' is not authorized to read vault reference '{trimmed_ref}'"
                        ));
                    }
                    read_integration_secret_internal(int_id)?
                } else {
                    return Err(format!(
                        "Unsupported or unauthorized vault reference '{trimmed_ref}' for MCP server '{server_id}'"
                    ));
                };
                if let Some(secret) = secret_opt {
                    mcp_resolved_secrets.push((env_key, secret.as_str().to_string()));
                }
            }

            verified_mcp_server_id = Some(server.id);
            canon_exe
        } else if let Some(ref raw_override) = req.executable_override {
            let (launch_exe, mut prefix_args) = resolve_cli_launch_target(
                std::path::Path::new(raw_override.trim()),
                &req.adapter_id,
                Some(&ws.canonical_root),
                true,
            )?;
            if !prefix_args.is_empty() {
                prefix_args.extend(effective_args);
                effective_args = prefix_args;
            }
            launch_exe
        } else if let Some(ref state_override) = override_from_state {
            let (launch_exe, mut prefix_args) = resolve_cli_launch_target(
                state_override,
                &req.adapter_id,
                Some(&ws.canonical_root),
                true,
            )?;
            if !prefix_args.is_empty() {
                prefix_args.extend(effective_args);
                effective_args = prefix_args;
            }
            launch_exe
        } else {
            let found = discover_single_cli(&req.adapter_id, None, Some(&ws.canonical_root));
            match (found.installation_state.as_str(), found.executable_path) {
                ("ready", Some(path)) => {
                    let (launch_exe, mut prefix_args) = resolve_cli_launch_target(
                        std::path::Path::new(&path),
                        &req.adapter_id,
                        Some(&ws.canonical_root),
                        false,
                    )?;
                    if !prefix_args.is_empty() {
                        prefix_args.extend(effective_args);
                        effective_args = prefix_args;
                    }
                    launch_exe
                }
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
        for (_, val) in &mcp_resolved_secrets {
            redaction_secrets.push(val.clone());
        }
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
                if req.adapter_id == "mcp_stdio" {
                    let env_pairs =
                        build_mcp_child_env(req.extra_env.as_ref(), &mcp_resolved_secrets)?;
                    Arc::new(SupervisedSession::Stdio(
                        SupervisedProcess::spawn_stdio_suspended_with_env_pairs(
                            session_id.clone(),
                            req.adapter_id,
                            &exe_path,
                            &effective_args,
                            &ws.canonical_root,
                            isolation_class,
                            env_pairs,
                            req.job_memory_limit_bytes,
                            redaction_secrets,
                            transcript_path,
                        )?,
                    ))
                } else {
                    Arc::new(SupervisedSession::Stdio(SupervisedProcess::spawn_stdio_suspended(
                        session_id.clone(),
                        req.adapter_id,
                        &exe_path,
                        &effective_args,
                        &ws.canonical_root,
                        isolation_class,
                        req.extra_env.as_ref(),
                        req.job_memory_limit_bytes,
                        redaction_secrets,
                        transcript_path,
                    )?))
                }
            }
            TransportMode::Conpty => {
                let cols = req.cols.unwrap_or(120);
                let rows = req.rows.unwrap_or(32);
                Arc::new(SupervisedSession::Conpty(SupervisedConpty::spawn_suspended(
                    session_id.clone(),
                    req.adapter_id,
                    &exe_path,
                    &effective_args,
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
        if let Some(mcp_id) = verified_mcp_server_id {
            let pid_i64 = i64::from(info.pid);
            let now = current_utc_iso();
            let _ = self.with_db_conn(|conn| {
                let _ = conn.execute(
                    "UPDATE mcp_servers SET active_pid = ?1, connection_state = 'connected', last_health_at = ?2, updated_at = ?2 WHERE id = ?3",
                    rusqlite::params![pid_i64, now, mcp_id],
                );
                Ok(())
            });
        }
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
            if info.adapter_id == "mcp_stdio" && info.pid > 0 {
                let _ = conn.execute(
                    "UPDATE mcp_servers
                     SET active_pid = NULL,
                         connection_state = CASE WHEN transport = 'stdio_supervised' AND connection_state = 'connected' THEN 'disconnected' ELSE connection_state END,
                         updated_at = ?1
                     WHERE active_pid = ?2",
                    rusqlite::params![&ended, i64::from(info.pid)],
                );
            }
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

    pub fn list_session_process_trees(&self) -> Result<Vec<SessionProcessTree>, String> {
        let infos = self.list_sessions()?;
        let mut out = Vec::with_capacity(infos.len());
        for info in infos {
            let live = matches!(
                info.state,
                ProcessLifecycleState::Starting
                    | ProcessLifecycleState::Running
                    | ProcessLifecycleState::Stopping
            );
            let raw_entries = if live && info.pid > 0 {
                job::collect_process_tree_entries(info.pid)
            } else {
                Vec::new()
            };
            let mut total_rss = 0_u64;
            let mut detected_cli: Option<String> = None;
            let processes: Vec<ProcessTreeEntry> = raw_entries
                .into_iter()
                .map(|(pid, parent_pid, exe_name, rss_bytes)| {
                    if let Some(rss) = rss_bytes {
                        total_rss = total_rss.saturating_add(rss);
                    }
                    if detected_cli.is_none() && pid != info.pid {
                        let lower = exe_name.to_ascii_lowercase();
                        for (needle, label) in [
                            ("opencode", "opencode"),
                            ("claude", "claude"),
                            ("agy", "agy"),
                            ("gemini", "gemini"),
                            ("codex", "codex"),
                        ] {
                            if lower.contains(needle) {
                                detected_cli = Some(label.to_string());
                                break;
                            }
                        }
                    }
                    ProcessTreeEntry {
                        pid,
                        parent_pid,
                        exe_name,
                        rss_bytes,
                    }
                })
                .collect();
            let mode_label = if info.adapter_id == "shell" {
                "user_shell_unmanaged_cli"
            } else {
                "managed_runtime"
            };
            out.push(SessionProcessTree {
                session_id: info.session_id,
                adapter_id: info.adapter_id,
                root_pid: info.pid,
                state: info.state,
                execution_mode_label: mode_label.to_string(),
                detected_cli,
                total_rss_bytes: total_rss,
                processes,
            });
        }
        Ok(out)
    }

    pub fn session_info(&self, session_id: &str) -> Result<SupervisedSessionInfo, String> {
        let info = self.get_session(session_id)?.info();
        self.sync_session_exit_if_terminal(&info);
        Ok(info)
    }

    pub fn list_suggested_project_roots(&self) -> Vec<SuggestedUserRoot> {
        suggest_default_user_roots()
    }

    pub fn list_approved_project_roots(&self) -> Result<Vec<ApprovedRootRecord>, String> {
        self.with_db_conn(|conn| ensure_default_approved_roots_if_empty(conn))
    }

    pub fn upsert_approved_project_root(
        &self,
        label: &str,
        canonical_path: &str,
        source: &str,
        enabled: bool,
    ) -> Result<ApprovedRootRecord, String> {
        self.with_db_conn(|conn| {
            upsert_approved_root_db(conn, label, canonical_path, source, enabled)
        })
    }

    pub fn remove_approved_project_root(&self, root_id: &str) -> Result<bool, String> {
        self.with_db_conn(|conn| remove_approved_root_db(conn, root_id))
    }

    pub fn list_discovered_projects(&self) -> Result<Vec<DiscoveredProjectRecord>, String> {
        self.with_db_conn(|conn| {
            let _ = ensure_default_approved_roots_if_empty(conn)?;
            list_discovered_projects_db(conn)
        })
    }

    pub fn search_approved_projects(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<ProjectResolutionResult, String> {
        self.with_db_conn(|conn| search_approved_projects_db(conn, query, limit))
    }

    pub fn scan_approved_projects<F>(
        &self,
        scan_id: &str,
        root_id: Option<&str>,
        on_progress: F,
    ) -> Result<ProjectScanSummary, String>
    where
        F: FnMut(ProjectScanProgress),
    {
        let cancel_flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.inner.lock() {
            guard
                .scan_cancels
                .insert(scan_id.to_string(), Arc::clone(&cancel_flag));
        }
        let res = self.with_db_conn(|conn| {
            scan_approved_roots_bounded(conn, scan_id, root_id, &cancel_flag, on_progress)
        });
        if let Ok(mut guard) = self.inner.lock() {
            guard.scan_cancels.remove(scan_id);
        }
        res
    }

    pub fn cancel_project_scan(&self, scan_id: &str) -> bool {
        if let Ok(guard) = self.inner.lock() {
            if let Some(flag) = guard.scan_cancels.get(scan_id) {
                flag.store(true, Ordering::Relaxed);
                return true;
            }
        }
        false
    }

    pub fn register_or_mark_project_used(
        &self,
        canonical_path: &str,
        mark_used: bool,
    ) -> Result<DiscoveredProjectRecord, String> {
        self.with_db_conn(|conn| register_project_explicit(conn, canonical_path, mark_used))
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
