import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktop } from './desktopBridge';

export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'groq'
  | 'openrouter'
  | 'ollama'
  | 'lmstudio'
  | 'vllm'
  | 'openai_compat';

export type ProviderHealthState =
  | 'untested'
  | 'connecting'
  | 'connected'
  | 'degraded'
  | 'failed'
  | 'auth_error'
  | 'missing_credentials';

export type CostSource = 'provider_reported' | 'pricing_table_estimate' | 'unknown';

export type SidecarLifecycleState = 'stopped' | 'starting' | 'ready' | 'degraded' | 'error';

export type ProviderUiStatus =
  | 'empty'
  | 'untested'
  | 'loading'
  | 'connecting'
  | 'connected'
  | 'degraded'
  | 'failed'
  | 'auth_error'
  | 'missing_credentials'
  | 'unsupported'
  | 'discovery_error';

export interface ProviderDescriptor {
  providerType: ProviderType;
  displayName: string;
  category: 'cloud' | 'local';
  defaultEndpoint: string;
  isLocal: boolean;
  requiresApiKey: boolean;
  supportsDiscovery: boolean;
  authMode: 'bearer' | 'anthropic_header' | 'google_api_key' | 'optional_bearer' | 'none';
}

export const PROVIDER_CATALOG: Record<ProviderType, ProviderDescriptor> = {
  openai: {
    providerType: 'openai',
    displayName: 'OpenAI',
    category: 'cloud',
    defaultEndpoint: 'https://api.openai.com/v1',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'bearer',
  },
  anthropic: {
    providerType: 'anthropic',
    displayName: 'Anthropic',
    category: 'cloud',
    defaultEndpoint: 'https://api.anthropic.com/v1',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'anthropic_header',
  },
  gemini: {
    providerType: 'gemini',
    displayName: 'Google Gemini API',
    category: 'cloud',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'google_api_key',
  },
  deepseek: {
    providerType: 'deepseek',
    displayName: 'DeepSeek',
    category: 'cloud',
    defaultEndpoint: 'https://api.deepseek.com/v1',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'bearer',
  },
  groq: {
    providerType: 'groq',
    displayName: 'Groq',
    category: 'cloud',
    defaultEndpoint: 'https://api.groq.com/openai/v1',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'bearer',
  },
  openrouter: {
    providerType: 'openrouter',
    displayName: 'OpenRouter',
    category: 'cloud',
    defaultEndpoint: 'https://openrouter.ai/api/v1',
    isLocal: false,
    requiresApiKey: true,
    supportsDiscovery: true,
    authMode: 'bearer',
  },
  ollama: {
    providerType: 'ollama',
    displayName: 'Ollama (Local)',
    category: 'local',
    defaultEndpoint: 'http://127.0.0.1:11434',
    isLocal: true,
    requiresApiKey: false,
    supportsDiscovery: true,
    authMode: 'none',
  },
  lmstudio: {
    providerType: 'lmstudio',
    displayName: 'LM Studio (Local)',
    category: 'local',
    defaultEndpoint: 'http://127.0.0.1:1234/v1',
    isLocal: true,
    requiresApiKey: false,
    supportsDiscovery: true,
    authMode: 'optional_bearer',
  },
  vllm: {
    providerType: 'vllm',
    displayName: 'vLLM (Local OpenAI-Compat)',
    category: 'local',
    defaultEndpoint: 'http://127.0.0.1:8001/v1',
    isLocal: true,
    requiresApiKey: false,
    supportsDiscovery: true,
    authMode: 'optional_bearer',
  },
  openai_compat: {
    providerType: 'openai_compat',
    displayName: 'OpenAI-Compatible Endpoint',
    category: 'cloud',
    defaultEndpoint: 'http://127.0.0.1:8080/v1',
    isLocal: false,
    requiresApiKey: false,
    supportsDiscovery: true,
    authMode: 'optional_bearer',
  },
};

export const PROVIDER_ORDER: ProviderType[] = [
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'groq',
  'openrouter',
  'ollama',
  'lmstudio',
  'vllm',
  'openai_compat',
];

export interface ModelCapabilities {
  streaming: boolean | null;
  tool_calling: boolean | null;
  vision: boolean | null;
  structured_output: boolean | null;
  context_window: number | null;
}

export interface ModelEntry {
  id: string;
  display_name: string;
  source: 'discovered' | 'manual';
  capabilities: ModelCapabilities;
  input_cost_per_mtok?: number | null;
  output_cost_per_mtok?: number | null;
}

export interface RoutingPolicy {
  fallback_provider_ids: string[];
  fallback_models: string[];
  max_retries: number;
  allow_private_lan: boolean;
}

export interface BudgetPolicy {
  max_tokens_per_request: number | null;
  max_monthly_usd: number | null;
}

export interface ProviderConfigRecord {
  id: string;
  providerType: ProviderType | string;
  displayName: string;
  endpointUrl: string | null;
  secretRef: string | null;
  modelCatalogue: string;
  defaultModel: string | null;
  routingPolicy: string;
  budgetPolicy: string;
  healthState: ProviderHealthState | string;
  lastCheckedAt: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderWithVaultView extends ProviderConfigRecord {
  hasSecret: boolean;
  maskedHint: string | null;
}

export interface UpsertProviderConfigInput {
  id: string;
  providerType: ProviderType | string;
  displayName: string;
  endpointUrl: string | null;
  secretRef: string | null;
  modelCatalogue: string;
  defaultModel: string | null;
  routingPolicy: string;
  budgetPolicy: string;
  healthState: string;
  lastCheckedAt: string | null;
  enabled: boolean;
}

export interface VaultSecretStatus {
  providerId: string;
  secretRef: string;
  hasSecret: boolean;
  maskedHint: string | null;
}

export interface SidecarStatus {
  state: SidecarLifecycleState;
  host: string;
  port: number | null;
  pid: number | null;
  diagnostic: string | null;
  lastHealthCheckAt: string | null;
}

export interface ConnectionTestResult {
  provider_id: string;
  status: ProviderHealthState | string;
  reachable: boolean;
  auth_valid: boolean | null;
  discovery_supported: boolean;
  discovered_models: ModelEntry[];
  capabilities_summary: ModelCapabilities;
  latency_ms: number;
  checked_at: string;
  error_code: string | null;
  message: string;
}

export interface GatewayCompletionRequest {
  provider_id: string;
  model?: string | null;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  requires_tools?: boolean;
  requires_vision?: boolean;
  requires_structured_output?: boolean;
  correlation_id?: string | null;
}

export interface GatewayCompletionResult {
  correlation_id: string;
  provider_id: string;
  provider_type: ProviderType;
  model_resolved: string;
  content: string;
  streamed: boolean;
  fallback_used: boolean;
  fallback_chain: string[];
  usage: {
    prompt_tokens: number | null;
    completion_tokens: number | null;
    total_tokens: number | null;
  };
  cost_usd: number | null;
  cost_source: CostSource;
  latency_ms: number;
  ttft_ms: number | null;
  attempts: number;
  error_code: string | null;
}

export interface UnifiedModelOption {
  value: string;
  modelId: string;
  displayName: string;
  providerId: string;
  providerName: string;
  providerType: string;
  source: 'discovered' | 'manual';
  capabilities: ModelCapabilities;
}

export function getProviderDescriptor(providerType: string): ProviderDescriptor {
  if (providerType in PROVIDER_CATALOG) {
    return PROVIDER_CATALOG[providerType as ProviderType];
  }
  return PROVIDER_CATALOG.openai_compat;
}

export function parseModelCatalogueJson(raw: string | null | undefined): ModelEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: ModelEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      if (!id) continue;
      const capsObj =
        obj.capabilities && typeof obj.capabilities === 'object'
          ? (obj.capabilities as Record<string, unknown>)
          : {};
      out.push({
        id,
        display_name: typeof obj.display_name === 'string' && obj.display_name.trim() ? obj.display_name : id,
        source: obj.source === 'manual' ? 'manual' : 'discovered',
        capabilities: {
          streaming: typeof capsObj.streaming === 'boolean' ? capsObj.streaming : null,
          tool_calling: typeof capsObj.tool_calling === 'boolean' ? capsObj.tool_calling : null,
          vision: typeof capsObj.vision === 'boolean' ? capsObj.vision : null,
          structured_output: typeof capsObj.structured_output === 'boolean' ? capsObj.structured_output : null,
          context_window: typeof capsObj.context_window === 'number' ? capsObj.context_window : null,
        },
        input_cost_per_mtok: typeof obj.input_cost_per_mtok === 'number' ? obj.input_cost_per_mtok : null,
        output_cost_per_mtok: typeof obj.output_cost_per_mtok === 'number' ? obj.output_cost_per_mtok : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function parseRoutingPolicyJson(raw: string | null | undefined): RoutingPolicy {
  const defaults: RoutingPolicy = {
    fallback_provider_ids: [],
    fallback_models: [],
    max_retries: 2,
    allow_private_lan: false,
  };
  if (!raw) return defaults;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return {
      fallback_provider_ids: Array.isArray(obj.fallback_provider_ids)
        ? obj.fallback_provider_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [],
      fallback_models: Array.isArray(obj.fallback_models)
        ? obj.fallback_models.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [],
      max_retries:
        typeof obj.max_retries === 'number' && Number.isFinite(obj.max_retries)
          ? Math.max(0, Math.min(5, Math.round(obj.max_retries)))
          : 2,
      allow_private_lan: Boolean(obj.allow_private_lan),
    };
  } catch {
    return defaults;
  }
}

export function parseBudgetPolicyJson(raw: string | null | undefined): BudgetPolicy {
  if (!raw) return { max_tokens_per_request: null, max_monthly_usd: null };
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return {
      max_tokens_per_request:
        typeof obj.max_tokens_per_request === 'number' && obj.max_tokens_per_request >= 1
          ? Math.round(obj.max_tokens_per_request)
          : null,
      max_monthly_usd:
        typeof obj.max_monthly_usd === 'number' && obj.max_monthly_usd >= 0
          ? obj.max_monthly_usd
          : null,
    };
  } catch {
    return { max_tokens_per_request: null, max_monthly_usd: null };
  }
}

export function mergeManualModelEntry(existing: ModelEntry[], modelId: string): ModelEntry[] {
  const trimmed = modelId.trim();
  if (!trimmed) return existing;
  if (existing.some((m) => m.id === trimmed)) {
    return existing;
  }
  return [
    ...existing,
    {
      id: trimmed,
      display_name: trimmed,
      source: 'manual',
      capabilities: {
        streaming: null,
        tool_calling: null,
        vision: null,
        structured_output: null,
        context_window: null,
      },
    },
  ];
}

export function removeManualModelEntry(existing: ModelEntry[], modelId: string): ModelEntry[] {
  return existing.filter((m) => !(m.id === modelId && m.source === 'manual'));
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || h.startsWith('127.');
}

export function isPrivateIpv4Hostname(hostname: string): boolean {
  const parts = hostname.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isMetadataHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h.startsWith('169.254.') ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h.startsWith('fe80:')
  );
}

export function validateEndpointPolicyPreview(
  rawUrl: string,
  allowPrivateLan: boolean,
): { ok: true; isPrivateLan: boolean; isLoopback: boolean } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Endpoint URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Endpoint must be a valid URL.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Do not embed credentials inside endpoint URLs.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// endpoints are allowed.' };
  }
  const host = parsed.hostname;
  if (isMetadataHostname(host)) {
    return { ok: false, reason: 'Cloud metadata and link-local destinations are blocked (SSRF protection).' };
  }
  const loopback = isLoopbackHostname(host);
  const privateLan = !loopback && isPrivateIpv4Hostname(host);
  if (parsed.protocol === 'http:' && !loopback && !privateLan) {
    return { ok: false, reason: 'Remote endpoints must use HTTPS (plain HTTP allowed only for local loopback or confirmed LAN).' };
  }
  if (privateLan && !allowPrivateLan) {
    return { ok: false, reason: 'Private LAN IP detected. Enable "Allow private LAN endpoint" confirmation to save or connect.' };
  }
  return { ok: true, isPrivateLan: privateLan, isLoopback: loopback };
}

export function buildUnifiedModelOptions(providers: ProviderWithVaultView[]): UnifiedModelOption[] {
  const options: UnifiedModelOption[] = [];
  for (const p of providers) {
    if (!p.enabled) continue;
    const models = parseModelCatalogueJson(p.modelCatalogue);
    const seen = new Set<string>();
    for (const m of models) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      options.push({
        value: `${p.id}::${m.id}`,
        modelId: m.id,
        displayName: m.display_name || m.id,
        providerId: p.id,
        providerName: p.displayName,
        providerType: p.providerType,
        source: m.source,
        capabilities: m.capabilities,
      });
    }
    if (p.defaultModel && !seen.has(p.defaultModel)) {
      options.push({
        value: `${p.id}::${p.defaultModel}`,
        modelId: p.defaultModel,
        displayName: p.defaultModel,
        providerId: p.id,
        providerName: p.displayName,
        providerType: p.providerType,
        source: 'manual',
        capabilities: {
          streaming: null,
          tool_calling: null,
          vision: null,
          structured_output: null,
          context_window: null,
        },
      });
    }
  }
  return options;
}

export function deriveProviderUiStatus(
  provider: ProviderWithVaultView,
  opts?: {
    loading?: boolean;
    connecting?: boolean;
    lastTest?: ConnectionTestResult | null;
    discoveryError?: string | null;
  },
): {
  state: ProviderUiStatus;
  label: string;
  detail: string;
  tone: 'muted' | 'warn' | 'accent' | 'success' | 'danger';
} {
  if (opts?.loading) {
    return { state: 'loading', label: 'Loading…', detail: 'Refreshing provider state', tone: 'muted' };
  }
  if (opts?.connecting) {
    return { state: 'connecting', label: 'Connecting…', detail: 'Testing endpoint via Python gateway', tone: 'accent' };
  }
  if (opts?.discoveryError) {
    return {
      state: 'discovery_error',
      label: 'Discovery Failed',
      detail: opts.discoveryError,
      tone: 'warn',
    };
  }

  const desc = getProviderDescriptor(provider.providerType);
  if (desc.requiresApiKey && !provider.hasSecret) {
    return {
      state: 'missing_credentials',
      label: 'Missing Key',
      detail: 'Store an API credential in OS Vault before testing or invoking.',
      tone: 'warn',
    };
  }

  const lastTest = opts?.lastTest ?? null;
  const effectiveHealth = lastTest?.status || provider.healthState || 'untested';
  if (effectiveHealth === 'auth_error') {
    return {
      state: 'auth_error',
      label: 'Auth Error',
      detail: lastTest?.message || 'Provider rejected API credentials.',
      tone: 'danger',
    };
  }
  if (effectiveHealth === 'failed') {
    return {
      state: 'failed',
      label: 'Failed',
      detail: lastTest?.message || 'Connection test failed.',
      tone: 'danger',
    };
  }
  if (effectiveHealth === 'degraded') {
    return {
      state: 'degraded',
      label: 'Degraded',
      detail: lastTest?.message || 'Endpoint reachable with partial capability or discovery issues.',
      tone: 'warn',
    };
  }
  if (effectiveHealth === 'connected') {
    if (lastTest && !lastTest.discovery_supported) {
      return {
        state: 'unsupported',
        label: 'Manual Models',
        detail: 'Authenticated; upstream does not advertise automatic model discovery.',
        tone: 'success',
      };
    }
    return {
      state: 'connected',
      label: 'Connected',
      detail: lastTest?.message || 'Verified via gateway connection test.',
      tone: 'success',
    };
  }
  return {
    state: 'untested',
    label: 'Untested',
    detail: 'Saved locally. Click Test Connection to verify endpoint and discover models.',
    tone: 'muted',
  };
}

function assertDesktopRuntime(): void {
  if (!isTauriDesktop()) {
    throw new Error('OS Credential Vault and Python Core Engine require the AtelierOS desktop runtime.');
  }
}

export async function listProvidersWithVault(): Promise<ProviderWithVaultView[]> {
  assertDesktopRuntime();
  return invoke<ProviderWithVaultView[]>('db_list_providers_with_vault');
}

export async function upsertProviderConfig(
  input: UpsertProviderConfigInput,
): Promise<ProviderConfigRecord> {
  assertDesktopRuntime();
  return invoke<ProviderConfigRecord>('db_upsert_provider', {
    provider: input,
    nowIso: new Date().toISOString(),
  });
}

export async function deleteProviderConfig(id: string): Promise<boolean> {
  assertDesktopRuntime();
  return invoke<boolean>('db_delete_provider', { id });
}

export async function setProviderSecret(
  providerId: string,
  secretValue: string,
): Promise<VaultSecretStatus> {
  assertDesktopRuntime();
  return invoke<VaultSecretStatus>('vault_set_provider_secret', {
    providerId,
    secretValue,
  });
}

export async function deleteProviderSecret(providerId: string): Promise<VaultSecretStatus> {
  assertDesktopRuntime();
  return invoke<VaultSecretStatus>('vault_delete_provider_secret', { providerId });
}

export async function getProviderSecretStatus(providerId: string): Promise<VaultSecretStatus> {
  assertDesktopRuntime();
  return invoke<VaultSecretStatus>('vault_status', { providerId });
}

export async function getSidecarStatus(): Promise<SidecarStatus> {
  if (!isTauriDesktop()) {
    return {
      state: 'stopped',
      host: '127.0.0.1',
      port: null,
      pid: null,
      diagnostic: 'Browser preview mode (native sidecar supervision inactive).',
      lastHealthCheckAt: null,
    };
  }
  return invoke<SidecarStatus>('sidecar_status');
}

export async function ensureSidecarRunning(): Promise<SidecarStatus> {
  assertDesktopRuntime();
  return invoke<SidecarStatus>('sidecar_ensure_running');
}

export async function stopSidecar(): Promise<SidecarStatus> {
  assertDesktopRuntime();
  return invoke<SidecarStatus>('sidecar_stop');
}

export async function testProviderConnection(providerId: string): Promise<ConnectionTestResult> {
  assertDesktopRuntime();
  return invoke<ConnectionTestResult>('gateway_test_provider', { providerId });
}

export async function discoverProviderModels(
  providerId: string,
): Promise<{ provider_id: string; models: ModelEntry[] }> {
  assertDesktopRuntime();
  return invoke<{ provider_id: string; models: ModelEntry[] }>('gateway_discover_models', {
    providerId,
  });
}

export async function runGatewayCompletion(
  request: GatewayCompletionRequest,
): Promise<GatewayCompletionResult> {
  assertDesktopRuntime();
  return invoke<GatewayCompletionResult>('gateway_complete', { request });
}
