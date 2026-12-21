import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauriDesktop } from './desktopBridge';

export type TransportMode = 'stdio_structured' | 'conpty';
export type ConptyAdapterId =
  | 'shell'
  | 'opencode'
  | 'codex'
  | 'claude_code'
  | 'gemini_cli'
  | 'qwen_code'
  | 'aider'
  | 'agy';

export interface ProcessTreeEntry {
  pid: number;
  parentPid: number;
  exeName: string;
  rssBytes: number | null;
}

export interface SessionProcessTree {
  sessionId: string;
  adapterId: string;
  rootPid: number;
  state: ProcessLifecycleState;
  executionModeLabel: 'user_shell_unmanaged_cli' | 'managed_runtime' | string;
  detectedCli: string | null;
  totalRssBytes: number;
  processes: ProcessTreeEntry[];
}
export type IsolationClass = 'host_supervised' | 'cli_sandbox' | 'container_sandbox';
export type ProcessLifecycleState =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'exited'
  | 'terminated'
  | 'failed';

export interface RuntimeInstallation {
  adapterId: string;
  displayName: string;
  executableName?: string;
  executablePath: string | null;
  version: string | null;
  installationState: 'ready' | 'not_installed' | 'invalid_binary' | string;
  binarySource?: string;
  installHint: string | null;
  docsUrl?: string | null;
  overrideConfigured?: boolean;
  supportedProtocols: string[];
  supportedModes: string[];
  authState?: 'authenticated' | 'unauthenticated' | 'unknown' | 'not_installed' | 'unsupported' | string;
  authDetail?: string | null;
  catalogState?: 'loaded' | 'not_loaded' | 'unsupported' | 'error' | string;
  supportsAutoMode?: boolean;
}

export interface CliDiscoveredModel {
  id: string;
  displayName: string;
  provider: string;
  adapterId: string;
  discoverySource: string;
  projectScope: string | null;
  entitlementStatus: 'auto_default' | 'catalog_listed' | 'verified' | 'unknown' | string;
  isDefault: boolean;
  supportsReasoningEfforts: string[];
  description: string | null;
  limitationNote: string | null;
}

export interface CliModelCatalogResponse {
  adapterId: string;
  displayName: string;
  installationState: string;
  version: string | null;
  authState: string;
  authDetail: string | null;
  catalogState: string;
  discoverySource: string;
  projectScope: string | null;
  supportsAutoMode: boolean;
  cached: boolean;
  refreshedAt: string;
  error: string | null;
  limitationNote: string | null;
  models: CliDiscoveredModel[];
}

export interface CanonicalWorkspaceResponse {
  workspaceRoot: string;
  resolvedTarget: string | null;
}

export interface OutputChunk {
  seq: number;
  stream: 'stdout' | 'stderr' | 'pty' | string;
  data: string;
  isBase64: boolean;
  occurredAt: string;
}

export interface ProcessEventsPage {
  sessionId: string;
  state: ProcessLifecycleState;
  exitCode: number | null;
  droppedBytes: number;
  nextSeq: number;
  chunks: OutputChunk[];
}

export interface SupervisedSessionInfo {
  sessionId: string;
  adapterId: string;
  pid: number;
  executablePath: string;
  workspaceRoot: string;
  transportMode: TransportMode;
  isolationClass: IsolationClass;
  state: ProcessLifecycleState;
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
}

export interface AgentSessionRecord {
  id: string;
  agentId: string;
  adapter: string;
  transportMode: string;
  upstreamSessionId: string | null;
  processId: number | null;
  workingDirectory: string;
  modelResolved: string | null;
  authMode: string;
  isolationMode: string;
  status: string;
  exitCode: number | null;
  lastEventCursor: number;
  transcriptPath: string | null;
  capabilitiesJson: string;
  startedAt: string;
  endedAt: string | null;
  displayLabel?: string | null;
  archivedAt?: string | null;
}

export interface SessionRemovalResult {
  sessionId: string;
  mode: 'deleted' | 'archived_audit_preserved' | 'archived' | string;
  reason: string;
  transcriptRemoved: boolean;
}

export interface ExecutionEventRecord {
  seq: number;
  eventId: string;
  schemaVersion: number;
  correlationId: string;
  agentId: string;
  runId: string | null;
  sessionId: string | null;
  taskId: string | null;
  eventType: string;
  source: string;
  occurredAt: string;
  payloadJson: string;
  redacted: boolean;
}

export interface StartedTerminalSessionResponse {
  sessionInfo: SupervisedSessionInfo;
  sessionRecord: AgentSessionRecord;
}

export interface PersistedSessionHistoryResponse {
  session: AgentSessionRecord;
  events: ExecutionEventRecord[];
  transcriptText: string;
  transcriptTruncated: boolean;
  liveActive: boolean;
}

export interface AcpCapabilitiesEntry {
  adapter_id: string;
  installed: boolean;
  executable_path: string | null;
  version: string | null;
  auth_status: string;
  install_url: string | null;
  diagnostic: string | null;
  capabilities: {
    adapter_id: string;
    supports_acp: boolean;
    supports_pty: boolean;
    supports_json_stream: boolean;
    supports_cancel_turn: boolean;
    supports_pause_tools: boolean;
    supports_stop_after_step: boolean;
    supports_session_resume: boolean;
    supports_model_selection: boolean;
    supports_effort_selection: boolean;
    supports_usage_telemetry: boolean;
    supports_cli_sandbox: boolean;
    notes: string | null;
  };
}

export interface AcpNormalizedEvent {
  cursor?: number;
  schemaVersion: number;
  eventId: string;
  type: string;
  occurredAt: string;
  agentId: string;
  runId?: string;
  sessionId?: string;
  processId?: number;
  correlationId: string;
  source: string;
  payload: Record<string, unknown>;
}

export interface AcpEventsPollResponse {
  sessionId: string;
  liveActive: boolean;
  status: string;
  nextCursor: number;
  events: AcpNormalizedEvent[];
}

export function normalizeHarnessToAdapterId(harness?: string | null): ConptyAdapterId {
  const key = (harness ?? '').trim().toLowerCase();
  if (key === 'codex' || key === 'openai_codex' || key === 'codex_cli') return 'codex';
  if (key === 'claude' || key === 'claude_code') return 'claude_code';
  if (key === 'gemini' || key === 'gemini_cli') return 'gemini_cli';
  if (key === 'qwen' || key === 'qwen_code') return 'qwen_code';
  if (key === 'aider') return 'aider';
  if (key === 'agy' || key === 'antigravity' || key === 'antigravity_cli') return 'agy';
  if (key === 'shell') return 'shell';
  return 'opencode';
}

export function formatIsolationBadge(isolation: string | null | undefined): string {
  if (isolation === 'cli_sandbox') return 'CLI Sandbox';
  if (isolation === 'container_sandbox') return 'Container Sandbox';
  return 'Host Supervised (unsandboxed FS/net)';
}

function requireDesktopRuntime(action: string): void {
  if (!isTauriDesktop()) {
    throw new Error(`${action} requires the native AtelierOS Windows desktop application.`);
  }
}

export async function probeCliRuntimes(refresh = false): Promise<RuntimeInstallation[]> {
  if (!isTauriDesktop()) {
    return [];
  }
  return invoke<RuntimeInstallation[]>('supervisor_probe_clis', { refresh });
}

export async function probeCliModels(
  adapterId: string,
  workspaceRoot?: string | null,
  refresh = false,
): Promise<CliModelCatalogResponse | null> {
  if (!isTauriDesktop()) {
    return null;
  }
  return invoke<CliModelCatalogResponse>('supervisor_probe_cli_models', {
    adapterId,
    workspaceRoot: workspaceRoot?.trim() || null,
    refresh,
  });
}

export async function setCliExecutableOverride(
  adapterId: string,
  executablePath: string | null,
): Promise<RuntimeInstallation> {
  requireDesktopRuntime('Configuring a CLI executable path');
  return invoke<RuntimeInstallation>('supervisor_set_cli_override', {
    adapterId,
    executablePath,
  });
}

export async function canonicalizeRuntimeWorkspace(
  workspaceRoot: string,
  targetPath?: string | null,
): Promise<CanonicalWorkspaceResponse> {
  requireDesktopRuntime('Canonicalizing a workspace path');
  return invoke<CanonicalWorkspaceResponse>('supervisor_canonicalize_workspace', {
    workspaceRoot,
    targetPath: targetPath ?? null,
  });
}

export type ShellProfileId = 'auto' | 'powershell' | 'pwsh' | 'cmd';

export async function startConptyTerminalSession(input: {
  sessionId?: string;
  agentId: string;
  agentName?: string;
  adapterId: string;
  shellProfile?: ShellProfileId;
  workspaceRoot: string;
  args?: string[];
  isolationClass?: IsolationClass;
  cols?: number;
  rows?: number;
}): Promise<StartedTerminalSessionResponse> {
  requireDesktopRuntime('Launching a Windows ConPTY terminal');
  return invoke<StartedTerminalSessionResponse>('runtime_start_terminal_session', {
    input: {
      sessionId: input.sessionId ?? null,
      agentId: input.agentId,
      agentName: input.agentName ?? null,
      adapterId: input.adapterId,
      shellProfile: input.shellProfile ?? null,
      workspaceRoot: input.workspaceRoot,
      args: input.args ?? [],
      isolationClass: input.isolationClass ?? 'host_supervised',
      cols: input.cols ?? 110,
      rows: input.rows ?? 28,
    },
  });
}

export async function pollConptyTerminalOutput(
  sessionId: string,
  afterSeq: number,
  waitMs = 120,
): Promise<ProcessEventsPage> {
  requireDesktopRuntime('Polling ConPTY output');
  return invoke<ProcessEventsPage>('runtime_poll_terminal_output', {
    sessionId,
    afterSeq,
    waitMs,
  });
}

/**
 * Streams ordered ConPTY output frames from Rust over a Tauri v2 IPC Channel
 * so interactive keystroke echo bypasses JS polling delays completely.
 */
export async function streamConptyTerminalOutput(
  sessionId: string,
  afterSeq: number,
  onPage: (page: ProcessEventsPage) => void,
): Promise<void> {
  requireDesktopRuntime('Streaming ConPTY output');
  const channel = new Channel<ProcessEventsPage>();
  channel.onmessage = onPage;
  await invoke('runtime_stream_terminal_output', {
    sessionId,
    afterSeq,
    onEvent: channel,
  });
}

export async function stopConptyTerminalStream(sessionId: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke('runtime_stop_terminal_stream', { sessionId }).catch(() => {});
}

export async function writeConptyTerminalInput(
  sessionId: string,
  data: string,
  sensitive = false,
): Promise<void> {
  requireDesktopRuntime('Writing ConPTY input');
  await invoke('runtime_write_terminal_input', {
    sessionId,
    data,
    sensitive,
  });
}

export async function resizeConptyTerminal(
  sessionId: string,
  cols: number,
  rows: number,
): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke('runtime_resize_terminal', { sessionId, cols, rows });
}

export async function interruptConptyTerminal(sessionId: string): Promise<void> {
  requireDesktopRuntime('Interrupting ConPTY session');
  await invoke('runtime_interrupt_terminal', { sessionId });
}

export async function terminateConptyTerminal(
  sessionId: string,
  graceMs = 500,
): Promise<SupervisedSessionInfo> {
  requireDesktopRuntime('Terminating ConPTY session');
  return invoke<SupervisedSessionInfo>('runtime_terminate_terminal', {
    sessionId,
    graceMs,
  });
}

export async function listPersistedRuntimeSessions(
  agentId?: string | null,
  limit = 40,
  includeArchived = false,
): Promise<AgentSessionRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<AgentSessionRecord[]>('db_list_runtime_sessions', {
    agentId: agentId ?? null,
    limit,
    includeArchived,
  });
}

export async function renameRuntimeSession(
  sessionId: string,
  displayLabel: string,
): Promise<AgentSessionRecord> {
  requireDesktopRuntime('Renaming terminal session');
  return invoke<AgentSessionRecord>('db_rename_runtime_session', {
    sessionId,
    displayLabel,
  });
}

export async function archiveRuntimeSession(
  sessionId: string,
  archived: boolean,
): Promise<AgentSessionRecord> {
  requireDesktopRuntime('Archiving terminal session');
  return invoke<AgentSessionRecord>('db_archive_runtime_session', {
    sessionId,
    archived,
  });
}

export async function clearFinishedRuntimeSessions(
  agentId?: string | null,
): Promise<number> {
  requireDesktopRuntime('Clearing finished sessions');
  return invoke<number>('db_clear_finished_runtime_sessions', {
    agentId: agentId ?? null,
  });
}

export async function deleteLocalRuntimeSession(
  sessionId: string,
): Promise<SessionRemovalResult> {
  requireDesktopRuntime('Deleting local session record');
  return invoke<SessionRemovalResult>('db_delete_runtime_session', {
    sessionId,
  });
}

export async function getPersistedSessionHistory(
  sessionId: string,
): Promise<PersistedSessionHistoryResponse> {
  requireDesktopRuntime('Loading persisted session history');
  return invoke<PersistedSessionHistoryResponse>('db_get_session_history', {
    sessionId,
  });
}

export async function fetchRuntimeCapabilities(options?: {
  ensureSidecar?: boolean;
}): Promise<Record<string, AcpCapabilitiesEntry>> {
  requireDesktopRuntime('Fetching runtime adapter capabilities');
  if (!options?.ensureSidecar) {
    const status = await invoke<{ state?: string }>('sidecar_status').catch(() => null);
    if (status?.state !== 'ready') {
      return {};
    }
  }
  const res = await invoke<{ capabilities: Record<string, AcpCapabilitiesEntry> }>(
    'runtime_acp_capabilities',
  );
  return res.capabilities ?? {};
}

export async function startAcpRuntimeSession(request: {
  agent_id: string;
  agent_name?: string;
  adapter_id: string;
  workspace_root: string;
  protocol_mode?: 'acp' | 'ndjson';
  model?: string;
  sandbox_mode?: 'host_supervised' | 'cli_sandbox';
  pure_mode?: boolean;
}): Promise<Record<string, unknown>> {
  requireDesktopRuntime('Starting ACP runtime session');
  return invoke<Record<string, unknown>>('runtime_acp_start_session', { request });
}

export async function sendAcpRuntimePrompt(
  sessionId: string,
  prompt: string,
  wait = false,
): Promise<Record<string, unknown>> {
  requireDesktopRuntime('Sending ACP prompt');
  return invoke<Record<string, unknown>>('runtime_acp_send_prompt', {
    sessionId,
    prompt,
    wait,
  });
}

export async function pollAcpRuntimeEvents(
  sessionId: string,
  afterCursor = 0,
): Promise<AcpEventsPollResponse> {
  requireDesktopRuntime('Polling ACP events');
  return invoke<AcpEventsPollResponse>('runtime_acp_poll_events', {
    sessionId,
    afterCursor,
  });
}

export async function interruptAcpRuntimeSession(sessionId: string): Promise<void> {
  requireDesktopRuntime('Interrupting ACP session');
  await invoke('runtime_acp_interrupt', { sessionId });
}

export async function stopAcpRuntimeSession(sessionId: string): Promise<void> {
  requireDesktopRuntime('Stopping ACP session');
  await invoke('runtime_acp_stop', { sessionId });
}

export async function listSessionProcessTrees(): Promise<SessionProcessTree[]> {
  if (!isTauriDesktop()) return [];
  return invoke<SessionProcessTree[]>('runtime_list_session_process_trees');
}

export function formatRssBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}
