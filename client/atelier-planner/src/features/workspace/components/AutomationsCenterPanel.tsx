import { useCallback, useEffect, useState } from 'react';
import type { FC } from 'react';
import {
  cancelAutomationRun,
  deleteAutomation,
  formatIpcError,
  listAutomationsOverview,
  resumeAutomationRun,
  runAutomationNow,
  setWebhookVaultSecret,
  tickAutomationScheduler,
  upsertAutomation,
  type AutomationRecord,
  type AutomationRunRecord,
  type OrchestratorStatus,
  type RuntimeAgentRecord,
} from '../../../platform/orchestration';

interface AutomationsCenterPanelProps {
  desktop: boolean;
  workspaceRoot: string;
  runtimeAgents: RuntimeAgentRecord[];
  orchestratorStatus: OrchestratorStatus | null;
  onNotify?: (msg: string) => void;
}

export const AutomationsCenterPanel: FC<AutomationsCenterPanelProps> = ({
  desktop,
  workspaceRoot,
  runtimeAgents,
  orchestratorStatus,
  onNotify,
}) => {
  const [automations, setAutomations] = useState<AutomationRecord[]>([]);
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [schedulerMode, setSchedulerMode] = useState<string>('in_app_while_running');
  const [schedulerActive, setSchedulerActive] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create form
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [autoId, setAutoId] = useState('');
  const [triggerType, setTriggerType] = useState('manual');
  const [cronExpr, setCronExpr] = useState('0 9 * * 1-5');
  const [timezoneName, setTimezoneName] = useState('UTC');
  const [intervalS, setIntervalS] = useState('300');
  const [eventType, setEventType] = useState('task.completed');
  const [promptTemplate, setPromptTemplate] = useState('');
  const [targetAgentId, setTargetAgentId] = useState('agent-ceo-root');
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [maxRetries, setMaxRetries] = useState('1');
  const [webhookSecret, setWebhookSecret] = useState('');

  // Approval resume input
  const [resumeApprovalId, setResumeApprovalId] = useState('');

  const loadOverview = useCallback(async () => {
    if (!desktop) {
      setAutomations([]);
      setRuns([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await listAutomationsOverview();
      setAutomations(res.automations);
      setRuns(res.runs);
      setSchedulerMode(res.schedulerMode);
      setSchedulerActive(res.schedulerActive);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading automations.'));
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void listAutomationsOverview()
      .then((res) => {
        if (!cancelled) {
          setAutomations(res.automations);
          setRuns(res.runs);
          setSchedulerMode(res.schedulerMode);
          setSchedulerActive(res.schedulerActive);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatIpcError(err, 'Failed loading automations.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const handleSave = async () => {
    if (!name.trim() || !promptTemplate.trim()) {
      setError('Automation name and prompt template are required.');
      return;
    }
    setBusyId('save');
    setError(null);
    try {
      const triggerConfig: Record<string, unknown> = {};
      if (triggerType === 'cron') {
        triggerConfig.cron = cronExpr.trim();
        triggerConfig.timezone = timezoneName.trim() || 'UTC';
      } else if (triggerType === 'interval') {
        triggerConfig.intervalSeconds = Math.max(10, Number.parseInt(intervalS, 10) || 300);
      } else if (
        triggerType === 'event' ||
        triggerType === 'task_completed' ||
        triggerType === 'integration_event'
      ) {
        triggerConfig.eventType = eventType.trim();
      } else if (triggerType === 'webhook') {
        triggerConfig.replayWindowSeconds = 300;
      }

      const res = await upsertAutomation({
        id: autoId.trim() || undefined,
        name: name.trim(),
        workspaceRoot: workspaceRoot || '.',
        triggerType,
        triggerConfig,
        executionTarget: targetAgentId === 'agent-ceo-root' ? 'ceo' : 'agent',
        targetAgentId: targetAgentId || 'agent-ceo-root',
        promptTemplate: promptTemplate.trim(),
        requiresApproval,
        maxRetries: Math.max(0, Number.parseInt(maxRetries, 10) || 0),
        enabled: true,
      });
      if (triggerType === 'webhook' && webhookSecret.trim() && res.automation?.id) {
        await setWebhookVaultSecret(res.automation.id, webhookSecret.trim());
      }
      setWebhookSecret('');
      setName('');
      setAutoId('');
      setPromptTemplate('');
      setShowForm(false);
      await loadOverview();
      onNotify?.(`Saved automation "${res.automation.name}".`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed saving automation.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (rec: AutomationRecord) => {
    setBusyId(`run:${rec.id}`);
    setError(null);
    try {
      const res = await runAutomationNow(rec.id, { waitForCompletion: true });
      await loadOverview();
      onNotify?.(`Automation "${rec.name}" finished with status ${String(res.status ?? 'ok')}.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed executing automation ${rec.name}.`));
      await loadOverview();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rec: AutomationRecord) => {
    setBusyId(`del:${rec.id}`);
    setError(null);
    try {
      await deleteAutomation(rec.id);
      await loadOverview();
      onNotify?.(`Deleted automation "${rec.name}".`);
    } catch (err) {
      setError(formatIpcError(err, `Failed deleting automation ${rec.id}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleSchedulerTick = async () => {
    setBusyId('tick');
    setError(null);
    try {
      const res = await tickAutomationScheduler();
      await loadOverview();
      onNotify?.(`Scheduler tick completed (${res.triggeredCount} automation(s) triggered).`);
    } catch (err) {
      setError(formatIpcError(err, 'Scheduler tick failed.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRun = async (runId: string) => {
    setBusyId(`cancel:${runId}`);
    setError(null);
    try {
      await cancelAutomationRun(runId);
      await loadOverview();
      onNotify?.(`Cancelled automation run ${runId}.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed cancelling run ${runId}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleResumeRun = async (runId: string, defaultApprovalId?: string | null) => {
    const appId = resumeApprovalId.trim() || defaultApprovalId || '';
    if (!appId) {
      setError('Provide an approved single-use approvalId to resume this gated run.');
      return;
    }
    setBusyId(`res:${runId}`);
    setError(null);
    try {
      await resumeAutomationRun(runId, appId);
      await loadOverview();
      onNotify?.(`Resumed approved automation run ${runId}.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed resuming run ${runId}.`));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 text-xs" data-testid="capabilities-automations-panel">
      <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold">Automation Engine (Canonical CEO &amp; Task Pipeline)</div>
          <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
            Execution boundary: <span className="font-mono">{schedulerMode}</span> ({schedulerActive ? 'scheduler loop active' : 'in-app on tick'}) · Concurrency: {orchestratorStatus ? `${orchestratorStatus.activeCount}/${orchestratorStatus.maxConcurrentCliAgents}` : 'idle'}. Runs only while AtelierOS is open.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="btn text-xs py-1 px-2.5"
            disabled={!desktop || loading}
            onClick={() => void loadOverview()}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
          <button
            type="button"
            data-testid="automation-tick-btn"
            className="btn text-xs py-1 px-2.5"
            disabled={!desktop || busyId === 'tick'}
            onClick={() => void handleSchedulerTick()}
          >
            Run Scheduler Tick
          </button>
          <button
            type="button"
            data-testid="automation-add-btn"
            className="btn btn-primary text-xs py-1 px-2.5"
            disabled={!desktop}
            onClick={() => setShowForm((prev) => !prev)}
          >
            {showForm ? 'Close Form' : '+ New Automation'}
          </button>
        </div>
      </div>

      {error && (
        <div
          className="glass-card p-3"
          data-testid="automations-error-banner"
          style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}
        >
          {error}
        </div>
      )}

      {showForm && (
        <div className="glass-card p-3 space-y-2.5" data-testid="automation-form">
          <div className="font-bold">Create Automation</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              className="atelier-control"
              placeholder="Name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              type="text"
              className="atelier-control font-mono"
              placeholder="ID slug (optional)"
              value={autoId}
              onChange={(e) => setAutoId(e.target.value)}
            />
            <select
              className="atelier-control"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value)}
            >
              <option value="manual">manual</option>
              <option value="interval">interval</option>
              <option value="cron">cron (with timezone)</option>
              <option value="event">event</option>
              <option value="task_completed">task_completed</option>
              <option value="integration_event">integration_event</option>
              <option value="webhook">webhook (HMAC + replay guard)</option>
            </select>
          </div>

          {triggerType === 'cron' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input
                type="text"
                className="atelier-control font-mono"
                placeholder="Cron (5-field, e.g. 0 9 * * 1-5)"
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
              />
              <input
                type="text"
                className="atelier-control font-mono"
                placeholder="IANA Timezone (e.g. UTC, Asia/Kolkata, America/New_York)"
                value={timezoneName}
                onChange={(e) => setTimezoneName(e.target.value)}
              />
            </div>
          )}

          {triggerType === 'interval' && (
            <input
              type="number"
              className="atelier-control w-48"
              placeholder="Interval seconds"
              value={intervalS}
              onChange={(e) => setIntervalS(e.target.value)}
            />
          )}

          {(triggerType === 'event' ||
            triggerType === 'task_completed' ||
            triggerType === 'integration_event') && (
            <input
              type="text"
              className="atelier-control w-full font-mono"
              placeholder="Event type filter (e.g. task.completed)"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
            />
          )}

          {triggerType === 'webhook' && (
            <input
              type="password"
              className="atelier-control w-full"
              placeholder="Webhook HMAC-SHA256 Secret (stored in Windows Vault)"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
            />
          )}

          <textarea
            className="atelier-control w-full"
            rows={2}
            placeholder="Task Prompt Template * (sent to CEO / canonical task)"
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <select
                className="atelier-control font-mono"
                value={targetAgentId}
                onChange={(e) => setTargetAgentId(e.target.value)}
              >
                <option value="agent-ceo-root">agent-ceo-root (CEO)</option>
                {runtimeAgents
                  .filter((a) => a.id !== 'agent-ceo-root')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName} ({a.id})
                    </option>
                  ))}
              </select>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={requiresApproval}
                  onChange={(e) => setRequiresApproval(e.target.checked)}
                />
                Require Approval Gate
              </label>
              <input
                type="number"
                className="atelier-control w-24"
                placeholder="Max retries"
                value={maxRetries}
                onChange={(e) => setMaxRetries(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-accent text-xs py-1 px-3"
              disabled={busyId === 'save'}
              onClick={() => void handleSave()}
            >
              Save Automation
            </button>
          </div>
        </div>
      )}

      {!desktop ? (
        <div className="glass-card p-3" style={{ color: 'var(--charcoal-3)' }}>
          Automations execute through the Rust SQLite store and Python CEO/task runtime in the desktop build.
        </div>
      ) : (
        <>
          <div className="glass-card p-3 space-y-2">
            <div className="font-semibold uppercase tracking-wider text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
              Configured Automations ({automations.length})
            </div>
            {automations.length === 0 ? (
              <div style={{ color: 'var(--charcoal-3)' }} data-testid="automations-empty-state">
                No automations configured yet.
              </div>
            ) : (
              <div className="space-y-2">
                {automations.map((auto) => (
                  <div
                    key={auto.id}
                    data-testid={`automation-card-${auto.id}`}
                    className="rounded p-2.5 border space-y-1"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{auto.name}</span>{' '}
                        <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                          ({auto.id}) · {auto.triggerType}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'var(--line-soft)',
                            color: auto.lastStatus === 'failed' ? '#fca5a5' : '#86efac',
                          }}
                        >
                          {auto.lastStatus ?? (auto.enabled ? 'ready' : 'disabled')}
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary text-[11px] py-0.5 px-2"
                          disabled={busyId === `run:${auto.id}`}
                          onClick={() => void handleRunNow(auto)}
                        >
                          {busyId === `run:${auto.id}` ? 'Running…' : 'Trigger Now'}
                        </button>
                        <button
                          type="button"
                          className="btn text-[11px] py-0.5 px-2"
                          style={{ color: '#fca5a5' }}
                          disabled={busyId === `del:${auto.id}`}
                          onClick={() => void handleDelete(auto)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                      {auto.promptTemplate}
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      Next: {auto.nextRunAt ?? 'On demand / event'} · Retries: {auto.maxRetries} · Approval: {auto.requiresApproval ? 'Required' : 'Auto'}
                    </div>
                    {auto.lastError && (
                      <div className="text-[10.5px]" style={{ color: '#fca5a5' }}>
                        Error: {auto.lastError}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-card p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wider text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                Recent Automation Runs ({runs.length})
              </span>
              <input
                type="text"
                className="atelier-control w-52 font-mono text-[11px]"
                placeholder="Approval ID (to resume gated runs)"
                value={resumeApprovalId}
                onChange={(e) => setResumeApprovalId(e.target.value)}
              />
            </div>
            {runs.length === 0 ? (
              <div style={{ color: 'var(--charcoal-3)' }}>No automation runs recorded yet.</div>
            ) : (
              <div className="space-y-1.5">
                {runs.slice(0, 12).map((run) => (
                  <div
                    key={run.id}
                    className="rounded p-2 border flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.2)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-mono">
                        {run.id} · <span style={{ color: 'var(--charcoal-2)' }}>{run.automationId}</span> ({run.triggerSource})
                      </div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        Task: {run.taskId ?? 'pending'} · Attempt {run.attempt} · {run.startedAt}
                      </div>
                      {run.resultSummary && (
                        <div className="text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                          {run.resultSummary}
                        </div>
                      )}
                      {run.errorDetail && (
                        <div className="text-[10.5px]" style={{ color: '#fca5a5' }}>
                          {run.errorDetail}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--line-soft)' }}>
                        {run.status}
                      </span>
                      {(run.status === 'queued' || run.status === 'running' || run.status === 'waiting_approval') && (
                        <button
                          type="button"
                          className="btn text-[10.5px] py-0.5 px-2"
                          disabled={busyId === `cancel:${run.id}`}
                          onClick={() => void handleCancelRun(run.id)}
                        >
                          Cancel
                        </button>
                      )}
                      {run.status === 'waiting_approval' && (
                        <button
                          type="button"
                          className="btn btn-primary text-[10.5px] py-0.5 px-2"
                          disabled={busyId === `res:${run.id}`}
                          onClick={() => void handleResumeRun(run.id, run.approvalId)}
                        >
                          Resume Approved
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
