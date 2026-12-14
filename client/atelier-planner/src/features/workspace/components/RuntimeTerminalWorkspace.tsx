import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  canonicalizeRuntimeWorkspace,
  fetchRuntimeCapabilities,
  formatIsolationBadge,
  getPersistedSessionHistory,
  interruptAcpRuntimeSession,
  interruptConptyTerminal,
  listPersistedRuntimeSessions,
  normalizeHarnessToAdapterId,
  pollAcpRuntimeEvents,
  pollConptyTerminalOutput,
  probeCliRuntimes,
  resizeConptyTerminal,
  sendAcpRuntimePrompt,
  startAcpRuntimeSession,
  startConptyTerminalSession,
  stopAcpRuntimeSession,
  terminateConptyTerminal,
  writeConptyTerminalInput,
  type AcpCapabilitiesEntry,
  type AcpNormalizedEvent,
  type AgentSessionRecord,
  type IsolationClass,
  type PersistedSessionHistoryResponse,
  type ProcessLifecycleState,
  type RuntimeInstallation,
} from '../../../platform/runtimeSupervisor';

export interface LinkedRuntimeAgent {
  id: string;
  name: string;
  harness?: string;
  model?: string;
}

interface RuntimeTerminalWorkspaceProps {
  open: boolean;
  onClose: () => void;
  linkedAgent: LinkedRuntimeAgent | null;
  onNotify: (msg: string) => void;
}

type WorkspaceTransportTab = 'conpty' | 'acp';

const MAX_EVENT_LOG_ITEMS = 120;

export const RuntimeTerminalWorkspace: React.FC<RuntimeTerminalWorkspaceProps> = ({
  open,
  onClose,
  linkedAgent,
  onNotify,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [transportTab, setTransportTab] = useState<WorkspaceTransportTab>('conpty');
  const [installations, setInstallations] = useState<RuntimeInstallation[]>([]);
  const [acpCaps, setAcpCaps] = useState<Record<string, AcpCapabilitiesEntry>>({});
  const [adapterId, setAdapterId] = useState<'opencode' | 'gemini_cli' | 'agy'>(() =>
    normalizeHarnessToAdapterId(linkedAgent?.harness),
  );
  const [workspaceRoot, setWorkspaceRoot] = useState('.');
  const [canonicalWorkspace, setCanonicalWorkspace] = useState<string | null>(null);
  const [sandboxRequested, setSandboxRequested] = useState(false);
  const [pureMode, setPureMode] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active ConPTY session state
  const [activePtySessionId, setActivePtySessionId] = useState<string | null>(null);
  const [ptyState, setPtyState] = useState<ProcessLifecycleState | 'idle'>('idle');
  const [ptyPid, setPtyPid] = useState<number | null>(null);
  const [ptyExitCode, setPtyExitCode] = useState<number | null>(null);
  const [ptyIsolation, setPtyIsolation] = useState<string>('host_supervised');
  const [viewingHistoricalId, setViewingHistoricalId] = useState<string | null>(null);

  // Active ACP session state
  const [activeAcpSessionId, setActiveAcpSessionId] = useState<string | null>(null);
  const [acpLiveActive, setAcpLiveActive] = useState(false);
  const [acpPromptInput, setAcpPromptInput] = useState('');
  const [acpSending, setAcpSending] = useState(false);
  const [acpEvents, setAcpEvents] = useState<AcpNormalizedEvent[]>([]);

  // Persisted history list + inspected history detail
  const [historyRows, setHistoryRows] = useState<AgentSessionRecord[]>([]);
  const [selectedHistory, setSelectedHistory] = useState<PersistedSessionHistoryResponse | null>(null);

  const terminalHostRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const activePtyIdRef = useRef<string | null>(null);
  const activePtyStateRef = useRef<ProcessLifecycleState | 'idle'>('idle');

  const effectiveAgentId = linkedAgent?.id ?? 'agent-workspace-console';
  const effectiveAgentName = linkedAgent?.name ?? 'Workspace Runtime';
  const linkedAgentFilterId = linkedAgent?.id ?? null;

  useEffect(() => {
    activePtyIdRef.current = activePtySessionId;
  }, [activePtySessionId]);

  useEffect(() => {
    activePtyStateRef.current = ptyState;
  }, [ptyState]);

  const currentInstallation = useMemo(
    () => installations.find((i) => i.adapterId === adapterId) ?? null,
    [installations, adapterId],
  );

  const currentCaps = acpCaps[adapterId]?.capabilities ?? null;
  const supportsCliSandbox =
    adapterId === 'agy' || adapterId === 'gemini_cli' || Boolean(currentCaps?.supports_cli_sandbox);

  const refreshHistory = useCallback(async () => {
    if (!desktopRuntime) return;
    try {
      const rows = await listPersistedRuntimeSessions(linkedAgentFilterId, 30);
      setHistoryRows(rows);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load persisted session history.');
    }
  }, [desktopRuntime, linkedAgentFilterId]);

  // Initial probe & history load when modal opens (cached binary discovery; zero sidecar boot)
  useEffect(() => {
    if (!open || !desktopRuntime) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await probeCliRuntimes(false);
        if (!cancelled) setInstallations(list);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'CLI discovery failed.');
        }
      }
      await refreshHistory();
    })();
    return () => {
      cancelled = true;
    };
  }, [open, desktopRuntime, refreshHistory]);

  // Mount xterm.js + FitAddon once modal & ConPTY host div exist
  useEffect(() => {
    if (!open || transportTab !== 'conpty' || !terminalHostRef.current) return;
    const container = terminalHostRef.current;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: '"JetBrains Mono", Consolas, monospace',
      scrollback: 5000,
      convertEol: false,
      theme: {
        background: '#110e0d',
        foreground: '#f5ede4',
        cursor: '#d4622b',
        cursorAccent: '#141110',
        selectionBackground: 'rgba(212, 98, 43, 0.35)',
        black: '#1e1816',
        red: '#f87171',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#38bdf8',
        white: '#f5ede4',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    term.writeln(
      `\x1b[38;5;208m[AtelierOS Runtime Terminal]\x1b[0m Agent: ${effectiveAgentName} (${adapterId})`,
    );
    if (!desktopRuntime) {
      term.writeln(
        '\x1b[33mBrowser preview mode — native Win32 ConPTY execution is active in AtelierOS Desktop builds.\x1b[0m',
      );
    }

    const dataDisposable = term.onData((text) => {
      const sid = activePtyIdRef.current;
      const st = activePtyStateRef.current;
      if (!sid || (st !== 'running' && st !== 'starting')) return;
      void writeConptyTerminalInput(sid, text, false).catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to write terminal input.');
      });
    });

    const observer = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        const sid = activePtyIdRef.current;
        if (sid && activePtyStateRef.current === 'running' && term.cols > 0 && term.rows > 0) {
          void resizeConptyTerminal(sid, term.cols, term.rows);
        }
      } catch {
        // Ignore transient resize during modal close transition
      }
    });
    observer.observe(container);

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    return () => {
      observer.disconnect();
      dataDisposable.dispose();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [open, transportTab, desktopRuntime, effectiveAgentName, adapterId]);

  // Bounded ConPTY output pump (~120ms coalescing; writes straight to xterm buffer without React re-renders)
  useEffect(() => {
    if (!open || !desktopRuntime || !activePtySessionId) return;
    let cancelled = false;
    let seq = 0;
    let timerId: number | null = null;

    const pump = async () => {
      if (cancelled) return;
      try {
        const page = await pollConptyTerminalOutput(activePtySessionId, seq, 100);
        if (cancelled) return;
        for (const chunk of page.chunks) {
          seq = Math.max(seq, chunk.seq);
          if (chunk.data) {
            xtermRef.current?.write(chunk.data);
          }
        }
        setPtyState(page.state);
        setPtyExitCode(page.exitCode);

        const isTerminal =
          page.state === 'exited' || page.state === 'terminated' || page.state === 'failed';
        if (isTerminal) {
          xtermRef.current?.writeln(
            `\r\n\x1b[90m[Process ${page.state}${page.exitCode !== null ? ` · exit=${page.exitCode}` : ''}]\x1b[0m`,
          );
          void refreshHistory();
          return;
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'ConPTY stream error.');
          return;
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(() => void pump(), 120);
      }
    };

    void pump();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, desktopRuntime, activePtySessionId, refreshHistory]);

  // ACP structured event pump
  useEffect(() => {
    if (!open || !desktopRuntime || !activeAcpSessionId || !acpLiveActive) return;
    let cancelled = false;
    let cursor = 0;
    let timerId: number | null = null;

    const pump = async () => {
      if (cancelled) return;
      try {
        const res = await pollAcpRuntimeEvents(activeAcpSessionId, cursor);
        if (cancelled) return;
        cursor = res.nextCursor;
        if (res.events.length > 0) {
          setAcpEvents((prev) => [...prev, ...res.events].slice(-MAX_EVENT_LOG_ITEMS));
        }
        if (!res.liveActive) {
          setAcpLiveActive(false);
          void refreshHistory();
          return;
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'ACP event poll failed.');
          setAcpLiveActive(false);
          return;
        }
      }
      if (!cancelled) {
        timerId = window.setTimeout(() => void pump(), 220);
      }
    };

    void pump();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, desktopRuntime, activeAcpSessionId, acpLiveActive, refreshHistory]);

  const verifyWorkspace = async (): Promise<string | null> => {
    try {
      const canon = await canonicalizeRuntimeWorkspace(workspaceRoot);
      setCanonicalWorkspace(canon.workspaceRoot);
      setErrorMsg(null);
      return canon.workspaceRoot;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid workspace root.');
      return null;
    }
  };

  const handleStartConpty = async () => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    setViewingHistoricalId(null);
    setSelectedHistory(null);
    setLaunching(true);
    try {
      const canonWs = await verifyWorkspace();
      if (!canonWs) return;

      fitAddonRef.current?.fit();
      const cols = Math.max(40, xtermRef.current?.cols ?? 110);
      const rows = Math.max(12, xtermRef.current?.rows ?? 28);
      const isolation: IsolationClass =
        sandboxRequested && supportsCliSandbox ? 'cli_sandbox' : 'host_supervised';
      const args: string[] = [];
      if (adapterId === 'opencode' && pureMode) {
        args.push('--pure');
      } else if ((adapterId === 'agy' || adapterId === 'gemini_cli') && isolation === 'cli_sandbox') {
        args.push('--sandbox');
      }

      const started = await startConptyTerminalSession({
        agentId: effectiveAgentId,
        agentName: effectiveAgentName,
        adapterId,
        workspaceRoot: canonWs,
        args,
        isolationClass: isolation,
        cols,
        rows,
      });

      xtermRef.current?.clear();
      xtermRef.current?.writeln(
        `\x1b[32m[ConPTY Started]\x1b[0m session=${started.sessionInfo.sessionId} pid=${started.sessionInfo.pid} isolation=${started.sessionInfo.isolationClass}`,
      );
      setActivePtySessionId(started.sessionInfo.sessionId);
      setPtyState(started.sessionInfo.state);
      setPtyPid(started.sessionInfo.pid);
      setPtyExitCode(started.sessionInfo.exitCode);
      setPtyIsolation(started.sessionInfo.isolationClass);
      void refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start ConPTY terminal session.';
      setErrorMsg(msg);
      onNotify(msg);
    } finally {
      setLaunching(false);
    }
  };

  const handleLoadCapabilitiesAndStartAcp = async () => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      const canonWs = await verifyWorkspace();
      if (!canonWs) return;

      const caps = await fetchRuntimeCapabilities();
      setAcpCaps(caps);

      const started = await startAcpRuntimeSession({
        agent_id: effectiveAgentId,
        agent_name: effectiveAgentName,
        adapter_id: adapterId,
        workspace_root: canonWs,
        protocol_mode: 'acp',
        model: linkedAgent?.model,
        sandbox_mode: sandboxRequested && supportsCliSandbox ? 'cli_sandbox' : 'host_supervised',
        pure_mode: pureMode,
      });
      const sid = String(started.sessionId ?? '');
      setActiveAcpSessionId(sid);
      setAcpLiveActive(true);
      setAcpEvents([]);
      onNotify(`ACP session ${sid} ready (${String(started.protocolMode ?? 'acp')}).`);
      void refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start ACP structured session.';
      setErrorMsg(msg);
      onNotify(msg);
    } finally {
      setLaunching(false);
    }
  };

  const handleSendAcpPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAcpSessionId || !acpPromptInput.trim()) return;
    setAcpSending(true);
    setErrorMsg(null);
    try {
      await sendAcpRuntimePrompt(activeAcpSessionId, acpPromptInput.trim(), false);
      setAcpPromptInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ACP prompt failed.');
    } finally {
      setAcpSending(false);
    }
  };

  const handleInspectHistory = async (sessionId: string) => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    try {
      const hist = await getPersistedSessionHistory(sessionId);
      setSelectedHistory(hist);
      setViewingHistoricalId(sessionId);
      setTransportTab('conpty');
      setActivePtySessionId(null);
      setPtyState('idle');
      setPtyPid(hist.session.processId);
      setPtyExitCode(hist.session.exitCode);
      setPtyIsolation(hist.session.isolationMode);

      if (xtermRef.current) {
        xtermRef.current.clear();
        xtermRef.current.writeln(
          `\x1b[35m[HISTORICAL TRANSCRIPT · NOT A LIVE PROCESS]\x1b[0m session=${hist.session.id} status=${hist.session.status}${hist.session.exitCode !== null ? ` exit=${hist.session.exitCode}` : ''}`,
        );
        if (hist.transcriptTruncated) {
          xtermRef.current.writeln('\x1b[33m[Showing bounded trailing 256 KiB of rotated transcript]\x1b[0m');
        }
        if (hist.transcriptText) {
          xtermRef.current.write(hist.transcriptText);
        } else {
          xtermRef.current.writeln(
            '\x1b[90m(No raw ConPTY byte transcript stored for this session; inspect persisted events below.)\x1b[0m',
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load persisted transcript.');
    }
  };

  if (!open) return null;

  return (
    <div
      data-testid="runtime-terminal-modal"
      className="export-modal open"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="export-sheet flex flex-col gap-3"
        style={{ width: 980, maxWidth: '94vw', height: '84vh', maxHeight: 740 }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-7 h-7 rounded-lg flex items-center justify-center border"
              style={{
                background: 'rgba(212, 98, 43, 0.16)',
                borderColor: 'rgba(212, 98, 43, 0.4)',
                color: '#fed7aa',
              }}
            >
              <i className="fa-solid fa-terminal text-[12px]" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-bold truncate" style={{ color: 'var(--charcoal)' }}>
                {effectiveAgentName} — Runtime &amp; Terminal Workspace
              </div>
              <div className="text-[10px] font-mono flex items-center gap-2 flex-wrap" style={{ color: 'var(--charcoal-3)' }}>
                <span>agent={effectiveAgentId}</span>
                <span>·</span>
                <span data-testid="isolation-truth-badge">{formatIsolationBadge(ptyIsolation)}</span>
                {ptyPid && (
                  <>
                    <span>·</span>
                    <span>pid={ptyPid}</span>
                  </>
                )}
                {viewingHistoricalId && (
                  <span style={{ color: '#c084fc' }}>· HISTORICAL VIEW (NOT LIVE)</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="tab-conpty-mode"
              className={`btn text-[10.5px] ${transportTab === 'conpty' ? 'btn-accent' : ''}`}
              onClick={() => setTransportTab('conpty')}
            >
              <i className="fa-solid fa-window-maximize text-[10px]" /> ConPTY Terminal
            </button>
            <button
              type="button"
              data-testid="tab-acp-mode"
              className={`btn text-[10.5px] ${transportTab === 'acp' ? 'btn-primary' : ''}`}
              onClick={() => setTransportTab('acp')}
            >
              <i className="fa-solid fa-code-branch text-[10px]" /> ACP Structured Protocol
            </button>
            <button type="button" className="btn btn-icon" onClick={onClose} title="Close Runtime Workspace">
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {/* Runtime Configuration Controls */}
        <div
          className="p-2.5 rounded-lg border grid grid-cols-1 md:grid-cols-12 gap-2 items-end"
          style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
        >
          <div className="md:col-span-3">
            <label className="text-[9.5px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
              CLI Adapter
            </label>
            <select
              data-testid="runtime-adapter-select"
              value={adapterId}
              onChange={(e) => setAdapterId(e.target.value as 'opencode' | 'gemini_cli' | 'agy')}
              className="w-full mt-1 px-2 py-1.5 rounded border text-[11px] font-mono"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--bg)' }}
            >
              <option value="opencode">OpenCode (opencode)</option>
              <option value="gemini_cli">Gemini CLI (gemini)</option>
              <option value="agy">Antigravity CLI (agy)</option>
            </select>
          </div>

          <div className="md:col-span-5">
            <label className="text-[9.5px] uppercase font-semibold flex items-center justify-between" style={{ color: 'var(--charcoal-3)' }}>
              <span>Workspace Root</span>
              {canonicalWorkspace && (
                <span className="text-[9px] font-mono truncate max-w-[180px]" style={{ color: 'var(--success)' }}>
                  Verified: {canonicalWorkspace}
                </span>
              )}
            </label>
            <input
              data-testid="runtime-workspace-input"
              type="text"
              value={workspaceRoot}
              onChange={(e) => setWorkspaceRoot(e.target.value)}
              placeholder="C:\\path\\to\\project"
              className="w-full mt-1 px-2 py-1.5 rounded border bg-transparent text-[11px] font-mono"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
            />
          </div>

          <div className="md:col-span-4 flex items-center justify-between gap-2 flex-wrap">
            <label className="flex items-center gap-1.5 text-[10px] font-mono cursor-pointer" style={{ color: supportsCliSandbox ? 'var(--charcoal-2)' : 'var(--charcoal-3)' }} title={supportsCliSandbox ? 'Activate native CLI --sandbox flag' : 'Selected adapter lacks native CLI sandbox flag'}>
              <input
                type="checkbox"
                checked={sandboxRequested && supportsCliSandbox}
                disabled={!supportsCliSandbox}
                onChange={(e) => setSandboxRequested(e.target.checked)}
              />
              <span>--sandbox</span>
            </label>

            {adapterId === 'opencode' && (
              <label className="flex items-center gap-1.5 text-[10px] font-mono cursor-pointer" style={{ color: 'var(--charcoal-2)' }} title="Skip slow global external MCP servers for isolated faster launch">
                <input
                  type="checkbox"
                  checked={pureMode}
                  onChange={(e) => setPureMode(e.target.checked)}
                />
                <span>--pure</span>
              </label>
            )}

            {transportTab === 'conpty' ? (
              <button
                type="button"
                data-testid="launch-conpty-btn"
                className="btn btn-accent text-[10.5px]"
                disabled={!desktopRuntime || launching || (currentInstallation !== null && currentInstallation.installationState !== 'ready')}
                onClick={() => void handleStartConpty()}
              >
                <i className="fa-solid fa-play text-[10px]" />
                {launching ? 'Starting...' : 'Start ConPTY'}
              </button>
            ) : (
              <button
                type="button"
                data-testid="launch-acp-btn"
                className="btn btn-accent text-[10.5px]"
                disabled={!desktopRuntime || launching || (currentInstallation !== null && currentInstallation.installationState !== 'ready')}
                onClick={() => void handleLoadCapabilitiesAndStartAcp()}
              >
                <i className="fa-solid fa-bolt text-[10px]" />
                {launching ? 'Connecting...' : 'Start ACP'}
              </button>
            )}
          </div>
        </div>

        {/* Installation & error diagnostics */}
        {currentInstallation && currentInstallation.installationState !== 'ready' && (
          <div
            data-testid="cli-not-installed-banner"
            className="p-2 rounded border text-[10.5px] font-mono"
            style={{
              background: 'rgba(245, 158, 11, 0.12)',
              borderColor: 'rgba(245, 158, 11, 0.35)',
              color: '#fde68a',
            }}
          >
            {currentInstallation.displayName} is {currentInstallation.installationState.replace('_', ' ')}.{' '}
            {currentInstallation.installHint}
          </div>
        )}
        {errorMsg && (
          <div
            className="p-2 rounded border text-[10.5px] font-mono"
            style={{
              background: 'rgba(239, 68, 68, 0.14)',
              borderColor: 'rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Main Split: Terminal/ACP Surface + Persisted History */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Left 8 cols: Active Transport Surface */}
          <div className="md:col-span-8 flex flex-col min-h-0 rounded-lg border overflow-hidden" style={{ borderColor: 'var(--line)', background: '#110e0d' }}>
            {transportTab === 'conpty' ? (
              <>
                <div className="px-2.5 py-1.5 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}>
                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{
                        background:
                          ptyState === 'running' || ptyState === 'starting'
                            ? '#34d399'
                            : ptyState === 'failed'
                              ? '#f87171'
                              : '#a89688',
                      }}
                    />
                    <span style={{ color: 'var(--charcoal)' }}>
                      ConPTY · {ptyState.toUpperCase()}
                      {ptyExitCode !== null ? ` (${ptyExitCode})` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      disabled={ptyState !== 'running'}
                      onClick={() => activePtySessionId && void interruptConptyTerminal(activePtySessionId)}
                      title="Send Ctrl+C interrupt signal"
                    >
                      Ctrl+C
                    </button>
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      disabled={ptyState !== 'running' && ptyState !== 'starting'}
                      style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.35)' }}
                      onClick={() => activePtySessionId && void terminateConptyTerminal(activePtySessionId, 400)}
                    >
                      Terminate
                    </button>
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      onClick={() => xtermRef.current?.clear()}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      onClick={() => xtermRef.current?.scrollToBottom()}
                    >
                      Bottom
                    </button>
                  </div>
                </div>
                <div ref={terminalHostRef} data-testid="xterm-conpty-container" className="flex-1 min-h-0 p-1.5" />
              </>
            ) : (
              <>
                <div className="px-2.5 py-1.5 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal)' }}>
                    ACP JSON-RPC (stdio pipes · separate from ConPTY){' '}
                    {activeAcpSessionId ? `· ${activeAcpSessionId}` : ''}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      disabled={!acpLiveActive || !activeAcpSessionId}
                      onClick={() => activeAcpSessionId && void interruptAcpRuntimeSession(activeAcpSessionId)}
                    >
                      Cancel Turn
                    </button>
                    <button
                      type="button"
                      className="btn text-[9.5px] py-1 px-2"
                      disabled={!acpLiveActive || !activeAcpSessionId}
                      style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.35)' }}
                      onClick={() => activeAcpSessionId && void stopAcpRuntimeSession(activeAcpSessionId)}
                    >
                      Stop ACP
                    </button>
                  </div>
                </div>

                {currentCaps && (
                  <div className="px-2.5 py-1 border-b flex items-center gap-1.5 flex-wrap text-[9px] font-mono" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                    <span>ACP:{currentCaps.supports_acp ? 'yes' : 'no'}</span>
                    <span>· Resume:{currentCaps.supports_session_resume ? 'yes' : 'no'}</span>
                    <span>· Cancel:{currentCaps.supports_cancel_turn ? 'yes' : 'no'}</span>
                    <span>· Usage:{currentCaps.supports_usage_telemetry ? 'yes' : 'unknown'}</span>
                    <span>· PauseTools:{currentCaps.supports_pause_tools ? 'yes' : 'unsupported'}</span>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-y-auto scroll-thin p-2.5 space-y-1.5 font-mono text-[10.5px]">
                  {acpEvents.length === 0 ? (
                    <div style={{ color: 'var(--charcoal-3)' }}>
                      Start an ACP structured session above, then submit a task prompt below to stream normalized RuntimeEvents.
                    </div>
                  ) : (
                    acpEvents.map((ev) => (
                      <div
                        key={ev.eventId}
                        className="p-1.5 rounded border"
                        style={{ borderColor: 'var(--line-soft)', background: 'rgba(28, 22, 20, 0.72)' }}
                      >
                        <div className="flex items-center justify-between text-[9px]" style={{ color: '#c084fc' }}>
                          <span>{ev.type}</span>
                          <span style={{ color: 'var(--charcoal-3)' }}>{ev.source}</span>
                        </div>
                        <pre className="whitespace-pre-wrap break-words text-[10px] mt-0.5" style={{ color: 'var(--charcoal)' }}>
                          {JSON.stringify(ev.payload, null, 2)}
                        </pre>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={(e) => void handleSendAcpPrompt(e)} className="p-2 border-t flex items-center gap-1.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}>
                  <input
                    data-testid="acp-prompt-input"
                    type="text"
                    value={acpPromptInput}
                    onChange={(e) => setAcpPromptInput(e.target.value)}
                    placeholder={acpLiveActive ? 'Send a structured prompt via ACP...' : 'Start ACP session first...'}
                    disabled={!acpLiveActive || acpSending}
                    className="flex-1 px-2 py-1.5 rounded border bg-transparent text-[11px] font-mono"
                    style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary text-[10.5px]"
                    disabled={!acpLiveActive || acpSending || !acpPromptInput.trim()}
                  >
                    {acpSending ? 'Sending...' : 'Send Prompt'}
                  </button>
                </form>
              </>
            )}
          </div>

          {/* Right 4 cols: Persisted SQLite Session History & Events */}
          <div className="md:col-span-4 flex flex-col min-h-0 rounded-lg border p-2.5 gap-2" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                Persisted Sessions (SQLite)
              </span>
              <button type="button" className="btn text-[9.5px] py-0.5 px-2" onClick={() => void refreshHistory()}>
                Refresh
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin space-y-1.5">
              {historyRows.length === 0 ? (
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  No persisted runtime sessions recorded yet.
                </div>
              ) : (
                historyRows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    data-testid={`persisted-session-${row.id}`}
                    onClick={() => void handleInspectHistory(row.id)}
                    className="w-full text-left p-2 rounded border transition"
                    style={{
                      borderColor: viewingHistoricalId === row.id ? 'var(--accent)' : 'var(--line-soft)',
                      background: viewingHistoricalId === row.id ? 'rgba(212,98,43,0.12)' : 'rgba(0,0,0,0.22)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                      <span className="truncate font-semibold" style={{ color: 'var(--charcoal)' }}>
                        {row.adapter} · {row.transportMode}
                      </span>
                      <span
                        style={{
                          color:
                            row.status === 'active'
                              ? '#34d399'
                              : row.status === 'crashed'
                                ? '#f87171'
                                : 'var(--charcoal-3)',
                        }}
                      >
                        {row.status}
                      </span>
                    </div>
                    <div className="text-[9px] font-mono truncate mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {row.id} · {row.startedAt}
                    </div>
                  </button>
                ))
              )}
            </div>

            {selectedHistory && (
              <div className="pt-2 border-t max-h-40 overflow-y-auto scroll-thin space-y-1" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[9.5px] font-mono uppercase" style={{ color: '#c084fc' }}>
                  Redacted Audit Events ({selectedHistory.events.length})
                </div>
                {selectedHistory.events.map((ev) => (
                  <div key={ev.eventId} className="text-[9.5px] font-mono p-1 rounded" style={{ background: 'rgba(0,0,0,0.28)', color: 'var(--charcoal-2)' }}>
                    <span style={{ color: '#fbbf24' }}>{ev.eventType}</span> · {ev.payloadJson}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
