use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::migrations::{current_utc_iso, sanitize_provider_id, ProviderConfigRecord};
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
mod job_object {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(
            h_job: *mut c_void,
            info_class: i32,
            info: *const c_void,
            info_len: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        fn TerminateJobObject(h_job: *mut c_void, exit_code: u32) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    pub struct JobHandle(*mut c_void);

    // SAFETY: Windows kernel HANDLEs can be sent and closed cleanly across threads under Mutex control.
    unsafe impl Send for JobHandle {}

    impl Drop for JobHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    TerminateJobObject(self.0, 1);
                    CloseHandle(self.0);
                }
                self.0 = std::ptr::null_mut();
            }
        }
    }

    pub fn bind_child_kill_on_close(child: &Child) -> Option<JobHandle> {
        let handle = unsafe { CreateJobObjectW(std::ptr::null_mut(), std::ptr::null()) };
        if handle.is_null() {
            return None;
        }
        let mut info = JobObjectExtendedLimitInformation::default();
        info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = unsafe {
            SetInformationJobObject(
                handle,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                &info as *const _ as *const c_void,
                std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            )
        };
        if ok == 0 {
            unsafe { CloseHandle(handle) };
            return None;
        }
        let assigned = unsafe { AssignProcessToJobObject(handle, child.as_raw_handle()) };
        if assigned == 0 {
            unsafe { CloseHandle(handle) };
            return None;
        }
        Some(JobHandle(handle))
    }
}

#[cfg(not(target_os = "windows"))]
mod job_object {
    use std::process::Child;
    pub struct JobHandle;
    pub fn bind_child_kill_on_close(_child: &Child) -> Option<JobHandle> {
        None
    }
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

pub fn resolve_python_engine_paths() -> Option<(PathBuf, PathBuf)> {
    let mut engine_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_dir) = std::env::var("ATELIER_ENGINE_DIR") {
        let p = PathBuf::from(env_dir);
        if p.join("main.py").is_file() {
            engine_candidates.push(p);
        }
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            engine_candidates.push(exe_dir.join("python_engine"));
            engine_candidates.push(exe_dir.join("resources").join("python_engine"));
        }
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for ancestor in manifest_dir.ancestors().take(5) {
        engine_candidates.push(ancestor.join("python_engine"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        for ancestor in cwd.ancestors().take(5) {
            engine_candidates.push(ancestor.join("python_engine"));
        }
    }

    let engine_dir = engine_candidates
        .into_iter()
        .find(|dir| dir.join("main.py").is_file())?;

    let mut python_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_py) = std::env::var("ATELIER_PYTHON_BIN") {
        python_candidates.push(PathBuf::from(env_py));
    }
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
        .or_else(|| resolve_executable_on_path(if cfg!(target_os = "windows") { "python.exe" } else { "python3" }))?;

    Some((python_exe, engine_dir))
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
    _job: Option<job_object::JobHandle>,
    port: u16,
    master_token: ZeroizingSecret,
    ui_ws_token: ZeroizingSecret,
    last_health_check_at: Option<String>,
}

pub struct SidecarManager {
    inner: Mutex<SidecarInner>,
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
                guard.state = SidecarLifecycleState::Error;
                guard.diagnostic = Some(format!(
                    "Python Core Engine exited unexpectedly with status {exit_status}"
                ));
                guard.running = None;
            }
        }
    }

    pub fn ensure_running(&self) -> Result<SidecarStatus, String> {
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
            if http_loopback_json(port, "GET", "/health", Some(&token), None, Duration::from_secs(2)).is_ok() {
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

        let (python_exe, engine_dir) = resolve_python_engine_paths().ok_or_else(|| {
            let msg = "Python Core Engine runtime not found (python_engine/main.py or interpreter missing)";
            if let Ok(mut guard) = self.inner.lock() {
                guard.state = SidecarLifecycleState::Error;
                guard.diagnostic = Some(msg.to_string());
            }
            msg.to_string()
        })?;

        let port = pick_ephemeral_loopback_port()?;
        let master_token = ZeroizingSecret::new(generate_entropy_hex_256()?);
        let ui_ws_token = ZeroizingSecret::new(generate_entropy_hex_256()?);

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
            // Master supervisor token and scoped UI token travel ONLY via child env, never CLI args.
            .env("ATELIER_GATEWAY_TOKEN", master_token.as_str())
            .env("ATELIER_UI_WS_TOKEN", ui_ws_token.as_str())
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = format!("Failed starting Python Core Engine ({}): {e}", python_exe.display());
            if let Ok(mut guard) = self.inner.lock() {
                guard.state = SidecarLifecycleState::Error;
                guard.diagnostic = Some(msg.clone());
            }
            msg
        })?;

        let job = job_object::bind_child_kill_on_close(&child);

        let deadline = Instant::now() + Duration::from_secs(18);
        let mut ready = false;
        let mut early_exit: Option<String> = None;
        while Instant::now() < deadline {
            if let Ok(Some(exit_status)) = child.try_wait() {
                let mut stderr_tail = String::new();
                if let Some(mut err_pipe) = child.stderr.take() {
                    let _ = err_pipe.read_to_string(&mut stderr_tail);
                }
                let trimmed_err: String = stderr_tail.trim().chars().take(400).collect();
                early_exit = Some(format!(
                    "Python Core Engine exited before becoming ready ({exit_status}): {trimmed_err}"
                ));
                break;
            }
            if http_loopback_json(
                port,
                "GET",
                "/health",
                Some(master_token.as_str()),
                None,
                Duration::from_millis(750),
            )
            .is_ok()
            {
                ready = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(120));
        }

        if !ready {
            let _ = child.kill();
            let _ = child.wait();
            drop(job);
            let msg = early_exit
                .unwrap_or_else(|| "Timed out waiting for Python Core Engine health endpoint".to_string());
            if let Ok(mut guard) = self.inner.lock() {
                guard.state = SidecarLifecycleState::Error;
                guard.diagnostic = Some(msg.clone());
            }
            return Err(msg);
        }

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
                port,
                master_token,
                ui_ws_token,
                last_health_check_at: Some(checked),
            });
        }

        Ok(self.status())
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
}
