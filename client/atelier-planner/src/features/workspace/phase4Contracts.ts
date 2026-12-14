import type { VerificationReport } from '../../platform/orchestration';

export type HomeNavId =
  | 'agents'
  | 'tasks'
  | 'approvals'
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
  | 'agent';

export interface HomeNavEntry {
  id: HomeNavId;
  label: string;
  icon: string;
  availability: 'active' | 'limited' | 'unimplemented';
  badgeHint?: string;
}

export interface HomeNavGroup {
  id: 'workspace_agents' | 'capabilities' | 'workspace';
  title: string;
  items: HomeNavEntry[];
}

export const HOME_NAV_GROUPS: HomeNavGroup[] = [
  {
    id: 'workspace_agents',
    title: 'AGENT WORKSPACE',
    items: [
      { id: 'agents', label: 'Agents', icon: 'fa-robot', availability: 'active' },
      { id: 'tasks', label: 'Tasks & Verification', icon: 'fa-list-check', availability: 'active' },
      { id: 'approvals', label: 'Approvals', icon: 'fa-shield-halved', availability: 'active' },
      { id: 'terminals', label: 'Terminals & Sessions', icon: 'fa-terminal', availability: 'active' },
      { id: 'inspectors', label: 'Inspectors', icon: 'fa-magnifying-glass-chart', availability: 'active' },
    ],
  },
  {
    id: 'capabilities',
    title: 'CAPABILITIES',
    items: [
      { id: 'providers', label: 'Providers', icon: 'fa-key', availability: 'active' },
      { id: 'mcp', label: 'MCP Servers', icon: 'fa-plug', availability: 'limited' },
      { id: 'skills', label: 'Skills', icon: 'fa-wand-magic-sparkles', availability: 'active' },
      { id: 'tools', label: 'Tools', icon: 'fa-screwdriver-wrench', availability: 'active' },
      { id: 'integrations', label: 'Integrations', icon: 'fa-link', availability: 'limited' },
    ],
  },
  {
    id: 'workspace',
    title: 'WORKSPACE',
    items: [
      { id: 'task_box', label: 'Task Box', icon: 'fa-inbox', availability: 'active' },
      { id: 'automations', label: 'Automations', icon: 'fa-clock-rotate-left', availability: 'unimplemented', badgeHint: 'Ph.8' },
      { id: 'memory', label: 'Memory', icon: 'fa-database', availability: 'unimplemented', badgeHint: 'Ph.6' },
      { id: 'stepper', label: 'Stepper', icon: 'fa-shoe-prints', availability: 'limited' },
      { id: 'projects', label: 'Projects', icon: 'fa-folder-open', availability: 'active' },
      { id: 'agent', label: 'Agent', icon: 'fa-id-card', availability: 'active' },
    ],
  },
];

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

function accumulateBucket(bucket: UsageMeterBucket, payload: Record<string, unknown>): void {
  const usageNested =
    payload.usage && typeof payload.usage === 'object' && !Array.isArray(payload.usage)
      ? (payload.usage as Record<string, unknown>)
      : payload;

  const input = readFiniteNumber(usageNested, ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']);
  const output = readFiniteNumber(usageNested, ['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens']);
  const total = readFiniteNumber(usageNested, ['totalTokens', 'total_tokens']);
  const cost = readFiniteNumber(usageNested, ['costUsd', 'cost_usd', 'usd', 'estimatedCostUsd']);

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
