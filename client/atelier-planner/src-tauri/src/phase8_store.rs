use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::migrations::{current_utc_iso, sanitize_runtime_id, table_exists, unix_secs_to_iso};
use crate::phase6_store::validate_in_set;
use crate::vault::ZeroizingSecret;

pub const INTEGRATION_AUTH_KINDS: &[&str] = &[
    "oauth2_pkce",
    "oauth2_client",
    "pat_or_token",
    "mcp_oauth",
    "webhook_hmac",
    "api_key",
];

pub const INTEGRATION_STATUSES: &[&str] = &[
    "available",
    "not_configured",
    "requires_auth",
    "connected",
    "unsupported",
    "error",
];

pub const AUTOMATION_TRIGGER_TYPES: &[&str] = &[
    "manual",
    "interval",
    "cron",
    "event",
    "task_completed",
    "integration_event",
    "webhook",
];

pub const AUTOMATION_EXECUTION_TARGETS: &[&str] = &["ceo", "agent", "delegation"];

pub const AUTOMATION_RUN_STATUSES: &[&str] = &[
    "queued",
    "waiting_approval",
    "running",
    "retrying",
    "completed",
    "failed",
    "cancelled",
    "dead_letter",
];

const SENSITIVE_CONFIG_KEYS: &[&str] = &[
    "accesstoken",
    "access_token",
    "refreshtoken",
    "refresh_token",
    "clientsecret",
    "client_secret",
    "apikey",
    "api_key",
    "bottoken",
    "bot_token",
    "token",
    "secret",
    "webhooksecret",
    "webhook_secret",
    "password",
    "privatekey",
    "private_key",
];

const MAX_PKCE_PENDING_ENTRIES: usize = 256;
const DEFAULT_PKCE_TTL_SECS: i64 = 600;

pub fn utc_iso_after_seconds(offset_secs: i64) -> String {
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    unix_secs_to_iso(now_secs.saturating_add(offset_secs))
}

pub fn validate_integration_secret_ref(
    secret_ref: Option<&str>,
    expected_prefix: &str,
) -> Result<Option<String>, String> {
    let Some(raw) = secret_ref else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > 160
        || trimmed.chars().any(char::is_whitespace)
        || !trimmed.starts_with(expected_prefix)
    {
        return Err(format!(
            "secret_ref must be an opaque '{expected_prefix}<id>' vault reference, never a raw token"
        ));
    }
    Ok(Some(trimmed.to_string()))
}

fn ensure_no_plaintext_secrets_in_value(val: &Value, path: &str) -> Result<(), String> {
    match val {
        Value::Object(map) => {
            for (k, v) in map {
                let norm = k.to_ascii_lowercase();
                let next_path = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                if SENSITIVE_CONFIG_KEYS.contains(&norm.as_str()) {
                    if let Value::String(s) = v {
                        let t = s.trim();
                        if !t.is_empty() && !t.starts_with("atelier:") && !t.starts_with("env:") {
                            return Err(format!(
                                "Plaintext secret detected in config field '{next_path}'; store secrets in the OS vault instead"
                            ));
                        }
                    }
                }
                ensure_no_plaintext_secrets_in_value(v, &next_path)?;
            }
        }
        Value::Array(items) => {
            for (idx, item) in items.iter().enumerate() {
                let next_path = format!("{path}[{idx}]");
                ensure_no_plaintext_secrets_in_value(item, &next_path)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn normalize_json_object(raw: Option<&str>) -> Result<String, String> {
    let trimmed = raw.unwrap_or("").trim();
    if trimmed.is_empty() {
        return Ok("{}".to_string());
    }
    let parsed: Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON object: {e}"))?;
    if !parsed.is_object() {
        return Err("Expected a JSON object".to_string());
    }
    ensure_no_plaintext_secrets_in_value(&parsed, "")?;
    serde_json::to_string(&parsed).map_err(|e| format!("Failed serializing JSON object: {e}"))
}

pub fn normalize_json_array(raw: Option<&str>) -> Result<String, String> {
    let trimmed = raw.unwrap_or("").trim();
    if trimmed.is_empty() {
        return Ok("[]".to_string());
    }
    let parsed: Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON array: {e}"))?;
    if !parsed.is_array() {
        return Err("Expected a JSON array".to_string());
    }
    serde_json::to_string(&parsed).map_err(|e| format!("Failed serializing JSON array: {e}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationRecord {
    pub id: String,
    pub provider_key: String,
    pub display_name: String,
    pub category: String,
    pub auth_kind: String,
    pub status: String,
    pub enabled: bool,
    pub scopes_json: String,
    pub granted_scopes_json: String,
    pub secret_ref: Option<String>,
    pub refresh_secret_ref: Option<String>,
    pub account_label: Option<String>,
    pub mcp_server_id: Option<String>,
    pub config_json: String,
    pub capabilities_json: String,
    pub limitations_json: String,
    pub last_tested_at: Option<String>,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertIntegrationInput {
    pub id: String,
    pub provider_key: String,
    pub display_name: String,
    pub category: String,
    pub auth_kind: String,
    pub status: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub scopes_json: Option<String>,
    #[serde(default)]
    pub granted_scopes_json: Option<String>,
    #[serde(default)]
    pub secret_ref: Option<String>,
    #[serde(default)]
    pub refresh_secret_ref: Option<String>,
    #[serde(default)]
    pub account_label: Option<String>,
    #[serde(default)]
    pub mcp_server_id: Option<String>,
    #[serde(default)]
    pub config_json: Option<String>,
    #[serde(default)]
    pub capabilities_json: Option<String>,
    #[serde(default)]
    pub limitations_json: Option<String>,
    #[serde(default)]
    pub last_tested_at: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
}

fn map_integration_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<IntegrationRecord> {
    Ok(IntegrationRecord {
        id: row.get(0)?,
        provider_key: row.get(1)?,
        display_name: row.get(2)?,
        category: row.get(3)?,
        auth_kind: row.get(4)?,
        status: row.get(5)?,
        enabled: row.get::<_, i64>(6)? != 0,
        scopes_json: row.get(7)?,
        granted_scopes_json: row.get(8)?,
        secret_ref: row.get(9)?,
        refresh_secret_ref: row.get(10)?,
        account_label: row.get(11)?,
        mcp_server_id: row.get(12)?,
        config_json: row.get(13)?,
        capabilities_json: row.get(14)?,
        limitations_json: row.get(15)?,
        last_tested_at: row.get(16)?,
        last_error: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
    })
}

const INTEGRATION_SELECT_COLS: &str = "id, provider_key, display_name, category, auth_kind, status, enabled,
    scopes_json, granted_scopes_json, secret_ref, refresh_secret_ref, account_label, mcp_server_id,
    config_json, capabilities_json, limitations_json, last_tested_at, last_error, created_at, updated_at";

pub fn upsert_integration_conn(
    conn: &Connection,
    input: &UpsertIntegrationInput,
) -> Result<IntegrationRecord, String> {
    let id = sanitize_runtime_id("integrationId", &input.id)?;
    let provider_key = sanitize_runtime_id("providerKey", &input.provider_key)?;
    let display_name = input.display_name.trim();
    if display_name.is_empty() {
        return Err("displayName must not be empty".to_string());
    }
    let category = input.category.trim();
    if category.is_empty() {
        return Err("category must not be empty".to_string());
    }
    let auth_kind = validate_in_set("authKind", &input.auth_kind, INTEGRATION_AUTH_KINDS)?;
    let status = validate_in_set("status", &input.status, INTEGRATION_STATUSES)?;
    let scopes_json = normalize_json_array(input.scopes_json.as_deref())?;
    let granted_scopes_json = normalize_json_array(input.granted_scopes_json.as_deref())?;
    let secret_ref =
        validate_integration_secret_ref(input.secret_ref.as_deref(), "atelier:integration:")?;
    let refresh_secret_ref = validate_integration_secret_ref(
        input.refresh_secret_ref.as_deref(),
        "atelier:integration_refresh:",
    )?;
    let mcp_server_id = input
        .mcp_server_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("mcpServerId", s))
        .transpose()?;
    let config_json = normalize_json_object(input.config_json.as_deref())?;
    let capabilities_json = normalize_json_array(input.capabilities_json.as_deref())?;
    let limitations_json = normalize_json_array(input.limitations_json.as_deref())?;
    let now = current_utc_iso();

    conn.execute(
        "INSERT INTO integrations (
            id, provider_key, display_name, category, auth_kind, status, enabled,
            scopes_json, granted_scopes_json, secret_ref, refresh_secret_ref, account_label,
            mcp_server_id, config_json, capabilities_json, limitations_json,
            last_tested_at, last_error, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?19)
        ON CONFLICT(id) DO UPDATE SET
            provider_key = excluded.provider_key,
            display_name = excluded.display_name,
            category = excluded.category,
            auth_kind = excluded.auth_kind,
            status = excluded.status,
            enabled = excluded.enabled,
            scopes_json = excluded.scopes_json,
            granted_scopes_json = excluded.granted_scopes_json,
            secret_ref = excluded.secret_ref,
            refresh_secret_ref = excluded.refresh_secret_ref,
            account_label = excluded.account_label,
            mcp_server_id = excluded.mcp_server_id,
            config_json = excluded.config_json,
            capabilities_json = excluded.capabilities_json,
            limitations_json = excluded.limitations_json,
            last_tested_at = excluded.last_tested_at,
            last_error = excluded.last_error,
            updated_at = excluded.updated_at",
        params![
            id,
            provider_key,
            display_name,
            category,
            auth_kind,
            status,
            if input.enabled { 1_i64 } else { 0_i64 },
            scopes_json,
            granted_scopes_json,
            secret_ref,
            refresh_secret_ref,
            input.account_label.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            mcp_server_id,
            config_json,
            capabilities_json,
            limitations_json,
            input.last_tested_at.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            input.last_error.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            now,
        ],
    )
    .map_err(|e| format!("Failed saving integration '{id}': {e}"))?;

    get_integration_conn(conn, &id)?
        .ok_or_else(|| format!("Integration '{id}' disappeared after save"))
}

pub fn list_integrations_conn(conn: &Connection) -> Result<Vec<IntegrationRecord>, String> {
    let sql = format!("SELECT {INTEGRATION_SELECT_COLS} FROM integrations ORDER BY id ASC");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing integration list query: {e}"))?;
    let rows = stmt
        .query_map([], map_integration_row)
        .map_err(|e| format!("Failed querying integrations: {e}"))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Failed decoding integration row: {e}"))?);
    }
    Ok(out)
}

pub fn get_integration_conn(
    conn: &Connection,
    integration_id: &str,
) -> Result<Option<IntegrationRecord>, String> {
    let id = sanitize_runtime_id("integrationId", integration_id)?;
    let sql = format!("SELECT {INTEGRATION_SELECT_COLS} FROM integrations WHERE id = ?1");
    conn.query_row(&sql, params![id], map_integration_row)
        .optional()
        .map_err(|e| format!("Failed fetching integration '{id}': {e}"))
}

pub fn delete_integration_conn(conn: &Connection, integration_id: &str) -> Result<bool, String> {
    let id = sanitize_runtime_id("integrationId", integration_id)?;
    let rows = conn
        .execute("DELETE FROM integrations WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed deleting integration '{id}': {e}"))?;
    Ok(rows > 0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthPkceStateRecord {
    pub state: String,
    pub integration_id: String,
    pub code_challenge: String,
    pub redirect_uri: String,
    pub scopes_json: String,
    pub expires_at: String,
    pub consumed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOAuthPkceStateInput {
    pub state: String,
    pub integration_id: String,
    pub code_challenge: String,
    pub redirect_uri: String,
    #[serde(default)]
    pub scopes_json: Option<String>,
    #[serde(default)]
    pub ttl_seconds: Option<i64>,
}

struct PkceMemoryEntry {
    code_verifier: ZeroizingSecret,
    integration_id: String,
    expires_at: Instant,
}

#[derive(Default)]
pub struct OAuthPkceMemoryStore {
    entries: Mutex<HashMap<String, PkceMemoryEntry>>,
}

impl OAuthPkceMemoryStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(
        &self,
        state: &str,
        integration_id: &str,
        code_verifier: ZeroizingSecret,
        ttl_seconds: i64,
    ) -> Result<(), String> {
        let ttl = Duration::from_secs(ttl_seconds.clamp(60, 1800) as u64);
        let now = Instant::now();
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| "PKCE memory store lock poisoned".to_string())?;
        guard.retain(|_, v| v.expires_at > now);
        if guard.len() >= MAX_PKCE_PENDING_ENTRIES {
            // Evict earliest-expiring entry rather than dropping new auth starts.
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, v)| v.expires_at)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(
            state.to_string(),
            PkceMemoryEntry {
                code_verifier,
                integration_id: integration_id.to_string(),
                expires_at: now + ttl,
            },
        );
        Ok(())
    }

    pub fn take(
        &self,
        state: &str,
        expected_integration_id: &str,
    ) -> Result<ZeroizingSecret, String> {
        let now = Instant::now();
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| "PKCE memory store lock poisoned".to_string())?;
        guard.retain(|_, v| v.expires_at > now);
        match guard.get(state) {
            None => return Err("OAuth PKCE verifier missing or expired for state".to_string()),
            Some(entry) if entry.integration_id != expected_integration_id => {
                return Err("OAuth PKCE state does not match integration".to_string());
            }
            Some(_) => {}
        }
        let entry = guard
            .remove(state)
            .ok_or_else(|| "OAuth PKCE verifier missing or expired for state".to_string())?;
        Ok(entry.code_verifier)
    }
}

pub fn create_oauth_pkce_state_conn(
    conn: &Connection,
    input: &CreateOAuthPkceStateInput,
) -> Result<OAuthPkceStateRecord, String> {
    let state = sanitize_runtime_id("oauthState", &input.state)?;
    let integration_id = sanitize_runtime_id("integrationId", &input.integration_id)?;
    let challenge = input.code_challenge.trim();
    if challenge.len() < 32 || challenge.chars().any(char::is_whitespace) {
        return Err("Invalid PKCE code_challenge".to_string());
    }
    let redirect_uri = input.redirect_uri.trim();
    if !(redirect_uri.starts_with("http://127.0.0.1")
        || redirect_uri.starts_with("http://localhost")
        || redirect_uri.starts_with("atelieros://"))
    {
        return Err(
            "OAuth redirect_uri must use loopback http://127.0.0.1, http://localhost, or atelieros://"
                .to_string(),
        );
    }
    let scopes_json = normalize_json_array(input.scopes_json.as_deref())?;
    let ttl = input.ttl_seconds.unwrap_or(DEFAULT_PKCE_TTL_SECS).clamp(60, 1800);
    let now = current_utc_iso();
    let expires_at = utc_iso_after_seconds(ttl);

    conn.execute(
        "DELETE FROM oauth_pkce_states WHERE expires_at <= ?1 OR consumed_at IS NOT NULL",
        params![now],
    )
    .map_err(|e| format!("Failed pruning stale PKCE states: {e}"))?;

    conn.execute(
        "INSERT INTO oauth_pkce_states (
            state, integration_id, code_challenge, redirect_uri, scopes_json, expires_at, consumed_at, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7)",
        params![
            state,
            integration_id,
            challenge,
            redirect_uri,
            scopes_json,
            expires_at,
            now
        ],
    )
    .map_err(|e| format!("Failed storing OAuth PKCE state: {e}"))?;

    Ok(OAuthPkceStateRecord {
        state,
        integration_id,
        code_challenge: challenge.to_string(),
        redirect_uri: redirect_uri.to_string(),
        scopes_json,
        expires_at,
        consumed_at: None,
        created_at: now,
    })
}

pub fn consume_oauth_pkce_state_conn(
    conn: &Connection,
    state: &str,
    expected_integration_id: &str,
) -> Result<OAuthPkceStateRecord, String> {
    let clean_state = sanitize_runtime_id("oauthState", state)?;
    let clean_int = sanitize_runtime_id("integrationId", expected_integration_id)?;
    let now = current_utc_iso();

    let updated = conn
        .execute(
            "UPDATE oauth_pkce_states
             SET consumed_at = ?1
             WHERE state = ?2
               AND integration_id = ?3
               AND consumed_at IS NULL
               AND expires_at > ?1",
            params![now, clean_state, clean_int],
        )
        .map_err(|e| format!("Failed consuming OAuth PKCE state: {e}"))?;

    if updated != 1 {
        return Err("OAuth state is invalid, expired, mismatched, or already consumed".to_string());
    }

    conn.query_row(
        "SELECT state, integration_id, code_challenge, redirect_uri, scopes_json, expires_at, consumed_at, created_at
         FROM oauth_pkce_states WHERE state = ?1",
        params![clean_state],
        |row| {
            Ok(OAuthPkceStateRecord {
                state: row.get(0)?,
                integration_id: row.get(1)?,
                code_challenge: row.get(2)?,
                redirect_uri: row.get(3)?,
                scopes_json: row.get(4)?,
                expires_at: row.get(5)?,
                consumed_at: row.get(6)?,
                created_at: row.get(7)?,
            })
        },
    )
    .map_err(|e| format!("Failed reading consumed PKCE state: {e}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub workspace_root: String,
    pub trigger_type: String,
    pub trigger_config_json: String,
    pub execution_target: String,
    pub target_agent_id: Option<String>,
    pub prompt_template: String,
    pub requires_approval: bool,
    pub max_retries: i64,
    pub retry_backoff_s: i64,
    pub cooldown_s: i64,
    pub last_run_at: Option<String>,
    pub next_run_at: Option<String>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertAutomationInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub workspace_root: String,
    pub trigger_type: String,
    #[serde(default)]
    pub trigger_config_json: Option<String>,
    #[serde(default = "default_exec_target")]
    pub execution_target: String,
    #[serde(default)]
    pub target_agent_id: Option<String>,
    pub prompt_template: String,
    #[serde(default)]
    pub requires_approval: bool,
    #[serde(default = "default_retries")]
    pub max_retries: i64,
    #[serde(default = "default_backoff")]
    pub retry_backoff_s: i64,
    #[serde(default)]
    pub cooldown_s: i64,
    #[serde(default)]
    pub last_run_at: Option<String>,
    #[serde(default)]
    pub next_run_at: Option<String>,
    #[serde(default)]
    pub last_status: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_exec_target() -> String {
    "ceo".to_string()
}

fn default_retries() -> i64 {
    1
}

fn default_backoff() -> i64 {
    30
}

const AUTOMATION_SELECT_COLS: &str = "id, name, description, enabled, workspace_root, trigger_type,
    trigger_config_json, execution_target, target_agent_id, prompt_template, requires_approval,
    max_retries, retry_backoff_s, cooldown_s, last_run_at, next_run_at, last_status, last_error,
    created_at, updated_at";

fn map_automation_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AutomationRecord> {
    Ok(AutomationRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        enabled: row.get::<_, i64>(3)? != 0,
        workspace_root: row.get(4)?,
        trigger_type: row.get(5)?,
        trigger_config_json: row.get(6)?,
        execution_target: row.get(7)?,
        target_agent_id: row.get(8)?,
        prompt_template: row.get(9)?,
        requires_approval: row.get::<_, i64>(10)? != 0,
        max_retries: row.get(11)?,
        retry_backoff_s: row.get(12)?,
        cooldown_s: row.get(13)?,
        last_run_at: row.get(14)?,
        next_run_at: row.get(15)?,
        last_status: row.get(16)?,
        last_error: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
    })
}

pub fn upsert_automation_conn(
    conn: &Connection,
    input: &UpsertAutomationInput,
) -> Result<AutomationRecord, String> {
    let id = sanitize_runtime_id("automationId", &input.id)?;
    let name = input.name.trim();
    if name.is_empty() {
        return Err("Automation name must not be empty".to_string());
    }
    let ws = input.workspace_root.trim();
    if ws.is_empty() {
        return Err("workspaceRoot must not be empty".to_string());
    }
    let prompt_template = input.prompt_template.trim();
    if prompt_template.is_empty() {
        return Err("promptTemplate must not be empty".to_string());
    }
    let trigger_type =
        validate_in_set("triggerType", &input.trigger_type, AUTOMATION_TRIGGER_TYPES)?;
    let execution_target = validate_in_set(
        "executionTarget",
        &input.execution_target,
        AUTOMATION_EXECUTION_TARGETS,
    )?;
    let trigger_config_json = normalize_json_object(input.trigger_config_json.as_deref())?;
    let target_agent_id = input
        .target_agent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("targetAgentId", s))
        .transpose()?;
    let now = current_utc_iso();

    conn.execute(
        "INSERT INTO automations (
            id, name, description, enabled, workspace_root, trigger_type, trigger_config_json,
            execution_target, target_agent_id, prompt_template, requires_approval,
            max_retries, retry_backoff_s, cooldown_s, last_run_at, next_run_at,
            last_status, last_error, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?19)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            enabled = excluded.enabled,
            workspace_root = excluded.workspace_root,
            trigger_type = excluded.trigger_type,
            trigger_config_json = excluded.trigger_config_json,
            execution_target = excluded.execution_target,
            target_agent_id = excluded.target_agent_id,
            prompt_template = excluded.prompt_template,
            requires_approval = excluded.requires_approval,
            max_retries = excluded.max_retries,
            retry_backoff_s = excluded.retry_backoff_s,
            cooldown_s = excluded.cooldown_s,
            last_run_at = COALESCE(excluded.last_run_at, automations.last_run_at),
            next_run_at = excluded.next_run_at,
            last_status = COALESCE(excluded.last_status, automations.last_status),
            last_error = excluded.last_error,
            updated_at = excluded.updated_at",
        params![
            id,
            name,
            input.description.trim(),
            if input.enabled { 1_i64 } else { 0_i64 },
            ws,
            trigger_type,
            trigger_config_json,
            execution_target,
            target_agent_id,
            prompt_template,
            if input.requires_approval { 1_i64 } else { 0_i64 },
            input.max_retries.clamp(0, 10),
            input.retry_backoff_s.clamp(1, 86_400),
            input.cooldown_s.clamp(0, 86_400),
            input.last_run_at.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            input.next_run_at.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            input.last_status.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            input.last_error.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            now,
        ],
    )
    .map_err(|e| format!("Failed saving automation '{id}': {e}"))?;

    get_automation_conn(conn, &id)?
        .ok_or_else(|| format!("Automation '{id}' disappeared after save"))
}

pub fn list_automations_conn(conn: &Connection) -> Result<Vec<AutomationRecord>, String> {
    let sql = format!("SELECT {AUTOMATION_SELECT_COLS} FROM automations ORDER BY created_at DESC, id ASC");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing automations list query: {e}"))?;
    let rows = stmt
        .query_map([], map_automation_row)
        .map_err(|e| format!("Failed querying automations: {e}"))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Failed decoding automation row: {e}"))?);
    }
    Ok(out)
}

pub fn get_automation_conn(
    conn: &Connection,
    automation_id: &str,
) -> Result<Option<AutomationRecord>, String> {
    let id = sanitize_runtime_id("automationId", automation_id)?;
    let sql = format!("SELECT {AUTOMATION_SELECT_COLS} FROM automations WHERE id = ?1");
    conn.query_row(&sql, params![id], map_automation_row)
        .optional()
        .map_err(|e| format!("Failed fetching automation '{id}': {e}"))
}

pub fn delete_automation_conn(conn: &Connection, automation_id: &str) -> Result<bool, String> {
    let id = sanitize_runtime_id("automationId", automation_id)?;
    let rows = conn
        .execute("DELETE FROM automations WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed deleting automation '{id}': {e}"))?;
    Ok(rows > 0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRunRecord {
    pub id: String,
    pub automation_id: String,
    pub idempotency_key: String,
    pub trigger_source: String,
    pub trigger_payload_json: String,
    pub task_id: Option<String>,
    pub activation_id: Option<String>,
    pub status: String,
    pub attempt: i64,
    pub approval_id: Option<String>,
    pub error_detail: Option<String>,
    pub result_summary: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAutomationRunInput {
    pub id: String,
    pub automation_id: String,
    pub idempotency_key: String,
    pub trigger_source: String,
    #[serde(default)]
    pub trigger_payload_json: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub activation_id: Option<String>,
    #[serde(default = "default_run_status")]
    pub status: String,
    #[serde(default = "default_attempt")]
    pub attempt: i64,
    #[serde(default)]
    pub approval_id: Option<String>,
    #[serde(default)]
    pub next_run_at: Option<String>,
}

fn default_run_status() -> String {
    "queued".to_string()
}

fn default_attempt() -> i64 {
    1
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAutomationRunInput {
    pub id: String,
    pub status: String,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub activation_id: Option<String>,
    #[serde(default)]
    pub attempt: Option<i64>,
    #[serde(default)]
    pub approval_id: Option<String>,
    #[serde(default)]
    pub error_detail: Option<String>,
    #[serde(default)]
    pub result_summary: Option<String>,
    #[serde(default)]
    pub next_run_at: Option<String>,
}

const AUTOMATION_RUN_SELECT_COLS: &str = "id, automation_id, idempotency_key, trigger_source,
    trigger_payload_json, task_id, activation_id, status, attempt, approval_id, error_detail,
    result_summary, started_at, finished_at, updated_at";

fn map_automation_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AutomationRunRecord> {
    Ok(AutomationRunRecord {
        id: row.get(0)?,
        automation_id: row.get(1)?,
        idempotency_key: row.get(2)?,
        trigger_source: row.get(3)?,
        trigger_payload_json: row.get(4)?,
        task_id: row.get(5)?,
        activation_id: row.get(6)?,
        status: row.get(7)?,
        attempt: row.get(8)?,
        approval_id: row.get(9)?,
        error_detail: row.get(10)?,
        result_summary: row.get(11)?,
        started_at: row.get(12)?,
        finished_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

pub fn create_automation_run_conn(
    conn: &Connection,
    input: &CreateAutomationRunInput,
) -> Result<(AutomationRunRecord, bool), String> {
    let id = sanitize_runtime_id("runId", &input.id)?;
    let automation_id = sanitize_runtime_id("automationId", &input.automation_id)?;
    let idempotency_key = input.idempotency_key.trim();
    if idempotency_key.is_empty() || idempotency_key.len() > 160 {
        return Err("idempotencyKey must be 1..=160 characters".to_string());
    }
    let status = validate_in_set("status", &input.status, AUTOMATION_RUN_STATUSES)?;
    let trigger_payload_json = normalize_json_object(input.trigger_payload_json.as_deref())?;
    let trigger_source = input.trigger_source.trim();
    if trigger_source.is_empty() {
        return Err("triggerSource must not be empty".to_string());
    }
    let task_id = input
        .task_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("taskId", s))
        .transpose()?;
    let activation_id = input
        .activation_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("activationId", s))
        .transpose()?;

    // Deduplicate concurrent or replayed triggers by idempotency_key before insert.
    let existing_sql = format!(
        "SELECT {AUTOMATION_RUN_SELECT_COLS} FROM automation_runs WHERE idempotency_key = ?1"
    );
    if let Some(existing) = conn
        .query_row(&existing_sql, params![idempotency_key], map_automation_run_row)
        .optional()
        .map_err(|e| format!("Failed checking automation run idempotency: {e}"))?
    {
        return Ok((existing, false));
    }

    let now = current_utc_iso();
    conn.execute(
        "INSERT INTO automation_runs (
            id, automation_id, idempotency_key, trigger_source, trigger_payload_json,
            task_id, activation_id, status, attempt, approval_id, error_detail,
            result_summary, started_at, finished_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, NULL, ?11, NULL, ?11)",
        params![
            id,
            automation_id,
            idempotency_key,
            trigger_source,
            trigger_payload_json,
            task_id,
            activation_id,
            status,
            input.attempt.max(1),
            input.approval_id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            now,
        ],
    )
    .map_err(|e| format!("Failed creating automation run '{id}': {e}"))?;

    if let Some(next_run) = input.next_run_at.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let _ = conn.execute(
            "UPDATE automations SET last_run_at = ?1, next_run_at = ?2, last_status = ?3, updated_at = ?1 WHERE id = ?4",
            params![now, next_run, status, automation_id],
        );
    } else {
        let _ = conn.execute(
            "UPDATE automations SET last_run_at = ?1, last_status = ?2, updated_at = ?1 WHERE id = ?3",
            params![now, status, automation_id],
        );
    }

    let rec = get_automation_run_conn(conn, &id)?
        .ok_or_else(|| format!("Automation run '{id}' disappeared after insert"))?;
    Ok((rec, true))
}

pub fn update_automation_run_conn(
    conn: &Connection,
    input: &UpdateAutomationRunInput,
) -> Result<AutomationRunRecord, String> {
    let id = sanitize_runtime_id("runId", &input.id)?;
    let status = validate_in_set("status", &input.status, AUTOMATION_RUN_STATUSES)?;
    let now = current_utc_iso();
    let is_terminal = matches!(
        status.as_str(),
        "completed" | "failed" | "cancelled" | "dead_letter"
    );
    let finished_at = if is_terminal { Some(now.clone()) } else { None };
    let task_id = input
        .task_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("taskId", s))
        .transpose()?;
    let activation_id = input
        .activation_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_runtime_id("activationId", s))
        .transpose()?;

    let updated = conn
        .execute(
            "UPDATE automation_runs SET
                status = ?1,
                task_id = COALESCE(?2, task_id),
                activation_id = COALESCE(?3, activation_id),
                attempt = COALESCE(?4, attempt),
                approval_id = COALESCE(?5, approval_id),
                error_detail = ?6,
                result_summary = ?7,
                finished_at = COALESCE(finished_at, ?8),
                updated_at = ?9
             WHERE id = ?10",
            params![
                status,
                task_id,
                activation_id,
                input.attempt.map(|a| a.max(1)),
                input.approval_id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                input.error_detail.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                input.result_summary.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                finished_at,
                now,
                id,
            ],
        )
        .map_err(|e| format!("Failed updating automation run '{id}': {e}"))?;

    if updated == 0 {
        return Err(format!("Automation run '{id}' not found"));
    }

    let rec = get_automation_run_conn(conn, &id)?
        .ok_or_else(|| format!("Automation run '{id}' disappeared after update"))?;

    let _ = conn.execute(
        "UPDATE automations SET
            last_status = ?1,
            last_error = ?2,
            next_run_at = COALESCE(?3, next_run_at),
            updated_at = ?4
         WHERE id = ?5",
        params![
            rec.status,
            rec.error_detail,
            input.next_run_at.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            now,
            rec.automation_id
        ],
    );

    Ok(rec)
}

pub fn get_automation_run_conn(
    conn: &Connection,
    run_id: &str,
) -> Result<Option<AutomationRunRecord>, String> {
    let id = sanitize_runtime_id("runId", run_id)?;
    let sql = format!("SELECT {AUTOMATION_RUN_SELECT_COLS} FROM automation_runs WHERE id = ?1");
    conn.query_row(&sql, params![id], map_automation_run_row)
        .optional()
        .map_err(|e| format!("Failed fetching automation run '{id}': {e}"))
}

pub fn list_automation_runs_conn(
    conn: &Connection,
    automation_id: Option<&str>,
    limit: usize,
) -> Result<Vec<AutomationRunRecord>, String> {
    let cap = limit.clamp(1, 200) as i64;
    let mut out = Vec::new();
    if let Some(raw_auto_id) = automation_id.map(str::trim).filter(|s| !s.is_empty()) {
        let auto_id = sanitize_runtime_id("automationId", raw_auto_id)?;
        let sql = format!(
            "SELECT {AUTOMATION_RUN_SELECT_COLS} FROM automation_runs
             WHERE automation_id = ?1 ORDER BY started_at DESC LIMIT ?2"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing automation runs query: {e}"))?;
        let rows = stmt
            .query_map(params![auto_id, cap], map_automation_run_row)
            .map_err(|e| format!("Failed querying automation runs: {e}"))?;
        for r in rows {
            out.push(r.map_err(|e| format!("Failed decoding automation run: {e}"))?);
        }
    } else {
        let sql = format!(
            "SELECT {AUTOMATION_RUN_SELECT_COLS} FROM automation_runs ORDER BY started_at DESC LIMIT ?1"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing automation runs query: {e}"))?;
        let rows = stmt
            .query_map(params![cap], map_automation_run_row)
            .map_err(|e| format!("Failed querying automation runs: {e}"))?;
        for r in rows {
            out.push(r.map_err(|e| format!("Failed decoding automation run: {e}"))?);
        }
    }
    Ok(out)
}

pub fn record_webhook_nonce_conn(
    conn: &Connection,
    automation_id: &str,
    nonce: &str,
    ttl_seconds: i64,
) -> Result<(), String> {
    let clean_auto = sanitize_runtime_id("automationId", automation_id)?;
    let clean_nonce = nonce.trim();
    if clean_nonce.is_empty() || clean_nonce.len() > 160 || clean_nonce.chars().any(char::is_whitespace)
    {
        return Err("Invalid webhook nonce".to_string());
    }
    let prune_cutoff = utc_iso_after_seconds(-ttl_seconds.clamp(60, 86_400));
    let now = current_utc_iso();

    conn.execute(
        "DELETE FROM webhook_nonces WHERE automation_id = ?1 AND received_at < ?2",
        params![clean_auto, prune_cutoff],
    )
    .map_err(|e| format!("Failed pruning expired webhook nonces: {e}"))?;

    let inserted = conn
        .execute(
            "INSERT OR IGNORE INTO webhook_nonces (automation_id, nonce, received_at)
             VALUES (?1, ?2, ?3)",
            params![clean_auto, clean_nonce, now],
        )
        .map_err(|e| format!("Failed recording webhook nonce: {e}"))?;

    if inserted == 0 {
        return Err("Webhook nonce already used (replay rejected)".to_string());
    }
    Ok(())
}

pub fn reconcile_phase8_on_startup_conn(
    conn: &Connection,
    now_iso: &str,
) -> Result<usize, String> {
    let mut reconciled = 0usize;

    if table_exists(conn, "mcp_servers").unwrap_or(false) {
        let cleared = conn
            .execute(
                "UPDATE mcp_servers SET active_pid = NULL,
                 connection_state = CASE WHEN transport = 'stdio_supervised' AND connection_state = 'connected' THEN 'disconnected' ELSE connection_state END,
                 updated_at = ?1
                 WHERE active_pid IS NOT NULL OR (transport = 'stdio_supervised' AND connection_state = 'connected')",
                params![now_iso],
            )
            .map_err(|e| format!("Failed reconciling stale MCP stdio servers: {e}"))?;
        reconciled += cleared;
    }

    if table_exists(conn, "automation_runs").unwrap_or(false) {
        let interrupted = conn
            .execute(
                "UPDATE automation_runs
                 SET status = 'failed',
                     error_detail = 'Interrupted by application restart before completion',
                     finished_at = COALESCE(finished_at, ?1),
                     updated_at = ?1
                 WHERE status IN ('running', 'queued')",
                params![now_iso],
            )
            .map_err(|e| format!("Failed reconciling stale automation runs: {e}"))?;
        reconciled += interrupted;
    }

    Ok(reconciled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations::{apply_migrations_up_to, apply_pending_migrations, LATEST_SCHEMA_VERSION};
    use rusqlite::Connection;
    use std::fs;
    use std::path::PathBuf;

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "atelier_p8_{label}_{}_{nanos}",
            std::process::id()
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn init_v8_conn(label: &str) -> (PathBuf, Connection) {
        let dir = make_temp_dir(label);
        let db_path = dir.join("test.db");
        let mut conn = Connection::open(&db_path).expect("open sqlite");
        conn.execute_batch(crate::SCHEMA_SQL).expect("base schema");
        let report = apply_pending_migrations(&db_path, &mut conn, "2026-12-16T12:00:00Z")
            .expect("apply all migrations");
        assert_eq!(report.current_version, LATEST_SCHEMA_VERSION);
        (dir, conn)
    }

    #[test]
    fn phase8_migration_v7_to_v8_preserves_starter_workspace() {
        let dir = make_temp_dir("mig");
        let db_path = dir.join("mig.db");
        {
            let mut conn = Connection::open(&db_path).expect("open sqlite");
            conn.execute_batch(crate::SCHEMA_SQL).expect("base schema");
            let r7 = apply_migrations_up_to(&db_path, &mut conn, 7, "2026-12-15T00:00:00Z")
                .expect("migrate up to v7");
            assert_eq!(r7.current_version, 7);

            conn.execute(
                "INSERT INTO workspaces (
                    workspace_id, preset, starter_preset_id, starter_preset_version,
                    workspace_schema_version, item_count, payload_json, checksum, initialized_at, updated_at
                 ) VALUES ('default', 'starter', 'starter-v1', '1.0.0', 1, 293, '{\"items\":293}', 'chk', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .expect("seed starter workspace");

            let r8 = apply_migrations_up_to(&db_path, &mut conn, 8, "2026-12-16T00:00:00Z")
                .expect("migrate v7 to v8");
            assert_eq!(r8.current_version, 8);
            assert_eq!(r8.applied_versions, vec![8]);

            let item_count: i64 = conn
                .query_row(
                    "SELECT item_count FROM workspaces WHERE workspace_id = 'default'",
                    [],
                    |row| row.get(0),
                )
                .expect("query workspace");
            assert_eq!(item_count, 293);

            for tbl in [
                "integrations",
                "oauth_pkce_states",
                "automations",
                "automation_runs",
                "webhook_nonces",
            ] {
                assert!(table_exists(&conn, tbl).unwrap(), "missing table {tbl}");
            }
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn integration_secret_ref_and_config_rejects_plaintext_secrets() {
        let (dir, conn) = init_v8_conn("int_sec");

        let bad_ref = upsert_integration_conn(
            &conn,
            &UpsertIntegrationInput {
                id: "github".to_string(),
                provider_key: "github".to_string(),
                display_name: "GitHub".to_string(),
                category: "code".to_string(),
                auth_kind: "oauth2_pkce".to_string(),
                status: "requires_auth".to_string(),
                enabled: false,
                scopes_json: Some("[\"read:user\"]".to_string()),
                granted_scopes_json: None,
                secret_ref: Some("ghp_plain_token_leak".to_string()),
                refresh_secret_ref: None,
                account_label: None,
                mcp_server_id: None,
                config_json: None,
                capabilities_json: None,
                limitations_json: None,
                last_tested_at: None,
                last_error: None,
            },
        );
        assert!(bad_ref.is_err());

        let bad_cfg = upsert_integration_conn(
            &conn,
            &UpsertIntegrationInput {
                id: "github".to_string(),
                provider_key: "github".to_string(),
                display_name: "GitHub".to_string(),
                category: "code".to_string(),
                auth_kind: "oauth2_pkce".to_string(),
                status: "requires_auth".to_string(),
                enabled: false,
                scopes_json: None,
                granted_scopes_json: None,
                secret_ref: Some("atelier:integration:github".to_string()),
                refresh_secret_ref: None,
                account_label: None,
                mcp_server_id: None,
                config_json: Some("{\"accessToken\":\"raw_secret_value\"}".to_string()),
                capabilities_json: None,
                limitations_json: None,
                last_tested_at: None,
                last_error: None,
            },
        );
        assert!(bad_cfg.is_err());

        let ok = upsert_integration_conn(
            &conn,
            &UpsertIntegrationInput {
                id: "github".to_string(),
                provider_key: "github".to_string(),
                display_name: "GitHub".to_string(),
                category: "code".to_string(),
                auth_kind: "oauth2_pkce".to_string(),
                status: "connected".to_string(),
                enabled: true,
                scopes_json: Some("[\"read:user\"]".to_string()),
                granted_scopes_json: Some("[\"read:user\"]".to_string()),
                secret_ref: Some("atelier:integration:github".to_string()),
                refresh_secret_ref: Some("atelier:integration_refresh:github".to_string()),
                account_label: Some("octocat".to_string()),
                mcp_server_id: Some("github-mcp".to_string()),
                config_json: Some("{\"clientId\":\"ov123\",\"baseUrl\":\"https://api.github.com\"}".to_string()),
                capabilities_json: None,
                limitations_json: None,
                last_tested_at: Some("2026-12-16T12:00:00Z".to_string()),
                last_error: None,
            },
        )
        .expect("valid vault-backed integration");
        assert!(ok.enabled);
        assert_eq!(ok.secret_ref.as_deref(), Some("atelier:integration:github"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn oauth_pkce_state_and_memory_store_single_use() {
        let (dir, conn) = init_v8_conn("pkce");
        let _ = upsert_integration_conn(
            &conn,
            &UpsertIntegrationInput {
                id: "gmail".to_string(),
                provider_key: "gmail".to_string(),
                display_name: "Gmail".to_string(),
                category: "email".to_string(),
                auth_kind: "oauth2_pkce".to_string(),
                status: "requires_auth".to_string(),
                enabled: false,
                scopes_json: None,
                granted_scopes_json: None,
                secret_ref: None,
                refresh_secret_ref: None,
                account_label: None,
                mcp_server_id: None,
                config_json: None,
                capabilities_json: None,
                limitations_json: None,
                last_tested_at: None,
                last_error: None,
            },
        )
        .expect("seed integration");

        let store = OAuthPkceMemoryStore::new();
        store
            .insert(
                "st_abc_12345678",
                "gmail",
                ZeroizingSecret::new("verifier_secret_value".to_string()),
                300,
            )
            .expect("insert verifier");

        let rec = create_oauth_pkce_state_conn(
            &conn,
            &CreateOAuthPkceStateInput {
                state: "st_abc_12345678".to_string(),
                integration_id: "gmail".to_string(),
                code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM".to_string(),
                redirect_uri: "http://127.0.0.1:41010/oauth/callback".to_string(),
                scopes_json: Some("[\"https://www.googleapis.com/auth/gmail.readonly\"]".to_string()),
                ttl_seconds: Some(300),
            },
        )
        .expect("persist pkce state");
        assert!(rec.consumed_at.is_none());

        assert!(store.take("st_abc_12345678", "github").is_err());
        let consumed = consume_oauth_pkce_state_conn(&conn, "st_abc_12345678", "gmail")
            .expect("consume valid state");
        assert!(consumed.consumed_at.is_some());
        assert!(consume_oauth_pkce_state_conn(&conn, "st_abc_12345678", "gmail").is_err());

        let verifier = store
            .take("st_abc_12345678", "gmail")
            .expect("take verifier once");
        assert_eq!(verifier.as_str(), "verifier_secret_value");
        assert!(store.take("st_abc_12345678", "gmail").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn automation_run_idempotency_and_webhook_nonce_replay() {
        let (dir, conn) = init_v8_conn("auto_run");
        let auto = upsert_automation_conn(
            &conn,
            &UpsertAutomationInput {
                id: "auto_digest".to_string(),
                name: "Morning Digest".to_string(),
                description: "Summarize inbox".to_string(),
                enabled: true,
                workspace_root: "C:/workspace".to_string(),
                trigger_type: "webhook".to_string(),
                trigger_config_json: Some("{\"event\":\"pull_request\"}".to_string()),
                execution_target: "ceo".to_string(),
                target_agent_id: None,
                prompt_template: "Review event".to_string(),
                requires_approval: false,
                max_retries: 2,
                retry_backoff_s: 15,
                cooldown_s: 0,
                last_run_at: None,
                next_run_at: None,
                last_status: None,
                last_error: None,
            },
        )
        .expect("create automation");
        assert_eq!(auto.id, "auto_digest");

        record_webhook_nonce_conn(&conn, "auto_digest", "nonce_001", 300).expect("first nonce ok");
        assert!(record_webhook_nonce_conn(&conn, "auto_digest", "nonce_001", 300).is_err());

        let (run1, created1) = create_automation_run_conn(
            &conn,
            &CreateAutomationRunInput {
                id: "run_1".to_string(),
                automation_id: "auto_digest".to_string(),
                idempotency_key: "auto_digest:nonce_001".to_string(),
                trigger_source: "webhook".to_string(),
                trigger_payload_json: Some("{\"pr\":42}".to_string()),
                task_id: None,
                activation_id: None,
                status: "running".to_string(),
                attempt: 1,
                approval_id: None,
                next_run_at: None,
            },
        )
        .expect("first run");
        assert!(created1);
        assert_eq!(run1.id, "run_1");

        let (run2, created2) = create_automation_run_conn(
            &conn,
            &CreateAutomationRunInput {
                id: "run_dup".to_string(),
                automation_id: "auto_digest".to_string(),
                idempotency_key: "auto_digest:nonce_001".to_string(),
                trigger_source: "webhook".to_string(),
                trigger_payload_json: None,
                task_id: None,
                activation_id: None,
                status: "running".to_string(),
                attempt: 1,
                approval_id: None,
                next_run_at: None,
            },
        )
        .expect("deduped run");
        assert!(!created2);
        assert_eq!(run2.id, "run_1");

        let reconciled = reconcile_phase8_on_startup_conn(&conn, "2026-12-16T13:00:00Z")
            .expect("reconcile stale runs");
        assert_eq!(reconciled, 1);
        let after = get_automation_run_conn(&conn, "run_1")
            .expect("fetch run")
            .expect("run present");
        assert_eq!(after.status, "failed");

        let _ = fs::remove_dir_all(&dir);
    }
}
