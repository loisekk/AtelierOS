import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifySessionLifecycleState,
  extractTelemetrySummary,
  filterChunksAfterViewClear,
  formatTelemetryMetric,
  parseVerificationReport,
  redactSensitivePayload,
  searchTerminalBufferLines,
} from '../src/features/workspace/phase4Contracts';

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

// 1. Exact Home navigation groups and 16 entries (Part 2.2)
const expectedLabels = [
  'Agents',
  'Tasks & Verification',
  'Approvals',
  'Terminals & Sessions',
  'Inspectors',
  'Providers',
  'MCP Servers',
  'Skills',
  'Tools',
  'Integrations',
  'Task Box',
  'Automations',
  'Memory',
  'Stepper',
  'Projects',
  'Agent',
];
for (const label of expectedLabels) {
  assert.ok(contractsSource.includes(`label: '${label}'`), `Missing Home nav label in phase4Contracts: ${label}`);
}
assert.ok(leftPanelSource.includes('HOME_NAV_GROUPS'), 'LeftPanel must render HOME_NAV_GROUPS');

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

console.log('PASS: test-phase4-ui-contracts');
