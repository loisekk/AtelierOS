mod migrations;
mod phase6_store;
mod phase7_store;
mod phase8_store;
mod runtime_supervisor;
mod sidecar;
mod vault;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, WindowEvent};
use migrations::{ProviderConfigRecord, UpsertProviderConfigInput};
use runtime_supervisor::discovery::{CliModelCatalogResponse, RuntimeInstallation};
use runtime_supervisor::projects::{
    ApprovedRootRecord, DiscoveredProjectRecord, ProjectResolutionResult, ProjectScanSummary,
    SuggestedUserRoot,
};
use runtime_supervisor::{CanonicalWorkspaceResponse, RuntimeSupervisor};
use sidecar::{SidecarManager, SidecarStatus, UiWsCredentials};
use vault::VaultSecretStatus;

const DB_URL: &str = "sqlite:atelieros.db";
const DB_FILENAME: &str = "atelieros.db";
const MAX_DB_BACKUPS: usize = 10;
const MAX_SQL_WORKSPACE_BACKUPS: i64 = 12;

const ALLOWED_SETTING_KEYS: &[&str] = &[
    "atelier.activeWorkspaceId.v1",
    "atelier.activeWorkspace.v1",
    "atelier.qualityTier.v1",
    "atelier.qualityTier.migratedV2",
    "atelier.qualityMode.v1",
    "atelier.targetFps.v1",
    "atelier.brainPreset.v1",
    "atelier.appearance.v1",
    "atelier.simTime.v1",
    "atelier.gatewayEnabled.v1",
    "atelier.gatewayUrl.v1",
    "atelier.voiceTranscriptRetention.v1",
    "atelier.voiceConfig.v1",
    "atelier.voicePrefs.v1",
    "atelier.activeProjectRoot.v1",
    "atelier.localUsageBudgetUsd.v1",
    "atelier.projectorBindings.v1",
];

const SCHEMA_SQL: &str = "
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
";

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
    pub distribution_channel: String,
    pub default_workspace_root: String,
    pub isolated_data_mode: bool,
    pub active_data_dir: String,
}

#[cfg(target_os = "windows")]
pub fn is_msix_packaged_runtime() -> bool {
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFullName(
            package_full_name_length: *mut u32,
            package_full_name: *mut u16,
        ) -> i32;
    }
    let mut len: u32 = 0;
    // Returns ERROR_INSUFFICIENT_BUFFER only when running inside a Windows MSIX package container.
    unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) == ERROR_INSUFFICIENT_BUFFER }
}

#[cfg(not(target_os = "windows"))]
pub fn is_msix_packaged_runtime() -> bool {
    false
}

pub fn resolve_distribution_channel() -> &'static str {
    if cfg!(feature = "microsoft-store") || is_msix_packaged_runtime() {
        "microsoft-store"
    } else {
        "github"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceSqlRow {
    pub workspace_id: String,
    pub payload_json: String,
    pub item_count: i64,
    pub checksum: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceBackupSqlRow {
    pub id: i64,
    pub payload_json: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SettingSqlRow {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DbBootstrapSnapshot {
    pub settings: Vec<SettingSqlRow>,
    pub workspaces: Vec<WorkspaceSqlRow>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertWorkspaceInput {
    pub workspace_id: String,
    pub preset: String,
    pub starter_preset_id: String,
    pub starter_preset_version: String,
    pub workspace_schema_version: i64,
    pub item_count: i64,
    pub payload_json: String,
    pub checksum: String,
    pub initialized_at: String,
    pub updated_at: String,
}

pub fn sanitize_workspace_id(raw: &str) -> String {
    let cleaned: String = raw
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
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned.chars().take(64).collect()
    }
}

pub fn is_allowed_setting_key(key: &str) -> bool {
    ALLOWED_SETTING_KEYS.contains(&key)
}

pub fn open_workspace_connection(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to prepare SQLite directory: {e}"))?;
    }
    let mut conn = Connection::open(db_path)
        .map_err(|e| format!("Failed to open SQLite database {}: {e}", db_path.display()))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Failed to configure SQLite busy timeout: {e}"))?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")
        .map_err(|e| format!("Failed to configure SQLite WAL mode: {e}"))?;
    conn.execute_batch(SCHEMA_SQL)
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;
    let now_iso = migrations::current_utc_iso();
    let _report = migrations::apply_pending_migrations(db_path, &mut conn, &now_iso)?;
    Ok(conn)
}

fn upsert_setting_conn(conn: &Connection, key: &str, value: &str, now_iso: &str) -> Result<(), String> {
    if !is_allowed_setting_key(key) {
        return Err(format!("Rejected unlisted desktop setting key: {key}"));
    }
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now_iso],
    )
    .map_err(|e| format!("Failed to persist setting {key}: {e}"))?;
    Ok(())
}

fn bootstrap_conn(
    conn: &Connection,
    app_schema_version: &str,
    app_version: &str,
    now_iso: &str,
) -> Result<DbBootstrapSnapshot, String> {
    for (k, v) in [("app_schema_version", app_schema_version), ("app_version", app_version)] {
        conn.execute(
            "INSERT INTO schema_meta (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
             WHERE schema_meta.value != excluded.value",
            params![k, v, now_iso],
        )
        .map_err(|e| format!("Failed to update schema_meta({k}): {e}"))?;
    }

    let mut settings_stmt = conn
        .prepare("SELECT key, value FROM app_settings")
        .map_err(|e| format!("Failed to prepare app_settings query: {e}"))?;
    let settings = settings_stmt
        .query_map([], |row| {
            Ok(SettingSqlRow {
                key: row.get(0)?,
                value: row.get(1)?,
            })
        })
        .map_err(|e| format!("Failed to read app_settings: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode app_settings: {e}"))?;

    let mut ws_stmt = conn
        .prepare("SELECT workspace_id, payload_json, item_count, checksum, updated_at FROM workspaces")
        .map_err(|e| format!("Failed to prepare workspaces query: {e}"))?;
    let workspaces = ws_stmt
        .query_map([], |row| {
            Ok(WorkspaceSqlRow {
                workspace_id: row.get(0)?,
                payload_json: row.get(1)?,
                item_count: row.get(2)?,
                checksum: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(|e| format!("Failed to read workspaces: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode workspaces: {e}"))?;

    Ok(DbBootstrapSnapshot { settings, workspaces })
}

fn upsert_workspace_conn(
    conn: &mut Connection,
    input: &UpsertWorkspaceInput,
    backup_reason: Option<&str>,
    now_iso: &str,
) -> Result<(), String> {
    let safe_id = sanitize_workspace_id(&input.workspace_id);
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to start SQLite transaction: {e}"))?;

    if let Some(reason) = backup_reason.filter(|s| !s.trim().is_empty()) {
        let existing_payload: Option<String> = tx
            .query_row(
                "SELECT payload_json FROM workspaces WHERE workspace_id = ?1 LIMIT 1",
                params![&safe_id],
                |row| row.get(0),
            )
            .ok();
        if let Some(payload_json) = existing_payload.filter(|p| !p.is_empty()) {
            tx.execute(
                "INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![&safe_id, sanitize_backup_reason(reason), payload_json, now_iso],
            )
            .map_err(|e| format!("Failed to record workspace backup: {e}"))?;
            tx.execute(
                "DELETE FROM workspace_backups
                 WHERE workspace_id = ?1
                   AND id NOT IN (
                     SELECT id FROM workspace_backups WHERE workspace_id = ?1 ORDER BY id DESC LIMIT ?2
                   )",
                params![&safe_id, MAX_SQL_WORKSPACE_BACKUPS],
            )
            .map_err(|e| format!("Failed to prune old workspace backups: {e}"))?;
        }
    }

    tx.execute(
        "INSERT INTO workspaces (
           workspace_id, preset, starter_preset_id, starter_preset_version,
           workspace_schema_version, item_count, payload_json, checksum,
           initialized_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(workspace_id) DO UPDATE SET
           preset = excluded.preset,
           starter_preset_id = excluded.starter_preset_id,
           starter_preset_version = excluded.starter_preset_version,
           workspace_schema_version = excluded.workspace_schema_version,
           item_count = excluded.item_count,
           payload_json = excluded.payload_json,
           checksum = excluded.checksum,
           initialized_at = excluded.initialized_at,
           updated_at = excluded.updated_at",
        params![
            &safe_id,
            &input.preset,
            &input.starter_preset_id,
            &input.starter_preset_version,
            input.workspace_schema_version,
            input.item_count,
            &input.payload_json,
            &input.checksum,
            &input.initialized_at,
            &input.updated_at,
        ],
    )
    .map_err(|e| format!("Failed to upsert workspace {safe_id}: {e}"))?;

    tx.commit()
        .map_err(|e| format!("Failed to commit workspace upsert transaction: {e}"))?;
    Ok(())
}

fn recover_workspace_candidates_conn(
    conn: &Connection,
    workspace_id: &str,
    corrupt_payload: &str,
    now_iso: &str,
) -> Result<Vec<WorkspaceBackupSqlRow>, String> {
    let safe_id = sanitize_workspace_id(workspace_id);
    conn.execute(
        "INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at)
         VALUES (?1, 'corrupt_quarantine', ?2, ?3)",
        params![&safe_id, corrupt_payload, now_iso],
    )
    .map_err(|e| format!("Failed to quarantine corrupt payload: {e}"))?;

    let mut stmt = conn
        .prepare(
            "SELECT id, payload_json, created_at
             FROM workspace_backups
             WHERE workspace_id = ?1 AND reason != 'corrupt_quarantine'
             ORDER BY id DESC
             LIMIT 5",
        )
        .map_err(|e| format!("Failed to prepare backup lookup query: {e}"))?;
    let candidates = stmt
        .query_map(params![&safe_id], |row| {
            Ok(WorkspaceBackupSqlRow {
                id: row.get(0)?,
                payload_json: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(|e| format!("Failed to query workspace backups: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode workspace backups: {e}"))?;
    Ok(candidates)
}

fn vacuum_database_snapshot(source_db: &Path, target_db: &Path) -> Result<(), String> {
    let conn = open_workspace_connection(source_db)?;
    let ws_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM workspaces", [], |row| row.get(0))
        .unwrap_or(0);
    let settings_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM app_settings", [], |row| row.get(0))
        .unwrap_or(0);
    migrations::vacuum_into_verified_snapshot(&conn, target_db, ws_count, settings_count)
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

fn normalize_dir_for_guard(path: &Path) -> String {
    let raw = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = raw.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\")
        .unwrap_or(&s)
        .trim_end_matches(['\\', '/'])
        .to_ascii_lowercase()
}

pub fn validate_isolated_launch_guard(
    require_isolated: bool,
    override_dir: Option<&Path>,
    webview_dir: Option<&str>,
    standard_dirs: &[&Path],
) -> Result<(), String> {
    if !require_isolated {
        return Ok(());
    }
    let data_dir = override_dir.ok_or_else(|| {
        "ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1 set, but active ATELIEROS_DATA_DIR override is inactive (binary lacks --features test-isolation or env var is unset)".to_string()
    })?;
    if !data_dir.is_absolute() {
        return Err(format!(
            "ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1 requires an absolute ATELIEROS_DATA_DIR, got '{}'",
            data_dir.display()
        ));
    }
    let wv2_trimmed = webview_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1 requires an explicit non-empty WEBVIEW2_USER_DATA_FOLDER".to_string()
        })?;
    let wv2_path = Path::new(wv2_trimmed);
    if !wv2_path.is_absolute() {
        return Err(format!(
            "ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1 requires an absolute WEBVIEW2_USER_DATA_FOLDER, got '{wv2_trimmed}'"
        ));
    }
    let norm_data = normalize_dir_for_guard(data_dir);
    let norm_wv2 = normalize_dir_for_guard(wv2_path);
    for std_dir in standard_dirs {
        let norm_std = normalize_dir_for_guard(std_dir);
        if norm_std.is_empty() {
            continue;
        }
        if norm_data == norm_std
            || norm_data.starts_with(&format!("{norm_std}\\"))
            || norm_data.starts_with(&format!("{norm_std}/"))
        {
            return Err(format!(
                "Isolated ATELIEROS_DATA_DIR '{}' overlaps protected user directory '{}'",
                data_dir.display(),
                std_dir.display()
            ));
        }
        if norm_wv2 == norm_std
            || norm_wv2.starts_with(&format!("{norm_std}\\"))
            || norm_wv2.starts_with(&format!("{norm_std}/"))
        {
            return Err(format!(
                "Isolated WEBVIEW2_USER_DATA_FOLDER '{wv2_trimmed}' overlaps protected user directory '{}'",
                std_dir.display()
            ));
        }
    }
    Ok(())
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

/// Resolves the current Windows user's canonical home directory (`%USERPROFILE%` / `home_dir()`),
/// never falling back to `src-tauri` or `.` when a valid user profile exists.
fn resolve_user_home_workspace(app: &tauri::AppHandle, fallback_dir: &Path) -> String {
    let candidate = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| app.path().home_dir().ok().filter(|p| p.is_dir()))
        .or_else(|| {
            std::env::current_dir().ok().filter(|p| {
                let s = p.to_string_lossy().to_ascii_lowercase();
                !s.contains("\\windows\\system32") && !s.contains("\\windowsapps\\")
            })
        })
        .unwrap_or_else(|| fallback_dir.to_path_buf());
    let canon = std::fs::canonicalize(&candidate)
        .unwrap_or(candidate)
        .to_string_lossy()
        .to_string();
    canon.strip_prefix(r"\\?\").unwrap_or(&canon).to_string()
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
    let default_workspace_root = resolve_user_home_workspace(&app, &db_dir);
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
        distribution_channel: resolve_distribution_channel().to_string(),
        default_workspace_root,
        isolated_data_mode: active_test_data_dir().is_some(),
        active_data_dir: db_dir.display().to_string(),
    })
}

#[tauri::command]
fn db_bootstrap(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    app_schema_version: String,
    now_iso: String,
) -> Result<DbBootstrapSnapshot, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    let app_version = app.package_info().version.to_string();
    bootstrap_conn(&conn, &app_schema_version, &app_version, &now_iso)
}

#[tauri::command]
fn db_upsert_setting(
    app: tauri::AppHandle,
    key: String,
    value: String,
    now_iso: String,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    upsert_setting_conn(&conn, &key, &value, &now_iso)
}

#[tauri::command]
fn db_upsert_workspace(
    app: tauri::AppHandle,
    record: UpsertWorkspaceInput,
    backup_reason: Option<String>,
    now_iso: String,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let mut conn = open_workspace_connection(&db_path)?;
    upsert_workspace_conn(&mut conn, &record, backup_reason.as_deref(), &now_iso)
}

#[tauri::command]
fn db_recover_corrupt_workspace(
    app: tauri::AppHandle,
    workspace_id: String,
    corrupt_payload: String,
    now_iso: String,
) -> Result<Vec<WorkspaceBackupSqlRow>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    recover_workspace_candidates_conn(&conn, &workspace_id, &corrupt_payload, &now_iso)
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
    let target = migrations::unique_backup_path(
        &backup_dir,
        &format!("atelieros-backup-{safe_reason}"),
        epoch_secs,
    )
    .or_else(|_| {
        Ok::<PathBuf, String>(
            backup_dir.join(format!("atelieros-backup-{epoch_secs}-{safe_reason}.db")),
        )
    })?;
    vacuum_database_snapshot(&source_db, &target)?;
    prune_old_backups(&backup_dir, MAX_DB_BACKUPS);
    Ok(target.display().to_string())
}

#[tauri::command]
fn db_list_providers(app: tauri::AppHandle) -> Result<Vec<ProviderConfigRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_provider_configs_conn(&conn)
}

#[tauri::command]
fn db_upsert_provider(
    app: tauri::AppHandle,
    provider: UpsertProviderConfigInput,
    now_iso: String,
) -> Result<ProviderConfigRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    migrations::upsert_provider_config_conn(&conn, &provider, &now_iso)
}

#[tauri::command]
fn db_delete_provider(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    let _ = vault::delete_provider_secret(&id);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    migrations::delete_provider_config_conn(&conn, &id)
}

#[tauri::command]
fn vault_set_provider_secret(
    app: tauri::AppHandle,
    provider_id: String,
    secret_value: String,
) -> Result<VaultSecretStatus, String> {
    let status = vault::set_provider_secret(&provider_id, &secret_value)?;
    if let Ok(db_dir) = resolve_db_directory(&app) {
        let db_path = db_dir.join(DB_FILENAME);
        if let Ok(conn) = open_workspace_connection(&db_path) {
            let now_iso = migrations::current_utc_iso();
            let _ = conn.execute(
                "UPDATE provider_configs SET secret_ref = ?1, updated_at = ?2 WHERE id = ?3",
                params![&status.secret_ref, &now_iso, &status.provider_id],
            );
        }
    }
    Ok(status)
}

#[tauri::command]
fn vault_delete_provider_secret(
    app: tauri::AppHandle,
    provider_id: String,
) -> Result<VaultSecretStatus, String> {
    let status = vault::delete_provider_secret(&provider_id)?;
    if let Ok(db_dir) = resolve_db_directory(&app) {
        let db_path = db_dir.join(DB_FILENAME);
        if let Ok(conn) = open_workspace_connection(&db_path) {
            let now_iso = migrations::current_utc_iso();
            let _ = conn.execute(
                "UPDATE provider_configs SET secret_ref = NULL, updated_at = ?1 WHERE id = ?2",
                params![&now_iso, &status.provider_id],
            );
        }
    }
    Ok(status)
}

#[tauri::command]
fn vault_status(provider_id: String) -> Result<VaultSecretStatus, String> {
    vault::get_provider_secret_status(&provider_id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderWithVaultView {
    #[serde(flatten)]
    pub config: ProviderConfigRecord,
    pub has_secret: bool,
    pub masked_hint: Option<String>,
}

#[tauri::command]
fn db_list_providers_with_vault(app: tauri::AppHandle) -> Result<Vec<ProviderWithVaultView>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let conn = open_workspace_connection(&db_path)?;
    let configs = migrations::list_provider_configs_conn(&conn)?;
    let mut views = Vec::with_capacity(configs.len());
    for cfg in configs {
        let vault = vault::get_provider_secret_status(&cfg.id)?;
        views.push(ProviderWithVaultView {
            config: cfg,
            has_secret: vault.has_secret,
            masked_hint: vault.masked_hint,
        });
    }
    Ok(views)
}

#[tauri::command]
async fn sidecar_status(
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<SidecarStatus, String> {
    Ok(mgr.status())
}

#[tauri::command]
async fn sidecar_ensure_running(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<SidecarStatus, String> {
    let mgr_arc = Arc::clone(&mgr);
    let sup_arc = Arc::clone(&sup);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<SidecarStatus, String> {
        sup_arc.attach_db_path(db_path.clone());
        let status = mgr_arc.ensure_running()?;
        let conn = open_workspace_connection(&db_path)?;
        let configs = migrations::list_provider_configs_conn(&conn)?;
        mgr_arc.sync_providers_to_sidecar(&configs)?;
        Ok(status)
    })
    .await
    .map_err(|e| format!("Sidecar task join failed: {e}"))?
}

#[tauri::command]
async fn sidecar_stop(
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<SidecarStatus, String> {
    let mgr_arc = Arc::clone(&mgr);
    tauri::async_runtime::spawn_blocking(move || mgr_arc.stop())
        .await
        .map_err(|e| format!("Sidecar stop join failed: {e}"))?
}

#[tauri::command]
async fn sidecar_get_ws_credentials(
    app: tauri::AppHandle,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<UiWsCredentials, String> {
    let mgr_arc = Arc::clone(&mgr);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<UiWsCredentials, String> {
        let creds = mgr_arc.ui_ws_credentials()?;
        let conn = open_workspace_connection(&db_path)?;
        let configs = migrations::list_provider_configs_conn(&conn)?;
        mgr_arc.sync_providers_to_sidecar(&configs)?;
        Ok(creds)
    })
    .await
    .map_err(|e| format!("Sidecar WS credentials join failed: {e}"))?
}

fn build_sidecar_provider_action_payload(
    db_path: &Path,
    provider_id: &str,
) -> Result<(ProviderConfigRecord, serde_json::Value), String> {
    let conn = open_workspace_connection(db_path)?;
    let cfg = migrations::get_provider_config_conn(&conn, provider_id)?
        .ok_or_else(|| format!("Provider '{provider_id}' not found in SQLite"))?;
    let secret = vault::read_provider_secret_internal(&cfg.id)?;
    let mut provider_payload = SidecarManager::build_provider_payload_with_secret(&cfg, secret.as_ref())?;
    if secret.is_none() {
        provider_payload["secret_value"] = serde_json::Value::String(String::new());
    }
    let payload = serde_json::json!({
        "provider": provider_payload,
        "secret_value": secret.as_ref().map(|s| s.as_str()).unwrap_or(""),
        "timeout_s": 15.0
    });
    drop(secret);
    Ok((cfg, payload))
}

#[tauri::command]
async fn gateway_test_provider(
    app: tauri::AppHandle,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    provider_id: String,
) -> Result<serde_json::Value, String> {
    let mgr_arc = Arc::clone(&mgr);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<serde_json::Value, String> {
        let (cfg, body) = build_sidecar_provider_action_payload(&db_path, &provider_id)?;
        let path = format!("/api/providers/{}/test", cfg.id);
        let (status, resp) = mgr_arc.call_master_api("POST", &path, Some(&body), Duration::from_secs(20))?;
        if status >= 500 {
            return Err(format!("Gateway connection test error ({status}): {resp}"));
        }
        // Persist updated health_state, last_checked_at, and discovered_models back into SQLite.
        let conn = open_workspace_connection(&db_path)?;
        let health_state = resp["status"].as_str().unwrap_or("failed").to_string();
        let checked_at = resp["checked_at"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(migrations::current_utc_iso);
        let mut model_catalogue = cfg.model_catalogue.clone();
        if let Some(arr) = resp["discovered_models"].as_array() {
            if !arr.is_empty() {
                if let Ok(serialized) = serde_json::to_string(arr) {
                    model_catalogue = serialized;
                }
            }
        }
        let updated_input = UpsertProviderConfigInput {
            id: cfg.id.clone(),
            provider_type: cfg.provider_type.clone(),
            display_name: cfg.display_name.clone(),
            endpoint_url: cfg.endpoint_url.clone(),
            secret_ref: cfg.secret_ref.clone(),
            model_catalogue,
            default_model: cfg.default_model.clone(),
            routing_policy: cfg.routing_policy.clone(),
            budget_policy: cfg.budget_policy.clone(),
            health_state,
            last_checked_at: Some(checked_at),
            enabled: cfg.enabled,
        };
        let _ = migrations::upsert_provider_config_conn(
            &conn,
            &updated_input,
            &migrations::current_utc_iso(),
        )?;
        Ok(resp)
    })
    .await
    .map_err(|e| format!("Gateway test join failed: {e}"))?
}

#[tauri::command]
async fn gateway_discover_models(
    app: tauri::AppHandle,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    provider_id: String,
) -> Result<serde_json::Value, String> {
    let mgr_arc = Arc::clone(&mgr);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<serde_json::Value, String> {
        let (cfg, body) = build_sidecar_provider_action_payload(&db_path, &provider_id)?;
        let path = format!("/api/providers/{}/discover", cfg.id);
        let (status, resp) = mgr_arc.call_master_api("POST", &path, Some(&body), Duration::from_secs(20))?;
        if status >= 400 {
            let msg = resp["detail"]["message"]
                .as_str()
                .or_else(|| resp["detail"].as_str())
                .unwrap_or("Model discovery failed");
            return Err(format!("{msg} (HTTP {status})"));
        }
        if let Some(arr) = resp["models"].as_array() {
            if let Ok(serialized) = serde_json::to_string(arr) {
                let conn = open_workspace_connection(&db_path)?;
                let updated_input = UpsertProviderConfigInput {
                    id: cfg.id.clone(),
                    provider_type: cfg.provider_type.clone(),
                    display_name: cfg.display_name.clone(),
                    endpoint_url: cfg.endpoint_url.clone(),
                    secret_ref: cfg.secret_ref.clone(),
                    model_catalogue: serialized,
                    default_model: cfg.default_model.clone(),
                    routing_policy: cfg.routing_policy.clone(),
                    budget_policy: cfg.budget_policy.clone(),
                    health_state: cfg.health_state.clone(),
                    last_checked_at: Some(migrations::current_utc_iso()),
                    enabled: cfg.enabled,
                };
                let _ = migrations::upsert_provider_config_conn(
                    &conn,
                    &updated_input,
                    &migrations::current_utc_iso(),
                )?;
            }
        }
        Ok(resp)
    })
    .await
    .map_err(|e| format!("Model discovery join failed: {e}"))?
}

#[tauri::command]
async fn supervisor_probe_clis(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    refresh: Option<bool>,
) -> Result<Vec<RuntimeInstallation>, String> {
    let sup_arc = Arc::clone(&sup);
    if let Ok(db_dir) = resolve_db_directory(&app) {
        sup_arc.attach_db_path(db_dir.join(DB_FILENAME));
    }
    let do_refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || sup_arc.probe_clis(do_refresh))
        .await
        .map_err(|e| format!("Supervisor CLI discovery join failed: {e}"))?
}

#[tauri::command]
async fn supervisor_probe_cli_models(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    adapter_id: String,
    workspace_root: Option<String>,
    refresh: Option<bool>,
) -> Result<CliModelCatalogResponse, String> {
    let sup_arc = Arc::clone(&sup);
    if let Ok(db_dir) = resolve_db_directory(&app) {
        sup_arc.attach_db_path(db_dir.join(DB_FILENAME));
    }
    let do_refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        sup_arc.probe_cli_models(&adapter_id, workspace_root.as_deref(), do_refresh)
    })
    .await
    .map_err(|e| format!("Supervisor CLI model discovery join failed: {e}"))?
}

#[tauri::command]
async fn supervisor_set_cli_override(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    adapter_id: String,
    executable_path: Option<String>,
) -> Result<RuntimeInstallation, String> {
    let sup_arc = Arc::clone(&sup);
    tauri::async_runtime::spawn_blocking(move || {
        sup_arc.set_cli_override(&adapter_id, executable_path.as_deref())
    })
    .await
    .map_err(|e| format!("Supervisor override update join failed: {e}"))?
}

#[tauri::command]
async fn supervisor_canonicalize_workspace(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    workspace_root: String,
    target_path: Option<String>,
) -> Result<CanonicalWorkspaceResponse, String> {
    sup.canonicalize_workspace(&workspace_root, target_path.as_deref())
}

#[cfg(target_os = "windows")]
#[repr(C)]
pub(crate) struct BrowseInfoW {
    hwnd_owner: isize,
    pidl_root: *const std::ffi::c_void,
    psz_display_name: *mut u16,
    lpsz_title: *const u16,
    ul_flags: u32,
    lpfn: *const std::ffi::c_void,
    lparam: isize,
    i_image: i32,
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
extern "system" {
    fn SHBrowseForFolderW(lpbi: *mut BrowseInfoW) -> *mut std::ffi::c_void;
    fn SHGetPathFromIDListW(pidl: *const std::ffi::c_void, psz_path: *mut u16) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(pv_reserved: *const std::ffi::c_void, dw_co_init: u32) -> i32;
    fn CoUninitialize();
    fn CoTaskMemFree(pv: *mut std::ffi::c_void);
}

#[cfg(target_os = "windows")]
fn open_native_folder_dialog(prompt_title: Option<&str>) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    unsafe {
        let co_hr = CoInitializeEx(std::ptr::null(), 0x2); // COINIT_APARTMENTTHREADED
        let title_wide: Vec<u16> = prompt_title
            .unwrap_or("Select project or workspace folder for AtelierOS")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut display_buf = [0u16; 260];
        let mut path_buf = [0u16; 32768];
        let mut bi = BrowseInfoW {
            hwnd_owner: 0,
            pidl_root: std::ptr::null(),
            psz_display_name: display_buf.as_mut_ptr(),
            lpsz_title: title_wide.as_ptr(),
            ul_flags: 0x0001 | 0x0040, // BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE
            lpfn: std::ptr::null(),
            lparam: 0,
            i_image: 0,
        };
        let pidl = SHBrowseForFolderW(&mut bi);
        let picked = if !pidl.is_null() {
            let ok = SHGetPathFromIDListW(pidl, path_buf.as_mut_ptr());
            CoTaskMemFree(pidl);
            if ok != 0 {
                let len = path_buf.iter().position(|&c| c == 0).unwrap_or(0);
                if len > 0 {
                    Some(PathBuf::from(OsString::from_wide(&path_buf[..len])))
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };
        if co_hr == 0 || co_hr == 1 {
            CoUninitialize();
        }
        picked
    }
}

#[cfg(not(target_os = "windows"))]
fn open_native_folder_dialog(_prompt_title: Option<&str>) -> Option<PathBuf> {
    None
}

fn attach_sup_db(app: &tauri::AppHandle, sup: &Arc<RuntimeSupervisor>) -> Result<(), String> {
    let db_dir = resolve_db_directory(app)?;
    sup.attach_db_path(db_dir.join(DB_FILENAME));
    Ok(())
}

#[tauri::command]
fn projects_list_suggested_roots(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Vec<SuggestedUserRoot> {
    sup.list_suggested_project_roots()
}

#[tauri::command]
fn projects_list_approved_roots(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<ApprovedRootRecord>, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.list_approved_project_roots()
}

#[tauri::command]
fn projects_upsert_approved_root(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    label: String,
    canonical_path: String,
    source: Option<String>,
    enabled: Option<bool>,
) -> Result<ApprovedRootRecord, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.upsert_approved_project_root(
        &label,
        &canonical_path,
        source.as_deref().unwrap_or("user_selected"),
        enabled.unwrap_or(true),
    )
}

#[tauri::command]
fn projects_remove_approved_root(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    root_id: String,
) -> Result<bool, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.remove_approved_project_root(&root_id)
}

#[tauri::command]
async fn projects_scan_approved(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    root_id: Option<String>,
    scan_id: Option<String>,
) -> Result<ProjectScanSummary, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    let sid = scan_id.unwrap_or_else(|| {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        format!("scan_{now_ms}")
    });
    let app_emit = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        sup_arc.scan_approved_projects(&sid, root_id.as_deref(), |prog| {
            let _ = app_emit.emit("atelier://project-scan-progress", prog);
        })
    })
    .await
    .map_err(|e| format!("Project discovery scan join failed: {e}"))?
}

#[tauri::command]
fn projects_cancel_scan(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    scan_id: String,
) -> bool {
    sup.cancel_project_scan(&scan_id)
}

#[tauri::command]
fn projects_list_discovered(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<DiscoveredProjectRecord>, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.list_discovered_projects()
}

#[tauri::command]
fn projects_search(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    query: String,
    limit: Option<usize>,
) -> Result<ProjectResolutionResult, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.search_approved_projects(&query, limit.unwrap_or(10))
}

#[tauri::command]
fn projects_register_or_mark_used(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    canonical_path: String,
    mark_used: Option<bool>,
) -> Result<DiscoveredProjectRecord, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    sup_arc.register_or_mark_project_used(&canonical_path, mark_used.unwrap_or(true))
}

#[tauri::command]
async fn projects_pick_folder(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    prompt_title: Option<String>,
) -> Result<Option<DiscoveredProjectRecord>, String> {
    let sup_arc = Arc::clone(&sup);
    attach_sup_db(&app, &sup_arc)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = open_native_folder_dialog(prompt_title.as_deref()) else {
            return Ok(None);
        };
        let raw = picked.to_string_lossy().to_string();
        let proj = sup_arc.register_or_mark_project_used(&raw, true)?;
        Ok(Some(proj))
    })
    .await
    .map_err(|e| format!("Native folder picker join failed: {e}"))?
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartTerminalSessionInput {
    #[serde(default)]
    session_id: Option<String>,
    agent_id: String,
    #[serde(default)]
    agent_name: Option<String>,
    adapter_id: String,
    #[serde(default)]
    shell_profile: Option<String>,
    workspace_root: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    isolation_class: Option<runtime_supervisor::process::IsolationClass>,
    #[serde(default)]
    cols: Option<u16>,
    #[serde(default)]
    rows: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StartedTerminalSessionResponse {
    session_info: runtime_supervisor::process::SupervisedSessionInfo,
    session_record: migrations::AgentSessionRecord,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedSessionHistoryResponse {
    session: migrations::AgentSessionRecord,
    events: Vec<migrations::ExecutionEventRecord>,
    transcript_text: String,
    transcript_truncated: bool,
    live_active: bool,
}

fn generate_runtime_id(prefix: &str) -> String {
    let suffix = sidecar::generate_entropy_hex_256()
        .map(|h| h.chars().take(12).collect::<String>())
        .unwrap_or_else(|_| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos().to_string())
                .unwrap_or_else(|_| "0".to_string())
        });
    format!("{prefix}-{suffix}")
}

fn read_bounded_transcript_tail(
    transcript_dir: &Path,
    transcript_path_str: Option<&str>,
    max_bytes: usize,
) -> (String, bool) {
    let Some(raw_path) = transcript_path_str.map(str::trim).filter(|s| !s.is_empty()) else {
        return (String::new(), false);
    };
    let Ok(canon_dir) = fs::canonicalize(transcript_dir) else {
        return (String::new(), false);
    };
    let Ok(canon_file) = fs::canonicalize(Path::new(raw_path)) else {
        return (String::new(), false);
    };
    // Enforce transcript containment inside the app's transcripts directory.
    if !canon_file.starts_with(&canon_dir) || !canon_file.is_file() {
        return (String::new(), false);
    }
    let Ok(bytes) = fs::read(&canon_file) else {
        return (String::new(), false);
    };
    if bytes.len() <= max_bytes {
        return (String::from_utf8_lossy(&bytes).into_owned(), false);
    }
    let start = bytes.len() - max_bytes;
    let slice = &bytes[start..];
    // Align to first newline when trimmed so we don't start mid-escape or mid-UTF8 sequence.
    let aligned = slice
        .iter()
        .position(|&b| b == b'\n')
        .map(|idx| &slice[idx + 1..])
        .unwrap_or(slice);
    (String::from_utf8_lossy(aligned).into_owned(), true)
}

#[tauri::command]
async fn runtime_start_terminal_session(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: StartTerminalSessionInput,
) -> Result<StartedTerminalSessionResponse, String> {
    let sup_arc = Arc::clone(&sup);
    let db_dir = resolve_db_directory(&app)?;
    let db_path = db_dir.join(DB_FILENAME);
    let transcript_dir = db_dir.join("transcripts");
    let home_default = resolve_user_home_workspace(&app, &db_dir);

    tauri::async_runtime::spawn_blocking(move || -> Result<StartedTerminalSessionResponse, String> {
        sup_arc.attach_db_path(db_path.clone());
        let session_id = match input.session_id.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(raw) => runtime_supervisor::validate_session_id(raw)?,
            None => generate_runtime_id("term"),
        };
        let agent_id = migrations::sanitize_runtime_id("agentId", &input.agent_id)?;
        let isolation = input
            .isolation_class
            .unwrap_or(runtime_supervisor::process::IsolationClass::HostSupervised);

        let effective_workspace = {
            let trimmed = input.workspace_root.trim();
            if trimmed.is_empty() || trimmed == "." {
                home_default
            } else {
                trimmed.to_string()
            }
        };

        let (executable_override, resolved_args) = if input.adapter_id == "shell" {
            let profile = input.shell_profile.as_deref().unwrap_or("auto");
            let (exe_path, default_args) =
                runtime_supervisor::discovery::resolve_shell_profile(profile)?;
            let args = if input.args.is_empty() {
                default_args
            } else {
                input.args.clone()
            };
            (Some(exe_path.to_string_lossy().to_string()), args)
        } else {
            (None, input.args.clone())
        };

        let info = sup_arc.spawn_process(runtime_supervisor::SpawnProcessRequest {
            session_id: session_id.clone(),
            adapter_id: input.adapter_id.clone(),
            executable_override,
            args: resolved_args,
            workspace_root: effective_workspace,
            transport_mode: runtime_supervisor::process::TransportMode::Conpty,
            isolation_class: isolation,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: input.cols,
            rows: input.rows,
            known_secrets: None,
            transcript_dir: Some(transcript_dir.to_string_lossy().to_string()),
            mcp_server_id: None,
            mcp_env_refs: None,
        })?;

        let now_iso = migrations::current_utc_iso();
        let isolation_str = match info.isolation_class {
            runtime_supervisor::process::IsolationClass::HostSupervised => "host_supervised",
            runtime_supervisor::process::IsolationClass::CliSandbox => "cli_sandbox",
            runtime_supervisor::process::IsolationClass::ContainerSandbox => "container_sandbox",
        };
        let transcript_file = transcript_dir.join(format!("{session_id}.log"));
        let session_record = migrations::AgentSessionRecord {
            id: session_id.clone(),
            agent_id: agent_id.clone(),
            adapter: info.adapter_id.clone(),
            transport_mode: "conpty".to_string(),
            upstream_session_id: None,
            process_id: Some(i64::from(info.pid)),
            working_directory: info.workspace_root.clone(),
            model_resolved: None,
            auth_mode: "cli_native".to_string(),
            isolation_mode: isolation_str.to_string(),
            status: "active".to_string(),
            exit_code: info.exit_code,
            last_event_cursor: 0,
            transcript_path: Some(transcript_file.to_string_lossy().to_string()),
            capabilities_json: serde_json::json!({
                "interactivePty": true,
                "isolation": isolation_str,
            })
            .to_string(),
            started_at: info.started_at.clone(),
            ended_at: None,
            display_label: None,
            archived_at: None,
        };

        let run_id = format!("run-{session_id}");
        let secrets = sup_arc.collected_runtime_secrets();
        let conn = open_workspace_connection(&db_path)?;
        // Never clobber an existing agent's runtime_adapter, role, display_name, or failed state when opening a terminal session.
        let role_for_insert = if info.adapter_id == "shell" {
            "shell_console"
        } else {
            "coding_agent"
        };
        migrations::ensure_runtime_agent_with_identity_conn(
            &conn,
            &agent_id,
            input.agent_name.as_deref(),
            role_for_insert,
            &info.adapter_id,
            &info.workspace_root,
            isolation_str,
            &now_iso,
        )?;
        if let Ok(Some(existing_agent)) = migrations::get_runtime_agent_conn(&conn, &agent_id) {
            let matches_adapter = existing_agent.runtime_adapter.eq_ignore_ascii_case(&info.adapter_id);
            if matches_adapter && matches!(existing_agent.state.as_str(), "ready" | "idle" | "stopped" | "completed") {
                let _ = migrations::transition_runtime_agent_conn(
                    &conn,
                    &migrations::TransitionAgentInput {
                        agent_id: agent_id.clone(),
                        next_state: "working".to_string(),
                        reason: Some("terminal_session_started".to_string()),
                        now_iso: now_iso.clone(),
                    },
                );
            }
        }
        migrations::upsert_agent_session_conn(&conn, &session_record)?;
        migrations::upsert_process_run_conn(
            &conn,
            &migrations::ProcessRunRecord {
                id: run_id.clone(),
                agent_id: agent_id.clone(),
                session_id: Some(session_id.clone()),
                task_id: None,
                parent_run_id: None,
                adapter_id: info.adapter_id.clone(),
                executable_path: info.executable_path.clone(),
                executable_version: None,
                isolation_mode: isolation_str.to_string(),
                transport_mode: "conpty".to_string(),
                process_id: Some(i64::from(info.pid)),
                lifecycle_state: "running".to_string(),
                exit_code: None,
                error_code: None,
                resource_summary: None,
                started_at: info.started_at.clone(),
                ended_at: None,
            },
        )?;
        let _ = migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: format!("ev-created-{session_id}"),
                schema_version: 1,
                correlation_id: session_id.clone(),
                agent_id,
                run_id: Some(run_id),
                session_id: Some(session_id.clone()),
                task_id: None,
                event_type: "session.created".to_string(),
                source: "rust_supervisor".to_string(),
                occurred_at: now_iso,
                payload_json: serde_json::json!({
                    "adapter": info.adapter_id,
                    "transportMode": "conpty",
                    "isolationClass": isolation_str,
                    "pid": info.pid,
                    "workingDirectory": info.workspace_root,
                })
                .to_string(),
                redacted: false,
            },
            &secrets,
        )?;

        Ok(StartedTerminalSessionResponse {
            session_info: info,
            session_record,
        })
    })
    .await
    .map_err(|e| format!("Start ConPTY terminal task join failed: {e}"))?
}

#[tauri::command]
async fn runtime_poll_terminal_output(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    after_seq: Option<u64>,
    wait_ms: Option<u64>,
) -> Result<runtime_supervisor::process::ProcessEventsPage, String> {
    let sup_arc = Arc::clone(&sup);
    let seq = after_seq.unwrap_or(0);
    let wait = wait_ms.unwrap_or(0).min(1000);
    tauri::async_runtime::spawn_blocking(move || sup_arc.poll_session_events(&session_id, seq, wait))
        .await
        .map_err(|e| format!("Poll ConPTY terminal output join failed: {e}"))?
}

#[tauri::command]
async fn runtime_stream_terminal_output(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    after_seq: Option<u64>,
    on_event: tauri::ipc::Channel<runtime_supervisor::process::ProcessEventsPage>,
) -> Result<(), String> {
    let sup_arc = Arc::clone(&sup);
    let gen = sup_arc.begin_terminal_stream(&session_id)?;
    let mut seq = after_seq.unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut last_state: Option<runtime_supervisor::process::ProcessLifecycleState> = None;
        let mut last_exit: Option<i32> = None;
        let mut last_dropped: u64 = 0;
        while sup_arc.is_terminal_stream_current(&session_id, gen) {
            let page = sup_arc.poll_session_events(&session_id, seq, 100)?;
            let state_changed = last_state != Some(page.state) || last_exit != page.exit_code;
            let dropped_changed = page.dropped_bytes != last_dropped;
            let has_chunks = !page.chunks.is_empty();
            let is_terminal = matches!(
                page.state,
                runtime_supervisor::process::ProcessLifecycleState::Exited
                    | runtime_supervisor::process::ProcessLifecycleState::Terminated
                    | runtime_supervisor::process::ProcessLifecycleState::Failed
            );
            if has_chunks || state_changed || dropped_changed {
                seq = page.next_seq.saturating_sub(1);
                last_state = Some(page.state);
                last_exit = page.exit_code;
                last_dropped = page.dropped_bytes;
                if on_event.send(page).is_err() {
                    break;
                }
            }
            if is_terminal && !has_chunks {
                break;
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Stream ConPTY terminal output join failed: {e}"))?
}

#[tauri::command]
fn runtime_stop_terminal_stream(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
) {
    sup.stop_terminal_stream(&session_id);
}

#[tauri::command]
async fn runtime_write_terminal_input(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    data: String,
    sensitive: Option<bool>,
) -> Result<(), String> {
    let sup_arc = Arc::clone(&sup);
    let is_sensitive = sensitive.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        sup_arc.write_session_stdin_with_options(&session_id, data.as_bytes(), is_sensitive)
    })
    .await
    .map_err(|e| format!("Write ConPTY terminal input join failed: {e}"))?
}

#[tauri::command]
async fn runtime_resize_terminal(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    sup.resize_session(&session_id, cols, rows)
}

#[tauri::command]
async fn runtime_interrupt_terminal(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
) -> Result<(), String> {
    sup.interrupt_session(&session_id)
}

#[tauri::command]
async fn runtime_terminate_terminal(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    grace_ms: Option<u64>,
) -> Result<runtime_supervisor::process::SupervisedSessionInfo, String> {
    let sup_arc = Arc::clone(&sup);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let grace = grace_ms.unwrap_or(500).min(5000);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<runtime_supervisor::process::SupervisedSessionInfo, String> {
            sup_arc.attach_db_path(db_path.clone());
            let info = sup_arc.terminate_session(&session_id, grace)?;
            let conn = open_workspace_connection(&db_path)?;
            let now_iso = migrations::current_utc_iso();
            let secrets = sup_arc.collected_runtime_secrets();
            let _ = migrations::append_execution_event_conn(
                &conn,
                &migrations::ExecutionEventInput {
                    event_id: format!("ev-terminated-{session_id}"),
                    schema_version: 1,
                    correlation_id: session_id.clone(),
                    agent_id: migrations::get_agent_session_conn(&conn, &session_id)?
                        .map(|s| s.agent_id)
                        .unwrap_or_else(|| "unknown".to_string()),
                    run_id: Some(format!("run-{session_id}")),
                    session_id: Some(session_id),
                    task_id: None,
                    event_type: "session.closed".to_string(),
                    source: "rust_supervisor".to_string(),
                    occurred_at: now_iso,
                    payload_json: serde_json::json!({
                        "reason": "user_terminated",
                        "exitCode": info.exit_code,
                    })
                    .to_string(),
                    redacted: false,
                },
                &secrets,
            );
            Ok(info)
        },
    )
    .await
    .map_err(|e| format!("Terminate ConPTY terminal join failed: {e}"))?
}

#[tauri::command]
fn db_list_runtime_sessions(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
    limit: Option<usize>,
    include_archived: Option<bool>,
) -> Result<Vec<migrations::AgentSessionRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_agent_sessions_filtered_conn(
        &conn,
        agent_id.as_deref(),
        limit.unwrap_or(50),
        include_archived.unwrap_or(false),
    )
}

#[tauri::command]
fn db_rename_runtime_session(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    display_label: String,
) -> Result<migrations::AgentSessionRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::rename_agent_session_conn(&conn, &session_id, &display_label)
}

#[tauri::command]
fn db_archive_runtime_session(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
    archived: bool,
) -> Result<migrations::AgentSessionRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    let now_iso = migrations::current_utc_iso();
    migrations::set_agent_session_archived_conn(&conn, &session_id, archived, &now_iso)
}

#[tauri::command]
fn db_clear_finished_runtime_sessions(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
) -> Result<usize, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let live_ids: std::collections::HashSet<String> = sup
        .list_sessions()
        .unwrap_or_default()
        .into_iter()
        .filter(|s| {
            matches!(
                s.state,
                runtime_supervisor::process::ProcessLifecycleState::Starting
                    | runtime_supervisor::process::ProcessLifecycleState::Running
                    | runtime_supervisor::process::ProcessLifecycleState::Stopping
            )
        })
        .map(|s| s.session_id)
        .collect();
    let conn = open_workspace_connection(&db_path)?;
    let now_iso = migrations::current_utc_iso();
    migrations::archive_finished_agent_sessions_conn(
        &conn,
        agent_id.as_deref(),
        &live_ids,
        &now_iso,
    )
}

#[tauri::command]
fn db_delete_runtime_session(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
) -> Result<migrations::SessionRemovalResult, String> {
    let valid_id = runtime_supervisor::validate_session_id(&session_id)?;
    let is_live = sup
        .session_info(&valid_id)
        .map(|i| {
            matches!(
                i.state,
                runtime_supervisor::process::ProcessLifecycleState::Starting
                    | runtime_supervisor::process::ProcessLifecycleState::Running
                    | runtime_supervisor::process::ProcessLifecycleState::Stopping
            )
        })
        .unwrap_or(false);
    if is_live {
        return Err("Session is still running. Stop it before removing its local record.".to_string());
    }
    let db_dir = resolve_db_directory(&app)?;
    let db_path = db_dir.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let mut conn = open_workspace_connection(&db_path)?;
    let now_iso = migrations::current_utc_iso();
    let (mut result, transcript_opt) =
        migrations::delete_or_archive_local_session_conn(&mut conn, &valid_id, &now_iso)?;
    if let Some(raw_transcript) = transcript_opt {
        let tdir = db_dir.join("transcripts");
        if let (Ok(canon_dir), Ok(canon_file)) = (
            fs::canonicalize(&tdir),
            fs::canonicalize(Path::new(raw_transcript.trim())),
        ) {
            if canon_file.starts_with(&canon_dir)
                && canon_file.is_file()
                && fs::remove_file(&canon_file).is_ok()
            {
                result.transcript_removed = true;
            }
        }
    }
    Ok(result)
}

#[tauri::command]
fn db_get_session_history(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: String,
) -> Result<PersistedSessionHistoryResponse, String> {
    let db_dir = resolve_db_directory(&app)?;
    let db_path = db_dir.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    let session = migrations::get_agent_session_conn(&conn, &session_id)?
        .ok_or_else(|| format!("Session '{session_id}' not found in SQLite"))?;
    let events = migrations::list_session_events_conn(&conn, &session_id, 0, 200)?;
    let (transcript_text, transcript_truncated) = read_bounded_transcript_tail(
        &db_dir.join("transcripts"),
        session.transcript_path.as_deref(),
        256 * 1024,
    );
    let live_active = sup
        .session_info(&session_id)
        .map(|i| {
            matches!(
                i.state,
                runtime_supervisor::process::ProcessLifecycleState::Starting
                    | runtime_supervisor::process::ProcessLifecycleState::Running
                    | runtime_supervisor::process::ProcessLifecycleState::Stopping
            )
        })
        .unwrap_or(false);
    Ok(PersistedSessionHistoryResponse {
        session,
        events,
        transcript_text,
        transcript_truncated,
        live_active,
    })
}

fn call_sidecar_runtime_json(
    app: &tauri::AppHandle,
    sup: &Arc<RuntimeSupervisor>,
    mgr: &Arc<SidecarManager>,
    method: &str,
    path: &str,
    body: Option<&serde_json::Value>,
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    let db_path = resolve_db_directory(app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path);
    let (status, resp) = mgr.call_master_api(method, path, body, timeout)?;
    if status >= 400 {
        let msg = resp["detail"]
            .as_str()
            .or_else(|| resp["error"].as_str())
            .unwrap_or("Runtime sidecar request failed");
        return Err(format!("{msg} (HTTP {status})"));
    }
    Ok(resp)
}

fn validate_orchestrator_id(raw: &str, field: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(format!("{field} must be 1..=128 characters"));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
        || trimmed.contains("..")
    {
        return Err(format!("Invalid {field} characters"));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
async fn orchestrator_get_status(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "GET",
            "/api/orchestrator/status",
            None,
            Duration::from_secs(15),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator status join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_set_config(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    max_concurrent_cli_agents: u8,
) -> Result<serde_json::Value, String> {
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = serde_json::json!({ "maxConcurrentCliAgents": max_concurrent_cli_agents.clamp(1, 4) });
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            "/api/orchestrator/config",
            Some(&body),
            Duration::from_secs(15),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator config join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_dispatch_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    task_id: String,
    wait: Option<bool>,
    timeout_s: Option<f64>,
) -> Result<serde_json::Value, String> {
    let valid_tid = validate_orchestrator_id(&task_id, "taskId")?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = serde_json::json!({
        "wait": wait.unwrap_or(false),
        "timeoutS": timeout_s.unwrap_or(300.0).clamp(1.0, 1800.0),
    });
    let path = format!("/api/orchestrator/tasks/{valid_tid}/dispatch");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&body),
            Duration::from_secs(120),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator dispatch join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_cancel_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    task_id: String,
) -> Result<serde_json::Value, String> {
    let valid_tid = validate_orchestrator_id(&task_id, "taskId")?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let path = format!("/api/orchestrator/tasks/{valid_tid}/cancel");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            None,
            Duration::from_secs(20),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator cancel join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_verify_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    task_id: String,
    options: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let valid_tid = validate_orchestrator_id(&task_id, "taskId")?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = options.unwrap_or_else(|| serde_json::json!({}));
    let path = format!("/api/orchestrator/tasks/{valid_tid}/verify");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&body),
            Duration::from_secs(120),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator verify join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_request_review(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    task_id: String,
    options: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let valid_tid = validate_orchestrator_id(&task_id, "taskId")?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = options.unwrap_or_else(|| serde_json::json!({}));
    let path = format!("/api/orchestrator/tasks/{valid_tid}/request-review");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&body),
            Duration::from_secs(180),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator review join failed: {e}"))?
}

#[tauri::command]
async fn orchestrator_decide_approval(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    approval_id: String,
    decision: String,
    decided_by: Option<String>,
    expected_action_digest: Option<String>,
) -> Result<serde_json::Value, String> {
    let valid_aid = validate_orchestrator_id(&approval_id, "approvalId")?;
    let norm_dec = decision.trim().to_ascii_lowercase();
    if norm_dec != "approved" && norm_dec != "denied" {
        return Err("decision must be 'approved' or 'denied'".to_string());
    }
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = serde_json::json!({
        "decision": norm_dec,
        "decidedBy": decided_by.unwrap_or_else(|| "desktop_operator".to_string()),
        "expectedActionDigest": expected_action_digest,
    });
    let path = format!("/api/approvals/{valid_aid}/decide");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&body),
            Duration::from_secs(20),
        )
    })
    .await
    .map_err(|e| format!("Orchestrator approval decision join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_capabilities(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "GET",
            "/api/runtimes/capabilities",
            None,
            Duration::from_secs(20),
        )
    })
    .await
    .map_err(|e| format!("Runtime capabilities join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_start_session(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            "/api/runtimes/sessions/start",
            Some(&request),
            Duration::from_secs(90),
        )
    })
    .await
    .map_err(|e| format!("Runtime ACP start join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_send_prompt(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    session_id: String,
    prompt: String,
    wait: Option<bool>,
) -> Result<serde_json::Value, String> {
    let valid_sid = runtime_supervisor::validate_session_id(&session_id)?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let body = serde_json::json!({ "prompt": prompt, "wait": wait.unwrap_or(false) });
    let path = format!("/api/runtimes/sessions/{valid_sid}/prompt");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&body),
            Duration::from_secs(180),
        )
    })
    .await
    .map_err(|e| format!("Runtime ACP prompt join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_poll_events(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    session_id: String,
    after_cursor: Option<u64>,
) -> Result<serde_json::Value, String> {
    let valid_sid = runtime_supervisor::validate_session_id(&session_id)?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let path = format!(
        "/api/runtimes/sessions/{valid_sid}/events?afterCursor={}",
        after_cursor.unwrap_or(0)
    );
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "GET",
            &path,
            None,
            Duration::from_secs(10),
        )
    })
    .await
    .map_err(|e| format!("Runtime ACP poll join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_interrupt(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    session_id: String,
) -> Result<serde_json::Value, String> {
    let valid_sid = runtime_supervisor::validate_session_id(&session_id)?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let path = format!("/api/runtimes/sessions/{valid_sid}/interrupt");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&serde_json::json!({})),
            Duration::from_secs(10),
        )
    })
    .await
    .map_err(|e| format!("Runtime ACP interrupt join failed: {e}"))?
}

#[tauri::command]
async fn runtime_acp_stop(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    session_id: String,
) -> Result<serde_json::Value, String> {
    let valid_sid = runtime_supervisor::validate_session_id(&session_id)?;
    let sup_arc = Arc::clone(&sup);
    let mgr_arc = Arc::clone(&mgr);
    let path = format!("/api/runtimes/sessions/{valid_sid}/stop");
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(
            &app,
            &sup_arc,
            &mgr_arc,
            "POST",
            &path,
            Some(&serde_json::json!({})),
            Duration::from_secs(15),
        )
    })
    .await
    .map_err(|e| format!("Runtime ACP stop join failed: {e}"))?
}

#[tauri::command]
fn db_list_runtime_agents(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<migrations::RuntimeAgentRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_runtime_agents_conn(&conn)
}

#[tauri::command]
fn db_upsert_runtime_agent(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent: migrations::RuntimeAgentRecord,
) -> Result<migrations::RuntimeAgentRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::upsert_runtime_agent_conn(&conn, &agent)?;
    migrations::get_runtime_agent_conn(&conn, &agent.id)?
        .ok_or_else(|| format!("Agent '{}' missing after upsert", agent.id))
}

#[tauri::command]
fn db_transition_runtime_agent(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: migrations::TransitionAgentInput,
) -> Result<migrations::RuntimeAgentRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::transition_runtime_agent_conn(&conn, &input)
}

#[tauri::command]
fn db_list_tasks(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    owner_agent_id: Option<String>,
    status_filter: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::TaskRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_tasks_conn(
        &conn,
        owner_agent_id.as_deref(),
        status_filter.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_search_tasks(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    query: Option<String>,
    owner_agent_id: Option<String>,
    status_filter: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::TaskRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::search_tasks_conn(
        &conn,
        query.as_deref(),
        owner_agent_id.as_deref(),
        status_filter.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_upsert_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut task: migrations::TaskRecord,
) -> Result<migrations::TaskRecord, String> {
    if let Some(ws) = task.project_workspace.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let canon = runtime_supervisor::workspace::canonicalize_workspace_root(ws)?;
        task.project_workspace = Some(canon.display_root);
    } else {
        task.project_workspace = None;
    }
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::upsert_task_conn(&conn, &task)
}

#[tauri::command]
fn db_transition_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: migrations::TransitionTaskInput,
) -> Result<migrations::TaskRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::transition_task_conn(&conn, &input)
}

#[tauri::command]
fn db_list_approvals(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    decision_filter: Option<String>,
    agent_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::ApprovalRequestRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_approval_requests_conn(
        &conn,
        decision_filter.as_deref(),
        agent_id.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_decide_approval(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: migrations::DecideApprovalInput,
) -> Result<migrations::ApprovalRequestRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::decide_approval_request_conn(&conn, &input)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn db_search_inbox_items(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    query: Option<String>,
    item_type: Option<String>,
    status_filter: Option<String>,
    agent_id: Option<String>,
    task_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::InboxItemRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::search_inbox_items_conn(
        &conn,
        query.as_deref(),
        item_type.as_deref(),
        status_filter.as_deref(),
        agent_id.as_deref(),
        task_id.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_transition_inbox_item(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: migrations::TransitionInboxInput,
) -> Result<migrations::InboxItemRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::transition_inbox_item_conn(&conn, &input)
}

#[tauri::command]
fn db_mark_all_inbox_read(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    now_iso: Option<String>,
) -> Result<usize, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::mark_all_inbox_read_conn(&conn, now_iso.as_deref().unwrap_or(""))
}

#[tauri::command]
fn db_inbox_unread_count(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<usize, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::count_unread_inbox_items_conn(&conn)
}

#[tauri::command]
fn db_list_execution_events(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
    task_id: Option<String>,
    session_id: Option<String>,
    after_seq: Option<i64>,
    limit: Option<usize>,
) -> Result<Vec<migrations::ExecutionEventRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_execution_events_conn(
        &conn,
        agent_id.as_deref(),
        task_id.as_deref(),
        session_id.as_deref(),
        after_seq.unwrap_or(0),
        limit.unwrap_or(200),
    )
}

fn resolve_supervised_session_for_process_control(
    conn: &rusqlite::Connection,
    session_id: Option<&str>,
    run_id: Option<&str>,
) -> Result<(String, Option<String>), String> {
    let clean_rid = match run_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(migrations::sanitize_runtime_id("runId", raw)?),
        None => None,
    };
    let clean_sid = match session_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(migrations::sanitize_runtime_id("sessionId", raw)?),
        None => None,
    };
    if let Some(sid) = clean_sid {
        return Ok((sid, clean_rid));
    }
    let Some(rid) = clean_rid else {
        return Err("Either sessionId or runId is required to control a supervised process".to_string());
    };
    let mapped_sid: Option<String> = conn
        .query_row(
            "SELECT session_id FROM process_runs WHERE id = ?1 LIMIT 1",
            rusqlite::params![&rid],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed resolving session for run '{rid}': {e}"))?;
    let sid = mapped_sid.ok_or_else(|| {
        format!("Process run '{rid}' has no associated supervised session handle")
    })?;
    Ok((sid, Some(rid)))
}

#[tauri::command]
async fn runtime_interrupt_process(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: Option<String>,
    run_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let sup_arc = Arc::clone(&sup);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<serde_json::Value, String> {
        sup_arc.attach_db_path(db_path.clone());
        let conn = open_workspace_connection(&db_path)?;
        let (sid, resolved_rid) = resolve_supervised_session_for_process_control(
            &conn,
            session_id.as_deref(),
            run_id.as_deref(),
        )?;
        sup_arc.interrupt_session(&sid)?;
        let now_iso = migrations::current_utc_iso();
        let _ = conn.execute(
            "UPDATE process_runs
             SET lifecycle_state = 'interrupting'
             WHERE (id = ?1 OR session_id = ?2)
               AND lifecycle_state IN ('spawning', 'running')",
            rusqlite::params![&resolved_rid, &sid],
        );
        let agent_id = migrations::get_agent_session_conn(&conn, &sid)?
            .map(|s| s.agent_id)
            .unwrap_or_else(|| "unknown".to_string());
        let secrets = sup_arc.collected_runtime_secrets();
        let _ = migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: format!("ev-proc-int-{sid}-{}", now_iso.replace([':', '-'], "")),
                schema_version: 1,
                correlation_id: resolved_rid.clone().unwrap_or_else(|| sid.clone()),
                agent_id,
                run_id: resolved_rid.clone(),
                session_id: Some(sid.clone()),
                task_id: None,
                event_type: "process.interrupted".to_string(),
                source: "rust_supervisor".to_string(),
                occurred_at: now_iso,
                payload_json: serde_json::json!({
                    "reason": "operator_graceful_interrupt",
                    "sessionId": &sid,
                })
                .to_string(),
                redacted: false,
            },
            &secrets,
        );
        Ok(serde_json::json!({
            "ok": true,
            "sessionId": sid,
            "runId": resolved_rid,
        }))
    })
    .await
    .map_err(|e| format!("Process interrupt join failed: {e}"))?
}

#[tauri::command]
async fn runtime_terminate_process(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    session_id: Option<String>,
    run_id: Option<String>,
    grace_ms: Option<u64>,
) -> Result<runtime_supervisor::process::SupervisedSessionInfo, String> {
    let sup_arc = Arc::clone(&sup);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    let grace = grace_ms.unwrap_or(500).min(5000);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<runtime_supervisor::process::SupervisedSessionInfo, String> {
            sup_arc.attach_db_path(db_path.clone());
            let conn = open_workspace_connection(&db_path)?;
            let (sid, resolved_rid) = resolve_supervised_session_for_process_control(
                &conn,
                session_id.as_deref(),
                run_id.as_deref(),
            )?;
            let info = sup_arc.terminate_session(&sid, grace)?;
            let now_iso = migrations::current_utc_iso();
            let secrets = sup_arc.collected_runtime_secrets();
            let agent_id = migrations::get_agent_session_conn(&conn, &sid)?
                .map(|s| s.agent_id)
                .unwrap_or_else(|| "unknown".to_string());
            let _ = migrations::append_execution_event_conn(
                &conn,
                &migrations::ExecutionEventInput {
                    event_id: format!("ev-proc-term-{sid}"),
                    schema_version: 1,
                    correlation_id: resolved_rid.clone().unwrap_or_else(|| sid.clone()),
                    agent_id,
                    run_id: resolved_rid.or_else(|| Some(format!("run-{sid}"))),
                    session_id: Some(sid),
                    task_id: None,
                    event_type: "session.closed".to_string(),
                    source: "rust_supervisor".to_string(),
                    occurred_at: now_iso,
                    payload_json: serde_json::json!({
                        "reason": "operator_terminated",
                        "exitCode": info.exit_code,
                    })
                    .to_string(),
                    redacted: false,
                },
                &secrets,
            );
            Ok(info)
        },
    )
    .await
    .map_err(|e| format!("Process terminate join failed: {e}"))?
}

#[tauri::command]
fn db_list_process_runs(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
    task_id: Option<String>,
    session_id: Option<String>,
    lifecycle_state: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::ProcessRunRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_process_runs_filtered_conn(
        &conn,
        agent_id.as_deref(),
        task_id.as_deref(),
        session_id.as_deref(),
        lifecycle_state.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn runtime_list_live_sessions(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<runtime_supervisor::process::SupervisedSessionInfo>, String> {
    sup.list_sessions()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSkillEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub source_path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMcpServerEntry {
    pub name: String,
    pub transport: String,
    pub target_preview: String,
    pub env_keys: Vec<String>,
    pub disabled: bool,
    pub connection_state: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCapabilitiesScan {
    pub workspace_root: String,
    pub skills: Vec<WorkspaceSkillEntry>,
    pub mcp_servers: Vec<WorkspaceMcpServerEntry>,
    pub mcp_config_present: bool,
    pub mcp_error: Option<String>,
}

fn parse_skill_frontmatter(raw: &str, fallback_name: &str) -> (String, String) {
    let trimmed = raw.trim_start();
    let mut name = fallback_name.to_string();
    let mut description = String::new();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = rest.find("\n---") {
            let fm = &rest[..end_idx];
            let mut in_desc = false;
            let mut desc_lines: Vec<String> = Vec::new();
            for line in fm.lines() {
                let l_trim = line.trim();
                if let Some(val) = l_trim.strip_prefix("name:") {
                    in_desc = false;
                    let cleaned = val.trim().trim_matches('"').trim_matches('\'').trim();
                    if !cleaned.is_empty() {
                        name = cleaned.to_string();
                    }
                } else if let Some(val) = l_trim.strip_prefix("description:") {
                    let cleaned = val.trim();
                    if cleaned == ">" || cleaned == "|" {
                        in_desc = true;
                    } else {
                        in_desc = false;
                        description = cleaned.trim_matches('"').trim_matches('\'').to_string();
                    }
                } else if in_desc && (line.starts_with(' ') || line.starts_with('\t')) {
                    if !l_trim.is_empty() {
                        desc_lines.push(l_trim.to_string());
                    }
                } else if !l_trim.is_empty() && l_trim.contains(':') {
                    in_desc = false;
                }
            }
            if description.is_empty() && !desc_lines.is_empty() {
                description = desc_lines.join(" ");
            }
        }
    }
    if description.is_empty() {
        for line in raw.lines() {
            let t = line.trim();
            if !t.is_empty() && !t.starts_with('#') && t != "---" {
                description = t.chars().take(220).collect();
                break;
            }
        }
    }
    (name, description)
}

pub fn scan_workspace_capabilities_dir(
    canonical_root: &Path,
    display_root: String,
) -> WorkspaceCapabilitiesScan {
    let mut skills: Vec<WorkspaceSkillEntry> = Vec::new();
    for rel_dir in [".agents/skills", ".claude/skills"] {
        let skills_dir = canonical_root.join(rel_dir);
        let Ok(entries) = fs::read_dir(&skills_dir) else {
            continue;
        };
        let mut dir_entries: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|item| item.path()))
            .filter(|p| p.is_dir())
            .collect();
        dir_entries.sort();
        for sub in dir_entries.into_iter().take(60) {
            let skill_file = sub.join("SKILL.md");
            if !skill_file.is_file() {
                continue;
            }
            let Ok(meta) = fs::metadata(&skill_file) else {
                continue;
            };
            if meta.len() > 128 * 1024 {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&skill_file) else {
                continue;
            };
            let slug = sub
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("skill")
                .to_string();
            let (name, description) = parse_skill_frontmatter(&raw, &slug);
            skills.push(WorkspaceSkillEntry {
                id: format!("{rel_dir}/{slug}"),
                name,
                description,
                source_path: format!("{rel_dir}/{slug}/SKILL.md"),
                status: "installed".to_string(),
            });
        }
    }

    let mut mcp_servers: Vec<WorkspaceMcpServerEntry> = Vec::new();
    let mut mcp_config_present = false;
    let mut mcp_error: Option<String> = None;
    let mcp_path = canonical_root.join(".mcp.json");
    if mcp_path.is_file() {
        mcp_config_present = true;
        match fs::read_to_string(&mcp_path) {
            Ok(raw) if raw.len() <= 256 * 1024 => {
                match serde_json::from_str::<serde_json::Value>(&raw) {
                    Ok(val) => {
                        if let Some(map) = val.get("mcpServers").and_then(|v| v.as_object()) {
                            let mut names: Vec<&String> = map.keys().collect();
                            names.sort();
                            for name in names.into_iter().take(50) {
                                let cfg = &map[name];
                                let url = cfg.get("url").and_then(|v| v.as_str());
                                let cmd = cfg.get("command").and_then(|v| v.as_str());
                                let transport = cfg
                                    .get("type")
                                    .or_else(|| cfg.get("transport"))
                                    .and_then(|v| v.as_str())
                                    .unwrap_or(if url.is_some() { "http" } else { "stdio" })
                                    .to_string();
                                let target_preview = if let Some(u) = url {
                                    u.split('?').next().unwrap_or(u).to_string()
                                } else if let Some(c) = cmd {
                                    c.to_string()
                                } else {
                                    "configured".to_string()
                                };
                                // Never return raw secret values from env; expose key names only.
                                let mut env_keys: Vec<String> = cfg
                                    .get("env")
                                    .and_then(|v| v.as_object())
                                    .map(|m| m.keys().cloned().collect())
                                    .unwrap_or_default();
                                env_keys.sort();
                                let disabled =
                                    cfg.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false);
                                mcp_servers.push(WorkspaceMcpServerEntry {
                                    name: name.clone(),
                                    transport,
                                    target_preview,
                                    env_keys,
                                    disabled,
                                    connection_state: if disabled {
                                        "disabled".to_string()
                                    } else {
                                        "not_connected".to_string()
                                    },
                                });
                            }
                        }
                    }
                    Err(e) => mcp_error = Some(format!("Invalid .mcp.json syntax: {e}")),
                }
            }
            Ok(_) => mcp_error = Some(".mcp.json exceeds 256 KiB scan limit".to_string()),
            Err(e) => mcp_error = Some(format!("Failed reading .mcp.json: {e}")),
        }
    }

    WorkspaceCapabilitiesScan {
        workspace_root: display_root,
        skills,
        mcp_servers,
        mcp_config_present,
        mcp_error,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGitFileEntry {
    pub path: String,
    pub index_status: String,
    pub worktree_status: String,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGitStatusResponse {
    pub workspace_root: String,
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub head_sha: Option<String>,
    pub dirty: bool,
    pub files: Vec<WorkspaceGitFileEntry>,
    pub diff_stat: String,
    pub diff_preview: String,
    pub truncated: bool,
    pub error: Option<String>,
}

fn run_readonly_git_cmd(root: &Path, args: &[&str]) -> Result<(bool, String), String> {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args)
        .current_dir(root)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Failed invoking git: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    Ok((output.status.success(), stdout))
}

fn inspect_workspace_git_status_with_secrets(
    raw_root: &str,
    known_secrets: &[String],
) -> Result<WorkspaceGitStatusResponse, String> {
    let canon = runtime_supervisor::workspace::canonicalize_workspace_root(raw_root)?;
    let root = &canon.canonical_root;
    let display_root = canon.display_root;

    let (ok_tree, tree_out) = run_readonly_git_cmd(root, &["rev-parse", "--is-inside-work-tree"])?;
    if !ok_tree || !tree_out.trim().eq_ignore_ascii_case("true") {
        return Ok(WorkspaceGitStatusResponse {
            workspace_root: display_root,
            is_git_repo: false,
            branch: None,
            head_sha: None,
            dirty: false,
            files: Vec::new(),
            diff_stat: String::new(),
            diff_preview: String::new(),
            truncated: false,
            error: None,
        });
    }

    let (ok_branch, branch_out) =
        run_readonly_git_cmd(root, &["symbolic-ref", "--short", "HEAD"])?;
    let branch = if ok_branch && !branch_out.trim().is_empty() {
        Some(branch_out.trim().to_string())
    } else {
        let (ok_rev, rev_out) = run_readonly_git_cmd(root, &["rev-parse", "--short", "HEAD"])?;
        if ok_rev && !rev_out.trim().is_empty() {
            Some(rev_out.trim().to_string())
        } else {
            Some("HEAD".to_string())
        }
    };

    let (ok_head, head_out) = run_readonly_git_cmd(root, &["rev-parse", "HEAD"])?;
    let head_sha = if ok_head && !head_out.trim().is_empty() {
        Some(head_out.trim().to_string())
    } else {
        None
    };

    let (ok_st, st_out) = run_readonly_git_cmd(root, &["status", "--porcelain=v1", "-uall"])?;
    let mut files: Vec<WorkspaceGitFileEntry> = Vec::new();
    if ok_st {
        for line in st_out.lines().take(120) {
            if line.len() < 4 {
                continue;
            }
            let bytes = line.as_bytes();
            let idx = (bytes[0] as char).to_string();
            let wt = (bytes[1] as char).to_string();
            let rel_path = line[3..].trim().to_string();
            files.push(WorkspaceGitFileEntry {
                path: rel_path,
                index_status: idx.clone(),
                worktree_status: wt.clone(),
                untracked: idx == "?" && wt == "?",
            });
        }
    }

    let (_, stat_raw) = run_readonly_git_cmd(root, &["diff", "--stat", "--no-color"])?;
    let (_, diff_raw) = run_readonly_git_cmd(root, &["diff", "--no-color", "--unified=3"])?;
    let redact = |raw: &str, cap: usize| -> (String, bool) {
        let mut r = runtime_supervisor::redactor::StreamRedactor::new(known_secrets.to_vec());
        let mut cleaned = r.push_chunk(raw);
        cleaned.push_str(&r.finish());
        if cleaned.len() > cap {
            let mut end = cap;
            while end > 0 && !cleaned.is_char_boundary(end) {
                end -= 1;
            }
            return (cleaned[..end].to_string(), true);
        }
        (cleaned, false)
    };
    let (diff_stat, _) = redact(stat_raw.trim_end(), 4096);
    let (diff_preview, truncated) = redact(diff_raw.trim_end(), 24 * 1024);
    let dirty = !files.is_empty();

    Ok(WorkspaceGitStatusResponse {
        workspace_root: display_root,
        is_git_repo: true,
        branch,
        head_sha,
        dirty,
        files,
        diff_stat,
        diff_preview,
        truncated,
        error: None,
    })
}

#[tauri::command]
fn workspace_git_status(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    workspace_root: String,
) -> Result<WorkspaceGitStatusResponse, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path);
    let secrets = sup.collected_runtime_secrets();
    inspect_workspace_git_status_with_secrets(&workspace_root, &secrets)
}

#[tauri::command]
fn db_search_memories(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::SearchMemoriesInput,
) -> Result<Vec<phase6_store::RankedMemoryResult>, String> {
    input.caller.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::search_memories_conn(&conn, &input)
}

#[tauri::command]
fn db_create_memory(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::CreateMemoryInput,
) -> Result<phase6_store::MemoryRecord, String> {
    input.caller.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let mut conn = open_workspace_connection(&db_path)?;
    let secrets = sup.collected_runtime_secrets();
    phase6_store::create_memory_conn(&mut conn, &input, &secrets)
}

#[tauri::command]
fn db_mutate_memory(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::MutateMemoryInput,
) -> Result<phase6_store::MemoryRecord, String> {
    input.caller.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let mut conn = open_workspace_connection(&db_path)?;
    let secrets = sup.collected_runtime_secrets();
    phase6_store::mutate_memory_conn(&mut conn, &input, &secrets)
}

#[tauri::command]
fn db_list_memory_revisions(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    memory_id: String,
) -> Result<Vec<phase6_store::MemoryRevisionRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    let caller = phase6_store::MemoryCallerContext {
        is_human_caller: true,
        ..Default::default()
    };
    phase6_store::list_memory_revisions_conn(&conn, &memory_id, &caller)
}

#[tauri::command]
fn db_list_memory_candidates(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    status: Option<String>,
    scope_type: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<phase6_store::MemoryCandidateRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_memory_candidates_conn(
        &conn,
        status.as_deref(),
        scope_type.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_decide_memory_candidate(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::DecideMemoryCandidateInput,
) -> Result<serde_json::Value, String> {
    input.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let mut conn = open_workspace_connection(&db_path)?;
    let secrets = sup.collected_runtime_secrets();
    let (candidate, memory) =
        phase6_store::decide_memory_candidate_conn(&mut conn, &input, &secrets)?;
    Ok(serde_json::json!({ "candidate": candidate, "memory": memory }))
}

#[tauri::command]
fn db_search_episodic_history(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::SearchEpisodicInput,
) -> Result<Vec<phase6_store::EpisodicEventHit>, String> {
    input.caller.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::search_episodic_history_conn(&conn, &input)
}

#[tauri::command]
fn db_read_episodic_slice(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mut input: phase6_store::ReadEpisodicSliceInput,
) -> Result<Vec<phase6_store::EpisodicEventHit>, String> {
    input.caller.is_human_caller = true;
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::read_episodic_slice_conn(&conn, &input)
}

#[tauri::command]
fn db_list_skills(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase6_store::SkillRegistryRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_skill_registry_conn(&conn)
}

#[tauri::command]
fn db_set_skill_flags(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    skill_id: String,
    enabled: Option<bool>,
    locked: Option<bool>,
    trust_state: Option<String>,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::set_skill_flags_conn(&conn, &skill_id, enabled, locked, trust_state.as_deref())
}

#[tauri::command]
fn db_list_skill_write_candidates(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    status: Option<String>,
) -> Result<Vec<phase6_store::SkillWriteCandidateRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_skill_write_candidates_conn(&conn, status.as_deref())
}

#[tauri::command]
fn db_list_mcp_servers(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase6_store::McpServerRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_mcp_servers_conn(&conn)
}

#[tauri::command]
fn db_upsert_mcp_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    rec: phase6_store::McpServerRecord,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::upsert_mcp_server_conn(&conn, &rec)
}

#[tauri::command]
fn vault_set_mcp_secret(server_id: String, secret_value: String) -> Result<VaultSecretStatus, String> {
    vault::set_mcp_secret(&server_id, &secret_value)
}

#[tauri::command]
fn vault_delete_mcp_secret(server_id: String) -> Result<VaultSecretStatus, String> {
    vault::delete_mcp_secret(&server_id)
}

#[tauri::command]
fn vault_mcp_status(server_id: String) -> Result<VaultSecretStatus, String> {
    vault::get_mcp_secret_status(&server_id)
}

#[tauri::command]
fn vault_set_mcp_env_secret(
    server_id: String,
    env_key: String,
    secret_value: String,
) -> Result<VaultSecretStatus, String> {
    vault::set_mcp_env_secret(&server_id, &env_key, &secret_value)
}

#[tauri::command]
fn vault_delete_mcp_env_secret(
    server_id: String,
    env_key: String,
) -> Result<VaultSecretStatus, String> {
    vault::delete_mcp_env_secret(&server_id, &env_key)
}

#[tauri::command]
fn vault_mcp_env_status(
    server_id: String,
    env_key: String,
) -> Result<VaultSecretStatus, String> {
    vault::get_mcp_env_secret_status(&server_id, &env_key)
}

#[tauri::command]
fn db_delete_mcp_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    server_id: String,
) -> Result<bool, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    let existing = phase6_store::get_mcp_server_conn(&conn, &server_id)?;
    let deleted = phase6_store::delete_mcp_server_conn(&conn, &server_id)?;
    let _ = vault::delete_mcp_secret(&server_id);
    if let Some(srv) = existing {
        if let Ok(env_map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&srv.env_refs_json) {
            for k in env_map.keys() {
                let _ = vault::delete_mcp_env_secret(&server_id, k);
            }
        }
    }
    Ok(deleted)
}

#[tauri::command]
fn vault_set_integration_secret(
    integration_id: String,
    secret_value: String,
) -> Result<VaultSecretStatus, String> {
    vault::set_integration_secret(&integration_id, &secret_value)
}

#[tauri::command]
fn vault_delete_integration_secret(integration_id: String) -> Result<VaultSecretStatus, String> {
    vault::delete_integration_secret(&integration_id)
}

#[tauri::command]
fn vault_integration_status(integration_id: String) -> Result<VaultSecretStatus, String> {
    vault::get_integration_secret_status(&integration_id)
}

#[tauri::command]
fn vault_set_integration_refresh_secret(
    integration_id: String,
    secret_value: String,
) -> Result<VaultSecretStatus, String> {
    vault::set_integration_refresh_secret(&integration_id, &secret_value)
}

#[tauri::command]
fn vault_delete_integration_refresh_secret(
    integration_id: String,
) -> Result<VaultSecretStatus, String> {
    vault::delete_integration_refresh_secret(&integration_id)
}

#[tauri::command]
fn vault_integration_refresh_status(
    integration_id: String,
) -> Result<VaultSecretStatus, String> {
    vault::get_integration_refresh_secret_status(&integration_id)
}

#[tauri::command]
fn vault_set_webhook_secret(
    automation_id: String,
    secret_value: String,
) -> Result<VaultSecretStatus, String> {
    vault::set_webhook_secret(&automation_id, &secret_value)
}

#[tauri::command]
fn vault_delete_webhook_secret(automation_id: String) -> Result<VaultSecretStatus, String> {
    vault::delete_webhook_secret(&automation_id)
}

#[tauri::command]
fn vault_webhook_status(automation_id: String) -> Result<VaultSecretStatus, String> {
    vault::get_webhook_secret_status(&automation_id)
}

#[tauri::command]
fn db_list_integrations(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase8_store::IntegrationRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase8_store::list_integrations_conn(&conn)
}

#[tauri::command]
fn db_list_automations(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase8_store::AutomationRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase8_store::list_automations_conn(&conn)
}

#[tauri::command]
fn db_list_automation_runs(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    automation_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<phase8_store::AutomationRunRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase8_store::list_automation_runs_conn(&conn, automation_id.as_deref(), limit.unwrap_or(50))
}

#[tauri::command]
fn db_list_capabilities(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase6_store::CapabilityRegistryRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_capability_registry_conn(&conn)
}

#[tauri::command]
fn db_upsert_agent_capability_profile(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    rec: phase6_store::AgentCapabilityProfileRecord,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::upsert_agent_capability_profile_conn(&conn, &rec)
}

#[tauri::command]
fn db_get_agent_capability_profile(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: String,
) -> Result<Option<phase6_store::AgentCapabilityProfileRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::get_agent_capability_profile_conn(&conn, &agent_id)
}

#[tauri::command]
fn db_list_capability_grants(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
) -> Result<Vec<phase6_store::CapabilityGrantRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::list_capability_grants_conn(&conn, agent_id.as_deref())
}

#[tauri::command]
fn db_upsert_capability_grant(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    rec: phase6_store::CapabilityGrantRecord,
) -> Result<(), String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::upsert_capability_grant_conn(&conn, &rec)
}

#[tauri::command]
fn db_get_run_capability_snapshot(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    run_id: String,
) -> Result<Option<phase6_store::RunCapabilitySnapshotRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase6_store::get_run_capability_snapshot_conn(&conn, &run_id)
}

#[tauri::command]
fn capabilities_scan_workspace(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    workspace_root: String,
) -> Result<WorkspaceCapabilitiesScan, String> {
    let canon = sup.canonicalize_workspace(&workspace_root, None)?;
    let root_path = PathBuf::from(&canon.workspace_root);
    Ok(scan_workspace_capabilities_dir(&root_path, canon.workspace_root))
}

// ---------- Phase 7: CEO, Subagents, Teams, Telemetry & Voice Gate ----------

struct MicPermissionGate(std::sync::Mutex<Option<std::time::Instant>>);

impl MicPermissionGate {
    fn new() -> Self {
        Self(std::sync::Mutex::new(None))
    }
    fn set_armed(&self, armed: bool) {
        if let Ok(mut g) = self.0.lock() {
            *g = if armed { Some(std::time::Instant::now()) } else { None };
        }
    }
    fn is_armed(&self) -> bool {
        if let Ok(mut g) = self.0.lock() {
            if let Some(ts) = *g {
                if ts.elapsed() <= Duration::from_secs(30) {
                    return true;
                }
                *g = None;
            }
        }
        false
    }
}

#[tauri::command]
fn voice_arm_microphone(
    gate: tauri::State<'_, Arc<MicPermissionGate>>,
    armed: bool,
) -> Result<bool, String> {
    gate.set_armed(armed);
    Ok(armed)
}

#[tauri::command]
fn db_ensure_root_ceo(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: phase7_store::EnsureRootCeoInput,
) -> Result<phase7_store::AgentHierarchyRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::ensure_root_ceo_agent_conn(&conn, &input)
}

#[tauri::command]
fn db_list_agent_hierarchies(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase7_store::AgentHierarchyRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_agent_hierarchies_conn(&conn)
}

#[tauri::command]
fn db_set_agent_hierarchy(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    input: phase7_store::SetAgentHierarchyInput,
) -> Result<phase7_store::AgentHierarchyRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::set_agent_hierarchy_conn(&conn, &input)
}

#[tauri::command]
fn db_list_role_profiles(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    seed_defaults: Option<bool>,
) -> Result<Vec<phase7_store::RoleProfileRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    if seed_defaults.unwrap_or(true) {
        phase7_store::seed_default_role_profiles_conn(&conn)
    } else {
        phase7_store::list_role_profiles_conn(&conn)
    }
}

#[tauri::command]
fn db_upsert_role_profile(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    profile: phase7_store::RoleProfileRecord,
) -> Result<phase7_store::RoleProfileRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::upsert_role_profile_conn(&conn, &profile)
}

#[tauri::command]
fn db_list_subagent_activations(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    parent_agent_id: Option<String>,
    root_agent_id: Option<String>,
    task_id: Option<String>,
    status: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<phase7_store::SubagentActivationRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_subagent_activations_conn(
        &conn,
        parent_agent_id.as_deref(),
        root_agent_id.as_deref(),
        task_id.as_deref(),
        status.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_list_agent_messages(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    recipient_agent_id: Option<String>,
    root_agent_id: Option<String>,
    task_id: Option<String>,
    delivery_state: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<phase7_store::AgentMessageRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_agent_messages_conn(
        &conn,
        recipient_agent_id.as_deref(),
        root_agent_id.as_deref(),
        task_id.as_deref(),
        delivery_state.as_deref(),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn db_ack_agent_message(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    message_id: String,
) -> Result<phase7_store::AgentMessageRecord, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::transition_agent_message_state_conn(&conn, &message_id, "ack", None)
}

#[tauri::command]
fn db_list_workspace_leases(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    workspace_root: Option<String>,
    status: Option<String>,
) -> Result<Vec<phase7_store::WorkspaceLeaseRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_workspace_leases_conn(&conn, workspace_root.as_deref(), status.as_deref())
}

#[tauri::command]
fn db_list_usage_ledger(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
    source_kind: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<phase7_store::UsageLedgerRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_usage_ledger_conn(
        &conn,
        agent_id.as_deref(),
        source_kind.as_deref(),
        limit.unwrap_or(200),
    )
}

#[tauri::command]
fn db_list_cli_quota_snapshots(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<phase7_store::CliQuotaSnapshotRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::list_cli_quota_snapshots_conn(&conn)
}

#[tauri::command]
fn runtime_list_session_process_trees(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
) -> Result<Vec<runtime_supervisor::SessionProcessTree>, String> {
    sup.list_session_process_trees()
}

async fn invoke_sidecar_json(
    app: tauri::AppHandle,
    sup: Arc<RuntimeSupervisor>,
    mgr: Arc<SidecarManager>,
    method: &'static str,
    path: String,
    body: Option<serde_json::Value>,
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        call_sidecar_runtime_json(&app, &sup, &mgr, method, &path, body.as_ref(), timeout)
    })
    .await
    .map_err(|e| format!("Sidecar task join failed: {e}"))?
}

fn attach_provider_secret_if_present(
    db_path: &Path,
    provider_id_opt: Option<&str>,
) -> Result<serde_json::Value, String> {
    let Some(pid) = provider_id_opt.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(serde_json::Value::Null);
    };
    let (_cfg, payload) = build_sidecar_provider_action_payload(db_path, pid)?;
    Ok(payload)
}

#[tauri::command]
fn db_get_team_task_meta(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    task_id: String,
) -> Result<Option<phase7_store::TeamTaskMetaRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    phase7_store::get_team_task_meta_conn(&conn, &task_id)
}

#[tauri::command]
async fn ceo_turn(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    mut payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    if let Some(pid) = payload.get("providerId").and_then(|v| v.as_str()).map(str::to_string) {
        if let Ok(resolved) = attach_provider_secret_if_present(&db_path, Some(&pid)) {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("providerPayload".to_string(), resolved);
            }
        }
    }
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/ceo/turn".to_string(),
        Some(payload),
        Duration::from_secs(120),
    )
    .await
}

#[tauri::command]
async fn ceo_voice_turn(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    mut payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    for (field, dest) in [
        ("sttProviderId", "sttProviderPayload"),
        ("ttsProviderId", "ttsProviderPayload"),
        ("ceoProviderId", "ceoProviderPayload"),
    ] {
        if let Some(pid) = payload.get(field).and_then(|v| v.as_str()).map(str::to_string) {
            if let Ok(resolved) = attach_provider_secret_if_present(&db_path, Some(&pid)) {
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert(dest.to_string(), resolved);
                }
            }
        }
    }
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/voice/turn".to_string(),
        Some(payload),
        Duration::from_secs(120),
    )
    .await
}

#[tauri::command]
fn vault_set_tts_secret(provider_id: String, secret: String) -> Result<VaultSecretStatus, String> {
    vault::set_tts_secret(&provider_id, &secret)
}

#[tauri::command]
fn vault_tts_secret_status(provider_id: String) -> Result<VaultSecretStatus, String> {
    vault::get_tts_secret_status(&provider_id)
}

#[tauri::command]
fn vault_delete_tts_secret(provider_id: String) -> Result<VaultSecretStatus, String> {
    vault::delete_tts_secret(&provider_id)
}

#[tauri::command]
async fn voice_list_models(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        "/api/voice/models".to_string(),
        None,
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn voice_manage_model(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    model_id: String,
    action: String,
) -> Result<serde_json::Value, String> {
    let valid_model = validate_orchestrator_id(&model_id, "modelId")?;
    let clean_action = action.trim().to_ascii_lowercase();
    let (method, path) = match clean_action.as_str() {
        "download" => ("POST", format!("/api/voice/models/{valid_model}/download")),
        "cancel" => ("POST", format!("/api/voice/models/{valid_model}/cancel")),
        "load" => ("POST", format!("/api/voice/models/{valid_model}/load")),
        "unload" => ("POST", format!("/api/voice/models/{valid_model}/unload")),
        "delete" => ("DELETE", format!("/api/voice/models/{valid_model}")),
        _ => return Err(format!("Unsupported voice model action '{action}'")),
    };
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        method,
        path,
        None,
        Duration::from_secs(60),
    )
    .await
}

#[tauri::command]
async fn voice_list_tts_voices(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    provider: String,
) -> Result<serde_json::Value, String> {
    let valid_prov = validate_orchestrator_id(&provider, "provider")?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/voice/tts/accounts/{valid_prov}/voices"),
        None,
        Duration::from_secs(30),
    )
    .await
}

#[tauri::command]
async fn voice_test_tts(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/voice/tts/test".to_string(),
        Some(payload),
        Duration::from_secs(45),
    )
    .await
}

#[tauri::command]
async fn ceo_delegate_batch(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/delegation/batch".to_string(),
        Some(payload),
        Duration::from_secs(180),
    )
    .await
}

#[tauri::command]
async fn subagent_cancel(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    activation_id: String,
    include_descendants: Option<bool>,
) -> Result<serde_json::Value, String> {
    let valid_id = validate_orchestrator_id(&activation_id, "activationId")?;
    let body = serde_json::json!({ "includeDescendants": include_descendants.unwrap_or(true) });
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/subagents/{valid_id}/cancel"),
        Some(body),
        Duration::from_secs(30),
    )
    .await
}

#[tauri::command]
async fn subagent_send_message(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/messages".to_string(),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn usage_refresh_cli_quotas(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    force: Option<bool>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/usage/refresh".to_string(),
        Some(serde_json::json!({ "force": force.unwrap_or(false) })),
        Duration::from_secs(25),
    )
    .await
}

#[tauri::command]
async fn usage_summary(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        "/api/usage/summary".to_string(),
        None,
        Duration::from_secs(15),
    )
    .await
}

fn open_external_https_url_impl(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://")
        || trimmed.len() > 2048
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"')
    {
        return Err("External OAuth URL must be a valid single-line HTTPS URL".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: isize,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }
        let op: Vec<u16> = OsStr::new("open\0").encode_wide().collect();
        let file: Vec<u16> = OsStr::new(trimmed).encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(0, op.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1)
        };
        if res <= 32 {
            return Err(format!("Failed opening system browser (ShellExecuteW code {res})"));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("External URL handoff requires Windows ShellExecuteW".to_string())
    }
}

#[tauri::command]
fn open_external_https_url(url: String) -> Result<(), String> {
    open_external_https_url_impl(&url)
}

#[tauri::command]
async fn mcp_discover_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    server_id: String,
    workspace_root: Option<String>,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("serverId", &server_id)?;
    let body = serde_json::json!({ "workspaceRoot": workspace_root });
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/mcp/servers/{clean_id}/discover"),
        Some(body),
        Duration::from_secs(30),
    )
    .await
}

#[tauri::command]
async fn mcp_health_check_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    server_id: String,
    workspace_root: Option<String>,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("serverId", &server_id)?;
    let body = serde_json::json!({ "workspaceRoot": workspace_root });
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/mcp/servers/{clean_id}/health"),
        Some(body),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn mcp_disconnect_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    server_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("serverId", &server_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/mcp/servers/{clean_id}/disconnect"),
        Some(serde_json::json!({})),
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn mcp_import_config(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/mcp/config/import".to_string(),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn mcp_export_config(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    scope: Option<String>,
) -> Result<serde_json::Value, String> {
    let suffix = match scope.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some("personal") => "?scope=personal",
        Some("project") => "?scope=project",
        _ => "",
    };
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/mcp/config/export{suffix}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

fn encode_query_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[tauri::command]
async fn mcp_list_servers(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    workspace_root: Option<String>,
) -> Result<serde_json::Value, String> {
    let suffix = match workspace_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(ws) => format!("?workspaceRoot={}", encode_query_component(ws)),
        None => String::new(),
    };
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/mcp/servers{suffix}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn mcp_upsert_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/mcp/servers".to_string(),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn mcp_set_server_enabled(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    server_id: String,
    enabled: bool,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("serverId", &server_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/mcp/servers/{clean_id}/enable"),
        Some(serde_json::json!({ "enabled": enabled })),
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn mcp_delete_server(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    server_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("serverId", &server_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "DELETE",
        format!("/api/mcp/servers/{clean_id}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn integrations_list_catalog(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        "/api/integrations".to_string(),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn integration_configure(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/integrations/{clean_id}/configure"),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn integration_start_oauth(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/integrations/{clean_id}/oauth/start"),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn integration_complete_oauth(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/integrations/{clean_id}/oauth/complete"),
        Some(payload),
        Duration::from_secs(25),
    )
    .await
}

#[tauri::command]
async fn integration_poll_oauth(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/integrations/{clean_id}/oauth/poll"),
        None,
        Duration::from_secs(10),
    )
    .await
}

#[tauri::command]
async fn integration_test_connection(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/integrations/{clean_id}/test"),
        Some(serde_json::json!({})),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn integration_disconnect(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    integration_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("integrationId", &integration_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/integrations/{clean_id}/disconnect"),
        Some(serde_json::json!({})),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn skills_catalog_list(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        "/api/skills/catalog".to_string(),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn skills_catalog_inspect(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    slug: String,
    rel_path: Option<String>,
) -> Result<serde_json::Value, String> {
    let clean_slug = migrations::sanitize_runtime_id("slug", &slug)?;
    let suffix = match rel_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => {
            if p.contains("..") || p.starts_with('/') || p.starts_with('\\') {
                return Err("Invalid skill relative path".to_string());
            }
            format!("?relPath={}", encode_query_component(p))
        }
        None => String::new(),
    };
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/skills/{clean_slug}{suffix}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn skill_set_enabled(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    skill_id: String,
    enabled: bool,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("skillId", &skill_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/skills/{clean_id}/enable"),
        Some(serde_json::json!({ "enabled": enabled })),
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn capabilities_list_permissions(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    agent_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let aid = agent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("agent-ceo-root");
    let clean_id = migrations::sanitize_runtime_id("agentId", aid)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        format!("/api/capabilities/permissions?agentId={clean_id}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn automations_list(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "GET",
        "/api/automations".to_string(),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn automation_upsert(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/automations".to_string(),
        Some(payload),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn automation_delete(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    automation_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("automationId", &automation_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "DELETE",
        format!("/api/automations/{clean_id}"),
        None,
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn automation_run_now(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    automation_id: String,
    payload: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("automationId", &automation_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/automations/{clean_id}/run"),
        Some(payload.unwrap_or_else(|| serde_json::json!({}))),
        Duration::from_secs(30),
    )
    .await
}

#[tauri::command]
async fn automation_cancel_run(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    run_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("runId", &run_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/automations/runs/{clean_id}/cancel"),
        Some(serde_json::json!({})),
        Duration::from_secs(15),
    )
    .await
}

#[tauri::command]
async fn automation_resume_run(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    run_id: String,
    approval_id: String,
) -> Result<serde_json::Value, String> {
    let clean_id = migrations::sanitize_runtime_id("runId", &run_id)?;
    let clean_app = migrations::sanitize_runtime_id("approvalId", &approval_id)?;
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        format!("/api/automations/runs/{clean_id}/resume"),
        Some(serde_json::json!({ "approvalId": clean_app })),
        Duration::from_secs(20),
    )
    .await
}

#[tauri::command]
async fn automation_scheduler_tick(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
) -> Result<serde_json::Value, String> {
    invoke_sidecar_json(
        app,
        Arc::clone(&sup),
        Arc::clone(&mgr),
        "POST",
        "/api/automations/scheduler/tick".to_string(),
        Some(serde_json::json!({})),
        Duration::from_secs(30),
    )
    .await
}

#[tauri::command]
async fn gateway_complete(
    app: tauri::AppHandle,
    mgr: tauri::State<'_, Arc<SidecarManager>>,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let provider_id = request["provider_id"]
        .as_str()
        .ok_or_else(|| "request.provider_id is required".to_string())?
        .to_string();
    let mgr_arc = Arc::clone(&mgr);
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    tauri::async_runtime::spawn_blocking(move || -> Result<serde_json::Value, String> {
        let (_cfg, mut action_payload) = build_sidecar_provider_action_payload(&db_path, &provider_id)?;
        let req_body = serde_json::json!({
            "request": request,
            "provider": action_payload["provider"].take(),
            "secret_value": action_payload["secret_value"].take(),
        });
        let (status, resp) = mgr_arc.call_master_api(
            "POST",
            "/api/providers/complete",
            Some(&req_body),
            Duration::from_secs(75),
        )?;
        if status >= 400 {
            let msg = resp["detail"]["message"]
                .as_str()
                .or_else(|| resp["detail"].as_str())
                .unwrap_or("Gateway completion failed");
            return Err(format!("{msg} (HTTP {status})"));
        }
        Ok(resp)
    })
    .await
    .map_err(|e| format!("Gateway completion join failed: {e}"))?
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

const HIGH_PERF_GPU_FLAG: &str = "--force-high-performance-gpu";

#[cfg(any(target_os = "windows", test))]
pub fn merge_high_performance_gpu_browser_args(existing: Option<&str>) -> Option<String> {
    let trimmed = existing.unwrap_or("").trim();
    let has_explicit_gpu_flag = trimmed.split_whitespace().any(|tok| {
        let lower = tok.to_ascii_lowercase();
        lower == HIGH_PERF_GPU_FLAG
            || lower == "--force_high_performance_gpu"
            || lower == "--force-low-power-gpu"
            || lower == "--force_low_power_gpu"
            || lower == "--disable-gpu"
            || lower.starts_with("--use-adapter-luid")
            || lower.starts_with("--use-angle")
            || lower.starts_with("--use-gl")
    });
    if has_explicit_gpu_flag {
        return None;
    }
    if trimmed.is_empty() {
        Some(HIGH_PERF_GPU_FLAG.to_string())
    } else {
        Some(format!("{trimmed} {HIGH_PERF_GPU_FLAG}"))
    }
}

#[cfg(target_os = "windows")]
fn configure_windows_webview2_gpu_preference() {
    // Request the discrete GPU on Windows hybrid systems when WebView2 runs inside MSIX or without Graphics Settings overrides.
    let current = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
    if let Some(updated) = merge_high_performance_gpu_browser_args(current.as_deref()) {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", updated);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    configure_windows_webview2_gpu_preference();

    let (_startup_db_url, override_dir) = startup_db_url_and_dir();
    let require_isolated = std::env::var("ATELIEROS_REQUIRE_ISOLATED_DATA_DIR")
        .ok()
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false);
    let mut protected_dirs: Vec<PathBuf> = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        let trimmed = appdata.trim();
        if !trimmed.is_empty() {
            protected_dirs.push(PathBuf::from(trimmed).join("com.atelieros.desktop"));
        }
    }
    if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
        let trimmed = local_appdata.trim();
        if !trimmed.is_empty() {
            protected_dirs.push(PathBuf::from(trimmed).join("com.atelieros.desktop"));
        }
    }
    let protected_refs: Vec<&Path> = protected_dirs.iter().map(PathBuf::as_path).collect();
    let webview_dir_env = std::env::var("WEBVIEW2_USER_DATA_FOLDER").ok();
    if let Err(err) = validate_isolated_launch_guard(
        require_isolated,
        override_dir.as_deref(),
        webview_dir_env.as_deref(),
        &protected_refs,
    ) {
        eprintln!("FATAL [atelier-os] Fail-closed isolation guard blocked startup: {err}");
        std::process::exit(78);
    }

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
        if override_dir.is_none() {
            builder = builder.plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::SIZE
                            | tauri_plugin_window_state::StateFlags::POSITION
                            | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                    )
                    .build(),
            );
        }
    }

    if let Some(dir) = &override_dir {
        eprintln!(
            "[atelier-os] Test/Dev ATELIEROS_DATA_DIR active -> {}",
            dir.join(DB_FILENAME).display()
        );
    }

    if resolve_distribution_channel() != "microsoft-store" {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    let supervisor = Arc::new(RuntimeSupervisor::new());
    let sidecar_mgr = Arc::new(SidecarManager::new());
    let mic_gate = Arc::new(MicPermissionGate::new());
    let mic_gate_perm = Arc::clone(&mic_gate);
    sidecar_mgr.attach_supervisor(Arc::clone(&supervisor));
    builder
        .manage(supervisor)
        .manage(sidecar_mgr)
        .manage(mic_gate)
        .on_permission_request(move |webview, kind| {
            if matches!(kind, tauri::webview::PermissionKind::Microphone)
                && webview.label() == "main"
                && mic_gate_perm.is_armed()
            {
                tauri::webview::PermissionResponse::Default
            } else {
                tauri::webview::PermissionResponse::Deny
            }
        })
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("navigation-guard")
                .on_navigation(|_window, url| {
                    is_allowed_navigation_url(url.as_str(), cfg!(debug_assertions))
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            db_bootstrap,
            db_upsert_setting,
            db_upsert_workspace,
            db_recover_corrupt_workspace,
            backup_workspace_database,
            set_window_fullscreen,
            db_list_providers,
            db_upsert_provider,
            db_delete_provider,
            db_list_providers_with_vault,
            vault_set_provider_secret,
            vault_delete_provider_secret,
            vault_status,
            sidecar_status,
            sidecar_ensure_running,
            sidecar_stop,
            sidecar_get_ws_credentials,
            gateway_test_provider,
            gateway_discover_models,
            gateway_complete,
            supervisor_probe_clis,
            supervisor_probe_cli_models,
            supervisor_set_cli_override,
            supervisor_canonicalize_workspace,
            projects_list_suggested_roots,
            projects_list_approved_roots,
            projects_upsert_approved_root,
            projects_remove_approved_root,
            projects_scan_approved,
            projects_cancel_scan,
            projects_list_discovered,
            projects_search,
            projects_register_or_mark_used,
            projects_pick_folder,
            runtime_start_terminal_session,
            runtime_poll_terminal_output,
            runtime_stream_terminal_output,
            runtime_stop_terminal_stream,
            runtime_write_terminal_input,
            runtime_resize_terminal,
            runtime_interrupt_terminal,
            runtime_terminate_terminal,
            db_list_runtime_sessions,
            db_rename_runtime_session,
            db_archive_runtime_session,
            db_clear_finished_runtime_sessions,
            db_delete_runtime_session,
            db_get_session_history,
            runtime_acp_capabilities,
            runtime_acp_start_session,
            runtime_acp_send_prompt,
            runtime_acp_poll_events,
            runtime_acp_interrupt,
            runtime_acp_stop,
            db_list_runtime_agents,
            db_upsert_runtime_agent,
            db_transition_runtime_agent,
            db_list_tasks,
            db_get_team_task_meta,
            db_search_tasks,
            db_upsert_task,
            db_transition_task,
            db_list_approvals,
            db_decide_approval,
            db_search_inbox_items,
            db_transition_inbox_item,
            db_mark_all_inbox_read,
            db_inbox_unread_count,
            db_list_execution_events,
            db_list_process_runs,
            runtime_list_live_sessions,
            runtime_interrupt_process,
            runtime_terminate_process,
            workspace_git_status,
            capabilities_scan_workspace,
            db_search_memories,
            db_create_memory,
            db_mutate_memory,
            db_list_memory_revisions,
            db_list_memory_candidates,
            db_decide_memory_candidate,
            db_search_episodic_history,
            db_read_episodic_slice,
            db_list_skills,
            db_set_skill_flags,
            db_list_skill_write_candidates,
            db_list_mcp_servers,
            db_upsert_mcp_server,
            vault_set_mcp_secret,
            vault_delete_mcp_secret,
            vault_mcp_status,
            db_list_capabilities,
            db_upsert_agent_capability_profile,
            db_get_agent_capability_profile,
            db_list_capability_grants,
            db_upsert_capability_grant,
            db_get_run_capability_snapshot,
            orchestrator_get_status,
            orchestrator_set_config,
            orchestrator_dispatch_task,
            orchestrator_cancel_task,
            orchestrator_verify_task,
            orchestrator_request_review,
            orchestrator_decide_approval,
            voice_arm_microphone,
            db_ensure_root_ceo,
            db_list_agent_hierarchies,
            db_set_agent_hierarchy,
            db_list_role_profiles,
            db_upsert_role_profile,
            db_list_subagent_activations,
            db_list_agent_messages,
            db_ack_agent_message,
            db_list_workspace_leases,
            db_list_usage_ledger,
            db_list_cli_quota_snapshots,
            runtime_list_session_process_trees,
            ceo_turn,
            ceo_voice_turn,
            vault_set_tts_secret,
            vault_tts_secret_status,
            vault_delete_tts_secret,
            voice_list_models,
            voice_manage_model,
            voice_list_tts_voices,
            voice_test_tts,
            ceo_delegate_batch,
            subagent_cancel,
            subagent_send_message,
            usage_refresh_cli_quotas,
            usage_summary,
            vault_set_mcp_env_secret,
            vault_delete_mcp_env_secret,
            vault_mcp_env_status,
            db_delete_mcp_server,
            vault_set_integration_secret,
            vault_delete_integration_secret,
            vault_integration_status,
            vault_set_integration_refresh_secret,
            vault_delete_integration_refresh_secret,
            vault_integration_refresh_status,
            vault_set_webhook_secret,
            vault_delete_webhook_secret,
            vault_webhook_status,
            db_list_integrations,
            db_list_automations,
            db_list_automation_runs,
            open_external_https_url,
            mcp_list_servers,
            mcp_upsert_server,
            mcp_set_server_enabled,
            mcp_delete_server,
            mcp_discover_server,
            mcp_health_check_server,
            mcp_disconnect_server,
            mcp_import_config,
            mcp_export_config,
            integrations_list_catalog,
            integration_configure,
            integration_start_oauth,
            integration_poll_oauth,
            integration_complete_oauth,
            integration_test_connection,
            integration_disconnect,
            skills_catalog_list,
            skills_catalog_inspect,
            skill_set_enabled,
            capabilities_list_permissions,
            automations_list,
            automation_upsert,
            automation_delete,
            automation_run_now,
            automation_cancel_run,
            automation_resume_run,
            automation_scheduler_tick,
        ])
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::Focused(_)) {
                use std::sync::atomic::{AtomicU8, Ordering};
                // 0 = unknown, 1 = visible, 2 = minimized/zero-sized; deduplicate so resize/drag never spams IPC.
                static LAST_VIS_STATE: AtomicU8 = AtomicU8::new(0);
                let minimized = window.is_minimized().unwrap_or(false)
                    || window
                        .inner_size()
                        .map(|sz| sz.width == 0 || sz.height == 0)
                        .unwrap_or(false);
                let encoded = if minimized { 2 } else { 1 };
                if LAST_VIS_STATE.swap(encoded, Ordering::Relaxed) != encoded {
                    let _ = window.emit("atelier://window-visibility", minimized);
                }
            }
        })
        .setup(|app| {
            if let (Some(mgr), Ok(res_dir)) = (
                app.try_state::<Arc<SidecarManager>>(),
                app.path().resource_dir(),
            ) {
                mgr.attach_resource_dir(res_dir);
            }
            if let Ok(db_dir) = resolve_db_directory(app.handle()) {
                let db_path = db_dir.join(DB_FILENAME);
                eprintln!(
                    "[atelier-os] Production/Active SQLite path: {}",
                    db_path.display()
                );
                let _ = open_workspace_connection(&db_path);
            }
            if active_test_data_dir().is_none() {
                if let Ok(config_dir) = app.path().app_config_dir() {
                    let _ = fs::create_dir_all(config_dir);
                }
                if let Ok(data_dir) = app.path().app_data_dir() {
                    let _ = fs::create_dir_all(data_dir);
                }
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
        .build(tauri::generate_context!())
        .expect("error while building AtelierOS desktop application")
        .run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(mgr) = app_handle.try_state::<Arc<SidecarManager>>() {
                    mgr.shutdown_on_exit();
                }
                if let Some(sup) = app_handle.try_state::<Arc<RuntimeSupervisor>>() {
                    sup.shutdown_all();
                }
            }
        });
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
    fn isolated_launch_guard_fails_closed_against_host_profile() {
        let protected = PathBuf::from(r"C:\Users\yashb\AppData\Roaming\com.atelieros.desktop");
        let isolated_data = PathBuf::from(r"C:\temp\atelier_iso\data");
        let isolated_wv2 = r"C:\temp\atelier_iso\wv2";

        // Disabled guard allows normal user launches.
        assert!(validate_isolated_launch_guard(false, None, None, &[&protected]).is_ok());

        // Guard rejects missing override (e.g., release binary without --features test-isolation).
        assert!(validate_isolated_launch_guard(true, None, Some(isolated_wv2), &[&protected]).is_err());

        // Guard rejects missing WebView2 profile folder.
        assert!(validate_isolated_launch_guard(true, Some(&isolated_data), None, &[&protected]).is_err());

        // Guard rejects overlapping protected user directory for either data or webview2.
        assert!(validate_isolated_launch_guard(true, Some(&protected), Some(isolated_wv2), &[&protected]).is_err());
        let nested_protected = protected.join("sub");
        assert!(validate_isolated_launch_guard(
            true,
            Some(&isolated_data),
            Some(nested_protected.to_string_lossy().as_ref()),
            &[&protected],
        )
        .is_err());

        // Guard allows disjoint absolute temp directories.
        assert!(validate_isolated_launch_guard(true, Some(&isolated_data), Some(isolated_wv2), &[&protected]).is_ok());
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
    fn typed_sqlite_commands_roundtrip_and_vacuum_backup() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_sqlite_unit_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let db_path = dir.join(DB_FILENAME);
        let backup_path = dir.join("backup.db");
        let mut conn = open_workspace_connection(&db_path).expect("open schema");

        // Setting allowlist check
        assert!(upsert_setting_conn(&conn, "arbitrary_sql_key", "val", "2026-12-05T00:00:00Z").is_err());
        upsert_setting_conn(&conn, "atelier.gatewayUrl.v1", "ws://127.0.0.1:8000/ws/cognitive", "2026-12-05T00:00:00Z")
            .expect("valid setting key accepted");

        let ws = UpsertWorkspaceInput {
            workspace_id: "../default!".to_string(),
            preset: "atelier-starter-v1".to_string(),
            starter_preset_id: "atelier-starter-v1".to_string(),
            starter_preset_version: "1".to_string(),
            workspace_schema_version: 1,
            item_count: 291,
            payload_json: "{\"workspaceId\":\"default\"}".to_string(),
            checksum: "00000001".to_string(),
            initialized_at: "2026-12-05T00:00:00Z".to_string(),
            updated_at: "2026-12-05T00:00:00Z".to_string(),
        };
        upsert_workspace_conn(&mut conn, &ws, None, "2026-12-05T00:00:00Z").expect("upsert initial workspace");

        let mut ws2 = ws.clone();
        ws2.payload_json = "{\"workspaceId\":\"default\",\"v\":2}".to_string();
        upsert_workspace_conn(&mut conn, &ws2, Some("autosave"), "2026-12-05T00:01:00Z").expect("upsert backup");

        let snap = bootstrap_conn(&conn, "1", "1.1.0", "2026-12-05T00:01:00Z").expect("bootstrap");
        assert_eq!(snap.settings.len(), 1);
        assert_eq!(snap.workspaces.len(), 1);
        assert_eq!(snap.workspaces[0].workspace_id, "___default_");

        let recovered = recover_workspace_candidates_conn(&conn, "../default!", "{corrupt", "2026-12-05T00:02:00Z")
            .expect("recover");
        assert_eq!(recovered.len(), 1);
        drop(conn);

        vacuum_database_snapshot(&db_path, &backup_path).expect("VACUUM INTO snapshot");
        assert!(backup_path.exists());
        let check = Connection::open(&backup_path).expect("open backup snapshot");
        let count: i64 = check
            .query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))
            .expect("query backup snapshot");
        assert_eq!(count, 1);
        drop(check);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v1_0_0_database_upgrades_without_data_loss_and_csp_restricts_ports() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_v1_compat_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(DB_FILENAME);

        // Simulate an existing v1.0.0 tauri-plugin-sql (sqlx) SQLite database with user layout data
        {
            let legacy = Connection::open(&db_path).expect("create legacy db");
            legacy
                .execute_batch(
                    "CREATE TABLE _sqlx_migrations (
                        version BIGINT PRIMARY KEY,
                        description TEXT NOT NULL,
                        installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        success BOOLEAN NOT NULL,
                        checksum BLOB NOT NULL,
                        execution_time BIGINT NOT NULL
                    );
                    INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
                    VALUES (1, 'create_workspace_persistence_tables', 1, X'01', 12);
                    CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
                    CREATE TABLE workspaces (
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
                    CREATE TABLE workspace_backups (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        workspace_id TEXT NOT NULL,
                        reason TEXT NOT NULL,
                        payload_json TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );
                    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
                    INSERT INTO schema_meta VALUES ('app_version', '1.0.0', '2026-12-01T00:00:00Z');
                    INSERT INTO workspaces VALUES (
                        'default', 'atelier-starter-v1', 'atelier-starter-v1', '1', 1, 291,
                        '{\"workspaceId\":\"default\",\"customLabel\":\"v1.0.0-user\"}', 'deadbeef',
                        '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'
                    );
                    INSERT INTO app_settings VALUES ('atelier.qualityTier.v1', 'balanced', '2026-12-01T00:00:00Z');",
                )
                .expect("seed v1.0.0 schema");
        }

        // Open via Stage 6/3.1 rusqlite path and confirm 100% preservation of user row & _sqlx_migrations
        let conn = open_workspace_connection(&db_path).expect("open upgraded connection");
        let snap = bootstrap_conn(&conn, "1", "1.1.0", "2026-12-05T00:00:00Z").expect("bootstrap upgrade");
        assert_eq!(snap.workspaces.len(), 1);
        assert!(snap.workspaces[0].payload_json.contains("v1.0.0-user"));
        assert_eq!(snap.settings.len(), 1);
        assert_eq!(snap.settings[0].value, "balanced");
        upsert_setting_conn(&conn, "atelier.activeWorkspaceId.v1", "default", "2026-12-06T00:00:00Z")
            .expect("activeWorkspaceId setting must be allowlisted");
        assert!(upsert_setting_conn(&conn, "arbitrary.unlisted.key", "x", "2026-12-06T00:00:00Z").is_err());

        // Second idempotent bootstrap + corrupt workspace quarantine & recovery roundtrip
        let snap2 = bootstrap_conn(&conn, "1", "1.1.0", "2026-12-06T00:00:00Z").expect("idempotent second bootstrap");
        assert_eq!(snap2.workspaces.len(), 1);
        let ver: String = conn
            .query_row("SELECT value FROM schema_meta WHERE key = 'app_version'", [], |r| r.get(0))
            .expect("query updated app_version");
        assert_eq!(ver, "1.1.0");
        let mut conn_mut = conn;
        let rec_input = UpsertWorkspaceInput {
            workspace_id: "default".to_string(),
            preset: "atelier-starter-v1".to_string(),
            starter_preset_id: "atelier-starter-v1".to_string(),
            starter_preset_version: "1".to_string(),
            workspace_schema_version: 1,
            item_count: 291,
            payload_json: "{\"workspaceId\":\"default\",\"customLabel\":\"v1.1.0-updated\"}".to_string(),
            checksum: "cafebabe".to_string(),
            initialized_at: "2026-12-01T00:00:00Z".to_string(),
            updated_at: "2026-12-06T00:00:00Z".to_string(),
        };
        upsert_workspace_conn(&mut conn_mut, &rec_input, Some("pre_upgrade_test"), "2026-12-06T00:00:00Z")
            .expect("upsert with backup");
        let recovered = recover_workspace_candidates_conn(&conn_mut, "default", "{corrupt-json", "2026-12-06T00:01:00Z")
            .expect("recover candidates");
        assert_eq!(recovered.len(), 1);
        assert!(recovered[0].payload_json.contains("v1.0.0-user"));
        drop(conn_mut);
        let _ = fs::remove_dir_all(&dir);

        // Enforce narrow loopback-only dynamic-port CSP (no external http:/ws:/0.0.0.0 wildcards)
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");
        let connect_src = conf["app"]["security"]["csp"]["connect-src"]
            .as_str()
            .expect("connect-src string present");
        assert!(connect_src.contains("ws://127.0.0.1:*"));
        assert!(connect_src.contains("http://127.0.0.1:*"));
        assert!(connect_src.contains("ws://localhost:*"));
        assert!(connect_src.contains("http://localhost:*"));
        assert!(!connect_src.contains("0.0.0.0"));
        let tokens: Vec<&str> = connect_src.split_whitespace().collect();
        for forbidden in ["*", "http:", "https:", "ws:", "wss:"] {
            assert!(!tokens.contains(&forbidden), "forbidden broad CSP token '{forbidden}' in {connect_src}");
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
        assert_eq!(endpoints.len(), 1, "only canonical stable endpoint should be configured");
        let url = endpoints[0].as_str().expect("endpoint url string");
        assert_eq!(
            url,
            "https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json"
        );
    }

    #[test]
    fn minisign_verification_accepts_authentic_and_rejects_forged_and_tampered_payloads() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");
        let atelier_pubkey_b64 = conf["plugins"]["updater"]["pubkey"]
            .as_str()
            .expect("updater pubkey present");
        let atelier_pubkey = minisign_verify::PublicKey::decode(&decode_test_b64_utf8(atelier_pubkey_b64))
            .expect("decode AtelierOS pubkey");

        let upstream_pubkey = minisign_verify::PublicKey::from_base64(
            "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3",
        )
        .expect("decode reference pubkey");
        let valid_sig = minisign_verify::Signature::decode(
            "untrusted comment: signature from minisign secret key\n\
             RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\n\
             trusted comment: timestamp:1633700835\tfile:test\tprehashed\n\
             wLMDjy9FLAuxZ3q4NlEvkgtyhrr0gtTu6KC4KBJdITbbOeAi1zBIYo0v4iTgt8jJpIidRJnp94ABQkJAgAooBQ==",
        )
        .expect("decode reference signature");

        // Authentic payload + matching key passes
        assert!(upstream_pubkey.verify(b"test", &valid_sig, false).is_ok());
        // Tampered payload is cryptographically rejected
        assert!(upstream_pubkey.verify(b"tampered", &valid_sig, false).is_err());
        // Wrong signer key (AtelierOS pubkey vs foreign signature) is rejected
        assert!(atelier_pubkey.verify(b"test", &valid_sig, false).is_err());
    }

    #[test]
    fn distribution_channel_matches_build_and_packaging_mode() {
        assert!(!is_msix_packaged_runtime());
        let expected = if cfg!(feature = "microsoft-store") {
            "microsoft-store"
        } else {
            "github"
        };
        assert_eq!(resolve_distribution_channel(), expected);
    }

    #[test]
    fn webview2_gpu_preference_appends_high_performance_without_clobbering_overrides() {
        assert_eq!(
            merge_high_performance_gpu_browser_args(None),
            Some("--force-high-performance-gpu".to_string())
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("   ")),
            Some("--force-high-performance-gpu".to_string())
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("--remote-debugging-port=9277")),
            Some("--remote-debugging-port=9277 --force-high-performance-gpu".to_string())
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("--force-high-performance-gpu")),
            None
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("--use-angle=swiftshader --remote-debugging-port=9277")),
            None
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("--use-adapter-luid=0,1")),
            None
        );
        assert_eq!(
            merge_high_performance_gpu_browser_args(Some("--disable-gpu")),
            None
        );
    }

    #[test]
    fn p1_01_v2_migration_preserves_293_starter_items_settings_is_idempotent_and_backs_up() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_p1_01_upgrade_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(DB_FILENAME);

        // Seed an exact v1.2.2-shape database containing 293 items and 8 settings rows.
        let mut items_vec = Vec::with_capacity(293);
        for idx in 0..293 {
            items_vec.push(format!("{{\"id\":\"item_{idx}\",\"type\":\"desk\",\"x\":0,\"z\":0,\"rotation\":0}}"));
        }
        let payload_293 = format!(
            "{{\"workspaceId\":\"default\",\"preset\":\"default\",\"initialization\":{{\"initialized\":true,\"starterPresetId\":\"atelier-starter-v1\",\"starterPresetVersion\":\"1\",\"workspaceSchemaVersion\":1,\"initializedAt\":\"2026-12-10T00:00:00Z\",\"updatedAt\":\"2026-12-10T00:00:00Z\"}},\"items\":[{}]}}",
            items_vec.join(",")
        );

        {
            let v1_db = Connection::open(&db_path).expect("seed v1.2.2 db");
            v1_db
                .execute_batch(SCHEMA_SQL)
                .expect("create v1 baseline schema");
            v1_db
                .execute(
                    "INSERT INTO workspaces (
                        workspace_id, preset, starter_preset_id, starter_preset_version,
                        workspace_schema_version, item_count, payload_json, checksum,
                        initialized_at, updated_at
                    ) VALUES ('default', 'default', 'atelier-starter-v1', '1', 1, 293, ?1, 'd654eb25', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')",
                    params![&payload_293],
                )
                .expect("seed 293-item workspace");
            for (i, key) in ALLOWED_SETTING_KEYS.iter().enumerate().take(8) {
                v1_db
                    .execute(
                        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, '2026-12-10T00:00:00Z')",
                        params![key, format!("val_{i}")],
                    )
                    .expect("seed setting");
            }
        }

        // First open applies migration v2 + verified pre-migration VACUUM INTO backup.
        let mut conn = open_workspace_connection(&db_path).expect("upgrade v1 -> v2");
        let backup_files: Vec<PathBuf> = fs::read_dir(dir.join("backups"))
            .expect("backups dir created")
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.starts_with("atelieros-pre-migration-v2-"))
                    .unwrap_or(false)
            })
            .collect();
        assert_eq!(backup_files.len(), 1, "exactly one pre-migration backup expected");

        // Second migration pass must be a no-op and must not overwrite or duplicate backup.
        let report2 = migrations::apply_pending_migrations(&db_path, &mut conn, "2026-12-13T12:00:00Z")
            .expect("idempotent second migration run");
        assert!(report2.applied_versions.is_empty());
        assert!(report2.pre_migration_backup.is_none());
        assert_eq!(report2.current_version, migrations::LATEST_SCHEMA_VERSION);

        // Verify all 293 items & 8 settings survived verbatim.
        let snap = bootstrap_conn(&conn, "2", "1.2.2", "2026-12-13T12:00:00Z").expect("bootstrap v2");
        assert_eq!(snap.workspaces.len(), 1);
        assert_eq!(snap.workspaces[0].item_count, 293);
        assert_eq!(snap.workspaces[0].checksum, "d654eb25");
        assert_eq!(snap.settings.len(), 8);

        // Verify v2 tables (schema_migrations + provider_configs) exist & reject raw secret strings.
        let mig_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations WHERE version = 2", [], |r| r.get(0))
            .expect("query schema_migrations");
        assert_eq!(mig_count, 1);

        let bad_provider = UpsertProviderConfigInput {
            id: "openai-main".to_string(),
            provider_type: "openai".to_string(),
            display_name: "OpenAI".to_string(),
            endpoint_url: Some("https://api.openai.com/v1".to_string()),
            secret_ref: Some("sk-raw-secret-must-never-be-stored".to_string()),
            model_catalogue: "[]".to_string(),
            default_model: Some("gpt-4o".to_string()),
            routing_policy: "{}".to_string(),
            budget_policy: "{}".to_string(),
            health_state: "untested".to_string(),
            last_checked_at: None,
            enabled: true,
        };
        assert!(
            migrations::upsert_provider_config_conn(&conn, &bad_provider, "2026-12-13T12:00:00Z").is_err(),
            "raw API key in secret_ref must fail closed"
        );

        let good_provider = UpsertProviderConfigInput {
            secret_ref: Some("atelier:provider:openai-main".to_string()),
            ..bad_provider
        };
        let saved = migrations::upsert_provider_config_conn(&conn, &good_provider, "2026-12-13T12:00:00Z")
            .expect("save valid provider config");
        assert_eq!(saved.id, "openai-main");
        assert_eq!(migrations::list_provider_configs_conn(&conn).expect("list").len(), 1);
        assert!(migrations::delete_provider_config_conn(&conn, "openai-main").expect("delete"));

        // Verify VACUUM INTO never overwrites an existing backup file.
        let existing_target = dir.join("immutable-backup.db");
        fs::write(&existing_target, b"existing-sentinel").expect("create sentinel");
        assert!(
            vacuum_database_snapshot(&db_path, &existing_target).is_err(),
            "existing backup file must never be overwritten"
        );
        assert_eq!(
            fs::read(&existing_target).expect("read sentinel"),
            b"existing-sentinel"
        );

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn p1_02_sqlite_provider_config_and_vault_never_store_plaintext_secret() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_p1_02_vault_sql_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(DB_FILENAME);
        let provider_id = format!("test_p1_02_{}", std::process::id());
        let raw_secret = "sk-live-secret-value-never-in-sqlite-9988";

        let conn = open_workspace_connection(&db_path).expect("open db");
        let status = vault::set_provider_secret(&provider_id, raw_secret).expect("store secret in OS vault");
        let rec = migrations::upsert_provider_config_conn(
            &conn,
            &UpsertProviderConfigInput {
                id: provider_id.clone(),
                provider_type: "openai".to_string(),
                display_name: "OpenAI Test".to_string(),
                endpoint_url: Some("https://api.openai.com/v1".to_string()),
                secret_ref: Some(status.secret_ref.clone()),
                model_catalogue: "[]".to_string(),
                default_model: Some("gpt-4o".to_string()),
                routing_policy: "{}".to_string(),
                budget_policy: "{}".to_string(),
                health_state: "untested".to_string(),
                last_checked_at: None,
                enabled: true,
            },
            "2026-12-13T12:00:00Z",
        )
        .expect("persist provider");

        assert_eq!(rec.secret_ref.as_deref(), Some(status.secret_ref.as_str()));
        let rec_json = serde_json::to_string(&rec).expect("serialize provider row");
        assert!(!rec_json.contains(raw_secret));
        let db_bytes = fs::read(&db_path).expect("read sqlite file bytes");
        assert!(
            !String::from_utf8_lossy(&db_bytes).contains(raw_secret),
            "plaintext secret must never exist on disk inside SQLite"
        );

        let _ = vault::delete_provider_secret(&provider_id);
        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn p2_05_v3_migration_crash_recovery_redaction_and_bounded_transcript_read() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_p2_05_v3_recovery_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(DB_FILENAME);
        let tdir = dir.join("transcripts");
        let _ = fs::create_dir_all(&tdir);

        let mut conn = open_workspace_connection(&db_path).expect("open v3 db");

        // Verify v3 migration version
        let report = migrations::apply_pending_migrations(&db_path, &mut conn, "2026-12-14T00:00:00Z")
            .expect("idempotent v3 check");
        assert_eq!(report.current_version, migrations::LATEST_SCHEMA_VERSION);

        // Seed active + idle stale sessions tied to a simulated crashed previous process
        migrations::upsert_runtime_agent_conn(
            &conn,
            &migrations::RuntimeAgentRecord {
                id: "agent-alpha".to_string(),
                display_name: "Alpha Coder".to_string(),
                role: "coding_agent".to_string(),
                goal: "Refactor parser".to_string(),
                department: Some("Engineering".to_string()),
                runtime_adapter: "opencode".to_string(),
                provider_id: None,
                model_preference: Some("google/gemini-3-flash-preview".to_string()),
                effort_preference: None,
                workspace_root: dir.to_string_lossy().to_string(),
                isolation_mode: "host_supervised".to_string(),
                state: "working".to_string(),
                desk_item_id: None,
                parent_agent_id: None,
                policy_profile: "{\"profile\":\"workspace_approve_writes\"}".to_string(),
                budget_profile: "{}".to_string(),
                last_transition_reason: None,
                created_at: "2026-12-14T00:00:00Z".to_string(),
                updated_at: "2026-12-14T00:00:00Z".to_string(),
            },
        )
        .expect("upsert agent");

        migrations::upsert_agent_session_conn(
            &conn,
            &migrations::AgentSessionRecord {
                id: "sess-stale-active".to_string(),
                agent_id: "agent-alpha".to_string(),
                adapter: "opencode".to_string(),
                transport_mode: "stdio_structured".to_string(),
                upstream_session_id: Some("ses_up_1".to_string()),
                process_id: Some(999_999),
                working_directory: dir.to_string_lossy().to_string(),
                model_resolved: None,
                auth_mode: "cli_native".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "active".to_string(),
                exit_code: None,
                last_event_cursor: 0,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: "2026-12-14T00:00:00Z".to_string(),
                ended_at: None,
                display_label: None,
                archived_at: None,
            },
        )
        .expect("upsert active session");

        migrations::upsert_agent_session_conn(
            &conn,
            &migrations::AgentSessionRecord {
                id: "sess-stale-idle".to_string(),
                agent_id: "agent-alpha".to_string(),
                adapter: "agy".to_string(),
                transport_mode: "conpty".to_string(),
                upstream_session_id: None,
                process_id: None,
                working_directory: dir.to_string_lossy().to_string(),
                model_resolved: None,
                auth_mode: "cli_native".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "idle".to_string(),
                exit_code: None,
                last_event_cursor: 0,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: "2026-12-14T00:00:01Z".to_string(),
                ended_at: None,
                display_label: None,
                archived_at: None,
            },
        )
        .expect("upsert idle session");

        migrations::upsert_process_run_conn(
            &conn,
            &migrations::ProcessRunRecord {
                id: "run-stale-1".to_string(),
                agent_id: "agent-alpha".to_string(),
                session_id: Some("sess-stale-active".to_string()),
                task_id: None,
                parent_run_id: None,
                adapter_id: "opencode".to_string(),
                executable_path: "C:\\opencode.exe".to_string(),
                executable_version: Some("1.19.6".to_string()),
                isolation_mode: "host_supervised".to_string(),
                transport_mode: "stdio_structured".to_string(),
                process_id: Some(999_999),
                lifecycle_state: "running".to_string(),
                exit_code: None,
                error_code: None,
                resource_summary: None,
                started_at: "2026-12-14T00:00:00Z".to_string(),
                ended_at: None,
            },
        )
        .expect("upsert process run");

        // Reconcile against empty live supervisor PIDs (cold app restart)
        let rec = migrations::reconcile_stale_runtime_state_conn(
            &mut conn,
            &std::collections::HashSet::new(),
            "2026-12-14T01:00:00Z",
            &["top-secret-vault-val".to_string()],
        )
        .expect("reconcile stale state");
        assert_eq!(rec.sessions_reconciled, 2);
        assert_eq!(rec.runs_reconciled, 1);
        assert_eq!(rec.agents_reconciled, 1);

        let s_act = migrations::get_agent_session_conn(&conn, "sess-stale-active")
            .expect("get active")
            .expect("exists");
        assert_eq!(s_act.status, "interrupted");
        assert!(s_act.ended_at.is_some());

        let runs_after = migrations::list_process_runs_conn(&conn, Some("agent-alpha"), None, None, 10)
            .expect("list runs");
        let stale_run = runs_after.iter().find(|r| r.id == "run-stale-1").expect("run-stale-1");
        assert_eq!(stale_run.lifecycle_state, "interrupted");
        assert_eq!(stale_run.error_code.as_deref(), Some("reconciled_after_restart"));

        let s_idle = migrations::get_agent_session_conn(&conn, "sess-stale-idle")
            .expect("get idle")
            .expect("exists");
        assert_eq!(s_idle.status, "closed");

        let agents = migrations::list_runtime_agents_conn(&conn).expect("list agents");
        assert_eq!(agents[0].state, "stopped");

        // Event secret redaction + dedupe + 16 KiB payload cap
        let huge_payload = serde_json::json!({
            "secret": "top-secret-vault-val",
            "api": "sk-test-token-1234567890",
            "blob": "X".repeat(25_000),
        })
        .to_string();
        let inserted = migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-cap-1".to_string(),
                schema_version: 1,
                correlation_id: "corr-1".to_string(),
                agent_id: "agent-alpha".to_string(),
                run_id: Some("run-stale-1".to_string()),
                session_id: Some("sess-stale-active".to_string()),
                task_id: None,
                event_type: "terminal.output".to_string(),
                source: "test".to_string(),
                occurred_at: "2026-12-14T01:00:01Z".to_string(),
                payload_json: huge_payload.clone(),
                redacted: false,
            },
            &["top-secret-vault-val".to_string()],
        )
        .expect("insert event")
        .expect("first insert must succeed");
        assert!(inserted.redacted);
        assert!(inserted.payload_json.len() <= migrations::MAX_EXECUTION_EVENT_PAYLOAD_BYTES);
        assert!(!inserted.payload_json.contains("top-secret-vault-val"));
        assert!(!inserted.payload_json.contains("sk-test-token-1234567890"));

        // Duplicate event_id is ignored cleanly
        let dup = migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-cap-1".to_string(),
                schema_version: 1,
                correlation_id: "corr-1".to_string(),
                agent_id: "agent-alpha".to_string(),
                run_id: None,
                session_id: Some("sess-stale-active".to_string()),
                task_id: None,
                event_type: "terminal.output".to_string(),
                source: "test".to_string(),
                occurred_at: "2026-12-14T01:00:01Z".to_string(),
                payload_json: huge_payload,
                redacted: false,
            },
            &[],
        )
        .expect("dedup check");
        assert!(dup.is_none());

        // Transcript reader enforces transcripts/ containment
        let outside = dir.join("outside.log");
        fs::write(&outside, "DO_NOT_READ").expect("write outside");
        let (out_text, _) =
            read_bounded_transcript_tail(&tdir, Some(&outside.to_string_lossy()), 1024);
        assert!(out_text.is_empty());

        let good_log = tdir.join("sess-stale-active.log");
        fs::write(&good_log, "line1\nline2\nline3\n").expect("write good log");
        let (tail, truncated) =
            read_bounded_transcript_tail(&tdir, Some(&good_log.to_string_lossy()), 1024);
        assert!(!truncated);
        assert!(tail.contains("line3"));

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn p3_01_v4_migration_agent_task_lifecycle_and_single_use_approvals() {
        let dir = std::env::temp_dir().join(format!(
            "atelier_p3_01_v4_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(DB_FILENAME);
        let mut conn = open_workspace_connection(&db_path).expect("open v4 db");

        // Verify agent transition state machine enforces valid paths and rejects illegal jumps
        migrations::upsert_runtime_agent_conn(
            &conn,
            &migrations::RuntimeAgentRecord {
                id: "agent-p3-1".to_string(),
                display_name: "Lead Builder".to_string(),
                role: "coding_agent".to_string(),
                goal: "Implement feature".to_string(),
                department: None,
                runtime_adapter: "opencode".to_string(),
                provider_id: None,
                model_preference: None,
                effort_preference: None,
                workspace_root: dir.to_string_lossy().to_string(),
                isolation_mode: "host_supervised".to_string(),
                state: "draft".to_string(),
                desk_item_id: None,
                parent_agent_id: None,
                policy_profile: "{\"profile\":\"workspace_approve_writes\"}".to_string(),
                budget_profile: "{\"maxSteps\":20}".to_string(),
                last_transition_reason: None,
                created_at: "2026-12-14T00:00:00Z".to_string(),
                updated_at: "2026-12-14T00:00:00Z".to_string(),
            },
        )
        .expect("create draft agent");

        // Illegal jump draft -> working must fail
        assert!(migrations::transition_runtime_agent_conn(
            &conn,
            &migrations::TransitionAgentInput {
                agent_id: "agent-p3-1".to_string(),
                next_state: "working".to_string(),
                reason: None,
                now_iso: "2026-12-14T00:00:01Z".to_string(),
            }
        )
        .is_err());

        // Legal sequence draft -> ready -> starting -> working -> waiting_approval -> working
        for st in ["ready", "starting", "working", "waiting_approval", "working"] {
            migrations::transition_runtime_agent_conn(
                &conn,
                &migrations::TransitionAgentInput {
                    agent_id: "agent-p3-1".to_string(),
                    next_state: st.to_string(),
                    reason: Some(format!("step_{st}")),
                    now_iso: "2026-12-14T00:00:02Z".to_string(),
                },
            )
            .expect("valid transition");
        }

        // Verify Task lifecycle validation & recovery
        let task = migrations::upsert_task_conn(
            &conn,
            &migrations::TaskRecord {
                id: "task-p3-1".to_string(),
                title: "Fix parser".to_string(),
                description: "Update parser cleanly".to_string(),
                acceptance_criteria: Some("cargo test passes".to_string()),
                owner_agent_id: Some("agent-p3-1".to_string()),
                parent_task_id: None,
                priority: 1,
                status: "todo".to_string(),
                execution_mode: "direct".to_string(),
                dependencies_json: "[]".to_string(),
                artifacts_json: "[]".to_string(),
                verification_json: "{}".to_string(),
                result_summary: None,
                project_workspace: None,
                model_override: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                created_source: "ui".to_string(),
                error_summary: None,
                reviewed_at: None,
                created_at: "2026-12-14T00:00:00Z".to_string(),
                updated_at: "2026-12-14T00:00:00Z".to_string(),
                completed_at: None,
            },
        )
        .expect("upsert task");
        assert_eq!(task.status, "todo");

        // Illegal jump todo -> done rejected
        assert!(migrations::transition_task_conn(
            &conn,
            &migrations::TransitionTaskInput {
                task_id: "task-p3-1".to_string(),
                next_status: "done".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-14T00:00:05Z".to_string(),
            }
        )
        .is_err());

        migrations::transition_task_conn(
            &conn,
            &migrations::TransitionTaskInput {
                task_id: "task-p3-1".to_string(),
                next_status: "doing".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-14T00:00:06Z".to_string(),
            },
        )
        .expect("todo -> doing");

        // Exact-action single-use ApprovalRequest enforcement
        migrations::upsert_agent_session_conn(
            &conn,
            &migrations::AgentSessionRecord {
                id: "sess-app-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                adapter: "opencode".to_string(),
                transport_mode: "stdio_structured".to_string(),
                upstream_session_id: None,
                process_id: Some(777_777),
                working_directory: dir.to_string_lossy().to_string(),
                model_resolved: None,
                auth_mode: "cli_native".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "active".to_string(),
                exit_code: None,
                last_event_cursor: 0,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: "2026-12-14T00:00:00Z".to_string(),
                ended_at: None,
                display_label: None,
                archived_at: None,
            },
        )
        .expect("seed active session");

        migrations::create_approval_request_conn(
            &conn,
            &migrations::ApprovalRequestRecord {
                id: "appr-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                run_id: None,
                session_id: Some("sess-app-1".to_string()),
                task_id: Some("task-p3-1".to_string()),
                action_type: "fs_write".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                canonical_paths_json: "[\"src/main.rs\"]".to_string(),
                command_digest: None,
                request_summary: "Edit src/main.rs".to_string(),
                action_digest: "sha256:digest_alpha".to_string(),
                risk_class: "medium".to_string(),
                decision: "pending".to_string(),
                decided_by: None,
                consumed_at: None,
                created_at: "2026-12-14T00:00:00Z".to_string(),
                expires_at: "2099-01-01T00:00:00Z".to_string(),
                decided_at: None,
            },
        )
        .expect("create approval");

        migrations::decide_approval_request_conn(
            &conn,
            &migrations::DecideApprovalInput {
                approval_id: "appr-1".to_string(),
                decision: "approved".to_string(),
                decided_by: Some("human_operator".to_string()),
                now_iso: "2026-12-14T00:01:00Z".to_string(),
            },
        )
        .expect("approve action");

        // Mismatched actionDigest must be rejected WITHOUT consuming approval
        assert!(migrations::consume_approved_action_conn(
            &mut conn,
            &migrations::ConsumeApprovalInput {
                approval_id: "appr-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                session_id: "sess-app-1".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                action_digest: "sha256:digest_OTHER".to_string(),
                now_iso: "2026-12-14T00:01:05Z".to_string(),
            }
        )
        .is_err());

        // Exact matching operation consumes once
        let consumed = migrations::consume_approved_action_conn(
            &mut conn,
            &migrations::ConsumeApprovalInput {
                approval_id: "appr-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                session_id: "sess-app-1".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                action_digest: "sha256:digest_alpha".to_string(),
                now_iso: "2026-12-14T00:01:06Z".to_string(),
            },
        )
        .expect("first consume succeeds");
        assert!(consumed.consumed_at.is_some());

        // Second replay of identical approval fails closed
        assert!(migrations::consume_approved_action_conn(
            &mut conn,
            &migrations::ConsumeApprovalInput {
                approval_id: "appr-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                session_id: "sess-app-1".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                action_digest: "sha256:digest_alpha".to_string(),
                now_iso: "2026-12-14T00:01:07Z".to_string(),
            }
        )
        .is_err());

        // Create second pending approval tied to session, simulate crash -> reconcile expires & blocks task
        migrations::create_approval_request_conn(
            &conn,
            &migrations::ApprovalRequestRecord {
                id: "appr-stale".to_string(),
                agent_id: "agent-p3-1".to_string(),
                run_id: None,
                session_id: Some("sess-app-1".to_string()),
                task_id: Some("task-p3-1".to_string()),
                action_type: "shell_exec".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                canonical_paths_json: "[]".to_string(),
                command_digest: Some("sha256:cmd".to_string()),
                request_summary: "Run tests".to_string(),
                action_digest: "sha256:digest_beta".to_string(),
                risk_class: "high".to_string(),
                decision: "pending".to_string(),
                decided_by: None,
                consumed_at: None,
                created_at: "2026-12-14T00:01:00Z".to_string(),
                expires_at: "2099-01-01T00:00:00Z".to_string(),
                decided_at: None,
            },
        )
        .expect("create stale approval");

        let rec = migrations::reconcile_stale_runtime_state_conn(
            &mut conn,
            &std::collections::HashSet::new(),
            "2026-12-14T02:00:00Z",
            &[],
        )
        .expect("reconcile v4");
        assert_eq!(rec.sessions_reconciled, 1);
        assert_eq!(rec.agents_reconciled, 1);
        assert_eq!(rec.tasks_reconciled, 1);
        assert_eq!(rec.approvals_expired, 1);

        let t_after = migrations::get_task_conn(&conn, "task-p3-1")
            .expect("get task")
            .expect("task exists");
        assert_eq!(t_after.status, "blocked");
        let a_after = migrations::get_approval_request_conn(&conn, "appr-stale")
            .expect("get approval")
            .expect("approval exists");
        assert_eq!(a_after.decision, "expired");

        // Verify filtered execution_events & process_runs queries added for Phase 4 Inspector
        migrations::upsert_process_run_conn(
            &conn,
            &migrations::ProcessRunRecord {
                id: "run-p4-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                session_id: Some("sess-app-1".to_string()),
                task_id: Some("task-p3-1".to_string()),
                parent_run_id: None,
                adapter_id: "opencode".to_string(),
                executable_path: "opencode".to_string(),
                executable_version: Some("1.19.6".to_string()),
                isolation_mode: "host_supervised".to_string(),
                transport_mode: "stdio_structured".to_string(),
                process_id: Some(4242),
                lifecycle_state: "exited".to_string(),
                exit_code: Some(0),
                error_code: None,
                resource_summary: None,
                started_at: "2026-12-14T00:00:10Z".to_string(),
                ended_at: Some("2026-12-14T00:02:00Z".to_string()),
            },
        )
        .expect("upsert process run");
        let runs = migrations::list_process_runs_conn(
            &conn,
            Some("agent-p3-1"),
            Some("task-p3-1"),
            None,
            20,
        )
        .expect("list process runs");
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].id, "run-p4-1");

        migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-p4-1".to_string(),
                schema_version: 1,
                correlation_id: "task-p3-1".to_string(),
                agent_id: "agent-p3-1".to_string(),
                run_id: Some("run-p4-1".to_string()),
                session_id: Some("sess-app-1".to_string()),
                task_id: Some("task-p3-1".to_string()),
                event_type: "tool.completed".to_string(),
                source: "adapter.opencode".to_string(),
                occurred_at: "2026-12-14T00:01:30Z".to_string(),
                payload_json: "{\"title\":\"read_file\"}".to_string(),
                redacted: false,
            },
            &[],
        )
        .expect("append event");
        let evs = migrations::list_execution_events_conn(
            &conn,
            None,
            Some("task-p3-1"),
            None,
            0,
            50,
        )
        .expect("list filtered events");
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].event_type, "tool.completed");

        // Verify workspace capability scan extracts skills & redacts .mcp.json env secrets
        let skill_dir = dir.join(".agents").join("skills").join("demo-skill");
        fs::create_dir_all(&skill_dir).expect("mkdir skill");
        fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: demo-skill\ndescription: Inspect workspace safely\n---\nBody\n",
        )
        .expect("write skill");
        fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"local-fs":{"command":"npx","env":{"SECRET_TOKEN":"sk-secret-value-123"}}}}"#,
        )
        .expect("write mcp");
        let scan = scan_workspace_capabilities_dir(&dir, dir.to_string_lossy().to_string());
        assert_eq!(scan.skills.len(), 1);
        assert_eq!(scan.skills[0].name, "demo-skill");
        assert!(scan.mcp_config_present);
        assert_eq!(scan.mcp_servers.len(), 1);
        assert_eq!(scan.mcp_servers[0].env_keys, vec!["SECRET_TOKEN".to_string()]);
        let scan_json = serde_json::to_string(&scan).expect("serialize scan");
        assert!(!scan_json.contains("sk-secret-value-123"));

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase5_v3_and_v4_to_v5_migration_fts5_cycles_and_retry() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p5_migration_{nanos}"));
        let v3_dir = dir.join("v3_upgrade");
        fs::create_dir_all(&v3_dir).expect("create v3 test dir");
        let v3_db_path = v3_dir.join(DB_FILENAME);

        // 1. Seed authentic v3 and v4 fixture databases and verify clean upgrade to v5
        {
            let mut v3_conn = Connection::open(&v3_db_path).expect("create v3 fixture db");
            v3_conn
                .execute_batch(SCHEMA_SQL)
                .expect("seed base v1 tables");
            v3_conn
                .execute(
                    "INSERT INTO workspaces (
                        workspace_id, preset, starter_preset_id, starter_preset_version,
                        workspace_schema_version, item_count, payload_json, checksum,
                        initialized_at, updated_at
                    ) VALUES ('default', 'default', 'atelier-starter-v1', '1', 1, 293, '{\"items\":[]}', 'chk3', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')",
                    [],
                )
                .expect("seed v3 workspace");
            v3_conn
                .execute(
                    "INSERT INTO app_settings (key, value, updated_at) VALUES ('atelier.qualityTier.v1', 'balanced', '2026-12-10T00:00:00Z')",
                    [],
                )
                .expect("seed v3 setting");
            let r3 = migrations::apply_migrations_up_to(&v3_db_path, &mut v3_conn, 3, "2026-12-12T00:00:00Z")
                .expect("apply migrations up to v3");
            assert_eq!(r3.current_version, 3);
            assert_eq!(r3.applied_versions, vec![2, 3]);
        }
        let upgraded_v3 = open_workspace_connection(&v3_db_path).expect("upgrade v3 -> v5");
        assert!(migrations::sqlite_fts5_available(&upgraded_v3));
        let v3_ver: String = upgraded_v3
            .query_row("SELECT value FROM schema_meta WHERE key = 'db_schema_version'", [], |r| r.get(0))
            .expect("read v5 version");
        assert_eq!(v3_ver, migrations::LATEST_SCHEMA_VERSION.to_string());
        let ws_items: i64 = upgraded_v3
            .query_row("SELECT item_count FROM workspaces WHERE workspace_id = 'default'", [], |r| r.get(0))
            .expect("verify starter workspace survived v3 -> v5");
        assert_eq!(ws_items, 293);
        assert!(v3_dir.join("backups").exists());

        // Also verify authentic v4 -> v5 upgrade preserving seeded tasks + rebuilding tasks_fts
        let v4_dir = dir.join("v4_upgrade");
        fs::create_dir_all(&v4_dir).expect("create v4 test dir");
        let v4_db_path = v4_dir.join(DB_FILENAME);
        {
            let mut v4_conn = Connection::open(&v4_db_path).expect("create v4 fixture db");
            v4_conn.execute_batch(SCHEMA_SQL).expect("seed v1 tables");
            v4_conn
                .execute(
                    "INSERT INTO app_settings (key, value, updated_at) VALUES ('atelier.qualityTier.v1', 'balanced', '2026-12-10T00:00:00Z')",
                    [],
                )
                .expect("seed setting");
            let r4 = migrations::apply_migrations_up_to(&v4_db_path, &mut v4_conn, 4, "2026-12-14T00:00:00Z")
                .expect("apply migrations up to v4");
            assert_eq!(r4.current_version, 4);
            v4_conn
                .execute(
                    "INSERT INTO tasks (id, title, description, priority, status, execution_mode, dependencies_json, artifacts_json, verification_json, created_at, updated_at)
                     VALUES ('task-v4-legacy', 'Legacy V4 Searchable Task', 'Verify existing rows enter FTS5 index after v5 upgrade', 2, 'todo', 'direct', '[]', '[]', '{}', '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')",
                    [],
                )
                .expect("seed legacy v4 task");
        }
        let upgraded_v4 = open_workspace_connection(&v4_db_path).expect("upgrade v4 -> v5");
        let legacy_hits = migrations::search_tasks_conn(&upgraded_v4, Some("Legacy Searchable"), None, None, 10)
            .expect("fts5 rebuild on v4 -> v5");
        assert_eq!(legacy_hits.len(), 1);
        assert_eq!(legacy_hits[0].id, "task-v4-legacy");

        // 2. Test v5 task dependencies, cycle prevention, blocked dispatch gate, retry history, & FTS5 sync triggers
        migrations::upsert_runtime_agent_conn(
            &upgraded_v3,
            &migrations::RuntimeAgentRecord {
                id: "agent-p5".to_string(),
                display_name: "Architect P5".to_string(),
                role: "architect".to_string(),
                goal: "Verify v5".to_string(),
                department: Some("Engineering".to_string()),
                runtime_adapter: "opencode".to_string(),
                provider_id: None,
                model_preference: None,
                effort_preference: None,
                workspace_root: dir.to_string_lossy().to_string(),
                isolation_mode: "host_supervised".to_string(),
                state: "ready".to_string(),
                desk_item_id: None,
                parent_agent_id: None,
                policy_profile: "{\"profile\":\"workspace_approve_writes\"}".to_string(),
                budget_profile: "{}".to_string(),
                last_transition_reason: None,
                created_at: "2026-12-15T00:00:00Z".to_string(),
                updated_at: "2026-12-15T00:00:00Z".to_string(),
            },
        )
        .expect("upsert agent-p5");

        let mut base_task = migrations::TaskRecord {
            id: "task-a".to_string(),
            title: "Build SQLite FTS5 Search".to_string(),
            description: "Implement FTS5 indexing for parser modules".to_string(),
            acceptance_criteria: Some("cargo test passes".to_string()),
            owner_agent_id: Some("agent-p5".to_string()),
            parent_task_id: None,
            priority: 1,
            status: "todo".to_string(),
            execution_mode: "direct".to_string(),
            dependencies_json: "[]".to_string(),
            artifacts_json: "[]".to_string(),
            verification_json: "{}".to_string(),
            result_summary: None,
            project_workspace: Some(dir.to_string_lossy().to_string()),
            model_override: Some("openai/gpt-4o".to_string()),
            checkpoint_thread_id: Some("task-a".to_string()),
            latest_run_id: None,
            created_source: "right_panel".to_string(),
            error_summary: None,
            reviewed_at: None,
            created_at: "2026-12-15T00:00:00Z".to_string(),
            updated_at: "2026-12-15T00:00:00Z".to_string(),
            completed_at: None,
        };
        migrations::upsert_task_conn(&upgraded_v3, &base_task).expect("create task-a");

        // Self dependency & missing dependency must fail cleanly
        let mut self_dep = base_task.clone();
        self_dep.dependencies_json = "[\"task-a\"]".to_string();
        assert!(migrations::upsert_task_conn(&upgraded_v3, &self_dep).is_err());

        let mut missing_dep = base_task.clone();
        missing_dep.id = "task-missing".to_string();
        missing_dep.dependencies_json = "[\"nonexistent-task\"]".to_string();
        assert!(migrations::upsert_task_conn(&upgraded_v3, &missing_dep).is_err());

        // Create task-b -> depends on task-a
        let mut task_b = base_task.clone();
        task_b.id = "task-b".to_string();
        task_b.title = "Wire Command Desk UI".to_string();
        task_b.description = "Connect Right Panel dispatch to canonical task store".to_string();
        task_b.dependencies_json = "[\"task-a\"]".to_string();
        migrations::upsert_task_conn(&upgraded_v3, &task_b).expect("create task-b -> task-a");

        // Circular dependency task-a -> task-b must be rejected
        base_task.dependencies_json = "[\"task-b\"]".to_string();
        assert!(migrations::upsert_task_conn(&upgraded_v3, &base_task).is_err());

        // Queuing blocked task-b before task-a is 'done' must be rejected
        assert!(migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-b".to_string(),
                next_status: "queued".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-15T00:01:00Z".to_string(),
            }
        )
        .is_err());

        // Move task-a through doing -> failed -> queued (retry) -> doing -> done while keeping run history
        migrations::upsert_agent_session_conn(
            &upgraded_v3,
            &migrations::AgentSessionRecord {
                id: "sess-retry-1".to_string(),
                agent_id: "agent-p5".to_string(),
                adapter: "opencode".to_string(),
                transport_mode: "stdio_structured".to_string(),
                upstream_session_id: None,
                process_id: Some(1111),
                working_directory: dir.to_string_lossy().to_string(),
                model_resolved: Some("openai/gpt-4o".to_string()),
                auth_mode: "cli_native".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "exited".to_string(),
                exit_code: Some(1),
                last_event_cursor: 0,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: "2026-12-15T00:01:10Z".to_string(),
                ended_at: Some("2026-12-15T00:01:20Z".to_string()),
                display_label: None,
                archived_at: None,
            },
        )
        .expect("seed retry session");
        migrations::upsert_process_run_conn(
            &upgraded_v3,
            &migrations::ProcessRunRecord {
                id: "run-attempt-1".to_string(),
                agent_id: "agent-p5".to_string(),
                session_id: Some("sess-retry-1".to_string()),
                task_id: Some("task-a".to_string()),
                parent_run_id: None,
                adapter_id: "opencode".to_string(),
                executable_path: "opencode".to_string(),
                executable_version: None,
                isolation_mode: "host_supervised".to_string(),
                transport_mode: "stdio_structured".to_string(),
                process_id: Some(1111),
                lifecycle_state: "failed".to_string(),
                exit_code: Some(1),
                error_code: Some("EXIT_1".to_string()),
                resource_summary: None,
                started_at: "2026-12-15T00:01:10Z".to_string(),
                ended_at: Some("2026-12-15T00:01:20Z".to_string()),
            },
        )
        .expect("seed run-attempt-1");
        migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-a".to_string(),
                next_status: "doing".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: Some("thread-a-1".to_string()),
                latest_run_id: Some("run-attempt-1".to_string()),
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-15T00:01:10Z".to_string(),
            },
        )
        .expect("task-a -> doing");
        let failed = migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-a".to_string(),
                next_status: "failed".to_string(),
                result_summary: Some("Exit code 1".to_string()),
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: Some("Timeout on first run".to_string()),
                reviewed_at: None,
                now_iso: "2026-12-15T00:01:20Z".to_string(),
            },
        )
        .expect("task-a -> failed");
        assert_eq!(failed.error_summary.as_deref(), Some("Timeout on first run"));

        // Retry task-a clears completed_at + error_summary while preserving run-attempt-1
        let retried = migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-a".to_string(),
                next_status: "queued".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-15T00:02:00Z".to_string(),
            },
        )
        .expect("task-a retry failed -> queued");
        assert!(retried.completed_at.is_none());
        assert!(retried.error_summary.is_none());
        assert_eq!(
            migrations::list_process_runs_conn(&upgraded_v3, None, Some("task-a"), None, 20)
                .expect("historical runs")
                .len(),
            1
        );

        // Complete task-a -> task-b unblocks
        migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-a".to_string(),
                next_status: "doing".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-15T00:02:05Z".to_string(),
            },
        )
        .expect("task-a -> doing");
        migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-a".to_string(),
                next_status: "done".to_string(),
                result_summary: Some("Verified".to_string()),
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: Some("2026-12-15T00:02:15Z".to_string()),
                now_iso: "2026-12-15T00:02:15Z".to_string(),
            },
        )
        .expect("task-a -> done");
        let unblocked = migrations::transition_task_conn(
            &upgraded_v3,
            &migrations::TransitionTaskInput {
                task_id: "task-b".to_string(),
                next_status: "queued".to_string(),
                result_summary: None,
                artifacts_json: None,
                verification_json: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                error_summary: None,
                reviewed_at: None,
                now_iso: "2026-12-15T00:02:20Z".to_string(),
            },
        )
        .expect("task-b now unblocked -> queued");
        assert_eq!(unblocked.status, "queued");

        // FTS5 search + special character sanitization
        let fts_hits = migrations::search_tasks_conn(&upgraded_v3, Some("FTS5 parser"), None, None, 20)
            .expect("fts5 search");
        assert_eq!(fts_hits.len(), 1);
        assert_eq!(fts_hits[0].id, "task-a");
        let special_hits = migrations::search_tasks_conn(
            &upgraded_v3,
            Some("Command: (Desk) \"UI\""),
            None,
            None,
            20,
        )
        .expect("fts5 sanitized special chars search");
        assert_eq!(special_hits.len(), 1);
        assert_eq!(special_hits[0].id, "task-b");

        // Update title & verify FTS5 AU trigger updates search index
        task_b.dependencies_json = "[\"task-a\"]".to_string();
        task_b.title = "Refactored RightPanel Desk".to_string();
        migrations::upsert_task_conn(&upgraded_v3, &task_b).expect("update task-b title");
        let updated_hits = migrations::search_tasks_conn(&upgraded_v3, Some("Refactored"), None, None, 20)
            .expect("fts5 au trigger");
        assert_eq!(updated_hits.len(), 1);
        assert_eq!(updated_hits[0].id, "task-b");

        drop(upgraded_v3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase5_inbox_projector_idempotency_approval_sync_and_fts5_search() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p5_inbox_{nanos}"));
        fs::create_dir_all(&dir).expect("create inbox test dir");
        let db_path = dir.join(DB_FILENAME);
        let conn = open_workspace_connection(&db_path).expect("open v5 db");

        migrations::upsert_runtime_agent_conn(
            &conn,
            &migrations::RuntimeAgentRecord {
                id: "agent-inb-1".to_string(),
                display_name: "Inbox Reviewer".to_string(),
                role: "qa".to_string(),
                goal: "Check events".to_string(),
                department: Some("QA".to_string()),
                runtime_adapter: "opencode".to_string(),
                provider_id: None,
                model_preference: None,
                effort_preference: None,
                workspace_root: dir.to_string_lossy().to_string(),
                isolation_mode: "host_supervised".to_string(),
                state: "ready".to_string(),
                desk_item_id: None,
                parent_agent_id: None,
                policy_profile: "{\"profile\":\"workspace_approve_writes\"}".to_string(),
                budget_profile: "{}".to_string(),
                last_transition_reason: None,
                created_at: "2026-12-15T00:00:00Z".to_string(),
                updated_at: "2026-12-15T00:00:00Z".to_string(),
            },
        )
        .expect("seed agent");

        migrations::upsert_task_conn(
            &conn,
            &migrations::TaskRecord {
                id: "task-inb-1".to_string(),
                title: "Verify migration backup".to_string(),
                description: "Inspect snapshot integrity".to_string(),
                acceptance_criteria: None,
                owner_agent_id: Some("agent-inb-1".to_string()),
                parent_task_id: None,
                priority: 1,
                status: "todo".to_string(),
                execution_mode: "direct".to_string(),
                dependencies_json: "[]".to_string(),
                artifacts_json: "[]".to_string(),
                verification_json: "{}".to_string(),
                result_summary: None,
                project_workspace: None,
                model_override: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                created_source: "ui".to_string(),
                error_summary: None,
                reviewed_at: None,
                created_at: "2026-12-15T00:00:00Z".to_string(),
                updated_at: "2026-12-15T00:00:00Z".to_string(),
                completed_at: None,
            },
        )
        .expect("seed task");

        // 1. High-volume noise events must NOT spam Inbox
        for i in 0..5 {
            migrations::append_execution_event_conn(
                &conn,
                &migrations::ExecutionEventInput {
                    event_id: format!("ev-noise-{i}"),
                    schema_version: 1,
                    correlation_id: "corr-noise".to_string(),
                    agent_id: "agent-inb-1".to_string(),
                    run_id: None,
                    session_id: None,
                    task_id: Some("task-inb-1".to_string()),
                    event_type: "terminal.output".to_string(),
                    source: "conpty".to_string(),
                    occurred_at: "2026-12-15T00:01:00Z".to_string(),
                    payload_json: "{\"chunk\":\"Compiling crate\"}".to_string(),
                    redacted: false,
                },
                &[],
            )
            .expect("append noise event");
        }
        assert_eq!(migrations::count_unread_inbox_items_conn(&conn).unwrap(), 0);

        // 2. Approval request creates ONE Inbox item & duplicate approval event deduplicates cleanly
        let apr = migrations::create_approval_request_conn(
            &conn,
            &migrations::ApprovalRequestRecord {
                id: "apr-inb-1".to_string(),
                agent_id: "agent-inb-1".to_string(),
                run_id: None,
                session_id: None,
                task_id: Some("task-inb-1".to_string()),
                action_type: "file_write".to_string(),
                workspace_root: dir.to_string_lossy().to_string(),
                canonical_paths_json: "[]".to_string(),
                command_digest: None,
                request_summary: "Write Cargo migration test".to_string(),
                action_digest: "deadbeef1234".to_string(),
                risk_class: "high".to_string(),
                decision: "pending".to_string(),
                decided_by: None,
                consumed_at: None,
                created_at: "2026-12-15T00:02:00Z".to_string(),
                expires_at: "2026-12-15T01:00:00Z".to_string(),
                decided_at: None,
            },
        )
        .expect("create approval");
        migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-apr-dup".to_string(),
                schema_version: 1,
                correlation_id: "task-inb-1".to_string(),
                agent_id: "agent-inb-1".to_string(),
                run_id: None,
                session_id: None,
                task_id: Some("task-inb-1".to_string()),
                event_type: "approval.requested".to_string(),
                source: "approvals".to_string(),
                occurred_at: "2026-12-15T00:02:01Z".to_string(),
                payload_json: serde_json::json!({ "approvalId": apr.id, "requestSummary": "Dup" }).to_string(),
                redacted: false,
            },
            &[],
        )
        .expect("append dup approval event");
        assert_eq!(migrations::count_unread_inbox_items_conn(&conn).unwrap(), 1);

        // Deciding the real approval automatically resolves its linked inbox item
        migrations::decide_approval_request_conn(
            &conn,
            &migrations::DecideApprovalInput {
                approval_id: apr.id.clone(),
                decision: "approved".to_string(),
                decided_by: Some("operator".to_string()),
                now_iso: "2026-12-15T00:02:30Z".to_string(),
            },
        )
        .expect("decide approval");
        assert_eq!(migrations::count_unread_inbox_items_conn(&conn).unwrap(), 0);
        let resolved_rows = migrations::search_inbox_items_conn(
            &conn,
            Some("Cargo migration"),
            None,
            Some("resolved"),
            None,
            None,
            20,
        )
        .expect("search resolved inbox item via FTS5");
        assert_eq!(resolved_rows.len(), 1);

        // 3. Actionable failure event with non-existent agent ("orchestrator") handles nullable FKs & lifecycle transitions
        migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-breaker-1".to_string(),
                schema_version: 1,
                correlation_id: "task-inb-1".to_string(),
                agent_id: "orchestrator".to_string(),
                run_id: None,
                session_id: None,
                task_id: Some("task-inb-1".to_string()),
                event_type: "breaker.tripped".to_string(),
                source: "orchestrator.circuit_breaker".to_string(),
                occurred_at: "2026-12-15T00:03:00Z".to_string(),
                payload_json: "{\"reason\":\"max_steps_exceeded\",\"code\":\"STEP_LIMIT\"}".to_string(),
                redacted: false,
            },
            &[],
        )
        .expect("append breaker event");
        assert_eq!(migrations::count_unread_inbox_items_conn(&conn).unwrap(), 1);

        let escalations = migrations::search_inbox_items_conn(
            &conn,
            Some("max_steps_exceeded"),
            Some("agent_escalation"),
            Some("unread"),
            None,
            Some("task-inb-1"),
            20,
        )
        .expect("query escalation");
        assert_eq!(escalations.len(), 1);
        let eid = escalations[0].id.clone();

        let acked = migrations::transition_inbox_item_conn(
            &conn,
            &migrations::TransitionInboxInput {
                inbox_id: eid.clone(),
                next_status: "acknowledged".to_string(),
                now_iso: "2026-12-15T00:03:10Z".to_string(),
            },
        )
        .expect("acknowledge inbox");
        assert_eq!(acked.status, "acknowledged");
        assert!(acked.read_at.is_some());
        assert!(acked.acknowledged_at.is_some());

        let archived = migrations::transition_inbox_item_conn(
            &conn,
            &migrations::TransitionInboxInput {
                inbox_id: eid.clone(),
                next_status: "archived".to_string(),
                now_iso: "2026-12-15T00:03:20Z".to_string(),
            },
        )
        .expect("archive inbox");
        assert_eq!(archived.status, "archived");
        assert!(archived.archived_at.is_some());
        // Active default filter excludes archived, 'all' retains history cleanly
        assert_eq!(
            migrations::search_inbox_items_conn(&conn, None, None, Some("active"), None, None, 50)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            migrations::search_inbox_items_conn(&conn, None, None, Some("all"), None, None, 50)
                .unwrap()
                .len(),
            2
        );

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase5_process_runs_parent_run_id_lifecycle_filter_and_reconcile() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p5_proc_{nanos}"));
        fs::create_dir_all(&dir).expect("create process test dir");
        let db_path = dir.join(DB_FILENAME);
        let mut conn = open_workspace_connection(&db_path).expect("open v5 db");

        migrations::upsert_agent_session_conn(
            &conn,
            &migrations::AgentSessionRecord {
                id: "sess-parent".to_string(),
                agent_id: "agent-proc-1".to_string(),
                adapter: "opencode".to_string(),
                transport_mode: "stdio_structured".to_string(),
                upstream_session_id: None,
                process_id: Some(777_001),
                working_directory: dir.to_string_lossy().to_string(),
                model_resolved: None,
                auth_mode: "cli_native".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "active".to_string(),
                exit_code: None,
                last_event_cursor: 0,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: "2026-12-15T01:00:00Z".to_string(),
                ended_at: None,
                display_label: None,
                archived_at: None,
            },
        )
        .expect("seed parent session");
        migrations::upsert_process_run_conn(
            &conn,
            &migrations::ProcessRunRecord {
                id: "run-parent".to_string(),
                agent_id: "agent-proc-1".to_string(),
                session_id: Some("sess-parent".to_string()),
                task_id: None,
                parent_run_id: None,
                adapter_id: "opencode".to_string(),
                executable_path: "opencode".to_string(),
                executable_version: None,
                isolation_mode: "host_supervised".to_string(),
                transport_mode: "stdio_structured".to_string(),
                process_id: Some(777_001),
                lifecycle_state: "exited".to_string(),
                exit_code: Some(0),
                error_code: None,
                resource_summary: None,
                started_at: "2026-12-15T01:00:00Z".to_string(),
                ended_at: Some("2026-12-15T01:01:00Z".to_string()),
            },
        )
        .expect("seed parent run");
        migrations::upsert_process_run_conn(
            &conn,
            &migrations::ProcessRunRecord {
                id: "run-child".to_string(),
                agent_id: "agent-proc-1".to_string(),
                session_id: Some("sess-parent".to_string()),
                task_id: None,
                parent_run_id: Some("run-parent".to_string()),
                adapter_id: "opencode".to_string(),
                executable_path: "opencode".to_string(),
                executable_version: None,
                isolation_mode: "host_supervised".to_string(),
                transport_mode: "stdio_structured".to_string(),
                process_id: Some(777_002),
                lifecycle_state: "running".to_string(),
                exit_code: None,
                error_code: None,
                resource_summary: None,
                started_at: "2026-12-15T01:02:00Z".to_string(),
                ended_at: None,
            },
        )
        .expect("seed child run");

        let running_only = migrations::list_process_runs_filtered_conn(
            &conn,
            Some("agent-proc-1"),
            None,
            None,
            Some("running"),
            20,
        )
        .expect("filter running");
        assert_eq!(running_only.len(), 1);
        assert_eq!(running_only[0].id, "run-child");
        assert_eq!(running_only[0].parent_run_id.as_deref(), Some("run-parent"));

        // Stale active run without live OS PID reconciles cleanly on restart without fabricating metrics
        let rec = migrations::reconcile_stale_runtime_state_conn(
            &mut conn,
            &std::collections::HashSet::new(),
            "2026-12-15T02:00:00Z",
            &[],
        )
        .expect("reconcile stale processes");
        assert!(rec.runs_reconciled >= 1);
        let child_after = migrations::list_process_runs_filtered_conn(
            &conn,
            None,
            None,
            None,
            Some("interrupted"),
            20,
        )
        .expect("check reconciled run");
        assert!(child_after.iter().any(|r| {
            r.id == "run-child"
                && r.resource_summary.is_none()
                && r.error_code.as_deref() == Some("reconciled_after_restart")
        }));

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase9_workspace_git_status_redacts_secrets_and_handles_non_git() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let non_git = std::env::temp_dir().join(format!("atelier_p9_nongit_{nanos}"));
        fs::create_dir_all(&non_git).expect("create non-git dir");
        let non_git_res = inspect_workspace_git_status_with_secrets(
            &non_git.to_string_lossy(),
            &[],
        )
        .expect("inspect non-git dir");
        assert!(!non_git_res.is_git_repo);
        assert!(non_git_res.files.is_empty());
        let _ = fs::remove_dir_all(&non_git);

        let repo = std::env::temp_dir().join(format!("atelier_p9_git_{nanos}"));
        fs::create_dir_all(&repo).expect("create git repo dir");
        assert!(run_readonly_git_cmd(&repo, &["init"]).expect("git init").0);
        assert!(run_readonly_git_cmd(&repo, &["config", "user.email", "test@atelieros.local"]).expect("git email").0);
        assert!(run_readonly_git_cmd(&repo, &["config", "user.name", "Atelier Test"]).expect("git name").0);
        let file_path = repo.join("sample.txt");
        fs::write(&file_path, "baseline line\n").expect("write initial file");
        assert!(run_readonly_git_cmd(&repo, &["add", "sample.txt"]).expect("git add").0);
        assert!(run_readonly_git_cmd(&repo, &["commit", "-m", "init"]).expect("git commit").0);

        fs::write(
            &file_path,
            "baseline line\nTOKEN=sk-test-secret-1234567890abcdef\n",
        )
        .expect("modify file with secret");
        fs::write(repo.join("notes.md"), "untracked\n").expect("write untracked file");

        let res = inspect_workspace_git_status_with_secrets(
            &repo.to_string_lossy(),
            &["sk-test-secret-1234567890abcdef".to_string()],
        )
        .expect("inspect git repo");
        assert!(res.is_git_repo);
        assert!(res.dirty);
        assert!(res.files.iter().any(|f| f.path == "sample.txt" && !f.untracked));
        assert!(res.files.iter().any(|f| f.path == "notes.md" && f.untracked));
        assert!(!res.diff_preview.contains("sk-test-secret-1234567890abcdef"));
        assert!(res.diff_preview.contains("[REDACTED]"));

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn p10_2_final_session_management_and_agent_identity_protection() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p10_2_final_sess_{nanos}"));
        fs::create_dir_all(&dir).expect("create test dir");
        let db_path = dir.join(DB_FILENAME);
        let mut conn = open_workspace_connection(&db_path).expect("open v10 db");

        // 1. Standalone shell creates role=shell_console; subsequent opencode call on same ID must NOT overwrite it.
        migrations::ensure_runtime_agent_with_identity_conn(
            &conn,
            "agent-workspace-console",
            Some("Shell Console"),
            "shell_console",
            "shell",
            &dir.to_string_lossy(),
            "host_supervised",
            "2026-12-20T00:00:00Z",
        )
        .expect("insert shell console");
        migrations::ensure_runtime_agent_with_identity_conn(
            &conn,
            "agent-workspace-console",
            Some("OpenCode Console"),
            "coding_agent",
            "opencode",
            &dir.to_string_lossy(),
            "host_supervised",
            "2026-12-20T00:01:00Z",
        )
        .expect("must ignore existing");
        let shell_ag = migrations::get_runtime_agent_conn(&conn, "agent-workspace-console")
            .expect("read agent")
            .expect("agent exists");
        assert_eq!(shell_ag.runtime_adapter, "shell");
        assert_eq!(shell_ag.role, "shell_console");
        assert_eq!(shell_ag.display_name, "Shell Console");

        // 2. Seed active, finished unreferenced, and finished referenced sessions.
        for (sid, status) in [
            ("sess-active", "active"),
            ("sess-done-clean", "closed"),
            ("sess-done-audit", "closed"),
        ] {
            migrations::upsert_agent_session_conn(
                &conn,
                &migrations::AgentSessionRecord {
                    id: sid.to_string(),
                    agent_id: "agent-workspace-console".to_string(),
                    adapter: "shell".to_string(),
                    transport_mode: "conpty".to_string(),
                    upstream_session_id: None,
                    process_id: None,
                    working_directory: dir.to_string_lossy().to_string(),
                    model_resolved: None,
                    auth_mode: "cli_native".to_string(),
                    isolation_mode: "host_supervised".to_string(),
                    status: status.to_string(),
                    exit_code: if status == "closed" { Some(0) } else { None },
                    last_event_cursor: 0,
                    transcript_path: None,
                    capabilities_json: "{}".to_string(),
                    started_at: "2026-12-20T00:02:00Z".to_string(),
                    ended_at: if status == "closed" {
                        Some("2026-12-20T00:03:00Z".to_string())
                    } else {
                        None
                    },
                    display_label: None,
                    archived_at: None,
                },
            )
            .expect("seed session");
        }
        migrations::append_execution_event_conn(
            &conn,
            &migrations::ExecutionEventInput {
                event_id: "ev-audit-keep".to_string(),
                schema_version: 1,
                correlation_id: "sess-done-audit".to_string(),
                agent_id: "agent-workspace-console".to_string(),
                run_id: None,
                session_id: Some("sess-done-audit".to_string()),
                task_id: None,
                event_type: "session.closed".to_string(),
                source: "test".to_string(),
                occurred_at: "2026-12-20T00:03:00Z".to_string(),
                payload_json: "{\"reason\":\"user_terminated\"}".to_string(),
                redacted: false,
            },
            &[],
        )
        .expect("seed audit event");

        // 3. Rename & clear finished (never touches active!)
        let renamed = migrations::rename_agent_session_conn(&conn, "sess-done-clean", "My Shell")
            .expect("rename");
        assert_eq!(renamed.display_label.as_deref(), Some("My Shell"));

        let live_set = std::collections::HashSet::from(["sess-active".to_string()]);
        let archived_count = migrations::archive_finished_agent_sessions_conn(
            &conn,
            None,
            &live_set,
            "2026-12-20T00:04:00Z",
        )
        .expect("archive finished");
        assert_eq!(archived_count, 2);

        let visible = migrations::list_agent_sessions_filtered_conn(&conn, None, 20, false)
            .expect("list visible");
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0].id, "sess-active");

        // 4. Delete unreferenced hard-deletes; delete referenced soft-archives preserving audit event.
        let (clean_res, _) = migrations::delete_or_archive_local_session_conn(
            &mut conn,
            "sess-done-clean",
            "2026-12-20T00:05:00Z",
        )
        .expect("delete clean");
        assert_eq!(clean_res.mode, "deleted");
        assert!(migrations::get_agent_session_conn(&conn, "sess-done-clean")
            .expect("check clean")
            .is_none());

        let (audit_res, _) = migrations::delete_or_archive_local_session_conn(
            &mut conn,
            "sess-done-audit",
            "2026-12-20T00:05:00Z",
        )
        .expect("delete audit session");
        assert_eq!(audit_res.mode, "archived_audit_preserved");
        assert!(migrations::get_agent_session_conn(&conn, "sess-done-audit")
            .expect("check audit session")
            .is_some());
        let events_kept = migrations::list_session_events_conn(&conn, "sess-done-audit", 0, 10)
            .expect("check events");
        assert_eq!(events_kept.len(), 1);

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }
}
