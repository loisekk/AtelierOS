import React, { useState, useRef, useEffect } from 'react';
import { DAY_PHASE_PRESETS, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import type { CeoVoiceState, VoiceLanguageHint } from '../hooks/useVoice';
import {
  fetchUsageSummary,
  refreshUsageQuotas,
  type UsageSummaryResponse,
} from '../../../platform/orchestration';
import { formatRssBytes } from '../../../platform/runtimeSupervisor';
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
  openDispatch?: () => void;
  isListening: boolean;
  toggleListening: () => void;
  voiceState?: CeoVoiceState;
  voiceTranscript?: string;
  voiceReply?: string;
  voiceError?: string | null;
  voiceLanguageHint?: VoiceLanguageHint;
  onVoiceLanguageChange?: (lang: VoiceLanguageHint) => void;
  onVoiceCancel?: () => void;
  onVoiceStopPlayback?: () => void;
  onVoiceRetry?: () => void;
  onVoiceSubmitText?: (text: string) => void;
  ceoProviderLabel?: string;
  liveSessionsCount?: number;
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
}> = ({ view, viewMode, setView, brandColor, setBrandColor, toggleFire, fireActive, openExport, openHelp, openSettings, isListening, toggleListening, voiceState = 'idle', voiceTranscript = '', voiceReply = '', voiceError = null, voiceLanguageHint = 'hi-en', onVoiceLanguageChange, onVoiceCancel, onVoiceStopPlayback, onVoiceRetry, onVoiceSubmitText, ceoProviderLabel = 'CEO Gateway', liveSessionsCount = 0, labelsVisible, toggleLabels, fullscreen2d = false, toggleFullscreen2d, simTime, onToggleTimePause, onSetTimeMinutes, onSetDayPhase, ceoViewActive = false, onToggleCeoView }) => {
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [voicePopoverOpen, setVoicePopoverOpen] = useState(false);
  const [voiceTextInput, setVoiceTextInput] = useState('');
  const [usagePopoverOpen, setUsagePopoverOpen] = useState(false);
  const [usageSummary, setUsageSummary] = useState<UsageSummaryResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [windowMaximized, setWindowMaximized] = useState(true);
  const desktopMode = isTauriDesktop();
  const timePopoverRef = useRef<HTMLDivElement>(null);
  const voicePopoverRef = useRef<HTMLDivElement>(null);
  const usagePopoverRef = useRef<HTMLDivElement>(null);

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
    if (!timeMenuOpen && !voicePopoverOpen && !usagePopoverOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (timeMenuOpen && timePopoverRef.current && !timePopoverRef.current.contains(e.target as Node)) {
        setTimeMenuOpen(false);
      }
      if (voicePopoverOpen && voicePopoverRef.current && !voicePopoverRef.current.contains(e.target as Node)) {
        setVoicePopoverOpen(false);
      }
      if (usagePopoverOpen && usagePopoverRef.current && !usagePopoverRef.current.contains(e.target as Node)) {
        setUsagePopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [timeMenuOpen, voicePopoverOpen, usagePopoverOpen]);

  const loadUsageSummaryLazy = async (forceRefresh = false) => {
    if (!desktopMode) return;
    setUsageLoading(true);
    setUsageError(null);
    try {
      if (forceRefresh) {
        await refreshUsageQuotas(true);
      }
      const summary = await fetchUsageSummary();
      if (summary) setUsageSummary(summary);
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : String(err));
    } finally {
      setUsageLoading(false);
    }
  };

  const voiceLabelMap: Record<CeoVoiceState, string> = {
    idle: 'Speak',
    requesting_microphone: 'Mic…',
    listening: 'Listening…',
    transcribing: 'Transcribing…',
    thinking: 'Thinking…',
    delegating: 'Delegating…',
    speaking: 'Speaking…',
    interrupted: 'Stopped',
    error: 'Voice Error',
  };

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
        <div className="glass-chip relative" ref={voicePopoverRef}>
          <button
            type="button"
            data-testid="speak-btn"
            className={`btn whitespace-nowrap ${isListening ? 'active' : ''}`}
            style={{
              border: 'none',
              background: isListening
                ? 'var(--danger)'
                : voiceState === 'speaking'
                  ? 'rgba(124, 58, 237, 0.35)'
                  : 'transparent',
              color: isListening ? 'white' : 'var(--charcoal)',
              boxShadow: isListening ? '0 4px 12px rgba(220, 38, 38, 0.3)' : 'none',
            }}
            onClick={() => {
              toggleListening();
              setVoicePopoverOpen(true);
            }}
            title={`CEO Voice (${ceoProviderLabel})`}
          >
            <i className={`fa-solid ${isListening ? 'fa-wave-square' : voiceState === 'speaking' ? 'fa-volume-high' : 'fa-microphone'} text-[11px]`}></i>
            <span>{voiceLabelMap[voiceState]}</span>
          </button>
          <button
            type="button"
            data-testid="speak-drawer-toggle-btn"
            aria-label="Toggle CEO Voice drawer"
            className="btn btn-icon px-1.5"
            style={{ border: 'none', background: 'transparent', color: 'var(--charcoal-3)' }}
            onClick={() => setVoicePopoverOpen((v) => !v)}
          >
            <i className={`fa-solid fa-chevron-${voicePopoverOpen ? 'up' : 'down'} text-[9px]`} />
          </button>

          {voicePopoverOpen && (
            <div
              data-testid="ceo-voice-popover"
              className="fixed left-4 top-[58px] w-[340px] rounded-xl p-3 border z-50 text-xs space-y-2"
              style={{
                borderColor: 'var(--line)',
                background: 'rgba(18, 15, 14, 0.96)',
                backdropFilter: 'blur(20px)',
                boxShadow: '0 20px 48px rgba(0, 0, 0, 0.72)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                    CEO Voice Session · {voiceLabelMap[voiceState]}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                    Model: {ceoProviderLabel} · Raw audio never stored
                  </div>
                </div>
                {onVoiceLanguageChange && (
                  <select
                    data-testid="voice-language-select"
                    value={voiceLanguageHint}
                    onChange={(e) => onVoiceLanguageChange(e.target.value as VoiceLanguageHint)}
                    className="rounded px-1.5 py-0.5 text-[10px] border bg-[#141110]"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                  >
                    <option value="hi-en">Hinglish / Auto</option>
                    <option value="en">English</option>
                    <option value="hi">Hindi</option>
                  </select>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={toggleListening}
                  className="btn text-[10.5px] py-1 px-2"
                >
                  {isListening ? 'Stop Recording' : 'Start Mic'}
                </button>
                {voiceState === 'speaking' && onVoiceStopPlayback && (
                  <button type="button" onClick={onVoiceStopPlayback} className="btn text-[10.5px] py-1 px-2">
                    Stop Audio
                  </button>
                )}
                {(voiceState === 'listening' || voiceState === 'thinking' || voiceState === 'delegating' || voiceState === 'transcribing') &&
                  onVoiceCancel && (
                    <button type="button" onClick={onVoiceCancel} className="btn text-[10.5px] py-1 px-2">
                      Cancel Turn
                    </button>
                  )}
                {voiceState === 'error' && onVoiceRetry && (
                  <button type="button" onClick={onVoiceRetry} className="btn text-[10.5px] py-1 px-2">
                    Retry
                  </button>
                )}
              </div>

              {voiceTranscript && (
                <div className="rounded p-2 text-[11px]" style={{ background: 'rgba(255,255,255,0.04)', color: 'var(--charcoal-2)' }}>
                  <div className="text-[9.5px] uppercase opacity-70">You said</div>
                  <div>{voiceTranscript}</div>
                </div>
              )}

              {voiceReply && (
                <div
                  className="rounded p-2 text-[11px] max-h-28 overflow-y-auto scroll-thin"
                  style={{ background: 'rgba(124, 58, 237, 0.12)', border: '1px solid rgba(124, 58, 237, 0.3)', color: 'var(--charcoal)' }}
                >
                  <div className="text-[9.5px] uppercase opacity-75">CEO response</div>
                  <div>{voiceReply}</div>
                </div>
              )}

              {voiceError && (
                <div className="rounded p-2 text-[10.5px]" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5' }}>
                  {voiceError}
                </div>
              )}

              {onVoiceSubmitText && (
                <form
                  className="flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!voiceTextInput.trim()) return;
                    onVoiceSubmitText(voiceTextInput.trim());
                    setVoiceTextInput('');
                  }}
                >
                  <input
                    type="text"
                    data-testid="voice-text-fallback"
                    value={voiceTextInput}
                    onChange={(e) => setVoiceTextInput(e.target.value)}
                    placeholder="Speak or type to CEO…"
                    className="flex-1 rounded px-2 py-1 text-[11px] border bg-[#141110]"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                  />
                  <button type="submit" className="btn btn-primary text-[10.5px] py-1 px-2">
                    Send
                  </button>
                </form>
              )}
            </div>
          )}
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
          <div className="relative" ref={usagePopoverRef}>
            <button
              type="button"
              data-testid="topbar-usage-btn"
              className="btn whitespace-nowrap"
              onClick={() => {
                const next = !usagePopoverOpen;
                setUsagePopoverOpen(next);
                if (next) void loadUsageSummaryLazy(false);
              }}
              title="Usage, Quotas & Active Coding CLI Sessions"
            >
              <i className="fa-solid fa-gauge-high text-[10px]" style={{ color: liveSessionsCount > 0 ? '#86efac' : 'var(--charcoal-3)' }} />
              <span>{liveSessionsCount > 0 ? `${liveSessionsCount} CLI` : 'Usage'}</span>
            </button>
            {usagePopoverOpen && (
              <div
                data-testid="topbar-usage-popover"
                className="fixed right-4 top-[58px] w-[340px] rounded-xl p-3 border z-50 text-xs space-y-2.5"
                style={{
                  borderColor: 'var(--line)',
                  background: 'rgba(18, 15, 14, 0.96)',
                  backdropFilter: 'blur(20px)',
                  boxShadow: '0 20px 48px rgba(0, 0, 0, 0.72)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                      Usage &amp; Quota Telemetry
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                      {usageSummary?.generatedAt ? `Updated ${usageSummary.generatedAt}` : 'Lazy read-only snapshot'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="usage-refresh-btn"
                    disabled={!desktopMode || usageLoading}
                    onClick={() => void loadUsageSummaryLazy(true)}
                    className="btn text-[10px] py-1 px-2 disabled:opacity-40"
                  >
                    {usageLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                </div>

                {usageError && (
                  <div className="rounded p-2 text-[10.5px]" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5' }}>
                    {usageError}
                  </div>
                )}

                {usageSummary ? (
                  <div className="space-y-2 max-h-72 overflow-y-auto scroll-thin pr-1">
                    <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.03)' }}>
                      <div className="text-[10px] font-semibold uppercase" style={{ color: 'var(--charcoal-3)' }}>
                        AtelierOS Gateway Consumption
                      </div>
                      <div className="flex justify-between mt-1">
                        <span>Tokens (reported)</span>
                        <span className="font-mono">
                          {usageSummary.gatewayUsage.hasReportedTokens
                            ? (usageSummary.gatewayUsage.totalTokens ?? 0).toLocaleString()
                            : 'Unknown'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Spend</span>
                        <span className="font-mono">
                          {usageSummary.gatewayUsage.hasReportedCost && usageSummary.gatewayUsage.spendUsd !== null
                            ? `$${usageSummary.gatewayUsage.spendUsd.toFixed(4)}`
                            : 'Unknown'}
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                        <span>Official Account Credits</span>
                        <span className="font-mono">{usageSummary.gatewayUsage.accountCreditsRemaining}</span>
                      </div>
                    </div>

                    <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.03)' }}>
                      <div className="text-[10px] font-semibold uppercase" style={{ color: 'var(--charcoal-3)' }}>
                        External CLI Quotas &amp; Sessions
                      </div>
                      {Object.values(usageSummary.cliProviders).length === 0 ? (
                        <div className="text-[10.5px] mt-1" style={{ color: 'var(--charcoal-3)' }}>
                          Click Refresh to probe installed CLI quota sources cleanly.
                        </div>
                      ) : (
                        Object.values(usageSummary.cliProviders).map((cli) => (
                          <div key={cli.providerKey} className="mt-1.5 pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                            <div className="flex justify-between font-medium">
                              <span>{cli.displayName}</span>
                              <span className="font-mono text-[10px]">
                                {cli.accountQuota.available
                                  ? cli.accountQuota.remainingLabel
                                  : cli.sessionConsumption.totalTokens != null
                                    ? `${cli.sessionConsumption.totalTokens} tok · Quota Unknown`
                                    : cli.accountQuota.remainingLabel}
                              </span>
                            </div>
                            <div className="text-[9.5px] flex justify-between" style={{ color: 'var(--charcoal-3)' }}>
                              <span>{cli.freshnessStatus}{cli.version ? ` · v${cli.version}` : ''}</span>
                              {cli.accountQuota.resetAt && <span>Reset {cli.accountQuota.resetAt}</span>}
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {usageSummary.activeTerminals.length > 0 && (
                      <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.03)' }}>
                        <div className="text-[10px] font-semibold uppercase" style={{ color: 'var(--charcoal-3)' }}>
                          Active Terminal Trees ({usageSummary.activeTerminals.length})
                        </div>
                        {usageSummary.activeTerminals.map((t) => (
                          <div key={t.sessionId} className="mt-1 flex justify-between text-[10.5px]">
                            <span className="truncate">
                              {t.detectedCli ? `${t.detectedCli} (${t.executionModeLabel})` : `${t.adapterId} (${t.executionModeLabel})`}
                            </span>
                            <span className="font-mono shrink-0">{formatRssBytes(t.totalRssBytes)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    {desktopMode
                      ? 'Click Refresh to query documented read-only CLI telemetry and Gateway ledger.'
                      : 'Usage telemetry requires the native AtelierOS desktop runtime.'}
                  </div>
                )}
              </div>
            )}
          </div>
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