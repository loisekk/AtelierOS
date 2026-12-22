import { lazy, Profiler, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ITEM_CATALOG } from '../features/furniture/catalog';
import { AtelierEngine } from '../features/canvas/engine/AtelierEngine';
import { useAtelier } from '../features/workspace/hooks/useAtelier';
import { getGatewayConfig, useGateway } from '../features/workspace/hooks/useGateway';
import type { GatewayMessage } from '../features/workspace/hooks/useGateway';
import { appendCappedLogs, GatewayStreamBatcher } from '../features/workspace/gatewayStreamBuffer';
import type { Update } from '@tauri-apps/plugin-updater';
import {
  isEditableKeyboardTarget,
} from '../platform/keyboardUtils';
import {
  clearDesktopRecoveryNotice,
  createManualDatabaseBackup,
  flushDesktopPersistence,
  getDesktopRecoveryNotice,
  getDesktopRuntimeInfo,
  getDesktopSetting,
  isTauriDesktop,
  revealDesktopWindow,
  setDesktopSetting,
  setNativeDesktopFullscreen,
  type DesktopRuntimeInfo,
} from '../platform/desktopBridge';
import {
  checkForDesktopUpdate,
  classifyUpdaterError,
  downloadDesktopUpdate,
  formatUpdaterTimestamp,
  getLastUpdateCheckAt,
  installDownloadedUpdate,
  isStoreManagedChannel,
  releaseUpdateHandle,
  setDismissedUpdateVersion,
  setLastUpdateCheckAt as persistLastUpdateCheckAt,
  type UpdateDownloadProgress,
  type UpdateLogEntry,
  type UpdateMetadata,
  type UpdaterStatus,
} from '../platform/updaterService';
import { useVoice } from '../features/workspace/hooks/useVoice';
import { useAgentSpeech } from '../features/workspace/hooks/useAgentSpeech';
import { routeVoiceCommand } from '../features/workspace/voice/voiceCommands';
import { listen } from '@tauri-apps/api/event';
import { TopBar } from '../features/workspace/components/TopBar';
import { LeftPanel, type HomeNavId } from '../features/workspace/components/LeftPanel';
import { RightPanel, type InspectorTargetContext } from '../features/workspace/components/RightPanel';
import { AgentModal } from '../features/workspace/components/AgentModal';
import { OfficeCommandComposer } from '../features/workspace/components/OfficeCommandComposer';
import { filterShortcuts, SHORTCUT_CATEGORIES, SHORTCUT_CATALOG } from '../features/workspace/shortcutCatalog';
import { type OfficeNlAction } from '../features/workspace/voice/voiceCommands';
import { derivePerformanceMode, PerformanceGovernor, type PerformanceMode } from '../features/simulation/PerformanceGovernor';
import type { WorkstationChoice } from '../features/workspace/components/AgentModal';
import type { LinkedRuntimeAgent } from '../features/workspace/components/RuntimeTerminalWorkspace';
import {
  getInboxUnreadCount,
  listApprovals,
  listLiveSupervisedSessions,
  listRuntimeAgents,
  listSubagentActivations,
  listTasks,
  parseProjectorBindings,
  PROJECTOR_BINDINGS_SETTING_KEY,
  serializeProjectorBindings,
  upsertRuntimeAgent,
  type OrchestratorStatus,
  type ProjectorSourceBinding,
  type RuntimeAgentRecord,
  type SubagentActivationRecord,
  type TaskRecord,
} from '../platform/orchestration';
import {
  buildRuntimeAgentInputFromEmployee,
  resolveLinkedEmployee,
  resolveLinkedRuntimeAgent,
} from '../features/workspace/phase4Contracts';
import { probeCliRuntimes, type RuntimeInstallation, type SupervisedSessionInfo } from '../platform/runtimeSupervisor';
import {
  publishAgentAnchors,
  type ProjectedAgentAnchor,
} from '../features/workspace/agentBadgeModel';
import { AgentBadgeOverlay } from '../features/workspace/components/AgentBadgeOverlay';

const WorkspaceStageHost = lazy(() =>
  import('../features/workspace/components/WorkspaceStageHost').then((mod) => ({
    default: mod.WorkspaceStageHost,
  })),
);
import {
  getSidecarStatus,
  listProvidersWithVault,
  type ProviderWithVaultView,
  type SidecarStatus,
} from '../platform/providerGateway';
import { RotationHud } from '../features/workspace/components/RotationHud';
import { CeoHudOverlay } from '../features/workspace/components/CeoHudOverlay';
import { PixelTransitionOverlay } from '../features/workspace/components/PixelTransitionOverlay';
import type { PixelTransitionTrigger } from '../features/workspace/components/PixelTransitionOverlay';
import { UpdatePromptCard } from '../features/workspace/components/UpdatePromptCard';
import { UpdatingScreen } from '../features/workspace/components/UpdatingScreen';
import { Office2DCanvas } from '../features/office2d';
import type {
  AgentRuntimeState2D,
  CameraCommand2D,
  HelperBotCapability,
  HelperBotSnapshot,
  SceneAction2D,
} from '../features/office2d';
import type { RoomId } from '../features/canvas/architecture/SpatialConfig';
import {
  simulationTime,
  type SimulationTimeState,
} from '../features/simulation/SimulationTimeService';
import {
  loadSavedQualityMode,
  loadSavedTargetFps,
  peekSavedQualityTier,
  QUALITY_TIER_CONFIGS,
  type QualityMode,
  type QualityTier,
  type TargetFpsOption,
} from '../features/simulation/qualitySettings';
import {
  loadSavedBrainPresetId,
  type BrainColorPresetId,
} from '../features/simulation/brainPresets';
import {
  applyAppearancePreferences,
  DEFAULT_APPEARANCE_PREFERENCES,
  loadAppearancePreferences,
  saveAppearancePreferences,
  type AppearancePreferences,
} from '../features/workspace/appearanceSettings';
import { isStaffEmployee, type AgentStatus, type AgentConfig, type PlacedItemMeta, type Task } from '../features/ai-agents/types';

const ROOM_AREA = 1800;
const MAX_CAPACITY = 100;

interface DagStep {
  role: string;
  status: string;
}

function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    engineRef,
    placedItems,
    selectedId,
    hoveredAgent3DId,
    ghostDegrees,
    webglContextLost,
    engineError,
    sceneReady,
    qualityReport,
  } = useAtelier(containerRef);
  const [hoveredAgent2DId, setHoveredAgent2DId] = useState<string | null>(null);
  const [hoveredBadgeId, setHoveredBadgeId] = useState<string | null>(null);
  const publish2dAgentAnchors = useCallback(
    (anchors: ProjectedAgentAnchor[]) => publishAgentAnchors('2d', anchors),
    [],
  );
  const placedItemsRef = useRef(placedItems);
  useEffect(() => { placedItemsRef.current = placedItems; }, [placedItems]);
  const toastTimer = useRef<number | null>(null);
  const dagStepsRef = useRef<DagStep[]>([]);
  const [desktopInfo, setDesktopInfo] = useState<DesktopRuntimeInfo | null>(null);
  const desktopInfoRef = useRef<DesktopRuntimeInfo | null>(null);
  useEffect(() => {
    desktopInfoRef.current = desktopInfo;
  }, [desktopInfo]);
  const [activeProjectRoot, setActiveProjectRoot] = useState<string>(() => getDesktopSetting('atelier.activeProjectRoot.v1') ?? '');
  const handleSelectProjectRoot = useCallback((canonicalPath: string) => {
    const clean = canonicalPath.trim();
    setActiveProjectRoot(clean);
    if (clean) {
      setDesktopSetting('atelier.activeProjectRoot.v1', clean);
    }
  }, []);
  const [gatewayEnabled, setGatewayEnabled] = useState<boolean>(() => getGatewayConfig().enabled);

  const [view, setView] = useState<'office' | 'ceo' | 'command' | 'knowledge' | 'top'>('office');
  const [activeNavRoom, setActiveNavRoom] = useState<string>('overview');
  // Phase 14 — presentation mode: '3d' (engine) | '2d' (architectural renderer).
  // ViewMode NEVER touches app/engine state — it only swaps which renderer
  // displays the SAME live office. Nothing resets on switch, by construction.
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [hasOpened2D, setHasOpened2D] = useState(false);
  const [fullscreen2d, setFullscreen2d] = useState(false);
  const [immersiveHintVisible, setImmersiveHintVisible] = useState(false);
  const immersiveHintTimerRef = useRef<number | null>(null);
  const enteredNativeFsRef = useRef(false);
  const [cameraCmd, setCameraCmd] = useState<CameraCommand2D | null>(null);
  const sendCameraCmd = useCallback((kind: CameraCommand2D['kind'], targetId?: string) => {
    setCameraCmd(prev => ({ kind, targetId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  const toggleFullscreen2d = useCallback(() => {
    setFullscreen2d(prev => {
      const next = !prev;
      if (immersiveHintTimerRef.current !== null) {
        window.clearTimeout(immersiveHintTimerRef.current);
        immersiveHintTimerRef.current = null;
      }
      if (next && viewMode === '3d') {
        setImmersiveHintVisible(true);
        immersiveHintTimerRef.current = window.setTimeout(() => {
          setImmersiveHintVisible(false);
          immersiveHintTimerRef.current = null;
        }, 2800);
      } else {
        setImmersiveHintVisible(false);
      }
      if (isTauriDesktop()) {
        enteredNativeFsRef.current = next;
        void setNativeDesktopFullscreen(next);
      } else if (next) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen()
            .then(() => { enteredNativeFsRef.current = true; })
            .catch(() => { enteredNativeFsRef.current = false; });
        }
      } else {
        enteredNativeFsRef.current = false;
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => { });
        }
      }
      return next;
    });
  }, [viewMode]);
  useEffect(() => {
    return () => {
      if (immersiveHintTimerRef.current !== null) {
        window.clearTimeout(immersiveHintTimerRef.current);
      }
    };
  }, []);
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && enteredNativeFsRef.current) {
        enteredNativeFsRef.current = false;
        setFullscreen2d(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const labelsVisibleRef = useRef(true);
  useEffect(() => {
    labelsVisibleRef.current = labelsVisible;
    engineRef.current?.setRoomLabelsVisible(labelsVisible);
  }, [labelsVisible, engineRef]);
  const [zonesVisible, setZonesVisible] = useState(false);
  const toggleZones = useCallback(() => setZonesVisible(prev => !prev), []);
  const toggleLabels = useCallback(() => {
    setLabelsVisible(prev => !prev);
  }, []);
  const [pixelTransition, setPixelTransition] = useState<PixelTransitionTrigger | null>(null);
  const pendingView3DRef = useRef<'office' | 'ceo' | 'command' | 'knowledge' | 'top'>('office');
  const [brandColor, setBrandColor] = useState('#C75D3F');
  const [brainPreset, setBrainPreset] = useState<BrainColorPresetId>(() => loadSavedBrainPresetId());
  const [appearance, setAppearance] = useState<AppearancePreferences>(() => loadAppearancePreferences());
  useEffect(() => {
    applyAppearancePreferences(appearance);
  }, [appearance]);
  const handleUpdateAppearance = useCallback((next: AppearancePreferences) => {
    setAppearance(saveAppearancePreferences(next));
  }, []);
  const handleResetAppearance = useCallback(() => {
    setAppearance(saveAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES));
  }, []);
  const [qualityMode, setQualityMode] = useState<QualityMode>(() => loadSavedQualityMode());
  const [qualityTier, setQualityTier] = useState<QualityTier>(() => peekSavedQualityTier());
  const [targetFps, setTargetFps] = useState<TargetFpsOption>(() => loadSavedTargetFps());
  const [ready2D, setReady2D] = useState(false);
  const [simTime, setSimTime] = useState<SimulationTimeState>(() => simulationTime.getState());
  useEffect(() => simulationTime.subscribe(setSimTime), []);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [projectorRotationTick, setProjectorRotationTick] = useState(0);
  const [agentDraftSuggestion, setAgentDraftSuggestion] = useState<{ name: string; notice: string } | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [perfGovernor] = useState(() => new PerformanceGovernor());
  const [docHidden, setDocHidden] = useState<boolean>(() => typeof document !== 'undefined' ? document.hidden : false);
  const [winMinimized, setWinMinimized] = useState(false);
  const cliProbeStartedRef = useRef(false);
  const pttActiveRef = useRef(false);
  const [providers, setProviders] = useState<ProviderWithVaultView[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus>({
    state: 'stopped',
    host: '127.0.0.1',
    port: null,
    pid: null,
    diagnostic: null,
    lastHealthCheckAt: null,
  });
  const [hardwareGraphics, setHardwareGraphics] = useState<ReturnType<AtelierEngine['getHardwareGraphicsStatus']> | null>(null);
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isCustomizing, setIsCustomizing] = useState(false);

  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [hiringType, setHiringType] = useState<string | null>(null);
  const [availableWorkstations, setAvailableWorkstations] = useState<WorkstationChoice[]>([]);
  const [offboardTarget, setOffboardTarget] = useState<PlacedItemMeta | null>(null);
  const [terminalAgent, setTerminalAgent] = useState<LinkedRuntimeAgent | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<HomeNavId>('office_home');
  const [inspectorContext, setInspectorContext] = useState<InspectorTargetContext | null>(null);
  const [runtimeAgents, setRuntimeAgents] = useState<RuntimeAgentRecord[]>([]);
  const [orchestratorTasks, setOrchestratorTasks] = useState<TaskRecord[]>([]);
  const [subagentActivations, setSubagentActivations] = useState<SubagentActivationRecord[]>([]);
  const [liveSessionsList, setLiveSessionsList] = useState<SupervisedSessionInfo[]>([]);
  const [runtimeInstallations, setRuntimeInstallations] = useState<RuntimeInstallation[]>([]);
  const [orchestratorStatus] = useState<OrchestratorStatus | null>(null);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [liveSessionsCount, setLiveSessionsCount] = useState(0);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [auditLog, setAuditLog] = useState<Array<{ id: string; text: string; time: string }>>([]);
  const [agentRuntimeMap, setAgentRuntimeMap] = useState<Record<string, AgentRuntimeState2D>>({});
  const [helperBots, setHelperBots] = useState<HelperBotSnapshot[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [selectedChildActivationId, setSelectedChildActivationId] = useState<string | null>(null);
  const [projectorBindings, setProjectorBindings] = useState<Record<string, ProjectorSourceBinding>>(() =>
    parseProjectorBindings(getDesktopSetting(PROJECTOR_BINDINGS_SETTING_KEY, '{}')),
  );
  const [sceneAction2D, setSceneAction2D] = useState<SceneAction2D | null>(null);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [brainResponses, setBrainResponses] = useState<string[]>([]); // AI Brain Response card (img 4) — newest first, capped at 8

  const [approvalData, setApprovalData] = useState<{ taskId: string; command: string; subTaskId: string } | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdaterStatus>('idle');
  const [updateMetadata, setUpdateMetadata] = useState<UpdateMetadata | null>(null);
  const [updateStagedVersion, setUpdateStagedVersion] = useState<string | null>(null);
  const [showUpdatePrompt, setShowUpdatePrompt] = useState(false);
  const [pendingAutoPrompt, setPendingAutoPrompt] = useState(false);
  const [updatingScreenActive, setUpdatingScreenActive] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress>({ downloadedBytes: 0, totalBytes: null, percent: 0 });
  const [updateLogs, setUpdateLogs] = useState<UpdateLogEntry[]>([]);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [lastUpdateCheckAt, setLastUpdateCheckAt] = useState<string | null>(() => getLastUpdateCheckAt());
  const updateHandleRef = useRef<Update | null>(null);
  const updateCheckingRef = useRef(false);
  const updateStatusRef = useRef<UpdaterStatus>('idle');
  const updateStagedVersionRef = useRef<string | null>(null);
  const updatingScreenActiveRef = useRef(false);
  const appVersionRef = useRef(desktopInfo?.appVersion ?? '2.0.1');
  const userBusyRef = useRef(false);
  const updateLogSeqRef = useRef(1);

  useEffect(() => {
    updateStatusRef.current = updateStatus;
  }, [updateStatus]);

  useEffect(() => {
    updateStagedVersionRef.current = updateStagedVersion;
  }, [updateStagedVersion]);

  useEffect(() => {
    updatingScreenActiveRef.current = updatingScreenActive;
  }, [updatingScreenActive]);

  useEffect(() => {
    if (desktopInfo?.appVersion) {
      appVersionRef.current = desktopInfo.appVersion;
    }
  }, [desktopInfo?.appVersion]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  }, []);

  const appendAudit = useCallback((text: string) => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    setAuditLog(prev => [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, time: `${hh}:${mm}:${ss}` },
      ...prev.slice(0, 19),
    ]);
  }, []);

  const streamBatcherRef = useRef<GatewayStreamBatcher | null>(null);
  useEffect(() => {
    const batcher = new GatewayStreamBatcher((batch) => {
      if (Object.keys(batch.logs).length > 0) {
        setLogs((prev) => appendCappedLogs(prev, batch.logs));
      }
      if (batch.brainResponses.length > 0) {
        setBrainResponses((prev) => [...batch.brainResponses, ...prev].slice(0, 8));
      }
      if (batch.dagSteps) {
        engineRef.current?.updateDAG(batch.dagSteps);
      }
      if (batch.toast) {
        showToast(batch.toast);
      }
    });
    streamBatcherRef.current = batcher;
    return () => {
      batcher.dispose();
      streamBatcherRef.current = null;
    };
  }, [engineRef, showToast]);

  const appendUpdateLog = useCallback((message: string, level: 'info' | 'success' | 'error' = 'info') => {
    const id = updateLogSeqRef.current++;
    setUpdateLogs((prev) => [...prev, { id, timestamp: formatUpdaterTimestamp(), message, level }]);
  }, []);

  const runUpdateCheck = useCallback(async (manual: boolean) => {
    if (!isTauriDesktop() || updateCheckingRef.current || updatingScreenActiveRef.current) return;

    const runtimeInfo = desktopInfoRef.current ?? (await getDesktopRuntimeInfo().catch(() => null));
    if (isStoreManagedChannel(runtimeInfo)) {
      setUpdateStatus('idle');
      return;
    }

    const currentStatus = updateStatusRef.current;
    if (currentStatus === 'downloading' || currentStatus === 'installing' || currentStatus === 'restarting') {
      if (manual) setShowUpdatePrompt(true);
      return;
    }
    if (currentStatus === 'ready' && updateHandleRef.current && updateStagedVersionRef.current) {
      if (manual) setShowUpdatePrompt(true);
      return;
    }

    updateCheckingRef.current = true;
    setUpdateStatus('checking');
    try {
      const outcome = await checkForDesktopUpdate({
        ignoreDismissed: manual,
        distributionChannel: runtimeInfo?.distributionChannel,
      });
      setLastUpdateCheckAt(persistLastUpdateCheckAt());

      if (outcome.kind === 'available') {
        const previous = updateHandleRef.current;
        if (previous && previous !== outcome.handle) {
          void releaseUpdateHandle(previous);
        }
        updateHandleRef.current = outcome.handle;
        setUpdateMetadata(outcome.metadata);
        setUpdateStagedVersion(null);
        setUpdateError(null);
        setUpdateStatus('available');
        if (manual || !userBusyRef.current) {
          setPendingAutoPrompt(false);
          setShowUpdatePrompt(true);
        } else {
          setPendingAutoPrompt(true);
        }
      } else if (outcome.kind === 'dismissed') {
        const previous = updateHandleRef.current;
        if (previous && previous !== outcome.handle) {
          void releaseUpdateHandle(previous);
        }
        updateHandleRef.current = outcome.handle;
        setUpdateMetadata(outcome.metadata);
        setUpdateStatus('available');
      } else if (outcome.kind === 'up-to-date') {
        if (updateHandleRef.current) {
          void releaseUpdateHandle(updateHandleRef.current);
          updateHandleRef.current = null;
        }
        setUpdateMetadata(null);
        setUpdateStagedVersion(null);
        setUpdateError(null);
        setPendingAutoPrompt(false);
        setUpdateStatus('up-to-date');
        if (manual) {
          showToast(`AtelierOS v${appVersionRef.current} is up to date.`);
        }
      } else if (outcome.kind === 'error') {
        setUpdateError(outcome.message);
        setUpdateStatus(manual || updateHandleRef.current ? 'error' : 'idle');
        if (manual) showToast(outcome.message);
      } else {
        setUpdateStatus('idle');
      }
    } finally {
      updateCheckingRef.current = false;
    }
  }, [showToast]);

  const makePreUpdateBackupHook = useCallback((version: string) => async () => {
    await flushDesktopPersistence();
    return createManualDatabaseBackup(`pre-update-v${version}`);
  }, []);

  const startDownloadUpdate = useCallback(async (retryFreshCheck = false) => {
    let handle = updateHandleRef.current;
    if (retryFreshCheck || !handle) {
      if (handle) {
        await releaseUpdateHandle(handle);
        updateHandleRef.current = null;
      }
      setUpdateStatus('checking');
      const recheck = await checkForDesktopUpdate({ ignoreDismissed: true });
      setLastUpdateCheckAt(persistLastUpdateCheckAt());
      if (recheck.kind === 'available' || recheck.kind === 'dismissed') {
        handle = recheck.handle;
        updateHandleRef.current = handle;
        setUpdateMetadata(recheck.metadata);
      } else if (recheck.kind === 'error') {
        setUpdateStatus('error');
        setUpdateError(recheck.message);
        appendUpdateLog(recheck.message, 'error');
        setShowUpdatePrompt(true);
        return;
      } else {
        setUpdateStatus('up-to-date');
        setUpdateMetadata(null);
        setShowUpdatePrompt(false);
        showToast(`AtelierOS v${appVersionRef.current} is up to date.`);
        return;
      }
    }

    setDismissedUpdateVersion(null);
    setPendingAutoPrompt(false);
    setUpdateStagedVersion(null);
    setUpdateError(null);
    setUpdateLogs([]);
    setUpdateProgress({ downloadedBytes: 0, totalBytes: null, percent: 0 });
    setShowUpdatePrompt(true);

    try {
      await downloadDesktopUpdate(handle, {
        onStatus: setUpdateStatus,
        onProgress: setUpdateProgress,
        onLog: appendUpdateLog,
        onBeforeInstall: makePreUpdateBackupHook(handle.version),
      });
      setUpdateStagedVersion(handle.version);
      setShowUpdatePrompt(true);
    } catch (err) {
      const classified = classifyUpdaterError(err);
      setUpdateStatus('error');
      setUpdateError(classified.message);
      appendUpdateLog(classified.message, 'error');
      setShowUpdatePrompt(true);
    }
  }, [appendUpdateLog, makePreUpdateBackupHook, showToast]);

  const confirmRestartToUpdate = useCallback(async () => {
    const handle = updateHandleRef.current;
    if (!handle) {
      await startDownloadUpdate(true);
      return;
    }
    setActiveWorkspace('office_home');
    setShowUpdatePrompt(false);
    setUpdateError(null);
    setUpdatingScreenActive(true);
    try {
      await installDownloadedUpdate(handle, {
        onStatus: setUpdateStatus,
        onLog: appendUpdateLog,
        onBeforeInstall: makePreUpdateBackupHook(handle.version),
      });
    } catch (err) {
      const classified = classifyUpdaterError(err);
      setUpdateStatus('error');
      setUpdateError(classified.message);
      appendUpdateLog(classified.message, 'error');
    }
  }, [appendUpdateLog, makePreUpdateBackupHook, startDownloadUpdate]);

  const storeManagedUpdates = isStoreManagedChannel(desktopInfo);

  useEffect(() => {
    if (!isTauriDesktop() || storeManagedUpdates) return;
    const initialTimer = window.setTimeout(() => {
      void runUpdateCheck(false);
    }, 4500);
    const intervalId = window.setInterval(() => {
      void runUpdateCheck(false);
    }, 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [runUpdateCheck, storeManagedUpdates]);

  useEffect(() => {
    const notice = getDesktopRecoveryNotice();
    if (notice) {
      queueMicrotask(() => showToast(notice.detail));
      clearDesktopRecoveryNotice();
    }
    if (isTauriDesktop()) {
      void getDesktopRuntimeInfo().then((info) => {
        if (info) {
          setDesktopInfo(info);
          if (!getDesktopSetting('atelier.activeProjectRoot.v1') && info.defaultWorkspaceRoot) {
            setActiveProjectRoot(info.defaultWorkspaceRoot);
          }
        }
      });
    }
  }, [showToast]);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let cancelled = false;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        void revealDesktopWindow().then(() => {
          if (cancelled) return;
          engineRef.current?.resize();
          window.dispatchEvent(new Event('resize'));
        });
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [engineRef]);

  useEffect(() => {
    if (!sceneReady) return;
    const t = window.setTimeout(() => {
      void import('phaser').catch(() => { });
      void import('../features/office2d/phaser/OfficeScene').catch(() => { });
    }, 900);
    return () => window.clearTimeout(t);
  }, [sceneReady]);

  useEffect(() => {
    const isAppearanceSettings = activeWorkspace === 'settings_appearance';
    if (!isAppearanceSettings && !sceneReady && !qualityReport) return;
    const gfx = engineRef.current?.getHardwareGraphicsStatus() ?? null;
    if (gfx) {
      queueMicrotask(() => {
        setHardwareGraphics(gfx);
        setQualityMode(gfx.qualityMode);
        setQualityTier(gfx.requestedTier);
        setTargetFps(gfx.targetFps);
      });
    }
  }, [activeWorkspace, sceneReady, qualityReport, engineRef]);

  // Centralized PerformanceGovernor (P10.1-01): separates office visual simulation/rendering from real agent execution.
  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    let unlistenWinVis: (() => void) | null = null;
    if (isTauriDesktop()) {
      void listen<boolean>('atelier://window-visibility', (ev) => {
        setWinMinimized(Boolean(ev.payload));
      }).then((fn) => {
        unlistenWinVis = fn;
      }).catch(() => { });
    }
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      unlistenWinVis?.();
    };
  }, []);

  const modalBlockingOffice =
    helpOpen || agentModalOpen || Boolean(offboardTarget) || Boolean(approvalData) || updatingScreenActive;

  const performanceMode: PerformanceMode = derivePerformanceMode({
    activeWorkspace,
    modalOpen: modalBlockingOffice,
    documentHidden: docHidden,
    windowMinimized: winMinimized,
  });

  useEffect(() => {
    perfGovernor.updateInputs({
      activeWorkspace,
      modalOpen: modalBlockingOffice,
      documentHidden: docHidden,
      windowMinimized: winMinimized,
    });

    // Three.js is hidden behind 2D when viewMode === '2d', so treat 3D engine as workspace_foreground.
    const engineMode: PerformanceMode =
      viewMode === '2d'
        ? performanceMode === 'background_hidden'
          ? 'background_hidden'
          : 'workspace_foreground'
        : performanceMode;
    engineRef.current?.setPerformanceMode(engineMode);
  }, [perfGovernor, performanceMode, activeWorkspace, modalBlockingOffice, docHidden, winMinimized, viewMode, engineRef, sceneReady]);

  useEffect(() => {
    const w = window as unknown as {
      __atelierPerfState?: () => Record<string, unknown>;
    };
    w.__atelierPerfState = () => ({
      governorMode: perfGovernor.getMode(),
      governorTransitions: perfGovernor.getTransitions(),
      viewMode,
      activeWorkspace,
      engine3d: engineRef.current?.getPerformanceState() ?? null,
    });
    return () => {
      delete w.__atelierPerfState;
    };
  }, [perfGovernor, viewMode, activeWorkspace, engineRef]);

  const lastQualityToastNonceRef = useRef(0);
  const lastAdvisoryNonceRef = useRef(0);
  useEffect(() => {
    if (!qualityReport) return;
    if (qualityReport.autoAdapted && qualityReport.mode === 'auto' && qualityReport.nonce !== lastQualityToastNonceRef.current) {
      lastQualityToastNonceRef.current = qualityReport.nonce;
      const cfg = QUALITY_TIER_CONFIGS[qualityReport.tier];
      queueMicrotask(() => {
        showToast(`Auto-adapted graphics to ${cfg.label} for smooth frame pacing`);
      });
      return;
    }
    if (qualityReport.manualAdvisory && qualityReport.nonce !== lastAdvisoryNonceRef.current) {
      lastAdvisoryNonceRef.current = qualityReport.nonce;
      const gfx = engineRef.current?.getHardwareGraphicsStatus();
      const gpuLabel = gfx?.isIntegratedGpu ? 'integrated GPU' : 'current GPU';
      queueMicrotask(() => {
        showToast(`High load on ${gpuLabel} (${QUALITY_TIER_CONFIGS[qualityReport.tier].label} kept) — try Auto or Balanced in Settings`);
      });
    }
  }, [qualityReport, showToast, engineRef]);

  const [ceoViewActive, setCeoViewActive] = useState(false);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const unsubView = engine.subscribeCeoViewChange((active) => setCeoViewActive(active));
    const unsubNotice = engine.subscribeCeoNotice((msg) => showToast(msg));
    return () => {
      unsubView();
      unsubNotice();
    };
  }, [engineRef, showToast, placedItems.length]);

  const handleToggleCeoView = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setActiveWorkspace('office_home');
    if (viewMode === '2d') {
      setPixelTransition(null);
      setFullscreen2d(false);
      if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
      setViewMode('3d');
      engine.setRenderingPaused(false);
      engine.setRoomLabelsVisible(labelsVisibleRef.current);
      engine.enterCeoView();
      return;
    }
    engine.toggleCeoView();
  }, [engineRef, viewMode]);

  const handleExitCeoView = useCallback(() => {
    engineRef.current?.exitCeoView();
  }, [engineRef]);

  const handleGatewayMessage = useCallback((msg: GatewayMessage) => {
    const items = placedItemsRef.current;
    const batcher = streamBatcherRef.current;
    if (msg.type === 'agent_status' && msg.agent_id && msg.status) {
      engineRef.current?.updateAgentStatus(msg.agent_id, msg.status as AgentStatus);
      if (msg.status === 'idle') {
        setTasks(prev => prev.map(t => t.id === msg.task_id ? { ...t, status: 'completed' } : t));
        showToast(`Task completed!`);
      }
    } else if (msg.type === 'terminal_log' && msg.agent_id && msg.log) {
      const agentId = msg.agent_id;
      const logMessage = msg.log;
      engineRef.current?.updateAgentLog(agentId, logMessage);
      if (batcher) {
        batcher.pushLog(agentId, logMessage);
      } else {
        setLogs(prev => appendCappedLogs(prev, { [agentId]: [logMessage] }));
      }
    } else if (msg.type === 'approval_required' && msg.command && msg.sub_task_id) {
      setApprovalData({ taskId: msg.task_id, command: msg.command, subTaskId: msg.sub_task_id });
      engineRef.current?.updateAgentStatus(msg.sub_task_id, 'waiting');
      const targetEmployee = items.find(isStaffEmployee);
      if (targetEmployee) {
        engineRef.current?.updateAgentStatus(targetEmployee.id, 'waiting');
        engineRef.current?.updateAgentLog(targetEmployee.id, `REQ APPROVAL: ${msg.command}`);
      }
      showToast(`⚠️ Approval Required for destructive command!`);
    } else if (msg.type === 'cognitive_step') {
      const logMessage = `[${msg.role || 'CEO Brain'}] ${msg.message} (${msg.status})`;
      const brainEntry = `[${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}] [${msg.role || 'CEO Brain'}] ${msg.message}`;

      const newSteps = [...dagStepsRef.current];
      const existing = newSteps.findIndex(s => s.role === (msg.role || 'Decompose'));
      if (existing > -1) {
        newSteps[existing] = { ...newSteps[existing], status: msg.status || 'pending' };
      } else {
        newSteps.push({ role: msg.role || 'Decompose', status: msg.status || 'pending' });
      }
      dagStepsRef.current = newSteps;
      if (batcher) {
        batcher.setDagSteps(newSteps);
      } else {
        engineRef.current?.updateDAG(newSteps);
      }

      const targetEmployee = items.find(i => isStaffEmployee(i) && i.role?.toLowerCase() === msg.role?.toLowerCase());
      if (targetEmployee) {
        engineRef.current?.updateAgentLog(targetEmployee.id, logMessage);
        if (batcher) {
          batcher.pushLog(targetEmployee.id, logMessage);
        } else {
          setLogs(prev => appendCappedLogs(prev, { [targetEmployee.id]: [logMessage] }));
        }
        if (msg.status === 'working') {
          engineRef.current?.updateAgentStatus(targetEmployee.id, 'working');
        } else if (msg.status === 'completed') {
          engineRef.current?.updateAgentStatus(targetEmployee.id, 'celebrate');
          setTimeout(() => {
            engineRef.current?.updateAgentStatus(targetEmployee.id, 'idle');
          }, 2500);
        }
      } else {
        const fallbackEmployee = items.find(isStaffEmployee);
        if (fallbackEmployee) {
          engineRef.current?.updateAgentLog(fallbackEmployee.id, logMessage);
        }
      }
      if (batcher) {
        batcher.pushBrainResponse(brainEntry);
        batcher.setToast(logMessage);
      } else {
        setBrainResponses(prev => [brainEntry, ...prev].slice(0, 8));
        showToast(logMessage);
      }
    } else if (msg.type === 'cognitive_complete') {
      setTasks(prev => prev.map(t => t.id === msg.task_id ? { ...t, status: 'completed' } : t));
      setTimeout(() => {
        dagStepsRef.current = [];
        engineRef.current?.updateDAG([]);
      }, 5000);
      showToast('DAG Execution Complete!');
    }
  }, [engineRef, showToast]);

  // ── Gateway FIRST, so everything below can safely use sendMessage ──
  const { isConnected, connectionError, sendMessage } = useGateway(handleGatewayMessage);

  const refreshProviderRuntime = useCallback(async () => {
    const desktop = isTauriDesktop();
    if (desktop) {
      setProvidersLoading(true);
      setProvidersError(null);
    }
    try {
      const [scStatus, loadedProviders] = await Promise.all([
        getSidecarStatus(),
        desktop ? listProvidersWithVault() : Promise.resolve<ProviderWithVaultView[]>([]),
      ]);
      setSidecarStatus(scStatus);
      setProviders(loadedProviders);
    } catch (err) {
      setProvidersError(err instanceof Error ? err.message : String(err));
    } finally {
      if (desktop) {
        setProvidersLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const needsProviders =
      agentModalOpen ||
      activeWorkspace === 'settings_runtime' ||
      activeWorkspace === 'providers' ||
      activeWorkspace === 'integrations';
    if (!needsProviders) return;
    const timer = window.setTimeout(() => {
      void refreshProviderRuntime();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeWorkspace, agentModalOpen, gatewayEnabled, refreshProviderRuntime]);

  const ensureCliProbeLoaded = useCallback(async () => {
    if (!isTauriDesktop() || cliProbeStartedRef.current) return;
    cliProbeStartedRef.current = true;
    try {
      const installs = await probeCliRuntimes(false);
      setRuntimeInstallations(installs);
    } catch {
      cliProbeStartedRef.current = false;
    }
  }, []);

  const refreshPhase4State = useCallback(async (includeCliProbe = false) => {
    if (!isTauriDesktop()) return;
    try {
      const [agentsRows, tasksRows, pendingRows, liveRows, inboxUnread, vaultProviders, activationRows] = await Promise.all([
        listRuntimeAgents(),
        listTasks(null, null, 80),
        listApprovals('pending', null, 50),
        listLiveSupervisedSessions(),
        getInboxUnreadCount().catch(() => 0),
        listProvidersWithVault().catch(() => null),
        listSubagentActivations({ limit: 80 }).catch(() => []),
      ]);
      setRuntimeAgents(agentsRows);
      setOrchestratorTasks(tasksRows);
      setSubagentActivations(activationRows);
      setLiveSessionsList(liveRows);
      setPendingApprovalsCount(pendingRows.length);
      setLiveSessionsCount(liveRows.filter((s) => s.state === 'running' || s.state === 'starting').length);
      setUnreadInboxCount(inboxUnread);
      if (vaultProviders) {
        setProviders(vaultProviders);
      }
      if (includeCliProbe) {
        const installs = await probeCliRuntimes(false).catch(() => null);
        if (installs) {
          cliProbeStartedRef.current = true;
          setRuntimeInstallations(installs);
        }
      }
    } catch {
      // Leave previous state intact; surface actionable errors in views when opened
    }
  }, []);

  // Defer local SQLite read-only hydration until after first frame, and defer CLI subprocess probing
  // until after sceneReady + idle so zero agy.exe/claude.exe/conhost.exe processes spawn during startup (P10.1-11).
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let cancelled = false;
    const raf = window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (!cancelled) void refreshPhase4State(false);
      }, 250);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [refreshPhase4State]);

  // Passive CLI subprocess probing is strictly on-demand — zero agy.exe/claude.exe/opencode.exe/conhost.exe
  // processes spawn during startup or idle; triggered only when opening Usage, Agents, Terminals,
  // Providers, Integrations, or System & Voice (P10.1-11).
  useEffect(() => {
    if (
      activeWorkspace === 'agents' ||
      activeWorkspace === 'terminals' ||
      activeWorkspace === 'providers' ||
      activeWorkspace === 'integrations' ||
      activeWorkspace === 'settings_runtime'
    ) {
      const timer = window.setTimeout(() => {
        void ensureCliProbeLoaded();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [activeWorkspace, ensureCliProbeLoaded]);

  const hasActivePhase4Work =
    liveSessionsCount > 0 ||
    pendingApprovalsCount > 0 ||
    orchestratorTasks.some((t) => t.status === 'doing' || t.status === 'queued');

  useEffect(() => {
    if (!isTauriDesktop() || !hasActivePhase4Work) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshPhase4State();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasActivePhase4Work, refreshPhase4State]);

  // Phase 15B — agent speech (queue-based synthesis, global mute).
  const { speak } = useAgentSpeech();

  const handleDispatch = useCallback((taskData: Omit<Task, 'id' | 'status' | 'createdAt'>) => {
    const taskId = Math.random().toString(36).slice(2, 11);
    const res = sendMessage({
      type: 'dispatch',
      task_id: taskId,
      assignee_ids: taskData.assigneeIds,
      prompt: taskData.prompt,
    });
    if (!res.sent) {
      const reason = res.error || connectionError || 'Python Gateway is disconnected';
      const failedTask: Task = {
        ...taskData,
        id: taskId,
        status: 'failed',
        createdAt: Date.now(),
      };
      setTasks(prev => [...prev, failedTask]);
      appendAudit(`Task dispatch failed: ${reason}`);
      showToast(`Dispatch failed: ${reason}`);
      return;
    }
    const newTask: Task = {
      ...taskData,
      id: taskId,
      status: 'running',
      createdAt: Date.now(),
    };
    setTasks(prev => [...prev, newTask]);
    showToast('Task dispatched to Python Engine!');
  }, [sendMessage, connectionError, appendAudit, showToast]);

  // Single lightweight ~10s projector card rotation timer — runs ONLY while office is interactive and agents/tasks are active.
  const hasActiveRoomWork =
    runtimeAgents.some((a) => a.state === 'working' || a.state === 'starting' || a.state === 'waiting_approval') ||
    orchestratorTasks.some((t) => t.status === 'doing' || t.status === 'running' || t.status === 'verifying' || t.status === 'review');

  useEffect(() => {
    if (performanceMode !== 'office_interactive' || !hasActiveRoomWork) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setProjectorRotationTick((n) => (n + 1) % 300);
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [performanceMode, hasActiveRoomWork]);

  useEffect(() => {
    engineRef.current?.setLiveDisplayContext({
      isConnected,
      tasks,
      auditLog,
      brainResponses,
      dagNodes: dagStepsRef.current,
      projectorBindings,
      projectorRotationTick,
      runtimeAgents: runtimeAgents.map((a) => ({
        id: a.id,
        displayName: a.displayName,
        role: a.role,
        state: a.state,
        runtimeAdapter: a.runtimeAdapter,
        deskItemId: a.deskItemId,
      })),
      orchestratorTasks: orchestratorTasks.map((t) => {
        let verificationSummary: string | null = null;
        let changedFilesCount: number | undefined;
        if (t.verificationJson && t.verificationJson !== '{}') {
          try {
            const v = JSON.parse(t.verificationJson) as { testStatus?: string; changedFiles?: string[] };
            if (v.testStatus) verificationSummary = `Tests: ${v.testStatus}`;
            if (Array.isArray(v.changedFiles)) changedFilesCount = v.changedFiles.length;
          } catch {
            // ignore malformed JSON
          }
        }
        return {
          id: t.id,
          title: t.title,
          status: t.status,
          ownerAgentId: t.ownerAgentId,
          priority: t.priority,
          resultSummary: t.resultSummary,
          verificationSummary,
          changedFilesCount,
        };
      }),
      liveSessions: liveSessionsList.map((s) => ({
        sessionId: s.sessionId,
        adapterId: s.adapterId,
        state: s.state,
        workspaceRoot: s.workspaceRoot,
        pid: s.pid,
      })),
      subagentActivations: subagentActivations.map((act) => ({
        activationId: act.activationId,
        childAgentId: act.childAgentId,
        parentAgentId: act.parentAgentId,
        roleProfileId: act.roleProfileId,
        status: act.status,
        taskId: act.taskId,
        sessionId: act.sessionId,
      })),
    });
  }, [
    engineRef,
    isConnected,
    tasks,
    auditLog,
    brainResponses,
    placedItems,
    projectorBindings,
    projectorRotationTick,
    runtimeAgents,
    orchestratorTasks,
    liveSessionsList,
    subagentActivations,
  ]);

  const handleUpdateProjectorBinding = useCallback(
    (displayId: string, nextBinding: ProjectorSourceBinding | null) => {
      setProjectorBindings((prev) => {
        const updated = { ...prev };
        if (!nextBinding || nextBinding.sourceKind === 'room_default') {
          delete updated[displayId];
        } else {
          updated[displayId] = nextBinding;
        }
        setDesktopSetting(PROJECTOR_BINDINGS_SETTING_KEY, serializeProjectorBindings(updated));
        return updated;
      });
      showToast(
        nextBinding && nextBinding.sourceKind !== 'room_default'
          ? `Display pinned to ${nextBinding.sourceKind.replace('_', ' ')}`
          : 'Display reset to room default',
      );
    },
    [showToast],
  );

  const activeCeoProvider = providers.find((p) => p.enabled) ?? null;
  const activeCeoProviderLabel = activeCeoProvider
    ? `${activeCeoProvider.displayName}${activeCeoProvider.defaultModel ? ` (${activeCeoProvider.defaultModel})` : ''}`
    : 'CEO Session (Offline / Unconfigured)';

  const handleQuickVoiceCommand = useCallback(
    (text: string): boolean => {
      // Only handle short explicit 3D camera/stage UI commands locally; send questions,
      // status checks, and delegation requests through the Phase 7 CeoOrchestrator session.
      const trimmed = text.trim();
      const isUiCameraOrStageCmd =
        /^(?:show me the )?(?:top view|bird'?s[ -]?eye|overhead|office view|command view|knowledge view)$/i.test(trimmed) ||
        /^(?:switch to|show|go to)\s+(?:the\s+)?(?:brain|ceo view|office view)$/i.test(trimmed) ||
        /^(?:start a?\s*stand-?up|gather (?:the|your) (?:team|crew)|reset (?:the )?(?:office|layout|floor plan))$/i.test(trimmed);
      if (!isUiCameraOrStageCmd) return false;
      const employees = placedItems.filter(isStaffEmployee);
      return routeVoiceCommand(text, {
        employees,
        dispatch: (prompt, assigneeIds) => handleDispatch({ prompt, assigneeIds, priority: 'high' }),
        engine: engineRef.current,
        setView: (v) => {
          setViewMode('3d');
          engineRef.current?.setRenderingPaused(false);
          setView(v);
          engineRef.current?.setView(v);
        },
        speak,
        toast: showToast,
      });
    },
    [placedItems, handleDispatch, showToast, speak, engineRef],
  );

  const {
    isListening,
    voiceState,
    voicePrefs,
    updateVoicePrefs,
    languageHint,
    setLanguageHint,
    lastTranscript,
    pendingTranscript,
    confirmPendingTranscript,
    discardPendingTranscript,
    lastReply,
    lastError: voiceError,
    dismissVoiceError,
    startListening,
    stopListening,
    cancelTurn: cancelVoiceTurn,
    stopPlayback: stopVoicePlayback,
    submitTextFallback: submitVoiceTextFallback,
    retryLastTurn: retryVoiceTurn,
    playAudioBase64,
    getAudioData,
  } = useVoice({
    onQuickCommand: handleQuickVoiceCommand,
    onSpeakFallback: (reply, aid) => speak(reply, aid),
    onNotify: showToast,
    onProjectResolved: (proj) => {
      if (proj.canonicalPath) {
        handleSelectProjectRoot(proj.canonicalPath);
      }
    },
    getCeoProviderConfig: () => {
      const openAiProv = providers.find((p) => p.enabled && p.providerType === 'openai' && p.hasSecret);
      return {
        providerId: activeCeoProvider?.id ?? null,
        model: activeCeoProvider?.defaultModel ?? null,
        sttProviderId: openAiProv?.id ?? null,
        ttsProviderId: openAiProv?.id ?? null,
        workspaceRoot: activeProjectRoot || desktopInfoRef.current?.defaultWorkspaceRoot || '',
        persistTranscript: false,
      };
    },
    onDelegationComplete: () => {
      void refreshPhase4State();
    },
  });
  const isListeningRef = useRef(isListening);
  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  const isUserActivelyBusy =
    isCustomizing ||
    activeWorkspace !== 'office_home' ||
    agentModalOpen ||
    helpOpen ||
    isListening;

  useEffect(() => {
    userBusyRef.current = isUserActivelyBusy;
  }, [isUserActivelyBusy]);

  const shouldShowUpdateCard = Boolean(
    updateMetadata &&
    !updatingScreenActive &&
    (showUpdatePrompt || (pendingAutoPrompt && !isUserActivelyBusy)),
  );

  useEffect(() => {
    const engine = engineRef.current;
    engine?.setVoiceAudioProvider(() => (isListeningRef.current ? getAudioData() : null));
    return () => engine?.setVoiceAudioProvider(null);
  }, [engineRef, getAudioData]);

  useEffect(() => {
    engineRef.current?.setBrainPreset(brainPreset);
  }, [engineRef, brainPreset]);

  const toggleListening = () => {
    if (isListening) stopListening();
    else startListening();
  };

  const handleApprove = () => {
    if (approvalData) {
      const res = sendMessage({ type: 'approve_command', task_id: approvalData.taskId });
      if (!res.sent) {
        showToast(res.error || 'Gateway disconnected — command approval not sent.');
        return;
      }
      showToast('Command Approved. Executing in Sandbox...');
      setApprovalData(null);
    }
  };

  const handleDeny = () => {
    if (approvalData) {
      const res = sendMessage({ type: 'deny_command', task_id: approvalData.taskId });
      if (!res.sent) {
        showToast(res.error || 'Gateway disconnected — denial not transmitted.');
        return;
      }
      showToast('Command Denied by CEO.');
      setApprovalData(null);
    }
  };

  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const employees = placedItems.filter(isStaffEmployee);
  // Phase 14.4 — live Brain state for the 2D rotunda core: active while any
  // task runs or a HITL approval pends. (DAG steps live in a ref, not state —
  // tasks/approvalData are the React-visible truth of "the Brain is busy".)
  const brainActive = tasks.some(t => t.status === 'running') || approvalData !== null;

  const applyModeSwitch = useCallback((toMode: '2d' | '3d') => {
    if (toMode === '2d') {
      setHasOpened2D(true);
      setViewMode('2d');
      engineRef.current?.setRenderingPaused(true); // sim keeps running; GPU skips the hidden canvas
      return;
    }
    setFullscreen2d(false);
    if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
    setViewMode('3d');
    engineRef.current?.setRenderingPaused(false);
    engineRef.current?.setRoomLabelsVisible(labelsVisibleRef.current);
    const v = pendingView3DRef.current;
    setView(v);
    engineRef.current?.setView(v);
  }, [engineRef]);

  const handleView = useCallback((
    v: 'office' | 'ceo' | 'command' | 'knowledge' | 'top' | '2d',
    origin?: { x: number; y: number },
  ) => {
    setActiveWorkspace('office_home');
    if (ceoViewActive) {
      engineRef.current?.exitCeoView();
    }
    const targetMode: '2d' | '3d' = v === '2d' ? '2d' : '3d';
    if (v !== '2d') pendingView3DRef.current = v;

    if (!pixelTransition && targetMode === viewMode) {
      if (v !== '2d') {
        setView(v);
        setActiveNavRoom(v === 'ceo' ? 'brain_chamber' : v === 'command' ? 'command_hub' : v === 'knowledge' ? 'knowledge_hub' : 'overview');
        engineRef.current?.setView(v);
      }
      return;
    }

    setPixelTransition(prev => ({
      id: (prev?.id ?? 0) + 1,
      toMode: targetMode,
      originX: origin?.x ?? Math.round(window.innerWidth * 0.65),
      originY: origin?.y ?? 30,
    }));
  }, [ceoViewActive, engineRef, pixelTransition, viewMode]);

  const handleSelectRoom2D = useCallback((roomId: string | 'overview') => {
    setActiveWorkspace('office_home');
    setActiveNavRoom(roomId);
    if (roomId === 'overview') sendCameraCmd('overview');
    else sendCameraCmd('room', roomId);
  }, [sendCameraCmd]);

  const handleFocusRoom3D = useCallback((roomId: string | 'overview') => {
    setActiveWorkspace('office_home');
    setActiveNavRoom(roomId);
    const engine = engineRef.current;
    if (!engine) return;
    if (roomId === 'overview') {
      setView('office');
      engine.setView('office');
    } else if (roomId === 'brain_chamber') {
      setView('ceo');
      engine.setView('ceo');
    } else {
      engine.focusRoom(roomId as RoomId);
    }
  }, [engineRef]);

  /** 2D selection routes through the ENGINE as the single hub — same path as
   *  3D clicks — so the selection ring, React selectedId, panels and both
   *  renderers stay in sync with one call. */
  const handle2DSelect = useCallback((id: string | null) => {
    if (id !== null) setSelectedBotId(null);
    engineRef.current?.setSelected(id);
  }, [engineRef]);

  const handle2DSelectBot = useCallback((botId: string | null) => {
    setSelectedBotId(botId);
    if (botId !== null) engineRef.current?.setSelected(null);
  }, [engineRef]);

  const handleBrand = (c: string) => {
    setBrandColor(c);
    engineRef.current?.setBrandColor(c);
  };

  const handleSelectType = (type: string | null) => {
    setSelectedType(type);
    engineRef.current?.setSelectedItemType(type);
    if (type && !isCustomizing) {
      setIsCustomizing(true);
      engineRef.current?.setCustomizing(true);
    }
  };

  const handleExitCustomize = useCallback(() => {
    setIsCustomizing(false);
    setSelectedType(null);
    engineRef.current?.setSelectedItemType(null);
    engineRef.current?.setCustomizing(false);
    appendAudit('Exited Customize Mode');
    showToast('Exited Customize Mode');
  }, [appendAudit, engineRef, showToast]);

  const handleHireClick = (type: string) => {
    engineRef.current?.setSelected(null);
    setSelectedBotId(null);
    setAvailableWorkstations(
      (engineRef.current?.getAvailableWorkstations() ?? []).map(w => ({ id: w.id, label: w.label })),
    );
    setHiringType(type);
    setAgentModalOpen(true);
  };

  const handleOpenHireModal = () => {
    handleHireClick('__pick__');
  };

  const handleHire = (type: string, config: AgentConfig, seatId?: string | null) => {
    const engine = engineRef.current;
    if (engine) {
      const placedId = engine.hireEmployee(type, config, { seatId, walkIn: viewMode === '3d' });
      appendAudit(`Hired ${config.name} (${type.replace('_desk', '').toUpperCase()})`);
      showToast(`${config.name} hired and seated in the office.`);
      if (isTauriDesktop() && config.linkRuntimeAgent !== false && placedId) {
        const meta = ITEM_CATALOG[type];
        void upsertRuntimeAgent(
          buildRuntimeAgentInputFromEmployee({
            employee: {
              id: placedId,
              name: config.name,
              role: meta?.role || 'specialist',
              config,
            },
            fallbackWorkspaceRoot: activeProjectRoot.trim() || desktopInfoRef.current?.defaultWorkspaceRoot || '',
          }),
        )
          .then(() => refreshPhase4State())
          .catch((err) => {
            showToast(err instanceof Error ? err.message : 'Employee seated, but runtime agent link failed.');
          });
      }
      return;
    }
    setSelectedType(type);
    showToast(`${config.name} hired. Click anywhere in the office to seat them.`);
  };

  const handleDeactivateEmployee = (id: string) => {
    const emp = placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!emp) return;
    if (engineRef.current?.deactivateEmployee(id)) {
      setSceneAction2D(prev => ({
        kind: 'unassignEmployee',
        agentId: id,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      const nm = emp.config?.name || emp.name;
      appendAudit(`Deactivated ${nm} (On Leave)`);
      showToast(`${nm} marked On Leave`);
    }
  };

  const handleReactivateEmployee = (id: string) => {
    const emp = placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!emp) return;
    if (engineRef.current?.reactivateEmployee(id)) {
      const nm = emp.config?.name || emp.name;
      appendAudit(`Reactivated ${nm} — returned to active duty`);
      showToast(`${nm} returned to active duty`);
    }
  };

  const handleConfirmOffboard = () => {
    const target = offboardTarget;
    if (!target) return;
    const nm = target.config?.name || target.name;
    setTasks(prev => prev.map(t => ({
      ...t,
      assigneeIds: t.assigneeIds.filter(aid => aid !== target.id),
    })));
    setSceneAction2D(prev => ({
      kind: 'unassignEmployee',
      agentId: target.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    engineRef.current?.offboardEmployee(target.id);
    const linked = resolveLinkedRuntimeAgent(target, runtimeAgents);
    if (isTauriDesktop() && linked) {
      void upsertRuntimeAgent({
        ...linked,
        deskItemId: null,
        updatedAt: new Date().toISOString(),
      }).then(() => refreshPhase4State()).catch(() => undefined);
    }
    appendAudit(`Offboarded ${nm} (${target.role ?? 'Employee'}) — released seat & unassigned tasks`);
    setOffboardTarget(null);
    showToast(`${nm} offboarded cleanly.`);
  };

  const handleConfigure = (id: string) => {
    engineRef.current?.setSelected(id);
    setHiringType(null);
    setAgentModalOpen(true);
  };

  const handleUpdateAgent = (id: string, config: AgentConfig) => {
    engineRef.current?.updateAgentConfig(id, config);
    const targetItem = placedItems.find((i) => i.id === id);
    const existing = resolveLinkedRuntimeAgent({ id }, runtimeAgents);
    if (isTauriDesktop() && (existing || config.linkRuntimeAgent)) {
      void upsertRuntimeAgent(
        buildRuntimeAgentInputFromEmployee({
          employee: {
            id,
            name: config.name,
            role: targetItem?.role || existing?.role || 'specialist',
            config,
          },
          existing,
          fallbackWorkspaceRoot: activeProjectRoot.trim() || desktopInfoRef.current?.defaultWorkspaceRoot || '',
        }),
      )
        .then(() => {
          void refreshPhase4State();
          showToast(`${config.name} synced with runtime agent.`);
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : `${config.name} updated visually; runtime sync failed.`);
        });
      return;
    }
    showToast(`${config.name} updated.`);
  };

  const handleStartMeeting = useCallback(() => {
    const ids = employees.map(e => e.id);
    if (ids.length === 0) {
      showToast("Hire employees before starting a meeting!");
      return;
    }
    engineRef.current?.startMeeting(ids);
    appendAudit("Team gathering in the Meeting Room...");
    showToast("Team gathering in the Meeting Room...");
  }, [employees, engineRef, appendAudit, showToast]);

  const handleUndo = () => engineRef.current?.undo();

  const handleClear = () => {
    engineRef.current?.clearAll();
    setSelectedType(null);
    showToast('Canvas cleared');
  };

  const handleStatusChange = (id: string, status: AgentStatus) => engineRef.current?.updateAgentStatus(id, status);

  const handleRunOfficeNlIntent = useCallback(
    (intent: OfficeNlAction): boolean => {
      switch (intent.kind) {
        case 'open_route':
          setActiveWorkspace(intent.route);
          void refreshPhase4State(intent.route === 'agents' || intent.route === 'terminals');
          showToast(`Opened ${intent.route}`);
          return true;
        case 'switch_mode':
          handleView(intent.mode === '2d' ? '2d' : 'office');
          showToast(`Switched to ${intent.mode.toUpperCase()} Office`);
          return true;
        case 'toggle_room_labels':
          setLabelsVisible((prev) => (intent.visible === undefined ? !prev : intent.visible));
          showToast('Updated room labels (agent labels stay visible)');
          return true;
        case 'show_active_agents':
          setActiveWorkspace('processes');
          void refreshPhase4State(false);
          showToast('Showing active agents and supervised processes');
          return true;
        case 'standup':
          handleStartMeeting();
          return true;
        case 'open_create_agent_draft':
          // Never auto-create or widen permissions from natural language: open canonical modal for explicit confirmation.
          setAvailableWorkstations(
            (engineRef.current?.getAvailableWorkstations() ?? []).map((w) => ({ id: w.id, label: w.label })),
          );
          setAgentDraftSuggestion({
            name: intent.suggestedName,
            notice:
              'Draft created from natural-language request. Review role, runtime CLI/model, and explicit permission profile before confirming.',
          });
          setHiringType(intent.suggestedRoleType);
          setAgentModalOpen(true);
          showToast(`Prepared ${intent.suggestedName} draft for your review`);
          return true;
        case 'open_project_query':
          setActiveWorkspace('projects');
          showToast(`Open Projects to confirm "${intent.query}"`);
          return true;
        default:
          return false;
      }
    },
    [engineRef, handleStartMeeting, handleView, refreshPhase4State, showToast],
  );

  // Hold-to-talk (Ctrl + Alt + Space) safe on Windows — never captures bare Alt.
  useEffect(() => {
    const startPtt = () => {
      if (pttActiveRef.current) return;
      pttActiveRef.current = true;
      if (!isListeningRef.current) startListening();
    };
    const stopPtt = () => {
      if (!pttActiveRef.current) return;
      pttActiveRef.current = false;
      if (isListeningRef.current) stopListening();
    };
    const onPttDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        startPtt();
      }
    };
    const onPttUp = (e: KeyboardEvent) => {
      if (!pttActiveRef.current) return;
      if (e.code === 'Space' || e.key === 'Control' || e.key === 'Alt') {
        stopPtt();
      }
    };
    window.addEventListener('keydown', onPttDown);
    window.addEventListener('keyup', onPttUp);
    window.addEventListener('blur', stopPtt);
    return () => {
      window.removeEventListener('keydown', onPttDown);
      window.removeEventListener('keyup', onPttUp);
      window.removeEventListener('blur', stopPtt);
    };
  }, [startListening, stopListening]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ceoViewActive) return;
      const inInput = isEditableKeyboardTarget(e);
      const inXterm = e.target instanceof HTMLElement && Boolean(e.target.closest('[data-testid="xterm-conpty-container"]'));
      const anyModalOpen = helpOpen || activeWorkspace !== 'office_home' || agentModalOpen || Boolean(offboardTarget);
      if (e.key === 'Escape') {
        if (inXterm) return;
        if (fullscreen2d) {
          setFullscreen2d(false);
          setImmersiveHintVisible(false);
          if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
          if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
          return;
        }
        setHelpOpen(false);
        setAgentModalOpen(false); setSelectedType(null);
        setAgentDraftSuggestion(null);
        engineRef.current?.setSelectedItemType(null);
        if (isCustomizing) handleExitCustomize();
        return;
      }
      if (!inXterm && ((e.ctrlKey || e.metaKey) && e.key === '/')) {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
        return;
      }
      if (!inXterm && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (!inXterm && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (activeWorkspace !== 'office_home') setActiveWorkspace('office_home');
        window.requestAnimationFrame(() => composerInputRef.current?.focus());
        return;
      }
      if (!inXterm && e.altKey && !e.ctrlKey && !e.metaKey) {
        const navMap: Record<string, HomeNavId> = {
          '1': 'office_home',
          '2': 'tasks',
          '3': 'inbox',
          '4': 'terminals',
          '5': 'processes',
          '6': 'agents',
          '7': 'projects',
          '8': 'memory',
          i: 'inspectors',
        };
        const target = navMap[e.key.toLowerCase()];
        if (target) {
          e.preventDefault();
          setActiveWorkspace(target);
          void refreshPhase4State(target === 'agents' || target === 'terminals');
          return;
        }
      }
      if (!inInput && !anyModalOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key.toLowerCase() === 'l') {
          e.preventDefault();
          toggleLabels();
          return;
        }
        if (e.key.toLowerCase() === 'v') {
          e.preventDefault();
          handleView(viewMode === '2d' ? 'office' : '2d');
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          if (viewMode === '2d') sendCameraCmd('zoomIn');
          else engineRef.current?.zoomBy(0.8);
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          if (viewMode === '2d') sendCameraCmd('zoomOut');
          else engineRef.current?.zoomBy(1.25);
          return;
        }
        if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          toggleFullscreen2d();
          return;
        }
        if ((e.key === '0') || (e.key.toLowerCase() === 'r' && (viewMode === '2d' || !isCustomizing))) {
          e.preventDefault();
          if (viewMode === '2d') sendCameraCmd('overview');
          else {
            setView('office');
            engineRef.current?.setView('office');
          }
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput && !anyModalOpen) {
        engineRef.current?.deleteSelected(); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput && !anyModalOpen) {
        e.preventDefault();
        engineRef.current?.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ceoViewActive, helpOpen, activeWorkspace, agentModalOpen, offboardTarget, engineRef, isCustomizing, handleExitCustomize, handleView, fullscreen2d, viewMode, toggleFullscreen2d, toggleLabels, sendCameraCmd, refreshPhase4State]);

  const handleOpenInspector = useCallback((ctx?: InspectorTargetContext) => {
    setInspectorContext(ctx ?? null);
    setActiveWorkspace('inspectors');
    void refreshPhase4State();
  }, [refreshPhase4State]);

  const handleOpenTerminal = useCallback((ag?: LinkedRuntimeAgent | null) => {
    if (ag) setTerminalAgent(ag);
    setActiveWorkspace('terminals');
  }, []);

  const handleLinkEmployeeRuntimeAgent = useCallback(
    async (employee: PlacedItemMeta) => {
      const existing = resolveLinkedRuntimeAgent(employee, runtimeAgents);
      if (existing) {
        handleOpenInspector({ agentId: existing.id });
        return;
      }
      if (!isTauriDesktop()) {
        showToast('Persistent runtime agent linking requires the native Windows desktop app.');
        return;
      }
      try {
        await upsertRuntimeAgent(
          buildRuntimeAgentInputFromEmployee({
            employee,
            fallbackWorkspaceRoot: activeProjectRoot.trim() || desktopInfoRef.current?.defaultWorkspaceRoot || '',
          }),
        );
        await refreshPhase4State();
        showToast(`Linked ${employee.config?.name || employee.name} to a persistent runtime agent.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to create linked runtime agent.');
      }
    },
    [runtimeAgents, handleOpenInspector, refreshPhase4State, showToast, activeProjectRoot],
  );

  const handleFocusEmployeeInOffice = useCallback(
    (agentIdOrDeskId: string) => {
      const matchedAgent = runtimeAgents.find((a) => a.id === agentIdOrDeskId) ?? null;
      const emp = matchedAgent
        ? resolveLinkedEmployee(matchedAgent, placedItems)
        : placedItems.find((i) => i.id === agentIdOrDeskId) ?? null;
      if (!emp) {
        showToast('This agent is not linked to a seat in the office floor.');
        return;
      }
      setActiveWorkspace('office_home');
      engineRef.current?.setSelected(emp.id);
      if (viewMode === '2d') {
        sendCameraCmd('entity', emp.id);
      } else {
        engineRef.current?.focusEntity(emp.id);
      }
    },
    [runtimeAgents, placedItems, viewMode, engineRef, sendCameraCmd, showToast],
  );

  const handleSelectHomeNav = useCallback((navId: HomeNavId) => {
    if (navId === 'office_home') {
      setActiveWorkspace('office_home');
      return;
    }
    const selectedEmp = placedItems.find((i) => i.id === selectedId && isStaffEmployee(i));
    const linkedAgent = selectedEmp ? resolveLinkedRuntimeAgent(selectedEmp, runtimeAgents) : null;
    if (linkedAgent) {
      setTerminalAgent({
        id: linkedAgent.id,
        name: linkedAgent.displayName,
        harness: linkedAgent.runtimeAdapter,
        model: linkedAgent.modelPreference ?? undefined,
      });
    } else if (!selectedEmp) {
      setTerminalAgent(null);
    }

    if (navId === 'inspectors') {
      handleOpenInspector({
        agentId: linkedAgent?.id ?? (selectedEmp ? null : runtimeAgents[0]?.id ?? null),
        deskItemId: !linkedAgent && selectedEmp ? selectedEmp.id : null,
      });
      return;
    }
    setActiveWorkspace(navId);
    void refreshPhase4State();
  }, [placedItems, selectedId, runtimeAgents, handleOpenInspector, refreshPhase4State]);

  const selectedItem = placedItems.find(i => i.id === selectedId);
  const breakdown = placedItems.reduce<Record<string, { count: number; unit: number }>>((acc, i) => {
    const entry = acc[i.name] ?? { count: 0, unit: i.price };
    entry.count += 1; acc[i.name] = entry; return acc;
  }, {});

  const GATEWAY_FORENSICS_FN = (
    _id: string,
    _phase: 'mount' | 'update' | 'nested-update',
    actualDuration: number,
  ) => {
    const w = window as unknown as {
      __atelierReactForensics?: boolean;
      __atelierReactCommits?: { count: number; totalActualMs: number; maxActualMs: number };
    };
    if (!w.__atelierReactForensics) return;
    const stats = w.__atelierReactCommits ?? { count: 0, totalActualMs: 0, maxActualMs: 0 };
    stats.count++;
    stats.totalActualMs += actualDuration;
    if (actualDuration > stats.maxActualMs) stats.maxActualMs = actualDuration;
    w.__atelierReactCommits = stats;
  };

  return (
    <Profiler id="AtelierApp" onRender={GATEWAY_FORENSICS_FN}>
      <div
        role={activeWorkspace === 'office_home' ? 'main' : undefined}
        aria-label={activeWorkspace === 'office_home' ? 'Office workspace' : undefined}
        className={`workspace-full ${viewMode === '2d' ? 'theme-pixel-2d' : ''} ${viewMode === '2d' && fullscreen2d ? 'fullscreen-2d-locked' : ''} ${viewMode === '3d' && fullscreen2d ? 'immersive-3d-active' : ''}`}
      >
        {/* 3D stage: NEVER unmounted — display:none only (unmount = engine
          dispose = state reset). Engine + simulation keep running in 2D mode. */}
        <div ref={containerRef} className={`blueprint-grid stage-full ${viewMode === '2d' ? 'stage-hidden' : ''}`} />
        {!sceneReady && !webglContextLost && !engineError && viewMode === '3d' && (
          <div
            role="status"
            data-testid="scene-loading-overlay"
            className="absolute inset-0 z-[40] flex items-center justify-center p-6 pointer-events-none"
          >
            <div
              className="px-5 py-3.5 rounded-xl border flex items-center gap-3 pointer-events-auto"
              style={{ background: 'rgba(28, 23, 21, 0.92)', borderColor: 'var(--glass-border)', backdropFilter: 'blur(10px)' }}
            >
              <i className="fa-solid fa-circle-notch fa-spin text-[14px]" style={{ color: 'var(--accent)' }} />
              <div>
                <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  Preparing 3D Office Workspace…
                </div>
                <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  {placedItems.length} objects · {placedItems.filter(i => Boolean(i.role)).length} staff ready
                </div>
              </div>
            </div>
          </div>
        )}
        {(webglContextLost || engineError) && viewMode === '3d' && (
          <div
            role="status"
            className="absolute inset-0 z-[95] flex items-center justify-center p-6 pointer-events-auto"
            style={{ background: 'rgba(18, 14, 13, 0.86)', backdropFilter: 'blur(8px)' }}
          >
            <div className="max-w-md w-full p-5 rounded-xl border" style={{ background: '#1C1715', borderColor: 'var(--glass-border)' }}>
              <div className="text-[13px] font-bold mb-1" style={{ color: 'var(--charcoal)' }}>
                {webglContextLost ? '3D Graphics Context Paused' : '3D Scene Initialization Issue'}
              </div>
              <p className="text-[11.5px] mb-4" style={{ color: 'var(--charcoal-3)' }}>
                {webglContextLost
                  ? 'Windows GPU driver reset the WebGL context. You can continue working in 2D or reload the 3D stage.'
                  : engineError}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-accent" onClick={() => handleView('2d')}>
                  Switch to 2D View
                </button>
                <button type="button" className="btn" onClick={() => window.location.reload()}>
                  Reload App
                </button>
              </div>
            </div>
          </div>
        )}
        {(viewMode === '2d' || hasOpened2D) && (
          <Office2DCanvas
            active={viewMode === '2d' && activeWorkspace === 'office_home'}
            performanceMode={performanceMode}
            engineRef={engineRef}
            items={placedItems}
            selectedId={selectedId}
            labelsVisible={labelsVisible}
            zonesVisible={zonesVisible}
            brainActive={brainActive}
            brainPreset={brainPreset}
            fireActive={false}
            isConnected={isConnected}
            fullscreenLocked={fullscreen2d}
            cameraCommand={cameraCmd}
            sceneAction={sceneAction2D}
            onSelect={handle2DSelect}
            onSelectBot={handle2DSelectBot}
            onHoverAgent={setHoveredAgent2DId}
            onAgentAnchorsUpdate={publish2dAgentAnchors}
            onAgentRuntimeUpdate={(snap) => {
              const next: Record<string, AgentRuntimeState2D> = {};
              for (const row of snap) next[row.id] = row;
              setAgentRuntimeMap(next);
            }}
            onHelperBotsUpdate={setHelperBots}
            onNavigationNotice={showToast}
            onSceneReady={setReady2D}
          />
        )}
        <AgentBadgeOverlay
          viewMode={viewMode}
          items={placedItems}
          runtimeAgents={runtimeAgents}
          tasks={orchestratorTasks}
          activations={subagentActivations}
          pinnedId={selectedId}
          hoveredId={hoveredBadgeId ?? (viewMode === '2d' ? hoveredAgent2DId : hoveredAgent3DId)}
          labelsVisible={activeWorkspace === 'office_home' && !ceoViewActive && !(viewMode === '3d' && fullscreen2d)}
          onHoverAgent={setHoveredBadgeId}
          onPinAgent={(id) => handle2DSelect(id)}
          onSelectChildWorker={(badge) => {
            if (badge.activationId) {
              setSelectedChildActivationId(badge.activationId);
            } else {
              handleOpenInspector({
                agentId: badge.agentId,
                taskId: badge.taskId ?? undefined,
                sessionId: badge.sessionId ?? undefined,
              });
            }
          }}
        />
        <TopBar
          view={view} viewMode={viewMode} setView={handleView}
          openHelp={() => setHelpOpen(true)}
          openSettings={() => handleSelectHomeNav('settings_runtime')}
          onEnsureCliProbe={() => void ensureCliProbeLoaded()}
          simTime={simTime}
          onToggleTimePause={() => simulationTime.togglePaused()}
          onSetTimeMinutes={(m) => engineRef.current?.setSimulationTimeMinutes(m) ?? simulationTime.setTimeMinutes(m)}
          onSetDayPhase={(p) => engineRef.current?.setDayPhase(p) ?? simulationTime.setPhasePreset(p)}
          ceoViewActive={ceoViewActive}
          onToggleCeoView={handleToggleCeoView}
          isListening={isListening} toggleListening={toggleListening}
          voiceState={voiceState}
          voiceTranscript={lastTranscript}
          voiceReply={lastReply}
          voiceError={voiceError}
          voiceLanguageHint={languageHint}
          onVoiceLanguageChange={setLanguageHint}
          onVoiceCancel={cancelVoiceTurn}
          onVoiceStopPlayback={stopVoicePlayback}
          onVoiceRetry={() => void retryVoiceTurn()}
          onVoiceSubmitText={(t) => void submitVoiceTextFallback(t)}
          voicePrefs={voicePrefs}
          onUpdateVoicePrefs={updateVoicePrefs}
          pendingTranscript={pendingTranscript}
          onConfirmPendingTranscript={(edited) => void confirmPendingTranscript(edited)}
          onDiscardPendingTranscript={discardPendingTranscript}
          onDismissVoiceError={dismissVoiceError}
          openAiProviderAvailable={providers.some((p) => p.enabled && p.providerType === 'openai' && p.hasSecret)}
          onPlayPreviewAudio={(b64, mime, fallback) =>
            b64 && mime ? playAudioBase64(b64, mime, fallback) : speak(fallback ?? 'Voice check complete.')
          }
          onNotify={showToast}
          ceoProviderLabel={activeCeoProviderLabel}
          liveSessionsCount={liveSessionsCount}
          liveSessions={liveSessionsList}
          onSelectSession={(s) => {
            handleOpenTerminal({
              id: s.agentId || 'agent-workspace-console',
              name: s.adapter,
              harness: s.adapter,
              sessionId: s.sessionId,
            });
          }}
          onOpenTerminals={() => handleOpenTerminal(null)}
          runtimeInstallations={runtimeInstallations}
          labelsVisible={labelsVisible} toggleLabels={toggleLabels}
          onStartMeeting={handleStartMeeting}
          fullscreen2d={fullscreen2d} toggleFullscreen2d={toggleFullscreen2d}
        />

        {ceoViewActive && viewMode === '3d' && (
          <CeoHudOverlay
            engineRef={engineRef}
            onExit={handleExitCeoView}
            onLockPointer={() => engineRef.current?.lockCeoPointer()}
            onInteract={() => engineRef.current?.interactCeo()}
          />
        )}

        <div className="floating-left" style={{ display: ceoViewActive ? 'none' : undefined }}>
          <LeftPanel
            mode={isCustomizing ? 'settings' : 'main'}
            viewMode={viewMode}
            selectedType={selectedType}
            onSelectType={handleSelectType}
            onUndo={handleUndo}
            onClear={handleClear}
            onExitCustomize={handleExitCustomize}
            placedCount={employees.length}
            employeesCount={employees.length}
            onHireClick={handleHireClick}
            onOpenHireModal={handleOpenHireModal}
            onEnterCustomize={() => {
              setActiveWorkspace('office_home');
              setIsCustomizing(true);
              engineRef.current?.setCustomizing(true);
              appendAudit('Entered Customization Mode');
              showToast('Entered Customization Mode');
            }}
            setView={(v) => handleView(v)}
            onSelectRoom2D={handleSelectRoom2D}
            onFocusRoom3D={handleFocusRoom3D}
            activeNavRoom={activeNavRoom}
            gatewayEnabled={gatewayEnabled}
            gatewayConnected={isConnected}
            sidecarState={sidecarStatus.state}
            activeHomeNav={activeWorkspace === 'office_home' ? null : activeWorkspace}
            onSelectHomeNav={handleSelectHomeNav}
            pendingApprovalsCount={pendingApprovalsCount}
            liveSessionsCount={liveSessionsCount}
            unreadInboxCount={unreadInboxCount}
            activeProcessesCount={liveSessionsCount}
            navHoverRevealEnabled={appearance.navHoverReveal}
            zonesVisible={zonesVisible}
            onToggleZones={toggleZones}
            onOpenOrchestration={() => {
              const selectedEmp = placedItems.find((i) => i.id === selectedId && isStaffEmployee(i));
              const linkedAgent = selectedEmp ? resolveLinkedRuntimeAgent(selectedEmp, runtimeAgents) : null;
              if (linkedAgent) {
                setTerminalAgent({
                  id: linkedAgent.id,
                  name: linkedAgent.displayName,
                  harness: linkedAgent.runtimeAdapter,
                  model: linkedAgent.modelPreference ?? undefined,
                });
              } else {
                setTerminalAgent(null);
              }
              handleSelectHomeNav('agents');
            }}
          />
        </div>

        {viewMode === '3d' && fullscreen2d && immersiveHintVisible && (
          <div role="status" className="immersive-focus-hint" data-testid="immersive-3d-hint">
            Press F or Esc to exit
          </div>
        )}

        <div className="stage-hud-layer" style={{ display: ceoViewActive || activeWorkspace !== 'office_home' ? 'none' : undefined }}>
          {viewMode === '2d' && fullscreen2d && (
            <div className="fullscreen-2d-pill glass-chip">
              <button className="btn" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Overview (R / 0)" onClick={() => sendCameraCmd('overview')}>
                <i className="fa-solid fa-house text-[11px]"></i>
                <span>Overview</span>
              </button>
              <button className="btn btn-icon" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Zoom Out" onClick={() => sendCameraCmd('zoomOut')}>
                <i className="fa-solid fa-magnifying-glass-minus text-[11px]"></i>
              </button>
              <button className="btn btn-icon" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Zoom In" onClick={() => sendCameraCmd('zoomIn')}>
                <i className="fa-solid fa-magnifying-glass-plus text-[11px]"></i>
              </button>
              <button
                className="btn btn-icon btn-mode-2d-active"
                onClick={toggleFullscreen2d}
                aria-label="Exit Full Screen"
                title="Exit Full Screen (F / Esc)"
              >
                <i className="fa-solid fa-compress text-[11px]"></i>
              </button>
            </div>
          )}

          <div
            className="flex flex-col items-center gap-2 pointer-events-none"
            style={{
              position: 'fixed',
              bottom: 14,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 28,
            }}
          >
            <OfficeCommandComposer
              runtimeAgents={runtimeAgents}
              liveSessions={liveSessionsList}
              pendingApprovalsCount={pendingApprovalsCount}
              activeProjectRoot={activeProjectRoot}
              onSelectProjectRoot={handleSelectProjectRoot}
              selectedEmployeeAgentId={
                selectedItem && isStaffEmployee(selectedItem)
                  ? resolveLinkedRuntimeAgent(selectedItem, runtimeAgents)?.id ?? null
                  : null
              }
              voiceState={voiceState}
              isListening={isListening}
              voicePrefs={voicePrefs}
              voiceError={voiceError}
              lastTranscript={lastTranscript}
              onToggleListening={toggleListening}
              onRunOfficeIntent={handleRunOfficeNlIntent}
              onOpenAgents={() => handleSelectHomeNav('agents')}
              onOpenProcesses={() => handleSelectHomeNav('processes')}
              onOpenApprovals={() => handleSelectHomeNav('approvals')}
              onRefreshWorkspace={() => refreshPhase4State(false)}
              onNotify={showToast}
              inputRef={composerInputRef}
            />
          </div>

          {selectedItem && (
            <div className="hud hud-bl">
              <div className="flex items-center gap-2 mb-1">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--accent)' }}></span>
                <span className="text-[11px] font-bold" style={{ color: 'var(--charcoal)' }}>{selectedItem.config?.name || selectedItem.name}</span>
              </div>
              {logs[selectedItem.id] && (
                <div className="mt-1 p-2 rounded-md text-[9px] font-mono max-h-24 overflow-y-auto scroll-thin" style={{ background: '#000', color: 'var(--success)', border: '1px solid var(--line)' }}>
                  {logs[selectedItem.id].slice(-60).map((l, i) => <div key={i}>{l}</div>)}
                </div>
              )}
            </div>
          )}

          <RotationHud
            customizing={isCustomizing}
            selectedType={selectedType}
            selectedItem={selectedItem}
            ghostDegrees={ghostDegrees}
            engineRef={engineRef}
            onUndo={handleUndo}
          />
        </div>

        <div className="floating-right" style={{ display: ceoViewActive || activeWorkspace !== 'office_home' ? 'none' : undefined }}>
          <RightPanel
            mode={isCustomizing ? 'settings' : 'main'}
            viewMode={viewMode}
            placedItems={placedItems}
            selectedId={selectedId}
            hoveredId={hoveredBadgeId ?? (viewMode === '2d' ? hoveredAgent2DId : hoveredAgent3DId)}
            onClearPin={() => handle2DSelect(null)}
            subagentActivations={subagentActivations}
            liveSessions={liveSessionsList}
            maxCapacity={MAX_CAPACITY}
            roomArea={ROOM_AREA}
            openCost={() => handleSelectHomeNav('settings_appearance')}
            onStatusChange={handleStatusChange}
            onConfigure={handleConfigure}
            onOpenTerminal={(id) => {
              const linked = resolveLinkedRuntimeAgent({ id }, runtimeAgents);
              if (!linked) {
                showToast('Employee is not linked to a persistent runtime agent yet. Link them first.');
                return;
              }
              handleOpenTerminal({
                id: linked.id,
                name: linked.displayName,
                harness: linked.runtimeAdapter,
                model: linked.modelPreference ?? undefined,
              });
            }}
            onWalkTo={(id, dest) => {
              const targetItem = placedItems.find(i => i.id === id);
              if (targetItem?.status === 'on_leave') {
                showToast('Employee is On Leave — reactivate before issuing movement.');
                return;
              }
              if (dest === 'desk') engineRef.current?.returnAgentToDesk(id);
              else engineRef.current?.walkAgentTo(id, dest);
              if (viewMode === '2d') {
                setSceneAction2D(prev => ({
                  kind: 'movePreset',
                  agentId: id,
                  destination: dest,
                  nonce: (prev?.nonce ?? 0) + 1,
                }));
              }
            }}
            onDeactivate={handleDeactivateEmployee}
            onReactivate={handleReactivateEmployee}
            onOffboardRequest={setOffboardTarget}
            auditLog={auditLog}
            agentRuntimeMap={agentRuntimeMap}
            helperBots={helperBots}
            selectedBotId={selectedBotId}
            onSelectBot={(botId) => {
              handle2DSelectBot(botId);
              setSceneAction2D(prev => ({
                kind: 'selectBot',
                botId,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            onBotCapability={(botId: string, capability: HelperBotCapability) => {
              setSceneAction2D(prev => ({
                kind: 'botCapability',
                botId,
                capability,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            onReturnBotDock={(botId: string) => {
              setSceneAction2D(prev => ({
                kind: 'returnBotDock',
                botId,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            onSummonHelperBot={(empId: string, capability: HelperBotCapability) => {
              setSceneAction2D(prev => ({
                kind: 'summonBot',
                agentId: empId,
                capability,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            onOpenBlockingDoor={(doorId) => {
              setSceneAction2D(prev => ({
                kind: 'openDoor',
                doorId,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            brainResponses={brainResponses}
            tasks={tasks}
            isConnected={isConnected}
            runtimeAgents={runtimeAgents}
            orchestratorTasks={orchestratorTasks}
            runtimeInstallations={runtimeInstallations}
            orchestratorStatus={orchestratorStatus}
            providers={providers}
            sidecarState={sidecarStatus.state}
            availableWorkspaces={Array.from(new Set(runtimeAgents.map((a) => a.workspaceRoot).filter(Boolean)))}
            activeProjectRoot={activeProjectRoot}
            onSelectProjectRoot={handleSelectProjectRoot}
            onRefreshOrchestration={refreshPhase4State}
            onOpenInspector={handleOpenInspector}
            onLinkEmployeeRuntimeAgent={(emp) => void handleLinkEmployeeRuntimeAgent(emp)}
            onOpenAgentsNav={() => handleSelectHomeNav('agents')}
            onOpenTasksNav={() => handleSelectHomeNav('tasks')}
            onOpenProcessesNav={() => handleSelectHomeNav('processes')}
            onOpenRuntimeTerminalForAgent={(ag) => handleOpenTerminal(ag)}
            selectedChildActivation={
              selectedChildActivationId
                ? subagentActivations.find((a) => a.activationId === selectedChildActivationId) ?? null
                : null
            }
            onSelectChildActivation={(act) => setSelectedChildActivationId(act?.activationId ?? null)}
            projectorBindings={projectorBindings}
            onUpdateProjectorBinding={handleUpdateProjectorBinding}
            onNotify={showToast}
          />
        </div>

        <PixelTransitionOverlay
          trigger={pixelTransition}
          readySignal={pixelTransition?.toMode === '2d' ? ready2D : true}
          onMidpoint={applyModeSwitch}
          onComplete={() => setPixelTransition(null)}
        />

        {/* key remounts the modal per employee/hire session — enables lazy state init in AgentModal */}
        <AgentModal
          key={selectedItem && isStaffEmployee(selectedItem) ? `${selectedItem.id}-${resolveLinkedRuntimeAgent(selectedItem, runtimeAgents)?.id ?? 'unlinked'}` : `hire-${hiringType ?? 'none'}-${agentModalOpen ? '1' : '0'}-${agentDraftSuggestion?.name ?? ''}`}
          isOpen={agentModalOpen} onClose={() => { setAgentModalOpen(false); setAgentDraftSuggestion(null); }} onHire={handleHire}
          onUpdate={handleUpdateAgent} selectedEmployee={selectedItem && isStaffEmployee(selectedItem) ? selectedItem : null}
          linkedRuntimeAgent={selectedItem && isStaffEmployee(selectedItem) ? resolveLinkedRuntimeAgent(selectedItem, runtimeAgents) : null}
          hiringType={hiringType}
          suggestedName={agentDraftSuggestion?.name ?? null}
          draftNotice={agentDraftSuggestion?.notice ?? null}
          availableWorkstations={availableWorkstations}
          configuredProviders={providers}
          onOpenProviderSettings={() => handleSelectHomeNav('settings_runtime')}
        />

        {/* Offboard Employee Confirmation Dialog */}
        <div
          data-testid="offboard-confirm-modal"
          className={`export-modal ${offboardTarget ? 'open' : ''}`}
          onClick={(e) => { if (e.target === e.currentTarget) setOffboardTarget(null); }}
        >
          {offboardTarget && (
            <div className="export-sheet" style={{ width: 440, background: 'var(--surface, #1f1916)', color: 'var(--charcoal)', borderColor: 'var(--danger)' }}>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: 'rgba(220,38,38,0.18)', color: '#f87171' }}>
                  <i className="fa-solid fa-user-minus"></i>
                </div>
                <div>
                  <h3 className="panel-section-title" style={{ margin: 0 }}>Confirm Offboard Employee</h3>
                  <div className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {offboardTarget.config?.name || offboardTarget.name} · {offboardTarget.role}
                  </div>
                </div>
              </div>
              <p className="text-[12px] leading-relaxed mb-4" style={{ color: 'var(--charcoal-2)' }}>
                Removing this employee will release their workstation seat, unassign active tasks and helper bots, and remove them from both the 2D and 3D office while preserving a lifecycle audit log entry.
              </p>
              <div className="flex gap-2">
                <button type="button" className="btn flex-1 justify-center" onClick={() => setOffboardTarget(null)}>Cancel</button>
                <button
                  type="button"
                  data-testid="confirm-offboard-btn"
                  className="btn flex-1 justify-center"
                  style={{ background: '#dc2626', borderColor: '#ef4444', color: '#fff' }}
                  onClick={handleConfirmOffboard}
                >
                  Confirm Offboard
                </button>
              </div>
            </div>
          )}
        </div>
        <div className={`export-modal ${approvalData ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) handleDeny(); }}>
          <div className="export-sheet" style={{ width: 500, borderColor: 'var(--warn)' }}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: 'var(--warn)' }}>
                <i className="fa-solid fa-shield-halved text-white"></i>
              </div>
              <div>
                <h3 className="panel-section-title" style={{ margin: 0 }}>Security Approval Required</h3>
                <div className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>Agent requesting destructive execution</div>
              </div>
            </div>
            <div className="p-3 rounded-md border mb-4" style={{ borderColor: 'var(--line)', background: '#000' }}>
              <div className="text-[9px] uppercase mb-1" style={{ color: 'var(--warn)' }}>Proposed Command</div>
              <div className="font-mono text-[12px]" style={{ color: 'var(--success)' }}>{approvalData?.command}</div>
            </div>
            <div className="flex gap-2">
              <button className="btn flex-1 justify-center" onClick={handleDeny}><i className="fa-solid fa-ban text-[11px]"></i> Deny</button>
              <button className="btn btn-accent flex-1 justify-center" onClick={handleApprove}><i className="fa-solid fa-check text-[11px]"></i> Approve & Execute</button>
            </div>
          </div>
        </div>

        <div
          data-testid="shortcuts-modal"
          className={`export-modal ${helpOpen ? 'open' : ''}`}
          onClick={(e) => { if (e.target === e.currentTarget) setHelpOpen(false); }}
        >
          <div className="export-sheet scroll-thin" style={{ width: 'min(620px, 92vw)', maxHeight: '82vh', overflowY: 'auto' }}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="panel-section-title" style={{ margin: 0 }}>Keyboard Shortcuts</h3>
                <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                  Only active, implemented commands are listed below.
                </div>
              </div>
              <button type="button" className="btn btn-icon" aria-label="Close shortcuts" onClick={() => setHelpOpen(false)}>
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <input
              type="text"
              data-testid="shortcuts-search-input"
              value={shortcutQuery}
              onChange={(e) => setShortcutQuery(e.target.value)}
              placeholder="Search shortcuts (e.g. voice, terminal, labels, 2D)…"
              className="w-full mb-3 px-2.5 py-1.5 rounded-md border text-[12px] bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            />
            <div className="space-y-3.5">
              {SHORTCUT_CATEGORIES.map((cat) => {
                const items = filterShortcuts(SHORTCUT_CATALOG, shortcutQuery).filter((s) => s.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} className="space-y-1.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: '#fdba74' }}>
                      {cat}
                    </div>
                    {items.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-4 py-1 border-b" style={{ borderColor: 'var(--line-soft)' }}>
                        <span className="text-[12px]" style={{ color: 'var(--charcoal-2)' }}>{s.label}</span>
                        <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-md shrink-0" style={{ background: 'var(--bg-2)', color: 'var(--charcoal)' }}>
                          {s.keys}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {shouldShowUpdateCard && updateMetadata && (
          <UpdatePromptCard
            status={updateStatus}
            update={updateMetadata}
            progress={updateProgress}
            logs={updateLogs}
            errorMessage={updateError}
            onUpdateNow={() => void startDownloadUpdate(false)}
            onRestartNow={() => void confirmRestartToUpdate()}
            onRetry={() => void startDownloadUpdate(true)}
            onRemindLater={() => {
              setPendingAutoPrompt(false);
              if (updateStatus === 'downloading') {
                setShowUpdatePrompt(false);
                showToast('Downloading update in the background...');
              } else if (updateStatus === 'ready') {
                setShowUpdatePrompt(false);
              } else {
                setDismissedUpdateVersion(updateMetadata.version);
                setShowUpdatePrompt(false);
              }
            }}
          />
        )}

        {updatingScreenActive && updateMetadata && (
          <UpdatingScreen
            status={updateStatus}
            update={updateMetadata}
            progress={updateProgress}
            logs={updateLogs}
            errorMessage={updateError}
            onRetry={() => {
              if (updateStagedVersion === updateMetadata.version) {
                void confirmRestartToUpdate();
              } else {
                setUpdatingScreenActive(false);
                void startDownloadUpdate(true);
              }
            }}
            onCancelToWorkspace={() => {
              setUpdatingScreenActive(false);
              if (updateStagedVersion === updateMetadata.version) {
                setUpdateStatus('ready');
                setShowUpdatePrompt(true);
              } else {
                setUpdateStatus(updateHandleRef.current ? 'available' : 'idle');
              }
            }}
          />
        )}

        {activeWorkspace !== 'office_home' && (
          <Suspense fallback={null}>
            <WorkspaceStageHost
              activeRoute={activeWorkspace}
              onSelectRoute={(route) => handleSelectHomeNav(route)}
              onBackHome={() => {
                setActiveWorkspace('office_home');
                void refreshPhase4State();
              }}
              terminalAgent={terminalAgent}
              inspectorContext={inspectorContext}
              selectedId={selectedId}
              placedItems={placedItems}
              runtimeAgents={runtimeAgents}
              activeProjectRoot={activeProjectRoot}
              onSelectProjectRoot={handleSelectProjectRoot}
              onFocusEmployeeInOffice={handleFocusEmployeeInOffice}
              onSyncEmployeeConfigFromAgent={(deskItemId, cfg) => {
                const targetItem = placedItems.find((i) => i.id === deskItemId);
                engineRef.current?.updateAgentConfig(deskItemId, {
                  name: cfg.displayName,
                  harness: cfg.runtimeAdapter,
                  model: cfg.modelPreference || targetItem?.config?.model || '__unconfigured__',
                  provider: targetItem?.config?.provider || cfg.runtimeAdapter,
                  providerId: cfg.providerId ?? targetItem?.config?.providerId,
                  shift: targetItem?.config?.shift,
                });
              }}
              orchestratorTasks={orchestratorTasks}
              orchestratorStatus={orchestratorStatus}
              providers={providers}
              providersLoading={providersLoading}
              providersError={providersError}
              sidecarStatus={sidecarStatus}
              onSetSidecarStatus={setSidecarStatus}
              onRefreshProviders={refreshProviderRuntime}
              onRefreshWorkspace={refreshPhase4State}
              onOpenInspector={handleOpenInspector}
              onOpenTerminal={handleOpenTerminal}
              onPinToProjector={({ agentId, sessionId, label }) => {
                const targetDisp =
                  placedItems.find(
                    (it) =>
                      it.id === selectedId &&
                      (it.type === 'wall_screen' || it.type === 'projector_screen'),
                  ) ??
                  placedItems.find(
                    (it) => it.type === 'projector_screen' || it.type === 'wall_screen',
                  );
                if (!targetDisp) {
                  showToast('No room projector or wall display placed in this office.');
                  return;
                }
                handleUpdateProjectorBinding(targetDisp.id, {
                  displayId: targetDisp.id,
                  label,
                  sourceKind: 'agent_terminal',
                  agentId,
                  sessionId,
                  allowInput: false,
                  updatedAt: new Date().toISOString(),
                });
                handle2DSelect(targetDisp.id);
                setActiveWorkspace('office_home');
              }}
              onNotify={showToast}
              engineRef={engineRef}
              desktopInfo={desktopInfo}
              storeManagedUpdates={storeManagedUpdates}
              updateStatus={updateStatus}
              updateMetadata={updateMetadata}
              updateProgress={updateProgress}
              updateError={updateError}
              lastUpdateCheckAt={lastUpdateCheckAt}
              onRunUpdateCheck={runUpdateCheck}
              onConfirmRestartToUpdate={confirmRestartToUpdate}
              gatewayEnabled={gatewayEnabled}
              onSetGatewayEnabled={setGatewayEnabled}
              isConnected={isConnected}
              connectionError={connectionError}
              brainPreset={brainPreset}
              onSetBrainPreset={setBrainPreset}
              simTime={simTime}
              qualityMode={qualityMode}
              onSetQualityMode={setQualityMode}
              qualityTier={qualityTier}
              onSetQualityTier={setQualityTier}
              targetFps={targetFps}
              onSetTargetFps={setTargetFps}
              hardwareGraphics={hardwareGraphics}
              onSetHardwareGraphics={setHardwareGraphics}
              breakdown={breakdown}
              totalCost={total}
              brandColor={brandColor}
              onSetBrandColor={handleBrand}
              voicePrefs={voicePrefs}
              onUpdateVoicePrefs={updateVoicePrefs}
              onPlayVoicePreviewAudio={(b64, mime, fallback) =>
                b64 && mime ? playAudioBase64(b64, mime, fallback) : speak(fallback ?? 'Voice check complete.')
              }
              onEnterCustomize={() => {
                setIsCustomizing(true);
                engineRef.current?.setCustomizing(true);
                setActiveWorkspace('office_home');
                appendAudit('Entered Customization Mode');
                showToast('Entered Customization Mode');
              }}
              onResetOffice={() => {
                engineRef.current?.resetOffice('default');
                setActiveWorkspace('office_home');
                showToast('Office reset to official Starter Workspace v1');
              }}
              onAppendAudit={appendAudit}
              appearance={appearance}
              onUpdateAppearance={handleUpdateAppearance}
              onResetAppearance={handleResetAppearance}
            />
          </Suspense>
        )}

        <div className={`toast ${toast ? 'show' : ''}`} data-testid="workspace-toast" role="status" aria-live="polite"><i className="fa-solid fa-circle-check"></i>{toast}</div>
      </div>
    </Profiler>
  );
}

export default App;