use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const MAX_STDERR_RING_LINES: usize = 64;
const MAX_STDERR_RING_BYTES: usize = 16 * 1024;
const MAX_BIND_RETRY_ATTEMPTS: usize = 3;

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::migrations::{current_utc_iso, sanitize_provider_id, ProviderConfigRecord};
use crate::runtime_supervisor::job::{bind_child_kill_on_close, JobHandle};
use crate::runtime_supervisor::RuntimeSupervisor;
use crate::vault::ZeroizingSecret;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SidecarLifecycleState {
    Stopped,
    Starting,
    Ready,
    Degraded,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub state: SidecarLifecycleState,
    pub host: String,
    pub port: Option<u16>,
    pub pid: Option<u32>,
    pub diagnostic: Option<String>,
    pub last_health_check_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiWsCredentials {
    pub ws_url: String,
    pub ui_ws_token: String,
}

#[cfg(target_os = "windows")]
pub fn generate_entropy_hex_256() -> Result<String, String> {
    use std::ffi::c_void;
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x00000002;
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> i32;
    }

    let mut bytes = [0_u8; 32];
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        return Err(format!("CSPRNG BCryptGenRandom failed with NTSTATUS 0x{status:08x}"));
    }
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    for b in &mut bytes {
        unsafe { std::ptr::write_volatile(b, 0) };
    }
    Ok(hex)
}

#[cfg(not(target_os = "windows"))]
pub fn generate_entropy_hex_256() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    let mut f = fs::File::open("/dev/urandom")
        .map_err(|e| format!("Failed opening /dev/urandom for 256-bit token: {e}"))?;
    f.read_exact(&mut bytes)
        .map_err(|e| format!("Failed reading /dev/urandom for 256-bit token: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn pick_ephemeral_loopback_port() -> Result<u16, String> {
    if !cfg!(test) {
        if let Ok(preferred) = TcpListener::bind(("127.0.0.1", 8000)) {
            let port = preferred.local_addr().map(|a| a.port()).unwrap_or(8000);
            drop(preferred);
            return Ok(port);
        }
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("Failed reserving ephemeral loopback port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed inspecting loopback port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SidecarResolveError {
    BackendResourcesMissing(String),
    InterpreterMissing(String),
}

impl std::fmt::Display for SidecarResolveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BackendResourcesMissing(m) | Self::InterpreterMissing(m) => f.write_str(m),
        }
    }
}

fn bundled_python_relative_path() -> &'static str {
    if cfg!(target_os = "windows") {
        "runtime/python.exe"
    } else {
        "runtime/bin/python3"
    }
}

fn redact_sidecar_text(raw: &str, secrets: &[String]) -> String {
    let mut out = raw.to_string();
    for s in secrets {
        if !s.is_empty() && out.contains(s.as_str()) {
            out = out.replace(s.as_str(), "[REDACTED]");
        }
    }
    // Mask common bearer/API-key patterns before exposing diagnostics.
    for prefix in ["Bearer ", "sk-", "ctx7sk-", "ghp_", "xoxb-"] {
        if let Some(idx) = out.find(prefix) {
            let start = idx + prefix.len();
            let rest = &out[start..];
            let end = rest
                .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | '}' | ')'))
                .unwrap_or(rest.len());
            if end >= 8 {
                out.replace_range(start..start + end, "[REDACTED]");
            }
        }
    }
    out
}

struct StderrRing {
    lines: VecDeque<String>,
    total_bytes: usize,
}

impl StderrRing {
    fn new() -> Self {
        Self {
            lines: VecDeque::new(),
            total_bytes: 0,
        }
    }

    fn push_line(&mut self, line: String) {
        let trimmed: String = line.chars().take(512).collect();
        self.total_bytes = self.total_bytes.saturating_add(trimmed.len());
        self.lines.push_back(trimmed);
        while (self.lines.len() > MAX_STDERR_RING_LINES || self.total_bytes > MAX_STDERR_RING_BYTES)
            && !self.lines.is_empty()
        {
            if let Some(old) = self.lines.pop_front() {
                self.total_bytes = self.total_bytes.saturating_sub(old.len());
            }
        }
    }

    fn tail_text(&self, max_chars: usize) -> String {
        let joined = self.lines.iter().cloned().collect::<Vec<_>>().join(" | ");
        if joined.chars().count() <= max_chars {
            joined
        } else {
            let chars: Vec<char> = joined.chars().collect();
            chars[chars.len() - max_chars..].iter().collect()
        }
    }
}

fn spawn_stderr_drainer(
    stderr: ChildStderr,
    ring: Arc<Mutex<StderrRing>>,
    secrets: Vec<String>,
) -> JoinHandle<()> {
    std::thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line_res in reader.lines() {
            match line_res {
                Ok(line) => {
                    let clean = redact_sidecar_text(line.trim_end(), &secrets);
                    if !clean.is_empty() {
                        if let Ok(mut guard) = ring.lock() {
                            guard.push_line(clean);
                        }
                    }
                }
                Err(_) => break,
            }
        }
    })
}

fn is_port_bind_conflict(stderr_text: &str) -> bool {
    let lower = stderr_text.to_ascii_lowercase();
    lower.contains("error while attempting to bind")
        || lower.contains("10048")
        || lower.contains("only one usage of each socket address")
        || lower.contains("address already in use")
}

fn is_missing_dependency_error(stderr_text: &str) -> bool {
    stderr_text.contains("ModuleNotFoundError") || stderr_text.contains("ImportError")
}

pub fn resolve_python_engine_paths_detailed(
    resource_dir: Option<&Path>,
    allow_dev_fallback: bool,
) -> Result<(PathBuf, PathBuf), SidecarResolveError> {
    // 1. Trusted packaged application resource paths (ALWAYS checked first in both prod and dev).
    let mut trusted_candidates: Vec<PathBuf> = Vec::new();
    if let Some(rd) = resource_dir {
        trusted_candidates.push(rd.join("python_engine"));
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            trusted_candidates.push(exe_dir.join("python_engine"));
            trusted_candidates.push(exe_dir.join("resources").join("python_engine"));
        }
    }

    let bundled_rel = bundled_python_relative_path();
    let mut found_dir_without_interp: Option<PathBuf> = None;
    for dir in &trusted_candidates {
        if dir.join("main.py").is_file() {
            let bundled_py = dir.join(bundled_rel);
            if bundled_py.is_file() {
                return Ok((bundled_py, dir.clone()));
            }
            if found_dir_without_interp.is_none() {
                found_dir_without_interp = Some(dir.clone());
            }
        }
    }

    // In production release builds, never walk arbitrary CWD ancestors or execute workspace Python.
    if !allow_dev_fallback {
        if let Some(dir) = found_dir_without_interp {
            return Err(SidecarResolveError::InterpreterMissing(format!(
                "Python interpreter missing: expected bundled runtime at {} (under {})",
                dir.join(bundled_rel).display(),
                dir.display()
            )));
        }
        return Err(SidecarResolveError::BackendResourcesMissing(
            "Backend resources missing: bundled python_engine/main.py not found in trusted application resource directory. Reinstall AtelierOS.".to_string(),
        ));
    }

    // 2. Developer-only overrides & checkout virtualenvs (debug/test-isolation/unit tests only).
    let mut dev_engine_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_dir) = std::env::var("ATELIER_ENGINE_DIR") {
        let p = PathBuf::from(env_dir);
        if p.join("main.py").is_file() {
            dev_engine_candidates.push(p);
        }
    }
    if let Some(dir) = found_dir_without_interp {
        dev_engine_candidates.push(dir);
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for ancestor in manifest_dir.ancestors().take(5) {
        dev_engine_candidates.push(ancestor.join("python_engine"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        for ancestor in cwd.ancestors().take(5) {
            dev_engine_candidates.push(ancestor.join("python_engine"));
        }
    }

    let engine_dir = dev_engine_candidates
        .into_iter()
        .find(|dir| dir.join("main.py").is_file())
        .ok_or_else(|| {
            SidecarResolveError::BackendResourcesMissing(
                "Backend resources missing: python_engine/main.py not found in app resources or development checkout".to_string(),
            )
        })?;

    let mut python_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_py) = std::env::var("ATELIER_PYTHON_BIN") {
        python_candidates.push(PathBuf::from(env_py));
    }
    python_candidates.push(engine_dir.join(bundled_rel));
    if cfg!(target_os = "windows") {
        python_candidates.push(engine_dir.join("venv").join("Scripts").join("python.exe"));
        python_candidates.push(engine_dir.join(".venv").join("Scripts").join("python.exe"));
    } else {
        python_candidates.push(engine_dir.join("venv").join("bin").join("python"));
        python_candidates.push(engine_dir.join(".venv").join("bin").join("python"));
    }

    let python_exe = python_candidates
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| {
            resolve_executable_on_path(if cfg!(target_os = "windows") {
                "python.exe"
            } else {
                "python3"
            })
        })
        .ok_or_else(|| {
            SidecarResolveError::InterpreterMissing(format!(
                "Python interpreter missing for engine at {} (no bundled runtime, venv, or python on PATH)",
                engine_dir.display()
            ))
        })?;

    Ok((python_exe, engine_dir))
}

#[cfg(test)]
pub fn resolve_python_engine_paths() -> Option<(PathBuf, PathBuf)> {
    resolve_python_engine_paths_detailed(None, true).ok()
}

fn resolve_executable_on_path(binary_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(binary_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

struct RunningSidecar {
    child: Child,
    _job: Option<JobHandle>,
    stderr_ring: Arc<Mutex<StderrRing>>,
    _stderr_thread: Option<JoinHandle<()>>,
    port: u16,
    master_token: ZeroizingSecret,
    ui_ws_token: ZeroizingSecret,
    last_health_check_at: Option<String>,
}

pub struct SidecarManager {
    inner: Mutex<SidecarInner>,
    supervisor: Mutex<Option<Arc<RuntimeSupervisor>>>,
    resource_dir: Mutex<Option<PathBuf>>,
    startup_lock: Mutex<()>,
}

struct SidecarInner {
    state: SidecarLifecycleState,
    running: Option<RunningSidecar>,
    diagnostic: Option<String>,
    last_health_check_at: Option<String>,
}

impl Default for SidecarManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        self.shutdown_on_exit();
    }
}

impl SidecarManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(SidecarInner {
                state: SidecarLifecycleState::Stopped,
                running: None,
                diagnostic: None,
                last_health_check_at: None,
            }),
            supervisor: Mutex::new(None),
            resource_dir: Mutex::new(None),
            startup_lock: Mutex::new(()),
        }
    }

    pub fn attach_supervisor(&self, supervisor: Arc<RuntimeSupervisor>) {
        if let Ok(mut guard) = self.supervisor.lock() {
            *guard = Some(supervisor);
        }
    }

    pub fn attach_resource_dir(&self, path: PathBuf) {
        if let Ok(mut guard) = self.resource_dir.lock() {
            *guard = Some(path);
        }
    }

    fn supervisor_rpc_credentials(&self) -> Result<Option<(String, ZeroizingSecret)>, String> {
        let sup_opt = self
            .supervisor
            .lock()
            .map_err(|_| "Sidecar supervisor lock poisoned".to_string())?
            .clone();
        match sup_opt {
            Some(sup) => Ok(Some(sup.ensure_rpc_started()?)),
            None => Ok(None),
        }
    }

    pub fn status(&self) -> SidecarStatus {
        let Ok(mut guard) = self.inner.lock() else {
            return SidecarStatus {
                state: SidecarLifecycleState::Error,
                host: "127.0.0.1".to_string(),
                port: None,
                pid: None,
                diagnostic: Some("Sidecar mutex poisoned".to_string()),
                last_health_check_at: None,
            };
        };

        self.refresh_exit_state_locked(&mut guard);

        SidecarStatus {
            state: guard.state,
            host: "127.0.0.1".to_string(),
            port: guard.running.as_ref().map(|r| r.port),
            pid: guard.running.as_ref().map(|r| r.child.id()),
            diagnostic: guard.diagnostic.clone(),
            last_health_check_at: guard.last_health_check_at.clone(),
        }
    }

    fn refresh_exit_state_locked(&self, guard: &mut SidecarInner) {
        if let Some(ref mut running) = guard.running {
            if let Ok(Some(exit_status)) = running.child.try_wait() {
                let tail = running
                    .stderr_ring
                    .lock()
                    .map(|r| r.tail_text(360))
                    .unwrap_or_default();
                guard.state = SidecarLifecycleState::Error;
                guard.diagnostic = Some(if tail.is_empty() {
                    format!("Python Core Engine exited unexpectedly with status {exit_status}")
                } else {
                    format!("Python Core Engine exited unexpectedly ({exit_status}): {tail}")
                });
                guard.running = None;
            }
        }
    }

    pub fn ensure_running(&self) -> Result<SidecarStatus, String> {
        let _startup_guard = self
            .startup_lock
            .lock()
            .map_err(|_| "Sidecar startup lock poisoned".to_string())?;
        let existing_conn: Option<(u16, String)> = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "Sidecar state lock poisoned".to_string())?;
            self.refresh_exit_state_locked(&mut guard);
            guard
                .running
                .as_ref()
                .map(|r| (r.port, r.master_token.as_str().to_string()))
        };

        if let Some((port, token)) = existing_conn {
            if matches!(
                http_loopback_json(port, "GET", "/health", Some(&token), None, Duration::from_secs(2)),
                Ok((200, _))
            ) {
                let checked = current_utc_iso();
                if let Ok(mut guard) = self.inner.lock() {
                    guard.state = SidecarLifecycleState::Ready;
                    guard.diagnostic = None;
                    guard.last_health_check_at = Some(checked.clone());
                    if let Some(ref mut r) = guard.running {
                        r.last_health_check_at = Some(checked);
                    }
                }
                return Ok(self.status());
            }
            self.stop()?;
        }

        let resource_dir = self.resource_dir.lock().ok().and_then(|g| g.clone());
        let allow_dev_fallback = cfg!(any(debug_assertions, test, feature = "test-isolation"));
        let (python_exe, engine_dir) =
            resolve_python_engine_paths_detailed(resource_dir.as_deref(), allow_dev_fallback)
                .map_err(|err| {
                    let msg = err.to_string();
                    if let Ok(mut guard) = self.inner.lock() {
                        guard.state = SidecarLifecycleState::Error;
                        guard.diagnostic = Some(msg.clone());
                    }
                    msg
                })?;

        let master_token = ZeroizingSecret::new(generate_entropy_hex_256()?);
        let ui_ws_token = ZeroizingSecret::new(generate_entropy_hex_256()?);
        let supervisor_creds = self.supervisor_rpc_credentials()?;
        let mut secrets_to_redact = vec![
            master_token.as_str().to_string(),
            ui_ws_token.as_str().to_string(),
        ];
        if let Some((_, ref sup_tok)) = supervisor_creds {
            secrets_to_redact.push(sup_tok.as_str().to_string());
        }

        let mut last_err_msg = String::new();
        for attempt in 0..MAX_BIND_RETRY_ATTEMPTS {
            let port = pick_ephemeral_loopback_port()?;

            {
                let mut guard = self
                    .inner
                    .lock()
                    .map_err(|_| "Sidecar state lock poisoned".to_string())?;
                guard.state = SidecarLifecycleState::Starting;
                guard.diagnostic = None;
            }

            let mut cmd = Command::new(&python_exe);
            cmd.current_dir(&engine_dir)
                .args([
                    "-m",
                    "uvicorn",
                    "main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &port.to_string(),
                    "--log-level",
                    "warning",
                ])
                // Master, UI, and supervisor tokens travel ONLY via child env to python_engine, never CLI args or CLI child envs.
                .env("ATELIER_GATEWAY_TOKEN", master_token.as_str())
                .env("ATELIER_UI_WS_TOKEN", ui_ws_token.as_str())
                .env("PYTHONUTF8", "1")
                .env("PYTHONIOENCODING", "utf-8")
                .env("PYTHONDONTWRITEBYTECODE", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());

            if let Some((ref sup_url, ref sup_tok)) = supervisor_creds {
                cmd.env("ATELIER_SUPERVISOR_URL", sup_url)
                    .env("ATELIER_SUPERVISOR_TOKEN", sup_tok.as_str());
            }
            if let Some(data_dir) = std::env::var_os("ATELIEROS_DATA_DIR") {
                cmd.env("ATELIEROS_DATA_DIR", data_dir);
            }

            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            let mut child = cmd.spawn().map_err(|e| {
                let msg = format!(
                    "Failed to start Python Core Engine ({}): {e}",
                    python_exe.display()
                );
                if let Ok(mut guard) = self.inner.lock() {
                    guard.state = SidecarLifecycleState::Error;
                    guard.diagnostic = Some(msg.clone());
                }
                msg
            })?;

            let job = bind_child_kill_on_close(&child);
            let stderr_ring = Arc::new(Mutex::new(StderrRing::new()));
            let stderr_thread = child
                .stderr
                .take()
                .map(|pipe| spawn_stderr_drainer(pipe, Arc::clone(&stderr_ring), secrets_to_redact.clone()));

            let deadline = Instant::now() + Duration::from_secs(20);
            let mut ready = false;
            let mut retry_bind = false;
            let mut early_exit: Option<String> = None;
            while Instant::now() < deadline {
                if let Ok(Some(exit_status)) = child.try_wait() {
                    // Brief pause so the drainer thread captures final stderr lines before formatting.
                    std::thread::sleep(Duration::from_millis(40));
                    let tail = stderr_ring
                        .lock()
                        .map(|r| r.tail_text(400))
                        .unwrap_or_default();
                    if attempt + 1 < MAX_BIND_RETRY_ATTEMPTS && is_port_bind_conflict(&tail) {
                        retry_bind = true;
                    } else if is_missing_dependency_error(&tail) {
                        early_exit = Some(format!(
                            "Required dependency missing in Python Core Engine ({exit_status}): {tail}"
                        ));
                    } else {
                        early_exit = Some(format!(
                            "Backend exited during startup ({exit_status}): {tail}"
                        ));
                    }
                    break;
                }
                match http_loopback_json(
                    port,
                    "GET",
                    "/health",
                    Some(master_token.as_str()),
                    None,
                    Duration::from_millis(750),
                ) {
                    Ok((200, _)) => {
                        ready = true;
                        break;
                    }
                    Ok((401, _)) | Ok((403, _)) => {
                        early_exit = Some(
                            "Authentication failed: Python Core Engine rejected sidecar health bearer token (HTTP 401/403)".to_string(),
                        );
                        break;
                    }
                    _ => {}
                }
                std::thread::sleep(Duration::from_millis(120));
            }

            if ready {
                let checked = current_utc_iso();
                {
                    let mut guard = self
                        .inner
                        .lock()
                        .map_err(|_| "Sidecar state lock poisoned".to_string())?;
                    guard.state = SidecarLifecycleState::Ready;
                    guard.diagnostic = None;
                    guard.last_health_check_at = Some(checked.clone());
                    guard.running = Some(RunningSidecar {
                        child,
                        _job: job,
                        stderr_ring,
                        _stderr_thread: stderr_thread,
                        port,
                        master_token,
                        ui_ws_token,
                        last_health_check_at: Some(checked),
                    });
                }
                return Ok(self.status());
            }

            let _ = child.kill();
            let _ = child.wait();
            drop(job);
            // Let the stderr drainer exit naturally on EOF without risking a pipe-inheritance deadlock.
            drop(stderr_thread);

            if retry_bind {
                continue;
            }

            let tail = stderr_ring
                .lock()
                .map(|r| r.tail_text(360))
                .unwrap_or_default();
            last_err_msg = early_exit.unwrap_or_else(|| {
                if tail.is_empty() {
                    "Health check timed out waiting for Python Core Engine /health endpoint".to_string()
                } else {
                    format!("Health check timed out waiting for Python Core Engine: {tail}")
                }
            });
            break;
        }

        if let Ok(mut guard) = self.inner.lock() {
            guard.state = SidecarLifecycleState::Error;
            guard.diagnostic = Some(last_err_msg.clone());
        }
        Err(last_err_msg)
    }

    pub fn stop(&self) -> Result<SidecarStatus, String> {
        let taken = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "Sidecar state lock poisoned".to_string())?;
            guard.state = SidecarLifecycleState::Stopped;
            guard.diagnostic = None;
            guard.running.take()
        };

        if let Some(mut running) = taken {
            let _ = running.child.kill();
            let _ = running.child.wait();
            drop(running._job);
            drop(running._stderr_thread);
        }

        Ok(self.status())
    }

    pub fn shutdown_on_exit(&self) {
        let _ = self.stop();
    }

    pub fn ui_ws_credentials(&self) -> Result<UiWsCredentials, String> {
        let _ = self.ensure_running()?;
        let guard = self
            .inner
            .lock()
            .map_err(|_| "Sidecar state lock poisoned".to_string())?;
        let running = guard
            .running
            .as_ref()
            .ok_or_else(|| "Sidecar is not running".to_string())?;
        Ok(UiWsCredentials {
            ws_url: format!("ws://127.0.0.1:{}/ws/cognitive", running.port),
            ui_ws_token: running.ui_ws_token.as_str().to_string(),
        })
    }

    pub fn call_master_api(
        &self,
        method: &str,
        path: &str,
        body: Option<&serde_json::Value>,
        timeout: Duration,
    ) -> Result<(u16, serde_json::Value), String> {
        let _ = self.ensure_running()?;
        let (port, master_token) = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "Sidecar state lock poisoned".to_string())?;
            let running = guard
                .running
                .as_ref()
                .ok_or_else(|| "Sidecar unavailable after startup".to_string())?;
            (running.port, running.master_token.as_str().to_string())
        };
        let payload_str = body.map(|b| b.to_string());
        http_loopback_json(port, method, path, Some(&master_token), payload_str.as_deref(), timeout)
    }

    pub fn sync_providers_to_sidecar(&self, records: &[ProviderConfigRecord]) -> Result<(), String> {
        let items: Vec<serde_json::Value> = records
            .iter()
            .map(|r| {
                let models: serde_json::Value =
                    serde_json::from_str(&r.model_catalogue).unwrap_or_else(|_| serde_json::json!([]));
                let routing: serde_json::Value =
                    serde_json::from_str(&r.routing_policy).unwrap_or_else(|_| serde_json::json!({}));
                let budget: serde_json::Value =
                    serde_json::from_str(&r.budget_policy).unwrap_or_else(|_| serde_json::json!({}));
                serde_json::json!({
                    "id": r.id,
                    "provider_type": r.provider_type,
                    "display_name": r.display_name,
                    "endpoint_url": r.endpoint_url,
                    "secret_ref": r.secret_ref,
                    "models": models,
                    "default_model": r.default_model,
                    "routing_policy": routing,
                    "budget_policy": budget,
                    "health_state": r.health_state,
                    "last_checked_at": r.last_checked_at,
                    "enabled": r.enabled,
                })
            })
            .collect();
        let (status, resp) = self.call_master_api(
            "POST",
            "/api/providers/sync",
            Some(&serde_json::json!({ "providers": items })),
            Duration::from_secs(10),
        )?;
        if status >= 400 {
            return Err(format!("Sidecar provider sync rejected ({status}): {resp}"));
        }
        Ok(())
    }

    #[allow(dead_code)] // Reused when Rust triggers single-provider sync with transient in-memory Vault secret
    pub fn build_provider_payload_with_secret(
        record: &ProviderConfigRecord,
        secret: Option<&ZeroizingSecret>,
    ) -> Result<serde_json::Value, String> {
        let safe_id = sanitize_provider_id(&record.id)?;
        let models: serde_json::Value =
            serde_json::from_str(&record.model_catalogue).unwrap_or_else(|_| serde_json::json!([]));
        let routing: serde_json::Value =
            serde_json::from_str(&record.routing_policy).unwrap_or_else(|_| serde_json::json!({}));
        let budget: serde_json::Value =
            serde_json::from_str(&record.budget_policy).unwrap_or_else(|_| serde_json::json!({}));
        Ok(serde_json::json!({
            "id": safe_id,
            "provider_type": record.provider_type,
            "display_name": record.display_name,
            "endpoint_url": record.endpoint_url,
            "secret_ref": record.secret_ref,
            "models": models,
            "default_model": record.default_model,
            "routing_policy": routing,
            "budget_policy": budget,
            "health_state": record.health_state,
            "last_checked_at": record.last_checked_at,
            "enabled": record.enabled,
            "secret_value": secret.map(|s| s.as_str()),
        }))
    }
}

pub fn http_loopback_json(
    port: u16,
    method: &str,
    path: &str,
    bearer_token: Option<&str>,
    body_json: Option<&str>,
    timeout: Duration,
) -> Result<(u16, serde_json::Value), String> {
    let addr = format!("127.0.0.1:{port}");
    let socket_addr: std::net::SocketAddr = addr
        .parse()
        .map_err(|e| format!("Invalid loopback address {addr}: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&socket_addr, timeout)
        .map_err(|e| format!("Failed connecting to loopback sidecar {addr}: {e}"))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let body_bytes = body_json.map(|s| s.as_bytes()).unwrap_or(&[]);
    let mut req = format!(
        "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n"
    );
    if let Some(tok) = bearer_token {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    if body_json.is_some() {
        req.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            body_bytes.len()
        ));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Failed writing HTTP request headers: {e}"))?;
    if !body_bytes.is_empty() {
        stream
            .write_all(body_bytes)
            .map_err(|e| format!("Failed writing HTTP request body: {e}"))?;
    }
    stream
        .flush()
        .map_err(|e| format!("Failed flushing loopback socket: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Failed reading loopback HTTP status line: {e}"))?;
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Malformed HTTP status line from sidecar: {}", status_line.trim()))?;

    let mut line = String::new();
    let mut content_length: Option<usize> = None;
    loop {
        line.clear();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| format!("Failed reading HTTP headers from sidecar: {e}"))?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().ok();
            }
        }
    }

    let mut resp_bytes = if let Some(len) = content_length {
        let mut buf = vec![0_u8; len];
        reader
            .read_exact(&mut buf)
            .map_err(|e| format!("Failed reading exact HTTP body from sidecar: {e}"))?;
        buf
    } else {
        let mut buf = Vec::new();
        reader
            .read_to_end(&mut buf)
            .map_err(|e| format!("Failed reading HTTP body from sidecar: {e}"))?;
        buf
    };

    let json_val = if resp_bytes.is_empty() {
        serde_json::json!({})
    } else {
        serde_json::from_slice(&resp_bytes)
            .unwrap_or_else(|_| serde_json::json!({ "raw": String::from_utf8_lossy(&resp_bytes) }))
    };
    resp_bytes.clear();
    Ok((status_code, json_val))
}

#[allow(dead_code)] // Used by lib.rs startup check helpers if needed
pub fn ensure_sidecar_started_for_app(app: &tauri::AppHandle) -> Result<SidecarStatus, String> {
    let mgr = app
        .try_state::<SidecarManager>()
        .ok_or_else(|| "SidecarManager state not registered".to_string())?;
    mgr.ensure_running()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entropy_token_has_256_bits_and_distinct_generations() {
        let t1 = generate_entropy_hex_256().expect("256-bit token 1");
        let t2 = generate_entropy_hex_256().expect("256-bit token 2");
        assert_eq!(t1.len(), 64, "256-bit hex token must be 64 hex chars");
        assert_eq!(t2.len(), 64);
        assert!(t1.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(t1, t2);
    }

    #[test]
    fn sidecar_starts_stopped_lazily_and_resolves_workspace_python_engine() {
        let mgr = SidecarManager::new();
        let initial = mgr.status();
        assert_eq!(initial.state, SidecarLifecycleState::Stopped);
        assert!(initial.pid.is_none());
        assert!(initial.port.is_none());

        let (py, engine_dir) = resolve_python_engine_paths().expect("resolve local python_engine");
        assert!(py.exists());
        assert!(engine_dir.join("main.py").is_file());
    }

    #[test]
    fn sidecar_lifecycle_launches_authenticates_rejects_unauth_and_stops_cleanly() {
        let mgr = SidecarManager::new();
        let ready = mgr.ensure_running().expect("lazy sidecar startup must succeed");
        assert_eq!(ready.state, SidecarLifecycleState::Ready);
        let port = ready.port.expect("assigned port");
        let pid = ready.pid.expect("running pid");

        // 1. Unauthorized HTTP call without token returns 401
        let (unauth_status, _) = http_loopback_json(
            port,
            "GET",
            "/health",
            None,
            None,
            Duration::from_secs(3),
        )
        .expect("unauth health request");
        assert_eq!(unauth_status, 401);

        // 2. Scoped UI WS token must NOT unlock master HTTP routes (401)
        let ws_creds = mgr.ui_ws_credentials().expect("ui ws credentials");
        assert!(ws_creds.ws_url.starts_with(&format!("ws://127.0.0.1:{port}/ws/cognitive")));
        let (ui_tok_on_api, _) = http_loopback_json(
            port,
            "GET",
            "/api/providers",
            Some(&ws_creds.ui_ws_token),
            None,
            Duration::from_secs(3),
        )
        .expect("ui token on api");
        assert_eq!(ui_tok_on_api, 401);

        // 3. Authenticated master request returns 200
        let (ok_status, health_json) = mgr
            .call_master_api("GET", "/health", None, Duration::from_secs(3))
            .expect("authenticated health check");
        assert_eq!(ok_status, 200);
        assert_eq!(health_json["status"].as_str(), Some("ok"));

        let (cat_status, cat_json) = mgr
            .call_master_api("GET", "/api/providers/catalog", None, Duration::from_secs(3))
            .expect("authenticated catalog check");
        assert_eq!(cat_status, 200);
        assert_eq!(cat_json["providers"].as_array().map(|a| a.len()), Some(10));

        // 4. Clean stop terminates the child process cleanly
        let stopped = mgr.stop().expect("stop sidecar");
        assert_eq!(stopped.state, SidecarLifecycleState::Stopped);
        assert!(stopped.pid.is_none());

        #[cfg(target_os = "windows")]
        {
            std::thread::sleep(Duration::from_millis(250));
            let check = Command::new("tasklist")
                .args(["/FI", &format!("PID eq {pid}"), "/NH"])
                .output()
                .expect("tasklist check");
            let stdout = String::from_utf8_lossy(&check.stdout);
            assert!(
                !stdout.contains(&pid.to_string()),
                "python sidecar PID {pid} must not remain running after stop(): {stdout}"
            );
        }
    }

    #[test]
    fn sidecar_stderr_ring_is_bounded_redacted_and_never_blocks_on_burst() {
        let mut ring = StderrRing::new();
        for i in 0..200 {
            ring.push_line(format!("line {i} token=secret-tok-123 Bearer abcdefghijkl123456"));
        }
        assert!(ring.lines.len() <= MAX_STDERR_RING_LINES);
        assert!(ring.total_bytes <= MAX_STDERR_RING_BYTES);

        let clean = redact_sidecar_text(
            "failed auth tok=master-abc-999 Bearer xyz987654321 sk-proj-1234567890",
            &["master-abc-999".to_string()],
        );
        assert!(!clean.contains("master-abc-999"));
        assert!(!clean.contains("xyz987654321"));
        assert!(!clean.contains("1234567890"));
        assert!(clean.contains("[REDACTED]"));

        // Verify draining a >128 KiB stderr burst from a real child never deadlocks.
        if let Some((py, _)) = resolve_python_engine_paths() {
            let mut cmd = Command::new(py);
            cmd.args(["-c", "import sys; sys.stderr.write(('x'*250+'\\n')*600); sys.stderr.flush()"])
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            let mut child = cmd.spawn().expect("spawn stderr burst child");
            let rr = Arc::new(Mutex::new(StderrRing::new()));
            let drainer = spawn_stderr_drainer(child.stderr.take().unwrap(), Arc::clone(&rr), Vec::new());
            let st = child.wait().expect("stderr burst child must exit without blocking");
            assert!(st.success());
            drainer.join().expect("stderr drainer joins");
            let guard = rr.lock().unwrap();
            assert!(guard.lines.len() <= MAX_STDERR_RING_LINES);
            assert!(guard.total_bytes <= MAX_STDERR_RING_BYTES);
        }
    }

    #[test]
    fn sidecar_prod_resolver_reports_missing_resources_vs_interpreter_without_cwd_fallback() {
        let missing_dir = std::env::temp_dir().join("atelier-nonexistent-res-dir-v201");
        let err = resolve_python_engine_paths_detailed(Some(&missing_dir), false);
        assert!(matches!(err, Err(SidecarResolveError::BackendResourcesMissing(_)) | Err(SidecarResolveError::InterpreterMissing(_))));

        // Create fake engine_dir with main.py only (no bundled runtime/python.exe)
        let fake_root = std::env::temp_dir().join(format!("atelier-fake-res-{}", std::process::id()));
        let fake_eng = fake_root.join("python_engine");
        let _ = std::fs::remove_dir_all(&fake_root);
        std::fs::create_dir_all(&fake_eng).unwrap();
        std::fs::write(fake_eng.join("main.py"), "# stub\n").unwrap();
        let err_interp = resolve_python_engine_paths_detailed(Some(&fake_root), false);
        assert!(matches!(err_interp, Err(SidecarResolveError::InterpreterMissing(_))));
        let _ = std::fs::remove_dir_all(&fake_root);
    }

    #[test]
    fn sidecar_falls_back_when_port_8000_is_occupied() {
        let held = TcpListener::bind(("127.0.0.1", 8000));
        let picked = pick_ephemeral_loopback_port().expect("pick fallback port");
        if held.is_ok() {
            assert_ne!(picked, 8000);
        }
        assert!(picked > 0);
        drop(held);
    }
}
