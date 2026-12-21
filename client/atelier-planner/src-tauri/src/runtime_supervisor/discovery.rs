use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::migrations::current_utc_iso;
use super::environment::build_minimal_child_env;
use super::workspace::{is_same_or_descendant_path, strip_win32_verbatim_prefix};

fn default_auth_unknown() -> String {
    "unknown".to_string()
}

fn default_catalog_not_loaded() -> String {
    "not_loaded".to_string()
}

fn default_true() -> bool {
    true
}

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
    #[serde(default = "default_auth_unknown")]
    pub auth_state: String,
    #[serde(default)]
    pub auth_detail: Option<String>,
    #[serde(default = "default_catalog_not_loaded")]
    pub catalog_state: String,
    #[serde(default = "default_true")]
    pub supports_auto_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliDiscoveredModel {
    pub id: String,
    pub display_name: String,
    pub provider: String,
    pub adapter_id: String,
    pub discovery_source: String,
    pub project_scope: Option<String>,
    pub entitlement_status: String,
    pub is_default: bool,
    pub supports_reasoning_efforts: Vec<String>,
    pub description: Option<String>,
    pub limitation_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliModelCatalogResponse {
    pub adapter_id: String,
    pub display_name: String,
    pub installation_state: String,
    pub version: Option<String>,
    pub auth_state: String,
    pub auth_detail: Option<String>,
    pub catalog_state: String,
    pub discovery_source: String,
    pub project_scope: Option<String>,
    pub supports_auto_mode: bool,
    pub cached: bool,
    pub refreshed_at: String,
    pub error: Option<String>,
    pub limitation_note: Option<String>,
    pub models: Vec<CliDiscoveredModel>,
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
        adapter_id: "codex",
        display_name: "OpenAI Codex CLI",
        binary_names: &["codex.exe", "codex.cmd"],
        supported_protocols: &["app_server", "exec_json"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Codex CLI (`npm i -g @openai/codex`) and sign in with `codex login`.",
    },
    CliSpec {
        adapter_id: "claude_code",
        display_name: "Claude Code",
        binary_names: &["claude.exe", "claude.cmd"],
        supported_protocols: &["stream_json"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Claude Code (`https://claude.ai/code`) and sign in with `claude auth login`.",
    },
    CliSpec {
        adapter_id: "gemini_cli",
        display_name: "Gemini CLI",
        binary_names: &["gemini.exe", "gemini.cmd"],
        supported_protocols: &["acp", "stream_json"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Gemini CLI (`https://google-gemini.github.io/gemini-cli/docs/`), or configure a verified executable path.",
    },
    CliSpec {
        adapter_id: "qwen_code",
        display_name: "Qwen Code",
        binary_names: &["qwen.exe", "qwen.cmd"],
        supported_protocols: &["stream_json"],
        supported_modes: &["stdio_structured", "conpty"],
        version_args: &["--version"],
        install_hint: "Install Qwen Code (`npm i -g @qwen-code/qwen-code`) or configure ~/.qwen/settings.json.",
    },
    CliSpec {
        adapter_id: "aider",
        display_name: "Aider",
        binary_names: &["aider.exe"],
        supported_protocols: &["conpty"],
        supported_modes: &["conpty"],
        version_args: &["--version"],
        install_hint: "Install Aider (`https://aider.chat`) or configure a verified aider.exe override.",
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

const SHELL_SPEC: CliSpec = CliSpec {
    adapter_id: "shell",
    display_name: "Interactive Shell",
    binary_names: &["pwsh.exe", "powershell.exe", "cmd.exe"],
    supported_protocols: &["pty"],
    supported_modes: &["conpty"],
    version_args: &["--version"],
    install_hint: "Windows PowerShell (`powershell.exe`) or PowerShell 7 (`pwsh.exe`) must exist on PATH.",
};

fn spec_for_adapter(adapter_id: &str) -> Option<&'static CliSpec> {
    if adapter_id == "shell" {
        return Some(&SHELL_SPEC);
    }
    CLI_SPECS.iter().find(|s| s.adapter_id == adapter_id)
}

/// Resolves an allowlisted interactive Windows shell profile (`cmd`, `powershell`, `pwsh`) to `(canonical_exe, default_args)`.
#[cfg(target_os = "windows")]
pub fn resolve_shell_profile(profile: &str) -> Result<(PathBuf, Vec<String>), String> {
    let key = profile.trim().to_ascii_lowercase();
    let (candidates, default_args): (&[&str], Vec<String>) = match key.as_str() {
        "cmd" => (&["cmd.exe"], vec!["/K".to_string()]),
        "powershell" => (&["powershell.exe"], vec!["-NoLogo".to_string(), "-NoExit".to_string()]),
        "pwsh" => (&["pwsh.exe"], vec!["-NoLogo".to_string(), "-NoExit".to_string()]),
        "" | "auto" => (
            &["pwsh.exe", "powershell.exe", "cmd.exe"],
            Vec::new(),
        ),
        other => {
            return Err(format!(
                "Unsupported shellProfile '{other}'; allowed: auto, powershell, pwsh, cmd"
            ));
        }
    };

    for dir in known_install_dirs("shell") {
        for bin in candidates {
            let cand = dir.join(bin);
            if cand.is_file() {
                let canon = std::fs::canonicalize(&cand)
                    .map(|p| strip_win32_verbatim_prefix(&p))
                    .unwrap_or(cand);
                let args = if key.is_empty() || key == "auto" {
                    let fname = canon
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if fname == "cmd.exe" {
                        vec!["/K".to_string()]
                    } else {
                        vec!["-NoLogo".to_string(), "-NoExit".to_string()]
                    }
                } else {
                    default_args.clone()
                };
                return Ok((canon, args));
            }
        }
    }
    Err(format!(
        "Requested shell profile '{key}' executable was not found on PATH"
    ))
}

#[cfg(not(target_os = "windows"))]
pub fn resolve_shell_profile(_profile: &str) -> Result<(PathBuf, Vec<String>), String> {
    Err("Windows shell profiles require target_os = \"windows\"".to_string())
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
            let user_home_canon = std::env::var_os("USERPROFILE")
                .map(PathBuf::from)
                .map(|p| {
                    std::fs::canonicalize(&p)
                        .map(|c| strip_win32_verbatim_prefix(&c))
                        .unwrap_or_else(|_| strip_win32_verbatim_prefix(&p))
                });
            let ws_is_user_home = user_home_canon
                .as_ref()
                .map(|h| ws_canon.to_string_lossy().eq_ignore_ascii_case(&h.to_string_lossy()))
                .unwrap_or(false);
            let in_known_vendor_dir = !is_explicit_override
                && known_install_dirs(adapter_id).into_iter().any(|dir| {
                    let dir_canon = std::fs::canonicalize(&dir)
                        .map(|p| strip_win32_verbatim_prefix(&p))
                        .unwrap_or_else(|_| strip_win32_verbatim_prefix(&dir));
                    canon
                        .parent()
                        .map(|par| {
                            par.to_string_lossy()
                                .eq_ignore_ascii_case(&dir_canon.to_string_lossy())
                        })
                        .unwrap_or(false)
                });
            if !(ws_is_user_home && in_known_vendor_dir) {
                return Err(format!(
                    "Security policy rejected executable '{}' located inside workspace directory '{}'",
                    canon.display(),
                    ws_canon.display()
                ));
            }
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
        "codex" => {
            if let Some(ref appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
                dirs.push(appdata.join("npm"));
            }
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".local").join("bin"));
                dirs.push(home.join(".cargo").join("bin"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("codex"));
            }
        }
        "claude_code" => {
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".local").join("bin"));
            }
            if let Some(ref appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
                dirs.push(appdata.join("npm"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("claude-code"));
            }
        }
        "qwen_code" => {
            if let Some(ref appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
                dirs.push(appdata.join("npm"));
            }
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".local").join("bin"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("qwen-code"));
            }
        }
        "aider" => {
            if let Some(ref home) = userprofile {
                dirs.push(home.join(".local").join("bin"));
            }
            if let Some(ref appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
                dirs.push(appdata.join("Python").join("Scripts"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("Python"));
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
        "shell" => {
            if let Ok(sysroot) = std::env::var("SYSTEMROOT") {
                let root = PathBuf::from(sysroot);
                dirs.push(root.join("System32").join("WindowsPowerShell").join("v1.0"));
                dirs.push(root.join("System32"));
            }
            if let Ok(pf) = std::env::var("ProgramFiles") {
                dirs.push(PathBuf::from(pf).join("PowerShell").join("7"));
            }
        }
        "mcp_node" => {
            if let Ok(pf) = std::env::var("ProgramFiles") {
                dirs.push(PathBuf::from(pf).join("nodejs"));
            }
            if let Some(ref la) = localappdata {
                dirs.push(la.join("Programs").join("nodejs"));
            }
            if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
                dirs.push(appdata.join("nvm"));
                dirs.push(appdata.join("npm"));
            }
        }
        "mcp_python" => {
            if let Some(ref la) = localappdata {
                let py_base = la.join("Programs").join("Python");
                if let Ok(entries) = std::fs::read_dir(&py_base) {
                    for entry in entries.flatten() {
                        if entry.path().is_dir() {
                            dirs.push(entry.path());
                        }
                    }
                }
            }
            if let Some(ref up) = userprofile {
                dirs.push(up.join(".local").join("bin"));
                dirs.push(up.join(".cargo").join("bin"));
            }
        }
        _ => {}
    }

    if let Some(path_val) = std::env::var_os("PATH") {
        let cwd_canon = std::env::current_dir()
            .and_then(std::fs::canonicalize)
            .map(|p| strip_win32_verbatim_prefix(&p))
            .ok();

        for entry in std::env::split_paths(&path_val) {
            if !entry.is_absolute() {
                continue;
            }
            if let Ok(dir_canon) = std::fs::canonicalize(&entry) {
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

const FORBIDDEN_MCP_SHELL_COMMANDS: &[&str] = &[
    "cmd",
    "cmd.exe",
    "powershell",
    "powershell.exe",
    "pwsh",
    "pwsh.exe",
    "bash",
    "bash.exe",
    "sh",
    "sh.exe",
    "wscript",
    "wscript.exe",
    "cscript",
    "cscript.exe",
    "mshta",
    "mshta.exe",
    "rundll32",
    "rundll32.exe",
];

fn has_shell_metacharacters(raw: &str) -> bool {
    raw.chars().any(|c| {
        matches!(
            c,
            ';' | '&' | '|' | '`' | '<' | '>' | '$' | '%' | '\0' | '\r' | '\n'
        )
    })
}

fn is_outside_workspace(candidate: &Path, workspace_root: Option<&Path>) -> bool {
    let Some(ws) = workspace_root else {
        return true;
    };
    let ws_canon = std::fs::canonicalize(ws)
        .map(|p| strip_win32_verbatim_prefix(&p))
        .unwrap_or_else(|_| strip_win32_verbatim_prefix(ws));
    !is_same_or_descendant_path(candidate, &ws_canon)
}

/// Validates a local MCP stdio command cleanly without shell interpolation.
/// - Rejects shell interpreters and shell metacharacters.
/// - Converts `npx` / `npx.cmd` to direct `node.exe` + `npx-cli.js` execution without spawning `cmd.exe`.
/// - Enforces existing `.exe` PE binary located outside `workspace_root`.
pub fn validate_mcp_stdio_command(
    raw_command: &str,
    workspace_root: Option<&Path>,
) -> Result<(PathBuf, Vec<String>), String> {
    let trimmed = raw_command.trim();
    if trimmed.is_empty() {
        return Err("MCP stdio command must not be empty".to_string());
    }
    if has_shell_metacharacters(trimmed) {
        return Err(
            "MCP stdio command rejected: shell metacharacters are forbidden".to_string(),
        );
    }

    let file_part = Path::new(trimmed)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(trimmed)
        .to_ascii_lowercase();

    if FORBIDDEN_MCP_SHELL_COMMANDS.contains(&file_part.as_str()) {
        return Err(format!(
            "MCP stdio command '{trimmed}' rejected: interactive/script shells cannot be spawned as MCP servers"
        ));
    }

    if matches!(file_part.as_str(), "npx" | "npx.cmd" | "npx.exe") {
        let search_dirs = known_install_dirs("mcp_node");
        let mut node_exe: Option<PathBuf> = None;
        for dir in &search_dirs {
            let cand = dir.join("node.exe");
            if let Ok(valid) = validate_cli_executable(&cand, "mcp_stdio", workspace_root, true) {
                node_exe = Some(valid);
                break;
            }
        }
        let node_canon = node_exe.ok_or_else(|| {
            "MCP npx command requires node.exe installed outside the workspace".to_string()
        })?;

        let mut npx_candidates: Vec<PathBuf> = Vec::new();
        if let Some(node_dir) = node_canon.parent() {
            npx_candidates.push(
                node_dir
                    .join("node_modules")
                    .join("npm")
                    .join("bin")
                    .join("npx-cli.js"),
            );
        }
        if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
            npx_candidates.push(
                appdata
                    .join("npm")
                    .join("node_modules")
                    .join("npm")
                    .join("bin")
                    .join("npx-cli.js"),
            );
        }
        for npx_js in npx_candidates {
            if let Ok(canon_js) = std::fs::canonicalize(&npx_js) {
                let clean_js = strip_win32_verbatim_prefix(&canon_js);
                if clean_js.is_file() && is_outside_workspace(&clean_js, workspace_root) {
                    return Ok((node_canon, vec![clean_js.to_string_lossy().to_string()]));
                }
            }
        }
        return Err(
            "Unable to locate safe npx-cli.js outside workspace for MCP stdio execution"
                .to_string(),
        );
    }

    let raw_path = Path::new(trimmed);
    if raw_path.is_absolute() {
        let canon = validate_cli_executable(raw_path, "mcp_stdio", workspace_root, true)?;
        return Ok((canon, Vec::new()));
    }

    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return Err(format!(
            "MCP stdio executable '{trimmed}' must be an absolute path or bare binary name"
        ));
    }

    let lookup_name = match file_part.as_str() {
        "python" | "python3" => "python.exe".to_string(),
        "node" => "node.exe".to_string(),
        other if other.ends_with(".exe") => other.to_string(),
        other => format!("{other}.exe"),
    };
    let domain = if lookup_name == "python.exe" {
        "mcp_python"
    } else if lookup_name == "node.exe" {
        "mcp_node"
    } else {
        "mcp_generic"
    };

    for dir in known_install_dirs(domain) {
        let cand = dir.join(&lookup_name);
        if cand.is_file() {
            if let Ok(canon) = validate_cli_executable(&cand, "mcp_stdio", workspace_root, true) {
                return Ok((canon, Vec::new()));
            }
        }
    }

    Err(format!(
        "Unable to resolve verified .exe '{trimmed}' outside workspace for local MCP stdio server"
    ))
}

fn find_verified_node_exe(cmd_dir: &Path) -> Option<PathBuf> {
    let sibling = cmd_dir.join("node.exe");
    if sibling.is_file() && has_pe_mz_magic(&sibling) {
        if let Ok(canon) = std::fs::canonicalize(&sibling) {
            return Some(strip_win32_verbatim_prefix(&canon));
        }
    }
    if let Some(pf) = std::env::var_os("ProgramFiles").map(PathBuf::from) {
        let candidate = pf.join("nodejs").join("node.exe");
        if candidate.is_file() && has_pe_mz_magic(&candidate) {
            if let Ok(canon) = std::fs::canonicalize(&candidate) {
                return Some(strip_win32_verbatim_prefix(&canon));
            }
        }
    }
    if let Some(path_val) = std::env::var_os("PATH") {
        for entry in std::env::split_paths(&path_val) {
            if !entry.is_absolute() {
                continue;
            }
            let cand = entry.join("node.exe");
            if cand.is_file() && has_pe_mz_magic(&cand) {
                if let Ok(canon) = std::fs::canonicalize(&cand) {
                    return Some(strip_win32_verbatim_prefix(&canon));
                }
            }
        }
    }
    None
}

/// Safely extracts `(node_exe, canonical_js_script)` from a standard npm `.cmd` shim without spawning `cmd.exe`.
pub fn resolve_npm_cmd_wrapper(
    raw_cmd_path: &Path,
    adapter_id: &str,
    workspace_root: Option<&Path>,
    is_explicit_override: bool,
) -> Result<(PathBuf, PathBuf), String> {
    if !raw_cmd_path.is_absolute() {
        return Err("CLI npm wrapper must be an absolute path".to_string());
    }
    if !matches!(
        adapter_id,
        "codex" | "claude_code" | "gemini_cli" | "qwen_code"
    ) {
        return Err(format!(
            "Adapter '{adapter_id}' does not permit .cmd shim execution"
        ));
    }
    let canon_cmd = std::fs::canonicalize(raw_cmd_path)
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("Wrapper '{}' unreadable: {e}", raw_cmd_path.display()))?;
    if !canon_cmd.is_file() {
        return Err("CLI npm wrapper is not a regular file".to_string());
    }
    let ext_ok = canon_cmd
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("cmd"))
        .unwrap_or(false);
    if !ext_ok {
        return Err("Only standard npm .cmd wrappers are supported for JS entrypoints".to_string());
    }
    if !is_outside_workspace(&canon_cmd, workspace_root) {
        return Err("Security policy rejected CLI wrapper inside workspace".to_string());
    }
    if !is_explicit_override {
        let spec = spec_for_adapter(adapter_id)
            .ok_or_else(|| format!("Unknown adapter '{adapter_id}'"))?;
        let fname = canon_cmd
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if !spec.binary_names.iter().any(|b| b.eq_ignore_ascii_case(fname)) {
            return Err(format!(
                "Wrapper filename '{fname}' rejected for adapter '{adapter_id}'"
            ));
        }
    }

    let content = std::fs::read_to_string(&canon_cmd)
        .map_err(|e| format!("Unable to inspect npm shim '{}': {e}", canon_cmd.display()))?;
    if content.len() > 16 * 1024 {
        return Err("npm shim exceeds 16 KiB safety bound".to_string());
    }

    let marker = "%dp0%\\";
    let mut js_rel: Option<String> = None;
    for raw_line in content.lines() {
        if let Some(idx) = raw_line.find(marker) {
            let after = &raw_line[idx + marker.len()..];
            let token = after.split(['"', '\'', ' ']).next().unwrap_or("").trim();
            if token.to_ascii_lowercase().starts_with("node_modules\\")
                && token.to_ascii_lowercase().ends_with(".js")
                && !token.contains("..")
                && !has_shell_metacharacters(token)
            {
                js_rel = Some(token.replace('\\', std::path::MAIN_SEPARATOR_STR));
                break;
            }
        }
    }
    let rel_str = js_rel.ok_or_else(|| {
        format!(
            "Unsupported .cmd wrapper '{}': could not verify npm JS entrypoint",
            canon_cmd.display()
        )
    })?;
    let cmd_dir = canon_cmd
        .parent()
        .ok_or_else(|| "npm shim lacks parent directory".to_string())?;
    let node_modules_canon = std::fs::canonicalize(cmd_dir.join("node_modules"))
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("npm shim node_modules missing: {e}"))?;
    let script_canon = std::fs::canonicalize(cmd_dir.join(&rel_str))
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("npm target script '{rel_str}' missing: {e}"))?;
    if !is_same_or_descendant_path(&script_canon, &node_modules_canon) || !script_canon.is_file() {
        return Err("Resolved JS entrypoint escaped npm node_modules boundary".to_string());
    }
    let node_exe = find_verified_node_exe(cmd_dir)
        .ok_or_else(|| "Verified node.exe binary not found to execute npm CLI wrapper".to_string())?;
    Ok((node_exe, script_canon))
}

/// Resolves a CLI target to `(executable, prefix_args)` so native `.exe` runs directly
/// and safe npm `.cmd` wrappers run via `node.exe <script.js>` with zero shell interpolation.
pub fn resolve_cli_launch_target(
    raw_path: &Path,
    adapter_id: &str,
    workspace_root: Option<&Path>,
    is_explicit_override: bool,
) -> Result<(PathBuf, Vec<String>), String> {
    let ext_lower = raw_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext_lower == "cmd" {
        let (node_exe, script_js) =
            resolve_npm_cmd_wrapper(raw_path, adapter_id, workspace_root, is_explicit_override)?;
        return Ok((node_exe, vec![script_js.to_string_lossy().to_string()]));
    }
    let exe = validate_cli_executable(raw_path, adapter_id, workspace_root, is_explicit_override)?;
    Ok((exe, Vec::new()))
}

fn probe_cli_version_with_prefix(
    exe_path: &Path,
    prefix_args: &[String],
    args: &[&str],
) -> Option<String> {
    let mut full_args: Vec<String> = prefix_args.to_vec();
    full_args.extend(args.iter().map(|s| (*s).to_string()));
    let arg_refs: Vec<&str> = full_args.iter().map(|s| s.as_str()).collect();
    probe_cli_version(exe_path, &arg_refs)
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
            auth_state: "unsupported".to_string(),
            auth_detail: None,
            catalog_state: "unsupported".to_string(),
            supports_auto_mode: false,
        };
    };

    if let Some(override_path) = explicit_override {
        match resolve_cli_launch_target(override_path, adapter_id, workspace_root, true) {
            Ok((launch_exe, prefix_args)) => {
                let version = probe_cli_version_with_prefix(&launch_exe, &prefix_args, spec.version_args);
                let canon_display = std::fs::canonicalize(override_path)
                    .map(|p| strip_win32_verbatim_prefix(&p))
                    .unwrap_or_else(|_| launch_exe.clone());
                return RuntimeInstallation {
                    adapter_id: spec.adapter_id.to_string(),
                    display_name: spec.display_name.to_string(),
                    executable_path: Some(canon_display.to_string_lossy().to_string()),
                    version,
                    supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
                    supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
                    installation_state: "ready".to_string(),
                    binary_source: "explicit_override".to_string(),
                    install_hint: None,
                    auth_state: "unknown".to_string(),
                    auth_detail: None,
                    catalog_state: "not_loaded".to_string(),
                    supports_auto_mode: true,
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
                    auth_state: "unknown".to_string(),
                    auth_detail: None,
                    catalog_state: "not_loaded".to_string(),
                    supports_auto_mode: true,
                };
            }
        }
    }

    for dir in known_install_dirs(adapter_id) {
        for bin_name in spec.binary_names {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                if let Ok((launch_exe, prefix_args)) =
                    resolve_cli_launch_target(&candidate, adapter_id, workspace_root, false)
                {
                    let version = if adapter_id == "shell" {
                        let fname = launch_exe
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        if fname == "cmd.exe" {
                            Some("Windows Command Prompt".to_string())
                        } else if fname == "powershell.exe" {
                            Some("Windows PowerShell".to_string())
                        } else {
                            probe_cli_version_with_prefix(&launch_exe, &prefix_args, spec.version_args)
                        }
                    } else {
                        probe_cli_version_with_prefix(&launch_exe, &prefix_args, spec.version_args)
                    };
                    let is_cmd = candidate
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("cmd"))
                        .unwrap_or(false);
                    let source = if is_cmd {
                        "npm_cmd_shim"
                    } else if candidate.to_string_lossy().contains("Users") {
                        "user_local_bin"
                    } else {
                        "allowlisted_path"
                    };
                    let canon_display = std::fs::canonicalize(&candidate)
                        .map(|p| strip_win32_verbatim_prefix(&p))
                        .unwrap_or_else(|_| launch_exe.clone());
                    return RuntimeInstallation {
                        adapter_id: spec.adapter_id.to_string(),
                        display_name: spec.display_name.to_string(),
                        executable_path: Some(canon_display.to_string_lossy().to_string()),
                        version,
                        supported_protocols: spec.supported_protocols.iter().map(|s| (*s).to_string()).collect(),
                        supported_modes: spec.supported_modes.iter().map(|s| (*s).to_string()).collect(),
                        installation_state: "ready".to_string(),
                        binary_source: source.to_string(),
                        install_hint: None,
                        auth_state: "unknown".to_string(),
                        auth_detail: None,
                        catalog_state: "not_loaded".to_string(),
                        supports_auto_mode: true,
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
        auth_state: "not_installed".to_string(),
        auth_detail: None,
        catalog_state: "not_loaded".to_string(),
        supports_auto_mode: true,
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

fn run_cli_probe_capture(
    exe_path: &Path,
    prefix_args: &[String],
    args: &[&str],
    cwd: Option<&Path>,
    timeout_secs: u64,
) -> Result<(i32, String), String> {
    let env_vars = build_minimal_child_env(None)?;
    let mut cmd = Command::new(exe_path);
    for p in prefix_args {
        cmd.arg(p);
    }
    cmd.args(args)
        .env_clear()
        .envs(env_vars)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd {
        if dir.is_dir() {
            cmd.current_dir(dir);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed launching CLI probe: {e}"))?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(out) = stdout_pipe {
            let mut limited = out.take(2 * 1024 * 1024);
            let _ = limited.read_to_string(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(err) = stderr_pipe {
            let mut limited = err.take(256 * 1024);
            let _ = limited.read_to_string(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = out_handle.join().unwrap_or_default();
                let err = err_handle.join().unwrap_or_default();
                if out.trim().is_empty() && !status.success() {
                    return Err(format!(
                        "Probe exited {}: {}",
                        status.code().unwrap_or(-1),
                        err.lines().next().unwrap_or("probe failed")
                    ));
                }
                return Ok((status.code().unwrap_or(0), out));
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_handle.join();
                    let _ = err_handle.join();
                    return Err(format!("CLI model probe timed out after {timeout_secs}s"));
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = out_handle.join();
                let _ = err_handle.join();
                return Err(format!("Failed awaiting CLI probe: {e}"));
            }
        }
    }
}

fn strip_ansi_escapes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if matches!(chars.peek(), Some('[')) {
                chars.next();
                for ch in chars.by_ref() {
                    if ('@'..='~').contains(&ch) {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn auto_default_model_entry(
    adapter_id: &str,
    source: &str,
    project_scope: Option<String>,
    note: Option<String>,
) -> CliDiscoveredModel {
    CliDiscoveredModel {
        id: String::new(),
        display_name: "CLI Default (Auto)".to_string(),
        provider: adapter_id.to_string(),
        adapter_id: adapter_id.to_string(),
        discovery_source: source.to_string(),
        project_scope,
        entitlement_status: "auto_default".to_string(),
        is_default: true,
        supports_reasoning_efforts: vec![],
        description: Some("Uses the CLI's own active account/project default model.".to_string()),
        limitation_note: note,
    }
}

fn parse_opencode_models_output(
    raw: &str,
    project_scope: Option<&str>,
) -> Vec<CliDiscoveredModel> {
    let mut models = Vec::new();
    let lines: Vec<&str> = raw.lines().collect();
    let mut idx = 0usize;
    while idx < lines.len() {
        let line = lines[idx].trim();
        if !line.is_empty() && !line.starts_with('{') && !line.starts_with('}') && !line.starts_with('"') && line.contains('/') {
            let full_id = line.to_string();
            let (prov_prefix, slug) = full_id.split_once('/').unwrap_or(("opencode", full_id.as_str()));
            let mut display_name = slug.to_string();
            let mut provider_name = prov_prefix.to_string();
            let mut reasoning = Vec::new();
            let mut description: Option<String> = None;

            if idx + 1 < lines.len() && lines[idx + 1].trim_start().starts_with('{') {
                let mut depth = 0i32;
                let mut json_buf = String::new();
                let mut j = idx + 1;
                while j < lines.len() {
                    let l = lines[j];
                    for ch in l.chars() {
                        if ch == '{' {
                            depth += 1;
                        } else if ch == '}' {
                            depth -= 1;
                        }
                    }
                    json_buf.push_str(l);
                    json_buf.push('\n');
                    j += 1;
                    if depth <= 0 {
                        break;
                    }
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json_buf) {
                    if let Some(n) = val.get("name").and_then(|v| v.as_str()) {
                        if !n.trim().is_empty() {
                            display_name = n.trim().to_string();
                        }
                    }
                    if let Some(pid) = val.get("providerID").and_then(|v| v.as_str()) {
                        provider_name = pid.to_string();
                    }
                    if let Some(fam) = val.get("family").and_then(|v| v.as_str()) {
                        description = Some(format!("Family: {fam}"));
                    }
                    if val
                        .pointer("/capabilities/reasoning")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false)
                    {
                        reasoning.push("reasoning".to_string());
                    }
                }
                idx = j;
            } else {
                idx += 1;
            }
            models.push(CliDiscoveredModel {
                id: full_id,
                display_name,
                provider: provider_name,
                adapter_id: "opencode".to_string(),
                discovery_source: "opencode_models".to_string(),
                project_scope: project_scope.map(|s| s.to_string()),
                entitlement_status: "catalog_listed".to_string(),
                is_default: false,
                supports_reasoning_efforts: reasoning,
                description,
                limitation_note: None,
            });
            continue;
        }
        idx += 1;
    }
    models
}

fn probe_codex_app_server_catalog(
    exe_path: &Path,
    prefix_args: &[String],
    cwd: Option<&Path>,
    project_scope: Option<&str>,
) -> (String, Option<String>, Vec<CliDiscoveredModel>, Option<String>) {
    let Ok(env_vars) = build_minimal_child_env(None) else {
        return ("unknown".to_string(), None, vec![], Some("Env init failed".to_string()));
    };
    let mut cmd = Command::new(exe_path);
    for p in prefix_args {
        cmd.arg(p);
    }
    cmd.args(["app-server", "--stdio"])
        .env_clear()
        .envs(env_vars)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(dir) = cwd {
        if dir.is_dir() {
            cmd.current_dir(dir);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return ("unknown".to_string(), None, vec![], Some(format!("Failed spawning codex app-server: {e}")));
        }
    };

    let mut stdin_keepalive = child.stdin.take();
    if let Some(ref mut stdin) = stdin_keepalive {
        let reqs = concat!(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"atelier\",\"version\":\"1.0\"},\"capabilities\":{}}}\n",
            "{\"jsonrpc\":\"2.0\",\"method\":\"initialized\",\"params\":{}}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"model/list\",\"params\":{}}\n",
            "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"account/read\",\"params\":{}}\n",
        );
        let _ = stdin.write_all(reqs.as_bytes());
        let _ = stdin.flush();
    }

    let stdout = child.stdout.take();
    let (tx, rx) = mpsc::channel::<String>();
    if let Some(out) = stdout {
        std::thread::spawn(move || {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }

    let mut auth_state = "unknown".to_string();
    let mut auth_detail: Option<String> = None;
    let mut models = Vec::new();
    let mut got_models = false;
    let mut got_account = false;
    let deadline = Instant::now() + Duration::from_secs(10);

    while Instant::now() < deadline && !(got_models && got_account) {
        let rem = deadline.saturating_duration_since(Instant::now());
        let Ok(line) = rx.recv_timeout(rem.min(Duration::from_millis(250))) else {
            continue;
        };
        let Ok(obj) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        let id_num = obj.get("id").and_then(|v| v.as_i64());
        if id_num == Some(3) {
            got_models = true;
            if let Some(arr) = obj.pointer("/result/data").and_then(|v| v.as_array()) {
                for entry in arr {
                    if entry.get("hidden").and_then(|v| v.as_bool()) == Some(true) {
                        continue;
                    }
                    let id = entry
                        .get("id")
                        .or_else(|| entry.get("model"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if id.is_empty() {
                        continue;
                    }
                    let display_name = entry
                        .get("displayName")
                        .or_else(|| entry.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or(&id)
                        .to_string();
                    let description = entry
                        .get("description")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    let efforts: Vec<String> = entry
                        .get("supportedReasoningEfforts")
                        .and_then(|v| v.as_array())
                        .map(|items| {
                            items
                                .iter()
                                .filter_map(|e| e.get("reasoningEffort").and_then(|x| x.as_str()).map(|s| s.to_string()))
                                .collect()
                        })
                        .unwrap_or_default();
                    models.push(CliDiscoveredModel {
                        id,
                        display_name,
                        provider: "OpenAI".to_string(),
                        adapter_id: "codex".to_string(),
                        discovery_source: "codex_app_server".to_string(),
                        project_scope: project_scope.map(|s| s.to_string()),
                        entitlement_status: "catalog_listed".to_string(),
                        is_default: false,
                        supports_reasoning_efforts: efforts,
                        description,
                        limitation_note: Some("Catalog entry from Codex app-server; actual runtime entitlement depends on account tier.".to_string()),
                    });
                }
            }
        } else if id_num == Some(4) {
            got_account = true;
            if let Some(acct) = obj.pointer("/result/account") {
                if acct.is_object() {
                    let kind = acct.get("type").and_then(|v| v.as_str()).unwrap_or("account");
                    let plan = acct.get("planType").and_then(|v| v.as_str()).unwrap_or("unknown");
                    auth_state = "authenticated".to_string();
                    auth_detail = Some(format!("Signed in ({kind} · {plan} plan)"));
                } else {
                    auth_state = "unauthenticated".to_string();
                    auth_detail = Some("No active Codex session; run `codex login`".to_string());
                }
            }
        }
    }

    drop(stdin_keepalive);
    let _ = child.kill();
    let _ = child.wait();
    let err = if !got_models {
        Some("Timed out waiting for codex app-server model/list response".to_string())
    } else {
        None
    };
    (auth_state, auth_detail, models, err)
}

/// Discovers real models, auth state (without exposing secrets or PII), and limitations for a CLI adapter.
pub fn probe_cli_models(
    adapter_id: &str,
    workspace_root: Option<&Path>,
    explicit_override: Option<&Path>,
) -> CliModelCatalogResponse {
    let refreshed_at = current_utc_iso();
    let scope_str = workspace_root.map(|p| strip_win32_verbatim_prefix(p).to_string_lossy().to_string());
    let inst = discover_single_cli(adapter_id, explicit_override, workspace_root);
    if inst.installation_state != "ready" || inst.executable_path.is_none() {
        return CliModelCatalogResponse {
            adapter_id: inst.adapter_id,
            display_name: inst.display_name,
            installation_state: inst.installation_state,
            version: inst.version,
            auth_state: "not_installed".to_string(),
            auth_detail: inst.install_hint.clone(),
            catalog_state: "not_loaded".to_string(),
            discovery_source: "none".to_string(),
            project_scope: scope_str,
            supports_auto_mode: true,
            cached: false,
            refreshed_at,
            error: inst.install_hint,
            limitation_note: None,
            models: vec![],
        };
    }

    let exe_str = inst.executable_path.as_deref().unwrap_or("");
    let Ok((launch_exe, prefix_args)) = resolve_cli_launch_target(
        Path::new(exe_str),
        adapter_id,
        workspace_root,
        explicit_override.is_some(),
    ) else {
        return CliModelCatalogResponse {
            adapter_id: inst.adapter_id,
            display_name: inst.display_name,
            installation_state: "invalid_binary".to_string(),
            version: inst.version,
            auth_state: "unknown".to_string(),
            auth_detail: None,
            catalog_state: "error".to_string(),
            discovery_source: "none".to_string(),
            project_scope: scope_str,
            supports_auto_mode: true,
            cached: false,
            refreshed_at,
            error: Some("Resolved CLI binary could not be verified safely.".to_string()),
            limitation_note: None,
            models: vec![],
        };
    };

    match adapter_id {
        "opencode" => {
            let mut provider_names: Vec<String> = Vec::new();
            if let Ok((_, prov_out)) = run_cli_probe_capture(&launch_exe, &prefix_args, &["providers", "list"], workspace_root, 8) {
                let clean_prov = strip_ansi_escapes(&prov_out);
                for line in clean_prov.lines() {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix('•') {
                        let name = rest.trim().split(" api").next().unwrap_or(rest.trim()).trim();
                        if !name.is_empty() && !provider_names.contains(&name.to_string()) {
                            provider_names.push(name.to_string());
                        }
                    }
                }
            }
            let auth_state = if provider_names.is_empty() {
                "unknown".to_string()
            } else {
                "authenticated".to_string()
            };
            let auth_detail = if provider_names.is_empty() {
                Some("No OpenCode provider credentials detected yet".to_string())
            } else {
                Some(format!("{} configured provider(s)", provider_names.len()))
            };

            let mut models = vec![auto_default_model_entry(
                "opencode",
                "opencode_models",
                scope_str.clone(),
                None,
            )];
            match run_cli_probe_capture(&launch_exe, &prefix_args, &["models", "--verbose"], workspace_root, 10) {
                Ok((_, out)) => {
                    models.extend(parse_opencode_models_output(&out, scope_str.as_deref()));
                    CliModelCatalogResponse {
                        adapter_id: inst.adapter_id,
                        display_name: inst.display_name,
                        installation_state: inst.installation_state,
                        version: inst.version,
                        auth_state,
                        auth_detail,
                        catalog_state: "loaded".to_string(),
                        discovery_source: "opencode_models".to_string(),
                        project_scope: scope_str,
                        supports_auto_mode: true,
                        cached: false,
                        refreshed_at,
                        error: None,
                        limitation_note: Some("Scoped to OpenCode's active project/provider configuration.".to_string()),
                        models,
                    }
                }
                Err(err) => CliModelCatalogResponse {
                    adapter_id: inst.adapter_id,
                    display_name: inst.display_name,
                    installation_state: inst.installation_state,
                    version: inst.version,
                    auth_state,
                    auth_detail,
                    catalog_state: "error".to_string(),
                    discovery_source: "opencode_models".to_string(),
                    project_scope: scope_str,
                    supports_auto_mode: true,
                    cached: false,
                    refreshed_at,
                    error: Some(err),
                    limitation_note: None,
                    models,
                },
            }
        }
        "codex" => {
            let (auth_state, auth_detail, catalog, err) =
                probe_codex_app_server_catalog(&launch_exe, &prefix_args, workspace_root, scope_str.as_deref());
            let mut models = vec![auto_default_model_entry(
                "codex",
                "codex_app_server",
                scope_str.clone(),
                Some("Delegates model selection to your Codex CLI profile.".to_string()),
            )];
            models.extend(catalog);
            CliModelCatalogResponse {
                adapter_id: inst.adapter_id,
                display_name: inst.display_name,
                installation_state: inst.installation_state,
                version: inst.version,
                auth_state,
                auth_detail,
                catalog_state: if err.is_some() { "error" } else { "loaded" }.to_string(),
                discovery_source: "codex_app_server".to_string(),
                project_scope: scope_str,
                supports_auto_mode: true,
                cached: false,
                refreshed_at,
                error: err,
                limitation_note: Some("Catalog comes from `codex app-server model/list`; account tier still governs runtime access.".to_string()),
                models,
            }
        }
        "claude_code" => {
            let mut auth_state = "unknown".to_string();
            let mut auth_detail: Option<String> = None;
            if let Ok((_, raw_json)) = run_cli_probe_capture(&launch_exe, &prefix_args, &["auth", "status", "--json"], workspace_root, 8) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_json) {
                    let logged_in = val.get("loggedIn").and_then(|v| v.as_bool()).unwrap_or(false);
                    let method = val.get("authMethod").and_then(|v| v.as_str()).unwrap_or("unknown");
                    let prov = val.get("apiProvider").and_then(|v| v.as_str()).unwrap_or("firstParty");
                    auth_state = if logged_in { "authenticated" } else { "unauthenticated" }.to_string();
                    let host_has_anthropic_key = std::env::var_os("ANTHROPIC_API_KEY").is_some();
                    auth_detail = Some(if logged_in {
                        format!("Authenticated ({method} · {prov})")
                    } else if host_has_anthropic_key {
                        "No stored Claude OAuth session (host ANTHROPIC_API_KEY detected; run `claude auth login` or store a Provider Vault key)".to_string()
                    } else {
                        "Not logged in (`claude auth login`)".to_string()
                    });
                }
            }
            let note = Some("Claude Code v2.1 manages live per-account models via interactive `/model`; these documented aliases resolve cleanly without TUI scraping.".to_string());
            let mut models = vec![auto_default_model_entry("claude_code", "documented_aliases", scope_str.clone(), note.clone())];
            for (alias_id, label, desc) in [
                ("sonnet", "Claude Sonnet (Recommended Alias)", "Latest configured Sonnet tier"),
                ("opus", "Claude Opus (Alias)", "High-capability Opus reasoning tier"),
                ("haiku", "Claude Haiku (Alias)", "Fast lightweight Haiku tier"),
                ("opusplan", "Opus Plan Mode (Alias)", "Uses Opus for planning and Sonnet for execution"),
            ] {
                models.push(CliDiscoveredModel {
                    id: alias_id.to_string(),
                    display_name: label.to_string(),
                    provider: "Anthropic".to_string(),
                    adapter_id: "claude_code".to_string(),
                    discovery_source: "documented_aliases".to_string(),
                    project_scope: scope_str.clone(),
                    entitlement_status: "unknown".to_string(),
                    is_default: false,
                    supports_reasoning_efforts: vec![],
                    description: Some(desc.to_string()),
                    limitation_note: note.clone(),
                });
            }
            CliModelCatalogResponse {
                adapter_id: inst.adapter_id,
                display_name: inst.display_name,
                installation_state: inst.installation_state,
                version: inst.version,
                auth_state,
                auth_detail,
                catalog_state: "unsupported".to_string(),
                discovery_source: "documented_aliases".to_string(),
                project_scope: scope_str,
                supports_auto_mode: true,
                cached: false,
                refreshed_at,
                error: None,
                limitation_note: note,
                models,
            }
        }
        "qwen_code" => {
            let mut models = vec![auto_default_model_entry("qwen_code", "qwen_settings", scope_str.clone(), None)];
            let mut env_ready = false;
            let mut paths = Vec::new();
            if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
                paths.push(home.join(".qwen").join("settings.json"));
            }
            if let Some(ws) = workspace_root {
                paths.push(ws.join(".qwen").join("settings.json"));
            }
            for cfg_path in paths {
                if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                        if let Some(mval) = val.get("model") {
                            let cfg_id = mval
                                .as_str()
                                .or_else(|| mval.get("name").and_then(|v| v.as_str()))
                                .or_else(|| mval.get("id").and_then(|v| v.as_str()))
                                .map(str::trim)
                                .filter(|s| !s.is_empty());
                            if let Some(mid) = cfg_id {
                                if !models.iter().any(|existing| existing.id == mid) {
                                    models.push(CliDiscoveredModel {
                                        id: mid.to_string(),
                                        display_name: format!("{mid} (Configured Profile)"),
                                        provider: "qwen-configured".to_string(),
                                        adapter_id: "qwen_code".to_string(),
                                        discovery_source: "qwen_settings".to_string(),
                                        project_scope: scope_str.clone(),
                                        entitlement_status: "catalog_listed".to_string(),
                                        is_default: false,
                                        supports_reasoning_efforts: vec![],
                                        description: Some("Configured default model in Qwen settings.json".to_string()),
                                        limitation_note: None,
                                    });
                                }
                            }
                        }
                        if let Some(mp) = val.get("modelProviders").and_then(|v| v.as_object()) {
                            for (prov_id, arr) in mp {
                                if let Some(items) = arr.as_array() {
                                    for item in items {
                                        let Some(mid) = item.get("id").and_then(|v| v.as_str()) else {
                                            continue;
                                        };
                                        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(mid);
                                        let desc = item.get("description").and_then(|v| v.as_str()).map(|s| s.to_string());
                                        if let Some(ek) = item.get("envKey").and_then(|v| v.as_str()) {
                                            if std::env::var_os(ek).is_some() {
                                                env_ready = true;
                                            }
                                        }
                                        models.push(CliDiscoveredModel {
                                            id: mid.to_string(),
                                            display_name: name.to_string(),
                                            provider: prov_id.clone(),
                                            adapter_id: "qwen_code".to_string(),
                                            discovery_source: "qwen_settings".to_string(),
                                            project_scope: scope_str.clone(),
                                            entitlement_status: "catalog_listed".to_string(),
                                            is_default: false,
                                            supports_reasoning_efforts: vec![],
                                            description: desc,
                                            limitation_note: None,
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
            CliModelCatalogResponse {
                adapter_id: inst.adapter_id,
                display_name: inst.display_name,
                installation_state: inst.installation_state,
                version: inst.version,
                auth_state: if env_ready { "authenticated" } else { "unknown" }.to_string(),
                auth_detail: Some(if env_ready {
                    "Configured provider env variable present".to_string()
                } else {
                    "Qwen settings inspected (no non-secret provider env confirmation)".to_string()
                }),
                catalog_state: if models.len() > 1 { "loaded" } else { "unsupported" }.to_string(),
                discovery_source: "qwen_settings".to_string(),
                project_scope: scope_str,
                supports_auto_mode: true,
                cached: false,
                refreshed_at,
                error: None,
                limitation_note: Some("Qwen Code exposes configured providers via `modelProviders` in settings.json or interactive `/model`.".to_string()),
                models,
            }
        }
        "agy" => {
            let mut models = vec![auto_default_model_entry("agy", "cli_models", scope_str.clone(), None)];
            match run_cli_probe_capture(&launch_exe, &prefix_args, &["models"], workspace_root, 12) {
                Ok((_, out)) => {
                    for line in out.lines() {
                        let clean = line.trim();
                        if clean.is_empty() || clean.starts_with("Fetching") {
                            continue;
                        }
                        if let Some((mid, label)) = clean.split_once('\t') {
                            models.push(CliDiscoveredModel {
                                id: mid.trim().to_string(),
                                display_name: label.trim().to_string(),
                                provider: "Antigravity".to_string(),
                                adapter_id: "agy".to_string(),
                                discovery_source: "cli_models".to_string(),
                                project_scope: scope_str.clone(),
                                entitlement_status: "catalog_listed".to_string(),
                                is_default: false,
                                supports_reasoning_efforts: vec![],
                                description: None,
                                limitation_note: None,
                            });
                        }
                    }
                    let count_real = models.len().saturating_sub(1);
                    CliModelCatalogResponse {
                        adapter_id: inst.adapter_id,
                        display_name: inst.display_name,
                        installation_state: inst.installation_state,
                        version: inst.version,
                        auth_state: if count_real > 0 { "authenticated" } else { "unknown" }.to_string(),
                        auth_detail: Some(format!("{count_real} model(s) returned by `agy models`")),
                        catalog_state: "loaded".to_string(),
                        discovery_source: "cli_models".to_string(),
                        project_scope: scope_str,
                        supports_auto_mode: true,
                        cached: false,
                        refreshed_at,
                        error: None,
                        limitation_note: None,
                        models,
                    }
                }
                Err(err) => CliModelCatalogResponse {
                    adapter_id: inst.adapter_id,
                    display_name: inst.display_name,
                    installation_state: inst.installation_state,
                    version: inst.version,
                    auth_state: "unknown".to_string(),
                    auth_detail: None,
                    catalog_state: "error".to_string(),
                    discovery_source: "cli_models".to_string(),
                    project_scope: scope_str,
                    supports_auto_mode: true,
                    cached: false,
                    refreshed_at,
                    error: Some(err),
                    limitation_note: None,
                    models,
                },
            }
        }
        "aider" => {
            let mut models = vec![auto_default_model_entry("aider", "cli_default", scope_str.clone(), None)];
            let mut err_opt = None;
            match run_cli_probe_capture(&launch_exe, &prefix_args, &["--list-models", ""], workspace_root, 8) {
                Ok((_, out)) => {
                    for line in out.lines().take(60) {
                        let m = line.trim().trim_start_matches('-').trim();
                        if !m.is_empty() && !m.contains(' ') {
                            models.push(CliDiscoveredModel {
                                id: m.to_string(),
                                display_name: m.to_string(),
                                provider: m.split('/').next().unwrap_or("aider").to_string(),
                                adapter_id: "aider".to_string(),
                                discovery_source: "aider_list_models".to_string(),
                                project_scope: scope_str.clone(),
                                entitlement_status: "catalog_listed".to_string(),
                                is_default: false,
                                supports_reasoning_efforts: vec![],
                                description: None,
                                limitation_note: Some("Listed model pattern; provider API key determines access.".to_string()),
                            });
                        }
                    }
                }
                Err(e) => err_opt = Some(e),
            }
            CliModelCatalogResponse {
                adapter_id: inst.adapter_id,
                display_name: inst.display_name,
                installation_state: inst.installation_state,
                version: inst.version,
                auth_state: "unknown".to_string(),
                auth_detail: Some("Aider uses configured provider env/flags at runtime".to_string()),
                catalog_state: if models.len() > 1 { "loaded" } else { "unsupported" }.to_string(),
                discovery_source: "aider_list_models".to_string(),
                project_scope: scope_str,
                supports_auto_mode: true,
                cached: false,
                refreshed_at,
                error: err_opt,
                limitation_note: None,
                models,
            }
        }
        _ => {
            // gemini_cli and other Auto-supporting CLIs
            let note = if adapter_id == "gemini_cli" {
                Some("Gemini CLI Auto/default mode supported; top-level --model does not override subagent models.".to_string())
            } else {
                None
            };
            CliModelCatalogResponse {
                adapter_id: inst.adapter_id,
                display_name: inst.display_name,
                installation_state: inst.installation_state,
                version: inst.version,
                auth_state: "unknown".to_string(),
                auth_detail: Some("Authentication not directly verified before first session turn".to_string()),
                catalog_state: "unsupported".to_string(),
                discovery_source: "cli_default".to_string(),
                project_scope: scope_str.clone(),
                supports_auto_mode: true,
                cached: false,
                refreshed_at,
                error: None,
                limitation_note: note.clone(),
                models: vec![auto_default_model_entry(adapter_id, "cli_default", scope_str, note)],
            }
        }
    }
}
