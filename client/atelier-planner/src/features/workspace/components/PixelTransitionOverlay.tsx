import React, { useEffect, useRef, useState } from 'react';

export interface PixelTransitionTrigger {
  id: number;
  toMode: '2d' | '3d';
  originX: number;
  originY: number;
}

interface PixelTransitionOverlayProps {
  trigger: PixelTransitionTrigger | null;
  readySignal?: boolean;
  onMidpoint: (toMode: '2d' | '3d') => void;
  onComplete: () => void;
}

const COVER_MS = 140;
const REVEAL_MS = 170;
const MAX_WAIT_MS = 4500;

/**
 * Clean full-viewport mode veil between live 2D and 3D renderers.
 * Waits at full cover until the target view reports ready (or safety timeout elapses)
 * so switching into lazily-mounted 2D never exposes a blank canvas or checkerboard flash.
 */
export const PixelTransitionOverlay: React.FC<PixelTransitionOverlayProps> = ({
  trigger,
  readySignal = true,
  onMidpoint,
  onComplete,
}) => {
  const [overlayState, setOverlayState] = useState<{
    triggerId: number;
    phase: 'cover' | 'hold' | 'reveal';
    showHint: boolean;
  }>({ triggerId: -1, phase: 'cover', showHint: false });

  const activePhase = trigger && overlayState.triggerId === trigger.id ? overlayState.phase : 'cover';
  const activeHint = trigger && overlayState.triggerId === trigger.id ? overlayState.showHint : false;

  const readyRef = useRef(readySignal);
  const midpointFiredRef = useRef(false);
  const completedRef = useRef(false);
  const onMidpointRef = useRef(onMidpoint);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onMidpointRef.current = onMidpoint; }, [onMidpoint]);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { readyRef.current = readySignal; }, [readySignal]);

  useEffect(() => {
    if (!trigger) return;
    const tid = trigger.id;

    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      onMidpointRef.current(trigger.toMode);
      const t = window.setTimeout(() => onCompleteRef.current(), 20);
      return () => window.clearTimeout(t);
    }

    midpointFiredRef.current = false;
    completedRef.current = false;

    const finish = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      onCompleteRef.current();
    };

    const fireMidpoint = () => {
      if (midpointFiredRef.current) return;
      midpointFiredRef.current = true;
      setOverlayState((prev) => ({
        triggerId: tid,
        phase: 'hold',
        showHint: prev.triggerId === tid ? prev.showHint : false,
      }));
      onMidpointRef.current(trigger.toMode);
    };

    const coverTimer = window.setTimeout(() => {
      fireMidpoint();
    }, COVER_MS);

    const hintTimer = window.setTimeout(() => {
      if (!completedRef.current && !readyRef.current) {
        setOverlayState((prev) => ({
          triggerId: tid,
          phase: prev.triggerId === tid ? prev.phase : 'hold',
          showHint: true,
        }));
      }
    }, COVER_MS + 180);

    let safetyFinishTimer: number | null = null;
    const safetyTimer = window.setTimeout(() => {
      fireMidpoint();
      setOverlayState({ triggerId: tid, phase: 'reveal', showHint: false });
      safetyFinishTimer = window.setTimeout(finish, REVEAL_MS);
    }, MAX_WAIT_MS);

    return () => {
      window.clearTimeout(coverTimer);
      window.clearTimeout(hintTimer);
      window.clearTimeout(safetyTimer);
      if (safetyFinishTimer !== null) window.clearTimeout(safetyFinishTimer);
    };
  }, [trigger]);

  useEffect(() => {
    if (!trigger || activePhase !== 'hold' || !readySignal) return;
    const tid = trigger.id;
    let completeTimer: number | null = null;
    const raf = window.requestAnimationFrame(() => {
      if (completedRef.current) return;
      setOverlayState({ triggerId: tid, phase: 'reveal', showHint: false });
      completeTimer = window.setTimeout(() => {
        if (!completedRef.current) {
          completedRef.current = true;
          onCompleteRef.current();
        }
      }, REVEAL_MS);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (completeTimer !== null) window.clearTimeout(completeTimer);
    };
  }, [trigger, activePhase, readySignal]);

  if (!trigger) return null;

  const isVisible = activePhase !== 'reveal';

  return (
    <div
      data-testid="pixel-transition-overlay"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        pointerEvents: 'none',
        background: '#171312',
        opacity: isVisible ? 0.96 : 0,
        transition: `opacity ${activePhase === 'cover' ? COVER_MS : REVEAL_MS}ms ease-out`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {activeHint && (
        <div
          className="px-3.5 py-2 rounded-lg border text-[11px] font-mono tracking-wide"
          style={{
            background: 'rgba(28, 22, 20, 0.9)',
            borderColor: 'rgba(244, 232, 220, 0.14)',
            color: '#d8cac0',
          }}
        >
          Preparing {trigger.toMode === '2d' ? '2D Top View' : '3D Studio'}...
        </div>
      )}
    </div>
  );
};
