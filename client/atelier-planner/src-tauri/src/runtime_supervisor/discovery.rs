use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::environment::build_minimal_child_env;
use super::workspace::{is_same_or_descendant_path, strip_win32_verbatim_prefix};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInstallation {
    pub adapter_id: String,
    pub display_name: String,
    pub executable_path: Option<String>,
    pub version: Option<String>,
    pub supported_protocols: Vec<String>,
    pub supported_modes: Vec<String>,
    pub installation_state: String,
    pub binary_source: String,
    pub install_hint: Option<String>,
}

struct CliSpec {
    adapter_id: &'static str,
    display_name: &'static str,
    binary_names: &'static [&'static str],
    supported_protocols: &'static [&'static str],
    supported_modes: &'static [&'static str],
    version_args: &'static [&'static str],
    install_hint: &'static str,
}

const CLI_SPECS: &[CliSpec] = &[
    CliSpec {
        adapter_id: "opencode",
        display_name: "OpenCode",
        binary_names: &["opencode.exe"],
        supported_protocols: &["acp", "ndjson"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install OpenCode desktop/CLI (`https://opencode.ai/docs/cli/`), or configure an explicit verified executable path.",
    },
    CliSpec {
        adapter_id: "gemini_cli",
        display_name: "Gemini CLI",
        binary_names: &["gemini.exe"],
        supported_protocols: &["acp"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Gemini CLI (`https://google-gemini.github.io/gemini-cli/docs/`), or configure a verified executable path.",
    },
    CliSpec {
        adapter_id: "agy",
        display_name: "Antigravity CLI (agy)",
        binary_names: &["agy.exe", "agy.EXE"],
        supported_protocols: &["acp", "stream_json"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Antigravity CLI (`https://antigravity.google/docs/cli/`), or configure an explicit verified executable path.",
    },
];

fn spec_for_adapter(adapter_id: &str) -> Option<&'static CliSpec> {
    CLI_SPECS.iter().find(|s| s.adapter_id == adapter_id)
}

fn has_pe_mz_magic(path: &Path) -> bool {
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut header = [0_u8; 2];
    f.read_exact(&mut header).is_ok() && &header == b"MZ"
}

/// Validates an executable path strictly:
/// - must be an existing canonicalized `.exe` PE binary
/// - must NOT sit inside the current working directory or active untrusted workspace root
/// - filename must match adapter allowlist unless `is_explicit_override` is true
pub fn validate_cli_executable(
    raw_path: &Path,
    adapter_id: &str,
    workspace_root: Option<&Path>,
    is_explicit_override: bool,
) -> Result<PathBuf, String> {
    if !raw_path.is_absolute() {
        return Err(format!(
            "CLI executable '{}' must be an absolute path",
            raw_path.display()
        ));
    }

    let canon = std::fs::canonicalize(raw_path)
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("Executable '{}' does not exist or is unreadable: {e}", raw_path.display()))?;

    if !canon.is_file() {
        return Err(format!("Executable '{}' is not a file", canon.display()));
    }

    let ext_ok = canon
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("exe"))
        .unwrap_or(false);
    if !ext_ok {
        return Err(format!(
            "Executable '{}' rejected: only native .exe binaries are permitted",
            canon.display()
        ));
    }

    if !has_pe_mz_magic(&canon) {
        return Err(format!(
            "Executable '{}' rejected: invalid PE executable signature",
            canon.display()
        ));
    }

    if let Some(ws) = workspace_root {
        let ws_canon = std::fs::canonicalize(ws)
            .map(|p| strip_win32_verbatim_prefix(&p))
            .unwrap_or_else(|_| strip_win32_verbatim_prefix(ws));
        if is_same_or_descendant_path(&canon, &ws_canon) {
            return Err(format!(
                "Security policy rejected executable '{}' located inside workspace directory '{}'",
                canon.display(),
                ws_canon.display()
            ));
        }
    }

    if !is_explicit_override {
        let spec = spec_for_adapter(adapter_id)
            .ok_or_else(|| format!("Unknown adapter '{adapter_id}'"))?;
        let fname = canon
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| format!("Executable '{}' lacks filename", canon.display()))?;
        let allowed_name = spec
            .binary_names
            .iter()
            .any(|expected| fname.eq_ignore_ascii_case(expected));
        if !allowed_name {
            return Err(format!(
                "Executable filename '{fname}' does not match expected binary for '{adapter_id}'"
            ));
        }
    }

    Ok(canon)
}

fn known_install_dirs(adapter_id: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let userprofile = std::env::var_os("USERPROFILE").map(PathBuf::from);
    let localappdata = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);

    match adapter_id {
        "opencode" => {
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".opencode").join("bin"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("opencode"));
                dirs.push(la.join("Programs").join("opencode"));
            }
        }
        "agy" => {
            if let Some(ref la) = localappdata {
                dirs.push(la.join("agy").join("bin"));
                dirs.push(la.join("Programs").join("Antigravity"));
            }
        }
        "gemini_cli" => {
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".gemini").join("bin"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("gemini-cli"));
            }
        }
        _ => {}
    }

    if let Some(path_val) = std::env::var_os("PATH") {
        let cwd_canon = std::env::current_dir()
            .and_then(std::fs::canonicalize)
            .map(|p| strip_win32_verbatim_prefix(&p))
            .ok();

        for dir in std::env::split_paths(&path_val) {
            if !dir.is_absolute() {
                continue;
            }
            if let Ok(dir_canon) = std::fs::canonicalize(&dir) {
                let clean = strip_win32_verbatim_prefix(&dir_canon);
                if let Some(ref cwd) = cwd_canon {
                    if is_same_or_descendant_path(&clean, cwd) {
                        continue;
                    }
                }
                dirs.push(clean);
            }
        }
    }

    dirs
}

fn probe_cli_version(exe_path: &Path, args: &[&str]) -> Option<String> {
    let env_vars = build_minimal_child_env(None).ok()?;
    let mut cmd = Command::new(exe_path);
    cmd.args(args)
        .env_clear()
        .envs(env_vars)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = String::new();
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout.read_to_string(&mut out);
                }
                let trimmed = out.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.lines().next().unwrap_or(trimmed).trim().to_string());
                }
                let mut err = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut err);
                }
                if status.success() && !err.trim().is_empty() {
                    return Some(err.trim().lines().next().unwrap_or("").trim().to_string());
                }
                return None;
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

pub fn discover_single_cli(
    adapter_id: &str,
    explicit_override: Option<&Path>,
    workspace_root: Option<&Path>,
) -> RuntimeInstallation {
    let Some(spec) = spec_for_adapter(adapter_id) else {
        return RuntimeInstallation {
            adapter_id: adapter_id.to_string(),
            display_name: adapter_id.to_string(),
            executable_path: None,
            version: None,
            supported_protocols: vec![],
            supported_modes: vec![],
            installation_state: "invalid_binary".to_string(),
            binary_source: "none".to_string(),
            install_hint: Some("Unknown CLI adapter ID".to_string()),
        };
    };

    if let Some(override_path) = explicit_override {
        match validate_cli_executable(override_path, adapter_id, workspace_root, true) {
            Ok(valid) => {
                let version = probe_cli_version(&valid, spec.version_args);
                return RuntimeInstallation {
                    adapter_id: spec.adapter_id.to_string(),
                    display_name: spec.display_name.to_string(),
                    executable_path: Some(valid.to_string_lossy().to_string()),
                    version,
                    supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
                    supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
                    installation_state: "ready".to_string(),
                    binary_source: "explicit_override".to_string(),
                    install_hint: None,
                };
            }
            Err(err) => {
                return RuntimeInstallation {
                    adapter_id: spec.adapter_id.to_string(),
                    display_name: spec.display_name.to_string(),
                    executable_path: None,
                    version: None,
                    supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
                    supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
                    installation_state: "invalid_binary".to_string(),
                    binary_source: "explicit_override".to_string(),
                    install_hint: Some(err),
                };
            }
        }
    }

    for dir in known_install_dirs(adapter_id) {
        for bin_name in spec.binary_names {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                if let Ok(valid) = validate_cli_executable(&candidate, adapter_id, workspace_root, false) {
                    let version = probe_cli_version(&valid, spec.version_args);
                    let source = if candidate.to_string_lossy().contains("Users") {
                        "user_local_bin"
                    } else {
                        "allowlisted_path"
                    };
                    return RuntimeInstallation {
                        adapter_id: spec.adapter_id.to_string(),
                        display_name: spec.display_name.to_string(),
                        executable_path: Some(valid.to_string_lossy().to_string()),
                        version,
                        supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
                        supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
                        installation_state: "ready".to_string(),
                        binary_source: source.to_string(),
                        install_hint: None,
                    };
                }
            }
        }
    }

    RuntimeInstallation {
        adapter_id: spec.adapter_id.to_string(),
        display_name: spec.display_name.to_string(),
        executable_path: None,
        version: None,
        supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
        supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
        installation_state: "not_installed".to_string(),
        binary_source: "none".to_string(),
        install_hint: Some(spec.install_hint.to_string()),
    }
}

pub fn discover_all_clis(overrides: &HashMap<String, PathBuf>) -> Vec<RuntimeInstallation> {
    CLI_SPECS
        .iter()
        .map(|spec| {
            let override_path = overrides.get(spec.adapter_id).map(|p| p.as_path());
            discover_single_cli(spec.adapter_id, override_path, None)
        })
        .collect()
}
