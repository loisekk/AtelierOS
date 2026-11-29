import React, { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { AtelierEngine } from '../../canvas/engine/AtelierEngine';
import type { CeoExplorerSnapshot } from '../../simulation/ceoSync';

interface CeoHudOverlayProps {
  engineRef: RefObject<AtelierEngine | null>;
  onExit: () => void;
  onLockPointer: () => void;
  onInteract: () => void;
}

export const CeoHudOverlay: React.FC<CeoHudOverlayProps> = ({
  engineRef,
  onExit,
  onLockPointer,
  onInteract,
}) => {
  const [snapshot, setSnapshot] = useState<CeoExplorerSnapshot | null>(null);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    return engine.subscribeCeoPose((snap) => setSnapshot(snap));
  }, [engineRef]);

  const location = snapshot?.roomLabel ?? 'Reception';
  const speedMode = snapshot?.isSprinting ? 'SPRINT' : 'WALK';
  const promptText = snapshot?.promptText ?? null;
  const promptKind = snapshot?.promptKind ?? null;
  const isDoorPrompt = promptKind === 'door' && Boolean(promptText);
  const isDoorClose = Boolean(promptText && promptText.startsWith('[E] Close '));
  const doorNameOnly = isDoorPrompt && promptText
    ? promptText.replace(/^\[E\]\s*(Open|Close)\s+/i, '')
    : null;
  const pointerLocked = snapshot?.pointerLocked ?? false;

  return (
    <div
      data-testid="ceo-fps-hud"
      className="fixed inset-0 pointer-events-none z-[45] flex flex-col justify-between p-4"
    >
      {/* Top Status Row (below floating TopBar) */}
      <div className="flex items-start justify-between mt-[54px] gap-4">
        <div
          className="glass-chip pointer-events-auto flex items-center gap-3 px-3.5 py-2 rounded-xl border"
          style={{
            background: 'rgba(16, 13, 12, 0.80)',
            borderColor: 'rgba(212, 98, 43, 0.45)',
            backdropFilter: 'blur(14px)',
          }}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shadow-[0_0_10px_#F59E0B]" />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#FDBA74]">
                CEO VIEW · FIRST-PERSON
              </span>
              <span
                className="text-[9px] font-mono px-1.5 py-0.5 rounded"
                style={{
                  background: snapshot?.isSprinting ? 'rgba(212, 98, 43, 0.35)' : 'rgba(255,255,255,0.08)',
                  color: '#F5ECE3',
                }}
              >
                {speedMode}
              </span>
            </div>
            <div
              data-testid="ceo-hud-location"
              className="text-[13px] font-semibold text-white leading-tight mt-0.5"
            >
              {location}
            </div>
            {snapshot && (
              <div className="text-[10px] font-mono text-white/60">
                X {snapshot.x.toFixed(1)} · Y {snapshot.y.toFixed(1)} · Z {snapshot.z.toFixed(1)}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          {!pointerLocked && (
            <button
              type="button"
              data-testid="ceo-lock-look-btn"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.currentTarget.blur(); onLockPointer(); }}
              className="px-3 py-1.5 rounded-xl text-[11px] font-medium border transition-colors"
              style={{
                background: 'rgba(16, 13, 12, 0.78)',
                borderColor: 'rgba(255, 255, 255, 0.16)',
                color: '#E5DDD5',
                backdropFilter: 'blur(12px)',
              }}
              title="Lock mouse cursor for continuous free-look (or drag the view)"
            >
              <i className="fa-solid fa-computer-mouse text-[10px] mr-1.5 text-[#FDBA74]" />
              Click View / Drag to Look
            </button>
          )}
          <button
            type="button"
            data-testid="ceo-exit-btn"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => { e.currentTarget.blur(); onExit(); }}
            className="px-3.5 py-1.5 rounded-xl text-[11.5px] font-semibold border transition-colors cursor-pointer flex items-center gap-1.5"
            style={{
              background: 'linear-gradient(135deg, #D4622B, #B45309)',
              borderColor: 'rgba(255, 215, 170, 0.45)',
              color: '#ffffff',
              boxShadow: '0 6px 20px rgba(212, 98, 43, 0.42)',
            }}
          >
            <i className="fa-solid fa-arrow-up-right-from-square text-[10px]" />
            <span>Exit CEO View (Esc)</span>
          </button>
        </div>
      </div>

      {/* Center Reticle */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center">
        <div
          className="w-4 h-4 rounded-full border transition-all duration-150 flex items-center justify-center"
          style={{
            borderColor: promptText ? '#F59E0B' : 'rgba(255, 255, 255, 0.55)',
            background: promptText ? 'rgba(245, 158, 11, 0.18)' : 'rgba(0, 0, 0, 0.18)',
            transform: promptText ? 'scale(1.18)' : 'scale(1)',
          }}
        >
          <span
            className="w-1 h-1 rounded-full"
            style={{ background: promptText ? '#FBBF24' : '#ffffff' }}
          />
        </div>
      </div>

      {/* Bottom Interaction Prompt + Control Legend */}
      <div className="flex flex-col items-center gap-2.5 mb-2">
        {promptText && (
          <button
            type="button"
            data-testid="ceo-hud-prompt"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onInteract();
            }}
            className="pointer-events-auto px-4 py-1.5 rounded-xl text-[12px] font-semibold border transition-all cursor-pointer flex items-center gap-2.5"
            style={{
              background: isDoorPrompt
                ? isDoorClose
                  ? 'rgba(120, 53, 15, 0.92)'
                  : 'rgba(21, 94, 117, 0.92)'
                : 'rgba(24, 18, 14, 0.88)',
              borderColor: isDoorPrompt
                ? isDoorClose
                  ? 'rgba(251, 146, 60, 0.85)'
                  : 'rgba(56, 189, 248, 0.85)'
                : 'rgba(245, 158, 11, 0.65)',
              color: isDoorPrompt ? '#FFFFFF' : '#FDE68A',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.48)',
              backdropFilter: 'blur(12px)',
            }}
          >
            {isDoorPrompt ? (
              <>
                <span className="px-1.5 py-0.5 rounded bg-black/35 font-mono text-[10.5px] text-[#FDE68A]">E</span>
                <span className="tracking-wider font-bold">
                  {isDoorClose ? 'CLOSE DOOR' : 'OPEN DOOR'}
                </span>
                {doorNameOnly && (
                  <span className="text-white/80 font-normal text-[11px]">· {doorNameOnly}</span>
                )}
              </>
            ) : (
              promptText
            )}
          </button>
        )}

        <div
          className="px-4 py-1.5 rounded-full border text-[11px] font-mono tracking-wide flex flex-wrap items-center justify-center gap-3"
          style={{
            background: 'rgba(16, 13, 12, 0.78)',
            borderColor: 'rgba(255, 255, 255, 0.14)',
            color: 'rgba(255, 255, 255, 0.84)',
            backdropFilter: 'blur(12px)',
          }}
        >
          <span><b className="text-[#FDBA74]">W A S D</b> Move</span>
          <span className="opacity-35">·</span>
          <span><b className="text-[#FDBA74]">Shift</b> Sprint</span>
          <span className="opacity-35">·</span>
          <span><b className="text-[#FDBA74]">Mouse / Drag</b> Look</span>
          <span className="opacity-35">·</span>
          <span><b className="text-[#FDBA74]">E</b> Interact</span>
          <span className="opacity-35">·</span>
          <span><b className="text-[#FDBA74]">Esc</b> Exit</span>
        </div>
      </div>
    </div>
  );
};
