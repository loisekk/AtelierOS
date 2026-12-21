import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC, RefObject } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { AtelierEngine } from '../canvas/engine/AtelierEngine';
import { detectSoftwareWebGL } from '../canvas/engine/softwareRenderer';
import { isTauriDesktop } from '../../platform/desktopBridge';
import {
  InactivityEvictionController,
  teardownPhaserGameSafely,
} from './evictionController';
import type { PlacedItemMeta } from '../ai-agents/types';
import { isStaffEmployee } from '../ai-agents/types';
import type { BrainColorPresetId } from '../simulation/brainPresets';
import type { PerformanceMode } from '../simulation/PerformanceGovernor';
import type { HitTarget } from './renderer/hitTest';
import type { ProjectedAgentAnchor } from '../workspace/agentBadgeModel';

const LazyOffice2DCanvasFallback = lazy(() =>
  import('./Office2DCanvasFallback').then((mod) => ({ default: mod.Office2DCanvasFallback })),
);
import type { Office2DAppState, OfficeScene, ViewportSafeInsets } from './phaser/OfficeScene';

interface Office2DLifecycleTelemetry {
  mounts: number;
  intentionalEvictions: number;
  unexpectedContextLost: number;
  contextRestored: number;
  state: 'unmounted' | 'booting' | 'active' | 'paused_3d' | 'evicted' | 'context_lost_unexpected';
}

const intentionalEvictionCanvases = new WeakSet<HTMLCanvasElement>();

function get2DLifecycleTelemetry(): Office2DLifecycleTelemetry {
  const w = window as unknown as { __atelier2dLifecycle?: Office2DLifecycleTelemetry };
  if (!w.__atelier2dLifecycle) {
    w.__atelier2dLifecycle = {
      mounts: 0,
      intentionalEvictions: 0,
      unexpectedContextLost: 0,
      contextRestored: 0,
      state: 'unmounted',
    };
  }
  return w.__atelier2dLifecycle;
}

function releasePhaserInstance(
  game: import('phaser').Game | null,
  scene: OfficeScene | null,
): void {
  const released = teardownPhaserGameSafely(game, scene, intentionalEvictionCanvases, true);
  if (released) {
    const t = get2DLifecycleTelemetry();
    t.intentionalEvictions++;
    t.state = 'evicted';
  }
}
import type {
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
} from './types';

export interface CameraCommand2D {
  kind: 'overview' | 'room' | 'entity' | 'zoomIn' | 'zoomOut';
  targetId?: string;
  nonce: number;
}

export interface SceneAction2D {
  kind: 'openDoor' | 'movePreset' | 'botCapability' | 'summonBot' | 'returnBotDock' | 'selectBot' | 'unassignEmployee';
  doorId?: string;
  agentId?: string;
  botId?: string | null;
  capability?: HelperBotCapability;
  destination?: string;
  nonce: number;
}

interface Office2DCanvasProps {
  active?: boolean;
  performanceMode?: PerformanceMode;
  engineRef: RefObject<AtelierEngine | null>;
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesVisible?: boolean;
  /** Phase 14.4 — live Brain state (tasks running / HITL pending). */
  brainActive: boolean;
  brainPreset?: BrainColorPresetId;
  /** v2 — fire-egress drill state (3D Fire-button parity in the 2D view). */
  fireActive: boolean;
  isConnected?: boolean;
  ceoPose?: { x: number; z: number; yaw2d: number; isFirstPerson: boolean; roomLabel: string } | null;
  /** Phase D P03 — edge-to-edge locked fullscreen frame mode. */
  fullscreenLocked?: boolean;
  /** Phase D P03 — programmatic camera focus / zoom / reset command. */
  cameraCommand?: CameraCommand2D | null;
  sceneAction?: SceneAction2D | null;
  onSelect: (id: string | null) => void;
  onSelectBot?: (botId: string | null) => void;
  onHoverAgent?: (id: string | null) => void;
  onAgentAnchorsUpdate?: (anchors: ProjectedAgentAnchor[]) => void;
  onAgentRuntimeUpdate?: (snapshot: AgentRuntimeState2D[]) => void;
  onHelperBotsUpdate?: (snapshot: HelperBotSnapshot[]) => void;
  onNavigationNotice?: (message: string) => void;
  onSceneReady?: (ready: boolean) => void;
}

const ROOM_SUBTITLES: Record<string, string> = {
  home_workspace: 'CEO Personal Overview',
  brain_chamber: 'Your 3D Brain & Command Center',
  showcase: 'Atelier Projects Overview',
  agent_space: 'Your AI Employees',
  command_hub: 'Dispatch, Monitor, Control',
  office_floor: 'Co-Workers & Teams',
  knowledge_hub: 'Company Memory & Docs',
  meeting_room: 'Team Meetings & Strategy',
  ai_club: 'Break, Chat & Social',
  reception: 'Welcome to AtelierOS',
};

function tooltipContent(hit: HitTarget): { title: string; subtitle: string } | null {
  if (!hit) return null;
  if (hit.kind === 'agent') {
    const stateStr = (hit.agent.motionState ?? hit.agent.status ?? 'idle').replace('_', ' ').toUpperCase();
    return { title: hit.agent.name, subtitle: `${hit.agent.role ?? 'Agent'} · ${stateStr}` };
  }
  if (hit.kind === 'bot') {
    const st = hit.bot.state.replace(/_/g, ' ').toUpperCase();
    return {
      title: hit.bot.name,
      subtitle: `${hit.bot.modelLabel} · ${st}${hit.bot.activeTaskLabel ? ` · ${hit.bot.activeTaskLabel}` : ''}`,
    };
  }
  if (hit.kind === 'pet') {
    const speciesLabel = hit.species === 'cat'
      ? 'Office Cat'
      : hit.species === 'dog'
        ? 'Office Dog'
        : hit.species === 'duck'
          ? 'Pond Duck'
          : hit.species === 'squirrel'
            ? 'Forest Squirrel'
            : 'Songbird';
    return {
      title: hit.name,
      subtitle: `${speciesLabel} · ${hit.state.toUpperCase()}`,
    };
  }
  if (hit.kind === 'workstation') return { title: hit.label, subtitle: 'WORKSTATION' };
  if (hit.kind === 'display') return { title: hit.label, subtitle: 'PROJECTOR DISPLAY' };
  if (hit.kind === 'room') return { title: hit.label, subtitle: ROOM_SUBTITLES[hit.id] ?? 'ROOM' };
  return null;
}

function measureViewportInsets(
  host: HTMLElement | null,
  fullscreenLocked: boolean,
): { insets: ViewportSafeInsets; fullscreen: boolean } {
  if (fullscreenLocked || !host) {
    return { insets: { left: 0, right: 0, top: 0, bottom: 0 }, fullscreen: fullscreenLocked };
  }
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { insets: { left: 0, right: 0, top: 0, bottom: 0 }, fullscreen: false };
  }

  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;

  const isVisible = (el: Element | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  };

  const leftPanel = document.querySelector('.floating-left');
  if (isVisible(leftPanel)) {
    left = Math.max(0, leftPanel.getBoundingClientRect().right - rect.left + 8);
  }
  const rightPanel = document.querySelector('.floating-right');
  if (isVisible(rightPanel)) {
    right = Math.max(0, rect.right - rightPanel.getBoundingClientRect().left + 8);
  }
  const topBar = document.querySelector('.topbar-glass');
  if (isVisible(topBar)) {
    top = Math.max(0, topBar.getBoundingClientRect().bottom - rect.top + 6);
  }
  const bottomHud = document.querySelector('.hud-bc');
  if (isVisible(bottomHud)) {
    bottom = Math.max(0, rect.bottom - bottomHud.getBoundingClientRect().top + 8);
  }

  return {
    insets: { left, right, top, bottom },
    fullscreen: false,
  };
}

interface Tooltip { x: number; y: number; title: string; subtitle: string; isRoom?: boolean }

/**
 * Phase 18 / Phase D — the 2D presentation of the ONE live office, Phaser-hybrid:
 * renders the layered campus plan, reconstructed 10-room furniture, 48x48 animated characters,
 * top-down pets, permanent architectural room plaques, and locked-frame central-viewport camera.
 */
export const Office2DCanvas: FC<Office2DCanvasProps> = ({
  active = true,
  performanceMode = 'office_interactive',
  engineRef,
  items,
  selectedId,
  labelsVisible,
  zonesVisible = false,
  brainActive,
  brainPreset = 'neural_violet',
  fireActive,
  isConnected = false,
  ceoPose = null,
  fullscreenLocked = false,
  cameraCommand = null,
  sceneAction = null,
  onSelect,
  onSelectBot,
  onHoverAgent,
  onAgentAnchorsUpdate,
  onAgentRuntimeUpdate,
  onHelperBotsUpdate,
  onNavigationNotice,
  onSceneReady,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<import('phaser').Game | null>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  const evictionRef = useRef<InactivityEvictionController | null>(null);
  const firstFramePaintedRef = useRef(false);
  const [remountSeq, setRemountSeq] = useState(0);
  const onSceneReadyRef = useRef(onSceneReady);
  useEffect(() => { onSceneReadyRef.current = onSceneReady; }, [onSceneReady]);
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);
  const perfModeRef = useRef<PerformanceMode>(performanceMode);
  useEffect(() => { perfModeRef.current = performanceMode; }, [performanceMode]);
  const [evictedSinceLeave, setEvictedSinceLeave] = useState(!active);
  const shouldMountPhaser = active || !evictedSinceLeave;
  const [mode, setMode] = useState<'loading' | 'phaser' | 'fallback'>('loading');
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [liveCeoPose, setLiveCeoPose] = useState<Office2DAppState['ceoPose']>(ceoPose);

  const appState = useMemo<Office2DAppState>(() => ({
    items,
    selectedId,
    labelsVisible,
    zonesVisible,
    brainActive,
    brainPreset,
    fireActive,
    isConnected,
    ceoPose: liveCeoPose,
  }), [items, selectedId, labelsVisible, zonesVisible, brainActive, brainPreset, fireActive, isConnected, liveCeoPose]);
  const latestAppStateRef = useRef<Office2DAppState>(appState);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !active) return;
    return engine.subscribeCeoPose((snap) => {
      setLiveCeoPose({
        x: snap.pos2d.x,
        z: snap.pos2d.z,
        yaw2d: snap.pos2d.yaw2d,
        isFirstPerson: snap.isFirstPerson,
        roomLabel: snap.roomLabel,
      });
    });
  }, [engineRef, mode, active]);

  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  const onSelectBotRef = useRef(onSelectBot);
  useEffect(() => { onSelectBotRef.current = onSelectBot; }, [onSelectBot]);

  const onRuntimeRef = useRef(onAgentRuntimeUpdate);
  useEffect(() => { onRuntimeRef.current = onAgentRuntimeUpdate; }, [onAgentRuntimeUpdate]);

  const onHoverAgentRef = useRef(onHoverAgent);
  useEffect(() => { onHoverAgentRef.current = onHoverAgent; }, [onHoverAgent]);

  const onAnchors2DRef = useRef(onAgentAnchorsUpdate);
  useEffect(() => { onAnchors2DRef.current = onAgentAnchorsUpdate; }, [onAgentAnchorsUpdate]);

  const onBotsRef = useRef(onHelperBotsUpdate);
  useEffect(() => { onBotsRef.current = onHelperBotsUpdate; }, [onHelperBotsUpdate]);

  const onNoticeRef = useRef(onNavigationNotice);
  useEffect(() => { onNoticeRef.current = onNavigationNotice; }, [onNavigationNotice]);

  const fullscreenRef = useRef(fullscreenLocked);
  useEffect(() => { fullscreenRef.current = fullscreenLocked; }, [fullscreenLocked]);

  const labelsVisibleRef = useRef(labelsVisible);
  useEffect(() => {
    labelsVisibleRef.current = labelsVisible;
  }, [labelsVisible]);

  const getInsets = useCallback(
    () => measureViewportInsets(hostRef.current, fullscreenRef.current),
    [],
  );

  // Latest-ref for the scene deps (created once, never stale).
  const hoverRef = useRef((hit: HitTarget | null, at: { x: number; y: number }) => {
    if (hit?.kind === 'agent') {
      onHoverAgentRef.current?.(hit.id);
    } else if (hit?.kind === 'workstation') {
      const desk = latestAppStateRef.current.items.find((i) => i.id === hit.id);
      let occId: string | null = null;
      if (desk) {
        let bestD = 2.4;
        for (const it of latestAppStateRef.current.items) {
          if (!isStaffEmployee(it)) continue;
          const d = Math.hypot(it.position.x - desk.position.x, it.position.z - desk.position.z);
          if (d < bestD) {
            bestD = d;
            occId = it.id;
          }
        }
      }
      onHoverAgentRef.current?.(occId);
    } else {
      onHoverAgentRef.current?.(null);
    }
    if (!activeRef.current || (!labelsVisibleRef.current && hit?.kind === 'room')) {
      setTooltip(null);
      return;
    }
    const c = tooltipContent(hit);
    if (!c || at.x < 0) {
      setTooltip(null);
      return;
    }
    const maxW = hostRef.current?.clientWidth ?? 1600;
    setTooltip({
      x: Math.max(12, Math.min(maxW - 210, at.x + 14)),
      y: Math.max(54, at.y - 10),
      isRoom: hit?.kind === 'room',
      ...c,
    });
  });
  const agentsRef = useRef(() => engineRef.current?.getAgentSnapshot() ?? []);

  useEffect(() => {
    const ctrl = new InactivityEvictionController(() => {
      if (activeRef.current) return;
      setEvictedSinceLeave(true);
      setMode('loading');
    });
    evictionRef.current = ctrl;
    return () => {
      ctrl.dispose();
      evictionRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!shouldMountPhaser) {
      firstFramePaintedRef.current = false;
      onSceneReadyRef.current?.(false);
      return;
    }
    let disposed = false;
    let game: import('phaser').Game | null = null;
    let unlistenVis: (() => void) | null = null;
    let mountedCanvas: HTMLCanvasElement | null = null;
    let contextLostTimer: number | null = null;
    const telemetry = get2DLifecycleTelemetry();
    telemetry.state = 'booting';
    firstFramePaintedRef.current = false;
    onSceneReadyRef.current?.(false);

    const onContextLost = (ev: Event) => {
      const targetCanvas = (ev.target as HTMLCanvasElement | null) ?? mountedCanvas;
      if (disposed || (targetCanvas && intentionalEvictionCanvases.has(targetCanvas))) {
        return;
      }
      ev.preventDefault();
      firstFramePaintedRef.current = false;
      onSceneReadyRef.current?.(false);
      telemetry.unexpectedContextLost++;
      telemetry.state = 'context_lost_unexpected';
      onNoticeRef.current?.('Graphics context interrupted — restoring 2D canvas...');
      if (contextLostTimer === null) {
        contextLostTimer = window.setTimeout(() => {
          contextLostTimer = null;
          if (!disposed && activeRef.current) {
            setRemountSeq((n) => n + 1);
          }
        }, 1200);
      }
    };

    const onContextRestored = () => {
      if (contextLostTimer !== null) {
        window.clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      if (disposed) return;
      telemetry.contextRestored++;
      telemetry.state = activeRef.current ? 'active' : 'paused_3d';
      sceneRef.current?.wakeLoop(12);
    };

    Promise.all([import('phaser'), import('./phaser/OfficeScene')])
      .then(([phaserMod, { OfficeScene: Scene }]) => {
        const parent = hostRef.current;
        if (disposed || !parent) return;
        const Phaser = (phaserMod as unknown as { default?: typeof phaserMod }).default ?? phaserMod;
        const softwareRenderer = engineRef.current?.isSoftwareWebGL ?? detectSoftwareWebGL();
        const scene = new Scene({
          getAgents: () => agentsRef.current(),
          onSelect: (id) => onSelectRef.current(id),
          onSelectBot: (botId) => onSelectBotRef.current?.(botId),
          onHover: (hit, at) => hoverRef.current(hit, at),
          getViewportInsets: () => getInsets(),
          onAgentRuntimeUpdate: (snap) => onRuntimeRef.current?.(snap),
          onAgentAnchorsUpdate: (anchors) => onAnchors2DRef.current?.(anchors),
          onHelperBotsUpdate: (bots) => onBotsRef.current?.(bots),
          onNavigationNotice: (msg) => onNoticeRef.current?.(msg),
          onReady: () => {
            if (disposed) return;
            firstFramePaintedRef.current = true;
            telemetry.state = activeRef.current ? 'active' : 'paused_3d';
            onSceneReadyRef.current?.(true);
          },
          softwareRenderer,
        });
        game = new Phaser.Game({
          type: softwareRenderer ? Phaser.CANVAS : Phaser.AUTO,
          parent,
          backgroundColor: '#201F2B',
          scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
          input: { mouse: { preventDefaultWheel: false } },
          render: { antialias: false, pixelArt: true, roundPixels: true, preserveDrawingBuffer: false },
          fps: softwareRenderer
            ? { target: 10, limit: 10, forceSetTimeOut: true }
            : { target: 30, limit: 30 },
          scene: [scene],
        });
        mountedCanvas = game.canvas ?? null;
        if (mountedCanvas) {
          mountedCanvas.addEventListener('webglcontextlost', onContextLost);
          mountedCanvas.addEventListener('webglcontextrestored', onContextRestored);
        }
        telemetry.mounts++;
        gameRef.current = game;
        sceneRef.current = scene;
        scene.setAppState(latestAppStateRef.current);
        scene.setPerformanceMode(activeRef.current ? perfModeRef.current : 'workspace_foreground');
        setEvictedSinceLeave(false);
        setMode('phaser');
      })
      .catch(() => { if (!disposed) setMode('fallback'); });
    const applyPauseState = (hiddenOrMinimized: boolean) => {
      if (!game) return;
      if (hiddenOrMinimized) {
        sceneRef.current?.setPerformanceMode('background_hidden');
        game.loop?.sleep();
      } else if (!activeRef.current) {
        sceneRef.current?.setPerformanceMode('workspace_foreground');
        game.loop?.sleep();
      } else {
        sceneRef.current?.setPerformanceMode(perfModeRef.current);
        if (perfModeRef.current === 'office_interactive') {
          sceneRef.current?.wakeLoop(10);
        }
      }
    };
    const onVisibilityChange = () => {
      applyPauseState(document.hidden || window.innerWidth === 0 || window.innerHeight === 0 || window.screenX <= -30000);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', onVisibilityChange);
    if (isTauriDesktop()) {
      void listen<boolean>('atelier://window-visibility', (ev) => {
        if (!disposed) applyPauseState(Boolean(ev.payload));
      }).then((fn) => {
        if (disposed) fn();
        else unlistenVis = fn;
      }).catch(() => { });
    }
    return () => {
      disposed = true;
      firstFramePaintedRef.current = false;
      if (contextLostTimer !== null) {
        window.clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      if (mountedCanvas) {
        mountedCanvas.removeEventListener('webglcontextlost', onContextLost);
        mountedCanvas.removeEventListener('webglcontextrestored', onContextRestored);
        mountedCanvas = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onVisibilityChange);
      unlistenVis?.();
      unlistenVis = null;
      const curScene = sceneRef.current;
      sceneRef.current = null;
      gameRef.current = null;
      releasePhaserInstance(game, curScene);
      game = null;
    };
  }, [shouldMountPhaser, getInsets, engineRef, remountSeq]);

  // Sleep/wake cached single Phaser instance across fast 3D<->2D switches and schedule 30s eviction when idle in 3D
  useEffect(() => {
    evictionRef.current?.onViewChanged(active, shouldMountPhaser);
    const scene = sceneRef.current;
    if (!scene) return;
    get2DLifecycleTelemetry().state = active ? (performanceMode === 'office_interactive' ? 'active' : 'paused_3d') : 'paused_3d';
    scene.setPerformanceMode(active ? performanceMode : 'workspace_foreground');
    if (!active || performanceMode !== 'office_interactive') {
      return;
    }
    const m = measureViewportInsets(hostRef.current, fullscreenRef.current);
    scene.setViewportInsets(m.insets, m.fullscreen);
    scene.setAppState(latestAppStateRef.current);
    scene.wakeLoop(10);
    if (!firstFramePaintedRef.current) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      if (firstFramePaintedRef.current) {
        onSceneReadyRef.current?.(true);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [active, performanceMode, shouldMountPhaser, mode]);

  // Forward engine walk commands (RightPanel / Start Standup / Voice) directly to 2D A* nav
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    return engine.subscribeWalkCommands((cmd) => {
      sceneRef.current?.commandAgentToPreset(cmd.agentId, cmd.destination);
    });
  }, [engineRef, mode]);

  // Explicit 2D actions (Open blocking door / Preset movement / Helper bots)
  useEffect(() => {
    if (!sceneAction || !sceneRef.current) return;
    if (sceneAction.kind === 'openDoor' && sceneAction.doorId) {
      const states = sceneRef.current.getDoorStates();
      if (!states[sceneAction.doorId]) {
        sceneRef.current.toggleDoor(sceneAction.doorId);
      }
    } else if (sceneAction.kind === 'movePreset' && sceneAction.agentId && sceneAction.destination) {
      sceneRef.current.commandAgentToPreset(sceneAction.agentId, sceneAction.destination);
    } else if (sceneAction.kind === 'selectBot') {
      sceneRef.current.selectHelperBot(sceneAction.botId ?? null);
    } else if (sceneAction.kind === 'botCapability' && sceneAction.botId && sceneAction.capability) {
      sceneRef.current.commandHelperBotCapability(sceneAction.botId, sceneAction.capability, sceneAction.agentId);
    } else if (sceneAction.kind === 'summonBot' && sceneAction.agentId && sceneAction.capability) {
      sceneRef.current.summonHelperBotForEmployee(sceneAction.agentId, sceneAction.capability);
    } else if (sceneAction.kind === 'returnBotDock' && sceneAction.botId) {
      sceneRef.current.returnHelperBotToDock(sceneAction.botId);
    } else if (sceneAction.kind === 'unassignEmployee' && sceneAction.agentId) {
      sceneRef.current.unassignHelperBotEmployee(sceneAction.agentId);
    }
  }, [sceneAction]);

  // Sync live UI panel bounds & fullscreen frame state into Phaser camera
  useEffect(() => {
    if (!active) return;
    const syncInsets = () => {
      const m = measureViewportInsets(hostRef.current, fullscreenLocked);
      sceneRef.current?.setViewportInsets(m.insets, m.fullscreen);
    };
    const raf = window.requestAnimationFrame(syncInsets);
    window.addEventListener('resize', syncInsets);
    const ro = typeof ResizeObserver !== 'undefined' && hostRef.current
      ? new ResizeObserver(syncInsets)
      : null;
    if (ro && hostRef.current) ro.observe(hostRef.current);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncInsets);
      ro?.disconnect();
    };
  }, [active, fullscreenLocked, mode, items.length]);

  // Programmatic camera navigation / focus / zoom / reset
  useEffect(() => {
    if (!active || !cameraCommand || !sceneRef.current) return;
    if (cameraCommand.kind === 'overview') {
      sceneRef.current.resetOverview();
    } else if (cameraCommand.kind === 'room' && cameraCommand.targetId) {
      sceneRef.current.focusRoom(cameraCommand.targetId);
    } else if (cameraCommand.kind === 'entity' && cameraCommand.targetId) {
      sceneRef.current.focusEntity(cameraCommand.targetId);
    } else if (cameraCommand.kind === 'zoomIn') {
      sceneRef.current.zoomByStep(1.24);
    } else if (cameraCommand.kind === 'zoomOut') {
      sceneRef.current.zoomByStep(1 / 1.24);
    }
  }, [active, cameraCommand]);

  // App state -> scene (no re-init; the game loop picks it up next frame).
  useEffect(() => {
    latestAppStateRef.current = appState;
    if (!active) return;
    sceneRef.current?.setAppState(appState);
  }, [active, appState, mode]);

  return (
    <div
      className="office2d-root"
      style={{
        backgroundColor: '#201F2B',
        visibility: active ? 'visible' : 'hidden',
        pointerEvents: active ? 'auto' : 'none',
        zIndex: active ? undefined : -1,
      }}
      aria-hidden={!active}
      onContextMenu={(e) => e.preventDefault()}
    >
      {mode === 'fallback' ? (
        <Suspense fallback={null}>
          <LazyOffice2DCanvasFallback
            engineRef={engineRef} items={items} selectedId={selectedId}
            labelsVisible={labelsVisible} zonesOn={zonesVisible} brainActive={brainActive}
            onSelect={onSelect} onHover={(hit, at) => hoverRef.current(hit, at)}
          />
        </Suspense>
      ) : (
        <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      )}

      {active && tooltip && (!tooltip.isRoom || labelsVisible) && (
        <div
          className="office2d-tooltip"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="office2d-tooltip-title">{tooltip.title}</div>
          <div className="office2d-tooltip-sub">{tooltip.subtitle}</div>
        </div>
      )}
    </div>
  );
};
