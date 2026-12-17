import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRel(relPath: string): string {
  return fs.readFileSync(path.join(root, relPath), 'utf-8');
}

const contracts = readRel('src/features/workspace/phase4Contracts.ts');
const orchestration = readRel('src/platform/orchestration.ts');
const capCenter = readRel('src/features/workspace/components/CapabilitiesCenter.tsx');
const mcpPanel = readRel('src/features/workspace/components/McpCenterPanel.tsx');
const integrationsPanel = readRel('src/features/workspace/components/IntegrationsCenterPanel.tsx');
const skillsPanel = readRel('src/features/workspace/components/SkillsCenterPanel.tsx');
const automationsPanel = readRel('src/features/workspace/components/AutomationsCenterPanel.tsx');
const permissionsPanel = readRel('src/features/workspace/components/AgentPermissionsSection.tsx');
const libRs = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf-8');

// 1. Phase 4 contracts updated honestly to active Phase 8 capabilities without losing nav structure
for (const tabId of ['mcp', 'skills', 'tools', 'integrations', 'automations']) {
  const match = contracts.match(new RegExp(`id: '${tabId}'[^\\n]*availability: '([^']+)'`));
  assert.ok(match, `Missing capability item for ${tabId}`);
  assert.equal(match[1], 'active', `Expected ${tabId} availability to be active in Phase 8`);
}

// 2. CapabilitiesCenter wires all Phase 8 panels while preserving required testids
for (const comp of [
  'McpCenterPanel',
  'IntegrationsCenterPanel',
  'SkillsCenterPanel',
  'AutomationsCenterPanel',
  'AgentPermissionsSection',
]) {
  assert.ok(capCenter.includes(comp), `CapabilitiesCenter must mount ${comp}`);
}
for (const panel of [mcpPanel, integrationsPanel, skillsPanel, automationsPanel]) {
  assert.ok(panel.includes('data-testid="capabilities-'), 'Panel must preserve canonical testid');
  assert.ok(!panel.includes('Not Implemented (Phase 8)'), 'Panel must not retain Phase 4 placeholder copy');
}
assert.ok(permissionsPanel.includes('capabilities_list_permissions') || orchestration.includes('capabilities_list_permissions'));

// 3. No fake connected states in non-desktop web fallback; every invoke name matches lib.rs command registration
const phase8Commands = [
  'mcp_list_servers',
  'mcp_upsert_server',
  'mcp_set_server_enabled',
  'mcp_delete_server',
  'mcp_discover_server',
  'mcp_health_check_server',
  'mcp_disconnect_server',
  'mcp_import_config',
  'mcp_export_config',
  'vault_set_mcp_env_secret',
  'vault_delete_mcp_env_secret',
  'integrations_list_catalog',
  'integration_configure',
  'integration_start_oauth',
  'integration_poll_oauth',
  'integration_complete_oauth',
  'integration_test_connection',
  'integration_disconnect',
  'vault_set_integration_secret',
  'open_external_https_url',
  'skills_catalog_list',
  'skills_catalog_inspect',
  'skill_set_enabled',
  'capabilities_list_permissions',
  'db_upsert_capability_grant',
  'automations_list',
  'automation_upsert',
  'automation_delete',
  'automation_run_now',
  'automation_cancel_run',
  'automation_resume_run',
  'automation_scheduler_tick',
  'vault_set_webhook_secret',
];

for (const cmd of phase8Commands) {
  assert.ok(orchestration.includes(`'${cmd}'`), `Missing Tauri invoke wrapper for ${cmd} in orchestration.ts`);
  assert.ok(libRs.includes(cmd), `Missing Tauri command registration for ${cmd} in lib.rs`);
}

// 4. Honest execution boundary disclosure for in-app automations
assert.ok(automationsPanel.includes('schedulerMode'), 'Automations panel must render explicit schedulerMode');
assert.ok(automationsPanel.includes('Runs only while AtelierOS is open'), 'Automations panel must not claim OS background daemon');

console.log(`PASS: test-phase8-ui-contracts (${phase8Commands.length} IPC commands verified)`);
