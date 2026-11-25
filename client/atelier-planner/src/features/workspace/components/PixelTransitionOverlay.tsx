import React, { useEffect, useRef } from 'react';

export interface PixelTransitionTrigger {
  id: number;
  toMode: '2d' | '3d';
  originX: number;
  originY: number;
}

interface PixelTransitionOverlayProps {
  trigger: PixelTransitionTrigger | null;
  onMidpoint: (toMode: '2d' | '3d') => void;
  onComplete: () => void;
}

const TILE_PX = 28;
const COVER_MS = 230;
const HOLD_MS = 80;
const REVEAL_MS = 250;
const TOTAL_MS = COVER_MS + HOLD_MS + REVEAL_MS;

const PALETTE_2D = ['#1a1514', '#2a1f1d', '#7c3aed', '#9333ea', '#3f2e26'];
const PALETTE_3D = ['#2b211a', '#b96d3d', '#3e2d24', '#d49b3b', '#1c1714'];

/**
 * Full-viewport radial pixel-block wave transition between live 2D and 3D renderers.
 * Never triggers a page reload, swaps renderer cleanly at full cover midpoint,
 * respects prefers-reduced-motion, and guards rapid toggling.
 */
export const PixelTransitionOverlay: React.FC<PixelTransitionOverlayProps> = ({
  trigger,
  onMidpoint,
  onComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onMidpointRef = useRef(onMidpoint);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onMidpointRef.current = onMidpoint; }, [onMidpoint]);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);

  useEffect(() => {
    if (!trigger) return;

    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      onMidpointRef.current(trigger.toMode);
      const t = window.setTimeout(() => onCompleteRef.current(), 20);
      return () => window.clearTimeout(t);
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      onMidpointRef.current(trigger.toMode);
      onCompleteRef.current();
      return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      onMidpointRef.current(trigger.toMode);
      onCompleteRef.current();
      return;
    }

    const cols = Math.ceil(w / TILE_PX);
    const rows = Math.ceil(h / TILE_PX);
    const ox = trigger.originX || w * 0.65;
    const oy = trigger.originY || 28;
    const maxDist = Math.max(
      Math.hypot(ox, oy),
      Math.hypot(w - ox, oy),
      Math.hypot(ox, h - oy),
      Math.hypot(w - ox, h - oy),
      1,
    );
    const palette = trigger.toMode === '2d' ? PALETTE_2D : PALETTE_3D;

    // Precompute deterministic radial ordering + slight pixel jitter
    const tiles: Array<{ cx: number; cy: number; normDist: number; color: string }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = c * TILE_PX;
        const py = r * TILE_PX;
        const dist = Math.hypot(px + TILE_PX * 0.5 - ox, py + TILE_PX * 0.5 - oy);
        const hash = ((r * 73856093) ^ (c * 19349663)) >>> 0;
        const jitter = ((hash % 100) / 100 - 0.5) * 0.08;
        const normDist = Math.min(1, Math.max(0, dist / maxDist + jitter));
        const color = palette[hash % palette.length];
        tiles.push({ cx: px, cy: py, normDist, color });
      }
    }

    let rafId = 0;
    let midpointFired = false;
    let completed = false;
    const t0 = performance.now();

    const finish = () => {
      if (completed) return;
      completed = true;
      ctx.clearRect(0, 0, w, h);
      onCompleteRef.current();
    };

    const draw = (now: number) => {
      if (completed) return;
      const elapsed = now - t0;
      ctx.clearRect(0, 0, w, h);

      if (elapsed <= COVER_MS) {
        const p = Math.min(1, elapsed / COVER_MS);
        const wave = p * 1.18;
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          if (tile.normDist <= wave) {
            const local = Math.min(1, (wave - tile.normDist) / 0.18);
            const sz = Math.ceil(TILE_PX * local);
            const pad = Math.floor((TILE_PX - sz) / 2);
            ctx.fillStyle = tile.color;
            ctx.fillRect(tile.cx + pad, tile.cy + pad, sz, sz);
          }
        }
      } else if (elapsed <= COVER_MS + HOLD_MS) {
        if (!midpointFired) {
          midpointFired = true;
          onMidpointRef.current(trigger.toMode);
        }
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          ctx.fillStyle = tile.color;
          ctx.fillRect(tile.cx, tile.cy, TILE_PX, TILE_PX);
        }
      } else {
        if (!midpointFired) {
          midpointFired = true;
          onMidpointRef.current(trigger.toMode);
        }
        const revP = Math.min(1, (elapsed - COVER_MS - HOLD_MS) / REVEAL_MS);
        const clearWave = revP * 1.18;
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          if (tile.normDist > clearWave - 0.18) {
            const remain = Math.min(1, Math.max(0, (tile.normDist - (clearWave - 0.18)) / 0.18));
            const sz = Math.ceil(TILE_PX * remain);
            if (sz > 0) {
              const pad = Math.floor((TILE_PX - sz) / 2);
              ctx.fillStyle = tile.color;
              ctx.fillRect(tile.cx + pad, tile.cy + pad, sz, sz);
            }
          }
        }
      }

      if (elapsed < TOTAL_MS) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        finish();
      }
    };

    rafId = window.requestAnimationFrame(draw);
    // Hard safety guard so overlay can NEVER stay stuck on tab switch or slow frames
    const safety = window.setTimeout(() => {
      if (!midpointFired) {
        midpointFired = true;
        onMidpointRef.current(trigger.toMode);
      }
      finish();
    }, TOTAL_MS + 350);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(safety);
    };
  }, [trigger]);

  if (!trigger) return null;

  return (
    <canvas
      ref={canvasRef}
      data-testid="pixel-transition-overlay"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 120,
        pointerEvents: 'none',
        imageRendering: 'pixelated',
      }}
    />
  );
};
