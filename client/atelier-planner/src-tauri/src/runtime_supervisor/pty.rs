#[cfg(target_os = "windows")]
mod win_pty {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::fs::File;
    use std::io::{Read, Write};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{FromRawHandle, RawHandle};
    use std::path::Path;
    use std::sync::{Arc, Condvar, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    use crate::migrations::current_utc_iso;
    use crate::runtime_supervisor::environment::{build_minimal_child_env, encode_windows_env_block};
    use crate::runtime_supervisor::job::JobHandle;
    use crate::runtime_supervisor::process::{
        build_win32_command_line, spawn_exit_waiter, CloseHandle, CreatePipe, CreateProcessW,
        GetLastError, IsolationClass, OutputRing, ProcessEventsPage, ProcessHandleBox,
        ProcessInformation, ProcessLifecycleState, ResumeThread, RuntimeStatusInner, StartupInfoW,
        SupervisedSessionInfo, TerminateProcess, TransportMode, MAX_SINGLE_STDIN_WRITE_BYTES,
        STARTF_USESTDHANDLES,
    };
    use crate::runtime_supervisor::redactor::{StreamRedactor, TranscriptWriter};

    /// `ProcThreadAttributeValue(22, FALSE, TRUE, FALSE)` from WinSDK `processthreadsapi.h`.
    pub(crate) const PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE: usize = 0x0002_0016;
    const EXTENDED_STARTUPINFO_PRESENT: u32 = 0x0008_0000;
    const CREATE_SUSPENDED: u32 = 0x0000_0004;
    const CREATE_UNICODE_ENVIRONMENT: u32 = 0x0000_0400;

    /// Adaptive Rust delivery throttle: 0–2 ms immediate echo for interactive typing, strictly <= 15 Hz coalesced bursts up to 256 KiB.
    const PTY_INTERACTIVE_INTERVAL: Duration = Duration::from_millis(2);
    const PTY_BURST_INTERVAL: Duration = Duration::from_millis(68);
    const PTY_BURST_WINDOW: Duration = Duration::from_millis(150);
    const PTY_BURST_ENTER_BYTES: usize = 2 * 1024;
    const PTY_BURST_HOLD: Duration = Duration::from_millis(400);
    const PTY_INTERACTIVE_THRESHOLD_BYTES: usize = 1024;
    const PTY_MAX_COALESCE_BYTES: usize = 256 * 1024;
    /// Hard cap on raw pre-coalesce bytes so slow UI/redaction never causes unbounded growth while OS pipe keeps draining.
    const PTY_MAX_QUEUE_BYTES: usize = 4 * 1024 * 1024;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Coord {
        x: i16,
        y: i16,
    }

    #[repr(C)]
    struct StartupInfoExW {
        startup_info: StartupInfoW,
        lp_attribute_list: *mut c_void,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreatePseudoConsole(
            size: Coord,
            h_input: *mut c_void,
            h_output: *mut c_void,
            dw_flags: u32,
            ph_pc: *mut *mut c_void,
        ) -> i32;
        fn ResizePseudoConsole(h_pc: *mut c_void, size: Coord) -> i32;
        fn ClosePseudoConsole(h_pc: *mut c_void);
        fn InitializeProcThreadAttributeList(
            lp_attribute_list: *mut c_void,
            dw_attribute_count: u32,
            dw_flags: u32,
            lp_size: *mut usize,
        ) -> i32;
        fn UpdateProcThreadAttribute(
            lp_attribute_list: *mut c_void,
            dw_flags: u32,
            attribute: usize,
            lp_value: *const c_void,
            cb_size: usize,
            lp_previous_value: *mut c_void,
            lp_return_size: *mut usize,
        ) -> i32;
        fn DeleteProcThreadAttributeList(lp_attribute_list: *mut c_void);
    }

    struct PseudoConsoleBox(*mut c_void);
    // SAFETY: Win32 HPCON handles can be moved across threads and closed cleanly once under Mutex.
    unsafe impl Send for PseudoConsoleBox {}

    struct BatchQueue {
        bytes: Vec<u8>,
        dropped_bytes: u64,
        eof: bool,
    }

    fn validate_dimensions(cols: u16, rows: u16) -> Result<Coord, String> {
        if cols == 0 || rows == 0 || cols > 1000 || rows > 500 {
            return Err(format!(
                "Terminal dimensions ({cols}x{rows}) must be within 1..=1000 cols and 1..=500 rows"
            ));
        }
        Ok(Coord {
            x: cols as i16,
            y: rows as i16,
        })
    }

    pub struct SupervisedConpty {
        session_id: String,
        adapter_id: String,
        pid: u32,
        executable_path: String,
        workspace_root: String,
        isolation_class: IsolationClass,
        started_at: String,
        pty_input: Mutex<Option<File>>,
        hpcon: Arc<Mutex<Option<PseudoConsoleBox>>>,
        status: Arc<Mutex<RuntimeStatusInner>>,
        output: Arc<OutputRing>,
        redactor: Arc<Mutex<StreamRedactor>>,
        threads: Mutex<Vec<JoinHandle<()>>>,
    }

    impl Drop for SupervisedConpty {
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

    impl SupervisedConpty {
        #[allow(clippy::too_many_arguments)]
        pub fn spawn_suspended(
            session_id: String,
            adapter_id: String,
            executable_canon: &Path,
            args: &[String],
            workspace_canon: &Path,
            isolation_class: IsolationClass,
            extra_env: Option<&HashMap<String, String>>,
            job_memory_limit_bytes: Option<usize>,
            cols: u16,
            rows: u16,
            known_secrets: Vec<String>,
            transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            let size = validate_dimensions(cols, rows)?;
            let mut pty_env = extra_env.cloned().unwrap_or_default();
            // ConPTY + xterm.js always exposes 256-color VT/truecolor; never inherit `TERM=dumb` from a headless parent shell.
            let parent_term = std::env::var("TERM").unwrap_or_default();
            if !pty_env.contains_key("TERM") && (parent_term.trim().is_empty() || parent_term.trim().eq_ignore_ascii_case("dumb")) {
                pty_env.insert("TERM".to_string(), "xterm-256color".to_string());
            }
            if !pty_env.contains_key("COLORTERM") {
                pty_env.insert("COLORTERM".to_string(), "truecolor".to_string());
            }
            let env_pairs = build_minimal_child_env(Some(&pty_env))?;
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

            let mut pty_in_read: *mut c_void = std::ptr::null_mut();
            let mut pty_in_write: *mut c_void = std::ptr::null_mut();
            let mut pty_out_read: *mut c_void = std::ptr::null_mut();
            let mut pty_out_write: *mut c_void = std::ptr::null_mut();

            if unsafe { CreatePipe(&mut pty_in_read, &mut pty_in_write, std::ptr::null(), 0) } == 0 {
                let err = unsafe { GetLastError() };
                return Err(format!("ConPTY input CreatePipe failed (Win32 error {err})"));
            }
            if unsafe { CreatePipe(&mut pty_out_read, &mut pty_out_write, std::ptr::null(), 0) } == 0 {
                let err = unsafe { GetLastError() };
                unsafe {
                    CloseHandle(pty_in_read);
                    CloseHandle(pty_in_write);
                }
                return Err(format!("ConPTY output CreatePipe failed (Win32 error {err})"));
            }

            let mut h_pc: *mut c_void = std::ptr::null_mut();
            let hr = unsafe { CreatePseudoConsole(size, pty_in_read, pty_out_write, 0, &mut h_pc) };
            if hr != 0 || h_pc.is_null() {
                unsafe {
                    CloseHandle(pty_in_read);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                    CloseHandle(pty_out_write);
                }
                return Err(format!("CreatePseudoConsole failed (HRESULT 0x{hr:08x})"));
            }

            let mut attr_size: usize = 0;
            unsafe { InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut attr_size) };
            let word_count = attr_size.div_ceil(std::mem::size_of::<usize>()).max(16);
            let mut attr_buf = vec![0usize; word_count];
            let attr_ptr = attr_buf.as_mut_ptr() as *mut c_void;

            if unsafe { InitializeProcThreadAttributeList(attr_ptr, 1, 0, &mut attr_size) } == 0 {
                let err = unsafe { GetLastError() };
                unsafe {
                    ClosePseudoConsole(h_pc);
                    CloseHandle(pty_in_read);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                    CloseHandle(pty_out_write);
                }
                return Err(format!("InitializeProcThreadAttributeList failed (Win32 error {err})"));
            }

            if unsafe {
                UpdateProcThreadAttribute(
                    attr_ptr,
                    0,
                    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
                    h_pc,
                    std::mem::size_of::<*mut c_void>(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            } == 0
            {
                let err = unsafe { GetLastError() };
                unsafe {
                    DeleteProcThreadAttributeList(attr_ptr);
                    ClosePseudoConsole(h_pc);
                    CloseHandle(pty_in_read);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                    CloseHandle(pty_out_write);
                }
                return Err(format!("UpdateProcThreadAttribute failed (Win32 error {err})"));
            }

            let si_ex = StartupInfoExW {
                startup_info: StartupInfoW {
                    cb: std::mem::size_of::<StartupInfoExW>() as u32,
                    // Break inheritance of parent redirected pipes so ConPTY owns console std handles.
                    dw_flags: STARTF_USESTDHANDLES,
                    h_std_input: (-1_isize) as *mut c_void,
                    h_std_output: (-1_isize) as *mut c_void,
                    h_std_error: (-1_isize) as *mut c_void,
                    ..Default::default()
                },
                lp_attribute_list: attr_ptr,
            };

            let mut pi = ProcessInformation::default();
            let flags = CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT;
            let created = unsafe {
                CreateProcessW(
                    exe_wide.as_ptr(),
                    cmdline_wide.as_mut_ptr(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    0,
                    flags,
                    env_block.as_ptr() as *const c_void,
                    cwd_wide.as_ptr(),
                    &si_ex as *const _ as *const c_void,
                    &mut pi,
                )
            };

            unsafe {
                DeleteProcThreadAttributeList(attr_ptr);
                // Close pseudoconsole-side pipe descriptors immediately in parent so ClosePseudoConsole reaches EOF cleanly.
                CloseHandle(pty_in_read);
                CloseHandle(pty_out_write);
            }

            if created == 0 {
                let err = unsafe { GetLastError() };
                unsafe {
                    ClosePseudoConsole(h_pc);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                }
                return Err(format!(
                    "ConPTY CreateProcessW failed for '{}' (Win32 error {err})",
                    executable_canon.display()
                ));
            }

            let job = match JobHandle::create_kill_on_close(job_memory_limit_bytes) {
                Ok(j) => j,
                Err(e) => {
                    unsafe {
                        TerminateProcess(pi.h_process, 1);
                        CloseHandle(pi.h_thread);
                        CloseHandle(pi.h_process);
                        ClosePseudoConsole(h_pc);
                        CloseHandle(pty_in_write);
                        CloseHandle(pty_out_read);
                    }
                    return Err(e);
                }
            };

            if let Err(e) = job.assign_process_raw(pi.h_process) {
                unsafe {
                    TerminateProcess(pi.h_process, 1);
                    CloseHandle(pi.h_thread);
                    CloseHandle(pi.h_process);
                    ClosePseudoConsole(h_pc);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                }
                drop(job);
                return Err(format!(
                    "Atomic Job Object assignment failed prior to ConPTY ResumeThread: {e}"
                ));
            }

            let resumed = unsafe { ResumeThread(pi.h_thread) };
            unsafe { CloseHandle(pi.h_thread) };
            if resumed == u32::MAX {
                let err = unsafe { GetLastError() };
                let _ = job.terminate(1);
                unsafe {
                    CloseHandle(pi.h_process);
                    ClosePseudoConsole(h_pc);
                    CloseHandle(pty_in_write);
                    CloseHandle(pty_out_read);
                }
                drop(job);
                return Err(format!("ConPTY ResumeThread failed (Win32 error {err})"));
            }

            let input_file = unsafe { File::from_raw_handle(pty_in_write as RawHandle) };
            let output_file = unsafe { File::from_raw_handle(pty_out_read as RawHandle) };
            let process_handle_box = ProcessHandleBox(pi.h_process);
            let transcript = match transcript_path {
                Some(p) => Some(TranscriptWriter::open(p)?),
                None => None,
            };

            let started_at = current_utc_iso();
            let output = Arc::new(OutputRing::new(1));
            let redactor = Arc::new(Mutex::new(StreamRedactor::new(known_secrets.clone())));
            let transcript_redactor = StreamRedactor::new(known_secrets);
            let status = Arc::new(Mutex::new(RuntimeStatusInner {
                job: Some(job),
                state: ProcessLifecycleState::Running,
                exit_code: None,
                ended_at: None,
                stop_requested: false,
            }));

            let batch_state = Arc::new((
                Mutex::new(BatchQueue {
                    bytes: Vec::with_capacity(8192),
                    dropped_bytes: 0,
                    eof: false,
                }),
                Condvar::new(),
            ));

            let hpcon_arc = Arc::new(Mutex::new(Some(PseudoConsoleBox(h_pc))));
            let hpcon_exit_ref = Arc::clone(&hpcon_arc);
            let exit_hook: Box<dyn FnOnce() + Send> = Box::new(move || {
                if let Ok(mut guard) = hpcon_exit_ref.lock() {
                    if let Some(pc) = guard.take() {
                        unsafe { ClosePseudoConsole(pc.0) };
                    }
                }
            });

            let raw_reader_thread = Self::spawn_raw_pty_reader(output_file, Arc::clone(&batch_state));
            let coalescer_thread = Self::spawn_coalescing_emitter(
                Arc::clone(&batch_state),
                Arc::clone(&output),
                Arc::clone(&redactor),
                transcript_redactor,
                transcript,
            );
            let wait_thread = spawn_exit_waiter(process_handle_box, Arc::clone(&status), Some(exit_hook));

            Ok(Self {
                session_id,
                adapter_id,
                pid: pi.dw_process_id,
                executable_path: executable_canon.to_string_lossy().to_string(),
                workspace_root: workspace_canon.to_string_lossy().to_string(),
                isolation_class,
                started_at,
                pty_input: Mutex::new(Some(input_file)),
                hpcon: hpcon_arc,
                status,
                output,
                redactor,
                threads: Mutex::new(vec![raw_reader_thread, coalescer_thread, wait_thread]),
            })
        }

        fn spawn_raw_pty_reader(
            mut file: File,
            queue: Arc<(Mutex<BatchQueue>, Condvar)>,
        ) -> JoinHandle<()> {
            std::thread::spawn(move || {
                let mut buf = [0_u8; 8192];
                loop {
                    match file.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let (lock, cvar) = &*queue;
                            if let Ok(mut q) = lock.lock() {
                                if q.bytes.len().saturating_add(n) > PTY_MAX_QUEUE_BYTES {
                                    let excess = q.bytes.len().saturating_add(n) - PTY_MAX_QUEUE_BYTES;
                                    if excess >= q.bytes.len() {
                                        q.dropped_bytes = q.dropped_bytes.saturating_add(q.bytes.len() as u64);
                                        q.bytes.clear();
                                    } else {
                                        q.bytes.drain(..excess);
                                        q.dropped_bytes = q.dropped_bytes.saturating_add(excess as u64);
                                    }
                                    if n > PTY_MAX_QUEUE_BYTES {
                                        let skip = n - PTY_MAX_QUEUE_BYTES;
                                        q.dropped_bytes = q.dropped_bytes.saturating_add(skip as u64);
                                        q.bytes.extend_from_slice(&buf[skip..n]);
                                    } else {
                                        q.bytes.extend_from_slice(&buf[..n]);
                                    }
                                } else {
                                    q.bytes.extend_from_slice(&buf[..n]);
                                }
                                cvar.notify_all();
                            }
                        }
                    }
                }
                let (lock, cvar) = &*queue;
                if let Ok(mut q) = lock.lock() {
                    q.eof = true;
                    cvar.notify_all();
                }
            })
        }

        fn spawn_coalescing_emitter(
            queue: Arc<(Mutex<BatchQueue>, Condvar)>,
            ring: Arc<OutputRing>,
            redactor: Arc<Mutex<StreamRedactor>>,
            mut transcript_redactor: StreamRedactor,
            mut transcript: Option<TranscriptWriter>,
        ) -> JoinHandle<()> {
            std::thread::spawn(move || {
                let mut utf8_carry: Vec<u8> = Vec::new();
                let mut last_flush = Instant::now() - PTY_BURST_INTERVAL;
                let mut burst_window_start = Instant::now() - PTY_BURST_WINDOW;
                let mut burst_window_bytes: usize = 0;
                let mut last_burst_at = Instant::now() - PTY_BURST_HOLD;

                loop {
                    let (raw_slice, queue_dropped, is_eof) = {
                        let (lock, cvar) = &*queue;
                        let Ok(mut guard) = lock.lock() else {
                            break;
                        };
                        while guard.bytes.is_empty() && !guard.eof {
                            let Ok((next, _)) = cvar.wait_timeout(guard, PTY_BURST_INTERVAL) else {
                                return;
                            };
                            guard = next;
                        }

                        if burst_window_start.elapsed() >= PTY_BURST_WINDOW {
                            burst_window_start = Instant::now();
                            burst_window_bytes = 0;
                        }

                        // Stay on the low-latency interactive path for ordinary typing echo regardless of typing cadence;
                        // engage 68 ms burst coalescing with hysteresis only when byte throughput crosses the burst threshold.
                        let entered_burst = guard.bytes.len() >= PTY_INTERACTIVE_THRESHOLD_BYTES
                            || burst_window_bytes >= PTY_BURST_ENTER_BYTES;
                        if entered_burst {
                            last_burst_at = Instant::now();
                        }
                        let is_burst = entered_burst || last_burst_at.elapsed() < PTY_BURST_HOLD;
                        let target_interval = if is_burst {
                            PTY_BURST_INTERVAL
                        } else {
                            PTY_INTERACTIVE_INTERVAL
                        };

                        while !guard.eof && guard.bytes.len() < PTY_MAX_COALESCE_BYTES {
                            let now_burst = guard.bytes.len() >= PTY_INTERACTIVE_THRESHOLD_BYTES
                                || burst_window_bytes >= PTY_BURST_ENTER_BYTES;
                            if now_burst {
                                last_burst_at = Instant::now();
                            }
                            let interval = if now_burst || last_burst_at.elapsed() < PTY_BURST_HOLD {
                                PTY_BURST_INTERVAL
                            } else {
                                target_interval
                            };
                            let elapsed = last_flush.elapsed();
                            if elapsed >= interval {
                                break;
                            }
                            let remaining = interval - elapsed;
                            if let Ok((next, timeout_res)) = cvar.wait_timeout(guard, remaining) {
                                guard = next;
                                if timeout_res.timed_out() {
                                    break;
                                }
                            } else {
                                return;
                            }
                        }

                        let take_bytes = std::mem::take(&mut guard.bytes);
                        let dropped = std::mem::take(&mut guard.dropped_bytes);
                        let eof = guard.eof;
                        if burst_window_start.elapsed() >= PTY_BURST_WINDOW {
                            burst_window_start = Instant::now();
                            burst_window_bytes = take_bytes.len();
                        } else {
                            burst_window_bytes = burst_window_bytes.saturating_add(take_bytes.len());
                        }
                        if burst_window_bytes >= PTY_BURST_ENTER_BYTES
                            || take_bytes.len() >= PTY_INTERACTIVE_THRESHOLD_BYTES
                        {
                            last_burst_at = Instant::now();
                        }
                        (take_bytes, dropped, eof)
                    };

                    if queue_dropped > 0 {
                        ring.add_dropped_bytes(queue_dropped);
                    }

                    if !raw_slice.is_empty() {
                        utf8_carry.extend_from_slice(&raw_slice);
                        let valid_up_to = match std::str::from_utf8(&utf8_carry) {
                            Ok(_) => utf8_carry.len(),
                            Err(err) => err.valid_up_to(),
                        };

                        let emit_str = if valid_up_to > 0 {
                            let s = String::from_utf8_lossy(&utf8_carry[..valid_up_to]).to_string();
                            utf8_carry.drain(..valid_up_to);
                            s
                        } else if utf8_carry.len() > 16 || is_eof {
                            let s = String::from_utf8_lossy(&utf8_carry).to_string();
                            utf8_carry.clear();
                            s
                        } else {
                            String::new()
                        };

                        if !emit_str.is_empty() {
                            // Live ConPTY display never holds back trailing partial prefixes ('s','g','x','A','B'),
                            // while disk transcripts keep full cross-chunk split-secret holdback.
                            let live_redacted = if let Ok(mut r) = redactor.lock() {
                                r.redact_live_chunk(&emit_str)
                            } else {
                                emit_str.clone()
                            };
                            if transcript.is_some() {
                                let disk_redacted = transcript_redactor.push_chunk(&emit_str);
                                if !disk_redacted.is_empty() {
                                    if let Some(ref mut tw) = transcript {
                                        let _ = tw.write_redacted(&disk_redacted);
                                    }
                                }
                            }
                            if !live_redacted.is_empty() {
                                ring.push_chunk("pty", live_redacted, false);
                                last_flush = Instant::now();
                            }
                        }
                    }

                    if is_eof {
                        if !utf8_carry.is_empty() {
                            let tail_s = String::from_utf8_lossy(&utf8_carry).to_string();
                            utf8_carry.clear();
                            if let Ok(mut r) = redactor.lock() {
                                let part = r.redact_live_chunk(&tail_s);
                                if !part.is_empty() {
                                    ring.push_chunk("pty", part, false);
                                }
                            }
                            if transcript.is_some() {
                                let disk_part = transcript_redactor.push_chunk(&tail_s);
                                if !disk_part.is_empty() {
                                    if let Some(ref mut tw) = transcript {
                                        let _ = tw.write_redacted(&disk_part);
                                    }
                                }
                            }
                        }
                        if transcript.is_some() {
                            let rem = transcript_redactor.finish();
                            if !rem.is_empty() {
                                if let Some(ref mut tw) = transcript {
                                    let _ = tw.write_redacted(&rem);
                                }
                            }
                        }
                        if let Ok(mut r) = redactor.lock() {
                            let rem = r.finish();
                            if !rem.is_empty() {
                                ring.push_chunk("pty", rem, false);
                            }
                        }
                        ring.mark_stream_eof();
                        break;
                    }
                }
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
                transport_mode: TransportMode::Conpty,
                isolation_class: self.isolation_class,
                state,
                exit_code,
                started_at: self.started_at.clone(),
                ended_at,
            }
        }

        pub fn write_stdin(&self, bytes: &[u8], sensitive: bool) -> Result<(), String> {
            if bytes.len() > MAX_SINGLE_STDIN_WRITE_BYTES {
                return Err(format!(
                    "PTY input exceeds single-write limit ({MAX_SINGLE_STDIN_WRITE_BYTES} bytes)"
                ));
            }
            if sensitive {
                if let Ok(mut r) = self.redactor.lock() {
                    r.suppress_until_newline();
                }
            }
            let mut guard = self
                .pty_input
                .lock()
                .map_err(|_| "ConPTY input mutex poisoned".to_string())?;
            let Some(ref mut writer) = *guard else {
                return Err("ConPTY input pipe is closed".to_string());
            };
            writer
                .write_all(bytes)
                .map_err(|e| format!("Failed writing ConPTY input: {e}"))?;
            writer
                .flush()
                .map_err(|e| format!("Failed flushing ConPTY input: {e}"))?;
            Ok(())
        }

        pub fn interrupt(&self) -> Result<(), String> {
            // ConPTY interprets ASCII 0x03 (ETX) cleanly as Ctrl+C for hosted console apps.
            self.write_stdin(b"\x03", false)
        }

        pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
            let coord = validate_dimensions(cols, rows)?;
            let guard = self
                .hpcon
                .lock()
                .map_err(|_| "ConPTY handle mutex poisoned".to_string())?;
            let Some(ref pc) = *guard else {
                return Err("ConPTY session is already closed".to_string());
            };
            let hr = unsafe { ResizePseudoConsole(pc.0, coord) };
            if hr != 0 {
                return Err(format!("ResizePseudoConsole failed (HRESULT 0x{hr:08x})"));
            }
            Ok(())
        }

        fn close_pseudoconsole_safely(&self) {
            if let Ok(mut in_guard) = self.pty_input.lock() {
                drop(in_guard.take());
            }
            if let Ok(mut pc_guard) = self.hpcon.lock() {
                if let Some(pc) = pc_guard.take() {
                    // Closing HPCON while reader thread stays active drains remaining output without deadlock.
                    unsafe { ClosePseudoConsole(pc.0) };
                }
            }
        }

        pub fn terminate(&self, grace_ms: u64) -> Result<SupervisedSessionInfo, String> {
            if let Ok(mut in_guard) = self.pty_input.lock() {
                drop(in_guard.take());
            }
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
                    self.close_pseudoconsole_safely();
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
                        self.close_pseudoconsole_safely();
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

            self.close_pseudoconsole_safely();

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
}

#[cfg(not(target_os = "windows"))]
mod win_pty {
    use std::collections::HashMap;
    use std::path::Path;

    use crate::runtime_supervisor::process::{
        IsolationClass, ProcessEventsPage, SupervisedSessionInfo,
    };

    pub struct SupervisedConpty;

    impl SupervisedConpty {
        #[allow(clippy::too_many_arguments)]
        pub fn spawn_suspended(
            _session_id: String,
            _adapter_id: String,
            _executable_canon: &Path,
            _args: &[String],
            _workspace_canon: &Path,
            _isolation_class: IsolationClass,
            _extra_env: Option<&HashMap<String, String>>,
            _job_memory_limit_bytes: Option<usize>,
            _cols: u16,
            _rows: u16,
            _known_secrets: Vec<String>,
            _transcript_path: Option<std::path::PathBuf>,
        ) -> Result<Self, String> {
            Err("Windows ConPTY requires target_os = \"windows\"".to_string())
        }

        pub fn info(&self) -> SupervisedSessionInfo {
            unreachable!()
        }
        pub fn write_stdin(&self, _bytes: &[u8], _sensitive: bool) -> Result<(), String> {
            Err("Unsupported OS".to_string())
        }
        pub fn interrupt(&self) -> Result<(), String> {
            Err("Unsupported OS".to_string())
        }
        pub fn resize(&self, _cols: u16, _rows: u16) -> Result<(), String> {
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

#[cfg(all(test, target_os = "windows"))]
pub(crate) use win_pty::PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE;
pub use win_pty::SupervisedConpty;
