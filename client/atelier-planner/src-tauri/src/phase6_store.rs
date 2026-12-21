use std::collections::HashSet;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::migrations::{
    append_execution_event_conn, build_fts5_prefix_query, current_utc_iso, escape_like_pattern,
    fnv1a_64_hex, sanitize_runtime_id, sqlite_fts5_available, table_exists, ExecutionEventInput,
};
use crate::runtime_supervisor::workspace::canonicalize_workspace_root;

pub const ALLOWED_MEMORY_SCOPES: &[&str] = &["user_global", "project", "agent_private", "shared"];
pub const ALLOWED_MEMORY_CATEGORIES: &[&str] = &[
    "user_preference",
    "project_fact",
    "architecture_decision",
    "technical_convention",
    "environment_knowledge",
    "workflow_lesson",
    "troubleshooting_knowledge",
    "agent_operating_knowledge",
    "explicit_instruction",
];
pub const ALLOWED_MEMORY_SOURCE_TYPES: &[&str] = &[
    "explicit_user_instruction",
    "completed_task",
    "execution_event",
    "agent_proposal",
    "consolidation",
    "manual_edit",
];
pub const ALLOWED_MEMORY_TRUST_CLASSES: &[&str] =
    &["user_authored", "verified_task", "agent_approved"];

/// Pure-Rust FIPS 180-4 SHA-256 raw 32-byte digest matching Python `hashlib.sha256`.
pub fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let (chunks, _) = padded.as_chunks::<64>();
    for chunk in chunks {
        let mut w = [0_u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut raw = [0_u8; 32];
    for (i, word) in h.iter().enumerate() {
        raw[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    raw
}

/// Pure-Rust FIPS 180-4 SHA-256 hex digest matching Python `hashlib.sha256`.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for b in sha256_bytes(data) {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn normalize_memory_text(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn compute_memory_normalized_hash(category: &str, title: &str, content: &str) -> String {
    let payload = format!(
        "{}\n{}\n{}",
        category.trim().to_ascii_lowercase(),
        normalize_memory_text(title).to_ascii_lowercase(),
        normalize_memory_text(content)
    );
    sha256_hex(payload.as_bytes())
}

#[allow(clippy::too_many_arguments)]
pub fn compute_candidate_change_digest(
    operation: &str,
    target_memory_id: Option<&str>,
    target_revision: Option<i64>,
    target_hash: Option<&str>,
    scope_type: &str,
    scope_id: &str,
    category: &str,
    normalized_hash: &str,
) -> String {
    let payload = format!(
        "{}|{}|{}|{}|{}|{}|{}|{}",
        operation.trim(),
        target_memory_id.unwrap_or(""),
        target_revision.map(|r| r.to_string()).unwrap_or_default(),
        target_hash.unwrap_or(""),
        scope_type.trim(),
        scope_id.trim(),
        category.trim(),
        normalized_hash.trim(),
    );
    sha256_hex(payload.as_bytes())
}

pub fn derive_project_scope_id(project_workspace: &str) -> Result<String, String> {
    let trimmed = project_workspace.trim();
    if trimmed.is_empty() {
        return Err("project_workspace cannot be empty".to_string());
    }
    if trimmed.starts_with("ws_") && trimmed.len() <= 64 {
        return sanitize_runtime_id("projectScopeId", trimmed);
    }
    let normalized = match canonicalize_workspace_root(trimmed) {
        Ok(canon) => canon.display_root,
        Err(_) => trimmed.replace('\\', "/").to_ascii_lowercase(),
    };
    let clean = normalized
        .trim_end_matches(['/', '\\'])
        .replace('\\', "/")
        .to_ascii_lowercase();
    let digest = sha256_hex(clean.as_bytes());
    Ok(format!("ws_{}", &digest[..16]))
}

pub fn validate_mcp_secret_ref(secret_ref: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = secret_ref else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > 128
        || trimmed.chars().any(char::is_whitespace)
        || !trimmed.starts_with("atelier:mcp:")
    {
        return Err(
            "secret_ref must be an opaque 'atelier:mcp:<id>' vault reference, never a raw token"
                .to_string(),
        );
    }
    Ok(Some(trimmed.to_string()))
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCallerContext {
    pub caller_agent_id: Option<String>,
    pub project_workspace: Option<String>,
    pub project_scope_id: Option<String>,
    #[serde(default)]
    pub is_human_caller: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecord {
    pub id: String,
    pub scope_type: String,
    pub scope_id: String,
    pub owner_agent_id: Option<String>,
    pub category: String,
    pub title: String,
    pub content: String,
    pub normalized_hash: String,
    pub source_type: String,
    pub source_id: String,
    pub created_by: String,
    pub review_status: String,
    pub sensitivity: String,
    pub trust_class: String,
    pub superseded_by: Option<String>,
    pub revision: i64,
    pub expires_at: Option<String>,
    pub last_accessed_at: Option<String>,
    pub last_verified_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMemoryInput {
    pub id: Option<String>,
    pub scope_type: String,
    pub scope_id: Option<String>,
    pub project_workspace: Option<String>,
    pub owner_agent_id: Option<String>,
    pub category: String,
    pub title: String,
    pub content: String,
    pub source_type: String,
    pub source_id: String,
    pub created_by: String,
    pub sensitivity: Option<String>,
    pub trust_class: Option<String>,
    pub expires_at: Option<String>,
    pub reason: Option<String>,
    pub candidate_id: Option<String>,
    #[serde(default)]
    pub caller: MemoryCallerContext,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MutateMemoryInput {
    pub memory_id: String,
    pub operation: String,
    pub expected_revision: Option<i64>,
    pub expected_hash: Option<String>,
    pub title: Option<String>,
    pub content: Option<String>,
    pub category: Option<String>,
    pub superseded_by_new_title: Option<String>,
    pub superseded_by_new_content: Option<String>,
    pub superseded_by_id: Option<String>,
    pub source_type: Option<String>,
    pub source_id: Option<String>,
    pub actor_id: String,
    pub reason: Option<String>,
    pub expires_at: Option<String>,
    #[serde(default)]
    pub caller: MemoryCallerContext,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRevisionRecord {
    pub id: String,
    pub memory_id: String,
    pub revision: i64,
    pub operation: String,
    pub previous_hash: Option<String>,
    pub new_hash: String,
    pub title: String,
    pub content: String,
    pub actor_id: String,
    pub reason: Option<String>,
    pub candidate_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCandidateRecord {
    pub id: String,
    pub target_memory_id: Option<String>,
    pub target_revision: Option<i64>,
    pub target_hash: Option<String>,
    pub operation: String,
    pub scope_type: String,
    pub scope_id: String,
    pub category: String,
    pub title: String,
    pub proposed_content: String,
    pub normalized_hash: String,
    pub change_digest: String,
    pub source_type: String,
    pub source_id: String,
    pub proposer_agent_id: String,
    pub extraction_confidence: f64,
    pub security_scan_status: String,
    pub security_findings_json: String,
    pub status: String,
    pub decided_by: Option<String>,
    pub decision_reason: Option<String>,
    pub expires_at: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageMemoryCandidateInput {
    pub id: Option<String>,
    pub target_memory_id: Option<String>,
    pub target_revision: Option<i64>,
    pub target_hash: Option<String>,
    pub operation: String,
    pub scope_type: String,
    pub scope_id: Option<String>,
    pub project_workspace: Option<String>,
    pub category: String,
    pub title: String,
    pub proposed_content: String,
    pub source_type: String,
    pub source_id: String,
    pub proposer_agent_id: String,
    #[serde(default)]
    pub extraction_confidence: f64,
    pub security_scan_status: Option<String>,
    pub security_findings_json: Option<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecideMemoryCandidateInput {
    pub candidate_id: String,
    pub decision: String,
    pub decided_by: String,
    pub reason: Option<String>,
    pub expected_change_digest: Option<String>,
    #[serde(default)]
    pub is_human_caller: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchMemoriesInput {
    pub query: Option<String>,
    pub scope_types: Option<Vec<String>>,
    pub category: Option<String>,
    pub source_type: Option<String>,
    pub after_iso: Option<String>,
    pub before_iso: Option<String>,
    #[serde(default)]
    pub include_inactive: bool,
    pub limit: Option<usize>,
    #[serde(default)]
    pub caller: MemoryCallerContext,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedMemoryResult {
    pub memory: MemoryRecord,
    pub bm25_raw: f64,
    pub relevance_score: f64,
    pub match_mode: String,
    pub retrieval_reason: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchEpisodicInput {
    pub query: Option<String>,
    pub agent_id: Option<String>,
    pub session_id: Option<String>,
    pub task_id: Option<String>,
    pub run_id: Option<String>,
    pub event_type: Option<String>,
    pub limit: Option<usize>,
    #[serde(default)]
    pub caller: MemoryCallerContext,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpisodicEventHit {
    pub seq: i64,
    pub event_id: String,
    pub correlation_id: String,
    pub agent_id: String,
    pub run_id: Option<String>,
    pub session_id: Option<String>,
    pub task_id: Option<String>,
    pub project_workspace: Option<String>,
    pub event_type: String,
    pub source: String,
    pub occurred_at: String,
    pub payload_json: String,
    pub score: f64,
    pub match_mode: String,
    pub source_status: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadEpisodicSliceInput {
    pub session_id: Option<String>,
    pub anchor_seq: Option<i64>,
    pub window: Option<i64>,
    #[serde(default)]
    pub caller: MemoryCallerContext,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRegistryRecord {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub origin: String,
    pub source_root: String,
    pub skill_dir: String,
    pub content_hash: String,
    pub version: Option<String>,
    pub enabled: bool,
    pub locked: bool,
    pub trust_state: String,
    pub validation_status: String,
    pub validation_errors_json: String,
    pub adapter_compat_json: String,
    pub last_validated_at: String,
    pub last_used_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillWriteCandidateRecord {
    pub id: String,
    pub skill_id: Option<String>,
    pub slug: String,
    pub target_root: String,
    pub operation: String,
    pub base_content_hash: Option<String>,
    pub proposed_files_json: String,
    pub diff_text: String,
    pub change_digest: String,
    pub proposer_agent_id: String,
    pub security_scan_status: String,
    pub security_findings_json: String,
    pub status: String,
    pub decided_by: Option<String>,
    pub decision_reason: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerRecord {
    pub id: String,
    pub workspace_root: String,
    pub display_name: String,
    pub transport: String,
    pub endpoint_or_target: String,
    pub secret_ref: Option<String>,
    pub protocol_version: Option<String>,
    pub enabled: bool,
    pub trust_state: String,
    pub connection_state: String,
    pub tool_list_hash: Option<String>,
    pub tools_manifest_json: String,
    pub last_error: Option<String>,
    pub last_discovered_at: Option<String>,
    #[serde(default = "default_mcp_config_version")]
    pub config_version: i64,
    #[serde(default = "default_mcp_scope")]
    pub scope: String,
    #[serde(default = "default_mcp_empty_array")]
    pub args_json: String,
    #[serde(default = "default_mcp_empty_obj")]
    pub env_refs_json: String,
    #[serde(default = "default_mcp_empty_obj")]
    pub settings_json: String,
    #[serde(default = "default_mcp_empty_array")]
    pub allowed_tools_json: String,
    #[serde(default = "default_mcp_empty_obj")]
    pub permission_meta_json: String,
    #[serde(default)]
    pub last_health_at: Option<String>,
    #[serde(default)]
    pub active_pid: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

fn default_mcp_config_version() -> i64 {
    1
}
fn default_mcp_scope() -> String {
    "project".to_string()
}
fn default_mcp_empty_array() -> String {
    "[]".to_string()
}
fn default_mcp_empty_obj() -> String {
    "{}".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityRegistryRecord {
    pub capability_id: String,
    pub provider_id: String,
    pub kind: String,
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: String,
    pub input_schema_json: String,
    pub output_schema_json: Option<String>,
    pub source_ref: String,
    pub trust_state: String,
    pub availability: String,
    pub required_scopes_json: String,
    pub risk_class: String,
    pub approval_policy: String,
    pub timeout_ms: i64,
    pub enabled: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCapabilityProfileRecord {
    pub agent_id: String,
    pub allowed_capabilities_json: String,
    pub denied_capabilities_json: String,
    pub allowed_mcp_servers_json: String,
    pub allowed_skills_json: String,
    pub allowed_memory_scopes_json: String,
    pub allowed_workspace_roots_json: String,
    pub default_approval_level: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityGrantRecord {
    pub id: String,
    pub capability_id: String,
    pub provider_version: String,
    pub agent_id: String,
    pub workspace_root: String,
    pub allowed_operations_json: String,
    pub resource_scope: String,
    pub approval_policy: String,
    pub granted_by: String,
    pub revoked_at: Option<String>,
    pub expires_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCapabilitySnapshotRecord {
    pub run_id: String,
    pub agent_id: String,
    pub task_id: Option<String>,
    pub snapshot_digest: String,
    pub snapshot_json: String,
    pub created_at: String,
}

pub(crate) fn validate_in_set(label: &str, value: &str, allowed: &[&str]) -> Result<String, String> {
    let trimmed = value.trim();
    if !allowed.contains(&trimmed) {
        return Err(format!(
            "Invalid {label} '{trimmed}'; allowed: {}",
            allowed.join(", ")
        ));
    }
    Ok(trimmed.to_string())
}

fn resolve_scope_id_for_write(
    scope_type: &str,
    raw_scope_id: Option<&str>,
    project_workspace: Option<&str>,
    caller: &MemoryCallerContext,
) -> Result<String, String> {
    match scope_type {
        "user_global" => Ok("global".to_string()),
        "project" => {
            if let Some(ws) = project_workspace
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| caller.project_workspace.as_deref().map(str::trim).filter(|s| !s.is_empty()))
            {
                derive_project_scope_id(ws)
            } else if let Some(sid) = raw_scope_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| caller.project_scope_id.as_deref().map(str::trim).filter(|s| !s.is_empty()))
            {
                if sid.starts_with("ws_") {
                    sanitize_runtime_id("scopeId", sid)
                } else {
                    derive_project_scope_id(sid)
                }
            } else {
                Err("Project memory requires projectWorkspace or canonical scopeId".to_string())
            }
        }
        "agent_private" => {
            let sid = raw_scope_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| caller.caller_agent_id.as_deref().map(str::trim).filter(|s| !s.is_empty()))
                .ok_or_else(|| "agent_private memory requires an owning agent scopeId".to_string())?;
            sanitize_runtime_id("agentScopeId", sid)
        }
        "shared" => {
            let sid = raw_scope_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("global");
            sanitize_runtime_id("sharedScopeId", sid)
        }
        _ => Err(format!("Unsupported scope_type '{scope_type}'")),
    }
}

fn load_agent_allowed_memory_scopes(
    conn: &Connection,
    agent_id: &str,
) -> Result<Option<HashSet<String>>, String> {
    if !table_exists(conn, "agent_capability_profiles")? {
        return Ok(None);
    }
    let raw: Option<String> = conn
        .query_row(
            "SELECT allowed_memory_scopes_json FROM agent_capability_profiles WHERE agent_id = ?1 LIMIT 1",
            params![agent_id],
            |row| row.get(0),
        )
        .ok();
    let Some(json_str) = raw else {
        return Ok(None);
    };
    let parsed: Vec<String> = serde_json::from_str(&json_str).unwrap_or_default();
    Ok(Some(parsed.into_iter().collect()))
}

fn check_scope_access(
    conn: &Connection,
    caller: &MemoryCallerContext,
    scope_type: &str,
    scope_id: &str,
    is_write: bool,
) -> Result<(), String> {
    if caller.is_human_caller {
        return Ok(());
    }
    let agent_id = caller
        .caller_agent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Forbidden: non-human memory access requires callerAgentId".to_string())?;

    if let Some(allowed) = load_agent_allowed_memory_scopes(conn, agent_id)? {
        if !allowed.contains(scope_type) {
            return Err(format!(
                "Forbidden: agent '{agent_id}' capability profile does not permit scope '{scope_type}'"
            ));
        }
    } else if scope_type == "user_global" || scope_type == "shared" {
        return Err(format!(
            "Forbidden: agent '{agent_id}' has no profile grant for scope '{scope_type}'"
        ));
    }

    match scope_type {
        "agent_private" => {
            if scope_id != agent_id {
                return Err(format!(
                    "Forbidden: agent '{agent_id}' cannot {} agent_private memory belonging to '{scope_id}'",
                    if is_write { "modify" } else { "read" }
                ));
            }
        }
        "project" => {
            let caller_proj = resolve_caller_project_scope_id(caller).ok_or_else(|| {
                format!("Forbidden: agent '{agent_id}' has no project context for scope '{scope_id}'")
            })?;
            if scope_id != caller_proj {
                return Err(format!(
                    "Forbidden: cross-project memory access denied ('{scope_id}' != '{caller_proj}')"
                ));
            }
        }
        "shared" => {
            if scope_id != "global" {
                let Some(caller_proj) = resolve_caller_project_scope_id(caller) else {
                    return Err(format!(
                        "Forbidden: shared scope '{scope_id}' requires matching project context"
                    ));
                };
                if scope_id != caller_proj && scope_id != format!("shared:{caller_proj}") {
                    return Err(format!(
                        "Forbidden: cross-project shared scope '{scope_id}' denied"
                    ));
                }
            }
        }
        "user_global" => {}
        _ => return Err(format!("Unknown memory scope '{scope_type}'")),
    }
    Ok(())
}

fn resolve_caller_project_scope_id(caller: &MemoryCallerContext) -> Option<String> {
    if let Some(sid) = caller.project_scope_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return Some(sid.to_string());
    }
    caller
        .project_workspace
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|ws| derive_project_scope_id(ws).ok())
}

const MEMORY_SELECT_COLUMNS: &str = "id, scope_type, scope_id, owner_agent_id, category, title, content, normalized_hash, source_type, source_id, created_by, review_status, sensitivity, trust_class, superseded_by, revision, expires_at, last_accessed_at, last_verified_at, created_at, updated_at, deleted_at";

fn map_memory_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MemoryRecord> {
    Ok(MemoryRecord {
        id: row.get(0)?,
        scope_type: row.get(1)?,
        scope_id: row.get(2)?,
        owner_agent_id: row.get(3)?,
        category: row.get(4)?,
        title: row.get(5)?,
        content: row.get(6)?,
        normalized_hash: row.get(7)?,
        source_type: row.get(8)?,
        source_id: row.get(9)?,
        created_by: row.get(10)?,
        review_status: row.get(11)?,
        sensitivity: row.get(12)?,
        trust_class: row.get(13)?,
        superseded_by: row.get(14)?,
        revision: row.get(15)?,
        expires_at: row.get(16)?,
        last_accessed_at: row.get(17)?,
        last_verified_at: row.get(18)?,
        created_at: row.get(19)?,
        updated_at: row.get(20)?,
        deleted_at: row.get(21)?,
    })
}

fn emit_phase6_event(
    conn: &Connection,
    agent_id: &str,
    event_type: &str,
    payload: serde_json::Value,
    secrets: &[String],
    now_iso: &str,
) -> Result<(), String> {
    let payload_str = payload.to_string();
    let event_id = format!(
        "evt_p6_{}_{}",
        fnv1a_64_hex(&format!("{event_type}:{agent_id}:{now_iso}:{payload_str}")),
        &sha256_hex(payload_str.as_bytes())[..8]
    );
    let ev = ExecutionEventInput {
        event_id,
        schema_version: 1,
        correlation_id: format!("p6_{}", &sha256_hex(now_iso.as_bytes())[..12]),
        agent_id: agent_id.to_string(),
        run_id: None,
        session_id: None,
        task_id: None,
        event_type: event_type.to_string(),
        source: "phase6_store".to_string(),
        occurred_at: now_iso.to_string(),
        payload_json: payload_str,
        redacted: false,
    };
    let _ = append_execution_event_conn(conn, &ev, secrets)?;
    Ok(())
}

pub fn get_memory_conn(
    conn: &Connection,
    memory_id: &str,
    caller: &MemoryCallerContext,
) -> Result<Option<MemoryRecord>, String> {
    let clean_id = sanitize_runtime_id("memoryId", memory_id)?;
    let sql = format!("SELECT {MEMORY_SELECT_COLUMNS} FROM memories WHERE id = ?1 LIMIT 1");
    let rec = match conn.query_row(&sql, params![&clean_id], map_memory_row) {
        Ok(r) => r,
        Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
        Err(e) => return Err(format!("Failed reading memory '{clean_id}': {e}")),
    };
    check_scope_access(conn, caller, &rec.scope_type, &rec.scope_id, false)?;
    Ok(Some(rec))
}

pub fn create_memory_conn(
    conn: &mut Connection,
    input: &CreateMemoryInput,
    secrets: &[String],
) -> Result<MemoryRecord, String> {
    let scope_type = validate_in_set("scopeType", &input.scope_type, ALLOWED_MEMORY_SCOPES)?;
    let category = validate_in_set("category", &input.category, ALLOWED_MEMORY_CATEGORIES)?;
    let source_type = validate_in_set("sourceType", &input.source_type, ALLOWED_MEMORY_SOURCE_TYPES)?;
    let sensitivity = validate_in_set(
        "sensitivity",
        input.sensitivity.as_deref().unwrap_or("standard"),
        &["standard", "restricted"],
    )?;

    let title = input.title.trim();
    let content = input.content.trim();
    if title.is_empty() || content.is_empty() {
        return Err("Memory title and content must not be empty".to_string());
    }
    if input.source_id.trim().is_empty() || input.created_by.trim().is_empty() {
        return Err("Memory sourceId and createdBy are required for provenance".to_string());
    }

    let trust_class = validate_in_set(
        "trustClass",
        input.trust_class.as_deref().unwrap_or(if input.caller.is_human_caller {
            "user_authored"
        } else {
            "agent_approved"
        }),
        ALLOWED_MEMORY_TRUST_CLASSES,
    )?;

    if !input.caller.is_human_caller {
        if trust_class == "user_authored" {
            return Err("Forbidden: non-human caller cannot assert trustClass 'user_authored'".to_string());
        }
        if source_type == "agent_proposal" && input.candidate_id.as_deref().unwrap_or("").is_empty() {
            return Err(
                "Forbidden: inferred agent memory must be staged as a candidate for approval"
                    .to_string(),
            );
        }
    }

    let scope_id = resolve_scope_id_for_write(
        &scope_type,
        input.scope_id.as_deref(),
        input.project_workspace.as_deref(),
        &input.caller,
    )?;
    check_scope_access(conn, &input.caller, &scope_type, &scope_id, true)?;

    let norm_hash = compute_memory_normalized_hash(&category, title, content);
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM memories
             WHERE scope_type = ?1 AND scope_id = ?2 AND normalized_hash = ?3
               AND deleted_at IS NULL AND review_status = 'active'
             LIMIT 1",
            params![&scope_type, &scope_id, &norm_hash],
            |row| row.get(0),
        )
        .ok();
    if let Some(dup_id) = existing {
        return Err(format!(
            "Duplicate active memory exists in scope '{scope_type}:{scope_id}' (existing id '{dup_id}')"
        ));
    }

    let now_iso = current_utc_iso();
    let mem_id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => sanitize_runtime_id("memoryId", raw)?,
        None => format!("mem_{}", &sha256_hex(format!("{scope_type}:{scope_id}:{norm_hash}:{now_iso}").as_bytes())[..16]),
    };
    let rev_id = format!("mrev_{}", &sha256_hex(format!("{mem_id}:1:{now_iso}").as_bytes())[..16]);

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed starting memory create transaction: {e}"))?;

    let owner_agent_id = input
        .owner_agent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            if scope_type == "agent_private" {
                Some(scope_id.clone())
            } else {
                None
            }
        });

    let last_verified = if trust_class == "user_authored" || trust_class == "verified_task" {
        Some(now_iso.clone())
    } else {
        None
    };

    tx.execute(
        "INSERT INTO memories (
            id, scope_type, scope_id, owner_agent_id, category, title, content,
            normalized_hash, source_type, source_id, created_by, review_status,
            sensitivity, trust_class, superseded_by, revision, expires_at,
            last_accessed_at, last_verified_at, created_at, updated_at, deleted_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'active', ?12, ?13, NULL, 1, ?14, NULL, ?15, ?16, ?16, NULL)",
        params![
            &mem_id,
            &scope_type,
            &scope_id,
            &owner_agent_id,
            &category,
            title,
            content,
            &norm_hash,
            &source_type,
            input.source_id.trim(),
            input.created_by.trim(),
            &sensitivity,
            &trust_class,
            &input.expires_at,
            &last_verified,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting memory '{mem_id}': {e}"))?;

    tx.execute(
        "INSERT INTO memory_revisions (
            id, memory_id, revision, operation, previous_hash, new_hash,
            title, content, actor_id, reason, candidate_id, created_at
        ) VALUES (?1, ?2, 1, 'create', NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            &rev_id,
            &mem_id,
            &norm_hash,
            title,
            content,
            input.created_by.trim(),
            &input.reason,
            &input.candidate_id,
            &now_iso,
        ],
    )
    .map_err(|e| format!("Failed inserting memory revision for '{mem_id}': {e}"))?;

    tx.commit()
        .map_err(|e| format!("Failed committing memory create: {e}"))?;

    let created = get_memory_conn(conn, &mem_id, &MemoryCallerContext { is_human_caller: true, ..Default::default() })?
        .ok_or_else(|| "Created memory missing after commit".to_string())?;
    emit_phase6_event(
        conn,
        input.caller.caller_agent_id.as_deref().unwrap_or("system"),
        "memory.committed",
        serde_json::json!({
            "memoryId": created.id,
            "scopeType": created.scope_type,
            "scopeId": created.scope_id,
            "category": created.category,
            "revision": created.revision,
            "sourceType": created.source_type,
            "sourceId": created.source_id,
        }),
        secrets,
        &now_iso,
    )?;
    Ok(created)
}

pub fn mutate_memory_conn(
    conn: &mut Connection,
    input: &MutateMemoryInput,
    secrets: &[String],
) -> Result<MemoryRecord, String> {
    let clean_id = sanitize_runtime_id("memoryId", &input.memory_id)?;
    let op = validate_in_set(
        "operation",
        &input.operation,
        &["patch", "archive", "supersede", "delete", "restore"],
    )?;
    if input.actor_id.trim().is_empty() {
        return Err("actorId is required for memory mutation".to_string());
    }

    let current = get_memory_conn(
        conn,
        &clean_id,
        &MemoryCallerContext {
            is_human_caller: true,
            ..Default::default()
        },
    )?
    .ok_or_else(|| format!("Memory '{clean_id}' not found"))?;

    check_scope_access(conn, &input.caller, &current.scope_type, &current.scope_id, true)?;

    if !input.caller.is_human_caller && op == "delete" {
        return Err("Forbidden: non-human caller cannot hard/soft delete active memories directly".to_string());
    }

    if let Some(exp_rev) = input.expected_revision {
        if current.revision != exp_rev {
            return Err(format!(
                "Stale revision conflict on '{}': expected {}, found {}",
                clean_id, exp_rev, current.revision
            ));
        }
    }
    if let Some(ref exp_hash) = input.expected_hash {
        if current.normalized_hash != exp_hash.trim() {
            return Err(format!(
                "Stale content hash conflict on '{}': expected '{}', found '{}'",
                clean_id,
                exp_hash.trim(),
                current.normalized_hash
            ));
        }
    }

    let now_iso = current_utc_iso();
    let next_rev = current.revision + 1;

    let result_id = match op.as_str() {
        "patch" => {
            if current.review_status != "active" || current.deleted_at.is_some() {
                return Err(format!("Cannot patch non-active memory '{clean_id}'"));
            }
            let new_category = match input.category.as_deref() {
                Some(c) => validate_in_set("category", c, ALLOWED_MEMORY_CATEGORIES)?,
                None => current.category.clone(),
            };
            let new_title = input
                .title
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&current.title)
                .to_string();
            let new_content = input
                .content
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&current.content)
                .to_string();
            let new_hash = compute_memory_normalized_hash(&new_category, &new_title, &new_content);
            let rev_id = format!(
                "mrev_{}",
                &sha256_hex(format!("{clean_id}:{next_rev}:{now_iso}").as_bytes())[..16]
            );
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed starting patch transaction: {e}"))?;
            tx.execute(
                "UPDATE memories
                 SET category = ?1, title = ?2, content = ?3, normalized_hash = ?4,
                     revision = ?5, updated_at = ?6, expires_at = COALESCE(?7, expires_at)
                 WHERE id = ?8",
                params![
                    &new_category,
                    &new_title,
                    &new_content,
                    &new_hash,
                    next_rev,
                    &now_iso,
                    &input.expires_at,
                    &clean_id
                ],
            )
            .map_err(|e| format!("Failed patching memory '{clean_id}': {e}"))?;
            tx.execute(
                "INSERT INTO memory_revisions (
                    id, memory_id, revision, operation, previous_hash, new_hash,
                    title, content, actor_id, reason, candidate_id, created_at
                ) VALUES (?1, ?2, ?3, 'patch', ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10)",
                params![
                    &rev_id,
                    &clean_id,
                    next_rev,
                    &current.normalized_hash,
                    &new_hash,
                    &new_title,
                    &new_content,
                    input.actor_id.trim(),
                    &input.reason,
                    &now_iso,
                ],
            )
            .map_err(|e| format!("Failed recording patch revision: {e}"))?;
            tx.commit().map_err(|e| format!("Failed committing patch: {e}"))?;
            clean_id.clone()
        }
        "archive" => {
            let rev_id = format!(
                "mrev_{}",
                &sha256_hex(format!("{clean_id}:{next_rev}:archive:{now_iso}").as_bytes())[..16]
            );
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed starting archive transaction: {e}"))?;
            tx.execute(
                "UPDATE memories SET review_status = 'archived', revision = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_rev, &now_iso, &clean_id],
            )
            .map_err(|e| format!("Failed archiving memory '{clean_id}': {e}"))?;
            tx.execute(
                "INSERT INTO memory_revisions (
                    id, memory_id, revision, operation, previous_hash, new_hash,
                    title, content, actor_id, reason, candidate_id, created_at
                ) VALUES (?1, ?2, ?3, 'archive', ?4, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                params![
                    &rev_id,
                    &clean_id,
                    next_rev,
                    &current.normalized_hash,
                    &current.title,
                    &current.content,
                    input.actor_id.trim(),
                    &input.reason,
                    &now_iso,
                ],
            )
            .map_err(|e| format!("Failed recording archive revision: {e}"))?;
            tx.commit().map_err(|e| format!("Failed committing archive: {e}"))?;
            clean_id.clone()
        }
        "delete" => {
            let rev_id = format!(
                "mrev_{}",
                &sha256_hex(format!("{clean_id}:{next_rev}:delete:{now_iso}").as_bytes())[..16]
            );
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed starting delete transaction: {e}"))?;
            tx.execute(
                "UPDATE memories SET review_status = 'deleted', deleted_at = ?1, revision = ?2, updated_at = ?1 WHERE id = ?3",
                params![&now_iso, next_rev, &clean_id],
            )
            .map_err(|e| format!("Failed deleting memory '{clean_id}': {e}"))?;
            tx.execute("DELETE FROM memory_embeddings WHERE memory_id = ?1", params![&clean_id])
                .map_err(|e| format!("Failed removing embeddings for '{clean_id}': {e}"))?;
            tx.execute(
                "INSERT INTO memory_revisions (
                    id, memory_id, revision, operation, previous_hash, new_hash,
                    title, content, actor_id, reason, candidate_id, created_at
                ) VALUES (?1, ?2, ?3, 'delete', ?4, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                params![
                    &rev_id,
                    &clean_id,
                    next_rev,
                    &current.normalized_hash,
                    &current.title,
                    &current.content,
                    input.actor_id.trim(),
                    &input.reason,
                    &now_iso,
                ],
            )
            .map_err(|e| format!("Failed recording delete revision: {e}"))?;
            tx.commit().map_err(|e| format!("Failed committing delete: {e}"))?;
            clean_id.clone()
        }
        "restore" => {
            if current.review_status == "active" && current.deleted_at.is_none() {
                return Err(format!("Memory '{clean_id}' is already active"));
            }
            if let Some(ref exp) = current.expires_at {
                if exp.as_str() <= now_iso.as_str() {
                    return Err(format!(
                        "Cannot restore expired memory '{clean_id}' (expired at '{exp}')"
                    ));
                }
            }
            let rev_id = format!(
                "mrev_{}",
                &sha256_hex(format!("{clean_id}:{next_rev}:restore:{now_iso}").as_bytes())[..16]
            );
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed starting restore transaction: {e}"))?;
            tx.execute(
                "UPDATE memories SET review_status = 'active', deleted_at = NULL, revision = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_rev, &now_iso, &clean_id],
            )
            .map_err(|e| format!("Failed restoring memory '{clean_id}': {e}"))?;
            tx.execute(
                "INSERT INTO memory_revisions (
                    id, memory_id, revision, operation, previous_hash, new_hash,
                    title, content, actor_id, reason, candidate_id, created_at
                ) VALUES (?1, ?2, ?3, 'restore', ?4, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                params![
                    &rev_id,
                    &clean_id,
                    next_rev,
                    &current.normalized_hash,
                    &current.title,
                    &current.content,
                    input.actor_id.trim(),
                    &input.reason,
                    &now_iso,
                ],
            )
            .map_err(|e| format!("Failed recording restore revision: {e}"))?;
            tx.commit().map_err(|e| format!("Failed committing restore: {e}"))?;
            clean_id.clone()
        }
        "supersede" => {
            if current.review_status != "active" || current.deleted_at.is_some() {
                return Err(format!("Cannot supersede non-active memory '{clean_id}'"));
            }
            let replacement_id = if let Some(existing_rep) = input
                .superseded_by_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                sanitize_runtime_id("supersededById", existing_rep)?
            } else {
                let rep_title = input
                    .superseded_by_new_title
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&current.title);
                let rep_content = input
                    .superseded_by_new_content
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "supersede requires supersededById or supersededByNewContent".to_string())?;
                let created_rep = create_memory_conn(
                    conn,
                    &CreateMemoryInput {
                        id: None,
                        scope_type: current.scope_type.clone(),
                        scope_id: Some(current.scope_id.clone()),
                        project_workspace: None,
                        owner_agent_id: current.owner_agent_id.clone(),
                        category: input.category.clone().unwrap_or_else(|| current.category.clone()),
                        title: rep_title.to_string(),
                        content: rep_content.to_string(),
                        source_type: input.source_type.clone().unwrap_or_else(|| current.source_type.clone()),
                        source_id: input.source_id.clone().unwrap_or_else(|| clean_id.clone()),
                        created_by: input.actor_id.trim().to_string(),
                        sensitivity: Some(current.sensitivity.clone()),
                        trust_class: Some(current.trust_class.clone()),
                        expires_at: input.expires_at.clone(),
                        reason: input.reason.clone(),
                        candidate_id: None,
                        caller: input.caller.clone(),
                    },
                    secrets,
                )?;
                created_rep.id
            };
            let rev_id = format!(
                "mrev_{}",
                &sha256_hex(format!("{clean_id}:{next_rev}:supersede:{now_iso}").as_bytes())[..16]
            );
            let tx = conn
                .transaction()
                .map_err(|e| format!("Failed starting supersede transaction: {e}"))?;
            tx.execute(
                "UPDATE memories
                 SET review_status = 'superseded', superseded_by = ?1, revision = ?2, updated_at = ?3
                 WHERE id = ?4",
                params![&replacement_id, next_rev, &now_iso, &clean_id],
            )
            .map_err(|e| format!("Failed marking memory '{clean_id}' superseded: {e}"))?;
            tx.execute(
                "INSERT INTO memory_revisions (
                    id, memory_id, revision, operation, previous_hash, new_hash,
                    title, content, actor_id, reason, candidate_id, created_at
                ) VALUES (?1, ?2, ?3, 'supersede', ?4, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                params![
                    &rev_id,
                    &clean_id,
                    next_rev,
                    &current.normalized_hash,
                    &current.title,
                    &current.content,
                    input.actor_id.trim(),
                    &input.reason,
                    &now_iso,
                ],
            )
            .map_err(|e| format!("Failed recording supersede revision: {e}"))?;
            tx.commit().map_err(|e| format!("Failed committing supersede: {e}"))?;
            replacement_id
        }
        _ => unreachable!(),
    };

    let event_name = match op.as_str() {
        "patch" => "memory.patched",
        "archive" => "memory.archived",
        "supersede" => "memory.superseded",
        "delete" => "memory.deleted",
        "restore" => "memory.restored",
        _ => "memory.updated",
    };

    emit_phase6_event(
        conn,
        input.caller.caller_agent_id.as_deref().unwrap_or(input.actor_id.trim()),
        event_name,
        serde_json::json!({
            "memoryId": clean_id,
            "resultMemoryId": result_id,
            "operation": op,
            "revision": next_rev,
        }),
        secrets,
        &now_iso,
    )?;

    get_memory_conn(
        conn,
        &result_id,
        &MemoryCallerContext {
            is_human_caller: true,
            ..Default::default()
        },
    )?
    .ok_or_else(|| "Memory missing after mutation".to_string())
}

pub fn list_memory_revisions_conn(
    conn: &Connection,
    memory_id: &str,
    caller: &MemoryCallerContext,
) -> Result<Vec<MemoryRevisionRecord>, String> {
    let mem = get_memory_conn(conn, memory_id, caller)?
        .ok_or_else(|| format!("Memory '{memory_id}' not found"))?;
    let mut stmt = conn
        .prepare(
            "SELECT id, memory_id, revision, operation, previous_hash, new_hash, title, content, actor_id, reason, candidate_id, created_at
             FROM memory_revisions WHERE memory_id = ?1 ORDER BY revision DESC",
        )
        .map_err(|e| format!("Failed preparing memory_revisions query: {e}"))?;
    let rows = stmt
        .query_map(params![&mem.id], |row| {
            Ok(MemoryRevisionRecord {
                id: row.get(0)?,
                memory_id: row.get(1)?,
                revision: row.get(2)?,
                operation: row.get(3)?,
                previous_hash: row.get(4)?,
                new_hash: row.get(5)?,
                title: row.get(6)?,
                content: row.get(7)?,
                actor_id: row.get(8)?,
                reason: row.get(9)?,
                candidate_id: row.get(10)?,
                created_at: row.get(11)?,
            })
        })
        .map_err(|e| format!("Failed querying memory_revisions: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding memory_revisions: {e}"))?;
    Ok(rows)
}

pub fn stage_memory_candidate_conn(
    conn: &Connection,
    input: &StageMemoryCandidateInput,
    secrets: &[String],
) -> Result<MemoryCandidateRecord, String> {
    let op = validate_in_set(
        "operation",
        &input.operation,
        &["create", "patch", "archive", "supersede"],
    )?;
    let scope_type = validate_in_set("scopeType", &input.scope_type, ALLOWED_MEMORY_SCOPES)?;
    let category = validate_in_set("category", &input.category, ALLOWED_MEMORY_CATEGORIES)?;
    let source_type = validate_in_set("sourceType", &input.source_type, ALLOWED_MEMORY_SOURCE_TYPES)?;
    let scan_status = validate_in_set(
        "securityScanStatus",
        input.security_scan_status.as_deref().unwrap_or("passed"),
        &["passed", "flagged", "rejected"],
    )?;
    let title = input.title.trim();
    let content = input.proposed_content.trim();
    if title.is_empty() || content.is_empty() || input.source_id.trim().is_empty() {
        return Err("Candidate title, proposedContent, and sourceId must not be empty".to_string());
    }
    let proposer = sanitize_runtime_id("proposerAgentId", &input.proposer_agent_id)?;
    let scope_id = resolve_scope_id_for_write(
        &scope_type,
        input.scope_id.as_deref(),
        input.project_workspace.as_deref(),
        &MemoryCallerContext {
            caller_agent_id: Some(proposer.clone()),
            project_workspace: input.project_workspace.clone(),
            project_scope_id: None,
            is_human_caller: true,
        },
    )?;
    if scope_type == "agent_private" && scope_id != proposer {
        return Err(format!(
            "Forbidden: proposer '{proposer}' cannot stage agent_private candidate for '{scope_id}'"
        ));
    }

    let norm_hash = compute_memory_normalized_hash(&category, title, content);
    let change_digest = compute_candidate_change_digest(
        &op,
        input.target_memory_id.as_deref(),
        input.target_revision,
        input.target_hash.as_deref(),
        &scope_type,
        &scope_id,
        &category,
        &norm_hash,
    );
    let now_iso = current_utc_iso();
    let cand_id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => sanitize_runtime_id("candidateId", raw)?,
        None => format!("mcand_{}", &sha256_hex(format!("{change_digest}:{proposer}:{now_iso}").as_bytes())[..16]),
    };
    let initial_status = if scan_status == "rejected" {
        "rejected"
    } else {
        "pending_review"
    };

    conn.execute(
        "INSERT INTO memory_candidates (
            id, target_memory_id, target_revision, target_hash, operation,
            scope_type, scope_id, category, title, proposed_content,
            normalized_hash, change_digest, source_type, source_id,
            proposer_agent_id, extraction_confidence, security_scan_status,
            security_findings_json, status, decided_by, decision_reason,
            expires_at, created_at, decided_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)",
        params![
            &cand_id,
            &input.target_memory_id,
            input.target_revision,
            &input.target_hash,
            &op,
            &scope_type,
            &scope_id,
            &category,
            title,
            content,
            &norm_hash,
            &change_digest,
            &source_type,
            input.source_id.trim(),
            &proposer,
            input.extraction_confidence.clamp(0.0, 1.0),
            &scan_status,
            input.security_findings_json.as_deref().unwrap_or("[]"),
            initial_status,
            if initial_status == "rejected" { Some("security_scanner") } else { None },
            if initial_status == "rejected" { Some("Rejected by Phase 6 security scanner") } else { None },
            &input.expires_at,
            &now_iso,
            if initial_status == "rejected" { Some(now_iso.clone()) } else { None },
        ],
    )
    .map_err(|e| format!("Failed staging memory candidate '{cand_id}': {e}"))?;

    emit_phase6_event(
        conn,
        &proposer,
        "memory.candidate.staged",
        serde_json::json!({
            "candidateId": cand_id,
            "operation": op,
            "scopeType": scope_type,
            "scopeId": scope_id,
            "category": category,
            "securityScanStatus": scan_status,
            "status": initial_status,
            "changeDigest": change_digest,
        }),
        secrets,
        &now_iso,
    )?;

    get_memory_candidate_conn(conn, &cand_id)?
        .ok_or_else(|| "Staged memory candidate missing".to_string())
}

const CANDIDATE_SELECT_COLUMNS: &str = "id, target_memory_id, target_revision, target_hash, operation, scope_type, scope_id, category, title, proposed_content, normalized_hash, change_digest, source_type, source_id, proposer_agent_id, extraction_confidence, security_scan_status, security_findings_json, status, decided_by, decision_reason, expires_at, created_at, decided_at";

fn map_candidate_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MemoryCandidateRecord> {
    Ok(MemoryCandidateRecord {
        id: row.get(0)?,
        target_memory_id: row.get(1)?,
        target_revision: row.get(2)?,
        target_hash: row.get(3)?,
        operation: row.get(4)?,
        scope_type: row.get(5)?,
        scope_id: row.get(6)?,
        category: row.get(7)?,
        title: row.get(8)?,
        proposed_content: row.get(9)?,
        normalized_hash: row.get(10)?,
        change_digest: row.get(11)?,
        source_type: row.get(12)?,
        source_id: row.get(13)?,
        proposer_agent_id: row.get(14)?,
        extraction_confidence: row.get(15)?,
        security_scan_status: row.get(16)?,
        security_findings_json: row.get(17)?,
        status: row.get(18)?,
        decided_by: row.get(19)?,
        decision_reason: row.get(20)?,
        expires_at: row.get(21)?,
        created_at: row.get(22)?,
        decided_at: row.get(23)?,
    })
}

pub fn get_memory_candidate_conn(
    conn: &Connection,
    candidate_id: &str,
) -> Result<Option<MemoryCandidateRecord>, String> {
    let clean_id = sanitize_runtime_id("candidateId", candidate_id)?;
    let sql = format!("SELECT {CANDIDATE_SELECT_COLUMNS} FROM memory_candidates WHERE id = ?1 LIMIT 1");
    match conn.query_row(&sql, params![&clean_id], map_candidate_row) {
        Ok(r) => Ok(Some(r)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading memory candidate '{clean_id}': {e}")),
    }
}

pub fn list_memory_candidates_conn(
    conn: &Connection,
    status: Option<&str>,
    scope_type: Option<&str>,
    limit: usize,
) -> Result<Vec<MemoryCandidateRecord>, String> {
    let capped = limit.clamp(1, 500) as i64;
    let sql = format!(
        "SELECT {CANDIDATE_SELECT_COLUMNS} FROM memory_candidates
         WHERE (?1 IS NULL OR status = ?1)
           AND (?2 IS NULL OR scope_type = ?2)
         ORDER BY created_at DESC LIMIT ?3"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing candidate list query: {e}"))?;
    let rows = stmt
        .query_map(params![status, scope_type, capped], map_candidate_row)
        .map_err(|e| format!("Failed querying memory candidates: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding memory candidates: {e}"))?;
    Ok(rows)
}

pub fn decide_memory_candidate_conn(
    conn: &mut Connection,
    input: &DecideMemoryCandidateInput,
    secrets: &[String],
) -> Result<(MemoryCandidateRecord, Option<MemoryRecord>), String> {
    let decision = validate_in_set("decision", &input.decision, &["approve", "reject", "expire"])?;
    let decided_by = input.decided_by.trim();
    if decided_by.is_empty() {
        return Err("decidedBy is required".to_string());
    }
    let cand = get_memory_candidate_conn(conn, &input.candidate_id)?
        .ok_or_else(|| format!("Memory candidate '{}' not found", input.candidate_id))?;

    if !input.is_human_caller || decided_by == cand.proposer_agent_id || decided_by.starts_with("agent:") {
        return Err(format!(
            "Forbidden: agent '{decided_by}' cannot self-approve or approve memory candidates"
        ));
    }

    if cand.status != "pending_review" && cand.status != "candidate" {
        return Err(format!(
            "Memory candidate '{}' is already finalized with status '{}'",
            cand.id, cand.status
        ));
    }

    let recomputed_digest = compute_candidate_change_digest(
        &cand.operation,
        cand.target_memory_id.as_deref(),
        cand.target_revision,
        cand.target_hash.as_deref(),
        &cand.scope_type,
        &cand.scope_id,
        &cand.category,
        &cand.normalized_hash,
    );
    if recomputed_digest != cand.change_digest {
        return Err("Candidate integrity check failed: content mutated after staging".to_string());
    }
    if let Some(ref expected_digest) = input.expected_change_digest {
        if expected_digest.trim() != cand.change_digest {
            return Err(format!(
                "Approval change digest mismatch for '{}': expected '{}', got '{}'",
                cand.id, expected_digest.trim(), cand.change_digest
            ));
        }
    }

    let now_iso = current_utc_iso();
    if let Some(ref exp) = cand.expires_at {
        if exp.as_str() <= now_iso.as_str() && decision == "approve" {
            conn.execute(
                "UPDATE memory_candidates SET status = 'expired', decided_by = ?1, decision_reason = 'expired', decided_at = ?2 WHERE id = ?3",
                params![decided_by, &now_iso, &cand.id],
            )
            .map_err(|e| format!("Failed expiring candidate '{}': {e}", cand.id))?;
            return Err(format!("Memory candidate '{}' expired at '{exp}'", cand.id));
        }
    }

    if decision == "approve" && cand.security_scan_status == "rejected" {
        return Err("Cannot approve candidate with rejected security scan status".to_string());
    }

    let new_status = match decision.as_str() {
        "approve" => "approved",
        "reject" => "rejected",
        "expire" => "expired",
        _ => unreachable!(),
    };

    let committed = if new_status == "approved" {
        let human_ctx = MemoryCallerContext {
            is_human_caller: true,
            ..Default::default()
        };
        let mem = match cand.operation.as_str() {
            "create" => create_memory_conn(
                conn,
                &CreateMemoryInput {
                    id: None,
                    scope_type: cand.scope_type.clone(),
                    scope_id: Some(cand.scope_id.clone()),
                    project_workspace: None,
                    owner_agent_id: if cand.scope_type == "agent_private" {
                        Some(cand.proposer_agent_id.clone())
                    } else {
                        None
                    },
                    category: cand.category.clone(),
                    title: cand.title.clone(),
                    content: cand.proposed_content.clone(),
                    source_type: cand.source_type.clone(),
                    source_id: cand.source_id.clone(),
                    created_by: decided_by.to_string(),
                    sensitivity: Some("standard".to_string()),
                    trust_class: Some("agent_approved".to_string()),
                    expires_at: cand.expires_at.clone(),
                    reason: input.reason.clone().or_else(|| Some("Approved staged candidate".to_string())),
                    candidate_id: Some(cand.id.clone()),
                    caller: human_ctx,
                },
                secrets,
            )?,
            "patch" => {
                let target_id = cand
                    .target_memory_id
                    .clone()
                    .ok_or_else(|| "Patch candidate missing target_memory_id".to_string())?;
                mutate_memory_conn(
                    conn,
                    &MutateMemoryInput {
                        memory_id: target_id,
                        operation: "patch".to_string(),
                        expected_revision: cand.target_revision,
                        expected_hash: cand.target_hash.clone(),
                        title: Some(cand.title.clone()),
                        content: Some(cand.proposed_content.clone()),
                        category: Some(cand.category.clone()),
                        superseded_by_new_title: None,
                        superseded_by_new_content: None,
                        superseded_by_id: None,
                        source_type: Some(cand.source_type.clone()),
                        source_id: Some(cand.source_id.clone()),
                        actor_id: decided_by.to_string(),
                        reason: input.reason.clone().or_else(|| Some("Approved candidate patch".to_string())),
                        expires_at: cand.expires_at.clone(),
                        caller: human_ctx,
                    },
                    secrets,
                )?
            }
            "archive" => {
                let target_id = cand
                    .target_memory_id
                    .clone()
                    .ok_or_else(|| "Archive candidate missing target_memory_id".to_string())?;
                mutate_memory_conn(
                    conn,
                    &MutateMemoryInput {
                        memory_id: target_id,
                        operation: "archive".to_string(),
                        expected_revision: cand.target_revision,
                        expected_hash: cand.target_hash.clone(),
                        title: None,
                        content: None,
                        category: None,
                        superseded_by_new_title: None,
                        superseded_by_new_content: None,
                        superseded_by_id: None,
                        source_type: None,
                        source_id: None,
                        actor_id: decided_by.to_string(),
                        reason: input.reason.clone().or_else(|| Some("Approved candidate archive".to_string())),
                        expires_at: None,
                        caller: human_ctx,
                    },
                    secrets,
                )?
            }
            "supersede" => {
                let target_id = cand
                    .target_memory_id
                    .clone()
                    .ok_or_else(|| "Supersede candidate missing target_memory_id".to_string())?;
                mutate_memory_conn(
                    conn,
                    &MutateMemoryInput {
                        memory_id: target_id,
                        operation: "supersede".to_string(),
                        expected_revision: cand.target_revision,
                        expected_hash: cand.target_hash.clone(),
                        title: None,
                        content: None,
                        category: Some(cand.category.clone()),
                        superseded_by_new_title: Some(cand.title.clone()),
                        superseded_by_new_content: Some(cand.proposed_content.clone()),
                        superseded_by_id: None,
                        source_type: Some(cand.source_type.clone()),
                        source_id: Some(cand.source_id.clone()),
                        actor_id: decided_by.to_string(),
                        reason: input.reason.clone().or_else(|| Some("Approved candidate supersession".to_string())),
                        expires_at: cand.expires_at.clone(),
                        caller: human_ctx,
                    },
                    secrets,
                )?
            }
            _ => return Err(format!("Unsupported candidate operation '{}'", cand.operation)),
        };
        Some(mem)
    } else {
        None
    };

    conn.execute(
        "UPDATE memory_candidates
         SET status = ?1, decided_by = ?2, decision_reason = ?3, decided_at = ?4
         WHERE id = ?5",
        params![new_status, decided_by, &input.reason, &now_iso, &cand.id],
    )
    .map_err(|e| format!("Failed updating candidate decision '{}': {e}", cand.id))?;

    emit_phase6_event(
        conn,
        &cand.proposer_agent_id,
        "memory.candidate.decided",
        serde_json::json!({
            "candidateId": cand.id,
            "decision": new_status,
            "decidedBy": decided_by,
            "committedMemoryId": committed.as_ref().map(|m| m.id.as_str()),
        }),
        secrets,
        &now_iso,
    )?;

    let updated = get_memory_candidate_conn(conn, &cand.id)?
        .ok_or_else(|| "Candidate missing after decision".to_string())?;
    Ok((updated, committed))
}

fn scope_weight(scope_type: &str) -> f64 {
    match scope_type {
        "agent_private" => 1.0,
        "project" => 0.90,
        "shared" => 0.75,
        "user_global" => 0.65,
        _ => 0.50,
    }
}

fn category_weight(category: &str) -> f64 {
    match category {
        "explicit_instruction" => 1.0,
        "architecture_decision" | "troubleshooting_knowledge" => 0.90,
        "project_fact" | "technical_convention" | "user_preference" => 0.85,
        "workflow_lesson" | "environment_knowledge" => 0.80,
        _ => 0.70,
    }
}

fn trust_weight(trust_class: &str) -> f64 {
    match trust_class {
        "user_authored" => 1.0,
        "verified_task" => 0.85,
        "agent_approved" => 0.70,
        _ => 0.50,
    }
}

fn days_between_approx(now_iso: &str, updated_iso: &str) -> f64 {
    fn parse_ymd(s: &str) -> Option<(i64, i64, i64)> {
        let b = s.as_bytes();
        if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
            return None;
        }
        let y = s[0..4].parse::<i64>().ok()?;
        let m = s[5..7].parse::<i64>().ok()?;
        let d = s[8..10].parse::<i64>().ok()?;
        Some((y, m, d))
    }
    if let (Some((ny, nm, nd)), Some((uy, um, ud))) = (parse_ymd(now_iso), parse_ymd(updated_iso)) {
        let n_days = ny * 365 + nm * 30 + nd;
        let u_days = uy * 365 + um * 30 + ud;
        return (n_days - u_days).max(0) as f64;
    }
    0.0
}

fn compute_memory_rank_score(
    rec: &MemoryRecord,
    bm25_raw: f64,
    has_query: bool,
    raw_query_lower: &str,
    now_iso: &str,
) -> f64 {
    let bm25_norm = if has_query {
        let positive = if bm25_raw < 0.0 { -bm25_raw } else { bm25_raw };
        1.0 / (1.0 + positive * 0.25)
    } else {
        0.5
    };
    let age_days = days_between_approx(now_iso, &rec.updated_at);
    let recency = (-age_days / 90.0).exp();
    let title_bonus = if has_query && !raw_query_lower.is_empty() && rec.title.to_ascii_lowercase().contains(raw_query_lower) {
        1.0
    } else {
        0.0
    };
    0.45 * bm25_norm
        + 0.18 * scope_weight(&rec.scope_type)
        + 0.12 * category_weight(&rec.category)
        + 0.10 * trust_weight(&rec.trust_class)
        + 0.10 * recency
        + 0.05 * title_bonus
}

pub fn search_memories_conn(
    conn: &Connection,
    input: &SearchMemoriesInput,
) -> Result<Vec<RankedMemoryResult>, String> {
    let capped = input.limit.unwrap_or(20).clamp(1, 200);
    let now_iso = current_utc_iso();
    let query_trim = input.query.as_deref().map(str::trim).unwrap_or("");
    let query_lower = query_trim.to_ascii_lowercase();
    let fts_q = build_fts5_prefix_query(query_trim);
    let use_fts = fts_q.is_some()
        && sqlite_fts5_available(conn)
        && table_exists(conn, "memory_fts")?
        && !input.include_inactive;

    let mut allowed_scopes = Vec::new();
    let requested_scopes = input
        .scope_types
        .clone()
        .unwrap_or_else(|| ALLOWED_MEMORY_SCOPES.iter().map(|s| s.to_string()).collect());
    for sc in requested_scopes {
        if !ALLOWED_MEMORY_SCOPES.contains(&sc.as_str()) {
            continue;
        }
        if !input.caller.is_human_caller {
            let Some(ref agent_id) = input.caller.caller_agent_id else {
                continue;
            };
            if let Some(profile_scopes) = load_agent_allowed_memory_scopes(conn, agent_id)? {
                if !profile_scopes.contains(&sc) {
                    continue;
                }
            } else if sc == "user_global" || sc == "shared" {
                continue;
            }
            if sc == "project" && resolve_caller_project_scope_id(&input.caller).is_none() {
                continue;
            }
        }
        allowed_scopes.push(sc);
    }

    if allowed_scopes.is_empty() {
        return Ok(Vec::new());
    }

    let proj_scope_id = resolve_caller_project_scope_id(&input.caller);
    let caller_agent_id = input.caller.caller_agent_id.clone();

    let (rows, match_mode): (Vec<(MemoryRecord, f64)>, &str) = if use_fts {
        let fts_match = fts_q.unwrap_or_default();
        let sql = format!(
            "SELECT {cols}, bm25(memory_fts) AS bscore
             FROM memory_fts
             JOIN memories m ON m.rowid = memory_fts.rowid
             WHERE memory_fts MATCH ?1
               AND m.review_status = 'active'
               AND m.deleted_at IS NULL
               AND (m.expires_at IS NULL OR m.expires_at > ?2)
               AND (?3 IS NULL OR m.category = ?3)
               AND (?4 IS NULL OR m.source_type = ?4)
               AND (?5 IS NULL OR m.updated_at >= ?5)
               AND (?6 IS NULL OR m.updated_at <= ?6)
             LIMIT ?7",
            cols = MEMORY_SELECT_COLUMNS
                .split(", ")
                .map(|c| format!("m.{c}"))
                .collect::<Vec<_>>()
                .join(", ")
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing memory FTS5 search: {e}"))?;
        let raw_limit = (capped as i64) * 4;
        let fetched = stmt
            .query_map(
                params![
                    &fts_match,
                    &now_iso,
                    &input.category,
                    &input.source_type,
                    &input.after_iso,
                    &input.before_iso,
                    raw_limit,
                ],
                |row| Ok((map_memory_row(row)?, row.get::<_, f64>(22)?)),
            )
            .map_err(|e| format!("Failed executing memory FTS5 search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding memory FTS5 results: {e}"))?;
        (fetched, "fts5_bm25")
    } else if !query_trim.is_empty() {
        let like_pat = format!("%{}%", escape_like_pattern(query_trim));
        let sql = format!(
            "SELECT {MEMORY_SELECT_COLUMNS} FROM memories
             WHERE (?1 = 1 OR (review_status = 'active' AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)))
               AND (title LIKE ?3 ESCAPE '\\' OR content LIKE ?3 ESCAPE '\\' OR category LIKE ?3 ESCAPE '\\')
               AND (?4 IS NULL OR category = ?4)
               AND (?5 IS NULL OR source_type = ?5)
               AND (?6 IS NULL OR updated_at >= ?6)
               AND (?7 IS NULL OR updated_at <= ?7)
             ORDER BY updated_at DESC LIMIT ?8"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing memory LIKE search: {e}"))?;
        let include_inactive = i64::from(input.include_inactive && input.caller.is_human_caller);
        let raw_limit = (capped as i64) * 4;
        let fetched = stmt
            .query_map(
                params![
                    include_inactive,
                    &now_iso,
                    &like_pat,
                    &input.category,
                    &input.source_type,
                    &input.after_iso,
                    &input.before_iso,
                    raw_limit,
                ],
                |row| Ok((map_memory_row(row)?, -1.0_f64)),
            )
            .map_err(|e| format!("Failed executing memory LIKE search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding memory LIKE results: {e}"))?;
        (fetched, "like_fallback")
    } else {
        let sql = format!(
            "SELECT {MEMORY_SELECT_COLUMNS} FROM memories
             WHERE (?1 = 1 OR (review_status = 'active' AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)))
               AND (?3 IS NULL OR category = ?3)
               AND (?4 IS NULL OR source_type = ?4)
               AND (?5 IS NULL OR updated_at >= ?5)
               AND (?6 IS NULL OR updated_at <= ?6)
             ORDER BY updated_at DESC LIMIT ?7"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing memory list query: {e}"))?;
        let include_inactive = i64::from(input.include_inactive && input.caller.is_human_caller);
        let raw_limit = (capped as i64) * 4;
        let fetched = stmt
            .query_map(
                params![
                    include_inactive,
                    &now_iso,
                    &input.category,
                    &input.source_type,
                    &input.after_iso,
                    &input.before_iso,
                    raw_limit,
                ],
                |row| Ok((map_memory_row(row)?, 0.0_f64)),
            )
            .map_err(|e| format!("Failed listing memories: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding listed memories: {e}"))?;
        (fetched, "scoped_scan")
    };

    let mut ranked = Vec::new();
    for (rec, bm25_raw) in rows {
        if !allowed_scopes.contains(&rec.scope_type) {
            continue;
        }
        if !input.caller.is_human_caller {
            match rec.scope_type.as_str() {
                "agent_private" => {
                    if caller_agent_id.as_deref() != Some(rec.scope_id.as_str()) {
                        continue;
                    }
                }
                "project" => {
                    if proj_scope_id.as_deref() != Some(rec.scope_id.as_str()) {
                        continue;
                    }
                }
                "shared" => {
                    let ok = rec.scope_id == "global"
                        || proj_scope_id.as_deref().is_some_and(|p| {
                            rec.scope_id == p || rec.scope_id == format!("shared:{p}")
                        });
                    if !ok {
                        continue;
                    }
                }
                _ => {}
            }
        }
        let score = compute_memory_rank_score(
            &rec,
            bm25_raw,
            !query_trim.is_empty(),
            &query_lower,
            &now_iso,
        );
        let reason = format!(
            "mode={match_mode}; scope={}; trust={}; rev={}",
            rec.scope_type, rec.trust_class, rec.revision
        );
        ranked.push(RankedMemoryResult {
            memory: rec,
            bm25_raw,
            relevance_score: score,
            match_mode: match_mode.to_string(),
            retrieval_reason: reason,
        });
    }

    ranked.sort_by(|a, b| {
        b.relevance_score
            .partial_cmp(&a.relevance_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.memory.updated_at.cmp(&a.memory.updated_at))
    });
    ranked.truncate(capped);
    Ok(ranked)
}

pub fn search_episodic_history_conn(
    conn: &Connection,
    input: &SearchEpisodicInput,
) -> Result<Vec<EpisodicEventHit>, String> {
    if !input.caller.is_human_caller
        && input
            .caller
            .caller_agent_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
    {
        return Err("Forbidden: episodic session search requires callerAgentId or human caller".to_string());
    }

    let capped = input.limit.unwrap_or(25).clamp(1, 150) as i64;
    let query_trim = input.query.as_deref().map(str::trim).unwrap_or("");
    let fts_q = build_fts5_prefix_query(query_trim);
    let use_fts = fts_q.is_some()
        && sqlite_fts5_available(conn)
        && table_exists(conn, "execution_events_fts")?;

    let effective_agent = if input.caller.is_human_caller {
        input.agent_id.clone()
    } else {
        let caller_ag = input.caller.caller_agent_id.clone().unwrap_or_default();
        if let Some(ref requested) = input.agent_id {
            if requested != &caller_ag {
                return Err(format!(
                    "Forbidden: agent '{caller_ag}' cannot search private session history of '{requested}'"
                ));
            }
        }
        Some(caller_ag)
    };

    let canonical_ws_filter: Option<String> = if input.caller.is_human_caller {
        None
    } else {
        input.caller.project_workspace.as_deref().and_then(|ws| {
            canonicalize_workspace_root(ws)
                .map(|c| c.display_root)
                .ok()
                .or_else(|| Some(ws.to_string()))
        })
    };

    let (hits, mode): (Vec<(EpisodicEventHit, Option<String>)>, &str) = if use_fts {
        let fts_match = fts_q.unwrap_or_default();
        let sql = "
            SELECT e.seq, e.event_id, e.correlation_id, e.agent_id, e.run_id, e.session_id, e.task_id,
                   COALESCE(t.project_workspace, s.working_directory) AS project_workspace,
                   e.event_type, e.source, e.occurred_at, e.payload_json,
                   bm25(execution_events_fts) AS bscore,
                   CASE WHEN e.session_id IS NOT NULL AND s.id IS NULL THEN 'missing_session'
                        WHEN e.task_id IS NOT NULL AND t.id IS NULL THEN 'missing_task'
                        ELSE 'ok' END AS src_status,
                   s.working_directory
            FROM execution_events_fts
            JOIN execution_events e ON e.seq = execution_events_fts.rowid
            LEFT JOIN agent_sessions s ON s.id = e.session_id
            LEFT JOIN tasks t ON t.id = e.task_id
            WHERE execution_events_fts MATCH ?1
              AND (?2 IS NULL OR e.agent_id = ?2)
              AND (?3 IS NULL OR e.session_id = ?3)
              AND (?4 IS NULL OR e.task_id = ?4)
              AND (?5 IS NULL OR e.run_id = ?5)
              AND (?6 IS NULL OR e.event_type = ?6)
            ORDER BY bscore ASC, e.seq DESC
            LIMIT ?7";
        let mut stmt = conn
            .prepare(sql)
            .map_err(|e| format!("Failed preparing episodic FTS5 search: {e}"))?;
        let raw_limit = capped * 3;
        let rows = stmt
            .query_map(
                params![
                    &fts_match,
                    &effective_agent,
                    &input.session_id,
                    &input.task_id,
                    &input.run_id,
                    &input.event_type,
                    raw_limit,
                ],
                |row| {
                    let bscore: f64 = row.get(12)?;
                    let positive = if bscore < 0.0 { -bscore } else { bscore };
                    Ok((
                        EpisodicEventHit {
                            seq: row.get(0)?,
                            event_id: row.get(1)?,
                            correlation_id: row.get(2)?,
                            agent_id: row.get(3)?,
                            run_id: row.get(4)?,
                            session_id: row.get(5)?,
                            task_id: row.get(6)?,
                            project_workspace: row.get(7)?,
                            event_type: row.get(8)?,
                            source: row.get(9)?,
                            occurred_at: row.get(10)?,
                            payload_json: row.get(11)?,
                            score: 1.0 / (1.0 + positive * 0.25),
                            match_mode: "fts5_bm25".to_string(),
                            source_status: row.get(13)?,
                        },
                        row.get::<_, Option<String>>(14)?,
                    ))
                },
            )
            .map_err(|e| format!("Failed executing episodic FTS5 search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding episodic FTS5 hits: {e}"))?;
        (rows, "fts5_bm25")
    } else {
        let like_pat = if query_trim.is_empty() {
            None
        } else {
            Some(format!("%{}%", escape_like_pattern(query_trim)))
        };
        let sql = "
            SELECT e.seq, e.event_id, e.correlation_id, e.agent_id, e.run_id, e.session_id, e.task_id,
                   COALESCE(t.project_workspace, s.working_directory) AS project_workspace,
                   e.event_type, e.source, e.occurred_at, e.payload_json,
                   CASE WHEN e.session_id IS NOT NULL AND s.id IS NULL THEN 'missing_session'
                        WHEN e.task_id IS NOT NULL AND t.id IS NULL THEN 'missing_task'
                        ELSE 'ok' END AS src_status,
                   s.working_directory
            FROM execution_events e
            LEFT JOIN agent_sessions s ON s.id = e.session_id
            LEFT JOIN tasks t ON t.id = e.task_id
            WHERE (?1 IS NULL OR e.payload_json LIKE ?1 ESCAPE '\\' OR e.event_type LIKE ?1 ESCAPE '\\' OR e.source LIKE ?1 ESCAPE '\\')
              AND (?2 IS NULL OR e.agent_id = ?2)
              AND (?3 IS NULL OR e.session_id = ?3)
              AND (?4 IS NULL OR e.task_id = ?4)
              AND (?5 IS NULL OR e.run_id = ?5)
              AND (?6 IS NULL OR e.event_type = ?6)
            ORDER BY e.seq DESC
            LIMIT ?7";
        let mut stmt = conn
            .prepare(sql)
            .map_err(|e| format!("Failed preparing episodic fallback query: {e}"))?;
        let raw_limit = capped * 3;
        let rows = stmt
            .query_map(
                params![
                    &like_pat,
                    &effective_agent,
                    &input.session_id,
                    &input.task_id,
                    &input.run_id,
                    &input.event_type,
                    raw_limit,
                ],
                |row| {
                    Ok((
                        EpisodicEventHit {
                            seq: row.get(0)?,
                            event_id: row.get(1)?,
                            correlation_id: row.get(2)?,
                            agent_id: row.get(3)?,
                            run_id: row.get(4)?,
                            session_id: row.get(5)?,
                            task_id: row.get(6)?,
                            project_workspace: row.get(7)?,
                            event_type: row.get(8)?,
                            source: row.get(9)?,
                            occurred_at: row.get(10)?,
                            payload_json: row.get(11)?,
                            score: 0.75,
                            match_mode: if query_trim.is_empty() {
                                "chronological".to_string()
                            } else {
                                "like_fallback".to_string()
                            },
                            source_status: row.get(12)?,
                        },
                        row.get::<_, Option<String>>(13)?,
                    ))
                },
            )
            .map_err(|e| format!("Failed executing episodic fallback search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding episodic fallback hits: {e}"))?;
        (rows, if query_trim.is_empty() { "chronological" } else { "like_fallback" })
    };

    let _ = mode;
    let mut out = Vec::new();
    for (hit, working_dir) in hits {
        if let Some(ref required_ws) = canonical_ws_filter {
            let hit_ws = hit.project_workspace.as_deref().or(working_dir.as_deref());
            if let Some(hw) = hit_ws {
                // Canonicalize stored paths too so Windows 8.3 short names (RUNNER~1 vs runneradmin) match.
                let canon_hw = canonicalize_workspace_root(hw)
                    .map(|c| c.display_root)
                    .unwrap_or_else(|_| hw.to_string());
                if !canon_hw.eq_ignore_ascii_case(required_ws.as_str()) {
                    continue;
                }
            }
        }
        out.push(hit);
        if out.len() >= capped as usize {
            break;
        }
    }
    Ok(out)
}

pub fn read_episodic_slice_conn(
    conn: &Connection,
    input: &ReadEpisodicSliceInput,
) -> Result<Vec<EpisodicEventHit>, String> {
    if !input.caller.is_human_caller
        && input
            .caller
            .caller_agent_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
    {
        return Err("Forbidden: reading session history requires callerAgentId or human caller".to_string());
    }

    let window = input.window.unwrap_or(5).clamp(1, 25);
    let mut session_id = input.session_id.clone();

    if let Some(anchor) = input.anchor_seq {
        let row: Option<(String, Option<String>)> = conn
            .query_row(
                "SELECT agent_id, session_id FROM execution_events WHERE seq = ?1 LIMIT 1",
                params![anchor],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        let Some((anchor_agent, anchor_sess)) = row else {
            return Ok(Vec::new());
        };
        if !input.caller.is_human_caller
            && input.caller.caller_agent_id.as_deref() != Some(anchor_agent.as_str())
        {
            return Err(format!(
                "Forbidden: agent cannot read history slice owned by '{anchor_agent}'"
            ));
        }
        if session_id.is_none() {
            session_id = anchor_sess;
        }
    }

    let (min_seq, max_seq) = match input.anchor_seq {
        Some(a) => ((a - window).max(1), a + window),
        None => (1_i64, i64::MAX),
    };

    let effective_agent = if input.caller.is_human_caller {
        None
    } else {
        input.caller.caller_agent_id.clone()
    };

    let sql = "
        SELECT e.seq, e.event_id, e.correlation_id, e.agent_id, e.run_id, e.session_id, e.task_id,
               COALESCE(t.project_workspace, s.working_directory) AS project_workspace,
               e.event_type, e.source, e.occurred_at, e.payload_json,
               CASE WHEN e.session_id IS NOT NULL AND s.id IS NULL THEN 'missing_session'
                    WHEN e.task_id IS NOT NULL AND t.id IS NULL THEN 'missing_task'
                    ELSE 'ok' END AS src_status
        FROM execution_events e
        LEFT JOIN agent_sessions s ON s.id = e.session_id
        LEFT JOIN tasks t ON t.id = e.task_id
        WHERE (?1 IS NULL OR e.session_id = ?1)
          AND (?2 IS NULL OR e.agent_id = ?2)
          AND e.seq BETWEEN ?3 AND ?4
        ORDER BY e.seq ASC
        LIMIT 50";
    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| format!("Failed preparing episodic slice query: {e}"))?;
    let rows = stmt
        .query_map(
            params![&session_id, &effective_agent, min_seq, max_seq],
            |row| {
                Ok(EpisodicEventHit {
                    seq: row.get(0)?,
                    event_id: row.get(1)?,
                    correlation_id: row.get(2)?,
                    agent_id: row.get(3)?,
                    run_id: row.get(4)?,
                    session_id: row.get(5)?,
                    task_id: row.get(6)?,
                    project_workspace: row.get(7)?,
                    event_type: row.get(8)?,
                    source: row.get(9)?,
                    occurred_at: row.get(10)?,
                    payload_json: row.get(11)?,
                    score: 1.0,
                    match_mode: "context_slice".to_string(),
                    source_status: row.get(12)?,
                })
            },
        )
        .map_err(|e| format!("Failed querying episodic slice: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding episodic slice: {e}"))?;
    Ok(rows)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertMemoryEmbeddingInput {
    pub memory_id: String,
    pub model_id: String,
    pub dimensions: i64,
    pub content_hash: String,
    pub vector: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEmbeddingRecord {
    pub memory_id: String,
    pub model_id: String,
    pub dimensions: i64,
    pub content_hash: String,
    pub vector: Vec<f32>,
    pub updated_at: String,
}

pub fn upsert_memory_embedding_conn(
    conn: &Connection,
    input: &UpsertMemoryEmbeddingInput,
) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("memoryId", &input.memory_id)?;
    let model_id = input.model_id.trim();
    if model_id.is_empty() || input.dimensions <= 0 || input.vector.len() != input.dimensions as usize {
        return Err("Invalid embedding modelId, dimensions, or vector length mismatch".to_string());
    }
    let existing_model: Option<(String, i64)> = conn
        .query_row(
            "SELECT model_id, dimensions FROM memory_embeddings LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    if let Some((cur_model, cur_dim)) = existing_model {
        if cur_model != model_id || cur_dim != input.dimensions {
            return Err(format!(
                "Embedding model mismatch: store uses '{cur_model}' ({cur_dim}d), got '{model_id}' ({}d); clear/reindex before switching models",
                input.dimensions
            ));
        }
    }
    let mut blob = Vec::with_capacity(input.vector.len() * 4);
    for v in &input.vector {
        blob.extend_from_slice(&v.to_le_bytes());
    }
    let now_iso = current_utc_iso();
    conn.execute(
        "INSERT INTO memory_embeddings (memory_id, model_id, dimensions, content_hash, vector_blob, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(memory_id) DO UPDATE SET
            model_id = excluded.model_id,
            dimensions = excluded.dimensions,
            content_hash = excluded.content_hash,
            vector_blob = excluded.vector_blob,
            updated_at = excluded.updated_at",
        params![&clean_id, model_id, input.dimensions, input.content_hash.trim(), &blob, &now_iso],
    )
    .map_err(|e| format!("Failed upserting memory embedding '{clean_id}': {e}"))?;
    Ok(())
}

pub fn list_memory_embeddings_conn(
    conn: &Connection,
    model_id: &str,
    dimensions: i64,
) -> Result<Vec<MemoryEmbeddingRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT e.memory_id, e.model_id, e.dimensions, e.content_hash, e.vector_blob, e.updated_at
             FROM memory_embeddings e
             JOIN memories m ON m.id = e.memory_id
             WHERE e.model_id = ?1 AND e.dimensions = ?2
               AND m.review_status = 'active' AND m.deleted_at IS NULL",
        )
        .map_err(|e| format!("Failed preparing memory_embeddings query: {e}"))?;
    let rows = stmt
        .query_map(params![model_id.trim(), dimensions], |row| {
            let blob: Vec<u8> = row.get(4)?;
            let (emb_chunks, _) = blob.as_chunks::<4>();
            let vec_f32: Vec<f32> = emb_chunks
                .iter()
                .map(|c| f32::from_le_bytes(*c))
                .collect();
            Ok(MemoryEmbeddingRecord {
                memory_id: row.get(0)?,
                model_id: row.get(1)?,
                dimensions: row.get(2)?,
                content_hash: row.get(3)?,
                vector: vec_f32,
                updated_at: row.get(5)?,
            })
        })
        .map_err(|e| format!("Failed querying memory embeddings: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding memory embeddings: {e}"))?;
    Ok(rows)
}

pub fn clear_memory_embeddings_conn(conn: &Connection) -> Result<usize, String> {
    conn.execute("DELETE FROM memory_embeddings", [])
        .map_err(|e| format!("Failed clearing memory embeddings: {e}"))
}

// ---------- Skills, Capabilities, Profiles, Grants, Snapshots, MCP Servers ----------

pub fn upsert_skill_registry_conn(conn: &Connection, rec: &SkillRegistryRecord) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("skillId", &rec.id)?;
    let _ = validate_in_set(
        "origin",
        &rec.origin,
        &["bundled", "user_created", "project_local", "agent_specific", "imported"],
    )?;
    let _ = validate_in_set("trustState", &rec.trust_state, &["trusted", "unverified", "flagged", "blocked"])?;
    let _ = validate_in_set("validationStatus", &rec.validation_status, &["valid", "invalid"])?;
    conn.execute(
        "INSERT INTO skill_registry (
            id, slug, name, description, origin, source_root, skill_dir,
            content_hash, version, enabled, locked, trust_state, validation_status,
            validation_errors_json, adapter_compat_json, last_validated_at,
            last_used_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
        ON CONFLICT(id) DO UPDATE SET
            slug = excluded.slug,
            name = excluded.name,
            description = excluded.description,
            origin = excluded.origin,
            source_root = excluded.source_root,
            skill_dir = excluded.skill_dir,
            content_hash = excluded.content_hash,
            version = excluded.version,
            enabled = excluded.enabled,
            trust_state = excluded.trust_state,
            validation_status = excluded.validation_status,
            validation_errors_json = excluded.validation_errors_json,
            adapter_compat_json = excluded.adapter_compat_json,
            last_validated_at = excluded.last_validated_at,
            last_used_at = COALESCE(excluded.last_used_at, skill_registry.last_used_at),
            updated_at = excluded.updated_at",
        params![
            &clean_id,
            rec.slug.trim(),
            rec.name.trim(),
            rec.description.trim(),
            &rec.origin,
            rec.source_root.trim(),
            rec.skill_dir.trim(),
            rec.content_hash.trim(),
            &rec.version,
            i64::from(rec.enabled),
            i64::from(rec.locked),
            &rec.trust_state,
            &rec.validation_status,
            &rec.validation_errors_json,
            &rec.adapter_compat_json,
            &rec.last_validated_at,
            &rec.last_used_at,
            &rec.created_at,
            &rec.updated_at,
        ],
    )
    .map_err(|e| format!("Failed upserting skill_registry '{clean_id}': {e}"))?;
    Ok(())
}

pub fn set_skill_flags_conn(
    conn: &Connection,
    skill_id: &str,
    enabled: Option<bool>,
    locked: Option<bool>,
    trust_state: Option<&str>,
) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("skillId", skill_id)?;
    if let Some(ts) = trust_state {
        let _ = validate_in_set("trustState", ts, &["trusted", "unverified", "flagged", "blocked"])?;
    }
    let now_iso = current_utc_iso();
    let changed = conn
        .execute(
            "UPDATE skill_registry
             SET enabled = COALESCE(?1, enabled),
                 locked = COALESCE(?2, locked),
                 trust_state = COALESCE(?3, trust_state),
                 updated_at = ?4
             WHERE id = ?5",
            params![
                enabled.map(i64::from),
                locked.map(i64::from),
                trust_state,
                &now_iso,
                &clean_id,
            ],
        )
        .map_err(|e| format!("Failed updating skill flags '{clean_id}': {e}"))?;
    if changed == 0 {
        return Err(format!("Skill '{clean_id}' not found"));
    }
    Ok(())
}

pub fn list_skill_registry_conn(conn: &Connection) -> Result<Vec<SkillRegistryRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, slug, name, description, origin, source_root, skill_dir,
                    content_hash, version, enabled, locked, trust_state, validation_status,
                    validation_errors_json, adapter_compat_json, last_validated_at,
                    last_used_at, created_at, updated_at
             FROM skill_registry
             ORDER BY origin ASC, slug ASC",
        )
        .map_err(|e| format!("Failed preparing skill_registry query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(SkillRegistryRecord {
                id: row.get(0)?,
                slug: row.get(1)?,
                name: row.get(2)?,
                description: row.get(3)?,
                origin: row.get(4)?,
                source_root: row.get(5)?,
                skill_dir: row.get(6)?,
                content_hash: row.get(7)?,
                version: row.get(8)?,
                enabled: row.get::<_, i64>(9)? != 0,
                locked: row.get::<_, i64>(10)? != 0,
                trust_state: row.get(11)?,
                validation_status: row.get(12)?,
                validation_errors_json: row.get(13)?,
                adapter_compat_json: row.get(14)?,
                last_validated_at: row.get(15)?,
                last_used_at: row.get(16)?,
                created_at: row.get(17)?,
                updated_at: row.get(18)?,
            })
        })
        .map_err(|e| format!("Failed querying skill_registry: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding skill_registry: {e}"))?;
    Ok(rows)
}

pub fn upsert_skill_write_candidate_conn(
    conn: &Connection,
    rec: &SkillWriteCandidateRecord,
) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("skillCandidateId", &rec.id)?;
    let _ = validate_in_set("operation", &rec.operation, &["create", "update"])?;
    let _ = validate_in_set("securityScanStatus", &rec.security_scan_status, &["passed", "flagged", "rejected"])?;
    let _ = validate_in_set("status", &rec.status, &["pending_review", "approved", "rejected", "expired"])?;
    conn.execute(
        "INSERT INTO skill_write_candidates (
            id, skill_id, slug, target_root, operation, base_content_hash,
            proposed_files_json, diff_text, change_digest, proposer_agent_id,
            security_scan_status, security_findings_json, status, decided_by,
            decision_reason, created_at, decided_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
        ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            decided_by = excluded.decided_by,
            decision_reason = excluded.decision_reason,
            decided_at = excluded.decided_at",
        params![
            &clean_id,
            &rec.skill_id,
            rec.slug.trim(),
            rec.target_root.trim(),
            &rec.operation,
            &rec.base_content_hash,
            &rec.proposed_files_json,
            &rec.diff_text,
            rec.change_digest.trim(),
            rec.proposer_agent_id.trim(),
            &rec.security_scan_status,
            &rec.security_findings_json,
            &rec.status,
            &rec.decided_by,
            &rec.decision_reason,
            &rec.created_at,
            &rec.decided_at,
        ],
    )
    .map_err(|e| format!("Failed upserting skill_write_candidate '{clean_id}': {e}"))?;
    Ok(())
}

pub fn list_skill_write_candidates_conn(
    conn: &Connection,
    status: Option<&str>,
) -> Result<Vec<SkillWriteCandidateRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, skill_id, slug, target_root, operation, base_content_hash,
                    proposed_files_json, diff_text, change_digest, proposer_agent_id,
                    security_scan_status, security_findings_json, status, decided_by,
                    decision_reason, created_at, decided_at
             FROM skill_write_candidates
             WHERE (?1 IS NULL OR status = ?1)
             ORDER BY created_at DESC",
        )
        .map_err(|e| format!("Failed preparing skill_write_candidates query: {e}"))?;
    let rows = stmt
        .query_map(params![status], |row| {
            Ok(SkillWriteCandidateRecord {
                id: row.get(0)?,
                skill_id: row.get(1)?,
                slug: row.get(2)?,
                target_root: row.get(3)?,
                operation: row.get(4)?,
                base_content_hash: row.get(5)?,
                proposed_files_json: row.get(6)?,
                diff_text: row.get(7)?,
                change_digest: row.get(8)?,
                proposer_agent_id: row.get(9)?,
                security_scan_status: row.get(10)?,
                security_findings_json: row.get(11)?,
                status: row.get(12)?,
                decided_by: row.get(13)?,
                decision_reason: row.get(14)?,
                created_at: row.get(15)?,
                decided_at: row.get(16)?,
            })
        })
        .map_err(|e| format!("Failed querying skill_write_candidates: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding skill_write_candidates: {e}"))?;
    Ok(rows)
}

fn validate_mcp_env_refs_json(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok("{}".to_string());
    }
    let val: serde_json::Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid envRefsJson: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "envRefsJson must be a JSON object".to_string())?;
    for (k, v) in obj {
        let key_trim = k.trim();
        if key_trim.is_empty() || key_trim.contains('=') || key_trim.contains('\0') {
            return Err(format!("Invalid MCP env reference key '{key_trim}'"));
        }
        let ref_val = v
            .as_str()
            .ok_or_else(|| format!("MCP envRefs['{key_trim}'] must be a string reference"))?
            .trim();
        let ok_ref = ref_val == "required"
            || ref_val == "unconfigured_env_ref"
            || ref_val.starts_with("vault:atelier:mcp_env:")
            || ref_val.starts_with("atelier:mcp_env:")
            || ref_val.starts_with("vault:atelier:mcp:")
            || ref_val.starts_with("atelier:mcp:")
            || ref_val.starts_with("config:");
        if !ok_ref {
            return Err(format!(
                "MCP envRefs['{key_trim}'] must be an opaque vault/config reference, never a raw secret"
            ));
        }
    }
    Ok(val.to_string())
}

fn validate_mcp_args_json(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok("[]".to_string());
    }
    let val: serde_json::Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid argsJson: {e}"))?;
    let arr = val
        .as_array()
        .ok_or_else(|| "MCP argsJson must be a JSON array, never a shell command string".to_string())?;
    for item in arr {
        let s = item
            .as_str()
            .ok_or_else(|| "Every MCP argument must be a string".to_string())?;
        if s.contains('\0') {
            return Err("MCP argument contains forbidden NUL byte".to_string());
        }
    }
    Ok(val.to_string())
}

pub fn upsert_mcp_server_conn(conn: &Connection, rec: &McpServerRecord) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("mcpServerId", &rec.id)?;
    let _ = validate_in_set(
        "transport",
        &rec.transport,
        &["streamable_http", "stdio_unsupported", "stdio_supervised"],
    )?;
    let _ = validate_in_set(
        "trustState",
        &rec.trust_state,
        &["untrusted", "pending_trust", "trusted", "revoked", "blocked"],
    )?;
    let _ = validate_in_set(
        "connectionState",
        &rec.connection_state,
        &[
            "discovered",
            "disabled",
            "pending_authorization",
            "connecting",
            "connected",
            "degraded",
            "failed",
            "disconnected",
            "unavailable",
            "revoked",
            "unsupported_transport",
        ],
    )?;
    let clean_scope = validate_in_set("scope", &rec.scope, &["personal", "project"])?;
    let clean_args = validate_mcp_args_json(&rec.args_json)?;
    let clean_env_refs = validate_mcp_env_refs_json(&rec.env_refs_json)?;
    let clean_secret_ref = validate_mcp_secret_ref(rec.secret_ref.as_deref())?;
    conn.execute(
        "INSERT INTO mcp_servers (
            id, workspace_root, display_name, transport, endpoint_or_target, secret_ref,
            protocol_version, enabled, trust_state, connection_state, tool_list_hash,
            tools_manifest_json, last_error, last_discovered_at,
            config_version, scope, args_json, env_refs_json, settings_json,
            allowed_tools_json, permission_meta_json, last_health_at, active_pid,
            created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)
        ON CONFLICT(id) DO UPDATE SET
            workspace_root = excluded.workspace_root,
            display_name = excluded.display_name,
            transport = excluded.transport,
            endpoint_or_target = excluded.endpoint_or_target,
            secret_ref = excluded.secret_ref,
            protocol_version = excluded.protocol_version,
            enabled = excluded.enabled,
            trust_state = excluded.trust_state,
            connection_state = excluded.connection_state,
            tool_list_hash = excluded.tool_list_hash,
            tools_manifest_json = excluded.tools_manifest_json,
            last_error = excluded.last_error,
            last_discovered_at = excluded.last_discovered_at,
            config_version = excluded.config_version,
            scope = excluded.scope,
            args_json = excluded.args_json,
            env_refs_json = excluded.env_refs_json,
            settings_json = excluded.settings_json,
            allowed_tools_json = excluded.allowed_tools_json,
            permission_meta_json = excluded.permission_meta_json,
            last_health_at = excluded.last_health_at,
            active_pid = excluded.active_pid,
            updated_at = excluded.updated_at",
        params![
            &clean_id,
            rec.workspace_root.trim(),
            rec.display_name.trim(),
            &rec.transport,
            rec.endpoint_or_target.trim(),
            &clean_secret_ref,
            &rec.protocol_version,
            i64::from(rec.enabled),
            &rec.trust_state,
            &rec.connection_state,
            &rec.tool_list_hash,
            &rec.tools_manifest_json,
            &rec.last_error,
            &rec.last_discovered_at,
            rec.config_version.max(1),
            &clean_scope,
            &clean_args,
            &clean_env_refs,
            &rec.settings_json,
            &rec.allowed_tools_json,
            &rec.permission_meta_json,
            &rec.last_health_at,
            &rec.active_pid,
            &rec.created_at,
            &rec.updated_at,
        ],
    )
    .map_err(|e| format!("Failed upserting mcp_server '{clean_id}': {e}"))?;
    Ok(())
}

pub fn list_mcp_servers_conn(conn: &Connection) -> Result<Vec<McpServerRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, workspace_root, display_name, transport, endpoint_or_target, secret_ref,
                    protocol_version, enabled, trust_state, connection_state, tool_list_hash,
                    tools_manifest_json, last_error, last_discovered_at,
                    config_version, scope, args_json, env_refs_json, settings_json,
                    allowed_tools_json, permission_meta_json, last_health_at, active_pid,
                    created_at, updated_at
             FROM mcp_servers ORDER BY display_name ASC, id ASC",
        )
        .map_err(|e| format!("Failed preparing mcp_servers query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(McpServerRecord {
                id: row.get(0)?,
                workspace_root: row.get(1)?,
                display_name: row.get(2)?,
                transport: row.get(3)?,
                endpoint_or_target: row.get(4)?,
                secret_ref: row.get(5)?,
                protocol_version: row.get(6)?,
                enabled: row.get::<_, i64>(7)? != 0,
                trust_state: row.get(8)?,
                connection_state: row.get(9)?,
                tool_list_hash: row.get(10)?,
                tools_manifest_json: row.get(11)?,
                last_error: row.get(12)?,
                last_discovered_at: row.get(13)?,
                config_version: row.get(14)?,
                scope: row.get(15)?,
                args_json: row.get(16)?,
                env_refs_json: row.get(17)?,
                settings_json: row.get(18)?,
                allowed_tools_json: row.get(19)?,
                permission_meta_json: row.get(20)?,
                last_health_at: row.get(21)?,
                active_pid: row.get(22)?,
                created_at: row.get(23)?,
                updated_at: row.get(24)?,
            })
        })
        .map_err(|e| format!("Failed querying mcp_servers: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding mcp_servers: {e}"))?;
    Ok(rows)
}

pub fn get_mcp_server_conn(conn: &Connection, server_id: &str) -> Result<Option<McpServerRecord>, String> {
    let clean_id = sanitize_runtime_id("mcpServerId", server_id)?;
    let list = list_mcp_servers_conn(conn)?;
    Ok(list.into_iter().find(|s| s.id == clean_id))
}

pub fn delete_mcp_server_conn(conn: &Connection, server_id: &str) -> Result<bool, String> {
    let clean_id = sanitize_runtime_id("mcpServerId", server_id)?;
    let count = conn
        .execute("DELETE FROM mcp_servers WHERE id = ?1", params![&clean_id])
        .map_err(|e| format!("Failed deleting mcp_server '{clean_id}': {e}"))?;
    Ok(count > 0)
}

pub fn is_mcp_server_trusted_and_enabled(conn: &Connection, server_id: &str) -> Result<bool, String> {
    let clean_id = sanitize_runtime_id("mcpServerId", server_id)?;
    let row: Option<(i64, String)> = conn
        .query_row(
            "SELECT enabled, trust_state FROM mcp_servers WHERE id = ?1 LIMIT 1",
            params![&clean_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    Ok(matches!(row, Some((1, ts)) if ts == "trusted"))
}

pub fn upsert_capability_registry_conn(
    conn: &Connection,
    rec: &CapabilityRegistryRecord,
) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("capabilityId", &rec.capability_id)?;
    let _ = validate_in_set("kind", &rec.kind, &["builtin", "mcp", "knowledge", "provider", "extension"])?;
    let _ = validate_in_set(
        "riskClass",
        &rec.risk_class,
        &[
            "read_only_local",
            "read_only_external",
            "workspace_write",
            "process_exec",
            "external_write",
            "destructive",
            "sensitive_access",
        ],
    )?;
    let _ = validate_in_set(
        "approvalPolicy",
        &rec.approval_policy,
        &["auto_allow", "grant_or_approve", "always_approve", "deny"],
    )?;
    conn.execute(
        "INSERT INTO capability_registry (
            capability_id, provider_id, kind, name, display_name, description, version,
            input_schema_json, output_schema_json, source_ref, trust_state, availability,
            required_scopes_json, risk_class, approval_policy, timeout_ms, enabled, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
        ON CONFLICT(capability_id) DO UPDATE SET
            provider_id = excluded.provider_id,
            kind = excluded.kind,
            name = excluded.name,
            display_name = excluded.display_name,
            description = excluded.description,
            version = excluded.version,
            input_schema_json = excluded.input_schema_json,
            output_schema_json = excluded.output_schema_json,
            source_ref = excluded.source_ref,
            trust_state = excluded.trust_state,
            availability = excluded.availability,
            required_scopes_json = excluded.required_scopes_json,
            risk_class = excluded.risk_class,
            approval_policy = excluded.approval_policy,
            timeout_ms = excluded.timeout_ms,
            enabled = excluded.enabled,
            updated_at = excluded.updated_at",
        params![
            &clean_id,
            rec.provider_id.trim(),
            &rec.kind,
            rec.name.trim(),
            rec.display_name.trim(),
            rec.description.trim(),
            rec.version.trim(),
            &rec.input_schema_json,
            &rec.output_schema_json,
            rec.source_ref.trim(),
            rec.trust_state.trim(),
            rec.availability.trim(),
            &rec.required_scopes_json,
            &rec.risk_class,
            &rec.approval_policy,
            rec.timeout_ms.clamp(500, 300_000),
            i64::from(rec.enabled),
            &rec.updated_at,
        ],
    )
    .map_err(|e| format!("Failed upserting capability_registry '{clean_id}': {e}"))?;
    Ok(())
}

pub fn list_capability_registry_conn(conn: &Connection) -> Result<Vec<CapabilityRegistryRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT capability_id, provider_id, kind, name, display_name, description, version,
                    input_schema_json, output_schema_json, source_ref, trust_state, availability,
                    required_scopes_json, risk_class, approval_policy, timeout_ms, enabled, updated_at
             FROM capability_registry ORDER BY kind ASC, capability_id ASC",
        )
        .map_err(|e| format!("Failed preparing capability_registry query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(CapabilityRegistryRecord {
                capability_id: row.get(0)?,
                provider_id: row.get(1)?,
                kind: row.get(2)?,
                name: row.get(3)?,
                display_name: row.get(4)?,
                description: row.get(5)?,
                version: row.get(6)?,
                input_schema_json: row.get(7)?,
                output_schema_json: row.get(8)?,
                source_ref: row.get(9)?,
                trust_state: row.get(10)?,
                availability: row.get(11)?,
                required_scopes_json: row.get(12)?,
                risk_class: row.get(13)?,
                approval_policy: row.get(14)?,
                timeout_ms: row.get(15)?,
                enabled: row.get::<_, i64>(16)? != 0,
                updated_at: row.get(17)?,
            })
        })
        .map_err(|e| format!("Failed querying capability_registry: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding capability_registry: {e}"))?;
    Ok(rows)
}

pub fn upsert_agent_capability_profile_conn(
    conn: &Connection,
    rec: &AgentCapabilityProfileRecord,
) -> Result<(), String> {
    let agent_id = sanitize_runtime_id("agentId", &rec.agent_id)?;
    conn.execute(
        "INSERT INTO agent_capability_profiles (
            agent_id, allowed_capabilities_json, denied_capabilities_json,
            allowed_mcp_servers_json, allowed_skills_json, allowed_memory_scopes_json,
            allowed_workspace_roots_json, default_approval_level, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        ON CONFLICT(agent_id) DO UPDATE SET
            allowed_capabilities_json = excluded.allowed_capabilities_json,
            denied_capabilities_json = excluded.denied_capabilities_json,
            allowed_mcp_servers_json = excluded.allowed_mcp_servers_json,
            allowed_skills_json = excluded.allowed_skills_json,
            allowed_memory_scopes_json = excluded.allowed_memory_scopes_json,
            allowed_workspace_roots_json = excluded.allowed_workspace_roots_json,
            default_approval_level = excluded.default_approval_level,
            updated_at = excluded.updated_at",
        params![
            &agent_id,
            &rec.allowed_capabilities_json,
            &rec.denied_capabilities_json,
            &rec.allowed_mcp_servers_json,
            &rec.allowed_skills_json,
            &rec.allowed_memory_scopes_json,
            &rec.allowed_workspace_roots_json,
            rec.default_approval_level.trim(),
            &rec.updated_at,
        ],
    )
    .map_err(|e| format!("Failed upserting agent_capability_profile '{agent_id}': {e}"))?;
    Ok(())
}

pub fn get_agent_capability_profile_conn(
    conn: &Connection,
    agent_id: &str,
) -> Result<Option<AgentCapabilityProfileRecord>, String> {
    let clean = sanitize_runtime_id("agentId", agent_id)?;
    match conn.query_row(
        "SELECT agent_id, allowed_capabilities_json, denied_capabilities_json,
                allowed_mcp_servers_json, allowed_skills_json, allowed_memory_scopes_json,
                allowed_workspace_roots_json, default_approval_level, updated_at
         FROM agent_capability_profiles WHERE agent_id = ?1 LIMIT 1",
        params![&clean],
        |row| {
            Ok(AgentCapabilityProfileRecord {
                agent_id: row.get(0)?,
                allowed_capabilities_json: row.get(1)?,
                denied_capabilities_json: row.get(2)?,
                allowed_mcp_servers_json: row.get(3)?,
                allowed_skills_json: row.get(4)?,
                allowed_memory_scopes_json: row.get(5)?,
                allowed_workspace_roots_json: row.get(6)?,
                default_approval_level: row.get(7)?,
                updated_at: row.get(8)?,
            })
        },
    ) {
        Ok(r) => Ok(Some(r)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading agent capability profile '{clean}': {e}")),
    }
}

pub fn upsert_capability_grant_conn(
    conn: &Connection,
    rec: &CapabilityGrantRecord,
) -> Result<(), String> {
    let clean_id = sanitize_runtime_id("grantId", &rec.id)?;
    let clean_cap = sanitize_runtime_id("capabilityId", &rec.capability_id)?;
    let clean_agent = sanitize_runtime_id("agentId", &rec.agent_id)?;
    conn.execute(
        "INSERT INTO capability_grants (
            id, capability_id, provider_version, agent_id, workspace_root,
            allowed_operations_json, resource_scope, approval_policy, granted_by,
            revoked_at, expires_at, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        ON CONFLICT(id) DO UPDATE SET
            revoked_at = excluded.revoked_at,
            expires_at = excluded.expires_at,
            approval_policy = excluded.approval_policy",
        params![
            &clean_id,
            &clean_cap,
            rec.provider_version.trim(),
            &clean_agent,
            rec.workspace_root.trim(),
            &rec.allowed_operations_json,
            rec.resource_scope.trim(),
            rec.approval_policy.trim(),
            rec.granted_by.trim(),
            &rec.revoked_at,
            &rec.expires_at,
            &rec.created_at,
        ],
    )
    .map_err(|e| format!("Failed upserting capability_grant '{clean_id}': {e}"))?;
    Ok(())
}

pub fn list_capability_grants_conn(
    conn: &Connection,
    agent_id: Option<&str>,
) -> Result<Vec<CapabilityGrantRecord>, String> {
    let now_iso = current_utc_iso();
    let mut stmt = conn
        .prepare(
            "SELECT id, capability_id, provider_version, agent_id, workspace_root,
                    allowed_operations_json, resource_scope, approval_policy, granted_by,
                    revoked_at, expires_at, created_at
             FROM capability_grants
             WHERE (?1 IS NULL OR agent_id = ?1)
               AND revoked_at IS NULL
               AND (expires_at IS NULL OR expires_at > ?2)
             ORDER BY created_at DESC",
        )
        .map_err(|e| format!("Failed preparing capability_grants query: {e}"))?;
    let rows = stmt
        .query_map(params![agent_id, &now_iso], |row| {
            Ok(CapabilityGrantRecord {
                id: row.get(0)?,
                capability_id: row.get(1)?,
                provider_version: row.get(2)?,
                agent_id: row.get(3)?,
                workspace_root: row.get(4)?,
                allowed_operations_json: row.get(5)?,
                resource_scope: row.get(6)?,
                approval_policy: row.get(7)?,
                granted_by: row.get(8)?,
                revoked_at: row.get(9)?,
                expires_at: row.get(10)?,
                created_at: row.get(11)?,
            })
        })
        .map_err(|e| format!("Failed querying capability_grants: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding capability_grants: {e}"))?;
    Ok(rows)
}

pub fn insert_run_capability_snapshot_conn(
    conn: &Connection,
    rec: &RunCapabilitySnapshotRecord,
) -> Result<(), String> {
    let clean_run = sanitize_runtime_id("runId", &rec.run_id)?;
    conn.execute(
        "INSERT OR IGNORE INTO run_capability_snapshots (
            run_id, agent_id, task_id, snapshot_digest, snapshot_json, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            &clean_run,
            rec.agent_id.trim(),
            &rec.task_id,
            rec.snapshot_digest.trim(),
            &rec.snapshot_json,
            &rec.created_at,
        ],
    )
    .map_err(|e| format!("Failed inserting run_capability_snapshot '{clean_run}': {e}"))?;
    Ok(())
}

pub fn get_run_capability_snapshot_conn(
    conn: &Connection,
    run_id: &str,
) -> Result<Option<RunCapabilitySnapshotRecord>, String> {
    let clean_run = sanitize_runtime_id("runId", run_id)?;
    match conn.query_row(
        "SELECT run_id, agent_id, task_id, snapshot_digest, snapshot_json, created_at
         FROM run_capability_snapshots WHERE run_id = ?1 LIMIT 1",
        params![&clean_run],
        |row| {
            Ok(RunCapabilitySnapshotRecord {
                run_id: row.get(0)?,
                agent_id: row.get(1)?,
                task_id: row.get(2)?,
                snapshot_digest: row.get(3)?,
                snapshot_json: row.get(4)?,
                created_at: row.get(5)?,
            })
        },
    ) {
        Ok(r) => Ok(Some(r)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading run_capability_snapshot '{clean_run}': {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations::{
        apply_migrations_up_to, apply_pending_migrations, upsert_agent_session_conn,
        upsert_runtime_agent_conn, upsert_task_conn, AgentSessionRecord, RuntimeAgentRecord,
        TaskRecord, LATEST_SCHEMA_VERSION,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_db_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("atelier_p6_{label}_{}_{nanos}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn seed_v1_schema(conn: &Connection) {
        conn.execute_batch(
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
            INSERT INTO workspaces VALUES ('default', 'starter', 'atelier-starter-v1', '1.0.0', 2, 293, '{\"items\":[]}', 'chk293', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
            INSERT INTO app_settings VALUES ('atelier.qualityTier.v1', 'high', '2026-01-01T00:00:00Z');",
        )
        .expect("seed v1 schema");
    }

    #[test]
    fn sha256_matches_nist_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn upgrades_from_v1_v2_v3_v4_and_v5_to_v6_preserving_starter_data() {
        const { assert!(LATEST_SCHEMA_VERSION >= 6) };
        for start_ver in [1_i64, 2, 3, 4, 5] {
            let dir = make_temp_db_dir(&format!("mig_from_v{start_ver}"));
            let db_path = dir.join("atelieros.db");
            {
                let mut conn = Connection::open(&db_path).expect("open temp db");
                seed_v1_schema(&conn);
                if start_ver >= 2 {
                    let r = apply_migrations_up_to(&db_path, &mut conn, start_ver, "2026-06-01T00:00:00Z")
                        .expect("apply partial migrations");
                    assert_eq!(r.current_version, start_ver);
                }
                if start_ver >= 3 {
                    let ag = RuntimeAgentRecord {
                        id: "agent_legacy".to_string(),
                        display_name: "Legacy Agent".to_string(),
                        role: "Engineer".to_string(),
                        goal: "Preserve history".to_string(),
                        department: None,
                        runtime_adapter: "gateway_api".to_string(),
                        provider_id: None,
                        model_preference: None,
                        effort_preference: None,
                        workspace_root: dir.display().to_string(),
                        isolation_mode: "host_supervised".to_string(),
                        state: "ready".to_string(),
                        desk_item_id: None,
                        parent_agent_id: None,
                        policy_profile: "{}".to_string(),
                        budget_profile: "{}".to_string(),
                        last_transition_reason: None,
                        created_at: "2026-06-01T00:00:00Z".to_string(),
                        updated_at: "2026-06-01T00:00:00Z".to_string(),
                    };
                    let _ = conn.execute(
                        "INSERT INTO agents (id, display_name, role, goal, runtime_adapter, workspace_root, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                        params![ag.id, ag.display_name, ag.role, ag.goal, ag.runtime_adapter, ag.workspace_root, ag.created_at],
                    );
                }
                let report = apply_migrations_up_to(&db_path, &mut conn, 6, "2026-12-15T00:00:00Z")
                    .expect("upgrade to v6");
                assert_eq!(report.current_version, 6);
                assert!(report.applied_versions.contains(&6));
                assert!(report.pre_migration_backup.is_some());

                let item_count: i64 = conn
                    .query_row("SELECT item_count FROM workspaces WHERE workspace_id = 'default'", [], |r| r.get(0))
                    .expect("starter count intact");
                assert_eq!(item_count, 293);

                let ver: String = conn
                    .query_row("SELECT value FROM schema_meta WHERE key = 'db_schema_version'", [], |r| r.get(0))
                    .expect("schema_meta version");
                assert_eq!(ver, "6");

                if sqlite_fts5_available(&conn) {
                    assert!(table_exists(&conn, "memory_fts").unwrap());
                    assert!(table_exists(&conn, "execution_events_fts").unwrap());
                }
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn memory_scopes_revisions_fts_triggers_candidates_and_recall() {
        let dir = make_temp_db_dir("core_memory");
        let db_path = dir.join("atelieros.db");
        let ws_a = dir.join("proj_alpha");
        let ws_b = dir.join("proj_beta");
        let _ = fs::create_dir_all(&ws_a);
        let _ = fs::create_dir_all(&ws_b);

        let mut conn = Connection::open(&db_path).expect("open db");
        seed_v1_schema(&conn);
        apply_pending_migrations(&db_path, &mut conn, "2026-12-15T00:00:00Z").expect("v6");

        let ws_a_str = ws_a.display().to_string();
        let ws_b_str = ws_b.display().to_string();
        let now = "2026-12-15T10:00:00Z".to_string();

        for ag_id in ["agent_alpha", "agent_beta"] {
            upsert_runtime_agent_conn(
                &conn,
                &RuntimeAgentRecord {
                    id: ag_id.to_string(),
                    display_name: ag_id.to_string(),
                    role: "Developer".to_string(),
                    goal: "Work".to_string(),
                    department: None,
                    runtime_adapter: "gateway_api".to_string(),
                    provider_id: None,
                    model_preference: None,
                    effort_preference: None,
                    workspace_root: ws_a_str.clone(),
                    isolation_mode: "host_supervised".to_string(),
                    state: "ready".to_string(),
                    desk_item_id: None,
                    parent_agent_id: None,
                    policy_profile: "{}".to_string(),
                    budget_profile: "{}".to_string(),
                    last_transition_reason: None,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                },
            )
            .expect("agent upsert");
            upsert_agent_capability_profile_conn(
                &conn,
                &AgentCapabilityProfileRecord {
                    agent_id: ag_id.to_string(),
                    allowed_capabilities_json: "[]".to_string(),
                    denied_capabilities_json: "[]".to_string(),
                    allowed_mcp_servers_json: "[]".to_string(),
                    allowed_skills_json: "[]".to_string(),
                    allowed_memory_scopes_json: "[\"project\",\"agent_private\",\"shared\"]".to_string(),
                    allowed_workspace_roots_json: "[]".to_string(),
                    default_approval_level: "workspace_approve_writes".to_string(),
                    updated_at: now.clone(),
                },
            )
            .expect("profile");
        }

        let human = MemoryCallerContext {
            is_human_caller: true,
            ..Default::default()
        };

        // 1. Create private + project + expired + future memories
        let priv_a = create_memory_conn(
            &mut conn,
            &CreateMemoryInput {
                id: Some("mem_priv_a".to_string()),
                scope_type: "agent_private".to_string(),
                scope_id: Some("agent_alpha".to_string()),
                project_workspace: None,
                owner_agent_id: Some("agent_alpha".to_string()),
                category: "agent_operating_knowledge".to_string(),
                title: "Alpha secret heuristic".to_string(),
                content: "Always check cargo clippy before merge".to_string(),
                source_type: "explicit_user_instruction".to_string(),
                source_id: "msg_1".to_string(),
                created_by: "user".to_string(),
                sensitivity: None,
                trust_class: Some("user_authored".to_string()),
                expires_at: None,
                reason: Some("init".to_string()),
                candidate_id: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("create priv_a");

        // Cross-agent private read MUST fail
        let beta_ctx = MemoryCallerContext {
            caller_agent_id: Some("agent_beta".to_string()),
            project_workspace: Some(ws_a_str.clone()),
            project_scope_id: None,
            is_human_caller: false,
        };
        assert!(get_memory_conn(&conn, &priv_a.id, &beta_ctx).is_err());

        // Cross-project isolation check
        let proj_a = create_memory_conn(
            &mut conn,
            &CreateMemoryInput {
                id: Some("mem_proj_a".to_string()),
                scope_type: "project".to_string(),
                scope_id: None,
                project_workspace: Some(ws_a_str.clone()),
                owner_agent_id: None,
                category: "architecture_decision".to_string(),
                title: "Database Engine Selection".to_string(),
                content: "AtelierOS uses bundled SQLite schema v6 with FTS5 enabled".to_string(),
                source_type: "explicit_user_instruction".to_string(),
                source_id: "adr_6".to_string(),
                created_by: "user".to_string(),
                sensitivity: None,
                trust_class: Some("user_authored".to_string()),
                expires_at: None,
                reason: None,
                candidate_id: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("proj_a");

        let alpha_in_b = MemoryCallerContext {
            caller_agent_id: Some("agent_alpha".to_string()),
            project_workspace: Some(ws_b_str),
            project_scope_id: None,
            is_human_caller: false,
        };
        assert!(get_memory_conn(&conn, &proj_a.id, &alpha_in_b).is_err());

        // User-global forbidden to agent_alpha because profile excluded user_global
        let _global_mem = create_memory_conn(
            &mut conn,
            &CreateMemoryInput {
                id: Some("mem_global_1".to_string()),
                scope_type: "user_global".to_string(),
                scope_id: None,
                project_workspace: None,
                owner_agent_id: None,
                category: "user_preference".to_string(),
                title: "Concise replies".to_string(),
                content: "Keep engineering updates concise and SQLite verified".to_string(),
                source_type: "explicit_user_instruction".to_string(),
                source_id: "pref_1".to_string(),
                created_by: "user".to_string(),
                sensitivity: None,
                trust_class: None,
                expires_at: None,
                reason: None,
                candidate_id: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("global_mem");

        let alpha_in_a = MemoryCallerContext {
            caller_agent_id: Some("agent_alpha".to_string()),
            project_workspace: Some(ws_a_str.clone()),
            project_scope_id: None,
            is_human_caller: false,
        };
        let search_res = search_memories_conn(
            &conn,
            &SearchMemoriesInput {
                query: Some("SQLite".to_string()),
                caller: alpha_in_a.clone(),
                ..Default::default()
            },
        )
        .expect("search alpha");
        assert_eq!(search_res.len(), 1);
        assert_eq!(search_res[0].memory.id, "mem_proj_a");

        // Revision + stale patch rejection
        let patched = mutate_memory_conn(
            &mut conn,
            &MutateMemoryInput {
                memory_id: "mem_proj_a".to_string(),
                operation: "patch".to_string(),
                expected_revision: Some(1),
                expected_hash: Some(proj_a.normalized_hash.clone()),
                title: None,
                content: Some("AtelierOS uses bundled SQLite schema v6 with FTS5 external triggers".to_string()),
                category: None,
                superseded_by_new_title: None,
                superseded_by_new_content: None,
                superseded_by_id: None,
                source_type: None,
                source_id: None,
                actor_id: "user".to_string(),
                reason: Some("clarify triggers".to_string()),
                expires_at: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("patch v1->v2");
        assert_eq!(patched.revision, 2);
        assert!(mutate_memory_conn(
            &mut conn,
            &MutateMemoryInput {
                memory_id: "mem_proj_a".to_string(),
                operation: "patch".to_string(),
                expected_revision: Some(1),
                expected_hash: Some(proj_a.normalized_hash.clone()),
                title: None,
                content: Some("stale write".to_string()),
                category: None,
                superseded_by_new_title: None,
                superseded_by_new_content: None,
                superseded_by_id: None,
                source_type: None,
                source_id: None,
                actor_id: "user".to_string(),
                reason: None,
                expires_at: None,
                caller: human.clone(),
            },
            &[],
        )
        .is_err());

        // Archive removes from FTS5 index directly
        let _archived = mutate_memory_conn(
            &mut conn,
            &MutateMemoryInput {
                memory_id: "mem_proj_a".to_string(),
                operation: "archive".to_string(),
                expected_revision: Some(2),
                expected_hash: None,
                title: None,
                content: None,
                category: None,
                superseded_by_new_title: None,
                superseded_by_new_content: None,
                superseded_by_id: None,
                source_type: None,
                source_id: None,
                actor_id: "user".to_string(),
                reason: Some("archive test".to_string()),
                expires_at: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("archive");

        if sqlite_fts5_available(&conn) {
            let fts_hits: i64 = conn
                .query_row("SELECT COUNT(*) FROM memory_fts WHERE memory_fts MATCH 'external'", [], |r| r.get(0))
                .expect("fts query after archive");
            assert_eq!(fts_hits, 0, "Archived memory must be removed from memory_fts");
        }

        // Restore brings it back cleanly
        let restored = mutate_memory_conn(
            &mut conn,
            &MutateMemoryInput {
                memory_id: "mem_proj_a".to_string(),
                operation: "restore".to_string(),
                expected_revision: Some(3),
                expected_hash: None,
                title: None,
                content: None,
                category: None,
                superseded_by_new_title: None,
                superseded_by_new_content: None,
                superseded_by_id: None,
                source_type: None,
                source_id: None,
                actor_id: "user".to_string(),
                reason: None,
                expires_at: None,
                caller: human.clone(),
            },
            &[],
        )
        .expect("restore");
        assert_eq!(restored.review_status, "active");

        // Candidate staging + anti-self-approval + digest verification + commit
        let cand = stage_memory_candidate_conn(
            &conn,
            &StageMemoryCandidateInput {
                id: Some("cand_alpha_1".to_string()),
                target_memory_id: Some("mem_proj_a".to_string()),
                target_revision: Some(restored.revision),
                target_hash: Some(restored.normalized_hash.clone()),
                operation: "supersede".to_string(),
                scope_type: "project".to_string(),
                scope_id: None,
                project_workspace: Some(ws_a_str.clone()),
                category: "architecture_decision".to_string(),
                title: "Database Engine Selection v6".to_string(),
                proposed_content: "Bundled SQLite schema v6 verified across upgrade paths".to_string(),
                source_type: "completed_task".to_string(),
                source_id: "task_1".to_string(),
                proposer_agent_id: "agent_alpha".to_string(),
                extraction_confidence: 0.92,
                security_scan_status: Some("passed".to_string()),
                security_findings_json: None,
                expires_at: None,
            },
            &[],
        )
        .expect("stage candidate");

        // Anti-self-approval
        assert!(decide_memory_candidate_conn(
            &mut conn,
            &DecideMemoryCandidateInput {
                candidate_id: cand.id.clone(),
                decision: "approve".to_string(),
                decided_by: "agent_alpha".to_string(),
                reason: None,
                expected_change_digest: Some(cand.change_digest.clone()),
                is_human_caller: true,
            },
            &[],
        )
        .is_err());

        // Wrong digest rejected
        assert!(decide_memory_candidate_conn(
            &mut conn,
            &DecideMemoryCandidateInput {
                candidate_id: cand.id.clone(),
                decision: "approve".to_string(),
                decided_by: "human_reviewer".to_string(),
                reason: None,
                expected_change_digest: Some("tampered_digest".to_string()),
                is_human_caller: true,
            },
            &[],
        )
        .is_err());

        // Real human approval supersedes target cleanly
        let (decided, committed) = decide_memory_candidate_conn(
            &mut conn,
            &DecideMemoryCandidateInput {
                candidate_id: cand.id.clone(),
                decision: "approve".to_string(),
                decided_by: "human_reviewer".to_string(),
                reason: Some("verified".to_string()),
                expected_change_digest: Some(cand.change_digest.clone()),
                is_human_caller: true,
            },
            &[],
        )
        .expect("approve supersede candidate");
        assert_eq!(decided.status, "approved");
        assert!(committed.is_some());
        let old_after = get_memory_conn(&conn, "mem_proj_a", &human).unwrap().unwrap();
        assert_eq!(old_after.review_status, "superseded");
        assert_eq!(old_after.superseded_by.as_deref(), committed.as_ref().map(|m| m.id.as_str()));

        // Episodic recall + cross-agent boundary + embedding mismatch
        upsert_agent_session_conn(
            &conn,
            &AgentSessionRecord {
                id: "sess_alpha_1".to_string(),
                agent_id: "agent_alpha".to_string(),
                adapter: "gateway_api".to_string(),
                transport_mode: "in_process".to_string(),
                upstream_session_id: None,
                process_id: None,
                working_directory: ws_a_str.clone(),
                model_resolved: None,
                auth_mode: "gateway".to_string(),
                isolation_mode: "host_supervised".to_string(),
                status: "completed".to_string(),
                exit_code: Some(0),
                last_event_cursor: 1,
                transcript_path: None,
                capabilities_json: "{}".to_string(),
                started_at: now.clone(),
                ended_at: Some(now.clone()),
                display_label: None,
                archived_at: None,
            },
        )
        .expect("session");
        upsert_task_conn(
            &conn,
            &TaskRecord {
                id: "task_1".to_string(),
                title: "Verify MCP Streamable HTTP".to_string(),
                description: "Inspect MCP discovery".to_string(),
                acceptance_criteria: None,
                owner_agent_id: Some("agent_alpha".to_string()),
                parent_task_id: None,
                priority: 1,
                status: "done".to_string(),
                execution_mode: "langgraph".to_string(),
                dependencies_json: "[]".to_string(),
                artifacts_json: "[]".to_string(),
                verification_json: "{}".to_string(),
                result_summary: Some("MCP passed".to_string()),
                created_at: now.clone(),
                updated_at: now.clone(),
                completed_at: Some(now.clone()),
                project_workspace: Some(ws_a_str.clone()),
                model_override: None,
                checkpoint_thread_id: None,
                latest_run_id: None,
                created_source: "ui".to_string(),
                error_summary: None,
                reviewed_at: None,
            },
        )
        .expect("task_1");
        append_execution_event_conn(
            &conn,
            &ExecutionEventInput {
                event_id: "evt_mcp_recall_1".to_string(),
                schema_version: 1,
                correlation_id: "corr_1".to_string(),
                agent_id: "agent_alpha".to_string(),
                run_id: None,
                session_id: Some("sess_alpha_1".to_string()),
                task_id: Some("task_1".to_string()),
                event_type: "task.completed".to_string(),
                source: "orchestrator".to_string(),
                occurred_at: now.clone(),
                payload_json: "{\"summary\":\"Streamable HTTP MCP server handshake verified\"}".to_string(),
                redacted: false,
            },
            &[],
        )
        .expect("event insert");

        let recall_alpha = search_episodic_history_conn(
            &conn,
            &SearchEpisodicInput {
                query: Some("Streamable".to_string()),
                caller: alpha_in_a,
                ..Default::default()
            },
        )
        .expect("alpha recall");
        assert_eq!(recall_alpha.len(), 1);
        assert_eq!(recall_alpha[0].event_id, "evt_mcp_recall_1");

        let recall_beta = search_episodic_history_conn(
            &conn,
            &SearchEpisodicInput {
                query: Some("Streamable".to_string()),
                caller: beta_ctx,
                ..Default::default()
            },
        )
        .expect("beta recall");
        assert!(recall_beta.is_empty(), "Beta must never see Alpha's private session history");

        // Embedding dimension/model mismatch guard
        let committed_id = committed.unwrap().id;
        upsert_memory_embedding_conn(
            &conn,
            &UpsertMemoryEmbeddingInput {
                memory_id: committed_id.clone(),
                model_id: "local-test-v1".to_string(),
                dimensions: 3,
                content_hash: "h1".to_string(),
                vector: vec![0.1, 0.2, 0.9],
            },
        )
        .expect("embed 1");
        assert!(upsert_memory_embedding_conn(
            &conn,
            &UpsertMemoryEmbeddingInput {
                memory_id: "mem_global_1".to_string(),
                model_id: "other-model-v2".to_string(),
                dimensions: 4,
                content_hash: "h2".to_string(),
                vector: vec![0.1, 0.2, 0.3, 0.4],
            },
        )
        .is_err());

        // MCP secret ref validation
        assert!(validate_mcp_secret_ref(Some("raw_secret_token")).is_err());
        assert!(validate_mcp_secret_ref(Some("atelier:mcp:github_http")).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }
}
