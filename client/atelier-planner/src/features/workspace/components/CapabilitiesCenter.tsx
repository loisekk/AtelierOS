import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import { getDesktopRuntimeInfo, isTauriDesktop } from '../../../platform/desktopBridge';
import {
  listExecutionEvents,
  parsePolicyProfileName,
  scanWorkspaceCapabilities,
  verifyOrchestratorTask,
  type OrchestratorStatus,
  type RuntimeAgentRecord,
  type TaskRecord,
  type WorkspaceCapabilitiesScan,
} from '../../../platform/orchestration';
import {
  listPersistedRuntimeSessions,
  probeCliRuntimes,
  type AgentSessionRecord,
  type ExecutionEventRecord,
  type RuntimeInstallation,
} from '../../../platform/runtimeSupervisor';
import type { ProviderWithVaultView, SidecarStatus } from '../../../platform/providerGateway';
import { ProviderSettingsSection } from './ProviderSettingsSection';
import { RuntimeSettingsSection } from './RuntimeSettingsSection';
import { McpCenterPanel } from './McpCenterPanel';
import { IntegrationsCenterPanel } from './IntegrationsCenterPanel';
import { SkillsCenterPanel } from './SkillsCenterPanel';
import { AutomationsCenterPanel } from './AutomationsCenterPanel';
import { AgentPermissionsSection } from './AgentPermissionsSection';
import { MemoryWorkspace } from './MemoryWorkspace';
import { ProjectsWorkspace } from './ProjectsWorkspace';
import { redactSensitivePayload, safeParseJsonRecord } from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';

export type CapabilitiesTabId =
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

export interface CapabilitiesCenterProps {
  open: boolean;
  embedded?: boolean;
  hideTabStrip?: boolean;
  activeTab: CapabilitiesTabId;
  onSelectTab: (tab: CapabilitiesTabId) => void;
  onClose: () => void;
  providers: ProviderWithVaultView[];
  providersLoading: boolean;
  providersError: string | null;
  sidecarStatus: SidecarStatus;
  onRefreshProviders: () => Promise<void>;
  runtimeAgents: RuntimeAgentRecord[];
  tasks: TaskRecord[];
  selectedAgentId?: string | null;
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  orchestratorStatus: OrchestratorStatus | null;
  onOpenOrchestration: (tab: 'agents' | 'tasks' | 'approvals') => void;
  onOpenInspector: (ctx?: InspectorTargetContext) => void;
  onOpenTerminal: (agent?: { id: string; name: string; harness?: string; model?: string }) => void;
  onRefreshWorkspace?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

const CAPABILITY_TABS: Array<{ id: CapabilitiesTabId; label: string; group: 'CAPABILITIES' | 'WORKSPACE'; icon: string }> = [
  { id: 'providers', label: 'Providers', group: 'CAPABILITIES', icon: 'fa-key' },
  { id: 'mcp', label: 'MCP Servers', group: 'CAPABILITIES', icon: 'fa-plug' },
  { id: 'skills', label: 'Skills', group: 'CAPABILITIES', icon: 'fa-wand-magic-sparkles' },
  { id: 'tools', label: 'Tools', group: 'CAPABILITIES', icon: 'fa-screwdriver-wrench' },
  { id: 'integrations', label: 'Integrations', group: 'CAPABILITIES', icon: 'fa-link' },
  { id: 'task_box', label: 'Task Box', group: 'WORKSPACE', icon: 'fa-inbox' },
  { id: 'automations', label: 'Automations', group: 'WORKSPACE', icon: 'fa-clock-rotate-left' },
  { id: 'memory', label: 'Memory', group: 'WORKSPACE', icon: 'fa-database' },
  { id: 'stepper', label: 'Stepper', group: 'WORKSPACE', icon: 'fa-shoe-prints' },
  { id: 'projects', label: 'Projects', group: 'WORKSPACE', icon: 'fa-folder-open' },
  { id: 'agent', label: 'Agent', group: 'WORKSPACE', icon: 'fa-id-card' },
];

export const CapabilitiesCenter: FC<CapabilitiesCenterProps> = ({
  open,
  embedded = false,
  hideTabStrip = false,
  activeTab,
  onSelectTab,
  onClose,
  providers,
  providersLoading,
  providersError,
  sidecarStatus,
  onRefreshProviders,
  runtimeAgents,
  tasks,
  selectedAgentId,
  orchestratorStatus,
  activeProjectRoot,
  onSelectProjectRoot,
  onOpenOrchestration,
  onOpenInspector,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const desktop = isTauriDesktop();
  const [workspaceRootInput, setWorkspaceRootInput] = useState(() => activeProjectRoot || '.');
  const [scanResult, setScanResult] = useState<WorkspaceCapabilitiesScan | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanLoading, setScanLoading] = useState(false);

  const [installations, setInstallations] = useState<RuntimeInstallation[]>([]);
  const [persistedSessions, setPersistedSessions] = useState<AgentSessionRecord[]>([]);
  const [recentEvents, setRecentEvents] = useState<ExecutionEventRecord[]>([]);
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('all');
  const [busyTaskVerify, setBusyTaskVerify] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadWorkspaceScan = useCallback(async (root: string) => {
    if (!desktop) return;
    setScanLoading(true);
    setScanError(null);
    try {
      let targetRoot = (root || '.').trim();
      if (!targetRoot || targetRoot === '.') {
        const info = await getDesktopRuntimeInfo();
        const seeded = info?.defaultWorkspaceRoot?.trim();
        if (seeded) {
          targetRoot = seeded;
          setWorkspaceRootInput(seeded);
        }
      }
      const res = await scanWorkspaceCapabilities(targetRoot || '.');
      setScanResult(res);
    } catch (err) {
      setScanError(String(err));
    } finally {
      setScanLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!open || !desktop) return;
    const timer = window.setTimeout(() => {
      if (activeTab === 'mcp' || activeTab === 'skills' || activeTab === 'tools' || activeTab === 'integrations' || activeTab === 'projects') {
        void loadWorkspaceScan(workspaceRootInput);
      }
      if (activeTab === 'tools' || activeTab === 'providers' || activeTab === 'integrations') {
        probeCliRuntimes(false).then(setInstallations).catch(() => { });
      }
      if (activeTab === 'stepper') {
        listExecutionEvents({ limit: 80 }).then(setRecentEvents).catch(() => { });
      }
      if (activeTab === 'projects' || activeTab === 'memory') {
        listPersistedRuntimeSessions(null, 60).then(setPersistedSessions).catch(() => { });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, desktop, activeTab, workspaceRootInput, loadWorkspaceScan]);

  const filteredTasks = useMemo(() => {
    if (taskStatusFilter === 'all') return tasks;
    return tasks.filter((t) => t.status === taskStatusFilter);
  }, [tasks, taskStatusFilter]);

  const focusedAgent = useMemo(
    () =>
      runtimeAgents.find((a) => a.id === selectedAgentId) ??
      runtimeAgents[0] ??
      null,
    [runtimeAgents, selectedAgentId],
  );

  if (!open) return null;

  const currentMeta = CAPABILITY_TABS.find((t) => t.id === activeTab) ?? CAPABILITY_TABS[0];

  const contentNode = (
    <div
      className={embedded ? 'flex-1 min-h-0 overflow-y-auto scroll-thin p-4' : 'export-sheet scroll-thin'}
      data-testid={embedded ? 'capabilities-center-modal' : undefined}
      style={
        embedded
          ? { background: 'var(--bg)' }
          : {
            width: 'min(1040px, 94vw)',
            maxHeight: '88vh',
            overflowY: 'auto',
            background: 'rgba(20, 17, 16, 0.96)',
          }
      }
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b" style={{ borderColor: 'var(--line-soft)' }}>
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-md flex items-center justify-center text-xs" style={{ background: 'rgba(212, 98, 43, 0.16)', color: 'var(--accent)' }}>
            <i className={`fa-solid ${currentMeta.icon}`} />
          </span>
          <div>
            <h2 className="text-sm font-bold" style={{ color: 'var(--charcoal)' }}>
              {currentMeta.label}
            </h2>
            <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
              {currentMeta.group} · Truthful runtime capability &amp; workspace registry
            </div>
          </div>
        </div>

        {!(embedded && hideTabStrip) && (
          <button
            type="button"
            className="btn text-xs py-1 px-2.5"
            aria-label="Close capabilities center"
            data-testid="capabilities-close-btn"
            onClick={onClose}
          >
            {embedded ? 'Back to Office' : 'Close'}
          </button>
        )}
      </div>

      {/* Sub-navigation pills only shown when not in dedicated single-route mode */}
      {!hideTabStrip && (
        <div className="flex flex-wrap gap-1 mb-3 pb-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
          {CAPABILITY_TABS.map((t) => {
            const active = t.id === activeTab;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`cap-tab-${t.id}`}
                onClick={() => onSelectTab(t.id)}
                className="btn text-[11px] py-1 px-2.5"
                style={
                  active
                    ? { background: 'rgba(212, 98, 43, 0.18)', borderColor: 'rgba(212, 98, 43, 0.5)', color: '#fb923c' }
                    : undefined
                }
              >
                <i className={`fa-solid ${t.icon} mr-1 text-[10px]`} />
                {t.label}
              </button>
            );
          })}
        </div>
      )}

      {/* PROVIDERS */}
      {activeTab === 'providers' && (
        <div className="space-y-3" data-testid="capabilities-providers-panel">
          <div className="glass-card p-3">
            <div className="text-xs font-semibold mb-1.5" style={{ color: 'var(--charcoal)' }}>
              CLI-Native Subscription Auth vs Gateway API Keys
            </div>
            <div className="text-[11px] mb-2" style={{ color: 'var(--charcoal-3)' }}>
              CLI tools (opencode, gemini, agy) manage their own local OAuth/subscription credentials directly in their native CLI config. Gateway API keys entered below remain in the OS Credential Vault and are never returned as plaintext to React.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
              {installations.length === 0 ? (
                <div className="col-span-3 text-xs" style={{ color: 'var(--charcoal-3)' }}>
                  {desktop ? 'Probing local CLI binaries…' : 'Desktop runtime required to probe native CLI installations.'}
                </div>
              ) : (
                installations.map((inst) => (
                  <div key={inst.adapterId} className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{inst.displayName}</span>
                      <span className="text-[10px]" style={{ color: inst.installationState === 'ready' ? '#86efac' : '#fca5a5' }}>
                        {inst.installationState}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono truncate mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {inst.executablePath || 'Binary not detected'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <ProviderSettingsSection
            providers={providers}
            loading={providersLoading}
            loadError={providersError}
            sidecarStatus={sidecarStatus}
            onRefresh={onRefreshProviders}
            onNotify={(msg) => onNotify?.(msg)}
          />
        </div>
      )}

      {/* MCP SERVERS (Phase 8 Runtime + Legacy .mcp.json Scan) */}
      {activeTab === 'mcp' && (
        <McpCenterPanel
          workspaceRoot={scanResult?.workspaceRoot ?? workspaceRootInput}
          onWorkspaceRootChange={setWorkspaceRootInput}
          desktop={desktop}
          scanLoading={scanLoading}
          scanError={scanError}
          legacyMcpCount={scanResult?.mcpServers.length ?? 0}
          onScanWorkspace={() => void loadWorkspaceScan(workspaceRootInput)}
          onNotify={onNotify}
        />
      )}

      {/* SKILLS (Phase 8 Progressive Catalog + Protected Ponytail/TestSprite) */}
      {activeTab === 'skills' && (
        <SkillsCenterPanel
          workspaceRoot={workspaceRootInput}
          onWorkspaceRootChange={setWorkspaceRootInput}
          desktop={desktop}
          scanLoading={scanLoading}
          legacySkills={scanResult?.skills ?? []}
          onRefreshScan={() => void loadWorkspaceScan(workspaceRootInput)}
          onNotify={onNotify}
        />
      )}

      {/* TOOLS */}
      {activeTab === 'tools' && (
        <div className="space-y-3" data-testid="capabilities-tools-panel">
          <div className="glass-card p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--charcoal-2)' }}>
              Built-in Runtime &amp; Governance Tools
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">Exact-Action Approval Gate (<code className="font-mono text-[10px]">request_approval</code>)</div>
                <div style={{ color: 'var(--charcoal-3)' }}>Built-in · Single-use SHA-256 digest bound · Required by workspace_approve_writes.</div>
              </div>
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">Completion Verifier (<code className="font-mono text-[10px]">orchestrator_verify_task</code>)</div>
                <div style={{ color: 'var(--charcoal-3)' }}>Built-in · Checks exit status, changed files &amp; authorized test runs before done.</div>
              </div>
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">Workspace Canonicalizer (<code className="font-mono text-[10px]">supervisor_canonicalize_workspace</code>)</div>
                <div style={{ color: 'var(--charcoal-3)' }}>Built-in · Rust path traversal &amp; root canonicalization check.</div>
              </div>
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold">Container Sandbox (<code className="font-mono text-[10px]">container_sandbox</code>)</div>
                <div style={{ color: '#fca5a5' }}>Unavailable / Not shipped in Phase 4 · Windows Job Objects track lifetime only.</div>
              </div>
            </div>
          </div>

          <div className="glass-card p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--charcoal-2)' }}>
              Provider &amp; CLI Runtime Tools ({installations.length})
            </h3>
            {installations.length === 0 ? (
              <div className="text-xs mb-2" style={{ color: 'var(--charcoal-3)' }}>
                {desktop ? 'Checking detected CLI runtimes…' : 'Native Windows desktop runtime required to probe CLI binaries.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3 text-[11px]">
                {installations.map((inst) => (
                  <div key={inst.adapterId} className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="font-semibold flex justify-between">
                      <span>{inst.displayName}</span>
                      <span style={{ color: inst.installationState === 'ready' ? '#86efac' : '#fca5a5' }}>{inst.installationState}</span>
                    </div>
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      Protocols: {inst.supportedProtocols.join(', ') || 'None'} · Modes: {inst.supportedModes.join(', ') || 'None'}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <RuntimeSettingsSection
              onNotify={(msg) => onNotify?.(msg)}
              onOpenRuntimeWorkspace={() => {
                onClose();
                onOpenTerminal();
              }}
            />
          </div>

          <AgentPermissionsSection
            desktop={desktop}
            runtimeAgents={runtimeAgents}
            onNotify={onNotify}
          />

          <div className="glass-card p-3 text-xs">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-2)' }}>
              MCP-Provided Tools
            </h3>
            <div style={{ color: 'var(--charcoal-3)' }}>
              {scanResult && scanResult.mcpServers.length > 0
                ? `${scanResult.mcpServers.length} workspace MCP server(s) declared; exact tool schemas depend on runtime initialization and inherit active approval policy.`
                : 'No workspace MCP servers configured to expose remote tools.'}
            </div>
          </div>
        </div>
      )}

      {/* INTEGRATIONS (Phase 8 8-Connector Catalog & OAuth PKCE) */}
      {activeTab === 'integrations' && (
        <IntegrationsCenterPanel
          desktop={desktop}
          sidecarReady={sidecarStatus.state === 'ready'}
          providerVaultCount={providers.filter((p) => p.hasSecret).length}
          providers={providers}
          installations={installations}
          scanRoot={scanResult?.workspaceRoot ?? workspaceRootInput}
          onNavigateTab={(tab) => onSelectTab(tab)}
          onNotify={onNotify}
        />
      )}

      {/* TASK BOX */}
      {activeTab === 'task_box' && (
        <div className="space-y-2.5" data-testid="capabilities-task-box-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {['all', 'todo', 'queued', 'doing', 'review', 'blocked', 'done', 'failed'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTaskStatusFilter(st)}
                  className="btn text-[10px] py-0.5 px-2"
                  style={taskStatusFilter === st ? { borderColor: 'var(--accent)', color: '#fb923c' } : undefined}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary text-xs py-1 px-2.5"
              onClick={() => {
                onClose();
                onOpenOrchestration('tasks');
              }}
            >
              Open Full Task Manager
            </button>
          </div>

          {filteredTasks.length === 0 ? (
            <div className="glass-card p-3 text-xs" style={{ color: 'var(--charcoal-3)' }}>
              No tasks matching filter `{taskStatusFilter}`. Use the Right Panel Dispatch Task card or Tasks &amp; Verification to create real tasks.
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredTasks.map((task) => (
                <div key={task.id} className="glass-card p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{task.title}</div>
                    <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      Status: {task.status} · Mode: {task.executionMode} · Owner: {task.ownerAgentId || 'Unassigned'}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      className="btn text-[10.5px] py-0.5 px-2"
                      onClick={() => {
                        onClose();
                        onOpenInspector({ agentId: task.ownerAgentId ?? null, taskId: task.id });
                      }}
                    >
                      Inspect
                    </button>
                    {desktop && (task.status === 'review' || task.status === 'doing') && (
                      <button
                        type="button"
                        className="btn text-[10.5px] py-0.5 px-2"
                        disabled={busyTaskVerify === task.id}
                        onClick={async () => {
                          setBusyTaskVerify(task.id);
                          try {
                            const res = await verifyOrchestratorTask(task.id, { requireTests: false });
                            onNotify?.(`Task verified -> ${res.task.status}`);
                            await onRefreshWorkspace?.();
                          } catch (err) {
                            onNotify?.(`Verify failed: ${String(err)}`);
                          } finally {
                            setBusyTaskVerify(null);
                          }
                        }}
                      >
                        Verify
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AUTOMATIONS (Phase 8 Core Engine) */}
      {activeTab === 'automations' && (
        <AutomationsCenterPanel
          desktop={desktop}
          workspaceRoot={scanResult?.workspaceRoot ?? workspaceRootInput}
          runtimeAgents={runtimeAgents}
          orchestratorStatus={orchestratorStatus}
          onNotify={onNotify}
        />
      )}

      {/* MEMORY (Phase 9 Connected Operational Memory Workspace) */}
      {activeTab === 'memory' && (
        <MemoryWorkspace
          desktop={desktop}
          workspaceRoot={scanResult?.workspaceRoot ?? workspaceRootInput}
          agents={runtimeAgents}
          selectedAgentId={focusedAgent?.id ?? selectedAgentId ?? null}
          checkpointDbPath={orchestratorStatus?.checkpointDbPath ?? null}
          onOpenInspector={(ctx) => {
            onClose();
            onOpenInspector(ctx);
          }}
          onNotify={onNotify}
        />
      )}

      {/* STEPPER (Real execution events sequence) */}
      {activeTab === 'stepper' && (
        <div className="glass-card p-3 space-y-2 text-xs" data-testid="capabilities-stepper-panel">
          <div className="flex items-center justify-between">
            <span className="font-bold">Execution Stepper (Real `execution_events` Trace)</span>
            <span className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
              {recentEvents.length} recent steps
            </span>
          </div>
          {recentEvents.length === 0 ? (
            <div className="py-3" style={{ color: 'var(--charcoal-3)' }}>
              {desktop
                ? 'No execution step events persisted yet. Dispatch a task or start a runtime session to inspect real steps.'
                : 'Desktop runtime required to query SQLite execution step history.'}
            </div>
          ) : (
            <div className="space-y-1 max-h-96 overflow-y-auto scroll-thin font-mono text-[11px]">
              {recentEvents.map((ev) => {
                const redacted = redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? ev.payloadJson);
                return (
                  <div key={ev.eventId} className="rounded px-2 py-1 border flex items-start justify-between gap-2" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="min-w-0">
                      <span className="opacity-60 mr-2">#{ev.seq}</span>
                      <span style={{ color: 'var(--accent)' }}>{ev.eventType}</span>
                      <span className="opacity-65 ml-2">({ev.agentId})</span>
                      <div className="text-[10px] truncate opacity-75">{JSON.stringify(redacted)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn text-[10px] py-0.5 px-1.5 shrink-0"
                      onClick={() => {
                        onClose();
                        onOpenInspector({ agentId: ev.agentId, taskId: ev.taskId ?? undefined, sessionId: ev.sessionId ?? undefined });
                      }}
                    >
                      Inspect
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PROJECTS (Phase 9 Canonical Workspace & Git Operations) */}
      {activeTab === 'projects' && (
        <ProjectsWorkspace
          desktop={desktop}
          agents={runtimeAgents}
          tasks={tasks}
          sessions={persistedSessions}
          initialWorkspaceRoot={scanResult?.workspaceRoot ?? workspaceRootInput}
          activeProjectRoot={activeProjectRoot}
          onSelectProjectRoot={(next) => {
            setWorkspaceRootInput(next);
            onSelectProjectRoot?.(next);
          }}
          onInspectSkills={(root) => {
            setWorkspaceRootInput(root);
            onSelectTab('skills');
          }}
          onOpenInspector={(ctx) => {
            onClose();
            onOpenInspector(ctx);
          }}
          onNotify={onNotify}
        />
      )}

      {/* AGENT (Selected Runtime Agent Profile) */}
      {activeTab === 'agent' && (
        <div className="glass-card p-3 space-y-2 text-xs" data-testid="capabilities-agent-panel">
          <div className="flex items-center justify-between">
            <span className="font-bold">Selected Agent Profile</span>
            <div className="flex gap-1.5">
              {focusedAgent && (
                <>
                  <button
                    type="button"
                    className="btn text-[11px] py-0.5 px-2"
                    onClick={() => {
                      onClose();
                      onOpenInspector({ agentId: focusedAgent.id });
                    }}
                  >
                    Open Inspector
                  </button>
                  <button
                    type="button"
                    className="btn text-[11px] py-0.5 px-2"
                    onClick={() => {
                      onClose();
                      onOpenTerminal({
                        id: focusedAgent.id,
                        name: focusedAgent.displayName,
                        harness: focusedAgent.runtimeAdapter,
                        model: focusedAgent.modelPreference ?? undefined,
                      });
                    }}
                  >
                    Open Terminal
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-primary text-[11px] py-0.5 px-2"
                onClick={() => {
                  onClose();
                  onOpenOrchestration('agents');
                }}
              >
                All Agents
              </button>
            </div>
          </div>
          {!focusedAgent ? (
            <div style={{ color: 'var(--charcoal-3)' }}>
              No persistent runtime agent created yet. Open Agents to register or link an agent.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
              <div><strong>Name:</strong> {focusedAgent.displayName} ({focusedAgent.role})</div>
              <div><strong>State:</strong> {focusedAgent.state}</div>
              <div><strong>Runtime:</strong> {focusedAgent.runtimeAdapter} · {focusedAgent.modelPreference || 'Default'}</div>
              <div><strong>Policy:</strong> {parsePolicyProfileName(focusedAgent.policyProfileJson)}</div>
              <div className="md:col-span-2 font-mono truncate"><strong>Workspace:</strong> {focusedAgent.workspaceRoot}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (embedded) return contentNode;

  return (
    <div
      className="export-modal open"
      data-testid="capabilities-center-modal"
      style={{ zIndex: 52 }}
      onClick={onClose}
    >
      {contentNode}
    </div>
  );
};
