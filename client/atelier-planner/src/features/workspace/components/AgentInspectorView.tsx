import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import { ProviderLogo } from './ProviderLogo';
import {
  cancelSubagentActivation,
  decideApproval,
  extractTargetPaths,
  formatIpcError,
  getAgentCapabilityProfile,
  getTeamTaskMeta,
  getWorkspaceGitStatus,
  interruptSupervisedProcess,
  listAgentHierarchies,
  listApprovals,
  listCapabilityPermissions,
  listExecutionEvents,
  listLiveSupervisedSessions,
  listMcpServersRuntime,
  listProcessRuns,
  listSkillsCatalog,
  listSubagentActivations,
  listUsageLedger,
  parseCheckerReviewFromTask,
  parsePolicyProfileName,
  requestIndependentTaskReview,
  searchMemories,
  terminateSupervisedProcess,
  transitionRuntimeAgent,
  verifyOrchestratorTask,
  type AgentCapabilityPermissionsSnapshot,
  type AgentCapabilityProfileRecord,
  type AgentHierarchyRecord,
  type ApprovalRequestRecord,
  type McpPublicServerRecord,
  type ProcessRunRecord,
  type RankedMemoryResult,
  type RuntimeAgentRecord,
  type SkillCatalogEntry,
  type SubagentActivationRecord,
  type TaskRecord,
  type UsageLedgerRecord,
  type WorkspaceGitStatusResponse,
} from '../../../platform/orchestration';
import {
  formatIsolationBadge,
  getPersistedSessionHistory,
  listPersistedRuntimeSessions,
  probeCliRuntimes,
  type AgentSessionRecord,
  type ExecutionEventRecord,
  type RuntimeInstallation,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import {
  classifySessionLifecycleState,
  extractTelemetrySummary,
  formatTelemetryMetric,
  parseVerificationReport,
  redactSensitivePayload,
  resolveLinkedEmployee,
  safeParseJsonRecord,
} from '../phase4Contracts';
import { isStaffEmployee, type PlacedItemMeta } from '../../ai-agents/types';
import {
  CollapsibleInspectorSection,
  StatusPill,
} from './OperationalInspectorSections';
import type { InspectorTargetContext } from './RightPanel';

export interface AgentInspectorViewProps {
  open: boolean;
  embedded?: boolean;
  initialContext?: InspectorTargetContext | null;
  agents: RuntimeAgentRecord[];
  placedItems?: PlacedItemMeta[];
  tasks: TaskRecord[];
  onClose: () => void;
  onOpenTerminal?: (agent: { id: string; name: string; harness?: string; model?: string; sessionId?: string }) => void;
  onFocusEmployeeInOffice?: (agentIdOrDeskId: string) => void;
  onRefreshWorkspace?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

function parseJsonStringArray(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function shortTimestamp(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function stateBadgeStyle(kind: 'ok' | 'warn' | 'err' | 'ai' | 'neutral'): { bg: string; color: string; border: string } {
  if (kind === 'ok') return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  if (kind === 'warn') return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  if (kind === 'err') return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  if (kind === 'ai') return { bg: 'rgba(168, 85, 247, 0.16)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.45)' };
  return { bg: 'rgba(255, 255, 255, 0.05)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

function statusKind(val?: string | null): 'ok' | 'warn' | 'err' | 'ai' | 'neutral' {
  const s = (val ?? '').toLowerCase();
  if (s === 'done' || s === 'completed' || s === 'approved' || s === 'ready' || s === 'exited') return 'ok';
  if (s === 'doing' || s === 'working' || s === 'running' || s === 'starting' || s === 'queued' || s === 'pending' || s === 'waiting_approval' || s === 'waiting_input') return 'warn';
  if (s === 'failed' || s === 'denied' || s === 'blocked' || s === 'error' || s === 'expired' || s === 'disconnected') return 'err';
  if (s === 'review') return 'ai';
  return 'neutral';
}

export const AgentInspectorView: FC<AgentInspectorViewProps> = ({
  open,
  embedded = false,
  initialContext,
  agents,
  placedItems = [],
  tasks,
  onClose,
  onOpenTerminal,
  onFocusEmployeeInOffice,
  onRefreshWorkspace,
  onNotify,
}) => {
  const desktop = isTauriDesktop();
  const initialMatchedTask = initialContext?.taskId ? tasks.find((t) => t.id === initialContext.taskId) : undefined;
  const unlinkedDeskEmployee =
    initialContext?.deskItemId && !initialContext?.agentId
      ? placedItems.find((i) => i.id === initialContext.deskItemId && isStaffEmployee(i)) ?? null
      : null;
  const initialAgentResolved =
    unlinkedDeskEmployee
      ? ''
      : initialContext?.agentId || initialMatchedTask?.ownerAgentId || agents[0]?.id || '';
  const initialTaskResolved =
    initialContext?.taskId ||
    (initialAgentResolved ? tasks.find((t) => t.ownerAgentId === initialAgentResolved)?.id ?? '' : tasks[0]?.id ?? '');

  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentResolved);
  const [selectedTaskId, setSelectedTaskId] = useState<string>(initialTaskResolved);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialContext?.sessionId ?? '');

  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [liveSessions, setLiveSessions] = useState<SupervisedSessionInfo[]>([]);
  const [processRuns, setProcessRuns] = useState<ProcessRunRecord[]>([]);
  const [events, setEvents] = useState<ExecutionEventRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [hierarchies, setHierarchies] = useState<AgentHierarchyRecord[]>([]);
  const [childActivations, setChildActivations] = useState<SubagentActivationRecord[]>([]);
  const [capPermissions, setCapPermissions] = useState<AgentCapabilityPermissionsSnapshot | null>(null);
  const [capProfile, setCapProfile] = useState<AgentCapabilityProfileRecord | null>(null);
  const [mcpServers, setMcpServers] = useState<McpPublicServerRecord[]>([]);
  const [skillsList, setSkillsList] = useState<SkillCatalogEntry[]>([]);
  const [memoryHits, setMemoryHits] = useState<RankedMemoryResult[]>([]);
  const [usageLedger, setUsageLedger] = useState<UsageLedgerRecord[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeInstallation[]>([]);
  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatusResponse | null>(null);
  const [teamTaskEvidenceJson, setTeamTaskEvidenceJson] = useState<string | null>(null);
  const [terminalTail, setTerminalTail] = useState('');
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({});
  const [expandedAlertIds, setExpandedAlertIds] = useState<Record<string, boolean>>({});
  const [showAllAgentEvents, setShowAllAgentEvents] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const maxSeqRef = useRef<number>(0);
  const loadSeqRef = useRef<number>(0);
  const agentsRef = useRef(agents);
  const tasksRef = useRef(tasks);
  const probedOnOpenRef = useRef(false);

  useEffect(() => {
    agentsRef.current = agents;
    tasksRef.current = tasks;
  }, [agents, tasks]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadSnapshot = useCallback(async (incrementalOnly: boolean) => {
    if (!open || !desktop) {
      setSyncState('idle');
      setLoading(false);
      return;
    }
    const callSeq = ++loadSeqRef.current;
    if (!incrementalOnly) {
      setLoading(true);
      setSyncState('syncing');
    }
    try {
      const targetAgent = selectedAgentId || null;
      const filterTask = !targetAgent && selectedTaskId ? selectedTaskId : null;
      const filterSession = !targetAgent && !filterTask && selectedSessionId ? selectedSessionId : null;

      if (incrementalOnly && maxSeqRef.current > 0) {
        const [deltaEvents, liveRows, approvalRows] = await Promise.all([
          listExecutionEvents({
            agentId: targetAgent,
            taskId: filterTask,
            sessionId: filterSession,
            afterSeq: maxSeqRef.current,
            limit: 120,
          }),
          listLiveSupervisedSessions(),
          listApprovals(null, targetAgent, 50),
        ]);
        setLiveSessions(liveRows);
        setApprovals(approvalRows);
        if (deltaEvents.length > 0) {
          setEvents((prev) => {
            const seen = new Set(prev.map((e) => e.seq));
            const merged = [...prev, ...deltaEvents.filter((e) => !seen.has(e.seq))];
            return merged.slice(-400);
          });
          maxSeqRef.current = Math.max(maxSeqRef.current, ...deltaEvents.map((e) => e.seq));
        }
        return;
      }

      const activeWs =
        agentsRef.current.find((a) => a.id === targetAgent)?.workspaceRoot ||
        tasksRef.current.find((t) => t.id === filterTask)?.projectWorkspace ||
        undefined;

      const [
        sessionRows,
        liveRows,
        runRows,
        approvalRows,
        eventRows,
        hierRows,
        actRows,
        memRows,
        usageRows,
        profRec,
        gitRes,
      ] = await Promise.all([
        listPersistedRuntimeSessions(targetAgent, 80),
        listLiveSupervisedSessions(),
        listProcessRuns({
          agentId: targetAgent,
          taskId: filterTask,
          sessionId: filterSession,
          limit: 50,
        }),
        listApprovals(null, targetAgent, 50),
        listExecutionEvents({
          agentId: targetAgent,
          taskId: filterTask,
          sessionId: filterSession,
          afterSeq: 0,
          limit: 250,
        }),
        listAgentHierarchies().catch(() => []),
        listSubagentActivations({ parentAgentId: targetAgent ?? undefined, limit: 80 }).catch(() => []),
        searchMemories({
          limit: 20,
          caller: {
            callerAgentId: targetAgent ?? null,
            projectWorkspace: activeWs ?? null,
          },
        }).catch(() => []),
        listUsageLedger({ agentId: targetAgent ?? undefined, limit: 40 }).catch(() => []),
        targetAgent ? getAgentCapabilityProfile(targetAgent).catch(() => null) : Promise.resolve(null),
        activeWs ? getWorkspaceGitStatus(activeWs).catch(() => null) : Promise.resolve(null),
      ]);
      if (callSeq !== loadSeqRef.current) return;
      setSessions(sessionRows);
      setLiveSessions(liveRows);
      setProcessRuns(runRows);
      setApprovals(approvalRows);
      setEvents(eventRows);
      setHierarchies(hierRows);
      setChildActivations(actRows);
      setMemoryHits(memRows);
      setUsageLedger(usageRows);
      setCapProfile(profRec);
      setGitStatus(gitRes);
      maxSeqRef.current = eventRows.reduce((max, ev) => Math.max(max, ev.seq), 0);
      setLoadError(null);

      // Load sidecar-backed metadata out-of-band so a cold/offline Python sidecar never stalls core Inspector telemetry.
      void Promise.all([
        listMcpServersRuntime(activeWs).catch(() => []),
        listSkillsCatalog().catch(() => []),
        targetAgent ? listCapabilityPermissions(targetAgent).catch(() => null) : Promise.resolve(null),
      ]).then(([mcpRows, skRows, permSnap]) => {
        if (callSeq !== loadSeqRef.current) return;
        setMcpServers(mcpRows);
        setSkillsList(skRows);
        setCapPermissions(permSnap);
      });

      const resolvedTaskId =
        selectedTaskId || (targetAgent ? tasksRef.current.find((t) => t.ownerAgentId === targetAgent)?.id : tasksRef.current[0]?.id);
      if (resolvedTaskId) {
        try {
          const meta = await getTeamTaskMeta(resolvedTaskId);
          setTeamTaskEvidenceJson(meta?.evidenceJson ?? null);
        } catch {
          setTeamTaskEvidenceJson(null);
        }
      } else {
        setTeamTaskEvidenceJson(null);
      }

      const resolvedSid = selectedSessionId || sessionRows[0]?.id;
      if (resolvedSid) {
        try {
          const hist = await getPersistedSessionHistory(resolvedSid);
          setTerminalTail((hist.transcriptText || '').slice(-2400));
        } catch {
          setTerminalTail('');
        }
      } else {
        setTerminalTail('');
      }

      // Ignore stale responses if user switched context or closed Inspector mid-request.
      if (callSeq !== loadSeqRef.current) return;
      // If opened with a sessionId but no agentId was known yet, adopt the session's owner agent.
      if (!selectedAgentId && selectedSessionId) {
        const matched = sessionRows.find((s) => s.id === selectedSessionId);
        if (matched?.agentId) setSelectedAgentId(matched.agentId);
      } else if (sessionRows.length > 0 && !selectedSessionId) {
        setSelectedSessionId(sessionRows[0].id);
      }
      setSyncState('idle');
    } catch (err) {
      if (callSeq !== loadSeqRef.current) return;
      setLoadError(String(err));
      setSyncState('error');
    } finally {
      if (callSeq === loadSeqRef.current && !incrementalOnly) setLoading(false);
    }
  }, [open, desktop, selectedAgentId, selectedTaskId, selectedSessionId]);

  useEffect(() => {
    if (!open) {
      probedOnOpenRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void loadSnapshot(false);
    }, 0);
    // Run CLI subprocess probing out-of-band once per open so it never blocks SQLite state or causes stuck Syncing…
    if (desktop && !probedOnOpenRef.current) {
      probedOnOpenRef.current = true;
      void probeCliRuntimes().then((rtRows) => setRuntimes(rtRows)).catch(() => undefined);
    }
    return () => window.clearTimeout(timer);
  }, [open, desktop, selectedAgentId, selectedTaskId, selectedSessionId, loadSnapshot]);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const agentTasks = useMemo(
    () => (selectedAgentId ? tasks.filter((t) => t.ownerAgentId === selectedAgentId) : tasks),
    [tasks, selectedAgentId],
  );

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? agentTasks[0] ?? null,
    [tasks, selectedTaskId, agentTasks],
  );

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId],
  );

  const activeSessionId = selectedSession?.id ?? selectedSessionId;
  const matchingLive = useMemo(
    () => liveSessions.find((ls) => ls.sessionId === activeSessionId) ?? null,
    [liveSessions, activeSessionId],
  );

  const sessionMissing = Boolean(selectedSessionId && !selectedSession && !matchingLive && !loading);

  const matchingProcessRun = useMemo(() => {
    if (activeSessionId) {
      const bySession = processRuns.find((r) => r.sessionId === activeSessionId);
      if (bySession) return bySession;
    }
    if (selectedTask?.id) {
      const byTask = processRuns.find((r) => r.taskId === selectedTask.id);
      if (byTask) return byTask;
    }
    return processRuns[0] ?? null;
  }, [processRuns, activeSessionId, selectedTask]);

  const sessionTerminationReason = useMemo(() => {
    if (!activeSessionId) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.sessionId === activeSessionId && ev.eventType === 'session.closed') {
        const p = safeParseJsonRecord(ev.payloadJson);
        if (typeof p?.reason === 'string' && p.reason.trim()) return p.reason.trim();
      }
    }
    return null;
  }, [events, activeSessionId]);

  const sessionClassification = useMemo(
    () =>
      classifySessionLifecycleState({
        dbStatus: selectedSession?.status,
        processState: matchingLive?.state ?? matchingProcessRun?.lifecycleState,
        liveActive: Boolean(matchingLive && (matchingLive.state === 'running' || matchingLive.state === 'starting')),
        exitCode: matchingLive?.exitCode ?? matchingProcessRun?.exitCode ?? selectedSession?.exitCode,
        terminationReason: sessionTerminationReason,
      }),
    [selectedSession, matchingLive, matchingProcessRun, sessionTerminationReason],
  );

  const shouldPollIncremental = useMemo(() => {
    if (!open || !desktop) return false;
    if (matchingLive && (matchingLive.state === 'running' || matchingLive.state === 'starting')) return true;
    if (selectedTask && (selectedTask.status === 'todo' || selectedTask.status === 'queued' || selectedTask.status === 'doing')) {
      return true;
    }
    if (selectedAgent && (selectedAgent.state === 'starting' || selectedAgent.state === 'working' || selectedAgent.state === 'waiting_approval')) {
      return true;
    }
    return false;
  }, [open, desktop, matchingLive, selectedTask, selectedAgent]);

  useEffect(() => {
    if (!shouldPollIncremental) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadSnapshot(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [shouldPollIncremental, loadSnapshot]);

  // Correlate events strictly by canonical identifiers (agentId / taskId / runId / sessionId).
  // Never silently mix unrelated cancelled tasks with a newer terminal session.
  const scopedEvents = useMemo(() => {
    if (showAllAgentEvents) return events;
    if (!activeSessionId && !selectedTask?.id) return events;
    return events.filter((ev) => {
      if (activeSessionId && ev.sessionId) return ev.sessionId === activeSessionId;
      if (selectedTask?.id && ev.taskId) return ev.taskId === selectedTask.id;
      if (matchingProcessRun?.id && ev.runId) return ev.runId === matchingProcessRun.id;
      return !ev.sessionId && !ev.taskId;
    });
  }, [events, activeSessionId, selectedTask, matchingProcessRun, showAllAgentEvents]);

  const toolEvents = useMemo(
    () =>
      scopedEvents.filter((ev) => {
        const lower = ev.eventType.toLowerCase();
        if (lower.startsWith('tool.') || lower.startsWith('command.') || lower.startsWith('mcp.') || lower.startsWith('file.')) {
          return true;
        }
        const parsed = safeParseJsonRecord(ev.payloadJson);
        return Boolean(parsed && ('tool' in parsed || 'toolName' in parsed || 'command' in parsed));
      }),
    [scopedEvents],
  );

  const scopedApprovals = useMemo(() => {
    return approvals.filter((req) => {
      if (selectedTask?.id && req.taskId && req.taskId !== selectedTask.id) return false;
      if (activeSessionId && req.sessionId && req.sessionId !== activeSessionId && !selectedTask?.id) return false;
      return true;
    });
  }, [approvals, selectedTask, activeSessionId]);

  const telemetry = useMemo(
    () =>
      extractTelemetrySummary({
        budgetProfileJson: selectedAgent?.budgetProfileJson,
        events: scopedEvents,
        resourceSummary: matchingProcessRun?.resourceSummary,
      }),
    [selectedAgent?.budgetProfileJson, scopedEvents, matchingProcessRun?.resourceSummary],
  );

  const verificationReport = useMemo(
    () => parseVerificationReport(selectedTask?.verificationJson),
    [selectedTask?.verificationJson],
  );

  const workspaceArtifacts = useMemo(() => {
    const fromTask = parseJsonStringArray(selectedTask?.artifactsJson);
    const fromVerify = verificationReport?.changedFiles ?? [];
    const fromEvents: string[] = [];
    for (const ev of scopedEvents) {
      const payload = safeParseJsonRecord(ev.payloadJson);
      if (!payload) continue;
      if (typeof payload.path === 'string') fromEvents.push(payload.path);
      if (Array.isArray(payload.changed_files)) {
        for (const f of payload.changed_files) {
          if (typeof f === 'string') fromEvents.push(f);
        }
      }
    }
    return Array.from(new Set([...fromVerify, ...fromTask, ...fromEvents]));
  }, [selectedTask?.artifactsJson, verificationReport?.changedFiles, scopedEvents]);

  const checkerReview = useMemo(
    () => parseCheckerReviewFromTask(selectedTask, teamTaskEvidenceJson),
    [selectedTask, teamTaskEvidenceJson],
  );

  interface GroupedOperationalAlert {
    key: string;
    severity: 'err' | 'warn';
    title: string;
    agentLabel: string;
    taskLabel: string;
    sessionLabel: string;
    occurredAt: string | null;
    reason: string;
    affectsCurrentWork: boolean;
    recovery: string;
    rawEvents: Array<{ seq: number; eventType: string; taskId: string | null; sessionId: string | null; payload: unknown }>;
  }

  const errorsAndRecovery = useMemo<GroupedOperationalAlert[]>(() => {
    const byKey = new Map<string, GroupedOperationalAlert>();
    const addOrMerge = (alert: GroupedOperationalAlert) => {
      const existing = byKey.get(alert.key);
      if (existing) {
        existing.rawEvents.push(...alert.rawEvents);
        if (!existing.occurredAt && alert.occurredAt) existing.occurredAt = alert.occurredAt;
      } else {
        byKey.set(alert.key, alert);
      }
    };

    const agentLabel = selectedAgent ? `${selectedAgent.displayName} (${selectedAgent.runtimeAdapter})` : selectedAgentId || 'Unassigned';
    const taskLabel = selectedTask ? `${selectedTask.title} [${selectedTask.status}]` : 'No task';
    const sessionLabel = selectedSession
      ? `${selectedSession.adapter} · ${selectedSession.id.slice(0, 10)}${selectedSession.processId ? ` (PID ${selectedSession.processId})` : ''}`
      : activeSessionId || 'No session';

    if (loadError) {
      addOrMerge({
        key: 'inspector:load_error',
        severity: 'err',
        title: 'Inspector could not load runtime data',
        agentLabel,
        taskLabel,
        sessionLabel,
        occurredAt: null,
        reason: loadError,
        affectsCurrentWork: true,
        recovery: 'Verify desktop SQLite state and click Refresh.',
        rawEvents: [],
      });
    }
    if (sessionMissing) {
      addOrMerge({
        key: `session:missing:${selectedSessionId}`,
        severity: 'warn',
        title: 'Selected session not found',
        agentLabel,
        taskLabel,
        sessionLabel: selectedSessionId,
        occurredAt: null,
        reason: `No live or persisted record exists for "${selectedSessionId}".`,
        affectsCurrentWork: false,
        recovery: 'Pick another session above or start a fresh one in Terminals & Sessions.',
        rawEvents: [],
      });
    }
    if (sessionClassification.kind === 'disconnected') {
      addOrMerge({
        key: `session:disconnected:${activeSessionId}`,
        severity: 'warn',
        title: 'Session disconnected after app restart or exit',
        agentLabel,
        taskLabel,
        sessionLabel,
        occurredAt: selectedSession?.startedAt ?? null,
        reason: 'SQLite marked the session active, but no live Rust supervisor process owns it.',
        affectsCurrentWork: false,
        recovery: 'Inspect the transcript or start a fresh session.',
        rawEvents: [],
      });
    }
    if (sessionClassification.kind === 'failed' || (matchingProcessRun?.errorCode && matchingProcessRun.errorCode.length > 0)) {
      const isReconciled = matchingProcessRun?.errorCode === 'reconciled_after_restart';
      const exitInfo = matchingProcessRun?.errorCode ?? `exit ${matchingProcessRun?.exitCode ?? selectedSession?.exitCode ?? 'unknown'}`;
      addOrMerge({
        key: `session:exit:${activeSessionId || matchingProcessRun?.id || 'unknown'}`,
        severity: isReconciled ? 'warn' : 'err',
        title: isReconciled
          ? 'Session interrupted across restart'
          : `Session exited abnormally (${exitInfo})`,
        agentLabel,
        taskLabel,
        sessionLabel,
        occurredAt: matchingProcessRun?.endedAt ?? selectedSession?.endedAt ?? null,
        reason: sessionTerminationReason
          ? `${exitInfo} · reason: ${sessionTerminationReason}`
          : isReconciled
            ? 'Previous desktop process closed before this session exited cleanly; final exit code is unavailable.'
            : `Process returned ${exitInfo}.`,
        affectsCurrentWork: Boolean(matchingLive),
        recovery: isReconciled
          ? 'Review saved terminal output or open a new session.'
          : 'Open Terminal History to inspect the CLI output (e.g., expired API key or crash) before relaunching.',
        rawEvents: [],
      });
    }
    if (telemetry.breakerTripped) {
      addOrMerge({
        key: `breaker:${selectedAgentId}`,
        severity: 'err',
        title: 'Safety circuit breaker tripped',
        agentLabel,
        taskLabel,
        sessionLabel,
        occurredAt: null,
        reason: telemetry.breakerReason ?? 'Budget or loop limit exceeded.',
        affectsCurrentWork: true,
        recovery: 'Review task scope and limits before retrying dispatch.',
        rawEvents: [],
      });
    }
    if (selectedAgent?.lastTransitionReason && (selectedAgent.state === 'failed' || selectedAgent.state === 'blocked')) {
      const isShellAdapterErr = selectedAgent.lastTransitionReason.toLowerCase().includes("'shell'");
      addOrMerge({
        key: `agent:reason:${selectedAgent.id}:${selectedAgent.lastTransitionReason}`,
        severity: 'warn',
        title: isShellAdapterErr
          ? 'Shell runtime was previously dispatched as a coding task'
          : `Agent is in '${selectedAgent.state}' state`,
        agentLabel,
        taskLabel,
        sessionLabel: 'Agent lifecycle',
        occurredAt: selectedAgent.updatedAt,
        reason: selectedAgent.lastTransitionReason,
        affectsCurrentWork: true,
        recovery: isShellAdapterErr
          ? 'Do not dispatch coding tasks to a shell-only console. Select a real coding CLI agent (OpenCode, Codex, Claude Code) or fix the agent adapter.'
          : 'Resolve the blocker first, then transition back to Ready.',
        rawEvents: [],
      });
    }
    if (selectedTask?.status === 'review') {
      addOrMerge({
        key: `task:review:${selectedTask.id}`,
        severity: 'warn',
        title: 'Task awaiting verification review',
        agentLabel,
        taskLabel,
        sessionLabel,
        occurredAt: selectedTask.updatedAt,
        reason: 'Verifier requires explicit evidence before marking Done.',
        affectsCurrentWork: true,
        recovery: 'Run Verifier or inspect the checker findings below.',
        rawEvents: [],
      });
    }

    for (const ev of scopedEvents) {
      if (!ev.eventType.endsWith('.failed') && ev.eventType !== 'agent.error') continue;
      const payload = safeParseJsonRecord(ev.payloadJson);
      // Legacy pre-fix cancelled task events were logged with event_type='task.failed' and toStatus='cancelled'.
      if (ev.eventType === 'task.failed' && String(payload?.toStatus ?? '').toLowerCase() === 'cancelled') {
        continue;
      }
      const msg =
        typeof payload?.reason === 'string'
          ? payload.reason
          : typeof payload?.resultSummary === 'string'
            ? payload.resultSummary
            : typeof payload?.error === 'string'
              ? payload.error
              : typeof payload?.message === 'string'
                ? payload.message
                : ev.eventType;
      const isCurrentTask = Boolean(selectedTask?.id && ev.taskId === selectedTask.id && selectedTask.status !== 'cancelled' && selectedTask.status !== 'done');
      const isCurrentSession = Boolean(activeSessionId && ev.sessionId === activeSessionId && matchingLive);
      addOrMerge({
        key: `event:${ev.taskId ?? ev.sessionId ?? ev.agentId}:${msg.slice(0, 80)}`,
        severity: 'err',
        title: ev.eventType === 'task.failed' ? 'Task execution failed' : ev.eventType === 'agent.failed' ? 'Agent runtime failed' : msg,
        agentLabel: ev.agentId || agentLabel,
        taskLabel: ev.taskId ? (tasks.find((t) => t.id === ev.taskId)?.title ? `${tasks.find((t) => t.id === ev.taskId)!.title} [${tasks.find((t) => t.id === ev.taskId)!.status}]` : ev.taskId) : 'No task',
        sessionLabel: ev.sessionId ? ev.sessionId.slice(0, 12) : 'No session',
        occurredAt: ev.occurredAt,
        reason: msg,
        affectsCurrentWork: isCurrentTask || isCurrentSession,
        recovery: msg.toLowerCase().includes("'shell'")
          ? 'Dispatch tasks only to a supported coding CLI agent (not a Shell Console).'
          : 'Inspect technical details below to verify the exact run and timestamp.',
        rawEvents: [{ seq: ev.seq, eventType: ev.eventType, taskId: ev.taskId ?? null, sessionId: ev.sessionId ?? null, payload: redactSensitivePayload(payload ?? ev.payloadJson) }],
      });
    }
    return Array.from(byKey.values()).slice(0, 8);
  }, [loadError, sessionMissing, selectedSessionId, activeSessionId, sessionClassification.kind, sessionTerminationReason, matchingProcessRun, matchingLive, selectedSession, telemetry.breakerTripped, telemetry.breakerReason, selectedAgent, selectedAgentId, selectedTask, scopedEvents, tasks]);

  if (!open) return null;

  const handleApprovalDecision = async (req: ApprovalRequestRecord, decision: 'approved' | 'denied') => {
    setBusyAction(`approval:${req.id}`);
    try {
      await decideApproval(req.id, decision, {
        decidedBy: 'desktop_operator',
        expectedActionDigest: req.actionDigest,
      });
      onNotify?.(`Approval ${decision}: ${req.actionType}`);
      await loadSnapshot(false);
      await onRefreshWorkspace?.();
    } catch (err) {
      onNotify?.(`Approval action failed: ${String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyTask = async () => {
    if (!selectedTask) return;
    setBusyAction(`verify:${selectedTask.id}`);
    try {
      const res = await verifyOrchestratorTask(selectedTask.id, { requireTests: false });
      onNotify?.(`Verifier result: ${res.task.status} (${res.verification.passed ? 'passed' : 'review/failed'})`);
      await loadSnapshot(false);
      await onRefreshWorkspace?.();
    } catch (err) {
      onNotify?.(`Verification failed: ${String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const sessionTone = stateBadgeStyle(statusKind(sessionClassification.kind === 'live' ? 'running' : sessionClassification.kind));
  const selectedHierarchy = hierarchies.find((h) => h.agentId === selectedAgent?.id) ?? null;
  const adapterInstall = selectedAgent
    ? runtimes.find((r) => r.adapterId === selectedAgent.runtimeAdapter) ?? null
    : null;
  const allowedMcpIds = parseJsonStringArray(capProfile?.allowedMcpServersJson);
  const allowedSkillIds = parseJsonStringArray(capProfile?.allowedSkillsJson);

  const handleRequestCheckerReview = async () => {
    if (!selectedTask || !desktop) return;
    setBusyAction(`review:${selectedTask.id}`);
    try {
      const res = await requestIndependentTaskReview(selectedTask.id, {
        requestedByAgentId: selectedHierarchy?.rootAgentId ?? 'agent-ceo-root',
        workspaceRoot: selectedTask.projectWorkspace || selectedAgent?.workspaceRoot || undefined,
      });
      onNotify?.(`Independent checker verdict: ${res.review.verdict}`);
      await loadSnapshot(false);
      await onRefreshWorkspace?.();
    } catch (err) {
      onNotify?.(formatIpcError(err, 'Independent review failed.'));
    } finally {
      setBusyAction(null);
    }
  };

  const sheetContent = (
      <main
        aria-label="Operational Inspector"
        className={embedded ? 'flex-1 min-h-0 overflow-y-auto scroll-thin p-4' : 'export-sheet scroll-thin'}
        data-testid={embedded ? 'agent-inspector-modal' : undefined}
        style={
          embedded
            ? { background: 'var(--bg)' }
            : {
                width: 'min(1080px, 95vw)',
                maxHeight: '90vh',
                overflowY: 'auto',
                background: 'rgba(20, 17, 16, 0.96)',
              }
        }
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Context Switchers */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-md flex items-center justify-center text-xs" style={{ background: 'rgba(212, 98, 43, 0.16)', color: 'var(--accent)' }}>
              <i className="fa-solid fa-magnifying-glass-chart" />
            </span>
            <div>
              <h2 className="text-sm font-bold" style={{ color: 'var(--charcoal)' }}>
                Operational Inspector
              </h2>
              <div className="text-[11px] flex items-center gap-2" style={{ color: 'var(--charcoal-3)' }}>
                <span>
                  {syncState === 'syncing'
                    ? 'Refreshing runtime state…'
                    : syncState === 'error'
                      ? 'Snapshot error — click Refresh to retry'
                      : shouldPollIncremental
                        ? 'Live (2.5s updates)'
                        : 'Snapshot up to date (paused when idle)'}
                </span>
                {syncState === 'syncing' && loading && <span style={{ color: 'var(--accent)' }}>• Syncing…</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onFocusEmployeeInOffice && selectedAgent && resolveLinkedEmployee(selectedAgent, placedItems) && (
              <button
                type="button"
                className="btn text-[11px] py-1 px-2.5"
                data-testid="inspector-focus-office-btn"
                onClick={() => onFocusEmployeeInOffice(selectedAgent.id)}
              >
                <i className="fa-solid fa-location-dot mr-1" /> Locate Desk
              </button>
            )}
            {onOpenTerminal && selectedAgent && (
              <button
                type="button"
                className="btn text-[11px] py-1 px-2.5"
                data-testid="inspector-open-terminal-btn"
                onClick={() =>
                  onOpenTerminal({
                    id: selectedAgent.id,
                    name: selectedAgent.displayName,
                    harness: selectedAgent.runtimeAdapter,
                    model: selectedAgent.modelPreference ?? undefined,
                    sessionId: selectedSession?.id ?? undefined,
                  })
                }
              >
                <i className="fa-solid fa-terminal mr-1" /> Open Terminal
              </button>
            )}
            <button
              type="button"
              className="btn text-[11px] py-1 px-2.5"
              data-testid="inspector-refresh-btn"
              onClick={() => {
                void loadSnapshot(false);
                if (desktop) void probeCliRuntimes().then((rtRows) => setRuntimes(rtRows)).catch(() => undefined);
              }}
              disabled={!desktop || loading}
            >
              <i className="fa-solid fa-rotate mr-1" /> Refresh
            </button>
            <button
              type="button"
              className="btn text-[11px] py-1 px-2"
              aria-label="Close inspector"
              data-testid="inspector-close-btn"
              onClick={onClose}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {/* Unlinked Floor Employee Notice */}
        {unlinkedDeskEmployee && !selectedAgent && (
          <div
            data-testid="inspector-unlinked-employee-banner"
            className="mb-3 rounded border px-3 py-2 text-[11px]"
            style={{
              borderColor: 'rgba(148,163,184,0.35)',
              background: 'rgba(148,163,184,0.08)',
              color: 'var(--charcoal)',
            }}
          >
            <div className="font-semibold">
              Office employee &ldquo;{unlinkedDeskEmployee.config?.name || unlinkedDeskEmployee.name}&rdquo; is not linked to a persistent runtime agent.
            </div>
            <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
              Visual office seats without a linked SQLite agent cannot run coding CLIs or hold execution telemetry. Return to the Office panel or open Agents Workbench to link this seat, or choose an existing agent below.
            </div>
          </div>
        )}

        {/* Context Selector Bar */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
          <div className="glass-card p-2">
            <label htmlFor="inspector-agent-context" className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Agent Context
            </label>
            <select
              id="inspector-agent-context"
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-agent-select"
              value={selectedAgentId}
              onChange={(e) => {
                setSelectedAgentId(e.target.value);
                setSelectedSessionId('');
                maxSeqRef.current = 0;
              }}
            >
              <option value="">All / Unfiltered</option>
              {agents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.displayName} ({ag.state})
                </option>
              ))}
            </select>
          </div>

          <div className="glass-card p-2">
            <label htmlFor="inspector-task-context" className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Task Context
            </label>
            <select
              id="inspector-task-context"
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-task-select"
              value={selectedTask?.id ?? ''}
              onChange={(e) => setSelectedTaskId(e.target.value)}
            >
              <option value="">No task selected</option>
              {agentTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} [{t.status}]
                </option>
              ))}
            </select>
          </div>

          <div className="glass-card p-2">
            <label htmlFor="inspector-session-context" className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Session Context
            </label>
            <select
              id="inspector-session-context"
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-session-select"
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
            >
              <option value="">{sessions.length === 0 ? 'No persisted sessions' : 'Latest session'}</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.adapter} · {s.status} ({s.id.slice(0, 8)})
                </option>
              ))}
            </select>
          </div>
        </div>

        {!desktop && (
          <div className="glass-card p-3 mb-3 text-xs" data-testid="inspector-browser-notice" style={{ borderColor: 'rgba(212, 98, 43, 0.35)', color: '#fb923c' }}>
            Running in browser preview mode: live SQLite events, ConPTY process runs, and ACP approvals require the native Tauri desktop build. Below shows empty/unavailable truth without fabricated telemetry.
          </div>
        )}

        {/* 6 Canonical State Dimensions — Never conflate agent, process, task, session, ACP, or checker states */}
        <div
          data-testid="inspector-state-dimensions"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-3 text-[10.5px]"
        >
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Agent</div>
            <div className="font-semibold capitalize truncate">{selectedAgent?.state ?? 'None'}</div>
          </div>
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Process</div>
            <div className="font-semibold capitalize truncate">
              {matchingLive ? `${matchingLive.state} (${matchingLive.pid})` : matchingProcessRun ? `${matchingProcessRun.lifecycleState}${matchingProcessRun.exitCode !== null ? ` · ${matchingProcessRun.exitCode}` : ''}` : 'None'}
            </div>
          </div>
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Task</div>
            <div className="font-semibold capitalize truncate">{selectedTask?.status ?? 'None'}</div>
          </div>
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Session</div>
            <div className="font-semibold truncate">{sessionClassification.label}</div>
          </div>
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>ACP</div>
            <div className="font-semibold truncate">
              {selectedSession?.transportMode === 'acp' || selectedSession?.transportMode === 'stdio_structured'
                ? matchingLive ? 'Connected' : 'Disconnected'
                : 'Not ACP'}
            </div>
          </div>
          <div className="glass-card p-2">
            <div className="text-[9px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Checker</div>
            <div className="font-semibold truncate">{checkerReview ? checkerReview.verdict : verificationReport ? (verificationReport.passed ? 'PASS' : 'FAIL') : 'Not Run'}</div>
          </div>
        </div>

        {(errorsAndRecovery.length > 0 || selectedTask?.status === 'awaiting_approval') && (
          <div
            data-testid="inspector-priority-alerts"
            role="alert"
            className="glass-card p-3 mb-3 border space-y-2 text-xs"
            style={{
              borderColor: errorsAndRecovery.some((e) => e.severity === 'err')
                ? 'rgba(239,68,68,0.45)'
                : 'rgba(245,158,11,0.45)',
              background: errorsAndRecovery.some((e) => e.severity === 'err')
                ? 'rgba(239,68,68,0.08)'
                : 'rgba(245,158,11,0.08)',
            }}
          >
            <div className="font-semibold flex items-center justify-between gap-2" style={{ color: errorsAndRecovery.some((e) => e.severity === 'err') ? '#fca5a5' : '#fde68a' }}>
              <span>
                <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                {selectedTask?.status === 'awaiting_approval'
                  ? 'Human Approval Gate Pending'
                  : `${errorsAndRecovery.length} Operational Alert(s) (Grouped by Incident)`}
              </span>
              <span className="text-[10px] font-mono">
                {errorsAndRecovery.some((e) => e.affectsCurrentWork) ? 'Affects Current Work' : 'Historical Only'}
              </span>
            </div>
            <div className="space-y-1.5">
              {errorsAndRecovery.map((item) => {
                const openDiag = Boolean(expandedAlertIds[item.key]);
                return (
                  <div
                    key={item.key}
                    className="rounded border p-2 text-[11px] space-y-1"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.28)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold" style={{ color: item.severity === 'err' ? '#fca5a5' : '#fde68a' }}>
                        {item.title}
                        {item.rawEvents.length > 1 ? ` (${item.rawEvents.length} events)` : ''}
                      </span>
                      <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white/5" style={{ color: item.affectsCurrentWork ? '#fdba74' : 'var(--charcoal-3)' }}>
                        {item.affectsCurrentWork ? 'Current' : 'Historical'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      Agent: {item.agentLabel} · Task: {item.taskLabel} · Session: {item.sessionLabel}
                      {item.occurredAt ? ` · ${shortTimestamp(item.occurredAt)}` : ''}
                    </div>
                    <div style={{ color: 'var(--charcoal-2)' }}>Reason: {item.reason}</div>
                    <div className="text-[10.5px]" style={{ color: '#86efac' }}>Next step: {item.recovery}</div>
                    {item.rawEvents.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setExpandedAlertIds((p) => ({ ...p, [item.key]: !p[item.key] }))}
                          className="text-[10px] underline bg-transparent border-0 p-0 cursor-pointer"
                          style={{ color: '#fb923c' }}
                        >
                          {openDiag ? 'Hide technical diagnostics' : 'Technical diagnostics'}
                        </button>
                        {openDiag && (
                          <pre className="p-2 rounded bg-black/50 text-[9.5px] font-mono overflow-x-auto max-h-36" style={{ color: 'var(--charcoal-2)' }}>
                            {JSON.stringify(item.rawEvents, null, 2)}
                          </pre>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 11 Progressive-Disclosure Operational Sections (Core open first, Technical details collapsed) */}
        <div className="space-y-2.5" data-testid="inspector-sections-container">
          {/* 1. Operational Summary (Identity, Status, Project, Task & CLI) */}
          <CollapsibleInspectorSection
            id="identity"
            title="1. Operational Summary (Identity, Status, Project & CLI)"
            badge={selectedAgent ? selectedAgent.state : 'No Agent'}
            badgeTone={statusKind(selectedAgent?.state ?? selectedTask?.status)}
            icon="fa-id-badge"
            defaultOpen
          >
            <div data-testid="inspector-overview-section">
              {selectedAgent ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  <div className="space-y-1">
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Name / Role</span>
                      <span className="font-semibold text-right" style={{ color: 'var(--charcoal)' }}>
                        {selectedAgent.displayName} ({selectedAgent.role})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Department / Goal</span>
                      <span className="truncate text-right" style={{ color: 'var(--charcoal-2)' }}>
                        {selectedAgent.department || 'Unassigned'}
                        {selectedAgent.goal ? ` · ${selectedAgent.goal}` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Hierarchy Link</span>
                      <span className="font-mono" style={{ color: 'var(--charcoal-2)' }}>
                        {selectedHierarchy?.isRoot
                          ? 'Root CEO'
                          : selectedHierarchy?.parentAgentId
                            ? `Parent: ${selectedHierarchy.parentAgentId}`
                            : 'Top-level agent'}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Project / Workspace</span>
                      <span className="font-mono truncate text-right" title={selectedAgent.workspaceRoot || ''} style={{ color: '#86efac' }}>
                        {selectedAgent.workspaceRoot || 'Not assigned'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Adapter / Model</span>
                      <span className="flex items-center gap-1.5" style={{ color: 'var(--charcoal)' }}>
                        <ProviderLogo providerKey={selectedAgent.runtimeAdapter} size={13} fallbackIconClass="fa-terminal" fallbackColor="var(--charcoal-3)" />
                        <span>{selectedAgent.runtimeAdapter} · {selectedAgent.modelPreference || 'CLI Auto / Default'}</span>
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Current Task</span>
                      <span className="truncate text-right" style={{ color: selectedTask ? '#fdba74' : 'var(--charcoal-3)' }}>
                        {selectedTask ? `${selectedTask.title} (${selectedTask.status})` : 'Idle'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Policy / Isolation</span>
                      <span style={{ color: 'var(--charcoal)' }}>
                        {parsePolicyProfileName(selectedAgent.policyProfileJson)} · {formatIsolationBadge(selectedAgent.isolationMode)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Last Transition</span>
                      <span style={{ color: 'var(--charcoal-2)' }}>
                        {selectedAgent.lastTransitionReason || 'None recorded'} ({shortTimestamp(selectedAgent.updatedAt)})
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs py-1" style={{ color: 'var(--charcoal-3)' }}>
                  No persistent runtime agent selected or registered yet.
                </div>
              )}
            </div>
          </CollapsibleInspectorSection>

          {/* 2. Runtime & Adapter Controls */}
          <CollapsibleInspectorSection
            id="runtime"
            title="2. Runtime & Adapter Controls"
            badge={sessionClassification.label}
            badgeTone={statusKind(sessionClassification.kind === 'live' ? 'running' : sessionClassification.kind)}
            icon="fa-microchip"
            defaultOpen
          >
            <div data-testid="inspector-session-section" className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  className="text-[10px] px-2 py-0.5 rounded border font-medium"
                  data-testid="inspector-session-status-badge"
                  style={{ background: sessionTone.bg, color: sessionTone.color, borderColor: sessionTone.border }}
                >
                  {sessionClassification.label}
                </span>
                <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  CLI Install: {adapterInstall ? `${adapterInstall.installationState}${adapterInstall.version ? ` v${adapterInstall.version}` : ''}` : selectedAgent?.runtimeAdapter === 'gateway_api' ? 'HTTP Gateway' : 'Not probed'}
                </span>
              </div>

              {selectedSession || matchingLive || matchingProcessRun ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>Session / Adapter</span>
                    <span className="font-mono" style={{ color: 'var(--charcoal)' }}>
                      {(selectedSession?.id ?? matchingLive?.sessionId ?? 'unknown').slice(0, 12)} · {selectedSession?.adapter ?? matchingLive?.adapterId ?? matchingProcessRun?.adapterId}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>PID / Exit</span>
                    <span className="font-mono" style={{ color: 'var(--charcoal)' }}>
                      {matchingLive?.pid ?? matchingProcessRun?.processId ?? selectedSession?.processId ?? 'None'} / {(matchingLive?.exitCode ?? matchingProcessRun?.exitCode ?? selectedSession?.exitCode) ?? 'Unknown'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>Transport / Auth</span>
                    <span style={{ color: 'var(--charcoal)' }}>
                      {selectedSession?.transportMode ?? matchingLive?.transportMode ?? matchingProcessRun?.transportMode ?? 'Unknown'} · {selectedSession?.authMode ?? 'Unknown'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>Started → Ended</span>
                    <span style={{ color: 'var(--charcoal-2)' }}>
                      {shortTimestamp(selectedSession?.startedAt ?? matchingLive?.startedAt)} → {selectedSession?.endedAt ? shortTimestamp(selectedSession.endedAt) : matchingLive ? 'Active' : 'Unknown'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-xs py-1" data-testid="inspector-no-session-msg" style={{ color: 'var(--charcoal-3)' }}>
                  {sessionMissing
                    ? `Session ${selectedSessionId} is missing or stale.`
                    : 'No supervised runtime session recorded for this context yet.'}
                </div>
              )}

              {/* Honest Adapter-Gated Controls */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <button
                  type="button"
                  className="btn text-[10.5px] py-0.5 px-2 disabled:opacity-40"
                  disabled={!desktop || !matchingLive || busyAction !== null}
                  title={matchingLive ? 'Send Ctrl+C interrupt' : 'Requires an active supervised process'}
                  onClick={() => {
                    if (!matchingLive) return;
                    setBusyAction('interrupt');
                    void interruptSupervisedProcess({ sessionId: matchingLive.sessionId })
                      .then(() => loadSnapshot(false))
                      .finally(() => setBusyAction(null));
                  }}
                >
                  Interrupt
                </button>
                <button
                  type="button"
                  className="btn text-[10.5px] py-0.5 px-2 disabled:opacity-40"
                  disabled={!desktop || !matchingLive || busyAction !== null}
                  title={matchingLive ? 'Terminate process tree' : 'Requires an active supervised process'}
                  onClick={() => {
                    if (!matchingLive) return;
                    setBusyAction('stop');
                    void terminateSupervisedProcess({ sessionId: matchingLive.sessionId })
                      .then(() => loadSnapshot(false))
                      .finally(() => setBusyAction(null));
                  }}
                >
                  Stop Tree
                </button>
                <button
                  type="button"
                  className="btn text-[10.5px] py-0.5 px-2 disabled:opacity-40"
                  disabled={
                    !desktop ||
                    !selectedAgent ||
                    selectedAgent.state === 'ready' ||
                    Boolean(matchingLive) ||
                    (selectedAgent.runtimeAdapter.toLowerCase() === 'shell' && selectedAgent.role === 'coding_agent') ||
                    busyAction !== null
                  }
                  title={
                    matchingLive
                      ? `Process PID ${matchingLive.pid} is still live — stop it before resetting Ready.`
                      : selectedAgent?.runtimeAdapter.toLowerCase() === 'shell' && selectedAgent.role === 'coding_agent'
                        ? 'Shell-only adapter cannot be marked Ready as a coding agent. Correct its runtime adapter first.'
                        : 'Reset stale or resolved failed state back to Ready (preserves config, tasks, and history).'
                  }
                  onClick={() => {
                    if (!selectedAgent) return;
                    setBusyAction('ready');
                    void transitionRuntimeAgent(selectedAgent.id, 'ready', 'inspector_reset')
                      .then(() => onRefreshWorkspace?.())
                      .then(() => loadSnapshot(false))
                      .finally(() => setBusyAction(null));
                  }}
                >
                  Reset Ready
                </button>
                <button
                  type="button"
                  disabled
                  className="btn text-[10.5px] py-0.5 px-2 opacity-40 cursor-not-allowed"
                  title="Mid-turn pause/resume is not exposed by the active CLI/Gateway supervisor adapter"
                >
                  Pause / Resume (Unsupported)
                </button>
              </div>
            </div>
          </CollapsibleInspectorSection>

          {/* 3. Terminal Preview & Anchors */}
          <CollapsibleInspectorSection
            id="terminal"
            title="3. Terminal Preview & Anchors"
            badge={activeSessionId ? activeSessionId.slice(0, 10) : 'Idle'}
            icon="fa-terminal"
            defaultOpen={Boolean(terminalTail || matchingLive)}
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                <span>Anchor: {selectedAgent?.id ?? 'none'} + {activeSessionId || 'no-session'}</span>
                {onOpenTerminal && selectedAgent && (
                  <button
                    type="button"
                    className="btn btn-primary text-[10px] py-0.5 px-2"
                    onClick={() =>
                      onOpenTerminal({
                        id: selectedAgent.id,
                        name: selectedAgent.displayName,
                        harness: selectedAgent.runtimeAdapter,
                        model: selectedAgent.modelPreference ?? undefined,
                        sessionId: activeSessionId || undefined,
                      })
                    }
                  >
                    Open Interactive Terminal
                  </button>
                )}
              </div>
              {terminalTail ? (
                <pre className="p-2 rounded text-[10px] font-mono max-h-40 overflow-auto scroll-thin" style={{ background: 'rgba(0,0,0,0.4)', color: 'var(--charcoal-2)' }}>
                  {terminalTail}
                </pre>
              ) : (
                <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  No persisted terminal stream output captured yet for this session.
                </div>
              )}
            </div>
          </CollapsibleInspectorSection>

          {/* 4. Tasks, Handoff, Verification & Checker Review */}
          <CollapsibleInspectorSection
            id="tasks"
            title="4. Tasks, Handoff, Verifier & Independent Checker"
            badge={selectedTask?.status ?? 'No Task'}
            badgeTone={statusKind(selectedTask?.status)}
            icon="fa-list-check"
            defaultOpen
          >
            <div className="space-y-3">
              <div data-testid="inspector-task-section">
                {selectedTask ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-semibold" style={{ color: 'var(--charcoal)' }}>{selectedTask.title}</span>
                      <StatusPill value={selectedTask.status} />
                    </div>
                    {selectedTask.description && (
                      <div className="text-[11px] whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                        {selectedTask.description}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                      <span>Mode: <strong style={{ color: '#d8b4fe' }}>{selectedTask.executionMode || 'direct'}</strong></span>
                      <span>Priority: <strong style={{ color: 'var(--charcoal)' }}>{selectedTask.priority}</strong></span>
                      <span>Task ID: <code className="font-mono">{selectedTask.id}</code></span>
                      {selectedTask.parentTaskId && <span>Parent: <code className="font-mono">{selectedTask.parentTaskId}</code></span>}
                    </div>
                    <div className="rounded p-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                      <div className="text-[10px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>Acceptance Criteria</div>
                      <div style={{ color: 'var(--charcoal-2)' }}>{selectedTask.acceptanceCriteria || 'None specified'}</div>
                    </div>
                    {selectedTask.resultSummary && (
                      <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                        Worker Output: {selectedTask.resultSummary}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs py-1" style={{ color: 'var(--charcoal-3)' }}>
                    No task selected for inspection.
                  </div>
                )}
              </div>

              <div data-testid="inspector-verification-section" className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                    Completion Verification &amp; Checker Findings
                  </span>
                  {selectedTask && desktop && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className="btn text-[10px] py-0.5 px-2"
                        data-testid="inspector-run-checker-btn"
                        disabled={busyAction !== null}
                        onClick={() => void handleRequestCheckerReview()}
                      >
                        {busyAction === `review:${selectedTask.id}` ? 'Checking…' : 'Independent Checker Review'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary text-[10px] py-0.5 px-2"
                        data-testid="inspector-run-verifier-btn"
                        disabled={busyAction !== null}
                        onClick={() => void handleVerifyTask()}
                      >
                        {busyAction === `verify:${selectedTask.id}` ? 'Verifying…' : 'Run Verifier'}
                      </button>
                    </div>
                  )}
                </div>

                {checkerReview && (
                  <div className="rounded border p-2 space-y-1 text-[11px]" style={{ borderColor: 'rgba(168,85,247,0.35)', background: 'rgba(168,85,247,0.06)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Independent Reviewer ({checkerReview.reviewerAgentId || checkerReview.roleProfileId}, Read-Only)</span>
                      <StatusPill value={checkerReview.verdict} tone={checkerReview.verdict === 'PASS' ? 'ok' : 'err'} />
                    </div>
                    {checkerReview.summary && <div style={{ color: 'var(--charcoal-2)' }}>{checkerReview.summary}</div>}
                    {checkerReview.findings.length > 0 && (
                      <ul className="list-disc pl-4 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                        {checkerReview.findings.map((f, i) => <li key={i}>{f}</li>)}
                      </ul>
                    )}
                  </div>
                )}

                {verificationReport ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex flex-wrap gap-2">
                      <span className="px-2 py-0.5 rounded border text-[10px]" style={stateBadgeStyle(verificationReport.passed ? 'ok' : 'warn')}>
                        Recommended: {verificationReport.recommendedStatus}
                      </span>
                      <span style={{ color: 'var(--charcoal-2)' }}>
                        Exit OK: {String(verificationReport.exitOk)} · Tests Ran: {String(verificationReport.testsExecuted)}
                        {verificationReport.testExitCode !== null ? ` (code ${verificationReport.testExitCode})` : ''}
                      </span>
                    </div>
                    {verificationReport.reasons.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5" style={{ color: 'var(--charcoal-2)' }}>
                        {verificationReport.reasons.map((reason, i) => <li key={i}>{reason}</li>)}
                      </ul>
                    )}
                    {verificationReport.testOutputTail && (
                      <pre className="p-1.5 rounded text-[10px] font-mono max-h-24 overflow-auto" style={{ background: 'rgba(0,0,0,0.35)', color: 'var(--charcoal-3)' }}>
                        {verificationReport.testOutputTail}
                      </pre>
                    )}
                  </div>
                ) : (
                  <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                    No completion verification evidence recorded yet for {selectedTask ? `"${selectedTask.title}"` : 'this context'}.
                  </div>
                )}
              </div>

              {/* Single-Use Approvals */}
              <div data-testid="inspector-approvals-section" className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                  Approval Requests ({scopedApprovals.length})
                </div>
                {scopedApprovals.length === 0 ? (
                  <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                    No single-use approval requests recorded for this context.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto scroll-thin text-[11px]">
                    {scopedApprovals.map((req) => {
                      const targets = extractTargetPaths(req.targetPathsJson);
                      return (
                        <div key={req.id} className="rounded p-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-semibold" style={{ color: 'var(--charcoal)' }}>{req.actionType} ({req.riskClass})</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded border" style={stateBadgeStyle(statusKind(req.decision))}>
                              {req.decision}
                            </span>
                          </div>
                          <div className="text-[11px] mb-1" style={{ color: 'var(--charcoal-2)' }}>{req.requestSummary}</div>
                          <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                            Digest: {req.actionDigest.slice(0, 12)} · {req.consumedAt ? `Consumed ${shortTimestamp(req.consumedAt)}` : `Expires ${shortTimestamp(req.expiresAt)}`}
                            {targets.length > 0 ? ` · Paths: ${targets.join(', ')}` : ''}
                          </div>
                          {req.decision === 'pending' && desktop && (
                            <div className="flex gap-2 mt-1.5">
                              <button
                                type="button"
                                className="btn btn-primary text-[10px] py-0.5 px-2"
                                data-testid={`inspector-approve-${req.id}`}
                                disabled={busyAction !== null}
                                onClick={() => void handleApprovalDecision(req, 'approved')}
                              >
                                Approve (Single-Use)
                              </button>
                              <button
                                type="button"
                                className="btn text-[10px] py-0.5 px-2"
                                data-testid={`inspector-deny-${req.id}`}
                                disabled={busyAction !== null}
                                onClick={() => void handleApprovalDecision(req, 'denied')}
                              >
                                Deny
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </CollapsibleInspectorSection>

          {/* 5. Execution Event Timeline & Errors */}
          <CollapsibleInspectorSection
            id="timeline"
            title={`5. Execution Event Timeline (${scopedEvents.length}) & Errors`}
            badge={errorsAndRecovery.length > 0 ? `${errorsAndRecovery.length} alerts` : '0 alerts'}
            badgeTone={errorsAndRecovery.length > 0 ? 'err' : 'ok'}
            icon="fa-timeline"
            defaultOpen={errorsAndRecovery.length > 0}
          >
            <div className="space-y-2.5">
              <div className="rounded border p-2" data-testid="inspector-errors-section" style={{ borderColor: errorsAndRecovery.length > 0 ? 'rgba(239,68,68,0.35)' : 'var(--line-soft)' }}>
                <div className="flex items-center justify-between gap-2 mb-1.5 text-[10px]">
                  <span style={{ color: 'var(--charcoal-3)' }}>
                    {showAllAgentEvents ? 'Showing all events for this agent' : 'Scoped strictly to selected session/task'}
                  </span>
                  <label className="flex items-center gap-1 cursor-pointer select-none" style={{ color: 'var(--charcoal-2)' }}>
                    <input
                      type="checkbox"
                      checked={showAllAgentEvents}
                      onChange={(e) => setShowAllAgentEvents(e.target.checked)}
                    />
                    Show all agent events
                  </label>
                </div>
                {errorsAndRecovery.length === 0 ? (
                  <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                    No active runtime errors, circuit breaker trips, or missing session anomalies reported.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {errorsAndRecovery.map((item) => (
                      <div key={item.key} className="text-[11px] rounded px-2 py-1" style={{ background: 'rgba(255,255,255,0.03)' }}>
                        <div style={{ color: item.severity === 'err' ? '#fca5a5' : '#fdba74' }}>{item.title} — {item.reason}</div>
                        <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>Recovery: {item.recovery}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div data-testid="inspector-timeline-section">
                {scopedEvents.length === 0 ? (
                  <div className="text-xs py-1" style={{ color: 'var(--charcoal-3)' }}>
                    No execution events recorded for this context.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-56 overflow-y-auto scroll-thin">
                    {scopedEvents.map((ev) => {
                      const isOpen = Boolean(expandedEventIds[ev.eventId]);
                      const safePayload = isOpen ? redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? ev.payloadJson) : null;
                      return (
                        <div key={ev.eventId} className="rounded px-2 py-1 text-[11px]" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>#{ev.seq}</span>
                              <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{shortTimestamp(ev.occurredAt)}</span>
                              <span className="font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{ev.eventType}</span>
                              <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>({ev.source})</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedEventIds((prev) => ({
                                  ...prev,
                                  [ev.eventId]: !prev[ev.eventId],
                                }))
                              }
                              className="text-[10px] underline shrink-0"
                              style={{ color: '#fb923c' }}
                            >
                              {isOpen ? 'Hide' : 'Payload'}
                            </button>
                          </div>
                          {isOpen && (
                            <pre className="mt-1 p-1.5 rounded text-[10px] font-mono overflow-x-auto" style={{ background: 'rgba(0,0,0,0.45)', color: 'var(--charcoal-2)' }}>
                              {typeof safePayload === 'string' ? safePayload : JSON.stringify(safePayload, null, 2)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </CollapsibleInspectorSection>

          <div className="pt-2 border-t text-[10px] font-mono uppercase tracking-wider" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
            Advanced Diagnostics &amp; Configuration
          </div>

          {/* 6. Tool Activity */}
          <CollapsibleInspectorSection
            id="tools"
            title={`6. Tool Activity (${toolEvents.length})`}
            icon="fa-wrench"
            badge={String(toolEvents.length)}
            defaultOpen={false}
          >
            <div data-testid="inspector-tools-section">
              {toolEvents.length === 0 ? (
                <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                  No tool call activity recorded in runtime events.
                </div>
              ) : (
                <div className="space-y-1 max-h-44 overflow-y-auto scroll-thin text-[11px]">
                  {toolEvents.map((ev) => {
                    const parsed = redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? {}) as Record<string, unknown>;
                    const label = String(parsed.toolName ?? parsed.tool ?? parsed.command ?? ev.eventType);
                    const decision = typeof parsed.decision === 'string' ? parsed.decision : null;
                    return (
                      <div key={ev.eventId} className="rounded p-1.5 border space-y-0.5" style={{ borderColor: 'var(--line-soft)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{label}</span>
                          <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                            {decision ? `${decision} · ` : ''}{ev.eventType} · {shortTimestamp(ev.occurredAt)}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono truncate opacity-75">{JSON.stringify(parsed)}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CollapsibleInspectorSection>

          {/* 7. Capabilities & Exact Permission Scopes */}
          <CollapsibleInspectorSection
            id="capabilities"
            title="7. Capabilities, MCPs & Skills"
            badge={`${allowedMcpIds.length} MCP · ${allowedSkillIds.length} Skills`}
            icon="fa-shield-halved"
            defaultOpen={false}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
              <div className="rounded border p-2 space-y-1" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">MCP Servers ({mcpServers.length})</div>
                {mcpServers.length === 0 ? (
                  <div style={{ color: 'var(--charcoal-3)' }}>None configured.</div>
                ) : (
                  mcpServers.map((s) => (
                    <div key={s.id} className="flex justify-between gap-2 text-[10.5px] font-mono">
                      <span className="truncate">{s.displayName}</span>
                      <span>{allowedMcpIds.includes(s.id) ? 'Assigned' : s.connectionState}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="rounded border p-2 space-y-1" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">
                  Skills ({skillsList.length}) · Grants ({capPermissions?.grants.length ?? 0})
                </div>
                {allowedSkillIds.length > 0 ? (
                  <div className="text-[10.5px] font-mono">Allowed: {allowedSkillIds.join(', ')}</div>
                ) : (
                  <div style={{ color: 'var(--charcoal-3)' }}>No explicit agent skill overrides set.</div>
                )}
                {capPermissions?.grants.slice(0, 5).map((g) => (
                  <div key={g.id} className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                    {g.capabilityId} [{g.riskCeiling}{g.revokedAt ? ' · revoked' : ''}]
                  </div>
                ))}
              </div>
            </div>
          </CollapsibleInspectorSection>

          {/* 8. Memory */}
          <CollapsibleInspectorSection
            id="memory"
            title={`8. Retrieved Memory (${memoryHits.length})`}
            icon="fa-database"
            badge={String(memoryHits.length)}
            badgeTone="ai"
            defaultOpen={false}
          >
            {memoryHits.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No curated private, project, or shared memories recorded for this agent context.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto scroll-thin text-[11px]">
                {memoryHits.map((m) => (
                  <div key={m.memory.id} className="rounded border p-2 space-y-0.5" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">{m.memory.title}</span>
                      <StatusPill value={m.memory.scopeType} tone="ai" />
                    </div>
                    <div className="text-[10.5px] line-clamp-2" style={{ color: 'var(--charcoal-2)' }}>
                      {m.memory.content}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CollapsibleInspectorSection>

          {/* 9. Subagents */}
          <CollapsibleInspectorSection
            id="subagents"
            title={`9. Child Subagents (${childActivations.length})`}
            icon="fa-people-arrows"
            badge={String(childActivations.length)}
            defaultOpen={false}
          >
            {childActivations.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No child subagent activations spawned by this agent.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto scroll-thin text-[11px]">
                {childActivations.map((act) => (
                  <div key={act.activationId} className="rounded border p-2 flex items-center justify-between gap-2" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="min-w-0">
                      <div className="font-mono font-semibold truncate">
                        {act.childAgentId} ({act.roleProfileId || 'worker'})
                      </div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        Task: {act.taskId || 'none'} · Adapter: {act.providerAdapter}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <StatusPill value={act.status} />
                      {['running', 'spawning', 'queued'].includes(act.status) && desktop && (
                        <button
                          type="button"
                          className="btn text-[10px] py-0.5 px-1.5"
                          onClick={() => void cancelSubagentActivation(act.activationId).then(() => loadSnapshot(false))}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CollapsibleInspectorSection>

          {/* 10. Budget & Usage Policy */}
          <CollapsibleInspectorSection
            id="budget"
            title="10. Budget & Usage Telemetry"
            badge={telemetry.breakerTripped ? 'Breaker Tripped' : 'Unknown vs Metered'}
            badgeTone={telemetry.breakerTripped ? 'err' : 'ai'}
            icon="fa-coins"
            defaultOpen={false}
          >
            <div data-testid="inspector-telemetry-section" className="space-y-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded p-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                  <div className="text-[10px] font-semibold mb-1" style={{ color: 'var(--accent)' }}>CLI-Native Subscription / Local</div>
                  <div>Status: <strong>{telemetry.cliNative.status === 'reported' ? 'Reported' : 'Unknown'}</strong></div>
                  <div>Tokens: <strong data-testid="telemetry-cli-tokens">{formatTelemetryMetric(telemetry.cliNative.totalTokens, 'tokens')}</strong></div>
                  <div>Cost: <strong>{formatTelemetryMetric(telemetry.cliNative.costUsd, 'usd')}</strong></div>
                </div>
                <div className="rounded p-2" style={{ background: 'rgba(168,85,247,0.06)', border: '1px solid rgba(168,85,247,0.28)' }}>
                  <div className="text-[10px] font-semibold mb-1" style={{ color: '#d8b4fe' }}>Gateway API Metered</div>
                  <div>Status: <strong>{telemetry.gatewayApi.status === 'reported' ? 'Reported' : 'Unknown'}</strong></div>
                  <div>Tokens: <strong data-testid="telemetry-gateway-tokens">{formatTelemetryMetric(telemetry.gatewayApi.totalTokens, 'tokens')}</strong></div>
                  <div>Cost: <strong>{formatTelemetryMetric(telemetry.gatewayApi.costUsd, 'usd')}</strong></div>
                </div>
              </div>
              <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                Ledger entries: {usageLedger.length} ·{' '}
                {telemetry.configuredBudget
                  ? `Budget: ${JSON.stringify(telemetry.configuredBudget)}`
                  : 'No explicit budget profile configured.'}
                {telemetry.resourceSummary ? ` · Resource: ${telemetry.resourceSummary}` : ''}
              </div>
            </div>
          </CollapsibleInspectorSection>

          {/* 11. Files & Read-Only Git */}
          <CollapsibleInspectorSection
            id="files"
            title={`11. Files & Git (${gitStatus?.isGitRepo ? gitStatus.branch ?? 'HEAD' : 'No Repo'})`}
            badge={gitStatus?.dirty ? `${gitStatus.files.length} changed` : 'Clean'}
            icon="fa-code-branch"
            defaultOpen={false}
          >
            <div data-testid="inspector-workspace-section" className="space-y-2 text-[11px]">
              <div className="font-mono text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Root: {selectedSession?.workingDirectory || selectedAgent?.workspaceRoot || 'Unknown'}
                {gitStatus?.isGitRepo ? ` · Branch: ${gitStatus.branch ?? 'HEAD'} (${(gitStatus.headSha ?? '').slice(0, 8)})` : ''}
              </div>
              {gitStatus?.isGitRepo && gitStatus.files.length > 0 && (
                <div className="space-y-1 font-mono text-[10px] max-h-32 overflow-y-auto scroll-thin">
                  {gitStatus.files.slice(0, 40).map((f) => (
                    <div key={f.path} className="truncate">
                      [{f.indexStatus}{f.worktreeStatus}] {f.path}
                    </div>
                  ))}
                </div>
              )}
              {gitStatus?.diffPreview && (
                <pre className="p-2 rounded text-[10px] font-mono max-h-36 overflow-auto scroll-thin" style={{ background: 'rgba(0,0,0,0.4)', color: 'var(--charcoal-2)' }}>
                  {gitStatus.diffPreview}
                </pre>
              )}
              {workspaceArtifacts.length > 0 ? (
                <ul className="space-y-1 text-[10.5px] font-mono max-h-28 overflow-y-auto scroll-thin">
                  {workspaceArtifacts.map((filePath) => (
                    <li key={filePath} className="truncate" title={filePath}>• {filePath}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                  No changed files or artifacts recorded by verifier or file events.
                </div>
              )}
            </div>
          </CollapsibleInspectorSection>
        </div>
      </main>
  );

  if (embedded) return sheetContent;

  return (
    <div
      className="export-modal open"
      data-testid="agent-inspector-modal"
      style={{ zIndex: 55 }}
      onClick={onClose}
    >
      {sheetContent}
    </div>
  );
};
