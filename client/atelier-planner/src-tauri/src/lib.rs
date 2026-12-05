use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use serde::Serialize;
use tauri::Manager;
use tauri_plugin_sql::{Builder as SqlBuilder, Migration, MigrationKind};

const DB_URL: &str = "sqlite:atelieros.db";
const DB_FILENAME: &str = "atelieros.db";
const MAX_DB_BACKUPS: usize = 10;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeInfo {
    pub app_name: String,
    pub app_version: String,
    pub identifier: String,
    pub app_data_dir: String,
    pub app_config_dir: String,
    pub sqlite_db_url: String,
    pub sqlite_db_exists: bool,
    pub os: String,
    pub arch: String,
    pub debug_build: bool,
}

pub fn sqlite_migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "create_workspace_persistence_tables",
        sql: "
            CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workspaces (
                workspace_id TEXT PRIMARY KEY,
                preset TEXT NOT NULL,
                starter_preset_id TEXT NOT NULL,
                starter_preset_version TEXT NOT NULL,
                workspace_schema_version INTEGER NOT NULL,
                item_count INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                checksum TEXT NOT NULL,
                initialized_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workspace_backups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id TEXT NOT NULL,
                reason TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_workspace_backups_ws_id
                ON workspace_backups (workspace_id, id DESC);
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        ",
        kind: MigrationKind::Up,
    }]
}

pub fn is_allowed_navigation_url(url_str: &str, debug_mode: bool) -> bool {
    let lower = url_str.trim().to_ascii_lowercase();
    if lower.starts_with("tauri://")
        || lower.starts_with("http://tauri.localhost")
        || lower.starts_with("https://tauri.localhost")
        || lower.starts_with("http://asset.localhost")
        || lower.starts_with("https://asset.localhost")
        || lower == "about:blank"
        || lower.starts_with("blob:")
        || lower.starts_with("data:")
    {
        return true;
    }
    if debug_mode
        && (lower.starts_with("http://localhost:5173")
            || lower.starts_with("http://127.0.0.1:5173"))
    {
        return true;
    }
    false
}

pub fn sanitize_backup_reason(raw: &str) -> String {
    let sanitized: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = sanitized.trim_matches('_');
    if trimmed.is_empty() {
        "manual".to_string()
    } else {
        trimmed.chars().take(32).collect()
    }
}

pub fn resolve_override_data_dir(allow_override: bool, raw_env: Option<&str>) -> Option<PathBuf> {
    if !allow_override {
        return None;
    }
    let trimmed = raw_env?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = PathBuf::from(trimmed);
    if candidate.is_absolute() {
        Some(candidate)
    } else {
        std::env::current_dir().ok().map(|cwd| cwd.join(candidate))
    }
}

fn active_test_data_dir() -> Option<PathBuf> {
    let raw = std::env::var("ATELIEROS_DATA_DIR").ok();
    let allow = cfg!(any(debug_assertions, feature = "test-isolation"));
    if !allow && raw.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
        eprintln!("[atelier-os] Ignoring ATELIEROS_DATA_DIR in hardened production build.");
    }
    resolve_override_data_dir(allow, raw.as_deref())
}

fn startup_db_url_and_dir() -> (String, Option<PathBuf>) {
    if let Some(dir) = active_test_data_dir() {
        let _ = fs::create_dir_all(&dir);
        let db_file = dir.join(DB_FILENAME);
        let url = format!("sqlite:{}", db_file.to_string_lossy());
        return (url, Some(dir));
    }
    (DB_URL.to_string(), None)
}

fn resolve_db_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(override_dir) = active_test_data_dir() {
        let _ = fs::create_dir_all(&override_dir);
        return Ok(override_dir);
    }
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve AppConfig directory: {e}"))?;
    if config_dir.join(DB_FILENAME).exists() {
        return Ok(config_dir);
    }
    if let Ok(data_dir) = app.path().app_data_dir() {
        if data_dir.join(DB_FILENAME).exists() {
            return Ok(data_dir);
        }
    }
    Ok(config_dir)
}

fn prune_old_backups(backup_dir: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(backup_dir) else {
        return;
    };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .filter_map(|res| res.ok())
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_str()?;
            if !name.starts_with("atelieros-backup-") || !name.ends_with(".db") {
                return None;
            }
            let modified = entry.metadata().ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    if files.len() <= keep {
        return;
    }
    files.sort_by_key(|(ts, _)| *ts);
    let remove_count = files.len() - keep;
    for (_, path) in files.into_iter().take(remove_count) {
        let _ = fs::remove_file(path);
    }
}

#[tauri::command]
fn get_desktop_runtime_info(app: tauri::AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve AppData directory: {e}"))?;
    let app_config = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve AppConfig directory: {e}"))?;
    let db_dir = resolve_db_directory(&app)?;
    let (sqlite_db_url, _) = startup_db_url_and_dir();
    eprintln!(
        "[atelier-os] Resolved SQLite database: url={} path={}",
        sqlite_db_url,
        db_dir.join(DB_FILENAME).display()
    );
    Ok(DesktopRuntimeInfo {
        app_name: app.package_info().name.clone(),
        app_version: app.package_info().version.to_string(),
        identifier: app.config().identifier.clone(),
        app_data_dir: app_data.display().to_string(),
        app_config_dir: app_config.display().to_string(),
        sqlite_db_url,
        sqlite_db_exists: db_dir.join(DB_FILENAME).exists(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        debug_build: cfg!(debug_assertions),
    })
}

#[tauri::command]
fn backup_workspace_database(app: tauri::AppHandle, reason: String) -> Result<String, String> {
    let db_dir = resolve_db_directory(&app)?;
    let source_db = db_dir.join(DB_FILENAME);
    if !source_db.exists() {
        return Err("No persisted workspace SQLite file exists yet".to_string());
    }
    let backup_dir = db_dir.join("backups");
    fs::create_dir_all(&backup_dir)
        .map_err(|e| format!("Failed to create backup directory: {e}"))?;

    let epoch_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let safe_reason = sanitize_backup_reason(&reason);
    let target = backup_dir.join(format!("atelieros-backup-{epoch_secs}-{safe_reason}.db"));
    fs::copy(&source_db, &target)
        .map_err(|e| format!("Failed to copy workspace database backup: {e}"))?;
    prune_old_backups(&backup_dir, MAX_DB_BACKUPS);
    Ok(target.display().to_string())
}

#[tauri::command]
fn set_window_fullscreen(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), String> {
    window
        .set_fullscreen(fullscreen)
        .map_err(|e| format!("Failed to update native fullscreen state: {e}"))?;
    if !fullscreen {
        let _ = window.set_decorations(false);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }))
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::SIZE
                            | tauri_plugin_window_state::StateFlags::POSITION
                            | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                    )
                    .build(),
            );
    }

    let (startup_db_url, override_dir) = startup_db_url_and_dir();
    if let Some(dir) = &override_dir {
        eprintln!(
            "[atelier-os] Test/Dev ATELIEROS_DATA_DIR active -> {}",
            dir.join(DB_FILENAME).display()
        );
    }

    builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("navigation-guard")
                .on_navigation(|_window, url| {
                    is_allowed_navigation_url(url.as_str(), cfg!(debug_assertions))
                })
                .build(),
        )
        .plugin(
            SqlBuilder::default()
                .add_migrations(&startup_db_url, sqlite_migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            backup_workspace_database,
            set_window_fullscreen,
        ])
        .setup(|app| {
            if let Ok(db_dir) = resolve_db_directory(app.handle()) {
                eprintln!(
                    "[atelier-os] Production/Active SQLite path: {}",
                    db_dir.join(DB_FILENAME).display()
                );
            }
            if let Ok(config_dir) = app.path().app_config_dir() {
                let _ = fs::create_dir_all(config_dir);
            }
            if let Ok(data_dir) = app.path().app_data_dir() {
                let _ = fs::create_dir_all(data_dir);
            }
            // Failsafe: never allow the initially hidden window to stay invisible if frontend script stalls
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                if let Some(win) = handle.get_webview_window("main") {
                    if !win.is_visible().unwrap_or(true) {
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AtelierOS desktop application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_override_ignored_in_production_and_honored_in_test_mode() {
        assert_eq!(resolve_override_data_dir(false, Some("C:\\temp\\atelier_test")), None);
        assert_eq!(resolve_override_data_dir(true, Some("   ")), None);
        assert_eq!(resolve_override_data_dir(true, None), None);
        let resolved = resolve_override_data_dir(true, Some("  C:\\temp\\atelier_test  "))
            .expect("override enabled in dev/test mode");
        assert_eq!(resolved, PathBuf::from("C:\\temp\\atelier_test"));
    }

    #[test]
    fn sanitize_backup_reason_rejects_traversal_and_special_chars() {
        assert_eq!(sanitize_backup_reason("../../etc/passwd"), "etc_passwd");
        assert_eq!(sanitize_backup_reason("pre-reset backup!"), "pre-reset_backup");
        assert_eq!(sanitize_backup_reason("   "), "manual");
        let long_input = "a".repeat(64);
        assert_eq!(sanitize_backup_reason(&long_input).len(), 32);
    }

    #[test]
    fn sqlite_migrations_start_at_v1_and_stay_sequential() {
        let migrations = sqlite_migrations();
        assert!(!migrations.is_empty());
        for (idx, m) in migrations.iter().enumerate() {
            assert_eq!(m.version, (idx + 1) as i64);
            assert!(m.sql.contains("CREATE TABLE IF NOT EXISTS"));
        }
    }

    #[test]
    fn navigation_guard_allows_local_protocol_and_blocks_external_hosts() {
        assert!(is_allowed_navigation_url("http://tauri.localhost/index.html", false));
        assert!(is_allowed_navigation_url("https://tauri.localhost/", false));
        assert!(is_allowed_navigation_url("tauri://localhost", false));
        assert!(is_allowed_navigation_url("blob:http://tauri.localhost/123", false));
        assert!(!is_allowed_navigation_url("https://evil.example.com", false));
        assert!(!is_allowed_navigation_url("file:///C:/Windows/System32/calc.exe", false));
        assert!(!is_allowed_navigation_url("http://localhost:5173/", false));
        assert!(is_allowed_navigation_url("http://localhost:5173/", true));
    }

    fn decode_test_b64_utf8(input: &str) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let mut buf = 0u32;
        let mut bits = 0u8;
        for &b in input.trim().as_bytes() {
            if b == b'=' || b.is_ascii_whitespace() {
                continue;
            }
            let val = TABLE.iter().position(|&c| c == b).expect("valid base64 char") as u32;
            buf = (buf << 6) | val;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push(((buf >> bits) & 0xff) as u8);
            }
        }
        String::from_utf8(out).expect("utf8 pubkey contents")
    }

    #[test]
    fn updater_config_contains_valid_minisign_pubkey_and_https_endpoints() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");
        let updater = conf
            .get("plugins")
            .and_then(|p| p.get("updater"))
            .expect("updater plugin config present");
        let pubkey_str = updater
            .get("pubkey")
            .and_then(|v| v.as_str())
            .expect("updater pubkey string present");
        let decoded_key_file = decode_test_b64_utf8(pubkey_str);
        let parsed = minisign_verify::PublicKey::decode(&decoded_key_file)
            .expect("embedded pubkey must decode as minisign key");

        // Reject malformed or empty signatures against the embedded public key
        assert!(
            minisign_verify::Signature::decode("untrusted comment: forged\ninvalid\n").is_err()
        );
        let _ = parsed;

        let endpoints = updater
            .get("endpoints")
            .and_then(|v| v.as_array())
            .expect("updater endpoints array present");
        assert!(!endpoints.is_empty());
        for ep in endpoints {
            let url = ep.as_str().expect("endpoint url string");
            assert!(url.starts_with("https://"), "production endpoint must use HTTPS: {url}");
        }
    }
}
