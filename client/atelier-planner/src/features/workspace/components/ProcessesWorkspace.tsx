import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  classifyProcessLifecycle,
  dispatchOrchestratorTask,
  interruptSupervisedProcess,
  listExecutionEvents,
  listLiveSupervisedSessions,
  listProcessRuns,
  terminateSupervisedProcess,
  transitionTask,
  type ProcessRunRecord,
  type ProcessViewBucket,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import type { ExecutionEventRecord, SupervisedSessionInfo } from '../../../platform/runtimeSupervisor';
import { redactSensitivePayload, type HomeNavId } from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';

interface ProcessesWorkspaceProps {
  agents?: RuntimeAgentRecord[];
  tasks?: TaskRecord[];
  onSelectRoute?: (route: HomeNavId) => void;
  onInspect?: (ctx: InspectorTargetContext) => void;
  onOpenTerminal?: (agent: { id: string; name: string; harness?: string; model?: string; sessionId?: string }) => void;
  onRefreshWorkspace?: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

type ProcessFilterTab = 'all' | ProcessViewBucket;

const BUCKET_BADGE: Record<ProcessViewBucket, { bg: string; color: string }> = {
  running: { bg: 'rgba(52, 211, 153, 0.16)', color: '#86efac' },
  starting: { bg: 'rgba(56, 189, 248, 0.16)', color: '#7dd3fc' },
  waiting: { bg: 'rgba(168, 85, 247, 0.2)', color: '#e9d5ff' },
  completed: { bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1' },
  failed: { bg: 'rgba(248, 113, 113, 0.18)', color: '#fecaca' },
  cancelled: { bg: 'rgba(148, 163, 184, 0.14)', color: '#94a3b8' },
  interrupted: { bg: 'rgba(245, 158, 11, 0.18)', color: '#fcd34d' },
};

function parseResourceSummary(raw?: string | null): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return redactSensitivePayload(parsed) as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export const ProcessesWorkspace: FC<ProcessesWorkspaceProps> = ({
  agents = [],
  tasks = [],
  onSelectRoute,
  onInspect,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [runs, setRuns] = useState<ProcessRunRecord[]>([]);
  const [liveHandles, setLiveHandles] = useState<SupervisedSessionInfo[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedEvents, setSelectedEvents] = useState<ExecutionEventRecord[]>([]);
  const [filterTab, setFilterTab] = useState<ProcessFilterTab>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmTerminateId, setConfirmTerminateId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const loadProcesses = useCallback(async () => {
    if (!isDesktop) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [dbRuns, liveRows] = await Promise.all([
        listProcessRuns({ limit: 150 }),
        listLiveSupervisedSessions(),
      ]);
      setRuns(dbRuns);
      setLiveHandles(liveRows);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isDesktop]);

  useEffect(() => {
    if (!isDesktop) return;
    const t = window.setTimeout(() => {
      void loadProcesses();
    }, 0);
    return () => window.clearTimeout(t);
  }, [isDesktop, loadProcesses]);

  const hasLiveProcesses = useMemo(
    () =>
      liveHandles.some((s) => s.state === 'running' || s.state === 'starting') ||
      runs.some((r) => r.lifecycleState === 'running' || r.lifecycleState === 'spawning' || r.lifecycleState === 'interrupting'),
    [liveHandles, runs],
  );

  // Bounded refresh strictly when live processes exist AND document is visible
  useEffect(() => {
    if (!isDesktop || !hasLiveProcesses) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void loadProcesses();
    }, 3500);
    return () => window.clearInterval(id);
  }, [isDesktop, hasLiveProcesses, loadProcesses]);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const liveBySessionId = useMemo(
    () => new Map(liveHandles.map((s) => [s.sessionId, s])),
    [liveHandles],
  );

  const enrichedRuns = useMemo(() => {
    return runs.map((run) => {
      const live = run.sessionId ? liveBySessionId.get(run.sessionId) ?? null : null;
      const agent = agentById.get(run.agentId) ?? null;
      const classified = classifyProcessLifecycle(run, live, agent?.state ?? null);
      return { run, live, agent, classified };
    });
  }, [runs, liveBySessionId, agentById]);

  const filteredRuns = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return enrichedRuns.filter(({ run, live, classified }) => {
      if (filterTab !== 'all' && classified.bucket !== filterTab) return false;
      if (agentFilter !== 'all' && run.agentId !== agentFilter) return false;
      if (q) {
        const pidStr = String(live?.pid ?? run.processId ?? '');
        const hay = `${run.id} ${run.parentRunId ?? ''} ${run.taskId ?? ''} ${run.agentId} ${run.adapterId} ${pidStr} ${run.errorCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedRuns, filterTab, agentFilter, searchInput]);

  const countsByBucket = useMemo(() => {
    const counts: Record<ProcessFilterTab, number> = {
      all: enrichedRuns.length,
      running: 0,
      starting: 0,
      waiting: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      interrupted: 0,
    };
    for (const item of enrichedRuns) {
      counts[item.classified.bucket] += 1;
    }
    return counts;
  }, [enrichedRuns]);

  const selectedEntry = useMemo(
    () => filteredRuns.find((e) => e.run.id === selectedRunId) ?? filteredRuns[0] ?? null,
    [filteredRuns, selectedRunId],
  );

  useEffect(() => {
    if (!isDesktop || !selectedEntry) return;
    let active = true;
    void listExecutionEvents({
      sessionId: selectedEntry.run.sessionId ?? undefined,
      taskId: selectedEntry.run.taskId ?? undefined,
      limit: 40,
    })
      .then((evs) => {
        if (active) setSelectedEvents(evs);
      })
      .catch(() => {
        if (active) setSelectedEvents([]);
      });
    return () => {
      active = false;
    };
  }, [isDesktop, selectedEntry]);

  const handleInterrupt = async (run: ProcessRunRecord) => {
    setErrorBanner(null);
    setBusyAction(`interrupt:${run.id}`);
    try {
      await interruptSupervisedProcess({ sessionId: run.sessionId, runId: run.id });
      onNotify?.(`Sent graceful interrupt to process run ${run.id}`);
      await loadProcesses();
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTerminate = async (run: ProcessRunRecord) => {
    setErrorBanner(null);
    setBusyAction(`terminate:${run.id}`);
    try {
      await terminateSupervisedProcess({ sessionId: run.sessionId, runId: run.id, graceMs: 500 });
      setConfirmTerminateId(null);
      onNotify?.(`Terminated supervised process tree for ${run.id}`);
      await loadProcesses();
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryTask = async (task: TaskRecord) => {
    setErrorBanner(null);
    setBusyAction(`retry:${task.id}`);
    try {
      if (task.status === 'failed' || task.status === 'blocked') {
        await transitionTask(task.id, 'queued');
      }
      await dispatchOrchestratorTask(task.id, { wait: false, timeoutS: 300 });
      onNotify?.(`Re-dispatched task "${task.title}" cleanly`);
      await loadProcesses();
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const selectedResource = selectedEntry ? parseResourceSummary(selectedEntry.run.resourceSummary) : null;
  const selectedTask = selectedEntry?.run.taskId ? taskById.get(selectedEntry.run.taskId) ?? null : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden" data-testid="processes-workspace-panel">
      {/* Status filter tabs & refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Process lifecycle filters">
          {(
            [
              ['all', `All (${countsByBucket.all})`],
              ['running', `Running (${countsByBucket.running})`],
              ['starting', `Starting (${countsByBucket.starting})`],
              ['waiting', `Waiting (${countsByBucket.waiting})`],
              ['completed', `Completed (${countsByBucket.completed})`],
              ['failed', `Failed (${countsByBucket.failed})`],
              ['cancelled', `Cancelled (${countsByBucket.cancelled})`],
              ['interrupted', `Interrupted (${countsByBucket.interrupted})`],
            ] as Array<[ProcessFilterTab, string]>
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={filterTab === tabKey}
              data-testid={`processes-tab-${tabKey}`}
              onClick={() => setFilterTab(tabKey)}
              className={`btn text-[10.5px] py-1 px-2.5 ${filterTab === tabKey ? 'btn-primary' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          data-testid="processes-refresh-btn"
          disabled={!isDesktop || loading}
          onClick={() => void loadProcesses()}
          className="btn text-[10.5px] py-1 px-2.5"
        >
          <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''} text-[9.5px]`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search & Agent filter */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[220px]">
          <i
            className="fa-solid fa-magnifying-glass text-[10px] absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--charcoal-3)' }}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="processes-search-input"
            placeholder="Filter by Run ID, Task ID, PID, adapter, or error code…"
            className="w-full rounded-md pl-7 pr-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
            style={{ borderColor: 'var(--line-soft)' }}
          />
        </div>
        <select
          aria-label="Filter processes by agent"
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          data-testid="processes-agent-filter"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName} ({a.runtimeAdapter})
            </option>
          ))}
        </select>
      </div>

      {!isDesktop && (
        <div
          className="rounded-lg px-3 py-2 text-[11px] shrink-0"
          style={{
            background: 'rgba(212, 98, 43, 0.12)',
            border: '1px solid rgba(212, 98, 43, 0.35)',
            color: '#fed7aa',
          }}
        >
          Web Preview Mode — live Windows Job Object handles, OS PIDs, ConPTY sessions, and SQLite process runs require the AtelierOS desktop runtime.
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-lg px-3 py-2 text-[11px] flex items-center justify-between gap-2 shrink-0"
          style={{
            background: 'rgba(248, 113, 113, 0.14)',
            border: '1px solid rgba(248, 113, 113, 0.35)',
            color: '#fecaca',
          }}
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[10px] underline bg-transparent border-0 text-inherit cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Split Inventory + Detail Panel */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
        <div className={`${selectedEntry ? 'lg:col-span-7' : 'lg:col-span-12'} min-h-0 overflow-y-auto scroll-thin pr-1`}>
          {filteredRuns.length === 0 ? (
            <div className="glass-card p-6 text-center space-y-1.5" data-testid="processes-empty-state">
              <div className="text-[13px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                {!isDesktop
                  ? 'Browser Preview Mode — Native Processes Unavailable'
                  : runs.length === 0
                    ? 'No supervised processes recorded in SQLite yet'
                    : 'No process runs match this filter'}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Dispatch a task or launch a ConPTY/ACP runtime session to observe real Windows Job Object process runs here.
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 pb-2">
              {filteredRuns.map(({ run, live, agent, classified }) => {
                const badge = BUCKET_BADGE[classified.bucket];
                const pid = live?.pid ?? run.processId;
                const exitCode = live?.exitCode ?? run.exitCode;
                const isSel = selectedEntry?.run.id === run.id;
                return (
                  <button
                    key={run.id}
                    type="button"
                    data-testid={`process-row-${run.id}`}
                    onClick={() => {
                      setSelectedRunId(run.id);
                      setConfirmTerminateId(null);
                    }}
                    className="w-full text-left rounded-lg p-2.5 border cursor-pointer transition-colors"
                    style={{
                      borderColor: isSel ? 'rgba(212, 98, 43, 0.58)' : 'var(--line-soft)',
                      background: isSel ? 'rgba(212, 98, 43, 0.12)' : 'rgba(22, 18, 17, 0.82)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[12px] font-mono font-bold truncate" style={{ color: 'var(--charcoal)' }}>
                          {run.id}
                        </span>
                        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: badge.bg, color: badge.color }}>
                          {classified.label}{classified.isLive ? ' · Live' : ''}
                        </span>
                        {pid !== null && pid !== undefined && (
                          <span className="text-[10px] font-mono" style={{ color: '#fdba74' }}>
                            PID {pid}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono shrink-0" style={{ color: 'var(--charcoal-3)' }}>
                        {run.adapterId} · {run.transportMode}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      <span>Agent: {agent?.displayName ?? run.agentId}</span>
                      {run.taskId && <span>Task: {run.taskId}</span>}
                      {run.parentRunId && <span>Parent: {run.parentRunId}</span>}
                      {exitCode !== null && exitCode !== undefined && <span>Exit: {exitCode}</span>}
                      {run.errorCode && <span style={{ color: '#fca5a5' }}>Err: {run.errorCode}</span>}
                      <span>Started: {run.startedAt.slice(0, 19).replace('T', ' ')}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {selectedEntry && (
          <aside
            className="lg:col-span-5 glass-card p-3.5 min-h-0 overflow-y-auto scroll-thin space-y-3"
            data-testid="process-detail-pane"
            aria-label="Process run details"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  {selectedEntry.run.id}
                  {selectedEntry.run.parentRunId ? ` · parent ${selectedEntry.run.parentRunId}` : ''}
                </div>
                <h2 className="text-[14px] font-bold mt-0.5 mb-0" style={{ color: 'var(--charcoal)' }}>
                  {selectedEntry.agent?.displayName ?? selectedEntry.run.agentId} ({selectedEntry.run.adapterId})
                </h2>
              </div>
              <span
                className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                style={{
                  background: BUCKET_BADGE[selectedEntry.classified.bucket].bg,
                  color: BUCKET_BADGE[selectedEntry.classified.bucket].color,
                }}
              >
                {selectedEntry.classified.label}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[10.5px] font-mono">
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>OS PID</dt>
                <dd className="m-0">{selectedEntry.live?.pid ?? selectedEntry.run.processId ?? 'Unavailable'}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>Exit Code</dt>
                <dd className="m-0">
                  {selectedEntry.live?.exitCode ??
                    selectedEntry.run.exitCode ??
                    (selectedEntry.classified.isLive
                      ? 'Running'
                      : selectedEntry.run.errorCode === 'reconciled_after_restart'
                        ? 'Unavailable (reconciled)'
                        : 'Unknown (ended)')}
                </dd>
              </div>
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>Isolation</dt>
                <dd className="m-0">{selectedEntry.run.isolationMode}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>Transport</dt>
                <dd className="m-0">{selectedEntry.run.transportMode}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>Started</dt>
                <dd className="m-0">{selectedEntry.run.startedAt.slice(0, 19).replace('T', ' ')}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--charcoal-3)' }}>Finished</dt>
                <dd className="m-0">{selectedEntry.run.endedAt ? selectedEntry.run.endedAt.slice(0, 19).replace('T', ' ') : 'Active / None'}</dd>
              </div>
              <div className="col-span-2">
                <dt style={{ color: 'var(--charcoal-3)' }}>Supervisor Session</dt>
                <dd className="m-0 truncate">{selectedEntry.run.sessionId ?? 'None attached'}</dd>
              </div>
            </dl>

            {selectedEntry.run.errorCode && (
              <div
                className="rounded p-2 text-[10.5px] font-mono"
                style={
                  selectedEntry.run.errorCode === 'reconciled_after_restart'
                    ? { background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.35)', color: '#fcd34d' }
                    : { background: 'rgba(248, 113, 113, 0.14)', border: '1px solid rgba(248, 113, 113, 0.35)', color: '#fecaca' }
                }
              >
                {selectedEntry.run.errorCode === 'reconciled_after_restart'
                  ? 'Reconciled after restart — process was no longer live when AtelierOS reopened (exit code unavailable).'
                  : `Error Code: ${selectedEntry.run.errorCode}`}
              </div>
            )}

            {/* Honest Resource Metrics (no fabrication) */}
            <div className="rounded p-2.5 border text-[10.5px] space-y-1" style={{ borderColor: 'var(--line-soft)', background: 'rgba(18, 14, 13, 0.85)' }}>
              <div className="font-mono text-[9.5px] uppercase" style={{ color: 'var(--charcoal-3)' }}>
                Resource Telemetry
              </div>
              {selectedResource ? (
                <pre className="text-[10px] font-mono m-0 overflow-x-auto" style={{ color: '#cbd5e1' }}>
                  {JSON.stringify(selectedResource, null, 2)}
                </pre>
              ) : (
                <div style={{ color: 'var(--charcoal-3)' }}>
                  CPU / RSS metrics not collected by supervisor for this run (not fabricated).
                </div>
              )}
            </div>

            {/* Safe Process Controls & Confirmation Gate */}
            <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-testid="process-interrupt-btn"
                  disabled={!isDesktop || !selectedEntry.classified.isLive || busyAction !== null}
                  onClick={() => void handleInterrupt(selectedEntry.run)}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Graceful Interrupt
                </button>
                <button
                  type="button"
                  data-testid="process-terminate-btn"
                  disabled={!isDesktop || !selectedEntry.classified.isLive || busyAction !== null}
                  onClick={() => setConfirmTerminateId(selectedEntry.run.id)}
                  className="btn text-[10.5px] py-1 px-2.5"
                  style={{
                    borderColor: selectedEntry.classified.isLive ? 'rgba(248, 113, 113, 0.5)' : 'var(--line-soft)',
                    color: selectedEntry.classified.isLive ? '#fca5a5' : 'var(--charcoal-3)',
                  }}
                >
                  Stop / Terminate Tree
                </button>
              </div>

              {confirmTerminateId === selectedEntry.run.id && (
                <div
                  className="rounded p-2.5 text-[10.5px] space-y-2"
                  data-testid="process-terminate-confirm"
                  style={{ background: 'rgba(220, 38, 38, 0.14)', border: '1px solid rgba(248, 113, 113, 0.45)', color: '#fecaca' }}
                >
                  <div>
                    Confirm terminating supervisor session <strong>{selectedEntry.run.sessionId ?? selectedEntry.run.id}</strong> and its Windows Job Object process tree?
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      data-testid="process-terminate-confirm-btn"
                      disabled={busyAction !== null}
                      onClick={() => void handleTerminate(selectedEntry.run)}
                      className="btn text-[10px] py-1 px-2.5"
                      style={{ background: 'rgba(220, 38, 38, 0.35)', borderColor: '#f87171', color: '#fff' }}
                    >
                      Confirm Terminate Tree
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmTerminateId(null)}
                      className="btn text-[10px] py-1 px-2.5"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onInspect?.({
                      agentId: selectedEntry.run.agentId,
                      taskId: selectedEntry.run.taskId ?? undefined,
                      sessionId: selectedEntry.run.sessionId ?? undefined,
                    })
                  }
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Open Inspector
                </button>
                {selectedEntry.run.sessionId && onOpenTerminal && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenTerminal({
                        id: selectedEntry.run.agentId,
                        name: selectedEntry.agent?.displayName ?? selectedEntry.run.agentId,
                        harness: selectedEntry.run.adapterId,
                        sessionId: selectedEntry.run.sessionId ?? undefined,
                      })
                    }
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    View Terminal Output
                  </button>
                )}
                {selectedEntry.run.taskId && (
                  <button
                    type="button"
                    onClick={() => onSelectRoute?.('tasks')}
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Open Task
                  </button>
                )}
                {selectedTask && (selectedTask.status === 'failed' || selectedTask.status === 'blocked') && (
                  <button
                    type="button"
                    disabled={!isDesktop || busyAction !== null}
                    onClick={() => void handleRetryTask(selectedTask)}
                    className="btn btn-primary text-[10.5px] py-1 px-2.5"
                  >
                    Retry Task
                  </button>
                )}
              </div>
            </div>

            {/* Associated Events */}
            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="text-[10.5px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                Structured Events ({selectedEvents.length})
              </div>
              {selectedEvents.length === 0 ? (
                <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  No structured events recorded for this run yet.
                </div>
              ) : (
                <div className="space-y-1 max-h-40 overflow-y-auto scroll-thin">
                  {selectedEvents.map((ev) => (
                    <div
                      key={ev.eventId}
                      className="rounded px-2 py-1 text-[10px] font-mono border flex items-center justify-between gap-2"
                      style={{ borderColor: 'var(--line-soft)', background: 'rgba(18, 14, 13, 0.7)' }}
                    >
                      <span style={{ color: '#fdba74' }}>{ev.eventType}</span>
                      <span style={{ color: 'var(--charcoal-3)' }}>{ev.occurredAt.slice(11, 19)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
