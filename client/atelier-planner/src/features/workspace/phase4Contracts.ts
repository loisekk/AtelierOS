import type { VerificationReport } from '../../platform/orchestration';

export type HomeNavId =
  | 'office_home'
  | 'agents'
  | 'tasks'
  | 'inbox'
  | 'approvals'
  | 'processes'
  | 'terminals'
  | 'inspectors'
  | 'providers'
  | 'mcp'
  | 'skills'
  | 'tools'
  | 'integrations'
  | 'task_box'
  | 'automations'
  | 'memory'
  | 'stepper'
  | 'projects'
  | 'agent'
  | 'settings_appearance'
  | 'settings_runtime';

export type WorkspaceRouteId = HomeNavId;

export interface OfficeRoomDestination {
  icon: string;
  label: string;
  zone: 'ceo' | 'office' | 'command' | 'knowledge';
  room2d: string;
}

export interface OfficeDepartmentDestination {
  icon: string;
  name: string;
  count: string;
  color: string;
  room2d: string;
}

export const OFFICE_ROOM_DESTINATIONS: OfficeRoomDestination[] = [
  { icon: 'fa-house', label: 'Home Workspace', zone: 'ceo', room2d: 'home_workspace' },
  { icon: 'fa-building', label: 'Office', zone: 'office', room2d: 'overview' },
  { icon: 'fa-users', label: 'Agent Space', zone: 'office', room2d: 'agent_space' },
  { icon: 'fa-bullseye', label: 'Command Hub', zone: 'command', room2d: 'command_hub' },
  { icon: 'fa-brain', label: 'CEO Brain', zone: 'ceo', room2d: 'brain_chamber' },
  { icon: 'fa-folder-tree', label: 'Workspace Showcase', zone: 'office', room2d: 'showcase' },
  { icon: 'fa-book', label: 'Knowledge Hub', zone: 'knowledge', room2d: 'knowledge_hub' },
  { icon: 'fa-chart-line', label: 'Meeting Room', zone: 'office', room2d: 'meeting_room' },
  { icon: 'fa-mug-hot', label: 'AI Club Lounge', zone: 'office', room2d: 'ai_club' },
  { icon: 'fa-concierge-bell', label: 'Reception', zone: 'office', room2d: 'reception' },
];

export const OFFICE_DEPARTMENT_DESTINATIONS: OfficeDepartmentDestination[] = [
  { icon: 'fa-bolt', name: 'Engineering', count: '4 agents', color: '#f59e0b', room2d: 'agent_space' },
  { icon: 'fa-flask', name: 'Research', count: '2 agents', color: '#38bdf8', room2d: 'knowledge_hub' },
  { icon: 'fa-palette', name: 'Design', count: '2 agents', color: '#c084fc', room2d: 'agent_space' },
  { icon: 'fa-shield-halved', name: 'QA / Security', count: '1 agent', color: '#a855f7', room2d: 'agent_space' },
  { icon: 'fa-sliders', name: 'Operations', count: '1 agent', color: '#2dd4bf', room2d: 'command_hub' },
  { icon: 'fa-bullhorn', name: 'Marketing', count: '1 agent', color: '#fb923c', room2d: 'office_floor' },
];

export interface HomeNavEntry {
  id: Exclude<HomeNavId, 'office_home'>;
  label: string;
  icon: string;
  availability: 'active' | 'limited' | 'unimplemented';
  badgeHint?: string;
  description: string;
}

export interface HomeNavGroup {
  id: 'workspace_agents' | 'capabilities' | 'workspace' | 'settings';
  title: string;
  items: HomeNavEntry[];
}

export const HOME_NAV_GROUPS: HomeNavGroup[] = [
  {
    id: 'workspace_agents',
    title: 'AGENT WORKSPACE',
    items: [
      { id: 'agents', label: 'Agents', icon: 'fa-robot', availability: 'active', description: 'Register, configure, and inspect persistent local coding agents.' },
      { id: 'tasks', label: 'Tasks & Verification', icon: 'fa-list-check', availability: 'active', description: 'Plan, queue, dispatch, verify, and complete durable agent work.' },
      { id: 'inbox', label: 'Inbox', icon: 'fa-inbox', availability: 'active', description: 'Review actionable agent handoffs, blockers, completions, and approval alerts.' },
      { id: 'approvals', label: 'Approvals', icon: 'fa-shield-halved', availability: 'active', description: 'Authorize or deny exact single-use SHA-256 bound actions.' },
      { id: 'processes', label: 'Processes', icon: 'fa-microchip', availability: 'active', description: 'Monitor and safely control Rust-supervised OS process runs and sessions.' },
      { id: 'terminals', label: 'Terminals & Sessions', icon: 'fa-terminal', availability: 'active', description: 'Interact with Windows ConPTY terminals and structured ACP agent streams.' },
      { id: 'inspectors', label: 'Inspectors', icon: 'fa-magnifying-glass-chart', availability: 'active', description: 'Cross-entity telemetry, event timeline, verification evidence, and transcripts.' },
    ],
  },
  {
    id: 'capabilities',
    title: 'CAPABILITIES',
    items: [
      { id: 'providers', label: 'Providers', icon: 'fa-key', availability: 'active', description: 'Configured LLM gateway endpoints, vault readiness, and discovered models.' },
      { id: 'mcp', label: 'MCP Servers', icon: 'fa-plug', availability: 'active', description: 'Local Rust-supervised stdio and remote Streamable HTTP MCP servers, tools, and secret-free configs.' },
      { id: 'skills', label: 'Skills', icon: 'fa-wand-magic-sparkles', availability: 'active', description: 'Protected Ponytail/TestSprite skills, built-in packages, and workspace skills with progressive disclosure.' },
      { id: 'tools', label: 'Tools', icon: 'fa-screwdriver-wrench', availability: 'active', description: 'Native CLI binaries, approval gates, per-agent capability grants, and workspace canonicalizers.' },
      { id: 'integrations', label: 'Integrations', icon: 'fa-link', availability: 'active', description: 'Official API connectors, OAuth 2.0 PKCE flows, Windows Vault secrets, and honest connection status.' },
    ],
  },
  {
    id: 'workspace',
    title: 'WORKSPACE',
    items: [
      { id: 'task_box', label: 'Task Box', icon: 'fa-box-archive', availability: 'active', description: 'Compact workspace task intake and cross-link view.' },
      { id: 'automations', label: 'Automations', icon: 'fa-clock-rotate-left', availability: 'active', description: 'Scheduled, event, task-completion, and HMAC webhook automations driving canonical CEO tasks.' },
      { id: 'memory', label: 'Memory', icon: 'fa-database', availability: 'active', description: 'Search, curate, revise, and approve persistent agent and project memories.' },
      { id: 'stepper', label: 'Stepper', icon: 'fa-shoe-prints', availability: 'limited', description: 'Active execution step progression tied to durable tasks and events.' },
      { id: 'projects', label: 'Projects', icon: 'fa-folder-open', availability: 'active', description: 'Canonical workspace roots bound to persisted AtelierOS agents.' },
      { id: 'agent', label: 'Agent', icon: 'fa-id-card', availability: 'active', description: 'Direct policy profile, isolation posture, and workspace binding per agent.' },
    ],
  },
  {
    id: 'settings',
    title: 'SETTINGS',
    items: [
      { id: 'settings_appearance', label: 'Appearance & UI', icon: 'fa-sliders', availability: 'active', description: 'Typography, JetBrains Mono readability, density, motion, and visual environment.' },
      { id: 'settings_runtime', label: 'AI Runtime & Providers', icon: 'fa-microchip', availability: 'active', description: 'API providers, native CLI installations, models, and measured token usage.' },
    ],
  },
];

export function findHomeNavMeta(id: HomeNavId): { groupTitle: string; entry: HomeNavEntry } | null {
  if (id === 'office_home') return null;
  for (const group of HOME_NAV_GROUPS) {
    const entry = group.items.find((item) => item.id === id);
    if (entry) return { groupTitle: group.title, entry };
  }
  return null;
}

export type TerminalSessionVisualKind =
  | 'live'
  | 'exited'
  | 'failed'
  | 'closed'
  | 'disconnected'
  | 'unknown';

export interface SessionLifecycleClassification {
  kind: TerminalSessionVisualKind;
  label: string;
  detail: string;
}

export interface UsageMeterBucket {
  status: 'reported' | 'unknown';
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  eventCount: number;
}

export interface InspectorTelemetrySummary {
  cliNative: UsageMeterBucket;
  gatewayApi: UsageMeterBucket;
  configuredBudget: Record<string, unknown> | null;
  breakerTripped: boolean;
  breakerReason: string | null;
  resourceSummary: string | null;
}

export type UsageBillingLane = 'cli_native' | 'gateway_api';
export type UsageConfidence = 'provider_reported' | 'adapter_reported' | 'locally_inferred' | 'unknown';

export interface AgentUsageLedgerRow {
  rowKey: string;
  agentId: string;
  agentName: string;
  providerOrAdapter: string;
  billingLane: UsageBillingLane;
  reportedModel: string | null;
  sessionId: string | null;
  runId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  occurredAt: string | null;
  usageSource: string;
  confidence: UsageConfidence;
}

export interface AgentUsageLedgerResult {
  cliNativeSummary: UsageMeterBucket;
  gatewayApiSummary: UsageMeterBucket;
  rows: AgentUsageLedgerRow[];
}

export interface TerminalSearchMatch {
  row: number;
  col: number;
  length: number;
}

const SENSITIVE_KEY_RE = /(api[-_]?key|token|secret|password|passwd|auth|bearer|cookie|credential|private[-_]?key)/i;
const SENSITIVE_VALUE_RE = /\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{12,})\b/gi;

/** Classify a terminal session into explicit live, exited, failed, closed, or disconnected states. */
export function classifySessionLifecycleState(params: {
  dbStatus?: string | null;
  processState?: string | null;
  liveActive: boolean;
  exitCode?: number | null;
}): SessionLifecycleClassification {
  const proc = (params.processState ?? '').trim().toLowerCase();
  const db = (params.dbStatus ?? '').trim().toLowerCase();
  const effective = proc || db;

  if (params.liveActive && (!effective || effective === 'running' || effective === 'starting' || effective === 'active')) {
    return {
      kind: 'live',
      label: effective === 'starting' ? 'Starting' : 'Running',
      detail: 'Attached to active host-supervised session',
    };
  }
  if (effective === 'failed' || effective === 'error' || (params.exitCode !== null && params.exitCode !== undefined && params.exitCode !== 0)) {
    const codeText = params.exitCode !== null && params.exitCode !== undefined ? ` (exit ${params.exitCode})` : '';
    return {
      kind: 'failed',
      label: `Failed${codeText}`,
      detail: 'Process exited with non-zero status or adapter launch error',
    };
  }
  if (effective === 'terminated' || effective === 'stopped' || effective === 'closed' || effective === 'cancelled') {
    return {
      kind: 'closed',
      label: 'Closed',
      detail: 'Session was stopped or terminated by operator or lifecycle shutdown',
    };
  }
  if (effective === 'exited' || effective === 'completed' || (params.exitCode === 0 && !params.liveActive)) {
    return {
      kind: 'exited',
      label: 'Exited (0)',
      detail: 'Process completed cleanly; persisted transcript remains available',
    };
  }
  if (!params.liveActive && (effective === 'running' || effective === 'starting' || effective === 'active')) {
    return {
      kind: 'disconnected',
      label: 'Disconnected',
      detail: 'Persisted record was active, but no live supervisor handle is attached',
    };
  }
  return {
    kind: 'unknown',
    label: effective || 'Unknown',
    detail: 'Runtime did not report a recognized session state',
  };
}

/** Redact sensitive keys and secret-like strings before displaying event payloads in UI. */
export function redactSensitivePayload(value: unknown, keyHint = '', depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (keyHint && SENSITIVE_KEY_RE.test(keyHint)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    return value.replace(SENSITIVE_VALUE_RE, '[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitivePayload(item, '', depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactSensitivePayload(v, k, depth + 1);
    }
    return out;
  }
  return value;
}

/** Parse JSON safely, returning null on invalid input without throwing. */
export function safeParseJsonRecord(raw?: string | null): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readFiniteNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

function resolveUsageContainers(payload: Record<string, unknown>): Record<string, unknown>[] {
  const containers: Record<string, unknown>[] = [];
  for (const key of ['usage', 'tokens', 'metrics', 'attributes']) {
    const candidate = payload[key];
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      containers.push(candidate as Record<string, unknown>);
    }
  }
  containers.push(payload);
  return containers;
}

function readUsageNumberFromContainers(containers: Record<string, unknown>[], keys: string[]): number | null {
  for (const container of containers) {
    const found = readFiniteNumber(container, keys);
    if (found !== null) return found;
  }
  return null;
}

function readCachedTokens(containers: Record<string, unknown>[]): number | null {
  const direct = readUsageNumberFromContainers(containers, [
    'gen_ai.usage.cache_read.input_tokens',
    'cachedInputTokens',
    'cached_input_tokens',
    'cacheReadInputTokens',
    'cache_read_input_tokens',
  ]);
  if (direct !== null) return direct;
  for (const container of containers) {
    const cache = container.cache;
    if (cache && typeof cache === 'object' && !Array.isArray(cache)) {
      const nested = readFiniteNumber(cache as Record<string, unknown>, ['read', 'input', 'tokens']);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function readNonEmptyString(values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return null;
}

function accumulateBucket(bucket: UsageMeterBucket, payload: Record<string, unknown>): void {
  const containers = resolveUsageContainers(payload);
  const input = readUsageNumberFromContainers(containers, [
    'gen_ai.usage.input_tokens',
    'inputTokens',
    'input_tokens',
    'promptTokens',
    'prompt_tokens',
    'input',
  ]);
  const output = readUsageNumberFromContainers(containers, [
    'gen_ai.usage.output_tokens',
    'outputTokens',
    'output_tokens',
    'completionTokens',
    'completion_tokens',
    'output',
  ]);
  const total = readUsageNumberFromContainers(containers, ['totalTokens', 'total_tokens', 'total']);
  const cost = readUsageNumberFromContainers(containers, ['costUsd', 'cost_usd', 'usd', 'estimatedCostUsd', 'cost']);

  bucket.eventCount += 1;
  if (input === null && output === null && total === null && cost === null) return;

  bucket.status = 'reported';
  if (input !== null) bucket.inputTokens = (bucket.inputTokens ?? 0) + input;
  if (output !== null) bucket.outputTokens = (bucket.outputTokens ?? 0) + output;
  if (total !== null) {
    bucket.totalTokens = (bucket.totalTokens ?? 0) + total;
  } else if (input !== null || output !== null) {
    bucket.totalTokens = (bucket.inputTokens ?? 0) + (bucket.outputTokens ?? 0);
  }
  if (cost !== null) bucket.costUsd = (bucket.costUsd ?? 0) + cost;
}

function emptyBucket(): UsageMeterBucket {
  return {
    status: 'unknown',
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    eventCount: 0,
  };
}

/**
 * Build an OTel-aligned per-agent/session token & model usage ledger separated cleanly
 * into CLI-native subscriptions vs Gateway API usage without fabricating zeros.
 */
export function extractAgentUsageLedger(params: {
  agents: Array<{
    id: string;
    displayName: string;
    runtimeAdapter: string;
    providerId?: string | null;
    modelPreference?: string | null;
  }>;
  sessions: Array<{
    id: string;
    agentId: string;
    adapter: string;
    authMode: string;
    modelResolved: string | null;
    startedAt: string;
  }>;
  events: Array<{
    eventId: string;
    correlationId: string;
    agentId: string;
    runId: string | null;
    sessionId: string | null;
    eventType: string;
    source: string;
    occurredAt: string;
    payloadJson: string;
  }>;
}): AgentUsageLedgerResult {
  const agentMap = new Map(params.agents.map((a) => [a.id, a]));
  const sessionMap = new Map(params.sessions.map((s) => [s.id, s]));

  interface SessionAccum {
    rowKey: string;
    agentId: string;
    agentName: string;
    providerOrAdapter: string;
    billingLane: UsageBillingLane;
    reportedModel: string | null;
    sessionId: string | null;
    runId: string | null;
    occurredAt: string | null;
    usageSource: string;
    confidence: UsageConfidence;
    hasCumulative: boolean;
    cumInput: number | null;
    cumOutput: number | null;
    cumCached: number | null;
    cumTotal: number | null;
    cumCost: number | null;
    stepInput: number | null;
    stepOutput: number | null;
    stepCached: number | null;
    stepTotal: number | null;
    stepCost: number | null;
  }

  const accums = new Map<string, SessionAccum>();

  const inferLane = (source: string, authMode: string): UsageBillingLane => {
    const s = source.toLowerCase();
    const a = authMode.toLowerCase();
    if (s.includes('gateway') || s.includes('provider') || s.includes('litellm') || a === 'gateway_api' || a === 'api_key') {
      return 'gateway_api';
    }
    return 'cli_native';
  };

  const inferConfidence = (
    payload: Record<string, unknown>,
    source: string,
    lane: UsageBillingLane,
    hasNumbers: boolean,
  ): UsageConfidence => {
    const explicit = typeof payload.usageConfidence === 'string'
      ? payload.usageConfidence
      : typeof payload.usage_confidence === 'string'
        ? payload.usage_confidence
        : '';
    if (
      explicit === 'provider_reported' ||
      explicit === 'adapter_reported' ||
      explicit === 'locally_inferred' ||
      explicit === 'unknown'
    ) {
      return explicit;
    }
    if (!hasNumbers) return 'unknown';
    const s = source.toLowerCase();
    if (lane === 'gateway_api' || s.includes('provider') || s.includes('gateway') || 'gen_ai.usage.input_tokens' in payload) {
      return 'provider_reported';
    }
    if (s.includes('adapter') || s.includes('acp') || s.includes('opencode') || s.includes('claude') || s.includes('codex') || s.includes('gemini')) {
      return 'adapter_reported';
    }
    return 'locally_inferred';
  };

  for (const ev of params.events) {
    const payload = safeParseJsonRecord(ev.payloadJson) ?? {};
    const type = ev.eventType.toLowerCase();
    const containers = resolveUsageContainers(payload);

    const input = readUsageNumberFromContainers(containers, [
      'gen_ai.usage.input_tokens',
      'inputTokens',
      'input_tokens',
      'promptTokens',
      'prompt_tokens',
      'input',
    ]);
    const output = readUsageNumberFromContainers(containers, [
      'gen_ai.usage.output_tokens',
      'outputTokens',
      'output_tokens',
      'completionTokens',
      'completion_tokens',
      'output',
    ]);
    const cached = readCachedTokens(containers);
    const total = readUsageNumberFromContainers(containers, ['totalTokens', 'total_tokens', 'total']);
    const cost = readUsageNumberFromContainers(containers, ['costUsd', 'cost_usd', 'usd', 'estimatedCostUsd', 'cost']);

    const isUsageEvent =
      type.startsWith('model.') ||
      type.includes('usage') ||
      type.includes('token') ||
      input !== null ||
      output !== null ||
      cached !== null ||
      total !== null ||
      cost !== null ||
      'usage' in payload ||
      'tokens' in payload;
    if (!isUsageEvent) continue;

    const session = ev.sessionId ? sessionMap.get(ev.sessionId) : undefined;
    const agent = agentMap.get(ev.agentId);
    const authMode = typeof payload.authMode === 'string' ? payload.authMode : session?.authMode ?? '';
    const billingLane = inferLane(ev.source, authMode);
    const keyScope = ev.sessionId || ev.runId || ev.correlationId || ev.eventId;
    const rowKey = `${billingLane}:${ev.agentId}:${keyScope}`;

    const reportedModel = readNonEmptyString([
      payload['gen_ai.response.model'],
      payload.modelResolved,
      payload.model_resolved,
      payload.model,
      session?.modelResolved,
    ]);
    const providerOrAdapter =
      readNonEmptyString([
        payload['gen_ai.provider.name'],
        payload.provider,
        billingLane === 'gateway_api' ? agent?.providerId : null,
        session?.adapter,
        agent?.runtimeAdapter,
        ev.source,
      ]) ?? 'unknown';

    const hasNumbers = input !== null || output !== null || cached !== null || total !== null || cost !== null;
    const confidence = inferConfidence(payload, ev.source, billingLane, hasNumbers);

    let accum = accums.get(rowKey);
    if (!accum) {
      accum = {
        rowKey,
        agentId: ev.agentId,
        agentName: agent?.displayName ?? ev.agentId,
        providerOrAdapter,
        billingLane,
        reportedModel,
        sessionId: ev.sessionId,
        runId: ev.runId,
        occurredAt: ev.occurredAt,
        usageSource: ev.source,
        confidence,
        hasCumulative: false,
        cumInput: null,
        cumOutput: null,
        cumCached: null,
        cumTotal: null,
        cumCost: null,
        stepInput: null,
        stepOutput: null,
        stepCached: null,
        stepTotal: null,
        stepCost: null,
      };
      accums.set(rowKey, accum);
    }

    if (reportedModel && !accum.reportedModel) accum.reportedModel = reportedModel;
    if (!accum.occurredAt || ev.occurredAt > accum.occurredAt) accum.occurredAt = ev.occurredAt;
    if (!accum.runId && ev.runId) accum.runId = ev.runId;
    if (confidence !== 'unknown' && (accum.confidence === 'unknown' || confidence === 'provider_reported')) {
      accum.confidence = confidence;
      accum.usageSource = ev.source;
    }

    const isCumulative = payload.channel === 'usage_update' || payload.cumulative === true;
    const maxOpt = (a: number | null, b: number | null) =>
      a === null ? b : b === null ? a : Math.max(a, b);
    const sumOpt = (a: number | null, b: number | null) =>
      a === null ? b : b === null ? a : a + b;

    if (isCumulative) {
      accum.hasCumulative = true;
      accum.cumInput = maxOpt(accum.cumInput, input);
      accum.cumOutput = maxOpt(accum.cumOutput, output);
      accum.cumCached = maxOpt(accum.cumCached, cached);
      accum.cumTotal = maxOpt(accum.cumTotal, total);
      accum.cumCost = maxOpt(accum.cumCost, cost);
    } else {
      accum.stepInput = sumOpt(accum.stepInput, input);
      accum.stepOutput = sumOpt(accum.stepOutput, output);
      accum.stepCached = sumOpt(accum.stepCached, cached);
      accum.stepTotal = sumOpt(accum.stepTotal, total);
      accum.stepCost = sumOpt(accum.stepCost, cost);
    }
  }

  for (const s of params.sessions) {
    const billingLane = inferLane('', s.authMode);
    const rowKey = `${billingLane}:${s.agentId}:${s.id}`;
    if (accums.has(rowKey)) continue;
    const agent = agentMap.get(s.agentId);
    accums.set(rowKey, {
      rowKey,
      agentId: s.agentId,
      agentName: agent?.displayName ?? s.agentId,
      providerOrAdapter: billingLane === 'gateway_api' ? agent?.providerId ?? s.adapter : s.adapter,
      billingLane,
      reportedModel: s.modelResolved,
      sessionId: s.id,
      runId: null,
      occurredAt: s.startedAt,
      usageSource: 'Not reported by adapter',
      confidence: 'unknown',
      hasCumulative: false,
      cumInput: null,
      cumOutput: null,
      cumCached: null,
      cumTotal: null,
      cumCost: null,
      stepInput: null,
      stepOutput: null,
      stepCached: null,
      stepTotal: null,
      stepCost: null,
    });
  }

  const cliNativeSummary = emptyBucket();
  const gatewayApiSummary = emptyBucket();
  const pickVal = (cum: number | null, step: number | null) =>
    cum === null ? step : step === null ? cum : Math.max(cum, step);

  const rows: AgentUsageLedgerRow[] = Array.from(accums.values())
    .map((a) => {
      const inputTokens = pickVal(a.cumInput, a.stepInput);
      const outputTokens = pickVal(a.cumOutput, a.stepOutput);
      const cachedInputTokens = pickVal(a.cumCached, a.stepCached);
      const explicitTotal = pickVal(a.cumTotal, a.stepTotal);
      const totalTokens =
        explicitTotal !== null
          ? explicitTotal
          : inputTokens !== null || outputTokens !== null
            ? (inputTokens ?? 0) + (outputTokens ?? 0)
            : null;
      const costUsd = pickVal(a.cumCost, a.stepCost);

      const targetBucket = a.billingLane === 'gateway_api' ? gatewayApiSummary : cliNativeSummary;
      targetBucket.eventCount += 1;
      if (inputTokens !== null || outputTokens !== null || totalTokens !== null || costUsd !== null) {
        targetBucket.status = 'reported';
        if (inputTokens !== null) targetBucket.inputTokens = (targetBucket.inputTokens ?? 0) + inputTokens;
        if (outputTokens !== null) targetBucket.outputTokens = (targetBucket.outputTokens ?? 0) + outputTokens;
        if (totalTokens !== null) targetBucket.totalTokens = (targetBucket.totalTokens ?? 0) + totalTokens;
        if (costUsd !== null) targetBucket.costUsd = (targetBucket.costUsd ?? 0) + costUsd;
      }

      return {
        rowKey: a.rowKey,
        agentId: a.agentId,
        agentName: a.agentName,
        providerOrAdapter: a.providerOrAdapter,
        billingLane: a.billingLane,
        reportedModel: a.reportedModel,
        sessionId: a.sessionId,
        runId: a.runId,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        totalTokens,
        costUsd,
        occurredAt: a.occurredAt,
        usageSource: a.usageSource,
        confidence: a.confidence,
      };
    })
    .sort((a, b) => (b.occurredAt ?? '').localeCompare(a.occurredAt ?? ''));

  return {
    cliNativeSummary,
    gatewayApiSummary,
    rows,
  };
}

/** Extract CLI-native vs Gateway API telemetry without turning unknown values into zero. */
export function extractTelemetrySummary(params: {
  budgetProfileJson?: string | null;
  events: Array<{ eventType: string; source: string; payloadJson: string }>;
  resourceSummary?: string | null;
}): InspectorTelemetrySummary {
  const cliNative = emptyBucket();
  const gatewayApi = emptyBucket();
  let breakerTripped = false;
  let breakerReason: string | null = null;

  for (const ev of params.events) {
    const payload = safeParseJsonRecord(ev.payloadJson) ?? {};
    const type = ev.eventType.toLowerCase();
    const source = ev.source.toLowerCase();

    if (type === 'breaker.tripped') {
      breakerTripped = true;
      const reason = payload.reason ?? payload.detail ?? payload.code;
      if (typeof reason === 'string' && reason.trim()) breakerReason = reason;
    }

    const isUsageEvent =
      type.startsWith('model.') ||
      type.includes('usage') ||
      type.includes('token') ||
      'usage' in payload ||
      'input_tokens' in payload ||
      'inputTokens' in payload ||
      'cost_usd' in payload ||
      'costUsd' in payload;

    if (!isUsageEvent) continue;

    const authMode = typeof payload.authMode === 'string' ? payload.authMode.toLowerCase() : '';
    const isGateway =
      source.includes('gateway') ||
      source.includes('provider') ||
      authMode === 'gateway_api' ||
      authMode === 'api_key';

    accumulateBucket(isGateway ? gatewayApi : cliNative, payload);
  }

  return {
    cliNative,
    gatewayApi,
    configuredBudget: safeParseJsonRecord(params.budgetProfileJson),
    breakerTripped,
    breakerReason,
    resourceSummary: params.resourceSummary ?? null,
  };
}

/** Render reported numeric telemetry or explicit Unknown when not emitted. */
export function formatTelemetryMetric(value: number | null, kind: 'tokens' | 'usd' = 'tokens'): string {
  if (value === null || !Number.isFinite(value)) return 'Unknown';
  if (kind === 'usd') return `$${value.toFixed(4)}`;
  return Math.round(value).toLocaleString('en-US');
}

/** Parse persisted verificationJson cleanly without fabricating checks. */
export function parseVerificationReport(raw?: string | null): VerificationReport | null {
  const parsed = safeParseJsonRecord(raw);
  if (!parsed) return null;
  if (typeof parsed.passed !== 'boolean' || typeof parsed.recommendedStatus !== 'string') {
    return null;
  }
  return {
    passed: parsed.passed,
    recommendedStatus: parsed.recommendedStatus,
    exitOk: Boolean(parsed.exitOk),
    testsExecuted: Boolean(parsed.testsExecuted),
    testsPassed: typeof parsed.testsPassed === 'boolean' ? parsed.testsPassed : null,
    changedFiles: Array.isArray(parsed.changedFiles)
      ? parsed.changedFiles.filter((x): x is string => typeof x === 'string')
      : [],
    verifiedArtifacts: Array.isArray(parsed.verifiedArtifacts)
      ? parsed.verifiedArtifacts.filter((x): x is string => typeof x === 'string')
      : [],
    testExitCode: typeof parsed.testExitCode === 'number' ? parsed.testExitCode : null,
    testOutputTail: typeof parsed.testOutputTail === 'string' ? parsed.testOutputTail : '',
    reasons: Array.isArray(parsed.reasons)
      ? parsed.reasons.filter((x): x is string => typeof x === 'string')
      : [],
  };
}

/** Filter output chunks rendered after a non-destructive terminal view clear. */
export function filterChunksAfterViewClear<T extends { seq: number }>(
  chunks: T[],
  clearedAfterSeq: number,
): T[] {
  if (clearedAfterSeq <= 0) return chunks;
  return chunks.filter((c) => c.seq > clearedAfterSeq);
}

/** Case-insensitive search across terminal buffer lines returning row/col/length coordinates. */
export function searchTerminalBufferLines(lines: string[], query: string): TerminalSearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: TerminalSearchMatch[] = [];
  for (let row = 0; row < lines.length; row++) {
    const hay = lines[row].toLowerCase();
    let from = 0;
    while (from < hay.length) {
      const idx = hay.indexOf(needle, from);
      if (idx === -1) break;
      matches.push({ row, col: idx, length: query.trim().length });
      from = idx + Math.max(1, needle.length);
    }
  }
  return matches;
}
