import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifySessionLifecycleState,
  extractAgentUsageLedger,
  extractTelemetrySummary,
  filterChunksAfterViewClear,
  formatTelemetryMetric,
  parseVerificationReport,
  redactSensitivePayload,
  searchTerminalBufferLines,
} from '../src/features/workspace/phase4Contracts';
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  sanitizeAppearancePreferences,
} from '../src/features/workspace/appearanceSettings';
import {
  classifyProcessLifecycle,
  getTaskDependencyBlockers,
  parseTaskDependencyIds,
  parseTaskVerificationState,
  sortInboxItems,
  type InboxItemRecord,
  type TaskRecord,
} from '../src/platform/orchestration';

const here = dirname(fileURLToPath(import.meta.url));
const contractsSource = readFileSync(
  resolve(here, '../src/features/workspace/phase4Contracts.ts'),
  'utf8',
);
const leftPanelSource = readFileSync(
  resolve(here, '../src/features/workspace/components/LeftPanel.tsx'),
  'utf8',
);
const topBarSource = readFileSync(
  resolve(here, '../src/features/workspace/components/TopBar.tsx'),
  'utf8',
);
const rightPanelSource = readFileSync(
  resolve(here, '../src/features/workspace/components/RightPanel.tsx'),
  'utf8',
);

// 1. Unified Home navigation groups (consolidated zero-duplicate Phase 10 destinations)
const expectedLabels = [
  'Agents',
  'Tasks',
  'Inbox',
  'Approvals',
  'Processes',
  'Terminals & Sessions',
  'Inspectors',
  'Providers',
  'MCP Servers',
  'Skills',
  'Tools',
  'Integrations',
  'Projects',
  'Memory',
  'Automations',
  'Stepper',
  'Appearance & UI',
  'System & Voice',
];
for (const label of expectedLabels) {
  assert.ok(contractsSource.includes(`label: '${label}'`), `Missing Home nav label in phase4Contracts: ${label}`);
}
assert.equal(contractsSource.includes("id: 'task_box', label:"), false, 'Duplicate Task Box nav entry must stay consolidated into Tasks');
assert.equal(contractsSource.includes("id: 'agent', label:"), false, 'Duplicate Agent stub nav entry must stay consolidated into Agents');
assert.ok(contractsSource.includes("label: 'Home Workspace'"), 'Missing preserved Home Workspace room in phase4Contracts');
assert.ok(contractsSource.includes("label: 'CEO Brain'"), 'Missing preserved CEO Brain room in phase4Contracts');
assert.ok(leftPanelSource.includes('HOME_NAV_GROUPS'), 'LeftPanel must render HOME_NAV_GROUPS');
assert.ok(leftPanelSource.includes('OFFICE_ROOM_DESTINATIONS'), 'LeftPanel must host Office destinations inside Home');

// 2. TopBar must not add Dispatch Task or remove Speak; RightPanel must not duplicate Voice Command or mock OODA
assert.equal(topBarSource.includes('Dispatch Task'), false, 'TopBar must not contain Dispatch Task');
assert.ok(topBarSource.includes('Speak'), 'TopBar must preserve single Speak voice entry');
assert.equal(rightPanelSource.includes('OODA Test'), false, 'RightPanel must not keep mock OODA Test button');
assert.equal(rightPanelSource.includes('VOICE COMMAND'), false, 'RightPanel must not duplicate VOICE COMMAND card');
assert.ok(rightPanelSource.includes('right-dispatch-card'), 'RightPanel must host Dispatch Task surface');

// 3. Telemetry separation: CLI-native vs Gateway API, unknown never coerced to zero
const emptyTelemetry = extractTelemetrySummary({
  budgetProfileJson: JSON.stringify({ maxMonthlyUsd: 25 }),
  events: [
    { eventType: 'agent.ready', source: 'opencode', payloadJson: '{}' },
  ],
});
assert.equal(emptyTelemetry.cliNative.status, 'unknown');
assert.equal(emptyTelemetry.cliNative.totalTokens, null);
assert.equal(emptyTelemetry.gatewayApi.status, 'unknown');
assert.equal(formatTelemetryMetric(emptyTelemetry.cliNative.totalTokens, 'tokens'), 'Unknown');
assert.equal(formatTelemetryMetric(emptyTelemetry.gatewayApi.costUsd, 'usd'), 'Unknown');

const mixedTelemetry = extractTelemetrySummary({
  events: [
    {
      eventType: 'model.completed',
      source: 'gateway_provider',
      payloadJson: JSON.stringify({ authMode: 'gateway_api', usage: { inputTokens: 120, outputTokens: 45, costUsd: 0.0042 } }),
    },
    {
      eventType: 'breaker.tripped',
      source: 'orchestrator',
      payloadJson: JSON.stringify({ reason: 'max_steps_exceeded' }),
    },
  ],
});
assert.equal(mixedTelemetry.gatewayApi.status, 'reported');
assert.equal(mixedTelemetry.gatewayApi.totalTokens, 165);
assert.equal(mixedTelemetry.cliNative.status, 'unknown');
assert.equal(mixedTelemetry.breakerTripped, true);
assert.equal(mixedTelemetry.breakerReason, 'max_steps_exceeded');

// 4. Redaction defense-in-depth for inspector event payloads
const redacted = redactSensitivePayload({
  apiKey: 'sk-1234567890abcdef1234',
  note: 'Header Bearer abcdef1234567890 failed',
  safeCount: 3,
}) as Record<string, unknown>;
assert.equal(redacted.apiKey, '[REDACTED]');
assert.equal(String(redacted.note).includes('abcdef1234567890'), false);
assert.equal(redacted.safeCount, 3);

// 5. Session state distinction: live vs exited vs failed vs closed vs disconnected
assert.equal(classifySessionLifecycleState({ processState: 'running', liveActive: true }).kind, 'live');
assert.equal(classifySessionLifecycleState({ dbStatus: 'exited', liveActive: false, exitCode: 0 }).kind, 'exited');
assert.equal(classifySessionLifecycleState({ dbStatus: 'exited', liveActive: false, exitCode: 2 }).kind, 'failed');
assert.equal(classifySessionLifecycleState({ dbStatus: 'terminated', liveActive: false }).kind, 'closed');
assert.equal(classifySessionLifecycleState({ dbStatus: 'running', liveActive: false }).kind, 'disconnected');

// 6. Non-destructive terminal clear & buffer search
const filtered = filterChunksAfterViewClear([{ seq: 1 }, { seq: 2 }, { seq: 3 }], 2);
assert.deepEqual(filtered, [{ seq: 3 }]);
const matches = searchTerminalBufferLines(['hello AtelierOS', 'ERROR: failed here', 'atelierOS check'], 'atelierOS');
assert.equal(matches.length, 2);
assert.deepEqual(matches[0], { row: 0, col: 6, length: 9 });

// 7. Verification report parsing preserves reasons and blocks fake booleans
assert.equal(parseVerificationReport('not-json'), null);
const parsedVerify = parseVerificationReport(
  JSON.stringify({
    passed: false,
    recommendedStatus: 'review',
    exitOk: true,
    testsExecuted: false,
    reasons: ['No automated tests ran'],
  }),
);
assert.ok(parsedVerify);
assert.equal(parsedVerify?.recommendedStatus, 'review');
assert.deepEqual(parsedVerify?.reasons, ['No automated tests ran']);

// 8. Phase 5 Tasks dependency blockers & verification state helpers
const upstreamTask: TaskRecord = {
  id: 'task-up',
  title: 'Upstream schema',
  description: 'Migrate schema',
  priority: 1,
  status: 'doing',
  executionMode: 'direct',
  dependenciesJson: '[]',
  createdAt: '2026-12-15T00:00:00Z',
  updatedAt: '2026-12-15T00:00:00Z',
};
const downstreamTask: TaskRecord = {
  id: 'task-down',
  title: 'Downstream UI',
  description: 'Build UI',
  priority: 2,
  status: 'todo',
  executionMode: 'direct',
  dependenciesJson: JSON.stringify(['task-up']),
  verificationJson: '{}',
  createdAt: '2026-12-15T00:00:00Z',
  updatedAt: '2026-12-15T00:00:00Z',
};
assert.deepEqual(parseTaskDependencyIds(downstreamTask.dependenciesJson), ['task-up']);
const blockers = getTaskDependencyBlockers(downstreamTask, [upstreamTask, downstreamTask]);
assert.equal(blockers.length, 1);
assert.equal(blockers[0].status, 'doing');
assert.equal(parseTaskVerificationState(downstreamTask).state, 'not_verified');
assert.equal(parseTaskVerificationState({ ...downstreamTask, status: 'review' }).state, 'requested');
assert.equal(parseTaskVerificationState(downstreamTask, 'task-down').state, 'running');
assert.equal(
  parseTaskVerificationState({
    ...downstreamTask,
    verificationJson: JSON.stringify({ passed: true, reasons: ['Verified'] }),
  }).state,
  'passed',
);
assert.equal(
  parseTaskVerificationState({
    ...downstreamTask,
    verificationJson: JSON.stringify({ executed: false, details: 'No verifier configured' }),
  }).state,
  'unavailable',
);

// 9. Phase 5 Inbox chronological and severity sorting
const sampleInbox: InboxItemRecord[] = [
  {
    id: 'inb-1',
    itemType: 'completion_report',
    sourceKind: 'execution_event',
    sourceId: 'ev-1',
    dedupKey: 'event:ev-1',
    severity: 'info',
    status: 'unread',
    title: 'Older Info',
    summary: 'Task done',
    payloadRef: '{}',
    createdAt: '2026-12-15T00:01:00Z',
  },
  {
    id: 'inb-2',
    itemType: 'agent_escalation',
    sourceKind: 'execution_event',
    sourceId: 'ev-2',
    dedupKey: 'event:ev-2',
    severity: 'critical',
    status: 'unread',
    title: 'Critical Escalation',
    summary: 'Breaker tripped',
    payloadRef: '{}',
    createdAt: '2026-12-15T00:00:30Z',
  },
];
assert.equal(sortInboxItems(sampleInbox, 'chronological')[0].id, 'inb-1');
assert.equal(sortInboxItems(sampleInbox, 'priority')[0].id, 'inb-2');

// 10. Phase 5 Process lifecycle bucket mapping
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'running', exitCode: null, errorCode: null }, { state: 'running', exitCode: null }).bucket,
  'running',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'running', exitCode: null, errorCode: null }, { state: 'running', exitCode: null }, 'waiting_approval').bucket,
  'waiting',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'exited', exitCode: 0, errorCode: null }).bucket,
  'completed',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'killed', exitCode: -1, errorCode: null }).bucket,
  'cancelled',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'exited', exitCode: 2, errorCode: 'EXIT_2' }).bucket,
  'failed',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'failed', exitCode: null, errorCode: 'reconciled_after_restart' }).bucket,
  'interrupted',
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'interrupted', exitCode: null, errorCode: 'reconciled_after_restart' }).isLive,
  false,
);
assert.equal(
  classifyProcessLifecycle({ lifecycleState: 'running', exitCode: null, errorCode: null }).bucket,
  'interrupted',
);

// 11. P5-06 Appearance preferences sanitization & bundled JetBrains Mono license
const sanitizedPref = sanitizeAppearancePreferences({
  interfaceFont: 'jetbrains_mono',
  monoFont: 'system_mono',
  fontScale: 'large',
  uiScale: 1.08,
  density: 'compact',
  reducedMotion: true,
  navHoverReveal: false,
  technicalLabelsReadable: false,
});
assert.equal(sanitizedPref.interfaceFont, 'jetbrains_mono');
assert.equal(sanitizedPref.density, 'compact');
assert.equal(sanitizedPref.uiScale, 1.08);
assert.equal(sanitizedPref.reducedMotion, true);
assert.equal(sanitizedPref.navHoverReveal, false);

const rejectedPref = sanitizeAppearancePreferences({
  interfaceFont: 'comic-sans',
  uiScale: 99,
  density: 'huge',
});
assert.equal(rejectedPref.interfaceFont, DEFAULT_APPEARANCE_PREFERENCES.interfaceFont);
assert.equal(rejectedPref.uiScale, DEFAULT_APPEARANCE_PREFERENCES.uiScale);
assert.equal(rejectedPref.density, DEFAULT_APPEARANCE_PREFERENCES.density);

const fontsCssSource = readFileSync(resolve(here, '../src/styles/fonts.css'), 'utf8');
assert.ok(fontsCssSource.includes('jetbrains-mono-latin-700-normal.woff2'), 'fonts.css must bundle JetBrains Mono 700');
const licenseText = readFileSync(resolve(here, '../public/licenses/JETBRAINS_MONO_OFL_1.1.txt'), 'utf8');
assert.ok(licenseText.includes('SIL OPEN FONT LICENSE'), 'JetBrains Mono SIL OFL 1.1 license must be bundled in public/licenses');

// 12. P5-06 OTel GenAI Token & Model Usage Ledger (cumulative dedup + strict Unknown)
const usageLedger = extractAgentUsageLedger({
  agents: [
    { id: 'ag-cli', displayName: 'Atlas CLI', runtimeAdapter: 'opencode', providerId: null, modelPreference: null },
    { id: 'ag-gw', displayName: 'Nova Gateway', runtimeAdapter: 'claude', providerId: 'prov-anthropic', modelPreference: 'claude-3-7-sonnet' },
  ],
  sessions: [
    { id: 'sess-cli', agentId: 'ag-cli', adapter: 'opencode', authMode: 'cli_native', modelResolved: 'anthropic/claude-sonnet', startedAt: '2026-12-15T01:00:00Z' },
    { id: 'sess-silent', agentId: 'ag-cli', adapter: 'opencode', authMode: 'cli_native', modelResolved: null, startedAt: '2026-12-15T00:50:00Z' },
  ],
  events: [
    {
      eventId: 'ev-cum-1',
      correlationId: 'c1',
      agentId: 'ag-cli',
      runId: 'run-1',
      sessionId: 'sess-cli',
      eventType: 'model.completed',
      source: 'adapter.acp',
      occurredAt: '2026-12-15T01:01:00Z',
      payloadJson: JSON.stringify({ channel: 'usage_update', usage: { inputTokens: 100, outputTokens: 25 } }),
    },
    {
      eventId: 'ev-cum-2',
      correlationId: 'c1',
      agentId: 'ag-cli',
      runId: 'run-1',
      sessionId: 'sess-cli',
      eventType: 'model.completed',
      source: 'adapter.acp',
      occurredAt: '2026-12-15T01:02:00Z',
      payloadJson: JSON.stringify({ channel: 'usage_update', usage: { inputTokens: 250, outputTokens: 80 } }),
    },
    {
      eventId: 'ev-gw-1',
      correlationId: 'c2',
      agentId: 'ag-gw',
      runId: 'run-2',
      sessionId: null,
      eventType: 'model.completed',
      source: 'gateway.provider',
      occurredAt: '2026-12-15T01:03:00Z',
      payloadJson: JSON.stringify({
        authMode: 'gateway_api',
        'gen_ai.provider.name': 'anthropic',
        'gen_ai.response.model': 'claude-3-7-sonnet',
        'gen_ai.usage.input_tokens': 300,
        'gen_ai.usage.output_tokens': 100,
        'gen_ai.usage.cache_read.input_tokens': 40,
        costUsd: 0.0125,
      }),
    },
  ],
});
assert.equal(usageLedger.cliNativeSummary.status, 'reported');
assert.equal(usageLedger.cliNativeSummary.inputTokens, 250);
assert.equal(usageLedger.cliNativeSummary.outputTokens, 80);
assert.equal(usageLedger.cliNativeSummary.totalTokens, 330);
assert.equal(usageLedger.gatewayApiSummary.status, 'reported');
assert.equal(usageLedger.gatewayApiSummary.totalTokens, 400);
assert.equal(usageLedger.gatewayApiSummary.costUsd, 0.0125);
const silentRow = usageLedger.rows.find((r) => r.sessionId === 'sess-silent');
assert.ok(silentRow, 'Session without token telemetry must still appear as Unknown');
assert.equal(silentRow?.confidence, 'unknown');
assert.equal(silentRow?.totalTokens, null);
assert.equal(formatTelemetryMetric(silentRow?.totalTokens ?? null), 'Unknown');
const gwRow = usageLedger.rows.find((r) => r.agentId === 'ag-gw');
assert.equal(gwRow?.confidence, 'provider_reported');
assert.equal(gwRow?.reportedModel, 'claude-3-7-sonnet');
assert.equal(gwRow?.cachedInputTokens, 40);

console.log('PASS: test-phase4-ui-contracts');
