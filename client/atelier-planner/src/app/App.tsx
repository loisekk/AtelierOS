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
import { TopBar } from '../features/workspace/components/TopBar';
import { LeftPanel, type HomeNavId } from '../features/workspace/components/LeftPanel';
import { RightPanel, type InspectorTargetContext } from '../features/workspace/components/RightPanel';
import { AgentModal } from '../features/workspace/components/AgentModal';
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
  type OrchestratorStatus,
  type ProjectorSourceBinding,
  type RuntimeAgentRecord,
  type SubagentActivationRecord,
  type TaskRecord,
} from '../platform/orchestration';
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
import { BOUNDS } from '../features/canvas/architecture/SpatialConfig';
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
const BRAND_SWATCHES = ['#C75D3F', '#1F3A5F', '#6B8E4E', '#D49B3B', '#2A2826'];

const HELP_SHORTCUTS = [
  { keys: 'F', desc: 'Toggle 2D Full Screen Locked Frame' },
  { keys: 'R / 0', desc: 'Reset 2D Camera to Full Overview' },
  { keys: 'Scroll / Drag / WASD', desc: 'Zoom to pointer & pan inside locked bounds (2D)' },
  { keys: 'Click item + floor', desc: 'Place furniture/employee' },
  { keys: 'Drag item', desc: 'Move furniture/employee' },
  { keys: 'Q/E · R/Shift+R · Scroll', desc: 'Rotate ghost or selected item (Customize Mode)' },
  { keys: 'Delete / Backspace', desc: 'Remove selected item' },
  { keys: 'Ctrl+Z', desc: 'Undo last action' },
  { keys: 'Esc', desc: 'Cancel / close panels / exit Full Screen' },
];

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
  const [gatewayEnabled, setGatewayEnabled] = useState<boolean>(() => getGatewayConfig().enabled);

  const [view, setView] = useState<'office' | 'ceo' | 'command' | 'knowledge' | 'top'>('office');
  const [activeNavRoom, setActiveNavRoom] = useState<string>('overview');
  // Phase 14 — presentation mode: '3d' (engine) | '2d' (architectural renderer).
  // ViewMode NEVER touches app/engine state — it only swaps which renderer
  // displays the SAME live office. Nothing resets on switch, by construction.
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [hasOpened2D, setHasOpened2D] = useState(false);
  const [fullscreen2d, setFullscreen2d] = useState(false);
  const enteredNativeFsRef = useRef(false);
  const [cameraCmd, setCameraCmd] = useState<CameraCommand2D | null>(null);
  const sendCameraCmd = useCallback((kind: CameraCommand2D['kind'], targetId?: string) => {
    setCameraCmd(prev => ({ kind, targetId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  const toggleFullscreen2d = useCallback(() => {
    setFullscreen2d(prev => {
      const next = !prev;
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
  const [fireActive, setFireActive] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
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
  const appVersionRef = useRef(desktopInfo?.appVersion ?? '1.2.2');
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
        if (info) setDesktopInfo(info);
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

  useEffect(() => {
    const shouldPause3d = viewMode === '2d' || activeWorkspace !== 'office_home';
    engineRef.current?.setRenderingPaused(shouldPause3d);
  }, [viewMode, activeWorkspace, engineRef]);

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

  const refreshPhase4State = useCallback(async () => {
    if (!isTauriDesktop()) return;
    try {
      const [agentsRows, tasksRows, pendingRows, liveRows, installs, inboxUnread, vaultProviders, activationRows] = await Promise.all([
        listRuntimeAgents(),
        listTasks(null, null, 80),
        listApprovals('pending', null, 50),
        listLiveSupervisedSessions(),
        probeCliRuntimes(false),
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
      setRuntimeInstallations(installs);
      if (vaultProviders) {
        setProviders(vaultProviders);
      }
    } catch {
      // Leave previous state intact; surface actionable errors in views when opened
    }
  }, []);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    const timer = window.setTimeout(() => {
      void refreshPhase4State();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshPhase4State]);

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

  useEffect(() => {
    engineRef.current?.setLiveDisplayContext({
      isConnected,
      tasks,
      auditLog,
      brainResponses,
      dagNodes: dagStepsRef.current,
      projectorBindings,
      runtimeAgents: runtimeAgents.map((a) => ({
        id: a.id,
        displayName: a.displayName,
        role: a.role,
        state: a.state,
        runtimeAdapter: a.runtimeAdapter,
      })),
      orchestratorTasks: orchestratorTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        ownerAgentId: t.ownerAgentId,
        priority: t.priority,
      })),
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
    languageHint,
    setLanguageHint,
    lastTranscript,
    lastReply,
    lastError: voiceError,
    startListening,
    stopListening,
    cancelTurn: cancelVoiceTurn,
    stopPlayback: stopVoicePlayback,
    submitTextFallback: submitVoiceTextFallback,
    retryLastTurn: retryVoiceTurn,
    getAudioData,
  } = useVoice({
    onQuickCommand: handleQuickVoiceCommand,
    onSpeakFallback: (reply, aid) => speak(reply, aid),
    onNotify: showToast,
    getCeoProviderConfig: () => ({
      providerId: activeCeoProvider?.id ?? null,
      model: activeCeoProvider?.defaultModel ?? null,
      sttProviderId: activeCeoProvider?.providerType === 'openai' ? activeCeoProvider.id : null,
      ttsProviderId: activeCeoProvider?.providerType === 'openai' ? activeCeoProvider.id : null,
      workspaceRoot: desktopInfoRef.current?.defaultWorkspaceRoot ?? '.',
      persistTranscript: false,
    }),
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
    exportOpen ||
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

  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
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

  const handleView = (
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
  };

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

  const handleToggleFire = () => {
    setFireActive(prev => {
      const next = !prev;
      engineRef.current?.toggleFireEgress(next);
      return next;
    });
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
      engine.hireEmployee(type, config, { seatId, walkIn: viewMode === '3d' });
      appendAudit(`Hired ${config.name} (${type.replace('_desk', '').toUpperCase()})`);
      showToast(`${config.name} hired and seated in the office.`);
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
    showToast(`${config.name} updated.`);
  };

  const handleStartMeeting = () => {
    const ids = employees.map(e => e.id);
    if (ids.length === 0) {
      showToast("Hire employees before starting a meeting!");
      return;
    }
    engineRef.current?.startMeeting(ids);
    appendAudit("Team gathering in the Meeting Room...");
    showToast("Team gathering in the Meeting Room...");
  };

  const handleUndo = () => engineRef.current?.undo();

  const handleClear = () => {
    engineRef.current?.clearAll();
    setSelectedType(null);
    showToast('Canvas cleared');
  };

  const handleStatusChange = (id: string, status: AgentStatus) => engineRef.current?.updateAgentStatus(id, status);

  const handleExport = async () => {
    if (placedItems.length === 0) { setExportOpen(false); showToast('Add some items before exporting'); return; }
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
      doc.text('Atelier HQ — Floor Plan', 14, 18);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100);
      doc.text(`Generated ${new Date().toLocaleString()}`, 14, 25); doc.setTextColor(0);
      doc.setDrawColor(0); doc.setLineWidth(0.4); doc.line(14, 29, 196, 29);

      const spanX = BOUNDS.maxX - BOUNDS.minX;
      const spanZ = BOUNDS.maxZ - BOUNDS.minZ;
      const scale = 150 / spanX;
      const ox = 14, oy = 42;
      doc.setLineWidth(0.8); doc.rect(ox, oy, spanX * scale, spanZ * scale);
      doc.setDrawColor(199, 93, 63); doc.setLineWidth(0.4);
      placedItems.forEach(item => {
        const cx = ox + (item.position.x - BOUNDS.minX) * scale;
        const cy = oy + (item.position.z - BOUNDS.minZ) * scale;
        const dim = ITEM_CATALOG[item.type]?.dim ?? [0.6, 0.6];
        const w = dim[0] * scale, h = dim[1] * scale;
        if (item.type === 'chair' || item.type === 'stool') doc.circle(cx, cy, 2.2);
        else doc.rect(cx - w / 2, cy - h / 2, w, h);
      });

      let y = 170;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Inventory', 14, y);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 7;
      placedItems.forEach(item => {
        if (y > 278) return;
        doc.text(`${item.name}  (${item.position.x.toFixed(1)}, ${item.position.z.toFixed(1)})`, 14, y);
        doc.text(`$${item.price}`, 185, y, { align: 'right' }); y += 5;
      });
      y += 7; doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
      doc.text(`Seats: ${seats}    Estimated total: $${total.toLocaleString()}`, 14, y);
      doc.save('atelier-hq-floorplan.pdf'); setExportOpen(false); showToast('PDF exported');
    } catch (err) {
      console.error('PDF export failed', err);
      showToast('Failed to load PDF exporter');
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ceoViewActive) return;
      const inInput = isEditableKeyboardTarget(e);
      const inXterm = e.target instanceof HTMLElement && Boolean(e.target.closest('[data-testid="xterm-conpty-container"]'));
      const anyModalOpen = helpOpen || activeWorkspace !== 'office_home' || agentModalOpen || exportOpen || Boolean(offboardTarget);
      if (e.key === 'Escape') {
        if (inXterm) return;
        if (fullscreen2d) {
          setFullscreen2d(false);
          if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
          if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
          return;
        }
        setExportOpen(false); setHelpOpen(false);
        setAgentModalOpen(false); setSelectedType(null);
        engineRef.current?.setSelectedItemType(null);
        if (isCustomizing) handleExitCustomize();
        return;
      }
      if (!inInput && !anyModalOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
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
        if (viewMode === '2d' && e.key.toLowerCase() === 'f') {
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
  }, [ceoViewActive, helpOpen, activeWorkspace, agentModalOpen, exportOpen, offboardTarget, engineRef, isCustomizing, handleExitCustomize, fullscreen2d, viewMode, toggleFullscreen2d, sendCameraCmd]);

  const handleOpenInspector = useCallback((ctx?: InspectorTargetContext) => {
    setInspectorContext(ctx ?? null);
    setActiveWorkspace('inspectors');
    void refreshPhase4State();
  }, [refreshPhase4State]);

  const handleOpenTerminal = useCallback((ag?: LinkedRuntimeAgent | null) => {
    if (ag) setTerminalAgent(ag);
    setActiveWorkspace('terminals');
  }, []);

  const handleSelectHomeNav = useCallback((navId: HomeNavId) => {
    if (navId === 'office_home') {
      setActiveWorkspace('office_home');
      return;
    }
    const selectedEmp = placedItems.find((i) => i.id === selectedId && isStaffEmployee(i));
    const linked = selectedEmp
      ? {
          id: selectedEmp.id,
          name: selectedEmp.config?.name || selectedEmp.name,
          harness: selectedEmp.config?.harness,
          model: selectedEmp.config?.model,
        }
      : null;
    if (linked) setTerminalAgent(linked);

    if (navId === 'inspectors') {
      handleOpenInspector({
        agentId: selectedEmp?.id ?? runtimeAgents[0]?.id ?? null,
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
      <div className={`workspace-full ${viewMode === '2d' ? 'theme-pixel-2d' : ''} ${viewMode === '2d' && fullscreen2d ? 'fullscreen-2d-locked' : ''}`}>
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
            engineRef={engineRef}
            items={placedItems}
            selectedId={selectedId}
            labelsVisible={labelsVisible}
            zonesVisible={zonesVisible}
            brainActive={brainActive}
            brainPreset={brainPreset}
            fireActive={fireActive}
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
          labelsVisible={labelsVisible && activeWorkspace === 'office_home' && !ceoViewActive}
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
          view={view} viewMode={viewMode} setView={handleView} brandColor={brandColor} setBrandColor={handleBrand}
          toggleFire={handleToggleFire} fireActive={fireActive}
          openExport={() => setExportOpen(true)} openHelp={() => setHelpOpen(true)}
          openSettings={() => handleSelectHomeNav('settings_runtime')}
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
          ceoProviderLabel={activeCeoProviderLabel}
          liveSessionsCount={liveSessionsCount}
          labelsVisible={labelsVisible} toggleLabels={toggleLabels}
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
            onOpenOrchestration={() => {
              const selectedEmp = placedItems.find((i) => i.id === selectedId && isStaffEmployee(i));
              if (selectedEmp) {
                setTerminalAgent({
                  id: selectedEmp.id,
                  name: selectedEmp.config?.name || selectedEmp.name,
                  harness: selectedEmp.config?.harness,
                  model: selectedEmp.config?.model,
                });
              }
              handleSelectHomeNav('agents');
            }}
          />
        </div>

        <div className="stage-hud-layer" style={{ display: ceoViewActive || activeWorkspace !== 'office_home' ? 'none' : undefined }}>
          {fullscreen2d && (
            <div className="fullscreen-2d-pill glass-chip">
              {viewMode === '2d' && (
                <>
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
                </>
              )}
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

          <div className="hud hud-bc">
            <div className="flex items-center gap-3 text-[10.5px]">
              {viewMode === '2d' ? (
                <>
                  <button className="btn btn-icon" title="Overview Frame (R / 0)" onClick={() => sendCameraCmd('overview')}><i className="fa-solid fa-house text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Zoom In" onClick={() => sendCameraCmd('zoomIn')}><i className="fa-solid fa-magnifying-glass-plus text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Zoom Out" onClick={() => sendCameraCmd('zoomOut')}><i className="fa-solid fa-magnifying-glass-minus text-[10px]"></i></button>
                  <button className="btn btn-icon" title={selectedId ? 'Focus Selected Agent / Station' : 'Center Campus Frame'} onClick={() => selectedId ? sendCameraCmd('entity', selectedId) : sendCameraCmd('overview')}><i className="fa-solid fa-crosshairs text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Lock Full Screen Frame (F)" onClick={toggleFullscreen2d}><i className="fa-solid fa-expand text-[10px]"></i></button>
                </>
              ) : (
                <>
                  <button className="btn btn-icon" title="Overview Frame" onClick={() => handleFocusRoom3D('overview')}><i className="fa-solid fa-house text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Zoom In" onClick={() => engineRef.current?.zoomBy(0.8)}><i className="fa-solid fa-magnifying-glass-plus text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Zoom Out" onClick={() => engineRef.current?.zoomBy(1.25)}><i className="fa-solid fa-magnifying-glass-minus text-[10px]"></i></button>
                  <button className="btn btn-icon" title={selectedId ? 'Focus Selected Agent / Item' : 'Center Campus Frame'} onClick={() => selectedId ? engineRef.current?.focusEntity(selectedId) : handleFocusRoom3D('overview')}><i className="fa-solid fa-crosshairs text-[10px]"></i></button>
                  <button className="btn btn-icon" title="Top Dollhouse View" onClick={() => handleView('top')}><i className="fa-solid fa-paper-plane text-[10px]"></i></button>
                </>
              )}
              <button className={`btn ${zonesVisible ? 'btn-accent' : 'btn-icon'}`} title="Toggle Zones" onClick={toggleZones}>
                <i className="fa-solid fa-layer-group text-[10px]"></i>
              </button>
              <button className={`btn ${labelsVisible ? 'btn-accent' : 'btn-icon'}`} title="Toggle Labels" onClick={toggleLabels}>
                <i className="fa-solid fa-tags text-[10px]"></i>
              </button>

              <div className="w-px h-4" style={{ background: 'var(--line)' }}></div>

              <button className="btn btn-accent" title="Gather Team for Meeting" onClick={handleStartMeeting}>
                <i className="fa-solid fa-users text-[10px]"></i> Start Standup
              </button>

              <div className="w-px h-4" style={{ background: 'var(--line)' }}></div>
              <span className="font-mono" style={{ color: 'var(--charcoal)' }}>{seats} Seats</span>
              <span className="w-px h-3" style={{ background: 'var(--line)' }}></span>
              <span className="flex items-center gap-1.5 font-mono">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: isConnected ? 'var(--success)' : 'var(--danger)' }}></span>
                <span style={{ color: isConnected ? 'var(--success)' : 'var(--danger)' }}>{isConnected ? 'Cognitive Engine Online' : 'Engine Offline'}</span>
              </span>
            </div>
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
              const target = placedItems.find((i) => i.id === id);
              handleOpenTerminal({
                id,
                name: target?.config?.name || target?.name || id,
                harness: target?.config?.harness,
                model: target?.config?.model,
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
            onRefreshOrchestration={refreshPhase4State}
            onOpenInspector={handleOpenInspector}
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
          key={selectedItem && isStaffEmployee(selectedItem) ? selectedItem.id : `hire-${hiringType ?? 'none'}-${agentModalOpen ? '1' : '0'}`}
          isOpen={agentModalOpen} onClose={() => setAgentModalOpen(false)} onHire={handleHire}
          onUpdate={handleUpdateAgent} selectedEmployee={selectedItem && isStaffEmployee(selectedItem) ? selectedItem : null} hiringType={hiringType}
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

        <div className={`export-modal ${exportOpen ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) setExportOpen(false); }}>
          <div className="export-sheet">
            <div className="flex items-center justify-between mb-4">
              <h3 className="panel-section-title" style={{ margin: 0 }}>Export Floor Plan</h3>
              <button className="btn btn-icon" onClick={() => setExportOpen(false)}><i className="fa-solid fa-xmark"></i></button>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg border mb-4" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
              <div>
                <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>{placedItems.length} items</div>
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>${total.toLocaleString()} · {seats} seats</div>
              </div>
              <button className="btn btn-primary" onClick={() => void handleExport()}><i className="fa-solid fa-file-arrow-down text-[11px]"></i>Generate PDF</button>
            </div>
            <div className="flex items-center gap-3">
              {BRAND_SWATCHES.map(c => (
                <button key={c} type="button" className={`w-7 h-7 rounded-full border-2 ${brandColor.toLowerCase() === c.toLowerCase() ? 'border-[var(--charcoal)]' : 'border-transparent'}`} style={{ background: c }} onClick={() => handleBrand(c)} title={c} />
              ))}
            </div>
          </div>
        </div>

        <div className={`export-modal ${helpOpen ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) setHelpOpen(false); }}>
          <div className="export-sheet">
            <div className="flex items-center justify-between mb-4">
              <h3 className="panel-section-title" style={{ margin: 0 }}>Shortcuts</h3>
              <button className="btn btn-icon" onClick={() => setHelpOpen(false)}><i className="fa-solid fa-xmark"></i></button>
            </div>
            <div className="space-y-2.5">
              {HELP_SHORTCUTS.map(s => (
                <div key={s.desc} className="flex items-center justify-between gap-4">
                  <span className="text-[12px]" style={{ color: 'var(--charcoal-3)' }}>{s.desc}</span>
                  <span className="font-mono text-[11px] px-2 py-1 rounded-md" style={{ background: 'var(--bg-2)', color: 'var(--charcoal)' }}>{s.keys}</span>
                </div>
              ))}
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
              runtimeAgents={runtimeAgents}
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