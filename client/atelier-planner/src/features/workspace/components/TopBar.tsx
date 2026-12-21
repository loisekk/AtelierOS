import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { DAY_PHASE_PRESETS, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import type { CeoVoiceState, VoiceLanguageHint } from '../hooks/useVoice';
import {
  fetchUsageSummary,
  refreshUsageQuotas,
  type UsageSummaryResponse,
} from '../../../platform/orchestration';
import type {
  AgentSessionRecord,
  RuntimeInstallation,
  SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import { VoiceSettingsPanel } from './VoiceSettingsPanel';
import { UsagePopover } from './UsagePopover';
import { ActiveSessionsPopover } from './ActiveSessionsPopover';
import type { VoicePreferences } from '../voice/voicePreferences';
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
  openHelp: () => void;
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
  voicePrefs?: VoicePreferences;
  onUpdateVoicePrefs?: (patch: Partial<VoicePreferences>) => void;
  pendingTranscript?: string | null;
  onConfirmPendingTranscript?: (editedText?: string) => void;
  onDiscardPendingTranscript?: () => void;
  onDismissVoiceError?: () => void;
  openAiProviderAvailable?: boolean;
  onPlayPreviewAudio?: (audioBase64: string, mimeType: string, fallbackText?: string) => Promise<void> | void;
  onNotify?: (msg: string) => void;
  ceoProviderLabel?: string;
  liveSessionsCount?: number;
  liveSessions?: SupervisedSessionInfo[];
  persistedSessions?: AgentSessionRecord[];
  onSelectSession?: (session: {
    sessionId: string;
    agentId?: string;
    adapter: string;
    transportMode: string;
  }) => void;
  onOpenTerminals?: () => void;
  runtimeInstallations?: RuntimeInstallation[];
  onEnsureCliProbe?: () => void;
  labelsVisible: boolean;
  toggleLabels: () => void;
  onStartMeeting?: () => void;
  fullscreen2d?: boolean;
  toggleFullscreen2d?: () => void;
  simTime?: SimulationTimeState;
  onToggleTimePause?: () => void;
  onSetTimeMinutes?: (minutes: number) => void;
  onSetDayPhase?: (phase: DayPhaseId) => void;
  ceoViewActive?: boolean;
  onToggleCeoView?: () => void;
}> = ({ view, viewMode, setView, openHelp, openSettings, isListening, toggleListening, voiceState = 'idle', voiceTranscript = '', voiceReply = '', voiceError = null, voiceLanguageHint = 'hi-en', onVoiceLanguageChange, onVoiceCancel, onVoiceStopPlayback, onVoiceRetry, onVoiceSubmitText, voicePrefs, onUpdateVoicePrefs, pendingTranscript = null, onConfirmPendingTranscript, onDiscardPendingTranscript, onDismissVoiceError, openAiProviderAvailable = false, onPlayPreviewAudio, onNotify, ceoProviderLabel = 'CEO Gateway', liveSessionsCount = 0, liveSessions = [], persistedSessions = [], onSelectSession, onOpenTerminals, runtimeInstallations = [], onEnsureCliProbe, labelsVisible, toggleLabels, onStartMeeting, fullscreen2d = false, toggleFullscreen2d, simTime, onToggleTimePause, onSetTimeMinutes, onSetDayPhase, ceoViewActive = false, onToggleCeoView }) => {
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [voicePopoverOpen, setVoicePopoverOpen] = useState(false);
  const [sessionsPopoverOpen, setSessionsPopoverOpen] = useState(false);
  const [showVoiceSetup, setShowVoiceSetup] = useState(false);
  const [voiceTextInput, setVoiceTextInput] = useState('');
  const [pendingEdits, setPendingEdits] = useState<{ base: string; text: string } | null>(null);
  const pendingDraft =
    pendingTranscript === null
      ? ''
      : pendingEdits?.base === pendingTranscript
        ? pendingEdits.text
        : pendingTranscript;
  const [usagePopoverOpen, setUsagePopoverOpen] = useState(false);
  const [usageSummary, setUsageSummary] = useState<UsageSummaryResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const lastUsageFetchRef = useRef<number>(0);
  const [windowMaximized, setWindowMaximized] = useState(true);
  const desktopMode = isTauriDesktop();
  const timePopoverRef = useRef<HTMLDivElement>(null);
  const timePanelRef = useRef<HTMLDivElement>(null);
  const voicePopoverRef = useRef<HTMLDivElement>(null);
  const voicePanelRef = useRef<HTMLDivElement>(null);
  const [timeCoords, setTimeCoords] = useState<{ top: number; right: number }>({ top: 58, right: 16 });
  const [voiceCoords, setVoiceCoords] = useState<{ top: number; left: number }>({ top: 58, left: 16 });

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

  useLayoutEffect(() => {
    if (!timeMenuOpen && !voicePopoverOpen) return;
    const update = () => {
      if (timeMenuOpen && timePopoverRef.current) {
        const rect = timePopoverRef.current.getBoundingClientRect();
        setTimeCoords({
          top: Math.min(window.innerHeight - 120, Math.round(rect.bottom + 8)),
          right: Math.max(12, Math.round(window.innerWidth - rect.right)),
        });
      }
      if (voicePopoverOpen && voicePopoverRef.current) {
        const rect = voicePopoverRef.current.getBoundingClientRect();
        setVoiceCoords({
          top: Math.min(window.innerHeight - 120, Math.round(rect.bottom + 8)),
          left: Math.max(12, Math.min(window.innerWidth - 404, Math.round(rect.left))),
        });
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [timeMenuOpen, voicePopoverOpen]);

  useEffect(() => {
    if (!timeMenuOpen && !voicePopoverOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        timeMenuOpen &&
        !timePopoverRef.current?.contains(target) &&
        !timePanelRef.current?.contains(target)
      ) {
        setTimeMenuOpen(false);
      }
      if (
        voicePopoverOpen &&
        !voicePopoverRef.current?.contains(target) &&
        !voicePanelRef.current?.contains(target)
      ) {
        setVoicePopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTimeMenuOpen(false);
        setVoicePopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [timeMenuOpen, voicePopoverOpen]);

  const loadUsageSummaryLazy = async (forceRefresh = false) => {
    if (!desktopMode) return;
    if (!forceRefresh && Date.now() - lastUsageFetchRef.current < 60_000 && usageSummary) {
      return;
    }
    setUsageLoading(true);
    setUsageError(null);
    try {
      if (forceRefresh) {
        await refreshUsageQuotas(true);
      }
      const summary = await fetchUsageSummary();
      if (summary) {
        setUsageSummary(summary);
        lastUsageFetchRef.current = Date.now();
      }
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

          {voicePopoverOpen &&
            createPortal(
              <div
                ref={voicePanelRef}
                data-testid="ceo-voice-popover"
                className="fixed w-[390px] max-w-[92vw] max-h-[82vh] overflow-y-auto scroll-thin rounded-xl p-3 border text-xs space-y-2.5"
                style={{
                  top: `${voiceCoords.top}px`,
                  left: `${voiceCoords.left}px`,
                  zIndex: 1200,
                  borderColor: 'var(--line)',
                  background: 'rgba(18, 15, 14, 0.98)',
                  boxShadow: '0 20px 48px rgba(0, 0, 0, 0.78)',
                }}
              >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                    Atlas Voice Session · {voiceLabelMap[voiceState]}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                    STT: {voicePrefs?.sttMode ?? 'auto'} · TTS: {voicePrefs?.ttsMode ?? 'disabled'} · Brain: {ceoProviderLabel}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {voicePrefs && onUpdateVoicePrefs && (
                    <button
                      type="button"
                      data-testid="voice-setup-toggle-btn"
                      onClick={() => setShowVoiceSetup((v) => !v)}
                      className="btn text-[10px] py-0.5 px-2"
                    >
                      <i className="fa-solid fa-sliders text-[9px]" />
                      {showVoiceSetup ? 'Hide Setup' : 'Voice Setup'}
                    </button>
                  )}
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

              {pendingTranscript !== null && onConfirmPendingTranscript && (
                <div
                  data-testid="voice-confirm-transcript-box"
                  className="rounded-lg p-2 border space-y-1.5"
                  style={{ borderColor: 'var(--accent)', background: 'rgba(212, 98, 43, 0.1)' }}
                >
                  <div className="text-[10px] font-semibold" style={{ color: '#fed7aa' }}>
                    Review recognized command before Atlas acts:
                  </div>
                  <input
                    type="text"
                    data-testid="voice-pending-transcript-input"
                    value={pendingDraft}
                    onChange={(e) => setPendingEdits({ base: pendingTranscript, text: e.target.value })}
                    className="w-full rounded px-2 py-1 text-[11px] border bg-[#141110]"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="voice-pending-send-btn"
                      onClick={() => onConfirmPendingTranscript(pendingDraft)}
                      className="btn btn-primary text-[10px] py-0.5 px-2"
                    >
                      Confirm &amp; Send
                    </button>
                    {onDiscardPendingTranscript && (
                      <button
                        type="button"
                        data-testid="voice-pending-discard-btn"
                        onClick={onDiscardPendingTranscript}
                        className="btn text-[10px] py-0.5 px-2"
                      >
                        Discard
                      </button>
                    )}
                  </div>
                </div>
              )}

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
                  <div className="text-[9.5px] uppercase opacity-75">Atlas response</div>
                  <div>{voiceReply}</div>
                </div>
              )}

              {voiceError && (
                <div
                  data-testid="voice-error-banner"
                  className="rounded p-2 text-[10.5px] space-y-1.5 border"
                  style={{ background: 'rgba(239, 68, 68, 0.12)', borderColor: 'rgba(239, 68, 68, 0.35)', color: '#fca5a5' }}
                >
                  <div>{voiceError}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {onUpdateVoicePrefs && (
                      <button
                        type="button"
                        data-testid="voice-fallback-text-btn"
                        onClick={() => {
                          onUpdateVoicePrefs({ sttMode: 'text_only' });
                          onDismissVoiceError?.();
                        }}
                        className="btn text-[10px] py-0.5 px-2"
                      >
                        Use Text Only
                      </button>
                    )}
                    {onDismissVoiceError && (
                      <button
                        type="button"
                        data-testid="voice-dismiss-error-btn"
                        onClick={onDismissVoiceError}
                        className="btn text-[10px] py-0.5 px-2"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              )}

              {showVoiceSetup && voicePrefs && onUpdateVoicePrefs && (
                <div className="pt-1 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <VoiceSettingsPanel
                    compact
                    prefs={voicePrefs}
                    onUpdatePrefs={onUpdateVoicePrefs}
                    openAiProviderAvailable={openAiProviderAvailable}
                    onPlayPreviewAudio={onPlayPreviewAudio}
                    onNotify={onNotify}
                  />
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
                    placeholder="Speak or type to Atlas…"
                    className="flex-1 rounded px-2 py-1 text-[11px] border bg-[#141110]"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                  />
                  <button type="submit" className="btn btn-primary text-[10.5px] py-1 px-2">
                    Send
                  </button>
                </form>
              )}
              </div>,
              document.body,
            )}
        </div>

        <div className="glass-chip">
          {onStartMeeting && (
            <button
              type="button"
              data-testid="topbar-standup-btn"
              onClick={onStartMeeting}
              className="whitespace-nowrap"
              style={{
                padding: '5px 9px',
                border: 'none',
                background: 'transparent',
                color: '#fb923c',
                fontSize: '11px',
                borderRadius: '7px',
                cursor: 'pointer',
                fontWeight: 600,
                transition: 'all 0.2s',
              }}
              title="Gather team in the Meeting Room for standup"
            >
              <i className="fa-solid fa-users text-[10px]"></i> Start Standup
            </button>
          )}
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
            title={labelsVisible ? 'Hide room labels (agent labels stay visible)' : 'Show room labels (agent labels stay visible)'}
          >
            <i className={`fa-solid ${labelsVisible ? 'fa-tags' : 'fa-eye-slash'} text-[11px]`}></i>
            <span>Room Labels</span>
          </button>
          {toggleFullscreen2d && (
            <button
              data-testid="fullscreen-toggle-btn"
              aria-label={fullscreen2d ? 'Exit Focus Mode' : 'Immersive Office Focus'}
              aria-pressed={fullscreen2d}
              className={`btn btn-icon ${fullscreen2d ? 'active' : ''}`}
              onClick={toggleFullscreen2d}
              style={{
                border: 'none',
                background: fullscreen2d ? '#7c3aed' : 'transparent',
                color: fullscreen2d ? '#fff' : undefined,
                boxShadow: 'none',
              }}
              title={fullscreen2d ? 'Exit Focus Mode (F / Esc)' : 'Immersive Office Focus (F)'}
            >
              <i className={`fa-solid ${fullscreen2d ? 'fa-compress' : 'fa-expand'} text-[11px]`}></i>
            </button>
          )}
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
              {timeMenuOpen &&
                createPortal(
                  <div
                    ref={timePanelRef}
                    data-testid="time-popover"
                    className="fixed w-[268px] p-3 rounded-xl border"
                    style={{
                      top: `${timeCoords.top}px`,
                      right: `${timeCoords.right}px`,
                      zIndex: 1200,
                      borderColor: 'var(--glass-border)',
                      background: 'rgba(18, 15, 14, 0.98)',
                      boxShadow: '0 20px 48px rgba(0, 0, 0, 0.78)',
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
                  </div>,
                  document.body,
                )}
            </div>
          )}
          <ActiveSessionsPopover
            desktopMode={desktopMode}
            liveSessions={liveSessions}
            persistedSessions={persistedSessions}
            open={sessionsPopoverOpen}
            onToggleOpen={() => {
              const next = !sessionsPopoverOpen;
              setSessionsPopoverOpen(next);
              if (next) {
                setUsagePopoverOpen(false);
                setTimeMenuOpen(false);
                setVoicePopoverOpen(false);
              }
            }}
            onClose={() => setSessionsPopoverOpen(false)}
            onSelectSession={(s) => onSelectSession?.(s)}
            onOpenTerminals={() => onOpenTerminals?.()}
          />
          <UsagePopover
            desktopMode={desktopMode}
            liveSessionsCount={liveSessionsCount}
            usageSummary={usageSummary}
            usageLoading={usageLoading}
            usageError={usageError}
            installations={runtimeInstallations}
            open={usagePopoverOpen}
            onToggleOpen={() => {
              const next = !usagePopoverOpen;
              setUsagePopoverOpen(next);
              if (next) {
                setSessionsPopoverOpen(false);
                setTimeMenuOpen(false);
                setVoicePopoverOpen(false);
                onEnsureCliProbe?.();
                void loadUsageSummaryLazy(false);
              }
            }}
            onRefresh={() => {
              onEnsureCliProbe?.();
              void loadUsageSummaryLazy(true);
            }}
          />
          <button
            type="button"
            data-testid="topbar-shortcuts-btn"
            className="btn btn-icon"
            onClick={openHelp}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (Ctrl+/ or ?)"
          >
            <i className="fa-solid fa-keyboard text-[11px]"></i>
          </button>
          <button
            type="button"
            data-testid="topbar-settings-btn"
            className="btn btn-icon"
            onClick={openSettings}
            aria-label="Settings"
            title="Settings"
          >
            <i className="fa-solid fa-gear text-[11px]"></i>
          </button>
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