import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { FC, RefObject } from 'react';
import { createManualDatabaseBackup, isTauriDesktop, type DesktopRuntimeInfo } from '../../../platform/desktopBridge';
import {
  listExecutionEvents,
  type OrchestratorStatus,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import {
  listPersistedRuntimeSessions,
  probeCliRuntimes,
  type AgentSessionRecord,
  type ExecutionEventRecord,
  type RuntimeInstallation,
} from '../../../platform/runtimeSupervisor';
import {
  PROVIDER_CATALOG,
  stopSidecar,
  type ProviderType,
  type ProviderWithVaultView,
  type SidecarStatus,
} from '../../../platform/providerGateway';
import { formatLastCheckedLabel, type UpdateDownloadProgress, type UpdateMetadata, type UpdaterStatus } from '../../../platform/updaterService';
import type { AtelierEngine } from '../../canvas/engine/AtelierEngine';
import { BRAIN_PRESET_LIST, type BrainColorPresetId } from '../../simulation/brainPresets';
import {
  QUALITY_TIER_CONFIGS,
  QUALITY_TIER_LIST,
  type QualityMode,
  type QualityTier,
  type TargetFpsOption,
} from '../../simulation/qualitySettings';
import { DAY_LENGTH_OPTIONS, DAY_PHASE_PRESETS, simulationTime, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import {
  DENSITY_OPTIONS,
  FONT_SCALE_OPTIONS,
  INTERFACE_FONT_OPTIONS,
  MONO_FONT_OPTIONS,
  UI_SCALE_OPTIONS,
  type AppearancePreferences,
  type DensityOption,
  type FontScaleOption,
  type InterfaceFontOption,
  type MonoFontOption,
  type UiScaleOption,
} from '../appearanceSettings';
import { setGatewayConfig } from '../hooks/useGateway';
import {
  extractAgentUsageLedger,
  findHomeNavMeta,
  formatTelemetryMetric,
  normalizeHomeNavId,
  type HomeNavId,
  type UsageConfidence,
} from '../phase4Contracts';
import type { CapabilitiesTabId } from './CapabilitiesCenter';
import { RuntimeSettingsSection } from './RuntimeSettingsSection';
import { VoiceSettingsPanel } from './VoiceSettingsPanel';
import {
  createDefaultVoicePreferences,
  type VoicePreferences,
} from '../voice/voicePreferences';
import type { InspectorTargetContext } from './RightPanel';
import type { LinkedRuntimeAgent } from './RuntimeTerminalWorkspace';
import type { PlacedItemMeta } from '../../ai-agents/types';

const RuntimeTerminalWorkspace = lazy(() =>
  import('./RuntimeTerminalWorkspace').then((mod) => ({ default: mod.RuntimeTerminalWorkspace })),
);
const AgentOrchestrationWorkspace = lazy(() =>
  import('./AgentOrchestrationWorkspace').then((mod) => ({ default: mod.AgentOrchestrationWorkspace })),
);
const AgentInspectorView = lazy(() =>
  import('./AgentInspectorView').then((mod) => ({ default: mod.AgentInspectorView })),
);
const CapabilitiesCenter = lazy(() =>
  import('./CapabilitiesCenter').then((mod) => ({ default: mod.CapabilitiesCenter })),
);
const TasksWorkspace = lazy(() =>
  import('./TasksWorkspace').then((mod) => ({ default: mod.TasksWorkspace })),
);
const InboxWorkspace = lazy(() =>
  import('./InboxWorkspace').then((mod) => ({ default: mod.InboxWorkspace })),
);
const ProcessesWorkspace = lazy(() =>
  import('./ProcessesWorkspace').then((mod) => ({ default: mod.ProcessesWorkspace })),
);

const CAPABILITY_ROUTE_IDS = new Set<CapabilitiesTabId>([
  'providers',
  'mcp',
  'skills',
  'tools',
  'integrations',
  'automations',
  'memory',
  'stepper',
  'projects',
]);

export interface WorkspaceStageHostProps {
  activeRoute: HomeNavId;
  onSelectRoute: (route: HomeNavId) => void;
  onBackHome: () => void;
  // Shared domain context
  terminalAgent: LinkedRuntimeAgent | null;
  inspectorContext: InspectorTargetContext | null;
  selectedId: string | null;
  placedItems?: PlacedItemMeta[];
  runtimeAgents: RuntimeAgentRecord[];
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  orchestratorTasks: TaskRecord[];
  orchestratorStatus: OrchestratorStatus | null;
  providers: ProviderWithVaultView[];
  providersLoading: boolean;
  providersError: string | null;
  sidecarStatus: SidecarStatus;
  onSetSidecarStatus: (status: SidecarStatus) => void;
  onRefreshProviders: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onOpenInspector: (ctx?: InspectorTargetContext) => void;
  onOpenTerminal: (agent?: LinkedRuntimeAgent | null) => void;
  onFocusEmployeeInOffice?: (agentIdOrDeskId: string) => void;
  onSyncEmployeeConfigFromAgent?: (
    deskItemId: string,
    cfg: { displayName: string; runtimeAdapter: string; modelPreference?: string | null; providerId?: string | null },
  ) => void;
  onPinToProjector?: (ctx: { agentId: string; sessionId: string; label: string }) => void;
  onNotify: (msg: string) => void;
  // Appearance & runtime settings controls
  engineRef: RefObject<AtelierEngine | null>;
  desktopInfo: DesktopRuntimeInfo | null;
  storeManagedUpdates: boolean;
  updateStatus: UpdaterStatus;
  updateMetadata: UpdateMetadata | null;
  updateProgress: UpdateDownloadProgress;
  updateError: string | null;
  lastUpdateCheckAt: string | null;
  onRunUpdateCheck: (manual: boolean) => Promise<void>;
  onConfirmRestartToUpdate: () => Promise<void>;
  gatewayEnabled: boolean;
  onSetGatewayEnabled: (enabled: boolean) => void;
  isConnected: boolean;
  connectionError: string | null;
  brainPreset: BrainColorPresetId;
  onSetBrainPreset: (id: BrainColorPresetId) => void;
  simTime: SimulationTimeState;
  qualityMode: QualityMode;
  onSetQualityMode: (m: QualityMode) => void;
  qualityTier: QualityTier;
  onSetQualityTier: (t: QualityTier) => void;
  targetFps: TargetFpsOption;
  onSetTargetFps: (fps: TargetFpsOption) => void;
  hardwareGraphics: ReturnType<AtelierEngine['getHardwareGraphicsStatus']> | null;
  onSetHardwareGraphics: (g: ReturnType<AtelierEngine['getHardwareGraphicsStatus']> | null) => void;
  breakdown: Record<string, { count: number; unit: number }>;
  totalCost: number;
  brandColor?: string;
  onSetBrandColor?: (color: string) => void;
  onEnterCustomize: () => void;
  onResetOffice: () => void;
  onAppendAudit: (msg: string) => void;
  appearance: AppearancePreferences;
  onUpdateAppearance: (next: AppearancePreferences) => void;
  onResetAppearance: () => void;
  voicePrefs?: VoicePreferences;
  onUpdateVoicePrefs?: (patch: Partial<VoicePreferences>) => void;
  onPlayVoicePreviewAudio?: (audioBase64: string, mimeType: string, fallbackText?: string) => Promise<void> | void;
}

const StageFallback: FC<{ title: string }> = ({ title }) => (
  <div className="flex-1 flex items-center justify-center p-8 text-xs" style={{ color: 'var(--charcoal-3)' }}>
    <i className="fa-solid fa-circle-notch fa-spin mr-2" style={{ color: 'var(--accent)' }} />
    Loading {title}…
  </div>
);

export const WorkspaceStageHost: FC<WorkspaceStageHostProps> = ({
  activeRoute,
  onSelectRoute,
  onBackHome,
  terminalAgent,
  inspectorContext,
  selectedId,
  placedItems = [],
  runtimeAgents,
  activeProjectRoot,
  onSelectProjectRoot,
  orchestratorTasks,
  orchestratorStatus,
  providers,
  providersLoading,
  providersError,
  sidecarStatus,
  onSetSidecarStatus,
  onRefreshProviders,
  onRefreshWorkspace,
  onOpenInspector,
  onOpenTerminal,
  onFocusEmployeeInOffice,
  onSyncEmployeeConfigFromAgent,
  onPinToProjector,
  onNotify,
  engineRef,
  desktopInfo,
  storeManagedUpdates,
  updateStatus,
  updateMetadata,
  updateProgress,
  updateError,
  lastUpdateCheckAt,
  onRunUpdateCheck,
  onConfirmRestartToUpdate,
  gatewayEnabled,
  onSetGatewayEnabled,
  isConnected,
  connectionError,
  brainPreset,
  onSetBrainPreset,
  simTime,
  qualityMode,
  onSetQualityMode,
  qualityTier,
  onSetQualityTier,
  targetFps,
  onSetTargetFps,
  hardwareGraphics,
  onSetHardwareGraphics,
  breakdown,
  totalCost,
  brandColor = '#C75D3F',
  onSetBrandColor,
  onEnterCustomize,
  onResetOffice,
  onAppendAudit,
  appearance,
  onUpdateAppearance,
  onResetAppearance,
  voicePrefs,
  onUpdateVoicePrefs,
  onPlayVoicePreviewAudio,
}) => {
  const desktop = isTauriDesktop();
  const effectiveRoute = normalizeHomeNavId(activeRoute);
  const meta = findHomeNavMeta(effectiveRoute);
  const [usageSessions, setUsageSessions] = useState<AgentSessionRecord[]>([]);
  const [usageEvents, setUsageEvents] = useState<ExecutionEventRecord[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [runtimeInstalls, setRuntimeInstalls] = useState<RuntimeInstallation[]>([]);
  const [terminalMaximized, setTerminalMaximized] = useState(false);

  useEffect(() => {
    if (effectiveRoute !== 'terminals') return;
    const onMaxKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setTerminalMaximized((v) => !v);
      }
    };
    window.addEventListener('keydown', onMaxKey);
    return () => window.removeEventListener('keydown', onMaxKey);
  }, [effectiveRoute]);

  const loadRuntimeTelemetry = useCallback(async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const [sessions, events, installs] = await Promise.all([
        listPersistedRuntimeSessions(null, 80).catch(() => [] as AgentSessionRecord[]),
        listExecutionEvents({ limit: 150 }).catch(() => [] as ExecutionEventRecord[]),
        desktop ? probeCliRuntimes(false).catch(() => [] as RuntimeInstallation[]) : Promise.resolve([] as RuntimeInstallation[]),
      ]);
      setUsageSessions(sessions);
      setUsageEvents(events);
      setRuntimeInstalls(installs);
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : String(err));
    } finally {
      setUsageLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (effectiveRoute !== 'settings_runtime') return;
    const timer = window.setTimeout(() => {
      void loadRuntimeTelemetry();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [effectiveRoute, loadRuntimeTelemetry]);

  const usageLedger = useMemo(
    () =>
      extractAgentUsageLedger({
        agents: runtimeAgents,
        sessions: usageSessions,
        events: usageEvents,
      }),
    [runtimeAgents, usageSessions, usageEvents],
  );

  const installByAdapter = useMemo(() => {
    const map = new Map<string, RuntimeInstallation>();
    for (const inst of runtimeInstalls) map.set(inst.adapterId, inst);
    return map;
  }, [runtimeInstalls]);

  const updateAppearanceField = <K extends keyof AppearancePreferences>(
    key: K,
    value: AppearancePreferences[K],
  ) => {
    onUpdateAppearance({ ...appearance, [key]: value });
  };

  useEffect(() => {
    if (effectiveRoute === 'office_home') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Never steal Escape from interactive terminals or CLI TUIs.
      if (effectiveRoute === 'terminals') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('[data-testid="xterm-conpty-container"], [data-testid="runtime-terminal-modal"]')))
      ) {
        return;
      }
      onBackHome();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveRoute, onBackHome]);

  if (effectiveRoute === 'office_home') return null;

  const isOrchestration = effectiveRoute === 'agents' || effectiveRoute === 'approvals';
  const isTasksRoute = effectiveRoute === 'tasks';
  const isCapabilityRoute = CAPABILITY_ROUTE_IDS.has(effectiveRoute as CapabilitiesTabId);
  const pageTitle = meta?.entry.label ?? effectiveRoute;
  const groupTitle = meta?.groupTitle ?? 'WORKSPACE';

  const isTerminalMax = effectiveRoute === 'terminals' && terminalMaximized;

  return (
    <section
      className={`workspace-stage-host${isTerminalMax ? ' workspace-stage-maximized' : ''}`}
      data-testid="dedicated-workspace-shell"
      data-workspace-route={effectiveRoute}
      data-terminal-maximized={isTerminalMax ? 'true' : 'false'}
      aria-label={`${pageTitle} workspace`}
    >
      {/* Shared Workspace Chrome (hidden when terminal is maximized so the active surface fills 100% of the app) */}
      {!isTerminalMax && (
      <header
        className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--line-soft)', background: 'rgba(28, 22, 20, 0.92)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
            <button
              type="button"
              onClick={onBackHome}
              className="hover:underline bg-transparent border-0 p-0 cursor-pointer"
              style={{ color: 'var(--charcoal-2)' }}
            >
              Home
            </button>
            <span>/</span>
            <span>{groupTitle}</span>
            <span>/</span>
            <span style={{ color: '#fdba74' }}>{pageTitle}</span>
          </div>
          <div className="flex flex-wrap items-baseline gap-2.5 mt-0.5">
            <h1 className="text-[14px] font-bold m-0" style={{ color: 'var(--charcoal)' }}>
              {pageTitle}
            </h1>
            {meta?.entry.description && (
              <span className="text-[11px] truncate max-w-[680px]" style={{ color: 'var(--charcoal-3)' }}>
                {meta.entry.description}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(effectiveRoute === 'settings_appearance' || effectiveRoute === 'settings_runtime') && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="switch-settings-appearance-btn"
                onClick={() => onSelectRoute('settings_appearance')}
                className={`btn text-[11px] py-1 px-2.5 ${effectiveRoute === 'settings_appearance' ? 'btn-primary' : ''}`}
              >
                Appearance &amp; UI
              </button>
              <button
                type="button"
                data-testid="switch-settings-runtime-btn"
                onClick={() => onSelectRoute('settings_runtime')}
                className={`btn text-[11px] py-1 px-2.5 ${effectiveRoute === 'settings_runtime' ? 'btn-primary' : ''}`}
              >
                System &amp; Voice
              </button>
            </div>
          )}
          <button
            type="button"
            data-testid="workspace-back-home-btn"
            aria-label="Back to Office Home"
            onClick={onBackHome}
            className="btn text-[11px] py-1 px-2.5"
          >
            <i className="fa-solid fa-building text-[10px]" />
            <span>Back to Office</span>
          </button>
        </div>
      </header>
      )}

      {/* Route Body */}
      {isOrchestration && (
        <Suspense fallback={<StageFallback title={pageTitle} />}>
          <AgentOrchestrationWorkspace
            key={`${terminalAgent?.id ?? 'orchestrator'}:${effectiveRoute}`}
            open
            embedded
            initialTab={effectiveRoute === 'approvals' ? 'approvals' : 'agents'}
            preselectedAgent={terminalAgent}
            providers={providers}
            placedItems={placedItems}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={onSelectProjectRoot}
            onFocusEmployeeInOffice={onFocusEmployeeInOffice}
            onSyncEmployeeConfigFromAgent={onSyncEmployeeConfigFromAgent}
            onClose={onBackHome}
            onOpenTerminal={(ag) => onOpenTerminal(ag)}
            onOpenInspector={(ctx) => onOpenInspector(ctx)}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {isTasksRoute && (
        <Suspense fallback={<StageFallback title={pageTitle} />}>
          <TasksWorkspace
            compactMode={false}
            agents={runtimeAgents}
            providers={providers}
            initialTasks={orchestratorTasks}
            orchestratorStatus={orchestratorStatus}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={onSelectProjectRoot}
            onSelectRoute={onSelectRoute}
            onOpenInspector={onOpenInspector}
            onOpenTerminal={onOpenTerminal}
            onRefreshWorkspace={onRefreshWorkspace}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {effectiveRoute === 'terminals' && (
        <Suspense fallback={<StageFallback title="Terminals & Sessions" />}>
          <RuntimeTerminalWorkspace
            key={terminalAgent ? `${terminalAgent.id}:${terminalAgent.sessionId ?? ''}` : 'global-runtime'}
            open
            embedded
            isMaximized={terminalMaximized}
            onToggleMaximize={() => setTerminalMaximized((v) => !v)}
            linkedAgent={terminalAgent}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={onSelectProjectRoot}
            onClose={onBackHome}
            onOpenInspector={(ctx) => onOpenInspector(ctx)}
            onPinToProjector={onPinToProjector}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {effectiveRoute === 'inspectors' && (
        <Suspense fallback={<StageFallback title="Operational Inspector" />}>
          <AgentInspectorView
            key={`${inspectorContext?.agentId ?? ''}:${inspectorContext?.deskItemId ?? ''}:${inspectorContext?.taskId ?? ''}:${inspectorContext?.sessionId ?? ''}`}
            open
            embedded
            initialContext={inspectorContext}
            agents={runtimeAgents}
            placedItems={placedItems}
            tasks={orchestratorTasks}
            onClose={onBackHome}
            onOpenTerminal={(ag) => onOpenTerminal(ag)}
            onFocusEmployeeInOffice={onFocusEmployeeInOffice}
            onRefreshWorkspace={onRefreshWorkspace}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {isCapabilityRoute && (
        <Suspense fallback={<StageFallback title={pageTitle} />}>
          <CapabilitiesCenter
            open
            embedded
            hideTabStrip
            activeTab={effectiveRoute as CapabilitiesTabId}
            onSelectTab={(tab) => onSelectRoute(tab)}
            onClose={onBackHome}
            providers={providers}
            providersLoading={providersLoading}
            providersError={providersError}
            sidecarStatus={sidecarStatus}
            onRefreshProviders={onRefreshProviders}
            runtimeAgents={runtimeAgents}
            tasks={orchestratorTasks}
            selectedAgentId={selectedId}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={onSelectProjectRoot}
            orchestratorStatus={orchestratorStatus}
            onOpenOrchestration={(tab) => onSelectRoute(tab)}
            onOpenInspector={(ctx) => onOpenInspector(ctx)}
            onOpenTerminal={(ag) => onOpenTerminal(ag ?? null)}
            onRefreshWorkspace={onRefreshWorkspace}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {effectiveRoute === 'inbox' && (
        <Suspense fallback={<StageFallback title="Inbox" />}>
          <InboxWorkspace
            agents={runtimeAgents}
            tasks={orchestratorTasks}
            onSelectRoute={onSelectRoute}
            onInspect={onOpenInspector}
            onOpenTerminal={onOpenTerminal}
            onRefreshWorkspace={onRefreshWorkspace}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {effectiveRoute === 'processes' && (
        <Suspense fallback={<StageFallback title="Processes" />}>
          <ProcessesWorkspace
            agents={runtimeAgents}
            tasks={orchestratorTasks}
            onSelectRoute={onSelectRoute}
            onInspect={onOpenInspector}
            onOpenTerminal={onOpenTerminal}
            onRefreshWorkspace={onRefreshWorkspace}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {effectiveRoute === 'settings_appearance' && (
        <main aria-label="Appearance Settings" className="flex-1 min-h-0 overflow-y-auto scroll-thin p-5 space-y-5" data-testid="settings-appearance-workspace">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}>
            <span>
              Appearance, Typography, Scale, Density, and Motion controls apply exclusively to UI presentation and persist separately from tasks &amp; runtime state.
            </span>
            <button
              type="button"
              data-testid="appearance-reset-btn"
              className="btn text-[10.5px] shrink-0"
              onClick={() => {
                onResetAppearance();
                onNotify('Appearance & typography restored to defaults');
              }}
            >
              <i className="fa-solid fa-rotate-left text-[10px]" /> Reset Defaults
            </button>
          </div>

          <div className="p-4 rounded-lg border space-y-4" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }} data-testid="appearance-typography-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>Typography &amp; Technical Readability</h2>
                <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  Keep proportional text crisp for narrative descriptions and reserve monospace for IDs, token counts &amp; paths.
                </div>
              </div>
              <span className="text-[9.5px] font-mono px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)', color: '#fdba74' }}>
                JetBrains Mono · SIL OFL 1.1
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="appearance-interface-font" className="block text-[10.5px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>
                  Interface Font
                </label>
                <select
                  id="appearance-interface-font"
                  data-testid="appearance-interface-font"
                  value={appearance.interfaceFont}
                  onChange={(e) => {
                    updateAppearanceField('interfaceFont', e.target.value as InterfaceFontOption);
                    onNotify('Updated interface typeface');
                  }}
                  className="atelier-control w-full"
                >
                  {INTERFACE_FONT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} — {opt.description}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="appearance-mono-font" className="block text-[10.5px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>
                  Technical / Monospace Font
                </label>
                <select
                  id="appearance-mono-font"
                  data-testid="appearance-mono-font"
                  value={appearance.monoFont}
                  onChange={(e) => {
                    updateAppearanceField('monoFont', e.target.value as MonoFontOption);
                    onNotify('Updated technical monospace typeface');
                  }}
                  className="atelier-control w-full font-mono"
                >
                  {MONO_FONT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="text-[10.5px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>Font Scale</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {FONT_SCALE_OPTIONS.map((opt) => {
                    const active = appearance.fontScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`appearance-font-scale-${opt.id}`}
                        aria-pressed={active}
                        onClick={() => updateAppearanceField('fontScale', opt.id as FontScaleOption)}
                        className="px-2 py-1.5 rounded border text-[10.5px] font-medium transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--line-soft)',
                          background: active ? 'rgba(212, 98, 43, 0.2)' : 'var(--surface)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-[10.5px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>UI Panel Scale</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {UI_SCALE_OPTIONS.map((opt) => {
                    const active = appearance.uiScale === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`appearance-ui-scale-${opt.value}`}
                        aria-pressed={active}
                        onClick={() => updateAppearanceField('uiScale', opt.value as UiScaleOption)}
                        className="px-2 py-1.5 rounded border text-[10.5px] font-mono transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--line-soft)',
                          background: active ? 'rgba(212, 98, 43, 0.2)' : 'var(--surface)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
              <div>
                <div className="text-[10.5px] font-medium mb-1" style={{ color: 'var(--charcoal-2)' }}>Interface Density</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {DENSITY_OPTIONS.map((opt) => {
                    const active = appearance.density === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`appearance-density-${opt.id}`}
                        aria-pressed={active}
                        title={opt.description}
                        onClick={() => updateAppearanceField('density', opt.id as DensityOption)}
                        className="px-2 py-1.5 rounded border text-[10.5px] font-medium transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--line-soft)',
                          background: active ? 'rgba(212, 98, 43, 0.2)' : 'var(--surface)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[10.5px] font-medium" style={{ color: 'var(--charcoal-2)' }}>Motion &amp; Interaction</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="appearance-reduced-motion-toggle"
                    aria-pressed={appearance.reducedMotion}
                    onClick={() => {
                      const next = !appearance.reducedMotion;
                      updateAppearanceField('reducedMotion', next);
                      onNotify(next ? 'Reduced motion enabled' : 'Standard transitions restored');
                    }}
                    className="btn text-[10.5px]"
                    style={appearance.reducedMotion ? { borderColor: 'var(--accent)', background: 'rgba(212, 98, 43, 0.2)' } : undefined}
                  >
                    <i className={`fa-solid ${appearance.reducedMotion ? 'fa-toggle-on' : 'fa-toggle-off'} text-xs`} />
                    Reduced Motion: {appearance.reducedMotion ? 'On' : 'Off'}
                  </button>

                  <button
                    type="button"
                    data-testid="appearance-nav-hover-toggle"
                    aria-pressed={appearance.navHoverReveal}
                    onClick={() => updateAppearanceField('navHoverReveal', !appearance.navHoverReveal)}
                    className="btn text-[10.5px]"
                    style={appearance.navHoverReveal ? { borderColor: 'var(--accent)', background: 'rgba(212, 98, 43, 0.16)' } : undefined}
                  >
                    <i className={`fa-solid ${appearance.navHoverReveal ? 'fa-toggle-on' : 'fa-toggle-off'} text-xs`} />
                    Home Hover Reveal: {appearance.navHoverReveal ? 'On' : 'Off'}
                  </button>

                  <button
                    type="button"
                    data-testid="appearance-tech-readability-toggle"
                    aria-pressed={appearance.technicalLabelsReadable}
                    onClick={() => updateAppearanceField('technicalLabelsReadable', !appearance.technicalLabelsReadable)}
                    className="btn text-[10.5px]"
                    style={appearance.technicalLabelsReadable ? { borderColor: 'var(--accent)', background: 'rgba(212, 98, 43, 0.16)' } : undefined}
                  >
                    Crisp Tech Metadata: {appearance.technicalLabelsReadable ? 'High' : 'Standard'}
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded px-3 py-2 border flex flex-wrap items-center justify-between gap-2 text-[10.5px]" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)' }}>
              <span style={{ color: 'var(--charcoal-3)' }}>
                Preview · Proportional UI copy alongside <code className="font-mono" style={{ color: 'var(--charcoal)' }}>task_9f41 · 14,280 tok · host_supervised</code>
              </span>
              <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                Bundled offline · licenses/JETBRAINS_MONO_OFL_1.1.txt
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>Office Workspace Layout</h2>
              <div className="p-3.5 rounded-lg border space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
                <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  Enter floor layout placement mode or restore the canonical Starter Workspace v1 arrangement.
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-primary" onClick={onEnterCustomize}>
                    <i className="fa-solid fa-couch text-[11px]" /> Enter Customization Mode
                  </button>
                  <button type="button" className="btn" onClick={onResetOffice}>
                    <i className="fa-solid fa-rotate text-[11px]" /> Reset Office Layout
                  </button>
                </div>
                {onSetBrandColor && (
                  <div className="pt-2.5 mt-1 border-t space-y-1.5" style={{ borderColor: 'var(--line-soft)' }} data-testid="appearance-brand-section">
                    <div className="text-[10.5px] font-medium" style={{ color: 'var(--charcoal-2)' }}>
                      Brand Accent (Office Furnishings &amp; Selection Ring)
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {['#C75D3F', '#1F3A5F', '#6B8E4E', '#D49B3B', '#2A2826'].map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          aria-label={`Set brand color ${swatch}`}
                          aria-pressed={brandColor.toLowerCase() === swatch.toLowerCase()}
                          onClick={() => {
                            onSetBrandColor(swatch);
                            onNotify(`Brand accent set to ${swatch}`);
                          }}
                          className="w-6 h-6 rounded-md border-2 cursor-pointer transition-transform hover:scale-110"
                          style={{
                            background: swatch,
                            borderColor: brandColor.toLowerCase() === swatch.toLowerCase() ? '#f5ede4' : 'transparent',
                          }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Custom brand color"
                        value={/^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#C75D3F'}
                        onChange={(e) => onSetBrandColor(e.target.value)}
                        className="w-7 h-6 rounded cursor-pointer border bg-transparent"
                        style={{ borderColor: 'var(--line-soft)' }}
                      />
                      <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        {brandColor.toUpperCase()}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>Brain Core Neural Theme</h2>
              <div className="grid grid-cols-3 gap-2">
                {BRAIN_PRESET_LIST.map((preset) => {
                  const selected = brainPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`brain-preset-${preset.id}`}
                      onClick={() => {
                        onSetBrainPreset(preset.id);
                        engineRef.current?.setBrainPreset(preset.id);
                        onAppendAudit(`Brain preset: ${preset.label}`);
                        onNotify(`Brain preset: ${preset.label}`);
                      }}
                      className="p-2.5 rounded-lg border text-left transition-all"
                      style={{
                        borderColor: selected ? preset.ringHex : 'var(--line-soft)',
                        background: selected ? 'rgba(255,255,255,0.06)' : 'var(--surface-2)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.primaryHex }} />
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.secondaryHex }} />
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.highlightHex }} />
                      </div>
                      <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>{preset.label}</div>
                      <div className="text-[9.5px] leading-tight mt-0.5" style={{ color: 'var(--charcoal-3)' }}>{preset.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <h2 className="text-xs font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Time &amp; Atmosphere</h2>
            <div className="p-3.5 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-mono font-semibold" style={{ color: 'var(--charcoal)' }}>
                    {simTime.formattedTime} · {simTime.phaseLabel} (Day {simTime.dayCount})
                  </div>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {simTime.isNightShiftHours ? 'Night shift schedule window' : 'Day shift schedule window'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    data-testid="day-length-select"
                    value={simTime.dayLengthRealMinutes}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      engineRef.current?.setDayLengthRealMinutes(val);
                      simulationTime.setDayLengthRealMinutes(val);
                    }}
                    className="atelier-control font-mono text-[11px]"
                  >
                    {DAY_LENGTH_OPTIONS.map((opt) => (
                      <option key={opt.realMinutes} value={opt.realMinutes}>{opt.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="settings-time-pause"
                    className="btn btn-icon"
                    onClick={() => simulationTime.togglePaused()}
                    title={simTime.paused ? 'Resume clock' : 'Pause clock'}
                  >
                    <i className={`fa-solid ${simTime.paused ? 'fa-play' : 'fa-pause'} text-[11px]`} />
                  </button>
                </div>
              </div>
              <input
                data-testid="settings-time-scrubber"
                type="range"
                min={0}
                max={1439}
                step={5}
                value={Math.floor(simTime.minutesOfDay)}
                onChange={(e) => {
                  const mins = Number(e.target.value);
                  if (engineRef.current) engineRef.current.setSimulationTimeMinutes(mins);
                  else simulationTime.setTimeMinutes(mins);
                }}
                className="w-full accent-[#D4622B] cursor-pointer"
              />
              <div className="grid grid-cols-6 gap-1.5">
                {DAY_PHASE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`settings-phase-${p.id}`}
                    onClick={() => {
                      if (engineRef.current) engineRef.current.setDayPhase(p.id);
                      else simulationTime.setPhasePreset(p.id);
                    }}
                    className="px-2 py-1.5 rounded-md text-[10.5px] font-semibold border text-center transition-all"
                    style={{
                      borderColor: simTime.phase === p.id ? p.badgeColor : 'var(--line-soft)',
                      background: simTime.phase === p.id ? 'rgba(255,255,255,0.09)' : 'var(--surface)',
                      color: 'var(--charcoal)',
                    }}
                  >
                    {p.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>Graphics &amp; Environment Quality</h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="quality-mode-auto"
                  onClick={() => {
                    engineRef.current?.setQualityMode('auto');
                    const gfx = engineRef.current?.getHardwareGraphicsStatus() ?? null;
                    if (gfx) {
                      onSetHardwareGraphics(gfx);
                      onSetQualityMode(gfx.qualityMode);
                      onSetQualityTier(gfx.requestedTier);
                    } else {
                      onSetQualityMode('auto');
                    }
                    onNotify('Graphics mode: Auto (Recommended)');
                  }}
                  className="px-2 py-1 rounded text-[10px] font-semibold border transition-all"
                  style={{
                    borderColor: qualityMode === 'auto' ? 'var(--accent)' : 'var(--line-soft)',
                    background: qualityMode === 'auto' ? 'rgba(212, 98, 43, 0.18)' : 'var(--surface-2)',
                    color: 'var(--charcoal)',
                  }}
                >
                  Auto (Recommended)
                </button>
                <select
                  data-testid="target-fps-select"
                  aria-label="Target Frame Rate"
                  value={targetFps}
                  onChange={(e) => {
                    const next = Number(e.target.value) as TargetFpsOption;
                    onSetTargetFps(next);
                    engineRef.current?.setTargetFps(next);
                    onNotify(next === 0 ? 'Frame rate cap: Native Refresh' : `Frame rate cap: ${next} FPS`);
                  }}
                  className="atelier-control font-mono text-[10px]"
                >
                  <option value={60}>60 FPS (Balanced)</option>
                  <option value={30}>30 FPS (Battery)</option>
                  <option value={0}>Native Refresh</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {QUALITY_TIER_LIST.map((q) => {
                const selected = qualityTier === q.id;
                const isRecommended = hardwareGraphics?.recommendedTier === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    data-testid={`quality-tier-${q.id}`}
                    onClick={() => {
                      onSetQualityMode('manual');
                      onSetQualityTier(q.id);
                      engineRef.current?.setQualityTier(q.id);
                      const gfx = engineRef.current?.getHardwareGraphicsStatus() ?? null;
                      if (gfx) onSetHardwareGraphics(gfx);
                      onAppendAudit(`Graphics quality: ${q.label} (Manual)`);
                      onNotify(`Graphics quality: ${q.label} (Manual)`);
                    }}
                    className="p-2.5 rounded-lg border text-left transition-all"
                    style={{
                      borderColor: selected ? 'var(--accent)' : 'var(--line-soft)',
                      background: selected ? 'rgba(212, 98, 43, 0.14)' : 'var(--surface-2)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>{q.label}</span>
                      {(q.badge || isRecommended) && (
                        <span
                          className="text-[8.5px] px-1.5 py-0.5 rounded font-mono shrink-0"
                          style={{ background: selected ? 'var(--accent)' : 'var(--surface)', color: selected ? '#fff' : 'var(--charcoal-3)' }}
                        >
                          {isRecommended ? 'Best Fit' : q.badge}
                        </span>
                      )}
                    </div>
                    <div className="text-[9.5px] leading-tight mt-1" style={{ color: 'var(--charcoal-3)' }}>{q.description}</div>
                  </button>
                );
              })}
            </div>
            {hardwareGraphics && (
              <div className="mt-2 text-[10px] font-mono px-2.5 py-1.5 rounded border space-y-0.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}>
                <div>
                  {hardwareGraphics.isSoftwareRenderer
                    ? 'Software WebGL -> Eco Safety Profile'
                    : hardwareGraphics.gpuClass === 'integrated'
                      ? `Integrated GPU (${hardwareGraphics.effectiveDpr}x DPR${hardwareGraphics.antialias ? ', AA' : ', No-MSAA'})`
                      : hardwareGraphics.gpuClass === 'discrete'
                        ? `Discrete GPU (${hardwareGraphics.effectiveDpr}x DPR${hardwareGraphics.antialias ? ', MSAA' : ''})`
                        : `Hardware WebGL (${hardwareGraphics.effectiveDpr}x DPR)`}
                  {' · Mode: '}
                  {hardwareGraphics.qualityMode === 'auto' ? 'Auto' : 'Manual'}
                  {' · Cap: '}
                  {hardwareGraphics.targetFps === 0 ? 'Native' : `${hardwareGraphics.targetFps} FPS`}
                  {' · Recommended: '}
                  {QUALITY_TIER_CONFIGS[hardwareGraphics.recommendedTier].label}
                  {hardwareGraphics.autoAdapted ? ' · Auto-Adapted' : ''}
                </div>
                <div className="truncate opacity-80">{hardwareGraphics.renderer}</div>
                {hardwareGraphics.manualLagAdvisory && hardwareGraphics.qualityMode === 'manual' && (
                  <div style={{ color: '#fbbf24' }}>
                    Tip: {QUALITY_TIER_CONFIGS[hardwareGraphics.requestedTier].label} is heavy on this GPU — switch to Auto or assign High Performance GPU in Windows Graphics Settings.
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <h2 className="text-xs font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Studio Furnishings Summary</h2>
            <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
              {Object.keys(breakdown).length === 0 ? (
                <div className="text-[11px] text-center py-2" style={{ color: 'var(--charcoal-3)' }}>No items placed yet.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {Object.entries(breakdown).slice(0, 8).map(([name, { count, unit }]) => (
                    <span key={name} className="text-[10.5px] font-mono px-2 py-1 rounded border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}>
                      {name} ×{count} (${unit})
                    </span>
                  ))}
                  <span className="text-[11px] font-mono font-bold ml-auto" style={{ color: 'var(--charcoal)' }}>
                    Total ${totalCost.toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </main>
      )}

      {activeRoute === 'settings_runtime' && (
        <main aria-label="Runtime Settings" className="flex-1 min-h-0 overflow-y-auto scroll-thin p-5 space-y-5" data-testid="settings-runtime-workspace">
          <div>
            <h2 className="text-xs font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Desktop Storage, Updates &amp; Gateway</h2>
            <div className="p-3.5 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>
                    {desktopInfo ? `AtelierOS Desktop v${desktopInfo.appVersion}` : 'Local Web Storage Mode'}
                  </div>
                  <div className="text-[10px] font-mono break-all" style={{ color: 'var(--charcoal-3)' }}>
                    {desktopInfo ? `SQLite AppData · ${desktopInfo.appConfigDir}` : 'Runs offline in browser storage'}
                  </div>
                  {desktop && (
                    <div
                      data-testid="settings-updater-status"
                      className="text-[10px] font-mono mt-1"
                      style={{
                        color: storeManagedUpdates
                          ? 'var(--charcoal-3)'
                          : updateStatus === 'error'
                            ? '#fca5a5'
                            : updateStatus === 'ready'
                              ? '#86efac'
                              : updateStatus === 'available' || updateStatus === 'downloading'
                                ? '#fed7aa'
                                : 'var(--charcoal-3)',
                      }}
                    >
                      {storeManagedUpdates
                        ? 'Updates are managed automatically by Microsoft Store'
                        : updateStatus === 'checking'
                          ? 'Checking for updates...'
                          : updateStatus === 'downloading' && updateMetadata
                            ? `Downloading v${updateMetadata.version} (${updateProgress.percent ?? 0}%)...`
                            : updateStatus === 'ready' && updateMetadata
                              ? `Update v${updateMetadata.version} ready to install`
                              : updateStatus === 'available' && updateMetadata
                                ? `Update v${updateMetadata.version} available`
                                : updateStatus === 'up-to-date'
                                  ? `Up to date · ${formatLastCheckedLabel(lastUpdateCheckAt)}`
                                  : updateStatus === 'error'
                                    ? updateError ?? 'Update check failed'
                                    : formatLastCheckedLabel(lastUpdateCheckAt)}
                    </div>
                  )}
                </div>
                {desktop && (
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    {storeManagedUpdates ? (
                      <button type="button" data-testid="check-updates-btn" className="btn shrink-0" disabled>
                        <i className="fa-solid fa-bag-shopping text-[11px]" /> Managed by Store
                      </button>
                    ) : updateStatus === 'ready' && updateMetadata ? (
                      <button type="button" data-testid="settings-restart-update-btn" className="btn btn-accent shrink-0" onClick={() => void onConfirmRestartToUpdate()}>
                        <i className="fa-solid fa-rotate text-[11px]" /> Restart to Update
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="check-updates-btn"
                        className="btn shrink-0"
                        disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
                        onClick={() => void onRunUpdateCheck(true)}
                      >
                        <i className={`fa-solid ${updateStatus === 'checking' ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'} text-[11px]`} />
                        {updateStatus === 'checking' ? 'Checking...' : 'Check for Updates'}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="desktop-backup-btn"
                      className="btn shrink-0"
                      onClick={() => {
                        void createManualDatabaseBackup('manual')
                          .then((path) => onNotify(path ? 'SQLite database backup saved' : 'Database not initialized yet'))
                          .catch(() => onNotify('Failed to create database backup'));
                      }}
                    >
                      <i className="fa-solid fa-shield-halved text-[11px]" /> Backup DB
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <div>
                  <div className="text-[11.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>Optional Developer Gateway</div>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {gatewayEnabled
                      ? isConnected
                        ? `Connected to Python engine (${sidecarStatus.port ? `127.0.0.1:${sidecarStatus.port}` : 'authenticated WS'})`
                        : connectionError || 'Connecting to local Python engine…'
                      : 'Disabled (Standalone local workspace mode)'}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="gateway-toggle-btn"
                  className="btn shrink-0"
                  onClick={() => {
                    const next = !gatewayEnabled;
                    onSetGatewayEnabled(next);
                    setGatewayConfig(next);
                    if (!next && desktop) {
                      void stopSidecar().then(onSetSidecarStatus).catch(() => { });
                    }
                    onNotify(next ? 'Developer Cognitive Gateway enabled' : 'Switched to standalone offline mode');
                  }}
                >
                  {gatewayEnabled ? 'Disable' : 'Enable'}
                </button>
              </div>
            </div>
          </div>

          <RuntimeSettingsSection
            onNotify={onNotify}
            onOpenRuntimeWorkspace={() => onOpenTerminal(terminalAgent)}
          />

          {/* Agent-to-Provider Association & Model Override Support */}
          <div className="p-4 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }} data-testid="runtime-agent-associations">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Agent-to-Provider Associations &amp; Model Support
                </h2>
                <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  Shows which agents route through your configured Gateway API vs native CLI subscriptions. Native CLIs reject arbitrary model overrides unless provider-backed.
                </div>
              </div>
              <button
                type="button"
                data-testid="open-orchestration-settings-btn"
                className="btn btn-accent text-[10.5px] shrink-0"
                onClick={() => onSelectRoute('agents')}
              >
                <i className="fa-solid fa-diagram-project text-[10px]" />
                Manage Agents
              </button>
            </div>

            {runtimeAgents.length === 0 ? (
              <div className="text-[11px] font-mono py-2" style={{ color: 'var(--charcoal-3)' }}>
                No persistent runtime agents registered yet. Hire or register an agent in Agents to inspect its runtime mapping.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b text-[10px] font-mono uppercase" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                      <th className="py-1.5 pr-3">Agent</th>
                      <th className="py-1.5 pr-3">Adapter</th>
                      <th className="py-1.5 pr-3">Auth / Billing Lane</th>
                      <th className="py-1.5 pr-3">Model Policy</th>
                      <th className="py-1.5">Readiness</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runtimeAgents.map((ag) => {
                      const inst = installByAdapter.get(ag.runtimeAdapter);
                      const hasGatewayProvider = Boolean(ag.providerId);
                      const matchedProvider = hasGatewayProvider
                        ? providers.find((p) => p.id === ag.providerId || p.displayName === ag.providerId)
                        : undefined;
                      const matchedDescriptor = matchedProvider
                        ? PROVIDER_CATALOG[matchedProvider.providerType as ProviderType]
                        : undefined;
                      const providerReady = matchedProvider
                        ? matchedProvider.enabled && (matchedProvider.hasSecret || !(matchedDescriptor?.requiresApiKey ?? true))
                        : false;
                      return (
                        <tr key={ag.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--line-soft)' }}>
                          <td className="py-1.5 pr-3 font-medium" style={{ color: 'var(--charcoal)' }}>
                            {ag.displayName}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                            {ag.runtimeAdapter}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-[10px]" style={{ color: hasGatewayProvider ? '#93c5fd' : '#fdba74' }}>
                            {hasGatewayProvider
                              ? `Gateway API · ${matchedProvider?.displayName ?? ag.providerId}`
                              : 'Native CLI Subscription'}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                            {ag.modelPreference
                              ? ag.modelPreference
                              : hasGatewayProvider
                                ? 'Selectable via Gateway'
                                : 'CLI-native config (no fake override)'}
                          </td>
                          <td className="py-1.5 font-mono text-[10px]">
                            <span
                              style={{
                                color:
                                  ag.state === 'failed' || ag.state === 'archived'
                                    ? '#fca5a5'
                                    : inst?.installationState === 'ready' || providerReady
                                      ? '#86efac'
                                      : 'var(--charcoal-3)',
                              }}
                            >
                              {inst ? `${inst.installationState} · ${ag.state}` : ag.state}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* OTel GenAI Token Usage & Model Telemetry Ledger */}
          <div className="p-4 rounded-lg border space-y-3" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }} data-testid="runtime-usage-ledger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Token Usage &amp; Model Telemetry (OTel GenAI)
                </h2>
                <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  Displays only actual reported measurements. CLI adapters that omit usage report <strong>Unknown</strong> — never fabricated zero counts or Gateway API estimates.
                </div>
              </div>
              <button
                type="button"
                data-testid="refresh-usage-ledger-btn"
                className="btn text-[10.5px] shrink-0"
                disabled={usageLoading}
                onClick={() => void loadRuntimeTelemetry()}
              >
                <i className={`fa-solid ${usageLoading ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'} text-[10px]`} />
                {usageLoading ? 'Refreshing...' : 'Refresh Telemetry'}
              </button>
            </div>

            {usageError && (
              <div className="text-[11px] font-mono px-2.5 py-1.5 rounded border" style={{ borderColor: 'rgba(239,68,68,0.4)', color: '#fca5a5' }}>
                {usageError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border p-3 space-y-1" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)' }} data-testid="usage-cli-native-summary">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold" style={{ color: '#fdba74' }}>CLI-Native Subscription Lane</span>
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                    {usageLedger.cliNativeSummary.status === 'reported' ? 'Adapter Reported' : 'Unknown / Omitted'}
                  </span>
                </div>
                <div className="text-sm font-mono font-bold" style={{ color: 'var(--charcoal)' }}>
                  {usageLedger.cliNativeSummary.totalTokens !== null
                    ? `${formatTelemetryMetric(usageLedger.cliNativeSummary.totalTokens)} tok`
                    : 'Unknown'}
                </div>
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  In: {formatTelemetryMetric(usageLedger.cliNativeSummary.inputTokens)} · Out: {formatTelemetryMetric(usageLedger.cliNativeSummary.outputTokens)} · Metered outside AtelierOS Gateway billing
                </div>
              </div>

              <div className="rounded-lg border p-3 space-y-1" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)' }} data-testid="usage-gateway-api-summary">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold" style={{ color: '#93c5fd' }}>Gateway API Billing Lane</span>
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                    {usageLedger.gatewayApiSummary.status === 'reported' ? 'Provider Reported' : 'Unknown / No API Calls'}
                  </span>
                </div>
                <div className="text-sm font-mono font-bold" style={{ color: 'var(--charcoal)' }}>
                  {usageLedger.gatewayApiSummary.totalTokens !== null
                    ? `${formatTelemetryMetric(usageLedger.gatewayApiSummary.totalTokens)} tok · ${formatTelemetryMetric(usageLedger.gatewayApiSummary.costUsd, 'usd')}`
                    : 'Unknown'}
                </div>
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  In: {formatTelemetryMetric(usageLedger.gatewayApiSummary.inputTokens)} · Out: {formatTelemetryMetric(usageLedger.gatewayApiSummary.outputTokens)} · Cost: {formatTelemetryMetric(usageLedger.gatewayApiSummary.costUsd, 'usd')}
                </div>
              </div>
            </div>

            {usageLedger.rows.length === 0 ? (
              <div className="text-[11px] font-mono py-2" data-testid="runtime-usage-empty" style={{ color: 'var(--charcoal-3)' }}>
                No agent sessions or model usage events recorded yet. Run a task or CLI session to collect real telemetry.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[10.5px]">
                  <thead>
                    <tr className="border-b text-[9.5px] font-mono uppercase" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                      <th className="py-1.5 pr-2.5">Agent</th>
                      <th className="py-1.5 pr-2.5">Provider / Adapter</th>
                      <th className="py-1.5 pr-2.5">Model</th>
                      <th className="py-1.5 pr-2.5">In / Out / Cached</th>
                      <th className="py-1.5 pr-2.5">Total</th>
                      <th className="py-1.5 pr-2.5">Confidence</th>
                      <th className="py-1.5">Session / Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usageLedger.rows.slice(0, 40).map((row) => {
                      const confidenceMeta: Record<UsageConfidence, { label: string; color: string }> = {
                        provider_reported: { label: 'Provider Reported', color: '#86efac' },
                        adapter_reported: { label: 'Adapter Reported', color: '#93c5fd' },
                        locally_inferred: { label: 'Locally Inferred', color: '#fde68a' },
                        unknown: { label: 'Unknown (Not Reported)', color: '#a89688' },
                      };
                      const badge = confidenceMeta[row.confidence];
                      return (
                        <tr key={row.rowKey} className="border-b last:border-b-0" style={{ borderColor: 'var(--line-soft)' }}>
                          <td className="py-1.5 pr-2.5 font-medium" style={{ color: 'var(--charcoal)' }}>
                            {row.agentName}
                          </td>
                          <td className="py-1.5 pr-2.5 font-mono text-[10px]" style={{ color: row.billingLane === 'gateway_api' ? '#93c5fd' : '#fdba74' }}>
                            {row.providerOrAdapter} ({row.billingLane === 'gateway_api' ? 'Gateway API' : 'CLI Native'})
                          </td>
                          <td className="py-1.5 pr-2.5 font-mono text-[10px]" style={{ color: 'var(--charcoal-2)' }}>
                            {row.reportedModel ?? 'Unknown'}
                          </td>
                          <td className="py-1.5 pr-2.5 font-mono text-[10px]" style={{ color: 'var(--charcoal-2)' }}>
                            {formatTelemetryMetric(row.inputTokens)} / {formatTelemetryMetric(row.outputTokens)} / {row.cachedInputTokens !== null ? formatTelemetryMetric(row.cachedInputTokens) : '—'}
                          </td>
                          <td className="py-1.5 pr-2.5 font-mono text-[10px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                            {formatTelemetryMetric(row.totalTokens)}
                          </td>
                          <td className="py-1.5 pr-2.5 font-mono text-[10px]" style={{ color: badge.color }} title={row.usageSource}>
                            {badge.label}
                          </td>
                          <td className="py-1.5 font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
                            {row.sessionId ? row.sessionId.slice(0, 12) : row.runId ? row.runId.slice(0, 12) : '—'}
                            {row.occurredAt ? ` · ${row.occurredAt.slice(0, 16).replace('T', ' ')}` : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {voicePrefs && onUpdateVoicePrefs && (
            <VoiceSettingsPanel
              prefs={voicePrefs}
              onUpdatePrefs={onUpdateVoicePrefs}
              openAiProviderAvailable={providers.some((p) => p.enabled && p.providerType === 'openai' && p.hasSecret)}
              onPlayPreviewAudio={onPlayVoicePreviewAudio ?? ((_b, _m, fallback) => { if (fallback && window.speechSynthesis) { window.speechSynthesis.speak(new SpeechSynthesisUtterance(fallback)); } })}
              onNotify={onNotify}
            />
          )}
          {!voicePrefs && (
            <VoiceSettingsPanel
              prefs={createDefaultVoicePreferences(desktop)}
              onUpdatePrefs={() => { }}
              openAiProviderAvailable={providers.some((p) => p.enabled && p.providerType === 'openai' && p.hasSecret)}
              onNotify={onNotify}
            />
          )}

          <div className="p-4 rounded-lg border flex flex-wrap items-center justify-between gap-3" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }} data-testid="runtime-providers-redirect-card">
            <div className="space-y-1">
              <h2 className="text-xs font-semibold m-0" style={{ color: 'var(--charcoal)' }}>
                API Providers &amp; Vault Credentials
              </h2>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Consolidated in Capabilities -&gt; Providers ({providers.filter((p) => p.enabled).length} enabled / {providers.length} total; {providersError ? 'provider error reported' : providersLoading ? 'refreshing...' : 'Vault state loaded'}).
              </div>
            </div>
            <button
              type="button"
              data-testid="open-capabilities-providers-btn"
              className="btn btn-primary text-[11px]"
              onClick={() => onSelectRoute('providers')}
            >
              Open Capabilities -&gt; Providers
            </button>
          </div>
        </main>
      )}
    </section>
  );
};
