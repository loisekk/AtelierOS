import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AtelierEngine } from '../../canvas/engine/AtelierEngine';
import type { PlacedItemMeta } from '../../ai-agents/types';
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
  const [ghostDegrees, setGhostDegrees] = useState(0);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let engine: AtelierEngine;
    try {
      engine = new AtelierEngine(container, {
        // Engine mutates its internal array in place — clone to trigger re-render.
        onStatsUpdate: (items) => setPlacedItems([...items]),
        onSelect: (id) => setSelectedId(id),
        // Live ghost yaw for the rotation HUD (Customize Mode placement).
        onGhostRotate: (degrees) => setGhostDegrees(degrees),
        onContextLost: () => setWebglContextLost(true),
        onContextRestored: () => setWebglContextLost(false),
        onEngineError: (message) => setEngineError(message),
        onSceneReady: () => setSceneReady(true),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initialize 3D WebGL scene';
      queueMicrotask(() => setEngineError(message));
      return;
    }
    engineRef.current = engine;
    window.atelierEngine = engine;

    let resizeRaf = 0;
    const scheduleResize = () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        engine.resize();
      });
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleResize)
      : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', scheduleResize);

    return () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.atelierEngine = undefined;
      engine.dispose();
      engineRef.current = null;
    };
  }, [containerRef]);

  return { engineRef, placedItems, selectedId, ghostDegrees, webglContextLost, engineError, sceneReady };
}
