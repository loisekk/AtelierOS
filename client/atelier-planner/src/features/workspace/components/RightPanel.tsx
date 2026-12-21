import { useEffect, useMemo, useState } from 'react';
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
  makeClientId,
  parsePolicyProfileName,
  upsertTask,
  verifyOrchestratorTask,
  type OrchestratorStatus,
  type ProjectorSourceBinding,
  type ProjectorSourceKind,
  type RuntimeAgentRecord,
  type SubagentActivationRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import {
  canonicalizeRuntimeWorkspace,
  fetchRuntimeCapabilities,
  getPersistedSessionHistory,
  listPersistedRuntimeSessions,
  type AcpCapabilitiesEntry,
  type RuntimeInstallation,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import { resolveInspectedAgentId } from '../agentBadgeModel';
import { CliModelPicker } from './CliModelPicker';
import { ProjectPicker } from './ProjectPicker';
import { resolveLinkedRuntimeAgent } from '../phase4Contracts';
import { resolveRuntimeTruthDimensions } from '../runtimeTruthModel';
import {
  buildUnifiedModelOptions,
  type ProviderWithVaultView,
  type SidecarLifecycleState,
} from '../../../platform/providerGateway';
import { CollapsibleInspectorSection, StatusPill } from './OperationalInspectorSections';

export interface InspectorTargetContext {
  agentId?: string | null;
  deskItemId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
}

interface RightPanelProps {
  mode: 'main' | 'settings';
  viewMode?: '3d' | '2d';
  placedItems: PlacedItemMeta[];
  selectedId: string | null;
  hoveredId?: string | null;
  onClearPin?: () => void;
  subagentActivations?: SubagentActivationRecord[];
  liveSessions?: SupervisedSessionInfo[];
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
  providers?: ProviderWithVaultView[];
  sidecarState?: SidecarLifecycleState;
  availableWorkspaces?: string[];
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onRefreshOrchestration?: () => Promise<void>;
  onOpenInspector?: (ctx?: InspectorTargetContext) => void;
  onLinkEmployeeRuntimeAgent?: (employee: PlacedItemMeta) => void;
  onOpenAgentsNav?: () => void;
  onOpenTasksNav?: () => void;
  onOpenProcessesNav?: () => void;
  onOpenRuntimeTerminalForAgent?: (agent: { id: string; name: string; harness?: string; model?: string }) => void;
  selectedChildActivation?: SubagentActivationRecord | null;
  onSelectChildActivation?: (act: SubagentActivationRecord | null) => void;
  projectorBindings?: Record<string, ProjectorSourceBinding>;
  onUpdateProjectorBinding?: (displayId: string, binding: ProjectorSourceBinding | null) => void;
  onNotify?: (msg: string) => void;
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
  providers: ProviderWithVaultView[];
  sidecarState: SidecarLifecycleState;
  availableWorkspaces: string[];
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onRefreshOrchestration?: () => Promise<void>;
  onOpenInspector?: (ctx?: InspectorTargetContext) => void;
  onLinkEmployeeRuntimeAgent?: (employee: PlacedItemMeta) => void;
  onOpenAgentsNav?: () => void;
  onOpenTasksNav?: () => void;
  onOpenProcessesNav?: () => void;
  onOpenRuntimeTerminalForAgent?: (agent: { id: string; name: string; harness?: string; model?: string }) => void;
  selectedChildActivation?: SubagentActivationRecord | null;
  onSelectChildActivation?: (act: SubagentActivationRecord | null) => void;
  projectorBindings?: Record<string, ProjectorSourceBinding>;
  onUpdateProjectorBinding?: (displayId: string, binding: ProjectorSourceBinding | null) => void;
  onNotify?: (msg: string) => void;
}

const DispatchTaskCard: FC<DispatchTaskCardProps> = ({
  selectedEmployee,
  runtimeAgents,
  orchestratorTasks,
  runtimeInstallations,
  orchestratorStatus,
  providers,
  sidecarState,
  availableWorkspaces,
  activeProjectRoot,
  onSelectProjectRoot,
  onRefreshOrchestration,
  onOpenInspector,
  onOpenAgentsNav,
  onOpenTasksNav,
  onOpenProcessesNav,
  onOpenRuntimeTerminalForAgent,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [prompt, setPrompt] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const [executionMode, setExecutionMode] = useState<'direct' | 'langgraph'>('direct');
  const [workspaceOverride, setWorkspaceOverride] = useState<string | null>(null);
  const [showAdvancedDispatch, setShowAdvancedDispatch] = useState(false);
  const [adapterCapsMap, setAdapterCapsMap] = useState<Record<string, AcpCapabilitiesEntry>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void fetchRuntimeCapabilities()
      .then((caps) => {
        if (active) setAdapterCapsMap(caps);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const matchedAgentFromSelection = useMemo(
    () => resolveLinkedRuntimeAgent(selectedEmployee, runtimeAgents),
    [runtimeAgents, selectedEmployee],
  );

  const effectiveAgentId = useMemo(() => {
    if (selectedAgentId && runtimeAgents.some((a) => a.id === selectedAgentId)) {
      return selectedAgentId;
    }
    if (matchedAgentFromSelection) return matchedAgentFromSelection.id;
    const firstDispatchable = runtimeAgents.find((a) => a.runtimeAdapter.toLowerCase() !== 'shell');
    return firstDispatchable?.id ?? runtimeAgents[0]?.id ?? '';
  }, [selectedAgentId, runtimeAgents, matchedAgentFromSelection]);

  const activeAgent = useMemo(
    () => runtimeAgents.find((a) => a.id === effectiveAgentId) ?? null,
    [runtimeAgents, effectiveAgentId],
  );

  const installByAdapter = useMemo(() => {
    const map = new Map<string, RuntimeInstallation>();
    for (const r of runtimeInstallations) map.set(r.adapterId, r);
    return map;
  }, [runtimeInstallations]);

  const activeInstallation = activeAgent ? installByAdapter.get(activeAgent.runtimeAdapter) ?? null : null;
  const activeAdapterCaps = activeAgent ? adapterCapsMap[activeAgent.runtimeAdapter] ?? null : null;

  const modelChoices = useMemo(() => {
    const all = buildUnifiedModelOptions(providers);
    if (executionMode === 'langgraph') return all;
    if (!activeAgent) return [];
    if (activeAgent.providerId) {
      return all.filter((m) => m.providerId === activeAgent.providerId);
    }
    return [];
  }, [providers, executionMode, activeAgent]);

  const supportsModelOverride = useMemo(() => {
    if (executionMode === 'langgraph') return modelChoices.length > 0;
    if (!activeAgent) return false;
    return activeAdapterCaps?.capabilities.supports_model_selection ?? true;
  }, [executionMode, activeAgent, activeAdapterCaps, modelChoices]);

  const effectiveModel = useMemo(() => {
    if (!supportsModelOverride) return '';
    return selectedModel.trim() || '';
  }, [supportsModelOverride, selectedModel]);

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

  // Never silently coerce missing workspace to '.'
  const effectiveWorkspace = workspaceOverride !== null
    ? workspaceOverride
    : activeProjectRoot?.trim() || activeAgent?.workspaceRoot || workspaceChoices[0] || '';

  const unavailabilityReason = useMemo(() => {
    if (!isDesktop) {
      return 'Native AtelierOS Windows desktop runtime required to dispatch persistent orchestration tasks.';
    }
    if (runtimeAgents.length === 0) {
      return 'No persistent agents registered yet. Open Home → Agents to register.';
    }
    if (!activeAgent) {
      return 'Select a persistent agent profile.';
    }
    if (activeAgent.runtimeAdapter.toLowerCase() === 'shell') {
      return `"${activeAgent.displayName}" is an interactive Shell Console (Mode A) and cannot execute orchestrated coding tasks. Select an agent backed by a coding CLI.`;
    }
    if (activeAgent.state === 'archived' || activeAgent.state === 'failed') {
      const reason = activeAgent.lastTransitionReason ? ` (${activeAgent.lastTransitionReason})` : '';
      return `Agent "${activeAgent.displayName}" is in state '${activeAgent.state}'${reason} — inspect or reset it in Home → Agents.`;
    }
    if (executionMode === 'direct' && activeInstallation && activeInstallation.installationState !== 'ready') {
      return `${activeInstallation.displayName} is ${activeInstallation.installationState.replace('_', ' ')}. Configure its binary path in Settings or choose LangGraph mode.`;
    }
    if (!effectiveWorkspace.trim()) {
      return 'Select or enter a valid canonical Project / Workspace path before dispatching.';
    }
    if (sidecarState === 'error') {
      return 'Python runtime sidecar reported an error. Check Settings → AI Runtime & Providers.';
    }
    return null;
  }, [isDesktop, runtimeAgents.length, activeAgent, executionMode, activeInstallation, effectiveWorkspace, sidecarState]);

  const submitCanonicalTask = async (shouldDispatch: boolean) => {
    if (busy !== null) return;
    setDispatchError(null);
    const trimmed = prompt.trim();
    if (!trimmed) {
      setDispatchError('Enter task instructions before submitting.');
      return;
    }
    if (!activeAgent) {
      setDispatchError('Select a registered agent first.');
      return;
    }
    const targetWs = effectiveWorkspace.trim();
    if (!targetWs) {
      setDispatchError('Project / Workspace path is required.');
      return;
    }
    if (shouldDispatch && unavailabilityReason) {
      setDispatchError(unavailabilityReason);
      return;
    }

    setBusy(shouldDispatch ? 'dispatch' : 'draft');
    try {
      const canon = await canonicalizeRuntimeWorkspace(targetWs);
      const now = new Date().toISOString();
      const taskId = makeClientId('task');
      const title = trimmed.split('\n')[0].slice(0, 64);
      await upsertTask({
        id: taskId,
        title,
        description: trimmed,
        acceptanceCriteria: null,
        ownerAgentId: activeAgent.id,
        parentTaskId: null,
        priority: 2,
        status: 'todo',
        executionMode,
        dependenciesJson: '[]',
        projectWorkspace: canon.workspaceRoot,
        modelOverride: supportsModelOverride && effectiveModel ? effectiveModel : null,
        checkpointThreadId: executionMode === 'langgraph' ? taskId : null,
        createdSource: 'right_panel',
        createdAt: now,
        updatedAt: now,
      });
      if (shouldDispatch) {
        await dispatchOrchestratorTask(taskId, { wait: false, timeoutS: 300 });
        onNotify?.(`Dispatched "${title}" to ${activeAgent.displayName}`);
      } else {
        onNotify?.(`Saved draft task "${title}"`);
      }
      setPrompt('');
      await onRefreshOrchestration?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDispatchError(msg);
      onNotify?.(shouldDispatch ? `Dispatch failed: ${msg}` : `Draft save failed: ${msg}`);
    } finally {
      setBusy(null);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCanonicalTask(true);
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
        <div>
          <div className="panel-section-title" style={{ marginBottom: 1 }}>Quick Command</div>
          <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
            {activeAgent
              ? `${activeAgent.displayName} · ${activeAgent.runtimeAdapter}`
              : 'Select an agent & project to run coding tasks'}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {orchestratorStatus && (
            <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded" style={{ background: 'rgba(212, 98, 43, 0.16)', color: '#fdba74' }}>
              {orchestratorStatus.activeCount}/{orchestratorStatus.maxConcurrentCliAgents} active
            </span>
          )}
          {onOpenTasksNav && (
            <button
              type="button"
              onClick={onOpenTasksNav}
              className="btn text-[9.5px] py-0.5 px-2"
              title="Open full Tasks workspace (acceptance criteria & verification)"
            >
              Full Tasks
            </button>
          )}
        </div>
      </div>

      <form onSubmit={(e) => void handleDispatch(e)} className="space-y-2">
        <div>
          <label
            htmlFor="right-dispatch-project"
            className="block text-[10px] font-medium mb-1"
            style={{ color: 'var(--charcoal-2)' }}
          >
            Project
          </label>
          <ProjectPicker
            compact
            value={effectiveWorkspace}
            onChange={(path) => {
              setWorkspaceOverride(path);
              onSelectProjectRoot?.(path);
            }}
            knownPaths={workspaceChoices}
            selectTestId="right-dispatch-workspace"
            onNotify={onNotify}
          />
        </div>

        <div>
          <label
            htmlFor="right-dispatch-agent"
            className="block text-[10px] font-medium mb-1"
            style={{ color: 'var(--charcoal-2)' }}
          >
            Agent (Default Model: {activeAgent?.modelPreference || 'CLI Auto'})
          </label>
          <select
            id="right-dispatch-agent"
            data-testid="right-dispatch-agent"
            value={effectiveAgentId}
            onChange={(e) => setSelectedAgentId(e.target.value)}
            disabled={runtimeAgents.length === 0}
            className="atelier-control w-full truncate font-mono text-[10.5px]"
          >
            {runtimeAgents.length === 0 ? (
              <option value="">No registered agents</option>
            ) : (
              runtimeAgents.map((ag) => {
                const inst = installByAdapter.get(ag.runtimeAdapter);
                const readyTag =
                  ag.runtimeAdapter.toLowerCase() === 'shell'
                    ? 'shell only'
                    : ag.state === 'archived' || ag.state === 'failed'
                      ? ag.state
                      : inst && inst.installationState !== 'ready'
                        ? inst.installationState
                        : ag.state;
                return (
                  <option key={ag.id} value={ag.id}>
                    {ag.displayName} · {ag.runtimeAdapter} ({readyTag})
                  </option>
                );
              })
            )}
          </select>
        </div>

        <div>
          <label
            htmlFor="right-dispatch-prompt"
            className="block text-[10px] font-medium mb-1"
            style={{ color: 'var(--charcoal-2)' }}
          >
            Task Instruction
          </label>
          <textarea
            id="right-dispatch-prompt"
            data-testid="right-dispatch-prompt"
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="What should this agent implement, fix, or verify?"
            className="atelier-control w-full resize-none"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono px-2 py-1 rounded" style={{ background: 'rgba(0, 0, 0, 0.28)', color: 'var(--charcoal-3)' }}>
          <span className="truncate">
            Target: {effectiveWorkspace ? (effectiveWorkspace.split(/[\\/]/).pop() || effectiveWorkspace) : 'No project'} · {effectiveModel || activeAgent?.modelPreference || 'Auto'}
          </span>
          <button
            type="button"
            data-testid="right-dispatch-advanced-toggle"
            onClick={() => setShowAdvancedDispatch((v) => !v)}
            className="underline bg-transparent border-0 p-0 cursor-pointer shrink-0"
            style={{ color: '#fdba74' }}
          >
            {showAdvancedDispatch ? 'Hide Advanced' : 'Advanced'}
          </button>
        </div>

        {showAdvancedDispatch && (
          <div className="space-y-2 p-2 rounded border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0, 0, 0, 0.22)' }}>
            <div>
              <label className="block text-[10px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>
                Model Override
              </label>
              <CliModelPicker
                compact
                adapterId={
                  executionMode === 'langgraph'
                    ? 'gateway_api'
                    : activeAgent?.runtimeAdapter || 'opencode'
                }
                providerId={activeAgent?.providerId ?? null}
                workspaceRoot={effectiveWorkspace || null}
                value={selectedModel}
                onChange={setSelectedModel}
                gatewayModels={modelChoices.length > 0 ? modelChoices : buildUnifiedModelOptions(providers)}
                selectTestId="right-dispatch-model"
                autoLabel={
                  activeAgent?.modelPreference
                    ? `Agent (${activeAgent.modelPreference})`
                    : 'CLI Default (Auto)'
                }
                allowAdvancedRawInput={false}
                disabled={!supportsModelOverride}
              />
            </div>

            <div>
              <label
                htmlFor="right-dispatch-mode"
                className="block text-[10px] font-medium mb-1"
                style={{ color: 'var(--charcoal-2)' }}
              >
                Execution Mode · Policy ({activeAgent ? `${activeAgent.isolationMode} · ${policyLabel}` : 'host_supervised'})
              </label>
              <select
                id="right-dispatch-mode"
                data-testid="right-dispatch-mode"
                value={executionMode}
                onChange={(e) => setExecutionMode(e.target.value as 'direct' | 'langgraph')}
                className="atelier-control w-full truncate font-mono text-[10.5px]"
              >
                <option value="direct">Direct CLI</option>
                <option value="langgraph">LangGraph</option>
              </select>
            </div>
          </div>
        )}

        {unavailabilityReason && (
          <div
            data-testid="right-dispatch-unavailable"
            className="px-2.5 py-2 rounded-md border text-[10px] leading-snug"
            style={{
              borderColor: 'rgba(251, 191, 36, 0.35)',
              background: 'rgba(251, 191, 36, 0.08)',
              color: '#fde68a',
            }}
          >
            <div>{unavailabilityReason}</div>
            {runtimeAgents.length === 0 && onOpenAgentsNav && (
              <button
                type="button"
                className="mt-1 underline text-[10px] font-semibold bg-transparent border-0 p-0 cursor-pointer text-inherit"
                onClick={onOpenAgentsNav}
              >
                Open Home → Agents to register
              </button>
            )}
          </div>
        )}

        {dispatchError && (
          <div
            role="alert"
            className="px-2.5 py-1.5 rounded-md border text-[10px] leading-snug"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.42)',
              background: 'rgba(239, 68, 68, 0.12)',
              color: '#fca5a5',
            }}
          >
            {dispatchError}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          <button
            type="submit"
            data-testid="right-dispatch-submit"
            disabled={Boolean(unavailabilityReason) || !prompt.trim() || busy !== null}
            className="btn btn-accent col-span-2 justify-center text-[11px] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <i className={`fa-solid ${busy === 'dispatch' ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'} text-[10px]`}></i>
            {busy === 'dispatch' ? 'Dispatching…' : 'Dispatch Task'}
          </button>
          <button
            type="button"
            data-testid="right-dispatch-draft"
            disabled={!isDesktop || !prompt.trim() || !activeAgent || !effectiveWorkspace.trim() || busy !== null}
            onClick={() => void submitCanonicalTask(false)}
            className="btn justify-center text-[10.5px] disabled:opacity-45 disabled:cursor-not-allowed"
            title="Save as draft task in Tasks workspace without dispatching"
          >
            {busy === 'draft' ? 'Saving…' : 'Save Draft'}
          </button>
        </div>
      </form>

      {visibleTasks.length > 0 && (
        <div className="pt-2 border-t space-y-1.5" data-testid="right-dispatch-tasks" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="flex items-center justify-between text-[9.5px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
            <span>Recent Canonical Tasks ({orchestratorTasks.length})</span>
            {onOpenProcessesNav && (
              <button
                type="button"
                onClick={onOpenProcessesNav}
                className="text-[9.5px] underline bg-transparent border-0 p-0 cursor-pointer"
                style={{ color: '#fdba74' }}
              >
                Processes
              </button>
            )}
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
  hoveredId = null,
  onClearPin,
  subagentActivations = [],
  liveSessions = [],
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
  providers = [],
  sidecarState = 'stopped',
  availableWorkspaces = [],
  activeProjectRoot,
  onSelectProjectRoot,
  onRefreshOrchestration,
  onOpenInspector,
  onLinkEmployeeRuntimeAgent,
  onOpenAgentsNav,
  onOpenTasksNav,
  onOpenProcessesNav,
  onOpenRuntimeTerminalForAgent,
  selectedChildActivation = null,
  onSelectChildActivation,
  projectorBindings = {},
  onUpdateProjectorBinding,
  onNotify,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [transcriptsOpen, setTranscriptsOpen] = useState(false);
  const [sessionTranscripts, setSessionTranscripts] = useState<Array<{ id: string; adapter: string; status: string; excerpt: string }>>([]);
  const [transcriptsLoading, setTranscriptsLoading] = useState(false);

  useEffect(() => {
    if (!transcriptsOpen || !desktopRuntime) return;
    let cancelled = false;
    void listPersistedRuntimeSessions(null, 5)
      .then(async (sessions) => {
        const loaded: Array<{ id: string; adapter: string; status: string; excerpt: string }> = [];
        for (const s of sessions.slice(0, 4)) {
          try {
            const hist = await getPersistedSessionHistory(s.id);
            const raw = (hist.transcriptText || '').trim();
            loaded.push({
              id: s.id,
              adapter: s.adapter,
              status: s.status,
              excerpt: raw ? raw.slice(-280) : '(No transcript bytes saved)',
            });
          } catch {
            loaded.push({
              id: s.id,
              adapter: s.adapter,
              status: s.status,
              excerpt: '(Transcript unavailable)',
            });
          }
        }
        if (!cancelled) setSessionTranscripts(loaded);
      })
      .catch(() => {
        if (!cancelled) setSessionTranscripts([]);
      })
      .finally(() => {
        if (!cancelled) setTranscriptsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [transcriptsOpen, desktopRuntime]);

  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const pct = maxCapacity > 0 ? Math.min(100, Math.round((seats / maxCapacity) * 100)) : 0;
  const overCapacity = seats > maxCapacity;

  const employees = placedItems.filter(isStaffEmployee);
  const inspectedId = resolveInspectedAgentId(selectedId, hoveredId);
  const isHoverPreview = Boolean(hoveredId && hoveredId !== selectedId);
  const selectedEmployee = placedItems.find((i) => i.id === inspectedId && isStaffEmployee(i));
  const selectedDisplay = selectedId
    ? placedItems.find(
      (i) => i.id === selectedId && (i.type === 'wall_screen' || i.type === 'projector_screen'),
    ) ?? null
    : null;
  const activeProjectorBinding: ProjectorSourceBinding | null = selectedDisplay
    ? projectorBindings[selectedDisplay.id] ?? {
      displayId: selectedDisplay.id,
      label: selectedDisplay.name,
      sourceKind: 'room_default',
      allowInput: false,
    }
    : null;
  const pinnedEmployee = selectedId ? placedItems.find((i) => i.id === selectedId && isStaffEmployee(i)) : undefined;
  const selectedRuntime = selectedEmployee ? agentRuntimeMap[selectedEmployee.id] : undefined;
  const selectedBot = helperBots.find((b) => b.id === selectedBotId) ?? null;

  const workingCount = employees.filter((e) => e.status === 'working').length;
  const idleCount = employees.filter((e) => e.status === 'idle').length;
  const onLeaveCount = employees.filter((e) => e.status === 'on_leave').length;
  const activeTasksCount =
    tasks.filter((t) => t.status === 'running' || t.status === 'queued').length +
    orchestratorTasks.filter((t) => t.status === 'doing' || t.status === 'queued').length;
  const activeBotsCount = helperBots.filter((b) => b.state !== 'idle').length;
  const isOnLeave = selectedEmployee?.status === 'on_leave';

  const linkedPersistentAgent = useMemo(
    () => resolveLinkedRuntimeAgent(selectedEmployee, runtimeAgents),
    [runtimeAgents, selectedEmployee],
  );

  const linkedTask = useMemo(() => {
    if (!linkedPersistentAgent) return null;
    return (
      orchestratorTasks.find(
        (t) =>
          t.ownerAgentId === linkedPersistentAgent.id &&
          (t.status === 'doing' ||
            t.status === 'queued' ||
            t.status === 'review' ||
            t.status === 'blocked' ||
            t.status === 'awaiting_approval'),
      ) ??
      orchestratorTasks.find((t) => t.ownerAgentId === linkedPersistentAgent.id) ??
      null
    );
  }, [orchestratorTasks, linkedPersistentAgent]);

  const linkedActivation = useMemo(() => {
    if (!linkedPersistentAgent) return null;
    return (
      subagentActivations.find(
        (a) => a.childAgentId === linkedPersistentAgent.id || a.parentAgentId === linkedPersistentAgent.id,
      ) ?? null
    );
  }, [subagentActivations, linkedPersistentAgent]);

  const linkedLiveSession = useMemo(() => {
    if (!linkedActivation?.sessionId && !linkedPersistentAgent?.id) return null;
    return (
      liveSessions.find(
        (s) =>
          (linkedActivation?.sessionId && s.sessionId === linkedActivation.sessionId) ||
          s.workspaceRoot === linkedPersistentAgent?.workspaceRoot,
      ) ?? null
    );
  }, [liveSessions, linkedActivation, linkedPersistentAgent]);

  const truthDims = resolveRuntimeTruthDimensions({
    desktopRuntime,
    sidecarState,
    gatewayConnected: isConnected,
    providers,
    runtimeInstallations,
    runtimeAgents,
    orchestratorTasks,
    liveSessionsCount: liveSessions.length,
  });

  // Truthful Cognitive Engine status derived strictly from runtime signals (never assumed Online on mount).
  const cognitiveStatus: { label: string; color: string; detail: string } = !desktopRuntime
    ? { label: 'Unknown', color: 'var(--charcoal-3)', detail: 'Native desktop runtime required to verify Cognitive Engine.' }
    : sidecarState === 'error'
      ? { label: 'Error', color: '#fca5a5', detail: 'Python runtime sidecar reported an error.' }
      : sidecarState === 'degraded'
        ? { label: 'Degraded', color: '#fbbf24', detail: 'Sidecar running with degraded capabilities.' }
        : sidecarState === 'starting'
          ? { label: 'Connecting', color: '#fbbf24', detail: 'Cognitive Engine sidecar starting up.' }
          : isConnected && sidecarState === 'ready'
            ? { label: 'Online', color: 'var(--success)', detail: 'Gateway WebSocket and Python sidecar healthy.' }
            : isConnected
              ? { label: 'Degraded', color: '#fbbf24', detail: 'Gateway connected but sidecar state not confirmed ready.' }
              : { label: 'Offline', color: 'var(--charcoal-3)', detail: 'On-demand Cognitive Engine idle/stopped until invoked.' };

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
        {/* 1. Truthful Multi-Dimension Studio & System Status */}
        <div className="glass-card" data-testid="company-status-card" style={{ order: selectedEmployee ? 3 : 1 }}>
          <div className="panel-section-title flex items-center justify-between gap-2">
            <span>System &amp; Studio Status</span>
            <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
              {activeTasksCount} active tasks
            </span>
          </div>
          <div className="space-y-1">
            <div className="status-stat-row" data-testid="status-cognitive-engine" title={cognitiveStatus.detail}>
              <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Cognitive Engine
              </span>
              <span className="font-mono font-semibold text-[10.5px]" style={{ color: cognitiveStatus.color }}>
                {cognitiveStatus.label}
              </span>
            </div>
            <div className="status-stat-row" data-testid="status-seat-count">
              <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Seats Placed
              </span>
              <span className="font-mono font-semibold text-[10.5px]" style={{ color: 'var(--charcoal)' }}>
                {seats}
              </span>
            </div>
            {truthDims.map((dim) => {
              const color =
                dim.tone === 'ok'
                  ? 'var(--success)'
                  : dim.tone === 'warn'
                    ? '#fbbf24'
                    : dim.tone === 'err'
                      ? '#fca5a5'
                      : dim.tone === 'ai'
                        ? '#c084fc'
                        : 'var(--charcoal-3)';
              return (
                <div key={dim.id} className="status-stat-row" title={dim.detail}>
                  <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                    {dim.label}
                  </span>
                  <span className="font-mono font-semibold text-[10.5px]" style={{ color }}>
                    {dim.valueText}
                  </span>
                </div>
              );
            })}
            <div className="status-stat-row pt-1 mt-1 border-t" style={{ borderColor: 'rgba(118, 88, 72, 0.2)' }}>
              <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Floor Staff ({employees.length})
              </span>
              <span className="font-mono text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                {workingCount}W · {idleCount}I{onLeaveCount > 0 ? ` · ${onLeaveCount}L` : ''}
              </span>
            </div>
            {is2d && (
              <div className="status-stat-row">
                <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  Helper Bots
                </span>
                <span className="font-mono font-bold text-[10.5px]" style={{ color: 'var(--charcoal)' }}>
                  {helperBots.length} ({activeBotsCount} active)
                </span>
              </div>
            )}
            <div className="pt-1.5 mt-1 border-t" style={{ borderColor: 'rgba(118, 88, 72, 0.2)' }}>
              <button
                type="button"
                data-testid="status-transcripts-toggle"
                aria-expanded={transcriptsOpen}
                onClick={() => {
                  setTranscriptsOpen((v) => {
                    const next = !v;
                    if (next && desktopRuntime) setTranscriptsLoading(true);
                    return next;
                  });
                }}
                className="w-full flex items-center justify-between text-[10px] font-semibold uppercase py-0.5 bg-transparent border-0 cursor-pointer"
                style={{ color: 'var(--charcoal-2)' }}
              >
                <span>Transcripts &amp; Activity</span>
                <i className={`fa-solid fa-chevron-${transcriptsOpen ? 'up' : 'down'} text-[9px]`} />
              </button>
              {transcriptsOpen && (
                <div className="mt-1.5 space-y-2 max-h-52 overflow-y-auto scroll-thin pr-0.5" data-testid="status-transcripts-panel">
                  <div>
                    <div className="text-[9px] uppercase font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      Cognitive Engine Replies ({brainResponses.length})
                    </div>
                    {brainResponses.length === 0 ? (
                      <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                        No recent replies recorded.
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {brainResponses.map((line, i) => (
                          <div key={i} className="text-[9.5px] font-mono p-1 rounded bg-black/35 border border-white/10" style={{ color: '#e9d5ff' }}>
                            {line}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {auditLog.length > 0 && (
                    <div>
                      <div className="text-[9px] uppercase font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                        Activity History ({auditLog.length})
                      </div>
                      <AuditLogSection entries={auditLog} />
                    </div>
                  )}
                  {desktopRuntime && (
                    <div>
                      <div className="text-[9px] uppercase font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                        Recent Session Transcripts
                      </div>
                      {transcriptsLoading ? (
                        <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>Loading transcripts…</div>
                      ) : sessionTranscripts.length === 0 ? (
                        <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>No saved sessions yet.</div>
                      ) : (
                        <div className="space-y-1">
                          {sessionTranscripts.map((st) => (
                            <div key={st.id} className="p-1.5 rounded bg-black/35 border border-white/10 text-[9px] font-mono">
                              <div className="flex justify-between gap-1 mb-0.5" style={{ color: '#fdba74' }}>
                                <span className="truncate">{st.adapter} · {st.id.slice(0, 10)}</span>
                                <span style={{ color: 'var(--charcoal-3)' }}>{st.status}</span>
                              </div>
                              <pre className="whitespace-pre-wrap break-words max-h-16 overflow-hidden" style={{ color: 'var(--charcoal-2)' }}>
                                {st.excerpt}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. Compact Command Desk */}
        <div style={{ order: 2 }}>
          <DispatchTaskCard
            selectedEmployee={selectedEmployee}
            runtimeAgents={runtimeAgents}
            orchestratorTasks={orchestratorTasks}
            runtimeInstallations={runtimeInstallations}
            orchestratorStatus={orchestratorStatus}
            providers={providers}
            sidecarState={sidecarState}
            availableWorkspaces={availableWorkspaces}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={onSelectProjectRoot}
            onRefreshOrchestration={onRefreshOrchestration}
            onOpenInspector={onOpenInspector}
            onOpenAgentsNav={onOpenAgentsNav}
            onOpenTasksNav={onOpenTasksNav}
            onOpenProcessesNav={onOpenProcessesNav}
            onOpenRuntimeTerminalForAgent={onOpenRuntimeTerminalForAgent}
            onNotify={onNotify}
          />
        </div>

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

        {/* 3b. Selected Room Projector / Display Inspector (P9-08) */}
        {selectedDisplay && activeProjectorBinding && (
          <div className="glass-card space-y-2.5" data-testid="projector-inspector-card">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="panel-section-title" style={{ marginBottom: 0 }}>
                  {selectedDisplay.type === 'projector_screen' ? 'Projector Screen' : 'Wall Display'}
                </div>
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  ID: {selectedDisplay.id} · Read-Only Default
                </div>
              </div>
              {onClearPin && (
                <button
                  type="button"
                  className="text-[10px] font-mono"
                  style={{ color: 'var(--charcoal-3)' }}
                  onClick={onClearPin}
                >
                  Close
                </button>
              )}
            </div>

            <div className="space-y-1.5 text-[10.5px]">
              <label className="block space-y-0.5">
                <span style={{ color: 'var(--charcoal-3)' }}>Display Source</span>
                <select
                  aria-label="Projector display source"
                  data-testid="projector-source-select"
                  value={activeProjectorBinding.sourceKind}
                  onChange={(e) =>
                    onUpdateProjectorBinding?.(selectedDisplay.id, {
                      ...activeProjectorBinding,
                      displayId: selectedDisplay.id,
                      label: selectedDisplay.name,
                      sourceKind: e.target.value as ProjectorSourceKind,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
                  style={{ borderColor: 'var(--line-soft)' }}
                >
                  <option value="room_default">Auto Activity / Room Default</option>
                  <option value="agent_terminal">Agent Terminal Tail</option>
                  <option value="task_board">Task Board</option>
                  <option value="process_trace">Process Trace</option>
                  <option value="team_status">Team Status</option>
                  <option value="execution_logs">Execution Logs</option>
                  <option value="memory_search">Memory Search Result</option>
                  <option value="code_diff">Code Diff Summary</option>
                  <option value="team_summary">Multi-Agent Team Summary</option>
                </select>
              </label>

              {activeProjectorBinding.sourceKind !== 'room_default' && (
                <>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      Pinned read-only view
                    </span>
                    <button
                      type="button"
                      data-testid="projector-resume-auto-btn"
                      onClick={() => onUpdateProjectorBinding?.(selectedDisplay.id, null)}
                      className="btn text-[10px] py-0.5 px-2"
                    >
                      Resume Auto
                    </button>
                  </div>
                  <label className="block space-y-0.5">
                    <span style={{ color: 'var(--charcoal-3)' }}>Target Agent / Owner</span>
                    <select
                      aria-label="Projector owner agent"
                      data-testid="projector-agent-select"
                      value={activeProjectorBinding.agentId ?? ''}
                      onChange={(e) =>
                        onUpdateProjectorBinding?.(selectedDisplay.id, {
                          ...activeProjectorBinding,
                          agentId: e.target.value || undefined,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="w-full rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
                      style={{ borderColor: 'var(--line-soft)' }}
                    >
                      <option value="">All / Workspace</option>
                      {runtimeAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.displayName} ({a.runtimeAdapter})
                        </option>
                      ))}
                    </select>
                  </label>

                  {activeProjectorBinding.sourceKind === 'task_board' && (
                    <label className="block space-y-0.5">
                      <span style={{ color: 'var(--charcoal-3)' }}>Task Filter</span>
                      <select
                        value={activeProjectorBinding.taskId ?? ''}
                        onChange={(e) =>
                          onUpdateProjectorBinding?.(selectedDisplay.id, {
                            ...activeProjectorBinding,
                            taskId: e.target.value || undefined,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="w-full rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
                        style={{ borderColor: 'var(--line-soft)' }}
                      >
                        <option value="">All Tasks</option>
                        {orchestratorTasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title} [{t.status}]
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {activeProjectorBinding.sourceKind === 'agent_terminal' && (
                    <label className="block space-y-0.5">
                      <span style={{ color: 'var(--charcoal-3)' }}>Session Filter</span>
                      <select
                        value={activeProjectorBinding.sessionId ?? ''}
                        onChange={(e) =>
                          onUpdateProjectorBinding?.(selectedDisplay.id, {
                            ...activeProjectorBinding,
                            sessionId: e.target.value || undefined,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="w-full rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
                        style={{ borderColor: 'var(--line-soft)' }}
                      >
                        <option value="">Latest live session</option>
                        {liveSessions.map((s) => (
                          <option key={s.sessionId} value={s.sessionId}>
                            {s.adapterId} · {s.sessionId.slice(0, 10)} ({s.state})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {activeProjectorBinding.sourceKind === 'memory_search' && (
                    <input
                      type="text"
                      value={activeProjectorBinding.query ?? ''}
                      onChange={(e) =>
                        onUpdateProjectorBinding?.(selectedDisplay.id, {
                          ...activeProjectorBinding,
                          query: e.target.value,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      placeholder="Memory search query…"
                      className="w-full rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
                      style={{ borderColor: 'var(--line-soft)' }}
                    />
                  )}

                  {activeProjectorBinding.sourceKind === 'agent_terminal' && (
                    <label className="flex items-center gap-1.5 text-[10px] cursor-pointer pt-0.5" style={{ color: 'var(--charcoal-2)' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(activeProjectorBinding.allowInput)}
                        onChange={(e) =>
                          onUpdateProjectorBinding?.(selectedDisplay.id, {
                            ...activeProjectorBinding,
                            allowInput: e.target.checked,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      />
                      <span>Grant explicit terminal input from projector</span>
                    </label>
                  )}

                  <button
                    type="button"
                    data-testid="projector-clear-binding-btn"
                    className="btn w-full justify-center text-[10px]"
                    onClick={() => onUpdateProjectorBinding?.(selectedDisplay.id, null)}
                  >
                    Clear Binding (Keep Agent Running)
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* 3c. Child Worker Compact Inspector Card (P9-08) */}
        {selectedChildActivation && (
          <div className="glass-card space-y-2" data-testid="child-worker-inspector-card">
            <div className="flex items-center justify-between gap-2">
              <span className="panel-section-title" style={{ marginBottom: 0 }}>
                Child Worker ({selectedChildActivation.roleProfileId || 'worker'})
              </span>
              <button
                type="button"
                className="text-[10px] font-mono"
                style={{ color: 'var(--charcoal-3)' }}
                onClick={() => onSelectChildActivation?.(null)}
              >
                Close
              </button>
            </div>
            <div className="text-[10.5px] font-mono space-y-0.5" style={{ color: 'var(--charcoal-2)' }}>
              <div>ID: {selectedChildActivation.childAgentId}</div>
              <div>Parent: {selectedChildActivation.parentAgentId}</div>
              <div>Runtime: {selectedChildActivation.providerAdapter} · {selectedChildActivation.modelResolved || 'default'}</div>
              <div>Task: {selectedChildActivation.taskId || 'none'} · Status: {selectedChildActivation.status}</div>
            </div>
            <div className="flex gap-1.5">
              {onOpenInspector && (
                <button
                  type="button"
                  className="btn btn-primary flex-1 justify-center text-[10px]"
                  onClick={() =>
                    onOpenInspector({
                      agentId: selectedChildActivation.childAgentId,
                      taskId: selectedChildActivation.taskId ?? undefined,
                      sessionId: selectedChildActivation.sessionId ?? undefined,
                    })
                  }
                >
                  Open Inspector
                </button>
              )}
              {selectedChildActivation.sessionId && onOpenRuntimeTerminalForAgent && (
                <button
                  type="button"
                  className="btn flex-1 justify-center text-[10px]"
                  onClick={() =>
                    onOpenRuntimeTerminalForAgent({
                      id: selectedChildActivation.childAgentId,
                      name: selectedChildActivation.childAgentId,
                      harness: selectedChildActivation.providerAdapter,
                      model: selectedChildActivation.modelResolved ?? undefined,
                    })
                  }
                >
                  Terminal
                </button>
              )}
            </div>
          </div>
        )}

        {/* 4. Contextual Employee / Agent Priority Panel (moves to top via CSS order when selected) */}
        <div className="glass-card" data-testid="employee-inspection-card" style={{ order: selectedEmployee ? 0 : 4 }}>
          <div className="panel-section-title flex items-center justify-between gap-2">
            <span>{is2d ? 'Employee Inspection' : 'Employee Workstation'}</span>
            {isHoverPreview ? (
              <span
                data-testid="agent-hover-preview-badge"
                className="text-[9.5px] font-mono px-1.5 py-0.5 rounded"
                style={{ background: 'rgba(245, 158, 11, 0.18)', color: '#fbbf24' }}
              >
                Hover Preview{pinnedEmployee ? ` · Pin: ${pinnedEmployee.config?.name || pinnedEmployee.name}` : ''}
              </span>
            ) : selectedEmployee ? (
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="agent-pinned-badge"
                  className="text-[9.5px] font-mono px-1.5 py-0.5 rounded"
                  style={{ background: 'rgba(124, 58, 237, 0.22)', color: '#d8b4fe' }}
                >
                  Pinned
                </span>
                {onClearPin && (
                  <button
                    type="button"
                    data-testid="clear-pin-agent-btn"
                    onClick={onClearPin}
                    className="text-[9.5px] px-1.5 py-0.5 rounded border"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}
                    title="Clear pinned agent"
                  >
                    Unpin
                  </button>
                )}
              </div>
            ) : null}
          </div>
          {!selectedEmployee ? (
            <div className="text-[11px] py-2 leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
              {is2d
                ? 'Hover or click any agent on the floor to inspect live runtime state, or drag to walk.'
                : 'Hover or click an agent/workstation in the office to preview or pin details.'}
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

              <div
                data-testid="agent-inspection-runtime-details"
                className="text-[10px] font-mono space-y-1 p-2 rounded border"
                style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}
              >
                <div className="flex justify-between items-center gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Operational Link</span>
                  {linkedPersistentAgent ? (
                    <span className="px-1.5 py-0.5 rounded" style={{ background: 'rgba(52,211,153,0.14)', color: '#86efac' }}>
                      Linked · {linkedPersistentAgent.id.slice(0, 12)}
                    </span>
                  ) : (
                    <span
                      data-testid="employee-not-linked-badge"
                      className="px-1.5 py-0.5 rounded"
                      style={{ background: 'rgba(148,163,184,0.16)', color: '#cbd5e1' }}
                    >
                      Not linked
                    </span>
                  )}
                </div>

                {linkedPersistentAgent ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>CLI / Status</span>
                      <span style={{ color: 'var(--charcoal)' }}>
                        {linkedPersistentAgent.runtimeAdapter} · {linkedPersistentAgent.state}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Model</span>
                      <span className="truncate" style={{ color: 'var(--charcoal)' }}>
                        {linkedPersistentAgent.modelPreference || 'CLI Default'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Project</span>
                      <span className="truncate" title={linkedPersistentAgent.workspaceRoot || ''} style={{ color: 'var(--charcoal-2)' }}>
                        {linkedPersistentAgent.workspaceRoot
                          ? (linkedPersistentAgent.workspaceRoot.split(/[\\/]/).pop() || linkedPersistentAgent.workspaceRoot)
                          : 'Unset'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Task</span>
                      <span className="truncate" style={{ color: linkedTask ? '#fdba74' : 'var(--charcoal-3)' }}>
                        {linkedTask ? `${linkedTask.title} (${linkedTask.status})` : 'No active task'}
                      </span>
                    </div>
                    {(linkedActivation || linkedLiveSession) && (
                      <div className="flex justify-between gap-2">
                        <span style={{ color: 'var(--charcoal-3)' }}>Session</span>
                        <span className="truncate" style={{ color: '#86efac' }}>
                          {linkedActivation
                            ? `Subagent · ${linkedActivation.status}`
                            : `${linkedLiveSession?.adapterId} · PID ${linkedLiveSession?.pid}`}
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="text-[9.5px] leading-snug" style={{ color: 'var(--charcoal-3)' }}>
                      Visual office persona only. Link a persistent runtime agent to run coding CLIs or receive tasks.
                    </div>
                    {onLinkEmployeeRuntimeAgent && (
                      <button
                        type="button"
                        data-testid="link-employee-runtime-btn"
                        className="btn btn-primary w-full justify-center text-[10px] py-1"
                        onClick={() => onLinkEmployeeRuntimeAgent(selectedEmployee)}
                      >
                        <i className="fa-solid fa-link text-[9.5px]" /> Link Runtime Agent
                      </button>
                    )}
                  </div>
                )}
              </div>

              {linkedPersistentAgent && subagentActivations.filter((a) => a.parentAgentId === linkedPersistentAgent.id).length > 0 && (
                <CollapsibleInspectorSection
                  id="right-subagents"
                  title="Child Workers"
                  icon="fa-people-arrows"
                  badge={String(
                    subagentActivations.filter((a) => a.parentAgentId === linkedPersistentAgent.id).length,
                  )}
                  badgeTone="ai"
                  defaultOpen={false}
                >
                  <div className="space-y-1 max-h-32 overflow-y-auto scroll-thin">
                    {subagentActivations
                      .filter((a) => a.parentAgentId === linkedPersistentAgent.id)
                      .slice(0, 6)
                      .map((child) => (
                        <div
                          key={child.activationId}
                          className="flex items-center justify-between gap-1.5 text-[10px] font-mono rounded px-1.5 py-1 border"
                          style={{ borderColor: 'var(--line-soft)' }}
                        >
                          <button
                            type="button"
                            className="truncate text-left hover:underline"
                            style={{ color: 'var(--charcoal)' }}
                            onClick={() =>
                              onOpenInspector?.({
                                agentId: child.childAgentId,
                                taskId: child.taskId ?? undefined,
                                sessionId: child.sessionId ?? undefined,
                              })
                            }
                          >
                            {child.roleProfileId || child.childAgentId}
                          </button>
                          <StatusPill value={child.status} />
                        </div>
                      ))}
                  </div>
                </CollapsibleInspectorSection>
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
                    disabled={!linkedPersistentAgent}
                    title={
                      linkedPersistentAgent
                        ? `Open terminal for ${linkedPersistentAgent.displayName}`
                        : 'Link this employee to a runtime agent first'
                    }
                    style={{ opacity: linkedPersistentAgent ? 1 : 0.48 }}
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
                        agentId: linkedPersistentAgent?.id ?? null,
                        deskItemId: linkedPersistentAgent ? null : selectedEmployee.id,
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

              <CollapsibleInspectorSection
                id="right-navigate"
                title={isOnLeave ? 'Advanced: Move (Reactivate First)' : 'Advanced: Move & Helper Bots'}
                icon="fa-route"
                defaultOpen={false}
              >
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
                {is2d && onSummonHelperBot && helperBots.length > 0 && (
                  <div className="pt-2 mt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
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
              </CollapsibleInspectorSection>
            </div>
          )}
        </div>

        {/* 5. Collapsed Activity & Brain Drawer (Zero visual clutter when idle) */}
        <div className="glass-card" data-testid="right-activity-drawer" style={{ order: 5 }}>
          <CollapsibleInspectorSection
            id="right-live-activity"
            title={`Activity & Brain Feed (${tasks.length + auditLog.length + brainResponses.length})`}
            icon="fa-wave-square"
            badge={tasks.length > 0 ? `${tasks.length} running` : brainResponses.length > 0 ? `${brainResponses.length} replies` : 'Quiet'}
            defaultOpen={false}
          >
            <div className="space-y-2.5">
              <div data-testid="live-activity-card">
                <div className="text-[10px] font-semibold uppercase mb-1" style={{ color: 'var(--charcoal-3)' }}>
                  Live Activity
                </div>
                {tasks.length === 0 && auditLog.length === 0 ? (
                  <div className="text-[10.5px] leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
                    {isConnected
                      ? 'No active gateway tasks running.'
                      : 'Gateway offline — dispatch persistent CLI tasks above.'}
                  </div>
                ) : (
                  <>
                    {tasks.length > 0 && (
                      <div className="space-y-1.5 max-h-32 overflow-y-auto scroll-thin">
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

              <div className="pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }} data-testid="brain-response-card">
                <div className="text-[10px] font-semibold uppercase mb-1" style={{ color: 'var(--charcoal-3)' }}>
                  AI Brain Response
                </div>
                {brainResponses.length === 0 ? (
                  <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    {isConnected ? 'Atlas idle.' : 'Gateway stopped; direct CLI mode active.'}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto scroll-thin pr-1">
                    {brainResponses.map((line, i) => (
                      <div key={i} className="text-[10px] font-mono p-1.5 rounded bg-black/40 border border-purple-900/40" style={{ color: '#e9d5ff' }}>
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </CollapsibleInspectorSection>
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
