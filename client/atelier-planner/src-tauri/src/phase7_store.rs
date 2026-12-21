use std::collections::HashSet;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::migrations::{
    current_utc_iso, redact_and_cap_event_payload, sanitize_runtime_id, table_exists,
};
use crate::runtime_supervisor::workspace::canonicalize_workspace_root;

pub const DEFAULT_CEO_AGENT_ID: &str = "agent-ceo-root";
pub const MAX_MESSAGE_HOPS: i64 = 6;
pub const DEFAULT_MAX_SPAWN_DEPTH: i64 = 1;
pub const MAX_CONFIGURED_SPAWN_DEPTH: i64 = 2;

pub const ALLOWED_ACTIVATION_STATUSES: &[&str] = &[
    "created",
    "queued",
    "starting",
    "running",
    "waiting_for_input",
    "waiting_for_approval",
    "blocked",
    "completing",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
    "timed_out",
];

pub const ALLOWED_MESSAGE_TYPES: &[&str] = &[
    "task_handoff",
    "clarification_request",
    "progress_update",
    "completion_delivery",
    "failure_report",
    "escalation",
    "direct_message",
    "reply",
];

pub const ALLOWED_LEASE_MODES: &[&str] = &[
    "read_only_shared",
    "worktree_isolated",
    "exclusive_write",
    "scoped_write",
];

pub fn is_valid_activation_transition(from: &str, to: &str) -> bool {
    if from == to && ALLOWED_ACTIVATION_STATUSES.contains(&from) {
        return true;
    }
    match from {
        "created" => matches!(to, "queued" | "starting" | "cancelled" | "failed"),
        "queued" => matches!(to, "starting" | "blocked" | "cancelled" | "failed" | "timed_out"),
        "starting" => matches!(
            to,
            "running" | "blocked" | "failed" | "cancelled" | "interrupted" | "timed_out"
        ),
        "running" => matches!(
            to,
            "waiting_for_input"
                | "waiting_for_approval"
                | "blocked"
                | "completing"
                | "completed"
                | "failed"
                | "cancelled"
                | "interrupted"
                | "timed_out"
        ),
        "waiting_for_input" | "waiting_for_approval" | "blocked" => matches!(
            to,
            "running"
                | "completing"
                | "completed"
                | "failed"
                | "cancelled"
                | "interrupted"
                | "timed_out"
        ),
        "completing" => matches!(
            to,
            "completed" | "failed" | "cancelled" | "interrupted" | "timed_out"
        ),
        _ => false,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentHierarchyRecord {
    pub agent_id: String,
    pub display_name: String,
    pub role: String,
    pub runtime_adapter: String,
    pub provider_id: Option<String>,
    pub model_preference: Option<String>,
    pub workspace_root: String,
    pub state: String,
    pub desk_item_id: Option<String>,
    pub parent_agent_id: Option<String>,
    pub is_root: bool,
    pub root_agent_id: Option<String>,
    pub depth: i64,
    pub role_profile_id: Option<String>,
    pub delegation_policy_json: String,
    pub usage_budget_json: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnsureRootCeoInput {
    #[serde(default)]
    pub preferred_id: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub runtime_adapter: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model_preference: Option<String>,
    pub workspace_root: String,
    #[serde(default)]
    pub desk_item_id: Option<String>,
    #[serde(default)]
    pub delegation_policy_json: Option<String>,
    #[serde(default)]
    pub usage_budget_json: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetAgentHierarchyInput {
    pub agent_id: String,
    #[serde(default)]
    pub is_root: Option<bool>,
    #[serde(default)]
    pub parent_agent_id: Option<String>,
    #[serde(default)]
    pub root_agent_id: Option<String>,
    #[serde(default)]
    pub depth: Option<i64>,
    #[serde(default)]
    pub role_profile_id: Option<String>,
    #[serde(default)]
    pub delegation_policy_json: Option<String>,
    #[serde(default)]
    pub usage_budget_json: Option<String>,
}

fn default_delegation_policy_json() -> String {
    serde_json::json!({
        "enabled": true,
        "maxSpawnDepth": DEFAULT_MAX_SPAWN_DEPTH,
        "maxConcurrentChildren": 2,
        "allowSiblingMessages": true
    })
    .to_string()
}

fn map_agent_hierarchy_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentHierarchyRecord> {
    Ok(AgentHierarchyRecord {
        agent_id: row.get(0)?,
        display_name: row.get(1)?,
        role: row.get(2)?,
        runtime_adapter: row.get(3)?,
        provider_id: row.get(4)?,
        model_preference: row.get(5)?,
        workspace_root: row.get(6)?,
        state: row.get(7)?,
        desk_item_id: row.get(8)?,
        parent_agent_id: row.get(9)?,
        is_root: row.get::<_, i64>(10)? != 0,
        root_agent_id: row.get(11)?,
        depth: row.get(12)?,
        role_profile_id: row.get(13)?,
        delegation_policy_json: row.get(14)?,
        usage_budget_json: row.get(15)?,
    })
}

pub fn get_agent_hierarchy_conn(
    conn: &Connection,
    agent_id: &str,
) -> Result<Option<AgentHierarchyRecord>, String> {
    let clean_id = sanitize_runtime_id("agentId", agent_id)?;
    match conn.query_row(
        "SELECT id, display_name, role, runtime_adapter, provider_id, model_preference,
                workspace_root, state, desk_item_id, parent_agent_id,
                is_root, root_agent_id, depth, role_profile_id,
                delegation_policy_json, usage_budget_json
         FROM agents
         WHERE id = ?1
         LIMIT 1",
        params![&clean_id],
        map_agent_hierarchy_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading agent hierarchy '{clean_id}': {e}")),
    }
}

pub fn list_agent_hierarchies_conn(conn: &Connection) -> Result<Vec<AgentHierarchyRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, display_name, role, runtime_adapter, provider_id, model_preference,
                    workspace_root, state, desk_item_id, parent_agent_id,
                    is_root, root_agent_id, depth, role_profile_id,
                    delegation_policy_json, usage_budget_json
             FROM agents
             ORDER BY is_root DESC, depth ASC, updated_at DESC",
        )
        .map_err(|e| format!("Failed preparing agent hierarchy query: {e}"))?;
    let rows = stmt
        .query_map([], map_agent_hierarchy_row)
        .map_err(|e| format!("Failed querying agent hierarchy: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding agent hierarchy: {e}"))?;
    Ok(rows)
}

/// Idempotently adopts an existing CEO agent row or creates one canonical root CEO agent.
pub fn ensure_root_ceo_agent_conn(
    conn: &Connection,
    input: &EnsureRootCeoInput,
) -> Result<AgentHierarchyRecord, String> {
    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM agents WHERE is_root = 1 ORDER BY created_at ASC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .ok()
        .or_else(|| {
            let pref = input
                .preferred_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_CEO_AGENT_ID);
            conn.query_row(
                "SELECT id FROM agents
                 WHERE id = ?1
                    OR lower(role) IN ('ceo', 'root_ceo', 'chief_executive')
                    OR (?2 IS NOT NULL AND desk_item_id = ?2)
                 ORDER BY CASE WHEN id = ?1 THEN 0 ELSE 1 END, created_at ASC
                 LIMIT 1",
                params![pref, &input.desk_item_id],
                |row| row.get(0),
            )
            .ok()
        });

    let now_iso = current_utc_iso();
    let policy_default = default_delegation_policy_json();

    if let Some(found_id) = existing_id {
        let current = get_agent_hierarchy_conn(conn, &found_id)?
            .ok_or_else(|| format!("Root CEO candidate '{found_id}' vanished"))?;
        let next_policy = input
            .delegation_policy_json
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "{}")
            .map(str::to_string)
            .unwrap_or_else(|| {
                if current.delegation_policy_json.trim().is_empty()
                    || current.delegation_policy_json.trim() == "{}"
                {
                    policy_default.clone()
                } else {
                    current.delegation_policy_json.clone()
                }
            });
        let next_budget = input
            .usage_budget_json
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| current.usage_budget_json.clone());
        conn.execute(
            "UPDATE agents
             SET is_root = 1,
                 root_agent_id = id,
                 depth = 0,
                 provider_id = COALESCE(?1, provider_id),
                 model_preference = COALESCE(?2, model_preference),
                 desk_item_id = COALESCE(?3, desk_item_id),
                 delegation_policy_json = ?4,
                 usage_budget_json = ?5,
                 updated_at = ?6
             WHERE id = ?7",
            params![
                &input.provider_id,
                &input.model_preference,
                &input.desk_item_id,
                next_policy,
                next_budget,
                &now_iso,
                &found_id,
            ],
        )
        .map_err(|e| format!("Failed updating root CEO agent '{found_id}': {e}"))?;
        return get_agent_hierarchy_conn(conn, &found_id)?
            .ok_or_else(|| format!("Root CEO '{found_id}' missing after update"));
    }

    let id = match input.preferred_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => sanitize_runtime_id("ceoAgentId", raw)?,
        None => DEFAULT_CEO_AGENT_ID.to_string(),
    };
    let display_name = input
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CEO Orchestrator");
    let adapter = input
        .runtime_adapter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("gateway_api");
    let policy_json = input
        .delegation_policy_json
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "{}")
        .unwrap_or(policy_default.as_str());
    let budget_json = input
        .usage_budget_json
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("{}");
    let ws = canonicalize_workspace_root(&input.workspace_root)
        .map(|c| c.display_root)
        .unwrap_or_else(|_| input.workspace_root.trim().to_string());

    conn.execute(
        "INSERT INTO agents (
            id, display_name, role, goal, department, runtime_adapter,
            provider_id, model_preference, workspace_root, isolation_mode,
            state, desk_item_id, parent_agent_id, policy_profile, budget_profile,
            is_root, root_agent_id, depth, role_profile_id,
            delegation_policy_json, usage_budget_json, created_at, updated_at
        ) VALUES (
            ?1, ?2, 'ceo', 'Coordinate specialized agents, verify evidence, and report unified outcomes.',
            'Executive', ?3, ?4, ?5, ?6, 'host_supervised',
            'ready', ?7, NULL, '{\"profile\":\"workspace_approve_writes\"}', '{}',
            1, ?1, 0, 'ceo_root', ?8, ?9, ?10, ?10
        )",
        params![
            &id,
            display_name,
            adapter,
            &input.provider_id,
            &input.model_preference,
            &ws,
            &input.desk_item_id,
            policy_json,
            budget_json,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed creating root CEO agent '{id}': {e}"))?;

    get_agent_hierarchy_conn(conn, &id)?
        .ok_or_else(|| format!("Root CEO '{id}' missing immediately after insert"))
}

pub fn set_agent_hierarchy_conn(
    conn: &Connection,
    input: &SetAgentHierarchyInput,
) -> Result<AgentHierarchyRecord, String> {
    let agent_id = sanitize_runtime_id("agentId", &input.agent_id)?;
    let current = get_agent_hierarchy_conn(conn, &agent_id)?
        .ok_or_else(|| format!("Agent '{agent_id}' not found"))?;
    let parent_id = match input.parent_agent_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("parentAgentId", raw)?),
        None => current.parent_agent_id.clone(),
    };
    let root_id = match input.root_agent_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("rootAgentId", raw)?),
        None => current.root_agent_id.clone(),
    };
    let is_root = input.is_root.unwrap_or(current.is_root);
    let depth = input.depth.unwrap_or(current.depth).max(0);
    let role_profile_id = input
        .role_profile_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or(current.role_profile_id);
    let delegation_policy_json = input
        .delegation_policy_json
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(current.delegation_policy_json);
    let usage_budget_json = input
        .usage_budget_json
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(current.usage_budget_json);
    let now_iso = current_utc_iso();

    conn.execute(
        "UPDATE agents
         SET is_root = ?1,
             parent_agent_id = ?2,
             root_agent_id = ?3,
             depth = ?4,
             role_profile_id = ?5,
             delegation_policy_json = ?6,
             usage_budget_json = ?7,
             updated_at = ?8
         WHERE id = ?9",
        params![
            if is_root { 1_i64 } else { 0_i64 },
            &parent_id,
            &root_id,
            depth,
            &role_profile_id,
            &delegation_policy_json,
            &usage_budget_json,
            &now_iso,
            &agent_id,
        ],
    )
    .map_err(|e| format!("Failed updating hierarchy for '{agent_id}': {e}"))?;

    get_agent_hierarchy_conn(conn, &agent_id)?
        .ok_or_else(|| format!("Agent '{agent_id}' vanished after hierarchy update"))
}

// ---------- Configurable Role Profiles ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RoleProfileRecord {
    pub id: String,
    pub name: String,
    pub display_role: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default = "default_profile_adapter")]
    pub default_adapter: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default = "default_json_obj")]
    pub model_policy_json: String,
    #[serde(default = "default_profile_scopes")]
    pub allowed_memory_scopes_json: String,
    #[serde(default = "default_json_arr")]
    pub allowed_skills_json: String,
    #[serde(default = "default_json_obj")]
    pub capability_profile_json: String,
    #[serde(default = "default_json_obj")]
    pub workspace_policy_json: String,
    #[serde(default = "default_profile_approval")]
    pub approval_policy: String,
    #[serde(default = "default_json_obj")]
    pub budget_profile_json: String,
    #[serde(default)]
    pub output_schema_json: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_profile_adapter() -> String {
    "gateway_api".to_string()
}
fn default_json_obj() -> String {
    "{}".to_string()
}
fn default_json_arr() -> String {
    "[]".to_string()
}
fn default_profile_scopes() -> String {
    "[\"project\",\"shared\"]".to_string()
}
fn default_profile_approval() -> String {
    "workspace_approve_writes".to_string()
}
fn default_true() -> bool {
    true
}

fn map_role_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RoleProfileRecord> {
    Ok(RoleProfileRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        display_role: row.get(2)?,
        description: row.get(3)?,
        instructions: row.get(4)?,
        default_adapter: row.get(5)?,
        provider_id: row.get(6)?,
        model_policy_json: row.get(7)?,
        allowed_memory_scopes_json: row.get(8)?,
        allowed_skills_json: row.get(9)?,
        capability_profile_json: row.get(10)?,
        workspace_policy_json: row.get(11)?,
        approval_policy: row.get(12)?,
        budget_profile_json: row.get(13)?,
        output_schema_json: row.get(14)?,
        enabled: row.get::<_, i64>(15)? != 0,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

pub fn upsert_role_profile_conn(
    conn: &Connection,
    rec: &RoleProfileRecord,
) -> Result<RoleProfileRecord, String> {
    let id = sanitize_runtime_id("roleProfileId", &rec.id)?;
    let name = rec.name.trim();
    if name.is_empty() {
        return Err("Role profile name must not be empty".to_string());
    }
    let now_iso = current_utc_iso();
    let created = if rec.created_at.trim().is_empty() {
        now_iso.as_str()
    } else {
        rec.created_at.as_str()
    };
    let updated = if rec.updated_at.trim().is_empty() {
        now_iso.as_str()
    } else {
        rec.updated_at.as_str()
    };

    conn.execute(
        "INSERT INTO role_profiles (
            id, name, display_role, description, instructions, default_adapter,
            provider_id, model_policy_json, allowed_memory_scopes_json,
            allowed_skills_json, capability_profile_json, workspace_policy_json,
            approval_policy, budget_profile_json, output_schema_json,
            enabled, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            display_role = excluded.display_role,
            description = excluded.description,
            instructions = excluded.instructions,
            default_adapter = excluded.default_adapter,
            provider_id = excluded.provider_id,
            model_policy_json = excluded.model_policy_json,
            allowed_memory_scopes_json = excluded.allowed_memory_scopes_json,
            allowed_skills_json = excluded.allowed_skills_json,
            capability_profile_json = excluded.capability_profile_json,
            workspace_policy_json = excluded.workspace_policy_json,
            approval_policy = excluded.approval_policy,
            budget_profile_json = excluded.budget_profile_json,
            output_schema_json = excluded.output_schema_json,
            enabled = excluded.enabled,
            updated_at = excluded.updated_at",
        params![
            &id,
            name,
            rec.display_role.trim(),
            rec.description.trim(),
            rec.instructions.trim(),
            rec.default_adapter.trim(),
            &rec.provider_id,
            &rec.model_policy_json,
            &rec.allowed_memory_scopes_json,
            &rec.allowed_skills_json,
            &rec.capability_profile_json,
            &rec.workspace_policy_json,
            rec.approval_policy.trim(),
            &rec.budget_profile_json,
            &rec.output_schema_json,
            if rec.enabled { 1_i64 } else { 0_i64 },
            created,
            updated,
        ],
    )
    .map_err(|e| format!("Failed upserting role_profile '{id}': {e}"))?;

    get_role_profile_conn(conn, &id)?
        .ok_or_else(|| format!("Role profile '{id}' missing after upsert"))
}

pub fn get_role_profile_conn(
    conn: &Connection,
    profile_id: &str,
) -> Result<Option<RoleProfileRecord>, String> {
    let id = sanitize_runtime_id("roleProfileId", profile_id)?;
    match conn.query_row(
        "SELECT id, name, display_role, description, instructions, default_adapter,
                provider_id, model_policy_json, allowed_memory_scopes_json,
                allowed_skills_json, capability_profile_json, workspace_policy_json,
                approval_policy, budget_profile_json, output_schema_json,
                enabled, created_at, updated_at
         FROM role_profiles WHERE id = ?1 LIMIT 1",
        params![&id],
        map_role_profile_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading role_profile '{id}': {e}")),
    }
}

pub fn list_role_profiles_conn(conn: &Connection) -> Result<Vec<RoleProfileRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, display_role, description, instructions, default_adapter,
                    provider_id, model_policy_json, allowed_memory_scopes_json,
                    allowed_skills_json, capability_profile_json, workspace_policy_json,
                    approval_policy, budget_profile_json, output_schema_json,
                    enabled, created_at, updated_at
             FROM role_profiles ORDER BY id ASC",
        )
        .map_err(|e| format!("Failed preparing role_profiles query: {e}"))?;
    let rows = stmt
        .query_map([], map_role_profile_row)
        .map_err(|e| format!("Failed querying role_profiles: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding role_profiles: {e}"))?;
    Ok(rows)
}

pub fn seed_default_role_profiles_conn(conn: &Connection) -> Result<Vec<RoleProfileRecord>, String> {
    let defaults = [
        (
            "researcher",
            "Researcher",
            "Read-only codebase and architecture analyst",
            "Inspect files, summarize architecture, cite concrete paths and line numbers, never mutate files.",
            "read_only",
            "{\"accessMode\":\"read_only_shared\",\"allowedCapabilities\":[\"knowledge.memory.search\",\"knowledge.recall.search\",\"knowledge.skills.load\",\"knowledge.skills.read_reference\",\"builtin.workspace.read_file\",\"builtin.workspace.list_dir\",\"builtin.workspace.search_text\"]}",
        ),
        (
            "engineer",
            "Engineer",
            "Scoped code implementation specialist",
            "Implement requested changes strictly inside assigned write scope and run targeted checks.",
            "workspace_approve_writes",
            "{\"accessMode\":\"worktree_or_scoped_write\",\"allowedCapabilities\":[\"knowledge.memory.search\",\"knowledge.skills.load\",\"knowledge.skills.read_reference\",\"builtin.workspace.read_file\",\"builtin.workspace.list_dir\",\"builtin.workspace.search_text\",\"builtin.workspace.write_file\"]}",
        ),
        (
            "reviewer",
            "Reviewer",
            "Independent security and diff reviewer",
            "Audit code diffs, security boundaries, regressions, and edge cases with concrete evidence.",
            "read_only",
            "{\"accessMode\":\"read_only_shared\",\"allowedCapabilities\":[\"knowledge.memory.search\",\"knowledge.recall.search\",\"builtin.workspace.read_file\",\"builtin.workspace.list_dir\",\"builtin.workspace.search_text\"]}",
        ),
        (
            "tester",
            "Tester",
            "Verification and regression test runner",
            "Run targeted tests, verify exit codes, and report deterministic evidence without fabricating passes.",
            "workspace_approve_writes",
            "{\"accessMode\":\"read_only_shared\",\"allowedCapabilities\":[\"knowledge.memory.search\",\"builtin.workspace.read_file\",\"builtin.workspace.list_dir\",\"builtin.workspace.search_text\",\"builtin.workspace.run_readonly_cmd\"]}",
        ),
        (
            "documentation_agent",
            "Documentation Agent",
            "Technical documentation and runbook author",
            "Draft accurate technical notes matching verified implementation details only.",
            "workspace_approve_writes",
            "{\"accessMode\":\"scoped_write\",\"allowedCapabilities\":[\"knowledge.memory.search\",\"knowledge.skills.load\",\"knowledge.skills.read_reference\",\"builtin.workspace.read_file\",\"builtin.workspace.list_dir\",\"builtin.workspace.write_file\"]}",
        ),
    ];
    let now_iso = current_utc_iso();
    for (id, display, desc, instr, approval, ws_policy) in defaults {
        let _ = conn.execute(
            "INSERT OR IGNORE INTO role_profiles (
                id, name, display_role, description, instructions, default_adapter,
                model_policy_json, allowed_memory_scopes_json, allowed_skills_json,
                capability_profile_json, workspace_policy_json, approval_policy,
                budget_profile_json, enabled, created_at, updated_at
            ) VALUES (?1, ?1, ?2, ?3, ?4, 'gateway_api', '{}', '[\"project\",\"shared\"]', '[]', '{}', ?5, ?6, '{\"maxTokens\":24000,\"maxIterations\":8}', 1, ?7, ?7)",
            params![id, display, desc, instr, ws_policy, approval, &now_iso],
        );
    }
    list_role_profiles_conn(conn)
}

// ---------- Subagent Activations ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubagentActivationRecord {
    pub activation_id: String,
    pub idempotency_key: Option<String>,
    pub child_agent_id: String,
    pub parent_agent_id: String,
    pub root_agent_id: String,
    pub parent_activation_id: Option<String>,
    pub team_id: String,
    pub depth: i64,
    pub role_profile_id: Option<String>,
    pub provider_adapter: String,
    pub model_resolved: Option<String>,
    pub task_id: Option<String>,
    pub run_id: Option<String>,
    pub session_id: Option<String>,
    pub workspace_id: Option<String>,
    pub workspace_root: String,
    pub worktree_path: Option<String>,
    pub write_scope_json: String,
    pub capability_snapshot_digest: Option<String>,
    pub status: String,
    pub exit_reason: Option<String>,
    pub result_json: Option<String>,
    pub usage_json: Option<String>,
    pub last_heartbeat_at: Option<String>,
    pub created_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateActivationInput {
    #[serde(default)]
    pub activation_id: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    pub child_agent_id: String,
    pub parent_agent_id: String,
    #[serde(default)]
    pub root_agent_id: Option<String>,
    #[serde(default)]
    pub parent_activation_id: Option<String>,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub role_profile_id: Option<String>,
    pub provider_adapter: String,
    #[serde(default)]
    pub model_resolved: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub workspace_id: Option<String>,
    pub workspace_root: String,
    #[serde(default)]
    pub worktree_path: Option<String>,
    #[serde(default = "default_json_arr")]
    pub write_scope_json: String,
    #[serde(default)]
    pub capability_snapshot_digest: Option<String>,
    #[serde(default)]
    pub initial_status: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionActivationInput {
    pub activation_id: String,
    pub next_status: String,
    #[serde(default)]
    pub exit_reason: Option<String>,
    #[serde(default)]
    pub result_json: Option<String>,
    #[serde(default)]
    pub usage_json: Option<String>,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub worktree_path: Option<String>,
    #[serde(default)]
    pub capability_snapshot_digest: Option<String>,
}

fn map_activation_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SubagentActivationRecord> {
    Ok(SubagentActivationRecord {
        activation_id: row.get(0)?,
        idempotency_key: row.get(1)?,
        child_agent_id: row.get(2)?,
        parent_agent_id: row.get(3)?,
        root_agent_id: row.get(4)?,
        parent_activation_id: row.get(5)?,
        team_id: row.get(6)?,
        depth: row.get(7)?,
        role_profile_id: row.get(8)?,
        provider_adapter: row.get(9)?,
        model_resolved: row.get(10)?,
        task_id: row.get(11)?,
        run_id: row.get(12)?,
        session_id: row.get(13)?,
        workspace_id: row.get(14)?,
        workspace_root: row.get(15)?,
        worktree_path: row.get(16)?,
        write_scope_json: row.get(17)?,
        capability_snapshot_digest: row.get(18)?,
        status: row.get(19)?,
        exit_reason: row.get(20)?,
        result_json: row.get(21)?,
        usage_json: row.get(22)?,
        last_heartbeat_at: row.get(23)?,
        created_at: row.get(24)?,
        started_at: row.get(25)?,
        finished_at: row.get(26)?,
        updated_at: row.get(27)?,
    })
}

const ACTIVATION_SELECT_COLS: &str = "
    activation_id, idempotency_key, child_agent_id, parent_agent_id, root_agent_id,
    parent_activation_id, team_id, depth, role_profile_id, provider_adapter,
    model_resolved, task_id, run_id, session_id, workspace_id, workspace_root,
    worktree_path, write_scope_json, capability_snapshot_digest, status,
    exit_reason, result_json, usage_json, last_heartbeat_at,
    created_at, started_at, finished_at, updated_at";

pub fn get_subagent_activation_conn(
    conn: &Connection,
    activation_id: &str,
) -> Result<Option<SubagentActivationRecord>, String> {
    let id = sanitize_runtime_id("activationId", activation_id)?;
    let sql = format!(
        "SELECT {ACTIVATION_SELECT_COLS} FROM subagent_activations WHERE activation_id = ?1 LIMIT 1"
    );
    match conn.query_row(&sql, params![&id], map_activation_row) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading subagent_activation '{id}': {e}")),
    }
}

pub fn create_subagent_activation_conn(
    conn: &Connection,
    input: &CreateActivationInput,
) -> Result<(SubagentActivationRecord, bool), String> {
    if let Some(raw_key) = input.idempotency_key.as_deref().filter(|s| !s.trim().is_empty()) {
        let key = raw_key.trim();
        let sql = format!(
            "SELECT {ACTIVATION_SELECT_COLS} FROM subagent_activations WHERE idempotency_key = ?1 LIMIT 1"
        );
        if let Ok(existing) = conn.query_row(&sql, params![key], map_activation_row) {
            return Ok((existing, true));
        }
    }

    let parent_id = sanitize_runtime_id("parentAgentId", &input.parent_agent_id)?;
    let child_id = sanitize_runtime_id("childAgentId", &input.child_agent_id)?;
    if parent_id == child_id {
        return Err("Forbidden: An agent cannot spawn itself as a child activation".to_string());
    }

    let parent = get_agent_hierarchy_conn(conn, &parent_id)?
        .ok_or_else(|| format!("Parent agent '{parent_id}' does not exist"))?;
    let _child = get_agent_hierarchy_conn(conn, &child_id)?
        .ok_or_else(|| format!("Child agent '{child_id}' does not exist"))?;

    let policy_val: serde_json::Value = serde_json::from_str(&parent.delegation_policy_json)
        .unwrap_or_else(|_| serde_json::json!({}));
    if policy_val.get("enabled").and_then(|v| v.as_bool()) == Some(false) {
        return Err(format!(
            "Forbidden: Delegation is disabled for parent agent '{parent_id}'"
        ));
    }

    let root_id = input
        .root_agent_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| sanitize_runtime_id("rootAgentId", s))
        .transpose()?
        .or_else(|| parent.root_agent_id.clone())
        .unwrap_or_else(|| parent.agent_id.clone());

    let root_rec = get_agent_hierarchy_conn(conn, &root_id)?;
    let root_policy_val: serde_json::Value = root_rec
        .as_ref()
        .and_then(|r| serde_json::from_str(&r.delegation_policy_json).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    if root_policy_val.get("enabled").and_then(|v| v.as_bool()) == Some(false) {
        return Err(format!(
            "Forbidden: Global delegation kill switch is active on root '{root_id}'"
        ));
    }

    let max_depth = policy_val
        .get("maxSpawnDepth")
        .and_then(|v| v.as_i64())
        .or_else(|| root_policy_val.get("maxSpawnDepth").and_then(|v| v.as_i64()))
        .unwrap_or(DEFAULT_MAX_SPAWN_DEPTH)
        .clamp(0, MAX_CONFIGURED_SPAWN_DEPTH);
    let new_depth = parent.depth.saturating_add(1);
    if new_depth > max_depth {
        return Err(format!(
            "Forbidden: Delegation depth {new_depth} exceeds maxSpawnDepth={max_depth}"
        ));
    }

    let status = input
        .initial_status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("created");
    if !matches!(status, "created" | "queued") {
        return Err(format!(
            "Initial activation status must be 'created' or 'queued', got '{status}'"
        ));
    }

    let now_iso = current_utc_iso();
    let activation_id = match input.activation_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => sanitize_runtime_id("activationId", raw)?,
        None => format!(
            "act-{}",
            crate::phase6_store::sha256_hex(
                format!("{parent_id}:{child_id}:{now_iso}:{}", std::process::id()).as_bytes()
            )
            .chars()
            .take(12)
            .collect::<String>()
        ),
    };
    let team_id = input
        .team_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(root_id.as_str())
        .to_string();
    let ws = canonicalize_workspace_root(&input.workspace_root)
        .map(|c| c.display_root)
        .unwrap_or_else(|_| input.workspace_root.trim().to_string());

    conn.execute(
        "UPDATE agents
         SET parent_agent_id = ?1,
             root_agent_id = ?2,
             depth = ?3,
             role_profile_id = COALESCE(?4, role_profile_id),
             updated_at = ?5
         WHERE id = ?6",
        params![
            &parent_id,
            &root_id,
            new_depth,
            &input.role_profile_id,
            &now_iso,
            &child_id,
        ],
    )
    .map_err(|e| format!("Failed updating child hierarchy for '{child_id}': {e}"))?;

    conn.execute(
        "INSERT INTO subagent_activations (
            activation_id, idempotency_key, child_agent_id, parent_agent_id, root_agent_id,
            parent_activation_id, team_id, depth, role_profile_id, provider_adapter,
            model_resolved, task_id, run_id, session_id, workspace_id, workspace_root,
            worktree_path, write_scope_json, capability_snapshot_digest, status,
            last_heartbeat_at, created_at, updated_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16,
            ?17, ?18, ?19, ?20, ?21, ?21, ?21
        )",
        params![
            &activation_id,
            &input.idempotency_key,
            &child_id,
            &parent_id,
            &root_id,
            &input.parent_activation_id,
            &team_id,
            new_depth,
            &input.role_profile_id,
            input.provider_adapter.trim(),
            &input.model_resolved,
            &input.task_id,
            &input.run_id,
            &input.session_id,
            &input.workspace_id,
            &ws,
            &input.worktree_path,
            &input.write_scope_json,
            &input.capability_snapshot_digest,
            status,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting subagent_activation '{activation_id}': {e}"))?;

    let created = get_subagent_activation_conn(conn, &activation_id)?
        .ok_or_else(|| format!("Activation '{activation_id}' missing after insert"))?;
    Ok((created, false))
}

pub fn transition_subagent_activation_conn(
    conn: &Connection,
    input: &TransitionActivationInput,
) -> Result<SubagentActivationRecord, String> {
    let id = sanitize_runtime_id("activationId", &input.activation_id)?;
    let next = input.next_status.trim();
    if !ALLOWED_ACTIVATION_STATUSES.contains(&next) {
        return Err(format!("Unknown activation status '{next}'"));
    }
    let current = get_subagent_activation_conn(conn, &id)?
        .ok_or_else(|| format!("Subagent activation '{id}' not found"))?;
    if !is_valid_activation_transition(&current.status, next) {
        return Err(format!(
            "Illegal activation transition '{}' -> '{next}' for '{id}'",
            current.status
        ));
    }
    let now_iso = current_utc_iso();
    let set_started = if current.started_at.is_none() && matches!(next, "starting" | "running") {
        Some(now_iso.as_str())
    } else {
        None
    };
    let set_finished = if matches!(
        next,
        "completed" | "failed" | "cancelled" | "interrupted" | "timed_out"
    ) {
        Some(now_iso.as_str())
    } else {
        None
    };

    conn.execute(
        "UPDATE subagent_activations
         SET status = ?1,
             exit_reason = COALESCE(?2, exit_reason),
             result_json = COALESCE(?3, result_json),
             usage_json = COALESCE(?4, usage_json),
             run_id = COALESCE(?5, run_id),
             session_id = COALESCE(?6, session_id),
             worktree_path = COALESCE(?7, worktree_path),
             capability_snapshot_digest = COALESCE(?8, capability_snapshot_digest),
             started_at = COALESCE(started_at, ?9),
             finished_at = COALESCE(?10, finished_at),
             last_heartbeat_at = ?11,
             updated_at = ?11
         WHERE activation_id = ?12",
        params![
            next,
            &input.exit_reason,
            &input.result_json,
            &input.usage_json,
            &input.run_id,
            &input.session_id,
            &input.worktree_path,
            &input.capability_snapshot_digest,
            set_started,
            set_finished,
            &now_iso,
            &id,
        ],
    )
    .map_err(|e| format!("Failed updating activation '{id}': {e}"))?;

    get_subagent_activation_conn(conn, &id)?
        .ok_or_else(|| format!("Activation '{id}' vanished after update"))
}

pub fn heartbeat_subagent_activation_conn(
    conn: &Connection,
    activation_id: &str,
) -> Result<SubagentActivationRecord, String> {
    let id = sanitize_runtime_id("activationId", activation_id)?;
    let now_iso = current_utc_iso();
    let changed = conn
        .execute(
            "UPDATE subagent_activations
             SET last_heartbeat_at = ?1, updated_at = ?1
             WHERE activation_id = ?2",
            params![&now_iso, &id],
        )
        .map_err(|e| format!("Failed updating heartbeat for '{id}': {e}"))?;
    if changed == 0 {
        return Err(format!("Subagent activation '{id}' not found"));
    }
    get_subagent_activation_conn(conn, &id)?
        .ok_or_else(|| format!("Activation '{id}' vanished"))
}

pub fn list_subagent_activations_conn(
    conn: &Connection,
    parent_agent_id: Option<&str>,
    root_agent_id: Option<&str>,
    task_id: Option<&str>,
    status: Option<&str>,
    limit: usize,
) -> Result<Vec<SubagentActivationRecord>, String> {
    let mut clauses = Vec::new();
    let mut owned_vals: Vec<String> = Vec::new();
    if let Some(p) = parent_agent_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("parent_agent_id = ?".to_string());
        owned_vals.push(sanitize_runtime_id("parentAgentId", p)?);
    }
    if let Some(r) = root_agent_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("root_agent_id = ?".to_string());
        owned_vals.push(sanitize_runtime_id("rootAgentId", r)?);
    }
    if let Some(t) = task_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("task_id = ?".to_string());
        owned_vals.push(sanitize_runtime_id("taskId", t)?);
    }
    if let Some(s) = status.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("status = ?".to_string());
        owned_vals.push(s.to_string());
    }

    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };
    let cap = limit.clamp(1, 200);
    let sql = format!(
        "SELECT {ACTIVATION_SELECT_COLS} FROM subagent_activations {where_sql} ORDER BY created_at DESC LIMIT {cap}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing subagent_activations query: {e}"))?;
    let param_refs: Vec<&dyn rusqlite::ToSql> =
        owned_vals.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(param_refs.as_slice(), map_activation_row)
        .map_err(|e| format!("Failed querying subagent_activations: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding subagent_activations: {e}"))?;
    Ok(rows)
}

pub fn reconcile_phase7_on_startup_conn(
    conn: &Connection,
    live_pids: &HashSet<u32>,
    now_iso: &str,
) -> Result<usize, String> {
    if !table_exists(conn, "subagent_activations")? {
        return Ok(0);
    }
    let mut stmt = conn
        .prepare(
            "SELECT a.activation_id, s.process_id, s.status
             FROM subagent_activations a
             LEFT JOIN agent_sessions s ON s.id = a.session_id
             WHERE a.status IN ('starting', 'running', 'waiting_for_input', 'waiting_for_approval', 'blocked', 'completing')",
        )
        .map_err(|e| format!("Failed scanning stale subagent activations: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| format!("Failed reading stale subagent activations: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding stale subagent activations: {e}"))?;

    let mut reconciled = 0usize;
    for (act_id, pid_opt, sess_status_opt) in rows {
        let pid_alive = pid_opt
            .and_then(|p| u32::try_from(p).ok())
            .map(|p| live_pids.contains(&p))
            .unwrap_or(false);
        let sess_active = matches!(
            sess_status_opt.as_deref(),
            Some("active" | "starting" | "idle")
        );
        if pid_alive && sess_active {
            continue;
        }
        let changed = conn
            .execute(
                "UPDATE subagent_activations
                 SET status = 'interrupted',
                     exit_reason = COALESCE(exit_reason, 'reconciled_after_restart'),
                     finished_at = COALESCE(finished_at, ?1),
                     updated_at = ?1
                 WHERE activation_id = ?2",
                params![now_iso, &act_id],
            )
            .map_err(|e| format!("Failed reconciling activation '{act_id}': {e}"))?;
        reconciled += changed;

        if table_exists(conn, "workspace_leases")? {
            let _ = conn.execute(
                "UPDATE workspace_leases
                 SET status = 'orphaned',
                     released_at = COALESCE(released_at, ?1)
                 WHERE activation_id = ?2 AND status = 'active'",
                params![now_iso, &act_id],
            );
        }
    }
    Ok(reconciled)
}

// ---------- Team Task Ownership & Optimistic Claim ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TeamTaskMetaRecord {
    pub task_id: String,
    pub owner_agent_id: Option<String>,
    pub status: String,
    pub team_id: Option<String>,
    pub root_agent_id: Option<String>,
    pub assigned_workspace: Option<String>,
    pub write_scope_json: String,
    pub expected_output_schema_json: Option<String>,
    pub evidence_json: String,
    pub revision: i64,
    pub claimed_by_activation_id: Option<String>,
    pub claimed_at: Option<String>,
    pub lease_expires_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimTaskInput {
    pub task_id: String,
    pub activation_id: String,
    pub agent_id: String,
    pub expected_revision: i64,
    #[serde(default)]
    pub lease_expires_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTeamTaskMetaInput {
    pub task_id: String,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub root_agent_id: Option<String>,
    #[serde(default)]
    pub assigned_workspace: Option<String>,
    #[serde(default)]
    pub write_scope_json: Option<String>,
    #[serde(default)]
    pub expected_output_schema_json: Option<String>,
    #[serde(default)]
    pub evidence_json: Option<String>,
    #[serde(default)]
    pub owner_agent_id: Option<String>,
}

pub fn get_team_task_meta_conn(
    conn: &Connection,
    task_id: &str,
) -> Result<Option<TeamTaskMetaRecord>, String> {
    let clean_id = sanitize_runtime_id("taskId", task_id)?;
    match conn.query_row(
        "SELECT id, owner_agent_id, status, team_id, root_agent_id,
                assigned_workspace, write_scope_json, expected_output_schema_json,
                evidence_json, revision, claimed_by_activation_id,
                claimed_at, lease_expires_at
         FROM tasks WHERE id = ?1 LIMIT 1",
        params![&clean_id],
        |row| {
            Ok(TeamTaskMetaRecord {
                task_id: row.get(0)?,
                owner_agent_id: row.get(1)?,
                status: row.get(2)?,
                team_id: row.get(3)?,
                root_agent_id: row.get(4)?,
                assigned_workspace: row.get(5)?,
                write_scope_json: row.get(6)?,
                expected_output_schema_json: row.get(7)?,
                evidence_json: row.get(8)?,
                revision: row.get(9)?,
                claimed_by_activation_id: row.get(10)?,
                claimed_at: row.get(11)?,
                lease_expires_at: row.get(12)?,
            })
        },
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading team task meta '{clean_id}': {e}")),
    }
}

pub fn update_task_team_meta_conn(
    conn: &Connection,
    input: &UpdateTeamTaskMetaInput,
) -> Result<TeamTaskMetaRecord, String> {
    let task_id = sanitize_runtime_id("taskId", &input.task_id)?;
    let now_iso = current_utc_iso();
    let changed = conn
        .execute(
            "UPDATE tasks
             SET team_id = COALESCE(?1, team_id),
                 root_agent_id = COALESCE(?2, root_agent_id),
                 assigned_workspace = COALESCE(?3, assigned_workspace),
                 write_scope_json = COALESCE(?4, write_scope_json),
                 expected_output_schema_json = COALESCE(?5, expected_output_schema_json),
                 evidence_json = COALESCE(?6, evidence_json),
                 owner_agent_id = COALESCE(?7, owner_agent_id),
                 revision = revision + 1,
                 updated_at = ?8
             WHERE id = ?9",
            params![
                &input.team_id,
                &input.root_agent_id,
                &input.assigned_workspace,
                &input.write_scope_json,
                &input.expected_output_schema_json,
                &input.evidence_json,
                &input.owner_agent_id,
                &now_iso,
                &task_id,
            ],
        )
        .map_err(|e| format!("Failed updating team meta for task '{task_id}': {e}"))?;
    if changed == 0 {
        return Err(format!("Task '{task_id}' not found"));
    }
    get_team_task_meta_conn(conn, &task_id)?
        .ok_or_else(|| format!("Task '{task_id}' missing after update"))
}

pub fn claim_task_conn(conn: &Connection, input: &ClaimTaskInput) -> Result<TeamTaskMetaRecord, String> {
    let task_id = sanitize_runtime_id("taskId", &input.task_id)?;
    let act_id = sanitize_runtime_id("activationId", &input.activation_id)?;
    let agent_id = sanitize_runtime_id("agentId", &input.agent_id)?;
    let current = get_team_task_meta_conn(conn, &task_id)?
        .ok_or_else(|| format!("Task '{task_id}' not found"))?;
    if matches!(current.status.as_str(), "done" | "cancelled") {
        return Err(format!(
            "Conflict: Task '{task_id}' is already in terminal status '{}'",
            current.status
        ));
    }
    let now_iso = current_utc_iso();
    if current.revision != input.expected_revision {
        return Err(format!(
            "Conflict: Task '{task_id}' claim rejected (expected revision {}, current {}, holder {:?})",
            input.expected_revision, current.revision, current.claimed_by_activation_id
        ));
    }
    if let Some(ref holder) = current.claimed_by_activation_id {
        let expired = current
            .lease_expires_at
            .as_deref()
            .map(|exp| exp < now_iso.as_str())
            .unwrap_or(false);
        if holder != &act_id && !expired {
            return Err(format!(
                "Conflict: Task '{task_id}' is actively claimed by activation '{holder}'"
            ));
        }
    }
    if let Some(ref assigned) = current.owner_agent_id {
        if !assigned.trim().is_empty() && assigned != &agent_id {
            return Err(format!(
                "Forbidden: Task '{task_id}' is owned by '{assigned}', not '{agent_id}'"
            ));
        }
    }
    let changed = conn
        .execute(
            "UPDATE tasks
             SET claimed_by_activation_id = ?1,
                 owner_agent_id = ?2,
                 claimed_at = ?3,
                 lease_expires_at = ?4,
                 revision = revision + 1,
                 updated_at = ?3
             WHERE id = ?5
               AND revision = ?6
               AND (
                   claimed_by_activation_id IS NULL
                   OR claimed_by_activation_id = ?1
                   OR (lease_expires_at IS NOT NULL AND lease_expires_at < ?3)
               )",
            params![
                &act_id,
                &agent_id,
                &now_iso,
                &input.lease_expires_at,
                &task_id,
                input.expected_revision,
            ],
        )
        .map_err(|e| format!("Failed claiming task '{task_id}': {e}"))?;
    if changed == 0 {
        return Err(format!(
            "Conflict: Task '{task_id}' claim rejected (expected revision {}, current {}, holder {:?})",
            input.expected_revision, current.revision, current.claimed_by_activation_id
        ));
    }
    get_team_task_meta_conn(conn, &task_id)?
        .ok_or_else(|| format!("Task '{task_id}' missing after claim"))
}

pub fn release_task_claim_conn(
    conn: &Connection,
    task_id: &str,
    activation_id: &str,
) -> Result<TeamTaskMetaRecord, String> {
    let tid = sanitize_runtime_id("taskId", task_id)?;
    let aid = sanitize_runtime_id("activationId", activation_id)?;
    let now_iso = current_utc_iso();
    let changed = conn
        .execute(
            "UPDATE tasks
             SET claimed_by_activation_id = NULL,
                 lease_expires_at = NULL,
                 revision = revision + 1,
                 updated_at = ?1
             WHERE id = ?2 AND claimed_by_activation_id = ?3",
            params![&now_iso, &tid, &aid],
        )
        .map_err(|e| format!("Failed releasing claim for task '{tid}': {e}"))?;
    if changed == 0 {
        return Err(format!(
            "Conflict: Task '{tid}' is not currently claimed by activation '{aid}'"
        ));
    }
    get_team_task_meta_conn(conn, &tid)?
        .ok_or_else(|| format!("Task '{tid}' missing after release"))
}

// ---------- Durable Agent Mailbox ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessageRecord {
    pub id: String,
    pub idempotency_key: Option<String>,
    pub team_id: String,
    pub root_agent_id: String,
    pub sender_agent_id: String,
    pub recipient_agent_id: String,
    pub task_id: Option<String>,
    pub activation_id: Option<String>,
    pub in_reply_to: Option<String>,
    pub message_type: String,
    pub payload_json: String,
    pub delivery_state: String,
    pub retry_count: i64,
    pub hops: i64,
    pub error_detail: Option<String>,
    pub created_at: String,
    pub delivered_at: Option<String>,
    pub acknowledged_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendAgentMessageInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub team_id: Option<String>,
    pub root_agent_id: String,
    pub sender_agent_id: String,
    pub recipient_agent_id: String,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub activation_id: Option<String>,
    #[serde(default)]
    pub in_reply_to: Option<String>,
    pub message_type: String,
    pub payload_json: String,
    #[serde(default)]
    pub hops: Option<i64>,
}

const MESSAGE_SELECT_COLS: &str = "
    id, idempotency_key, team_id, root_agent_id, sender_agent_id,
    recipient_agent_id, task_id, activation_id, in_reply_to,
    message_type, payload_json, delivery_state, retry_count, hops,
    error_detail, created_at, delivered_at, acknowledged_at";

fn map_message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentMessageRecord> {
    Ok(AgentMessageRecord {
        id: row.get(0)?,
        idempotency_key: row.get(1)?,
        team_id: row.get(2)?,
        root_agent_id: row.get(3)?,
        sender_agent_id: row.get(4)?,
        recipient_agent_id: row.get(5)?,
        task_id: row.get(6)?,
        activation_id: row.get(7)?,
        in_reply_to: row.get(8)?,
        message_type: row.get(9)?,
        payload_json: row.get(10)?,
        delivery_state: row.get(11)?,
        retry_count: row.get(12)?,
        hops: row.get(13)?,
        error_detail: row.get(14)?,
        created_at: row.get(15)?,
        delivered_at: row.get(16)?,
        acknowledged_at: row.get(17)?,
    })
}

pub fn send_agent_message_conn(
    conn: &Connection,
    input: &SendAgentMessageInput,
    known_secrets: &[String],
) -> Result<(AgentMessageRecord, bool), String> {
    if let Some(raw_key) = input.idempotency_key.as_deref().filter(|s| !s.trim().is_empty()) {
        let sql = format!(
            "SELECT {MESSAGE_SELECT_COLS} FROM agent_messages WHERE idempotency_key = ?1 LIMIT 1"
        );
        if let Ok(existing) = conn.query_row(&sql, params![raw_key.trim()], map_message_row) {
            return Ok((existing, true));
        }
    }

    let msg_type = input.message_type.trim();
    if !ALLOWED_MESSAGE_TYPES.contains(&msg_type) {
        return Err(format!("Unsupported message_type '{msg_type}'"));
    }

    let root_id = sanitize_runtime_id("rootAgentId", &input.root_agent_id)?;
    let sender_id = sanitize_runtime_id("senderAgentId", &input.sender_agent_id)?;
    let recipient_id = sanitize_runtime_id("recipientAgentId", &input.recipient_agent_id)?;

    let sender = get_agent_hierarchy_conn(conn, &sender_id)?
        .ok_or_else(|| format!("Sender agent '{sender_id}' not found"))?;
    let recipient = get_agent_hierarchy_conn(conn, &recipient_id)?
        .ok_or_else(|| format!("Recipient agent '{recipient_id}' not found"))?;
    let root = get_agent_hierarchy_conn(conn, &root_id)?
        .ok_or_else(|| format!("Root agent '{root_id}' not found"))?;

    let sender_root = sender
        .root_agent_id
        .as_deref()
        .unwrap_or(sender.agent_id.as_str());
    let recipient_root = recipient
        .root_agent_id
        .as_deref()
        .unwrap_or(recipient.agent_id.as_str());

    if sender_root != root_id || recipient_root != root_id {
        return Err(format!(
            "Forbidden: Cross-tree message blocked ({sender_id}@{sender_root} -> {recipient_id}@{recipient_root}, expected root {root_id})"
        ));
    }

    let is_parent_child = sender.parent_agent_id.as_deref() == Some(&recipient_id)
        || recipient.parent_agent_id.as_deref() == Some(&sender_id)
        || sender_id == root_id
        || recipient_id == root_id;
    if !is_parent_child {
        let root_policy: serde_json::Value =
            serde_json::from_str(&root.delegation_policy_json).unwrap_or_else(|_| serde_json::json!({}));
        let allow_siblings = root_policy
            .get("allowSiblingMessages")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        if !allow_siblings {
            return Err(format!(
                "Forbidden: Sibling messaging disabled under root '{root_id}'"
            ));
        }
    }

    let mut hops = input.hops.unwrap_or(0);
    if let Some(reply_id) = input.in_reply_to.as_deref().filter(|s| !s.trim().is_empty()) {
        let parent_hops: i64 = conn
            .query_row(
                "SELECT hops FROM agent_messages WHERE id = ?1 LIMIT 1",
                params![reply_id.trim()],
                |row| row.get(0),
            )
            .unwrap_or(0);
        hops = hops.max(parent_hops + 1);
    }
    if hops > MAX_MESSAGE_HOPS {
        return Err(format!(
            "Forbidden: Message hop limit ({MAX_MESSAGE_HOPS}) exceeded — escalate to CEO"
        ));
    }

    let (redacted_payload, _) = redact_and_cap_event_payload(&input.payload_json, known_secrets, false);
    let now_iso = current_utc_iso();
    let id = match input.id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => sanitize_runtime_id("messageId", raw)?,
        None => format!(
            "msg-{}",
            crate::phase6_store::sha256_hex(
                format!("{sender_id}:{recipient_id}:{now_iso}:{}", hops).as_bytes()
            )
            .chars()
            .take(12)
            .collect::<String>()
        ),
    };
    let team_id = input
        .team_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(root_id.as_str())
        .to_string();

    conn.execute(
        "INSERT INTO agent_messages (
            id, idempotency_key, team_id, root_agent_id, sender_agent_id,
            recipient_agent_id, task_id, activation_id, in_reply_to,
            message_type, payload_json, delivery_state, retry_count, hops, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'pending', 0, ?12, ?13)",
        params![
            &id,
            &input.idempotency_key,
            &team_id,
            &root_id,
            &sender_id,
            &recipient_id,
            &input.task_id,
            &input.activation_id,
            &input.in_reply_to,
            msg_type,
            &redacted_payload,
            hops,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting agent_message '{id}': {e}"))?;

    let sql = format!("SELECT {MESSAGE_SELECT_COLS} FROM agent_messages WHERE id = ?1 LIMIT 1");
    let rec = conn
        .query_row(&sql, params![&id], map_message_row)
        .map_err(|e| format!("Failed reading inserted message '{id}': {e}"))?;
    Ok((rec, false))
}

pub fn list_agent_messages_conn(
    conn: &Connection,
    recipient_agent_id: Option<&str>,
    root_agent_id: Option<&str>,
    task_id: Option<&str>,
    delivery_state: Option<&str>,
    limit: usize,
) -> Result<Vec<AgentMessageRecord>, String> {
    let mut clauses = Vec::new();
    let mut vals = Vec::new();
    if let Some(r) = recipient_agent_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("recipient_agent_id = ?".to_string());
        vals.push(sanitize_runtime_id("recipientAgentId", r)?);
    }
    if let Some(rt) = root_agent_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("root_agent_id = ?".to_string());
        vals.push(sanitize_runtime_id("rootAgentId", rt)?);
    }
    if let Some(t) = task_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("task_id = ?".to_string());
        vals.push(sanitize_runtime_id("taskId", t)?);
    }
    if let Some(st) = delivery_state.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("delivery_state = ?".to_string());
        vals.push(st.to_string());
    }
    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };
    let cap = limit.clamp(1, 200);
    let sql = format!(
        "SELECT {MESSAGE_SELECT_COLS} FROM agent_messages {where_sql} ORDER BY created_at ASC LIMIT {cap}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing agent_messages query: {e}"))?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_message_row)
        .map_err(|e| format!("Failed querying agent_messages: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding agent_messages: {e}"))?;
    Ok(rows)
}

pub fn transition_agent_message_state_conn(
    conn: &Connection,
    message_id: &str,
    action: &str,
    error_detail: Option<&str>,
) -> Result<AgentMessageRecord, String> {
    let id = sanitize_runtime_id("messageId", message_id)?;
    let now_iso = current_utc_iso();
    let changed = match action {
        "deliver" => conn.execute(
            "UPDATE agent_messages
             SET delivery_state = 'delivered',
                 delivered_at = COALESCE(delivered_at, ?1)
             WHERE id = ?2 AND delivery_state IN ('pending', 'failed')",
            params![&now_iso, &id],
        ),
        "ack" => conn.execute(
            "UPDATE agent_messages
             SET delivery_state = 'acknowledged',
                 delivered_at = COALESCE(delivered_at, ?1),
                 acknowledged_at = COALESCE(acknowledged_at, ?1)
             WHERE id = ?2 AND delivery_state IN ('pending', 'delivered')",
            params![&now_iso, &id],
        ),
        "retry" => conn.execute(
            "UPDATE agent_messages
             SET delivery_state = 'pending',
                 retry_count = retry_count + 1,
                 error_detail = ?1
             WHERE id = ?2 AND delivery_state IN ('pending', 'failed')",
            params![error_detail, &id],
        ),
        "fail" => conn.execute(
            "UPDATE agent_messages
             SET delivery_state = 'failed',
                 error_detail = ?1
             WHERE id = ?2 AND delivery_state IN ('pending', 'delivered')",
            params![error_detail, &id],
        ),
        _ => return Err(format!("Unsupported message transition action '{action}'")),
    }
    .map_err(|e| format!("Failed transitioning agent_message '{id}': {e}"))?;

    if changed == 0 {
        return Err(format!(
            "Message '{id}' not found or invalid state for action '{action}'"
        ));
    }
    let sql = format!("SELECT {MESSAGE_SELECT_COLS} FROM agent_messages WHERE id = ?1 LIMIT 1");
    conn.query_row(&sql, params![&id], map_message_row)
        .map_err(|e| format!("Failed reading updated message '{id}': {e}"))
}

// ---------- Workspace Leases & Scope Conflict Detection ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLeaseRecord {
    pub id: String,
    pub workspace_root: String,
    pub worktree_path: Option<String>,
    pub branch_name: Option<String>,
    pub activation_id: Option<String>,
    pub agent_id: String,
    pub task_id: Option<String>,
    pub lease_mode: String,
    pub write_scope_json: String,
    pub status: String,
    pub acquired_at: String,
    pub released_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcquireWorkspaceLeaseInput {
    #[serde(default)]
    pub id: Option<String>,
    pub workspace_root: String,
    #[serde(default)]
    pub worktree_path: Option<String>,
    #[serde(default)]
    pub branch_name: Option<String>,
    #[serde(default)]
    pub activation_id: Option<String>,
    pub agent_id: String,
    #[serde(default)]
    pub task_id: Option<String>,
    pub lease_mode: String,
    #[serde(default = "default_json_arr")]
    pub write_scope_json: String,
}

fn normalize_scope_rel(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn scopes_overlap(a_json: &str, b_json: &str) -> bool {
    let a_list: Vec<String> = serde_json::from_str(a_json).unwrap_or_default();
    let b_list: Vec<String> = serde_json::from_str(b_json).unwrap_or_default();
    if a_list.is_empty() || b_list.is_empty() {
        return true;
    }
    for ra in &a_list {
        let na = normalize_scope_rel(ra);
        for rb in &b_list {
            let nb = normalize_scope_rel(rb);
            if na.is_empty() || nb.is_empty() || na == "." || nb == "." {
                return true;
            }
            if na == nb
                || na.starts_with(&format!("{nb}/"))
                || nb.starts_with(&format!("{na}/"))
            {
                return true;
            }
        }
    }
    false
}

fn map_lease_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceLeaseRecord> {
    Ok(WorkspaceLeaseRecord {
        id: row.get(0)?,
        workspace_root: row.get(1)?,
        worktree_path: row.get(2)?,
        branch_name: row.get(3)?,
        activation_id: row.get(4)?,
        agent_id: row.get(5)?,
        task_id: row.get(6)?,
        lease_mode: row.get(7)?,
        write_scope_json: row.get(8)?,
        status: row.get(9)?,
        acquired_at: row.get(10)?,
        released_at: row.get(11)?,
    })
}

pub fn list_workspace_leases_conn(
    conn: &Connection,
    workspace_root: Option<&str>,
    status: Option<&str>,
) -> Result<Vec<WorkspaceLeaseRecord>, String> {
    let mut clauses = Vec::new();
    let mut vals = Vec::new();
    if let Some(ws) = workspace_root.map(str::trim).filter(|s| !s.is_empty()) {
        let canon = canonicalize_workspace_root(ws)
            .map(|c| c.display_root)
            .unwrap_or_else(|_| ws.to_string());
        clauses.push("workspace_root = ?".to_string());
        vals.push(canon);
    }
    if let Some(st) = status.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("status = ?".to_string());
        vals.push(st.to_string());
    }
    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };
    let sql = format!(
        "SELECT id, workspace_root, worktree_path, branch_name, activation_id,
                agent_id, task_id, lease_mode, write_scope_json, status,
                acquired_at, released_at
         FROM workspace_leases {where_sql} ORDER BY acquired_at DESC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing workspace_leases query: {e}"))?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_lease_row)
        .map_err(|e| format!("Failed querying workspace_leases: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding workspace_leases: {e}"))?;
    Ok(rows)
}

pub fn acquire_workspace_lease_conn(
    conn: &Connection,
    input: &AcquireWorkspaceLeaseInput,
) -> Result<WorkspaceLeaseRecord, String> {
    let mode = input.lease_mode.trim();
    if !ALLOWED_LEASE_MODES.contains(&mode) {
        return Err(format!("Unsupported lease_mode '{mode}'"));
    }
    let agent_id = sanitize_runtime_id("agentId", &input.agent_id)?;
    let canon_ws = canonicalize_workspace_root(&input.workspace_root)?.display_root;

    let active_leases = list_workspace_leases_conn(conn, Some(&canon_ws), Some("active"))?;
    for existing in &active_leases {
        if let (Some(req_act), Some(ex_act)) = (input.activation_id.as_deref(), existing.activation_id.as_deref()) {
            if req_act == ex_act {
                return Ok(existing.clone());
            }
        }
        match (mode, existing.lease_mode.as_str()) {
            ("read_only_shared", "exclusive_write") | ("exclusive_write", "read_only_shared") => {
                return Err(format!(
                    "Conflict: Workspace '{canon_ws}' has active lease '{}' ({})",
                    existing.id, existing.lease_mode
                ));
            }
            ("read_only_shared", _) => {}
            ("worktree_isolated", "worktree_isolated") => {
                if input.worktree_path.is_some() && input.worktree_path == existing.worktree_path {
                    return Err(format!(
                        "Conflict: Worktree path already leased by '{}'",
                        existing.id
                    ));
                }
            }
            ("worktree_isolated", _) | (_, "worktree_isolated") => {}
            ("exclusive_write", _) | (_, "exclusive_write") => {
                return Err(format!(
                    "Conflict: Workspace '{canon_ws}' write locked by active lease '{}' ({})",
                    existing.id, existing.lease_mode
                ));
            }
            ("scoped_write", "scoped_write")
                if scopes_overlap(&input.write_scope_json, &existing.write_scope_json) => {
                return Err(format!(
                    "Conflict: Scoped write paths overlap with active lease '{}'",
                    existing.id
                ));
            }
            _ => {}
        }
    }

    let now_iso = current_utc_iso();
    let id = match input.id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => sanitize_runtime_id("leaseId", raw)?,
        None => format!(
            "lease-{}",
            crate::phase6_store::sha256_hex(format!("{canon_ws}:{agent_id}:{now_iso}").as_bytes())
                .chars()
                .take(12)
                .collect::<String>()
        ),
    };
    conn.execute(
        "INSERT INTO workspace_leases (
            id, workspace_root, worktree_path, branch_name, activation_id,
            agent_id, task_id, lease_mode, write_scope_json, status, acquired_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', ?10)",
        params![
            &id,
            &canon_ws,
            &input.worktree_path,
            &input.branch_name,
            &input.activation_id,
            &agent_id,
            &input.task_id,
            mode,
            &input.write_scope_json,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting workspace_lease '{id}': {e}"))?;

    conn.query_row(
        "SELECT id, workspace_root, worktree_path, branch_name, activation_id,
                agent_id, task_id, lease_mode, write_scope_json, status,
                acquired_at, released_at
         FROM workspace_leases WHERE id = ?1 LIMIT 1",
        params![&id],
        map_lease_row,
    )
    .map_err(|e| format!("Failed reading inserted workspace_lease '{id}': {e}"))
}

pub fn release_workspace_lease_conn(
    conn: &Connection,
    lease_id: &str,
    next_status: Option<&str>,
) -> Result<WorkspaceLeaseRecord, String> {
    let id = sanitize_runtime_id("leaseId", lease_id)?;
    let status = next_status
        .map(str::trim)
        .filter(|s| matches!(*s, "released" | "cleaned" | "orphaned"))
        .unwrap_or("released");
    let now_iso = current_utc_iso();
    let changed = conn
        .execute(
            "UPDATE workspace_leases
             SET status = ?1, released_at = COALESCE(released_at, ?2)
             WHERE id = ?3",
            params![status, &now_iso, &id],
        )
        .map_err(|e| format!("Failed releasing workspace_lease '{id}': {e}"))?;
    if changed == 0 {
        return Err(format!("Workspace lease '{id}' not found"));
    }
    conn.query_row(
        "SELECT id, workspace_root, worktree_path, branch_name, activation_id,
                agent_id, task_id, lease_mode, write_scope_json, status,
                acquired_at, released_at
         FROM workspace_leases WHERE id = ?1 LIMIT 1",
        params![&id],
        map_lease_row,
    )
    .map_err(|e| format!("Failed reading released workspace_lease '{id}': {e}"))
}

// ---------- Usage Ledger & CLI Quota Snapshots ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageLedgerRecord {
    pub id: String,
    pub source_kind: String,
    pub provider_id: String,
    pub adapter_id: Option<String>,
    pub model: Option<String>,
    pub agent_id: Option<String>,
    pub activation_id: Option<String>,
    pub session_id: Option<String>,
    pub task_id: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub cached_tokens: Option<i64>,
    pub cache_write_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub cost_usd: Option<f64>,
    pub billing_source: String,
    pub estimated: bool,
    pub metadata_json: String,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordUsageInput {
    #[serde(default)]
    pub id: Option<String>,
    pub source_kind: String,
    pub provider_id: String,
    #[serde(default)]
    pub adapter_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub activation_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub input_tokens: Option<i64>,
    #[serde(default)]
    pub output_tokens: Option<i64>,
    #[serde(default)]
    pub reasoning_tokens: Option<i64>,
    #[serde(default)]
    pub cached_tokens: Option<i64>,
    #[serde(default)]
    pub cache_write_tokens: Option<i64>,
    #[serde(default)]
    pub total_tokens: Option<i64>,
    #[serde(default)]
    pub cost_usd: Option<f64>,
    pub billing_source: String,
    #[serde(default)]
    pub estimated: bool,
    #[serde(default = "default_json_obj")]
    pub metadata_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CliQuotaSnapshotRecord {
    pub provider_key: String,
    pub measurement_kind: String,
    pub payload_json: String,
    pub freshness_status: String,
    pub error_detail: Option<String>,
    pub fetched_at: String,
    pub expires_at: Option<String>,
}

pub fn record_usage_conn(
    conn: &Connection,
    input: &RecordUsageInput,
    known_secrets: &[String],
) -> Result<UsageLedgerRecord, String> {
    let source_kind = input.source_kind.trim();
    if !matches!(
        source_kind,
        "gateway_api" | "cli_session" | "voice_stt" | "voice_tts" | "subagent_run"
    ) {
        return Err(format!("Unsupported usage source_kind '{source_kind}'"));
    }
    let now_iso = current_utc_iso();
    let id = match input.id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => sanitize_runtime_id("usageId", raw)?,
        None => format!(
            "usg-{}",
            crate::phase6_store::sha256_hex(
                format!("{source_kind}:{}:{now_iso}:{}", input.provider_id, std::process::id())
                    .as_bytes()
            )
            .chars()
            .take(14)
            .collect::<String>()
        ),
    };
    let (meta_redacted, _) = redact_and_cap_event_payload(&input.metadata_json, known_secrets, false);

    conn.execute(
        "INSERT INTO usage_ledger (
            id, source_kind, provider_id, adapter_id, model, agent_id,
            activation_id, session_id, task_id,
            input_tokens, output_tokens, reasoning_tokens, cached_tokens, cache_write_tokens, total_tokens,
            cost_usd, billing_source, estimated, metadata_json, occurred_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
        params![
            &id,
            source_kind,
            input.provider_id.trim(),
            &input.adapter_id,
            &input.model,
            &input.agent_id,
            &input.activation_id,
            &input.session_id,
            &input.task_id,
            &input.input_tokens,
            &input.output_tokens,
            &input.reasoning_tokens,
            &input.cached_tokens,
            &input.cache_write_tokens,
            &input.total_tokens,
            &input.cost_usd,
            input.billing_source.trim(),
            if input.estimated { 1_i64 } else { 0_i64 },
            &meta_redacted,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting usage_ledger '{id}': {e}"))?;

    Ok(UsageLedgerRecord {
        id,
        source_kind: source_kind.to_string(),
        provider_id: input.provider_id.trim().to_string(),
        adapter_id: input.adapter_id.clone(),
        model: input.model.clone(),
        agent_id: input.agent_id.clone(),
        activation_id: input.activation_id.clone(),
        session_id: input.session_id.clone(),
        task_id: input.task_id.clone(),
        input_tokens: input.input_tokens,
        output_tokens: input.output_tokens,
        reasoning_tokens: input.reasoning_tokens,
        cached_tokens: input.cached_tokens,
        cache_write_tokens: input.cache_write_tokens,
        total_tokens: input.total_tokens,
        cost_usd: input.cost_usd,
        billing_source: input.billing_source.trim().to_string(),
        estimated: input.estimated,
        metadata_json: meta_redacted,
        occurred_at: now_iso,
    })
}

pub fn list_usage_ledger_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    source_kind: Option<&str>,
    limit: usize,
) -> Result<Vec<UsageLedgerRecord>, String> {
    let mut clauses = Vec::new();
    let mut vals = Vec::new();
    if let Some(a) = agent_id.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("agent_id = ?".to_string());
        vals.push(a.to_string());
    }
    if let Some(sk) = source_kind.map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push("source_kind = ?".to_string());
        vals.push(sk.to_string());
    }
    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };
    let cap = limit.clamp(1, 500);
    let sql = format!(
        "SELECT id, source_kind, provider_id, adapter_id, model, agent_id,
                activation_id, session_id, task_id,
                input_tokens, output_tokens, reasoning_tokens, cached_tokens, cache_write_tokens, total_tokens,
                cost_usd, billing_source, estimated, metadata_json, occurred_at
         FROM usage_ledger {where_sql} ORDER BY occurred_at DESC LIMIT {cap}"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing usage_ledger query: {e}"))?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(refs.as_slice(), |row| {
            Ok(UsageLedgerRecord {
                id: row.get(0)?,
                source_kind: row.get(1)?,
                provider_id: row.get(2)?,
                adapter_id: row.get(3)?,
                model: row.get(4)?,
                agent_id: row.get(5)?,
                activation_id: row.get(6)?,
                session_id: row.get(7)?,
                task_id: row.get(8)?,
                input_tokens: row.get(9)?,
                output_tokens: row.get(10)?,
                reasoning_tokens: row.get(11)?,
                cached_tokens: row.get(12)?,
                cache_write_tokens: row.get(13)?,
                total_tokens: row.get(14)?,
                cost_usd: row.get(15)?,
                billing_source: row.get(16)?,
                estimated: row.get::<_, i64>(17)? != 0,
                metadata_json: row.get(18)?,
                occurred_at: row.get(19)?,
            })
        })
        .map_err(|e| format!("Failed querying usage_ledger: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding usage_ledger: {e}"))?;
    Ok(rows)
}

pub fn upsert_cli_quota_snapshot_conn(
    conn: &Connection,
    rec: &CliQuotaSnapshotRecord,
    known_secrets: &[String],
) -> Result<CliQuotaSnapshotRecord, String> {
    let key = sanitize_runtime_id("providerKey", &rec.provider_key)?;
    let (payload, _) = redact_and_cap_event_payload(&rec.payload_json, known_secrets, false);
    let fetched = if rec.fetched_at.trim().is_empty() {
        current_utc_iso()
    } else {
        rec.fetched_at.trim().to_string()
    };
    conn.execute(
        "INSERT INTO cli_quota_snapshots (
            provider_key, measurement_kind, payload_json, freshness_status,
            error_detail, fetched_at, expires_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(provider_key) DO UPDATE SET
            measurement_kind = excluded.measurement_kind,
            payload_json = excluded.payload_json,
            freshness_status = excluded.freshness_status,
            error_detail = excluded.error_detail,
            fetched_at = excluded.fetched_at,
            expires_at = excluded.expires_at",
        params![
            &key,
            rec.measurement_kind.trim(),
            &payload,
            rec.freshness_status.trim(),
            &rec.error_detail,
            &fetched,
            &rec.expires_at,
        ],
    )
    .map_err(|e| format!("Failed upserting cli_quota_snapshot '{key}': {e}"))?;

    Ok(CliQuotaSnapshotRecord {
        provider_key: key,
        measurement_kind: rec.measurement_kind.trim().to_string(),
        payload_json: payload,
        freshness_status: rec.freshness_status.trim().to_string(),
        error_detail: rec.error_detail.clone(),
        fetched_at: fetched,
        expires_at: rec.expires_at.clone(),
    })
}

pub fn list_cli_quota_snapshots_conn(conn: &Connection) -> Result<Vec<CliQuotaSnapshotRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT provider_key, measurement_kind, payload_json, freshness_status,
                    error_detail, fetched_at, expires_at
             FROM cli_quota_snapshots ORDER BY provider_key ASC",
        )
        .map_err(|e| format!("Failed preparing cli_quota_snapshots query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(CliQuotaSnapshotRecord {
                provider_key: row.get(0)?,
                measurement_kind: row.get(1)?,
                payload_json: row.get(2)?,
                freshness_status: row.get(3)?,
                error_detail: row.get(4)?,
                fetched_at: row.get(5)?,
                expires_at: row.get(6)?,
            })
        })
        .map_err(|e| format!("Failed querying cli_quota_snapshots: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding cli_quota_snapshots: {e}"))?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations::{
        apply_migrations_up_to, apply_pending_migrations, reconcile_stale_runtime_state_conn,
        upsert_runtime_agent_conn, upsert_task_conn, RuntimeAgentRecord, TaskRecord,
        LATEST_SCHEMA_VERSION,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_db_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p7_{label}_{}_{nanos}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn seed_v1_schema(conn: &Connection) {
        conn.execute_batch(
            "CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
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
             INSERT INTO workspaces VALUES ('default', 'starter', 'atelier-starter-v1', '1.0.0', 2, 293, '{\"items\":[]}', 'chk293', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
             INSERT INTO app_settings VALUES ('atelier.qualityTier.v1', 'high', '2026-01-01T00:00:00Z');",
        )
        .expect("seed v1");
    }

    fn seed_agent(conn: &Connection, id: &str, role: &str, ws: &str) {
        upsert_runtime_agent_conn(
            conn,
            &RuntimeAgentRecord {
                id: id.to_string(),
                display_name: id.to_string(),
                role: role.to_string(),
                goal: "Test".to_string(),
                department: None,
                runtime_adapter: "gateway_api".to_string(),
                provider_id: None,
                model_preference: None,
                effort_preference: None,
                workspace_root: ws.to_string(),
                isolation_mode: "host_supervised".to_string(),
                state: "ready".to_string(),
                desk_item_id: None,
                parent_agent_id: None,
                policy_profile: "{}".to_string(),
                budget_profile: "{}".to_string(),
                last_transition_reason: None,
                created_at: "2026-12-15T00:00:00Z".to_string(),
                updated_at: "2026-12-15T00:00:00Z".to_string(),
            },
        )
        .expect("seed agent");
    }

    #[test]
    fn upgrades_from_v1_through_v6_to_v7_preserving_starter_data() {
        const { assert!(LATEST_SCHEMA_VERSION >= 7) };
        for start_ver in [1_i64, 2, 3, 4, 5, 6] {
            let dir = make_temp_db_dir(&format!("mig_v{start_ver}"));
            let db_path = dir.join("atelieros.db");
            {
                let mut conn = Connection::open(&db_path).expect("open db");
                seed_v1_schema(&conn);
                if start_ver >= 2 {
                    let r = apply_migrations_up_to(&db_path, &mut conn, start_ver, "2026-06-01T00:00:00Z")
                        .expect("partial migration");
                    assert_eq!(r.current_version, start_ver);
                }
                let report = apply_pending_migrations(&db_path, &mut conn, "2026-12-15T00:00:00Z")
                    .expect("upgrade to latest");
                assert_eq!(report.current_version, LATEST_SCHEMA_VERSION);
                assert!(report.applied_versions.contains(&7));

                let item_count: i64 = conn
                    .query_row("SELECT item_count FROM workspaces WHERE workspace_id = 'default'", [], |r| r.get(0))
                    .expect("starter preserved");
                assert_eq!(item_count, 293);
                for tbl in [
                    "role_profiles",
                    "subagent_activations",
                    "agent_messages",
                    "workspace_leases",
                    "usage_ledger",
                    "cli_quota_snapshots",
                ] {
                    assert!(table_exists(&conn, tbl).unwrap(), "missing table {tbl}");
                }
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn root_ceo_idempotency_depth_limits_mailbox_claims_leases_and_reconcile() {
        let dir = make_temp_db_dir("core_p7");
        let db_path = dir.join("atelieros.db");
        let ws = dir.join("repo");
        let _ = fs::create_dir_all(&ws);
        {
            let mut conn = Connection::open(&db_path).expect("open db");
            seed_v1_schema(&conn);
            apply_pending_migrations(&db_path, &mut conn, "2026-12-15T00:00:00Z").expect("v7");

            let profiles = seed_default_role_profiles_conn(&conn).expect("seed profiles");
            assert!(profiles.len() >= 5);

            // Root CEO ensured idempotently across repeated calls
            let ceo1 = ensure_root_ceo_agent_conn(
                &conn,
                &EnsureRootCeoInput {
                    preferred_id: None,
                    display_name: Some("Atelier CEO".to_string()),
                    runtime_adapter: Some("gateway_api".to_string()),
                    provider_id: None,
                    model_preference: None,
                    workspace_root: ws.display().to_string(),
                    desk_item_id: Some("ceo_desk_1".to_string()),
                    delegation_policy_json: None,
                    usage_budget_json: None,
                },
            )
            .expect("ceo1");
            let ceo2 = ensure_root_ceo_agent_conn(
                &conn,
                &EnsureRootCeoInput {
                    preferred_id: Some("other-ceo".to_string()),
                    display_name: Some("Duplicate CEO".to_string()),
                    runtime_adapter: None,
                    provider_id: None,
                    model_preference: None,
                    workspace_root: ws.display().to_string(),
                    desk_item_id: None,
                    delegation_policy_json: None,
                    usage_budget_json: None,
                },
            )
            .expect("ceo2");
            assert_eq!(ceo1.agent_id, ceo2.agent_id);
            assert!(ceo2.is_root);

            seed_agent(&conn, "child-a", "researcher", &ws.display().to_string());
            seed_agent(&conn, "child-b", "engineer", &ws.display().to_string());
            seed_agent(&conn, "grandchild-c", "tester", &ws.display().to_string());
            seed_agent(&conn, "rogue-other-root", "ceo", &ws.display().to_string());
            set_agent_hierarchy_conn(
                &conn,
                &SetAgentHierarchyInput {
                    agent_id: "rogue-other-root".to_string(),
                    is_root: Some(true),
                    parent_agent_id: None,
                    root_agent_id: Some("rogue-other-root".to_string()),
                    depth: Some(0),
                    role_profile_id: None,
                    delegation_policy_json: None,
                    usage_budget_json: None,
                },
            )
            .expect("set rogue root");

            let task = upsert_task_conn(
                &conn,
                &TaskRecord {
                    id: "task-p7-1".to_string(),
                    title: "Audit repo".to_string(),
                    description: "Check security".to_string(),
                    acceptance_criteria: None,
                    owner_agent_id: None,
                    parent_task_id: None,
                    priority: 1,
                    status: "todo".to_string(),
                    execution_mode: "direct".to_string(),
                    dependencies_json: "[]".to_string(),
                    artifacts_json: "[]".to_string(),
                    verification_json: "{}".to_string(),
                    result_summary: None,
                    project_workspace: Some(ws.display().to_string()),
                    model_override: None,
                    checkpoint_thread_id: None,
                    latest_run_id: None,
                    created_source: "ceo".to_string(),
                    error_summary: None,
                    reviewed_at: None,
                    created_at: "2026-12-15T00:00:00Z".to_string(),
                    updated_at: "2026-12-15T00:00:00Z".to_string(),
                    completed_at: None,
                },
            )
            .expect("task");

            // Idempotent activation creation + depth enforcement
            let (act1, dedup1) = create_subagent_activation_conn(
                &conn,
                &CreateActivationInput {
                    activation_id: Some("act-1".to_string()),
                    idempotency_key: Some("idem-act-1".to_string()),
                    child_agent_id: "child-a".to_string(),
                    parent_agent_id: ceo1.agent_id.clone(),
                    root_agent_id: Some(ceo1.agent_id.clone()),
                    parent_activation_id: None,
                    team_id: Some("team-alpha".to_string()),
                    role_profile_id: Some("researcher".to_string()),
                    provider_adapter: "gateway_api".to_string(),
                    model_resolved: None,
                    task_id: Some(task.id.clone()),
                    run_id: None,
                    session_id: None,
                    workspace_id: None,
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    write_scope_json: "[]".to_string(),
                    capability_snapshot_digest: None,
                    initial_status: Some("queued".to_string()),
                },
            )
            .expect("create act1");
            assert!(!dedup1);
            assert_eq!(act1.depth, 1);

            let (act1_dup, dedup2) = create_subagent_activation_conn(
                &conn,
                &CreateActivationInput {
                    activation_id: Some("act-1-ignored".to_string()),
                    idempotency_key: Some("idem-act-1".to_string()),
                    child_agent_id: "child-a".to_string(),
                    parent_agent_id: ceo1.agent_id.clone(),
                    root_agent_id: None,
                    parent_activation_id: None,
                    team_id: None,
                    role_profile_id: None,
                    provider_adapter: "gateway_api".to_string(),
                    model_resolved: None,
                    task_id: Some(task.id.clone()),
                    run_id: None,
                    session_id: None,
                    workspace_id: None,
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    write_scope_json: "[]".to_string(),
                    capability_snapshot_digest: None,
                    initial_status: None,
                },
            )
            .expect("dedup act1");
            assert!(dedup2);
            assert_eq!(act1_dup.activation_id, "act-1");

            // Depth 2 blocked when maxSpawnDepth=1 (default)
            let depth_err = create_subagent_activation_conn(
                &conn,
                &CreateActivationInput {
                    activation_id: Some("act-deep".to_string()),
                    idempotency_key: None,
                    child_agent_id: "grandchild-c".to_string(),
                    parent_agent_id: "child-a".to_string(),
                    root_agent_id: None,
                    parent_activation_id: Some("act-1".to_string()),
                    team_id: None,
                    role_profile_id: None,
                    provider_adapter: "gateway_api".to_string(),
                    model_resolved: None,
                    task_id: None,
                    run_id: None,
                    session_id: None,
                    workspace_id: None,
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    write_scope_json: "[]".to_string(),
                    capability_snapshot_digest: None,
                    initial_status: None,
                },
            )
            .unwrap_err();
            assert!(depth_err.contains("maxSpawnDepth=1"), "{depth_err}");

            // Optimistic claim race protection
            let claimed = claim_task_conn(
                &conn,
                &ClaimTaskInput {
                    task_id: task.id.clone(),
                    activation_id: "act-1".to_string(),
                    agent_id: "child-a".to_string(),
                    expected_revision: 1,
                    lease_expires_at: None,
                },
            )
            .expect("claim task");
            assert_eq!(claimed.revision, 2);
            let race_err = claim_task_conn(
                &conn,
                &ClaimTaskInput {
                    task_id: task.id.clone(),
                    activation_id: "act-other".to_string(),
                    agent_id: "child-b".to_string(),
                    expected_revision: 1,
                    lease_expires_at: None,
                },
            )
            .unwrap_err();
            assert!(race_err.contains("Conflict:"), "{race_err}");

            // Mailbox ancestry & cross-tree isolation + secret redaction
            let (act2, _) = create_subagent_activation_conn(
                &conn,
                &CreateActivationInput {
                    activation_id: Some("act-2".to_string()),
                    idempotency_key: None,
                    child_agent_id: "child-b".to_string(),
                    parent_agent_id: ceo1.agent_id.clone(),
                    root_agent_id: Some(ceo1.agent_id.clone()),
                    parent_activation_id: None,
                    team_id: Some("team-alpha".to_string()),
                    role_profile_id: Some("engineer".to_string()),
                    provider_adapter: "gateway_api".to_string(),
                    model_resolved: None,
                    task_id: None,
                    run_id: None,
                    session_id: None,
                    workspace_id: None,
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    write_scope_json: "[\"src/auth\"]".to_string(),
                    capability_snapshot_digest: None,
                    initial_status: Some("queued".to_string()),
                },
            )
            .expect("create act2");
            assert_eq!(act2.depth, 1);

            let (msg1, msg_dedup) = send_agent_message_conn(
                &conn,
                &SendAgentMessageInput {
                    id: None,
                    idempotency_key: Some("idem-msg-1".to_string()),
                    team_id: Some("team-alpha".to_string()),
                    root_agent_id: ceo1.agent_id.clone(),
                    sender_agent_id: "child-a".to_string(),
                    recipient_agent_id: "child-b".to_string(),
                    task_id: Some(task.id.clone()),
                    activation_id: Some("act-1".to_string()),
                    in_reply_to: None,
                    message_type: "task_handoff".to_string(),
                    payload_json: "{\"note\":\"Found key sk-live-secret12345678901234567890\"}".to_string(),
                    hops: Some(0),
                },
                &["sk-live-secret12345678901234567890".to_string()],
            )
            .expect("sibling message");
            assert!(!msg_dedup);
            assert!(!msg1.payload_json.contains("sk-live-secret12345678901234567890"));

            let cross_err = send_agent_message_conn(
                &conn,
                &SendAgentMessageInput {
                    id: None,
                    idempotency_key: None,
                    team_id: None,
                    root_agent_id: ceo1.agent_id.clone(),
                    sender_agent_id: "child-a".to_string(),
                    recipient_agent_id: "rogue-other-root".to_string(),
                    task_id: None,
                    activation_id: None,
                    in_reply_to: None,
                    message_type: "direct_message".to_string(),
                    payload_json: "{\"hello\":1}".to_string(),
                    hops: None,
                },
                &[],
            )
            .unwrap_err();
            assert!(cross_err.contains("Cross-tree message blocked"), "{cross_err}");

            // Scoped workspace lease overlap blocking
            let lease1 = acquire_workspace_lease_conn(
                &conn,
                &AcquireWorkspaceLeaseInput {
                    id: Some("lease-1".to_string()),
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    branch_name: None,
                    activation_id: Some("act-2".to_string()),
                    agent_id: "child-b".to_string(),
                    task_id: Some(task.id.clone()),
                    lease_mode: "scoped_write".to_string(),
                    write_scope_json: "[\"src/auth\"]".to_string(),
                },
            )
            .expect("lease1");
            assert_eq!(lease1.status, "active");

            let overlap_err = acquire_workspace_lease_conn(
                &conn,
                &AcquireWorkspaceLeaseInput {
                    id: Some("lease-2".to_string()),
                    workspace_root: ws.display().to_string(),
                    worktree_path: None,
                    branch_name: None,
                    activation_id: Some("act-1".to_string()),
                    agent_id: "child-a".to_string(),
                    task_id: None,
                    lease_mode: "scoped_write".to_string(),
                    write_scope_json: "[\"src/auth/login.ts\"]".to_string(),
                },
            )
            .unwrap_err();
            assert!(overlap_err.contains("Conflict:"), "{overlap_err}");

            // Transition activation to running then reconcile on restart
            transition_subagent_activation_conn(
                &conn,
                &TransitionActivationInput {
                    activation_id: "act-2".to_string(),
                    next_status: "starting".to_string(),
                    exit_reason: None,
                    result_json: None,
                    usage_json: None,
                    run_id: None,
                    session_id: None,
                    worktree_path: None,
                    capability_snapshot_digest: None,
                },
            )
            .expect("starting");
            transition_subagent_activation_conn(
                &conn,
                &TransitionActivationInput {
                    activation_id: "act-2".to_string(),
                    next_status: "running".to_string(),
                    exit_reason: None,
                    result_json: None,
                    usage_json: None,
                    run_id: None,
                    session_id: None,
                    worktree_path: None,
                    capability_snapshot_digest: None,
                },
            )
            .expect("running");

            let live = HashSet::new();
            reconcile_stale_runtime_state_conn(&mut conn, &live, "2026-12-15T01:00:00Z", &[])
                .expect("reconcile");
            let act2_after = get_subagent_activation_conn(&conn, "act-2")
                .expect("read")
                .expect("present");
            assert_eq!(act2_after.status, "interrupted");
            assert_eq!(
                act2_after.exit_reason.as_deref(),
                Some("reconciled_after_restart")
            );
            let leases_after = list_workspace_leases_conn(&conn, Some(&ws.display().to_string()), Some("orphaned"))
                .expect("orphaned leases");
            assert_eq!(leases_after.len(), 1);

            // Usage ledger & CLI quota snapshots
            let u = record_usage_conn(
                &conn,
                &RecordUsageInput {
                    id: None,
                    source_kind: "gateway_api".to_string(),
                    provider_id: "openai".to_string(),
                    adapter_id: Some("gateway_api".to_string()),
                    model: Some("gpt-4o-mini".to_string()),
                    agent_id: Some(ceo1.agent_id.clone()),
                    activation_id: None,
                    session_id: None,
                    task_id: None,
                    input_tokens: Some(120),
                    output_tokens: Some(45),
                    reasoning_tokens: None,
                    cached_tokens: Some(20),
                    cache_write_tokens: None,
                    total_tokens: Some(165),
                    cost_usd: Some(0.0012),
                    billing_source: "gateway_api".to_string(),
                    estimated: false,
                    metadata_json: "{}".to_string(),
                },
                &[],
            )
            .expect("usage record");
            assert_eq!(u.total_tokens, Some(165));
            let snap = upsert_cli_quota_snapshot_conn(
                &conn,
                &CliQuotaSnapshotRecord {
                    provider_key: "agy".to_string(),
                    measurement_kind: "provider_plan_quota".to_string(),
                    payload_json: "{\"remaining\":0.36}".to_string(),
                    freshness_status: "fresh".to_string(),
                    error_detail: None,
                    fetched_at: "2026-12-15T00:00:00Z".to_string(),
                    expires_at: None,
                },
                &[],
            )
            .expect("quota snapshot");
            assert_eq!(snap.provider_key, "agy");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
