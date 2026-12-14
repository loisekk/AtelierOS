import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { isStaffEmployee, type PlacedItemMeta, type AgentStatus, type Task } from '../../ai-agents/types';
import { getAgentShift, isAgentOnDuty, SHIFT_DEFINITIONS } from '../../simulation/shiftSchedule';
import { simulationTime } from '../../simulation/SimulationTimeService';
import type {
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
} from '../../office2d/types';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  cancelOrchestratorTask,
  dispatchOrchestratorTask,
  parsePolicyProfileName,
  upsertTask,
  verifyOrchestratorTask,
  type OrchestratorStatus,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import { canonicalizeRuntimeWorkspace, type RuntimeInstallation } from '../../../platform/runtimeSupervisor';
import type { SidecarLifecycleState } from '../../../platform/providerGateway';

export interface InspectorTargetContext {
  agentId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
}

interface RightPanelProps {
  mode: 'main' | 'settings';
  viewMode?: '3d' | '2d';
  placedItems: PlacedItemMeta[];
  selectedId: string | null;
  maxCapacity: number;
  roomArea: number;
  openCost: () => void;
  onStatusChange?: (id: string, status: AgentStatus) => void;
  onConfigure: (id: string) => void;
  onOpenTerminal?: (id: string) => void;
  onWalkTo: (id: string, destination: string) => void;
  onDeactivate?: (id: string) => void;
  onReactivate?: (id: string) => void;
  onOffboardRequest?: (employee: PlacedItemMeta) => void;
  auditLog?: Array<{ id: string; text: string; time: string }>;
  agentRuntimeMap?: Record<string, AgentRuntimeState2D>;
  helperBots?: HelperBotSnapshot[];
  selectedBotId?: string | null;
  onSelectBot?: (botId: string | null) => void;
  onBotCapability?: (botId: string, capability: HelperBotCapability) => void;
  onReturnBotDock?: (botId: string) => void;
  onSummonHelperBot?: (empId: string, capability: HelperBotCapability) => void;
  onOpenBlockingDoor?: (doorId: string) => void;
  brainResponses: string[];
  tasks: Task[];
  isConnected?: boolean;
  runtimeAgents?: RuntimeAgentRecord[];
  orchestratorTasks?: TaskRecord[];
  runtimeInstallations?: RuntimeInstallation[];
  orchestratorStatus?: OrchestratorStatus | null;
  sidecarState?: SidecarLifecycleState;
  availableWorkspaces?: string[];
  onRefreshOrchestration?: () => Promise<void>;
  onOpenInspector?: (ctx?: InspectorTargetContext) => void;
  onOpenAgentsNav?: () => void;
  onOpenRuntimeTerminalForAgent?: (agent: { id: string; name: string; harness?: string; model?: string }) => void;
  onNotify?: (msg: string) => void;
}

function makeTaskId(): string {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function taskStatusTone(status: string): { bg: string; color: string; border: string } {
  if (status === 'doing' || status === 'queued' || status === 'running') {
    return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  }
  if (status === 'review') {
    return { bg: 'rgba(168, 85, 247, 0.16)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.45)' };
  }
  if (status === 'done' || status === 'completed') {
    return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  }
  if (status === 'failed' || status === 'blocked') {
    return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  }
  return { bg: 'rgba(255, 255, 255, 0.05)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

/** Render recent lifecycle and workspace audit events shared across 2D and 3D panels. */
function AuditLogSection({ entries }: { entries: Array<{ id: string; text: string; time: string }> }) {
  if (entries.length === 0) return null;
  return (
    <div className="mt-2 pt-2 border-t space-y-1 max-h-24 overflow-y-auto scroll-thin" data-testid="lifecycle-audit-list" style={{ borderColor: 'var(--line-soft)' }}>
      {entries.slice(0, 6).map((ev) => (
        <div key={ev.id} className="text-[9.5px] font-mono leading-snug" style={{ color: 'var(--charcoal-2)' }}>
          <span style={{ color: '#fbbf24' }}>[{ev.time}]</span> {ev.text}
        </div>
      ))}
    </div>
  );
}

interface DispatchTaskCardProps {
  selectedEmployee?: PlacedItemMeta;
  runtimeAgents: RuntimeAgentRecord[];
  orchestratorTasks: TaskRecord[];
  runtimeInstallations: RuntimeInstallation[];
  orchestratorStatus: OrchestratorStatus | null;
  sidecarState: SidecarLifecycleState;
  availableWorkspaces: string[];
  onRefreshOrchestration?: () => Promise<void>;
  onOpenInspector?: (ctx?: InspectorTargetContext) => void;
  onOpenAgentsNav?: () => void;
  onOpenRuntimeTerminalForAgent?: (agent: { id: string; name: string; harness?: string; model?: string }) => void;
  onNotify?: (msg: string) => void;
}

const DispatchTaskCard: FC<DispatchTaskCardProps> = ({
  selectedEmployee,
  runtimeAgents,
  orchestratorTasks,
  runtimeInstallations,
  orchestratorStatus,
  sidecarState,
  availableWorkspaces,
  onRefreshOrchestration,
  onOpenInspector,
  onOpenAgentsNav,
  onOpenRuntimeTerminalForAgent,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [prompt, setPrompt] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [executionMode, setExecutionMode] = useState<'direct' | 'langgraph'>('direct');
  const [workspaceOverride, setWorkspaceOverride] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  const matchedAgentFromSelection = useMemo(() => {
    if (!selectedEmployee) return null;
    return (
      runtimeAgents.find((a) => a.deskItemId === selectedEmployee.id || a.id === selectedEmployee.id) ?? null
    );
  }, [runtimeAgents, selectedEmployee]);

  const effectiveAgentId = useMemo(() => {
    if (selectedAgentId && runtimeAgents.some((a) => a.id === selectedAgentId)) {
      return selectedAgentId;
    }
    if (matchedAgentFromSelection) return matchedAgentFromSelection.id;
    return runtimeAgents[0]?.id ?? '';
  }, [selectedAgentId, runtimeAgents, matchedAgentFromSelection]);

  const activeAgent = useMemo(
    () => runtimeAgents.find((a) => a.id === effectiveAgentId) ?? null,
    [runtimeAgents, effectiveAgentId],
  );

  const effectiveWorkspace = workspaceOverride ?? activeAgent?.workspaceRoot ?? '.';

  const activeInstallation = useMemo(() => {
    if (!activeAgent) return null;
    return runtimeInstallations.find((r) => r.adapterId === activeAgent.runtimeAdapter) ?? null;
  }, [activeAgent, runtimeInstallations]);

  const workspaceChoices = useMemo(() => {
    const set = new Set<string>();
    if (activeAgent?.workspaceRoot) set.add(activeAgent.workspaceRoot);
    for (const ag of runtimeAgents) {
      if (ag.workspaceRoot) set.add(ag.workspaceRoot);
    }
    for (const ws of availableWorkspaces) {
      if (ws) set.add(ws);
    }
    return Array.from(set);
  }, [activeAgent, runtimeAgents, availableWorkspaces]);

  const unavailabilityReason = useMemo(() => {
    if (!isDesktop) {
      return 'Native AtelierOS Windows desktop runtime required to dispatch persistent orchestration tasks.';
    }
    if (runtimeAgents.length === 0) {
      return 'No persistent agents registered yet. Register an agent in Home → Agents first.';
    }
    if (!activeAgent) {
      return 'Select an existing persistent agent before dispatching.';
    }
    if (activeAgent.state === 'archived' || activeAgent.state === 'failed') {
      return `Agent "${activeAgent.displayName}" is in state '${activeAgent.state}' — reset it to ready in Home → Agents.`;
    }
    if (executionMode === 'direct' && activeInstallation && activeInstallation.installationState !== 'ready') {
      return `${activeInstallation.displayName} is ${activeInstallation.installationState.replace('_', ' ')} on this host. Configure binary path in Providers/Settings or choose LangGraph mode.`;
    }
    if (sidecarState === 'error') {
      return 'Python sidecar reported an error. Check Engine status in Settings before dispatching.';
    }
    return null;
  }, [isDesktop, runtimeAgents.length, activeAgent, executionMode, activeInstallation, sidecarState]);

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchError(null);
    const trimmed = prompt.trim();
    if (!trimmed) {
      setDispatchError('Enter a task description before dispatching.');
      return;
    }
    if (unavailabilityReason) {
      setDispatchError(unavailabilityReason);
      return;
    }
    if (!activeAgent) return;

    setBusy('dispatch');
    try {
      const targetWs = effectiveWorkspace.trim() || activeAgent.workspaceRoot || '.';
      if (targetWs) {
        await canonicalizeRuntimeWorkspace(targetWs);
      }
      const now = new Date().toISOString();
      const taskId = makeTaskId();
      const title = trimmed.split('\n')[0].slice(0, 64);
      await upsertTask({
        id: taskId,
        title,
        description: trimmed,
        acceptanceCriteria: null,
        ownerAgentId: activeAgent.id,
        parentTaskId: null,
        priority: 1,
        status: 'todo',
        executionMode,
        dependenciesJson: '[]',
        createdAt: now,
        updatedAt: now,
      });
      await dispatchOrchestratorTask(taskId, { wait: false, timeoutS: 300 });
      setPrompt('');
      onNotify?.(`Dispatched "${title}" to ${activeAgent.displayName}`);
      await onRefreshOrchestration?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDispatchError(msg);
      onNotify?.(`Dispatch failed: ${msg}`);
    } finally {
      setBusy(null);
    }
  };

  const handleCancel = async (taskId: string) => {
    setDispatchError(null);
    setBusy(`cancel:${taskId}`);
    try {
      await cancelOrchestratorTask(taskId);
      onNotify?.(`Cancellation requested for ${taskId}`);
      await onRefreshOrchestration?.();
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleVerify = async (taskId: string) => {
    setDispatchError(null);
    setBusy(`verify:${taskId}`);
    try {
      const res = await verifyOrchestratorTask(taskId, { authorizeTestRun: false });
      onNotify?.(`Task ${taskId} verification -> ${res.task.status}`);
      await onRefreshOrchestration?.();
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const visibleTasks = useMemo(() => orchestratorTasks.slice(0, 4), [orchestratorTasks]);
  const policyLabel = activeAgent ? parsePolicyProfileName(activeAgent.policyProfileJson) : 'workspace_approve_writes';

  return (
    <div className="glass-card space-y-2.5" data-testid="right-dispatch-card">
      <div className="flex items-center justify-between gap-2">
        <div className="panel-section-title" style={{ marginBottom: 0 }}>Dispatch Task</div>
        <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
          {orchestratorStatus
            ? `${orchestratorStatus.activeCount}/${orchestratorStatus.maxConcurrentCliAgents} active`
            : sidecarState === 'ready'
              ? 'Sidecar ready'
              : `Sidecar ${sidecarState}`}
        </span>
      </div>

      <form onSubmit={(e) => void handleDispatch(e)} className="space-y-2">
        <textarea
          data-testid="right-dispatch-prompt"
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe a bounded coding or verification task..."
          className="w-full px-2.5 py-1.5 rounded-md border bg-transparent text-[11px] resize-none"
          style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
        />

        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="block text-[9px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
              Agent
            </label>
            <select
              data-testid="right-dispatch-agent"
              value={effectiveAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              disabled={runtimeAgents.length === 0}
              className="w-full px-2 py-1 rounded border text-[10.5px] font-mono"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--bg-2)' }}
            >
              {runtimeAgents.length === 0 ? (
                <option value="">No registered agents</option>
              ) : (
                runtimeAgents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.displayName} ({ag.runtimeAdapter})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-[9px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
              Mode
            </label>
            <select
              data-testid="right-dispatch-mode"
              value={executionMode}
              onChange={(e) => setExecutionMode(e.target.value as 'direct' | 'langgraph')}
              className="w-full px-2 py-1 rounded border text-[10.5px] font-mono"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--bg-2)' }}
            >
              <option value="direct">Direct CLI (ACP)</option>
              <option value="langgraph">LangGraph (Gateway)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[9px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
            Project / Workspace
          </label>
          <input
            data-testid="right-dispatch-workspace"
            list="right-dispatch-workspaces"
            value={effectiveWorkspace}
            onChange={(e) => setWorkspaceOverride(e.target.value)}
            placeholder="Canonical workspace root"
            className="w-full px-2 py-1 rounded border bg-transparent text-[10px] font-mono"
            style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
          />
          {workspaceChoices.length > 0 && (
            <datalist id="right-dispatch-workspaces">
              {workspaceChoices.map((ws) => (
                <option key={ws} value={ws} />
              ))}
            </datalist>
          )}
        </div>

        {activeAgent && (
          <div
            className="px-2 py-1.5 rounded text-[9.5px] font-mono space-y-0.5"
            style={{ background: 'rgba(0, 0, 0, 0.28)', color: 'var(--charcoal-2)' }}
          >
            <div className="flex justify-between gap-2">
              <span style={{ color: 'var(--charcoal-3)' }}>Runtime</span>
              <span className="truncate">
                {activeAgent.runtimeAdapter}
                {activeInstallation
                  ? ` · ${activeInstallation.installationState === 'ready' ? `v${activeInstallation.version ?? 'ready'}` : activeInstallation.installationState}`
                  : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span style={{ color: 'var(--charcoal-3)' }}>Policy / Isolation</span>
              <span className="truncate">
                {policyLabel} · {activeAgent.isolationMode}
              </span>
            </div>
          </div>
        )}

        {unavailabilityReason && (
          <div
            data-testid="right-dispatch-unavailable"
            className="px-2 py-1.5 rounded border text-[9.5px] leading-snug"
            style={{
              borderColor: 'rgba(251, 191, 36, 0.35)',
              background: 'rgba(251, 191, 36, 0.09)',
              color: '#fde68a',
            }}
          >
            <div>{unavailabilityReason}</div>
            {runtimeAgents.length === 0 && onOpenAgentsNav && (
              <button
                type="button"
                className="mt-1 underline text-[9.5px] font-semibold"
                onClick={onOpenAgentsNav}
              >
                Open Home → Agents to register
              </button>
            )}
          </div>
        )}

        {dispatchError && (
          <div
            className="px-2 py-1.5 rounded border text-[9.5px] leading-snug"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.42)',
              background: 'rgba(239, 68, 68, 0.12)',
              color: '#fca5a5',
            }}
          >
            {dispatchError}
          </div>
        )}

        <button
          type="submit"
          data-testid="right-dispatch-submit"
          disabled={Boolean(unavailabilityReason) || !prompt.trim() || busy === 'dispatch'}
          className="btn btn-accent w-full justify-center text-[11px] disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <i className={`fa-solid ${busy === 'dispatch' ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'} text-[10px]`}></i>
          {busy === 'dispatch' ? 'Dispatching…' : 'Dispatch Task'}
        </button>
      </form>

      {visibleTasks.length > 0 && (
        <div className="pt-2 border-t space-y-1.5" data-testid="right-dispatch-tasks" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="text-[9.5px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
            Dispatched Tasks ({orchestratorTasks.length})
          </div>
          {visibleTasks.map((t) => {
            const tone = taskStatusTone(t.status);
            const owner = runtimeAgents.find((a) => a.id === t.ownerAgentId);
            return (
              <div
                key={t.id}
                className="p-2 rounded border space-y-1"
                style={{ borderColor: 'var(--line-soft)', background: 'rgba(0, 0, 0, 0.24)' }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10.5px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                    {t.title || t.description}
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9px] font-mono border shrink-0 uppercase"
                    style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                  >
                    {t.status}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[9px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="truncate">
                    {owner ? owner.displayName : 'unassigned'} · {t.executionMode}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {(t.status === 'queued' || t.status === 'doing') && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void handleCancel(t.id)}
                        className="px-1.5 py-0.5 rounded border hover:text-white"
                        style={{ borderColor: 'var(--line-soft)', color: '#fca5a5' }}
                      >
                        Cancel
                      </button>
                    )}
                    {t.status === 'review' && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void handleVerify(t.id)}
                        className="px-1.5 py-0.5 rounded border hover:text-white"
                        style={{ borderColor: 'rgba(168, 85, 247, 0.45)', color: '#e9d5ff' }}
                      >
                        Verify
                      </button>
                    )}
                    {owner && onOpenRuntimeTerminalForAgent && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRuntimeTerminalForAgent({
                            id: owner.id,
                            name: owner.displayName,
                            harness: owner.runtimeAdapter,
                            model: owner.modelPreference ?? undefined,
                          })
                        }
                        className="px-1.5 py-0.5 rounded border hover:text-white"
                        style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-2)' }}
                        title="Open Terminal"
                      >
                        Term
                      </button>
                    )}
                    {onOpenInspector && (
                      <button
                        type="button"
                        onClick={() => onOpenInspector({ taskId: t.id, agentId: t.ownerAgentId })}
                        className="px-1.5 py-0.5 rounded border hover:text-white"
                        style={{ borderColor: 'var(--line-soft)', color: '#fed7aa' }}
                        title="Open Inspector"
                      >
                        Inspect
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const RightPanel: FC<RightPanelProps> = ({
  mode,
  viewMode = '3d',
  placedItems,
  selectedId,
  maxCapacity,
  roomArea,
  openCost,
  onConfigure,
  onOpenTerminal,
  onWalkTo,
  onDeactivate,
  onReactivate,
  onOffboardRequest,
  auditLog = [],
  agentRuntimeMap = {},
  helperBots = [],
  selectedBotId = null,
  onSelectBot,
  onBotCapability,
  onReturnBotDock,
  onSummonHelperBot,
  onOpenBlockingDoor,
  brainResponses,
  tasks,
  isConnected = false,
  runtimeAgents = [],
  orchestratorTasks = [],
  runtimeInstallations = [],
  orchestratorStatus = null,
  sidecarState = 'stopped',
  availableWorkspaces = [],
  onRefreshOrchestration,
  onOpenInspector,
  onOpenAgentsNav,
  onOpenRuntimeTerminalForAgent,
  onNotify,
}) => {
  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const pct = maxCapacity > 0 ? Math.min(100, Math.round((seats / maxCapacity) * 100)) : 0;
  const overCapacity = seats > maxCapacity;

  const employees = placedItems.filter(isStaffEmployee);
  const selectedEmployee = placedItems.find((i) => i.id === selectedId && isStaffEmployee(i));
  const selectedRuntime = selectedEmployee ? agentRuntimeMap[selectedEmployee.id] : undefined;
  const selectedBot = helperBots.find((b) => b.id === selectedBotId) ?? null;

  const workingCount = employees.filter((e) => e.status === 'working').length;
  const idleCount = employees.filter((e) => e.status === 'idle').length;
  const onLeaveCount = employees.filter((e) => e.status === 'on_leave').length;
  const activeTasksCount =
    tasks.filter((t) => t.status === 'running' || t.status === 'queued').length +
    orchestratorTasks.filter((t) => t.status === 'doing' || t.status === 'queued').length;
  const activeBotsCount = helperBots.filter((b) => b.state !== 'idle').length;
  const errorCount = employees.filter((e) => e.status === 'error').length;
  const systemHealth = isConnected ? Math.max(10, 100 - errorCount * 20) : null;
  const isOnLeave = selectedEmployee?.status === 'on_leave';

  const linkedPersistentAgent = useMemo(() => {
    if (!selectedEmployee) return null;
    return (
      runtimeAgents.find((a) => a.deskItemId === selectedEmployee.id || a.id === selectedEmployee.id) ?? null
    );
  }, [runtimeAgents, selectedEmployee]);

  if (mode === 'main') {
    const is2d = viewMode === '2d';
    const displayState = (
      selectedRuntime?.motionState ??
      (isConnected ? selectedEmployee?.status ?? 'idle' : 'offline')
    )
      .replace('_', ' ')
      .toUpperCase();

    return (
      <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
        {/* 1. Company Status Card */}
        <div className="glass-card">
          <div className="panel-section-title">Company Status</div>
          <div className="space-y-1">
            <div className="status-stat-row">
              <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                <i className="fa-solid fa-users text-[10px]"></i> Total Employees
              </span>
              <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                {employees.length}
              </span>
            </div>
            <div className="status-stat-row">
              <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                <span className="w-2 h-2 rounded-full" style={{ background: 'var(--success)' }}></span> Working
              </span>
              <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--success)' }}>
                {workingCount}
              </span>
            </div>
            <div className="status-stat-row">
              <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                <span className="w-2 h-2 rounded-full" style={{ background: 'var(--charcoal-3)' }}></span> Idle
              </span>
              <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                {idleCount}
              </span>
            </div>
            {onLeaveCount > 0 && (
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: '#fbbf24' }}></span> On Leave
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: '#fbbf24' }}>
                  {onLeaveCount}
                </span>
              </div>
            )}
            <div className="status-stat-row">
              <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                <span className="w-2 h-2 rounded-full" style={{ background: '#38bdf8' }}></span> Active Tasks
              </span>
              <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                {activeTasksCount}
              </span>
            </div>
            {is2d && (
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <i className="fa-solid fa-robot text-[10px]" style={{ color: '#38bdf8' }}></i> Helper Bots
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                  {helperBots.length} ({activeBotsCount} active)
                </span>
              </div>
            )}
            <div className="status-stat-row">
              <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                <i className="fa-solid fa-gear text-[10px]" style={{ color: isConnected ? '#fbbf24' : 'var(--danger)' }}></i>{' '}
                System Health
              </span>
              <span
                className="font-mono font-bold text-[12px]"
                style={{ color: isConnected ? 'var(--success)' : 'var(--danger)' }}
              >
                {isConnected ? `${systemHealth}%` : 'Offline'}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Phase 4 Right Panel Dispatch Task (Real Phase 3 Orchestrator APIs) */}
        <DispatchTaskCard
          selectedEmployee={selectedEmployee}
          runtimeAgents={runtimeAgents}
          orchestratorTasks={orchestratorTasks}
          runtimeInstallations={runtimeInstallations}
          orchestratorStatus={orchestratorStatus}
          sidecarState={sidecarState}
          availableWorkspaces={availableWorkspaces}
          onRefreshOrchestration={onRefreshOrchestration}
          onOpenInspector={onOpenInspector}
          onOpenAgentsNav={onOpenAgentsNav}
          onOpenRuntimeTerminalForAgent={onOpenRuntimeTerminalForAgent}
          onNotify={onNotify}
        />

        {/* 3. Helper Bot Inspector Card (2D selection) */}
        {is2d && selectedBot && (
          <div className="glass-card" data-testid="helper-bot-inspector-card">
            <div className="flex items-center justify-between mb-1.5">
              <div className="panel-section-title" style={{ marginBottom: 0 }}>Helper Bot</div>
              <button
                type="button"
                className="text-[10px] font-mono opacity-75 hover:opacity-100"
                style={{ color: 'var(--charcoal-3)' }}
                onClick={() => onSelectBot?.(null)}
              >
                Close
              </button>
            </div>
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-bold" style={{ color: 'var(--charcoal)' }}>
                    {selectedBot.name}
                  </div>
                  <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {selectedBot.modelLabel}
                  </div>
                </div>
                <span
                  className="text-[9.5px] font-mono px-1.5 py-0.5 rounded uppercase"
                  style={{
                    background:
                      selectedBot.state === 'blocked'
                        ? 'rgba(239,68,68,0.18)'
                        : selectedBot.state === 'assisting' || selectedBot.state === 'delivering'
                          ? 'rgba(74,222,128,0.18)'
                          : 'rgba(56,189,248,0.18)',
                    color:
                      selectedBot.state === 'blocked'
                        ? '#f87171'
                        : selectedBot.state === 'assisting' || selectedBot.state === 'delivering'
                          ? '#4ade80'
                          : '#7dd3fc',
                  }}
                >
                  {selectedBot.state.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="text-[10px] font-mono space-y-0.5 p-2 rounded" style={{ background: 'rgba(0,0,0,0.28)' }}>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--charcoal-3)' }}>Location</span>
                  <span style={{ color: 'var(--charcoal)' }}>{selectedBot.locationLabel}</span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--charcoal-3)' }}>Default Pod</span>
                  <span style={{ color: 'var(--charcoal)' }}>{selectedBot.defaultPodId ?? selectedBot.homeRoom}</span>
                </div>
                {selectedBot.assignedEmployeeName && (
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--charcoal-3)' }}>Assigned To</span>
                    <span style={{ color: '#4ade80' }}>{selectedBot.assignedEmployeeName}</span>
                  </div>
                )}
                {selectedBot.activeTaskLabel && (
                  <div className="flex justify-between gap-2">
                    <span style={{ color: 'var(--charcoal-3)' }}>Task</span>
                    <span className="truncate" style={{ color: '#7dd3fc' }}>{selectedBot.activeTaskLabel}</span>
                  </div>
                )}
              </div>

              {selectedBot.blockedReason && (
                <div
                  className="p-2 rounded text-[10px]"
                  style={{ background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5' }}
                >
                  <div className="mb-1">{selectedBot.blockedReason}</div>
                  {selectedBot.blockingDoorId && onOpenBlockingDoor && (
                    <button
                      type="button"
                      className="btn w-full justify-center text-[10px]"
                      onClick={() => onOpenBlockingDoor(selectedBot.blockingDoorId!)}
                    >
                      <i className="fa-solid fa-door-open text-[10px]"></i> Open Blocking Door
                    </button>
                  )}
                </div>
              )}

              <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                  Capabilities &amp; Dispatch (or Drag on Map)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'carry_documents')}>Carry Docs</button>
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'deliver_object')}>Deliver Item</button>
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'move_between_workstations')}>Next Pod</button>
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'fetch_equipment')}>Fetch Equip</button>
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'assist_research')}>Assist Research</button>
                  <button type="button" className="btn justify-center text-[10px]" onClick={() => onReturnBotDock?.(selectedBot.id)}>Return Dock</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. Employee Workstation Inspection & Movement Control Card */}
        <div className="glass-card" data-testid="employee-inspection-card">
          <div className="panel-section-title">
            {is2d ? 'Employee Inspection' : 'Employee Workstation'}
          </div>
          {!selectedEmployee ? (
            <div className="text-[11px] py-2 leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
              {is2d
                ? 'Click any employee on the floor to inspect details, or drag them onto any destination to walk there.'
                : 'Select an employee in the office to view their details.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-bold" style={{ color: 'var(--charcoal)' }}>
                    {selectedEmployee.config?.name || selectedEmployee.name}
                  </div>
                  <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {selectedEmployee.role}
                    {selectedEmployee.config?.model ? ` · ${selectedEmployee.config.model}` : ''}
                  </div>
                  {(() => {
                    const shift = getAgentShift(selectedEmployee);
                    const def = SHIFT_DEFINITIONS[shift];
                    const onDuty = isAgentOnDuty(selectedEmployee, simulationTime.getState().minutesOfDay);
                    return (
                      <div
                        className="mt-1 flex items-center gap-1.5 text-[10px] font-mono"
                        data-testid={is2d ? 'employee-shift-badge' : 'employee-shift-badge-3d'}
                      >
                        <span className="px-1.5 py-0.5 rounded border" style={{ borderColor: def.badgeColor, color: def.badgeColor }}>
                          {def.shortLabel}
                        </span>
                        <span style={{ color: onDuty ? 'var(--success)' : 'var(--charcoal-3)' }}>
                          {onDuty ? 'On Duty' : 'Off Shift'}
                        </span>
                      </div>
                    );
                  })()}
                </div>
                <span
                  className="text-[9.5px] font-mono px-1.5 py-0.5 rounded uppercase"
                  style={{
                    background:
                      selectedRuntime?.motionState === 'blocked'
                        ? 'rgba(239,68,68,0.18)'
                        : selectedRuntime?.motionState === 'walking' || selectedRuntime?.motionState === 'approaching_workstation'
                          ? 'rgba(56,189,248,0.18)'
                          : 'rgba(168,85,247,0.16)',
                    color:
                      selectedRuntime?.motionState === 'blocked'
                        ? '#f87171'
                        : selectedRuntime?.motionState === 'walking' || selectedRuntime?.motionState === 'approaching_workstation'
                          ? '#7dd3fc'
                          : '#e9d5ff',
                  }}
                >
                  {is2d ? displayState : (selectedEmployee.status?.toUpperCase() ?? 'IDLE')}
                </span>
              </div>

              {selectedRuntime && (
                <div className="text-[10px] font-mono space-y-0.5 p-2 rounded" style={{ background: 'rgba(0,0,0,0.28)' }}>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--charcoal-3)' }}>Location</span>
                    <span style={{ color: 'var(--charcoal)' }}>{selectedRuntime.locationLabel}</span>
                  </div>
                  {selectedRuntime.targetLabel && (
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--charcoal-3)' }}>Destination</span>
                      <span style={{ color: '#7dd3fc' }}>{selectedRuntime.targetLabel}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--charcoal-3)' }}>Backend</span>
                    <span style={{ color: isConnected ? 'var(--success)' : 'var(--charcoal-3)' }}>
                      {isConnected ? 'Connected' : 'Offline (local nav)'}
                    </span>
                  </div>
                </div>
              )}

              {selectedRuntime?.blockedReason && (
                <div
                  className="p-2 rounded text-[10px]"
                  style={{ background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5' }}
                >
                  <div className="mb-1">{selectedRuntime.blockedReason}</div>
                  {selectedRuntime.blockingDoorId && onOpenBlockingDoor && (
                    <button
                      type="button"
                      className="btn w-full justify-center text-[10px]"
                      onClick={() => onOpenBlockingDoor(selectedRuntime.blockingDoorId!)}
                    >
                      <i className="fa-solid fa-door-open text-[10px]"></i> Open Blocking Door
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" className="btn btn-primary justify-center text-[10px]" onClick={() => onConfigure(selectedEmployee.id)}>
                  <i className="fa-solid fa-sliders text-[10px]"></i> Config
                </button>
                {onOpenTerminal && (
                  <button
                    type="button"
                    data-testid={is2d ? 'open-agent-terminal-btn' : 'open-agent-terminal-btn-3d'}
                    className="btn justify-center text-[10px]"
                    onClick={() => onOpenTerminal(selectedEmployee.id)}
                  >
                    <i className="fa-solid fa-terminal text-[10px]"></i> Terminal
                  </button>
                )}
                {onOpenInspector && (
                  <button
                    type="button"
                    data-testid={is2d ? 'open-agent-inspector-btn' : 'open-agent-inspector-btn-3d'}
                    className="btn justify-center text-[10px]"
                    onClick={() =>
                      onOpenInspector({
                        agentId: linkedPersistentAgent?.id ?? selectedEmployee.id,
                      })
                    }
                  >
                    <i className="fa-solid fa-magnifying-glass-chart text-[10px]" style={{ color: '#c084fc' }}></i>{' '}
                    Inspector
                  </button>
                )}
                {(onDeactivate || onReactivate) && (
                  <button
                    type="button"
                    data-testid="toggle-active-employee-btn"
                    className="btn justify-center text-[10px]"
                    onClick={() => (isOnLeave ? onReactivate?.(selectedEmployee.id) : onDeactivate?.(selectedEmployee.id))}
                  >
                    <i className={`fa-solid ${isOnLeave ? 'fa-user-check' : 'fa-user-clock'} text-[10px]`}></i>
                    {isOnLeave ? 'Activate' : 'Deactivate'}
                  </button>
                )}
                {onOffboardRequest && (
                  <button
                    type="button"
                    data-testid="offboard-employee-btn"
                    className="btn justify-center text-[10px] col-span-2"
                    style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.35)' }}
                    onClick={() => onOffboardRequest(selectedEmployee)}
                  >
                    <i className="fa-solid fa-user-minus text-[10px]"></i> Offboard
                  </button>
                )}
              </div>

              <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                  {isOnLeave ? 'Deactivated (On Leave) — Reactivate to assign movement' : 'Move / Navigate'}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'meeting_table')}>Meeting</button>
                  <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'knowledge_center')}>Knowledge</button>
                  <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'ceo_center')}>CEO Brain</button>
                  {is2d && (
                    <>
                      <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'ai_club')}>AI Club</button>
                      <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'pond_bridge')}>Pond Bridge</button>
                    </>
                  )}
                  <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'desk')}>Return Desk</button>
                </div>
              </div>

              {is2d && onSummonHelperBot && helperBots.length > 0 && (
                <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                    Summon Helper Bot
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'assist_research')}>Assist</button>
                    <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'carry_documents')}>Docs</button>
                    <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'fetch_equipment')}>Equip</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 5. Live Activity Card (Zero fabricated activity!) */}
        <div className="glass-card" data-testid="live-activity-card">
          <div className="panel-section-title">Live Activity</div>
          {tasks.length === 0 && auditLog.length === 0 ? (
            <div className="text-[10.5px] py-2 leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
              {isConnected
                ? 'No active gateway tasks running. Dispatch work to view real-time team logs.'
                : 'Gateway offline — no simulated live activity. Dispatch persistent CLI tasks above or move employees locally.'}
            </div>
          ) : (
            <>
              {tasks.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto scroll-thin">
                  {tasks.map((t) => (
                    <div key={t.id} className="activity-item-pixel">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full flex-shrink-0"
                          style={{ background: t.status === 'running' ? '#34d399' : t.status === 'failed' ? '#f87171' : '#38bdf8' }}
                        ></span>
                        <span className="text-[10.5px] truncate" style={{ color: 'var(--charcoal)' }}>{t.prompt}</span>
                      </div>
                      <span className="text-[9px] font-mono uppercase flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>
                        {t.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <AuditLogSection entries={auditLog} />
            </>
          )}
        </div>

        {/* 6. AI Brain Response Card */}
        <div className="glass-card" data-testid="brain-response-card">
          <div className="panel-section-title">AI Brain Response</div>
          {brainResponses.length === 0 ? (
            <div className="text-[10.5px] py-2" style={{ color: 'var(--charcoal-3)' }}>
              {isConnected ? 'CEO Brain idle. Dispatch a task to begin.' : 'Offline — connect backend gateway or dispatch a CLI task above.'}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto scroll-thin pr-1">
              {brainResponses.map((line, i) => (
                <div key={i} className="text-[10px] font-mono p-1.5 rounded bg-black/40 border border-purple-900/40" style={{ color: '#e9d5ff' }}>
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
      <div className="glass-card">
        <div className="panel-section-title">Capacity Planner</div>
        <div className="mb-3">
          <div className="flex justify-between text-[11px] mb-1.5">
            <span style={{ color: 'var(--charcoal-3)' }}>Occupancy</span>
            <span className="font-mono"><span className="font-semibold">{pct}</span>% of max</span>
          </div>
          <div className="meter"><div className="meter-fill" style={{ width: `${pct}%` }}></div></div>
        </div>
        <div className="space-y-0.5">
          <div className="stat-row"><span className="stat-label">Seats placed</span><span className="stat-value font-mono">{seats}</span></div>
          <div className="stat-row"><span className="stat-label">Floor area</span><span className="stat-value font-mono">{roomArea} m²</span></div>
        </div>
      </div>
      <div className="glass-card">
        <div className="stat-row" style={{ paddingBottom: 8 }}>
          <span className="stat-label flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: overCapacity ? 'var(--danger)' : 'var(--success)' }}></span>
            Fire egress
          </span>
          <span className="stat-value text-[12px]" style={{ color: overCapacity ? 'var(--danger)' : 'var(--charcoal)' }}>{overCapacity ? 'Over limit' : 'Compliant'}</span>
        </div>
      </div>
      <div className="glass-card">
        <div className="panel-section-title">Live Costing</div>
        <div className="flex items-baseline justify-between mb-3">
          <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>Estimated total</span>
          <span className="font-display font-black text-2xl" style={{ color: 'var(--accent)' }}>${total.toLocaleString()}</span>
        </div>
        <button className="btn btn-primary w-full justify-center" onClick={openCost}><i className="fa-solid fa-receipt text-[11px]"></i>View breakdown</button>
      </div>
      <div className="glass-card">
        <div className="panel-section-title">Placed Items</div>
        {placedItems.length === 0 ? <div className="text-[11px] text-center py-4" style={{ color: 'var(--charcoal-3)' }}>No items yet.</div> : (
          <div className="space-y-1.5">
            {placedItems.map((item) => (
              <div key={item.id} className="flex items-center gap-2.5 p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(34, 27, 24, 0.72)' }}>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{item.name}</div>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>${item.price}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
