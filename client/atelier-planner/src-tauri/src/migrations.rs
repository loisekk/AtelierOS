use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use crate::runtime_supervisor::redactor::StreamRedactor;

#[cfg_attr(not(test), allow(dead_code))]
pub const LATEST_SCHEMA_VERSION: i64 = 10;
pub const MAX_EXECUTION_EVENT_PAYLOAD_BYTES: usize = 16 * 1024;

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

const MIGRATION_V3_SQL: &str = "
    CREATE TABLE IF NOT EXISTS agents (
        id                TEXT PRIMARY KEY,
        display_name      TEXT NOT NULL,
        role              TEXT NOT NULL,
        goal              TEXT NOT NULL DEFAULT '',
        department        TEXT,
        runtime_adapter   TEXT NOT NULL,
        provider_id       TEXT REFERENCES provider_configs(id),
        model_preference  TEXT,
        effort_preference TEXT,
        workspace_root    TEXT NOT NULL,
        isolation_mode    TEXT NOT NULL DEFAULT 'host_supervised',
        state             TEXT NOT NULL DEFAULT 'ready',
        desk_item_id      TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_sessions (
        id                    TEXT PRIMARY KEY,
        agent_id              TEXT NOT NULL REFERENCES agents(id),
        adapter               TEXT NOT NULL,
        transport_mode        TEXT NOT NULL DEFAULT 'stdio_structured',
        upstream_session_id   TEXT,
        process_id            INTEGER,
        working_directory     TEXT NOT NULL,
        model_resolved        TEXT,
        auth_mode             TEXT NOT NULL,
        isolation_mode        TEXT NOT NULL DEFAULT 'host_supervised',
        status                TEXT NOT NULL,
        exit_code             INTEGER,
        last_event_cursor     INTEGER NOT NULL DEFAULT 0,
        transcript_path       TEXT,
        capabilities_json     TEXT NOT NULL DEFAULT '{}',
        started_at            TEXT NOT NULL,
        ended_at              TEXT
    );

    CREATE TABLE IF NOT EXISTS process_runs (
        id                  TEXT PRIMARY KEY,
        agent_id            TEXT NOT NULL REFERENCES agents(id),
        session_id          TEXT REFERENCES agent_sessions(id),
        task_id             TEXT,
        adapter_id          TEXT NOT NULL,
        executable_path     TEXT NOT NULL,
        executable_version  TEXT,
        isolation_mode      TEXT NOT NULL,
        transport_mode      TEXT NOT NULL DEFAULT 'stdio_structured',
        process_id          INTEGER,
        lifecycle_state     TEXT NOT NULL,
        exit_code           INTEGER,
        error_code          TEXT,
        resource_summary    TEXT,
        started_at          TEXT NOT NULL,
        ended_at            TEXT
    );

    CREATE TABLE IF NOT EXISTS execution_events (
        seq               INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id          TEXT NOT NULL UNIQUE,
        schema_version    INTEGER NOT NULL,
        correlation_id    TEXT NOT NULL,
        agent_id          TEXT NOT NULL,
        run_id            TEXT,
        session_id        TEXT,
        task_id           TEXT,
        event_type        TEXT NOT NULL,
        source            TEXT NOT NULL,
        occurred_at       TEXT NOT NULL,
        payload_json      TEXT NOT NULL,
        redacted          INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_agents_state ON agents(state);
    CREATE INDEX IF NOT EXISTS idx_sessions_agent ON agent_sessions(agent_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_session ON process_runs(session_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_agent_seq ON execution_events(agent_id, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_events_session_seq ON execution_events(session_id, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_events_corr ON execution_events(correlation_id);
";

const MIGRATION_V4_SQL: &str = "
    ALTER TABLE agents ADD COLUMN parent_agent_id TEXT REFERENCES agents(id);
    ALTER TABLE agents ADD COLUMN policy_profile TEXT NOT NULL DEFAULT '{\"profile\":\"workspace_approve_writes\"}';
    ALTER TABLE agents ADD COLUMN budget_profile TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE agents ADD COLUMN last_transition_reason TEXT;

    CREATE TABLE IF NOT EXISTS tasks (
        id                  TEXT PRIMARY KEY,
        title               TEXT NOT NULL DEFAULT '',
        description         TEXT NOT NULL,
        acceptance_criteria TEXT,
        owner_agent_id      TEXT REFERENCES agents(id),
        parent_task_id      TEXT REFERENCES tasks(id),
        priority            INTEGER NOT NULL DEFAULT 2,
        status              TEXT NOT NULL,
        execution_mode      TEXT NOT NULL DEFAULT 'direct',
        dependencies_json   TEXT NOT NULL DEFAULT '[]',
        artifacts_json      TEXT NOT NULL DEFAULT '[]',
        verification_json   TEXT NOT NULL DEFAULT '{}',
        result_summary      TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL,
        completed_at        TEXT
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
        id                   TEXT PRIMARY KEY,
        agent_id             TEXT NOT NULL REFERENCES agents(id),
        run_id               TEXT REFERENCES process_runs(id),
        session_id           TEXT REFERENCES agent_sessions(id),
        task_id              TEXT REFERENCES tasks(id),
        action_type          TEXT NOT NULL,
        workspace_root       TEXT NOT NULL,
        canonical_paths_json TEXT NOT NULL DEFAULT '[]',
        command_digest       TEXT,
        request_summary      TEXT NOT NULL,
        action_digest        TEXT NOT NULL,
        risk_class           TEXT NOT NULL,
        decision             TEXT NOT NULL DEFAULT 'pending',
        decided_by           TEXT,
        consumed_at          TEXT,
        created_at           TEXT NOT NULL,
        expires_at           TEXT NOT NULL,
        decided_at           TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_owner_status ON tasks(owner_agent_id, status);
    CREATE INDEX IF NOT EXISTS idx_approvals_decision ON approval_requests(decision, created_at);
    CREATE INDEX IF NOT EXISTS idx_approvals_agent ON approval_requests(agent_id, decision);
";

const MIGRATION_V5_SQL: &str = "
    ALTER TABLE tasks ADD COLUMN project_workspace TEXT;
    ALTER TABLE tasks ADD COLUMN model_override TEXT;
    ALTER TABLE tasks ADD COLUMN checkpoint_thread_id TEXT;
    ALTER TABLE tasks ADD COLUMN latest_run_id TEXT REFERENCES process_runs(id);
    ALTER TABLE tasks ADD COLUMN created_source TEXT NOT NULL DEFAULT 'ui';
    ALTER TABLE tasks ADD COLUMN error_summary TEXT;
    ALTER TABLE tasks ADD COLUMN reviewed_at TEXT;

    ALTER TABLE process_runs ADD COLUMN parent_run_id TEXT REFERENCES process_runs(id);

    CREATE INDEX IF NOT EXISTS idx_tasks_status_priority_updated
        ON tasks (status, priority, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tasks_latest_run
        ON tasks (latest_run_id);

    CREATE TABLE IF NOT EXISTS inbox_items (
        id TEXT PRIMARY KEY,
        item_type TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        dedup_key TEXT NOT NULL UNIQUE,
        agent_id TEXT REFERENCES agents(id),
        task_id TEXT REFERENCES tasks(id),
        run_id TEXT REFERENCES process_runs(id),
        session_id TEXT REFERENCES agent_sessions(id),
        approval_id TEXT REFERENCES approval_requests(id),
        severity TEXT NOT NULL DEFAULT 'info',
        status TEXT NOT NULL DEFAULT 'unread',
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_ref TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        read_at TEXT,
        acknowledged_at TEXT,
        resolved_at TEXT,
        archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_inbox_status_severity
        ON inbox_items (status, severity, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inbox_agent
        ON inbox_items (agent_id, status);
    CREATE INDEX IF NOT EXISTS idx_inbox_task
        ON inbox_items (task_id, status);
";

const MIGRATION_V6_SQL: &str = "
    CREATE TABLE IF NOT EXISTS memories (
        id               TEXT PRIMARY KEY,
        scope_type       TEXT NOT NULL CHECK (scope_type IN ('user_global', 'project', 'agent_private', 'shared')),
        scope_id         TEXT NOT NULL,
        owner_agent_id   TEXT REFERENCES agents(id),
        category         TEXT NOT NULL CHECK (category IN (
            'user_preference',
            'project_fact',
            'architecture_decision',
            'technical_convention',
            'environment_knowledge',
            'workflow_lesson',
            'troubleshooting_knowledge',
            'agent_operating_knowledge',
            'explicit_instruction'
        )),
        title            TEXT NOT NULL,
        content          TEXT NOT NULL,
        normalized_hash  TEXT NOT NULL,
        source_type      TEXT NOT NULL CHECK (source_type IN (
            'explicit_user_instruction',
            'completed_task',
            'execution_event',
            'agent_proposal',
            'consolidation',
            'manual_edit'
        )),
        source_id        TEXT NOT NULL,
        created_by       TEXT NOT NULL,
        review_status    TEXT NOT NULL DEFAULT 'active' CHECK (review_status IN ('active', 'archived', 'superseded', 'deleted')),
        sensitivity      TEXT NOT NULL DEFAULT 'standard' CHECK (sensitivity IN ('standard', 'restricted')),
        trust_class      TEXT NOT NULL CHECK (trust_class IN ('user_authored', 'verified_task', 'agent_approved')),
        superseded_by    TEXT REFERENCES memories(id),
        revision         INTEGER NOT NULL DEFAULT 1,
        expires_at       TEXT,
        last_accessed_at TEXT,
        last_verified_at TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        deleted_at       TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_active_dedup
        ON memories (scope_type, scope_id, normalized_hash)
        WHERE deleted_at IS NULL AND review_status = 'active';

    CREATE INDEX IF NOT EXISTS idx_memories_scope_status
        ON memories (scope_type, scope_id, review_status, category, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_memories_owner
        ON memories (owner_agent_id, review_status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS memory_revisions (
        id            TEXT PRIMARY KEY,
        memory_id     TEXT NOT NULL REFERENCES memories(id),
        revision      INTEGER NOT NULL,
        operation     TEXT NOT NULL CHECK (operation IN ('create', 'patch', 'archive', 'supersede', 'delete', 'restore')),
        previous_hash TEXT,
        new_hash      TEXT NOT NULL,
        title         TEXT NOT NULL,
        content       TEXT NOT NULL,
        actor_id      TEXT NOT NULL,
        reason        TEXT,
        candidate_id  TEXT,
        created_at    TEXT NOT NULL,
        UNIQUE (memory_id, revision)
    );

    CREATE INDEX IF NOT EXISTS idx_memory_revisions_mem
        ON memory_revisions (memory_id, revision DESC);

    CREATE TABLE IF NOT EXISTS memory_candidates (
        id                     TEXT PRIMARY KEY,
        target_memory_id       TEXT REFERENCES memories(id),
        target_revision        INTEGER,
        target_hash            TEXT,
        operation              TEXT NOT NULL CHECK (operation IN ('create', 'patch', 'archive', 'supersede')),
        scope_type             TEXT NOT NULL CHECK (scope_type IN ('user_global', 'project', 'agent_private', 'shared')),
        scope_id               TEXT NOT NULL,
        category               TEXT NOT NULL CHECK (category IN (
            'user_preference',
            'project_fact',
            'architecture_decision',
            'technical_convention',
            'environment_knowledge',
            'workflow_lesson',
            'troubleshooting_knowledge',
            'agent_operating_knowledge',
            'explicit_instruction'
        )),
        title                  TEXT NOT NULL,
        proposed_content       TEXT NOT NULL,
        normalized_hash        TEXT NOT NULL,
        change_digest          TEXT NOT NULL,
        source_type            TEXT NOT NULL CHECK (source_type IN (
            'explicit_user_instruction',
            'completed_task',
            'execution_event',
            'agent_proposal',
            'consolidation',
            'manual_edit'
        )),
        source_id              TEXT NOT NULL,
        proposer_agent_id      TEXT NOT NULL,
        extraction_confidence  REAL NOT NULL DEFAULT 0.0,
        security_scan_status   TEXT NOT NULL CHECK (security_scan_status IN ('passed', 'flagged', 'rejected')),
        security_findings_json TEXT NOT NULL DEFAULT '[]',
        status                 TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('candidate', 'pending_review', 'approved', 'rejected', 'expired')),
        decided_by             TEXT,
        decision_reason        TEXT,
        expires_at             TEXT,
        created_at             TEXT NOT NULL,
        decided_at             TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_memory_candidates_status
        ON memory_candidates (status, scope_type, scope_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_embeddings (
        memory_id    TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
        model_id     TEXT NOT NULL,
        dimensions   INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        vector_blob  BLOB NOT NULL,
        updated_at   TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_task_seq
        ON execution_events (task_id, seq DESC);

    CREATE TABLE IF NOT EXISTS skill_registry (
        id                     TEXT PRIMARY KEY,
        slug                   TEXT NOT NULL,
        name                   TEXT NOT NULL,
        description            TEXT NOT NULL,
        origin                 TEXT NOT NULL CHECK (origin IN ('bundled', 'user_created', 'project_local', 'agent_specific', 'imported')),
        source_root            TEXT NOT NULL,
        skill_dir              TEXT NOT NULL UNIQUE,
        content_hash           TEXT NOT NULL,
        version                TEXT,
        enabled                INTEGER NOT NULL DEFAULT 1,
        locked                 INTEGER NOT NULL DEFAULT 0,
        trust_state            TEXT NOT NULL CHECK (trust_state IN ('trusted', 'unverified', 'flagged', 'blocked')),
        validation_status      TEXT NOT NULL CHECK (validation_status IN ('valid', 'invalid')),
        validation_errors_json TEXT NOT NULL DEFAULT '[]',
        adapter_compat_json    TEXT NOT NULL DEFAULT '{}',
        last_validated_at      TEXT NOT NULL,
        last_used_at           TEXT,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_skills_slug_origin
        ON skill_registry (slug, origin, enabled);

    CREATE TABLE IF NOT EXISTS skill_write_candidates (
        id                     TEXT PRIMARY KEY,
        skill_id               TEXT,
        slug                   TEXT NOT NULL,
        target_root            TEXT NOT NULL,
        operation              TEXT NOT NULL CHECK (operation IN ('create', 'update')),
        base_content_hash      TEXT,
        proposed_files_json    TEXT NOT NULL,
        diff_text              TEXT NOT NULL,
        change_digest          TEXT NOT NULL,
        proposer_agent_id      TEXT NOT NULL,
        security_scan_status   TEXT NOT NULL CHECK (security_scan_status IN ('passed', 'flagged', 'rejected')),
        security_findings_json TEXT NOT NULL DEFAULT '[]',
        status                 TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected', 'expired')),
        decided_by             TEXT,
        decision_reason        TEXT,
        created_at             TEXT NOT NULL,
        decided_at             TEXT
    );

    CREATE TABLE IF NOT EXISTS mcp_servers (
        id                  TEXT PRIMARY KEY,
        workspace_root      TEXT NOT NULL,
        display_name        TEXT NOT NULL,
        transport           TEXT NOT NULL CHECK (transport IN ('streamable_http', 'stdio_unsupported', 'stdio_supervised')),
        endpoint_or_target  TEXT NOT NULL,
        secret_ref          TEXT,
        protocol_version    TEXT,
        enabled             INTEGER NOT NULL DEFAULT 0,
        trust_state         TEXT NOT NULL CHECK (trust_state IN ('untrusted', 'pending_trust', 'trusted', 'revoked', 'blocked')),
        connection_state    TEXT NOT NULL CHECK (connection_state IN (
            'discovered', 'disabled', 'pending_authorization', 'connecting',
            'connected', 'degraded', 'failed', 'disconnected', 'unavailable',
            'revoked', 'unsupported_transport'
        )),
        tool_list_hash      TEXT,
        tools_manifest_json TEXT NOT NULL DEFAULT '[]',
        last_error          TEXT,
        last_discovered_at  TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS capability_registry (
        capability_id        TEXT PRIMARY KEY,
        provider_id          TEXT NOT NULL,
        kind                 TEXT NOT NULL CHECK (kind IN ('builtin', 'mcp', 'knowledge', 'provider', 'extension')),
        name                 TEXT NOT NULL,
        display_name         TEXT NOT NULL,
        description          TEXT NOT NULL,
        version              TEXT NOT NULL,
        input_schema_json    TEXT NOT NULL,
        output_schema_json   TEXT,
        source_ref           TEXT NOT NULL,
        trust_state          TEXT NOT NULL,
        availability         TEXT NOT NULL,
        required_scopes_json TEXT NOT NULL DEFAULT '[]',
        risk_class           TEXT NOT NULL CHECK (risk_class IN (
            'read_only_local', 'read_only_external', 'workspace_write',
            'process_exec', 'external_write', 'destructive', 'sensitive_access'
        )),
        approval_policy      TEXT NOT NULL CHECK (approval_policy IN ('auto_allow', 'grant_or_approve', 'always_approve', 'deny')),
        timeout_ms           INTEGER NOT NULL DEFAULT 30000,
        enabled              INTEGER NOT NULL DEFAULT 1,
        updated_at           TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_capability_profiles (
        agent_id                     TEXT PRIMARY KEY REFERENCES agents(id),
        allowed_capabilities_json    TEXT NOT NULL DEFAULT '[]',
        denied_capabilities_json     TEXT NOT NULL DEFAULT '[]',
        allowed_mcp_servers_json     TEXT NOT NULL DEFAULT '[]',
        allowed_skills_json          TEXT NOT NULL DEFAULT '[]',
        allowed_memory_scopes_json   TEXT NOT NULL DEFAULT '[\"user_global\",\"project\",\"shared\"]',
        allowed_workspace_roots_json TEXT NOT NULL DEFAULT '[]',
        default_approval_level       TEXT NOT NULL DEFAULT 'workspace_approve_writes',
        updated_at                   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS capability_grants (
        id                      TEXT PRIMARY KEY,
        capability_id           TEXT NOT NULL,
        provider_version        TEXT NOT NULL,
        agent_id                TEXT NOT NULL REFERENCES agents(id),
        workspace_root          TEXT NOT NULL,
        allowed_operations_json TEXT NOT NULL DEFAULT '[]',
        resource_scope          TEXT NOT NULL,
        approval_policy         TEXT NOT NULL,
        granted_by              TEXT NOT NULL,
        revoked_at              TEXT,
        expires_at              TEXT,
        created_at              TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_capability_grants_lookup
        ON capability_grants (agent_id, capability_id, revoked_at);

    CREATE TABLE IF NOT EXISTS run_capability_snapshots (
        run_id          TEXT PRIMARY KEY,
        agent_id        TEXT NOT NULL,
        task_id         TEXT,
        snapshot_digest TEXT NOT NULL,
        snapshot_json   TEXT NOT NULL,
        created_at      TEXT NOT NULL
    );
";

const MIGRATION_V7_SQL: &str = "
    ALTER TABLE agents ADD COLUMN is_root INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE agents ADD COLUMN root_agent_id TEXT REFERENCES agents(id);
    ALTER TABLE agents ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE agents ADD COLUMN role_profile_id TEXT;
    ALTER TABLE agents ADD COLUMN delegation_policy_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE agents ADD COLUMN usage_budget_json TEXT NOT NULL DEFAULT '{}';

    ALTER TABLE tasks ADD COLUMN team_id TEXT;
    ALTER TABLE tasks ADD COLUMN root_agent_id TEXT REFERENCES agents(id);
    ALTER TABLE tasks ADD COLUMN assigned_workspace TEXT;
    ALTER TABLE tasks ADD COLUMN write_scope_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE tasks ADD COLUMN expected_output_schema_json TEXT;
    ALTER TABLE tasks ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE tasks ADD COLUMN claimed_by_activation_id TEXT;
    ALTER TABLE tasks ADD COLUMN claimed_at TEXT;
    ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT;

    CREATE TABLE IF NOT EXISTS role_profiles (
        id                         TEXT PRIMARY KEY,
        name                       TEXT NOT NULL UNIQUE,
        display_role               TEXT NOT NULL,
        description                TEXT NOT NULL DEFAULT '',
        instructions               TEXT NOT NULL DEFAULT '',
        default_adapter            TEXT NOT NULL DEFAULT 'gateway_api',
        provider_id                TEXT,
        model_policy_json          TEXT NOT NULL DEFAULT '{}',
        allowed_memory_scopes_json TEXT NOT NULL DEFAULT '[\"project\",\"shared\"]',
        allowed_skills_json        TEXT NOT NULL DEFAULT '[]',
        capability_profile_json    TEXT NOT NULL DEFAULT '{}',
        workspace_policy_json      TEXT NOT NULL DEFAULT '{}',
        approval_policy            TEXT NOT NULL DEFAULT 'workspace_approve_writes',
        budget_profile_json        TEXT NOT NULL DEFAULT '{}',
        output_schema_json         TEXT,
        enabled                    INTEGER NOT NULL DEFAULT 1,
        created_at                 TEXT NOT NULL,
        updated_at                 TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subagent_activations (
        activation_id              TEXT PRIMARY KEY,
        idempotency_key            TEXT UNIQUE,
        child_agent_id             TEXT NOT NULL REFERENCES agents(id),
        parent_agent_id            TEXT NOT NULL REFERENCES agents(id),
        root_agent_id              TEXT NOT NULL REFERENCES agents(id),
        parent_activation_id       TEXT REFERENCES subagent_activations(activation_id),
        team_id                    TEXT NOT NULL,
        depth                      INTEGER NOT NULL CHECK (depth >= 0),
        role_profile_id            TEXT,
        provider_adapter           TEXT NOT NULL,
        model_resolved             TEXT,
        task_id                    TEXT REFERENCES tasks(id),
        run_id                     TEXT,
        session_id                 TEXT,
        workspace_id               TEXT,
        workspace_root             TEXT NOT NULL,
        worktree_path              TEXT,
        write_scope_json           TEXT NOT NULL DEFAULT '[]',
        capability_snapshot_digest TEXT,
        status                     TEXT NOT NULL CHECK (status IN (
            'created', 'queued', 'starting', 'running',
            'waiting_for_input', 'waiting_for_approval', 'blocked',
            'completing', 'completed', 'failed', 'cancelled', 'interrupted', 'timed_out'
        )),
        exit_reason                TEXT,
        result_json                TEXT,
        usage_json                 TEXT,
        last_heartbeat_at          TEXT,
        created_at                 TEXT NOT NULL,
        started_at                 TEXT,
        finished_at                TEXT,
        updated_at                 TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_activations_parent ON subagent_activations (parent_agent_id, status);
    CREATE INDEX IF NOT EXISTS idx_activations_root ON subagent_activations (root_agent_id, status);
    CREATE INDEX IF NOT EXISTS idx_activations_task ON subagent_activations (task_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activations_session ON subagent_activations (session_id);

    CREATE TABLE IF NOT EXISTS agent_messages (
        id                 TEXT PRIMARY KEY,
        idempotency_key    TEXT UNIQUE,
        team_id            TEXT NOT NULL,
        root_agent_id      TEXT NOT NULL REFERENCES agents(id),
        sender_agent_id    TEXT NOT NULL REFERENCES agents(id),
        recipient_agent_id TEXT NOT NULL REFERENCES agents(id),
        task_id            TEXT REFERENCES tasks(id),
        activation_id      TEXT REFERENCES subagent_activations(activation_id),
        in_reply_to        TEXT REFERENCES agent_messages(id),
        message_type       TEXT NOT NULL CHECK (message_type IN (
            'task_handoff', 'clarification_request', 'progress_update',
            'completion_delivery', 'failure_report', 'escalation', 'direct_message', 'reply'
        )),
        payload_json       TEXT NOT NULL,
        delivery_state     TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_state IN (
            'pending', 'delivered', 'acknowledged', 'failed', 'expired'
        )),
        retry_count        INTEGER NOT NULL DEFAULT 0,
        hops               INTEGER NOT NULL DEFAULT 0,
        error_detail       TEXT,
        created_at         TEXT NOT NULL,
        delivered_at       TEXT,
        acknowledged_at    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_messages_recipient ON agent_messages (recipient_agent_id, delivery_state, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_messages_root ON agent_messages (root_agent_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS workspace_leases (
        id               TEXT PRIMARY KEY,
        workspace_root   TEXT NOT NULL,
        worktree_path    TEXT,
        branch_name      TEXT,
        activation_id    TEXT REFERENCES subagent_activations(activation_id),
        agent_id         TEXT NOT NULL REFERENCES agents(id),
        task_id          TEXT REFERENCES tasks(id),
        lease_mode       TEXT NOT NULL CHECK (lease_mode IN (
            'read_only_shared', 'worktree_isolated', 'exclusive_write', 'scoped_write'
        )),
        write_scope_json TEXT NOT NULL DEFAULT '[]',
        status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
            'active', 'released', 'cleaned', 'conflict_blocked', 'orphaned'
        )),
        acquired_at      TEXT NOT NULL,
        released_at      TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_leases_ws_status ON workspace_leases (workspace_root, status);

    CREATE TABLE IF NOT EXISTS usage_ledger (
        id                 TEXT PRIMARY KEY,
        source_kind        TEXT NOT NULL CHECK (source_kind IN (
            'gateway_api', 'cli_session', 'voice_stt', 'voice_tts', 'subagent_run'
        )),
        provider_id        TEXT NOT NULL,
        adapter_id         TEXT,
        model              TEXT,
        agent_id           TEXT,
        activation_id      TEXT,
        session_id         TEXT,
        task_id            TEXT,
        input_tokens       INTEGER,
        output_tokens      INTEGER,
        reasoning_tokens   INTEGER,
        cached_tokens      INTEGER,
        cache_write_tokens INTEGER,
        total_tokens       INTEGER,
        cost_usd           REAL,
        billing_source     TEXT NOT NULL,
        estimated          INTEGER NOT NULL DEFAULT 0,
        metadata_json      TEXT NOT NULL DEFAULT '{}',
        occurred_at        TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_usage_ledger_time ON usage_ledger (occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_agent ON usage_ledger (agent_id, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS cli_quota_snapshots (
        provider_key     TEXT PRIMARY KEY,
        measurement_kind TEXT NOT NULL,
        payload_json     TEXT NOT NULL,
        freshness_status TEXT NOT NULL,
        error_detail     TEXT,
        fetched_at       TEXT NOT NULL,
        expires_at       TEXT
    );
";

const MIGRATION_V8_SQL: &str = "
    ALTER TABLE mcp_servers ADD COLUMN config_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE mcp_servers ADD COLUMN scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('personal', 'project'));
    ALTER TABLE mcp_servers ADD COLUMN args_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE mcp_servers ADD COLUMN env_refs_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE mcp_servers ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE mcp_servers ADD COLUMN allowed_tools_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE mcp_servers ADD COLUMN permission_meta_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE mcp_servers ADD COLUMN last_health_at TEXT;
    ALTER TABLE mcp_servers ADD COLUMN active_pid INTEGER;

    CREATE TABLE IF NOT EXISTS integrations (
        id                  TEXT PRIMARY KEY,
        provider_key        TEXT NOT NULL,
        display_name        TEXT NOT NULL,
        category            TEXT NOT NULL,
        auth_kind           TEXT NOT NULL CHECK (auth_kind IN (
            'oauth2_pkce', 'oauth2_client', 'pat_or_token', 'mcp_oauth', 'webhook_hmac', 'api_key'
        )),
        status              TEXT NOT NULL CHECK (status IN (
            'available', 'not_configured', 'requires_auth', 'connected', 'unsupported', 'error'
        )),
        enabled             INTEGER NOT NULL DEFAULT 0,
        scopes_json         TEXT NOT NULL DEFAULT '[]',
        granted_scopes_json TEXT NOT NULL DEFAULT '[]',
        secret_ref          TEXT,
        refresh_secret_ref  TEXT,
        account_label       TEXT,
        mcp_server_id       TEXT,
        config_json         TEXT NOT NULL DEFAULT '{}',
        capabilities_json   TEXT NOT NULL DEFAULT '[]',
        limitations_json    TEXT NOT NULL DEFAULT '[]',
        last_tested_at      TEXT,
        last_error          TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_integrations_status ON integrations (status, enabled);

    CREATE TABLE IF NOT EXISTS oauth_pkce_states (
        state          TEXT PRIMARY KEY,
        integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
        code_challenge TEXT NOT NULL,
        redirect_uri   TEXT NOT NULL,
        scopes_json    TEXT NOT NULL DEFAULT '[]',
        expires_at     TEXT NOT NULL,
        consumed_at    TEXT,
        created_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_oauth_pkce_integration ON oauth_pkce_states (integration_id, expires_at);

    CREATE TABLE IF NOT EXISTS automations (
        id                  TEXT PRIMARY KEY,
        name                TEXT NOT NULL,
        description         TEXT NOT NULL DEFAULT '',
        enabled             INTEGER NOT NULL DEFAULT 1,
        workspace_root      TEXT NOT NULL,
        trigger_type        TEXT NOT NULL CHECK (trigger_type IN (
            'manual', 'interval', 'cron', 'event', 'task_completed', 'integration_event', 'webhook'
        )),
        trigger_config_json TEXT NOT NULL DEFAULT '{}',
        execution_target    TEXT NOT NULL DEFAULT 'ceo' CHECK (execution_target IN ('ceo', 'agent', 'delegation')),
        target_agent_id     TEXT,
        prompt_template     TEXT NOT NULL,
        requires_approval   INTEGER NOT NULL DEFAULT 0,
        max_retries         INTEGER NOT NULL DEFAULT 1,
        retry_backoff_s     INTEGER NOT NULL DEFAULT 30,
        cooldown_s          INTEGER NOT NULL DEFAULT 0,
        last_run_at         TEXT,
        next_run_at         TEXT,
        last_status         TEXT,
        last_error          TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_automations_enabled_next ON automations (enabled, trigger_type, next_run_at);

    CREATE TABLE IF NOT EXISTS automation_runs (
        id                   TEXT PRIMARY KEY,
        automation_id        TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        idempotency_key      TEXT NOT NULL UNIQUE,
        trigger_source       TEXT NOT NULL,
        trigger_payload_json TEXT NOT NULL DEFAULT '{}',
        task_id              TEXT REFERENCES tasks(id),
        activation_id        TEXT,
        status               TEXT NOT NULL CHECK (status IN (
            'queued', 'waiting_approval', 'running', 'retrying', 'completed', 'failed', 'cancelled', 'dead_letter'
        )),
        attempt              INTEGER NOT NULL DEFAULT 1,
        approval_id          TEXT,
        error_detail         TEXT,
        result_summary       TEXT,
        started_at           TEXT NOT NULL,
        finished_at          TEXT,
        updated_at           TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_automation_runs_auto_time ON automation_runs (automation_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS webhook_nonces (
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        nonce         TEXT NOT NULL,
        received_at   TEXT NOT NULL,
        PRIMARY KEY (automation_id, nonce)
    );
";

const MIGRATION_V9_SQL: &str = "
    CREATE TABLE IF NOT EXISTS approved_roots (
        id              TEXT PRIMARY KEY,
        label           TEXT NOT NULL,
        canonical_path  TEXT NOT NULL UNIQUE,
        source          TEXT NOT NULL DEFAULT 'user_selected',
        enabled         INTEGER NOT NULL DEFAULT 1,
        last_scanned_at TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
        id                TEXT PRIMARY KEY,
        display_name      TEXT NOT NULL,
        canonical_path    TEXT NOT NULL UNIQUE,
        approved_root_id  TEXT REFERENCES approved_roots(id) ON DELETE SET NULL,
        project_type      TEXT NOT NULL DEFAULT 'folder',
        markers_json      TEXT NOT NULL DEFAULT '[]',
        is_git_repo       INTEGER NOT NULL DEFAULT 0,
        git_branch        TEXT,
        last_used_at      TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_name ON projects (display_name);
    CREATE INDEX IF NOT EXISTS idx_projects_used ON projects (last_used_at DESC);
";

const MIGRATION_V10_SQL: &str = "
    ALTER TABLE agent_sessions ADD COLUMN display_label TEXT;
    ALTER TABLE agent_sessions ADD COLUMN archived_at TEXT;
    CREATE INDEX IF NOT EXISTS idx_sessions_archived
        ON agent_sessions (archived_at, started_at DESC);
";

struct MigrationSpec {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[MigrationSpec] = &[
    MigrationSpec {
        version: 2,
        name: "core_engine_v2_provider_configs",
        sql: MIGRATION_V2_SQL,
    },
    MigrationSpec {
        version: 3,
        name: "core_engine_v3_runtime_sessions",
        sql: MIGRATION_V3_SQL,
    },
    MigrationSpec {
        version: 4,
        name: "core_engine_v4_orchestration_approvals",
        sql: MIGRATION_V4_SQL,
    },
    MigrationSpec {
        version: 5,
        name: "core_engine_v5_management_control",
        sql: MIGRATION_V5_SQL,
    },
    MigrationSpec {
        version: 6,
        name: "core_engine_v6_memory_capabilities",
        sql: MIGRATION_V6_SQL,
    },
    MigrationSpec {
        version: 7,
        name: "core_engine_v7_multi_agent_teams",
        sql: MIGRATION_V7_SQL,
    },
    MigrationSpec {
        version: 8,
        name: "core_engine_v8_integrations_mcp_automations",
        sql: MIGRATION_V8_SQL,
    },
    MigrationSpec {
        version: 9,
        name: "core_engine_v9_approved_roots_projects",
        sql: MIGRATION_V9_SQL,
    },
    MigrationSpec {
        version: 10,
        name: "core_engine_v10_session_labels_archive",
        sql: MIGRATION_V10_SQL,
    },
];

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

pub(crate) fn unix_secs_to_iso(secs: i64) -> String {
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

pub(crate) fn table_exists(conn: &Connection, table: &str) -> Result<bool, String> {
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

pub fn sqlite_fts5_available(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT CASE WHEN sqlite_compileoption_used('ENABLE_FTS5') = 1 OR sqlite_compileoption_used('FTS5') = 1 THEN 1 ELSE 0 END",
        [],
        |row| row.get::<_, i64>(0),
    )
    .unwrap_or(0)
        == 1
}

fn ensure_v5_fts5_indexes(tx: &rusqlite::Transaction<'_>) -> Result<(), String> {
    if !sqlite_fts5_available(tx) {
        return Ok(());
    }
    tx.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
            title,
            description,
            acceptance_criteria,
            error_summary,
            content='tasks',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS tasks_fts_ai AFTER INSERT ON tasks BEGIN
            INSERT INTO tasks_fts(rowid, title, description, acceptance_criteria, error_summary)
            VALUES (new.rowid, COALESCE(new.title,''), COALESCE(new.description,''), COALESCE(new.acceptance_criteria,''), COALESCE(new.error_summary,''));
        END;
        CREATE TRIGGER IF NOT EXISTS tasks_fts_ad AFTER DELETE ON tasks BEGIN
            INSERT INTO tasks_fts(tasks_fts, rowid, title, description, acceptance_criteria, error_summary)
            VALUES ('delete', old.rowid, COALESCE(old.title,''), COALESCE(old.description,''), COALESCE(old.acceptance_criteria,''), COALESCE(old.error_summary,''));
        END;
        CREATE TRIGGER IF NOT EXISTS tasks_fts_au AFTER UPDATE OF title, description, acceptance_criteria, error_summary ON tasks BEGIN
            INSERT INTO tasks_fts(tasks_fts, rowid, title, description, acceptance_criteria, error_summary)
            VALUES ('delete', old.rowid, COALESCE(old.title,''), COALESCE(old.description,''), COALESCE(old.acceptance_criteria,''), COALESCE(old.error_summary,''));
            INSERT INTO tasks_fts(rowid, title, description, acceptance_criteria, error_summary)
            VALUES (new.rowid, COALESCE(new.title,''), COALESCE(new.description,''), COALESCE(new.acceptance_criteria,''), COALESCE(new.error_summary,''));
        END;
        INSERT INTO tasks_fts(tasks_fts) VALUES ('rebuild');

        CREATE VIRTUAL TABLE IF NOT EXISTS inbox_items_fts USING fts5(
            title,
            summary,
            item_type,
            content='inbox_items',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS inbox_items_fts_ai AFTER INSERT ON inbox_items BEGIN
            INSERT INTO inbox_items_fts(rowid, title, summary, item_type)
            VALUES (new.rowid, COALESCE(new.title,''), COALESCE(new.summary,''), COALESCE(new.item_type,''));
        END;
        CREATE TRIGGER IF NOT EXISTS inbox_items_fts_ad AFTER DELETE ON inbox_items BEGIN
            INSERT INTO inbox_items_fts(inbox_items_fts, rowid, title, summary, item_type)
            VALUES ('delete', old.rowid, COALESCE(old.title,''), COALESCE(old.summary,''), COALESCE(old.item_type,''));
        END;
        CREATE TRIGGER IF NOT EXISTS inbox_items_fts_au AFTER UPDATE OF title, summary, item_type ON inbox_items BEGIN
            INSERT INTO inbox_items_fts(inbox_items_fts, rowid, title, summary, item_type)
            VALUES ('delete', old.rowid, COALESCE(old.title,''), COALESCE(old.summary,''), COALESCE(old.item_type,''));
            INSERT INTO inbox_items_fts(rowid, title, summary, item_type)
            VALUES (new.rowid, COALESCE(new.title,''), COALESCE(new.summary,''), COALESCE(new.item_type,''));
        END;
        INSERT INTO inbox_items_fts(inbox_items_fts) VALUES ('rebuild');",
    )
    .map_err(|e| format!("Failed initializing v5 FTS5 indexes: {e}"))?;
    Ok(())
}

fn ensure_v6_fts5_indexes(tx: &rusqlite::Transaction<'_>) -> Result<(), String> {
    if !sqlite_fts5_available(tx) {
        return Ok(());
    }
    tx.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
            title,
            content,
            category,
            scope_type,
            scope_id,
            content='memories',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS memory_fts_ai AFTER INSERT ON memories
        WHEN new.review_status = 'active' AND new.deleted_at IS NULL
        BEGIN
            INSERT INTO memory_fts(rowid, title, content, category, scope_type, scope_id)
            VALUES (
                new.rowid,
                COALESCE(new.title, ''),
                COALESCE(new.content, ''),
                COALESCE(new.category, ''),
                COALESCE(new.scope_type, ''),
                COALESCE(new.scope_id, '')
            );
        END;
        CREATE TRIGGER IF NOT EXISTS memory_fts_ad AFTER DELETE ON memories
        WHEN old.review_status = 'active' AND old.deleted_at IS NULL
        BEGIN
            INSERT INTO memory_fts(memory_fts, rowid, title, content, category, scope_type, scope_id)
            VALUES (
                'delete',
                old.rowid,
                COALESCE(old.title, ''),
                COALESCE(old.content, ''),
                COALESCE(old.category, ''),
                COALESCE(old.scope_type, ''),
                COALESCE(old.scope_id, '')
            );
        END;
        CREATE TRIGGER IF NOT EXISTS memory_fts_au_del AFTER UPDATE ON memories
        WHEN old.review_status = 'active' AND old.deleted_at IS NULL
        BEGIN
            INSERT INTO memory_fts(memory_fts, rowid, title, content, category, scope_type, scope_id)
            VALUES (
                'delete',
                old.rowid,
                COALESCE(old.title, ''),
                COALESCE(old.content, ''),
                COALESCE(old.category, ''),
                COALESCE(old.scope_type, ''),
                COALESCE(old.scope_id, '')
            );
        END;
        CREATE TRIGGER IF NOT EXISTS memory_fts_au_ins AFTER UPDATE ON memories
        WHEN new.review_status = 'active' AND new.deleted_at IS NULL
        BEGIN
            INSERT INTO memory_fts(rowid, title, content, category, scope_type, scope_id)
            VALUES (
                new.rowid,
                COALESCE(new.title, ''),
                COALESCE(new.content, ''),
                COALESCE(new.category, ''),
                COALESCE(new.scope_type, ''),
                COALESCE(new.scope_id, '')
            );
        END;
        INSERT INTO memory_fts(memory_fts) VALUES ('delete-all');
        INSERT INTO memory_fts(rowid, title, content, category, scope_type, scope_id)
        SELECT rowid, COALESCE(title, ''), COALESCE(content, ''), COALESCE(category, ''), COALESCE(scope_type, ''), COALESCE(scope_id, '')
        FROM memories
        WHERE review_status = 'active' AND deleted_at IS NULL;

        CREATE VIRTUAL TABLE IF NOT EXISTS execution_events_fts USING fts5(
            event_type,
            source,
            payload_json,
            content='execution_events',
            content_rowid='seq',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS execution_events_fts_ai AFTER INSERT ON execution_events BEGIN
            INSERT INTO execution_events_fts(rowid, event_type, source, payload_json)
            VALUES (new.seq, COALESCE(new.event_type, ''), COALESCE(new.source, ''), COALESCE(new.payload_json, ''));
        END;
        CREATE TRIGGER IF NOT EXISTS execution_events_fts_ad AFTER DELETE ON execution_events BEGIN
            INSERT INTO execution_events_fts(execution_events_fts, rowid, event_type, source, payload_json)
            VALUES ('delete', old.seq, COALESCE(old.event_type, ''), COALESCE(old.source, ''), COALESCE(old.payload_json, ''));
        END;
        CREATE TRIGGER IF NOT EXISTS execution_events_fts_au AFTER UPDATE OF event_type, source, payload_json ON execution_events BEGIN
            INSERT INTO execution_events_fts(execution_events_fts, rowid, event_type, source, payload_json)
            VALUES ('delete', old.seq, COALESCE(old.event_type, ''), COALESCE(old.source, ''), COALESCE(old.payload_json, ''));
            INSERT INTO execution_events_fts(rowid, event_type, source, payload_json)
            VALUES (new.seq, COALESCE(new.event_type, ''), COALESCE(new.source, ''), COALESCE(new.payload_json, ''));
        END;
        INSERT INTO execution_events_fts(execution_events_fts) VALUES ('rebuild');",
    )
    .map_err(|e| format!("Failed initializing v6 FTS5 indexes: {e}"))?;
    Ok(())
}

pub fn apply_pending_migrations(
    db_path: &Path,
    conn: &mut Connection,
    now_iso: &str,
) -> Result<MigrationReport, String> {
    apply_migrations_up_to(db_path, conn, i64::MAX, now_iso)
}

pub(crate) fn apply_migrations_up_to(
    db_path: &Path,
    conn: &mut Connection,
    max_version: i64,
    now_iso: &str,
) -> Result<MigrationReport, String> {
    let mut pending: Vec<&MigrationSpec> = Vec::new();
    let mut highest_applied = 1_i64;

    for spec in MIGRATIONS {
        if spec.version > max_version {
            continue;
        }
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
        if spec.version == 5 {
            ensure_v5_fts5_indexes(&tx)?;
        }
        if spec.version == 6 {
            ensure_v6_fts5_indexes(&tx)?;
        }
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeAgentRecord {
    pub id: String,
    pub display_name: String,
    #[serde(default = "default_agent_role")]
    pub role: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub department: Option<String>,
    pub runtime_adapter: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model_preference: Option<String>,
    #[serde(default)]
    pub effort_preference: Option<String>,
    #[serde(default)]
    pub workspace_root: String,
    #[serde(default = "default_isolation_mode")]
    pub isolation_mode: String,
    #[serde(default = "default_agent_state")]
    pub state: String,
    #[serde(default)]
    pub desk_item_id: Option<String>,
    #[serde(default)]
    pub parent_agent_id: Option<String>,
    #[serde(default = "default_policy_profile_json")]
    pub policy_profile: String,
    #[serde(default = "default_empty_json_obj")]
    pub budget_profile: String,
    #[serde(default)]
    pub last_transition_reason: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionRecord {
    pub id: String,
    pub agent_id: String,
    pub adapter: String,
    #[serde(default = "default_transport_mode")]
    pub transport_mode: String,
    #[serde(default)]
    pub upstream_session_id: Option<String>,
    #[serde(default)]
    pub process_id: Option<i64>,
    pub working_directory: String,
    #[serde(default)]
    pub model_resolved: Option<String>,
    #[serde(default = "default_auth_mode")]
    pub auth_mode: String,
    #[serde(default = "default_isolation_mode")]
    pub isolation_mode: String,
    #[serde(default = "default_session_status")]
    pub status: String,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub last_event_cursor: i64,
    #[serde(default)]
    pub transcript_path: Option<String>,
    #[serde(default = "default_empty_json_obj")]
    pub capabilities_json: String,
    #[serde(default)]
    pub started_at: String,
    #[serde(default)]
    pub ended_at: Option<String>,
    #[serde(default)]
    pub display_label: Option<String>,
    #[serde(default)]
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessRunRecord {
    pub id: String,
    pub agent_id: String,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub parent_run_id: Option<String>,
    pub adapter_id: String,
    pub executable_path: String,
    #[serde(default)]
    pub executable_version: Option<String>,
    #[serde(default = "default_isolation_mode")]
    pub isolation_mode: String,
    #[serde(default = "default_transport_mode")]
    pub transport_mode: String,
    #[serde(default)]
    pub process_id: Option<i64>,
    pub lifecycle_state: String,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub error_code: Option<String>,
    #[serde(default)]
    pub resource_summary: Option<String>,
    #[serde(default)]
    pub started_at: String,
    #[serde(default)]
    pub ended_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionEventInput {
    pub event_id: String,
    #[serde(default = "default_schema_version_one")]
    pub schema_version: i64,
    pub correlation_id: String,
    pub agent_id: String,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    pub event_type: String,
    pub source: String,
    #[serde(default)]
    pub occurred_at: String,
    #[serde(default = "default_empty_json_obj")]
    pub payload_json: String,
    #[serde(default)]
    pub redacted: bool,
}

fn default_agent_role() -> String {
    "coding_agent".to_string()
}

fn default_isolation_mode() -> String {
    "host_supervised".to_string()
}

fn default_agent_state() -> String {
    "ready".to_string()
}

fn default_transport_mode() -> String {
    "stdio_structured".to_string()
}

fn default_auth_mode() -> String {
    "cli_native".to_string()
}

fn default_session_status() -> String {
    "starting".to_string()
}

fn default_empty_json_obj() -> String {
    "{}".to_string()
}

fn default_schema_version_one() -> i64 {
    1
}

fn default_policy_profile_json() -> String {
    "{\"profile\":\"workspace_approve_writes\"}".to_string()
}

fn default_empty_json_arr() -> String {
    "[]".to_string()
}

fn default_task_priority() -> i64 {
    2
}

fn default_task_status() -> String {
    "todo".to_string()
}

fn default_execution_mode() -> String {
    "direct".to_string()
}

fn default_created_source() -> String {
    "ui".to_string()
}

fn default_approval_decision() -> String {
    "pending".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskRecord {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub acceptance_criteria: Option<String>,
    #[serde(default)]
    pub owner_agent_id: Option<String>,
    #[serde(default)]
    pub parent_task_id: Option<String>,
    #[serde(default = "default_task_priority")]
    pub priority: i64,
    #[serde(default = "default_task_status")]
    pub status: String,
    #[serde(default = "default_execution_mode")]
    pub execution_mode: String,
    #[serde(default = "default_empty_json_arr")]
    pub dependencies_json: String,
    #[serde(default = "default_empty_json_arr")]
    pub artifacts_json: String,
    #[serde(default = "default_empty_json_obj")]
    pub verification_json: String,
    #[serde(default)]
    pub result_summary: Option<String>,
    #[serde(default)]
    pub project_workspace: Option<String>,
    #[serde(default)]
    pub model_override: Option<String>,
    #[serde(default)]
    pub checkpoint_thread_id: Option<String>,
    #[serde(default)]
    pub latest_run_id: Option<String>,
    #[serde(default = "default_created_source")]
    pub created_source: String,
    #[serde(default)]
    pub error_summary: Option<String>,
    #[serde(default)]
    pub reviewed_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequestRecord {
    pub id: String,
    pub agent_id: String,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    pub action_type: String,
    pub workspace_root: String,
    #[serde(default = "default_empty_json_arr")]
    pub canonical_paths_json: String,
    #[serde(default)]
    pub command_digest: Option<String>,
    pub request_summary: String,
    pub action_digest: String,
    pub risk_class: String,
    #[serde(default = "default_approval_decision")]
    pub decision: String,
    #[serde(default)]
    pub decided_by: Option<String>,
    #[serde(default)]
    pub consumed_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
    pub expires_at: String,
    #[serde(default)]
    pub decided_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionAgentInput {
    pub agent_id: String,
    pub next_state: String,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub now_iso: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionTaskInput {
    pub task_id: String,
    pub next_status: String,
    #[serde(default)]
    pub result_summary: Option<String>,
    #[serde(default)]
    pub artifacts_json: Option<String>,
    #[serde(default)]
    pub verification_json: Option<String>,
    #[serde(default)]
    pub checkpoint_thread_id: Option<String>,
    #[serde(default)]
    pub latest_run_id: Option<String>,
    #[serde(default)]
    pub error_summary: Option<String>,
    #[serde(default)]
    pub reviewed_at: Option<String>,
    #[serde(default)]
    pub now_iso: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecideApprovalInput {
    pub approval_id: String,
    pub decision: String,
    #[serde(default)]
    pub decided_by: Option<String>,
    #[serde(default)]
    pub now_iso: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InboxItemRecord {
    pub id: String,
    pub item_type: String,
    pub source_kind: String,
    pub source_id: String,
    pub dedup_key: String,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub approval_id: Option<String>,
    pub severity: String,
    pub status: String,
    pub title: String,
    pub summary: String,
    #[serde(default = "default_empty_json_obj")]
    pub payload_ref: String,
    pub created_at: String,
    #[serde(default)]
    pub read_at: Option<String>,
    #[serde(default)]
    pub acknowledged_at: Option<String>,
    #[serde(default)]
    pub resolved_at: Option<String>,
    #[serde(default)]
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionInboxInput {
    pub inbox_id: String,
    pub next_status: String,
    #[serde(default)]
    pub now_iso: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsumeApprovalInput {
    pub approval_id: String,
    pub agent_id: String,
    pub session_id: String,
    pub workspace_root: String,
    pub action_digest: String,
    #[serde(default)]
    pub now_iso: String,
}

pub fn is_known_agent_state(s: &str) -> bool {
    matches!(
        s,
        "draft"
            | "ready"
            | "starting"
            | "idle"
            | "working"
            | "waiting_approval"
            | "waiting_input"
            | "blocked"
            | "stopping"
            | "stopped"
            | "completed"
            | "failed"
            | "archived"
    )
}

pub fn is_valid_agent_transition(from: &str, to: &str) -> bool {
    if from == to && is_known_agent_state(from) {
        return true;
    }
    match from {
        "draft" => matches!(to, "ready" | "archived"),
        "ready" => matches!(to, "starting" | "working" | "blocked" | "stopped" | "archived"),
        "starting" => matches!(to, "idle" | "working" | "blocked" | "stopping" | "stopped" | "failed"),
        "idle" => matches!(to, "starting" | "working" | "stopping" | "stopped" | "completed" | "archived"),
        "working" => matches!(
            to,
            "idle" | "waiting_approval" | "waiting_input" | "blocked" | "stopping" | "stopped" | "completed" | "failed"
        ),
        "waiting_approval" => matches!(to, "working" | "blocked" | "stopping" | "stopped" | "failed"),
        "waiting_input" => matches!(to, "working" | "blocked" | "stopping" | "stopped" | "failed"),
        "blocked" => matches!(to, "ready" | "working" | "stopping" | "stopped" | "failed" | "archived"),
        "stopping" => matches!(to, "stopped" | "completed" | "failed"),
        "stopped" => matches!(to, "ready" | "starting" | "archived"),
        "completed" => matches!(to, "ready" | "starting" | "archived"),
        "failed" => matches!(to, "ready" | "starting" | "stopped" | "archived"),
        "archived" => false,
        _ => false,
    }
}

pub fn is_known_task_status(s: &str) -> bool {
    matches!(
        s,
        "todo" | "queued" | "doing" | "blocked" | "review" | "done" | "failed" | "cancelled"
    )
}

pub fn is_valid_task_transition(from: &str, to: &str) -> bool {
    if from == to && is_known_task_status(from) {
        return true;
    }
    match from {
        "todo" => matches!(to, "queued" | "doing" | "blocked" | "cancelled"),
        "queued" => matches!(to, "todo" | "doing" | "blocked" | "cancelled" | "failed"),
        "doing" => matches!(to, "blocked" | "review" | "done" | "failed" | "cancelled"),
        "blocked" => matches!(to, "todo" | "queued" | "doing" | "failed" | "cancelled"),
        "review" => matches!(to, "doing" | "done" | "failed" | "cancelled"),
        "done" => false,
        "failed" => matches!(to, "todo" | "queued" | "cancelled"),
        "cancelled" => false,
        _ => false,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionEventRecord {
    pub seq: i64,
    pub event_id: String,
    pub schema_version: i64,
    pub correlation_id: String,
    pub agent_id: String,
    pub run_id: Option<String>,
    pub session_id: Option<String>,
    pub task_id: Option<String>,
    pub event_type: String,
    pub source: String,
    pub occurred_at: String,
    pub payload_json: String,
    pub redacted: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeRecoveryReport {
    pub sessions_reconciled: usize,
    pub runs_reconciled: usize,
    pub agents_reconciled: usize,
    pub tasks_reconciled: usize,
    pub approvals_expired: usize,
}

pub fn sanitize_runtime_id(label: &str, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 96 {
        return Err(format!("{label} must be between 1 and 96 characters"));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
    {
        return Err(format!(
            "{label} may contain only ASCII letters, digits, '-', '_', '.', ':'"
        ));
    }
    Ok(trimmed.to_string())
}

pub fn redact_and_cap_event_payload(
    raw_json: &str,
    known_secrets: &[String],
    already_redacted: bool,
) -> (String, bool) {
    let source = if raw_json.trim().is_empty() {
        "{}"
    } else {
        raw_json
    };
    let mut redactor = StreamRedactor::new(known_secrets.to_vec());
    let mut cleaned = redactor.push_chunk(source);
    cleaned.push_str(&redactor.finish());
    let redacted = already_redacted || cleaned != source;

    if cleaned.len() <= MAX_EXECUTION_EVENT_PAYLOAD_BYTES {
        return (cleaned, redacted);
    }

    let original_bytes = cleaned.len();
    let mut cut = 15_000.min(cleaned.len());
    while cut > 0 && !cleaned.is_char_boundary(cut) {
        cut -= 1;
    }
    let wrapped = serde_json::json!({
        "truncated": true,
        "originalBytes": original_bytes,
        "preview": &cleaned[..cut],
    })
    .to_string();
    (wrapped, redacted)
}

pub fn upsert_runtime_agent_conn(
    conn: &Connection,
    rec: &RuntimeAgentRecord,
) -> Result<(), String> {
    let id = sanitize_runtime_id("agentId", &rec.id)?;
    let display_name = rec.display_name.trim();
    if display_name.is_empty() {
        return Err("Agent displayName must not be empty".to_string());
    }
    let now_fallback = current_utc_iso();
    let created = if rec.created_at.trim().is_empty() {
        now_fallback.as_str()
    } else {
        rec.created_at.as_str()
    };
    let updated = if rec.updated_at.trim().is_empty() {
        now_fallback.as_str()
    } else {
        rec.updated_at.as_str()
    };

    let initial_state = if rec.state.trim().is_empty() {
        "ready"
    } else {
        rec.state.trim()
    };
    if !is_known_agent_state(initial_state) {
        return Err(format!("Unsupported agent lifecycle state '{initial_state}'"));
    }
    let policy_profile = if rec.policy_profile.trim().is_empty() {
        default_policy_profile_json()
    } else {
        rec.policy_profile.clone()
    };
    let budget_profile = if rec.budget_profile.trim().is_empty() {
        default_empty_json_obj()
    } else {
        rec.budget_profile.clone()
    };

    conn.execute(
        "INSERT INTO agents (
            id, display_name, role, goal, department, runtime_adapter,
            provider_id, model_preference, effort_preference, workspace_root,
            isolation_mode, state, desk_item_id, parent_agent_id,
            policy_profile, budget_profile, last_transition_reason, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
        ON CONFLICT(id) DO UPDATE SET
            display_name = excluded.display_name,
            role = excluded.role,
            goal = excluded.goal,
            department = excluded.department,
            runtime_adapter = excluded.runtime_adapter,
            provider_id = excluded.provider_id,
            model_preference = excluded.model_preference,
            effort_preference = excluded.effort_preference,
            workspace_root = excluded.workspace_root,
            isolation_mode = excluded.isolation_mode,
            desk_item_id = excluded.desk_item_id,
            parent_agent_id = excluded.parent_agent_id,
            policy_profile = excluded.policy_profile,
            budget_profile = excluded.budget_profile,
            updated_at = excluded.updated_at",
        params![
            &id,
            display_name,
            rec.role.trim(),
            &rec.goal,
            &rec.department,
            rec.runtime_adapter.trim(),
            &rec.provider_id,
            &rec.model_preference,
            &rec.effort_preference,
            rec.workspace_root.trim(),
            if rec.isolation_mode.trim().is_empty() {
                "host_supervised"
            } else {
                rec.isolation_mode.trim()
            },
            initial_state,
            &rec.desk_item_id,
            &rec.parent_agent_id,
            &policy_profile,
            &budget_profile,
            &rec.last_transition_reason,
            created,
            updated,
        ],
    )
    .map_err(|e| format!("Failed to upsert runtime agent {id}: {e}"))?;
    Ok(())
}

pub fn transition_runtime_agent_conn(
    conn: &Connection,
    input: &TransitionAgentInput,
) -> Result<RuntimeAgentRecord, String> {
    let agent_id = sanitize_runtime_id("agentId", &input.agent_id)?;
    let next = input.next_state.trim();
    if !is_known_agent_state(next) {
        return Err(format!("Unsupported target agent state '{next}'"));
    }
    let current_state: String = conn
        .query_row(
            "SELECT state FROM agents WHERE id = ?1 LIMIT 1",
            params![&agent_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Agent '{agent_id}' not found for transition: {e}"))?;
    if !is_valid_agent_transition(&current_state, next) {
        return Err(format!(
            "Illegal agent state transition '{current_state}' -> '{next}' for '{agent_id}'"
        ));
    }
    let now_iso = if input.now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        input.now_iso.trim().to_string()
    };
    conn.execute(
        "UPDATE agents
         SET state = ?1,
             last_transition_reason = COALESCE(?2, last_transition_reason),
             updated_at = ?3
         WHERE id = ?4",
        params![next, &input.reason, &now_iso, &agent_id],
    )
    .map_err(|e| format!("Failed transitioning agent {agent_id}: {e}"))?;
    get_runtime_agent_conn(conn, &agent_id)?
        .ok_or_else(|| format!("Agent '{agent_id}' disappeared after transition"))
}

pub fn get_runtime_agent_conn(
    conn: &Connection,
    agent_id: &str,
) -> Result<Option<RuntimeAgentRecord>, String> {
    let id = sanitize_runtime_id("agentId", agent_id)?;
    match conn.query_row(
        "SELECT id, display_name, role, goal, department, runtime_adapter,
                provider_id, model_preference, effort_preference, workspace_root,
                isolation_mode, state, desk_item_id, parent_agent_id,
                policy_profile, budget_profile, last_transition_reason,
                created_at, updated_at
         FROM agents
         WHERE id = ?1
         LIMIT 1",
        params![&id],
        map_runtime_agent_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading runtime agent {id}: {e}")),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn ensure_runtime_agent_with_identity_conn(
    conn: &Connection,
    agent_id: &str,
    display_name: Option<&str>,
    role: &str,
    runtime_adapter: &str,
    workspace_root: &str,
    isolation_mode: &str,
    now_iso: &str,
) -> Result<(), String> {
    let id = sanitize_runtime_id("agentId", agent_id)?;
    let fallback_display = if id.starts_with("term-") {
        "Interactive Terminal Agent"
    } else if id == "agent-workspace-console" {
        "Shell Console"
    } else {
        id.as_str()
    };
    let display = display_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_display);
    let safe_role = if role.trim().is_empty() {
        "coding_agent"
    } else {
        role.trim()
    };
    conn.execute(
        "INSERT OR IGNORE INTO agents (
            id, display_name, role, goal, runtime_adapter,
            workspace_root, isolation_mode, state, created_at, updated_at
        ) VALUES (?1, ?2, ?3, '', ?4, ?5, ?6, 'ready', ?7, ?7)",
        params![
            &id,
            display,
            safe_role,
            runtime_adapter,
            workspace_root,
            if isolation_mode.trim().is_empty() {
                "host_supervised"
            } else {
                isolation_mode
            },
            now_iso,
        ],
    )
    .map_err(|e| format!("Failed to ensure runtime agent {id}: {e}"))?;
    Ok(())
}

pub fn ensure_runtime_agent_conn(
    conn: &Connection,
    agent_id: &str,
    runtime_adapter: &str,
    workspace_root: &str,
    isolation_mode: &str,
    now_iso: &str,
) -> Result<(), String> {
    let role = if runtime_adapter.trim().eq_ignore_ascii_case("shell") {
        "shell_console"
    } else {
        "coding_agent"
    };
    ensure_runtime_agent_with_identity_conn(
        conn,
        agent_id,
        None,
        role,
        runtime_adapter,
        workspace_root,
        isolation_mode,
        now_iso,
    )
}

fn map_runtime_agent_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RuntimeAgentRecord> {
    Ok(RuntimeAgentRecord {
        id: row.get(0)?,
        display_name: row.get(1)?,
        role: row.get(2)?,
        goal: row.get(3)?,
        department: row.get(4)?,
        runtime_adapter: row.get(5)?,
        provider_id: row.get(6)?,
        model_preference: row.get(7)?,
        effort_preference: row.get(8)?,
        workspace_root: row.get(9)?,
        isolation_mode: row.get(10)?,
        state: row.get(11)?,
        desk_item_id: row.get(12)?,
        parent_agent_id: row.get(13)?,
        policy_profile: row.get(14)?,
        budget_profile: row.get(15)?,
        last_transition_reason: row.get(16)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
    })
}

pub fn list_runtime_agents_conn(conn: &Connection) -> Result<Vec<RuntimeAgentRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, display_name, role, goal, department, runtime_adapter,
                    provider_id, model_preference, effort_preference, workspace_root,
                    isolation_mode, state, desk_item_id, parent_agent_id,
                    policy_profile, budget_profile, last_transition_reason,
                    created_at, updated_at
             FROM agents
             ORDER BY updated_at DESC, id ASC",
        )
        .map_err(|e| format!("Failed to prepare agents query: {e}"))?;
    let rows = stmt
        .query_map([], map_runtime_agent_row)
        .map_err(|e| format!("Failed to query agents: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode agents: {e}"))?;
    Ok(rows)
}

pub fn upsert_agent_session_conn(
    conn: &Connection,
    rec: &AgentSessionRecord,
) -> Result<(), String> {
    let id = sanitize_runtime_id("sessionId", &rec.id)?;
    let agent_id = sanitize_runtime_id("agentId", &rec.agent_id)?;
    let now_iso = current_utc_iso();
    let started = if rec.started_at.trim().is_empty() {
        now_iso.as_str()
    } else {
        rec.started_at.as_str()
    };

    ensure_runtime_agent_conn(
        conn,
        &agent_id,
        rec.adapter.trim(),
        rec.working_directory.trim(),
        rec.isolation_mode.trim(),
        started,
    )?;

    let caps = if rec.capabilities_json.trim().is_empty() {
        "{}"
    } else {
        rec.capabilities_json.as_str()
    };
    conn.execute(
        "INSERT INTO agent_sessions (
            id, agent_id, adapter, transport_mode, upstream_session_id,
            process_id, working_directory, model_resolved, auth_mode,
            isolation_mode, status, exit_code, last_event_cursor,
            transcript_path, capabilities_json, started_at, ended_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
        ON CONFLICT(id) DO UPDATE SET
            adapter = excluded.adapter,
            transport_mode = excluded.transport_mode,
            upstream_session_id = COALESCE(excluded.upstream_session_id, agent_sessions.upstream_session_id),
            process_id = COALESCE(excluded.process_id, agent_sessions.process_id),
            working_directory = excluded.working_directory,
            model_resolved = COALESCE(excluded.model_resolved, agent_sessions.model_resolved),
            auth_mode = excluded.auth_mode,
            isolation_mode = excluded.isolation_mode,
            status = excluded.status,
            exit_code = COALESCE(excluded.exit_code, agent_sessions.exit_code),
            last_event_cursor = MAX(agent_sessions.last_event_cursor, excluded.last_event_cursor),
            transcript_path = COALESCE(excluded.transcript_path, agent_sessions.transcript_path),
            capabilities_json = excluded.capabilities_json,
            ended_at = COALESCE(excluded.ended_at, agent_sessions.ended_at)",
        params![
            &id,
            &agent_id,
            rec.adapter.trim(),
            if rec.transport_mode.trim().is_empty() {
                "stdio_structured"
            } else {
                rec.transport_mode.trim()
            },
            &rec.upstream_session_id,
            &rec.process_id,
            rec.working_directory.trim(),
            &rec.model_resolved,
            if rec.auth_mode.trim().is_empty() {
                "cli_native"
            } else {
                rec.auth_mode.trim()
            },
            if rec.isolation_mode.trim().is_empty() {
                "host_supervised"
            } else {
                rec.isolation_mode.trim()
            },
            if rec.status.trim().is_empty() {
                "starting"
            } else {
                rec.status.trim()
            },
            &rec.exit_code,
            rec.last_event_cursor,
            &rec.transcript_path,
            caps,
            started,
            &rec.ended_at,
        ],
    )
    .map_err(|e| format!("Failed to upsert agent_session {id}: {e}"))?;
    Ok(())
}

fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSessionRecord> {
    Ok(AgentSessionRecord {
        id: row.get(0)?,
        agent_id: row.get(1)?,
        adapter: row.get(2)?,
        transport_mode: row.get(3)?,
        upstream_session_id: row.get(4)?,
        process_id: row.get(5)?,
        working_directory: row.get(6)?,
        model_resolved: row.get(7)?,
        auth_mode: row.get(8)?,
        isolation_mode: row.get(9)?,
        status: row.get(10)?,
        exit_code: row.get(11)?,
        last_event_cursor: row.get(12)?,
        transcript_path: row.get(13)?,
        capabilities_json: row.get(14)?,
        started_at: row.get(15)?,
        ended_at: row.get(16)?,
        display_label: row.get(17)?,
        archived_at: row.get(18)?,
    })
}

pub fn get_agent_session_conn(
    conn: &Connection,
    session_id: &str,
) -> Result<Option<AgentSessionRecord>, String> {
    let safe_id = sanitize_runtime_id("sessionId", session_id)?;
    match conn.query_row(
        "SELECT id, agent_id, adapter, transport_mode, upstream_session_id,
                process_id, working_directory, model_resolved, auth_mode,
                isolation_mode, status, exit_code, last_event_cursor,
                transcript_path, capabilities_json, started_at, ended_at,
                display_label, archived_at
         FROM agent_sessions
         WHERE id = ?1
         LIMIT 1",
        params![&safe_id],
        map_session_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed to read agent_session {safe_id}: {e}")),
    }
}

pub fn list_agent_sessions_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    limit: usize,
) -> Result<Vec<AgentSessionRecord>, String> {
    list_agent_sessions_filtered_conn(conn, agent_id, limit, false)
}

pub fn list_agent_sessions_filtered_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    limit: usize,
    include_archived: bool,
) -> Result<Vec<AgentSessionRecord>, String> {
    let capped_limit = limit.clamp(1, 200) as i64;
    let archive_clause = if include_archived {
        ""
    } else {
        " AND archived_at IS NULL"
    };
    if let Some(raw_agent) = agent_id.filter(|a| !a.trim().is_empty()) {
        let safe_agent = sanitize_runtime_id("agentId", raw_agent)?;
        let sql = format!(
            "SELECT id, agent_id, adapter, transport_mode, upstream_session_id,
                    process_id, working_directory, model_resolved, auth_mode,
                    isolation_mode, status, exit_code, last_event_cursor,
                    transcript_path, capabilities_json, started_at, ended_at,
                    display_label, archived_at
             FROM agent_sessions
             WHERE agent_id = ?1{archive_clause}
             ORDER BY started_at DESC
             LIMIT ?2"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare agent_sessions query: {e}"))?;
        let rows = stmt
            .query_map(params![&safe_agent, capped_limit], map_session_row)
            .map_err(|e| format!("Failed to query agent_sessions: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to decode agent_sessions: {e}"))?;
        return Ok(rows);
    }

    let where_clause = if include_archived {
        ""
    } else {
        " WHERE archived_at IS NULL"
    };
    let sql = format!(
        "SELECT id, agent_id, adapter, transport_mode, upstream_session_id,
                process_id, working_directory, model_resolved, auth_mode,
                isolation_mode, status, exit_code, last_event_cursor,
                transcript_path, capabilities_json, started_at, ended_at,
                display_label, archived_at
         FROM agent_sessions{where_clause}
         ORDER BY started_at DESC
         LIMIT ?1"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed to prepare agent_sessions query: {e}"))?;
    let rows = stmt
        .query_map(params![capped_limit], map_session_row)
        .map_err(|e| format!("Failed to query agent_sessions: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode agent_sessions: {e}"))?;
    Ok(rows)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionRemovalResult {
    pub session_id: String,
    pub mode: String, // "deleted" | "archived_audit_preserved" | "archived"
    pub reason: String,
    pub transcript_removed: bool,
}

pub fn rename_agent_session_conn(
    conn: &Connection,
    session_id: &str,
    display_label: &str,
) -> Result<AgentSessionRecord, String> {
    let safe_id = sanitize_runtime_id("sessionId", session_id)?;
    let trimmed = display_label.trim();
    if trimmed.len() > 80 {
        return Err("Session name must be 80 characters or fewer".to_string());
    }
    let val: Option<&str> = if trimmed.is_empty() { None } else { Some(trimmed) };
    let updated = conn
        .execute(
            "UPDATE agent_sessions SET display_label = ?1 WHERE id = ?2",
            params![val, &safe_id],
        )
        .map_err(|e| format!("Failed renaming session {safe_id}: {e}"))?;
    if updated == 0 {
        return Err(format!("Session '{safe_id}' not found"));
    }
    get_agent_session_conn(conn, &safe_id)?
        .ok_or_else(|| format!("Session '{safe_id}' disappeared after rename"))
}

pub fn set_agent_session_archived_conn(
    conn: &Connection,
    session_id: &str,
    archived: bool,
    now_iso: &str,
) -> Result<AgentSessionRecord, String> {
    let safe_id = sanitize_runtime_id("sessionId", session_id)?;
    let val: Option<&str> = if archived { Some(now_iso) } else { None };
    let updated = conn
        .execute(
            "UPDATE agent_sessions SET archived_at = ?1 WHERE id = ?2",
            params![val, &safe_id],
        )
        .map_err(|e| format!("Failed updating archive flag for {safe_id}: {e}"))?;
    if updated == 0 {
        return Err(format!("Session '{safe_id}' not found"));
    }
    get_agent_session_conn(conn, &safe_id)?
        .ok_or_else(|| format!("Session '{safe_id}' disappeared after archive update"))
}

pub fn archive_finished_agent_sessions_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    live_session_ids: &HashSet<String>,
    now_iso: &str,
) -> Result<usize, String> {
    let mut stmt = if let Some(raw_agent) = agent_id.filter(|a| !a.trim().is_empty()) {
        let safe_agent = sanitize_runtime_id("agentId", raw_agent)?;
        let mut s = conn
            .prepare(
                "SELECT id FROM agent_sessions
                 WHERE agent_id = ?1
                   AND archived_at IS NULL
                   AND status NOT IN ('starting', 'active')",
            )
            .map_err(|e| format!("Failed preparing finished-sessions scan: {e}"))?;
        let ids = s
            .query_map(params![&safe_agent], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed querying finished sessions: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding finished sessions: {e}"))?;
        drop(s);
        let mut count = 0usize;
        for id in ids {
            if live_session_ids.contains(&id) {
                continue;
            }
            count += conn
                .execute(
                    "UPDATE agent_sessions SET archived_at = ?1 WHERE id = ?2 AND archived_at IS NULL",
                    params![now_iso, &id],
                )
                .map_err(|e| format!("Failed archiving finished session {id}: {e}"))?;
        }
        return Ok(count);
    } else {
        conn.prepare(
            "SELECT id FROM agent_sessions
             WHERE archived_at IS NULL
               AND status NOT IN ('starting', 'active')",
        )
        .map_err(|e| format!("Failed preparing finished-sessions scan: {e}"))?
    };
    let ids = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("Failed querying finished sessions: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding finished sessions: {e}"))?;
    drop(stmt);
    let mut count = 0usize;
    for id in ids {
        if live_session_ids.contains(&id) {
            continue;
        }
        count += conn
            .execute(
                "UPDATE agent_sessions SET archived_at = ?1 WHERE id = ?2 AND archived_at IS NULL",
                params![now_iso, &id],
            )
            .map_err(|e| format!("Failed archiving finished session {id}: {e}"))?;
    }
    Ok(count)
}

pub fn delete_or_archive_local_session_conn(
    conn: &mut Connection,
    session_id: &str,
    now_iso: &str,
) -> Result<(SessionRemovalResult, Option<String>), String> {
    let safe_id = sanitize_runtime_id("sessionId", session_id)?;
    let existing = get_agent_session_conn(conn, &safe_id)?
        .ok_or_else(|| format!("Session '{safe_id}' not found"))?;
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed starting session delete transaction: {e}"))?;

    let mut refs = 0i64;
    for (table, col) in [
        ("process_runs", "session_id"),
        ("approval_requests", "session_id"),
        ("inbox_items", "session_id"),
        ("execution_events", "session_id"),
    ] {
        if table_exists(&tx, table).unwrap_or(false) {
            let q = format!("SELECT COUNT(*) FROM {table} WHERE {col} = ?1");
            refs += tx
                .query_row(&q, params![&safe_id], |row| row.get::<_, i64>(0))
                .unwrap_or(0);
        }
    }

    if refs > 0 {
        tx.execute(
            "UPDATE agent_sessions SET archived_at = COALESCE(archived_at, ?1) WHERE id = ?2",
            params![now_iso, &safe_id],
        )
        .map_err(|e| format!("Failed archiving referenced session {safe_id}: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed committing session archive: {e}"))?;
        return Ok((
            SessionRemovalResult {
                session_id: safe_id,
                mode: "archived_audit_preserved".to_string(),
                reason: format!(
                    "Removed from active session list and archived ({refs} linked audit/event/run record(s) preserved)."
                ),
                transcript_removed: false,
            },
            None,
        ));
    }

    tx.execute("DELETE FROM agent_sessions WHERE id = ?1", params![&safe_id])
        .map_err(|e| format!("Failed deleting local session {safe_id}: {e}"))?;
    tx.commit()
        .map_err(|e| format!("Failed committing session delete: {e}"))?;
    Ok((
        SessionRemovalResult {
            session_id: safe_id,
            mode: "deleted".to_string(),
            reason: "Local session record permanently deleted (no linked audit records existed).".to_string(),
            transcript_removed: false,
        },
        existing.transcript_path,
    ))
}

pub fn upsert_process_run_conn(
    conn: &Connection,
    rec: &ProcessRunRecord,
) -> Result<(), String> {
    let id = sanitize_runtime_id("runId", &rec.id)?;
    let agent_id = sanitize_runtime_id("agentId", &rec.agent_id)?;
    let session_id = match rec.session_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("sessionId", raw)?),
        None => None,
    };
    let now_iso = current_utc_iso();
    let started = if rec.started_at.trim().is_empty() {
        now_iso.as_str()
    } else {
        rec.started_at.as_str()
    };

    ensure_runtime_agent_conn(
        conn,
        &agent_id,
        rec.adapter_id.trim(),
        "",
        rec.isolation_mode.trim(),
        started,
    )?;

    conn.execute(
        "INSERT INTO process_runs (
            id, agent_id, session_id, task_id, parent_run_id, adapter_id,
            executable_path, executable_version, isolation_mode, transport_mode,
            process_id, lifecycle_state, exit_code, error_code,
            resource_summary, started_at, ended_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
        ON CONFLICT(id) DO UPDATE SET
            session_id = COALESCE(excluded.session_id, process_runs.session_id),
            task_id = COALESCE(excluded.task_id, process_runs.task_id),
            parent_run_id = COALESCE(excluded.parent_run_id, process_runs.parent_run_id),
            executable_version = COALESCE(excluded.executable_version, process_runs.executable_version),
            process_id = COALESCE(excluded.process_id, process_runs.process_id),
            lifecycle_state = excluded.lifecycle_state,
            exit_code = COALESCE(excluded.exit_code, process_runs.exit_code),
            error_code = COALESCE(excluded.error_code, process_runs.error_code),
            resource_summary = COALESCE(excluded.resource_summary, process_runs.resource_summary),
            ended_at = COALESCE(excluded.ended_at, process_runs.ended_at)",
        params![
            &id,
            &agent_id,
            &session_id,
            &rec.task_id,
            &rec.parent_run_id,
            rec.adapter_id.trim(),
            rec.executable_path.trim(),
            &rec.executable_version,
            if rec.isolation_mode.trim().is_empty() {
                "host_supervised"
            } else {
                rec.isolation_mode.trim()
            },
            if rec.transport_mode.trim().is_empty() {
                "stdio_structured"
            } else {
                rec.transport_mode.trim()
            },
            &rec.process_id,
            rec.lifecycle_state.trim(),
            &rec.exit_code,
            &rec.error_code,
            &rec.resource_summary,
            started,
            &rec.ended_at,
        ],
    )
    .map_err(|e| format!("Failed to upsert process_run {id}: {e}"))?;
    Ok(())
}

pub fn append_execution_event_conn(
    conn: &Connection,
    input: &ExecutionEventInput,
    known_secrets: &[String],
) -> Result<Option<ExecutionEventRecord>, String> {
    let event_id = sanitize_runtime_id("eventId", &input.event_id)?;
    let agent_id = sanitize_runtime_id("agentId", &input.agent_id)?;
    let correlation_id = sanitize_runtime_id("correlationId", &input.correlation_id)?;
    let run_id = match input.run_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("runId", raw)?),
        None => None,
    };
    let session_id = match input.session_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("sessionId", raw)?),
        None => None,
    };
    let task_id = match input.task_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("taskId", raw)?),
        None => None,
    };
    let event_type = input.event_type.trim();
    if event_type.is_empty() {
        return Err("ExecutionEvent eventType must not be empty".to_string());
    }
    let source = input.source.trim();
    if source.is_empty() {
        return Err("ExecutionEvent source must not be empty".to_string());
    }
    let occurred_at = if input.occurred_at.trim().is_empty() {
        current_utc_iso()
    } else {
        input.occurred_at.trim().to_string()
    };

    let (payload_json, redacted) =
        redact_and_cap_event_payload(&input.payload_json, known_secrets, input.redacted);

    conn.execute(
        "INSERT OR IGNORE INTO execution_events (
            event_id, schema_version, correlation_id, agent_id,
            run_id, session_id, task_id, event_type, source,
            occurred_at, payload_json, redacted
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            &event_id,
            input.schema_version.max(1),
            &correlation_id,
            &agent_id,
            &run_id,
            &session_id,
            &task_id,
            event_type,
            source,
            &occurred_at,
            &payload_json,
            if redacted { 1_i64 } else { 0_i64 },
        ],
    )
    .map_err(|e| format!("Failed to insert execution_event {event_id}: {e}"))?;

    if conn.changes() == 0 {
        return Ok(None);
    }

    let seq = conn.last_insert_rowid();
    if let Some(ref sid) = session_id {
        conn.execute(
            "UPDATE agent_sessions
             SET last_event_cursor = MAX(last_event_cursor, ?1)
             WHERE id = ?2",
            params![seq, sid],
        )
        .map_err(|e| format!("Failed to advance session event cursor for {sid}: {e}"))?;
    }

    let event = ExecutionEventRecord {
        seq,
        event_id,
        schema_version: input.schema_version.max(1),
        correlation_id,
        agent_id,
        run_id,
        session_id,
        task_id,
        event_type: event_type.to_string(),
        source: source.to_string(),
        occurred_at,
        payload_json,
        redacted,
    };

    if table_exists(conn, "inbox_items").unwrap_or(false) {
        project_event_to_inbox_conn(conn, &event)?;
    }

    Ok(Some(event))
}

fn map_execution_event_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ExecutionEventRecord> {
    Ok(ExecutionEventRecord {
        seq: row.get(0)?,
        event_id: row.get(1)?,
        schema_version: row.get(2)?,
        correlation_id: row.get(3)?,
        agent_id: row.get(4)?,
        run_id: row.get(5)?,
        session_id: row.get(6)?,
        task_id: row.get(7)?,
        event_type: row.get(8)?,
        source: row.get(9)?,
        occurred_at: row.get(10)?,
        payload_json: row.get(11)?,
        redacted: row.get::<_, i64>(12)? != 0,
    })
}

pub fn list_session_events_conn(
    conn: &Connection,
    session_id: &str,
    after_seq: i64,
    limit: usize,
) -> Result<Vec<ExecutionEventRecord>, String> {
    let safe_sid = sanitize_runtime_id("sessionId", session_id)?;
    list_execution_events_conn(conn, None, None, Some(&safe_sid), after_seq, limit)
}

pub fn list_execution_events_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    session_id: Option<&str>,
    after_seq: i64,
    limit: usize,
) -> Result<Vec<ExecutionEventRecord>, String> {
    let safe_agent = match agent_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("agentId", raw)?),
        None => None,
    };
    let safe_task = match task_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("taskId", raw)?),
        None => None,
    };
    let safe_sid = match session_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("sessionId", raw)?),
        None => None,
    };
    let capped_limit = limit.clamp(1, 500) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT seq, event_id, schema_version, correlation_id, agent_id,
                    run_id, session_id, task_id, event_type, source,
                    occurred_at, payload_json, redacted
             FROM execution_events
             WHERE (?1 IS NULL OR agent_id = ?1)
               AND (?2 IS NULL OR task_id = ?2)
               AND (?3 IS NULL OR session_id = ?3)
               AND seq > ?4
             ORDER BY seq ASC
             LIMIT ?5",
        )
        .map_err(|e| format!("Failed to prepare execution_events query: {e}"))?;
    let rows = stmt
        .query_map(
            params![&safe_agent, &safe_task, &safe_sid, after_seq.max(0), capped_limit],
            map_execution_event_row,
        )
        .map_err(|e| format!("Failed to query execution_events: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode execution_events: {e}"))?;
    Ok(rows)
}

#[allow(dead_code)]
pub fn list_process_runs_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    session_id: Option<&str>,
    limit: usize,
) -> Result<Vec<ProcessRunRecord>, String> {
    list_process_runs_filtered_conn(conn, agent_id, task_id, session_id, None, limit)
}

pub fn list_process_runs_filtered_conn(
    conn: &Connection,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    session_id: Option<&str>,
    lifecycle_state: Option<&str>,
    limit: usize,
) -> Result<Vec<ProcessRunRecord>, String> {
    let safe_agent = match agent_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("agentId", raw)?),
        None => None,
    };
    let safe_task = match task_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("taskId", raw)?),
        None => None,
    };
    let safe_sid = match session_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("sessionId", raw)?),
        None => None,
    };
    let state_clean = lifecycle_state.map(str::trim).filter(|s| !s.is_empty());
    let capped_limit = limit.clamp(1, 200) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT id, agent_id, session_id, task_id, parent_run_id, adapter_id,
                    executable_path, executable_version, isolation_mode, transport_mode,
                    process_id, lifecycle_state, exit_code, error_code,
                    resource_summary, started_at, ended_at
             FROM process_runs
             WHERE (?1 IS NULL OR agent_id = ?1)
               AND (?2 IS NULL OR task_id = ?2)
               AND (?3 IS NULL OR session_id = ?3)
               AND (?4 IS NULL OR lifecycle_state = ?4)
             ORDER BY started_at DESC
             LIMIT ?5",
        )
        .map_err(|e| format!("Failed to prepare process_runs query: {e}"))?;
    let rows = stmt
        .query_map(
            params![&safe_agent, &safe_task, &safe_sid, &state_clean, capped_limit],
            |row| {
                Ok(ProcessRunRecord {
                    id: row.get(0)?,
                    agent_id: row.get(1)?,
                    session_id: row.get(2)?,
                    task_id: row.get(3)?,
                    parent_run_id: row.get(4)?,
                    adapter_id: row.get(5)?,
                    executable_path: row.get(6)?,
                    executable_version: row.get(7)?,
                    isolation_mode: row.get(8)?,
                    transport_mode: row.get(9)?,
                    process_id: row.get(10)?,
                    lifecycle_state: row.get(11)?,
                    exit_code: row.get(12)?,
                    error_code: row.get(13)?,
                    resource_summary: row.get(14)?,
                    started_at: row.get(15)?,
                    ended_at: row.get(16)?,
                })
            },
        )
        .map_err(|e| format!("Failed to query process_runs: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to decode process_runs: {e}"))?;
    Ok(rows)
}

/// Reconciles persisted active sessions, process runs, and agent states against the live
/// supervised PID set so restarted or crashed sessions never appear falsely `working`.
pub fn reconcile_stale_runtime_state_conn(
    conn: &mut Connection,
    live_pids: &HashSet<u32>,
    now_iso: &str,
    known_secrets: &[String],
) -> Result<RuntimeRecoveryReport, String> {
    let mut report = RuntimeRecoveryReport::default();

    struct StaleSessionRow {
        id: String,
        agent_id: String,
        status: String,
        process_id: Option<i64>,
    }

    let candidate_sessions: Vec<StaleSessionRow> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, agent_id, status, process_id
                 FROM agent_sessions
                 WHERE status IN ('starting', 'active', 'idle')",
            )
            .map_err(|e| format!("Failed to scan open sessions for recovery: {e}"))?;
        let collected = stmt
            .query_map([], |row| {
                Ok(StaleSessionRow {
                    id: row.get(0)?,
                    agent_id: row.get(1)?,
                    status: row.get(2)?,
                    process_id: row.get(3)?,
                })
            })
            .map_err(|e| format!("Failed to iterate open sessions for recovery: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to decode open sessions for recovery: {e}"))?;
        collected
    };

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to start runtime recovery transaction: {e}"))?;

    let mut active_agent_ids: HashSet<String> = HashSet::new();
    for s in candidate_sessions {
        let is_live = s
            .process_id
            .and_then(|pid| u32::try_from(pid).ok())
            .map(|pid| live_pids.contains(&pid))
            .unwrap_or(false);
        if is_live {
            active_agent_ids.insert(s.agent_id);
            continue;
        }

        let next_status = if s.status == "idle" { "closed" } else { "interrupted" };
        let updated = tx
            .execute(
                "UPDATE agent_sessions
                 SET status = ?1, ended_at = COALESCE(ended_at, ?2)
                 WHERE id = ?3 AND status IN ('starting', 'active', 'idle')",
                params![next_status, now_iso, &s.id],
            )
            .map_err(|e| format!("Failed to mark stale session {}: {e}", s.id))?;
        if updated > 0 {
            report.sessions_reconciled += updated;
        }

        let runs_upd = tx
            .execute(
                "UPDATE process_runs
                 SET lifecycle_state = 'interrupted',
                     error_code = COALESCE(error_code, 'reconciled_after_restart'),
                     ended_at = COALESCE(ended_at, ?1)
                 WHERE session_id = ?2 AND lifecycle_state IN ('spawning', 'running', 'interrupting')",
                params![now_iso, &s.id],
            )
            .map_err(|e| format!("Failed to reconcile process_runs for {}: {e}", s.id))?;
        report.runs_reconciled += runs_upd;

        let payload_json = serde_json::json!({
            "reason": "reconciled_after_restart",
            "previousStatus": s.status,
            "previousPid": s.process_id,
            "resolvedStatus": next_status,
        })
        .to_string();
        let event_id = format!("reconcile-session-{}", s.id);
        let _ = append_execution_event_conn(
            &tx,
            &ExecutionEventInput {
                event_id,
                schema_version: 1,
                correlation_id: s.id.clone(),
                agent_id: s.agent_id.clone(),
                run_id: None,
                session_id: Some(s.id),
                task_id: None,
                event_type: "session.closed".to_string(),
                source: "rust_supervisor".to_string(),
                occurred_at: now_iso.to_string(),
                payload_json,
                redacted: false,
            },
            known_secrets,
        )?;
    }

    // Also reconcile any orphan process_runs whose PID is not live.
    let stale_run_ids: Vec<(String, Option<i64>)> = {
        let mut stmt = tx
            .prepare(
                "SELECT id, process_id
                 FROM process_runs
                 WHERE lifecycle_state IN ('spawning', 'running', 'interrupting')",
            )
            .map_err(|e| format!("Failed to scan open process_runs: {e}"))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?)))
            .map_err(|e| format!("Failed to iterate open process_runs: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to decode open process_runs: {e}"))?;
        rows
    };

    for (run_id, pid_opt) in stale_run_ids {
        let is_live = pid_opt
            .and_then(|pid| u32::try_from(pid).ok())
            .map(|pid| live_pids.contains(&pid))
            .unwrap_or(false);
        if !is_live {
            let upd = tx
                .execute(
                    "UPDATE process_runs
                     SET lifecycle_state = 'interrupted',
                         error_code = COALESCE(error_code, 'reconciled_after_restart'),
                         ended_at = COALESCE(ended_at, ?1)
                     WHERE id = ?2 AND lifecycle_state IN ('spawning', 'running', 'interrupting')",
                    params![now_iso, &run_id],
                )
                .map_err(|e| format!("Failed to reconcile process_run {run_id}: {e}"))?;
            report.runs_reconciled += upd;
        }
    }

    let stale_agent_ids: Vec<String> = {
        let mut stmt = tx
            .prepare(
                "SELECT id FROM agents
                 WHERE state IN ('starting', 'working', 'waiting_approval', 'waiting_input')",
            )
            .map_err(|e| format!("Failed to scan active agents: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed to iterate active agents: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to decode active agents: {e}"))?;
        rows
    };

    for aid in stale_agent_ids {
        if active_agent_ids.contains(&aid) {
            continue;
        }
        let upd = tx
            .execute(
                "UPDATE agents
                 SET state = 'stopped',
                     last_transition_reason = COALESCE(last_transition_reason, 'reconciled_after_restart'),
                     updated_at = ?1
                 WHERE id = ?2 AND state IN ('starting', 'working', 'waiting_approval', 'waiting_input')",
                params![now_iso, &aid],
            )
            .map_err(|e| format!("Failed to mark stale agent {aid} stopped: {e}"))?;
        report.agents_reconciled += upd;
    }

    // Reconcile stale active tasks whose owning agent no longer holds an active live session.
    let active_task_rows: Vec<(String, String, Option<String>)> = {
        let mut stmt = tx
            .prepare(
                "SELECT id, status, owner_agent_id
                 FROM tasks
                 WHERE status IN ('doing', 'queued')",
            )
            .map_err(|e| format!("Failed scanning open tasks for recovery: {e}"))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .map_err(|e| format!("Failed iterating open tasks: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding open tasks: {e}"))?;
        rows
    };

    for (task_id, task_status, owner_opt) in active_task_rows {
        let owner_live = owner_opt
            .as_deref()
            .map(|aid| active_agent_ids.contains(aid))
            .unwrap_or(false);
        if owner_live {
            continue;
        }
        let next_task_status = if task_status == "doing" { "blocked" } else { "todo" };
        let upd = tx
            .execute(
                "UPDATE tasks
                 SET status = ?1,
                     result_summary = COALESCE(result_summary, 'Interrupted by application restart'),
                     updated_at = ?2
                 WHERE id = ?3 AND status IN ('doing', 'queued')",
                params![next_task_status, now_iso, &task_id],
            )
            .map_err(|e| format!("Failed reconciling stale task {task_id}: {e}"))?;
        report.tasks_reconciled += upd;
    }

    // Expire pending approvals tied to dead sessions or past their expiry timestamp.
    let pending_approval_rows: Vec<(String, Option<String>, String)> = {
        let mut stmt = tx
            .prepare(
                "SELECT id, session_id, expires_at
                 FROM approval_requests
                 WHERE decision = 'pending'",
            )
            .map_err(|e| format!("Failed scanning pending approvals: {e}"))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .map_err(|e| format!("Failed iterating pending approvals: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding pending approvals: {e}"))?;
        rows
    };

    for (app_id, sess_opt, expires_at) in pending_approval_rows {
        let session_still_live = if let Some(ref sid) = sess_opt {
            tx.query_row(
                "SELECT COUNT(*) FROM agent_sessions WHERE id = ?1 AND status IN ('starting', 'active')",
                params![sid],
                |row| row.get::<_, i64>(0),
            )
            .unwrap_or(0)
                > 0
        } else {
            false
        };
        if !session_still_live || expires_at.as_str() <= now_iso {
            let upd = tx
                .execute(
                    "UPDATE approval_requests
                     SET decision = 'expired', decided_at = ?1
                     WHERE id = ?2 AND decision = 'pending'",
                    params![now_iso, &app_id],
                )
                .map_err(|e| format!("Failed expiring stale approval {app_id}: {e}"))?;
            report.approvals_expired += upd;
        }
    }

    if table_exists(&tx, "subagent_activations").unwrap_or(false) {
        let _ = crate::phase7_store::reconcile_phase7_on_startup_conn(&tx, live_pids, now_iso)?;
    }

    if table_exists(&tx, "automation_runs").unwrap_or(false) {
        let _ = crate::phase8_store::reconcile_phase8_on_startup_conn(&tx, now_iso)?;
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit runtime recovery transaction: {e}"))?;
    Ok(report)
}

const TASK_SELECT_COLUMNS: &str =
    "id, title, description, acceptance_criteria, owner_agent_id,
     parent_task_id, priority, status, execution_mode, dependencies_json,
     artifacts_json, verification_json, result_summary,
     project_workspace, model_override, checkpoint_thread_id, latest_run_id,
     created_source, error_summary, reviewed_at,
     created_at, updated_at, completed_at";

fn map_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TaskRecord> {
    Ok(TaskRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        acceptance_criteria: row.get(3)?,
        owner_agent_id: row.get(4)?,
        parent_task_id: row.get(5)?,
        priority: row.get(6)?,
        status: row.get(7)?,
        execution_mode: row.get(8)?,
        dependencies_json: row.get(9)?,
        artifacts_json: row.get(10)?,
        verification_json: row.get(11)?,
        result_summary: row.get(12)?,
        project_workspace: row.get(13)?,
        model_override: row.get(14)?,
        checkpoint_thread_id: row.get(15)?,
        latest_run_id: row.get(16)?,
        created_source: row.get(17)?,
        error_summary: row.get(18)?,
        reviewed_at: row.get(19)?,
        created_at: row.get(20)?,
        updated_at: row.get(21)?,
        completed_at: row.get(22)?,
    })
}

fn parse_task_dependency_ids(raw: &str) -> Result<Vec<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "[]" {
        return Ok(Vec::new());
    }
    let parsed: Vec<String> = serde_json::from_str(trimmed)
        .map_err(|e| format!("Invalid task dependenciesJson array: {e}"))?;
    let mut clean = Vec::with_capacity(parsed.len());
    let mut seen = HashSet::new();
    for item in parsed {
        let dep_id = sanitize_runtime_id("dependencyTaskId", &item)?;
        if seen.insert(dep_id.clone()) {
            clean.push(dep_id);
        }
    }
    Ok(clean)
}

fn validate_task_dependencies_and_cycles(
    conn: &Connection,
    task_id: &str,
    deps: &[String],
) -> Result<(), String> {
    let mut queue = std::collections::VecDeque::new();
    let mut visited = HashSet::new();
    for dep_id in deps {
        if dep_id == task_id {
            return Err(format!("Task '{task_id}' cannot depend on itself"));
        }
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE id = ?1",
                params![dep_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed validating dependency '{dep_id}': {e}"))?;
        if exists == 0 {
            return Err(format!(
                "Dependency task '{dep_id}' referenced by '{task_id}' does not exist"
            ));
        }
        queue.push_back(dep_id.clone());
    }
    while let Some(cur) = queue.pop_front() {
        if cur == task_id {
            return Err(format!(
                "Circular task dependency detected involving '{task_id}'"
            ));
        }
        if !visited.insert(cur.clone()) {
            continue;
        }
        let next_raw: Option<String> = match conn.query_row(
            "SELECT dependencies_json FROM tasks WHERE id = ?1 LIMIT 1",
            params![&cur],
            |row| row.get(0),
        ) {
            Ok(v) => Some(v),
            Err(rusqlite::Error::QueryReturnedNoRows) => None,
            Err(e) => return Err(format!("Failed traversing dependency '{cur}': {e}")),
        };
        if let Some(raw) = next_raw {
            for next_dep in parse_task_dependency_ids(&raw).unwrap_or_default() {
                if next_dep == task_id {
                    return Err(format!(
                        "Circular task dependency cycle detected between '{task_id}' and '{cur}'"
                    ));
                }
                if !visited.contains(&next_dep) {
                    queue.push_back(next_dep);
                }
            }
        }
    }
    Ok(())
}

fn check_dependencies_satisfied(conn: &Connection, task_id: &str) -> Result<(), String> {
    let raw: String = conn
        .query_row(
            "SELECT dependencies_json FROM tasks WHERE id = ?1 LIMIT 1",
            params![task_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed checking dependencies for '{task_id}': {e}"))?;
    let deps = parse_task_dependency_ids(&raw)?;
    let mut incomplete = Vec::new();
    for dep_id in deps {
        let status: Option<String> = match conn.query_row(
            "SELECT status FROM tasks WHERE id = ?1 LIMIT 1",
            params![&dep_id],
            |row| row.get(0),
        ) {
            Ok(s) => Some(s),
            Err(rusqlite::Error::QueryReturnedNoRows) => None,
            Err(e) => return Err(format!("Failed reading dependency '{dep_id}': {e}")),
        };
        match status.as_deref() {
            Some("done") => {}
            Some(other) => incomplete.push(format!("{dep_id} ({other})")),
            None => incomplete.push(format!("{dep_id} (missing)")),
        }
    }
    if !incomplete.is_empty() {
        return Err(format!(
            "Task '{task_id}' is blocked by unfinished dependencies: {}",
            incomplete.join(", ")
        ));
    }
    Ok(())
}

pub fn build_fts5_prefix_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|part| part.trim_matches(|c: char| c == '-' || c == '_'))
        .filter(|part| !part.is_empty())
        .take(8)
        .map(|part| format!("\"{}\"*", part.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

pub fn escape_like_pattern(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 4);
    for ch in raw.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

pub fn upsert_task_conn(conn: &Connection, rec: &TaskRecord) -> Result<TaskRecord, String> {
    let id = sanitize_runtime_id("taskId", &rec.id)?;
    let desc = rec.description.trim();
    if desc.is_empty() {
        return Err("Task description must not be empty".to_string());
    }
    let owner_agent_id = match rec.owner_agent_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("ownerAgentId", raw)?),
        None => None,
    };
    let parent_task_id = match rec.parent_task_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => {
            let pid = sanitize_runtime_id("parentTaskId", raw)?;
            if pid == id {
                return Err(format!("Task '{id}' cannot be its own parent"));
            }
            let parent_exists: i64 = conn
                .query_row("SELECT COUNT(*) FROM tasks WHERE id = ?1", params![&pid], |row| {
                    row.get(0)
                })
                .map_err(|e| format!("Failed verifying parentTaskId '{pid}': {e}"))?;
            if parent_exists == 0 {
                return Err(format!("Parent task '{pid}' does not exist"));
            }
            Some(pid)
        }
        None => None,
    };
    let deps = parse_task_dependency_ids(&rec.dependencies_json)?;
    validate_task_dependencies_and_cycles(conn, &id, &deps)?;
    let normalized_deps_json =
        serde_json::to_string(&deps).map_err(|e| format!("Failed serializing dependencies: {e}"))?;
    let status = if rec.status.trim().is_empty() {
        "todo"
    } else {
        rec.status.trim()
    };
    if !is_known_task_status(status) {
        return Err(format!("Unsupported task status '{status}'"));
    }
    let exec_mode = if rec.execution_mode.trim().is_empty() {
        "direct"
    } else {
        rec.execution_mode.trim()
    };
    if !matches!(exec_mode, "direct" | "langgraph") {
        return Err(format!("Unsupported task executionMode '{exec_mode}'"));
    }
    let project_workspace = rec
        .project_workspace
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let model_override = rec
        .model_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let checkpoint_thread_id = rec
        .checkpoint_thread_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let latest_run_id = match rec.latest_run_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("latestRunId", raw)?),
        None => None,
    };
    let created_source = if rec.created_source.trim().is_empty() {
        "ui"
    } else {
        rec.created_source.trim()
    };
    let now_fallback = current_utc_iso();
    let created = if rec.created_at.trim().is_empty() {
        now_fallback.as_str()
    } else {
        rec.created_at.as_str()
    };
    let updated = if rec.updated_at.trim().is_empty() {
        now_fallback.as_str()
    } else {
        rec.updated_at.as_str()
    };

    conn.execute(
        "INSERT INTO tasks (
            id, title, description, acceptance_criteria, owner_agent_id,
            parent_task_id, priority, status, execution_mode, dependencies_json,
            artifacts_json, verification_json, result_summary,
            project_workspace, model_override, checkpoint_thread_id, latest_run_id,
            created_source, error_summary, reviewed_at,
            created_at, updated_at, completed_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            description = excluded.description,
            acceptance_criteria = excluded.acceptance_criteria,
            owner_agent_id = excluded.owner_agent_id,
            parent_task_id = excluded.parent_task_id,
            priority = excluded.priority,
            execution_mode = excluded.execution_mode,
            dependencies_json = excluded.dependencies_json,
            project_workspace = COALESCE(excluded.project_workspace, tasks.project_workspace),
            model_override = excluded.model_override,
            checkpoint_thread_id = COALESCE(excluded.checkpoint_thread_id, tasks.checkpoint_thread_id),
            latest_run_id = COALESCE(excluded.latest_run_id, tasks.latest_run_id),
            error_summary = COALESCE(excluded.error_summary, tasks.error_summary),
            reviewed_at = COALESCE(excluded.reviewed_at, tasks.reviewed_at),
            updated_at = excluded.updated_at",
        params![
            &id,
            rec.title.trim(),
            desc,
            &rec.acceptance_criteria,
            &owner_agent_id,
            &parent_task_id,
            rec.priority.clamp(1, 5),
            status,
            exec_mode,
            &normalized_deps_json,
            &rec.artifacts_json,
            &rec.verification_json,
            &rec.result_summary,
            &project_workspace,
            &model_override,
            &checkpoint_thread_id,
            &latest_run_id,
            created_source,
            &rec.error_summary,
            &rec.reviewed_at,
            created,
            updated,
            &rec.completed_at,
        ],
    )
    .map_err(|e| format!("Failed to upsert task {id}: {e}"))?;

    get_task_conn(conn, &id)?.ok_or_else(|| format!("Task {id} disappeared after upsert"))
}

pub fn transition_task_conn(
    conn: &Connection,
    input: &TransitionTaskInput,
) -> Result<TaskRecord, String> {
    let task_id = sanitize_runtime_id("taskId", &input.task_id)?;
    let next = input.next_status.trim();
    if !is_known_task_status(next) {
        return Err(format!("Unsupported target task status '{next}'"));
    }
    let current_status: String = conn
        .query_row(
            "SELECT status FROM tasks WHERE id = ?1 LIMIT 1",
            params![&task_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Task '{task_id}' not found for transition: {e}"))?;
    if !is_valid_task_transition(&current_status, next) {
        return Err(format!(
            "Illegal task state transition '{current_status}' -> '{next}' for '{task_id}'"
        ));
    }
    if matches!(next, "queued" | "doing") {
        check_dependencies_satisfied(conn, &task_id)?;
    }
    let now_iso = if input.now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        input.now_iso.trim().to_string()
    };
    let latest_run_id = match input.latest_run_id.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("latestRunId", raw)?),
        None => None,
    };
    let is_retry_reset =
        matches!(current_status.as_str(), "failed" | "blocked") && matches!(next, "todo" | "queued");
    if is_retry_reset {
        conn.execute(
            "UPDATE tasks
             SET status = ?1,
                 completed_at = NULL,
                 error_summary = NULL,
                 result_summary = COALESCE(?2, result_summary),
                 checkpoint_thread_id = COALESCE(?3, checkpoint_thread_id),
                 latest_run_id = COALESCE(?4, latest_run_id),
                 updated_at = ?5
             WHERE id = ?6",
            params![
                next,
                &input.result_summary,
                &input.checkpoint_thread_id,
                &latest_run_id,
                &now_iso,
                &task_id,
            ],
        )
        .map_err(|e| format!("Failed retrying task {task_id}: {e}"))?;
    } else {
        let completed_at = if matches!(next, "done" | "failed" | "cancelled") {
            Some(now_iso.as_str())
        } else {
            None
        };
        conn.execute(
            "UPDATE tasks
             SET status = ?1,
                 result_summary = COALESCE(?2, result_summary),
                 artifacts_json = COALESCE(?3, artifacts_json),
                 verification_json = COALESCE(?4, verification_json),
                 checkpoint_thread_id = COALESCE(?5, checkpoint_thread_id),
                 latest_run_id = COALESCE(?6, latest_run_id),
                 error_summary = COALESCE(?7, error_summary),
                 reviewed_at = COALESCE(?8, reviewed_at),
                 completed_at = COALESCE(?9, completed_at),
                 updated_at = ?10
             WHERE id = ?11",
            params![
                next,
                &input.result_summary,
                &input.artifacts_json,
                &input.verification_json,
                &input.checkpoint_thread_id,
                &latest_run_id,
                &input.error_summary,
                &input.reviewed_at,
                &completed_at,
                &now_iso,
                &task_id,
            ],
        )
        .map_err(|e| format!("Failed transitioning task {task_id}: {e}"))?;
    }

    get_task_conn(conn, &task_id)?
        .ok_or_else(|| format!("Task '{task_id}' disappeared after transition"))
}

pub fn get_task_conn(conn: &Connection, task_id: &str) -> Result<Option<TaskRecord>, String> {
    let id = sanitize_runtime_id("taskId", task_id)?;
    let sql = format!("SELECT {TASK_SELECT_COLUMNS} FROM tasks WHERE id = ?1 LIMIT 1");
    match conn.query_row(&sql, params![&id], map_task_row) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading task {id}: {e}")),
    }
}

pub fn list_tasks_conn(
    conn: &Connection,
    owner_agent_id: Option<&str>,
    status_filter: Option<&str>,
    limit: usize,
) -> Result<Vec<TaskRecord>, String> {
    search_tasks_conn(conn, None, owner_agent_id, status_filter, limit)
}

pub fn search_tasks_conn(
    conn: &Connection,
    query_text: Option<&str>,
    owner_agent_id: Option<&str>,
    status_filter: Option<&str>,
    limit: usize,
) -> Result<Vec<TaskRecord>, String> {
    let capped = limit.clamp(1, 200) as i64;
    let owner_clean = match owner_agent_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("ownerAgentId", raw)?),
        None => None,
    };
    let status_clean = status_filter.map(str::trim).filter(|s| !s.is_empty());
    let raw_query = query_text.map(str::trim).filter(|s| !s.is_empty());

    if let Some(q) = raw_query {
        let can_fts = sqlite_fts5_available(conn) && table_exists(conn, "tasks_fts").unwrap_or(false);
        if can_fts {
            if let Some(fts_expr) = build_fts5_prefix_query(q) {
                let prefixed_cols = TASK_SELECT_COLUMNS
                    .split(',')
                    .map(|c| format!("t.{}", c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ");
                let sql = format!(
                    "SELECT {prefixed_cols}
                     FROM tasks_fts
                     JOIN tasks t ON t.rowid = tasks_fts.rowid
                     WHERE tasks_fts MATCH ?1
                       AND (?2 IS NULL OR t.owner_agent_id = ?2)
                       AND (?3 IS NULL OR t.status = ?3)
                     ORDER BY bm25(tasks_fts), t.priority ASC, t.updated_at DESC
                     LIMIT ?4"
                );
                let mut stmt = conn
                    .prepare(&sql)
                    .map_err(|e| format!("Failed preparing FTS5 tasks search: {e}"))?;
                let rows = stmt
                    .query_map(params![&fts_expr, &owner_clean, &status_clean, capped], map_task_row)
                    .map_err(|e| format!("Failed executing FTS5 tasks search: {e}"))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("Failed decoding FTS5 tasks search: {e}"))?;
                return Ok(rows);
            }
        }
        let like_pattern = format!("%{}%", escape_like_pattern(q));
        let sql = format!(
            "SELECT {TASK_SELECT_COLUMNS}
             FROM tasks
             WHERE (title LIKE ?1 ESCAPE '\\' OR description LIKE ?1 ESCAPE '\\'
                    OR COALESCE(acceptance_criteria, '') LIKE ?1 ESCAPE '\\'
                    OR COALESCE(error_summary, '') LIKE ?1 ESCAPE '\\'
                    OR id LIKE ?1 ESCAPE '\\')
               AND (?2 IS NULL OR owner_agent_id = ?2)
               AND (?3 IS NULL OR status = ?3)
             ORDER BY priority ASC, updated_at DESC
             LIMIT ?4"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing LIKE tasks search: {e}"))?;
        let rows = stmt
            .query_map(params![&like_pattern, &owner_clean, &status_clean, capped], map_task_row)
            .map_err(|e| format!("Failed executing LIKE tasks search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding LIKE tasks search: {e}"))?;
        return Ok(rows);
    }

    let sql = format!(
        "SELECT {TASK_SELECT_COLUMNS}
         FROM tasks
         WHERE (?1 IS NULL OR owner_agent_id = ?1)
           AND (?2 IS NULL OR status = ?2)
         ORDER BY priority ASC, created_at DESC
         LIMIT ?3"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing tasks query: {e}"))?;
    let rows = stmt
        .query_map(params![&owner_clean, &status_clean, capped], map_task_row)
        .map_err(|e| format!("Failed querying tasks: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding tasks: {e}"))?;
    Ok(rows)
}

fn map_approval_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ApprovalRequestRecord> {
    Ok(ApprovalRequestRecord {
        id: row.get(0)?,
        agent_id: row.get(1)?,
        run_id: row.get(2)?,
        session_id: row.get(3)?,
        task_id: row.get(4)?,
        action_type: row.get(5)?,
        workspace_root: row.get(6)?,
        canonical_paths_json: row.get(7)?,
        command_digest: row.get(8)?,
        request_summary: row.get(9)?,
        action_digest: row.get(10)?,
        risk_class: row.get(11)?,
        decision: row.get(12)?,
        decided_by: row.get(13)?,
        consumed_at: row.get(14)?,
        created_at: row.get(15)?,
        expires_at: row.get(16)?,
        decided_at: row.get(17)?,
    })
}

pub fn create_approval_request_conn(
    conn: &Connection,
    rec: &ApprovalRequestRecord,
) -> Result<ApprovalRequestRecord, String> {
    let id = sanitize_runtime_id("approvalId", &rec.id)?;
    let agent_id = sanitize_runtime_id("agentId", &rec.agent_id)?;
    if rec.action_digest.trim().is_empty() || rec.request_summary.trim().is_empty() {
        return Err("ApprovalRequest actionDigest and requestSummary must not be empty".to_string());
    }
    if rec.expires_at.trim().is_empty() {
        return Err("ApprovalRequest expiresAt is required".to_string());
    }
    let created = if rec.created_at.trim().is_empty() {
        current_utc_iso()
    } else {
        rec.created_at.trim().to_string()
    };
    conn.execute(
        "INSERT INTO approval_requests (
            id, agent_id, run_id, session_id, task_id, action_type,
            workspace_root, canonical_paths_json, command_digest,
            request_summary, action_digest, risk_class, decision,
            decided_by, consumed_at, created_at, expires_at, decided_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'pending', NULL, NULL, ?13, ?14, NULL)",
        params![
            &id,
            &agent_id,
            &rec.run_id,
            &rec.session_id,
            &rec.task_id,
            rec.action_type.trim(),
            rec.workspace_root.trim(),
            &rec.canonical_paths_json,
            &rec.command_digest,
            rec.request_summary.trim(),
            rec.action_digest.trim(),
            rec.risk_class.trim(),
            &created,
            rec.expires_at.trim(),
        ],
    )
    .map_err(|e| format!("Failed creating approval_request {id}: {e}"))?;

    let created_rec = get_approval_request_conn(conn, &id)?
        .ok_or_else(|| format!("ApprovalRequest {id} disappeared after insert"))?;
    if table_exists(conn, "inbox_items").unwrap_or(false) {
        let _ = project_approval_to_inbox_conn(conn, &created_rec);
    }
    Ok(created_rec)
}

pub fn get_approval_request_conn(
    conn: &Connection,
    approval_id: &str,
) -> Result<Option<ApprovalRequestRecord>, String> {
    let id = sanitize_runtime_id("approvalId", approval_id)?;
    match conn.query_row(
        "SELECT id, agent_id, run_id, session_id, task_id, action_type,
                workspace_root, canonical_paths_json, command_digest,
                request_summary, action_digest, risk_class, decision,
                decided_by, consumed_at, created_at, expires_at, decided_at
         FROM approval_requests
         WHERE id = ?1
         LIMIT 1",
        params![&id],
        map_approval_row,
    ) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading approval_request {id}: {e}")),
    }
}

pub fn list_approval_requests_conn(
    conn: &Connection,
    decision_filter: Option<&str>,
    agent_id: Option<&str>,
    limit: usize,
) -> Result<Vec<ApprovalRequestRecord>, String> {
    let capped = limit.clamp(1, 200) as i64;
    let decision_clean = decision_filter.map(str::trim).filter(|s| !s.is_empty());
    let agent_clean = match agent_id.filter(|s| !s.trim().is_empty()) {
        Some(raw) => Some(sanitize_runtime_id("agentId", raw)?),
        None => None,
    };
    let mut stmt = conn
        .prepare(
            "SELECT id, agent_id, run_id, session_id, task_id, action_type,
                    workspace_root, canonical_paths_json, command_digest,
                    request_summary, action_digest, risk_class, decision,
                    decided_by, consumed_at, created_at, expires_at, decided_at
             FROM approval_requests
             WHERE (?1 IS NULL OR decision = ?1)
               AND (?2 IS NULL OR agent_id = ?2)
             ORDER BY created_at DESC
             LIMIT ?3",
        )
        .map_err(|e| format!("Failed preparing approval_requests query: {e}"))?;
    let rows = stmt
        .query_map(params![&decision_clean, &agent_clean, capped], map_approval_row)
        .map_err(|e| format!("Failed querying approval_requests: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding approval_requests: {e}"))?;
    Ok(rows)
}

pub fn decide_approval_request_conn(
    conn: &Connection,
    input: &DecideApprovalInput,
) -> Result<ApprovalRequestRecord, String> {
    let id = sanitize_runtime_id("approvalId", &input.approval_id)?;
    let decision = input.decision.trim();
    if !matches!(decision, "approved" | "denied" | "expired") {
        return Err(format!("Invalid approval decision '{decision}'"));
    }
    let rec = get_approval_request_conn(conn, &id)?
        .ok_or_else(|| format!("ApprovalRequest '{id}' not found"))?;
    if rec.decision != "pending" {
        return Err(format!(
            "ApprovalRequest '{id}' is already finalized with decision '{}'",
            rec.decision
        ));
    }
    let now_iso = if input.now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        input.now_iso.trim().to_string()
    };
    let resolved_decision = if decision == "approved" && rec.expires_at.as_str() <= now_iso.as_str() {
        "expired"
    } else {
        decision
    };
    let upd = conn
        .execute(
            "UPDATE approval_requests
             SET decision = ?1, decided_by = ?2, decided_at = ?3
             WHERE id = ?4 AND decision = 'pending'",
            params![resolved_decision, &input.decided_by, &now_iso, &id],
        )
        .map_err(|e| format!("Failed deciding approval_request {id}: {e}"))?;
    if upd == 0 {
        return Err(format!("ApprovalRequest '{id}' was concurrently finalized"));
    }
    if resolved_decision == "expired" && decision == "approved" {
        return Err(format!("ApprovalRequest '{id}' expired at {}", rec.expires_at));
    }
    if table_exists(conn, "inbox_items").unwrap_or(false) {
        let dedup = format!("approval:{id}");
        let _ = conn.execute(
            "UPDATE inbox_items
             SET status = 'resolved',
                 resolved_at = COALESCE(resolved_at, ?1)
             WHERE (approval_id = ?2 OR dedup_key = ?3)
               AND status != 'archived'",
            params![&now_iso, &id, &dedup],
        );
    }
    get_approval_request_conn(conn, &id)?
        .ok_or_else(|| format!("ApprovalRequest '{id}' disappeared after decision"))
}

pub fn consume_approved_action_conn(
    conn: &mut Connection,
    input: &ConsumeApprovalInput,
) -> Result<ApprovalRequestRecord, String> {
    let id = sanitize_runtime_id("approvalId", &input.approval_id)?;
    let now_iso = if input.now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        input.now_iso.trim().to_string()
    };
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed starting approval consume transaction: {e}"))?;
    let rec = get_approval_request_conn(&tx, &id)?
        .ok_or_else(|| format!("ApprovalRequest '{id}' not found"))?;
    if rec.decision != "approved" {
        return Err(format!("ApprovalRequest '{id}' is '{}', not approved", rec.decision));
    }
    if rec.consumed_at.is_some() {
        return Err(format!("ApprovalRequest '{id}' was already consumed (single-use replay rejected)"));
    }
    if rec.expires_at.as_str() <= now_iso.as_str() {
        let _ = tx.execute(
            "UPDATE approval_requests SET decision = 'expired', decided_at = COALESCE(decided_at, ?1) WHERE id = ?2",
            params![&now_iso, &id],
        );
        let _ = tx.commit();
        return Err(format!("ApprovalRequest '{id}' expired before execution"));
    }
    if rec.agent_id != input.agent_id.trim()
        || rec.session_id.as_deref() != Some(input.session_id.trim())
        || rec.workspace_root != input.workspace_root.trim()
        || rec.action_digest != input.action_digest.trim()
    {
        return Err(format!(
            "ApprovalRequest '{id}' scope or actionDigest mismatch (exact-action binding enforced)"
        ));
    }
    let upd = tx
        .execute(
            "UPDATE approval_requests
             SET consumed_at = ?1
             WHERE id = ?2 AND decision = 'approved' AND consumed_at IS NULL",
            params![&now_iso, &id],
        )
        .map_err(|e| format!("Failed consuming approval_request {id}: {e}"))?;
    if upd != 1 {
        return Err(format!("ApprovalRequest '{id}' single-use consumption race rejected"));
    }
    tx.commit()
        .map_err(|e| format!("Failed committing approval consumption: {e}"))?;
    get_approval_request_conn(conn, &id)?
        .ok_or_else(|| format!("ApprovalRequest '{id}' missing after consumption"))
}

pub fn is_known_inbox_status(s: &str) -> bool {
    matches!(
        s,
        "unread" | "read" | "acknowledged" | "action_required" | "resolved" | "archived"
    )
}

fn existing_fk_id(conn: &Connection, table: &str, id_opt: Option<&str>) -> Option<String> {
    let raw = id_opt.map(str::trim).filter(|s| !s.is_empty())?;
    let sql = format!("SELECT 1 FROM {table} WHERE id = ?1 LIMIT 1");
    match conn.query_row(&sql, params![raw], |r| r.get::<_, i64>(0)) {
        Ok(_) => Some(raw.to_string()),
        Err(_) => None,
    }
}

fn classify_actionable_event_for_inbox(event_type: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match event_type {
        "approval.requested" => Some(("approval_required", "high", "Approval Required")),
        "agent.waiting_approval" => Some(("approval_required", "high", "Agent Waiting Approval")),
        "task.blocked" => Some(("execution_blocked", "high", "Execution Blocked")),
        "task.failed" | "agent.failed" => Some(("process_failure", "high", "Execution Failed")),
        "task.review_required" => Some(("verification_required", "normal", "Task Needs Review")),
        "verification.completed" => Some(("verification_required", "normal", "Verification Complete")),
        "task.completed" => Some(("completion_report", "info", "Task Completed")),
        "breaker.tripped" => Some(("agent_escalation", "critical", "Circuit Breaker Tripped")),
        "agent.waiting_input" => Some(("clarification_request", "high", "Agent Needs Input")),
        "agent.handoff" => Some(("agent_handoff", "normal", "Agent Handoff")),
        "agent.message" => Some(("agent_message", "normal", "Agent Message")),
        "system.alert" => Some(("system_notification", "high", "System Notification")),
        _ => None,
    }
}

fn map_inbox_item_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<InboxItemRecord> {
    Ok(InboxItemRecord {
        id: row.get(0)?,
        item_type: row.get(1)?,
        source_kind: row.get(2)?,
        source_id: row.get(3)?,
        dedup_key: row.get(4)?,
        agent_id: row.get(5)?,
        task_id: row.get(6)?,
        run_id: row.get(7)?,
        session_id: row.get(8)?,
        approval_id: row.get(9)?,
        severity: row.get(10)?,
        status: row.get(11)?,
        title: row.get(12)?,
        summary: row.get(13)?,
        payload_ref: row.get(14)?,
        created_at: row.get(15)?,
        read_at: row.get(16)?,
        acknowledged_at: row.get(17)?,
        resolved_at: row.get(18)?,
        archived_at: row.get(19)?,
    })
}

const INBOX_SELECT_COLUMNS: &str =
    "id, item_type, source_kind, source_id, dedup_key, agent_id, task_id, run_id, session_id, approval_id, severity, status, title, summary, payload_ref, created_at, read_at, acknowledged_at, resolved_at, archived_at";

pub fn insert_inbox_item_idempotent_conn(
    conn: &Connection,
    rec: &InboxItemRecord,
) -> Result<Option<InboxItemRecord>, String> {
    let id = sanitize_runtime_id("inboxId", &rec.id)?;
    let status = rec.status.trim();
    if !is_known_inbox_status(status) {
        return Err(format!("Unsupported inbox status '{status}'"));
    }
    let agent_fk = existing_fk_id(conn, "agents", rec.agent_id.as_deref());
    let task_fk = existing_fk_id(conn, "tasks", rec.task_id.as_deref());
    let run_fk = existing_fk_id(conn, "process_runs", rec.run_id.as_deref());
    let session_fk = existing_fk_id(conn, "agent_sessions", rec.session_id.as_deref());
    let approval_fk = existing_fk_id(conn, "approval_requests", rec.approval_id.as_deref());

    conn.execute(
        "INSERT OR IGNORE INTO inbox_items (
            id, item_type, source_kind, source_id, dedup_key,
            agent_id, task_id, run_id, session_id, approval_id,
            severity, status, title, summary, payload_ref, created_at,
            read_at, acknowledged_at, resolved_at, archived_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
        params![
            &id,
            rec.item_type.trim(),
            rec.source_kind.trim(),
            rec.source_id.trim(),
            rec.dedup_key.trim(),
            &agent_fk,
            &task_fk,
            &run_fk,
            &session_fk,
            &approval_fk,
            rec.severity.trim(),
            status,
            rec.title.trim(),
            rec.summary.trim(),
            &rec.payload_ref,
            rec.created_at.trim(),
            &rec.read_at,
            &rec.acknowledged_at,
            &rec.resolved_at,
            &rec.archived_at,
        ],
    )
    .map_err(|e| format!("Failed inserting inbox item {id}: {e}"))?;

    if conn.changes() == 0 {
        return Ok(None);
    }
    get_inbox_item_conn(conn, &id)
}

pub fn project_approval_to_inbox_conn(
    conn: &Connection,
    rec: &ApprovalRequestRecord,
) -> Result<Option<InboxItemRecord>, String> {
    let severity = match rec.risk_class.trim() {
        "critical" => "critical",
        "high" => "high",
        "low" => "info",
        _ => "high",
    };
    let title = format!("Approval required: {}", rec.action_type.trim());
    let item = InboxItemRecord {
        id: format!("inb-apr-{}", rec.id),
        item_type: "approval_required".to_string(),
        source_kind: "approval_request".to_string(),
        source_id: rec.id.clone(),
        dedup_key: format!("approval:{}", rec.id),
        agent_id: Some(rec.agent_id.clone()),
        task_id: rec.task_id.clone(),
        run_id: rec.run_id.clone(),
        session_id: rec.session_id.clone(),
        approval_id: Some(rec.id.clone()),
        severity: severity.to_string(),
        status: "unread".to_string(),
        title,
        summary: rec.request_summary.clone(),
        payload_ref: serde_json::json!({
            "approvalId": rec.id,
            "actionType": rec.action_type,
            "riskClass": rec.risk_class,
            "expiresAt": rec.expires_at,
        })
        .to_string(),
        created_at: rec.created_at.clone(),
        read_at: None,
        acknowledged_at: None,
        resolved_at: None,
        archived_at: None,
    };
    insert_inbox_item_idempotent_conn(conn, &item)
}

pub fn project_event_to_inbox_conn(
    conn: &Connection,
    ev: &ExecutionEventRecord,
) -> Result<Option<InboxItemRecord>, String> {
    let Some((item_type, default_severity, default_title)) =
        classify_actionable_event_for_inbox(ev.event_type.as_str())
    else {
        return Ok(None);
    };

    let parsed: serde_json::Value =
        serde_json::from_str(&ev.payload_json).unwrap_or(serde_json::Value::Null);
    let approval_id = parsed
        .get("approvalId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let dedup_key = if let Some(ref apr_id) = approval_id {
        format!("approval:{apr_id}")
    } else {
        format!("event:{}", ev.event_id)
    };

    let summary_text = parsed
        .get("summary")
        .or_else(|| parsed.get("resultSummary"))
        .or_else(|| parsed.get("reason"))
        .or_else(|| parsed.get("message"))
        .or_else(|| parsed.get("detail"))
        .or_else(|| parsed.get("requestSummary"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&ev.event_type)
        .chars()
        .take(360)
        .collect::<String>();

    let custom_title = parsed
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(120).collect::<String>())
        .unwrap_or_else(|| format!("{default_title} ({})", ev.agent_id));

    let severity = parsed
        .get("severity")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| matches!(*s, "critical" | "high" | "normal" | "info"))
        .unwrap_or(default_severity)
        .to_string();

    let id = format!("inb-{}", fnv1a_64_hex(&dedup_key));
    let item = InboxItemRecord {
        id,
        item_type: item_type.to_string(),
        source_kind: "execution_event".to_string(),
        source_id: ev.event_id.clone(),
        dedup_key,
        agent_id: Some(ev.agent_id.clone()),
        task_id: ev.task_id.clone(),
        run_id: ev.run_id.clone(),
        session_id: ev.session_id.clone(),
        approval_id,
        severity,
        status: "unread".to_string(),
        title: custom_title,
        summary: summary_text,
        payload_ref: serde_json::json!({
            "eventId": ev.event_id,
            "eventType": ev.event_type,
            "source": ev.source,
            "seq": ev.seq,
            "rawAgentId": ev.agent_id,
            "rawTaskId": ev.task_id,
            "rawRunId": ev.run_id,
            "rawSessionId": ev.session_id,
            "payload": parsed,
        })
        .to_string(),
        created_at: ev.occurred_at.clone(),
        read_at: None,
        acknowledged_at: None,
        resolved_at: None,
        archived_at: None,
    };
    insert_inbox_item_idempotent_conn(conn, &item)
}

pub fn get_inbox_item_conn(conn: &Connection, inbox_id: &str) -> Result<Option<InboxItemRecord>, String> {
    let id = sanitize_runtime_id("inboxId", inbox_id)?;
    let sql = format!("SELECT {INBOX_SELECT_COLUMNS} FROM inbox_items WHERE id = ?1 LIMIT 1");
    match conn.query_row(&sql, params![&id], map_inbox_item_row) {
        Ok(rec) => Ok(Some(rec)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(format!("Failed reading inbox item {id}: {e}")),
    }
}

pub fn transition_inbox_item_conn(
    conn: &Connection,
    input: &TransitionInboxInput,
) -> Result<InboxItemRecord, String> {
    let id = sanitize_runtime_id("inboxId", &input.inbox_id)?;
    let next = input.next_status.trim();
    if !is_known_inbox_status(next) {
        return Err(format!("Unsupported inbox status '{next}'"));
    }
    let now_iso = if input.now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        input.now_iso.trim().to_string()
    };
    let read_stamp = if matches!(next, "read" | "acknowledged" | "resolved") {
        Some(now_iso.as_str())
    } else {
        None
    };
    let ack_stamp = if matches!(next, "acknowledged" | "resolved") {
        Some(now_iso.as_str())
    } else {
        None
    };
    let resolved_stamp = if next == "resolved" { Some(now_iso.as_str()) } else { None };
    let archived_stamp = if next == "archived" { Some(now_iso.as_str()) } else { None };

    let upd = conn
        .execute(
            "UPDATE inbox_items
             SET status = ?1,
                 read_at = CASE WHEN ?1 = 'unread' THEN NULL ELSE COALESCE(read_at, ?2) END,
                 acknowledged_at = COALESCE(acknowledged_at, ?3),
                 resolved_at = COALESCE(resolved_at, ?4),
                 archived_at = COALESCE(archived_at, ?5)
             WHERE id = ?6",
            params![next, &read_stamp, &ack_stamp, &resolved_stamp, &archived_stamp, &id],
        )
        .map_err(|e| format!("Failed transitioning inbox item {id}: {e}"))?;
    if upd == 0 {
        return Err(format!("Inbox item '{id}' not found"));
    }
    get_inbox_item_conn(conn, &id)?
        .ok_or_else(|| format!("Inbox item '{id}' disappeared after transition"))
}

pub fn mark_all_inbox_read_conn(conn: &Connection, now_iso: &str) -> Result<usize, String> {
    let stamp = if now_iso.trim().is_empty() {
        current_utc_iso()
    } else {
        now_iso.trim().to_string()
    };
    conn.execute(
        "UPDATE inbox_items
         SET status = 'read',
             read_at = COALESCE(read_at, ?1)
         WHERE status = 'unread'",
        params![&stamp],
    )
    .map_err(|e| format!("Failed marking all inbox items read: {e}"))
}

pub fn count_unread_inbox_items_conn(conn: &Connection) -> Result<usize, String> {
    if !table_exists(conn, "inbox_items").unwrap_or(false) {
        return Ok(0);
    }
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM inbox_items WHERE status = 'unread'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed counting unread inbox items: {e}"))?;
    Ok(count.max(0) as usize)
}

pub fn search_inbox_items_conn(
    conn: &Connection,
    query_text: Option<&str>,
    item_type: Option<&str>,
    status_filter: Option<&str>,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    limit: usize,
) -> Result<Vec<InboxItemRecord>, String> {
    let capped = limit.clamp(1, 200) as i64;
    let type_clean = item_type.map(str::trim).filter(|s| !s.is_empty() && *s != "all");
    let status_clean = status_filter.map(str::trim).filter(|s| !s.is_empty());
    let agent_clean = match agent_id.filter(|s| !s.trim().is_empty() && s.trim() != "all") {
        Some(raw) => Some(sanitize_runtime_id("agentId", raw)?),
        None => None,
    };
    let task_clean = match task_id.filter(|s| !s.trim().is_empty() && s.trim() != "all") {
        Some(raw) => Some(sanitize_runtime_id("taskId", raw)?),
        None => None,
    };
    let (all_rows, exact_status): (bool, Option<&str>) = match status_clean {
        None | Some("active") => (false, None),
        Some("all") => (true, None),
        Some(exact) => (true, Some(exact)),
    };

    let raw_query = query_text.map(str::trim).filter(|s| !s.is_empty());
    if let Some(q) = raw_query {
        let can_fts =
            sqlite_fts5_available(conn) && table_exists(conn, "inbox_items_fts").unwrap_or(false);
        if can_fts {
            if let Some(fts_expr) = build_fts5_prefix_query(q) {
                let prefixed_cols = INBOX_SELECT_COLUMNS
                    .split(',')
                    .map(|c| format!("i.{}", c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ");
                let sql = format!(
                    "SELECT {prefixed_cols}
                     FROM inbox_items_fts
                     JOIN inbox_items i ON i.rowid = inbox_items_fts.rowid
                     WHERE inbox_items_fts MATCH ?1
                       AND (?2 IS NULL OR i.item_type = ?2)
                       AND (?3 = 1 OR i.status != 'archived')
                       AND (?4 IS NULL OR i.status = ?4)
                       AND (?5 IS NULL OR i.agent_id = ?5)
                       AND (?6 IS NULL OR i.task_id = ?6)
                     ORDER BY i.created_at DESC
                     LIMIT ?7"
                );
                let mut stmt = conn
                    .prepare(&sql)
                    .map_err(|e| format!("Failed preparing FTS5 inbox search: {e}"))?;
                let rows = stmt
                    .query_map(
                        params![
                            &fts_expr,
                            &type_clean,
                            if all_rows { 1_i64 } else { 0_i64 },
                            &exact_status,
                            &agent_clean,
                            &task_clean,
                            capped,
                        ],
                        map_inbox_item_row,
                    )
                    .map_err(|e| format!("Failed executing FTS5 inbox search: {e}"))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("Failed decoding FTS5 inbox search: {e}"))?;
                return Ok(rows);
            }
        }
        let like_pattern = format!("%{}%", escape_like_pattern(q));
        let sql = format!(
            "SELECT {INBOX_SELECT_COLUMNS}
             FROM inbox_items
             WHERE (title LIKE ?1 ESCAPE '\\' OR summary LIKE ?1 ESCAPE '\\' OR item_type LIKE ?1 ESCAPE '\\')
               AND (?2 IS NULL OR item_type = ?2)
               AND (?3 = 1 OR status != 'archived')
               AND (?4 IS NULL OR status = ?4)
               AND (?5 IS NULL OR agent_id = ?5)
               AND (?6 IS NULL OR task_id = ?6)
             ORDER BY created_at DESC
             LIMIT ?7"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed preparing LIKE inbox search: {e}"))?;
        let rows = stmt
            .query_map(
                params![
                    &like_pattern,
                    &type_clean,
                    if all_rows { 1_i64 } else { 0_i64 },
                    &exact_status,
                    &agent_clean,
                    &task_clean,
                    capped,
                ],
                map_inbox_item_row,
            )
            .map_err(|e| format!("Failed executing LIKE inbox search: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed decoding LIKE inbox search: {e}"))?;
        return Ok(rows);
    }

    let sql = format!(
        "SELECT {INBOX_SELECT_COLUMNS}
         FROM inbox_items
         WHERE (?1 IS NULL OR item_type = ?1)
           AND (?2 = 1 OR status != 'archived')
           AND (?3 IS NULL OR status = ?3)
           AND (?4 IS NULL OR agent_id = ?4)
           AND (?5 IS NULL OR task_id = ?5)
         ORDER BY created_at DESC
         LIMIT ?6"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Failed preparing inbox items query: {e}"))?;
    let rows = stmt
        .query_map(
            params![
                &type_clean,
                if all_rows { 1_i64 } else { 0_i64 },
                &exact_status,
                &agent_clean,
                &task_clean,
                capped,
            ],
            map_inbox_item_row,
        )
        .map_err(|e| format!("Failed querying inbox items: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed decoding inbox items: {e}"))?;
    Ok(rows)
}
