use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::discovery::{discover_all_clis, validate_cli_executable};
use super::environment::{build_minimal_child_env, sanitize_path_var};
use super::process::{
    validate_adapter_launch, IsolationClass, ProcessLifecycleState, TransportMode,
};
use super::redactor::{StreamRedactor, TranscriptWriter};
use super::workspace::{canonicalize_workspace_root, resolve_within_workspace};
use super::{RuntimeSupervisor, SpawnProcessRequest};

fn unique_temp_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atelier_sup_{label}_{}_{}",
        std::process::id(),
        nanos
    ));
    fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

fn find_test_python() -> Option<PathBuf> {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_venv = manifest_dir
        .join("..")
        .join("..")
        .join("..")
        .join("python_engine")
        .join("venv")
        .join("Scripts")
        .join("python.exe");
    if repo_venv.is_file() {
        return fs::canonicalize(repo_venv).ok();
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for bin in ["python.exe", "python3.exe"] {
                let cand = dir.join(bin);
                if cand.is_file() {
                    return fs::canonicalize(cand).ok();
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn raw_rpc_request(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&str>,
) -> (u16, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect rpc");
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let payload = body.unwrap_or("");
    let mut req = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n");
    if let Some(tok) = token {
        req.push_str(&format!("X-Atelier-Supervisor-Token: {tok}\r\n"));
    }
    if body.is_some() {
        req.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            payload.len()
        ));
    }
    req.push_str("\r\n");
    stream.write_all(req.as_bytes()).expect("write headers");
    if !payload.is_empty() {
        stream.write_all(payload.as_bytes()).expect("write body");
    }
    stream.flush().expect("flush");

    let mut resp = String::new();
    stream.read_to_string(&mut resp).expect("read rpc resp");
    let (head, rest) = resp.split_once("\r\n\r\n").unwrap_or((&resp, ""));
    let status = head
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    (status, rest.to_string())
}

#[test]
#[cfg(target_os = "windows")]
fn win32_startupinfow_layout_size_is_104_bytes() {
    assert_eq!(std::mem::size_of::<super::process::StartupInfoW>(), 104);
}

#[test]
fn workspace_canonicalization_rejects_traversal_mixed_slashes_and_outside_escapes() {
    let root = unique_temp_dir("ws_bounds");
    let nested = root.join("src").join("nested");
    fs::create_dir_all(&nested).expect("nested dir");
    fs::write(nested.join("hello.txt"), "ok").expect("write sample");

    let canon = canonicalize_workspace_root(&root.to_string_lossy()).expect("canonical root");
    let ok_rel = resolve_within_workspace(&canon.canonical_root, "src/nested/hello.txt")
        .expect("relative valid");
    assert!(ok_rel.ends_with("hello.txt"));

    let ok_new = resolve_within_workspace(&canon.canonical_root, r"src\nested\new_file.ts")
        .expect("non-existent nested valid");
    assert!(ok_new.ends_with("new_file.ts"));

    // Case-insensitive Windows drive/folder matching
    let upper_str = canon.canonical_root.to_string_lossy().to_uppercase();
    let upper_canon = canonicalize_workspace_root(&upper_str).expect("case insensitive root");
    assert_eq!(
        upper_canon.canonical_root.to_string_lossy().to_lowercase(),
        canon.canonical_root.to_string_lossy().to_lowercase()
    );

    // Non-ASCII folder path
    let unicode_dir = root.join("café_日本");
    fs::create_dir_all(&unicode_dir).expect("unicode dir");
    assert!(resolve_within_workspace(&canon.canonical_root, "café_日本/test.md").is_ok());

    // Traversal rejections
    for bad in [
        "..",
        "../outside.txt",
        "src/../../outside.txt",
        r"src\../..\outside.txt",
        "src/../nested/hello.txt",
        r"\\.\PhysicalDrive0",
        "C:\\Windows\\System32\\cmd.exe",
        "",
    ] {
        assert!(
            resolve_within_workspace(&canon.canonical_root, bad).is_err(),
            "expected traversal failure for '{bad}'"
        );
    }

    let _ = fs::remove_dir_all(&root);
}

#[test]
#[cfg(target_os = "windows")]
fn workspace_blocks_ntfs_junction_escape_outside_root() {
    let container = unique_temp_dir("junction_container");
    let ws_root = container.join("workspace");
    let outside = container.join("outside_secret");
    fs::create_dir_all(&ws_root).expect("ws_root");
    fs::create_dir_all(&outside).expect("outside");
    fs::write(outside.join("secret.txt"), "topsecret").expect("secret");

    let junction = ws_root.join("escape_link");
    let output = std::process::Command::new("cmd.exe")
        .args([
            "/C",
            "mklink",
            "/J",
            &junction.to_string_lossy(),
            &outside.to_string_lossy(),
        ])
        .output()
        .expect("mklink");
    assert!(output.status.success(), "mklink /J failed: {:?}", output);

    let canon = canonicalize_workspace_root(&ws_root.to_string_lossy()).expect("canon ws");
    let err_existing = resolve_within_workspace(&canon.canonical_root, "escape_link/secret.txt");
    assert!(
        err_existing.is_err(),
        "junction escape to existing file must fail: {:?}",
        err_existing
    );
    let err_new = resolve_within_workspace(&canon.canonical_root, r"escape_link\new_write.txt");
    assert!(
        err_new.is_err(),
        "junction escape to uncreated leaf must fail: {:?}",
        err_new
    );

    let _ = fs::remove_dir_all(&junction);
    let _ = fs::remove_dir_all(&container);
}

#[test]
fn minimal_environment_blocks_host_and_atelier_secrets() {
    std::env::set_var("ATELIER_GATEWAY_TOKEN", "should-never-leak-gw");
    std::env::set_var("ATELIER_SUPERVISOR_TOKEN", "should-never-leak-sup");
    std::env::set_var("OPENAI_API_KEY", "sk-test-secret-key-9999");

    let vars = build_minimal_child_env(None).expect("build minimal env");
    let keys: Vec<String> = vars.iter().map(|(k, _)| k.to_uppercase()).collect();
    assert!(!keys.contains(&"ATELIER_GATEWAY_TOKEN".to_string()));
    assert!(!keys.contains(&"ATELIER_SUPERVISOR_TOKEN".to_string()));
    assert!(!keys.contains(&"OPENAI_API_KEY".to_string()));
    assert!(keys.contains(&"SYSTEMROOT".to_string()));
    assert!(keys.contains(&"TEMP".to_string()));

    let cleaned_path = sanitize_path_var(".;relative\\bin;C:\\Windows\\System32");
    assert!(!cleaned_path.split(';').any(|p| p == "." || p == "relative\\bin"));

    let mut malicious_extra = HashMap::new();
    malicious_extra.insert("ATELIER_SUPERVISOR_TOKEN".to_string(), "hijack".to_string());
    assert!(build_minimal_child_env(Some(&malicious_extra)).is_err());

    let mut api_key_extra = HashMap::new();
    api_key_extra.insert("ANTHROPIC_API_KEY".to_string(), "sk-ant-123".to_string());
    assert!(build_minimal_child_env(Some(&api_key_extra)).is_err());
}

#[test]
fn executable_validation_rejects_cwd_or_workspace_binaries_and_fake_pe() {
    let dir = unique_temp_dir("exe_policy");
    let fake_exe = dir.join("opencode.exe");
    fs::write(&fake_exe, b"not-a-pe-executable").expect("fake exe");

    // Non-PE magic rejected
    assert!(validate_cli_executable(&fake_exe, "opencode", None, true).is_err());

    // Valid MZ header inside workspace rejected!
    let ws_exe = dir.join("opencode.exe");
    fs::write(&ws_exe, b"MZfake_pe_payload").expect("mz exe");
    assert!(validate_cli_executable(&ws_exe, "opencode", Some(&dir), true).is_err());

    // Non-.exe extension rejected even with MZ
    let bad_bat = dir.join("opencode.bat");
    fs::write(&bad_bat, b"MZ@echo off").expect("bat");
    assert!(validate_cli_executable(&bad_bat, "opencode", None, true).is_err());

    // Relative binary rejected
    assert!(validate_cli_executable(Path::new("opencode.exe"), "opencode", None, false).is_err());

    // Adapter arg allowlist + sandbox verification
    assert!(validate_adapter_launch("agy", &["acp".into(), "--dangerously-skip-permissions".into()], IsolationClass::HostSupervised).is_err());
    assert!(validate_adapter_launch("gemini_cli", &["--acp".into(), "--yolo".into()], IsolationClass::HostSupervised).is_err());
    assert!(validate_adapter_launch("opencode", &["acp".into()], IsolationClass::CliSandbox).is_err());
    assert!(validate_adapter_launch("agy", &["acp".into(), "--stdio".into(), "--sandbox".into()], IsolationClass::CliSandbox).is_ok());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn cli_discovery_reports_installed_or_clean_not_installed_states() {
    let clis = discover_all_clis(&HashMap::new());
    assert_eq!(clis.len(), 7);
    let ids: Vec<&str> = clis.iter().map(|c| c.adapter_id.as_str()).collect();
    for expected in [
        "opencode",
        "codex",
        "claude_code",
        "gemini_cli",
        "qwen_code",
        "aider",
        "agy",
    ] {
        assert!(ids.contains(&expected), "Missing CLI spec {expected}");
    }
    for cli in &clis {
        if cli.installation_state == "ready" {
            let p = cli.executable_path.as_deref().expect("ready exe path");
            assert!(Path::new(p).is_absolute());
        } else {
            assert!(cli.install_hint.is_some());
        }
    }
}

#[test]
fn npm_cmd_wrapper_rejects_traversal_and_resolves_valid_js_target() {
    let root = unique_temp_dir("npm_cmd_wrap");
    let npm_dir = root.join("npm");
    let target_dir = npm_dir.join("node_modules").join("@openai").join("codex").join("bin");
    fs::create_dir_all(&target_dir).expect("create npm tree");
    let js_file = target_dir.join("codex.js");
    fs::write(&js_file, "console.log('ok');").expect("write js");
    fs::write(npm_dir.join("node.exe"), b"MZfake_node").expect("write node mz");

    let valid_cmd = npm_dir.join("codex.cmd");
    fs::write(
        &valid_cmd,
        "@ECHO off\n\"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\n",
    )
    .expect("write cmd");

    let (node_exe, script) = super::discovery::resolve_npm_cmd_wrapper(&valid_cmd, "codex", None, false)
        .expect("resolve valid npm cmd");
    assert!(node_exe.ends_with("node.exe"));
    assert!(script.ends_with("codex.js"));

    // Reject path traversal
    let bad_cmd = npm_dir.join("codex_evil.cmd");
    fs::write(
        &bad_cmd,
        "\"%_prog%\"  \"%dp0%\\node_modules\\..\\..\\evil.js\" %*\n",
    )
    .expect("write evil cmd");
    assert!(super::discovery::resolve_npm_cmd_wrapper(&bad_cmd, "codex", None, true).is_err());

    // Reject non-allowlisted adapter
    assert!(super::discovery::resolve_npm_cmd_wrapper(&valid_cmd, "opencode", None, true).is_err());
    let _ = fs::remove_dir_all(&root);
}

#[test]
#[cfg(target_os = "windows")]
fn suspended_job_process_tree_and_authenticated_rpc_end_to_end() {
    let Some(python_exe) = find_test_python() else {
        eprintln!("Skipping Windows process-tree test because python_engine venv python.exe was not found");
        return;
    };

    let supervisor = Arc::new(RuntimeSupervisor::new());
    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");
    let port: u16 = base_url
        .rsplit(':')
        .next()
        .and_then(|s| s.parse().ok())
        .expect("port");

    // 1. Unauthenticated loopback requests must be rejected with 401
    let (unauth_status, _) = raw_rpc_request(port, "GET", "/supervisor/health", None, None);
    assert_eq!(unauth_status, 401);
    let (bad_tok_status, _) = raw_rpc_request(port, "GET", "/supervisor/health", Some("wrong-token"), None);
    assert_eq!(bad_tok_status, 401);

    // 2. Authenticated health & CLI probe
    let (health_status, health_body) =
        raw_rpc_request(port, "GET", "/supervisor/health", Some(token.as_str()), None);
    assert_eq!(health_status, 200);
    assert!(health_body.contains("\"ok\":true"));

    // 3. Spawn nested child-spawning Python tree under Job Object with clean minimal env check
    let ws = unique_temp_dir("proc_tree");
    std::env::set_var("ATELIER_GATEWAY_TOKEN", "do-not-leak-to-child");
    let child_pid_file = ws.join("grandchild.pid");
    let py_script = format!(
        "import os, subprocess, sys, json, time\n\
         print(json.dumps({{'gw_present': 'ATELIER_GATEWAY_TOKEN' in os.environ, 'stdin_line': sys.stdin.readline().strip()}}), flush=True)\n\
         gc = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n\
         open(r'{}', 'w').write(str(gc.pid))\n\
         print(f'SPAWNED_GC:{{gc.pid}}', flush=True)\n\
         time.sleep(60)\n",
        child_pid_file.to_string_lossy()
    );

    let session = supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "test_proc_tree_1".to_string(),
            adapter_id: "test_python".to_string(),
            executable_override: Some(python_exe.to_string_lossy().to_string()),
            args: vec!["-u".into(), "-c".into(), py_script],
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::StdioStructured,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: None,
            rows: None,
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .expect("spawn test python tree");
    assert_eq!(session.state, ProcessLifecycleState::Running);

    supervisor
        .write_session_stdin("test_proc_tree_1", b"ping-from-rpc\n")
        .expect("write stdin");

    let mut collected = String::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(6);
    let mut cursor = 0u64;
    while std::time::Instant::now() < deadline && !collected.contains("SPAWNED_GC:") {
        let page = supervisor
            .poll_session_events("test_proc_tree_1", cursor, 250)
            .expect("poll events");
        for c in page.chunks {
            collected.push_str(&c.data);
            cursor = c.seq;
        }
    }
    assert!(
        collected.contains("\"gw_present\": false"),
        "child inherited forbidden ATELIER_GATEWAY_TOKEN: {collected}"
    );
    assert!(
        collected.contains("\"stdin_line\": \"ping-from-rpc\""),
        "child missed stdin input: {collected}"
    );
    assert!(collected.contains("SPAWNED_GC:"), "grandchild failed to spawn: {collected}");

    let gc_pid: u32 = fs::read_to_string(&child_pid_file)
        .expect("read grandchild pid")
        .trim()
        .parse()
        .expect("parse grandchild pid");

    // 4. Terminating supervisor session must kill parent AND grandchild with zero orphans
    let ended = supervisor
        .terminate_session("test_proc_tree_1", 50)
        .expect("terminate session");
    assert_eq!(ended.state, ProcessLifecycleState::Terminated);
    std::thread::sleep(Duration::from_millis(150));
    let tasklist_out = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {gc_pid}"), "/NH"])
        .output()
        .expect("tasklist check");
    let tasklist_text = String::from_utf8_lossy(&tasklist_out.stdout);
    assert!(
        !tasklist_text.contains(&gc_pid.to_string()),
        "orphan grandchild PID {gc_pid} survived Job Object termination: {tasklist_text}"
    );

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&ws);
}

#[test]
fn redactor_masks_split_secrets_vault_keys_and_no_echo_credentials() {
    let mut r = StreamRedactor::new(vec![
        "supersecret_vault_value_9988".to_string(),
        "64hex_atelier_token_abcdef0123456789".to_string(),
    ]);

    // Split across 3 chunks: pattern token + literal secret + bearer
    let out1 = r.push_chunk("Key is sk-proj-split");
    let out2 = r.push_chunk("half9876543210 and vault=supersec");
    let out3 = r.push_chunk("ret_vault_value_9988 plus Bearer abcdef");
    let out4 = r.push_chunk("ghijklmnop123456 and password: my_secret_pass!\n");
    let tail = r.finish();
    let combined = format!("{out1}{out2}{out3}{out4}{tail}");

    assert!(!combined.contains("sk-proj-splithalf9876543210"), "{combined}");
    assert!(!combined.contains("supersecret_vault_value_9988"), "{combined}");
    assert!(!combined.contains("abcdefghijklmnop123456"), "{combined}");
    assert!(!combined.contains("my_secret_pass!"), "{combined}");
    assert!(combined.contains("[REDACTED]"), "{combined}");

    // Sensitive no-echo credential line suppression
    r.suppress_until_newline();
    let echo_clean = r.push_chunk("UserSecret12345!\nnormal text\n");
    let echo_fin = r.finish();
    let combined_echo = format!("{echo_clean}{echo_fin}");
    assert!(!combined_echo.contains("UserSecret12345!"), "{combined_echo}");
    assert!(combined_echo.contains("normal text"), "{combined_echo}");
}

#[test]
fn transcript_writer_rotates_and_caps_disk_size() {
    let dir = unique_temp_dir("transcript_rot");
    let base = dir.join("session_rot.log");
    let mut tw = TranscriptWriter::open_with_limits(base.clone(), 1024, 2).expect("open writer");
    let line = "R".repeat(600) + "\n";
    for _ in 0..6 {
        tw.write_redacted(&line).expect("write chunk");
    }
    drop(tw);

    assert!(base.exists());
    assert!(dir.join("session_rot.log.1").exists());
    assert!(dir.join("session_rot.log.2").exists());
    assert!(!dir.join("session_rot.log.3").exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
#[cfg(target_os = "windows")]
fn conpty_constants_and_dimensions_validated() {
    assert_eq!(super::pty::PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, 0x0002_0016);
}

#[test]
#[cfg(target_os = "windows")]
fn conpty_interactive_io_resize_ctrl_c_and_redacted_transcript() {
    let Some(python_exe) = find_test_python() else {
        eprintln!("Skipping Windows ConPTY interactive test because python.exe was not found");
        return;
    };

    let ws = unique_temp_dir("conpty_io");
    let tdir = ws.join("transcripts");
    let supervisor = Arc::new(RuntimeSupervisor::new());

    // Zero dimensions rejected cleanly
    assert!(supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "conpty_bad_dim".to_string(),
            adapter_id: "test_python".to_string(),
            executable_override: Some(python_exe.to_string_lossy().to_string()),
            args: vec!["-V".into()],
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(0),
            rows: Some(24),
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .is_err());

    let py_script = "import shutil, signal, sys, time\n\
        print('PTY_READY', flush=True)\n\
        line1 = sys.stdin.readline().strip()\n\
        sz = shutil.get_terminal_size()\n\
        print(f'ECHO:{line1} SIZE:{sz.columns}x{sz.lines} LEAK:sk-test-vault-secret-9988', flush=True)\n\
        line2 = sys.stdin.readline().strip()\n\
        print(f'SENS:{line2}', flush=True)\n\
        time.sleep(10)\n";

    let info = supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "conpty_int_1".to_string(),
            adapter_id: "test_python".to_string(),
            executable_override: Some(python_exe.to_string_lossy().to_string()),
            args: vec!["-u".into(), "-c".into(), py_script.to_string()],
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(90),
            rows: Some(30),
            known_secrets: Some(vec!["custom_vault_secret_alpha".to_string()]),
            transcript_dir: Some(tdir.to_string_lossy().to_string()),
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .expect("spawn ConPTY session");
    assert_eq!(info.transport_mode, TransportMode::Conpty);

    // Wait for PTY_READY
    let mut collected = String::new();
    let mut cursor = 0u64;
    let deadline = std::time::Instant::now() + Duration::from_secs(6);
    while std::time::Instant::now() < deadline && !collected.contains("PTY_READY") {
        let page = supervisor
            .poll_session_events("conpty_int_1", cursor, 250)
            .expect("poll pty");
        for c in page.chunks {
            collected.push_str(&c.data);
            cursor = c.seq;
        }
    }
    assert!(collected.contains("PTY_READY"), "ConPTY failed ready: {collected}");

    // Resize ConPTY dynamically, then send input
    supervisor.resize_session("conpty_int_1", 128, 42).expect("resize conpty");
    supervisor
        .write_session_stdin_with_options("conpty_int_1", b"hello_pty\r\n", false)
        .expect("write normal input");

    let deadline2 = std::time::Instant::now() + Duration::from_secs(6);
    while std::time::Instant::now() < deadline2 && !collected.contains("SIZE:128x42") {
        let page = supervisor
            .poll_session_events("conpty_int_1", cursor, 250)
            .expect("poll resize");
        for c in page.chunks {
            collected.push_str(&c.data);
            cursor = c.seq;
        }
    }
    assert!(collected.contains("SIZE:128x42"), "resize not observed by child: {collected}");
    assert!(!collected.contains("sk-test-vault-secret-9988"), "secret leaked in ring: {collected}");
    assert!(collected.contains("[REDACTED]"), "redaction marker missing: {collected}");

    // Write sensitive credential line + verify suppressed/redacted in transcript & stream
    supervisor
        .write_session_stdin_with_options("conpty_int_1", b"custom_vault_secret_alpha\r\n", true)
        .expect("write sensitive input");

    let deadline3 = std::time::Instant::now() + Duration::from_secs(4);
    while std::time::Instant::now() < deadline3 && !collected.contains("SENS:") {
        let page = supervisor
            .poll_session_events("conpty_int_1", cursor, 200)
            .expect("poll sens");
        for c in page.chunks {
            collected.push_str(&c.data);
            cursor = c.seq;
        }
    }

    // Deliver Ctrl+C interrupt cleanly, then terminate
    supervisor.interrupt_session("conpty_int_1").expect("ctrl+c");
    std::thread::sleep(Duration::from_millis(120));
    let ended = supervisor.terminate_session("conpty_int_1", 150).expect("terminate");
    assert!(matches!(
        ended.state,
        ProcessLifecycleState::Terminated | ProcessLifecycleState::Exited | ProcessLifecycleState::Failed
    ));

    supervisor.shutdown_all();

    let log_text = fs::read_to_string(tdir.join("conpty_int_1.log")).expect("read transcript");
    assert!(!log_text.contains("sk-test-vault-secret-9988"), "transcript leaked key");
    assert!(!log_text.contains("custom_vault_secret_alpha"), "transcript leaked vault secret");
    let _ = fs::remove_dir_all(&ws);
}

#[test]
#[cfg(target_os = "windows")]
fn conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly() {
    let Some(python_exe) = find_test_python() else {
        eprintln!("Skipping ConPTY 10,000-line stress test because python.exe was not found");
        return;
    };

    let ws = unique_temp_dir("conpty_10k");
    let supervisor = Arc::new(RuntimeSupervisor::new());
    let script = "for i in range(10000):\n    print(f'STRESS_LINE_{i:05d} payload_benchmark_token')\n";

    let started = std::time::Instant::now();
    let _ = supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "conpty_10k_1".to_string(),
            adapter_id: "test_python".to_string(),
            executable_override: Some(python_exe.to_string_lossy().to_string()),
            args: vec!["-u".into(), "-c".into(), script.to_string()],
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(120),
            rows: Some(32),
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .expect("spawn 10k stress conpty");

    let mut total_chunks = 0usize;
    let mut full_text = String::new();
    let mut cursor = 0u64;
    let mut max_chunk_bytes = 0usize;
    let mut small_chunks = 0usize;
    let deadline = std::time::Instant::now() + Duration::from_secs(25);

    while std::time::Instant::now() < deadline {
        let page = supervisor
            .poll_session_events("conpty_10k_1", cursor, 100)
            .expect("poll stress");
        total_chunks += page.chunks.len();
        for c in page.chunks {
            max_chunk_bytes = max_chunk_bytes.max(c.data.len());
            if c.data.len() < 1024 {
                small_chunks += 1;
            }
            full_text.push_str(&c.data);
            cursor = c.seq;
        }
        if full_text.contains("STRESS_LINE_09999")
            && matches!(page.state, ProcessLifecycleState::Exited)
        {
            break;
        }
    }

    let elapsed = started.elapsed();
    eprintln!(
        "CONPTY_10K_STATS chunks={total_chunks} small_chunks={small_chunks} max_chunk_bytes={max_chunk_bytes} total_bytes={} elapsed={elapsed:?}",
        full_text.len()
    );
    let info = supervisor.session_info("conpty_10k_1").expect("final info");
    assert_eq!(info.state, ProcessLifecycleState::Exited);
    assert_eq!(info.exit_code, Some(0));
    assert!(full_text.contains("STRESS_LINE_00000"), "missing first stress line");
    assert!(full_text.contains("STRESS_LINE_09999"), "missing last stress line");
    // Strict <= 15 Hz coalescing + 256 KiB batch ceiling collapses 10,000 lines into tens of chunks
    assert!(
        total_chunks < 200,
        "15 Hz coalescing failed to batch chunks cleanly (chunks={total_chunks}, elapsed={elapsed:?})"
    );

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&ws);
}

#[test]
fn supervisor_db_rpc_persists_redacts_and_reconciles_sessions() {
    let dir = unique_temp_dir("sup_db_rpc");
    let db_path = dir.join("atelieros.db");
    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path.clone());

    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");
    let port: u16 = base_url
        .rsplit(':')
        .next()
        .and_then(|s| s.parse().ok())
        .expect("port");

    // 1. Unauthenticated DB route must return 401
    let (unauth, _) = raw_rpc_request(port, "GET", "/supervisor/db/sessions", None, None);
    assert_eq!(unauth, 401);

    // 2. Persist agent session via authenticated supervisor DB RPC
    let session_body = serde_json::json!({
        "id": "sess-rpc-1",
        "agentId": "agent-rpc-1",
        "adapter": "opencode",
        "transportMode": "stdio_structured",
        "upstreamSessionId": "up-123",
        "processId": 888888,
        "workingDirectory": dir.to_string_lossy(),
        "modelResolved": "google/gemini-3-flash-preview",
        "authMode": "cli_native",
        "isolationMode": "host_supervised",
        "status": "active",
        "capabilitiesJson": "{}",
        "startedAt": "2026-12-14T10:00:00Z"
    })
    .to_string();
    let (st_sess, _) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/sessions",
        Some(token.as_str()),
        Some(&session_body),
    );
    assert_eq!(st_sess, 200);

    // 3. Persist event containing supervisor token & API token; verify both redacted in DB readback
    let event_body = serde_json::json!({
        "eventId": "ev-rpc-1",
        "schemaVersion": 1,
        "correlationId": "sess-rpc-1",
        "agentId": "agent-rpc-1",
        "sessionId": "sess-rpc-1",
        "eventType": "session.created",
        "source": "python_engine",
        "occurredAt": "2026-12-14T10:00:01Z",
        "payloadJson": format!("{{\"leak\":\"{}\",\"key\":\"sk-should-be-redacted-1234\"}}", token.as_str()),
        "redacted": false
    })
    .to_string();
    let (st_ev, ev_resp) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/events",
        Some(token.as_str()),
        Some(&event_body),
    );
    assert_eq!(st_ev, 200);
    assert!(!ev_resp.contains(token.as_str()));
    assert!(!ev_resp.contains("sk-should-be-redacted-1234"));
    assert!(ev_resp.contains("[REDACTED]"));

    // 4. Reconcile marks dead PID 888888 as interrupted (not crashed/failed without exit evidence)
    let (st_rec, rec_body) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/reconcile",
        Some(token.as_str()),
        Some("{}"),
    );
    assert_eq!(st_rec, 200);
    assert!(rec_body.contains("\"sessionsReconciled\":1"));

    let (st_get, get_body) = raw_rpc_request(
        port,
        "GET",
        "/supervisor/db/sessions/sess-rpc-1",
        Some(token.as_str()),
        None,
    );
    assert_eq!(st_get, 200);
    assert!(get_body.contains("\"status\":\"interrupted\""));

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn p3_03_supervisor_db_rpc_approvals_tasks_and_agents_roundtrip() {
    let dir = unique_temp_dir("sup_p3_03_rpc");
    let db_path = dir.join("atelieros.db");
    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path.clone());

    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");
    let port: u16 = base_url
        .rsplit(':')
        .next()
        .and_then(|s| s.parse().ok())
        .expect("port");

    // 1. Agent upsert + valid state transition
    let agent_body = serde_json::json!({
        "id": "agent-rpc-p3",
        "displayName": "RPC Agent P3",
        "role": "coding_agent",
        "goal": "Fix tests",
        "department": null,
        "runtimeAdapter": "opencode",
        "providerId": null,
        "modelPreference": null,
        "effortPreference": null,
        "workspaceRoot": dir.to_string_lossy(),
        "isolationMode": "host_supervised",
        "state": "ready",
        "deskItemId": null,
        "policyProfileJson": "{\"profile\":\"workspace_approve_writes\"}",
        "budgetProfileJson": "{}",
        "lastTransitionReason": null,
        "createdAt": "2026-12-14T10:00:00Z",
        "updatedAt": "2026-12-14T10:00:00Z"
    })
    .to_string();
    let (st_ag, ag_resp) = raw_rpc_request(port, "POST", "/supervisor/db/agents", Some(token.as_str()), Some(&agent_body));
    assert_eq!(st_ag, 200, "agent upsert failed: {ag_resp}");

    let tr_ag = serde_json::json!({
        "agentId": "agent-rpc-p3",
        "nextState": "starting",
        "reason": "rpc_test",
        "nowIso": "2026-12-14T10:00:01Z"
    })
    .to_string();
    let (st_tr, tr_resp) = raw_rpc_request(port, "POST", "/supervisor/db/agents/transition", Some(token.as_str()), Some(&tr_ag));
    assert_eq!(st_tr, 200, "agent transition failed: {tr_resp}");

    // 2. Task upsert + transition
    let task_body = serde_json::json!({
        "id": "task-rpc-p3",
        "title": "RPC Task",
        "description": "Verify DB RPC",
        "acceptanceCriteria": "All checks pass",
        "ownerAgentId": "agent-rpc-p3",
        "parentTaskId": null,
        "priority": 1,
        "status": "todo",
        "executionMode": "direct",
        "dependenciesJson": "[]",
        "createdAt": "2026-12-14T10:00:00Z",
        "updatedAt": "2026-12-14T10:00:00Z"
    })
    .to_string();
    let (st_t, t_resp) = raw_rpc_request(port, "POST", "/supervisor/db/tasks", Some(token.as_str()), Some(&task_body));
    assert_eq!(st_t, 200, "task upsert failed: {t_resp}");

    // Ensure session & run rows exist for FK integrity just as RuntimeSessionManager does live
    let sess_body = serde_json::json!({
        "id": "sess-rpc-1",
        "agentId": "agent-rpc-p3",
        "adapter": "opencode",
        "transportMode": "stdio_structured",
        "workingDirectory": dir.to_string_lossy(),
        "authMode": "cli_native",
        "isolationMode": "host_supervised",
        "status": "active",
        "startedAt": "2026-12-14T10:00:00Z"
    })
    .to_string();
    let (st_ss, ss_resp) = raw_rpc_request(port, "POST", "/supervisor/db/sessions", Some(token.as_str()), Some(&sess_body));
    assert_eq!(st_ss, 200, "session upsert failed: {ss_resp}");

    let run_body = serde_json::json!({
        "id": "run-rpc-1",
        "agentId": "agent-rpc-p3",
        "sessionId": "sess-rpc-1",
        "adapterId": "opencode",
        "executablePath": "opencode",
        "isolationMode": "host_supervised",
        "transportMode": "stdio_structured",
        "lifecycleState": "running",
        "startedAt": "2026-12-14T10:00:00Z"
    })
    .to_string();
    let (st_rn, rn_resp) = raw_rpc_request(port, "POST", "/supervisor/db/runs", Some(token.as_str()), Some(&run_body));
    assert_eq!(st_rn, 200, "run upsert failed: {rn_resp}");

    // 3. Create approval matching Python `approvals.py` record layout, decide approved, consume once, reject replay!
    let apr_body = serde_json::json!({
        "id": "apr-rpc-p3",
        "agentId": "agent-rpc-p3",
        "taskId": "task-rpc-p3",
        "runId": "run-rpc-1",
        "sessionId": "sess-rpc-1",
        "workspaceRoot": dir.to_string_lossy(),
        "actionType": "fs_write",
        "requestSummary": "[fs_write] Edit src/app.py",
        "targetPathsJson": "[\"src/app.py\"]",
        "commandDigest": null,
        "actionDigest": "digest_abc_123",
        "riskClass": "medium",
        "decision": "pending",
        "decidedBy": null,
        "consumedAt": null,
        "createdAt": "2026-12-14T10:00:00Z",
        "expiresAt": "2099-01-01T00:00:00Z",
        "decidedAt": null
    })
    .to_string();
    let parsed_dbg: Result<crate::migrations::ApprovalRequestRecord, _> = serde_json::from_str(&apr_body);
    assert!(parsed_dbg.is_ok(), "serde ApprovalRequestRecord parse check: {:?}", parsed_dbg.err());
    let (st_apr, apr_resp) = raw_rpc_request(port, "POST", "/supervisor/db/approvals", Some(token.as_str()), Some(&apr_body));
    assert_eq!(st_apr, 200, "approval create failed: {apr_resp}");

    let dec_body = serde_json::json!({
        "approvalId": "apr-rpc-p3",
        "decision": "approved",
        "decidedBy": "rpc_operator",
        "nowIso": "2026-12-14T10:00:05Z"
    })
    .to_string();
    let (st_dec, dec_resp) = raw_rpc_request(port, "POST", "/supervisor/db/approvals/decide", Some(token.as_str()), Some(&dec_body));
    assert_eq!(st_dec, 200, "approval decide failed: {dec_resp}");

    let cons_body = serde_json::json!({
        "approvalId": "apr-rpc-p3",
        "agentId": "agent-rpc-p3",
        "sessionId": "sess-rpc-1",
        "workspaceRoot": dir.to_string_lossy(),
        "actionDigest": "digest_abc_123",
        "nowIso": "2026-12-14T10:00:06Z"
    })
    .to_string();
    let (st_c1, c1_resp) = raw_rpc_request(port, "POST", "/supervisor/db/approvals/consume", Some(token.as_str()), Some(&cons_body));
    assert_eq!(st_c1, 200, "first single-use consume failed: {c1_resp}");

    // Second consume (replay) MUST be rejected!
    let (st_c2, _) = raw_rpc_request(port, "POST", "/supervisor/db/approvals/consume", Some(token.as_str()), Some(&cons_body));
    assert_ne!(st_c2, 200, "Replay of consumed approval must be rejected over RPC");

    // 4. Verify Tauri UI input structs match TypeScript orchestration payload layout cleanly
    let parsed_tr_agent: crate::migrations::TransitionAgentInput =
        serde_json::from_str(&tr_ag).expect("TransitionAgentInput match");
    assert_eq!(parsed_tr_agent.agent_id, "agent-rpc-p3");
    let parsed_dec: crate::migrations::DecideApprovalInput =
        serde_json::from_str(&dec_body).expect("DecideApprovalInput match");
    assert_eq!(parsed_dec.approval_id, "apr-rpc-p3");
    let parsed_task_tr: crate::migrations::TransitionTaskInput = serde_json::from_str(
        r#"{"taskId":"task-rpc-p3","nextStatus":"queued","resultSummary":null,"artifactsJson":null,"verificationJson":null}"#,
    )
    .expect("TransitionTaskInput match");
    assert_eq!(parsed_task_tr.task_id, "task-rpc-p3");

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
#[cfg(target_os = "windows")]
fn mcp_stdio_command_validation_and_supervised_vault_bridge() {
    use crate::runtime_supervisor::discovery::validate_mcp_stdio_command;

    let ws = unique_temp_dir("mcp_stdio_bridge");
    let db_path = ws.join("atelieros.db");
    {
        let conn = crate::open_workspace_connection(&db_path).expect("init db");
        let _ = &conn;
    }

    // Reject shell interpreters, metacharacters, and workspace-local binaries.
    assert!(validate_mcp_stdio_command("cmd.exe", Some(&ws)).is_err());
    assert!(validate_mcp_stdio_command("powershell -c whoami", Some(&ws)).is_err());
    assert!(validate_mcp_stdio_command("python.exe && calc", Some(&ws)).is_err());

    let Some(python_exe) = find_test_python() else {
        eprintln!("Skipping mcp_stdio spawn test because python.exe was not found");
        let _ = fs::remove_dir_all(&ws);
        return;
    };

    // Disallow spawning binary copied inside workspace root.
    let fake_ws_bin = ws.join("evil.exe");
    let _ = fs::copy(&python_exe, &fake_ws_bin);
    assert!(validate_mcp_stdio_command(&fake_ws_bin.to_string_lossy(), Some(&ws)).is_err());

    // Register untrusted server first -> supervisor MUST refuse spawn.
    let srv_id = format!("p8_stdio_test_{}", std::process::id());
    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path.clone());
    let server_script = r#"import json, os, sys
print(json.dumps({"jsonrpc":"2.0","id":1,"result":{"tok":os.environ.get("MCP_TEST_SECRET",""),"atelier":os.environ.get("ATELIER_MASTER_TOKEN","absent")}}), flush=True)
_ = sys.stdin.readline()
"#;
    let env_ref = crate::vault::build_mcp_env_secret_ref(&srv_id, "MCP_TEST_SECRET").expect("env ref");
    let env_refs_json = format!("{{\"MCP_TEST_SECRET\":\"{env_ref}\"}}");
    let args_json = serde_json::to_string(&vec!["-u".to_string(), "-c".to_string(), server_script.to_string()]).expect("args json");

    supervisor
        .with_db_conn(|conn| {
            crate::phase6_store::upsert_mcp_server_conn(
                conn,
                &crate::phase6_store::McpServerRecord {
                    id: srv_id.clone(),
                    workspace_root: ws.to_string_lossy().to_string(),
                    display_name: "P8 Stdio Test".to_string(),
                    transport: "stdio_supervised".to_string(),
                    endpoint_or_target: python_exe.to_string_lossy().to_string(),
                    secret_ref: None,
                    protocol_version: None,
                    enabled: false,
                    trust_state: "untrusted".to_string(),
                    connection_state: "disconnected".to_string(),
                    tool_list_hash: None,
                    tools_manifest_json: "[]".to_string(),
                    last_error: None,
                    last_discovered_at: None,
                    config_version: 1,
                    scope: "project".to_string(),
                    args_json: args_json.clone(),
                    env_refs_json: env_refs_json.clone(),
                    settings_json: "{}".to_string(),
                    allowed_tools_json: "[]".to_string(),
                    permission_meta_json: "{}".to_string(),
                    last_health_at: None,
                    active_pid: None,
                    created_at: "2026-12-16T00:00:00Z".to_string(),
                    updated_at: "2026-12-16T00:00:00Z".to_string(),
                },
            )
        })
        .expect("seed disabled server");

    let denied = supervisor.spawn_process(SpawnProcessRequest {
        session_id: "mcp_denied_1".to_string(),
        adapter_id: "mcp_stdio".to_string(),
        executable_override: None,
        args: Vec::new(),
        workspace_root: ws.to_string_lossy().to_string(),
        transport_mode: TransportMode::StdioStructured,
        isolation_class: IsolationClass::HostSupervised,
        extra_env: None,
        job_memory_limit_bytes: None,
        cols: None,
        rows: None,
        known_secrets: None,
        transcript_dir: None,
        mcp_server_id: Some(srv_id.clone()),
        mcp_env_refs: None,
    });
    assert!(denied.is_err(), "untrusted/disabled MCP server must fail");

    // Store secret in WinCred vault, enable + trust server, spawn supervised stdio child!
    let _ = crate::vault::set_mcp_env_secret(&srv_id, "MCP_TEST_SECRET", "mcp_secret_vault_8899");
    supervisor
        .with_db_conn(|conn| {
            conn.execute(
                "UPDATE mcp_servers SET trust_state = 'trusted', enabled = 1 WHERE id = ?1",
                rusqlite::params![srv_id],
            )
            .map_err(|e| format!("{e}"))?;
            Ok(())
        })
        .expect("trust & enable mcp server");

    let info = supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "mcp_live_1".to_string(),
            adapter_id: "mcp_stdio".to_string(),
            executable_override: None,
            args: Vec::new(),
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::StdioStructured,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: None,
            rows: None,
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: Some(srv_id.clone()),
            mcp_env_refs: None,
        })
        .expect("spawn trusted mcp_stdio");
    assert!(info.pid > 0);

    let mut out = String::new();
    let mut cursor = 0u64;
    let deadline = std::time::Instant::now() + Duration::from_secs(6);
    while std::time::Instant::now() < deadline && !out.contains("absent") {
        let page = supervisor
            .poll_session_events("mcp_live_1", cursor, 200)
            .expect("poll mcp stdio");
        for c in page.chunks {
            out.push_str(&c.data);
            cursor = c.seq;
        }
    }
    assert!(
        out.contains("\"atelier\": \"absent\"") || out.contains("\"atelier\":\"absent\""),
        "child must never see ATELIER_MASTER_TOKEN: {out}"
    );
    assert!(
        !out.contains("mcp_secret_vault_8899"),
        "StreamRedactor must redact injected vault secret from stdout: {out}"
    );
    assert!(
        out.contains("REDACTED"),
        "StreamRedactor expected redaction placeholder: {out}"
    );

    let _ = supervisor.terminate_session("mcp_live_1", 150);
    let _ = supervisor.with_db_conn(|conn| crate::phase6_store::delete_mcp_server_conn(conn, &srv_id));
    let _ = crate::vault::delete_mcp_env_secret(&srv_id, "MCP_TEST_SECRET");
    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&ws);
}

#[test]
fn supervisor_phase8_oauth_pkce_and_webhook_rpc() {
    let dir = unique_temp_dir("p8_rpc");
    let db_path = dir.join("atelieros.db");
    {
        let _ = crate::open_workspace_connection(&db_path).expect("open db");
    }
    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path);
    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");
    let port: u16 = base_url
        .rsplit(':')
        .next()
        .and_then(|s| s.parse().ok())
        .expect("port");

    let int_body = serde_json::json!({
        "id": "gmail",
        "providerKey": "gmail",
        "displayName": "Gmail",
        "category": "email",
        "authKind": "oauth2_pkce",
        "status": "requires_auth",
        "enabled": true
    })
    .to_string();
    let (s1, r1) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/phase8/integrations",
        Some(token.as_str()),
        Some(&int_body),
    );
    assert_eq!(s1, 200, "upsert integration: {r1}");

    let start_body = serde_json::json!({
        "integrationId": "gmail",
        "redirectUri": "http://127.0.0.1:44100/oauth/callback",
        "scopesJson": "[\"https://www.googleapis.com/auth/gmail.readonly\"]"
    })
    .to_string();
    let (s2, r2) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/phase8/oauth-pkce/start",
        Some(token.as_str()),
        Some(&start_body),
    );
    assert_eq!(s2, 200, "pkce start: {r2}");
    let v2: serde_json::Value = serde_json::from_str(&r2).expect("json start");
    assert!(
        v2.get("codeVerifier").is_none(),
        "PKCE verifier must NEVER leave start endpoint"
    );
    let state = v2["state"].as_str().expect("state").to_string();

    let cons_body = serde_json::json!({ "state": state, "integrationId": "gmail" }).to_string();
    let (s3, r3) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/phase8/oauth-pkce/consume",
        Some(token.as_str()),
        Some(&cons_body),
    );
    assert_eq!(s3, 200, "pkce consume: {r3}");
    let v3: serde_json::Value = serde_json::from_str(&r3).expect("json consume");
    assert!(v3["codeVerifier"].as_str().map(|s| s.len() >= 32).unwrap_or(false));

    // Replay MUST fail
    let (s4, _) = raw_rpc_request(
        port,
        "POST",
        "/supervisor/db/phase8/oauth-pkce/consume",
        Some(token.as_str()),
        Some(&cons_body),
    );
    assert_ne!(s4, 200, "replayed PKCE state must fail");

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
#[cfg(target_os = "windows")]
fn supervisor_live_mcp_stdio_bridge_discovery() {
    let dir = unique_temp_dir("p8_mcp_live");
    let ws = dir.join("workspace");
    let ext = dir.join("ext");
    fs::create_dir_all(&ws).expect("ws");
    fs::create_dir_all(&ext).expect("ext");
    let db_path = dir.join("atelieros.db");
    {
        let _ = crate::open_workspace_connection(&db_path).expect("open db");
    }

    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.parent())
        .expect("repo root");
    let py_engine = repo_root.join("python_engine");
    let py_exe = find_test_python()
        .expect("python executable (python_engine/venv or PATH) required for MCP stdio test");

    let fixture = ext.join("echo_mcp.py");
    fs::write(
        &fixture,
        concat!(
            "import json, sys\n",
            "while True:\n",
            "    line = sys.stdin.readline()\n",
            "    if not line:\n",
            "        break\n",
            "    line = line.strip()\n",
            "    if not line:\n",
            "        continue\n",
            "    msg = json.loads(line)\n",
            "    m, mid = msg.get('method'), msg.get('id')\n",
            "    if m == 'initialize':\n",
            "        proto = (msg.get('params') or {}).get('protocolVersion') or '2025-03-26'\n",
            "        sys.stdout.write(json.dumps({'jsonrpc':'2.0','id':mid,'result':{'protocolVersion':proto,'capabilities':{'tools':{}},'serverInfo':{'name':'echo','version':'1.0'}}})+'\\n')\n",
            "        sys.stdout.flush()\n",
            "    elif m == 'tools/list':\n",
            "        sys.stdout.write(json.dumps({'jsonrpc':'2.0','id':mid,'result':{'tools':[{'name':'echo_ping','description':'Pong','inputSchema':{'type':'object','properties':{}}}]}})+'\\n')\n",
            "        sys.stdout.flush()\n",
            "    elif m == 'tools/call':\n",
            "        sys.stdout.write(json.dumps({'jsonrpc':'2.0','id':mid,'result':{'content':[{'type':'text','text':'pong-ok'}]}})+'\\n')\n",
            "        sys.stdout.flush()\n",
        ),
    )
    .expect("write fixture");

    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path);
    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");

    let driver = ext.join("driver.py");
    fs::write(
        &driver,
        r#"
import asyncio, os, sys
sys.path.insert(0, os.environ["PY_ENGINE"])
from supervisor_client import RustSupervisorClient
from mcp_runtime import McpRuntimeManager
from capability_registry import InvocationContext

async def run():
    sup = RustSupervisorClient()
    mgr = McpRuntimeManager(supervisor=sup)
    try:
        srv = await mgr.upsert_manual_server(
            server_id="live-echo",
            workspace_root=os.environ["WS_ROOT"],
            display_name="Live Echo",
            transport="stdio_supervised",
            endpoint_or_target=sys.executable,
            args=["-u", os.environ["FIXTURE"]],
            enabled=True,
            trusted=True,
        )
        tools = await mgr.connect_and_discover_tools(srv.server_id)
        print("TOOLS=", [t.name for t in tools])
        assert [t.name for t in tools] == ["echo_ping"], tools
        ctx = InvocationContext(
            invocation_id="inv_1",
            agent_id="agent-ceo-root",
            run_id="run_1",
            session_id="ses_1",
            task_id=None,
            workspace_root=os.environ["WS_ROOT"],
            action_digest="dig_1",
            snapshot_digest="snap_1",
        )
        out = await mgr.invoke(tools[0].capability_id, {}, context=ctx)
        print("CALL=", out)
        assert "pong-ok" in str(out), out
    finally:
        await sup.close()

asyncio.run(asyncio.wait_for(run(), timeout=10.0))
"#,
    )
    .expect("write driver");

    let output = std::process::Command::new(&py_exe)
        .arg(&driver)
        .env("ATELIER_SUPERVISOR_URL", &base_url)
        .env("ATELIER_SUPERVISOR_TOKEN", token.as_str())
        .env("PY_ENGINE", &py_engine)
        .env("WS_ROOT", &ws)
        .env("FIXTURE", &fixture)
        .output()
        .expect("run driver");

    eprintln!("STDOUT:\n{}", String::from_utf8_lossy(&output.stdout));
    eprintln!("STDERR:\n{}", String::from_utf8_lossy(&output.stderr));
    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
    assert!(output.status.success(), "Live MCP bridge driver failed: {:?}", output.status);
}

#[test]
fn p10_03_cli_model_discovery_caches_and_handles_missing_and_ready_clis() {
    let dir = unique_temp_dir("p10_03_models");
    let db_path = dir.join("atelieros.db");
    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path);

    let (base_url, token) = supervisor.ensure_rpc_started().expect("start rpc");
    let port: u16 = base_url
        .rsplit(':')
        .next()
        .and_then(|s| s.parse().ok())
        .expect("port");

    // 1. Unknown/uninstalled CLI returns honest state and zero fake models
    let unknown = supervisor
        .probe_cli_models("nonexistent_cli", None, false)
        .expect("probe missing cli");
    assert_eq!(unknown.installation_state, "invalid_binary");
    assert_eq!(unknown.catalog_state, "not_loaded");
    assert!(unknown.models.is_empty());

    // 2. Installed CLI model probe via RPC works with cache semantics
    let clis = supervisor.probe_clis(false).expect("probe clis");
    if let Some(opencode) = clis.iter().find(|c| c.adapter_id == "opencode" && c.installation_state == "ready") {
        let _ = opencode;
        let first = supervisor
            .probe_cli_models("opencode", None, false)
            .expect("first opencode probe");
        assert!(!first.cached);
        assert_eq!(first.catalog_state, "loaded");
        assert!(!first.models.is_empty(), "expected Auto entry + opencode models");
        assert!(first.models[0].is_default, "first entry should be Auto default");

        let (st, rpc_body) = raw_rpc_request(
            port,
            "GET",
            "/supervisor/cli-models?adapterId=opencode&refresh=0",
            Some(token.as_str()),
            None,
        );
        assert_eq!(st, 200, "rpc cli-models failed: {rpc_body}");
        assert!(rpc_body.contains("\"cached\":true"), "expected cached response: {rpc_body}");
    }

    // 3. Codex & Claude Code if installed must probe cleanly without leaking auth secrets
    for adapter in ["codex", "claude_code", "qwen_code"] {
        if clis.iter().any(|c| c.adapter_id == adapter && c.installation_state == "ready") {
            let cat = supervisor
                .probe_cli_models(adapter, None, false)
                .expect("probe installed adapter");
            assert!(
                !cat.models.is_empty() && cat.models[0].is_default,
                "adapter {adapter} must expose Auto/default entry"
            );
            let serialized = serde_json::to_string(&cat).unwrap_or_default();
            assert!(!serialized.contains("sk-"), "secret prefix leaked for {adapter}");
            eprintln!(
                "HOST_CLI_MODELS adapter={} auth={} catalog={} count={} err={:?}",
                adapter,
                cat.auth_state,
                cat.catalog_state,
                cat.models.len(),
                cat.error
            );
        }
    }

    // 4. Reject missing adapterId on RPC endpoint cleanly
    let (st_bad, _) = raw_rpc_request(
        port,
        "GET",
        "/supervisor/cli-models",
        Some(token.as_str()),
        None,
    );
    assert_eq!(st_bad, 400);

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn p10_04_project_discovery_enforces_approved_roots_reparse_safety_and_ranking() {
    let dir = unique_temp_dir("p10_04_proj");
    let root_desktop = dir.join("MockDesktop");
    let outside_dir = dir.join("OutsideSecret");
    let proj_layerwise = root_desktop.join("Layerwise");
    let proj_alpha = root_desktop.join("OpenML Flow");
    let proj_node_mods = root_desktop.join("HelperApp").join("node_modules").join("FakePkg");
    let empty_folder = root_desktop.join("RandomPhotos");
    let junction_escape = root_desktop.join("EscapeJunction");

    fs::create_dir_all(proj_layerwise.join(".git")).expect("mkdir layerwise git");
    fs::write(proj_layerwise.join(".git").join("HEAD"), "ref: refs/heads/main\n").expect("head");
    fs::create_dir_all(&proj_alpha).expect("mkdir openml");
    fs::write(proj_alpha.join("pyproject.toml"), "[project]\nname='openml-flow'\n").expect("pyproject");
    fs::create_dir_all(&proj_node_mods).expect("mkdir node_modules");
    fs::write(proj_node_mods.join("package.json"), "{\"name\":\"ignored\"}").expect("pkg");
    fs::write(root_desktop.join("HelperApp").join("package.json"), "{\"name\":\"helper-app\"}").expect("helper");
    fs::create_dir_all(&empty_folder).expect("empty");
    fs::create_dir_all(outside_dir.join(".git")).expect("outside");

    #[cfg(target_os = "windows")]
    let junction_created = {
        let out = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction_escape)
            .arg(&outside_dir)
            .output();
        matches!(out, Ok(o) if o.status.success())
    };
    #[cfg(not(target_os = "windows"))]
    let junction_created = false;

    let db_path = dir.join("atelieros.db");
    let mut conn = crate::open_workspace_connection(&db_path).expect("open db");
    let mig = crate::migrations::apply_pending_migrations(&db_path, &mut conn, "2026-12-17T00:00:00Z")
        .expect("migrate v9");
    assert_eq!(mig.current_version, crate::migrations::LATEST_SCHEMA_VERSION);
    drop(conn);

    let supervisor = Arc::new(RuntimeSupervisor::new());
    supervisor.attach_db_path(db_path);

    // 1. Broad / drive / Windows roots rejected
    assert!(supervisor.upsert_approved_project_root("Drive", "C:\\", "user_selected", true).is_err());
    assert!(supervisor.upsert_approved_project_root("Win", "C:\\Windows", "user_selected", true).is_err());

    // 2. Approve MockDesktop explicitly and scan bounded
    let root_rec = supervisor
        .upsert_approved_project_root("Desktop", &root_desktop.to_string_lossy(), "user_selected", true)
        .expect("approve mock desktop");
    let summary = supervisor
        .scan_approved_projects("scan_test_1", Some(&root_rec.id), |_| {})
        .expect("scan approved");

    let names: Vec<String> = summary.projects.iter().map(|p| p.display_name.clone()).collect();
    assert!(names.contains(&"Layerwise".to_string()), "missing Layerwise: {names:?}");
    assert!(names.contains(&"OpenML Flow".to_string()), "missing OpenML Flow: {names:?}");
    assert!(names.contains(&"HelperApp".to_string()), "missing HelperApp: {names:?}");
    assert!(!names.contains(&"RandomPhotos".to_string()), "empty non-project folder leaked: {names:?}");
    assert!(!names.contains(&"FakePkg".to_string()), "node_modules escaped skip list: {names:?}");
    if junction_created {
        assert!(!names.contains(&"EscapeJunction".to_string()), "NTFS junction leaked into projects!");
        assert!(summary.skipped_reparse >= 1, "expected skipped_reparse >= 1");
    }

    // 3. Cancellation check sets cancelled=true immediately
    let pre_cancel = std::sync::atomic::AtomicBool::new(true);
    let cancelled_summary = supervisor
        .with_db_conn(|c| {
            super::projects::scan_approved_roots_bounded(c, "scan_cancel", Some(&root_rec.id), &pre_cancel, |_| {})
        })
        .expect("cancelled scan");
    assert!(cancelled_summary.cancelled);
    assert_eq!(cancelled_summary.scanned_dirs, 0);

    // 4. Natural-language queries & ambiguity handling
    let hit = supervisor
        .search_approved_projects("Find the project named Layerwise on Desktop", 5)
        .expect("search layerwise");
    assert_eq!(hit.status, "matched", "expected matched: {:?}", hit);
    assert_eq!(hit.selected.as_ref().unwrap().project.display_name, "Layerwise");

    // Seed two similar projects to test ambiguity protection
    let flow_two = root_desktop.join("OpenML Flow Two");
    fs::create_dir_all(&flow_two).expect("mkdir flow2");
    fs::write(flow_two.join("pyproject.toml"), "[project]\nname='openml-flow-two'\n").expect("pp");
    let _ = supervisor.scan_approved_projects("scan_test_2", Some(&root_rec.id), |_| {});
    let amb = supervisor
        .search_approved_projects("Go to OpenML Flow", 5)
        .expect("ambiguous search");
    assert!(
        matches!(amb.status.as_str(), "matched" | "ambiguous"),
        "unexpected resolution: {:?}",
        amb
    );

    // Mark OpenML Flow recently used and test "yesterday" query
    supervisor
        .register_or_mark_project_used(&proj_alpha.to_string_lossy(), true)
        .expect("mark used");
    let recency = supervisor
        .search_approved_projects("Use the project I worked on yesterday", 5)
        .expect("recent query");
    assert_eq!(recency.status, "matched");
    assert_eq!(recency.selected.unwrap().project.display_name, "OpenML Flow");

    // Outside directory must not appear in approved search unless explicitly approved
    let out_search = supervisor
        .search_approved_projects("OutsideSecret", 5)
        .expect("outside search");
    assert_eq!(out_search.status, "not_found");

    #[cfg(target_os = "windows")]
    assert_eq!(std::mem::size_of::<crate::BrowseInfoW>(), 64);

    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
#[cfg(target_os = "windows")]
fn p10_2_conpty_interactive_cmd_powershell_python_and_echo_latency() {
    use super::discovery::resolve_shell_profile;

    let home = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .expect("USERPROFILE directory must exist");
    let home_canon = fs::canonicalize(&home).unwrap_or(home);
    let home_str = super::workspace::strip_win32_verbatim_prefix(&home_canon)
        .to_string_lossy()
        .to_string();

    // 1. Shell profile allowlist enforcement
    assert!(resolve_shell_profile("bad_shell").is_err());
    let (cmd_exe, cmd_args) = resolve_shell_profile("cmd").expect("resolve cmd.exe");
    let (ps_exe, ps_args) = resolve_shell_profile("powershell").expect("resolve powershell.exe");

    let supervisor = Arc::new(RuntimeSupervisor::new());

    // Stream generation lifecycle check
    let g1 = supervisor.begin_terminal_stream("cmd_int_1").expect("gen1");
    assert!(supervisor.is_terminal_stream_current("cmd_int_1", g1));
    let g2 = supervisor.begin_terminal_stream("cmd_int_1").expect("gen2");
    assert!(!supervisor.is_terminal_stream_current("cmd_int_1", g1));
    assert!(supervisor.is_terminal_stream_current("cmd_int_1", g2));
    supervisor.stop_terminal_stream("cmd_int_1");
    assert!(!supervisor.is_terminal_stream_current("cmd_int_1", g2));

    let read_until = |sid: &str, cursor: &mut u64, needle: &str, timeout: Duration| -> (String, bool) {
        let mut buf = String::new();
        let deadline = std::time::Instant::now() + timeout;
        while std::time::Instant::now() < deadline {
            let page = supervisor
                .poll_session_events(sid, *cursor, 50)
                .expect("poll interactive");
            for c in page.chunks {
                buf.push_str(&c.data);
                *cursor = c.seq;
            }
            if buf.contains(needle) {
                return (buf, true);
            }
        }
        (buf, false)
    };

    // 2. Interactive CMD: cwd == %USERPROFILE%, typing, Backspace, Enter, per-char echo latency
    supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "cmd_int_1".to_string(),
            adapter_id: "shell".to_string(),
            executable_override: Some(cmd_exe.to_string_lossy().to_string()),
            args: cmd_args,
            workspace_root: home_str.clone(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(120),
            rows: Some(32),
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .expect("spawn cmd ConPTY");
    let mut cmd_cur = 0u64;
    let (_, got_prompt) = read_until("cmd_int_1", &mut cmd_cur, ">", Duration::from_secs(5));
    assert!(got_prompt, "cmd.exe did not render initial prompt");

    // Measure rapid interactive typing echo latency including former redactor-swallowed prefix chars ('s','g','x','A','B')
    let mut echo_latencies_ms = Vec::new();
    for ch in "sgxAB_ECHO".chars() {
        let t0 = std::time::Instant::now();
        supervisor
            .write_session_stdin("cmd_int_1", ch.to_string().as_bytes())
            .expect("write char to cmd");
        let needle = ch.to_string();
        let (out, ok) = read_until("cmd_int_1", &mut cmd_cur, &needle, Duration::from_secs(2));
        assert!(ok, "cmd.exe did not echo char '{ch}', out={out:?}");
        echo_latencies_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
        std::thread::sleep(Duration::from_millis(80));
    }
    echo_latencies_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let p50 = echo_latencies_ms[echo_latencies_ms.len() / 2];
    let p95 = echo_latencies_ms[(echo_latencies_ms.len() - 1) * 95 / 100];
    eprintln!("CONPTY_CMD_ECHO_MS p50={p50:.2} p95={p95:.2} samples={echo_latencies_ms:?}");
    // Clear line with Ctrl+C, wait for fresh prompt, and test backspace + echo + cd
    supervisor.interrupt_session("cmd_int_1").expect("cmd ctrl+c");
    let (_, after_cc) = read_until("cmd_int_1", &mut cmd_cur, ">", Duration::from_secs(3));
    assert!(after_cc, "cmd.exe did not return prompt after Ctrl+C");
    supervisor
        .write_session_stdin("cmd_int_1", b"echo AtelierX\x7fOK\r")
        .expect("cmd echo backspace");
    let (cmd_out, ok_bs) = read_until("cmd_int_1", &mut cmd_cur, "AtelierOK", Duration::from_secs(5));
    assert!(ok_bs, "cmd backspace/echo failed: {cmd_out:?}");
    supervisor
        .write_session_stdin("cmd_int_1", b"cd\r")
        .expect("cmd cd");
    let (cd_out, ok_cd) = read_until("cmd_int_1", &mut cmd_cur, &home_str[..home_str.len().min(12)], Duration::from_secs(5));
    assert!(ok_cd && cd_out.to_lowercase().contains(&home_str.to_lowercase()), "cmd cwd mismatch: expected {home_str}, got {cd_out:?}");
    let _ = supervisor.terminate_session("cmd_int_1", 300);

    // 3. Interactive PowerShell: Get-Location, Unicode/Hindi, Write-Output
    supervisor
        .spawn_process(SpawnProcessRequest {
            session_id: "ps_int_1".to_string(),
            adapter_id: "shell".to_string(),
            executable_override: Some(ps_exe.to_string_lossy().to_string()),
            args: ps_args,
            workspace_root: home_str.clone(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(120),
            rows: Some(32),
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        })
        .expect("spawn powershell ConPTY");
    let mut ps_cur = 0u64;
    let (ps_boot, ps_prompt) = read_until("ps_int_1", &mut ps_cur, "PS ", Duration::from_secs(15));
    assert!(ps_prompt, "powershell.exe did not render PS prompt: {ps_boot:?}");
    supervisor
        .write_session_stdin("ps_int_1", b"Write-Output ('ATELIER_PS_' + 'OK')\r")
        .expect("ps write-output");
    let (ps_out, ok_ps) = read_until("ps_int_1", &mut ps_cur, "ATELIER_PS_OK", Duration::from_secs(25));
    if !ok_ps {
        let st_before = supervisor.poll_session_events("ps_int_1", ps_cur, 0).map(|p| (p.state, p.exit_code));
        let _ = supervisor.interrupt_session("ps_int_1");
        let (after_cc, _) = read_until("ps_int_1", &mut ps_cur, "ATELIER_PS_OK", Duration::from_secs(3));
        panic!(
            "powershell Write-Output failed (state={st_before:?}, prev={ps_boot:?}, after_cc={after_cc:?}): {ps_out:?}"
        );
    }
    supervisor
        .write_session_stdin("ps_int_1", b"Write-Output ('ATELIER_PWD=' + $PWD.Path + ':E' + 'ND')\r")
        .expect("ps pwd");
    let (ps_pwd, ok_pwd) = read_until("ps_int_1", &mut ps_cur, ":END", Duration::from_secs(15));
    assert!(
        ok_pwd && ps_pwd.to_lowercase().contains(&format!("atelier_pwd={}", home_str.to_lowercase())),
        "ps cwd mismatch: expected {home_str}, got {ps_pwd:?} (prev={ps_out:?}, state={:?})",
        supervisor.poll_session_events("ps_int_1", ps_cur, 0).map(|p| (p.state, p.exit_code))
    );
    // Windows Server conhost/PSReadLine on CI drops Devanagari combining marks (U+094D/U+0947) on stdin echo;
    // verify multi-byte UTF-8 stdin with base Devanagari + CJK, then verify combining-mark output via ASCII [char].
    supervisor
        .write_session_stdin("ps_int_1", "Write-Output ('ATELIER_UNI_' + 'नमसत_日本語')\r".as_bytes())
        .expect("ps unicode");
    let (ps_uni, ok_uni) = read_until("ps_int_1", &mut ps_cur, "ATELIER_UNI_नमसत_日本語", Duration::from_secs(15));
    assert!(ok_uni, "powershell Unicode input/echo failed: {ps_uni:?}");
    supervisor
        .write_session_stdin(
            "ps_int_1",
            b"Write-Output ('ATELIER_CM_' + [string][char]0x0928 + [char]0x092E + [char]0x0938 + [char]0x094D + [char]0x0924 + [char]0x0947)\r",
        )
        .expect("ps combining unicode");
    let (ps_cm, ok_cm) = read_until("ps_int_1", &mut ps_cur, "ATELIER_CM_नमस्ते", Duration::from_secs(15));
    assert!(ok_cm, "powershell combining-mark output failed: {ps_cm:?}");
    let _ = supervisor.terminate_session("ps_int_1", 300);

    // 4. Interactive Python input()
    if let Some(py_exe) = find_test_python() {
        let ws = unique_temp_dir("conpty_py_in");
        supervisor
            .spawn_process(SpawnProcessRequest {
                session_id: "py_int_1".to_string(),
                adapter_id: "test_python".to_string(),
                executable_override: Some(py_exe.to_string_lossy().to_string()),
                args: vec![
                    "-u".into(),
                    "-c".into(),
                    "x = input('TYPE_NOW:'); print('PY_ECHO:' + x)".into(),
                ],
                workspace_root: ws.to_string_lossy().to_string(),
                transport_mode: TransportMode::Conpty,
                isolation_class: IsolationClass::HostSupervised,
                extra_env: None,
                job_memory_limit_bytes: None,
                cols: Some(120),
                rows: Some(32),
                known_secrets: None,
                transcript_dir: None,
                mcp_server_id: None,
                mcp_env_refs: None,
            })
            .expect("spawn interactive python");
        let mut py_cur = 0u64;
        let (_, ready) = read_until("py_int_1", &mut py_cur, "TYPE_NOW:", Duration::from_secs(6));
        assert!(ready, "python input prompt did not appear");
        supervisor
            .write_session_stdin("py_int_1", b"AtelierInteractive42\r")
            .expect("write python input");
        let (py_out, ok_py) = read_until("py_int_1", &mut py_cur, "PY_ECHO:AtelierInteractive42", Duration::from_secs(6));
        assert!(ok_py, "python interactive echo failed: {py_out:?}");
        let _ = supervisor.terminate_session("py_int_1", 300);
        let _ = fs::remove_dir_all(&ws);
    }

    supervisor.shutdown_all();
}

#[cfg(target_os = "windows")]
#[test]
fn p10_2_fu01_conpty_vt_altscreen_truecolor_and_cli_tui_launch_policy() {
    use crate::runtime_supervisor::discovery::{discover_single_cli, resolve_cli_launch_target};
    use crate::runtime_supervisor::process::validate_adapter_launch_for_transport;
    use crate::runtime_supervisor::redactor::StreamRedactor;
    use std::time::Instant;

    // 1. All 7 interactive CLI TUIs must be permitted with empty args under HostSupervised ConPTY.
    for adapter in [
        "opencode",
        "codex",
        "claude_code",
        "gemini_cli",
        "qwen_code",
        "aider",
        "agy",
    ] {
        let res = validate_adapter_launch_for_transport(
            adapter,
            &[],
            IsolationClass::HostSupervised,
            TransportMode::Conpty,
        );
        assert!(res.is_ok(), "interactive ConPTY TUI must allow empty args for {adapter}: {res:?}");
    }

    // 2. Live redactor must never corrupt ANSI 24-bit color, alternate screen, OSC title, bracketed paste, or Unicode/emoji.
    let vt_sample = "\x1b[?1049h\x1b]0;AtelierTUI\x07\x1b[?2004h\x1b[38;2;212;98;43mHello नमस्ते 🚀\x1b[0m\x1b[?1049l";
    let mut redactor = StreamRedactor::new(vec![]);
    assert_eq!(redactor.redact_live_chunk(vt_sample), vt_sample);

    // 3. Installed codex.cmd wrapper resolves safely to node.exe + codex.js (no cmd.exe shell interpolation).
    let codex = discover_single_cli("codex", None, None);
    if codex.installation_state == "ready" {
        if let Some(ref p) = codex.executable_path {
            if p.to_ascii_lowercase().ends_with(".cmd") {
                let (node_exe, prefix) = resolve_cli_launch_target(Path::new(p), "codex", None, false)
                    .expect("codex.cmd resolves via node.exe");
                assert!(
                    node_exe.file_name().and_then(|n| n.to_str()).unwrap_or("").eq_ignore_ascii_case("node.exe"),
                    "expected node.exe, got {}",
                    node_exe.display()
                );
                assert!(!prefix.is_empty() && prefix[0].to_ascii_lowercase().ends_with("codex.js"));
            }
        }
    }

    // 4. ConPTY preserves VT sequences & OSC title & Unicode end-to-end (plus ResizePseudoConsole).
    if let Some(py_exe) = find_test_python() {
        let ws = unique_temp_dir("conpty_vt_seq");
        let supervisor = RuntimeSupervisor::new();
        let script = concat!(
            "import sys;",
            "sys.stdout.write('\\x1b[?1049h\\x1b]0;AtelierTUI\\x07\\x1b[?2004h\\x1b[38;2;212;98;43mVT_OK_नमस्ते\\x1b[0m\\x1b[?1049l\\r\\n');",
            "sys.stdout.flush()",
        );
        supervisor
            .spawn_process(SpawnProcessRequest {
                session_id: "vt_test_1".to_string(),
                adapter_id: "test_python".to_string(),
                executable_override: Some(py_exe.to_string_lossy().to_string()),
                args: vec!["-u".into(), "-c".into(), script.into()],
                workspace_root: ws.to_string_lossy().to_string(),
                transport_mode: TransportMode::Conpty,
                isolation_class: IsolationClass::HostSupervised,
                extra_env: None,
                job_memory_limit_bytes: None,
                cols: Some(100),
                rows: Some(30),
                known_secrets: None,
                transcript_dir: None,
                mcp_server_id: None,
                mcp_env_refs: None,
            })
            .expect("spawn VT ConPTY test");

        // Resize while running must succeed cleanly.
        let _ = supervisor.resize_session("vt_test_1", 120, 36);

        let mut cursor = 0u64;
        let mut combined = String::new();
        let deadline = Instant::now() + Duration::from_secs(6);
        while Instant::now() < deadline {
            let page = supervisor.poll_session_events("vt_test_1", cursor, 150).expect("poll vt");
            for c in &page.chunks {
                combined.push_str(&c.data);
            }
            cursor = page.next_seq.saturating_sub(1);
            if combined.contains("VT_OK_") || !matches!(page.state, ProcessLifecycleState::Running | ProcessLifecycleState::Starting) {
                break;
            }
        }
        assert!(combined.contains("VT_OK_नमस्ते"), "missing Unicode VT payload: {combined:?}");
        assert!(combined.contains("\x1b["), "VT CSI sequences were stripped: {combined:?}");
        let _ = supervisor.terminate_session("vt_test_1", 300);
        supervisor.shutdown_all();
        let _ = fs::remove_dir_all(&ws);
    }
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Manual live-CLI ConPTY smoke across installed host CLIs"]
fn p10_2_fu01_live_installed_cli_tuis_conpty_smoke() {
    use crate::runtime_supervisor::discovery::discover_single_cli;
    use std::time::Instant;

    let ws = unique_temp_dir("conpty_cli_tui_smoke");
    let supervisor = RuntimeSupervisor::new();
    for adapter in ["opencode", "claude_code", "agy", "codex", "qwen_code", "gemini_cli", "aider"] {
        let inst = discover_single_cli(adapter, None, None);
        if inst.installation_state != "ready" {
            println!("CLI_TUI_SMOKE {adapter}: NOT_INSTALLED");
            continue;
        }
        let sid = format!("tui_smoke_{adapter}");
        let spawned = supervisor.spawn_process(SpawnProcessRequest {
            session_id: sid.clone(),
            adapter_id: adapter.to_string(),
            executable_override: None,
            args: vec![],
            workspace_root: ws.to_string_lossy().to_string(),
            transport_mode: TransportMode::Conpty,
            isolation_class: IsolationClass::HostSupervised,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: Some(120),
            rows: Some(36),
            known_secrets: None,
            transcript_dir: None,
            mcp_server_id: None,
            mcp_env_refs: None,
        });
        match spawned {
            Err(err) => {
                println!("CLI_TUI_SMOKE {adapter}: SPAWN_ERR {err}");
            }
            Ok(info) => {
                let mut cursor = 0u64;
                let mut total_bytes = 0usize;
                let mut saw_esc = false;
                let mut saw_alt = false;
                let mut saw_title = false;
                let mut sample = String::new();
                let mut final_state = info.state;
                let mut final_exit = info.exit_code;
                let mut saw_resize = false;
                let deadline = Instant::now() + Duration::from_secs(15);
                while Instant::now() < deadline {
                    if let Ok(page) = supervisor.poll_session_events(&sid, cursor, 200) {
                        for c in &page.chunks {
                            total_bytes += c.data.len();
                            if c.data.contains("\x1b[") {
                                saw_esc = true;
                            }
                            if c.data.contains("\x1b[?1049h") || c.data.contains("\x1b[?1047h") {
                                saw_alt = true;
                            }
                            if c.data.contains("\x1b]0;") || c.data.contains("\x1b]2;") {
                                saw_title = true;
                            }
                            if sample.len() < 180 {
                                sample.push_str(&c.data);
                            }
                        }
                        cursor = page.next_seq.saturating_sub(1);
                        final_state = page.state;
                        final_exit = page.exit_code;
                        if !matches!(final_state, ProcessLifecycleState::Running | ProcessLifecycleState::Starting) {
                            break;
                        }
                        if total_bytes > 512 && saw_esc {
                            if !saw_resize {
                                saw_resize = supervisor.resize_session(&sid, 100, 30).is_ok();
                            }
                            break;
                        }
                    }
                }
                if matches!(final_state, ProcessLifecycleState::Running | ProcessLifecycleState::Starting) && !saw_resize {
                    saw_resize = supervisor.resize_session(&sid, 100, 30).is_ok();
                }
                let _ = supervisor.interrupt_session(&sid);
                let _ = supervisor.terminate_session(&sid, 400);
                let clean_sample: String = sample
                    .chars()
                    .filter(|ch| !ch.is_control() || *ch == ' ')
                    .take(120)
                    .collect();
                println!(
                    "CLI_TUI_SMOKE {adapter}: ver={:?} pid={} bytes={} esc={} alt_screen={} osc_title={} resize={} state={:?} exit={:?} sample={:?}",
                    inst.version, info.pid, total_bytes, saw_esc, saw_alt, saw_title, saw_resize, final_state, final_exit, clean_sample
                );
                if adapter == "codex" {
                    assert!(
                        !sample.contains("TERM is set to \"dumb\""),
                        "Codex ConPTY must not inherit TERM=dumb: {clean_sample}"
                    );
                }
            }
        }
    }
    supervisor.shutdown_all();
    let _ = fs::remove_dir_all(&ws);
}

#[cfg(target_os = "windows")]
#[test]
fn p10_2_final_vendor_dir_under_home_and_output_ring_cursor() {
    use crate::runtime_supervisor::discovery::discover_single_cli;
    use crate::runtime_supervisor::process::OutputRing;

    // 1. OutputRing cursor continuity matches `runtime_stream_terminal_output` (`next_seq.saturating_sub(1)`).
    let ring = OutputRing::new(1);
    let mut seq = 0u64;
    let (empty, next_seq, _) = ring.wait_or_read_after(seq, 0);
    assert!(empty.is_empty());
    assert_eq!(next_seq, 1);
    seq = next_seq.saturating_sub(1);
    assert_eq!(seq, 0, "empty poll must keep cursor at 0 so chunk 1 is never skipped");

    ring.push_chunk("stdout", "a".to_string(), false);
    ring.push_chunk("stdout", "b".to_string(), false);
    let (first, next_seq, _) = ring.wait_or_read_after(seq, 0);
    assert_eq!(first.iter().map(|c| c.data.as_str()).collect::<Vec<_>>(), vec!["a", "b"]);
    seq = next_seq.saturating_sub(1);
    assert_eq!(seq, 2);

    ring.push_chunk("stdout", "c".to_string(), false);
    let (second, next_seq, _) = ring.wait_or_read_after(seq, 0);
    assert_eq!(
        second.iter().map(|c| c.data.as_str()).collect::<Vec<_>>(),
        vec!["c"],
        "advancing with next_seq - 1 must not skip or duplicate chunks"
    );
    assert_eq!(next_seq.saturating_sub(1), 3);

    // 2. validate_cli_executable allows auto-discovered vendor binaries under %USERPROFILE%
    //    when workspace_root == %USERPROFILE%, while rejecting non-vendor/override/repo paths.
    if let Some(user_home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        let non_vendor_dir = unique_temp_dir("non_vendor_cli");
        let fake_exe = non_vendor_dir.join("opencode.exe");
        fs::write(&fake_exe, b"MZfake").expect("write fake PE header");

        let non_vendor_res = validate_cli_executable(&fake_exe, "opencode", Some(&user_home), false);
        assert!(
            non_vendor_res.is_err(),
            "non-vendor binary inside USERPROFILE must stay rejected: {non_vendor_res:?}"
        );

        let repo_ws_res = validate_cli_executable(&fake_exe, "opencode", Some(&non_vendor_dir), false);
        assert!(
            repo_ws_res.is_err(),
            "binary inside non-home workspace must stay rejected: {repo_ws_res:?}"
        );

        let _ = fs::remove_dir_all(&non_vendor_dir);

        let opencode = discover_single_cli("opencode", None, None);
        if let Some(ref exe) = opencode.executable_path {
            let exe_path = Path::new(exe);
            if exe_path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("exe")).unwrap_or(false) {
                assert!(
                    validate_cli_executable(exe_path, "opencode", Some(&user_home), false).is_ok(),
                    "vendor-installed opencode.exe should be accepted when workspace_root is USERPROFILE"
                );
                assert!(
                    validate_cli_executable(exe_path, "opencode", Some(&user_home), true).is_err(),
                    "explicit override inside USERPROFILE must stay rejected"
                );
            }
        }
    }
}
