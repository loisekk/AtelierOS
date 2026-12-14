use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

pub const ALLOWED_PROVIDER_TYPES: &[&str] = &[
    "openai",
    "anthropic",
    "gemini",
    "deepseek",
    "groq",
    "openrouter",
    "ollama",
    "lmstudio",
    "vllm",
    "openai_compat",
];

const MIGRATION_V2_SQL: &str = "
    CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provider_configs (
        id TEXT PRIMARY KEY,
        provider_type TEXT NOT NULL,
        display_name TEXT NOT NULL,
        endpoint_url TEXT,
        secret_ref TEXT,
        model_catalogue TEXT NOT NULL DEFAULT '[]',
        default_model TEXT,
        routing_policy TEXT NOT NULL DEFAULT '{}',
        budget_policy TEXT NOT NULL DEFAULT '{}',
        health_state TEXT NOT NULL DEFAULT 'untested',
        last_checked_at TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_provider_configs_type
        ON provider_configs (provider_type, enabled);
";

struct MigrationSpec {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[MigrationSpec] = &[MigrationSpec {
    version: 2,
    name: "core_engine_v2_provider_configs",
    sql: MIGRATION_V2_SQL,
}];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfigRecord {
    pub id: String,
    pub provider_type: String,
    pub display_name: String,
    pub endpoint_url: Option<String>,
    pub secret_ref: Option<String>,
    pub model_catalogue: String,
    pub default_model: Option<String>,
    pub routing_policy: String,
    pub budget_policy: String,
    pub health_state: String,
    pub last_checked_at: Option<String>,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertProviderConfigInput {
    pub id: String,
    pub provider_type: String,
    pub display_name: String,
    pub endpoint_url: Option<String>,
    pub secret_ref: Option<String>,
    pub model_catalogue: String,
    pub default_model: Option<String>,
    pub routing_policy: String,
    pub budget_policy: String,
    pub health_state: String,
    pub last_checked_at: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MigrationReport {
    pub applied_versions: Vec<i64>,
    pub pre_migration_backup: Option<String>,
    pub current_version: i64,
}

pub fn fnv1a_64_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn current_utc_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    unix_secs_to_iso(secs)
}

fn unix_secs_to_iso(secs: i64) -> String {
    // Howard Hinnant civil-from-days algorithm in pure std so no date crate is required.
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

pub fn unique_backup_path(backup_dir: &Path, prefix: &str, epoch_secs: u64) -> Result<PathBuf, String> {
    fs::create_dir_all(backup_dir)
        .map_err(|e| format!("Failed to create backup directory {}: {e}", backup_dir.display()))?;
    for attempt in 0..10_000u32 {
        let filename = if attempt == 0 {
            format!("{prefix}-{epoch_secs}.db")
        } else {
            format!("{prefix}-{epoch_secs}-{attempt}.db")
        };
        let candidate = backup_dir.join(filename);
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err("Exhausted unique backup filename slots".to_string())
}

pub fn vacuum_into_verified_snapshot(
    source_conn: &Connection,
    target_db: &Path,
    expected_workspaces: i64,
    expected_settings: i64,
) -> Result<(), String> {
    if target_db.exists() {
        return Err(format!(
            "Refusing to overwrite existing backup snapshot {}",
            target_db.display()
        ));
    }
    if let Some(parent) = target_db.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to prepare backup directory: {e}"))?;
    }

    let target_str = target_db.to_string_lossy().to_string();
    source_conn
        .execute("VACUUM INTO ?1", params![target_str])
        .map_err(|e| format!("Failed to create atomic SQLite backup via VACUUM INTO: {e}"))?;

    let meta = fs::metadata(target_db)
        .map_err(|e| format!("Backup snapshot missing after VACUUM INTO: {e}"))?;
    if meta.len() == 0 {
        let _ = fs::remove_file(target_db);
        return Err("Backup snapshot is empty after VACUUM INTO".to_string());
    }

    let verify_res = (|| -> Result<(), String> {
        let verify = Connection::open_with_flags(target_db, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| format!("Failed to reopen backup snapshot for verification: {e}"))?;
        let integrity: String = verify
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .map_err(|e| format!("Backup integrity_check failed: {e}"))?;
        if integrity != "ok" {
            return Err(format!("Backup failed PRAGMA integrity_check: {integrity}"));
        }

        let ws_count: i64 = verify
            .query_row("SELECT COUNT(*) FROM workspaces", [], |row| row.get(0))
            .map_err(|e| format!("Backup missing workspaces table: {e}"))?;
        let settings_count: i64 = verify
            .query_row("SELECT COUNT(*) FROM app_settings", [], |row| row.get(0))
            .map_err(|e| format!("Backup missing app_settings table: {e}"))?;
        if ws_count != expected_workspaces || settings_count != expected_settings {
            return Err(format!(
                "Backup row count mismatch (workspaces {ws_count}/{expected_workspaces}, settings {settings_count}/{expected_settings})"
            ));
        }
        Ok(())
    })();

    if let Err(err) = verify_res {
        let _ = fs::remove_file(target_db);
        return Err(err);
    }

    Ok(())
}

fn table_exists(conn: &Connection, table: &str) -> Result<bool, String> {
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to inspect sqlite_master for {table}: {e}"))?;
    Ok(count > 0)
}

fn migration_checksum_if_applied(conn: &Connection, version: i64) -> Result<Option<String>, String> {
    if !table_exists(conn, "schema_migrations")? {
        return Ok(None);
    }
    match conn.query_row(
        "SELECT checksum FROM schema_migrations WHERE version = ?1 LIMIT 1",
        params![version],
        |row| row.get::<_, String>(0),
    ) {
        Ok(checksum) => Ok(Some(checksum)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed checking schema_migrations v{version}: {e}")),
    }
}

pub fn apply_pending_migrations(
    db_path: &Path,
    conn: &mut Connection,
    now_iso: &str,
) -> Result<MigrationReport, String> {
    let mut pending: Vec<&MigrationSpec> = Vec::new();
    let mut highest_applied = 1_i64;

    for spec in MIGRATIONS {
        let expected = fnv1a_64_hex(spec.sql);
        match migration_checksum_if_applied(conn, spec.version)? {
            Some(recorded) => {
                if recorded != expected {
                    return Err(format!(
                        "Migration v{} ({}) checksum mismatch: database has {}, expected {}",
                        spec.version, spec.name, recorded, expected
                    ));
                }
                if spec.version > highest_applied {
                    highest_applied = spec.version;
                }
            }
            None => pending.push(spec),
        }
    }

    if pending.is_empty() {
        return Ok(MigrationReport {
            applied_versions: Vec::new(),
            pre_migration_backup: None,
            current_version: highest_applied,
        });
    }

    let ws_count: i64 = if table_exists(conn, "workspaces")? {
        conn.query_row("SELECT COUNT(*) FROM workspaces", [], |row| row.get(0))
            .unwrap_or(0)
    } else {
        0
    };
    let settings_count: i64 = if table_exists(conn, "app_settings")? {
        conn.query_row("SELECT COUNT(*) FROM app_settings", [], |row| row.get(0))
            .unwrap_or(0)
    } else {
        0
    };
    let has_legacy_sqlx = table_exists(conn, "_sqlx_migrations")?;
    let has_existing_data = ws_count > 0 || settings_count > 0 || has_legacy_sqlx;

    let mut backup_taken: Option<String> = None;
    if has_existing_data {
        let db_dir = db_path
            .parent()
            .ok_or_else(|| "SQLite database path has no parent directory".to_string())?;
        let backup_dir = db_dir.join("backups");
        let epoch_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let first_pending = pending[0].version;
        let target = unique_backup_path(
            &backup_dir,
            &format!("atelieros-pre-migration-v{first_pending}"),
            epoch_secs,
        )?;
        vacuum_into_verified_snapshot(conn, &target, ws_count, settings_count)?;
        backup_taken = Some(target.display().to_string());
    }

    let mut applied_versions = Vec::new();
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to begin migration transaction: {e}"))?;

    for spec in pending {
        let checksum = fnv1a_64_hex(spec.sql);
        tx.execute_batch(spec.sql)
            .map_err(|e| format!("Failed applying migration v{} ({}): {e}", spec.version, spec.name))?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, checksum, applied_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![spec.version, spec.name, checksum, now_iso],
        )
        .map_err(|e| format!("Failed recording schema_migrations v{}: {e}", spec.version))?;
        applied_versions.push(spec.version);
        if spec.version > highest_applied {
            highest_applied = spec.version;
        }
    }

    tx.execute(
        "INSERT INTO schema_meta (key, value, updated_at)
         VALUES ('db_schema_version', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![highest_applied.to_string(), now_iso],
    )
    .map_err(|e| format!("Failed updating schema_meta(db_schema_version): {e}"))?;

    tx.commit()
        .map_err(|e| format!("Failed committing SQLite migration transaction: {e}"))?;

    Ok(MigrationReport {
        applied_versions,
        pre_migration_backup: backup_taken,
        current_version: highest_applied,
    })
}

pub fn sanitize_provider_id(raw: &str) -> Result<String, String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        return Err("Provider id cannot be empty".to_string());
    }
    Ok(trimmed.chars().take(64).collect())
}

pub fn validate_secret_ref(secret_ref: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = secret_ref else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > 128
        || trimmed.chars().any(char::is_whitespace)
        || !trimmed.starts_with("atelier:provider:")
    {
        return Err(
            "secret_ref must be an opaque 'atelier:provider:<id>' vault reference, never an API key"
                .to_string(),
        );
    }
    Ok(Some(trimmed.to_string()))
}

pub fn upsert_provider_config_conn(
    conn: &Connection,
    input: &UpsertProviderConfigInput,
    now_iso: &str,
) -> Result<ProviderConfigRecord, String> {
    let provider_type = input.provider_type.trim().to_ascii_lowercase();
    if !ALLOWED_PROVIDER_TYPES.contains(&provider_type.as_str()) {
        return Err(format!("Unsupported provider_type: {}", input.provider_type));
    }
    let id = sanitize_provider_id(&input.id)?;
    let display_name = input.display_name.trim().to_string();
    if display_name.is_empty() {
        return Err("Provider display_name cannot be empty".to_string());
    }
    let secret_ref = validate_secret_ref(input.secret_ref.as_deref())?;

    let existing_created_at: Option<String> = conn
        .query_row(
            "SELECT created_at FROM provider_configs WHERE id = ?1 LIMIT 1",
            params![&id],
            |row| row.get(0),
        )
        .ok();
    let created_at = existing_created_at.unwrap_or_else(|| now_iso.to_string());

    conn.execute(
        "INSERT INTO provider_configs (
            id, provider_type, display_name, endpoint_url, secret_ref,
            model_catalogue, default_model, routing_policy, budget_policy,
            health_state, last_checked_at, enabled, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
        ON CONFLICT(id) DO UPDATE SET
            provider_type = excluded.provider_type,
            display_name = excluded.display_name,
            endpoint_url = excluded.endpoint_url,
            secret_ref = excluded.secret_ref,
            model_catalogue = excluded.model_catalogue,
            default_model = excluded.default_model,
            routing_policy = excluded.routing_policy,
            budget_policy = excluded.budget_policy,
            health_state = excluded.health_state,
            last_checked_at = excluded.last_checked_at,
            enabled = excluded.enabled,
            updated_at = excluded.updated_at",
        params![
            &id,
            &provider_type,
            &display_name,
            &input.endpoint_url,
            &secret_ref,
            &input.model_catalogue,
            &input.default_model,
            &input.routing_policy,
            &input.budget_policy,
            &input.health_state,
            &input.last_checked_at,
            if input.enabled { 1_i64 } else { 0_i64 },
            &created_at,
            now_iso,
        ],
    )
    .map_err(|e| format!("Failed to persist provider_configs row {id}: {e}"))?;

    get_provider_config_conn(conn, &id)?
        .ok_or_else(|| format!("Provider config {id} missing immediately after upsert"))
}

pub fn list_provider_configs_conn(conn: &Connection) -> Result<Vec<ProviderConfigRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, provider_type, display_name, endpoint_url, secret_ref,
                    model_catalogue, default_model, routing_policy, budget_policy,
                    health_state, last_checked_at, enabled, created_at, updated_at
             FROM provider_configs
             ORDER BY created_at ASC, id ASC",
        )
        .map_err(|e| format!("Failed to prepare provider_configs query: {e}"))?;
    let rows = stmt
        .query_map([], map_provider_row)
        .map_err(|e| format!("Failed to query provider_configs: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode provider_configs: {e}"))?;
    Ok(rows)
}

pub fn get_provider_config_conn(
    conn: &Connection,
    id: &str,
) -> Result<Option<ProviderConfigRecord>, String> {
    let safe_id = sanitize_provider_id(id)?;
    match conn.query_row(
        "SELECT id, provider_type, display_name, endpoint_url, secret_ref,
                model_catalogue, default_model, routing_policy, budget_policy,
                health_state, last_checked_at, enabled, created_at, updated_at
         FROM provider_configs
         WHERE id = ?1
         LIMIT 1",
        params![&safe_id],
        map_provider_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed to read provider_configs {safe_id}: {e}")),
    }
}

pub fn delete_provider_config_conn(conn: &Connection, id: &str) -> Result<bool, String> {
    let safe_id = sanitize_provider_id(id)?;
    let deleted = conn
        .execute("DELETE FROM provider_configs WHERE id = ?1", params![&safe_id])
        .map_err(|e| format!("Failed to delete provider_configs {safe_id}: {e}"))?;
    Ok(deleted > 0)
}

fn map_provider_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderConfigRecord> {
    Ok(ProviderConfigRecord {
        id: row.get(0)?,
        provider_type: row.get(1)?,
        display_name: row.get(2)?,
        endpoint_url: row.get(3)?,
        secret_ref: row.get(4)?,
        model_catalogue: row.get(5)?,
        default_model: row.get(6)?,
        routing_policy: row.get(7)?,
        budget_policy: row.get(8)?,
        health_state: row.get(9)?,
        last_checked_at: row.get(10)?,
        enabled: row.get::<_, i64>(11)? != 0,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}
