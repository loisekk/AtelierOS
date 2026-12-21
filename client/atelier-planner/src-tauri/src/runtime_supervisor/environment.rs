use std::collections::{BTreeMap, HashMap};
use std::env;
use std::path::Path;

const WINDOWS_BASE_ALLOWLIST: &[&str] = &[
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HOMEDRIVE",
    "HOMEPATH",
    "PATHEXT",
    "SYSTEMDRIVE",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "HOME",
    "TERM",
    "LANG",
    "COLORTERM",
    "PSMODULEPATH",
    "PYTHONUTF8",
    "PYTHONIOENCODING",
];

/// Keys explicitly permitted from caller `extra_env` overrides (excluding secret-bearing names).
const EXTRA_ALLOWED_KEYS: &[&str] = &[
    "TERM",
    "LANG",
    "COLORTERM",
    "NO_COLOR",
    "FORCE_COLOR",
    "CI",
    "OPENCODE_CONFIG_DIR",
    "GEMINI_CLI_HOME",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
];

fn is_forbidden_secret_key(key_upper: &str) -> bool {
    if key_upper.starts_with("ATELIER_")
        || key_upper.starts_with("AWS_")
        || key_upper.starts_with("AZURE_")
        || key_upper.starts_with("OPENAI_")
        || key_upper.starts_with("ANTHROPIC_")
        || key_upper.starts_with("OPENROUTER_")
        || key_upper.starts_with("LITELLM_")
        || key_upper.starts_with("DEEPSEEK_")
        || key_upper.starts_with("GROQ_")
        || key_upper.starts_with("TOGETHER_")
        || key_upper.starts_with("FIREWORKS_")
    {
        return true;
    }

    if key_upper == "GEMINI_API_KEY"
        || key_upper == "GOOGLE_API_KEY"
        || key_upper == "GOOGLE_APPLICATION_CREDENTIALS"
        || key_upper == "HF_TOKEN"
        || key_upper == "GITHUB_TOKEN"
        || key_upper == "GH_TOKEN"
        || key_upper == "NPM_TOKEN"
    {
        return true;
    }

    key_upper.contains("API_KEY")
        || key_upper.contains("SECRET")
        || key_upper.ends_with("_TOKEN")
        || key_upper.ends_with("_PASSWORD")
        || key_upper.ends_with("_KEY")
}

/// Removes `.`, relative segments, empty segments, and entries containing control chars from PATH.
pub fn sanitize_path_var(raw_path: &str) -> String {
    let mut kept = Vec::new();
    for entry in env::split_paths(raw_path) {
        let s = entry.to_string_lossy();
        let trimmed = s.trim();
        if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
            continue;
        }
        if trimmed.contains('\0') || trimmed.contains('\r') || trimmed.contains('\n') {
            continue;
        }
        let p = Path::new(trimmed);
        if !p.is_absolute() {
            continue;
        }
        kept.push(entry);
    }
    env::join_paths(kept)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// Constructs a minimal allowlisted environment block for supervised child CLIs.
/// Never inherits host API keys, supervisor/gateway tokens, or cloud credentials.
pub fn build_minimal_child_env(extra_env: Option<&HashMap<String, String>>) -> Result<Vec<(String, String)>, String> {
    let mut map: BTreeMap<String, String> = BTreeMap::new();

    for &key in WINDOWS_BASE_ALLOWLIST {
        if let Ok(val) = env::var(key) {
            if !val.contains('\0') {
                map.insert(key.to_string(), val);
            }
        }
    }

    if let Ok(path_val) = env::var("PATH") {
        let sanitized = sanitize_path_var(&path_val);
        if !sanitized.is_empty() {
            map.insert("PATH".to_string(), sanitized);
        }
    }

    if !map.contains_key("HOME") {
        if let Some(profile) = map.get("USERPROFILE").cloned() {
            map.insert("HOME".to_string(), profile);
        }
    }

    map.entry("TERM".to_string())
        .or_insert_with(|| "xterm-256color".to_string());
    map.entry("LANG".to_string())
        .or_insert_with(|| "en_US.UTF-8".to_string());
    map.entry("PYTHONUTF8".to_string())
        .or_insert_with(|| "1".to_string());

    if let Some(extras) = extra_env {
        for (raw_k, raw_v) in extras {
            let key = raw_k.trim();
            let key_upper = key.to_ascii_uppercase();
            if key.is_empty() || key.contains('=') || key.contains('\0') || raw_v.contains('\0') {
                return Err(format!("Malformed environment variable entry '{key}'"));
            }
            if is_forbidden_secret_key(&key_upper) {
                return Err(format!(
                    "Environment variable '{key}' violates child secret isolation policy"
                ));
            }
            if !EXTRA_ALLOWED_KEYS.contains(&key_upper.as_str()) {
                return Err(format!(
                    "Environment variable '{key}' is not in the child environment allowlist"
                ));
            }
            map.insert(key_upper, raw_v.clone());
        }
    }

    let mut pairs: Vec<(String, String)> = map.into_iter().collect();
    pairs.sort_by_key(|(a, _)| a.to_ascii_uppercase());
    Ok(pairs)
}

const MCP_SAFE_NON_SECRET_PREFIXES: &[&str] = &[
    "NPM_CONFIG_",
    "PIP_",
    "UV_",
    "PYTHON",
    "NODE_",
];

const MCP_SAFE_NON_SECRET_KEYS: &[&str] = &[
    "NO_UPDATE_NOTIFIER",
    "GITHUB_HOST",
    "GITHUB_API_URL",
    "TZ",
];

/// Constructs a strict environment block for Rust-supervised local MCP stdio servers.
/// Non-secret config comes from allowlisted `extra_env`; secret values ONLY come from Rust Vault `vault_secrets`.
/// Never leaks host `ATELIER_*`, supervisor tokens, or unrelated provider credentials.
pub fn build_mcp_child_env(
    extra_env: Option<&HashMap<String, String>>,
    vault_secrets: &[(String, String)],
) -> Result<Vec<(String, String)>, String> {
    let base_pairs = build_minimal_child_env(None)?;
    let mut map: BTreeMap<String, String> = base_pairs.into_iter().collect();

    if let Some(extras) = extra_env {
        for (raw_k, raw_v) in extras {
            let key = raw_k.trim();
            let key_upper = key.to_ascii_uppercase();
            if key.is_empty() || key.contains('=') || key.contains('\0') || raw_v.contains('\0') {
                return Err(format!("Malformed MCP environment variable entry '{key}'"));
            }
            if is_forbidden_secret_key(&key_upper) {
                return Err(format!(
                    "MCP non-secret config key '{key}' cannot hold raw secrets; use envRefs vault references"
                ));
            }
            let allowed = EXTRA_ALLOWED_KEYS.contains(&key_upper.as_str())
                || MCP_SAFE_NON_SECRET_KEYS.contains(&key_upper.as_str())
                || MCP_SAFE_NON_SECRET_PREFIXES
                    .iter()
                    .any(|p| key_upper.starts_with(p));
            if !allowed {
                return Err(format!(
                    "MCP environment variable '{key}' is not in the safe non-secret allowlist"
                ));
            }
            map.insert(key.to_string(), raw_v.clone());
        }
    }

    for (raw_k, raw_v) in vault_secrets {
        let key = raw_k.trim();
        let key_upper = key.to_ascii_uppercase();
        if key.is_empty() || key.contains('=') || key.contains('\0') || raw_v.contains('\0') {
            return Err(format!("Malformed Vault-injected MCP env var '{key}'"));
        }
        if key_upper.starts_with("ATELIER_") {
            return Err(format!(
                "Security policy forbids injecting reserved Atelier env var '{key}' into MCP servers"
            ));
        }
        map.insert(key.to_string(), raw_v.clone());
    }

    let mut pairs: Vec<(String, String)> = map.into_iter().collect();
    pairs.sort_by_key(|(a, _)| a.to_ascii_uppercase());
    Ok(pairs)
}

/// Encodes `(KEY, VALUE)` pairs into a sorted Win32 UTF-16 `KEY=VAL\0...KEY2=VAL2\0\0` block.
#[cfg(target_os = "windows")]
pub fn encode_windows_env_block(vars: &[(String, String)]) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    let mut sorted = vars.to_vec();
    sorted.sort_by_key(|(a, _)| a.to_ascii_uppercase());
    let mut block: Vec<u16> = Vec::new();
    for (k, v) in sorted {
        let entry = format!("{k}={v}");
        block.extend(std::ffi::OsStr::new(&entry).encode_wide());
        block.push(0);
    }
    block.push(0);
    block
}
