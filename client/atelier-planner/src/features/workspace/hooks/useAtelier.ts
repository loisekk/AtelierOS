import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AtelierEngine } from '../../canvas/engine/AtelierEngine';
import type { PlacedItemMeta } from '../../ai-agents/types';
import { publishAgentAnchors } from '../agentBadgeModel';
import type { QualityMode, QualityTier } from '../../simulation/qualitySettings';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import { ITEM_CATALOG } from '../../furniture/catalog';
import { loadOrInitializeWorkspace, resolveActiveWorkspaceId } from '../../../data/starter-workspace';

declare global {
  interface Window {
    /** Console diagnostics: window.atelierEngine.validateLayout() etc. (Quirk #5) */
    atelierEngine?: AtelierEngine;
  }
}

function loadInitialPreviewStats(): PlacedItemMeta[] {
  try {
    const wsId = resolveActiveWorkspaceId();
    const { record } = loadOrInitializeWorkspace(wsId);
    return record.items.map((item) => {
      const def = ITEM_CATALOG[item.type];
      return {
        id: item.id,
        type: item.type,
        name: item.config?.name ?? def?.name ?? item.type,
        position: { x: item.x, y: item.dy ?? 0, z: item.z },
        rotation: item.rotation ?? 0,
        price: def?.price ?? 0,
        seats: def?.seats ?? 0,
        role: item.role,
        ws: item.ws,
        status: item.status,
        config: item.config,
      };
    });
  } catch {
    return [];
  }
}

export function useAtelier(containerRef: RefObject<HTMLDivElement | null>) {
  const engineRef = useRef<AtelierEngine | null>(null);
  const [placedItems, setPlacedItems] = useState<PlacedItemMeta[]>(loadInitialPreviewStats);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredAgent3DId, setHoveredAgent3DId] = useState<string | null>(null);
  const [ghostDegrees, setGhostDegrees] = useState(0);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [qualityReport, setQualityReport] = useState<{
    tier: QualityTier;
    autoAdapted: boolean;
    reason?: string;
    mode?: QualityMode;
    manualAdvisory?: boolean;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let engine: AtelierEngine | null = null;
    let retryTimer: number | null = null;
    let resizeRaf = 0;
    let unlistenVisibility: (() => void) | null = null;

    const scheduleResize = () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        engine?.resize();
      });
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleResize)
      : null;

    const mountEngine = (attempt: number) => {
      if (disposed) return;
      try {
        const created = new AtelierEngine(container, {
          // Engine mutates its internal array in place — clone to trigger re-render.
          onStatsUpdate: (items) => setPlacedItems([...items]),
          onSelect: (id) => setSelectedId(id),
          onHoverAgent: (id) => setHoveredAgent3DId(id),
          onAgentAnchorsUpdate: (anchors) => publishAgentAnchors('3d', anchors),
          // Live ghost yaw for the rotation HUD (Customize Mode placement).
          onGhostRotate: (degrees) => setGhostDegrees(degrees),
          onContextLost: () => setWebglContextLost(true),
          onContextRestored: () => setWebglContextLost(false),
          onEngineError: (message) => setEngineError(message),
          onSceneReady: () => setSceneReady(true),
          onQualityTierChange: (tier, autoAdapted, reason, mode, manualAdvisory) => {
            setQualityReport((prev) => ({
              tier,
              autoAdapted,
              reason,
              mode,
              manualAdvisory,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          },
        });
        engine = created;
        engineRef.current = created;
        window.atelierEngine = created;
        setEngineError(null);
        resizeObserver?.observe(container);
        window.addEventListener('resize', scheduleResize);
        if (isTauriDesktop()) {
          void listen<boolean>('atelier://window-visibility', (event) => {
            if (!disposed) engine?.setWindowMinimized(Boolean(event.payload));
          }).then((fn) => {
            if (disposed) fn();
            else unlistenVisibility = fn;
          }).catch(() => { });
        }
      } catch (err) {
        if (attempt === 0) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            mountEngine(1);
          }, 180);
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to initialize 3D WebGL scene';
        queueMicrotask(() => setEngineError(message));
      }
    };

    mountEngine(0);

    return () => {
      disposed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      unlistenVisibility?.();
      unlistenVisibility = null;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.atelierEngine = undefined;
      engine?.dispose();
      engine = null;
      engineRef.current = null;
    };
  }, [containerRef]);

  return { engineRef, placedItems, selectedId, hoveredAgent3DId, ghostDegrees, webglContextLost, engineError, sceneReady, qualityReport };
}
