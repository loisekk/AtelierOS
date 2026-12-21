import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  buildUnifiedModelOptions,
  type ProviderWithVaultView,
} from '../../../platform/providerGateway';
import {
  cancelOrchestratorTask,
  dispatchOrchestratorTask,
  getOrchestratorStatus,
  getTaskDependencyBlockers,
  getTeamTaskMeta,
  listProcessRuns,
  listRuntimeAgents,
  listTasks,
  makeClientId,
  parseCheckerReviewFromTask,
  parseTaskDependencyIds,
  parseTaskVerificationState,
  requestIndependentTaskReview,
  searchTasks,
  transitionTask,
  upsertTask,
  verifyOrchestratorTask,
  type OrchestratorStatus,
  type ProcessRunRecord,
  type RuntimeAgentRecord,
  type TaskCheckerReviewRecord,
  type TaskRecord,
  type TaskStatus,
} from '../../../platform/orchestration';
import {
  canonicalizeRuntimeWorkspace,
  fetchRuntimeCapabilities,
  type AcpCapabilitiesEntry,
} from '../../../platform/runtimeSupervisor';
import type { HomeNavId } from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';
import { CliModelPicker } from './CliModelPicker';
import { ProjectPicker } from './ProjectPicker';
import { TaskCompletionCard } from './TaskCompletionCard';
import {
  buildPreCodingConfirmation,
  fetchDiscoveredProjectsCached,
  getCachedDiscoveredProjects,
} from '../projectRoutingModel';
import type { DiscoveredProjectRecord } from '../../../platform/desktopBridge';

export type TaskStatusView =
  | 'all'
  | 'assigned'
  | 'queued'
  | 'doing'
  | 'blocked'
  | 'review'
  | 'done'
  | 'failed_cancelled';

export type TaskSortKey = 'priority' | 'updated' | 'created' | 'status';

interface TasksWorkspaceProps {
  compactMode?: boolean;
  agents?: RuntimeAgentRecord[];
  providers?: ProviderWithVaultView[];
  initialTasks?: TaskRecord[];
  orchestratorStatus?: OrchestratorStatus | null;
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onSelectRoute?: (id: HomeNavId) => void;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onOpenTerminal?: (agent: { id: string; name: string; harness?: string; model?: string; sessionId?: string }) => void;
  onRefreshWorkspace?: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

const STATUS_BADGE: Record<string, { label: string; bg: string; color: string }> = {
  todo: { label: 'Draft', bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1' },
  queued: { label: 'Queued', bg: 'rgba(212, 98, 43, 0.18)', color: '#fdba74' },
  doing: { label: 'In Progress', bg: 'rgba(56, 189, 248, 0.18)', color: '#7dd3fc' },
  blocked: { label: 'Blocked', bg: 'rgba(245, 158, 11, 0.18)', color: '#fcd34d' },
  review: { label: 'Needs Review', bg: 'rgba(168, 85, 247, 0.2)', color: '#e9d5ff' },
  done: { label: 'Completed', bg: 'rgba(52, 211, 153, 0.18)', color: '#86efac' },
  failed: { label: 'Failed', bg: 'rgba(248, 113, 113, 0.18)', color: '#fca5a5' },
  cancelled: { label: 'Cancelled', bg: 'rgba(148, 163, 184, 0.14)', color: '#94a3b8' },
};

const PRIORITY_LABEL: Record<number, { label: string; color: string }> = {
  1: { label: 'P1 Urgent', color: '#fca5a5' },
  2: { label: 'P2 High', color: '#fdba74' },
  3: { label: 'P3 Normal', color: '#cbd5e1' },
  4: { label: 'P4 Low', color: '#94a3b8' },
  5: { label: 'P5 Backlog', color: '#64748b' },
};

const BOARD_COLUMNS: Array<{ key: string; title: string; statuses: TaskStatus[] }> = [
  { key: 'draft_queued', title: 'Draft & Queued', statuses: ['todo', 'queued'] },
  { key: 'doing', title: 'In Progress', statuses: ['doing'] },
  { key: 'blocked', title: 'Blocked', statuses: ['blocked'] },
  { key: 'review', title: 'Needs Review', statuses: ['review'] },
  { key: 'done', title: 'Completed', statuses: ['done'] },
  { key: 'terminal', title: 'Failed & Cancelled', statuses: ['failed', 'cancelled'] },
];

const VERIFY_BADGE: Record<string, { label: string; color: string; bg: string }> = {
  passed: { label: 'Passed', color: '#86efac', bg: 'rgba(52, 211, 153, 0.16)' },
  failed: { label: 'Failed', color: '#fca5a5', bg: 'rgba(248, 113, 113, 0.16)' },
  running: { label: 'Verification Running', color: '#7dd3fc', bg: 'rgba(56, 189, 248, 0.16)' },
  requested: { label: 'Verification Requested', color: '#e9d5ff', bg: 'rgba(168, 85, 247, 0.18)' },
  unavailable: { label: 'Verification Unavailable', color: '#fcd34d', bg: 'rgba(245, 158, 11, 0.16)' },
  not_verified: { label: 'Not Yet Verified', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.12)' },
};

function matchesView(t: TaskRecord, view: TaskStatusView): boolean {
  if (view === 'all') return true;
  if (view === 'assigned') return Boolean(t.ownerAgentId);
  if (view === 'queued') return t.status === 'todo' || t.status === 'queued';
  if (view === 'failed_cancelled') return t.status === 'failed' || t.status === 'cancelled';
  return t.status === view;
}

export const TasksWorkspace: FC<TasksWorkspaceProps> = ({
  compactMode = false,
  agents: agentsProp = [],
  providers = [],
  initialTasks = [],
  orchestratorStatus = null,
  activeProjectRoot,
  onSelectProjectRoot,
  onSelectRoute,
  onOpenInspector,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [discoveredProjects, setDiscoveredProjects] = useState<DiscoveredProjectRecord[]>(() =>
    getCachedDiscoveredProjects(),
  );
  useEffect(() => {
    if (!isDesktop) return;
    void fetchDiscoveredProjectsCached(false).then(setDiscoveredProjects).catch(() => {});
  }, [isDesktop]);
  const [tasks, setTasks] = useState<TaskRecord[]>(initialTasks);
  const [desktopAgents, setDesktopAgents] = useState<RuntimeAgentRecord[]>(agentsProp);
  const agents = useMemo(
    () => (desktopAgents.length > 0 ? desktopAgents : agentsProp),
    [desktopAgents, agentsProp],
  );
  const [orchStatus, setOrchStatus] = useState<OrchestratorStatus | null>(orchestratorStatus);
  const [capabilities, setCapabilities] = useState<Record<string, AcpCapabilitiesEntry>>({});
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTasks[0]?.id ?? null);
  const [selectedRuns, setSelectedRuns] = useState<ProcessRunRecord[]>([]);

  const [viewMode, setViewMode] = useState<'list' | 'board'>(compactMode ? 'list' : 'list');
  const [statusView, setStatusView] = useState<TaskStatusView>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [modeFilter, setModeFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<TaskSortKey>('priority');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Compose / Edit panel state
  const [composerOpen, setComposerOpen] = useState(compactMode);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formCriteria, setFormCriteria] = useState('');
  const [formAgentId, setFormAgentId] = useState(agentsProp[0]?.id ?? '');
  const [formMode, setFormMode] = useState<'direct' | 'langgraph'>('direct');
  const [formModel, setFormModel] = useState('');
  const [formWorkspace, setFormWorkspace] = useState(
    () => activeProjectRoot || getCachedDiscoveredProjects()[0]?.canonicalPath || agentsProp[0]?.workspaceRoot || '',
  );
  const [formPriority, setFormPriority] = useState(2);
  const [formDeps, setFormDeps] = useState<string[]>([]);

  // Verification panel controls inside task detail drawer
  const [verifyCmd, setVerifyCmd] = useState('');
  const [authorizeTestRun, setAuthorizeTestRun] = useState(false);

  const searchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => {
      if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    };
  }, [searchInput]);

  const loadTasksAndAgents = useCallback(
    async (queryText: string, includeOrchStatus = false) => {
      if (!isDesktop) return;
      setLoading(true);
      try {
        const [agRows, taskRows, caps] = await Promise.all([
          listRuntimeAgents(),
          queryText ? searchTasks(queryText, null, null, 150) : listTasks(null, null, 150),
          fetchRuntimeCapabilities().catch(() => ({} as Record<string, AcpCapabilitiesEntry>)),
        ]);
        setDesktopAgents(agRows);
        setTasks(taskRows);
        setCapabilities(caps);
        if (!formAgentId && agRows.length > 0) {
          setFormAgentId(agRows[0].id);
          if (!formWorkspace) setFormWorkspace(agRows[0].workspaceRoot);
        }
        if (includeOrchStatus) {
          try {
            setOrchStatus(await getOrchestratorStatus());
          } catch {
            // Sidecar stays stopped until needed
          }
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [formAgentId, formWorkspace, isDesktop],
  );

  useEffect(() => {
    if (!isDesktop) return;
    const t = window.setTimeout(() => {
      void loadTasksAndAgents(debouncedQuery, false);
    }, 0);
    return () => window.clearTimeout(t);
  }, [isDesktop, debouncedQuery, loadTasksAndAgents]);

  // Bounded refresh only while active tasks exist
  const hasRunningTasks = useMemo(
    () => tasks.some((t) => t.status === 'queued' || t.status === 'doing'),
    [tasks],
  );
  useEffect(() => {
    if (!isDesktop || !hasRunningTasks) return;
    const id = window.setInterval(() => {
      void loadTasksAndAgents(debouncedQuery, true);
    }, 3000);
    return () => window.clearInterval(id);
  }, [isDesktop, hasRunningTasks, debouncedQuery, loadTasksAndAgents]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null,
    [tasks, selectedTaskId],
  );

  useEffect(() => {
    if (!isDesktop || !selectedTask) {
      return;
    }
    let active = true;
    void listProcessRuns({ taskId: selectedTask.id, limit: 25 })
      .then((runs) => {
        if (active) setSelectedRuns(runs);
      })
      .catch(() => {
        if (active) setSelectedRuns([]);
      });
    return () => {
      active = false;
    };
  }, [isDesktop, selectedTask]);

  const agentById = useMemo(() => {
    const map = new Map<string, RuntimeAgentRecord>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const knownWorkspaces = useMemo(() => {
    const set = new Set<string>();
    for (const a of agents) {
      if (a.workspaceRoot?.trim()) set.add(a.workspaceRoot.trim());
    }
    for (const t of tasks) {
      if (t.projectWorkspace?.trim()) set.add(t.projectWorkspace.trim());
    }
    return Array.from(set);
  }, [agents, tasks]);

  const selectedFormAgent = useMemo(
    () => agents.find((a) => a.id === formAgentId) ?? null,
    [agents, formAgentId],
  );

  const selectedAdapterCaps = selectedFormAgent
    ? capabilities[selectedFormAgent.runtimeAdapter] ?? null
    : null;

  const modelOptions = useMemo(() => {
    const allOpts = buildUnifiedModelOptions(providers);
    if (formMode === 'langgraph') return allOpts;
    if (!selectedFormAgent) return [];
    if (selectedFormAgent.providerId) {
      return allOpts.filter((m) => m.providerId === selectedFormAgent.providerId);
    }
    return allOpts;
  }, [providers, formMode, selectedFormAgent]);

  const modelOverrideSupported =
    formMode === 'langgraph' || Boolean(selectedAdapterCaps?.capabilities.supports_model_selection ?? true);

  const filteredTasks = useMemo(() => {
    const q = !isDesktop ? debouncedQuery.toLowerCase() : '';
    const base = tasks.filter((t) => {
      if (!matchesView(t, statusView)) return false;
      if (ownerFilter === 'unassigned' && t.ownerAgentId) return false;
      if (ownerFilter !== 'all' && ownerFilter !== 'unassigned' && t.ownerAgentId !== ownerFilter) return false;
      if (modeFilter !== 'all' && t.executionMode !== modeFilter) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.description} ${t.errorSummary ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...base].sort((a, b) => {
      if (sortBy === 'priority') return a.priority - b.priority || b.updatedAt.localeCompare(a.updatedAt);
      if (sortBy === 'updated') return b.updatedAt.localeCompare(a.updatedAt);
      if (sortBy === 'created') return b.createdAt.localeCompare(a.createdAt);
      return a.status.localeCompare(b.status) || a.priority - b.priority;
    });
  }, [tasks, isDesktop, debouncedQuery, statusView, ownerFilter, modeFilter, sortBy]);

  const viewCounts = useMemo(
    () => ({
      all: tasks.length,
      assigned: tasks.filter((t) => Boolean(t.ownerAgentId)).length,
      queued: tasks.filter((t) => t.status === 'todo' || t.status === 'queued').length,
      doing: tasks.filter((t) => t.status === 'doing').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
      review: tasks.filter((t) => t.status === 'review').length,
      done: tasks.filter((t) => t.status === 'done').length,
      failed_cancelled: tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled').length,
    }),
    [tasks],
  );

  const openEditComposer = (task: TaskRecord) => {
    setEditingTaskId(task.id);
    setFormTitle(task.title);
    setFormDesc(task.description);
    setFormCriteria(task.acceptanceCriteria ?? '');
    setFormAgentId(task.ownerAgentId ?? '');
    setFormMode(task.executionMode === 'langgraph' ? 'langgraph' : 'direct');
    setFormModel(task.modelOverride ?? '');
    setFormWorkspace(
      task.projectWorkspace ?? agentById.get(task.ownerAgentId ?? '')?.workspaceRoot ?? '',
    );
    setFormPriority(task.priority);
    setFormDeps(parseTaskDependencyIds(task.dependenciesJson));
    setComposerOpen(true);
  };

  const resetComposer = () => {
    setEditingTaskId(null);
    setFormTitle('');
    setFormDesc('');
    setFormCriteria('');
    setFormModel('');
    setFormPriority(2);
    setFormDeps([]);
  };

  const handleSaveTask = async (e: FormEvent, dispatchAfterSave = false) => {
    e.preventDefault();
    setErrorBanner(null);
    const desc = formDesc.trim();
    if (!desc) {
      setErrorBanner('Task instruction / description is required.');
      return;
    }
    if ((formMode === 'direct' || dispatchAfterSave) && !formAgentId) {
      setErrorBanner('Select an assigned runtime agent before queuing or dispatching.');
      return;
    }
    const existing = editingTaskId ? tasks.find((t) => t.id === editingTaskId) : null;
    setBusyAction(dispatchAfterSave ? 'save_dispatch' : 'save_task');
    try {
      let resolvedWorkspace: string | null = formWorkspace.trim() || null;
      if (isDesktop && resolvedWorkspace) {
        const canon = await canonicalizeRuntimeWorkspace(resolvedWorkspace);
        resolvedWorkspace = canon.workspaceRoot;
      }
      const now = new Date().toISOString();
      const id = existing?.id ?? makeClientId('task');
      const saved = await upsertTask({
        id,
        title: formTitle.trim() || desc.slice(0, 64),
        description: desc,
        acceptanceCriteria: formCriteria.trim() || null,
        ownerAgentId: formAgentId || null,
        parentTaskId: existing?.parentTaskId ?? null,
        priority: formPriority,
        status: existing?.status ?? 'todo',
        executionMode: formMode,
        dependenciesJson: JSON.stringify(formDeps.filter((d) => d !== id)),
        artifactsJson: existing?.artifactsJson ?? '[]',
        verificationJson: existing?.verificationJson ?? '{}',
        resultSummary: existing?.resultSummary ?? null,
        projectWorkspace: resolvedWorkspace,
        modelOverride: selectedFormAgent && modelOverrideSupported && formModel.trim() ? formModel.trim() : formModel.trim() || null,
        checkpointThreadId: existing?.checkpointThreadId ?? (formMode === 'langgraph' ? id : null),
        latestRunId: existing?.latestRunId ?? null,
        createdSource: existing?.createdSource ?? (compactMode ? 'task_box' : 'ui'),
        errorSummary: existing?.errorSummary ?? null,
        reviewedAt: existing?.reviewedAt ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        completedAt: existing?.completedAt ?? null,
      });
      setSelectedTaskId(saved.id);
      if (dispatchAfterSave) {
        await dispatchOrchestratorTask(saved.id, { wait: false, timeoutS: 300 });
        onNotify?.(`Task "${saved.title}" saved & dispatched`);
      } else {
        onNotify?.(existing ? `Task "${saved.title}" updated` : `Task "${saved.title}" saved as draft`);
      }
      resetComposer();
      setComposerOpen(false);
      await loadTasksAndAgents(debouncedQuery, true);
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionOrAction = async (
    task: TaskRecord,
    action: 'queue' | 'dispatch' | 'cancel' | 'retry' | 'verify' | 'mark_reviewed',
  ) => {
    setErrorBanner(null);
    setBusyAction(`${action}:${task.id}`);
    try {
      if (action === 'queue') {
        await transitionTask(task.id, 'queued');
        onNotify?.(`Queued "${task.title}"`);
      } else if (action === 'dispatch') {
        await dispatchOrchestratorTask(task.id, { wait: false, timeoutS: 300 });
        onNotify?.(`Dispatched "${task.title}"`);
      } else if (action === 'retry') {
        if (task.status === 'failed' || task.status === 'blocked') {
          await transitionTask(task.id, 'queued');
        }
        await dispatchOrchestratorTask(task.id, { wait: false, timeoutS: 300 });
        onNotify?.(`Retried "${task.title}" (previous run history preserved)`);
      } else if (action === 'cancel') {
        await cancelOrchestratorTask(task.id);
        onNotify?.(`Cancelled "${task.title}"`);
      } else if (action === 'verify') {
        const parts = verifyCmd.trim() ? verifyCmd.trim().split(/\s+/).filter(Boolean) : undefined;
        const res = await verifyOrchestratorTask(task.id, {
          testCommand: parts,
          authorizeTestRun: Boolean(authorizeTestRun && parts && parts.length > 0),
          requireTests: Boolean(authorizeTestRun && parts && parts.length > 0),
        });
        onNotify?.(
          res.verification.passed
            ? `Verification passed for "${task.title}"`
            : `Verification state: ${res.verification.recommendedStatus}`,
        );
      } else if (action === 'mark_reviewed') {
        await transitionTask(task.id, 'done', {
          reviewedAt: new Date().toISOString(),
          resultSummary: task.resultSummary || 'Reviewed and accepted by operator',
        });
        onNotify?.(`Marked "${task.title}" reviewed`);
      }
      await loadTasksAndAgents(debouncedQuery, true);
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const selectedBlockers = selectedTask ? getTaskDependencyBlockers(selectedTask, tasks) : [];
  const selectedVerification = selectedTask
    ? parseTaskVerificationState(
        selectedTask,
        busyAction === `verify:${selectedTask.id}` ? selectedTask.id : null,
      )
    : null;
  const selectedOwner = selectedTask?.ownerAgentId ? agentById.get(selectedTask.ownerAgentId) ?? null : null;
  const [selectedTeamMeta, setSelectedTeamMeta] = useState<{ taskId: string; evidenceJson: string | null } | null>(null);

  useEffect(() => {
    if (!isDesktop || !selectedTask?.id) {
      return;
    }
    const targetId = selectedTask.id;
    let cancelled = false;
    void getTeamTaskMeta(targetId)
      .then((meta) => {
        if (!cancelled) setSelectedTeamMeta({ taskId: targetId, evidenceJson: meta?.evidenceJson ?? null });
      })
      .catch(() => {
        if (!cancelled) setSelectedTeamMeta({ taskId: targetId, evidenceJson: null });
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, selectedTask?.id, selectedTask?.updatedAt]);

  const selectedTeamMetaEvidence =
    selectedTask && selectedTeamMeta?.taskId === selectedTask.id ? selectedTeamMeta.evidenceJson : null;

  const selectedCheckerReview: TaskCheckerReviewRecord | null = useMemo(
    () => parseCheckerReviewFromTask(selectedTask, selectedTeamMetaEvidence),
    [selectedTask, selectedTeamMetaEvidence],
  );

  const selectedParentTask = useMemo(
    () => (selectedTask?.parentTaskId ? tasks.find((t) => t.id === selectedTask.parentTaskId) ?? null : null),
    [selectedTask, tasks],
  );

  const selectedChildSubtasks = useMemo(
    () => (selectedTask ? tasks.filter((t) => t.parentTaskId === selectedTask.id) : []),
    [selectedTask, tasks],
  );

  const handleQuickReassign = async (task: TaskRecord, newOwnerId: string) => {
    if (!isDesktop) return;
    setBusyAction(`reassign:${task.id}`);
    setErrorBanner(null);
    try {
      await upsertTask({
        ...task,
        ownerAgentId: newOwnerId || null,
        updatedAt: new Date().toISOString(),
      });
      onNotify?.(newOwnerId ? `Reassigned "${task.title}"` : `Unassigned "${task.title}"`);
      await loadTasksAndAgents(debouncedQuery, true);
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestCheckerReview = async (task: TaskRecord) => {
    if (!isDesktop) return;
    setBusyAction(`checker:${task.id}`);
    setErrorBanner(null);
    try {
      const res = await requestIndependentTaskReview(task.id, {
        workspaceRoot: task.projectWorkspace || selectedOwner?.workspaceRoot || undefined,
      });
      onNotify?.(`Independent checker verdict: ${res.review.verdict}`);
      await loadTasksAndAgents(debouncedQuery, true);
      await onRefreshWorkspace?.();
      const meta = await getTeamTaskMeta(task.id);
      setSelectedTeamMeta({ taskId: task.id, evidenceJson: meta?.evidenceJson ?? null });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden"
      data-testid={compactMode ? 'capabilities-task-box-panel' : 'tasks-workspace-panel'}
    >
      {/* Top summary + controls toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Task views">
          {(
            [
              ['all', `All Tasks (${viewCounts.all})`],
              ['assigned', `Assigned (${viewCounts.assigned})`],
              ['queued', `Queued (${viewCounts.queued})`],
              ['doing', `In Progress (${viewCounts.doing})`],
              ['blocked', `Blocked (${viewCounts.blocked})`],
              ['review', `Needs Review (${viewCounts.review})`],
              ['done', `Completed (${viewCounts.done})`],
              ['failed_cancelled', `Failed / Cancelled (${viewCounts.failed_cancelled})`],
            ] as Array<[TaskStatusView, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusView === key}
              data-testid={`tasks-view-${key}`}
              onClick={() => setStatusView(key)}
              className={`btn text-[10.5px] py-1 px-2.5 ${statusView === key ? 'btn-primary' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-md border overflow-hidden" style={{ borderColor: 'var(--line-soft)' }}>
            <button
              type="button"
              data-testid="tasks-mode-list"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1 text-[10.5px] border-0 cursor-pointer ${
                viewMode === 'list' ? 'bg-[rgba(212,98,43,0.22)] text-[#fed7aa]' : 'bg-transparent text-[var(--charcoal-3)]'
              }`}
            >
              <i className="fa-solid fa-table-list mr-1.5 text-[9.5px]" />
              List
            </button>
            <button
              type="button"
              data-testid="tasks-mode-board"
              onClick={() => setViewMode('board')}
              className={`px-2.5 py-1 text-[10.5px] border-0 cursor-pointer ${
                viewMode === 'board' ? 'bg-[rgba(212,98,43,0.22)] text-[#fed7aa]' : 'bg-transparent text-[var(--charcoal-3)]'
              }`}
            >
              <i className="fa-solid fa-columns mr-1.5 text-[9.5px]" />
              Board
            </button>
          </div>
          <button
            type="button"
            data-testid="tasks-new-btn"
            onClick={() => {
              if (composerOpen && !editingTaskId) {
                setComposerOpen(false);
              } else {
                resetComposer();
                setComposerOpen(true);
              }
            }}
            className="btn btn-primary text-[11px] py-1 px-3"
          >
            <i className="fa-solid fa-plus text-[10px]" />
            <span>{composerOpen && !editingTaskId ? 'Hide Composer' : 'New Task'}</span>
          </button>
          <button
            type="button"
            data-testid="tasks-refresh-btn"
            onClick={() => void loadTasksAndAgents(debouncedQuery, true)}
            className="btn text-[11px] py-1 px-2.5"
            disabled={!isDesktop || loading}
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''} text-[10px]`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Search & Filters row */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[220px]">
          <i
            className="fa-solid fa-magnifying-glass text-[10px] absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--charcoal-3)' }}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="tasks-search-input"
            placeholder="Search tasks by title, instruction, acceptance criteria, or error (FTS5)…"
            className="w-full rounded-md pl-7 pr-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
            style={{ borderColor: 'var(--line-soft)' }}
          />
        </div>
        <select
          aria-label="Filter by assigned agent"
          value={ownerFilter}
          onChange={(e) => setOwnerFilter(e.target.value)}
          data-testid="tasks-owner-filter"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Agents</option>
          <option value="unassigned">Unassigned</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName} ({a.runtimeAdapter})
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by execution mode"
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Modes</option>
          <option value="direct">Direct CLI (ACP)</option>
          <option value="langgraph">LangGraph Checkpoint</option>
        </select>
        <select
          aria-label="Sort tasks"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as TaskSortKey)}
          data-testid="tasks-sort-select"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="priority">Sort: Priority</option>
          <option value="updated">Sort: Recently Updated</option>
          <option value="created">Sort: Created Date</option>
          <option value="status">Sort: Status</option>
        </select>
      </div>

      {!isDesktop && (
        <div
          className="rounded-lg px-3 py-2 text-[11px] shrink-0"
          style={{
            background: 'rgba(212, 98, 43, 0.12)',
            border: '1px solid rgba(212, 98, 43, 0.35)',
            color: '#fed7aa',
          }}
        >
          Web Preview Mode — canonical SQLite task storage, FTS5 search, and orchestrator dispatch require the AtelierOS Windows desktop runtime.
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-lg px-3 py-2 text-[11px] flex items-center justify-between gap-2 shrink-0"
          style={{
            background: 'rgba(248, 113, 113, 0.14)',
            border: '1px solid rgba(248, 113, 113, 0.35)',
            color: '#fecaca',
          }}
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[10px] underline bg-transparent border-0 text-inherit cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Inline Compose / Edit Panel */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleSaveTask(e, false)}
          data-testid="tasks-compose-form"
          className="glass-card p-3 space-y-2.5 shrink-0"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[12px] font-bold uppercase tracking-wider m-0" style={{ color: '#fdba74' }}>
              {editingTaskId ? `Edit Task · ${editingTaskId}` : 'Create & Configure Canonical Task'}
            </h2>
            <button
              type="button"
              onClick={() => {
                resetComposer();
                setComposerOpen(false);
              }}
              className="text-[10.5px] bg-transparent border-0 text-[var(--charcoal-3)] hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Title
              </label>
              <input
                type="text"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                data-testid="tasks-form-title"
                placeholder="Concise task title"
                className="w-full rounded px-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
                style={{ borderColor: 'var(--line-soft)' }}
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Assigned Agent
              </label>
              <select
                value={formAgentId}
                onChange={(e) => {
                  const id = e.target.value;
                  setFormAgentId(id);
                  const ag = agentById.get(id);
                  if (ag?.workspaceRoot && !formWorkspace.trim()) {
                    setFormWorkspace(ag.workspaceRoot);
                  }
                }}
                data-testid="tasks-form-agent"
                className="w-full rounded px-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
                style={{ borderColor: 'var(--line-soft)' }}
              >
                <option value="">Unassigned (Draft)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} · {a.runtimeAdapter} ({a.state})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Priority &amp; Mode
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={formPriority}
                  onChange={(e) => setFormPriority(Number(e.target.value))}
                  data-testid="tasks-form-priority"
                  className="rounded px-2 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
                  style={{ borderColor: 'var(--line-soft)' }}
                >
                  <option value={1}>P1 Urgent</option>
                  <option value={2}>P2 High</option>
                  <option value={3}>P3 Normal</option>
                  <option value={4}>P4 Low</option>
                </select>
                <select
                  value={formMode}
                  onChange={(e) => setFormMode(e.target.value === 'langgraph' ? 'langgraph' : 'direct')}
                  data-testid="tasks-form-mode"
                  className="rounded px-2 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
                  style={{ borderColor: 'var(--line-soft)' }}
                >
                  <option value="direct">Direct CLI</option>
                  <option value="langgraph">LangGraph</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Instruction / Scope *
              </label>
              <textarea
                rows={2}
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
                data-testid="tasks-form-description"
                placeholder="Describe exact task instructions, target files, and expected changes…"
                className="w-full rounded px-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
                style={{ borderColor: 'var(--line-soft)' }}
              />
            </div>
            <div className="space-y-1.5">
              <div>
                <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                  Acceptance Criteria
                </label>
                <input
                  type="text"
                  value={formCriteria}
                  onChange={(e) => setFormCriteria(e.target.value)}
                  placeholder="e.g. cargo test & tsc -b pass with zero warnings"
                  className="w-full rounded px-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
                  style={{ borderColor: 'var(--line-soft)' }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                    Project (Approved Roots / Picker)
                  </label>
                  <ProjectPicker
                    compact
                    value={formWorkspace}
                    onChange={(next) => {
                      setFormWorkspace(next);
                      onSelectProjectRoot?.(next);
                    }}
                    knownPaths={knownWorkspaces}
                    selectTestId="tasks-form-workspace"
                    onNotify={onNotify}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                    Model Override
                  </label>
                  <CliModelPicker
                    compact
                    adapterId={
                      formMode === 'langgraph'
                        ? 'gateway_api'
                        : selectedFormAgent?.runtimeAdapter || 'opencode'
                    }
                    providerId={selectedFormAgent?.providerId ?? null}
                    workspaceRoot={formWorkspace.trim() || selectedFormAgent?.workspaceRoot || null}
                    value={formModel}
                    onChange={setFormModel}
                    gatewayModels={modelOptions}
                    selectTestId="tasks-form-model"
                    autoLabel={
                      selectedFormAgent?.modelPreference
                        ? `Inherit Agent (${selectedFormAgent.modelPreference})`
                        : 'Agent / CLI Default (Auto)'
                    }
                    allowAdvancedRawInput={false}
                    disabled={!modelOverrideSupported}
                  />
                </div>
              </div>
            </div>
          </div>

          {tasks.some((t) => t.id !== editingTaskId) && (
            <div>
              <span className="block text-[10px] font-mono mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Dependencies (blocked until selected upstream tasks reach Completed)
              </span>
              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto scroll-thin">
                {tasks
                  .filter((t) => t.id !== editingTaskId)
                  .slice(0, 20)
                  .map((t) => {
                    const checked = formDeps.includes(t.id);
                    return (
                      <label
                        key={t.id}
                        className="text-[10px] px-2 py-0.5 rounded border cursor-pointer flex items-center gap-1"
                        style={{
                          borderColor: checked ? 'rgba(212, 98, 43, 0.5)' : 'var(--line-soft)',
                          background: checked ? 'rgba(212, 98, 43, 0.14)' : 'rgba(20, 17, 16, 0.7)',
                          color: 'var(--charcoal-2)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setFormDeps((p) => [...p, t.id]);
                            else setFormDeps((p) => p.filter((x) => x !== t.id));
                          }}
                        />
                        <span className="truncate max-w-[160px]">{t.title || t.id}</span>
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          {(() => {
            const targetPath = formWorkspace.trim() || selectedFormAgent?.workspaceRoot || '';
            if (!targetPath && !selectedFormAgent) return null;
            const confirm = buildPreCodingConfirmation({
              projectPath: targetPath,
              discoveredProjects,
              agentName: selectedFormAgent?.displayName,
              adapterLabel: selectedFormAgent?.runtimeAdapter,
              modelLabel: formModel.trim() || selectedFormAgent?.modelPreference || 'CLI Default (Auto)',
            });
            return (
              <div
                data-testid="tasks-execution-confirmation"
                className="rounded border px-2.5 py-1.5 text-[10px] flex flex-wrap items-center gap-x-3 gap-y-0.5"
                style={{ borderColor: 'rgba(168, 85, 247, 0.3)', background: 'rgba(168, 85, 247, 0.08)', color: 'var(--charcoal-2)' }}
              >
                <span><strong>Project:</strong> {confirm.projectName}</span>
                <span><strong>Location:</strong> {confirm.locationLabel}</span>
                <span><strong>Agent:</strong> {confirm.agentLabel}</span>
                <span><strong>Model:</strong> {confirm.modelLabel}</span>
                <span className="font-mono" style={{ color: '#86efac' }}>{confirm.validationLabel}</span>
              </div>
            );
          })()}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="submit" disabled={!isDesktop || busyAction !== null} className="btn text-[11px] py-1 px-3">
              {editingTaskId ? 'Save Changes' : 'Save Draft'}
            </button>
            <button
              type="button"
              disabled={!isDesktop || busyAction !== null}
              onClick={(e) => void handleSaveTask(e, true)}
              className="btn btn-primary text-[11px] py-1 px-3"
            >
              <i className="fa-solid fa-play text-[9.5px]" />
              <span>Save &amp; Dispatch</span>
            </button>
          </div>
        </form>
      )}

      {/* Main Split Area: List/Board (Left) + Inline Detail/Verification Drawer (Right) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
        <div className={`${selectedTask ? 'lg:col-span-7' : 'lg:col-span-12'} min-h-0 overflow-y-auto scroll-thin pr-1`}>
          {filteredTasks.length === 0 ? (
            <div className="glass-card p-6 text-center space-y-2" data-testid="tasks-empty-state">
              <div className="text-[13px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                {tasks.length === 0 ? 'No canonical tasks persisted yet' : 'No tasks match your current filters'}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Create a bounded task here or dispatch from the Right Panel Command Desk — both share the same SQLite task store and runtime events.
              </div>
              {agents.length === 0 && (
                <button
                  type="button"
                  onClick={() => onSelectRoute?.('agents')}
                  className="btn text-[11px] mt-2"
                >
                  Open Agents to Register Runtime Profile
                </button>
              )}
            </div>
          ) : viewMode === 'board' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 pb-2" data-testid="tasks-board-view">
              {BOARD_COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter((t) => col.statuses.includes(t.status));
                return (
                  <div
                    key={col.key}
                    className="rounded-lg border p-2.5 flex flex-col gap-2"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(20, 17, 16, 0.72)' }}
                  >
                    <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider px-1" style={{ color: 'var(--charcoal-2)' }}>
                      <span>{col.title}</span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{colTasks.length}</span>
                    </div>
                    <div className="space-y-1.5">
                      {colTasks.length === 0 ? (
                        <div className="text-[10px] px-1 py-2" style={{ color: 'var(--charcoal-3)' }}>Empty</div>
                      ) : (
                        colTasks.map((t) => {
                          const st = STATUS_BADGE[t.status] ?? STATUS_BADGE.todo;
                          const pri = PRIORITY_LABEL[t.priority] ?? PRIORITY_LABEL[3];
                          const isSel = selectedTask?.id === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              data-testid={`task-card-${t.id}`}
                              onClick={() => setSelectedTaskId(t.id)}
                              className="w-full text-left rounded-md p-2 border cursor-pointer"
                              style={{
                                borderColor: isSel ? 'rgba(212, 98, 43, 0.6)' : 'rgba(118, 88, 72, 0.28)',
                                background: isSel ? 'rgba(212, 98, 43, 0.14)' : 'rgba(28, 22, 20, 0.85)',
                              }}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11.5px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                                  {t.title || t.id}
                                </span>
                                <span className="text-[9px] font-mono shrink-0" style={{ color: pri.color }}>
                                  P{t.priority}
                                </span>
                              </div>
                              <div className="text-[10.5px] line-clamp-2 mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                                {t.description}
                              </div>
                              <div className="flex items-center justify-between gap-1 mt-1.5 text-[9.5px] font-mono">
                                <span className="px-1.5 py-0.5 rounded" style={{ background: st.bg, color: st.color }}>
                                  {st.label}
                                </span>
                                <span className="truncate" style={{ color: 'var(--charcoal-3)' }}>
                                  {agentById.get(t.ownerAgentId ?? '')?.displayName ?? 'Unassigned'}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1.5 pb-2" data-testid="tasks-list-view">
              {filteredTasks.map((t) => {
                const st = STATUS_BADGE[t.status] ?? STATUS_BADGE.todo;
                const pri = PRIORITY_LABEL[t.priority] ?? PRIORITY_LABEL[3];
                const blockers = getTaskDependencyBlockers(t, tasks);
                const ver = parseTaskVerificationState(t);
                const vb = VERIFY_BADGE[ver.state] ?? VERIFY_BADGE.not_verified;
                const owner = t.ownerAgentId ? agentById.get(t.ownerAgentId) : null;
                const isSel = selectedTask?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`task-row-${t.id}`}
                    onClick={() => setSelectedTaskId(t.id)}
                    className="w-full text-left rounded-lg p-2.5 border cursor-pointer transition-colors"
                    style={{
                      borderColor: isSel ? 'rgba(212, 98, 43, 0.58)' : 'var(--line-soft)',
                      background: isSel ? 'rgba(212, 98, 43, 0.12)' : 'rgba(22, 18, 17, 0.8)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-mono font-bold shrink-0" style={{ color: pri.color }}>
                          P{t.priority}
                        </span>
                        <span className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                          {t.title || t.id}
                        </span>
                        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: st.bg, color: st.color }}>
                          {st.label}
                        </span>
                        {blockers.length > 0 && (
                          <span
                            className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                            style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#fcd34d' }}
                          >
                            Blocked by {blockers.length} dep{blockers.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-mono shrink-0">
                        <span className="px-1.5 py-0.5 rounded" style={{ background: vb.bg, color: vb.color }}>
                          {vb.label}
                        </span>
                        <span style={{ color: 'var(--charcoal-3)' }}>{t.executionMode}</span>
                      </div>
                    </div>
                    <div className="text-[11px] truncate mt-1" style={{ color: 'var(--charcoal-2)' }}>
                      {t.description}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      <span>ID: {t.id}</span>
                      <span>Agent: {owner ? owner.displayName : 'Unassigned'}</span>
                      {t.projectWorkspace && <span className="truncate max-w-[240px]">WS: {t.projectWorkspace}</span>}
                      {t.modelOverride && <span>Model: {t.modelOverride}</span>}
                      <span>Updated: {t.updatedAt.slice(0, 19).replace('T', ' ')}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Inline Task Detail & Verification Evidence Pane */}
        {selectedTask && (
          <aside
            className="lg:col-span-5 glass-card p-3.5 min-h-0 overflow-y-auto scroll-thin space-y-3"
            data-testid="task-detail-pane"
            aria-label="Task details"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {selectedTask.id}
                  </span>
                  <span
                    className="text-[9.5px] font-mono px-1.5 py-0.5 rounded"
                    style={{
                      background: (STATUS_BADGE[selectedTask.status] ?? STATUS_BADGE.todo).bg,
                      color: (STATUS_BADGE[selectedTask.status] ?? STATUS_BADGE.todo).color,
                    }}
                  >
                    {(STATUS_BADGE[selectedTask.status] ?? STATUS_BADGE.todo).label}
                  </span>
                </div>
                <h2 className="text-[14px] font-bold mt-1 mb-0" style={{ color: 'var(--charcoal)' }}>
                  {selectedTask.title || selectedTask.id}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => openEditComposer(selectedTask)}
                className="btn text-[10.5px] py-1 px-2 shrink-0"
              >
                <i className="fa-solid fa-pen text-[9px]" />
                <span>Edit</span>
              </button>
            </div>

            <div className="text-[11.5px] whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>
              {selectedTask.description}
            </div>

            {selectedTask.acceptanceCriteria && (
              <div className="rounded p-2 text-[10.5px]" style={{ background: 'rgba(20,17,16,0.75)', border: '1px solid var(--line-soft)' }}>
                <div className="font-mono text-[9.5px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                  Acceptance Criteria
                </div>
                <div style={{ color: 'var(--charcoal)' }}>{selectedTask.acceptanceCriteria}</div>
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[10.5px]">
              <div>
                <dt className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>Assigned Agent</dt>
                <dd className="m-0 font-semibold flex items-center gap-1.5" style={{ color: 'var(--charcoal)' }}>
                  <select
                    aria-label="Reassign task agent"
                    data-testid="task-detail-reassign-select"
                    disabled={!isDesktop || busyAction !== null || selectedTask.status === 'doing' || selectedTask.status === 'queued'}
                    value={selectedTask.ownerAgentId ?? ''}
                    onChange={(e) => void handleQuickReassign(selectedTask, e.target.value)}
                    className="w-full rounded px-1.5 py-0.5 text-[10.5px] bg-[#141110] border text-[#f5ede4] disabled:opacity-60"
                    style={{ borderColor: 'var(--line-soft)' }}
                  >
                    <option value="">Unassigned</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName} ({a.runtimeAdapter})
                      </option>
                    ))}
                  </select>
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>Execution Mode / Model</dt>
                <dd className="m-0 font-mono" style={{ color: 'var(--charcoal)' }}>
                  {selectedTask.executionMode} · {selectedTask.modelOverride || 'default'}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>Workspace</dt>
                <dd className="m-0 font-mono truncate" title={selectedTask.projectWorkspace ?? ''}>
                  {selectedTask.projectWorkspace || selectedOwner?.workspaceRoot || 'Not bound'}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>Thread / Source</dt>
                <dd className="m-0 font-mono truncate">
                  {selectedTask.checkpointThreadId || 'none'} · {selectedTask.createdSource || 'ui'}
                </dd>
              </div>
            </dl>

            {selectedBlockers.length > 0 && (
              <div
                className="rounded p-2.5 text-[10.5px] space-y-1"
                style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', color: '#fde68a' }}
              >
                <div className="font-semibold">Dispatch Blocked by Dependencies</div>
                {selectedBlockers.map((b) => (
                  <div key={b.id} className="font-mono text-[10px]">
                    • {b.title} ({b.id}) — status: {b.status}
                  </div>
                ))}
              </div>
            )}

            {(selectedParentTask || selectedChildSubtasks.length > 0) && (
              <div className="rounded p-2 text-[10.5px] space-y-1 border" style={{ borderColor: 'var(--line-soft)' }}>
                {selectedParentTask && (
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>Parent Task:</span>
                    <button
                      type="button"
                      className="underline text-left truncate"
                      style={{ color: '#d8b4fe' }}
                      onClick={() => setSelectedTaskId(selectedParentTask.id)}
                    >
                      {selectedParentTask.title} ({selectedParentTask.status})
                    </button>
                  </div>
                )}
                {selectedChildSubtasks.length > 0 && (
                  <div className="space-y-0.5">
                    <div style={{ color: 'var(--charcoal-3)' }}>Subtasks / Reviews ({selectedChildSubtasks.length}):</div>
                    {selectedChildSubtasks.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        className="block text-left truncate underline text-[10px]"
                        style={{ color: 'var(--charcoal)' }}
                        onClick={() => setSelectedTaskId(sub.id)}
                      >
                        • {sub.title} [{sub.status}]
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedTask.errorSummary && (
              <div
                className="rounded p-2.5 text-[10.5px]"
                style={{ background: 'rgba(248, 113, 113, 0.12)', border: '1px solid rgba(248, 113, 113, 0.35)', color: '#fecaca' }}
              >
                <div className="font-mono text-[9.5px] uppercase mb-0.5">Error Summary</div>
                <div>{selectedTask.errorSummary}</div>
              </div>
            )}

            {/* Lifecycle & Navigation Actions */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--line-soft)' }}>
              {selectedTask.status === 'todo' && (
                <button
                  type="button"
                  disabled={!isDesktop || selectedBlockers.length > 0 || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'queue')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Queue
                </button>
              )}
              {(selectedTask.status === 'todo' || selectedTask.status === 'queued') && (
                <button
                  type="button"
                  data-testid="task-detail-dispatch-btn"
                  disabled={!isDesktop || selectedBlockers.length > 0 || !selectedTask.ownerAgentId || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'dispatch')}
                  className="btn btn-primary text-[10.5px] py-1 px-2.5"
                >
                  Dispatch
                </button>
              )}
              {(selectedTask.status === 'failed' || selectedTask.status === 'blocked') && (
                <button
                  type="button"
                  data-testid="task-detail-retry-btn"
                  disabled={!isDesktop || selectedBlockers.length > 0 || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'retry')}
                  className="btn btn-primary text-[10.5px] py-1 px-2.5"
                >
                  Retry Run
                </button>
              )}
              {(selectedTask.status === 'queued' || selectedTask.status === 'doing' || selectedTask.status === 'blocked') && (
                <button
                  type="button"
                  disabled={!isDesktop || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'cancel')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Cancel
                </button>
              )}
              {selectedTask.status === 'review' && (
                <button
                  type="button"
                  data-testid="task-detail-mark-reviewed-btn"
                  disabled={!isDesktop || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'mark_reviewed')}
                  className="btn btn-primary text-[10.5px] py-1 px-2.5"
                >
                  Approve &amp; Complete
                </button>
              )}
              {isDesktop && (
                <button
                  type="button"
                  data-testid="task-detail-checker-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleRequestCheckerReview(selectedTask)}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  {busyAction === `checker:${selectedTask.id}` ? 'Running Checker…' : 'Independent Review'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onOpenInspector?.({
                    agentId: selectedTask.ownerAgentId ?? undefined,
                    taskId: selectedTask.id,
                    sessionId: selectedRuns[0]?.sessionId ?? undefined,
                  })
                }
                className="btn text-[10.5px] py-1 px-2"
              >
                Inspector
              </button>
              <button
                type="button"
                onClick={() => onSelectRoute?.('processes')}
                className="btn text-[10.5px] py-1 px-2"
              >
                Processes ({selectedRuns.length})
              </button>
              {selectedOwner && onOpenTerminal && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenTerminal({
                      id: selectedOwner.id,
                      name: selectedOwner.displayName,
                      harness: selectedOwner.runtimeAdapter,
                      model: selectedTask.modelOverride ?? selectedOwner.modelPreference ?? undefined,
                      sessionId: selectedRuns[0]?.sessionId ?? undefined,
                    })
                  }
                  className="btn text-[10.5px] py-1 px-2"
                >
                  Terminal
                </button>
              )}
            </div>

            {/* Independent Checker Review Findings */}
            {selectedCheckerReview && (
              <div
                className="rounded-lg p-2.5 border space-y-1.5"
                data-testid="task-checker-review-panel"
                style={{ borderColor: 'rgba(168, 85, 247, 0.38)', background: 'rgba(168, 85, 247, 0.07)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold">
                    Independent Checker ({selectedCheckerReview.roleProfileId} · Read-Only)
                  </span>
                  <span
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded"
                    style={{
                      background: selectedCheckerReview.verdict === 'PASS' ? 'rgba(52, 211, 153, 0.16)' : 'rgba(248, 113, 113, 0.16)',
                      color: selectedCheckerReview.verdict === 'PASS' ? '#86efac' : '#fca5a5',
                    }}
                  >
                    {selectedCheckerReview.verdict}
                  </span>
                </div>
                {selectedCheckerReview.summary && (
                  <div className="text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                    {selectedCheckerReview.summary}
                  </div>
                )}
                {selectedCheckerReview.findings.length > 0 && (
                  <ul className="list-disc pl-4 space-y-0.5 text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                    {selectedCheckerReview.findings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                )}
                <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Evidence items: {selectedCheckerReview.evidence.length} · Awaits Human Sign-off</span>
                  {selectedCheckerReview.reviewTaskId && (
                    <button
                      type="button"
                      className="underline"
                      style={{ color: '#d8b4fe' }}
                      onClick={() => setSelectedTaskId(selectedCheckerReview.reviewTaskId!)}
                    >
                      Open Checker Task
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Unified Task Lifecycle & Objective Completion Evidence Card */}
            <TaskCompletionCard
              task={selectedTask}
              ownerAgent={selectedOwner}
              teamEvidenceJson={selectedTeamMetaEvidence}
            />

            {/* Verification Controls */}
            <div className="rounded-lg p-2.5 border space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'rgba(18, 14, 13, 0.85)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Completion Verification Controls
                </span>
                {selectedVerification && (
                  <span
                    data-testid="task-verification-badge"
                    className="text-[9.5px] font-mono px-1.5 py-0.5 rounded"
                    style={{
                      background: (VERIFY_BADGE[selectedVerification.state] ?? VERIFY_BADGE.not_verified).bg,
                      color: (VERIFY_BADGE[selectedVerification.state] ?? VERIFY_BADGE.not_verified).color,
                    }}
                  >
                    {(VERIFY_BADGE[selectedVerification.state] ?? VERIFY_BADGE.not_verified).label}
                  </span>
                )}
              </div>
              {selectedVerification?.report?.testOutputTail && (
                <pre className="text-[10px] font-mono p-2 rounded overflow-x-auto max-h-24 bg-[#141110]" style={{ color: '#cbd5e1' }}>
                  {selectedVerification.report.testOutputTail}
                </pre>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={verifyCmd}
                  onChange={(e) => setVerifyCmd(e.target.value)}
                  placeholder="Optional test cmd (e.g. bun run typecheck)"
                  className="flex-1 min-w-[160px] rounded px-2 py-1 text-[10.5px] font-mono bg-[#141110] border text-[#f5ede4]"
                  style={{ borderColor: 'var(--line-soft)' }}
                />
                <label className="text-[10px] flex items-center gap-1 cursor-pointer" style={{ color: 'var(--charcoal-3)' }}>
                  <input
                    type="checkbox"
                    checked={authorizeTestRun}
                    onChange={(e) => setAuthorizeTestRun(e.target.checked)}
                  />
                  <span>Authorize test run</span>
                </label>
                <button
                  type="button"
                  data-testid="task-detail-verify-btn"
                  disabled={!isDesktop || busyAction !== null}
                  onClick={() => void handleTransitionOrAction(selectedTask, 'verify')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Run Verification
                </button>
              </div>
            </div>

            {/* Historical Execution Runs (preserved across retries) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                <span>Execution Attempts ({selectedRuns.length})</span>
                {orchStatus && (
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    Active orchestrator: {orchStatus.activeCount}/{orchStatus.maxConcurrentCliAgents}
                  </span>
                )}
              </div>
              {selectedRuns.length === 0 ? (
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  No linked process runs recorded yet.
                </div>
              ) : (
                <div className="space-y-1">
                  {selectedRuns.map((r) => (
                    <div
                      key={r.id}
                      className="rounded px-2 py-1.5 text-[10px] font-mono flex items-center justify-between gap-2 border"
                      style={{ borderColor: 'var(--line-soft)', background: 'rgba(20, 17, 16, 0.7)' }}
                    >
                      <div className="truncate">
                        <span style={{ color: '#fdba74' }}>{r.id}</span> · {r.adapterId} · {r.lifecycleState}
                        {r.exitCode !== null && r.exitCode !== undefined ? ` (exit ${r.exitCode})` : ''}
                      </div>
                      <span className="shrink-0" style={{ color: 'var(--charcoal-3)' }}>
                        {r.startedAt.slice(11, 19)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
