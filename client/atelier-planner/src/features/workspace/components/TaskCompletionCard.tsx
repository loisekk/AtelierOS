import type { FC } from 'react';
import {
  extractTargetPaths,
  parseCheckerReviewFromTask,
  parseTaskVerificationState,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import {
  deriveCanonicalTaskLifecycleStage,
  formatTestStatusBadge,
  parseVerificationReport,
} from '../phase4Contracts';

const STAGE_ORDER = [
  { id: 'queued', label: 'Queued' },
  { id: 'resolving_project', label: 'Project' },
  { id: 'starting', label: 'Starting' },
  { id: 'running', label: 'Running' },
  { id: 'verifying', label: 'Verifying' },
  { id: 'review', label: 'Review' },
  { id: 'awaiting_approval', label: 'Approval' },
  { id: 'done', label: 'Done' },
] as const;

interface TaskCompletionCardProps {
  task: TaskRecord;
  ownerAgent?: RuntimeAgentRecord | null;
  pendingApprovalsCount?: number;
  teamEvidenceJson?: string | null;
  compact?: boolean;
}

export const TaskCompletionCard: FC<TaskCompletionCardProps> = ({
  task,
  ownerAgent = null,
  pendingApprovalsCount = 0,
  teamEvidenceJson = null,
  compact = false,
}) => {
  const parsedReport = parseVerificationReport(task.verificationJson);
  const verificationState = parseTaskVerificationState(task);
  const report = parsedReport ?? verificationState.report ?? null;
  const stage = deriveCanonicalTaskLifecycleStage({
    status: task.status,
    verification: report,
    hasPendingApproval: pendingApprovalsCount > 0,
  });
  const testBadge = formatTestStatusBadge(report);
  const artifacts = extractTargetPaths(task.artifactsJson);
  const changedFiles = Array.from(
    new Set([...(report?.changedFiles ?? []), ...artifacts]),
  );
  const checkerReview = parseCheckerReviewFromTask(task, teamEvidenceJson);
  const stageIdx = STAGE_ORDER.findIndex((s) => s.id === stage);
  const isTerminalError = stage === 'failed' || stage === 'blocked' || stage === 'cancelled';

  return (
    <div
      data-testid="task-completion-card"
      className="rounded-lg p-2.5 border space-y-2 text-[10.5px]"
      style={{
        borderColor: 'var(--line-soft)',
        background: 'rgba(18, 14, 13, 0.85)',
      }}
    >
      {/* Lifecycle Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1" aria-label="Task lifecycle progression">
          {STAGE_ORDER.map((step, idx) => {
            const active = !isTerminalError && step.id === stage;
            const passed = !isTerminalError && stageIdx > idx;
            return (
              <span
                key={step.id}
                className="px-1.5 py-0.5 rounded font-mono text-[9px]"
                style={{
                  background: active
                    ? 'rgba(212,98,43,0.28)'
                    : passed
                      ? 'rgba(52,211,153,0.14)'
                      : 'rgba(255,255,255,0.03)',
                  color: active
                    ? '#fed7aa'
                    : passed
                      ? '#86efac'
                      : 'var(--charcoal-3)',
                  border: active ? '1px solid rgba(212,98,43,0.5)' : '1px solid transparent',
                }}
              >
                {step.label}
              </span>
            );
          })}
          {isTerminalError && (
            <span
              className="px-1.5 py-0.5 rounded font-mono text-[9px] uppercase"
              style={{
                background: 'rgba(248,113,113,0.2)',
                color: '#fca5a5',
              }}
            >
              {stage}
            </span>
          )}
        </div>
        <span
          data-testid="task-test-status-pill"
          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
          style={{ background: testBadge.bg, color: testBadge.color }}
        >
          {testBadge.label}
        </span>
      </div>

      {/* Provenance Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
        <div className="truncate">
          Agent: <span style={{ color: 'var(--charcoal)' }}>{ownerAgent?.displayName ?? task.ownerAgentId ?? 'Unassigned'}</span>
          {report?.runtimeAdapter || ownerAgent?.runtimeAdapter ? ` (${report?.runtimeAdapter ?? ownerAgent?.runtimeAdapter})` : ''}
        </div>
        <div className="truncate" title={report?.projectWorkspace ?? task.projectWorkspace ?? ''}>
          Project: <span style={{ color: 'var(--charcoal)' }}>{report?.projectWorkspace ?? task.projectWorkspace ?? ownerAgent?.workspaceRoot ?? 'Not set'}</span>
          {report?.gitBranch ? ` · ${report.gitBranch}` : ''}
        </div>
        <div className="truncate">
          Model: <span style={{ color: 'var(--charcoal)' }}>{report?.modelResolved ?? task.modelOverride ?? ownerAgent?.modelPreference ?? 'CLI Default'}</span>
        </div>
        <div className="truncate">
          Exit: <span style={{ color: 'var(--charcoal)' }}>{typeof report?.exitCode === 'number' ? report.exitCode : 'n/a'}</span>
          {report?.stopReason ? ` · ${report.stopReason}` : ''}
          {pendingApprovalsCount > 0 ? ` · ${pendingApprovalsCount} pending approval` : ''}
        </div>
      </div>

      {/* Real Completion Summary & Excerpt */}
      {(task.resultSummary || report?.agentOutputExcerpt) && (
        <div className="space-y-1">
          {task.resultSummary && (
            <div className="text-[11px] leading-snug" style={{ color: 'var(--charcoal)' }}>
              {task.resultSummary}
            </div>
          )}
          {!compact && report?.agentOutputExcerpt && report.agentOutputExcerpt !== task.resultSummary && (
            <pre
              className="text-[9.5px] font-mono p-2 rounded overflow-x-auto max-h-28 bg-[#141110] border whitespace-pre-wrap"
              style={{ borderColor: 'var(--line-soft)', color: '#e2e8f0' }}
            >
              {report.agentOutputExcerpt}
            </pre>
          )}
        </div>
      )}

      {/* Changed Files & Git Diff Stat */}
      {(changedFiles.length > 0 || report?.gitDiffStat) && (
        <div className="space-y-1">
          <div className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
            Modified Files / Artifacts ({changedFiles.length})
          </div>
          {changedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {changedFiles.slice(0, compact ? 4 : 12).map((f) => (
                <span
                  key={f}
                  className="font-mono text-[9px] px-1.5 py-0.5 rounded border"
                  style={{ borderColor: 'var(--line-soft)', color: '#fdba74' }}
                >
                  {f}
                </span>
              ))}
              {changedFiles.length > (compact ? 4 : 12) && (
                <span className="font-mono text-[9px]" style={{ color: 'var(--charcoal-3)' }}>
                  +{changedFiles.length - (compact ? 4 : 12)} more
                </span>
              )}
            </div>
          )}
          {!compact && report?.gitDiffStat && (
            <pre
              className="text-[9.5px] font-mono p-1.5 rounded overflow-x-auto max-h-20 bg-[#141110]"
              style={{ color: '#cbd5e1' }}
            >
              {report.gitDiffStat}
            </pre>
          )}
        </div>
      )}

      {/* Checker & Reasons */}
      {checkerReview && (
        <div className="text-[10px] font-mono flex items-center justify-between gap-2 pt-1 border-t" style={{ borderColor: 'var(--line-soft)' }}>
          <span style={{ color: '#d8b4fe' }}>
            Checker ({checkerReview.roleProfileId}): {checkerReview.verdict}
          </span>
          <span style={{ color: 'var(--charcoal-3)' }}>
            {checkerReview.evidence.length} evidence item(s)
          </span>
        </div>
      )}
      {verificationState.summary && (
        <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
          {verificationState.summary}
        </div>
      )}
    </div>
  );
};

