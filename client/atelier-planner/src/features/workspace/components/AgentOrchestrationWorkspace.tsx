import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  type ApprovalRequestRecord,
  type OrchestratorStatus,
  type PermissionProfileKind,
  type RuntimeAgentRecord,
  type TaskRecord,
  type VerificationReport,
  buildPolicyProfileJson,
  cancelOrchestratorTask,
  decideApproval,
  dispatchOrchestratorTask,
  extractTargetPaths,
  getOrchestratorStatus,
  listApprovals,
  listRuntimeAgents,
  listTasks,
  parsePolicyProfileName,
  setOrchestratorConfig,
  transitionRuntimeAgent,
  upsertRuntimeAgent,
  upsertTask,
  verifyOrchestratorTask,
} from '../../../platform/orchestration';
import { type RuntimeInstallation, probeCliRuntimes } from '../../../platform/runtimeSupervisor';
import type { LinkedRuntimeAgent } from './RuntimeTerminalWorkspace';

interface AgentOrchestrationWorkspaceProps {
  open: boolean;
  initialTab?: 'agents' | 'tasks' | 'approvals';
  preselectedAgent?: LinkedRuntimeAgent | null;
  onClose: () => void;
  onOpenTerminal?: (agent: LinkedRuntimeAgent) => void;
  onOpenInspector?: (ctx: { agentId?: string | null; taskId?: string | null }) => void;
  onNotify?: (msg: string) => void;
}

const ADAPTER_OPTIONS = [
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini_cli', label: 'Gemini CLI' },
  { id: 'agy', label: 'Antigravity (agy)' },
];

const POLICY_OPTIONS: Array<{ id: PermissionProfileKind; label: string; desc: string }> = [
  {
    id: 'workspace_approve_writes',
    label: 'Workspace Approve Writes (Default)',
    desc: 'Permits safe in-workspace reads; every write or command requires exact single-use human approval.',
  },
  {
    id: 'read_only',
    label: 'Read Only',
    desc: 'Allows only in-workspace file reads; denies all writes, shell execution, and network egress.',
  },
  {
    id: 'supervised_auto_edits',
    label: 'Supervised Auto Edits',
    desc: 'Permits verified in-workspace edits (excluding .env/.git hooks); shell execution still requires approval.',
  },
];

function stateTone(state: string): { bg: string; color: string; border: string } {
  if (state === 'working' || state === 'doing' || state === 'running') {
    return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  }
  if (state === 'waiting_approval' || state === 'review' || state === 'pending') {
    return { bg: 'rgba(168, 85, 247, 0.16)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.45)' };
  }
  if (state === 'done' || state === 'approved' || state === 'completed' || state === 'ready' || state === 'idle') {
    return { bg: 'rgba(34, 197, 94, 0.14)', color: '#86efac', border: 'rgba(34, 197, 94, 0.35)' };
  }
  if (state === 'failed' || state === 'denied' || state === 'critical' || state === 'blocked') {
    return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  }
  return { bg: 'var(--surface-2)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

function makeClientId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export const AgentOrchestrationWorkspace: React.FC<AgentOrchestrationWorkspaceProps> = ({
  open,
  initialTab = 'tasks',
  preselectedAgent = null,
  onClose,
  onOpenTerminal,
  onOpenInspector,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [tab, setTab] = useState<'agents' | 'tasks' | 'approvals'>(initialTab);
  const [runtimes, setRuntimes] = useState<RuntimeInstallation[]>([]);
  const [agents, setAgents] = useState<RuntimeAgentRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [orchStatus, setOrchStatus] = useState<OrchestratorStatus | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // New persistent agent form state
  const [agentName, setAgentName] = useState(() => preselectedAgent?.name || '');
  const [agentRole, setAgentRole] = useState('coding_agent');
  const [agentAdapter, setAgentAdapter] = useState(() =>
    preselectedAgent?.harness && ['opencode', 'gemini_cli', 'agy'].includes(preselectedAgent.harness)
      ? preselectedAgent.harness
      : 'opencode',
  );
  const [agentWorkspace, setAgentWorkspace] = useState('.');
  const [agentPolicy, setAgentPolicy] = useState<PermissionProfileKind>('workspace_approve_writes');

  // New task form state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskCriteria, setTaskCriteria] = useState('');
  const [taskOwnerId, setTaskOwnerId] = useState('');
  const [taskMode, setTaskMode] = useState<'direct' | 'langgraph'>('direct');

  // Verification form per selected task
  const [verifyCmdText, setVerifyCmdText] = useState('');
  const [authorizeTestRun, setAuthorizeTestRun] = useState(false);

  const refreshAll = useCallback(
    async (withStatus = false) => {
      if (!isDesktop) return;
      try {
        const [agList, taskList, aprList] = await Promise.all([
          listRuntimeAgents(),
          listTasks(null, null, 100),
          listApprovals(null, null, 100),
        ]);
        setAgents(agList);
        setTasks(taskList);
        setApprovals(aprList);
        if (!taskOwnerId && agList.length > 0) {
          setTaskOwnerId(agList[0].id);
        }
        if (withStatus) {
          try {
            const st = await getOrchestratorStatus();
            setOrchStatus(st);
          } catch {
            // Sidecar stays dormant when idle until user dispatches a task
          }
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isDesktop, taskOwnerId],
  );

  useEffect(() => {
    if (!open || !isDesktop) return;
    let active = true;
    void Promise.all([
      listRuntimeAgents(),
      listTasks(null, null, 100),
      listApprovals(null, null, 100),
      probeCliRuntimes(false).catch(() => []),
    ])
      .then(([agList, taskList, aprList, runtimeList]) => {
        if (!active) return;
        setAgents(agList);
        setTasks(taskList);
        setApprovals(aprList);
        setRuntimes(runtimeList);
        setTaskOwnerId((prev) => prev || agList[0]?.id || '');
      })
      .catch((err) => {
        if (active) {
          setErrorBanner(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, [open, isDesktop]);

  // Bounded refresh ONLY while active runs or pending approvals exist
  const hasLiveActivity = useMemo(
    () =>
      Boolean(orchStatus && orchStatus.activeCount > 0) ||
      approvals.some((a) => a.decision === 'pending') ||
      tasks.some((t) => t.status === 'doing' || t.status === 'queued'),
    [orchStatus, approvals, tasks],
  );

  useEffect(() => {
    if (!open || !isDesktop || !hasLiveActivity) return;
    const timer = window.setInterval(() => {
      void refreshAll(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [open, isDesktop, hasLiveActivity, refreshAll]);

  const runtimeById = useMemo(() => {
    const m = new Map<string, RuntimeInstallation>();
    for (const r of runtimes) m.set(r.adapterId, r);
    return m;
  }, [runtimes]);

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.decision === 'pending'),
    [approvals],
  );
  const settledApprovals = useMemo(
    () => approvals.filter((a) => a.decision !== 'pending'),
    [approvals],
  );

  if (!open) return null;

  const handleSaveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    const trimmedName = agentName.trim();
    const trimmedWs = agentWorkspace.trim();
    if (!trimmedName || !trimmedWs) {
      setErrorBanner('Agent display name and workspace path are required.');
      return;
    }
    setBusyAction('create_agent');
    try {
      const now = new Date().toISOString();
      const id = makeClientId('agent');
      const saved = await upsertRuntimeAgent({
        id,
        displayName: trimmedName,
        role: agentRole.trim() || 'coding_agent',
        goal: '',
        department: null,
        runtimeAdapter: agentAdapter,
        providerId: null,
        modelPreference: null,
        effortPreference: null,
        workspaceRoot: trimmedWs,
        isolationMode: 'host_supervised',
        state: 'ready',
        deskItemId: preselectedAgent?.id ?? null,
        policyProfileJson: buildPolicyProfileJson(agentPolicy),
        budgetProfileJson: JSON.stringify({
          max_execution_time_s: 300,
          max_steps: 25,
          max_tool_requests: 40,
          concurrency_limit: orchStatus?.maxConcurrentCliAgents ?? 2,
          retry_budget: 1,
        }),
        lastTransitionReason: 'created_in_ui',
        createdAt: now,
        updatedAt: now,
      });
      setAgentName('');
      setTaskOwnerId(saved.id);
      onNotify?.(`Agent "${saved.displayName}" persisted (state: ${saved.state})`);
      await refreshAll(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    const desc = taskDescription.trim();
    if (!desc) {
      setErrorBanner('Task description is required.');
      return;
    }
    if (taskMode === 'direct' && !taskOwnerId) {
      setErrorBanner('Select a persistent owner agent for direct CLI execution.');
      return;
    }
    setBusyAction('create_task');
    try {
      const now = new Date().toISOString();
      const title = taskTitle.trim() || desc.slice(0, 64);
      await upsertTask({
        id: makeClientId('task'),
        title,
        description: desc,
        acceptanceCriteria: taskCriteria.trim() || null,
        ownerAgentId: taskOwnerId || null,
        parentTaskId: null,
        priority: 1,
        status: 'todo',
        executionMode: taskMode,
        dependenciesJson: '[]',
        createdAt: now,
        updatedAt: now,
      });
      setTaskTitle('');
      setTaskDescription('');
      setTaskCriteria('');
      onNotify?.(`Task "${title}" saved`);
      await refreshAll(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDispatch = async (task: TaskRecord) => {
    setErrorBanner(null);
    setBusyAction(`dispatch:${task.id}`);
    try {
      await dispatchOrchestratorTask(task.id, { wait: false, timeoutS: 300 });
      onNotify?.(`Dispatched task "${task.title}"`);
      await refreshAll(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancel = async (taskId: string) => {
    setErrorBanner(null);
    setBusyAction(`cancel:${taskId}`);
    try {
      await cancelOrchestratorTask(taskId);
      onNotify?.(`Cancellation requested for ${taskId}`);
      await refreshAll(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerify = async (taskId: string) => {
    setErrorBanner(null);
    setBusyAction(`verify:${taskId}`);
    try {
      const tokens = verifyCmdText
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const res = await verifyOrchestratorTask(taskId, {
        testCommand: tokens.length > 0 ? tokens : undefined,
        authorizeTestRun,
        requireTests: tokens.length > 0 || authorizeTestRun,
      });
      onNotify?.(
        res.verification.passed
          ? `Verified DONE: ${res.verification.reasons.join('; ')}`
          : `Held in ${res.task.status}: ${res.verification.reasons.join('; ')}`,
      );
      await refreshAll(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecision = async (
    approval: ApprovalRequestRecord,
    decision: 'approved' | 'denied',
  ) => {
    setErrorBanner(null);
    setBusyAction(`apr:${approval.id}`);
    try {
      await decideApproval(approval.id, decision, {
        decidedBy: 'desktop_operator',
        expectedActionDigest: approval.actionDigest,
      });
      onNotify?.(
        decision === 'approved'
          ? `Approved exact single-use operation (${approval.actionType})`
          : `Denied operation (${approval.actionType})`,
      );
      await refreshAll(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="export-modal open"
      data-testid="agent-orchestration-workspace"
      style={{ zIndex: 60 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="glass-card"
        style={{
          width: 'min(1060px, 94vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          background: 'var(--bg)',
          border: '1px solid var(--line)',
          padding: '18px 20px',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <span
              className="w-8 h-8 rounded-lg flex items-center justify-center"
              style={{
                background: 'rgba(168, 85, 247, 0.16)',
                border: '1px solid rgba(168, 85, 247, 0.35)',
                color: '#c084fc',
              }}
            >
              <i className="fa-solid fa-diagram-project text-sm"></i>
            </span>
            <div>
              <h3 className="text-[14px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                Agent Orchestrator &amp; Approval Gate
              </h3>
              <p className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Persistent SQLite lifecycle · Bounded async dispatch (max{' '}
                {orchStatus?.maxConcurrentCliAgents ?? 2} concurrent) · Exact single-use approvals
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isDesktop && (
              <div className="flex items-center gap-1.5 text-[10.5px] font-mono px-2.5 py-1 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-2)' }}>
                <span>Max Workers:</span>
                {[1, 2, 3].map((cap) => {
                  const active = (orchStatus?.maxConcurrentCliAgents ?? 2) === cap;
                  return (
                    <button
                      key={cap}
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => {
                        setBusyAction('cap');
                        void setOrchestratorConfig(cap)
                          .then((st) => {
                            setOrchStatus(st);
                            onNotify?.(`Concurrency limit set to ${st.maxConcurrentCliAgents} concurrent CLI agents`);
                          })
                          .catch((err) =>
                            setErrorBanner(err instanceof Error ? err.message : String(err)),
                          )
                          .finally(() => setBusyAction(null));
                      }}
                      className="px-1.5 py-0.5 rounded text-[10px]"
                      style={{
                        background: active ? 'var(--accent)' : 'transparent',
                        color: active ? '#fff' : 'var(--charcoal-3)',
                      }}
                    >
                      {cap}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              className="btn text-[11px]"
              onClick={() => void refreshAll(true)}
            >
              <i className="fa-solid fa-rotate text-[10px]"></i>
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Close orchestration workspace"
              onClick={onClose}
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        {/* Honesty & Isolation Notice */}
        <div
          className="px-3 py-2 rounded-lg border text-[10.5px] flex items-center justify-between gap-3 flex-wrap"
          style={{
            borderColor: 'var(--line-soft)',
            background: 'var(--surface-2)',
            color: 'var(--charcoal-2)',
          }}
        >
          <span>
            <strong style={{ color: '#fb923c' }}>Truthful Supervision:</strong> CLI processes run{' '}
            <code>host_supervised</code> under Windows Job Objects (not a filesystem/network OS
            sandbox). CLI-native billing remains separate from AtelierOS Gateway API usage.
          </span>
          {!isDesktop && (
            <span className="font-mono" style={{ color: '#fca5a5' }}>
              Web Preview Mode (Desktop Tauri IPC required for live runtime)
            </span>
          )}
        </div>

        {errorBanner && (
          <div
            className="px-3 py-2 rounded-lg border text-[11px]"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.45)',
              background: 'rgba(239, 68, 68, 0.12)',
              color: '#fca5a5',
            }}
          >
            {errorBanner}
          </div>
        )}

        {/* Sub-navigation tabs */}
        <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--line-soft)' }}>
          <button
            type="button"
            data-testid="orch-tab-agents"
            className={`btn text-[11.5px] ${tab === 'agents' ? 'btn-primary' : ''}`}
            onClick={() => setTab('agents')}
          >
            <i className="fa-solid fa-robot text-[10px]"></i>
            Persistent Agents ({agents.length})
          </button>
          <button
            type="button"
            data-testid="orch-tab-tasks"
            className={`btn text-[11.5px] ${tab === 'tasks' ? 'btn-primary' : ''}`}
            onClick={() => setTab('tasks')}
          >
            <i className="fa-solid fa-list-check text-[10px]"></i>
            Task Queue &amp; Verify ({tasks.length})
          </button>
          <button
            type="button"
            data-testid="orch-tab-approvals"
            className={`btn text-[11.5px] ${tab === 'approvals' ? 'btn-primary' : ''}`}
            onClick={() => setTab('approvals')}
          >
            <i className="fa-solid fa-shield-halved text-[10px]"></i>
            Approvals Gate ({pendingApprovals.length} pending)
          </button>
        </div>

        {/* Scrollable Content */}
        <div style={{ overflowY: 'auto', flex: 1, paddingRight: '4px' }} className="space-y-4">
          {tab === 'agents' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <form
                onSubmit={handleSaveAgent}
                className="md:col-span-5 p-3 rounded-lg border space-y-2.5"
                style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
              >
                <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Register Persistent Agent
                </div>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Display Name</span>
                  <input
                    className="w-full rounded border px-2.5 py-1.5 text-[11.5px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    placeholder="e.g. Backend Architect"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    <span>Runtime CLI</span>
                    <select
                      className="w-full rounded border px-2 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                      value={agentAdapter}
                      onChange={(e) => setAgentAdapter(e.target.value)}
                    >
                      {ADAPTER_OPTIONS.map((opt) => {
                        const probe = runtimeById.get(opt.id);
                        const instLabel = probe
                          ? probe.installationState === 'ready'
                            ? `v${probe.version || '?'}`
                            : 'missing'
                          : 'unprobed';
                        return (
                          <option key={opt.id} value={opt.id}>
                            {opt.label} · {instLabel}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    <span>Role</span>
                    <input
                      className="w-full rounded border px-2.5 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                      value={agentRole}
                      onChange={(e) => setAgentRole(e.target.value)}
                      placeholder="coding_agent"
                    />
                  </label>
                </div>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Canonical Workspace Root</span>
                  <input
                    className="w-full rounded border px-2.5 py-1.5 font-mono text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={agentWorkspace}
                    onChange={(e) => setAgentWorkspace(e.target.value)}
                    placeholder="C:\Users\...\repo"
                  />
                </label>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Permission Profile</span>
                  <select
                    className="w-full rounded border px-2 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={agentPolicy}
                    onChange={(e) => setAgentPolicy(e.target.value as PermissionProfileKind)}
                  >
                    {POLICY_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="text-[10px] leading-snug" style={{ color: 'var(--charcoal-3)' }}>
                  {POLICY_OPTIONS.find((p) => p.id === agentPolicy)?.desc}
                </div>

                <button
                  type="submit"
                  disabled={!isDesktop || busyAction === 'create_agent'}
                  className="btn btn-accent w-full justify-center text-[11.5px]"
                >
                  <i className="fa-solid fa-plus text-[10px]"></i>
                  Persist Agent Profile
                </button>
              </form>

              <div className="md:col-span-7 space-y-2">
                {agents.length === 0 ? (
                  <div
                    className="p-4 rounded-lg border text-[11.5px]"
                    style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}
                  >
                    No persistent agents registered yet. Create an agent profile on the left to bind
                    a CLI runtime, canonical workspace, and permission policy.
                  </div>
                ) : (
                  agents.map((ag) => {
                    const tone = stateTone(ag.state);
                    const rtProbe = runtimeById.get(ag.runtimeAdapter);
                    const prof = parsePolicyProfileName(ag.policyProfileJson);
                    return (
                      <div
                        key={ag.id}
                        className="p-3 rounded-lg border space-y-2"
                        style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                              {ag.displayName}{' '}
                              <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                                ({ag.id})
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono truncate max-w-[420px]" style={{ color: 'var(--charcoal-3)' }}>
                              {ag.runtimeAdapter} · {ag.workspaceRoot} · policy: {prof}
                            </div>
                          </div>
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-mono border"
                            style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                          >
                            {ag.state}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                            Isolation: <code>{ag.isolationMode}</code> ·{' '}
                            {rtProbe
                              ? rtProbe.installationState === 'ready'
                                ? `CLI v${rtProbe.version || 'ready'}`
                                : 'CLI missing — configure binary path in Settings'
                              : 'Runtime status on probe'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {ag.state !== 'ready' && ag.state !== 'working' && ag.state !== 'archived' && (
                              <button
                                type="button"
                                className="btn text-[10.5px]"
                                disabled={!isDesktop || Boolean(busyAction)}
                                onClick={() => {
                                  void transitionRuntimeAgent(ag.id, 'ready', 'operator_reset')
                                    .then(() => refreshAll(false))
                                    .catch((e) => setErrorBanner(String(e)));
                                }}
                              >
                                Mark Ready
                              </button>
                            )}
                            {onOpenInspector && (
                              <button
                                type="button"
                                className="btn text-[10.5px]"
                                onClick={() => onOpenInspector({ agentId: ag.id })}
                              >
                                <i className="fa-solid fa-magnifying-glass-chart text-[9px]"></i>
                                Inspect
                              </button>
                            )}
                            {onOpenTerminal && (
                              <button
                                type="button"
                                className="btn text-[10.5px]"
                                onClick={() =>
                                  onOpenTerminal({
                                    id: ag.id,
                                    name: ag.displayName,
                                    harness: ag.runtimeAdapter,
                                    model: ag.modelPreference ?? undefined,
                                  })
                                }
                              >
                                <i className="fa-solid fa-terminal text-[9px]"></i>
                                Terminal
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {tab === 'tasks' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <form
                onSubmit={handleCreateTask}
                className="md:col-span-5 p-3 rounded-lg border space-y-2.5"
                style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
              >
                <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Create &amp; Assign Task
                </div>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Title</span>
                  <input
                    className="w-full rounded border px-2.5 py-1.5 text-[11.5px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="e.g. Audit auth middleware tests"
                  />
                </label>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Instruction / Prompt</span>
                  <textarea
                    rows={3}
                    className="w-full rounded border px-2.5 py-1.5 text-[11.5px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={taskDescription}
                    onChange={(e) => setTaskDescription(e.target.value)}
                    placeholder="Describe the exact bounded task..."
                  />
                </label>

                <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Acceptance Criteria</span>
                  <input
                    className="w-full rounded border px-2.5 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={taskCriteria}
                    onChange={(e) => setTaskCriteria(e.target.value)}
                    placeholder="e.g. unit tests pass cleanly"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    <span>Owner Agent</span>
                    <select
                      className="w-full rounded border px-2 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                      value={taskOwnerId}
                      onChange={(e) => setTaskOwnerId(e.target.value)}
                    >
                      <option value="">-- Select Agent --</option>
                      {agents.map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          {ag.displayName} ({ag.runtimeAdapter})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    <span>Execution Path</span>
                    <select
                      className="w-full rounded border px-2 py-1.5 text-[11px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                      value={taskMode}
                      onChange={(e) => setTaskMode(e.target.value as 'direct' | 'langgraph')}
                    >
                      <option value="direct">Direct CLI (ACP)</option>
                      <option value="langgraph">LangGraph Durable Plan (Gateway API)</option>
                    </select>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={!isDesktop || busyAction === 'create_task'}
                  className="btn btn-accent w-full justify-center text-[11.5px]"
                >
                  <i className="fa-solid fa-plus text-[10px]"></i>
                  Create Task
                </button>

                <div
                  className="pt-2 border-t space-y-1.5"
                  style={{ borderColor: 'var(--line-soft)' }}
                >
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                    Evidence Verification Settings
                  </div>
                  <input
                    className="w-full rounded border px-2.5 py-1.5 font-mono text-[10.5px] bg-[#141110] text-[#f5ede4] border-[#3a2f29]"
                    value={verifyCmdText}
                    onChange={(e) => setVerifyCmdText(e.target.value)}
                    placeholder="Optional test argv (e.g. pytest -q)"
                  />
                  <label className="flex items-center gap-2 text-[10.5px] cursor-pointer" style={{ color: 'var(--charcoal-2)' }}>
                    <input
                      type="checkbox"
                      checked={authorizeTestRun}
                      onChange={(e) => setAuthorizeTestRun(e.target.checked)}
                    />
                    <span>Explicitly authorize executing test runner during Verify</span>
                  </label>
                </div>
              </form>

              <div className="md:col-span-7 space-y-2">
                {tasks.length === 0 ? (
                  <div
                    className="p-4 rounded-lg border text-[11.5px]"
                    style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}
                  >
                    No tasks persisted yet.
                  </div>
                ) : (
                  tasks.map((task) => {
                    const tone = stateTone(task.status);
                    const owner = agents.find((a) => a.id === task.ownerAgentId);
                    const ownerProbe = owner ? runtimeById.get(owner.runtimeAdapter) : undefined;
                    const missingBinary =
                      task.executionMode === 'direct' &&
                      Boolean(ownerProbe && ownerProbe.installationState !== 'ready');
                    let parsedVer: (VerificationReport & { authContext?: string; usage?: Record<string, unknown> | null }) | null = null;
                    if (task.verificationJson) {
                      try {
                        parsedVer = JSON.parse(task.verificationJson);
                      } catch {
                        parsedVer = null;
                      }
                    }

                    return (
                      <div
                        key={task.id}
                        className="p-3 rounded-lg border space-y-2"
                        style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                              {task.title}
                            </div>
                            <div className="text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                              {task.description}
                            </div>
                            <div className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                              id: {task.id} · mode: {task.executionMode}
                              {owner ? ` · owner: ${owner.displayName}` : ''}
                            </div>
                          </div>
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-mono border shrink-0"
                            style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                          >
                            {task.status}
                          </span>
                        </div>

                        {task.resultSummary && (
                          <div className="text-[10.5px] font-mono px-2 py-1 rounded" style={{ background: 'var(--surface-1)', color: 'var(--charcoal-2)' }}>
                            {task.resultSummary}
                          </div>
                        )}

                        {parsedVer && (
                          <div className="text-[10px] font-mono px-2 py-1 rounded border space-y-0.5" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                            <div>
                              Auth Context: <strong>{parsedVer.authContext || 'unrecorded'}</strong> · CLI Usage:{' '}
                              {parsedVer.usage ? JSON.stringify(parsedVer.usage) : 'Unknown / Not exposed by CLI'}
                            </div>
                            {Array.isArray(parsedVer.reasons) && parsedVer.reasons.length > 0 && (
                              <div>Verification: {parsedVer.reasons.join('; ')}</div>
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 flex-wrap">
                          {(task.status === 'todo' || task.status === 'blocked') && (
                            <button
                              type="button"
                              disabled={!isDesktop || missingBinary || Boolean(busyAction)}
                              title={
                                missingBinary
                                  ? `${owner?.runtimeAdapter} binary is not installed on host`
                                  : undefined
                              }
                              className="btn btn-accent text-[10.5px]"
                              onClick={() => void handleDispatch(task)}
                            >
                              <i className="fa-solid fa-play text-[9px]"></i>
                              {missingBinary ? 'CLI Not Installed' : 'Dispatch'}
                            </button>
                          )}
                          {(task.status === 'queued' || task.status === 'doing') && (
                            <button
                              type="button"
                              disabled={!isDesktop || Boolean(busyAction)}
                              className="btn text-[10.5px]"
                              onClick={() => void handleCancel(task.id)}
                            >
                              <i className="fa-solid fa-stop text-[9px]"></i>
                              Cancel
                            </button>
                          )}
                          {onOpenInspector && (
                            <button
                              type="button"
                              className="btn text-[10.5px]"
                              onClick={() => onOpenInspector({ agentId: task.ownerAgentId ?? null, taskId: task.id })}
                            >
                              <i className="fa-solid fa-magnifying-glass-chart text-[9px]"></i>
                              Inspect
                            </button>
                          )}
                          {task.status === 'review' && (
                            <button
                              type="button"
                              disabled={!isDesktop || Boolean(busyAction)}
                              className="btn btn-primary text-[10.5px]"
                              onClick={() => void handleVerify(task.id)}
                            >
                              <i className="fa-solid fa-check-double text-[9px]"></i>
                              Verify Evidence
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {tab === 'approvals' && (
            <div className="space-y-4" data-testid="orchestrator-approvals-panel">
              <div className="space-y-2">
                <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Pending Exact-Action Approvals ({pendingApprovals.length})
                </div>
                {pendingApprovals.length === 0 ? (
                  <div
                    className="p-4 rounded-lg border text-[11.5px]"
                    style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}
                  >
                    No pending approvals. When an ACP agent requests a workspace write, shell
                    command, or external tool call outside auto-policy, it pauses here awaiting
                    single-use authorization.
                  </div>
                ) : (
                  pendingApprovals.map((apr) => {
                    const riskTone = stateTone(apr.riskClass);
                    const targets = extractTargetPaths(apr.targetPathsJson);
                    return (
                      <div
                        key={apr.id}
                        data-testid={`approval-card-${apr.id}`}
                        className="p-3.5 rounded-lg border space-y-2"
                        style={{
                          borderColor: 'rgba(168, 85, 247, 0.45)',
                          background: 'var(--surface-2)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                              {apr.requestSummary}
                            </div>
                            <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                              agent: {apr.agentId}
                              {apr.taskId ? ` · task: ${apr.taskId}` : ''} · run: {apr.runId} · session: {apr.sessionId}
                            </div>
                          </div>
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-mono border shrink-0"
                            style={{
                              background: riskTone.bg,
                              color: riskTone.color,
                              borderColor: riskTone.border,
                            }}
                          >
                            risk: {apr.riskClass}
                          </span>
                        </div>

                        <div className="text-[10.5px] font-mono px-2.5 py-1.5 rounded space-y-0.5" style={{ background: 'var(--surface-1)', color: 'var(--charcoal-2)' }}>
                          <div>Workspace: {apr.workspaceRoot}</div>
                          {targets.length > 0 && <div>Targets: {targets.join(', ')}</div>}
                          <div title={apr.actionDigest}>
                            Action Digest (single-use): {apr.actionDigest.slice(0, 24)}…
                          </div>
                          <div>Expires: {apr.expiresAt}</div>
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            data-testid={`deny-req-${apr.id}`}
                            disabled={!isDesktop || Boolean(busyAction)}
                            className="btn text-[11px]"
                            onClick={() => void handleDecision(apr, 'denied')}
                          >
                            <i className="fa-solid fa-ban text-[10px]"></i>
                            Deny
                          </button>
                          <button
                            type="button"
                            data-testid={`approve-req-${apr.id}`}
                            disabled={!isDesktop || Boolean(busyAction)}
                            className="btn btn-accent text-[11px]"
                            onClick={() => void handleDecision(apr, 'approved')}
                          >
                            <i className="fa-solid fa-check text-[10px]"></i>
                            Approve Single Action
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {settledApprovals.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                    Recent Approval Ledger ({settledApprovals.length})
                  </div>
                  {settledApprovals.slice(0, 15).map((apr) => {
                    const tone = stateTone(apr.decision);
                    return (
                      <div
                        key={apr.id}
                        className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-[10.5px]"
                        style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium" style={{ color: 'var(--charcoal)' }}>
                            {apr.requestSummary}
                          </div>
                          <div className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                            by: {apr.decidedBy || 'system'} · decided: {apr.decidedAt || '-'} ·
                            consumed: {apr.consumedAt || 'unconsumed'}
                          </div>
                        </div>
                        <span
                          className="px-2 py-0.5 rounded text-[10px] font-mono border shrink-0"
                          style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                        >
                          {apr.decision}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
