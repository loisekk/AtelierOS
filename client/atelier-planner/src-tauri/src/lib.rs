mod migrations;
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
use runtime_supervisor::discovery::RuntimeInstallation;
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
    "atelier.simTime.v1",
    "atelier.gatewayEnabled.v1",
    "atelier.gatewayUrl.v1",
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
        distribution_channel: resolve_distribution_channel().to_string(),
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartTerminalSessionInput {
    #[serde(default)]
    session_id: Option<String>,
    agent_id: String,
    #[serde(default)]
    agent_name: Option<String>,
    adapter_id: String,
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

        let info = sup_arc.spawn_process(runtime_supervisor::SpawnProcessRequest {
            session_id: session_id.clone(),
            adapter_id: input.adapter_id.clone(),
            executable_override: None,
            args: input.args.clone(),
            workspace_root: input.workspace_root.clone(),
            transport_mode: runtime_supervisor::process::TransportMode::Conpty,
            isolation_class: isolation,
            extra_env: None,
            job_memory_limit_bytes: None,
            cols: input.cols,
            rows: input.rows,
            known_secrets: None,
            transcript_dir: Some(transcript_dir.to_string_lossy().to_string()),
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
        };

        let run_id = format!("run-{session_id}");
        let secrets = sup_arc.collected_runtime_secrets();
        let conn = open_workspace_connection(&db_path)?;
        if let Some(ref display_name) = input.agent_name {
            let trimmed = display_name.trim();
            if !trimmed.is_empty() {
                migrations::upsert_runtime_agent_conn(
                    &conn,
                    &migrations::RuntimeAgentRecord {
                        id: agent_id.clone(),
                        display_name: trimmed.to_string(),
                        role: "coding_agent".to_string(),
                        goal: String::new(),
                        department: None,
                        runtime_adapter: info.adapter_id.clone(),
                        provider_id: None,
                        model_preference: None,
                        effort_preference: None,
                        workspace_root: info.workspace_root.clone(),
                        isolation_mode: isolation_str.to_string(),
                        state: "working".to_string(),
                        desk_item_id: None,
                        parent_agent_id: None,
                        policy_profile: "{\"profile\":\"workspace_approve_writes\"}".to_string(),
                        budget_profile: "{}".to_string(),
                        last_transition_reason: Some("terminal_session_started".to_string()),
                        created_at: now_iso.clone(),
                        updated_at: now_iso.clone(),
                    },
                )?;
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
) -> Result<Vec<migrations::AgentSessionRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_agent_sessions_conn(&conn, agent_id.as_deref(), limit.unwrap_or(50))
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
fn db_upsert_task(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    task: migrations::TaskRecord,
) -> Result<migrations::TaskRecord, String> {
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

#[tauri::command]
fn db_list_process_runs(
    app: tauri::AppHandle,
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    agent_id: Option<String>,
    task_id: Option<String>,
    session_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<migrations::ProcessRunRecord>, String> {
    let db_path = resolve_db_directory(&app)?.join(DB_FILENAME);
    sup.attach_db_path(db_path.clone());
    let conn = open_workspace_connection(&db_path)?;
    migrations::list_process_runs_conn(
        &conn,
        agent_id.as_deref(),
        task_id.as_deref(),
        session_id.as_deref(),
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

#[tauri::command]
fn capabilities_scan_workspace(
    sup: tauri::State<'_, Arc<RuntimeSupervisor>>,
    workspace_root: String,
) -> Result<WorkspaceCapabilitiesScan, String> {
    let canon = sup.canonicalize_workspace(&workspace_root, None)?;
    let root_path = PathBuf::from(&canon.workspace_root);
    Ok(scan_workspace_capabilities_dir(&root_path, canon.workspace_root))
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

    let (_startup_db_url, override_dir) = startup_db_url_and_dir();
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
    sidecar_mgr.attach_supervisor(Arc::clone(&supervisor));
    builder
        .manage(supervisor)
        .manage(sidecar_mgr)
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
            supervisor_set_cli_override,
            supervisor_canonicalize_workspace,
            runtime_start_terminal_session,
            runtime_poll_terminal_output,
            runtime_write_terminal_input,
            runtime_resize_terminal,
            runtime_interrupt_terminal,
            runtime_terminate_terminal,
            db_list_runtime_sessions,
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
            db_upsert_task,
            db_transition_task,
            db_list_approvals,
            db_decide_approval,
            db_list_execution_events,
            db_list_process_runs,
            runtime_list_live_sessions,
            capabilities_scan_workspace,
            orchestrator_get_status,
            orchestrator_set_config,
            orchestrator_dispatch_task,
            orchestrator_cancel_task,
            orchestrator_verify_task,
            orchestrator_decide_approval,
        ])
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::Focused(_)) {
                let minimized = window.is_minimized().unwrap_or(false)
                    || window
                        .inner_size()
                        .map(|sz| sz.width == 0 || sz.height == 0)
                        .unwrap_or(false);
                let _ = window.emit("atelier://window-visibility", minimized);
            }
        })
        .setup(|app| {
            if let Ok(db_dir) = resolve_db_directory(app.handle()) {
                let db_path = db_dir.join(DB_FILENAME);
                eprintln!(
                    "[atelier-os] Production/Active SQLite path: {}",
                    db_path.display()
                );
                let _ = open_workspace_connection(&db_path);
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

        // Enforce narrow single-port loopback CSP (no :* wildcard ports)
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");
        let connect_src = conf["app"]["security"]["csp"]["connect-src"]
            .as_str()
            .expect("connect-src string present");
        assert!(connect_src.contains("ws://127.0.0.1:8000"));
        assert!(connect_src.contains("ws://localhost:8000"));
        assert!(!connect_src.contains("127.0.0.1:*"));
        assert!(!connect_src.contains("localhost:*"));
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
        assert_eq!(s_act.status, "crashed");
        assert!(s_act.ended_at.is_some());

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
}
