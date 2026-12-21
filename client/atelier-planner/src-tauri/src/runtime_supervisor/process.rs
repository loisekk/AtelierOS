use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Condvar, Mutex};

use serde::{Deserialize, Serialize};

use crate::migrations::current_utc_iso;

pub const MAX_OUTPUT_RING_BYTES: usize = 2 * 1024 * 1024; // 2 MiB live cap per session
const MAX_OUTPUT_RING_CHUNKS: usize = 8192;
pub(crate) const MAX_SINGLE_STDIN_WRITE_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TransportMode {
    StdioStructured,
    Conpty,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum IsolationClass {
    HostSupervised,
    CliSandbox,
    ContainerSandbox,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProcessLifecycleState {
    Starting,
    Running,
    Stopping,
    Exited,
    Terminated,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputChunk {
    pub seq: u64,
    pub stream: String, // "stdout" | "stderr" | "pty"
    pub data: String,
    pub is_base64: bool,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEventsPage {
    pub session_id: String,
    pub state: ProcessLifecycleState,
    pub exit_code: Option<i32>,
    pub dropped_bytes: u64,
    pub next_seq: u64,
    pub chunks: Vec<OutputChunk>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupervisedSessionInfo {
    pub session_id: String,
    pub adapter_id: String,
    pub pid: u32,
    pub executable_path: String,
    pub workspace_root: String,
    pub transport_mode: TransportMode,
    pub isolation_class: IsolationClass,
    pub state: ProcessLifecycleState,
    pub exit_code: Option<i32>,
    pub started_at: String,
    pub ended_at: Option<String>,
}

/// Validates adapter arguments against strict per-CLI allowlists and verifies claimed isolation class.
#[cfg_attr(not(test), allow(dead_code))]
pub fn validate_adapter_launch(
    adapter_id: &str,
    args: &[String],
    requested_isolation: IsolationClass,
) -> Result<IsolationClass, String> {
    validate_adapter_launch_for_transport(
        adapter_id,
        args,
        requested_isolation,
        TransportMode::StdioStructured,
    )
}

pub fn validate_adapter_launch_for_transport(
    adapter_id: &str,
    args: &[String],
    requested_isolation: IsolationClass,
    transport_mode: TransportMode,
) -> Result<IsolationClass, String> {
    if matches!(requested_isolation, IsolationClass::ContainerSandbox) {
        return Err("ContainerSandbox is not configured in host supervisor".to_string());
    }

    for arg in args {
        if arg.contains('\0') {
            return Err("Argument contains forbidden NUL byte".to_string());
        }
        let lower = arg.trim().to_ascii_lowercase();
        if lower == "--dangerously-skip-permissions"
            || lower == "--yolo"
            || lower == "--allow-all"
            || (adapter_id == "opencode" && lower == "--auto")
        {
            return Err(format!(
                "Security policy rejects forbidden permission-bypass flag '{arg}'"
            ));
        }
    }

    let first = args.first().map(|s| s.as_str()).unwrap_or("");
    match adapter_id {
        "opencode" => {
            let valid_sub = matches!(
                first,
                "acp" | "run" | "models" | "providers" | "--pure" | "--version" | "--help" | "-v" | "-h"
            ) || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_sub {
                return Err(format!(
                    "Unsupported OpenCode subcommand '{first}'; allowed: acp, run, models, providers, --pure, --version, --help"
                ));
            }
            if args.iter().any(|a| a == "--cors" || a == "--mdns") {
                return Err("OpenCode flags --cors and --mdns are forbidden by supervisor policy".to_string());
            }
        }
        "codex" => {
            let valid_sub = matches!(
                first,
                "app-server" | "exec" | "--version" | "--help" | "-V" | "-h"
            ) || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_sub {
                return Err(format!(
                    "Unsupported Codex CLI mode '{first}'; allowed: app-server, exec, --version, --help"
                ));
            }
        }
        "claude_code" => {
            let valid_sub = matches!(
                first,
                "-p" | "--print" | "auth" | "--version" | "--help" | "-v" | "-h"
            ) || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_sub {
                return Err(format!(
                    "Unsupported Claude Code CLI mode '{first}'; allowed: -p, --print, auth, --version, --help"
                ));
            }
        }
        "gemini_cli" => {
            let valid = args.iter().any(|a| {
                matches!(
                    a.as_str(),
                    "--acp" | "--experimental-acp" | "--version" | "--help" | "-h"
                )
            }) || (matches!(transport_mode, TransportMode::Conpty)
                && (args.is_empty() || args == ["--sandbox"]));
            if !valid {
                return Err(
                    "Gemini CLI launch must include --acp, --experimental-acp, --version, or --help"
                        .to_string(),
                );
            }
        }
        "qwen_code" => {
            let valid_qwen = matches!(
                first,
                "-p" | "--prompt" | "--version" | "--help" | "-v" | "-h" | "--sandbox"
            ) || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_qwen {
                return Err(format!(
                    "Unsupported Qwen Code CLI mode '{first}'; allowed: -p, --prompt, --version, --help, --sandbox"
                ));
            }
        }
        "aider" => {
            let valid_aider = matches!(
                first,
                "--list-models" | "--version" | "--help" | "-h"
            ) || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_aider {
                return Err(format!(
                    "Unsupported Aider CLI mode '{first}'; allowed: --list-models, --version, --help"
                ));
            }
        }
        "agy" => {
            let valid_agy = matches!(first, "acp" | "models" | "-p" | "--version" | "--help" | "-h" | "--sandbox")
                || (first.is_empty() && matches!(requested_isolation, IsolationClass::HostSupervised));
            if !valid_agy {
                return Err(format!(
                    "Unsupported Antigravity CLI mode '{first}'; allowed: acp, models, -p, --version, --help"
                ));
            }
        }
        "shell" => {
            if !matches!(transport_mode, TransportMode::Conpty) {
                return Err("Interactive shell adapter requires ConPTY transport".to_string());
            }
            if !matches!(requested_isolation, IsolationClass::HostSupervised) {
                return Err("Interactive shell only supports host_supervised isolation".to_string());
            }
            // Permit only interactive shell prompt startup flags so automated callers cannot inject commands.
            for arg in args {
                let lower = arg.trim().to_ascii_lowercase();
                if !matches!(lower.as_str(), "-nologo" | "-noexit" | "/k") {
                    return Err(format!(
                        "Security policy rejects non-interactive shell argument '{arg}'"
                    ));
                }
            }
        }
        #[cfg(test)]
        "test_python" => {}
        "mcp_stdio" => {
            if !matches!(transport_mode, TransportMode::StdioStructured) {
                return Err(
                    "Local MCP stdio servers require stdio_structured transport mode".to_string(),
                );
            }
            if !matches!(requested_isolation, IsolationClass::HostSupervised) {
                return Err(
                    "Local MCP stdio servers require host_supervised isolation".to_string(),
                );
            }
        }
        _ => {
            return Err(format!("Unsupported runtime adapter '{adapter_id}'"));
        }
    }

    if matches!(requested_isolation, IsolationClass::CliSandbox) {
        let sandbox_verified = match adapter_id {
            "agy" | "gemini_cli" | "qwen_code" => args.iter().any(|a| a == "--sandbox" || a == "-s"),
            _ => false,
        };
        if !sandbox_verified {
            return Err(format!(
                "Isolation class cli_sandbox rejected for '{adapter_id}': required --sandbox flag is absent or unsupported"
            ));
        }
    }

    Ok(requested_isolation)
}

/// Quotes one command-line token according to Win32 `CommandLineToArgvW` rules.
pub fn win32_quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '"')) {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            backslashes = 0;
            out.push('"');
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

#[cfg(target_os = "windows")]
pub fn build_win32_command_line(exe: &Path, args: &[String]) -> Result<Vec<u16>, String> {
    use std::os::windows::ffi::OsStrExt;
    let exe_str = exe.to_string_lossy();
    if exe_str.contains('\0') {
        return Err("Executable path contains NUL byte".to_string());
    }
    let mut parts = Vec::with_capacity(1 + args.len());
    parts.push(win32_quote_arg(&exe_str));
    for arg in args {
        if arg.contains('\0') {
            return Err("Argument contains NUL byte".to_string());
        }
        parts.push(win32_quote_arg(arg));
    }
    let joined = parts.join(" ");
    let mut wide: Vec<u16> = std::ffi::OsStr::new(&joined).encode_wide().collect();
    wide.push(0);
    Ok(wide)
}

pub struct OutputRing {
    state: Mutex<OutputRingInner>,
    notify: Condvar,
}

struct OutputRingInner {
    chunks: VecDeque<OutputChunk>,
    current_bytes: usize,
    next_seq: u64,
    dropped_bytes: u64,
    eof_count: u8,
    expected_eofs: u8,
}

impl OutputRing {
    pub fn new(expected_eofs: u8) -> Self {
        Self {
            state: Mutex::new(OutputRingInner {
                chunks: VecDeque::new(),
                current_bytes: 0,
                next_seq: 1,
                dropped_bytes: 0,
                eof_count: 0,
                expected_eofs,
            }),
            notify: Condvar::new(),
        }
    }

    pub fn push_chunk(&self, stream: &str, data: String, is_base64: bool) {
        let byte_len = data.len();
        let Ok(mut inner) = self.state.lock() else {
            return;
        };
        let seq = inner.next_seq;
        inner.next_seq += 1;
        inner.current_bytes = inner.current_bytes.saturating_add(byte_len);
        inner.chunks.push_back(OutputChunk {
            seq,
            stream: stream.to_string(),
            data,
            is_base64,
            occurred_at: current_utc_iso(),
        });

        while (inner.current_bytes > MAX_OUTPUT_RING_BYTES || inner.chunks.len() > MAX_OUTPUT_RING_CHUNKS)
            && !inner.chunks.is_empty()
        {
            if let Some(evicted) = inner.chunks.pop_front() {
                inner.current_bytes = inner.current_bytes.saturating_sub(evicted.data.len());
                inner.dropped_bytes = inner.dropped_bytes.saturating_add(evicted.data.len() as u64);
            }
        }
        self.notify.notify_all();
    }

    pub fn add_dropped_bytes(&self, count: u64) {
        if count == 0 {
            return;
        }
        if let Ok(mut inner) = self.state.lock() {
            inner.dropped_bytes = inner.dropped_bytes.saturating_add(count);
        }
    }

    pub fn mark_stream_eof(&self) {
        if let Ok(mut inner) = self.state.lock() {
            inner.eof_count = inner.eof_count.saturating_add(1);
            self.notify.notify_all();
        }
    }

    pub fn wait_or_read_after(&self, after_seq: u64, wait_ms: u64) -> (Vec<OutputChunk>, u64, u64) {
        let Ok(mut inner) = self.state.lock() else {
            return (vec![], after_seq + 1, 0);
        };
        let has_ready = inner.chunks.back().map(|c| c.seq > after_seq).unwrap_or(false);
        if !has_ready && wait_ms > 0 && inner.eof_count < inner.expected_eofs {
            let timeout = std::time::Duration::from_millis(wait_ms.min(2000));
            if let Ok((guard, _)) = self.notify.wait_timeout(inner, timeout) {
                inner = guard;
            } else {
                return (vec![], after_seq + 1, 0);
            }
        }
        let items: Vec<OutputChunk> = inner
            .chunks
            .iter()
            .filter(|c| c.seq > after_seq)
            .cloned()
            .collect();
        (items, inner.next_seq, inner.dropped_bytes)
    }
}

#[cfg(target_os = "windows")]
mod win_proc {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::fs::File;
    use std::io::{Read, Write};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{FromRawHandle, RawHandle};
    use std::path::Path;
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    use super::{
        build_win32_command_line, IsolationClass, OutputRing, ProcessEventsPage,
        ProcessLifecycleState, SupervisedSessionInfo, TransportMode, MAX_SINGLE_STDIN_WRITE_BYTES,
    };
    use crate::migrations::current_utc_iso;
    use crate::runtime_supervisor::environment::{build_minimal_child_env, encode_windows_env_block};
    use crate::runtime_supervisor::job::JobHandle;

    use crate::runtime_supervisor::redactor::{StreamRedactor, TranscriptWriter};

    pub(crate) const STARTF_USESTDHANDLES: u32 = 0x0000_0100;
    const HANDLE_FLAG_INHERIT: u32 = 0x0000_0001;
    const CREATE_SUSPENDED: u32 = 0x0000_0004;
    const CREATE_UNICODE_ENVIRONMENT: u32 = 0x0000_0400;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const INFINITE: u32 = 0xFFFF_FFFF;
    const STILL_ACTIVE: u32 = 259;

    #[repr(C)]
    pub(crate) struct SecurityAttributes {
        pub(crate) n_length: u32,
        pub(crate) lp_security_descriptor: *mut c_void,
        pub(crate) b_inherit_handle: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    pub(crate) struct StartupInfoW {
        pub cb: u32,
        pub lp_reserved: *mut u16,
        pub lp_desktop: *mut u16,
        pub lp_title: *mut u16,
        pub dw_x: u32,
        pub dw_y: u32,
        pub dw_x_size: u32,
        pub dw_y_size: u32,
        pub dw_x_count_chars: u32,
        pub dw_y_count_chars: u32,
        pub dw_fill_attribute: u32,
        pub dw_flags: u32,
        pub w_show_window: u16,
        pub cb_reserved2: u16,
        pub lp_reserved2: *mut u8,
        pub h_std_input: *mut c_void,
        pub h_std_output: *mut c_void,
        pub h_std_error: *mut c_void,
    }

    #[repr(C)]
    #[derive(Default)]
    pub(crate) struct ProcessInformation {
        pub(crate) h_process: *mut c_void,
        pub(crate) h_thread: *mut c_void,
        pub(crate) dw_process_id: u32,
        pub(crate) dw_thread_id: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub(crate) fn CreatePipe(
            h_read_pipe: *mut *mut c_void,
            h_write_pipe: *mut *mut c_void,
            lp_pipe_attributes: *const SecurityAttributes,
            n_size: u32,
        ) -> i32;
        fn SetHandleInformation(h_object: *mut c_void, dw_mask: u32, dw_flags: u32) -> i32;
        pub(crate) fn CreateProcessW(
            lp_application_name: *const u16,
            lp_command_line: *mut u16,
            lp_process_attributes: *mut c_void,
            lp_thread_attributes: *mut c_void,
            b_inherit_handles: i32,
            dw_creation_flags: u32,
            lp_environment: *const c_void,
            lp_current_directory: *const u16,
            lp_startup_info: *const c_void,
            lp_process_information: *mut ProcessInformation,
        ) -> i32;
        pub(crate) fn ResumeThread(h_thread: *mut c_void) -> u32;
        pub(crate) fn TerminateProcess(h_process: *mut c_void, u_exit_code: u32) -> i32;
        fn WaitForSingleObject(h_handle: *mut c_void, dw_milliseconds: u32) -> u32;
        fn GetExitCodeProcess(h_process: *mut c_void, lp_exit_code: *mut u32) -> i32;
        pub(crate) fn CloseHandle(h_object: *mut c_void) -> i32;
        pub(crate) fn GetLastError() -> u32;
    }

    pub(crate) struct ProcessHandleBox(pub(crate) *mut c_void);

    // SAFETY: Win32 process HANDLEs are safe to move across threads and closed cleanly once in Drop.
    unsafe impl Send for ProcessHandleBox {}

    impl Drop for ProcessHandleBox {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CloseHandle(self.0) };
                self.0 = std::ptr::null_mut();
            }
        }
    }

    fn create_inheritable_pipe(parent_is_write: bool) -> Result<(*mut c_void, *mut c_void), String> {
        let mut read_end: *mut c_void = std::ptr::null_mut();
        let mut write_end: *mut c_void = std::ptr::null_mut();
        let sa = SecurityAttributes {
            n_length: std::mem::size_of::<SecurityAttributes>() as u32,
            lp_security_descriptor: std::ptr::null_mut(),
            b_inherit_handle: 1,
        };
        let ok = unsafe { CreatePipe(&mut read_end, &mut write_end, &sa, 0) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            return Err(format!("CreatePipe failed (Win32 error {err})"));
        }
        let parent_handle = if parent_is_write { write_end } else { read_end };
        let flag_ok = unsafe { SetHandleInformation(parent_handle, HANDLE_FLAG_INHERIT, 0) };
        if flag_ok == 0 {
            let err = unsafe { GetLastError() };
            unsafe {
                CloseHandle(read_end);
                CloseHandle(write_end);
            }
            return Err(format!("SetHandleInformation failed (Win32 error {err})"));
        }
        Ok((read_end, write_end))
    }

    pub(crate) struct RuntimeStatusInner {
        pub(crate) job: Option<JobHandle>,
        pub(crate) state: ProcessLifecycleState,
        pub(crate) exit_code: Option<i32>,
        pub(crate) ended_at: Option<String>,
        pub(crate) stop_requested: bool,
    }

    pub struct SupervisedProcess {
        session_id: String,
        adapter_id: String,
        pid: u32,
        executable_path: String,
        workspace_root: String,
        transport_mode: TransportMode,
        isolation_class: IsolationClass,
        started_at: String,
        stdin_writer: Mutex<Option<File>>,
        status: Arc<Mutex<RuntimeStatusInner>>,
        output: Arc<OutputRing>,
        threads: Mutex<Vec<JoinHandle<()>>>,
    }

    impl Drop for SupervisedProcess {
        fn drop(&mut self) {
            let _ = self.terminate(150);
            let handles = {
                let Ok(mut guard) = self.threads.lock() else {
                    return;
                };
                std::mem::take(&mut *guard)
            };
            for handle in handles {
                let _ = handle.join();
            }
        }
    }

    impl SupervisedProcess {
        #[allow(clippy::too_many_arguments)]
        pub fn spawn_stdio_suspended(
            session_id: String,
            adapter_id: String,
            executable_canon: &Path,
            args: &[String],
            workspace_canon: &Path,
            isolation_class: IsolationClass,
            extra_env: Option<&HashMap<String, String>>,
            job_memory_limit_bytes: Option<usize>,
            known_secrets: Vec<String>,
            transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            let env_pairs = build_minimal_child_env(extra_env)?;
            Self::spawn_stdio_suspended_with_env_pairs(
                session_id,
                adapter_id,
                executable_canon,
                args,
                workspace_canon,
                isolation_class,
                env_pairs,
                job_memory_limit_bytes,
                known_secrets,
                transcript_path,
            )
        }

        #[allow(clippy::too_many_arguments)]
        pub fn spawn_stdio_suspended_with_env_pairs(
            session_id: String,
            adapter_id: String,
            executable_canon: &Path,
            args: &[String],
            workspace_canon: &Path,
            isolation_class: IsolationClass,
            env_pairs: Vec<(String, String)>,
            job_memory_limit_bytes: Option<usize>,
            known_secrets: Vec<String>,
            transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            let env_block = encode_windows_env_block(&env_pairs);

            let mut exe_wide: Vec<u16> = std::ffi::OsStr::new(executable_canon.as_os_str())
                .encode_wide()
                .collect();
            exe_wide.push(0);

            let mut cwd_wide: Vec<u16> = std::ffi::OsStr::new(workspace_canon.as_os_str())
                .encode_wide()
                .collect();
            cwd_wide.push(0);

            let mut cmdline_wide = build_win32_command_line(executable_canon, args)?;

            let (stdin_read, stdin_write) = create_inheritable_pipe(true)?;
            let (stdout_read, stdout_write) = match create_inheritable_pipe(false) {
                Ok(p) => p,
                Err(e) => {
                    unsafe {
                        CloseHandle(stdin_read);
                        CloseHandle(stdin_write);
                    }
                    return Err(e);
                }
            };
            let (stderr_read, stderr_write) = match create_inheritable_pipe(false) {
                Ok(p) => p,
                Err(e) => {
                    unsafe {
                        CloseHandle(stdin_read);
                        CloseHandle(stdin_write);
                        CloseHandle(stdout_read);
                        CloseHandle(stdout_write);
                    }
                    return Err(e);
                }
            };

            let si = StartupInfoW {
                cb: std::mem::size_of::<StartupInfoW>() as u32,
                dw_flags: STARTF_USESTDHANDLES,
                h_std_input: stdin_read,
                h_std_output: stdout_write,
                h_std_error: stderr_write,
                ..Default::default()
            };

            let mut pi = ProcessInformation::default();
            let create_flags = CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW;
            let created = unsafe {
                CreateProcessW(
                    exe_wide.as_ptr(),
                    cmdline_wide.as_mut_ptr(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    1,
                    create_flags,
                    env_block.as_ptr() as *const c_void,
                    cwd_wide.as_ptr(),
                    &si as *const _ as *const c_void,
                    &mut pi,
                )
            };

            // Parent immediately closes child-side pipe ends regardless of CreateProcessW outcome.
            unsafe {
                CloseHandle(stdin_read);
                CloseHandle(stdout_write);
                CloseHandle(stderr_write);
            }

            if created == 0 {
                let err = unsafe { GetLastError() };
                unsafe {
                    CloseHandle(stdin_write);
                    CloseHandle(stdout_read);
                    CloseHandle(stderr_read);
                }
                return Err(format!(
                    "CreateProcessW failed for '{}' (Win32 error {err})",
                    executable_canon.display()
                ));
            }

            // CRITICAL INVARIANT: Create and assign Job Object while main thread is STILL SUSPENDED.
            let job = match JobHandle::create_kill_on_close(job_memory_limit_bytes) {
                Ok(j) => j,
                Err(e) => {
                    unsafe {
                        TerminateProcess(pi.h_process, 1);
                        CloseHandle(pi.h_thread);
                        CloseHandle(pi.h_process);
                        CloseHandle(stdin_write);
                        CloseHandle(stdout_read);
                        CloseHandle(stderr_read);
                    }
                    return Err(e);
                }
            };

            if let Err(e) = job.assign_process_raw(pi.h_process) {
                unsafe {
                    TerminateProcess(pi.h_process, 1);
                    CloseHandle(pi.h_thread);
                    CloseHandle(pi.h_process);
                    CloseHandle(stdin_write);
                    CloseHandle(stdout_read);
                    CloseHandle(stderr_read);
                }
                drop(job);
                return Err(format!(
                    "Atomic Job Object assignment failed prior to ResumeThread: {e}"
                ));
            }

            let resumed = unsafe { ResumeThread(pi.h_thread) };
            unsafe { CloseHandle(pi.h_thread) };
            if resumed == u32::MAX {
                let err = unsafe { GetLastError() };
                let _ = job.terminate(1);
                unsafe {
                    CloseHandle(pi.h_process);
                    CloseHandle(stdin_write);
                    CloseHandle(stdout_read);
                    CloseHandle(stderr_read);
                }
                drop(job);
                return Err(format!("ResumeThread failed (Win32 error {err})"));
            }

            let stdin_file = unsafe { File::from_raw_handle(stdin_write as RawHandle) };
            let stdout_file = unsafe { File::from_raw_handle(stdout_read as RawHandle) };
            let stderr_file = unsafe { File::from_raw_handle(stderr_read as RawHandle) };
            let process_handle_box = ProcessHandleBox(pi.h_process);

            let started_at = current_utc_iso();
            let output = Arc::new(OutputRing::new(2));
            let transcript = match transcript_path {
                Some(p) => Some(Arc::new(Mutex::new(TranscriptWriter::open(p)?))),
                None => None,
            };
            let status = Arc::new(Mutex::new(RuntimeStatusInner {
                job: Some(job),
                state: ProcessLifecycleState::Running,
                exit_code: None,
                ended_at: None,
                stop_requested: false,
            }));

            let stdout_redactor = StreamRedactor::new(known_secrets.clone());
            let stderr_redactor = StreamRedactor::new(known_secrets);
            let stdout_thread = Self::spawn_pipe_reader(
                "stdout",
                stdout_file,
                Arc::clone(&output),
                stdout_redactor,
                transcript.clone(),
            );
            let stderr_thread = Self::spawn_pipe_reader(
                "stderr",
                stderr_file,
                Arc::clone(&output),
                stderr_redactor,
                transcript,
            );
            let wait_thread = spawn_exit_waiter(process_handle_box, Arc::clone(&status), None);

            Ok(Self {
                session_id,
                adapter_id,
                pid: pi.dw_process_id,
                executable_path: executable_canon.to_string_lossy().to_string(),
                workspace_root: workspace_canon.to_string_lossy().to_string(),
                transport_mode: TransportMode::StdioStructured,
                isolation_class,
                started_at,
                stdin_writer: Mutex::new(Some(stdin_file)),
                status,
                output,
                threads: Mutex::new(vec![stdout_thread, stderr_thread, wait_thread]),
            })
        }

        fn spawn_pipe_reader(
            stream_name: &'static str,
            mut file: File,
            ring: Arc<OutputRing>,
            mut redactor: StreamRedactor,
            transcript: Option<Arc<Mutex<TranscriptWriter>>>,
        ) -> JoinHandle<()> {
            std::thread::spawn(move || {
                let mut buf = [0_u8; 8192];
                let mut carry: Vec<u8> = Vec::new();
                let emit = |text: String| {
                    if text.is_empty() {
                        return;
                    }
                    if let Some(ref tw_lock) = transcript {
                        if let Ok(mut tw) = tw_lock.lock() {
                            let _ = tw.write_redacted(&text);
                        }
                    }
                    ring.push_chunk(stream_name, text, false);
                };
                loop {
                    match file.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            carry.extend_from_slice(&buf[..n]);
                            // Split valid UTF-8 prefix cleanly so multi-byte sequences aren't corrupted across pipe reads.
                            let valid_up_to = match std::str::from_utf8(&carry) {
                                Ok(_) => carry.len(),
                                Err(err) => err.valid_up_to(),
                            };
                            if valid_up_to > 0 {
                                let text = String::from_utf8_lossy(&carry[..valid_up_to]).to_string();
                                carry.drain(..valid_up_to);
                                let clean = redactor.push_chunk(&text);
                                emit(clean);
                            } else if carry.len() > 16 {
                                let text = String::from_utf8_lossy(&carry).to_string();
                                carry.clear();
                                let clean = redactor.push_chunk(&text);
                                emit(clean);
                            }
                        }
                        Err(_) => break,
                    }
                }
                if !carry.is_empty() {
                    let clean = redactor.push_chunk(&String::from_utf8_lossy(&carry));
                    emit(clean);
                }
                let rem = redactor.finish();
                emit(rem);
                ring.mark_stream_eof();
            })
        }

        pub fn info(&self) -> SupervisedSessionInfo {
            let (state, exit_code, ended_at) = self
                .status
                .lock()
                .map(|g| (g.state, g.exit_code, g.ended_at.clone()))
                .unwrap_or((ProcessLifecycleState::Failed, None, None));
            SupervisedSessionInfo {
                session_id: self.session_id.clone(),
                adapter_id: self.adapter_id.clone(),
                pid: self.pid,
                executable_path: self.executable_path.clone(),
                workspace_root: self.workspace_root.clone(),
                transport_mode: self.transport_mode,
                isolation_class: self.isolation_class,
                state,
                exit_code,
                started_at: self.started_at.clone(),
                ended_at,
            }
        }

        pub fn write_stdin(&self, bytes: &[u8]) -> Result<(), String> {
            if bytes.len() > MAX_SINGLE_STDIN_WRITE_BYTES {
                return Err(format!(
                    "Stdin payload exceeds single-write limit ({MAX_SINGLE_STDIN_WRITE_BYTES} bytes)"
                ));
            }
            let mut guard = self
                .stdin_writer
                .lock()
                .map_err(|_| "Stdin mutex poisoned".to_string())?;
            let Some(ref mut writer) = *guard else {
                return Err("Process stdin channel is closed".to_string());
            };
            writer
                .write_all(bytes)
                .map_err(|e| format!("Failed writing process stdin: {e}"))?;
            writer
                .flush()
                .map_err(|e| format!("Failed flushing process stdin: {e}"))?;
            Ok(())
        }

        pub fn close_stdin(&self) {
            if let Ok(mut guard) = self.stdin_writer.lock() {
                drop(guard.take());
            }
        }

        pub fn interrupt(&self) -> Result<(), String> {
            // For stdio structured transports, close stdin cleanly to signal EOF to JSON-RPC loops.
            self.close_stdin();
            Ok(())
        }

        pub fn terminate(&self, grace_ms: u64) -> Result<SupervisedSessionInfo, String> {
            self.close_stdin();
            {
                let Ok(mut guard) = self.status.lock() else {
                    return Err("Process status lock poisoned".to_string());
                };
                if matches!(
                    guard.state,
                    ProcessLifecycleState::Exited
                        | ProcessLifecycleState::Terminated
                        | ProcessLifecycleState::Failed
                ) {
                    drop(guard);
                    return Ok(self.info());
                }
                guard.stop_requested = true;
                guard.state = ProcessLifecycleState::Stopping;
            }

            let deadline = Instant::now() + Duration::from_millis(grace_ms.min(5000));
            while Instant::now() < deadline {
                if let Ok(guard) = self.status.lock() {
                    if guard.ended_at.is_some() {
                        drop(guard);
                        return Ok(self.info());
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }

            if let Ok(mut guard) = self.status.lock() {
                if let Some(ref job) = guard.job {
                    let _ = job.terminate(1);
                }
                guard.job.take();
            }

            let wait_deadline = Instant::now() + Duration::from_millis(750);
            while Instant::now() < wait_deadline {
                if let Ok(guard) = self.status.lock() {
                    if guard.ended_at.is_some() {
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(20));
            }

            Ok(self.info())
        }

        pub fn poll_events(&self, after_seq: u64, wait_ms: u64) -> ProcessEventsPage {
            let (chunks, next_seq, dropped_bytes) = self.output.wait_or_read_after(after_seq, wait_ms);
            let (state, exit_code) = self
                .status
                .lock()
                .map(|g| (g.state, g.exit_code))
                .unwrap_or((ProcessLifecycleState::Failed, None));
            ProcessEventsPage {
                session_id: self.session_id.clone(),
                state,
                exit_code,
                dropped_bytes,
                next_seq,
                chunks,
            }
        }
    }
    pub(crate) fn spawn_exit_waiter(
        handle_box: ProcessHandleBox,
        status: Arc<Mutex<RuntimeStatusInner>>,
        on_exit: Option<Box<dyn FnOnce() + Send>>,
    ) -> JoinHandle<()> {
        std::thread::spawn(move || {
            unsafe { WaitForSingleObject(handle_box.0, INFINITE) };
            let mut raw_code: u32 = 1;
            let got = unsafe { GetExitCodeProcess(handle_box.0, &mut raw_code) };
            let exit_code = if got != 0 && raw_code != STILL_ACTIVE {
                raw_code as i32
            } else {
                -1
            };
            if let Ok(mut guard) = status.lock() {
                guard.exit_code = Some(exit_code);
                guard.ended_at = Some(current_utc_iso());
                guard.state = if guard.stop_requested {
                    ProcessLifecycleState::Terminated
                } else if exit_code == 0 {
                    ProcessLifecycleState::Exited
                } else {
                    ProcessLifecycleState::Failed
                };
            }
            if let Some(cb) = on_exit {
                cb();
            }
            drop(handle_box);
        })
    }
}

#[cfg(not(target_os = "windows"))]
mod win_proc {
    use std::collections::HashMap;
    use std::path::Path;

    use super::{IsolationClass, ProcessEventsPage, SupervisedSessionInfo};

    pub struct SupervisedProcess;

    impl SupervisedProcess {
        #[allow(clippy::too_many_arguments)]
        pub fn spawn_stdio_suspended(
            _session_id: String,
            _adapter_id: String,
            _executable_canon: &Path,
            _args: &[String],
            _workspace_canon: &Path,
            _isolation_class: IsolationClass,
            _extra_env: Option<&HashMap<String, String>>,
            _job_memory_limit_bytes: Option<usize>,
            _known_secrets: Vec<String>,
            _transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            Err("Windows runtime supervisor requires target_os = \"windows\"".to_string())
        }

        #[allow(clippy::too_many_arguments)]
        pub fn spawn_stdio_suspended_with_env_pairs(
            _session_id: String,
            _adapter_id: String,
            _executable_canon: &Path,
            _args: &[String],
            _workspace_canon: &Path,
            _isolation_class: IsolationClass,
            _env_pairs: Vec<(String, String)>,
            _job_memory_limit_bytes: Option<usize>,
            _known_secrets: Vec<String>,
            _transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            Err("Windows runtime supervisor requires target_os = \"windows\"".to_string())
        }

        pub fn info(&self) -> SupervisedSessionInfo {
            unreachable!()
        }

        pub fn write_stdin(&self, _bytes: &[u8]) -> Result<(), String> {
            Err("Unsupported OS".to_string())
        }

        pub fn interrupt(&self) -> Result<(), String> {
            Err("Unsupported OS".to_string())
        }

        pub fn terminate(&self, _grace_ms: u64) -> Result<SupervisedSessionInfo, String> {
            Err("Unsupported OS".to_string())
        }

        pub fn poll_events(&self, _after_seq: u64, _wait_ms: u64) -> ProcessEventsPage {
            unreachable!()
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) use win_proc::{
    spawn_exit_waiter, CloseHandle, CreatePipe, CreateProcessW, GetLastError, ProcessHandleBox,
    ProcessInformation, ResumeThread, RuntimeStatusInner, StartupInfoW, TerminateProcess,
    STARTF_USESTDHANDLES,
};
pub use win_proc::SupervisedProcess;
