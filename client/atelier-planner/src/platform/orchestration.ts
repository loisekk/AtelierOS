import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktop } from './desktopBridge';
import type { VaultSecretStatus } from './providerGateway';
export type { VaultSecretStatus };
import type { ExecutionEventRecord, SupervisedSessionInfo } from './runtimeSupervisor';

export type AgentLifecycleState =
  | 'draft'
  | 'ready'
  | 'starting'
  | 'idle'
  | 'working'
  | 'waiting_approval'
  | 'waiting_input'
  | 'blocked'
  | 'stopping'
  | 'stopped'
  | 'completed'
  | 'failed'
  | 'archived';

export type TaskStatus =
  | 'todo'
  | 'queued'
  | 'resolving_project'
  | 'starting'
  | 'running'
  | 'doing'
  | 'verifying'
  | 'blocked'
  | 'review'
  | 'awaiting_approval'
  | 'done'
  | 'failed'
  | 'cancelled';

export type InboxItemStatus =
  | 'unread'
  | 'read'
  | 'acknowledged'
  | 'action_required'
  | 'resolved'
  | 'archived';

export interface InboxItemRecord {
  id: string;
  itemType: string;
  sourceKind: string;
  sourceId: string;
  dedupKey: string;
  agentId?: string | null;
  taskId?: string | null;
  runId?: string | null;
  sessionId?: string | null;
  approvalId?: string | null;
  severity: 'critical' | 'high' | 'normal' | 'info' | string;
  status: InboxItemStatus | string;
  title: string;
  summary: string;
  payloadRef: string;
  createdAt: string;
  readAt?: string | null;
  acknowledgedAt?: string | null;
  resolvedAt?: string | null;
  archivedAt?: string | null;
}

export type PermissionProfileKind =
  | 'read_only'
  | 'workspace_approve_writes'
  | 'supervised_auto_edits';

export interface RuntimeAgentRecord {
  id: string;
  displayName: string;
  role: string;
  goal: string;
  department?: string | null;
  runtimeAdapter: string;
  providerId?: string | null;
  modelPreference?: string | null;
  effortPreference?: string | null;
  workspaceRoot: string;
  isolationMode: string;
  state: AgentLifecycleState;
  deskItemId?: string | null;
  policyProfileJson?: string | null;
  budgetProfileJson?: string | null;
  lastTransitionReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  acceptanceCriteria?: string | null;
  ownerAgentId?: string | null;
  parentTaskId?: string | null;
  priority: number;
  status: TaskStatus;
  executionMode: 'direct' | 'langgraph' | string;
  dependenciesJson?: string | null;
  evidenceJson?: string | null;
  resultSummary?: string | null;
  artifactsJson?: string | null;
  verificationJson?: string | null;
  projectWorkspace?: string | null;
  modelOverride?: string | null;
  checkpointThreadId?: string | null;
  latestRunId?: string | null;
  createdSource?: string | null;
  errorSummary?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export type TaskVerificationState =
  | 'passed'
  | 'failed'
  | 'running'
  | 'requested'
  | 'unavailable'
  | 'not_verified';

export interface ApprovalRequestRecord {
  id: string;
  agentId: string;
  taskId?: string | null;
  runId: string;
  sessionId: string;
  workspaceRoot: string;
  actionType: string;
  requestSummary: string;
  targetPathsJson?: string | null;
  commandDigest?: string | null;
  actionDigest: string;
  riskClass: 'low' | 'medium' | 'high' | 'critical' | string;
  decision: 'pending' | 'approved' | 'denied' | 'expired' | string;
  decidedBy?: string | null;
  consumedAt?: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string | null;
}

export interface OrchestratorActiveRun {
  taskId: string;
  agentId?: string | null;
  runId: string;
  executionMode: string;
  authContext: string;
  sessionId?: string | null;
  status: string;
  startedAt: string;
}

export interface OrchestratorStatus {
  maxConcurrentCliAgents: number;
  defaultRecommendedConcurrency: number;
  maxQueueSize: number;
  queuedCount: number;
  activeCount: number;
  activeRuns: OrchestratorActiveRun[];
  checkpointDbPath?: string | null;
}

export interface VerificationReport {
  passed: boolean;
  recommendedStatus: string;
  exitOk: boolean;
  testsExecuted: boolean;
  testsPassed: boolean | null;
  testStatus?: 'passed' | 'failed' | 'not_run' | 'unknown' | 'unsupported';
  changedFiles: string[];
  verifiedArtifacts: string[];
  testExitCode: number | null;
  testOutputTail: string;
  gitBranch?: string | null;
  gitStatusSummary?: string[];
  gitDiffStat?: string | null;
  agentOutputExcerpt?: string | null;
  executionStage?: string | null;
  projectWorkspace?: string | null;
  runtimeAdapter?: string | null;
  modelResolved?: string | null;
  sessionId?: string | null;
  runId?: string | null;
  stopReason?: string | null;
  exitCode?: number | null;
  reasons: string[];
}

export function makeClientId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function buildPolicyProfileJson(profile: PermissionProfileKind): string {
  return JSON.stringify({ profile });
}

export function parsePolicyProfileName(raw?: string | null): PermissionProfileKind {
  if (!raw) return 'workspace_approve_writes';
  if (raw === 'read_only' || raw === 'workspace_approve_writes' || raw === 'supervised_auto_edits') {
    return raw;
  }
  try {
    const parsed = JSON.parse(raw) as { profile?: string };
    if (
      parsed.profile === 'read_only' ||
      parsed.profile === 'workspace_approve_writes' ||
      parsed.profile === 'supervised_auto_edits'
    ) {
      return parsed.profile;
    }
  } catch {
    // Fallback conservatively
  }
  return 'workspace_approve_writes';
}

export function extractTargetPaths(targetPathsJson?: string | null): string[] {
  if (!targetPathsJson) return [];
  try {
    const parsed = JSON.parse(targetPathsJson);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function listRuntimeAgents(): Promise<RuntimeAgentRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<RuntimeAgentRecord[]>('db_list_runtime_agents');
}

export async function upsertRuntimeAgent(agent: RuntimeAgentRecord): Promise<RuntimeAgentRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Persistent runtime agents require the AtelierOS Windows desktop app.');
  }
  return invoke<RuntimeAgentRecord>('db_upsert_runtime_agent', { agent });
}

export async function transitionRuntimeAgent(
  agentId: string,
  nextState: AgentLifecycleState,
  reason?: string,
): Promise<RuntimeAgentRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Agent lifecycle transitions require the AtelierOS Windows desktop app.');
  }
  return invoke<RuntimeAgentRecord>('db_transition_runtime_agent', {
    input: {
      agentId,
      nextState,
      reason: reason ?? null,
    },
  });
}

export function parseTaskDependencyIds(dependenciesJson?: string | null): string[] {
  if (!dependenciesJson) return [];
  try {
    const parsed = JSON.parse(dependenciesJson);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function getTaskDependencyBlockers(
  task: TaskRecord,
  allTasks: TaskRecord[],
): Array<{ id: string; title: string; status: string }> {
  const deps = parseTaskDependencyIds(task.dependenciesJson);
  if (deps.length === 0) return [];
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const blockers: Array<{ id: string; title: string; status: string }> = [];
  for (const depId of deps) {
    const target = byId.get(depId);
    if (!target) {
      blockers.push({ id: depId, title: depId, status: 'missing' });
    } else if (target.status !== 'done') {
      blockers.push({ id: depId, title: target.title || depId, status: target.status });
    }
  }
  return blockers;
}

export function parseTaskVerificationState(
  task: TaskRecord,
  verifyingTaskId?: string | null,
): { state: TaskVerificationState; report: Partial<VerificationReport> | null; summary: string } {
  if (verifyingTaskId && verifyingTaskId === task.id) {
    return { state: 'running', report: null, summary: 'Verification checks running…' };
  }
  if (!task.verificationJson || task.verificationJson === '{}') {
    return {
      state: task.status === 'review' ? 'requested' : 'not_verified',
      report: null,
      summary: task.status === 'review' ? 'Verification review requested' : 'Not yet verified',
    };
  }
  try {
    const parsed = JSON.parse(task.verificationJson) as Partial<VerificationReport> & {
      executed?: boolean;
      details?: string;
    };
    if (parsed.passed === true) {
      return {
        state: 'passed',
        report: parsed,
        summary: parsed.reasons?.join('; ') || 'Verification checks passed',
      };
    }
    if (parsed.passed === false) {
      return {
        state: 'failed',
        report: parsed,
        summary: parsed.reasons?.join('; ') || 'Verification checks failed',
      };
    }
    if (parsed.executed === false) {
      return {
        state: 'unavailable',
        report: parsed,
        summary: parsed.details || 'Verification unavailable for this run',
      };
    }
    return {
      state: 'not_verified',
      report: parsed,
      summary: parsed.reasons?.join('; ') || 'Not yet verified',
    };
  } catch {
    return { state: 'not_verified', report: null, summary: 'Not yet verified' };
  }
}

export async function listTasks(
  ownerAgentId?: string | null,
  statusFilter?: string | null,
  limit = 100,
): Promise<TaskRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<TaskRecord[]>('db_list_tasks', {
    ownerAgentId: ownerAgentId ?? null,
    statusFilter: statusFilter ?? null,
    limit,
  });
}

export async function searchTasks(
  query?: string | null,
  ownerAgentId?: string | null,
  statusFilter?: string | null,
  limit = 100,
): Promise<TaskRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<TaskRecord[]>('db_search_tasks', {
    query: query ?? null,
    ownerAgentId: ownerAgentId ?? null,
    statusFilter: statusFilter ?? null,
    limit,
  });
}

export async function upsertTask(task: TaskRecord): Promise<TaskRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Persistent tasks require the AtelierOS Windows desktop app.');
  }
  return invoke<TaskRecord>('db_upsert_task', { task });
}

export async function transitionTask(
  taskId: string,
  nextStatus: TaskStatus,
  options?: {
    resultSummary?: string | null;
    artifactsJson?: string | null;
    verificationJson?: string | null;
    checkpointThreadId?: string | null;
    latestRunId?: string | null;
    errorSummary?: string | null;
    reviewedAt?: string | null;
  },
): Promise<TaskRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Task transitions require the AtelierOS Windows desktop app.');
  }
  return invoke<TaskRecord>('db_transition_task', {
    input: {
      taskId,
      nextStatus,
      resultSummary: options?.resultSummary ?? null,
      artifactsJson: options?.artifactsJson ?? null,
      verificationJson: options?.verificationJson ?? null,
      checkpointThreadId: options?.checkpointThreadId ?? null,
      latestRunId: options?.latestRunId ?? null,
      errorSummary: options?.errorSummary ?? null,
      reviewedAt: options?.reviewedAt ?? null,
    },
  });
}

export async function listApprovals(
  decisionFilter?: string | null,
  agentId?: string | null,
  limit = 100,
): Promise<ApprovalRequestRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<ApprovalRequestRecord[]>('db_list_approvals', {
    decisionFilter: decisionFilter ?? null,
    agentId: agentId ?? null,
    limit,
  });
}

export async function decideApproval(
  approvalId: string,
  decision: 'approved' | 'denied',
  options?: {
    decidedBy?: string;
    expectedActionDigest?: string;
  },
): Promise<ApprovalRequestRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Approval decisions require the AtelierOS Windows desktop app.');
  }
  try {
    const resp = await invoke<{ approval: ApprovalRequestRecord }>('orchestrator_decide_approval', {
      approvalId,
      decision,
      decidedBy: options?.decidedBy ?? 'desktop_operator',
      expectedActionDigest: options?.expectedActionDigest ?? null,
    });
    if (resp?.approval) return resp.approval;
  } catch {
    // Fall back to direct SQLite decision when orchestrator sidecar is offline/idle
  }
  return invoke<ApprovalRequestRecord>('db_decide_approval', {
    input: {
      approvalId,
      decision,
      decidedBy: options?.decidedBy ?? 'desktop_operator',
    },
  });
}

export async function getOrchestratorStatus(): Promise<OrchestratorStatus | null> {
  if (!isTauriDesktop()) return null;
  return invoke<OrchestratorStatus>('orchestrator_get_status');
}

export async function setOrchestratorConfig(
  maxConcurrentCliAgents: number,
): Promise<OrchestratorStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Orchestrator configuration requires the AtelierOS Windows desktop app.');
  }
  return invoke<OrchestratorStatus>('orchestrator_set_config', {
    maxConcurrentCliAgents,
  });
}

export async function dispatchOrchestratorTask(
  taskId: string,
  options?: { wait?: boolean; timeoutS?: number },
): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) {
    throw new Error('Task dispatch requires the AtelierOS Windows desktop app.');
  }
  return invoke<Record<string, unknown>>('orchestrator_dispatch_task', {
    taskId,
    wait: options?.wait ?? false,
    timeoutS: options?.timeoutS ?? 300,
  });
}

export async function cancelOrchestratorTask(
  taskId: string,
): Promise<{ ok: boolean; taskId: string }> {
  if (!isTauriDesktop()) {
    throw new Error('Task cancellation requires the AtelierOS Windows desktop app.');
  }
  return invoke<{ ok: boolean; taskId: string }>('orchestrator_cancel_task', {
    taskId,
  });
}

export interface ProcessRunRecord {
  id: string;
  agentId: string;
  sessionId?: string | null;
  taskId?: string | null;
  parentRunId?: string | null;
  adapterId: string;
  executablePath: string;
  executableVersion?: string | null;
  isolationMode: string;
  transportMode: string;
  processId?: number | null;
  lifecycleState: string;
  exitCode?: number | null;
  errorCode?: string | null;
  resourceSummary?: string | null;
  startedAt: string;
  endedAt?: string | null;
}

export type ProcessViewBucket =
  | 'running'
  | 'starting'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface WorkspaceSkillEntry {
  id: string;
  name: string;
  description: string;
  sourcePath: string;
  status: string;
}

export interface WorkspaceMcpServerEntry {
  name: string;
  transport: string;
  targetPreview: string;
  envKeys: string[];
  disabled: boolean;
  connectionState: string;
}

export interface WorkspaceCapabilitiesScan {
  workspaceRoot: string;
  skills: WorkspaceSkillEntry[];
  mcpServers: WorkspaceMcpServerEntry[];
  mcpConfigPresent: boolean;
  mcpError?: string | null;
}

export async function listExecutionEvents(options?: {
  agentId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
  afterSeq?: number;
  limit?: number;
}): Promise<ExecutionEventRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<ExecutionEventRecord[]>('db_list_execution_events', {
    agentId: options?.agentId ?? null,
    taskId: options?.taskId ?? null,
    sessionId: options?.sessionId ?? null,
    afterSeq: options?.afterSeq ?? 0,
    limit: options?.limit ?? 200,
  });
}

export async function listProcessRuns(options?: {
  agentId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
  lifecycleState?: string | null;
  limit?: number;
}): Promise<ProcessRunRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<ProcessRunRecord[]>('db_list_process_runs', {
    agentId: options?.agentId ?? null,
    taskId: options?.taskId ?? null,
    sessionId: options?.sessionId ?? null,
    lifecycleState: options?.lifecycleState ?? null,
    limit: options?.limit ?? 100,
  });
}

export async function interruptSupervisedProcess(options: {
  sessionId?: string | null;
  runId?: string | null;
}): Promise<{ ok: boolean; sessionId: string; runId?: string | null }> {
  if (!isTauriDesktop()) {
    throw new Error('Interrupting supervised processes requires the AtelierOS Windows desktop runtime.');
  }
  return invoke<{ ok: boolean; sessionId: string; runId?: string | null }>(
    'runtime_interrupt_process',
    {
      sessionId: options.sessionId ?? null,
      runId: options.runId ?? null,
    },
  );
}

export async function terminateSupervisedProcess(options: {
  sessionId?: string | null;
  runId?: string | null;
  graceMs?: number;
}): Promise<SupervisedSessionInfo> {
  if (!isTauriDesktop()) {
    throw new Error('Terminating supervised processes requires the AtelierOS Windows desktop runtime.');
  }
  return invoke<SupervisedSessionInfo>('runtime_terminate_process', {
    sessionId: options.sessionId ?? null,
    runId: options.runId ?? null,
    graceMs: options.graceMs ?? 500,
  });
}

export function classifyProcessLifecycle(
  run: Pick<ProcessRunRecord, 'lifecycleState' | 'exitCode' | 'errorCode'>,
  liveHandle?: Pick<SupervisedSessionInfo, 'state' | 'exitCode'> | null,
  agentState?: string | null,
): { bucket: ProcessViewBucket; label: string; isLive: boolean } {
  const liveState = liveHandle?.state;
  if (liveState === 'starting' || run.lifecycleState === 'spawning') {
    return { bucket: 'starting', label: 'Starting', isLive: true };
  }
  if (liveState === 'running') {
    if (agentState === 'waiting_approval' || agentState === 'waiting_input') {
      return { bucket: 'waiting', label: 'Waiting for Approval / Input', isLive: true };
    }
    return { bucket: 'running', label: 'Running', isLive: true };
  }
  const ls = run.lifecycleState.toLowerCase();
  if (ls === 'interrupting' || ls === 'interrupted') {
    return {
      bucket: 'interrupted',
      label: ls === 'interrupting' ? 'Interrupting' : run.errorCode === 'reconciled_after_restart' ? 'Interrupted (reconciled)' : 'Interrupted',
      isLive: liveState === 'stopping',
    };
  }
  if (run.errorCode === 'reconciled_after_restart') {
    return { bucket: 'interrupted', label: 'Interrupted (reconciled)', isLive: false };
  }
  if (ls === 'killed' || ls === 'cancelled' || liveState === 'terminated') {
    return { bucket: 'cancelled', label: 'Cancelled / Terminated', isLive: false };
  }
  if (ls === 'running') {
    if (agentState === 'waiting_approval' || agentState === 'waiting_input') {
      return { bucket: 'waiting', label: 'Waiting for Approval / Input', isLive: false };
    }
    return { bucket: 'interrupted', label: 'Interrupted (no live process)', isLive: false };
  }
  const code = liveHandle?.exitCode ?? run.exitCode;
  if (ls === 'failed' || liveState === 'failed' || (typeof code === 'number' && code !== 0) || Boolean(run.errorCode)) {
    return { bucket: 'failed', label: 'Failed', isLive: false };
  }
  return { bucket: 'completed', label: 'Completed', isLive: false };
}

export async function listLiveSupervisedSessions(): Promise<SupervisedSessionInfo[]> {
  if (!isTauriDesktop()) return [];
  return invoke<SupervisedSessionInfo[]>('runtime_list_live_sessions');
}

export async function scanWorkspaceCapabilities(
  workspaceRoot: string,
): Promise<WorkspaceCapabilitiesScan | null> {
  if (!isTauriDesktop()) return null;
  return invoke<WorkspaceCapabilitiesScan>('capabilities_scan_workspace', {
    workspaceRoot,
  });
}

export async function verifyOrchestratorTask(
  taskId: string,
  options?: {
    testCommand?: string[];
    authorizeTestRun?: boolean;
    requireTests?: boolean;
    artifacts?: string[];
    processExitCode?: number | null;
    stopReason?: string | null;
  },
): Promise<{ task: TaskRecord; verification: VerificationReport }> {
  if (!isTauriDesktop()) {
    throw new Error('Task verification requires the AtelierOS Windows desktop app.');
  }
  return invoke<{ task: TaskRecord; verification: VerificationReport }>(
    'orchestrator_verify_task',
    {
      taskId,
      options: options ?? {},
    },
  );
}

export async function searchInboxItems(options?: {
  query?: string | null;
  itemType?: string | null;
  statusFilter?: string | null;
  agentId?: string | null;
  taskId?: string | null;
  limit?: number;
}): Promise<InboxItemRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<InboxItemRecord[]>('db_search_inbox_items', {
    query: options?.query ?? null,
    itemType: options?.itemType ?? null,
    statusFilter: options?.statusFilter ?? null,
    agentId: options?.agentId ?? null,
    taskId: options?.taskId ?? null,
    limit: options?.limit ?? 100,
  });
}

export async function transitionInboxItem(
  inboxId: string,
  nextStatus: InboxItemStatus,
): Promise<InboxItemRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Inbox item actions require the AtelierOS Windows desktop app.');
  }
  return invoke<InboxItemRecord>('db_transition_inbox_item', {
    input: {
      inboxId,
      nextStatus,
      nowIso: new Date().toISOString(),
    },
  });
}

export async function markAllInboxRead(): Promise<number> {
  if (!isTauriDesktop()) return 0;
  return invoke<number>('db_mark_all_inbox_read', {
    nowIso: new Date().toISOString(),
  });
}

export async function getInboxUnreadCount(): Promise<number> {
  if (!isTauriDesktop()) return 0;
  return invoke<number>('db_inbox_unread_count');
}

export function sortInboxItems(
  items: InboxItemRecord[],
  mode: 'chronological' | 'priority',
): InboxItemRecord[] {
  const rank: Record<string, number> = {
    critical: 0,
    high: 1,
    normal: 2,
    info: 3,
  };
  return [...items].sort((a, b) => {
    if (mode === 'priority') {
      const ra = rank[a.severity] ?? 4;
      const rb = rank[b.severity] ?? 4;
      if (ra !== rb) return ra - rb;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export type InboxAudienceChannel =
  | 'all'
  | 'ask_me'
  | 'your_team'
  | 'everyone'
  | 'outside'
  | 'alerts';

export function classifyInboxChannel(item: InboxItemRecord): Exclude<InboxAudienceChannel, 'all'> {
  if (
    item.approvalId ||
    item.itemType === 'approval_required' ||
    item.itemType === 'clarification_request' ||
    item.itemType === 'verification_required'
  ) {
    return 'ask_me';
  }
  if (item.itemType === 'agent_message' || item.itemType === 'agent_handoff') {
    return 'your_team';
  }
  if (
    item.sourceKind.toLowerCase().includes('webhook') ||
    item.sourceKind.toLowerCase().includes('integration') ||
    item.itemType.toLowerCase().includes('external')
  ) {
    return 'outside';
  }
  if (
    item.itemType === 'execution_blocked' ||
    item.itemType === 'process_failure' ||
    item.itemType === 'agent_escalation' ||
    item.severity === 'critical' ||
    item.severity === 'high'
  ) {
    return 'alerts';
  }
  return 'everyone';
}

// ---------- Phase 6: Memory, Episodic Recall, Skills, MCP & Capability Contracts ----------

export type MemoryScopeType = 'user_global' | 'project' | 'agent_private' | 'shared';

export interface MemoryRecord {
  id: string;
  scopeType: MemoryScopeType;
  scopeId: string;
  ownerAgentId?: string | null;
  category: string;
  title: string;
  content: string;
  normalizedHash: string;
  sourceType: string;
  sourceId: string;
  createdBy: string;
  reviewStatus: 'active' | 'archived' | 'superseded' | 'deleted';
  sensitivity: 'standard' | 'restricted';
  trustClass: 'user_authored' | 'verified_task' | 'agent_approved';
  supersededBy?: string | null;
  revision: number;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface RankedMemoryResult {
  memory: MemoryRecord;
  bm25Raw: number;
  relevanceScore: number;
  matchMode: string;
  retrievalReason: string;
}

export interface MemoryCandidateRecord {
  id: string;
  targetMemoryId?: string | null;
  targetRevision?: number | null;
  targetHash?: string | null;
  operation: 'create' | 'patch' | 'archive' | 'supersede';
  scopeType: MemoryScopeType;
  scopeId: string;
  category: string;
  title: string;
  proposedContent: string;
  normalizedHash: string;
  changeDigest: string;
  sourceType: string;
  sourceId: string;
  proposerAgentId: string;
  extractionConfidence: number;
  securityScanStatus: 'passed' | 'flagged' | 'rejected';
  securityFindingsJson: string;
  status: 'candidate' | 'pending_review' | 'approved' | 'rejected' | 'expired';
  decidedBy?: string | null;
  decisionReason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
}

export interface EpisodicEventHit {
  seq: number;
  eventId: string;
  correlationId: string;
  agentId: string;
  runId?: string | null;
  sessionId?: string | null;
  taskId?: string | null;
  projectWorkspace?: string | null;
  eventType: string;
  source: string;
  occurredAt: string;
  payloadJson: string;
  score: number;
  matchMode: string;
  sourceStatus: string;
}

export interface McpServerRecord {
  id: string;
  workspaceRoot: string;
  displayName: string;
  transport: 'streamable_http' | 'stdio_unsupported' | 'stdio_supervised';
  endpointOrTarget: string;
  secretRef?: string | null;
  protocolVersion?: string | null;
  enabled: boolean;
  trustState: 'untrusted' | 'pending_trust' | 'trusted' | 'revoked' | 'blocked';
  connectionState: string;
  toolListHash?: string | null;
  toolsManifestJson: string;
  lastError?: string | null;
  lastDiscoveredAt?: string | null;
  configVersion?: number;
  scope?: 'personal' | 'project';
  argsJson?: string;
  envRefsJson?: string;
  settingsJson?: string;
  allowedToolsJson?: string;
  permissionMetaJson?: string;
  lastHealthAt?: string | null;
  activePid?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface McpToolRecord {
  id?: string;
  capabilityId?: string;
  displayName?: string;
  description?: string;
  riskClass?: string;
  approvalPolicy?: string;
  inputSchema?: Record<string, unknown>;
  inputSchemaJson?: string;
  [key: string]: unknown;
}

export interface McpPublicServerRecord extends McpServerRecord {
  args?: string[];
  envRefs?: Record<string, string>;
  settings?: Record<string, unknown>;
  allowedTools?: string[];
  permissionMeta?: Record<string, unknown>;
  toolCount?: number;
  tools?: McpToolRecord[];
}

export interface AgentCapabilityProfileRecord {
  agentId: string;
  allowedCapabilitiesJson: string;
  deniedCapabilitiesJson: string;
  allowedMcpServersJson: string;
  allowedSkillsJson: string;
  allowedMemoryScopesJson: string;
  allowedWorkspaceRootsJson: string;
  defaultApprovalLevel: string;
  updatedAt: string;
}

export async function searchMemories(input: {
  query?: string;
  scopeTypes?: MemoryScopeType[];
  category?: string;
  limit?: number;
  includeInactive?: boolean;
  caller?: {
    callerAgentId?: string | null;
    projectWorkspace?: string | null;
    projectScopeId?: string | null;
  };
}): Promise<RankedMemoryResult[]> {
  if (!isTauriDesktop()) return [];
  return invoke<RankedMemoryResult[]>('db_search_memories', { input });
}

export async function listMemoryCandidates(
  status?: string,
  scopeType?: MemoryScopeType,
  limit = 100,
): Promise<MemoryCandidateRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<MemoryCandidateRecord[]>('db_list_memory_candidates', {
    status: status ?? null,
    scopeType: scopeType ?? null,
    limit,
  });
}

export async function decideMemoryCandidate(input: {
  candidateId: string;
  decision: 'approve' | 'reject' | 'expire';
  decidedBy: string;
  expectedChangeDigest?: string;
  reason?: string;
}): Promise<{ candidate: MemoryCandidateRecord; memory?: MemoryRecord | null }> {
  if (!isTauriDesktop()) {
    throw new Error('Memory candidate decisions require the AtelierOS Windows desktop app.');
  }
  return invoke('db_decide_memory_candidate', { input });
}

export async function searchEpisodicHistory(input: {
  query?: string;
  agentId?: string;
  sessionId?: string;
  taskId?: string;
  limit?: number;
}): Promise<EpisodicEventHit[]> {
  if (!isTauriDesktop()) return [];
  return invoke<EpisodicEventHit[]>('db_search_episodic_history', { input });
}

export async function listManagedMcpServers(): Promise<McpServerRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<McpServerRecord[]>('db_list_mcp_servers');
}

export async function upsertManagedMcpServer(rec: McpServerRecord): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('MCP server configuration requires the AtelierOS Windows desktop app.');
  }
  return invoke('db_upsert_mcp_server', { rec });
}

export async function upsertAgentCapabilityProfile(
  rec: AgentCapabilityProfileRecord,
): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('Capability profiles require the AtelierOS Windows desktop app.');
  }
  return invoke('db_upsert_agent_capability_profile', { rec });
}

// ---------- Phase 7: CEO, Subagents, Mailbox, Usage Telemetry & Voice ----------

export interface AgentHierarchyRecord {
  agentId: string;
  displayName: string;
  role: string;
  runtimeAdapter: string;
  providerId?: string | null;
  modelPreference?: string | null;
  workspaceRoot: string;
  state: string;
  deskItemId?: string | null;
  parentAgentId?: string | null;
  isRoot: boolean;
  rootAgentId?: string | null;
  depth: number;
  roleProfileId?: string | null;
  delegationPolicyJson: string;
  usageBudgetJson: string;
}

export interface RoleProfileRecord {
  id: string;
  name: string;
  displayRole: string;
  description: string;
  instructions: string;
  defaultAdapter: string;
  providerId?: string | null;
  approvalPolicy: string;
  enabled: boolean;
}

export interface SubagentActivationRecord {
  activationId: string;
  childAgentId: string;
  parentAgentId: string;
  rootAgentId: string;
  parentActivationId?: string | null;
  teamId: string;
  depth: number;
  roleProfileId?: string | null;
  providerAdapter: string;
  modelResolved?: string | null;
  taskId?: string | null;
  runId?: string | null;
  sessionId?: string | null;
  workspaceRoot: string;
  worktreePath?: string | null;
  status: string;
  exitReason?: string | null;
  resultJson?: string | null;
  usageJson?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface AgentMessageRecord {
  id: string;
  teamId: string;
  rootAgentId: string;
  senderAgentId: string;
  recipientAgentId: string;
  taskId?: string | null;
  activationId?: string | null;
  messageType: string;
  payloadJson: string;
  deliveryState: string;
  createdAt: string;
}

export interface CliQuotaProviderSnapshot {
  providerKey: string;
  displayName: string;
  dataSource: string;
  version?: string | null;
  measurementKind: string;
  freshnessStatus: 'fresh' | 'stale' | 'unavailable' | 'error' | string;
  fetchedAt: string;
  limitation?: string | null;
  errorDetail?: string | null;
  sessionConsumption: {
    inputTokens: number | null;
    outputTokens: number | null;
    reasoningTokens: number | null;
    cachedTokens: number | null;
    totalTokens: number | null;
    model: string | null;
    sessionId: string | null;
    costUsd: number | null;
    costSource: string;
  };
  accountQuota: {
    available: boolean;
    remainingLabel: string;
    remainingFraction: number | null;
    resetAt: string | null;
    limitWindow: string | null;
    modelGroup: string | null;
    buckets: Array<{
      group?: string;
      id?: string;
      name?: string;
      window?: string;
      remainingFraction?: number | null;
      resetTime?: string | null;
    }>;
    limitation?: string | null;
  };
}

export interface UsageSummaryResponse {
  generatedAt: string;
  gatewayUsage: {
    hasReportedTokens: boolean;
    hasReportedCost: boolean;
    inputTokens: number | null;
    outputTokens: number | null;
    reasoningTokens: number | null;
    cachedTokens: number | null;
    totalTokens: number | null;
    spendUsd: number | null;
    reportedSpendUsd: number | null;
    estimatedSpendUsd: number | null;
    accountCreditsRemaining: string;
    entryCount: number;
  };
  localBudget: {
    configuredUsd: number | null;
    spentUsd: number;
    remainingUsd: number | null;
    label: string;
  };
  cliProviders: Record<string, CliQuotaProviderSnapshot>;
  activeTerminals: Array<{
    sessionId: string;
    adapterId: string;
    executionMode: string;
    executionModeLabel: string;
    detectedCli?: string | null;
    rootPid?: number | null;
    totalRssBytes?: number | null;
    state: string;
    tokenUsage: Record<string, unknown>;
    accountQuota: { available: boolean; remainingLabel: string };
  }>;
}

export interface CeoTurnResponse {
  ceoAgentId: string;
  sessionId: string;
  channel: string;
  delegated: boolean;
  batchStatus?: string;
  reply: string;
  approvalRequired?: boolean;
  resolvedProject?: {
    projectId?: string;
    displayName?: string;
    canonicalPath: string;
    projectType?: string;
    confidence?: number;
  } | null;
  projectResolution?: Record<string, unknown> | null;
  usage: Array<Record<string, unknown>>;
  delegation: Record<string, unknown> | null;
}

export interface VoiceTurnResponse {
  turnId: string;
  state: string;
  awaitingConfirmation?: boolean;
  transcript: string;
  language?: string | null;
  reply: string;
  ceo: CeoTurnResponse | null;
  stt: { providerId?: string | null; model?: string | null; durationSec?: number | null } | null;
  tts: {
    providerId: string;
    model?: string | null;
    voice?: string | null;
    audioBase64?: string | null;
    mimeType?: string | null;
    fallbackBrowserTts: boolean;
    error?: string | null;
  };
  rawAudioPersisted: boolean;
  transcriptPersisted: boolean;
}

export async function armVoiceMicrophone(armed: boolean): Promise<boolean> {
  if (!isTauriDesktop()) return armed;
  return invoke<boolean>('voice_arm_microphone', { armed });
}

export async function ensureRootCeoAgent(input: {
  workspaceRoot: string;
  providerId?: string | null;
  modelPreference?: string | null;
}): Promise<AgentHierarchyRecord | null> {
  if (!isTauriDesktop()) return null;
  return invoke<AgentHierarchyRecord>('db_ensure_root_ceo', { input });
}

export async function listAgentHierarchies(): Promise<AgentHierarchyRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<AgentHierarchyRecord[]>('db_list_agent_hierarchies');
}

export async function listRoleProfiles(): Promise<RoleProfileRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<RoleProfileRecord[]>('db_list_role_profiles', { seedDefaults: true });
}

export async function listSubagentActivations(opts?: {
  parentAgentId?: string;
  rootAgentId?: string;
  taskId?: string;
  status?: string;
  limit?: number;
}): Promise<SubagentActivationRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<SubagentActivationRecord[]>('db_list_subagent_activations', {
    parentAgentId: opts?.parentAgentId ?? null,
    rootAgentId: opts?.rootAgentId ?? null,
    taskId: opts?.taskId ?? null,
    status: opts?.status ?? null,
    limit: opts?.limit ?? 100,
  });
}

export async function cancelSubagentActivation(
  activationId: string,
  includeDescendants = true,
): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) return { ok: false };
  return invoke<Record<string, unknown>>('subagent_cancel', {
    activationId,
    includeDescendants,
  });
}

export async function listAgentMessages(opts?: {
  recipientAgentId?: string;
  rootAgentId?: string;
  limit?: number;
}): Promise<AgentMessageRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<AgentMessageRecord[]>('db_list_agent_messages', {
    recipientAgentId: opts?.recipientAgentId ?? null,
    rootAgentId: opts?.rootAgentId ?? null,
    taskId: null,
    deliveryState: null,
    limit: opts?.limit ?? 100,
  });
}

export async function sendCeoTurn(payload: {
  message: string;
  workspaceRoot?: string;
  providerId?: string | null;
  model?: string | null;
  allowDelegation?: boolean;
}): Promise<CeoTurnResponse> {
  if (!isTauriDesktop()) {
    throw new Error('CEO orchestration requires the native AtelierOS desktop runtime.');
  }
  return invoke<CeoTurnResponse>('ceo_turn', { payload });
}

export async function sendCeoVoiceTurn(payload: {
  workspaceRoot?: string;
  transcriptText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  languageHint?: string;
  promptHints?: string;
  sttMode?: string;
  sttProviderId?: string | null;
  sttModel?: string | null;
  ceoProviderId?: string | null;
  ceoModel?: string | null;
  ttsMode?: string;
  ttsProviderId?: string | null;
  ttsModel?: string | null;
  ttsVoice?: string | null;
  persistTranscript?: boolean;
  allowDelegation?: boolean;
  transcribeOnly?: boolean;
}): Promise<VoiceTurnResponse> {
  if (!isTauriDesktop()) {
    throw new Error('CEO voice interaction requires the native AtelierOS desktop runtime.');
  }
  return invoke<VoiceTurnResponse>('ceo_voice_turn', { payload });
}

export interface VoiceModelEntry {
  id: string;
  name: string;
  purpose: 'stt' | 'tts' | string;
  engine: string;
  languages: string[];
  sourceLabel: string;
  sourceUrl: string;
  license: string;
  downloadBytes: number;
  installedBytes: number;
  hardwareRecommendation: string;
  quantization: string;
  runtimeSupported: boolean;
  statusNote: string;
  defaultSelected: boolean;
  installed: boolean;
  loaded: boolean;
  downloadState: 'idle' | 'downloading' | 'installed' | 'cancelled' | 'error' | string;
  progressBytes: number;
  totalBytes: number;
  error?: string | null;
}

export interface VoiceModelListResponse {
  modelsDir: string;
  models: VoiceModelEntry[];
}

export interface TtsAccountVoice {
  id: string;
  name: string;
  category?: string;
  language?: string;
  restrictedOnFreeApi?: boolean;
  previewUrl?: string | null;
}

export interface TtsVoiceListResponse {
  provider: string;
  voices: TtsAccountVoice[];
  models: string[];
  tierNote: string;
}

export interface TtsPreviewResponse {
  providerId: string;
  model?: string | null;
  voice?: string | null;
  mimeType?: string | null;
  audioBase64?: string | null;
  fallbackBrowserTts: boolean;
  charCount: number;
  error?: string | null;
}

export async function setVoiceTtsSecret(
  providerId: string,
  secret: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('OS Credential Vault TTS secret storage requires the native AtelierOS desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_set_tts_secret', { providerId, secret });
}

export async function getVoiceTtsSecretStatus(
  providerId: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    return { providerId, secretRef: '', hasSecret: false, maskedHint: null };
  }
  return invoke<VaultSecretStatus>('vault_tts_secret_status', { providerId });
}

export async function deleteVoiceTtsSecret(
  providerId: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    return { providerId, secretRef: '', hasSecret: false, maskedHint: null };
  }
  return invoke<VaultSecretStatus>('vault_delete_tts_secret', { providerId });
}

export async function listVoiceModels(): Promise<VoiceModelListResponse> {
  if (!isTauriDesktop()) {
    return { modelsDir: '', models: [] };
  }
  return invoke<VoiceModelListResponse>('voice_list_models');
}

export async function manageVoiceModel(
  modelId: string,
  action: 'download' | 'cancel' | 'load' | 'unload' | 'delete',
): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) {
    throw new Error('Local voice model management requires the native AtelierOS desktop app.');
  }
  return invoke<Record<string, unknown>>('voice_manage_model', { modelId, action });
}

export async function listVoiceTtsVoices(provider: string): Promise<TtsVoiceListResponse> {
  if (!isTauriDesktop()) {
    throw new Error('Loading account TTS voices requires the native AtelierOS desktop app.');
  }
  return invoke<TtsVoiceListResponse>('voice_list_tts_voices', { provider });
}

export async function testVoiceTts(payload: {
  ttsMode: string;
  text?: string;
  ttsProviderId?: string | null;
  ttsModel?: string | null;
  ttsVoice?: string | null;
}): Promise<TtsPreviewResponse> {
  if (!isTauriDesktop()) {
    throw new Error('Cloud/local TTS preview requires the native AtelierOS desktop app.');
  }
  return invoke<TtsPreviewResponse>('voice_test_tts', { payload });
}

export async function refreshUsageQuotas(force = false): Promise<{
  cached: boolean;
  refreshedAt: string;
  providers: Record<string, CliQuotaProviderSnapshot>;
}> {
  if (!isTauriDesktop()) {
    return { cached: false, refreshedAt: new Date().toISOString(), providers: {} };
  }
  return invoke('usage_refresh_cli_quotas', { force });
}

export function formatIpcError(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) return err;
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}

export async function fetchUsageSummary(): Promise<UsageSummaryResponse | null> {
  if (!isTauriDesktop()) return null;
  return invoke<UsageSummaryResponse>('usage_summary');
}

// ---------- Phase 8: MCP Runtime, Integrations Catalog, Skills & Automations ----------

export interface McpConfigImportExportResult {
  ok?: boolean;
  imported?: McpPublicServerRecord[];
  importedCount?: number;
  configVersion?: number;
  exportedAt?: string;
  scope?: string | null;
  mcpServers?: Record<string, unknown>;
  configJson?: string;
}

export async function listMcpServersRuntime(
  workspaceRoot?: string,
): Promise<McpPublicServerRecord[]> {
  if (!isTauriDesktop()) return [];
  const res = await invoke<{ servers?: McpPublicServerRecord[] }>('mcp_list_servers', {
    workspaceRoot: workspaceRoot ?? null,
  });
  return Array.isArray(res?.servers) ? res.servers : [];
}

export async function upsertMcpServerRuntime(
  payload: Record<string, unknown>,
): Promise<McpPublicServerRecord> {
  if (!isTauriDesktop()) {
    throw new Error('MCP server configuration requires the AtelierOS Windows desktop app.');
  }
  const res = await invoke<{ server: McpPublicServerRecord }>('mcp_upsert_server', { payload });
  return res.server;
}

export async function setMcpServerEnabledRuntime(
  serverId: string,
  enabled: boolean,
): Promise<McpPublicServerRecord> {
  if (!isTauriDesktop()) {
    throw new Error('MCP runtime requires the AtelierOS Windows desktop app.');
  }
  const res = await invoke<{ server: McpPublicServerRecord }>('mcp_set_server_enabled', {
    serverId,
    enabled,
  });
  return res.server;
}

export async function deleteMcpServerRuntime(serverId: string): Promise<boolean> {
  if (!isTauriDesktop()) {
    throw new Error('MCP runtime requires the AtelierOS Windows desktop app.');
  }
  const res = await invoke<{ deleted?: boolean }>('mcp_delete_server', { serverId });
  return Boolean(res?.deleted);
}

export async function discoverMcpServerTools(
  serverId: string,
  workspaceRoot?: string,
): Promise<{ ok: boolean; server: McpPublicServerRecord | null; tools: McpToolRecord[] }> {
  if (!isTauriDesktop()) {
    throw new Error('MCP discovery requires the AtelierOS Windows desktop app.');
  }
  return invoke('mcp_discover_server', {
    serverId,
    workspaceRoot: workspaceRoot ?? null,
  });
}

export async function healthCheckMcpServer(
  serverId: string,
  workspaceRoot?: string,
): Promise<{ ok: boolean; server?: McpPublicServerRecord; latencyMs?: number; error?: string }> {
  if (!isTauriDesktop()) {
    throw new Error('MCP health check requires the AtelierOS Windows desktop app.');
  }
  return invoke('mcp_health_check_server', {
    serverId,
    workspaceRoot: workspaceRoot ?? null,
  });
}

export async function disconnectMcpServer(
  serverId: string,
): Promise<{ ok: boolean; server: McpPublicServerRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('MCP disconnect requires the AtelierOS Windows desktop app.');
  }
  return invoke('mcp_disconnect_server', { serverId });
}

export async function importMcpConfigJson(payload: {
  configJson: string;
  scope?: 'personal' | 'project';
  workspaceRoot?: string;
}): Promise<McpConfigImportExportResult> {
  if (!isTauriDesktop()) {
    throw new Error('MCP config import requires the AtelierOS Windows desktop app.');
  }
  return invoke<McpConfigImportExportResult>('mcp_import_config', { payload });
}

export async function exportMcpConfigJson(
  scope?: 'personal' | 'project',
): Promise<McpConfigImportExportResult> {
  if (!isTauriDesktop()) {
    throw new Error('MCP config export requires the AtelierOS Windows desktop app.');
  }
  return invoke<McpConfigImportExportResult>('mcp_export_config', {
    scope: scope ?? null,
  });
}

export async function setMcpBearerSecret(
  serverId: string,
  secretValue: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_set_mcp_secret', { serverId, secretValue });
}

export async function setMcpEnvSecret(
  serverId: string,
  envKey: string,
  secretValue: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_set_mcp_env_secret', {
    serverId,
    envKey,
    secretValue,
  });
}

export async function deleteMcpEnvSecret(
  serverId: string,
  envKey: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_delete_mcp_env_secret', { serverId, envKey });
}

export async function getMcpEnvSecretStatus(
  serverId: string,
  envKey: string,
): Promise<VaultSecretStatus | null> {
  if (!isTauriDesktop()) return null;
  return invoke<VaultSecretStatus>('vault_mcp_env_status', { serverId, envKey });
}

export type IntegrationStatusKind =
  | 'available'
  | 'not_configured'
  | 'requires_auth'
  | 'connected'
  | 'unsupported'
  | 'error';

export interface IntegrationCatalogMeta {
  supportsPat: boolean;
  optionalScopes: string[];
  officialMcpUrl?: string | null;
  requiredConfigKeys: string[];
  hasVaultSecret: boolean;
}

export interface IntegrationRecord {
  id: string;
  providerKey: string;
  displayName: string;
  category: string;
  authKind: string;
  status: IntegrationStatusKind;
  enabled: boolean;
  scopesJson: string;
  grantedScopesJson: string;
  secretRef?: string | null;
  refreshSecretRef?: string | null;
  accountLabel?: string | null;
  mcpServerId?: string | null;
  configJson: string;
  capabilitiesJson: string;
  limitationsJson: string;
  lastTestedAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
  catalogMeta?: IntegrationCatalogMeta;
}

export async function listIntegrationsCatalog(): Promise<IntegrationRecord[]> {
  if (!isTauriDesktop()) return [];
  const res = await invoke<{ integrations?: IntegrationRecord[] }>('integrations_list_catalog');
  return Array.isArray(res?.integrations) ? res.integrations : [];
}

export async function configureIntegration(
  integrationId: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; integration: IntegrationRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('Integration configuration requires the AtelierOS Windows desktop app.');
  }
  return invoke('integration_configure', { integrationId, payload });
}

export async function startIntegrationOAuth(
  integrationId: string,
  payload: Record<string, unknown> = {},
): Promise<{
  ok?: boolean;
  authorizeUrl?: string;
  state?: string;
  redirectUri?: string;
  expiresAt?: string;
  loopbackActive?: boolean;
  error?: string;
}> {
  if (!isTauriDesktop()) {
    throw new Error('OAuth requires the AtelierOS Windows desktop app.');
  }
  return invoke('integration_start_oauth', { integrationId, payload });
}

export async function pollIntegrationOAuth(integrationId: string): Promise<{
  status: string;
  code?: string;
  state?: string;
  error?: string;
}> {
  if (!isTauriDesktop()) return { status: 'idle' };
  return invoke('integration_poll_oauth', { integrationId });
}

export async function completeIntegrationOAuth(
  integrationId: string,
  code: string,
  state: string,
): Promise<{ ok: boolean; integration: IntegrationRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('OAuth completion requires the AtelierOS Windows desktop app.');
  }
  return invoke('integration_complete_oauth', {
    integrationId,
    payload: { code, state },
  });
}

export async function testIntegrationConnection(
  integrationId: string,
): Promise<{ ok: boolean; integration: IntegrationRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('Integration verification requires the AtelierOS Windows desktop app.');
  }
  return invoke('integration_test_connection', { integrationId });
}

export async function disconnectIntegration(
  integrationId: string,
): Promise<{ ok: boolean; integration: IntegrationRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('Integration disconnect requires the AtelierOS Windows desktop app.');
  }
  return invoke('integration_disconnect', { integrationId });
}

export async function setIntegrationVaultSecret(
  integrationId: string,
  secretValue: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_set_integration_secret', {
    integrationId,
    secretValue,
  });
}

export async function deleteIntegrationVaultSecret(
  integrationId: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_delete_integration_secret', { integrationId });
}

export async function openExternalHttpsUrl(url: string): Promise<void> {
  if (!isTauriDesktop()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  return invoke('open_external_https_url', { url });
}

export interface SkillCatalogEntry {
  skillId: string;
  slug: string;
  name: string;
  description: string;
  origin: string;
  sourceRoot: string;
  enabled: boolean;
  locked: boolean;
  protected?: boolean;
  trustState: string;
  validationStatus: string;
  validationErrors: string[];
  shadowedBy?: string | null;
  hasScripts: boolean;
  referenceCount: number;
  templateCount: number;
  references: string[];
  templates: string[];
}

export interface SkillInspectPayload {
  skillId: string;
  slug: string;
  relPath?: string;
  origin?: string;
  trustState?: string;
  wrappedInstructions?: string;
  content?: string;
  references?: string[];
  templates?: string[];
}

export async function listSkillsCatalog(): Promise<SkillCatalogEntry[]> {
  if (!isTauriDesktop()) return [];
  const res = await invoke<{ skills?: SkillCatalogEntry[] }>('skills_catalog_list');
  return Array.isArray(res?.skills) ? res.skills : [];
}

export async function inspectSkillCatalog(
  slug: string,
  relPath?: string,
): Promise<SkillInspectPayload> {
  if (!isTauriDesktop()) {
    throw new Error('Skill inspection requires the AtelierOS Windows desktop app.');
  }
  return invoke<SkillInspectPayload>('skills_catalog_inspect', {
    slug,
    relPath: relPath ?? null,
  });
}

export async function setSkillEnabledRuntime(
  skillId: string,
  enabled: boolean,
): Promise<{ ok: boolean; skill?: Record<string, unknown> }> {
  if (!isTauriDesktop()) {
    throw new Error('Skill management requires the AtelierOS Windows desktop app.');
  }
  return invoke('skill_set_enabled', { skillId, enabled });
}

export interface CapabilityManifestRow {
  id: string;
  kind: string;
  sourceRef: string;
  displayName: string;
  description: string;
  version: string;
  riskClass: string;
  approvalPolicy: string;
  enabled: boolean;
  availability: string;
  trustState: string;
}

export interface CapabilityGrantRow {
  id: string;
  agentId: string;
  capabilityId: string;
  scopePattern: string;
  riskCeiling: string;
  grantedBy: string;
  reason: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface AgentCapabilityPermissionsSnapshot {
  agentId: string;
  profile: AgentCapabilityProfileRecord;
  grants: CapabilityGrantRow[];
  capabilities: CapabilityManifestRow[];
}

export async function listCapabilityPermissions(
  agentId = 'agent-ceo-root',
): Promise<AgentCapabilityPermissionsSnapshot | null> {
  if (!isTauriDesktop()) return null;
  return invoke<AgentCapabilityPermissionsSnapshot>('capabilities_list_permissions', {
    agentId,
  });
}

export async function upsertCapabilityGrant(rec: CapabilityGrantRow): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('Capability grants require the AtelierOS Windows desktop app.');
  }
  return invoke('db_upsert_capability_grant', { rec });
}

export interface AutomationRecord {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  workspaceRoot: string;
  triggerType: string;
  triggerConfigJson: string;
  executionTarget: string;
  targetAgentId?: string | null;
  promptTemplate: string;
  requiresApproval: boolean;
  maxRetries: number;
  retryBackoffS: number;
  cooldownS: number;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  lastStatus?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  idempotencyKey: string;
  triggerSource: string;
  triggerPayloadJson: string;
  taskId?: string | null;
  activationId?: string | null;
  status: string;
  attempt: number;
  approvalId?: string | null;
  errorDetail?: string | null;
  resultSummary?: string | null;
  startedAt: string;
  finishedAt?: string | null;
  updatedAt: string;
}

export interface AutomationsOverviewResponse {
  automations: AutomationRecord[];
  runs: AutomationRunRecord[];
  schedulerMode: string;
  schedulerActive: boolean;
}

export async function listAutomationsOverview(): Promise<AutomationsOverviewResponse> {
  if (!isTauriDesktop()) {
    return {
      automations: [],
      runs: [],
      schedulerMode: 'desktop_required',
      schedulerActive: false,
    };
  }
  return invoke<AutomationsOverviewResponse>('automations_list');
}

export async function upsertAutomation(
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; automation: AutomationRecord }> {
  if (!isTauriDesktop()) {
    throw new Error('Automation management requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_upsert', { payload });
}

export async function deleteAutomation(
  automationId: string,
): Promise<{ ok: boolean; deleted: boolean; automationId: string }> {
  if (!isTauriDesktop()) {
    throw new Error('Automation management requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_delete', { automationId });
}

export async function runAutomationNow(
  automationId: string,
  payload: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) {
    throw new Error('Automation execution requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_run_now', { automationId, payload });
}

export async function cancelAutomationRun(
  runId: string,
): Promise<{ ok: boolean; status?: string }> {
  if (!isTauriDesktop()) {
    throw new Error('Automation cancellation requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_cancel_run', { runId });
}

export async function resumeAutomationRun(
  runId: string,
  approvalId: string,
): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) {
    throw new Error('Automation resume requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_resume_run', { runId, approvalId });
}

export async function tickAutomationScheduler(): Promise<{
  ok: boolean;
  triggeredCount: number;
  runs: Array<Record<string, unknown>>;
  executionScope: string;
}> {
  if (!isTauriDesktop()) {
    throw new Error('Automation scheduler requires the AtelierOS Windows desktop app.');
  }
  return invoke('automation_scheduler_tick');
}

export async function setWebhookVaultSecret(
  automationId: string,
  secretValue: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_set_webhook_secret', {
    automationId,
    secretValue,
  });
}

export async function deleteWebhookVaultSecret(
  automationId: string,
): Promise<VaultSecretStatus> {
  if (!isTauriDesktop()) {
    throw new Error('Vault secret storage requires the AtelierOS Windows desktop app.');
  }
  return invoke<VaultSecretStatus>('vault_delete_webhook_secret', { automationId });
}

// ---------- Phase 9: Operational Workbench, Memory CRUD, Leases, Git & Checker Review ----------

export interface CreateMemoryInput {
  id?: string | null;
  scopeType: MemoryScopeType;
  scopeId?: string | null;
  projectWorkspace?: string | null;
  ownerAgentId?: string | null;
  category: string;
  title: string;
  content: string;
  sourceType: string;
  sourceId: string;
  createdBy: string;
  sensitivity?: 'standard' | 'restricted';
  trustClass?: 'user_authored' | 'verified_task' | 'agent_approved';
  expiresAt?: string | null;
  reason?: string | null;
  candidateId?: string | null;
  caller?: {
    callerAgentId?: string | null;
    projectWorkspace?: string | null;
    projectScopeId?: string | null;
  };
}

export interface MutateMemoryInput {
  memoryId: string;
  operation: 'patch' | 'archive' | 'delete' | 'supersede';
  expectedRevision?: number | null;
  expectedHash?: string | null;
  title?: string | null;
  content?: string | null;
  category?: string | null;
  supersededByNewTitle?: string | null;
  supersededByNewContent?: string | null;
  supersededById?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  actorId: string;
  reason?: string | null;
  expiresAt?: string | null;
}

export interface MemoryRevisionRecord {
  id: string;
  memoryId: string;
  revision: number;
  operation: string;
  previousHash?: string | null;
  newHash: string;
  title: string;
  content: string;
  actorId: string;
  reason?: string | null;
  candidateId?: string | null;
  createdAt: string;
}

export interface WorkspaceLeaseRecord {
  id: string;
  workspaceRoot: string;
  worktreePath?: string | null;
  branchName?: string | null;
  activationId?: string | null;
  agentId: string;
  taskId?: string | null;
  leaseMode: string;
  writeScopeJson: string;
  status: string;
  acquiredAt: string;
  releasedAt?: string | null;
}

export interface UsageLedgerRecord {
  id: string;
  sourceKind: string;
  providerId: string;
  adapterId?: string | null;
  model?: string | null;
  agentId?: string | null;
  activationId?: string | null;
  sessionId?: string | null;
  taskId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  cachedTokens?: number | null;
  cacheWriteTokens?: number | null;
  totalTokens?: number | null;
  costUsd?: number | null;
  billingSource: string;
  estimated: boolean;
  metadataJson: string;
  occurredAt: string;
}

export interface WorkspaceGitFileEntry {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  untracked: boolean;
}

export interface WorkspaceGitStatusResponse {
  workspaceRoot: string;
  isGitRepo: boolean;
  branch?: string | null;
  headSha?: string | null;
  dirty: boolean;
  files: WorkspaceGitFileEntry[];
  diffStat: string;
  diffPreview: string;
  truncated: boolean;
  error?: string | null;
}

export interface TaskCheckerReviewRecord {
  reviewTaskId?: string | null;
  batchId?: string | null;
  activationId?: string | null;
  reviewerAgentId?: string | null;
  roleProfileId: string;
  readOnly: boolean;
  rawVerdict: string;
  verdict: 'PASS' | 'FAIL' | string;
  hasStructuredEvidence: boolean;
  insufficientEvidence?: boolean;
  summary: string;
  findings: string[];
  evidence: string[];
  artifacts?: string[];
  schemaErrors?: string[];
  checkedAt: string;
  awaitsHumanApproval: boolean;
}

export interface RequestTaskReviewResponse {
  ok: boolean;
  parentTaskId: string;
  review: TaskCheckerReviewRecord;
  task?: TaskRecord | null;
}

export type ProjectorSourceKind =
  | 'room_default'
  | 'agent_terminal'
  | 'task_board'
  | 'process_trace'
  | 'team_status'
  | 'execution_logs'
  | 'memory_search'
  | 'code_diff'
  | 'team_summary';

export interface ProjectorSourceBinding {
  displayId: string;
  roomId?: string;
  label?: string;
  sourceKind: ProjectorSourceKind;
  agentId?: string;
  sessionId?: string;
  taskId?: string;
  query?: string;
  /** Terminal input over a room display stays disabled unless explicitly opted in. */
  allowInput?: boolean;
  updatedAt?: string;
}

export const PROJECTOR_BINDINGS_SETTING_KEY = 'atelier.projectorBindings.v1';

export function parseProjectorBindings(rawJson: string): Record<string, ProjectorSourceBinding> {
  if (!rawJson || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ProjectorSourceBinding> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Partial<ProjectorSourceBinding>;
      if (!obj.sourceKind || typeof obj.sourceKind !== 'string') continue;
      out[k] = {
        displayId: typeof obj.displayId === 'string' && obj.displayId.trim() ? obj.displayId : k,
        roomId: typeof obj.roomId === 'string' ? obj.roomId : undefined,
        label: typeof obj.label === 'string' ? obj.label : undefined,
        sourceKind: obj.sourceKind as ProjectorSourceKind,
        agentId: typeof obj.agentId === 'string' && obj.agentId.trim() ? obj.agentId : undefined,
        sessionId: typeof obj.sessionId === 'string' && obj.sessionId.trim() ? obj.sessionId : undefined,
        taskId: typeof obj.taskId === 'string' && obj.taskId.trim() ? obj.taskId : undefined,
        query: typeof obj.query === 'string' ? obj.query : undefined,
        allowInput: Boolean(obj.allowInput),
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeProjectorBindings(bindings: Record<string, ProjectorSourceBinding>): string {
  return JSON.stringify(bindings);
}

export interface TeamTaskMetaRecord {
  taskId: string;
  ownerAgentId?: string | null;
  status: string;
  teamId?: string | null;
  rootAgentId?: string | null;
  assignedWorkspace?: string | null;
  writeScopeJson: string;
  expectedOutputSchemaJson?: string | null;
  evidenceJson: string;
  revision: number;
  claimedByActivationId?: string | null;
  claimedAt?: string | null;
  leaseExpiresAt?: string | null;
}

export async function getTeamTaskMeta(taskId: string): Promise<TeamTaskMetaRecord | null> {
  if (!isTauriDesktop()) return null;
  return invoke<TeamTaskMetaRecord | null>('db_get_team_task_meta', { taskId });
}

export function parseCheckerReviewFromTask(
  task?: Pick<TaskRecord, 'evidenceJson' | 'verificationJson'> | null,
  teamMetaEvidenceJson?: string | null,
): TaskCheckerReviewRecord | null {
  const candidates = [teamMetaEvidenceJson, task?.evidenceJson, task?.verificationJson];
  for (const raw of candidates) {
    if (!raw || !raw.trim() || raw === '{}') continue;
    try {
      const parsed = JSON.parse(raw) as { checkerReview?: unknown };
      if (!parsed || typeof parsed !== 'object' || !parsed.checkerReview || typeof parsed.checkerReview !== 'object') {
        continue;
      }
      const r = parsed.checkerReview as Partial<TaskCheckerReviewRecord>;
      if (!r.verdict) continue;
      return {
        reviewTaskId: r.reviewTaskId ?? null,
        batchId: r.batchId ?? null,
        activationId: r.activationId ?? null,
        reviewerAgentId: r.reviewerAgentId ?? null,
        roleProfileId: r.roleProfileId ?? 'reviewer',
        readOnly: r.readOnly !== false,
        rawVerdict: r.rawVerdict ?? r.verdict,
        verdict: r.verdict,
        hasStructuredEvidence: Boolean(r.hasStructuredEvidence),
        insufficientEvidence: Boolean(r.insufficientEvidence),
        summary: r.summary ?? '',
        findings: Array.isArray(r.findings) ? r.findings.map(String) : [],
        evidence: Array.isArray(r.evidence) ? r.evidence.map(String) : [],
        artifacts: Array.isArray(r.artifacts) ? r.artifacts.map(String) : [],
        schemaErrors: Array.isArray(r.schemaErrors) ? r.schemaErrors.map(String) : [],
        checkedAt: r.checkedAt ?? '',
        awaitsHumanApproval: r.awaitsHumanApproval !== false,
      };
    } catch {
      continue;
    }
  }
  return null;
}

export async function createMemory(input: CreateMemoryInput): Promise<MemoryRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Creating persistent memory requires the AtelierOS Windows desktop app.');
  }
  return invoke<MemoryRecord>('db_create_memory', { input });
}

export async function mutateMemory(input: MutateMemoryInput): Promise<MemoryRecord> {
  if (!isTauriDesktop()) {
    throw new Error('Mutating memory requires the AtelierOS Windows desktop app.');
  }
  return invoke<MemoryRecord>('db_mutate_memory', { input });
}

export async function listMemoryRevisions(memoryId: string): Promise<MemoryRevisionRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<MemoryRevisionRecord[]>('db_list_memory_revisions', { memoryId });
}

export async function setSkillFlags(
  skillId: string,
  opts: { enabled?: boolean; locked?: boolean; trustState?: string },
): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('Skill management requires the AtelierOS Windows desktop app.');
  }
  return invoke<void>('db_set_skill_flags', {
    skillId,
    enabled: opts.enabled ?? null,
    locked: opts.locked ?? null,
    trustState: opts.trustState ?? null,
  });
}

export async function getAgentCapabilityProfile(
  agentId: string,
): Promise<AgentCapabilityProfileRecord | null> {
  if (!isTauriDesktop()) return null;
  return invoke<AgentCapabilityProfileRecord | null>('db_get_agent_capability_profile', { agentId });
}

export async function ackAgentMessage(messageId: string): Promise<AgentMessageRecord | null> {
  if (!isTauriDesktop()) return null;
  return invoke<AgentMessageRecord>('db_ack_agent_message', { messageId });
}

export async function sendSubagentMessage(payload: {
  rootAgentId?: string;
  senderAgentId: string;
  recipientAgentId: string;
  taskId?: string;
  activationId?: string;
  messageType?: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<Record<string, unknown>> {
  if (!isTauriDesktop()) {
    throw new Error('Sending routed agent messages requires the AtelierOS Windows desktop app.');
  }
  return invoke<Record<string, unknown>>('subagent_send_message', { payload });
}

export async function listWorkspaceLeases(opts?: {
  workspaceRoot?: string;
  status?: string;
}): Promise<WorkspaceLeaseRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<WorkspaceLeaseRecord[]>('db_list_workspace_leases', {
    workspaceRoot: opts?.workspaceRoot ?? null,
    status: opts?.status ?? null,
  });
}

export async function listUsageLedger(opts?: {
  agentId?: string;
  sourceKind?: string;
  limit?: number;
}): Promise<UsageLedgerRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<UsageLedgerRecord[]>('db_list_usage_ledger', {
    agentId: opts?.agentId ?? null,
    sourceKind: opts?.sourceKind ?? null,
    limit: opts?.limit ?? 100,
  });
}

export async function getWorkspaceGitStatus(
  workspaceRoot: string,
): Promise<WorkspaceGitStatusResponse | null> {
  if (!isTauriDesktop()) return null;
  return invoke<WorkspaceGitStatusResponse>('workspace_git_status', { workspaceRoot });
}

export async function requestIndependentTaskReview(
  taskId: string,
  options?: {
    requestedByAgentId?: string;
    reviewerRoleProfileId?: string;
    workspaceRoot?: string;
    providerId?: string | null;
    model?: string | null;
    adapter?: string | null;
    instructions?: string;
  },
): Promise<RequestTaskReviewResponse> {
  if (!isTauriDesktop()) {
    throw new Error('Independent task review requires the AtelierOS Windows desktop app.');
  }
  return invoke<RequestTaskReviewResponse>('orchestrator_request_review', {
    taskId,
    options: options ?? {},
  });
}
