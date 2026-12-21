import assert from 'node:assert/strict';
import { HARNESS_OPTIONS } from '../src/data/models';
import {
  formatCliStatusSummary,
  mergeDiscoveredAndGatewayModels,
} from '../src/features/workspace/cliModelCatalog';
import { normalizeHarnessToAdapterId } from '../src/platform/runtimeSupervisor';

// 1. Supported CLI harness aliases normalize deterministically.
assert.equal(normalizeHarnessToAdapterId('opencode'), 'opencode');
assert.equal(normalizeHarnessToAdapterId('codex'), 'codex');
assert.equal(normalizeHarnessToAdapterId('openai_codex'), 'codex');
assert.equal(normalizeHarnessToAdapterId('claude'), 'claude_code');
assert.equal(normalizeHarnessToAdapterId('claude_code'), 'claude_code');
assert.equal(normalizeHarnessToAdapterId('gemini'), 'gemini_cli');
assert.equal(normalizeHarnessToAdapterId('qwen'), 'qwen_code');
assert.equal(normalizeHarnessToAdapterId('aider'), 'aider');
assert.equal(normalizeHarnessToAdapterId('antigravity_cli'), 'agy');

for (const id of ['opencode', 'codex', 'claude_code', 'gemini_cli', 'qwen_code', 'aider', 'agy']) {
  assert.ok(
    HARNESS_OPTIONS.some((h) => h.id === id),
    `Expected HARNESS_OPTIONS to expose '${id}'`,
  );
}

// 2. Honest status distinguishes missing binary, sign-in required, and catalog vs verified entitlement.
const previewSummary = formatCliStatusSummary({
  isDesktop: false,
  adapterId: 'codex',
});
assert.equal(previewSummary.tone, 'muted');
assert.ok(previewSummary.label.includes('Web Preview'));

const missingSummary = formatCliStatusSummary({
  isDesktop: true,
  adapterId: 'aider',
  installation: {
    adapterId: 'aider',
    displayName: 'Aider',
    executablePath: null,
    version: null,
    installationState: 'not_installed',
    installHint: 'Install Aider',
    supportedProtocols: ['conpty'],
    supportedModes: ['conpty'],
  },
});
assert.equal(missingSummary.tone, 'warn');
assert.ok(missingSummary.label.includes('Not installed'));

const unauthSummary = formatCliStatusSummary({
  isDesktop: true,
  adapterId: 'claude_code',
  installation: {
    adapterId: 'claude_code',
    displayName: 'Claude Code',
    executablePath: 'C:\\tools\\claude.exe',
    version: '2.1.220',
    installationState: 'ready',
    authState: 'unauthenticated',
    authDetail: 'Run `claude auth login`',
    installHint: null,
    supportedProtocols: ['stream_json'],
    supportedModes: ['stdio_structured', 'conpty'],
  },
});
assert.equal(unauthSummary.tone, 'warn');
assert.ok(unauthSummary.label.includes('Sign in required'));

const codexLoadedSummary = formatCliStatusSummary({
  isDesktop: true,
  adapterId: 'codex',
  catalog: {
    adapterId: 'codex',
    displayName: 'OpenAI Codex CLI',
    installationState: 'ready',
    version: '0.177.4',
    authState: 'authenticated',
    authDetail: 'Signed in (chatgpt)',
    catalogState: 'loaded',
    discoverySource: 'codex_app_server',
    projectScope: null,
    supportsAutoMode: true,
    cached: false,
    refreshedAt: '2026-12-17T00:00:00Z',
    error: null,
    limitationNote: null,
    models: [
      {
        id: '',
        displayName: 'CLI Default (Auto)',
        provider: 'codex',
        adapterId: 'codex',
        discoverySource: 'codex_app_server',
        projectScope: null,
        entitlementStatus: 'auto_default',
        isDefault: true,
        supportsReasoningEfforts: [],
        description: null,
        limitationNote: null,
      },
      {
        id: 'gpt-6-luna',
        displayName: 'GPT-6-Luna',
        provider: 'OpenAI',
        adapterId: 'codex',
        discoverySource: 'codex_app_server',
        projectScope: null,
        entitlementStatus: 'catalog_listed',
        isDefault: false,
        supportsReasoningEfforts: ['low', 'medium'],
        description: 'Fast model',
        limitationNote: null,
      },
    ],
  },
});
assert.equal(codexLoadedSummary.tone, 'ready');
assert.ok(codexLoadedSummary.label.includes('1 models listed'));

// 3. Merged dropdown choices keep Auto first and display human-readable catalog labels.
const merged = mergeDiscoveredAndGatewayModels({
  adapterId: 'codex',
  catalog: {
    adapterId: 'codex',
    displayName: 'OpenAI Codex CLI',
    installationState: 'ready',
    version: '0.177.4',
    authState: 'authenticated',
    authDetail: null,
    catalogState: 'loaded',
    discoverySource: 'codex_app_server',
    projectScope: null,
    supportsAutoMode: true,
    cached: false,
    refreshedAt: '2026-12-17T00:00:00Z',
    error: null,
    limitationNote: null,
    models: [
      {
        id: '',
        displayName: 'CLI Default (Auto)',
        provider: 'codex',
        adapterId: 'codex',
        discoverySource: 'codex_app_server',
        projectScope: null,
        entitlementStatus: 'auto_default',
        isDefault: true,
        supportsReasoningEfforts: [],
        description: null,
        limitationNote: null,
      },
      {
        id: 'gpt-6-luna',
        displayName: 'GPT-6-Luna',
        provider: 'OpenAI',
        adapterId: 'codex',
        discoverySource: 'codex_app_server',
        projectScope: null,
        entitlementStatus: 'catalog_listed',
        isDefault: false,
        supportsReasoningEfforts: ['low'],
        description: null,
        limitationNote: null,
      },
    ],
  },
  currentValue: 'unconfigured',
});
assert.equal(merged[0].value, '');
assert.equal(merged[0].isDefault, true);
assert.equal(merged[1].value, 'gpt-6-luna');
assert.ok(merged[1].label.includes('GPT-6-Luna'));
assert.ok(merged[1].label.includes('catalog'));
assert.ok(!merged.some((m: { value: string }) => m.value === 'unconfigured'));

console.log('[PASS] P10-03 CLI & model picker contracts verified');
