import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktop } from './desktopBridge';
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
  | 'doing'
  | 'blocked'
  | 'review'
  | 'done'
  | 'failed'
  | 'cancelled';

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
  resultSummary?: string | null;
  artifactsJson?: string | null;
  verificationJson?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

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
  changedFiles: string[];
  verifiedArtifacts: string[];
  testExitCode: number | null;
  testOutputTail: string;
  reasons: string[];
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
  limit?: number;
}): Promise<ProcessRunRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<ProcessRunRecord[]>('db_list_process_runs', {
    agentId: options?.agentId ?? null,
    taskId: options?.taskId ?? null,
    sessionId: options?.sessionId ?? null,
    limit: options?.limit ?? 100,
  });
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
