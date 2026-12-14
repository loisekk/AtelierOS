import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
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
  onOpenOrchestration,
  onOpenInspector,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const desktop = isTauriDesktop();
  const [workspaceRootInput, setWorkspaceRootInput] = useState('.');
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
      const res = await scanWorkspaceCapabilities(root || '.');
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
        probeCliRuntimes(false).then(setInstallations).catch(() => {});
      }
      if (activeTab === 'stepper') {
        listExecutionEvents({ limit: 80 }).then(setRecentEvents).catch(() => {});
      }
      if (activeTab === 'projects' || activeTab === 'memory') {
        listPersistedRuntimeSessions(null, 60).then(setPersistedSessions).catch(() => {});
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, desktop, activeTab, workspaceRootInput, loadWorkspaceScan]);

  const projectsSummary = useMemo(() => {
    const map = new Map<string, { path: string; agentsCount: number; sessionsCount: number }>();
    const touch = (rawPath: string | null | undefined, kind: 'agent' | 'session') => {
      const p = (rawPath ?? '').trim();
      if (!p) return;
      const cur = map.get(p) ?? { path: p, agentsCount: 0, sessionsCount: 0 };
      if (kind === 'agent') cur.agentsCount += 1;
      else cur.sessionsCount += 1;
      map.set(p, cur);
    };
    for (const a of runtimeAgents) touch(a.workspaceRoot, 'agent');
    for (const s of persistedSessions) touch(s.workingDirectory, 'session');
    if (scanResult?.workspaceRoot) touch(scanResult.workspaceRoot, 'agent');
    return Array.from(map.values());
  }, [runtimeAgents, persistedSessions, scanResult]);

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

  return (
    <div
      className="export-modal open"
      data-testid="capabilities-center-modal"
      style={{ zIndex: 52 }}
      onClick={onClose}
    >
      <div
        className="export-sheet scroll-thin"
        style={{
          width: 'min(1040px, 94vw)',
          maxHeight: '88vh',
          overflowY: 'auto',
          background: 'rgba(20, 17, 16, 0.96)',
        }}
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

          <button
            type="button"
            className="btn text-xs py-1 px-2.5"
            aria-label="Close capabilities center"
            data-testid="capabilities-close-btn"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {/* Sub-navigation pills */}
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

        {/* MCP SERVERS */}
        {activeTab === 'mcp' && (
          <div className="space-y-3" data-testid="capabilities-mcp-panel">
            <div className="glass-card p-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                className="flex-1 min-w-[220px] rounded px-2.5 py-1 text-xs font-mono border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                value={workspaceRootInput}
                onChange={(e) => setWorkspaceRootInput(e.target.value)}
                placeholder="Workspace path for .mcp.json & skills scan"
              />
              <button
                type="button"
                className="btn text-xs py-1 px-3"
                disabled={!desktop || scanLoading}
                onClick={() => void loadWorkspaceScan(workspaceRootInput)}
              >
                {scanLoading ? 'Scanning…' : 'Scan Workspace'}
              </button>
            </div>

            {scanError && (
              <div className="glass-card p-3 text-xs" style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}>
                {scanError}
              </div>
            )}

            <div className="glass-card p-3">
              <div className="text-[11px] mb-2" style={{ color: 'var(--charcoal-3)' }}>
                MCP server tools execute within CLI runtime sessions and are NOT automatically safe: workspace write and command execution still honor your agent policy profile and single-use approvals. Secret environment values in .mcp.json are redacted in Rust and never sent to React.
              </div>
              {!desktop ? (
                <div className="text-xs py-2" style={{ color: 'var(--charcoal-3)' }}>
                  MCP configuration scanning requires the native desktop runtime. Zero fake MCP servers shown.
                </div>
              ) : !scanResult?.mcpConfigPresent || scanResult.mcpServers.length === 0 ? (
                <div className="text-xs py-2" data-testid="mcp-empty-state" style={{ color: 'var(--charcoal-3)' }}>
                  No MCP servers configured in `{scanResult?.workspaceRoot ?? workspaceRootInput}` (`.mcp.json` {scanResult?.mcpConfigPresent ? 'is empty' : 'not present'}).
                  {scanResult?.mcpError ? ` (${scanResult.mcpError})` : ''}
                </div>
              ) : (
                <div className="space-y-2">
                  {scanResult.mcpServers.map((srv) => (
                    <div key={srv.name} className="rounded p-2.5 border text-xs" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{srv.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)', color: srv.disabled ? '#fca5a5' : 'var(--charcoal-2)' }}>
                          {srv.transport} · {srv.connectionState}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] mt-1 truncate" style={{ color: 'var(--charcoal-2)' }}>
                        Target: {srv.targetPreview}
                      </div>
                      <div className="text-[10px] mt-1" style={{ color: 'var(--charcoal-3)' }}>
                        Env keys declared (values withheld): {srv.envKeys.length > 0 ? srv.envKeys.join(', ') : 'None'} · Dynamic tool enumeration occurs inside the active CLI runtime session.
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* SKILLS */}
        {activeTab === 'skills' && (
          <div className="space-y-3" data-testid="capabilities-skills-panel">
            <div className="glass-card p-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                className="flex-1 min-w-[220px] rounded px-2.5 py-1 text-xs font-mono border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                value={workspaceRootInput}
                onChange={(e) => setWorkspaceRootInput(e.target.value)}
              />
              <button
                type="button"
                className="btn text-xs py-1 px-3"
                disabled={!desktop || scanLoading}
                onClick={() => void loadWorkspaceScan(workspaceRootInput)}
              >
                {scanLoading ? 'Scanning…' : 'Refresh Skills'}
              </button>
            </div>

            {!desktop ? (
              <div className="glass-card p-3 text-xs" style={{ color: 'var(--charcoal-3)' }}>
                Filesystem skill discovery runs inside the Tauri desktop build (`capabilities_scan_workspace`).
              </div>
            ) : !scanResult || scanResult.skills.length === 0 ? (
              <div className="glass-card p-3 text-xs" data-testid="skills-empty-state" style={{ color: 'var(--charcoal-3)' }}>
                No `.agents/skills/*/SKILL.md` or `.claude/skills/*/SKILL.md` entries found in `{scanResult?.workspaceRoot ?? workspaceRootInput}`.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {scanResult.skills.map((skill) => (
                  <div key={`${skill.id}:${skill.sourcePath}`} className="glass-card p-3 text-xs">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-semibold">{skill.name}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded border" style={{ borderColor: 'rgba(52,211,153,0.35)', color: '#86efac' }}>
                        {skill.status}
                      </span>
                    </div>
                    <div className="text-[11px] mb-1.5" style={{ color: 'var(--charcoal-2)' }}>
                      {skill.description || 'No description in SKILL.md frontmatter.'}
                    </div>
                    <div className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }} title={skill.sourcePath}>
                      Source: {skill.sourcePath}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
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

        {/* INTEGRATIONS */}
        {activeTab === 'integrations' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs" data-testid="capabilities-integrations-panel">
            <div className="glass-card p-3">
              <div className="flex justify-between mb-1">
                <span className="font-semibold">OS Credential Vault &amp; Provider Sidecar</span>
                <span style={{ color: sidecarStatus.state === 'ready' ? '#86efac' : 'var(--charcoal-3)' }}>
                  {sidecarStatus.state}
                </span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                {providers.filter((p) => p.hasSecret).length} provider key(s) present in vault. Managed purely in Rust/Python; zero raw secrets exposed to UI.
              </div>
            </div>

            <div className="glass-card p-3">
              <div className="flex justify-between mb-1">
                <span className="font-semibold">Local Workspace Repository Scan</span>
                <span style={{ color: desktop ? '#86efac' : 'var(--charcoal-3)' }}>
                  {desktop ? 'Ready' : 'Desktop Only'}
                </span>
              </div>
              <div className="text-[11px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                {scanResult?.workspaceRoot ?? 'Not scanned yet'}
              </div>
            </div>

            <div className="glass-card p-3 md:col-span-2">
              <div className="flex justify-between mb-1">
                <span className="font-semibold">External SaaS / Webhook / OAuth Connectors (GitHub, Slack, Linear, Notion)</span>
                <span className="px-2 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--line-soft)', color: '#fdba74' }}>
                  Not Configured / Not Implemented (Phase 8)
                </span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                OAuth connectors and unattended webhook integrations are intentionally unimplemented until Phase 8. No fake OAuth flows or credential entry exists here.
              </div>
            </div>
          </div>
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

        {/* AUTOMATIONS (Honest unimplemented state) */}
        {activeTab === 'automations' && (
          <div className="glass-card p-4 space-y-2 text-xs" data-testid="capabilities-automations-panel">
            <div className="flex items-center justify-between">
              <span className="font-bold">Scheduled &amp; Autonomous Loop Engine</span>
              <span className="px-2 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--line-soft)', color: '#fdba74' }}>
                Not Implemented (Phase 8)
              </span>
            </div>
            <p style={{ color: 'var(--charcoal-2)' }}>
              Cron triggers, unattended queues, and multi-hour background playbooks are scheduled for Phase 8 of the AtelierOS roadmap so no silent unapproved executions happen in Phase 4.
            </p>
            <div className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
              Current Orchestrator Concurrency Limit: {orchestratorStatus ? `${orchestratorStatus.activeCount}/${orchestratorStatus.maxConcurrentCliAgents} active` : 'Sidecar stopped (no background loops running)'}.
            </div>
          </div>
        )}

        {/* MEMORY (Honest Phase 6 unimplemented + canonical SQLite counts) */}
        {activeTab === 'memory' && (
          <div className="glass-card p-4 space-y-2 text-xs" data-testid="capabilities-memory-panel">
            <div className="flex items-center justify-between">
              <span className="font-bold">Workspace Knowledge &amp; Vector Memory</span>
              <span className="px-2 py-0.5 rounded border text-[10px]" style={{ borderColor: 'rgba(168,85,247,0.45)', color: '#d8b4fe' }}>
                Vector/RAG Store Planned (Phase 6)
              </span>
            </div>
            <p style={{ color: 'var(--charcoal-2)' }}>
              Cross-project semantic retrieval / artifact indexing is planned for Phase 6. Today, canonical operational state persists exclusively in SQLite and LangGraph uses an isolated checkpoint DB when executing `langgraph` tasks.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1 text-[11px] font-mono">
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                SQLite Agents: {runtimeAgents.length}
              </div>
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                SQLite Tasks: {tasks.length}
              </div>
              <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
                Persisted Sessions: {persistedSessions.length}
              </div>
            </div>
            {orchestratorStatus?.checkpointDbPath && (
              <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                LangGraph Isolated Checkpoint DB: {orchestratorStatus.checkpointDbPath}
              </div>
            )}
          </div>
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

        {/* PROJECTS */}
        {activeTab === 'projects' && (
          <div className="glass-card p-3 space-y-2 text-xs" data-testid="capabilities-projects-panel">
            <div className="font-bold">Canonical Workspaces Referenced in Runtime &amp; Sessions</div>
            {projectsSummary.length === 0 ? (
              <div style={{ color: 'var(--charcoal-3)' }}>No canonical project workspaces recorded yet.</div>
            ) : (
              <div className="space-y-1.5">
                {projectsSummary.map((proj) => (
                  <div key={proj.path} className="rounded p-2 border flex items-center justify-between gap-2" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="min-w-0">
                      <div className="font-mono truncate">{proj.path}</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                        {proj.agentsCount} agent assignment(s) · {proj.sessionsCount} session(s)
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn text-[10.5px] py-0.5 px-2 shrink-0"
                      onClick={() => {
                        setWorkspaceRootInput(proj.path);
                        onSelectTab('skills');
                      }}
                    >
                      Inspect Skills
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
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
    </div>
  );
};
