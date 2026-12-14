import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  decideApproval,
  extractTargetPaths,
  listApprovals,
  listExecutionEvents,
  listLiveSupervisedSessions,
  listProcessRuns,
  parsePolicyProfileName,
  verifyOrchestratorTask,
  type ApprovalRequestRecord,
  type ProcessRunRecord,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import {
  formatIsolationBadge,
  listPersistedRuntimeSessions,
  type AgentSessionRecord,
  type ExecutionEventRecord,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import {
  classifySessionLifecycleState,
  extractTelemetrySummary,
  formatTelemetryMetric,
  parseVerificationReport,
  redactSensitivePayload,
  safeParseJsonRecord,
} from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';

export interface AgentInspectorViewProps {
  open: boolean;
  initialContext?: InspectorTargetContext | null;
  agents: RuntimeAgentRecord[];
  tasks: TaskRecord[];
  onClose: () => void;
  onOpenTerminal?: (agent: { id: string; name: string; harness?: string; model?: string; sessionId?: string }) => void;
  onRefreshWorkspace?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

function parseJsonStringArray(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function shortTimestamp(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function stateBadgeStyle(kind: 'ok' | 'warn' | 'err' | 'ai' | 'neutral'): { bg: string; color: string; border: string } {
  if (kind === 'ok') return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  if (kind === 'warn') return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  if (kind === 'err') return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  if (kind === 'ai') return { bg: 'rgba(168, 85, 247, 0.16)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.45)' };
  return { bg: 'rgba(255, 255, 255, 0.05)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

function statusKind(val?: string | null): 'ok' | 'warn' | 'err' | 'ai' | 'neutral' {
  const s = (val ?? '').toLowerCase();
  if (s === 'done' || s === 'completed' || s === 'approved' || s === 'ready' || s === 'exited') return 'ok';
  if (s === 'doing' || s === 'working' || s === 'running' || s === 'starting' || s === 'queued' || s === 'pending' || s === 'waiting_approval' || s === 'waiting_input') return 'warn';
  if (s === 'failed' || s === 'denied' || s === 'blocked' || s === 'error' || s === 'expired' || s === 'disconnected') return 'err';
  if (s === 'review') return 'ai';
  return 'neutral';
}

export const AgentInspectorView: FC<AgentInspectorViewProps> = ({
  open,
  initialContext,
  agents,
  tasks,
  onClose,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const desktop = isTauriDesktop();
  const initialMatchedTask = initialContext?.taskId ? tasks.find((t) => t.id === initialContext.taskId) : undefined;
  const initialAgentResolved = initialContext?.agentId || initialMatchedTask?.ownerAgentId || agents[0]?.id || '';
  const initialTaskResolved =
    initialContext?.taskId ||
    (initialAgentResolved ? tasks.find((t) => t.ownerAgentId === initialAgentResolved)?.id ?? '' : tasks[0]?.id ?? '');

  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentResolved);
  const [selectedTaskId, setSelectedTaskId] = useState<string>(initialTaskResolved);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialContext?.sessionId ?? '');

  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [liveSessions, setLiveSessions] = useState<SupervisedSessionInfo[]>([]);
  const [processRuns, setProcessRuns] = useState<ProcessRunRecord[]>([]);
  const [events, setEvents] = useState<ExecutionEventRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const maxSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadSnapshot = useCallback(async (incrementalOnly: boolean) => {
    if (!open || !desktop) return;
    if (!incrementalOnly) setLoading(true);
    try {
      const targetAgent = selectedAgentId || null;
      const filterTask = !targetAgent && selectedTaskId ? selectedTaskId : null;
      const filterSession = !targetAgent && !filterTask && selectedSessionId ? selectedSessionId : null;

      if (incrementalOnly && maxSeqRef.current > 0) {
        const [deltaEvents, liveRows, approvalRows] = await Promise.all([
          listExecutionEvents({
            agentId: targetAgent,
            taskId: filterTask,
            sessionId: filterSession,
            afterSeq: maxSeqRef.current,
            limit: 120,
          }),
          listLiveSupervisedSessions(),
          listApprovals(null, targetAgent, 50),
        ]);
        setLiveSessions(liveRows);
        setApprovals(approvalRows);
        if (deltaEvents.length > 0) {
          setEvents((prev) => {
            const seen = new Set(prev.map((e) => e.seq));
            const merged = [...prev, ...deltaEvents.filter((e) => !seen.has(e.seq))];
            return merged.slice(-400);
          });
          maxSeqRef.current = Math.max(maxSeqRef.current, ...deltaEvents.map((e) => e.seq));
        }
        return;
      }

      const [sessionRows, liveRows, runRows, approvalRows, eventRows] = await Promise.all([
        listPersistedRuntimeSessions(targetAgent, 80),
        listLiveSupervisedSessions(),
        listProcessRuns({
          agentId: targetAgent,
          taskId: filterTask,
          sessionId: filterSession,
          limit: 50,
        }),
        listApprovals(null, targetAgent, 50),
        listExecutionEvents({
          agentId: targetAgent,
          taskId: filterTask,
          sessionId: filterSession,
          afterSeq: 0,
          limit: 250,
        }),
      ]);
      setSessions(sessionRows);
      setLiveSessions(liveRows);
      setProcessRuns(runRows);
      setApprovals(approvalRows);
      setEvents(eventRows);
      maxSeqRef.current = eventRows.reduce((max, ev) => Math.max(max, ev.seq), 0);
      setLoadError(null);

      // If opened with a sessionId but no agentId was known yet, adopt the session's owner agent.
      if (!selectedAgentId && selectedSessionId) {
        const matched = sessionRows.find((s) => s.id === selectedSessionId);
        if (matched?.agentId) setSelectedAgentId(matched.agentId);
      } else if (sessionRows.length > 0 && !selectedSessionId) {
        setSelectedSessionId(sessionRows[0].id);
      }
    } catch (err) {
      setLoadError(String(err));
    } finally {
      if (!incrementalOnly) setLoading(false);
    }
  }, [open, desktop, selectedAgentId, selectedTaskId, selectedSessionId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadSnapshot(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, selectedAgentId, selectedTaskId, selectedSessionId, loadSnapshot]);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const agentTasks = useMemo(
    () => (selectedAgentId ? tasks.filter((t) => t.ownerAgentId === selectedAgentId) : tasks),
    [tasks, selectedAgentId],
  );

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? agentTasks[0] ?? null,
    [tasks, selectedTaskId, agentTasks],
  );

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId],
  );

  const activeSessionId = selectedSession?.id ?? selectedSessionId;
  const matchingLive = useMemo(
    () => liveSessions.find((ls) => ls.sessionId === activeSessionId) ?? null,
    [liveSessions, activeSessionId],
  );

  const sessionMissing = Boolean(selectedSessionId && !selectedSession && !matchingLive && !loading);

  const matchingProcessRun = useMemo(() => {
    if (activeSessionId) {
      const bySession = processRuns.find((r) => r.sessionId === activeSessionId);
      if (bySession) return bySession;
    }
    if (selectedTask?.id) {
      const byTask = processRuns.find((r) => r.taskId === selectedTask.id);
      if (byTask) return byTask;
    }
    return processRuns[0] ?? null;
  }, [processRuns, activeSessionId, selectedTask]);

  const sessionClassification = useMemo(
    () =>
      classifySessionLifecycleState({
        dbStatus: selectedSession?.status,
        processState: matchingLive?.state ?? matchingProcessRun?.lifecycleState,
        liveActive: Boolean(matchingLive && matchingLive.state === 'running'),
        exitCode: matchingLive?.exitCode ?? matchingProcessRun?.exitCode ?? selectedSession?.exitCode,
      }),
    [selectedSession, matchingLive, matchingProcessRun],
  );

  const shouldPollIncremental = useMemo(() => {
    if (!open || !desktop) return false;
    if (matchingLive && (matchingLive.state === 'running' || matchingLive.state === 'starting')) return true;
    if (selectedTask && (selectedTask.status === 'todo' || selectedTask.status === 'queued' || selectedTask.status === 'doing')) {
      return true;
    }
    if (selectedAgent && (selectedAgent.state === 'starting' || selectedAgent.state === 'working' || selectedAgent.state === 'waiting_approval')) {
      return true;
    }
    return false;
  }, [open, desktop, matchingLive, selectedTask, selectedAgent]);

  useEffect(() => {
    if (!shouldPollIncremental) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadSnapshot(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [shouldPollIncremental, loadSnapshot]);

  // Filter events matching task/session when an agent has multiple runs, while keeping agent-level context visible.
  const scopedEvents = useMemo(() => {
    const filtered = events.filter((ev) => {
      if (activeSessionId && ev.sessionId && ev.sessionId !== activeSessionId) {
        if (selectedTask?.id && ev.taskId === selectedTask.id) return true;
        return false;
      }
      if (selectedTask?.id && ev.taskId && ev.taskId !== selectedTask.id) return false;
      return true;
    });
    return filtered.length > 0 ? filtered : events;
  }, [events, activeSessionId, selectedTask]);

  const toolEvents = useMemo(
    () =>
      scopedEvents.filter((ev) => {
        const lower = ev.eventType.toLowerCase();
        if (lower.startsWith('tool.') || lower.startsWith('command.') || lower.startsWith('mcp.') || lower.startsWith('file.')) {
          return true;
        }
        const parsed = safeParseJsonRecord(ev.payloadJson);
        return Boolean(parsed && ('tool' in parsed || 'toolName' in parsed || 'command' in parsed));
      }),
    [scopedEvents],
  );

  const scopedApprovals = useMemo(() => {
    return approvals.filter((req) => {
      if (selectedTask?.id && req.taskId && req.taskId !== selectedTask.id) return false;
      if (activeSessionId && req.sessionId && req.sessionId !== activeSessionId && !selectedTask?.id) return false;
      return true;
    });
  }, [approvals, selectedTask, activeSessionId]);

  const telemetry = useMemo(
    () =>
      extractTelemetrySummary({
        budgetProfileJson: selectedAgent?.budgetProfileJson,
        events: scopedEvents,
        resourceSummary: matchingProcessRun?.resourceSummary,
      }),
    [selectedAgent?.budgetProfileJson, scopedEvents, matchingProcessRun?.resourceSummary],
  );

  const verificationReport = useMemo(
    () => parseVerificationReport(selectedTask?.verificationJson),
    [selectedTask?.verificationJson],
  );

  const workspaceArtifacts = useMemo(() => {
    const fromTask = parseJsonStringArray(selectedTask?.artifactsJson);
    const fromVerify = verificationReport?.changedFiles ?? [];
    const fromEvents: string[] = [];
    for (const ev of scopedEvents) {
      const payload = safeParseJsonRecord(ev.payloadJson);
      if (!payload) continue;
      if (typeof payload.path === 'string') fromEvents.push(payload.path);
      if (Array.isArray(payload.changed_files)) {
        for (const f of payload.changed_files) {
          if (typeof f === 'string') fromEvents.push(f);
        }
      }
    }
    return Array.from(new Set([...fromVerify, ...fromTask, ...fromEvents]));
  }, [selectedTask?.artifactsJson, verificationReport?.changedFiles, scopedEvents]);

  const errorsAndRecovery = useMemo(() => {
    const items: Array<{ severity: 'err' | 'warn'; title: string; recovery: string }> = [];
    if (loadError) {
      items.push({ severity: 'err', title: `Inspector fetch error: ${loadError}`, recovery: 'Verify desktop SQLite state and click Refresh.' });
    }
    if (sessionMissing) {
      items.push({
        severity: 'warn',
        title: `Session "${selectedSessionId}" was not found in persisted or live runtime records.`,
        recovery: 'Select another session above or launch a new session from Terminals & Sessions.',
      });
    }
    if (sessionClassification.kind === 'disconnected') {
      items.push({
        severity: 'warn',
        title: 'Session marked active in SQLite, but no live Rust supervisor process is running.',
        recovery: 'The process likely exited during an earlier run or app restart. Inspect transcript or start a fresh session.',
      });
    }
    if (sessionClassification.kind === 'failed' || (matchingProcessRun?.errorCode && matchingProcessRun.errorCode.length > 0)) {
      items.push({
        severity: 'err',
        title: `Process exited cleanly=false (${matchingProcessRun?.errorCode ?? `exit ${matchingProcessRun?.exitCode ?? selectedSession?.exitCode ?? 'unknown'}`}).`,
        recovery: 'Open the session terminal transcript and review the last runtime events before re-dispatching.',
      });
    }
    if (telemetry.breakerTripped) {
      items.push({
        severity: 'err',
        title: `Circuit breaker tripped: ${telemetry.breakerReason ?? 'Budget/loop safety limit exceeded.'}`,
        recovery: 'Review task scope and approval limits before retrying dispatch.',
      });
    }
    if (selectedAgent?.lastTransitionReason && (selectedAgent.state === 'failed' || selectedAgent.state === 'blocked')) {
      items.push({
        severity: 'warn',
        title: `Agent lifecycle note: ${selectedAgent.lastTransitionReason}`,
        recovery: 'Transition the agent back to Ready from Agents after resolving the blocker.',
      });
    }
    if (selectedTask?.status === 'review') {
      items.push({
        severity: 'warn',
        title: 'Task halted in Review: verifier requires explicit verification evidence before marking Done.',
        recovery: 'Inspect Verification Evidence below and click Run Verifier or resolve failed checks.',
      });
    }
    for (const ev of scopedEvents) {
      if (ev.eventType.endsWith('.failed') || ev.eventType === 'agent.error') {
        const payload = safeParseJsonRecord(ev.payloadJson);
        const msg = typeof payload?.error === 'string' ? payload.error : typeof payload?.message === 'string' ? payload.message : ev.eventType;
        items.push({ severity: 'err', title: `[seq ${ev.seq}] ${msg}`, recovery: 'Inspect expanded event payload in the timeline.' });
      }
    }
    return items.slice(0, 8);
  }, [loadError, sessionMissing, selectedSessionId, sessionClassification.kind, matchingProcessRun, selectedSession?.exitCode, telemetry.breakerTripped, telemetry.breakerReason, selectedAgent, selectedTask?.status, scopedEvents]);

  if (!open) return null;

  const handleApprovalDecision = async (req: ApprovalRequestRecord, decision: 'approved' | 'denied') => {
    setBusyAction(`approval:${req.id}`);
    try {
      await decideApproval(req.id, decision, {
        decidedBy: 'desktop_operator',
        expectedActionDigest: req.actionDigest,
      });
      onNotify?.(`Approval ${decision}: ${req.actionType}`);
      await loadSnapshot(false);
      await onRefreshWorkspace?.();
    } catch (err) {
      onNotify?.(`Approval action failed: ${String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyTask = async () => {
    if (!selectedTask) return;
    setBusyAction(`verify:${selectedTask.id}`);
    try {
      const res = await verifyOrchestratorTask(selectedTask.id, { requireTests: false });
      onNotify?.(`Verifier result: ${res.task.status} (${res.verification.passed ? 'passed' : 'review/failed'})`);
      await loadSnapshot(false);
      await onRefreshWorkspace?.();
    } catch (err) {
      onNotify?.(`Verification failed: ${String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const overviewTone = stateBadgeStyle(statusKind(selectedAgent?.state ?? selectedTask?.status ?? sessionClassification.kind));
  const sessionTone = stateBadgeStyle(statusKind(sessionClassification.kind === 'live' ? 'running' : sessionClassification.kind));

  return (
    <div
      className="export-modal open"
      data-testid="agent-inspector-modal"
      style={{ zIndex: 55 }}
      onClick={onClose}
    >
      <div
        className="export-sheet scroll-thin"
        style={{
          width: 'min(1080px, 95vw)',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: 'rgba(20, 17, 16, 0.96)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Context Switchers */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-md flex items-center justify-center text-xs" style={{ background: 'rgba(212, 98, 43, 0.16)', color: 'var(--accent)' }}>
              <i className="fa-solid fa-magnifying-glass-chart" />
            </span>
            <div>
              <h2 className="text-sm font-bold" style={{ color: 'var(--charcoal)' }}>
                Operational Inspector
              </h2>
              <div className="text-[11px] flex items-center gap-2" style={{ color: 'var(--charcoal-3)' }}>
                <span>{shouldPollIncremental ? 'Live subscription active (2.5s incremental seq)' : 'Static snapshot (subscription paused when idle)'}</span>
                {loading && <span style={{ color: 'var(--accent)' }}>• Syncing…</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenTerminal && selectedAgent && (
              <button
                type="button"
                className="btn text-[11px] py-1 px-2.5"
                data-testid="inspector-open-terminal-btn"
                onClick={() =>
                  onOpenTerminal({
                    id: selectedAgent.id,
                    name: selectedAgent.displayName,
                    harness: selectedAgent.runtimeAdapter,
                    model: selectedAgent.modelPreference ?? undefined,
                    sessionId: selectedSession?.id ?? undefined,
                  })
                }
              >
                <i className="fa-solid fa-terminal mr-1" /> Open Terminal
              </button>
            )}
            <button
              type="button"
              className="btn text-[11px] py-1 px-2.5"
              data-testid="inspector-refresh-btn"
              onClick={() => void loadSnapshot(false)}
              disabled={!desktop || loading}
            >
              <i className="fa-solid fa-rotate mr-1" /> Refresh
            </button>
            <button
              type="button"
              className="btn text-[11px] py-1 px-2"
              aria-label="Close inspector"
              data-testid="inspector-close-btn"
              onClick={onClose}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {/* Context Selector Bar */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
          <div className="glass-card p-2">
            <label className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Agent Context
            </label>
            <select
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-agent-select"
              value={selectedAgentId}
              onChange={(e) => {
                setSelectedAgentId(e.target.value);
                setSelectedSessionId('');
                maxSeqRef.current = 0;
              }}
            >
              <option value="">All / Unfiltered</option>
              {agents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.displayName} ({ag.state})
                </option>
              ))}
            </select>
          </div>

          <div className="glass-card p-2">
            <label className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Task Context
            </label>
            <select
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-task-select"
              value={selectedTask?.id ?? ''}
              onChange={(e) => setSelectedTaskId(e.target.value)}
            >
              <option value="">No task selected</option>
              {agentTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} [{t.status}]
                </option>
              ))}
            </select>
          </div>

          <div className="glass-card p-2">
            <label className="block text-[10px] uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-3)' }}>
              Session Context
            </label>
            <select
              className="w-full text-xs px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              data-testid="inspector-session-select"
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
            >
              <option value="">{sessions.length === 0 ? 'No persisted sessions' : 'Latest session'}</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.adapter} · {s.status} ({s.id.slice(0, 8)})
                </option>
              ))}
            </select>
          </div>
        </div>

        {!desktop && (
          <div className="glass-card p-3 mb-3 text-xs" data-testid="inspector-browser-notice" style={{ borderColor: 'rgba(212, 98, 43, 0.35)', color: '#fb923c' }}>
            Running in browser preview mode: live SQLite events, ConPTY process runs, and ACP approvals require the native Tauri desktop build. Below shows empty/unavailable truth without fabricated telemetry.
          </div>
        )}

        {/* Section 11 Surface Alert when errors/stale sessions exist */}
        {errorsAndRecovery.length > 0 && (
          <div className="glass-card p-2.5 mb-3" data-testid="inspector-errors-section" style={{ borderColor: 'rgba(239, 68, 68, 0.35)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider mb-1.5" style={{ color: '#fca5a5' }}>
              11. Errors & Recovery
            </div>
            <div className="space-y-1.5">
              {errorsAndRecovery.map((item, idx) => (
                <div key={idx} className="text-[11px] rounded px-2 py-1.5" style={{ background: 'rgba(255,255,255,0.03)' }}>
                  <div style={{ color: item.severity === 'err' ? '#fca5a5' : '#fdba74' }}>{item.title}</div>
                  <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>Recovery: {item.recovery}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* 1. Overview & 2. Agent Identity */}
          <div className="glass-card p-3" data-testid="inspector-overview-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                1. Overview & 2. Agent Identity / Lifecycle
              </h3>
              <span className="text-[10px] px-2 py-0.5 rounded border font-medium" style={{ background: overviewTone.bg, color: overviewTone.color, borderColor: overviewTone.border }}>
                {selectedAgent ? selectedAgent.state : 'No Agent'}
              </span>
            </div>
            {selectedAgent ? (
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Identity</span>
                  <span className="font-mono text-right" style={{ color: 'var(--charcoal)' }}>
                    {selectedAgent.displayName} ({selectedAgent.role})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Adapter / Model</span>
                  <span style={{ color: 'var(--charcoal)' }}>
                    {selectedAgent.runtimeAdapter} · {selectedAgent.modelPreference || 'Default'} ({selectedAgent.effortPreference || 'normal'})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Policy / Isolation</span>
                  <span style={{ color: 'var(--charcoal)' }}>
                    {parsePolicyProfileName(selectedAgent.policyProfileJson)} · {formatIsolationBadge(selectedAgent.isolationMode)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Workspace Root</span>
                  <span className="font-mono truncate max-w-[260px]" title={selectedAgent.workspaceRoot} style={{ color: 'var(--charcoal-2)' }}>
                    {selectedAgent.workspaceRoot || 'Unset'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Last Transition</span>
                  <span style={{ color: 'var(--charcoal-2)' }}>
                    {selectedAgent.lastTransitionReason || 'None recorded'} ({shortTimestamp(selectedAgent.updatedAt)})
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs py-2" style={{ color: 'var(--charcoal-3)' }}>
                No persistent runtime agent selected or registered yet.
              </div>
            )}
          </div>

          {/* 3. Task Details & Acceptance Criteria */}
          <div className="glass-card p-3" data-testid="inspector-task-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                3. Task Details & Acceptance Criteria
              </h3>
              {selectedTask && (
                <span className="text-[10px] px-2 py-0.5 rounded border font-medium" style={stateBadgeStyle(statusKind(selectedTask.status))}>
                  {selectedTask.status}
                </span>
              )}
            </div>
            {selectedTask ? (
              <div className="space-y-1.5 text-[11px]">
                <div className="font-semibold" style={{ color: 'var(--charcoal)' }}>{selectedTask.title}</div>
                {selectedTask.description && (
                  <div className="text-[11px] whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                    {selectedTask.description}
                  </div>
                )}
                <div className="flex flex-wrap gap-3 pt-1" style={{ color: 'var(--charcoal-3)' }}>
                  <span>Mode: <strong style={{ color: '#d8b4fe' }}>{selectedTask.executionMode || 'direct'}</strong></span>
                  <span>Priority: <strong style={{ color: 'var(--charcoal)' }}>{selectedTask.priority}</strong></span>
                  <span>Task ID: <code className="font-mono">{selectedTask.id}</code></span>
                </div>
                <div className="rounded p-2 mt-1" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                  <div className="text-[10px] uppercase mb-0.5" style={{ color: 'var(--charcoal-3)' }}>Acceptance Criteria</div>
                  <div style={{ color: 'var(--charcoal-2)' }}>{selectedTask.acceptanceCriteria || 'None specified'}</div>
                </div>
                {selectedTask.resultSummary && (
                  <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                    Result: {selectedTask.resultSummary}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs py-2" style={{ color: 'var(--charcoal-3)' }}>
                No task selected for inspection.
              </div>
            )}
          </div>

          {/* 4. Runtime / Session Info */}
          <div className="glass-card p-3" data-testid="inspector-session-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                4. Runtime & Session Supervision
              </h3>
              <span
                className="text-[10px] px-2 py-0.5 rounded border font-medium"
                data-testid="inspector-session-status-badge"
                style={{ background: sessionTone.bg, color: sessionTone.color, borderColor: sessionTone.border }}
              >
                {sessionClassification.label}
              </span>
            </div>
            {selectedSession || matchingLive || matchingProcessRun ? (
              <div className="space-y-1.5 text-[11px]">
                <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{sessionClassification.detail}</div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Session / Adapter</span>
                  <span className="font-mono" style={{ color: 'var(--charcoal)' }}>
                    {(selectedSession?.id ?? matchingLive?.sessionId ?? 'unknown').slice(0, 12)} · {selectedSession?.adapter ?? matchingLive?.adapterId ?? matchingProcessRun?.adapterId}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Transport / Auth Mode</span>
                  <span style={{ color: 'var(--charcoal)' }}>
                    {selectedSession?.transportMode ?? matchingLive?.transportMode ?? matchingProcessRun?.transportMode ?? 'Unknown'} · {selectedSession?.authMode ?? 'Unknown'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>PID / Exit Code</span>
                  <span className="font-mono" style={{ color: 'var(--charcoal)' }}>
                    {matchingLive?.pid ?? matchingProcessRun?.processId ?? selectedSession?.processId ?? 'None'} / {(matchingLive?.exitCode ?? matchingProcessRun?.exitCode ?? selectedSession?.exitCode) ?? 'Unknown'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Executable</span>
                  <span className="font-mono truncate max-w-[260px]" title={matchingLive?.executablePath ?? matchingProcessRun?.executablePath ?? ''}>
                    {matchingLive?.executablePath ?? matchingProcessRun?.executablePath ?? 'Unknown'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--charcoal-3)' }}>Started / Ended</span>
                  <span style={{ color: 'var(--charcoal-2)' }}>
                    {shortTimestamp(selectedSession?.startedAt ?? matchingLive?.startedAt)} → {selectedSession?.endedAt ? shortTimestamp(selectedSession.endedAt) : matchingLive ? 'Active' : 'Unknown'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs py-2" data-testid="inspector-no-session-msg" style={{ color: 'var(--charcoal-3)' }}>
                {sessionMissing
                  ? `Session ${selectedSessionId} is missing or stale.`
                  : 'No supervised runtime session recorded for this context yet.'}
              </div>
            )}
          </div>

          {/* 8. Budget & Usage Telemetry */}
          <div className="glass-card p-3" data-testid="inspector-telemetry-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                8. Budget & Usage Telemetry
              </h3>
              <span className="text-[10px] px-2 py-0.5 rounded border" style={stateBadgeStyle(telemetry.breakerTripped ? 'err' : 'ai')}>
                {telemetry.breakerTripped ? 'Breaker Tripped' : 'Unknown vs Metered'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded p-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                <div className="text-[10px] font-semibold mb-1" style={{ color: 'var(--accent)' }}>CLI-Native Subscription / Local</div>
                <div>Status: <strong>{telemetry.cliNative.status === 'reported' ? 'Reported' : 'Unknown'}</strong></div>
                <div>Tokens: <strong data-testid="telemetry-cli-tokens">{formatTelemetryMetric(telemetry.cliNative.totalTokens, 'tokens')}</strong></div>
                <div>Cost: <strong>{formatTelemetryMetric(telemetry.cliNative.costUsd, 'usd')}</strong></div>
              </div>
              <div className="rounded p-2" style={{ background: 'rgba(168,85,247,0.06)', border: '1px solid rgba(168,85,247,0.28)' }}>
                <div className="text-[10px] font-semibold mb-1" style={{ color: '#d8b4fe' }}>Gateway API Metered</div>
                <div>Status: <strong>{telemetry.gatewayApi.status === 'reported' ? 'Reported' : 'Unknown'}</strong></div>
                <div>Tokens: <strong data-testid="telemetry-gateway-tokens">{formatTelemetryMetric(telemetry.gatewayApi.totalTokens, 'tokens')}</strong></div>
                <div>Cost: <strong>{formatTelemetryMetric(telemetry.gatewayApi.costUsd, 'usd')}</strong></div>
              </div>
            </div>
            <div className="mt-2 text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
              {telemetry.configuredBudget
                ? `Configured budget: ${JSON.stringify(telemetry.configuredBudget)}`
                : 'No explicit budget profile configured on agent.'}
              {telemetry.resourceSummary ? ` · Resource summary: ${telemetry.resourceSummary}` : ''}
            </div>
          </div>

          {/* 5. Execution Event Timeline */}
          <div className="glass-card p-3 lg:col-span-2" data-testid="inspector-timeline-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                5. Execution Event Timeline ({scopedEvents.length})
              </h3>
              <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                Seq ordered · secrets redacted
              </span>
            </div>
            {scopedEvents.length === 0 ? (
              <div className="text-xs py-2" style={{ color: 'var(--charcoal-3)' }}>
                No execution events recorded for this context.
              </div>
            ) : (
              <div className="space-y-1 max-h-56 overflow-y-auto scroll-thin">
                {scopedEvents.map((ev) => {
                  const isOpen = Boolean(expandedEventIds[ev.eventId]);
                  const safePayload = isOpen ? redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? ev.payloadJson) : null;
                  return (
                    <div key={ev.eventId} className="rounded px-2 py-1 text-[11px]" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>#{ev.seq}</span>
                          <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{shortTimestamp(ev.occurredAt)}</span>
                          <span className="font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{ev.eventType}</span>
                          <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>({ev.source})</span>
                        </div>
                        <button
                          type="button"
                          className="text-[10px] underline shrink-0"
                          style={{ color: 'var(--accent)' }}
                          onClick={() => setExpandedEventIds((prev) => ({ ...prev, [ev.eventId]: !prev[ev.eventId] }))}
                        >
                          {isOpen ? 'Hide' : 'Payload'}
                        </button>
                      </div>
                      {isOpen && (
                        <pre className="mt-1 p-1.5 rounded text-[10px] font-mono overflow-x-auto" style={{ background: 'rgba(0,0,0,0.35)', color: 'var(--charcoal-2)' }}>
                          {JSON.stringify(safePayload, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 6. Tool Activity */}
          <div className="glass-card p-3" data-testid="inspector-tools-section">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--charcoal-2)' }}>
              6. Tool Activity ({toolEvents.length})
            </h3>
            {toolEvents.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No tool call activity recorded in runtime events.
              </div>
            ) : (
              <div className="space-y-1 max-h-40 overflow-y-auto scroll-thin text-[11px]">
                {toolEvents.map((ev) => {
                  const parsed = safeParseJsonRecord(ev.payloadJson) ?? {};
                  const label = String(parsed.toolName ?? parsed.tool ?? parsed.command ?? ev.eventType);
                  return (
                    <div key={ev.eventId} className="flex items-center justify-between gap-2 py-1 border-b" style={{ borderColor: 'var(--line-soft)' }}>
                      <span className="font-mono truncate" style={{ color: 'var(--charcoal)' }}>{label}</span>
                      <span className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{ev.eventType} · {shortTimestamp(ev.occurredAt)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7. Approval State */}
          <div className="glass-card p-3" data-testid="inspector-approvals-section">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--charcoal-2)' }}>
              7. Approval State ({scopedApprovals.length})
            </h3>
            {scopedApprovals.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No single-use approval requests recorded for this context.
              </div>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto scroll-thin text-[11px]">
                {scopedApprovals.map((req) => {
                  const targets = extractTargetPaths(req.targetPathsJson);
                  return (
                    <div key={req.id} className="rounded p-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--line-soft)' }}>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-semibold" style={{ color: 'var(--charcoal)' }}>{req.actionType} ({req.riskClass})</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded border" style={stateBadgeStyle(statusKind(req.decision))}>
                          {req.decision}
                        </span>
                      </div>
                      <div className="text-[11px] mb-1" style={{ color: 'var(--charcoal-2)' }}>{req.requestSummary}</div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        Digest: {req.actionDigest.slice(0, 12)} · {req.consumedAt ? `Consumed ${shortTimestamp(req.consumedAt)}` : `Expires ${shortTimestamp(req.expiresAt)}`}
                        {targets.length > 0 ? ` · Paths: ${targets.join(', ')}` : ''}
                      </div>
                      {req.decision === 'pending' && desktop && (
                        <div className="flex gap-2 mt-1.5">
                          <button
                            type="button"
                            className="btn btn-primary text-[10px] py-0.5 px-2"
                            data-testid={`inspector-approve-${req.id}`}
                            disabled={busyAction !== null}
                            onClick={() => void handleApprovalDecision(req, 'approved')}
                          >
                            Approve (Single-Use)
                          </button>
                          <button
                            type="button"
                            className="btn text-[10px] py-0.5 px-2"
                            data-testid={`inspector-deny-${req.id}`}
                            disabled={busyAction !== null}
                            onClick={() => void handleApprovalDecision(req, 'denied')}
                          >
                            Deny
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 9. Workspace & Changed Files */}
          <div className="glass-card p-3" data-testid="inspector-workspace-section">
            <h3 className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--charcoal-2)' }}>
              9. Workspace & Changed Files ({workspaceArtifacts.length})
            </h3>
            <div className="text-[11px] font-mono mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
              Root: {selectedSession?.workingDirectory || selectedAgent?.workspaceRoot || 'Unknown'}
            </div>
            {workspaceArtifacts.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No changed files or artifacts recorded by verifier or file events.
              </div>
            ) : (
              <ul className="space-y-1 text-[11px] font-mono max-h-36 overflow-y-auto scroll-thin" style={{ color: 'var(--charcoal)' }}>
                {workspaceArtifacts.map((filePath) => (
                  <li key={filePath} className="truncate" title={filePath}>• {filePath}</li>
                ))}
              </ul>
            )}
          </div>

          {/* 10. Completion Verification Evidence */}
          <div className="glass-card p-3" data-testid="inspector-verification-section">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
                10. Completion Verification Evidence
              </h3>
              {selectedTask && desktop && (
                <button
                  type="button"
                  className="btn text-[10px] py-0.5 px-2"
                  data-testid="inspector-run-verifier-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleVerifyTask()}
                >
                  {busyAction === `verify:${selectedTask.id}` ? 'Verifying…' : 'Run Verifier'}
                </button>
              )}
            </div>
            {verificationReport ? (
              <div className="space-y-1.5 text-[11px]">
                <div className="flex flex-wrap gap-2">
                  <span className="px-2 py-0.5 rounded border text-[10px]" style={stateBadgeStyle(verificationReport.passed ? 'ok' : 'warn')}>
                    Recommended: {verificationReport.recommendedStatus}
                  </span>
                  <span style={{ color: 'var(--charcoal-2)' }}>
                    Exit OK: {String(verificationReport.exitOk)} · Tests Ran: {String(verificationReport.testsExecuted)}
                    {verificationReport.testExitCode !== null ? ` (code ${verificationReport.testExitCode})` : ''}
                  </span>
                </div>
                {verificationReport.reasons.length > 0 && (
                  <ul className="list-disc pl-4 space-y-0.5" style={{ color: 'var(--charcoal-2)' }}>
                    {verificationReport.reasons.map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                )}
                {verificationReport.testOutputTail && (
                  <pre className="p-1.5 rounded text-[10px] font-mono max-h-24 overflow-auto" style={{ background: 'rgba(0,0,0,0.35)', color: 'var(--charcoal-3)' }}>
                    {verificationReport.testOutputTail}
                  </pre>
                )}
              </div>
            ) : (
              <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
                No completion verification evidence recorded yet for {selectedTask ? `"${selectedTask.title}"` : 'this context'}.
              </div>
            )}
          </div>
        </div>

        {/* Always include Section 11 truth block when zero errors */}
        {errorsAndRecovery.length === 0 && (
          <div className="glass-card p-2.5 mt-3" data-testid="inspector-errors-section">
            <div className="text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--charcoal-2)' }}>
              11. Errors & Recovery
            </div>
            <div className="text-xs" style={{ color: 'var(--charcoal-3)' }}>
              No active runtime errors, circuit breaker trips, or missing session anomalies reported.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
