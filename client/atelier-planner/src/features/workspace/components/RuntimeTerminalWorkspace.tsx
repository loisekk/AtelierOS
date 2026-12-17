import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { getDesktopRuntimeInfo, isTauriDesktop } from '../../../platform/desktopBridge';
import { listLiveSupervisedSessions } from '../../../platform/orchestration';
import {
  canonicalizeRuntimeWorkspace,
  fetchRuntimeCapabilities,
  formatIsolationBadge,
  formatRssBytes,
  getPersistedSessionHistory,
  interruptAcpRuntimeSession,
  interruptConptyTerminal,
  listPersistedRuntimeSessions,
  listSessionProcessTrees,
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
  type ConptyAdapterId,
  type ProcessLifecycleState,
  type RuntimeInstallation,
  type SessionProcessTree,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import {
  classifySessionLifecycleState,
  filterChunksAfterViewClear,
  redactSensitivePayload,
  searchTerminalBufferLines,
} from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';

interface TerminalSessionTab {
  sessionId: string;
  agentId: string;
  adapter: string;
  transportMode: string;
  pinned: boolean;
}

export interface LinkedRuntimeAgent {
  id: string;
  name: string;
  harness?: string;
  model?: string;
  sessionId?: string;
}

type WorkspaceTransportTab = 'conpty' | 'acp';

interface RuntimeTerminalWorkspaceProps {
  open: boolean;
  embedded?: boolean;
  onClose: () => void;
  linkedAgent?: LinkedRuntimeAgent | null;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onPinToProjector?: (ctx: { agentId: string; sessionId: string; label: string }) => void;
  onNotify?: (message: string) => void;
}

const MAX_EVENT_LOG_ITEMS = 120;

interface UnifiedSessionRow {
  sessionId: string;
  agentId: string;
  adapter: string;
  transportMode: string;
  workingDirectory: string;
  startedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
  liveInfo: SupervisedSessionInfo | null;
  persisted: AgentSessionRecord | null;
  exitCode: number | null;
}

function shortTime(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function badgeToneForKind(kind: ReturnType<typeof classifySessionLifecycleState>['kind']): {
  bg: string;
  color: string;
  border: string;
} {
  if (kind === 'live') return { bg: 'rgba(212, 98, 43, 0.18)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  if (kind === 'exited') return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  if (kind === 'failed' || kind === 'disconnected') {
    return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  }
  return { bg: 'rgba(255, 255, 255, 0.05)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function readXtermLines(term: Terminal): string[] {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    lines.push(line ? line.translateToString(true) : '');
  }
  return lines;
}

export const RuntimeTerminalWorkspace: React.FC<RuntimeTerminalWorkspaceProps> = ({
  open,
  embedded = false,
  onClose,
  linkedAgent,
  onOpenInspector,
  onPinToProjector,
  onNotify,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [transportTab, setTransportTab] = useState<WorkspaceTransportTab>('conpty');
  const [installations, setInstallations] = useState<RuntimeInstallation[]>([]);
  const [acpCaps, setAcpCaps] = useState<Record<string, AcpCapabilitiesEntry>>({});
  const [adapterOverride, setAdapterOverride] = useState<ConptyAdapterId | null>(null);
  const adapterId: ConptyAdapterId =
    adapterOverride ?? (linkedAgent?.harness ? normalizeHarnessToAdapterId(linkedAgent.harness) : 'shell');
  const acpAdapterId: 'opencode' | 'gemini_cli' | 'agy' =
    adapterId === 'shell'
      ? (linkedAgent?.harness ? normalizeHarnessToAdapterId(linkedAgent.harness) : 'opencode')
      : adapterId;
  const [processTrees, setProcessTrees] = useState<Record<string, SessionProcessTree>>({});
  const [workspaceRoot, setWorkspaceRoot] = useState('.');
  const [canonicalWorkspace, setCanonicalWorkspace] = useState<string | null>(null);
  const [sandboxRequested, setSandboxRequested] = useState(false);
  const [pureMode, setPureMode] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active ConPTY session state (strictly bound by activePtyIdRef)
  const [activePtySessionId, setActivePtySessionId] = useState<string | null>(null);
  const [ptyState, setPtyState] = useState<ProcessLifecycleState | 'idle'>('idle');
  const [ptyPid, setPtyPid] = useState<number | null>(null);
  const [ptyExitCode, setPtyExitCode] = useState<number | null>(null);
  const [ptyIsolation, setPtyIsolation] = useState<string>('host_supervised');
  const [viewingHistoricalId, setViewingHistoricalId] = useState<string | null>(null);
  const [clearedSeqBySession, setClearedSeqBySession] = useState<Record<string, number>>({});
  const [confirmTerminateSessionId, setConfirmTerminateSessionId] = useState<string | null>(null);

  // Buffer search inside xterm
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<Array<{ row: number; col: number; length: number }>>([]);
  const [searchIndex, setSearchIndex] = useState(0);

  // Active ACP structured session state
  const [activeAcpSessionId, setActiveAcpSessionId] = useState<string | null>(null);
  const [acpLiveActive, setAcpLiveActive] = useState(false);
  const [acpPromptInput, setAcpPromptInput] = useState('');
  const [acpSending, setAcpSending] = useState(false);
  const [acpEvents, setAcpEvents] = useState<AcpNormalizedEvent[]>([]);

  // Unified live + persisted sessions list
  const [liveSessions, setLiveSessions] = useState<SupervisedSessionInfo[]>([]);
  const [historyRows, setHistoryRows] = useState<AgentSessionRecord[]>([]);
  const [sessionScopeFilter, setSessionScopeFilter] = useState<'all' | 'agent'>('all');

  const [openTabs, setOpenTabs] = useState<TerminalSessionTab[]>([]);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [splitSessionId, setSplitSessionId] = useState<string | null>(null);
  const [splitTranscript, setSplitTranscript] = useState<{ sessionId: string; text: string } | null>(null);

  const terminalHostRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const ptySeqRef = useRef<number>(0);
  const acpCursorRef = useRef<number>(0);
  const activePtyIdRef = useRef<string | null>(null);
  const activePtyStateRef = useRef<ProcessLifecycleState | 'idle'>('idle');
  const utf8DecoderRef = useRef<TextDecoder>(new TextDecoder('utf-8', { fatal: false }));
  const lastFittedSizeRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 });
  const initialSessionAppliedRef = useRef<string | null>(null);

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
    () => installations.find((inst) => inst.adapterId === (transportTab === 'acp' ? acpAdapterId : adapterId)) ?? null,
    [installations, adapterId, acpAdapterId, transportTab],
  );

  const currentCaps = acpCaps[acpAdapterId]?.capabilities ?? null;
  const supportsCliSandbox =
    acpAdapterId === 'gemini_cli' || Boolean(currentCaps?.supports_cli_sandbox);

  const unifiedSessions = useMemo<UnifiedSessionRow[]>(() => {
    const map = new Map<string, UnifiedSessionRow>();
    for (const p of historyRows) {
      map.set(p.id, {
        sessionId: p.id,
        agentId: p.agentId,
        adapter: p.adapter,
        transportMode: p.transportMode,
        workingDirectory: p.workingDirectory,
        startedAt: p.startedAt,
        endedAt: p.endedAt,
        lastActivityAt: p.endedAt ?? p.startedAt,
        liveInfo: null,
        persisted: p,
        exitCode: p.exitCode,
      });
    }
    for (const live of liveSessions) {
      const existing = map.get(live.sessionId);
      if (existing) {
        existing.liveInfo = live;
        existing.exitCode = live.exitCode ?? existing.exitCode;
        existing.endedAt = live.endedAt ?? existing.endedAt;
        existing.lastActivityAt = live.endedAt ?? live.startedAt;
      } else {
        map.set(live.sessionId, {
          sessionId: live.sessionId,
          agentId: effectiveAgentId,
          adapter: live.adapterId,
          transportMode: live.transportMode,
          workingDirectory: live.workspaceRoot,
          startedAt: live.startedAt,
          endedAt: live.endedAt,
          lastActivityAt: live.endedAt ?? live.startedAt,
          liveInfo: live,
          persisted: null,
          exitCode: live.exitCode,
        });
      }
    }
    const rows = Array.from(map.values());
    if (sessionScopeFilter === 'agent' && linkedAgentFilterId) {
      return rows.filter((r) => r.agentId === linkedAgentFilterId);
    }
    return rows.sort((a, b) => {
      const aLive = a.liveInfo?.state === 'running' ? 1 : 0;
      const bLive = b.liveInfo?.state === 'running' ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return b.startedAt.localeCompare(a.startedAt);
    });
  }, [historyRows, liveSessions, sessionScopeFilter, linkedAgentFilterId, effectiveAgentId]);

  const activeSessionRow = useMemo(() => {
    const targetId =
      transportTab === 'acp'
        ? activeAcpSessionId
        : activePtySessionId ?? viewingHistoricalId;
    if (!targetId) return null;
    return unifiedSessions.find((s) => s.sessionId === targetId) ?? null;
  }, [unifiedSessions, transportTab, activeAcpSessionId, activePtySessionId, viewingHistoricalId]);

  const activeClassification = useMemo(() => {
    if (!activeSessionRow) {
      if (activePtySessionId) {
        return classifySessionLifecycleState({
          processState: ptyState === 'idle' ? null : ptyState,
          liveActive: ptyState === 'running' || ptyState === 'starting',
          exitCode: ptyExitCode,
        });
      }
      return null;
    }
    return classifySessionLifecycleState({
      dbStatus: activeSessionRow.persisted?.status,
      processState: activeSessionRow.liveInfo?.state ?? (activeSessionRow.sessionId === activePtySessionId && ptyState !== 'idle' ? ptyState : null),
      liveActive: Boolean(activeSessionRow.liveInfo && (activeSessionRow.liveInfo.state === 'running' || activeSessionRow.liveInfo.state === 'starting')),
      exitCode: activeSessionRow.exitCode,
    });
  }, [activeSessionRow, activePtySessionId, ptyState, ptyExitCode]);

  const refreshSessionsAndProbe = useCallback(async () => {
    if (!desktopRuntime) return;
    try {
      const [probed, persisted, live, trees] = await Promise.all([
        probeCliRuntimes(false),
        listPersistedRuntimeSessions(null, 40),
        listLiveSupervisedSessions(),
        listSessionProcessTrees(),
      ]);
      setInstallations(probed);
      setHistoryRows(persisted);
      setLiveSessions(live);
      const treeMap: Record<string, SessionProcessTree> = {};
      for (const t of trees) treeMap[t.sessionId] = t;
      setProcessTrees(treeMap);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }, [desktopRuntime]);

  // Refresh inventory when modal opens; do not wake Python sidecar unless ACP tab is chosen.
  useEffect(() => {
    if (!open || !desktopRuntime) return;
    const timer = window.setTimeout(() => {
      void refreshSessionsAndProbe();
      void getDesktopRuntimeInfo().then((info) => {
        const seed = info?.defaultWorkspaceRoot || '';
        if (!seed) return;
        canonicalizeRuntimeWorkspace(seed)
          .then((c) => {
            setCanonicalWorkspace(c.workspaceRoot);
            setWorkspaceRoot((prev) => (!prev || prev === '.' ? c.workspaceRoot : prev));
          })
          .catch(() => {
            setWorkspaceRoot((prev) => (!prev || prev === '.' ? seed : prev));
          });
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, desktopRuntime, refreshSessionsAndProbe]);

  // Load ACP capabilities lazily when user clicks the ACP tab.
  useEffect(() => {
    if (!open || !desktopRuntime || transportTab !== 'acp' || Object.keys(acpCaps).length > 0) return;
    fetchRuntimeCapabilities()
      .then((caps) => setAcpCaps(caps))
      .catch(() => {
        // Sidecar may be stopped until Launch ACP Session is clicked
      });
  }, [open, desktopRuntime, transportTab, acpCaps]);

  // Keyboard Escape handler when search bar is closed
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, searchOpen, onClose]);

  const sendLivePtyInput = useCallback(async (text: string) => {
    const sid = activePtyIdRef.current;
    const st = activePtyStateRef.current;
    if (!sid || !desktopRuntime) return;
    if (st !== 'running' && st !== 'starting') return;
    try {
      await writeConptyTerminalInput(sid, text, false);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }, [desktopRuntime]);

  // Mount xterm.js cleanly in warm AtelierOS theme, handling resize & collapsed container safely.
  useEffect(() => {
    if (!open || !terminalHostRef.current) return;

    const host = terminalHostRef.current;
    const term = new Terminal({
      cursorBlink: true,
      convertEol: false,
      scrollback: 5000,
      fontSize: 12.5,
      lineHeight: 1.35,
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      theme: {
        background: '#141110',
        foreground: '#ebe3db',
        cursor: '#d4622b',
        cursorAccent: '#141110',
        selectionBackground: 'rgba(212, 98, 43, 0.34)',
        black: '#1c1715',
        brightBlack: '#6b5e55',
        red: '#ef4444',
        brightRed: '#fca5a5',
        green: '#4ade80',
        brightGreen: '#86efac',
        yellow: '#f59e0b',
        brightYellow: '#fcd34d',
        blue: '#60a5fa',
        brightBlue: '#93c5fd',
        magenta: '#a855f7',
        brightMagenta: '#d8b4fe',
        cyan: '#2dd4bf',
        brightCyan: '#5eead4',
        white: '#ebe3db',
        brightWhite: '#ffffff',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);

    if (host.clientWidth >= 40 && host.clientHeight >= 40) {
      try {
        fitAddon.fit();
        lastFittedSizeRef.current = { cols: term.cols, rows: term.rows };
      } catch {
        // Layout not ready yet; ResizeObserver fits once visible
      }
    }

    if (!desktopRuntime) {
      term.writeln('\x1b[38;5;209mAtelierOS Windows ConPTY Supervisor\x1b[0m');
      term.writeln('\x1b[38;5;244mBrowser preview mode: native PTY processes and persisted SQLite sessions run in the Tauri Windows app.\x1b[0m');
    } else if (!activePtyIdRef.current && !viewingHistoricalId) {
      term.writeln('\x1b[38;5;209mAtelierOS Windows ConPTY Console\x1b[0m');
      term.writeln('\x1b[38;5;244mSelect a live/persisted session on the left to attach, or launch a new session above.\x1b[0m');
    }

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === 'keydown' && ev.ctrlKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        setSearchOpen(true);
        return false;
      }
      if (ev.type === 'keydown' && ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'c') {
        const sel = term.getSelection();
        if (sel && navigator.clipboard) {
          void navigator.clipboard.writeText(sel);
          onNotify?.('Copied terminal selection');
        }
        return false;
      }
      if (ev.type === 'keydown' && ev.ctrlKey && ev.key.toLowerCase() === 'v' && !ev.shiftKey) {
        if (navigator.clipboard) {
          void navigator.clipboard.readText().then((txt) => {
            if (txt) void sendLivePtyInput(txt);
          });
        }
        return false;
      }
      return true;
    });

    const dataDispose = term.onData((data) => {
      void sendLivePtyInput(data);
    });

    const syncResize = () => {
      const container = terminalHostRef.current;
      if (!container || container.clientWidth < 40 || container.clientHeight < 40) return;
      try {
        fitAddon.fit();
        const sid = activePtyIdRef.current;
        const st = activePtyStateRef.current;
        if (
          sid &&
          desktopRuntime &&
          (st === 'running' || st === 'starting') &&
          (term.cols !== lastFittedSizeRef.current.cols || term.rows !== lastFittedSizeRef.current.rows)
        ) {
          lastFittedSizeRef.current = { cols: term.cols, rows: term.rows };
          void resizeConptyTerminal(sid, term.cols, term.rows);
        }
      } catch {
        // Ignore transient hidden panel frames
      }
    };

    const observer = new ResizeObserver(syncResize);
    observer.observe(host);
    window.addEventListener('resize', syncResize);

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    return () => {
      window.removeEventListener('resize', syncResize);
      observer.disconnect();
      dataDispose.dispose();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [open, desktopRuntime, viewingHistoricalId, sendLivePtyInput, onNotify]);

  // Refit xterm cleanly when switching back from ACP tab to ConPTY tab
  useEffect(() => {
    if (!open || transportTab !== 'conpty' || !fitAddonRef.current || !terminalHostRef.current) return;
    if (terminalHostRef.current.clientWidth < 40 || terminalHostRef.current.clientHeight < 40) return;
    try {
      fitAddonRef.current.fit();
    } catch {
      // Ignore if still transitioning
    }
  }, [open, transportTab]);

  // Poll ConPTY output strictly for activePtySessionId, paused while hidden or on ACP tab.
  useEffect(() => {
    if (!open || !desktopRuntime || !activePtySessionId || transportTab !== 'conpty') return;
    let cancelled = false;

    const pump = async () => {
      if (cancelled || document.hidden) return;
      const sid = activePtySessionId;
      try {
        const page = await pollConptyTerminalOutput(sid, ptySeqRef.current, 60);
        if (cancelled || activePtyIdRef.current !== sid) return;

        const minAllowedSeq = clearedSeqBySession[sid] ?? 0;
        const visibleChunks = filterChunksAfterViewClear(page.chunks, minAllowedSeq);
        if (visibleChunks.length > 0 && xtermRef.current) {
          for (const chunk of visibleChunks) {
            if (chunk.isBase64) {
              const decoded = utf8DecoderRef.current.decode(decodeBase64Bytes(chunk.data), { stream: true });
              if (decoded) xtermRef.current.write(decoded);
            } else {
              xtermRef.current.write(chunk.data);
            }
          }
        }
        ptySeqRef.current = page.nextSeq;

        const prevState = activePtyStateRef.current;
        setPtyState(page.state);
        setPtyExitCode(page.exitCode);

        if (prevState !== page.state && (page.state === 'exited' || page.state === 'terminated' || page.state === 'failed')) {
          if (xtermRef.current) {
            const label = page.state === 'exited' ? `exited (${page.exitCode ?? 0})` : `${page.state} (${page.exitCode ?? 'n/a'})`;
            xtermRef.current.writeln(`\r\n\x1b[38;5;244m[Session ${label}]\x1b[0m`);
          }
          void refreshSessionsAndProbe();
        }
      } catch (err) {
        if (!cancelled && activePtyIdRef.current === sid) {
          setErrorMsg(String(err));
          setPtyState('failed');
        }
      }
    };

    void pump();
    const timer = window.setInterval(() => {
      if (!document.hidden && (activePtyStateRef.current === 'running' || activePtyStateRef.current === 'starting')) {
        void pump();
      }
    }, 110);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, desktopRuntime, activePtySessionId, transportTab, clearedSeqBySession, refreshSessionsAndProbe]);

  // Poll live ACP events cleanly while open, active, and visible
  useEffect(() => {
    if (!open || !desktopRuntime || !activeAcpSessionId || !acpLiveActive || transportTab !== 'acp') return;
    let cancelled = false;

    const pollAcp = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await pollAcpRuntimeEvents(activeAcpSessionId, acpCursorRef.current);
        if (cancelled) return;
        acpCursorRef.current = res.nextCursor;
        setAcpLiveActive(res.liveActive);
        if (res.events.length > 0) {
          setAcpEvents((prev) => [...prev, ...res.events].slice(-MAX_EVENT_LOG_ITEMS));
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(String(err));
          setAcpLiveActive(false);
        }
      }
    };

    void pollAcp();
    const timer = window.setInterval(() => {
      if (!document.hidden) void pollAcp();
    }, 280);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, desktopRuntime, activeAcpSessionId, acpLiveActive, transportTab]);

  // Search xterm buffer when query changes
  useEffect(() => {
    if (!searchOpen || !xtermRef.current || !searchQuery.trim()) {
      setSearchMatches([]);
      setSearchIndex(0);
      return;
    }
    const matches = searchTerminalBufferLines(readXtermLines(xtermRef.current), searchQuery);
    setSearchMatches(matches);
    setSearchIndex(0);
    if (matches.length > 0) {
      xtermRef.current.scrollToLine(Math.max(0, matches[0].row - 3));
      xtermRef.current.select(matches[0].col, matches[0].row, matches[0].length);
    }
  }, [searchOpen, searchQuery]);

  const stepSearch = (delta: number) => {
    if (!xtermRef.current || searchMatches.length === 0) return;
    const next = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    setSearchIndex(next);
    const m = searchMatches[next];
    xtermRef.current.scrollToLine(Math.max(0, m.row - 3));
    xtermRef.current.select(m.col, m.row, m.length);
  };

  const verifyWorkspace = async (): Promise<string | null> => {
    try {
      let rawRoot = workspaceRoot.trim();
      if (!rawRoot || rawRoot === '.') {
        const info = await getDesktopRuntimeInfo();
        rawRoot = canonicalWorkspace || info?.defaultWorkspaceRoot || rawRoot;
      }
      const checked = await canonicalizeRuntimeWorkspace(rawRoot);
      setCanonicalWorkspace(checked.workspaceRoot);
      setWorkspaceRoot(checked.workspaceRoot);
      return checked.workspaceRoot;
    } catch (err) {
      setErrorMsg(`Workspace rejected: ${String(err)}`);
      return null;
    }
  };

  const upsertTab = useCallback((tab: Omit<TerminalSessionTab, 'pinned'>) => {
    setOpenTabs((prev) => {
      if (prev.some((t) => t.sessionId === tab.sessionId)) return prev;
      return [...prev.slice(-7), { ...tab, pinned: false }];
    });
  }, []);

  const attachOrInspectSession = useCallback(async (row: UnifiedSessionRow, forceFullHistory = false) => {
    setErrorMsg(null);
    setConfirmTerminateSessionId(null);
    upsertTab({
      sessionId: row.sessionId,
      agentId: row.agentId,
      adapter: row.adapter,
      transportMode: row.transportMode,
    });

    if (row.transportMode === 'acp' || row.transportMode === 'stdio_structured') {
      setTransportTab('acp');
      setActiveAcpSessionId(row.sessionId);
      setAcpLiveActive(Boolean(row.liveInfo && row.liveInfo.state === 'running'));
      acpCursorRef.current = 0;
      try {
        const hist = await getPersistedSessionHistory(row.sessionId);
        const mapped: AcpNormalizedEvent[] = hist.events.map((e) => {
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(e.payloadJson) as Record<string, unknown>;
          } catch {
            payload = { raw: e.payloadJson };
          }
          return {
            cursor: e.seq,
            schemaVersion: e.schemaVersion,
            eventId: e.eventId,
            type: e.eventType,
            occurredAt: e.occurredAt,
            agentId: e.agentId,
            runId: e.runId ?? undefined,
            sessionId: e.sessionId ?? undefined,
            correlationId: e.correlationId,
            source: e.source,
            payload,
          };
        });
        setAcpEvents(mapped.slice(-MAX_EVENT_LOG_ITEMS));
      } catch (err) {
        setErrorMsg(`Could not load ACP history: ${String(err)}`);
      }
      return;
    }

    // ConPTY session switching — zero process spawning, zero buffer cross-talk
    setTransportTab('conpty');
    utf8DecoderRef.current = new TextDecoder('utf-8', { fatal: false });
    if (forceFullHistory) {
      setClearedSeqBySession((prev) => ({ ...prev, [row.sessionId]: 0 }));
    }

    if (row.liveInfo && (row.liveInfo.state === 'running' || row.liveInfo.state === 'starting')) {
      if (row.sessionId === activePtyIdRef.current && !forceFullHistory) {
        xtermRef.current?.focus();
        return;
      }
      setViewingHistoricalId(null);
      ptySeqRef.current = 0;
      activePtyIdRef.current = row.sessionId;
      activePtyStateRef.current = row.liveInfo.state;
      setActivePtySessionId(row.sessionId);
      setPtyState(row.liveInfo.state);
      setPtyPid(row.liveInfo.pid);
      setPtyExitCode(row.liveInfo.exitCode);
      setPtyIsolation(row.liveInfo.isolationClass);
      setWorkspaceRoot(row.workingDirectory);
      if (xtermRef.current) {
        xtermRef.current.reset();
        xtermRef.current.writeln(`\x1b[38;5;209mReattached to live session ${row.sessionId.slice(0, 10)} (PID ${row.liveInfo.pid})\x1b[0m`);
      }
      onNotify?.(`Attached to live session ${row.sessionId.slice(0, 8)}`);
      return;
    }

    // Read-only persisted transcript replay for exited/failed/closed/disconnected session
    try {
      const hist = await getPersistedSessionHistory(row.sessionId);
      activePtyIdRef.current = null;
      activePtyStateRef.current = 'idle';
      setActivePtySessionId(null);
      setViewingHistoricalId(row.sessionId);
      setPtyPid(hist.session.processId ?? null);
      setPtyExitCode(hist.session.exitCode ?? null);
      setPtyIsolation(hist.session.isolationMode);
      setWorkspaceRoot(hist.session.workingDirectory);
      if (xtermRef.current) {
        xtermRef.current.reset();
        const cls = classifySessionLifecycleState({
          dbStatus: hist.session.status,
          liveActive: hist.liveActive,
          exitCode: hist.session.exitCode,
        });
        xtermRef.current.writeln(`\x1b[38;5;244m[Persisted Session ${hist.session.id} · ${cls.label} · ${hist.session.adapter}]\x1b[0m`);
        if (hist.transcriptText) {
          xtermRef.current.write(hist.transcriptText.replace(/\r?\n/g, '\r\n'));
        } else {
          xtermRef.current.writeln('\x1b[38;5;244m(No PTY transcript bytes stored for this session)\x1b[0m');
        }
      }
    } catch (err) {
      setErrorMsg(`Failed loading session transcript: ${String(err)}`);
    }
  }, [onNotify, upsertTab]);

  // If opened with a specific sessionId from Inspector/RightPanel, auto-attach once loaded.
  useEffect(() => {
    if (!open || !linkedAgent?.sessionId || unifiedSessions.length === 0) return;
    if (initialSessionAppliedRef.current === linkedAgent.sessionId) return;
    const found = unifiedSessions.find((s) => s.sessionId === linkedAgent.sessionId);
    if (found) {
      initialSessionAppliedRef.current = linkedAgent.sessionId;
      const timer = window.setTimeout(() => {
        void attachOrInspectSession(found);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [open, linkedAgent?.sessionId, unifiedSessions, attachOrInspectSession]);

  useEffect(() => {
    if (!open) initialSessionAppliedRef.current = null;
  }, [open]);

  const handleStartConpty = async () => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      const root = await verifyWorkspace();
      if (!root) return;

      const cols = xtermRef.current?.cols ?? 110;
      const rows = xtermRef.current?.rows ?? 28;
      utf8DecoderRef.current = new TextDecoder('utf-8', { fatal: false });
      ptySeqRef.current = 0;

      const started = await startConptyTerminalSession({
        agentId: effectiveAgentId,
        agentName: effectiveAgentName,
        adapterId,
        workspaceRoot: root,
        isolationClass: sandboxRequested && supportsCliSandbox ? 'cli_sandbox' : 'host_supervised',
        cols,
        rows,
      });

      setViewingHistoricalId(null);
      activePtyIdRef.current = started.sessionInfo.sessionId;
      activePtyStateRef.current = started.sessionInfo.state;
      setActivePtySessionId(started.sessionInfo.sessionId);
      setPtyState(started.sessionInfo.state);
      setPtyPid(started.sessionInfo.pid);
      setPtyExitCode(started.sessionInfo.exitCode);
      setPtyIsolation(started.sessionInfo.isolationClass);
      upsertTab({
        sessionId: started.sessionInfo.sessionId,
        agentId: effectiveAgentId,
        adapter: adapterId,
        transportMode: 'pty',
      });

      if (xtermRef.current) {
        xtermRef.current.reset();
        xtermRef.current.writeln(
          `\x1b[38;5;209mStarted ${started.sessionInfo.adapterId} (PID ${started.sessionInfo.pid}) in ${started.sessionInfo.workspaceRoot}\x1b[0m`,
        );
        xtermRef.current.focus();
      }
      onNotify?.(`Started ${adapterId} ConPTY session`);
      void refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleClearViewNonDestructive = () => {
    if (!xtermRef.current) return;
    if (activePtySessionId) {
      setClearedSeqBySession((prev) => ({ ...prev, [activePtySessionId]: ptySeqRef.current }));
    }
    xtermRef.current.clear();
    onNotify?.('Cleared terminal view (SQLite history preserved)');
  };

  const handleCopySelection = async () => {
    if (!xtermRef.current || !navigator.clipboard) return;
    const text = xtermRef.current.getSelection();
    if (!text) {
      onNotify?.('Select terminal text first to copy');
      return;
    }
    const clean = String(redactSensitivePayload(text));
    await navigator.clipboard.writeText(clean);
    onNotify?.(`Copied ${clean.length} redacted chars to clipboard`);
  };

  const handleCopyRedactedTranscript = async () => {
    if (!navigator.clipboard) return;
    const sid = activePtySessionId || viewingHistoricalId || activeAcpSessionId;
    if (!sid) {
      onNotify?.('Select or start a session first');
      return;
    }
    try {
      const hist = await getPersistedSessionHistory(sid);
      const rawText = hist.transcriptText || hist.events.map((e) => `${e.eventType} ${e.payloadJson}`).join('\n');
      const cleaned = String(redactSensitivePayload(rawText)).slice(-32_000);
      await navigator.clipboard.writeText(cleaned);
      onNotify?.(`Copied redacted session transcript (${cleaned.length} chars)`);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  useEffect(() => {
    if (!splitSessionId || !desktopRuntime) {
      return;
    }
    let cancelled = false;
    void getPersistedSessionHistory(splitSessionId)
      .then((hist) => {
        if (cancelled) return;
        const txt = hist.transcriptText || hist.events.map((e) => `[${e.eventType}] ${e.payloadJson}`).join('\n');
        setSplitTranscript({
          sessionId: splitSessionId,
          text: String(redactSensitivePayload(txt)).slice(-12_000),
        });
      })
      .catch(() => {
        if (!cancelled) setSplitTranscript({ sessionId: splitSessionId, text: '' });
      });
    return () => {
      cancelled = true;
    };
  }, [desktopRuntime, splitSessionId]);

  const handlePasteClipboard = async () => {
    if (!navigator.clipboard) return;
    const text = await navigator.clipboard.readText();
    if (!text) return;
    if (!activePtySessionId || (ptyState !== 'running' && ptyState !== 'starting')) {
      onNotify?.('Attach or launch a running ConPTY session to paste input');
      return;
    }
    await sendLivePtyInput(text);
  };

  const handleConfirmTerminate = async (sessionId: string) => {
    setConfirmTerminateSessionId(null);
    try {
      if (transportTab === 'acp' && activeAcpSessionId === sessionId) {
        await stopAcpRuntimeSession(sessionId);
        setAcpLiveActive(false);
        onNotify?.('Stopped ACP session');
      } else {
        const info = await terminateConptyTerminal(sessionId, 500);
        if (activePtyIdRef.current === sessionId) {
          setPtyState(info.state);
          setPtyExitCode(info.exitCode);
        }
        onNotify?.(`Terminated ConPTY session (${info.state})`);
      }
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleLoadCapabilitiesAndStartAcp = async () => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      const root = await verifyWorkspace();
      if (!root) return;

      const caps = await fetchRuntimeCapabilities({ ensureSidecar: true });
      setAcpCaps(caps);

      const started = await startAcpRuntimeSession({
        agent_id: effectiveAgentId,
        agent_name: effectiveAgentName,
        adapter_id: acpAdapterId,
        workspace_root: root,
        protocol_mode: 'acp',
        model: linkedAgent?.model,
        sandbox_mode: sandboxRequested && supportsCliSandbox ? 'cli_sandbox' : 'host_supervised',
        pure_mode: pureMode,
      });

      const sid = String(started.session_id ?? '');
      acpCursorRef.current = 0;
      setActiveAcpSessionId(sid);
      setAcpLiveActive(true);
      setAcpEvents([]);
      onNotify?.(`Started managed ACP session (${acpAdapterId})`);
      void refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleSendAcpPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAcpSessionId || !acpPromptInput.trim() || acpSending) return;
    const prompt = acpPromptInput.trim();
    setAcpPromptInput('');
    setAcpSending(true);
    setErrorMsg(null);
    try {
      await sendAcpRuntimePrompt(activeAcpSessionId, prompt, false);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setAcpSending(false);
    }
  };

  if (!open) return null;

  const isPtyRunning = Boolean(activePtySessionId && (ptyState === 'running' || ptyState === 'starting'));
  const viewClearedActive = Boolean(activePtySessionId && (clearedSeqBySession[activePtySessionId] ?? 0) > 0);
  const effectiveClass = activeClassification;
  const activeTone = badgeToneForKind(effectiveClass?.kind ?? 'unknown');

  const workspaceBody = (
    <div
      className={
        embedded
          ? 'w-full h-full flex-1 flex flex-col min-h-0 overflow-hidden'
          : 'w-full max-w-6xl h-[88vh] rounded-xl flex flex-col overflow-hidden border shadow-2xl'
      }
      data-testid={embedded ? 'runtime-terminal-modal' : undefined}
      style={{ background: '#141110', borderColor: 'var(--line)', color: 'var(--charcoal)' }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        style={{ borderColor: 'var(--line-soft)', background: 'rgba(28, 23, 21, 0.9)' }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold"
            style={{ background: 'rgba(212, 98, 43, 0.16)', color: 'var(--accent)', border: '1px solid rgba(212, 98, 43, 0.35)' }}
          >
            <i className="fa-solid fa-terminal" />
          </span>
          <div>
            <div className="text-sm font-semibold flex items-center gap-2">
              <span>Terminals &amp; Sessions</span>
              <span className="text-xs font-normal" style={{ color: 'var(--charcoal-3)' }}>
                · {effectiveAgentName}
              </span>
            </div>
            <div className="text-[11px] flex flex-wrap items-center gap-2" style={{ color: 'var(--charcoal-3)' }}>
              <span
                data-testid="isolation-truth-badge"
                className="px-1.5 py-0.5 rounded text-[10px]"
                style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid var(--line-soft)', color: 'var(--charcoal-2)' }}
              >
                {formatIsolationBadge(ptyIsolation)}
              </span>
              {effectiveClass && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] border"
                  data-testid="terminal-session-state-badge"
                  style={{ background: activeTone.bg, color: activeTone.color, borderColor: activeTone.border }}
                >
                  {effectiveClass.label}
                </span>
              )}
              {ptyPid && <span className="font-mono text-[10px]">PID {ptyPid}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="tab-conpty-mode"
            onClick={() => setTransportTab('conpty')}
            className="btn text-xs py-1 px-2.5"
            style={
              transportTab === 'conpty'
                ? { background: 'rgba(212, 98, 43, 0.18)', borderColor: 'rgba(212, 98, 43, 0.5)', color: '#fb923c' }
                : undefined
            }
          >
            Windows ConPTY
          </button>
          <button
            type="button"
            data-testid="tab-acp-mode"
            onClick={() => setTransportTab('acp')}
            className="btn text-xs py-1 px-2.5"
            style={
              transportTab === 'acp'
                ? { background: 'rgba(168, 85, 247, 0.18)', borderColor: 'rgba(168, 85, 247, 0.5)', color: '#d8b4fe' }
                : undefined
            }
          >
            Structured ACP / Agent
          </button>
          {onOpenInspector && (
            <button
              type="button"
              data-testid="terminal-open-inspector-btn"
              onClick={() =>
                onOpenInspector({
                  agentId: activeSessionRow?.agentId ?? linkedAgent?.id ?? null,
                  sessionId: activePtySessionId ?? activeAcpSessionId ?? viewingHistoricalId ?? null,
                })
              }
              className="btn text-xs py-1 px-2.5"
            >
              <i className="fa-solid fa-magnifying-glass-chart mr-1" /> Inspector
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="btn text-xs py-1 px-2.5"
            title="Close Runtime Workspace"
          >
            Close
          </button>
        </div>
      </div>

      {/* Launch & Workspace Controls */}
      <div
        className="px-4 py-2 border-b flex flex-wrap items-center gap-2.5 text-xs"
        style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}
      >
        {transportTab === 'conpty' ? (
          <span
            data-testid="general-shell-mode-pill"
            className="rounded px-2 py-1 text-xs border font-medium"
            style={{
              borderColor: 'rgba(34, 197, 94, 0.35)',
              background: 'rgba(34, 197, 94, 0.1)',
              color: '#86efac',
            }}
            title="Mode A: General interactive shell supervised by Rust ConPTY/Job Objects. Type any executable available on PATH (opencode, claude, agy, gemini, codex, or custom scripts)."
          >
            Interactive Shell (Mode A · Any CLI on PATH)
          </span>
        ) : (
          <select
            data-testid="runtime-adapter-select"
            value={acpAdapterId}
            onChange={(e) => setAdapterOverride(e.target.value as ConptyAdapterId)}
            className="rounded px-2 py-1 text-xs border bg-[#141110]"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          >
            <option value="opencode">OpenCode ACP (Mode B)</option>
            <option value="gemini_cli">Gemini CLI ACP (Mode B)</option>
            <option value="agy">Antigravity ACP (Mode B)</option>
          </select>
        )}

        <input
          type="text"
          data-testid="runtime-workspace-input"
          value={workspaceRoot}
          onChange={(e) => setWorkspaceRoot(e.target.value)}
          placeholder="Workspace root directory..."
          className="flex-1 min-w-[220px] rounded px-2.5 py-1 text-xs font-mono border bg-[#141110]"
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          title={canonicalWorkspace ?? workspaceRoot}
        />

        <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
          <input
            type="checkbox"
            checked={sandboxRequested}
            disabled={!supportsCliSandbox}
            onChange={(e) => setSandboxRequested(e.target.checked)}
          />
          CLI Sandbox {supportsCliSandbox ? '' : '(N/A)'}
        </label>

        {transportTab === 'acp' && (
          <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
            <input
              type="checkbox"
              checked={pureMode}
              onChange={(e) => setPureMode(e.target.checked)}
            />
            Pure Mode
          </label>
        )}

        {transportTab === 'conpty' ? (
          <button
            type="button"
            data-testid="launch-conpty-btn"
            disabled={!desktopRuntime || launching}
            onClick={() => void handleStartConpty()}
            className="btn btn-primary text-xs py-1 px-3 disabled:opacity-40"
          >
            {launching ? 'Starting…' : adapterId === 'shell' ? 'New Shell Terminal' : `Launch ${adapterId}`}
          </button>
        ) : (
          <button
            type="button"
            data-testid="launch-acp-btn"
            disabled={!desktopRuntime || launching}
            onClick={() => void handleLoadCapabilitiesAndStartAcp()}
            className="btn text-xs py-1 px-3 disabled:opacity-40"
            style={{ background: 'rgba(168, 85, 247, 0.2)', borderColor: 'rgba(168, 85, 247, 0.5)', color: '#e9d5ff' }}
          >
            {launching ? 'Starting…' : 'Launch Managed Session'}
          </button>
        )}
      </div>

      {/* Non-blocking PATH info strip in General Shell mode; missing banner only for specific CLI adapters */}
      {desktopRuntime && transportTab === 'conpty' && (
        <div
          data-testid="shell-path-hint-bar"
          className="mx-4 mt-2 rounded-lg px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 border"
          style={{ background: 'rgba(255,255,255,0.03)', borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}
        >
          <span>
            Run any command directly in your supervised shell (e.g. <code className="text-[10.5px]">opencode</code>,{' '}
            <code className="text-[10.5px]">claude</code>, <code className="text-[10.5px]">agy</code>,{' '}
            <code className="text-[10.5px]">codex</code>, <code className="text-[10.5px]">gemini</code>).
          </span>
          <span className="font-mono text-[10.5px]">
            Detected:{' '}
            {installations
              .filter((i) => i.adapterId !== 'shell' && i.installationState === 'ready')
              .map((i) => i.executableName || i.executablePath?.split(/[\\/]/).pop() || i.displayName)
              .join(', ') || 'Shell Ready'}
          </span>
        </div>
      )}
      {desktopRuntime && transportTab === 'acp' && currentInstallation && currentInstallation.installationState !== 'ready' && (
        <div
          data-testid="cli-not-installed-banner"
          className="mx-4 mt-2 rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border"
          style={{ background: 'rgba(212, 98, 43, 0.12)', borderColor: 'rgba(212, 98, 43, 0.45)', color: '#fdba74' }}
        >
          <div>
            <strong>{currentInstallation.displayName} not detected:</strong>{' '}
            {currentInstallation.installHint ?? `Install ${currentInstallation.executableName} or configure an executable override in Settings / Capabilities -> Tools.`}
          </div>
          {currentInstallation.docsUrl && (
            <span className="font-mono text-[11px] opacity-85">{currentInstallation.docsUrl}</span>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          className="mx-4 mt-2 rounded-lg px-3 py-2 text-xs border"
          style={{ background: 'rgba(239, 68, 68, 0.12)', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#fca5a5' }}
        >
          {errorMsg}
        </div>
      )}

      {/* Main Workspace Split */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Session Strip */}
        {!railCollapsed && (
          <div
            className="w-72 border-r flex flex-col min-h-0"
            style={{ borderColor: 'var(--line-soft)', background: 'rgba(20, 17, 16, 0.72)' }}
          >
            <div className="px-3 py-2 border-b flex items-center justify-between gap-1" style={{ borderColor: 'var(--line-soft)' }}>
              <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
                Sessions ({unifiedSessions.length})
              </span>
              <div className="flex items-center gap-1">
                {linkedAgentFilterId && (
                  <button
                    type="button"
                    className="text-[10px] px-1.5 py-0.5 rounded border"
                    style={{ borderColor: 'var(--line-soft)', color: sessionScopeFilter === 'agent' ? 'var(--accent)' : 'var(--charcoal-3)' }}
                    onClick={() => setSessionScopeFilter((m) => (m === 'all' ? 'agent' : 'all'))}
                  >
                    {sessionScopeFilter === 'all' ? 'All' : 'Agent Only'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void refreshSessionsAndProbe()}
                  className="text-[10px] px-1.5 py-0.5 rounded border"
                  style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-2)' }}
                  title="Refresh sessions"
                >
                  <i className="fa-solid fa-rotate" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scroll-thin p-2 space-y-1.5" data-testid="terminal-sessions-list">
              {unifiedSessions.length === 0 ? (
                <div className="text-xs px-2 py-4 text-center" style={{ color: 'var(--charcoal-3)' }}>
                  No supervised or persisted sessions yet.
                </div>
              ) : (
                unifiedSessions.map((row) => {
                  const cls = classifySessionLifecycleState({
                    dbStatus: row.persisted?.status,
                    processState: row.liveInfo?.state,
                    liveActive: Boolean(row.liveInfo && (row.liveInfo.state === 'running' || row.liveInfo.state === 'starting')),
                    exitCode: row.exitCode,
                  });
                  const tone = badgeToneForKind(cls.kind);
                  const selected =
                    row.sessionId === activePtySessionId ||
                    row.sessionId === activeAcpSessionId ||
                    row.sessionId === viewingHistoricalId;

                  const tree = processTrees[row.sessionId];
                  const isModeA = row.adapter === 'shell' || tree?.executionModeLabel === 'user_shell_unmanaged_cli';

                  return (
                    <button
                      key={row.sessionId}
                      type="button"
                      data-testid={`persisted-session-${row.sessionId}`}
                      onClick={() => void attachOrInspectSession(row)}
                      className="w-full text-left rounded-lg px-2.5 py-2 border transition"
                      style={{
                        background: selected ? 'rgba(212, 98, 43, 0.14)' : 'rgba(255,255,255,0.025)',
                        borderColor: selected ? 'rgba(212, 98, 43, 0.5)' : 'var(--line-soft)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                          {isModeA ? 'Shell (Mode A)' : `${row.adapter} (Mode B)`} · {row.transportMode}
                        </span>
                        <span
                          className="text-[9.5px] px-1.5 py-0.5 rounded border shrink-0"
                          style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                        >
                          {cls.label}
                        </span>
                      </div>
                      {tree && (
                        <div className="text-[10px] font-mono truncate mt-0.5" style={{ color: '#86efac' }}>
                          {tree.detectedCli ? `CLI: ${tree.detectedCli}` : 'Shell idle'} · RAM {formatRssBytes(tree.totalRssBytes)}
                        </div>
                      )}
                      <div className="text-[10px] font-mono truncate mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                        {isModeA ? 'User terminal' : `Agent: ${row.agentId}`}
                      </div>
                      <div className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }} title={row.workingDirectory}>
                        {row.workingDirectory}
                      </div>
                      <div className="text-[9.5px] mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                        Start {shortTime(row.startedAt)} · Activity {shortTime(row.lastActivityAt)}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Right Surface: ConPTY or ACP (keep ConPTY xterm mounted so tab switching never wipes buffer or delays remount) */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 p-3">
          {/* Multi-session Tab Bar (AgentId + SessionId + Pin/Split/Rail) */}
          <div
            className="flex items-center gap-1.5 pb-2 mb-2 border-b overflow-x-auto scroll-thin text-[11px]"
            style={{ borderColor: 'var(--line-soft)' }}
            data-testid="terminal-multi-tab-bar"
          >
            <button
              type="button"
              className="btn text-[10px] py-0.5 px-1.5 shrink-0"
              onClick={() => setRailCollapsed((v) => !v)}
              title={railCollapsed ? 'Expand session list' : 'Collapse session list'}
              data-testid="terminal-toggle-rail-btn"
            >
              <i className={`fa-solid ${railCollapsed ? 'fa-angles-right' : 'fa-angles-left'}`} aria-hidden="true" />
            </button>
            {openTabs.length === 0 ? (
              <span className="font-mono text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Anchor: {effectiveAgentId} + {activePtySessionId || activeAcpSessionId || viewingHistoricalId || 'new-session'}
              </span>
            ) : (
              openTabs.map((tab) => {
                const isActive =
                  tab.sessionId === activePtySessionId ||
                  tab.sessionId === activeAcpSessionId ||
                  tab.sessionId === viewingHistoricalId;
                const modeBadge =
                  tab.adapter === 'shell'
                    ? 'Mode A Shell'
                    : tab.transportMode === 'acp' || tab.transportMode === 'stdio_structured'
                      ? 'Mode C ACP'
                      : 'Mode B CLI';
                return (
                  <div
                    key={tab.sessionId}
                    className="flex items-center gap-1 px-2 py-0.5 rounded border shrink-0 font-mono text-[10px]"
                    style={{
                      borderColor: isActive ? 'var(--accent)' : 'var(--line-soft)',
                      background: isActive ? 'rgba(212,98,43,0.14)' : 'rgba(255,255,255,0.03)',
                      color: 'var(--charcoal)',
                    }}
                    data-testid={`terminal-tab-${tab.sessionId}`}
                  >
                    <button
                      type="button"
                      className="text-left"
                      onClick={() => {
                        const row = unifiedSessions.find((s) => s.sessionId === tab.sessionId);
                        if (row) void attachOrInspectSession(row);
                      }}
                    >
                      [{modeBadge}] {tab.agentId}:{tab.sessionId.slice(0, 8)}
                    </button>
                    <button
                      type="button"
                      title={tab.pinned ? 'Unpin tab' : 'Pin tab'}
                      onClick={() =>
                        setOpenTabs((prev) =>
                          prev.map((t) => (t.sessionId === tab.sessionId ? { ...t, pinned: !t.pinned } : t)),
                        )
                      }
                      style={{ color: tab.pinned ? '#fbbf24' : 'var(--charcoal-3)' }}
                    >
                      <i className="fa-solid fa-thumbtack text-[9px]" />
                    </button>
                    <button
                      type="button"
                      title="Toggle split compare pane"
                      onClick={() => setSplitSessionId((cur) => (cur === tab.sessionId ? null : tab.sessionId))}
                      style={{ color: splitSessionId === tab.sessionId ? '#c084fc' : 'var(--charcoal-3)' }}
                    >
                      <i className="fa-solid fa-table-columns text-[9px]" />
                    </button>
                    {!tab.pinned && (
                      <button
                        type="button"
                        title="Close tab (process stays supervised)"
                        onClick={() => setOpenTabs((prev) => prev.filter((t) => t.sessionId !== tab.sessionId))}
                        style={{ color: 'var(--charcoal-3)' }}
                      >
                        <i className="fa-solid fa-xmark text-[9px]" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div
            className="flex-1 flex-col min-h-0"
            style={{ display: transportTab === 'conpty' ? 'flex' : 'none' }}
          >
            {/* Terminal Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded border text-[10px] font-mono" style={{ borderColor: 'var(--line-soft)', color: '#fdba74' }}>
                  {activeSessionRow?.adapter === 'shell' ? 'Mode A · User Shell' : 'Mode B · Managed CLI'}
                </span>
                <span className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  {(activeSessionRow?.agentId ?? effectiveAgentId)} +{' '}
                  {activePtySessionId
                    ? `Live:${activePtySessionId.slice(0, 10)}`
                    : viewingHistoricalId
                      ? `Archive:${viewingHistoricalId.slice(0, 10)}`
                      : 'Idle'}
                </span>
                {activeSessionRow && (
                  <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    · {activeSessionRow.workingDirectory}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="terminal-search-toggle-btn"
                  onClick={() => setSearchOpen((v) => !v)}
                  className="btn text-[11px] py-0.5 px-2"
                  title="Search buffer (Ctrl+F)"
                >
                  <i className="fa-solid fa-magnifying-glass mr-1" /> Search
                </button>
                <button
                  type="button"
                  data-testid="terminal-copy-btn"
                  onClick={() => void handleCopySelection()}
                  className="btn text-[11px] py-0.5 px-2"
                >
                  Copy
                </button>
                <button
                  type="button"
                  data-testid="terminal-copy-transcript-btn"
                  onClick={() => void handleCopyRedactedTranscript()}
                  className="btn text-[11px] py-0.5 px-2"
                  title="Copy secret-redacted full session transcript"
                >
                  Copy Transcript
                </button>
                {onPinToProjector && (activePtySessionId || viewingHistoricalId) && (
                  <button
                    type="button"
                    data-testid="terminal-pin-projector-btn"
                    onClick={() =>
                      onPinToProjector({
                        agentId: activeSessionRow?.agentId ?? effectiveAgentId,
                        sessionId: activePtySessionId || viewingHistoricalId || '',
                        label: `${activeSessionRow?.adapter ?? adapterId} (${effectiveAgentName})`,
                      })
                    }
                    className="btn text-[11px] py-0.5 px-2"
                  >
                    Projector
                  </button>
                )}
                <button
                  type="button"
                  data-testid="terminal-paste-btn"
                  onClick={() => void handlePasteClipboard()}
                  disabled={!isPtyRunning}
                  className="btn text-[11px] py-0.5 px-2 disabled:opacity-40"
                >
                  Paste
                </button>
                <button
                  type="button"
                  data-testid="terminal-clear-view-btn"
                  onClick={handleClearViewNonDestructive}
                  className="btn text-[11px] py-0.5 px-2"
                  title="Clear terminal display without deleting SQLite transcript history"
                >
                  Clear View
                </button>
                {viewClearedActive && activeSessionRow && (
                  <button
                    type="button"
                    onClick={() => void attachOrInspectSession(activeSessionRow, true)}
                    className="btn text-[11px] py-0.5 px-2"
                    style={{ borderColor: 'rgba(212, 98, 43, 0.45)', color: '#fb923c' }}
                  >
                    Restore History
                  </button>
                )}

                {isPtyRunning && activePtySessionId && (
                  <>
                    <button
                      type="button"
                      onClick={() => void interruptConptyTerminal(activePtySessionId)}
                      className="btn text-[11px] py-0.5 px-2"
                    >
                      Ctrl+C
                    </button>
                    {confirmTerminateSessionId === activePtySessionId ? (
                      <>
                        <button
                          type="button"
                          data-testid="terminal-confirm-terminate-btn"
                          onClick={() => void handleConfirmTerminate(activePtySessionId)}
                          className="btn text-[11px] py-0.5 px-2"
                          style={{ background: 'rgba(239, 68, 68, 0.25)', borderColor: 'rgba(239, 68, 68, 0.6)', color: '#fecaca' }}
                        >
                          Confirm Kill
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTerminateSessionId(null)}
                          className="btn text-[11px] py-0.5 px-2"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid="terminal-terminate-btn"
                        onClick={() => setConfirmTerminateSessionId(activePtySessionId)}
                        className="btn text-[11px] py-0.5 px-2"
                        style={{ borderColor: 'rgba(239, 68, 68, 0.45)', color: '#fca5a5' }}
                      >
                        Terminate
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Inline Search Bar */}
            {searchOpen && (
              <div
                data-testid="terminal-search-bar"
                className="mb-2 px-2.5 py-1.5 rounded-lg border flex items-center gap-2 text-xs"
                style={{ background: 'rgba(28, 23, 21, 0.9)', borderColor: 'var(--line-soft)' }}
              >
                <input
                  type="text"
                  data-testid="terminal-search-input"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') stepSearch(e.shiftKey ? -1 : 1);
                    if (e.key === 'Escape') setSearchOpen(false);
                  }}
                  placeholder="Find in terminal scrollback…"
                  className="flex-1 rounded px-2 py-0.5 text-xs bg-[#141110] border"
                  style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                />
                <span className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  {searchMatches.length === 0 ? '0 matches' : `${searchIndex + 1} / ${searchMatches.length}`}
                </span>
                <button type="button" onClick={() => stepSearch(-1)} className="btn text-[10px] py-0.5 px-1.5">
                  Prev
                </button>
                <button type="button" onClick={() => stepSearch(1)} className="btn text-[10px] py-0.5 px-1.5">
                  Next
                </button>
                <button type="button" onClick={() => setSearchOpen(false)} className="btn text-[10px] py-0.5 px-1.5">
                  <i className="fa-solid fa-xmark" />
                </button>
              </div>
            )}

            <div className={`flex-1 min-h-0 ${splitSessionId ? 'grid grid-cols-1 md:grid-cols-2 gap-2' : 'flex flex-col'}`}>
              <div
                ref={terminalHostRef}
                data-testid="xterm-conpty-container"
                className="flex-1 min-h-0 rounded-lg border p-1.5 overflow-hidden"
                style={{ background: '#141110', borderColor: 'var(--line)' }}
              />
              {splitSessionId && (
                <div
                  data-testid="terminal-split-compare-pane"
                  className="flex flex-col min-h-0 rounded-lg border p-2 overflow-hidden"
                  style={{ background: 'rgba(18, 15, 14, 0.95)', borderColor: 'rgba(168, 85, 247, 0.35)' }}
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b text-[10.5px] font-mono" style={{ borderColor: 'var(--line-soft)' }}>
                    <span style={{ color: '#d8b4fe' }}>Split Compare (Read-Only): {splitSessionId.slice(0, 14)}</span>
                    <button type="button" className="btn text-[10px] py-0 px-1.5" onClick={() => setSplitSessionId(null)}>
                      Close Split
                    </button>
                  </div>
                  <pre className="flex-1 min-h-0 overflow-auto scroll-thin font-mono text-[10px] whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                    {(splitTranscript?.sessionId === splitSessionId ? splitTranscript.text : '') ||
                      'No transcript output persisted yet for this compared session.'}
                  </pre>
                </div>
              )}
            </div>
          </div>

          <div
            className="flex-1 flex-col min-h-0"
            style={{ display: transportTab === 'acp' ? 'flex' : 'none' }}
          >
            <div className="mb-2 flex items-center justify-between text-xs">
              <span style={{ color: 'var(--charcoal-3)' }}>
                {activeAcpSessionId
                  ? `ACP Session ${activeAcpSessionId.slice(0, 12)} (${acpLiveActive ? 'live' : 'idle'})`
                  : 'No ACP structured session active'}
              </span>
              {activeAcpSessionId && acpLiveActive && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void interruptAcpRuntimeSession(activeAcpSessionId)}
                    className="btn text-[11px] py-0.5 px-2"
                  >
                    Interrupt
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmTerminate(activeAcpSessionId)}
                    className="btn text-[11px] py-0.5 px-2"
                    style={{ borderColor: 'rgba(239, 68, 68, 0.45)', color: '#fca5a5' }}
                  >
                    Stop
                  </button>
                </div>
              )}
            </div>

            <div
              className="flex-1 overflow-y-auto scroll-thin rounded-lg border p-3 space-y-2 mb-3 text-xs font-mono"
              style={{ background: '#141110', borderColor: 'var(--line)' }}
            >
              {acpEvents.length === 0 ? (
                <div className="py-6 text-center" style={{ color: 'var(--charcoal-3)' }}>
                  Normalized `RuntimeEvent` frames appear here when an ACP session runs.
                </div>
              ) : (
                acpEvents.map((ev) => (
                  <div key={ev.eventId} className="border-b pb-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="flex items-center justify-between text-[11px]" style={{ color: '#d8b4fe' }}>
                      <span>{ev.type}</span>
                      <span style={{ color: 'var(--charcoal-3)' }}>{shortTime(ev.occurredAt)}</span>
                    </div>
                    <pre className="whitespace-pre-wrap text-[11px] mt-0.5" style={{ color: 'var(--charcoal-2)' }}>
                      {JSON.stringify(ev.payload, null, 2)}
                    </pre>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendAcpPrompt} className="flex gap-2">
              <input
                type="text"
                data-testid="acp-prompt-input"
                value={acpPromptInput}
                onChange={(e) => setAcpPromptInput(e.target.value)}
                placeholder={
                  activeAcpSessionId
                    ? 'Send prompt to live ACP agent…'
                    : 'Launch ACP session first to stream normalized RuntimeEvents…'
                }
                className="flex-1 rounded px-3 py-1.5 text-xs border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
              <button
                type="submit"
                disabled={!desktopRuntime || !activeAcpSessionId || !acpPromptInput.trim() || acpSending}
                className="btn text-xs py-1.5 px-4 disabled:opacity-40"
                style={{ background: 'rgba(168, 85, 247, 0.2)', borderColor: 'rgba(168, 85, 247, 0.5)', color: '#e9d5ff' }}
              >
                {acpSending ? 'Sending…' : 'Send'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return workspaceBody;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      data-testid="runtime-terminal-modal"
      onClick={onClose}
    >
      {workspaceBody}
    </div>
  );
};
