import React, { useState, useRef, useEffect } from 'react';
import { DAY_PHASE_PRESETS, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import {
  closeDesktopWindow,
  isTauriDesktop,
  minimizeDesktopWindow,
  startDesktopWindowDragging,
  subscribeDesktopWindowMaximized,
  toggleMaximizeDesktopWindow,
} from '../../../platform/desktopBridge';

export type ViewKey = 'office' | 'ceo' | 'command' | 'knowledge' | 'top' | '2d';
export type ViewMode = '3d' | '2d';

export const TopBar: React.FC<{ 
  view: ViewKey; viewMode: ViewMode; setView: (v: ViewKey, origin?: { x: number; y: number }) => void;
  brandColor: string; setBrandColor: (c: string) => void;
  toggleFire: () => void; fireActive: boolean;
  openExport: () => void; openHelp: () => void;
  openSettings: () => void;
  openDispatch: () => void;
  isListening: boolean;
  toggleListening: () => void;
  labelsVisible: boolean;
  toggleLabels: () => void;
  fullscreen2d?: boolean;
  toggleFullscreen2d?: () => void;
  simTime?: SimulationTimeState;
  onToggleTimePause?: () => void;
  onSetTimeMinutes?: (minutes: number) => void;
  onSetDayPhase?: (phase: DayPhaseId) => void;
  ceoViewActive?: boolean;
  onToggleCeoView?: () => void;
}> = ({ view, viewMode, setView, brandColor, setBrandColor, toggleFire, fireActive, openExport, openHelp, openSettings, openDispatch, isListening, toggleListening, labelsVisible, toggleLabels, fullscreen2d = false, toggleFullscreen2d, simTime, onToggleTimePause, onSetTimeMinutes, onSetDayPhase, ceoViewActive = false, onToggleCeoView }) => {
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(true);
  const desktopMode = isTauriDesktop();
  const timePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!desktopMode) return;
    return subscribeDesktopWindowMaximized(setWindowMaximized);
  }, [desktopMode]);

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!desktopMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-drag="true"]')) return;
    if (e.detail === 2) {
      void toggleMaximizeDesktopWindow();
      return;
    }
    void startDesktopWindowDragging();
  };

  useEffect(() => {
    if (!timeMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (timePopoverRef.current && !timePopoverRef.current.contains(e.target as Node)) {
        setTimeMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [timeMenuOpen]);

  const phaseIcon = simTime?.phase === 'night'
    ? 'fa-moon'
    : simTime?.phase === 'sunset' || simTime?.phase === 'golden_hour' || simTime?.phase === 'dawn'
      ? 'fa-cloud-sun'
      : 'fa-sun';
  const phaseColor = simTime?.phase === 'night'
    ? '#93C5FD'
    : simTime?.phase === 'sunset'
      ? '#F472B6'
      : simTime?.phase === 'golden_hour' || simTime?.phase === 'dawn'
        ? '#FDBA74'
        : '#FDE047';
  // Phase 14 — 2D is a PRESENTATION mode, not a camera rig: the button swaps
  // renderers; Office/CEO/Cmd are 3D rigs (clicking any of them from 2D
  // returns to 3D at that rig). 'top' (ortho dollhouse) remains a valid rig —
  // reachable via the HUD Fly button / LeftPanel — but the chip now means 2D.
  return (
    <header className="topbar-glass" data-tauri-drag-region onMouseDown={handleHeaderMouseDown}>
      <div className="glass-chip shrink-0" data-tauri-drag-region>
        <div
          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
          data-tauri-drag-region
          style={{
            background: 'linear-gradient(135deg, var(--accent), #7c3aed)',
            boxShadow: '0 4px 12px rgba(212, 98, 43, 0.35)',
          }}
        >
          <i className="fa-solid fa-brain text-white text-sm" data-tauri-drag-region></i>
        </div>
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <span className="font-display font-bold text-[15px] leading-none whitespace-nowrap" data-tauri-drag-region style={{ color: 'var(--charcoal)' }}>
            AtelierOS
          </span>
          <span className="topbar-beta-pill" data-testid="beta-badge" data-tauri-drag-region>
            BETA
          </span>
        </div>
      </div>

      <div className="flex-1 min-w-[16px] h-full" data-tauri-drag-region />

      <div className="topbar-scroll" data-no-drag="true">
        <button className="btn btn-accent whitespace-nowrap" onClick={openDispatch}>
          <i className="fa-solid fa-paper-plane text-[11px]"></i>
          <span>Dispatch Task</span>
        </button>

        <div className="glass-chip">
          <button
            className={`btn whitespace-nowrap ${isListening ? 'active' : ''}`}
            style={{ border: 'none', background: isListening ? 'var(--danger)' : 'transparent', color: isListening ? 'white' : 'var(--charcoal)', boxShadow: isListening ? '0 4px 12px rgba(220, 38, 38, 0.3)' : 'none' }}
            onClick={toggleListening}
          >
            <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[11px]`}></i>
            <span>{isListening ? 'Listening...' : 'Speak'}</span>
          </button>
        </div>

        <div className="glass-chip">
          {([
            ['office', 'fa-building', 'Office'],
            ['ceo', 'fa-brain', 'CEO Brain'],
            ['2d', 'fa-vector-square', '2D'],
            ['top', 'fa-cube', '3D'],
          ] as const).map(([v, icon, label]) => {
            const is2D = v === '2d';
            const is3D = v === 'top';
            const isAct = !ceoViewActive && (is2D ? viewMode === '2d' : is3D ? viewMode === '3d' : view === v && viewMode === '3d');
            const clickTarget = is2D ? '2d' : is3D ? 'office' : v;
            
            return (
              <button
                key={v}
                data-testid={is2D ? 'mode-2d-btn' : is3D ? 'mode-3d-btn' : undefined}
                className={is2D && isAct ? 'btn-mode-2d-active whitespace-nowrap' : 'whitespace-nowrap'}
                style={{
                  padding: '5px 9px',
                  border: 'none',
                  background: is2D && isAct ? '#7c3aed' : isAct ? (v === 'ceo' ? '#7c3aed' : 'var(--accent)') : 'transparent',
                  color: isAct ? '#ffffff' : v === 'ceo' ? '#c084fc' : 'var(--charcoal-2)',
                  fontSize: '11px',
                  borderRadius: '7px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  transition: 'all 0.2s',
                  boxShadow: is2D && isAct
                    ? '0 2px 10px rgba(124, 58, 237, 0.5)'
                    : isAct
                      ? '0 2px 10px rgba(212, 98, 43, 0.42)'
                      : 'none',
                }}
                onClick={(e) => setView(clickTarget, { x: e.clientX, y: e.clientY })}
              >
                <i className={`fa-solid ${icon} text-[10px]`}></i> {label}
              </button>
            );
          })}
          {onToggleCeoView && (
            <button
              type="button"
              data-testid="ceo-view-btn"
              aria-pressed={ceoViewActive}
              onClick={onToggleCeoView}
              className="whitespace-nowrap"
              style={{
                padding: '5px 10px',
                border: ceoViewActive ? '1px solid rgba(251, 191, 36, 0.55)' : '1px solid transparent',
                background: ceoViewActive ? 'linear-gradient(135deg, #d97706, #b45309)' : 'transparent',
                color: ceoViewActive ? '#ffffff' : '#fbbf24',
                fontSize: '11px',
                borderRadius: '7px',
                cursor: 'pointer',
                fontWeight: 700,
                letterSpacing: '0.04em',
                transition: 'all 0.2s',
                boxShadow: ceoViewActive ? '0 2px 12px rgba(217, 119, 6, 0.5)' : 'none',
              }}
              title="Enter CEO First-Person Exploration Mode (WASD + Mouse Look + E)"
            >
              <i className="fa-solid fa-person-walking text-[10px]"></i> CEO VIEW
            </button>
          )}
        </div>

        <div className="glass-chip">
          <span className="text-[11px] font-medium" style={{ color: 'var(--charcoal-3)' }}>Brand</span>
          <div className="w-6 h-6 rounded-md border-2 cursor-pointer transition-transform hover:scale-110" style={{ background: brandColor, borderColor: 'var(--charcoal-3)' }} onClick={() => {
            const c = prompt("Enter color hex:", brandColor);
            if (c) setBrandColor(c);
          }}></div>
        </div>

        <div className="glass-chip">
          <button
            data-testid="labels-toggle-btn"
            aria-pressed={labelsVisible}
            className={`btn ${labelsVisible ? 'active' : ''}`}
            onClick={toggleLabels}
            style={{
              border: 'none',
              background: labelsVisible ? 'rgba(124, 58, 237, 0.86)' : 'transparent',
              color: labelsVisible ? '#ffffff' : 'var(--charcoal-3)',
              boxShadow: 'none',
            }}
            title={labelsVisible ? 'Hide room labels' : 'Show room labels'}
          >
            <i className={`fa-solid ${labelsVisible ? 'fa-tags' : 'fa-eye-slash'} text-[11px]`}></i>
            <span>Labels</span>
          </button>
          {toggleFullscreen2d && (
            <button
              data-testid="fullscreen-toggle-btn"
              aria-label={fullscreen2d ? 'Exit Full Screen' : 'Full Screen'}
              aria-pressed={fullscreen2d}
              className={`btn btn-icon ${fullscreen2d ? 'active' : ''}`}
              onClick={toggleFullscreen2d}
              style={{
                border: 'none',
                background: fullscreen2d ? '#7c3aed' : 'transparent',
                color: fullscreen2d ? '#fff' : undefined,
                boxShadow: 'none',
              }}
              title={fullscreen2d ? 'Exit Full Screen (F)' : 'Lock Full Screen Frame (F)'}
            >
              <i className={`fa-solid ${fullscreen2d ? 'fa-compress' : 'fa-expand'} text-[11px]`}></i>
            </button>
          )}
          <button className={`btn ${fireActive ? 'active' : ''}`} onClick={toggleFire} style={{ border: 'none', background: 'transparent', boxShadow: 'none' }}>
            <i className="fa-solid fa-route text-[11px]"></i><span>Fire</span>
          </button>
          {simTime && (
            <div ref={timePopoverRef} className="relative">
              <button
                type="button"
                data-testid="time-clock-pill"
                className="btn h-[34px] px-2.5 flex items-center gap-1.5 font-mono text-[11px]"
                onClick={() => setTimeMenuOpen(o => !o)}
                title={`Simulated Time: ${simTime.formattedTime} (${simTime.phaseLabel})`}
              >
                <i className={`fa-solid ${phaseIcon} text-[11px]`} style={{ color: phaseColor }} />
                <span>{simTime.formattedTime}</span>
              </button>
              {timeMenuOpen && (
                <div
                  data-testid="time-popover"
                  className="absolute right-0 top-[42px] w-[268px] p-3 rounded-xl z-[140] border"
                  style={{
                    borderColor: 'var(--glass-border)',
                    background: 'rgba(18, 15, 14, 0.96)',
                    backdropFilter: 'blur(20px)',
                    WebkitBackdropFilter: 'blur(20px)',
                    boxShadow: '0 20px 48px rgba(0, 0, 0, 0.72)',
                  }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-[12px] font-mono font-bold" style={{ color: 'var(--charcoal)' }}>
                        {simTime.formattedTime} · {simTime.phaseLabel}
                      </div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        Day {simTime.dayCount} · {simTime.isNightShiftHours ? 'Night Shift Active' : 'Day Shift Active'}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="time-pause-btn"
                      className="btn btn-icon"
                      onClick={() => onToggleTimePause?.()}
                      title={simTime.paused ? 'Resume Simulation Clock' : 'Pause Simulation Clock'}
                    >
                      <i className={`fa-solid ${simTime.paused ? 'fa-play' : 'fa-pause'} text-[10px]`} />
                    </button>
                  </div>
                  <input
                    data-testid="time-scrubber"
                    type="range"
                    min={0}
                    max={1439}
                    step={5}
                    value={Math.floor(simTime.minutesOfDay)}
                    onChange={(e) => onSetTimeMinutes?.(Number(e.target.value))}
                    className="w-full accent-[#D4622B] cursor-pointer mb-2.5"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    {DAY_PHASE_PRESETS.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`phase-preset-${p.id}`}
                        onClick={() => onSetDayPhase?.(p.id)}
                        className="px-2 py-1 rounded-md text-[10px] font-semibold border transition-all text-center"
                        style={{
                          borderColor: simTime.phase === p.id ? p.badgeColor : 'var(--line-soft)',
                          background: simTime.phase === p.id ? 'rgba(255,255,255,0.09)' : 'var(--surface-2)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        {p.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <button className="btn btn-primary" onClick={openExport}><i className="fa-solid fa-file-arrow-down text-[11px]"></i><span>Export</span></button>
          <button className="btn btn-icon" onClick={openHelp}><i className="fa-solid fa-keyboard text-[11px]"></i></button>
          <button className="btn btn-icon" onClick={openSettings} title="Settings"><i className="fa-solid fa-gear text-[11px]"></i></button>
        </div>
      </div>

      {desktopMode && (
        <div className="glass-chip window-controls-group" data-no-drag="true">
          <button
            type="button"
            data-testid="win-minimize-btn"
            aria-label="Minimize window"
            title="Minimize"
            className="win-ctrl-btn"
            onClick={() => void minimizeDesktopWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M1.5 5.25H8.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="win-maximize-btn"
            aria-label={windowMaximized ? 'Restore window' : 'Maximize window'}
            title={windowMaximized ? 'Restore' : 'Maximize'}
            className="win-ctrl-btn"
            onClick={() => void toggleMaximizeDesktopWindow()}
          >
            {windowMaximized ? (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect x="2.75" y="1.25" width="6" height="6" rx="0.8" stroke="currentColor" strokeWidth="1.15" />
                <path d="M1.25 3.25V8.15C1.25 8.48 1.52 8.75 1.85 8.75H6.75" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect x="1.5" y="1.5" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            )}
          </button>
          <button
            type="button"
            data-testid="win-close-btn"
            aria-label="Close window"
            title="Close"
            className="win-ctrl-btn win-ctrl-btn-close"
            onClick={() => void closeDesktopWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M2 2L8 8M8 2L2 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </header>
  );
};