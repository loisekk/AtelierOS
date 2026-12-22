import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { getDesktopRuntimeInfo, isTauriDesktop } from '../../../platform/desktopBridge';
import { listLiveSupervisedSessions } from '../../../platform/orchestration';
import {
  archiveRuntimeSession,
  canonicalizeRuntimeWorkspace,
  clearFinishedRuntimeSessions,
  deleteLocalRuntimeSession,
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
  probeCliRuntimes,
  renameRuntimeSession,
  resizeConptyTerminal,
  sendAcpRuntimePrompt,
  startAcpRuntimeSession,
  startConptyTerminalSession,
  stopAcpRuntimeSession,
  stopConptyTerminalStream,
  streamConptyTerminalOutput,
  terminateConptyTerminal,
  writeConptyTerminalInput,
  type AcpCapabilitiesEntry,
  type AcpNormalizedEvent,
  type AgentSessionRecord,
  type ConptyAdapterId,
  type ProcessEventsPage,
  type ProcessLifecycleState,
  type RuntimeInstallation,
  type SessionProcessTree,
  type ShellProfileId,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import {
  classifySessionLifecycleState,
  filterChunksAfterViewClear,
  redactSensitivePayload,
  safeParseJsonRecord,
  searchTerminalBufferLines,
} from '../phase4Contracts';
import {
  formatTruncationBanner,
  TerminalFlowController,
} from '../terminalFlowControl';
import { AcpEventStreamView } from './AcpEventStreamView';
import { ProviderLogo } from './ProviderLogo';
import type { InspectorTargetContext } from './RightPanel';

export interface LinkedRuntimeAgent {
  id: string;
  name: string;
  harness?: string;
  model?: string;
  sessionId?: string;
}

type WorkspaceTransportTab = 'shell' | 'cli_tui' | 'acp';

interface RuntimeTerminalWorkspaceProps {
  open: boolean;
  embedded?: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onClose: () => void;
  linkedAgent?: LinkedRuntimeAgent | null;
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onPinToProjector?: (ctx: { agentId: string; sessionId: string; label: string }) => void;
  onNotify?: (message: string) => void;
}

const MAX_EVENT_LOG_ITEMS = 160;
const ACP_COMPATIBLE_ADAPTERS: ReadonlyArray<Exclude<ConptyAdapterId, 'shell'>> = ['opencode', 'agy', 'gemini_cli'];
const NON_ACP_CLI_ADAPTERS: ReadonlyArray<Exclude<ConptyAdapterId, 'shell'>> = ['codex', 'claude_code', 'qwen_code', 'aider'];

const MODE_HELPER_TEXT: Record<WorkspaceTransportTab, string> = {
  shell: 'Run commands in Windows PowerShell or Command Prompt.',
  cli_tui: 'Open coding tools such as OpenCode, Codex and Claude Code.',
  acp: 'Work with compatible coding agents using structured messages and tool updates.',
};

interface UnifiedSessionRow {
  sessionId: string;
  agentId: string;
  adapter: string;
  transportMode: string;
  displayLabel: string | null;
  archivedAt: string | null;
  workingDirectory: string;
  startedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
  upstreamSessionId: string | null;
  capabilitiesJson: string;
  liveInfo: SupervisedSessionInfo | null;
  persisted: AgentSessionRecord | null;
  exitCode: number | null;
  isLive: boolean;
  mode: WorkspaceTransportTab;
}

interface PooledTerminalEntry {
  sessionId: string;
  kind: 'live' | 'historical';
  host: HTMLDivElement;
  term: Terminal;
  fit: FitAddon;
  decoder: TextDecoder;
  seq: number;
  lastCols: number;
  lastRows: number;
  droppedBytes: number;
  title: string;
  dispose: () => void;
}

function shortTime(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function shortFolder(p: string): string {
  const clean = p.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean || p;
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
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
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

function classifyModeForSession(adapter: string, transportMode: string): WorkspaceTransportTab {
  if (transportMode === 'acp' || transportMode === 'stdio_structured') return 'acp';
  if (adapter === 'shell') return 'shell';
  return 'cli_tui';
}

function displayLabelForAdapter(adapter: string): string {
  switch (adapter) {
    case 'shell': return 'Shell';
    case 'opencode': return 'OpenCode';
    case 'codex': return 'Codex CLI';
    case 'claude_code': return 'Claude Code';
    case 'agy': return 'Antigravity';
    case 'gemini_cli': return 'Gemini CLI';
    case 'qwen_code': return 'Qwen Code';
    case 'aider': return 'Aider';
    default: return adapter;
  }
}

function createTerminalInstance(): { term: Terminal; fit: FitAddon } {
  const term = new Terminal({
    cursorBlink: true,
    convertEol: false,
    scrollback: 3000,
    fontSize: 12.5,
    lineHeight: 1.35,
    fontFamily: "'JetBrains Mono', ui-monospace, 'Cascadia Mono', Consolas, monospace",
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
  const fit = new FitAddon();
  term.loadAddon(fit);
  return { term, fit };
}

export const RuntimeTerminalWorkspace: React.FC<RuntimeTerminalWorkspaceProps> = ({
  open,
  embedded = false,
  isMaximized: controlledMax,
  onToggleMaximize,
  onClose,
  linkedAgent,
  activeProjectRoot,
  onSelectProjectRoot,
  onOpenInspector,
  onPinToProjector,
  onNotify,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [internalMax, setInternalMax] = useState(false);
  const isMaximized = controlledMax ?? internalMax;
  const handleToggleMaximize = onToggleMaximize ?? (() => setInternalMax((v) => !v));

  const [transportTab, setTransportTab] = useState<WorkspaceTransportTab>('shell');
  const [selectedByMode, setSelectedByMode] = useState<Record<WorkspaceTransportTab, string | null>>({
    shell: null,
    cli_tui: null,
    acp: null,
  });
  const [showCliLauncher, setShowCliLauncher] = useState(true);
  const [showAcpSetup, setShowAcpSetup] = useState(true);

  const [installations, setInstallations] = useState<RuntimeInstallation[]>([]);
  const [acpCaps, setAcpCaps] = useState<Record<string, AcpCapabilitiesEntry>>({});
  const [adapterOverride, setAdapterOverride] = useState<ConptyAdapterId | null>(null);
  const [terminalTitle, setTerminalTitle] = useState('');
  const linkedNormalizedAdapter: ConptyAdapterId = linkedAgent?.harness
    ? normalizeHarnessToAdapterId(linkedAgent.harness)
    : 'shell';
  const acpAdapterId: Exclude<ConptyAdapterId, 'shell'> =
    adapterOverride && adapterOverride !== 'shell' && ACP_COMPATIBLE_ADAPTERS.includes(adapterOverride)
      ? adapterOverride
      : linkedNormalizedAdapter !== 'shell' && ACP_COMPATIBLE_ADAPTERS.includes(linkedNormalizedAdapter)
        ? linkedNormalizedAdapter
        : 'opencode';

  const [shellProfile, setShellProfile] = useState<ShellProfileId>('auto');
  const [userHomeDir, setUserHomeDir] = useState('');
  const [processTrees, setProcessTrees] = useState<Record<string, SessionProcessTree>>({});
  const [workspaceOverride, setWorkspaceOverride] = useState<string | null>(null);
  const [canonicalWorkspace, setCanonicalWorkspace] = useState<string | null>(null);
  const workspaceRoot =
    workspaceOverride ??
    (transportTab === 'shell'
      ? userHomeDir || canonicalWorkspace || ''
      : activeProjectRoot?.trim() || userHomeDir || canonicalWorkspace || '');

  const [sandboxRequested, setSandboxRequested] = useState(false);
  const [pureMode, setPureMode] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live + persisted sessions
  const [liveSessions, setLiveSessions] = useState<SupervisedSessionInfo[]>([]);
  const [historyRows, setHistoryRows] = useState<AgentSessionRecord[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [sessionScopeFilter, setSessionScopeFilter] = useState<'all' | 'agent'>('all');
  const [railCollapsed, setRailCollapsed] = useState(false);

  // Compact menus & confirmations
  const [railMenuOpen, setRailMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [sessionMenuId, setSessionMenuId] = useState<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmRemoveSession, setConfirmRemoveSession] = useState<{
    sessionId: string;
    action: 'stop_and_remove' | 'delete_local';
    label: string;
    isAcp: boolean;
    supportsRemoteDelete: boolean;
  } | null>(null);

  // Active PTY display metadata (each session keeps its own xterm instance in termPoolRef)
  const [activePtySessionId, setActivePtySessionId] = useState<string | null>(null);
  const [ptyState, setPtyState] = useState<ProcessLifecycleState | 'idle'>('idle');
  const [ptyPid, setPtyPid] = useState<number | null>(null);
  const [ptyIsolation, setPtyIsolation] = useState('host_supervised');
  const [clearedSeqBySession, setClearedSeqBySession] = useState<Record<string, number>>({});

  // Buffer search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<Array<{ row: number; col: number; length: number }>>([]);
  const [searchIndex, setSearchIndex] = useState(0);

  // Split read-only transcript compare
  const [splitSessionId, setSplitSessionId] = useState<string | null>(null);
  const [splitTranscript, setSplitTranscript] = useState<{ sessionId: string; text: string } | null>(null);

  // Active ACP state
  const [activeAcpSessionId, setActiveAcpSessionId] = useState<string | null>(null);
  const [acpLiveActive, setAcpLiveActive] = useState(false);
  const [acpConnectionState, setAcpConnectionState] = useState<'disconnected' | 'connecting' | 'connected' | 'auth_required'>('disconnected');
  const [acpPromptInput, setAcpPromptInput] = useState('');
  const [acpSending, setAcpSending] = useState(false);
  const [acpEvents, setAcpEvents] = useState<AcpNormalizedEvent[]>([]);
  const [acpMissingSession, setAcpMissingSession] = useState<{
    sessionId: string;
    adapter: string;
    workspace: string;
    reason: string;
  } | null>(null);

  // Canonical single viewport container + per-session pooled xterm entries
  const viewportHostRef = useRef<HTMLDivElement | null>(null);
  const termPoolRef = useRef<Map<string, PooledTerminalEntry>>(new Map());
  const streamFlowRef = useRef<Map<string, TerminalFlowController>>(new Map());
  const pendingPagesRef = useRef<Map<string, ProcessEventsPage[]>>(new Map());
  const activeStreamSidRef = useRef<string | null>(null);
  const acpCursorRef = useRef<number>(0);
  const activePtyIdRef = useRef<string | null>(null);
  const activePtyStateRef = useRef<ProcessLifecycleState | 'idle'>('idle');
  const clearedSeqBySessionRef = useRef<Record<string, number>>({});
  const inputQueueRef = useRef<{ sessionId: string | null; pending: string; inFlight: boolean }>({
    sessionId: null,
    pending: '',
    inFlight: false,
  });
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);
  const initialSessionAppliedRef = useRef<string | null>(null);
  const selectedSessionId = selectedByMode[transportTab];
  const isConptyTab = transportTab !== 'acp';

  useEffect(() => {
    activePtyIdRef.current = activePtySessionId;
  }, [activePtySessionId]);
  useEffect(() => {
    activePtyStateRef.current = ptyState;
  }, [ptyState]);
  useEffect(() => {
    clearedSeqBySessionRef.current = clearedSeqBySession;
  }, [clearedSeqBySession]);

  const effectiveAgentForAdapter = useCallback(
    (adapter: ConptyAdapterId): { id: string; name: string } => {
      if (linkedAgent) return { id: linkedAgent.id, name: linkedAgent.name };
      if (adapter === 'shell') return { id: 'agent-workspace-console', name: 'Shell Console' };
      return {
        id: `agent-console-${adapter}`,
        name: `${displayLabelForAdapter(adapter)} Console`,
      };
    },
    [linkedAgent],
  );

  const currentAcpCapsEntry = acpCaps[acpAdapterId] ?? null;
  const currentAcpCapabilities = currentAcpCapsEntry?.capabilities ?? null;
  const supportsCliSandbox =
    acpAdapterId === 'gemini_cli' || Boolean(currentAcpCapabilities?.supports_cli_sandbox);

  const unifiedSessions = useMemo<UnifiedSessionRow[]>(() => {
    const map = new Map<string, UnifiedSessionRow>();
    for (const p of historyRows) {
      map.set(p.id, {
        sessionId: p.id,
        agentId: p.agentId,
        adapter: p.adapter,
        transportMode: p.transportMode,
        displayLabel: p.displayLabel ?? null,
        archivedAt: p.archivedAt ?? null,
        workingDirectory: p.workingDirectory,
        startedAt: p.startedAt,
        endedAt: p.endedAt,
        lastActivityAt: p.endedAt ?? p.startedAt,
        upstreamSessionId: p.upstreamSessionId ?? null,
        capabilitiesJson: p.capabilitiesJson,
        liveInfo: null,
        persisted: p,
        exitCode: p.exitCode,
        isLive: false,
        mode: classifyModeForSession(p.adapter, p.transportMode),
      });
    }
    for (const live of liveSessions) {
      const running = live.state === 'running' || live.state === 'starting' || live.state === 'stopping';
      const existing = map.get(live.sessionId);
      if (existing) {
        existing.liveInfo = live;
        existing.isLive = running;
        existing.exitCode = live.exitCode ?? existing.exitCode;
        existing.endedAt = live.endedAt ?? existing.endedAt;
        existing.lastActivityAt = live.endedAt ?? live.startedAt;
      } else {
        const owner = effectiveAgentForAdapter(live.adapterId as ConptyAdapterId);
        map.set(live.sessionId, {
          sessionId: live.sessionId,
          agentId: owner.id,
          adapter: live.adapterId,
          transportMode: live.transportMode,
          displayLabel: null,
          archivedAt: null,
          workingDirectory: live.workspaceRoot,
          startedAt: live.startedAt,
          endedAt: live.endedAt,
          lastActivityAt: live.endedAt ?? live.startedAt,
          upstreamSessionId: null,
          capabilitiesJson: '{}',
          liveInfo: live,
          persisted: null,
          exitCode: live.exitCode,
          isLive: running,
          mode: classifyModeForSession(live.adapterId, live.transportMode),
        });
      }
    }
    let rows = Array.from(map.values());
    if (sessionScopeFilter === 'agent' && linkedAgent?.id) {
      rows = rows.filter((r) => r.agentId === linkedAgent.id);
    }
    return rows.sort((a, b) => {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      return b.lastActivityAt.localeCompare(a.lastActivityAt);
    });
  }, [historyRows, liveSessions, sessionScopeFilter, linkedAgent, effectiveAgentForAdapter]);

  const groupedSessions = useMemo(() => {
    const running: UnifiedSessionRow[] = [];
    const stopped: UnifiedSessionRow[] = [];
    const recent: UnifiedSessionRow[] = [];
    for (const row of unifiedSessions) {
      if (row.isLive) running.push(row);
      else if (row.persisted?.status === 'closed' || row.persisted?.status === 'interrupted' || row.persisted?.status === 'crashed' || row.liveInfo?.state === 'terminated' || row.liveInfo?.state === 'failed') {
        if (stopped.length < 8) stopped.push(row);
        else recent.push(row);
      } else {
        recent.push(row);
      }
    }
    return { running, stopped, recent };
  }, [unifiedSessions]);

  const activeSessionRow = useMemo(() => {
    if (!selectedSessionId) return null;
    return unifiedSessions.find((s) => s.sessionId === selectedSessionId) ?? null;
  }, [unifiedSessions, selectedSessionId]);

  const activeClassification = useMemo(() => {
    if (!activeSessionRow) return null;
    return classifySessionLifecycleState({
      dbStatus: activeSessionRow.persisted?.status,
      processState: activeSessionRow.liveInfo?.state ?? (activeSessionRow.sessionId === activePtySessionId && ptyState !== 'idle' ? ptyState : null),
      liveActive: activeSessionRow.isLive,
      exitCode: activeSessionRow.exitCode,
    });
  }, [activeSessionRow, activePtySessionId, ptyState]);

  const activeAcpCapsParsed = useMemo(() => {
    if (!activeSessionRow?.capabilitiesJson) return null;
    return safeParseJsonRecord(activeSessionRow.capabilitiesJson);
  }, [activeSessionRow]);

  const activeAcpSessionSupportsDelete = useMemo(() => {
    const agentCaps = activeAcpCapsParsed?.agentCapabilities as Record<string, unknown> | undefined;
    const sessCaps = (agentCaps?.sessionCapabilities ?? agentCaps?.session_capabilities) as Record<string, unknown> | undefined;
    return Boolean(sessCaps && 'delete' in sessCaps);
  }, [activeAcpCapsParsed]);

  const refreshSessionsAndProbe = useCallback(async () => {
    if (!desktopRuntime) return;
    try {
      const [probed, persisted, live, trees] = await Promise.all([
        probeCliRuntimes(false),
        listPersistedRuntimeSessions(null, 200, showArchived),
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
  }, [desktopRuntime, showArchived]);

  useEffect(() => {
    if (!open || !desktopRuntime) return;
    const timer = window.setTimeout(() => {
      void refreshSessionsAndProbe();
      void getDesktopRuntimeInfo().then((info) => {
        const seed = info?.defaultWorkspaceRoot || '';
        if (!seed) return;
        canonicalizeRuntimeWorkspace(seed)
          .then((c) => {
            setUserHomeDir(c.workspaceRoot);
            setCanonicalWorkspace(c.workspaceRoot);
          })
          .catch(() => setUserHomeDir(seed));
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, desktopRuntime, refreshSessionsAndProbe]);

  // Load ACP capabilities lazily when user opens Mode C ACP.
  useEffect(() => {
    if (!open || !desktopRuntime || transportTab !== 'acp' || Object.keys(acpCaps).length > 0) return;
    fetchRuntimeCapabilities()
      .then((caps) => setAcpCaps(caps))
      .catch(() => {
        // Sidecar stays stopped until user launches an ACP session
      });
  }, [open, desktopRuntime, transportTab, acpCaps]);

  // Close menus on outside click; only intercept Ctrl+F for buffer search (never steal Escape from TUIs!).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (railMenuOpen || moreMenuOpen || sessionMenuId) {
          setRailMenuOpen(false);
          setMoreMenuOpen(false);
          setSessionMenuId(null);
          return;
        }
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        const inXterm =
          e.target instanceof HTMLElement &&
          Boolean(e.target.closest('[data-testid="xterm-conpty-container"]'));
        if (!inXterm && !embedded) onClose();
      }
    };
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-menu-root="true"]')) {
        setRailMenuOpen(false);
        setMoreMenuOpen(false);
        setSessionMenuId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDocDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDocDown);
    };
  }, [open, searchOpen, railMenuOpen, moreMenuOpen, sessionMenuId, embedded, onClose]);

  const drainInputQueue = useCallback(async () => {
    const q = inputQueueRef.current;
    if (q.inFlight || !desktopRuntime) return;
    q.inFlight = true;
    try {
      while (q.pending && q.sessionId === activePtyIdRef.current) {
        const sid = q.sessionId;
        const st = activePtyStateRef.current;
        if (!sid || (st !== 'running' && st !== 'starting')) {
          q.pending = '';
          break;
        }
        const batch = q.pending;
        q.pending = '';
        await writeConptyTerminalInput(sid, batch, false);
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      q.inFlight = false;
    }
  }, [desktopRuntime]);

  const sendLivePtyInput = useCallback(
    (sessionId: string, text: string) => {
      if (!desktopRuntime || !text) return;
      if (sessionId !== activePtyIdRef.current) return;
      const st = activePtyStateRef.current;
      if (st !== 'running' && st !== 'starting') return;
      const q = inputQueueRef.current;
      if (q.sessionId !== sessionId) {
        q.sessionId = sessionId;
        q.pending = '';
      }
      q.pending += text;
      void drainInputQueue();
    },
    [desktopRuntime, drainInputQueue],
  );

  // Ensure a pooled xterm instance exists as a non-overlapping child of viewportHostRef.
  const ensurePooledTerminal = useCallback(
    (sessionId: string, kind: 'live' | 'historical'): PooledTerminalEntry | null => {
      const existing = termPoolRef.current.get(sessionId);
      if (existing) {
        existing.kind = kind;
        return existing;
      }
      const viewport = viewportHostRef.current;
      if (!viewport) return null;

      const host = document.createElement('div');
      host.className = 'flex-1 min-h-0 min-w-0 w-full h-full flex flex-col';
      host.dataset.sessionHost = sessionId;
      host.style.display = 'none';
      viewport.appendChild(host);

      const { term, fit } = createTerminalInstance();
      term.open(host);
      term.textarea?.setAttribute('aria-label', 'Terminal input');

      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type === 'keydown' && ev.ctrlKey && ev.key.toLowerCase() === 'f') {
          ev.preventDefault();
          setSearchOpen(true);
          return false;
        }
        if (ev.type === 'keydown' && ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'm') {
          return false; // Let WorkspaceStageHost handle Maximize/Restore
        }
        if (ev.type === 'keydown' && ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'c') {
          const sel = term.getSelection();
          if (sel && navigator.clipboard) {
            void navigator.clipboard.writeText(sel);
            onNotifyRef.current?.('Copied terminal selection');
          }
          return false;
        }
        if (
          (ev.type === 'keydown' && ev.ctrlKey && ev.key.toLowerCase() === 'v' && !ev.shiftKey) ||
          (ev.type === 'keydown' && ev.shiftKey && ev.key === 'Insert')
        ) {
          if (navigator.clipboard) {
            void navigator.clipboard.readText().then((txt) => {
              if (txt) sendLivePtyInput(sessionId, txt);
            });
          }
          return false;
        }
        return true;
      });

      const dataDisp = term.onData((data) => sendLivePtyInput(sessionId, data));
      const binDisp = term.onBinary((data) => sendLivePtyInput(sessionId, data));
      const titleDisp = term.onTitleChange((title) => {
        const clean = title.trim().slice(0, 100);
        const cur = termPoolRef.current.get(sessionId);
        if (cur) cur.title = clean;
        if (activePtyIdRef.current === sessionId) setTerminalTitle(clean);
      });

      const entry: PooledTerminalEntry = {
        sessionId,
        kind,
        host,
        term,
        fit,
        decoder: new TextDecoder('utf-8', { fatal: false }),
        seq: 0,
        lastCols: 0,
        lastRows: 0,
        droppedBytes: 0,
        title: '',
        dispose: () => {
          dataDisp.dispose();
          binDisp.dispose();
          titleDisp.dispose();
          term.dispose();
          host.remove();
        },
      };
      termPoolRef.current.set(sessionId, entry);
      return entry;
    },
    [sendLivePtyInput],
  );

  const fitActiveEntryNow = useCallback(
    (sid: string | null) => {
      if (!sid || !isConptyTab) return;
      const entry = termPoolRef.current.get(sid);
      const viewport = viewportHostRef.current;
      if (!entry || !viewport) return;
      if (entry.host.style.display === 'none') return;
      if (viewport.clientWidth < 40 || viewport.clientHeight < 40) return;
      try {
        entry.fit.fit();
        if (
          entry.kind === 'live' &&
          desktopRuntime &&
          (activePtyStateRef.current === 'running' || activePtyStateRef.current === 'starting') &&
          sid === activePtyIdRef.current &&
          (entry.term.cols !== entry.lastCols || entry.term.rows !== entry.lastRows)
        ) {
          entry.lastCols = entry.term.cols;
          entry.lastRows = entry.term.rows;
          void resizeConptyTerminal(sid, entry.term.cols, entry.term.rows);
        }
      } catch {
        // Ignore transient zero-sized frames
      }
    },
    [desktopRuntime, isConptyTab],
  );

  // Reveal strictly ONE pooled terminal inside the single canonical viewport; hide all others cleanly.
  const activeConptyTargetSid = isConptyTab && !(transportTab === 'cli_tui' && showCliLauncher) ? selectedSessionId : null;
  useEffect(() => {
    const pool = termPoolRef.current;
    for (const [sid, entry] of pool.entries()) {
      const visible = Boolean(activeConptyTargetSid && sid === activeConptyTargetSid);
      entry.host.style.display = visible ? 'flex' : 'none';
    }
    if (!activeConptyTargetSid) return;
    const activeEntry = pool.get(activeConptyTargetSid);
    if (activeEntry) setTerminalTitle(activeEntry.title);
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        fitActiveEntryNow(activeConptyTargetSid);
        if (activeEntry?.kind === 'live') activeEntry.term.focus();
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [activeConptyTargetSid, isMaximized, railCollapsed, splitSessionId, fitActiveEntryNow]);

  // Observe canonical viewport size changes and resize only the active visible terminal.
  useEffect(() => {
    const viewport = viewportHostRef.current;
    if (!open || !viewport) return;
    let raf = 0;
    const scheduleFit = () => {
      if (raf !== 0) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        fitActiveEntryNow(activeConptyTargetSid);
      });
    };
    const obs = new ResizeObserver(scheduleFit);
    obs.observe(viewport);
    window.addEventListener('resize', scheduleFit);
    return () => {
      if (raf !== 0) window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', scheduleFit);
      obs.disconnect();
    };
  }, [open, activeConptyTargetSid, fitActiveEntryNow]);

  // Dispose entire terminal pool and active streams only on workspace unmount/close.
  useEffect(() => {
    const pool = termPoolRef.current;
    const flows = streamFlowRef.current;
    const pending = pendingPagesRef.current;
    return () => {
      if (activeStreamSidRef.current) {
        void stopConptyTerminalStream(activeStreamSidRef.current);
        activeStreamSidRef.current = null;
      }
      for (const entry of pool.values()) entry.dispose();
      pool.clear();
      for (const flow of flows.values()) flow.reset();
      flows.clear();
      pending.clear();
    };
  }, []);

  // Ordered Tauri v2 Channel ConPTY stream bound strictly to the active live ConPTY session.
  useEffect(() => {
    if (!open || !desktopRuntime || !activePtySessionId || !isConptyTab || (transportTab === 'cli_tui' && showCliLauncher)) {
      return;
    }
    const entry = termPoolRef.current.get(activePtySessionId);
    if (!entry || entry.kind !== 'live') return;

    let cancelled = false;
    let lastExit: number | null = null;
    const sid = activePtySessionId;
    activeStreamSidRef.current = sid;
    pendingPagesRef.current.set(sid, []);

    const writePage = (page: ProcessEventsPage) => {
      if (cancelled || activePtyIdRef.current !== sid) return;
      const target = termPoolRef.current.get(sid);
      if (!target) return;

      if (page.droppedBytes > target.droppedBytes) {
        const delta = page.droppedBytes - target.droppedBytes;
        target.droppedBytes = page.droppedBytes;
        target.term.write(formatTruncationBanner(delta));
      }

      const minSeq = clearedSeqBySessionRef.current[sid] ?? 0;
      const visibleChunks = filterChunksAfterViewClear(page.chunks, minSeq);
      if (visibleChunks.length > 0) {
        const parts: string[] = [];
        for (const chunk of visibleChunks) {
          if (chunk.isBase64) {
            const decoded = target.decoder.decode(decodeBase64Bytes(chunk.data), { stream: true });
            if (decoded) parts.push(decoded);
          } else if (chunk.data) {
            parts.push(chunk.data);
          }
        }
        if (parts.length > 0) {
          const merged = parts.length === 1 ? parts[0] : parts.join('');
          const ack = flow.enqueueWrite(merged.length);
          if (ack) target.term.write(merged, ack);
          else target.term.write(merged);
        }
      }
      target.seq = Math.max(target.seq, page.nextSeq - 1);

      const prevState = activePtyStateRef.current;
      if (prevState !== page.state) {
        activePtyStateRef.current = page.state;
        setPtyState(page.state);
      }
      if (lastExit !== page.exitCode) {
        lastExit = page.exitCode;
      }
      if (prevState !== page.state && (page.state === 'exited' || page.state === 'terminated' || page.state === 'failed')) {
        target.kind = 'historical';
        const label = page.state === 'exited' ? `exited (${page.exitCode ?? 0})` : `${page.state} (${page.exitCode ?? 'n/a'})`;
        target.term.writeln(`\r\n\x1b[38;5;244m[Session ${label}]\x1b[0m`);
        void refreshSessionsAndProbe();
      }
    };

    const flushPending = () => {
      const queue = pendingPagesRef.current.get(sid) ?? [];
      while (!cancelled && !flow.isPaused() && queue.length > 0) {
        const next = queue.shift();
        if (next) writePage(next);
      }
    };

    const flow = new TerminalFlowController(undefined, (paused) => {
      if (!paused) window.setTimeout(flushPending, 0);
    });
    const flows = streamFlowRef.current;
    const pending = pendingPagesRef.current;
    flows.set(sid, flow);

    void streamConptyTerminalOutput(sid, entry.seq, (page) => {
      if (cancelled || activePtyIdRef.current !== sid) return;
      const queue = pending.get(sid) ?? [];
      if (flow.isPaused() || queue.length > 0) {
        queue.push(page);
        pending.set(sid, queue);
        if (!flow.isPaused()) flushPending();
      } else {
        writePage(page);
      }
    }).catch((err) => {
      if (!cancelled && activePtyIdRef.current === sid) {
        setErrorMsg(String(err));
        setPtyState('failed');
      }
    });

    return () => {
      cancelled = true;
      flow.reset();
      flows.delete(sid);
      pending.delete(sid);
      void stopConptyTerminalStream(sid);
      if (activeStreamSidRef.current === sid) activeStreamSidRef.current = null;
    };
  }, [open, desktopRuntime, activePtySessionId, isConptyTab, transportTab, showCliLauncher, refreshSessionsAndProbe]);

  // Poll live ACP events cleanly while Mode C is active and visible.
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
        setAcpConnectionState(res.liveActive ? 'connected' : 'disconnected');
        if (res.events.length > 0) {
          setAcpEvents((prev) => {
            const seen = new Set(prev.map((e) => e.eventId));
            const next = [...prev, ...res.events.filter((e) => !seen.has(e.eventId))];
            return next.slice(-MAX_EVENT_LOG_ITEMS);
          });
        }
      } catch (err) {
        if (!cancelled) {
          const msg = String(err);
          setErrorMsg(msg);
          setAcpLiveActive(false);
          setAcpConnectionState(/auth|login|api key|unauth/i.test(msg) ? 'auth_required' : 'disconnected');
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

  // Search active xterm buffer
  useEffect(() => {
    const sid = activeConptyTargetSid;
    const entry = sid ? termPoolRef.current.get(sid) : undefined;
    if (!searchOpen || !entry || !searchQuery.trim()) {
      setSearchMatches([]);
      setSearchIndex(0);
      return;
    }
    const matches = searchTerminalBufferLines(readXtermLines(entry.term), searchQuery);
    setSearchMatches(matches);
    setSearchIndex(0);
    if (matches.length > 0) {
      entry.term.scrollToLine(Math.max(0, matches[0].row - 3));
      entry.term.select(matches[0].col, matches[0].row, matches[0].length);
    }
  }, [searchOpen, searchQuery, activeConptyTargetSid]);

  const stepSearch = (delta: number) => {
    const entry = activeConptyTargetSid ? termPoolRef.current.get(activeConptyTargetSid) : undefined;
    if (!entry || searchMatches.length === 0) return;
    const next = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    setSearchIndex(next);
    const m = searchMatches[next];
    entry.term.scrollToLine(Math.max(0, m.row - 3));
    entry.term.select(m.col, m.row, m.length);
  };

  const verifyWorkspace = async (): Promise<string | null> => {
    try {
      let rawRoot = workspaceRoot.trim();
      if (!rawRoot || rawRoot === '.') {
        const info = await getDesktopRuntimeInfo();
        rawRoot = userHomeDir || canonicalWorkspace || info?.defaultWorkspaceRoot || '';
      }
      if (!rawRoot) {
        setErrorMsg('Select a valid absolute project or home directory first.');
        return null;
      }
      const checked = await canonicalizeRuntimeWorkspace(rawRoot);
      setCanonicalWorkspace(checked.workspaceRoot);
      if (workspaceOverride !== null) setWorkspaceOverride(checked.workspaceRoot);
      return checked.workspaceRoot;
    } catch (err) {
      setErrorMsg(`Workspace rejected: ${String(err)}`);
      return null;
    }
  };

  const attachOrInspectSession = useCallback(
    async (row: UnifiedSessionRow, forceFullHistory = false) => {
      setErrorMsg(null);
      setSessionMenuId(null);
      setConfirmRemoveSession(null);

      if (row.mode === 'acp') {
        setTransportTab('acp');
        setSelectedByMode((prev) => ({ ...prev, acp: row.sessionId }));
        setShowAcpSetup(false);
        setActiveAcpSessionId(row.sessionId);
        setAcpLiveActive(row.isLive);
        setAcpConnectionState(row.isLive ? 'connected' : 'disconnected');
        setAcpMissingSession(null);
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
          const msg = String(err);
          setAcpEvents([]);
          setAcpMissingSession({
            sessionId: row.sessionId,
            adapter: row.adapter,
            workspace: row.workingDirectory,
            reason: msg,
          });
        }
        return;
      }

      const targetMode = row.mode;
      setTransportTab(targetMode);
      setSelectedByMode((prev) => ({ ...prev, [targetMode]: row.sessionId }));
      if (targetMode === 'cli_tui') setShowCliLauncher(false);
      if (forceFullHistory) {
        setClearedSeqBySession((prev) => ({ ...prev, [row.sessionId]: 0 }));
      }

      const existingEntry = termPoolRef.current.get(row.sessionId);
      if (row.isLive) {
        const entry = ensurePooledTerminal(row.sessionId, 'live');
        activePtyIdRef.current = row.sessionId;
        activePtyStateRef.current = row.liveInfo?.state ?? 'running';
        setActivePtySessionId(row.sessionId);
        setPtyState(row.liveInfo?.state ?? 'running');
        setPtyPid(row.liveInfo?.pid ?? null);
        setPtyIsolation(row.liveInfo?.isolationClass ?? 'host_supervised');
        setWorkspaceOverride(row.workingDirectory);
        if (entry && !existingEntry) {
          entry.term.writeln(`\x1b[38;5;209mAttached to live ${displayLabelForAdapter(row.adapter)} (PID ${row.liveInfo?.pid ?? '?'})\x1b[0m`);
        } else if (entry && forceFullHistory) {
          entry.seq = 0;
          entry.term.reset();
        }
        onNotify?.(`Focused ${row.displayLabel || displayLabelForAdapter(row.adapter)}`);
        return;
      }

      // Historical read-only replay kept in its own pooled xterm (never overwrites live Shell/CLI buffers).
      try {
        const entry = ensurePooledTerminal(row.sessionId, 'historical');
        activePtyIdRef.current = null;
        activePtyStateRef.current = 'idle';
        setActivePtySessionId(null);
        setPtyState('idle');
        setPtyPid(row.persisted?.processId ?? null);
        setPtyIsolation(row.persisted?.isolationMode ?? 'host_supervised');
        setWorkspaceOverride(row.workingDirectory);
        if (entry && (!existingEntry || forceFullHistory)) {
          const hist = await getPersistedSessionHistory(row.sessionId);
          entry.term.reset();
          const cls = classifySessionLifecycleState({
            dbStatus: hist.session.status,
            liveActive: hist.liveActive,
            exitCode: hist.session.exitCode,
          });
          entry.term.writeln(`\x1b[38;5;244m[History · ${hist.session.displayLabel || displayLabelForAdapter(hist.session.adapter)} · ${cls.label} · ${hist.session.id}]\x1b[0m`);
          if (hist.transcriptText) {
            entry.term.write(hist.transcriptText.replace(/\r?\n/g, '\r\n'));
          } else {
            entry.term.writeln('\x1b[38;5;244m(No terminal transcript bytes saved for this session)\x1b[0m');
          }
        }
      } catch (err) {
        setErrorMsg(`Failed loading session transcript: ${String(err)}`);
      }
    },
    [ensurePooledTerminal, onNotify],
  );

  // Switch cleanly between Mode A / B / C while restoring that mode's last active session.
  const handleSelectMode = useCallback(
    (nextMode: WorkspaceTransportTab) => {
      setErrorMsg(null);
      setMoreMenuOpen(false);
      setSessionMenuId(null);
      setTransportTab(nextMode);
      const remembered = selectedByMode[nextMode];
      if (!remembered) {
        if (nextMode === 'cli_tui') setShowCliLauncher(true);
        if (nextMode === 'acp') setShowAcpSetup(true);
        return;
      }
      const row = unifiedSessions.find((s) => s.sessionId === remembered);
      if (row) {
        if (nextMode !== 'acp') {
          activePtyIdRef.current = row.isLive ? row.sessionId : null;
          activePtyStateRef.current = row.isLive ? row.liveInfo?.state ?? 'running' : 'idle';
          setActivePtySessionId(row.isLive ? row.sessionId : null);
          setPtyState(row.isLive ? row.liveInfo?.state ?? 'running' : 'idle');
          setPtyPid(row.liveInfo?.pid ?? row.persisted?.processId ?? null);
          setPtyIsolation(row.liveInfo?.isolationClass ?? row.persisted?.isolationMode ?? 'host_supervised');
          if (nextMode === 'cli_tui') setShowCliLauncher(false);
        } else {
          setActiveAcpSessionId(row.sessionId);
          setAcpLiveActive(row.isLive);
          setAcpConnectionState(row.isLive ? 'connected' : 'disconnected');
          setShowAcpSetup(false);
        }
      }
    },
    [selectedByMode, unifiedSessions],
  );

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

  const handleStartConpty = async (launchAdapter: ConptyAdapterId, overrideCwd?: string) => {
    if (!desktopRuntime) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      let root = overrideCwd?.trim() || '';
      if (!root) {
        const verified = await verifyWorkspace();
        if (!verified) return;
        root = verified;
      }
      const viewport = viewportHostRef.current;
      const estCols = viewport && viewport.clientWidth >= 80 ? Math.max(40, Math.floor((viewport.clientWidth - 20) / 7.6)) : 110;
      const estRows = viewport && viewport.clientHeight >= 80 ? Math.max(12, Math.floor((viewport.clientHeight - 20) / 17)) : 28;
      const owner = effectiveAgentForAdapter(launchAdapter);
      const cliSupportsSandbox =
        launchAdapter === 'gemini_cli' || launchAdapter === 'agy' || launchAdapter === 'qwen_code';

      const started = await startConptyTerminalSession({
        agentId: owner.id,
        agentName: owner.name,
        adapterId: launchAdapter,
        shellProfile: launchAdapter === 'shell' ? shellProfile : undefined,
        workspaceRoot: root,
        isolationClass: sandboxRequested && cliSupportsSandbox ? 'cli_sandbox' : 'host_supervised',
        cols: estCols,
        rows: estRows,
      });

      const sid = started.sessionInfo.sessionId;
      const targetMode: WorkspaceTransportTab = launchAdapter === 'shell' ? 'shell' : 'cli_tui';
      const entry = ensurePooledTerminal(sid, 'live');
      if (entry) {
        entry.lastCols = estCols;
        entry.lastRows = estRows;
        entry.seq = 0;
        entry.term.reset();
        entry.term.writeln(
          `\x1b[38;5;209mStarted ${displayLabelForAdapter(launchAdapter)} · PID ${started.sessionInfo.pid} in ${started.sessionInfo.workspaceRoot}\x1b[0m`,
        );
      }

      setTransportTab(targetMode);
      setSelectedByMode((prev) => ({ ...prev, [targetMode]: sid }));
      if (targetMode === 'cli_tui') setShowCliLauncher(false);
      activePtyIdRef.current = sid;
      activePtyStateRef.current = started.sessionInfo.state;
      setActivePtySessionId(sid);
      setPtyState(started.sessionInfo.state);
      setPtyPid(started.sessionInfo.pid);
      setPtyIsolation(started.sessionInfo.isolationClass);
      setTerminalTitle('');
      onNotify?.(`Started ${displayLabelForAdapter(launchAdapter)}`);
      void refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleLoadCapabilitiesAndStartAcp = async (targetAdapter?: Exclude<ConptyAdapterId, 'shell'>) => {
    if (!desktopRuntime) return;
    const chosenAdapter = targetAdapter ?? acpAdapterId;
    if (!ACP_COMPATIBLE_ADAPTERS.includes(chosenAdapter)) {
      setErrorMsg(`${displayLabelForAdapter(chosenAdapter)} does not support ACP mode. Launch it in Mode B · CLI TUI instead.`);
      return;
    }
    setErrorMsg(null);
    setLaunching(true);
    setAcpConnectionState('connecting');
    try {
      const root = await verifyWorkspace();
      if (!root) {
        setAcpConnectionState('disconnected');
        return;
      }
      const caps = await fetchRuntimeCapabilities({ ensureSidecar: true });
      setAcpCaps(caps);
      const entry = caps[chosenAdapter];
      if (!entry?.capabilities.supports_acp) {
        throw new Error(`${displayLabelForAdapter(chosenAdapter)} did not advertise ACP support.`);
      }
      if (!entry.installed) {
        throw new Error(`${displayLabelForAdapter(chosenAdapter)} is not installed on this machine.`);
      }

      const owner = effectiveAgentForAdapter(chosenAdapter);
      const started = await startAcpRuntimeSession({
        agent_id: owner.id,
        agent_name: owner.name,
        adapter_id: chosenAdapter,
        workspace_root: root,
        protocol_mode: 'acp',
        model: linkedAgent?.model,
        sandbox_mode: sandboxRequested && supportsCliSandbox ? 'cli_sandbox' : 'host_supervised',
        pure_mode: pureMode,
      });

      const sid = String(started.session_id ?? '');
      acpCursorRef.current = 0;
      setAdapterOverride(chosenAdapter);
      setTransportTab('acp');
      setSelectedByMode((prev) => ({ ...prev, acp: sid }));
      setShowAcpSetup(false);
      setActiveAcpSessionId(sid);
      setAcpLiveActive(true);
      setAcpConnectionState('connected');
      setAcpMissingSession(null);
      setAcpEvents([]);
      onNotify?.(`Started ${displayLabelForAdapter(chosenAdapter)} ACP session`);
      void refreshSessionsAndProbe();
    } catch (err) {
      const msg = String(err);
      setErrorMsg(msg);
      setAcpConnectionState(/auth|login|api key|unauth/i.test(msg) ? 'auth_required' : 'disconnected');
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
    setAcpEvents((prev) => [
      ...prev,
      {
        cursor: acpCursorRef.current + 0.5,
        schemaVersion: 1,
        eventId: `local-user-${Date.now()}`,
        type: 'terminal.output',
        occurredAt: new Date().toISOString(),
        agentId: activeSessionRow?.agentId ?? effectiveAgentForAdapter(acpAdapterId).id,
        sessionId: activeAcpSessionId,
        correlationId: activeAcpSessionId,
        source: 'ui',
        payload: { stream: 'acp', channel: 'user_prompt', text: prompt },
      },
    ]);
    try {
      await sendAcpRuntimePrompt(activeAcpSessionId, prompt, false);
    } catch (err) {
      const msg = String(err);
      setErrorMsg(msg);
      if (/auth|login|api key|unauth/i.test(msg)) setAcpConnectionState('auth_required');
    } finally {
      setAcpSending(false);
    }
  };

  const handleClearViewNonDestructive = () => {
    const sid = activeConptyTargetSid;
    const entry = sid ? termPoolRef.current.get(sid) : undefined;
    if (!entry) return;
    setClearedSeqBySession((prev) => ({ ...prev, [entry.sessionId]: entry.seq }));
    entry.term.clear();
    setMoreMenuOpen(false);
    onNotify?.('Cleared view (history preserved)');
  };

  const handleCopySelection = async () => {
    const entry = activeConptyTargetSid ? termPoolRef.current.get(activeConptyTargetSid) : undefined;
    if (!entry || !navigator.clipboard) return;
    const text = entry.term.getSelection();
    if (!text) {
      onNotify?.('Select text in the terminal first');
      return;
    }
    const clean = String(redactSensitivePayload(text));
    await navigator.clipboard.writeText(clean);
    setMoreMenuOpen(false);
    onNotify?.(`Copied ${clean.length} redacted chars`);
  };

  const handleCopyRedactedTranscript = async () => {
    if (!navigator.clipboard || !selectedSessionId) return;
    try {
      const hist = await getPersistedSessionHistory(selectedSessionId);
      const raw = hist.transcriptText || hist.events.map((e) => `${e.eventType} ${e.payloadJson}`).join('\n');
      const cleaned = String(redactSensitivePayload(raw)).slice(-32_000);
      await navigator.clipboard.writeText(cleaned);
      setMoreMenuOpen(false);
      onNotify?.(`Copied redacted transcript (${cleaned.length} chars)`);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handlePasteClipboard = async () => {
    if (!navigator.clipboard || !activePtySessionId || (ptyState !== 'running' && ptyState !== 'starting')) return;
    const text = await navigator.clipboard.readText();
    if (text) sendLivePtyInput(activePtySessionId, text);
    setMoreMenuOpen(false);
  };

  const handleStopSession = async (row: UnifiedSessionRow) => {
    setSessionMenuId(null);
    try {
      if (row.mode === 'acp') {
        await stopAcpRuntimeSession(row.sessionId);
        if (activeAcpSessionId === row.sessionId) {
          setAcpLiveActive(false);
          setAcpConnectionState('disconnected');
        }
      } else {
        const info = await terminateConptyTerminal(row.sessionId, 500);
        if (activePtyIdRef.current === row.sessionId) {
          setPtyState(info.state);
        }
      }
      onNotify?.(`Stopped ${row.displayLabel || displayLabelForAdapter(row.adapter)}`);
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleArchiveSession = async (row: UnifiedSessionRow, archive: boolean) => {
    setSessionMenuId(null);
    try {
      await archiveRuntimeSession(row.sessionId, archive);
      if (archive && selectedByMode[row.mode] === row.sessionId) {
        setSelectedByMode((prev) => ({ ...prev, [row.mode]: null }));
      }
      onNotify?.(archive ? 'Removed from recent list (audit history preserved)' : 'Restored session to recent list');
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleExecuteConfirmedRemove = async () => {
    if (!confirmRemoveSession) return;
    const target = confirmRemoveSession;
    setConfirmRemoveSession(null);
    try {
      if (target.action === 'stop_and_remove') {
        if (target.isAcp) {
          await stopAcpRuntimeSession(target.sessionId).catch(() => {});
          if (activeAcpSessionId === target.sessionId) {
            setAcpLiveActive(false);
            setAcpConnectionState('disconnected');
          }
        } else {
          await terminateConptyTerminal(target.sessionId, 500).catch(() => {});
        }
      }
      const res = await deleteLocalRuntimeSession(target.sessionId);
      const pooled = termPoolRef.current.get(target.sessionId);
      if (pooled) {
        pooled.dispose();
        termPoolRef.current.delete(target.sessionId);
      }
      setSelectedByMode((prev) => ({
        shell: prev.shell === target.sessionId ? null : prev.shell,
        cli_tui: prev.cli_tui === target.sessionId ? null : prev.cli_tui,
        acp: prev.acp === target.sessionId ? null : prev.acp,
      }));
      if (activePtyIdRef.current === target.sessionId) {
        activePtyIdRef.current = null;
        setActivePtySessionId(null);
        setPtyState('idle');
      }
      onNotify?.(res.reason);
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleClearFinished = async () => {
    setRailMenuOpen(false);
    try {
      const count = await clearFinishedRuntimeSessions(sessionScopeFilter === 'agent' ? linkedAgent?.id : null);
      onNotify?.(count > 0 ? `Archived ${count} finished session(s); running sessions untouched` : 'No finished sessions to clear');
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleSaveRename = async (sessionId: string) => {
    try {
      await renameRuntimeSession(sessionId, renameDraft.trim());
      setRenamingSessionId(null);
      setRenameDraft('');
      onNotify?.('Session renamed');
      await refreshSessionsAndProbe();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  useEffect(() => {
    if (!splitSessionId || !desktopRuntime) return;
    let cancelled = false;
    void getPersistedSessionHistory(splitSessionId)
      .then((hist) => {
        if (cancelled) return;
        const txt = hist.transcriptText || hist.events.map((e) => `[${e.eventType}] ${e.payloadJson}`).join('\n');
        setSplitTranscript({ sessionId: splitSessionId, text: String(redactSensitivePayload(txt)).slice(-12_000) });
      })
      .catch(() => {
        if (!cancelled) setSplitTranscript({ sessionId: splitSessionId, text: '' });
      });
    return () => {
      cancelled = true;
    };
  }, [desktopRuntime, splitSessionId]);

  if (!open) return null;

  const isPtyRunning = Boolean(activePtySessionId && (ptyState === 'running' || ptyState === 'starting') && transportTab !== 'acp');
  const viewClearedActive = Boolean(activePtySessionId && (clearedSeqBySession[activePtySessionId] ?? 0) > 0);
  const activeTone = badgeToneForKind(activeClassification?.kind ?? 'unknown');
  const showConptySurface = isConptyTab && !(transportTab === 'cli_tui' && showCliLauncher) && Boolean(selectedSessionId);
  const showShellEmpty = transportTab === 'shell' && !selectedSessionId;
  const showAcpEmpty = transportTab === 'acp' && (!activeAcpSessionId || showAcpSetup);

  const renderSessionGroup = (title: string, rows: UnifiedSessionRow[]) => {
    if (rows.length === 0) return null;
    return (
      <div className="space-y-1">
        <div className="px-1 pt-1 text-[9.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
          {title} ({rows.length})
        </div>
        {rows.map((row) => {
          const cls = classifySessionLifecycleState({
            dbStatus: row.persisted?.status,
            processState: row.liveInfo?.state,
            liveActive: row.isLive,
            exitCode: row.exitCode,
          });
          const tone = badgeToneForKind(cls.kind);
          const selected = row.sessionId === selectedSessionId && row.mode === transportTab;
          const tree = processTrees[row.sessionId];
          const isModeA = row.mode === 'shell';
          const sessionTitle =
            row.displayLabel || (isModeA ? 'Shell Terminal' : row.mode === 'acp' ? `${displayLabelForAdapter(row.adapter)} ACP` : `${displayLabelForAdapter(row.adapter)} TUI`);
          const menuOpen = sessionMenuId === row.sessionId;
          const isRenaming = renamingSessionId === row.sessionId;

          return (
            <div
              key={row.sessionId}
              data-testid={`persisted-session-${row.sessionId}`}
              className="relative rounded-lg px-2.5 py-2 border transition"
              style={{
                background: selected ? 'rgba(212, 98, 43, 0.16)' : row.archivedAt ? 'rgba(255,255,255,0.01)' : 'rgba(255,255,255,0.025)',
                borderColor: selected ? 'rgba(212, 98, 43, 0.55)' : 'var(--line-soft)',
                opacity: row.archivedAt ? 0.68 : 1,
              }}
            >
              {isRenaming ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveRename(row.sessionId);
                  }}
                  className="flex gap-1"
                >
                  <input
                    autoFocus
                    type="text"
                    aria-label="Rename session"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingSessionId(null);
                    }}
                    className="flex-1 min-w-0 rounded px-1.5 py-0.5 text-[11px] bg-[#141110] border"
                    style={{ borderColor: 'var(--accent)', color: 'var(--charcoal)' }}
                    placeholder="Session name"
                  />
                  <button type="submit" className="btn btn-primary text-[10px] py-0.5 px-1.5">Save</button>
                </form>
              ) : (
                <div className="flex items-start gap-1.5">
                  <button
                    type="button"
                    onClick={() => void attachOrInspectSession(row)}
                    className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                        <ProviderLogo providerKey={row.adapter} size={12} fallbackIconClass={isModeA ? 'fa-terminal' : row.mode === 'acp' ? 'fa-comments' : 'fa-code'} />
                        <span className="truncate">{sessionTitle}</span>
                      </span>
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded border shrink-0"
                        style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                      >
                        {cls.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[9.5px] font-mono mt-0.5 truncate" style={{ color: 'var(--charcoal-3)' }} title={row.workingDirectory}>
                      <span>{row.mode === 'shell' ? 'Shell' : row.mode === 'acp' ? 'ACP' : 'TUI'}</span>
                      <span>·</span>
                      <span className="truncate">{shortFolder(row.workingDirectory)}</span>
                      {!isModeA && row.agentId && !row.agentId.startsWith('agent-console-') && (
                        <>
                          <span>·</span>
                          <span className="truncate">{row.agentId}</span>
                        </>
                      )}
                    </div>
                    {tree && (
                      <div className="text-[9.5px] font-mono truncate mt-0.5" style={{ color: '#86efac' }}>
                        {tree.detectedCli ? `CLI: ${tree.detectedCli}` : 'Idle'} · {formatRssBytes(tree.totalRssBytes)}
                      </div>
                    )}
                    <div className="text-[9px] mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {shortTime(row.startedAt)} → {row.isLive ? 'Active' : shortTime(row.lastActivityAt)}
                    </div>
                  </button>

                  <div className="relative shrink-0" data-menu-root="true">
                    <button
                      type="button"
                      data-testid={`session-menu-btn-${row.sessionId}`}
                      aria-label={`Actions for ${sessionTitle}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSessionMenuId((cur) => (cur === row.sessionId ? null : row.sessionId));
                      }}
                      className="w-6 h-6 rounded flex items-center justify-center text-[11px] hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                      style={{ color: 'var(--charcoal-3)' }}
                    >
                      <i className="fa-solid fa-ellipsis-vertical" />
                    </button>
                    {menuOpen && (
                      <div
                        data-testid={`session-menu-${row.sessionId}`}
                        className="absolute right-0 top-7 z-30 w-48 rounded-lg border py-1 text-[11px] shadow-2xl"
                        style={{ background: '#1c1715', borderColor: 'var(--line)' }}
                      >
                        <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => void attachOrInspectSession(row)}>
                          Focus
                        </button>
                        <button
                          type="button"
                          className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                          style={{ color: 'var(--charcoal)' }}
                          onClick={() => {
                            setSessionMenuId(null);
                            setRenamingSessionId(row.sessionId);
                            setRenameDraft(row.displayLabel || sessionTitle);
                          }}
                        >
                          Rename
                        </button>
                        {row.isLive ? (
                          <>
                            <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: '#fde68a' }} onClick={() => void handleStopSession(row)}>
                              Stop Process Tree
                            </button>
                            <button
                              type="button"
                              data-testid={`session-stop-remove-${row.sessionId}`}
                              className="w-full text-left px-3 py-1.5 hover:bg-red-500/15 bg-transparent border-0 cursor-pointer"
                              style={{ color: '#fca5a5' }}
                              onClick={() => {
                                setSessionMenuId(null);
                                setConfirmRemoveSession({
                                  sessionId: row.sessionId,
                                  action: 'stop_and_remove',
                                  label: sessionTitle,
                                  isAcp: row.mode === 'acp',
                                  supportsRemoteDelete: false,
                                });
                              }}
                            >
                              Stop &amp; Remove…
                            </button>
                          </>
                        ) : (
                          <>
                            {row.mode !== 'acp' && (
                              <button
                                type="button"
                                className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                                style={{ color: '#86efac' }}
                                onClick={() => {
                                  setSessionMenuId(null);
                                  void handleStartConpty(row.adapter as ConptyAdapterId, row.workingDirectory);
                                }}
                              >
                                Reopen in Same Folder
                              </button>
                            )}
                            <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => void attachOrInspectSession(row, true)}>
                              Restore History
                            </button>
                            <button
                              type="button"
                              data-testid={`session-archive-${row.sessionId}`}
                              className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                              style={{ color: 'var(--charcoal-2)' }}
                              onClick={() => void handleArchiveSession(row, !row.archivedAt)}
                            >
                              {row.archivedAt ? 'Restore to Recent List' : 'Remove from Recent List'}
                            </button>
                            <button
                              type="button"
                              data-testid={`session-delete-${row.sessionId}`}
                              className="w-full text-left px-3 py-1.5 hover:bg-red-500/15 bg-transparent border-0 cursor-pointer"
                              style={{ color: '#fca5a5' }}
                              onClick={() => {
                                setSessionMenuId(null);
                                const caps = safeParseJsonRecord(row.capabilitiesJson);
                                const aCaps = caps?.agentCapabilities as Record<string, unknown> | undefined;
                                const sCaps = (aCaps?.sessionCapabilities ?? aCaps?.session_capabilities) as Record<string, unknown> | undefined;
                                setConfirmRemoveSession({
                                  sessionId: row.sessionId,
                                  action: 'delete_local',
                                  label: sessionTitle,
                                  isAcp: row.mode === 'acp',
                                  supportsRemoteDelete: Boolean(sCaps && 'delete' in sCaps),
                                });
                              }}
                            >
                              Delete Local Record…
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const workspaceBody = (
    <div
      className={
        embedded
          ? 'w-full h-full flex-1 flex flex-col min-h-0 overflow-hidden'
          : `w-full ${isMaximized ? 'h-screen max-w-none rounded-none border-0' : 'max-w-6xl h-[88vh] rounded-xl border'} flex flex-col overflow-hidden shadow-2xl`
      }
      data-testid={embedded ? 'runtime-terminal-modal' : undefined}
      style={{ background: '#141110', borderColor: 'var(--line)', color: 'var(--charcoal)' }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Clean Single Header: Modes + Active Status + Maximize/Restore + Overflow */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b shrink-0"
        style={{ borderColor: 'var(--line-soft)', background: 'rgba(28, 23, 21, 0.94)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            className="btn text-[11px] py-1 px-2 shrink-0"
            onClick={() => setRailCollapsed((v) => !v)}
            title={railCollapsed ? 'Show sessions list' : 'Hide sessions list'}
            data-testid="terminal-toggle-rail-btn"
          >
            <i className={`fa-solid ${railCollapsed ? 'fa-sidebar' : 'fa-angles-left'}`} aria-hidden="true" />
          </button>

          {/* Mutually Exclusive Mode Selector */}
          <div
            className="inline-flex rounded-lg p-0.5 border shrink-0"
            role="tablist"
            aria-label="Terminal mode"
            style={{ borderColor: 'var(--line-soft)', background: '#141110' }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={transportTab === 'shell'}
              data-testid="tab-conpty-mode"
              onClick={() => handleSelectMode('shell')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium transition border-0 cursor-pointer"
              style={
                transportTab === 'shell'
                  ? { background: 'rgba(34, 197, 94, 0.2)', color: '#86efac' }
                  : { background: 'transparent', color: 'var(--charcoal-3)' }
              }
            >
              Shell
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={transportTab === 'cli_tui'}
              data-testid="tab-cli-tui-mode"
              onClick={() => handleSelectMode('cli_tui')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium transition border-0 cursor-pointer"
              style={
                transportTab === 'cli_tui'
                  ? { background: 'rgba(212, 98, 43, 0.24)', color: '#fdba74' }
                  : { background: 'transparent', color: 'var(--charcoal-3)' }
              }
            >
              CLI TUI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={transportTab === 'acp'}
              data-testid="tab-acp-mode"
              onClick={() => handleSelectMode('acp')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium transition border-0 cursor-pointer"
              style={
                transportTab === 'acp'
                  ? { background: 'rgba(168, 85, 247, 0.24)', color: '#e9d5ff' }
                  : { background: 'transparent', color: 'var(--charcoal-3)' }
              }
            >
              ACP Session
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 min-w-0 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
            <span className="truncate">
              {activeSessionRow
                ? activeSessionRow.displayLabel || displayLabelForAdapter(activeSessionRow.adapter)
                : MODE_HELPER_TEXT[transportTab]}
            </span>
            {activeSessionRow && (
              <span className="font-mono text-[10px] truncate" title={activeSessionRow.workingDirectory}>
                · {shortFolder(activeSessionRow.workingDirectory)}
              </span>
            )}
            {terminalTitle && showConptySurface && (
              <span className="font-mono text-[10px] truncate max-w-[160px]" style={{ color: 'var(--charcoal-2)' }}>
                · {terminalTitle}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeClassification && (showConptySurface || (transportTab === 'acp' && !showAcpEmpty)) && (
            <span
              className="px-2 py-0.5 rounded text-[10px] border"
              data-testid="terminal-session-state-badge"
              style={{ background: activeTone.bg, color: activeTone.color, borderColor: activeTone.border }}
            >
              {activeClassification.label}
            </span>
          )}
          <span
            data-testid="isolation-truth-badge"
            className="hidden sm:inline px-1.5 py-0.5 rounded text-[10px]"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid var(--line-soft)', color: 'var(--charcoal-3)' }}
            title={showConptySurface && ptyPid ? `PID ${ptyPid}` : undefined}
          >
            {showConptySurface && ptyPid ? `PID ${ptyPid}` : formatIsolationBadge(ptyIsolation)}
          </span>

          {/* Contextual Primary New Action */}
          {transportTab === 'shell' && (
            <button
              type="button"
              data-testid="launch-conpty-btn"
              disabled={!desktopRuntime || launching}
              onClick={() => void handleStartConpty('shell')}
              className="btn btn-primary text-[11px] py-1 px-2.5 disabled:opacity-40"
            >
              {launching ? 'Starting…' : '+ New Shell'}
            </button>
          )}
          {transportTab === 'cli_tui' && !showCliLauncher && (
            <button
              type="button"
              data-testid="show-cli-launcher-btn"
              onClick={() => setShowCliLauncher(true)}
              className="btn text-[11px] py-1 px-2.5"
            >
              + New CLI
            </button>
          )}
          {transportTab === 'acp' && !showAcpSetup && (
            <button
              type="button"
              data-testid="show-acp-setup-btn"
              onClick={() => setShowAcpSetup(true)}
              className="btn text-[11px] py-1 px-2.5"
            >
              + New ACP
            </button>
          )}

          {/* Single Maximize / Restore Action */}
          <button
            type="button"
            data-testid="terminal-maximize-btn"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? 'Restore terminal layout' : 'Maximize terminal'}
            title={isMaximized ? 'Restore Terminal Layout (Ctrl+Shift+M)' : 'Maximize Terminal (Ctrl+Shift+M)'}
            className="btn text-[11px] py-1 px-2"
            style={isMaximized ? { borderColor: 'var(--accent)', color: '#fdba74' } : undefined}
          >
            <i className={`fa-solid ${isMaximized ? 'fa-compress' : 'fa-expand'}`} />
          </button>

          {/* Compact Overflow Menu for Secondary Actions */}
          <div className="relative" data-menu-root="true">
            <button
              type="button"
              data-testid="terminal-more-menu-btn"
              aria-label="More terminal actions"
              title="More actions"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="btn text-[11px] py-1 px-2"
            >
              <i className="fa-solid fa-ellipsis" />
            </button>
            {moreMenuOpen && (
              <div
                className="absolute right-0 top-9 z-40 w-52 rounded-lg border py-1 text-[11px] shadow-2xl"
                style={{ background: '#1c1715', borderColor: 'var(--line)' }}
              >
                {isConptyTab && showConptySurface && (
                  <>
                    <button type="button" data-testid="terminal-search-toggle-btn" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => { setSearchOpen(true); setMoreMenuOpen(false); }}>
                      Search Buffer (Ctrl+F)
                    </button>
                    <button type="button" data-testid="terminal-copy-btn" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => void handleCopySelection()}>
                      Copy Selection
                    </button>
                    <button type="button" data-testid="terminal-paste-btn" disabled={!isPtyRunning} className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer disabled:opacity-40" style={{ color: 'var(--charcoal)' }} onClick={() => void handlePasteClipboard()}>
                      Paste
                    </button>
                    <button type="button" data-testid="terminal-clear-view-btn" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={handleClearViewNonDestructive}>
                      Clear View (Keep History)
                    </button>
                    {viewClearedActive && activeSessionRow && (
                      <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: '#fdba74' }} onClick={() => { setMoreMenuOpen(false); void attachOrInspectSession(activeSessionRow, true); }}>
                        Restore Full History
                      </button>
                    )}
                    {isPtyRunning && activePtySessionId && (
                      <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: '#fde68a' }} onClick={() => { setMoreMenuOpen(false); void interruptConptyTerminal(activePtySessionId); }}>
                        Send Ctrl+C Interrupt
                      </button>
                    )}
                  </>
                )}
                {selectedSessionId && (
                  <button type="button" data-testid="terminal-copy-transcript-btn" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => void handleCopyRedactedTranscript()}>
                    Copy Redacted Transcript
                  </button>
                )}
                {selectedSessionId && (
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                    style={{ color: 'var(--charcoal)' }}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSplitSessionId((cur) => (cur === selectedSessionId ? null : selectedSessionId));
                    }}
                  >
                    {splitSessionId ? 'Close Split Compare' : 'Open Split Compare'}
                  </button>
                )}
                {onPinToProjector && selectedSessionId && (
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                    style={{ color: 'var(--charcoal)' }}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onPinToProjector({
                        agentId: activeSessionRow?.agentId ?? effectiveAgentForAdapter('shell').id,
                        sessionId: selectedSessionId,
                        label: activeSessionRow?.displayLabel || displayLabelForAdapter(activeSessionRow?.adapter ?? 'shell'),
                      });
                    }}
                  >
                    Pin to Office Projector
                  </button>
                )}
                {onOpenInspector && (
                  <button
                    type="button"
                    data-testid="terminal-open-inspector-btn"
                    className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer"
                    style={{ color: '#d8b4fe' }}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenInspector({
                        agentId: activeSessionRow?.agentId ?? linkedAgent?.id ?? null,
                        sessionId: selectedSessionId ?? null,
                      });
                    }}
                  >
                    Open in Inspector
                  </button>
                )}
                {isPtyRunning && activePtySessionId && (
                  <button
                    type="button"
                    data-testid="terminal-terminate-btn"
                    className="w-full text-left px-3 py-1.5 hover:bg-red-500/15 bg-transparent border-0 cursor-pointer"
                    style={{ color: '#fca5a5' }}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmRemoveSession({
                        sessionId: activePtySessionId,
                        action: 'stop_and_remove',
                        label: activeSessionRow?.displayLabel || displayLabelForAdapter(activeSessionRow?.adapter ?? 'shell'),
                        isAcp: false,
                        supportsRemoteDelete: false,
                      });
                    }}
                  >
                    Stop &amp; Remove Process…
                  </button>
                )}
                {!embedded && (
                  <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal-3)' }} onClick={onClose}>
                    Close Workspace
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Banner (Stop & Remove / Delete Local Record) */}
      {confirmRemoveSession && (
        <div
          data-testid="session-remove-confirm-bar"
          className="px-4 py-2 border-b text-xs flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{ background: 'rgba(239, 68, 68, 0.14)', borderColor: 'rgba(239, 68, 68, 0.45)', color: '#fecaca' }}
        >
          <div className="space-y-0.5">
            <div>
              <strong>{confirmRemoveSession.action === 'stop_and_remove' ? 'Stop process tree & remove' : 'Delete local record'}:</strong>{' '}
              {confirmRemoveSession.label}
            </div>
            <div className="text-[10.5px]" style={{ color: '#fca5a5' }}>
              {confirmRemoveSession.isAcp && !confirmRemoveSession.supportsRemoteDelete
                ? 'Remote ACP deletion is not advertised by this agent; this removes/archives only AtelierOS’s local record. Linked task/audit records are always preserved.'
                : 'Linked task history, execution events, and approval records are always preserved (archived if referenced).'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="terminal-confirm-terminate-btn"
              onClick={() => void handleExecuteConfirmedRemove()}
              className="btn text-[11px] py-1 px-2.5"
              style={{ background: 'rgba(239, 68, 68, 0.3)', borderColor: 'rgba(239, 68, 68, 0.65)', color: '#fff' }}
            >
              Confirm
            </button>
            <button type="button" onClick={() => setConfirmRemoveSession(null)} className="btn text-[11px] py-1 px-2.5">
              Cancel
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-1.5 border-b text-xs flex items-center justify-between gap-2 shrink-0" style={{ background: 'rgba(239, 68, 68, 0.12)', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#fca5a5' }}>
          <span className="truncate">{errorMsg}</span>
          <button type="button" className="text-[10px] underline bg-transparent border-0 text-inherit cursor-pointer" onClick={() => setErrorMsg(null)}>Dismiss</button>
        </div>
      )}

      {/* Main Split: Session Rail + Single Canonical Active Surface */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {!railCollapsed && (
          <aside
            className="w-64 border-r flex flex-col min-h-0 shrink-0"
            style={{ borderColor: 'var(--line-soft)', background: 'rgba(18, 15, 14, 0.92)' }}
          >
            <div className="px-3 py-2 border-b flex items-center justify-between gap-1 shrink-0" style={{ borderColor: 'var(--line-soft)' }}>
              <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
                Sessions ({unifiedSessions.length})
              </span>
              <div className="flex items-center gap-1 relative" data-menu-root="true">
                {linkedAgent?.id && (
                  <button
                    type="button"
                    className="text-[9.5px] px-1.5 py-0.5 rounded border bg-transparent cursor-pointer"
                    style={{ borderColor: 'var(--line-soft)', color: sessionScopeFilter === 'agent' ? 'var(--accent)' : 'var(--charcoal-3)' }}
                    onClick={() => setSessionScopeFilter((m) => (m === 'all' ? 'agent' : 'all'))}
                  >
                    {sessionScopeFilter === 'all' ? 'All' : 'Agent'}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="sessions-overflow-btn"
                  aria-label="Session list options"
                  onClick={() => setRailMenuOpen((v) => !v)}
                  className="text-[11px] px-1.5 py-0.5 rounded border bg-transparent cursor-pointer"
                  style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-2)' }}
                >
                  <i className="fa-solid fa-ellipsis" />
                </button>
                {railMenuOpen && (
                  <div
                    data-testid="sessions-overflow-menu"
                    className="absolute right-0 top-7 z-30 w-48 rounded-lg border py-1 text-[11px] shadow-2xl"
                    style={{ background: '#1c1715', borderColor: 'var(--line)' }}
                  >
                    <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal)' }} onClick={() => { setRailMenuOpen(false); void refreshSessionsAndProbe(); }}>
                      Refresh List
                    </button>
                    <button type="button" data-testid="clear-finished-sessions-btn" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: '#fde68a' }} onClick={() => void handleClearFinished()}>
                      Clear Finished Sessions
                    </button>
                    <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-white/10 bg-transparent border-0 cursor-pointer" style={{ color: 'var(--charcoal-2)' }} onClick={() => { setShowArchived((v) => !v); setRailMenuOpen(false); }}>
                      {showArchived ? 'Hide Archived' : 'Show Archived'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scroll-thin p-2 space-y-2.5" data-testid="terminal-sessions-list">
              {unifiedSessions.length === 0 ? (
                <div className="text-xs px-2 py-5 text-center leading-relaxed" data-testid="terminal-sessions-empty" style={{ color: 'var(--charcoal-3)' }}>
                  {desktopRuntime
                    ? 'No sessions yet. Launch a Shell, CLI TUI, or ACP session.'
                    : 'Browser preview mode — native Windows terminals require the desktop app.'}
                </div>
              ) : (
                <>
                  {renderSessionGroup('Running', groupedSessions.running)}
                  {renderSessionGroup('Stopped', groupedSessions.stopped)}
                  {renderSessionGroup('Recent history', groupedSessions.recent)}
                </>
              )}
            </div>
          </aside>
        )}

        {/* Single Canonical Active Viewport — Strictly ONE Visible Primary Surface at Any Time */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#141110]">
          {/* Inline Buffer Search Bar */}
          {searchOpen && showConptySurface && (
            <div data-testid="terminal-search-bar" className="px-3 py-1.5 border-b flex items-center gap-2 text-xs shrink-0" style={{ background: 'rgba(28, 23, 21, 0.95)', borderColor: 'var(--line-soft)' }}>
              <input
                type="text"
                aria-label="Search terminal output"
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
              <button type="button" onClick={() => stepSearch(-1)} className="btn text-[10px] py-0.5 px-1.5">Prev</button>
              <button type="button" onClick={() => stepSearch(1)} className="btn text-[10px] py-0.5 px-1.5">Next</button>
              <button type="button" onClick={() => setSearchOpen(false)} className="btn text-[10px] py-0.5 px-1.5">
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
          )}

          {/* 1. ConPTY Surface (hidden via display:none when showing launcher/empty/ACP — ZERO overlapping layers!) */}
          <div
            className={`flex-1 min-h-0 min-w-0 p-2 ${splitSessionId && showConptySurface ? 'grid grid-cols-1 md:grid-cols-2 gap-2' : 'flex flex-col'}`}
            style={{ display: showConptySurface ? (splitSessionId ? 'grid' : 'flex') : 'none' }}
          >
            <div
              ref={viewportHostRef}
              data-testid="xterm-conpty-container"
              onMouseDown={() => {
                const entry = activeConptyTargetSid ? termPoolRef.current.get(activeConptyTargetSid) : undefined;
                entry?.term.focus();
              }}
              className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden rounded-lg border p-1"
              style={{ background: '#141110', borderColor: 'var(--line-soft)' }}
            />
            {splitSessionId && showConptySurface && (
              <div data-testid="terminal-split-compare-pane" className="flex flex-col min-h-0 rounded-lg border p-2 overflow-hidden" style={{ background: 'rgba(18, 15, 14, 0.95)', borderColor: 'rgba(168, 85, 247, 0.35)' }}>
                <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b text-[10.5px] font-mono" style={{ borderColor: 'var(--line-soft)' }}>
                  <span style={{ color: '#d8b4fe' }}>Read-Only Transcript: {splitSessionId.slice(0, 14)}</span>
                  <button type="button" className="btn text-[10px] py-0 px-1.5" onClick={() => setSplitSessionId(null)}>Close</button>
                </div>
                <pre className="flex-1 min-h-0 overflow-auto scroll-thin font-mono text-[10px] whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                  {(splitTranscript?.sessionId === splitSessionId ? splitTranscript.text : '') || 'No transcript output saved yet.'}
                </pre>
              </div>
            )}
          </div>

          {/* 2. Mode A Empty State */}
          {showShellEmpty && (
            <div className="flex-1 flex items-center justify-center p-6 overflow-y-auto">
              <div className="max-w-lg w-full rounded-xl border p-6 space-y-4 text-center" style={{ borderColor: 'var(--line-soft)', background: 'rgba(28, 23, 21, 0.65)' }}>
                <div className="w-10 h-10 mx-auto rounded-lg flex items-center justify-center" style={{ background: 'rgba(34, 197, 94, 0.14)', color: '#86efac' }}>
                  <i className="fa-solid fa-terminal text-base" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold">Interactive Shell</h2>
                  <p className="text-xs" style={{ color: 'var(--charcoal-3)' }}>{MODE_HELPER_TEXT.shell}</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left text-xs">
                  <label className="space-y-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>Shell profile</span>
                    <select
                      data-testid="shell-profile-select"
                      aria-label="Shell profile"
                      value={shellProfile}
                      onChange={(e) => setShellProfile(e.target.value as ShellProfileId)}
                      className="w-full rounded px-2.5 py-1.5 text-xs border bg-[#141110]"
                      style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                    >
                      <option value="auto">Auto (PowerShell / CMD)</option>
                      <option value="powershell">Windows PowerShell</option>
                      <option value="cmd">Command Prompt (CMD)</option>
                      <option value="pwsh">PowerShell 7 (pwsh)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>Starting folder</span>
                    <input
                      type="text"
                      aria-label="Shell starting folder"
                      data-testid="runtime-workspace-input"
                      value={workspaceRoot}
                      onChange={(e) => {
                        setWorkspaceOverride(e.target.value);
                        onSelectProjectRoot?.(e.target.value);
                      }}
                      placeholder="C:\Users\..."
                      className="w-full rounded px-2.5 py-1.5 text-xs font-mono border bg-[#141110]"
                      style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!desktopRuntime || launching}
                  onClick={() => void handleStartConpty('shell')}
                  className="btn btn-primary text-xs py-1.5 px-4 disabled:opacity-40"
                >
                  {launching ? 'Starting…' : 'Open Shell Terminal'}
                </button>
                {!desktopRuntime && (
                  <div className="text-[11px]" style={{ color: '#fde68a' }}>
                    Browser Preview Mode — native Windows ConPTY requires the Tauri desktop app.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. Mode B CLI TUI Full-Viewport Launcher (never stacked above a live Shell terminal!) */}
          {transportTab === 'cli_tui' && (showCliLauncher || !selectedSessionId) && (
            <div className="flex-1 overflow-y-auto scroll-thin p-5" data-testid="cli-tui-launcher-grid">
              <div className="max-w-4xl mx-auto space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Launch Interactive CLI TUI</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {MODE_HELPER_TEXT.cli_tui} Launches the tool’s full-screen terminal interface inside the main viewport.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="refresh-cli-catalogue-btn"
                      disabled={!desktopRuntime}
                      onClick={() => void refreshSessionsAndProbe()}
                      className="btn text-[11px] py-1 px-2.5"
                    >
                      <i className="fa-solid fa-rotate mr-1" /> Refresh
                    </button>
                    {selectedSessionId && (
                      <button type="button" onClick={() => setShowCliLauncher(false)} className="btn text-[11px] py-1 px-2.5">
                        Back to Active TUI
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    aria-label="CLI TUI working folder"
                    value={workspaceRoot}
                    onChange={(e) => {
                      setWorkspaceOverride(e.target.value);
                      onSelectProjectRoot?.(e.target.value);
                    }}
                    placeholder="Project / working directory…"
                    className="flex-1 min-w-[240px] rounded px-2.5 py-1.5 text-xs font-mono border bg-[#141110]"
                    style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                  />
                  <label className="flex items-center gap-1.5 cursor-pointer text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                    <input type="checkbox" checked={sandboxRequested} onChange={(e) => setSandboxRequested(e.target.checked)} />
                    Sandbox (when supported)
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {installations
                    .filter((i) => i.adapterId !== 'shell')
                    .map((inst) => {
                      const ready = inst.installationState === 'ready';
                      const supportsConpty = inst.supportedModes.includes('conpty');
                      const authOk = inst.authState === 'authenticated' || inst.authState === 'ok';
                      return (
                        <div
                          key={inst.adapterId}
                          data-testid={`cli-launcher-card-${inst.adapterId}`}
                          className="rounded-xl border p-3.5 flex flex-col justify-between gap-3"
                          style={{
                            borderColor: ready ? 'rgba(212, 98, 43, 0.4)' : 'var(--line-soft)',
                            background: ready ? 'rgba(28, 23, 21, 0.92)' : 'rgba(20, 17, 16, 0.65)',
                            opacity: ready ? 1 : 0.72,
                          }}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-2 font-semibold text-xs truncate">
                                <ProviderLogo providerKey={inst.adapterId} size={15} fallbackIconClass="fa-terminal" />
                                <span className="truncate">{inst.displayName}</span>
                              </span>
                              <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: ready ? 'rgba(212, 98, 43, 0.16)' : 'rgba(255,255,255,0.05)', color: ready ? '#fdba74' : 'var(--charcoal-3)' }}>
                                {ready ? 'Installed' : 'Not installed'}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }} title={inst.executablePath ?? inst.installHint ?? ''}>
                              {ready ? inst.version || 'Version unknown' : inst.installHint || 'Not detected on PATH'}
                            </div>
                            <div className="flex flex-wrap gap-1 text-[9.5px] font-mono">
                              <span className="px-1.5 py-0.5 rounded" style={{ background: authOk ? 'rgba(52,211,153,0.14)' : 'rgba(251,191,36,0.12)', color: authOk ? '#86efac' : ready ? '#fde68a' : 'var(--charcoal-3)' }}>
                                {!ready ? 'Unavailable' : authOk ? 'Auth verified' : inst.authState === 'auth_required' ? 'Auth required' : 'Sign in inside TUI'}
                              </span>
                              {inst.supportedProtocols.includes('acp') && (
                                <span className="px-1.5 py-0.5 rounded bg-purple-500/15" style={{ color: '#d8b4fe' }}>ACP</span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid={`launch-cli-tui-${inst.adapterId}`}
                            disabled={!desktopRuntime || !ready || !supportsConpty || launching}
                            onClick={() => void handleStartConpty(inst.adapterId as ConptyAdapterId)}
                            className="btn btn-primary text-xs py-1.5 justify-center disabled:opacity-35 disabled:cursor-not-allowed"
                          >
                            {!ready ? 'Not Installed' : `Open ${inst.adapterId === 'opencode' ? 'OpenCode' : displayLabelForAdapter(inst.adapterId)} TUI`}
                          </button>
                        </div>
                      );
                    })}
                </div>
                {desktopRuntime && installations.filter((i) => i.adapterId !== 'shell').length === 0 && (
                  <div className="text-xs text-center py-6" style={{ color: 'var(--charcoal-3)' }}>Probing installed coding CLIs…</div>
                )}
              </div>
            </div>
          )}

          {/* 4. Mode C ACP Full-Viewport Surface */}
          {transportTab === 'acp' && showAcpEmpty && (
            <div className="flex-1 overflow-y-auto scroll-thin p-5" data-testid="acp-empty-setup">
              <div className="max-w-3xl mx-auto space-y-5">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold" style={{ color: 'var(--charcoal)' }}>ACP Sessions</h2>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
                    Connect to a compatible coding agent and interact with it through structured messages, task progress, tool activity and session history.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
                    1. Choose a compatible ACP agent
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {ACP_COMPATIBLE_ADAPTERS.map((aid) => {
                      const inst = installations.find((i) => i.adapterId === aid);
                      const cap = acpCaps[aid];
                      const installed = inst ? inst.installationState === 'ready' : Boolean(cap?.installed);
                      const statusLabel = !desktopRuntime
                        ? 'Native required'
                        : !installed
                          ? 'Not installed'
                          : acpConnectionState === 'auth_required' && acpAdapterId === aid
                            ? 'Authentication required'
                            : cap?.capabilities && !cap.capabilities.supports_acp
                              ? 'ACP unsupported'
                              : 'Available';
                      const selected = acpAdapterId === aid;
                      return (
                        <button
                          key={aid}
                          type="button"
                          disabled={!installed}
                          data-testid={`acp-agent-card-${aid}`}
                          onClick={() => setAdapterOverride(aid)}
                          className="rounded-xl border p-3 text-left space-y-1.5 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-55"
                          style={{
                            borderColor: selected && installed ? 'rgba(168, 85, 247, 0.7)' : 'var(--line-soft)',
                            background: selected && installed ? 'rgba(168, 85, 247, 0.14)' : 'rgba(28, 23, 21, 0.7)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold text-xs" style={{ color: 'var(--charcoal)' }}>
                              <ProviderLogo providerKey={aid} size={14} fallbackIconClass="fa-microchip" />
                              {displayLabelForAdapter(aid)}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono" style={{ color: statusLabel === 'Available' ? '#86efac' : statusLabel === 'Authentication required' ? '#fde68a' : 'var(--charcoal-3)' }}>
                            {statusLabel}{inst?.version ? ` · ${inst.version}` : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    Not ACP-native: {NON_ACP_CLI_ADAPTERS.map(displayLabelForAdapter).join(', ')} — open them in <strong>CLI TUI</strong> mode instead.
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-3)' }}>
                    2. Choose project / workspace
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="ACP working folder"
                      value={workspaceRoot}
                      onChange={(e) => {
                        setWorkspaceOverride(e.target.value);
                        onSelectProjectRoot?.(e.target.value);
                      }}
                      placeholder="Absolute project path…"
                      className="flex-1 min-w-[240px] rounded px-3 py-1.5 text-xs font-mono border bg-[#141110]"
                      style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                    />
                    <label className="flex items-center gap-1.5 text-[11px] cursor-pointer" style={{ color: 'var(--charcoal-3)' }}>
                      <input type="checkbox" checked={pureMode} onChange={(e) => setPureMode(e.target.checked)} />
                      Pure mode
                    </label>
                    <button
                      type="button"
                      data-testid="launch-acp-btn"
                      disabled={
                        !desktopRuntime ||
                        launching ||
                        !workspaceRoot.trim() ||
                        !(installations.find((i) => i.adapterId === acpAdapterId)?.installationState === 'ready')
                      }
                      onClick={() => void handleLoadCapabilitiesAndStartAcp()}
                      className="btn text-xs py-1.5 px-4 disabled:opacity-40"
                      style={{ background: 'rgba(168, 85, 247, 0.24)', borderColor: 'rgba(168, 85, 247, 0.55)', color: '#f3e8ff' }}
                    >
                      {launching ? 'Connecting…' : `Start ${displayLabelForAdapter(acpAdapterId)} ACP Session`}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {transportTab === 'acp' && activeAcpSessionId && !showAcpSetup && (
            <div className="flex-1 flex flex-col min-h-0 p-3 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b text-[11px]" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <ProviderLogo providerKey={activeSessionRow?.adapter ?? acpAdapterId} size={14} fallbackIconClass="fa-microchip" />
                  <span className="font-semibold">{activeSessionRow?.displayLabel || `${displayLabelForAdapter(activeSessionRow?.adapter ?? acpAdapterId)} ACP`}</span>
                  <span className="px-1.5 py-0.5 rounded font-mono text-[9.5px]" style={{
                    background: acpConnectionState === 'connected' ? 'rgba(52,211,153,0.14)' : acpConnectionState === 'auth_required' ? 'rgba(245,158,11,0.18)' : 'rgba(255,255,255,0.06)',
                    color: acpConnectionState === 'connected' ? '#86efac' : acpConnectionState === 'auth_required' ? '#fde68a' : 'var(--charcoal-3)',
                  }}>
                    {acpConnectionState === 'connected' ? 'Connected' : acpConnectionState === 'connecting' ? 'Connecting' : acpConnectionState === 'auth_required' ? 'Auth Required' : 'Disconnected'}
                  </span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                    Local: {activeAcpSessionId.slice(0, 12)}
                    {activeSessionRow?.upstreamSessionId ? ` · Upstream: ${activeSessionRow.upstreamSessionId.slice(0, 14)}` : ''}
                  </span>
                  {!activeAcpSessionSupportsDelete && (
                    <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }} title="This agent did not advertise session/delete">
                      · Remote delete unavailable
                    </span>
                  )}
                </div>
                {acpLiveActive && (
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => void interruptAcpRuntimeSession(activeAcpSessionId)} className="btn text-[10.5px] py-0.5 px-2">
                      Cancel Turn
                    </button>
                    <button
                      type="button"
                      onClick={() => activeSessionRow && void handleStopSession(activeSessionRow)}
                      className="btn text-[10.5px] py-0.5 px-2"
                      style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}
                    >
                      Stop
                    </button>
                  </div>
                )}
              </div>

              {acpMissingSession && (
                <div
                  data-testid="acp-missing-session-recovery"
                  className="rounded-lg border p-3 text-xs space-y-2 shrink-0"
                  style={{ background: 'rgba(245, 158, 11, 0.1)', borderColor: 'rgba(245, 158, 11, 0.45)', color: '#fde68a' }}
                >
                  <div className="font-semibold">Session no longer available</div>
                  <div className="text-[11px] font-mono break-all" style={{ color: 'var(--charcoal-2)' }}>
                    Session: {acpMissingSession.sessionId} · Adapter: {acpMissingSession.adapter} · Workspace: {acpMissingSession.workspace}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                    Local metadata was preserved and no history was fabricated. {acpMissingSession.reason}
                  </div>
                  <button
                    type="button"
                    data-testid="acp-start-new-session-btn"
                    onClick={() => {
                      setAcpMissingSession(null);
                      setShowAcpSetup(true);
                    }}
                    className="btn btn-primary text-[11px] py-1 px-2.5"
                  >
                    Start New Session
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto scroll-thin rounded-lg border p-3" style={{ background: '#141110', borderColor: 'var(--line-soft)' }}>
                <AcpEventStreamView events={acpEvents} />
              </div>

              <form onSubmit={(e) => void handleSendAcpPrompt(e)} className="flex gap-2 shrink-0">
                <input
                  type="text"
                  aria-label="Send a prompt to the ACP agent"
                  data-testid="acp-prompt-input"
                  value={acpPromptInput}
                  onChange={(e) => setAcpPromptInput(e.target.value)}
                  placeholder={acpLiveActive ? 'Send a message to the ACP agent…' : 'Session is closed — start a new ACP session to send prompts.'}
                  className="flex-1 rounded px-3 py-1.5 text-xs border bg-[#141110]"
                  style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                />
                <button
                  type="submit"
                  disabled={!desktopRuntime || !acpLiveActive || !acpPromptInput.trim() || acpSending}
                  className="btn text-xs py-1.5 px-4 disabled:opacity-40"
                  style={{ background: 'rgba(168, 85, 247, 0.24)', borderColor: 'rgba(168, 85, 247, 0.55)', color: '#f3e8ff' }}
                >
                  {acpSending ? 'Sending…' : 'Send'}
                </button>
              </form>
            </div>
          )}
        </main>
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
