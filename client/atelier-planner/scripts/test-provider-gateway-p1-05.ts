import assert from 'node:assert/strict';
import { HARNESS_OPTIONS, UNCONFIGURED_MODEL_ID } from '../src/data/models';
import {
  PROVIDER_CATALOG,
  PROVIDER_ORDER,
  buildUnifiedModelOptions,
  deriveProviderUiStatus,
  getSidecarStatus,
  listProvidersWithVault,
  mergeManualModelEntry,
  parseBudgetPolicyJson,
  parseModelCatalogueJson,
  parseRoutingPolicyJson,
  removeManualModelEntry,
  setProviderSecret,
  validateEndpointPolicyPreview,
  type ConnectionTestResult,
  type ProviderWithVaultView,
} from '../src/platform/providerGateway';

function makeProvider(overrides: Partial<ProviderWithVaultView> = {}): ProviderWithVaultView {
  return {
    id: 'p-openai',
    providerType: 'openai',
    displayName: 'OpenAI Primary',
    endpointUrl: 'https://api.openai.com/v1',
    secretRef: null,
    modelCatalogue: '[]',
    defaultModel: null,
    routingPolicy: '{}',
    budgetPolicy: '{}',
    healthState: 'untested',
    lastCheckedAt: null,
    enabled: true,
    createdAt: '2026-12-13T00:00:00Z',
    updatedAt: '2026-12-13T00:00:00Z',
    hasSecret: true,
    maskedHint: '••••4321',
    ...overrides,
  };
}

// 1. All 10 supported provider types present & default harness removes glm-4 fake defaults
assert.equal(PROVIDER_ORDER.length, 10);
assert.deepEqual(
  PROVIDER_ORDER,
  ['openai', 'anthropic', 'gemini', 'deepseek', 'groq', 'openrouter', 'ollama', 'lmstudio', 'vllm', 'openai_compat'],
);
for (const pType of PROVIDER_ORDER) {
  assert.ok(PROVIDER_CATALOG[pType].displayName.length > 0);
}
assert.equal(PROVIDER_CATALOG.ollama.requiresApiKey, false);
assert.equal(PROVIDER_CATALOG.openai.requiresApiKey, true);
assert.equal(UNCONFIGURED_MODEL_ID, 'unconfigured');
assert.ok(HARNESS_OPTIONS.some((h) => h.id === 'opencode'));
assert.ok(HARNESS_OPTIONS.some((h) => h.id === 'gemini_cli'));
assert.ok(HARNESS_OPTIONS.some((h) => h.id === 'agy'));

// 2. Endpoint SSRF preview policy checks
assert.equal(validateEndpointPolicyPreview('https://api.openai.com/v1', false).ok, true);
assert.equal(validateEndpointPolicyPreview('http://127.0.0.1:11434', false).ok, true);
assert.equal(validateEndpointPolicyPreview('http://localhost:1234/v1', false).ok, true);
assert.equal(validateEndpointPolicyPreview('http://api.openai.com/v1', false).ok, false);
assert.equal(validateEndpointPolicyPreview('http://169.254.169.254/latest/meta-data', true).ok, false);
assert.equal(validateEndpointPolicyPreview('https://user:pass@api.openai.com/v1', false).ok, false);
assert.equal(validateEndpointPolicyPreview('http://192.168.1.40:11434', false).ok, false);
assert.equal(validateEndpointPolicyPreview('http://192.168.1.40:11434', true).ok, true);

// 3. Genuine UI status state machine (loading, connecting, discovery_error, missing_credentials, auth_error, failed, degraded, connected, unsupported, untested)
assert.equal(deriveProviderUiStatus(makeProvider(), { loading: true }).state, 'loading');
assert.equal(deriveProviderUiStatus(makeProvider(), { connecting: true }).state, 'connecting');
assert.equal(deriveProviderUiStatus(makeProvider(), { discoveryError: 'timeout' }).state, 'discovery_error');
assert.equal(deriveProviderUiStatus(makeProvider({ hasSecret: false })).state, 'missing_credentials');
assert.equal(deriveProviderUiStatus(makeProvider({ healthState: 'auth_error' })).state, 'auth_error');
assert.equal(deriveProviderUiStatus(makeProvider({ healthState: 'failed' })).state, 'failed');
assert.equal(deriveProviderUiStatus(makeProvider({ healthState: 'degraded' })).state, 'degraded');
assert.equal(deriveProviderUiStatus(makeProvider({ healthState: 'connected' })).state, 'connected');
const manualOnlyResult: ConnectionTestResult = {
  provider_id: 'p-openai',
  status: 'connected',
  reachable: true,
  auth_valid: true,
  discovery_supported: false,
  discovered_models: [],
  capabilities_summary: {
    streaming: true,
    tool_calling: null,
    vision: null,
    structured_output: null,
    context_window: null,
  },
  latency_ms: 42,
  checked_at: '2026-12-13T10:00:00Z',
  error_code: null,
  message: 'OK without /models',
};
assert.equal(
  deriveProviderUiStatus(makeProvider({ healthState: 'connected' }), { lastTest: manualOnlyResult }).state,
  'unsupported',
);

// 4. Unified model options reflect real configured + discovered models only
const catalogue = JSON.stringify([
  {
    id: 'gpt-4o-mini',
    display_name: 'GPT-4o mini',
    source: 'discovered',
    capabilities: { streaming: true, tool_calling: true, vision: null, structured_output: true, context_window: 128000 },
  },
]);
const enabledProvider = makeProvider({
  id: 'p1',
  displayName: 'OpenAI',
  modelCatalogue: catalogue,
  defaultModel: 'gpt-4o-mini',
});
const disabledProvider = makeProvider({
  id: 'p2',
  displayName: 'Disabled Provider',
  enabled: false,
  modelCatalogue: catalogue,
  defaultModel: 'disabled-model',
});
const unified = buildUnifiedModelOptions([enabledProvider, disabledProvider]);
assert.equal(unified.length, 1);
assert.equal(unified[0].modelId, 'gpt-4o-mini');
assert.equal(unified[0].providerId, 'p1');
assert.equal(unified[0].capabilities.streaming, true);
assert.equal(unified[0].capabilities.vision, null);

// 5. Manual model fallback add/remove & policy parsers
const withManual = mergeManualModelEntry(parseModelCatalogueJson(catalogue), 'custom-local-7b');
assert.equal(withManual.length, 2);
assert.equal(withManual[1].source, 'manual');
const afterRemove = removeManualModelEntry(withManual, 'custom-local-7b');
assert.equal(afterRemove.length, 1);
assert.equal(parseRoutingPolicyJson('{"allow_private_lan":true,"max_retries":3}').allow_private_lan, true);
assert.equal(parseBudgetPolicyJson('{"max_tokens_per_request":4096}').max_tokens_per_request, 4096);

// 6. Browser / non-desktop calls fail closed cleanly (never fabricate sidecar/vault success)
const sidecarPreview = await getSidecarStatus();
assert.equal(sidecarPreview.state, 'stopped');
await assert.rejects(() => listProvidersWithVault(), /desktop runtime/i);
await assert.rejects(() => setProviderSecret('p1', 'sk-test-secret-value'), /desktop runtime/i);

console.log('✓ P1-05 provider gateway UI state, model unification, SSRF preview & fail-closed checks passed');
