import React, { useState } from 'react';
import {
  formatUpdaterBytesMb,
  type UpdateDownloadProgress,
  type UpdateLogEntry,
  type UpdateMetadata,
  type UpdaterStatus,
} from '../../../platform/updaterService';

export interface UpdatePromptCardProps {
  status: UpdaterStatus;
  update: UpdateMetadata;
  progress: UpdateDownloadProgress;
  logs: UpdateLogEntry[];
  errorMessage: string | null;
  onUpdateNow: () => void;
  onRestartNow: () => void;
  onRetry: () => void;
  onRemindLater: () => void;
}

function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const UpdatePromptCard: React.FC<UpdatePromptCardProps> = ({
  status,
  update,
  progress,
  logs,
  errorMessage,
  onUpdateNow,
  onRestartNow,
  onRetry,
  onRemindLater,
}) => {
  const [showNotes, setShowNotes] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const formattedDate = formatReleaseDate(update.date);
  const isDownloading = status === 'downloading';
  const isReady = status === 'ready';
  const isError = status === 'error';
  const percent = progress.percent ?? 0;
  const hasKnownSize = typeof progress.totalBytes === 'number' && progress.totalBytes > 0;

  const borderColor = isError
    ? 'rgba(220, 38, 38, 0.45)'
    : isReady
      ? 'rgba(34, 197, 94, 0.45)'
      : 'rgba(212, 98, 43, 0.42)';

  const title = isDownloading
    ? 'Downloading AtelierOS Update'
    : isReady
      ? 'Update Ready to Install'
      : isError
        ? 'Update Could Not Complete'
        : 'AtelierOS Update Available';

  const iconClass = isError
    ? 'fa-triangle-exclamation'
    : isReady
      ? 'fa-circle-check'
      : isDownloading
        ? 'fa-circle-notch fa-spin'
        : 'fa-arrow-up-right-from-square';

  const iconBackground = isError
    ? 'linear-gradient(135deg, #b91c1c, #ef4444)'
    : isReady
      ? 'linear-gradient(135deg, #15803d, #22c55e)'
      : 'linear-gradient(135deg, var(--accent), #7c3aed)';

  return (
    <aside
      role="dialog"
      aria-label="AtelierOS software update notification"
      data-testid="update-notification-card"
      className="fixed bottom-4 right-4 z-[160] w-[380px] max-w-[calc(100vw-24px)] rounded-xl border p-4 shadow-2xl"
      style={{
        background: 'rgba(20, 16, 15, 0.96)',
        borderColor,
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        boxShadow: '0 22px 54px rgba(0, 0, 0, 0.65)',
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{
              background: iconBackground,
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
            }}
          >
            <i className={`fa-solid ${iconClass} text-white text-xs`} />
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[12.5px] font-bold" style={{ color: 'var(--charcoal)' }}>
                {title}
              </span>
              <span
                className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded"
                style={{
                  background: isReady ? 'rgba(34, 197, 94, 0.18)' : 'rgba(124, 58, 237, 0.22)',
                  color: isReady ? '#bbf7d0' : '#e9d5ff',
                  border: isReady
                    ? '1px solid rgba(34, 197, 94, 0.38)'
                    : '1px solid rgba(168, 85, 247, 0.35)',
                }}
              >
                v{update.version}
              </span>
            </div>
            <div className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
              Current v{update.currentVersion}{formattedDate ? ` · ${formattedDate}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label={isDownloading ? 'Continue download in background' : 'Remind me later'}
          data-testid="update-close-btn"
          onClick={onRemindLater}
          className="win-ctrl-btn"
          title={isDownloading ? 'Keep downloading in background' : 'Dismiss for now'}
        >
          <i className="fa-solid fa-xmark text-[11px]" />
        </button>
      </div>

      <div className="mt-2.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>
        {isDownloading && (
          <span>
            Downloading signed installer in the background. You can keep working while it finishes.
          </span>
        )}
        {isReady && (
          <span>
            Version <span className="font-mono font-semibold" style={{ color: 'var(--charcoal)' }}>{update.version}</span>{' '}
            is downloaded, verified, and ready. Restart AtelierOS to apply the update.
          </span>
        )}
        {isError && (
          <div
            data-testid="update-card-error"
            className="p-2.5 rounded-lg border text-[11px]"
            style={{
              background: 'rgba(220, 38, 38, 0.12)',
              borderColor: 'rgba(220, 38, 38, 0.35)',
              color: '#fecaca',
            }}
          >
            {errorMessage || 'Unable to verify or download update package.'}
          </div>
        )}
        {!isDownloading && !isReady && !isError && (
          <>
            <div className="font-semibold" style={{ color: 'var(--charcoal)' }}>
              Version {update.version} is ready.
            </div>
            <div className="mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
              New features, performance improvements and bug fixes are available.
            </div>
          </>
        )}
      </div>

      {isDownloading && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono mb-1.5" style={{ color: 'var(--charcoal-2)' }}>
            <span>Downloading &amp; verifying...</span>
            <span>
              {hasKnownSize
                ? `${formatUpdaterBytesMb(progress.downloadedBytes)} / ${formatUpdaterBytesMb(progress.totalBytes ?? 0)} (${percent}%)`
                : `${formatUpdaterBytesMb(progress.downloadedBytes)}`}
            </span>
          </div>
          <div
            className="h-1.5 w-full rounded-full overflow-hidden"
            style={{ background: 'rgba(255, 255, 255, 0.08)' }}
          >
            <div
              data-testid="update-card-progress-bar"
              className="h-full transition-all duration-200"
              style={{
                width: `${hasKnownSize ? percent : 35}%`,
                background: 'linear-gradient(90deg, var(--accent), #7c3aed)',
              }}
            />
          </div>
        </div>
      )}

      {showNotes && (
        <div
          data-testid="update-release-notes"
          className="mt-3 p-2.5 rounded-lg border text-[11px] leading-relaxed max-h-36 overflow-y-auto scroll-thin whitespace-pre-wrap"
          style={{
            borderColor: 'var(--line-soft)',
            background: 'rgba(12, 10, 9, 0.72)',
            color: 'var(--charcoal-2)',
          }}
        >
          {update.body || `AtelierOS v${update.version} includes performance, desktop layout, and stability improvements.`}
        </div>
      )}

      {(isDownloading || isError) && showDetails && logs.length > 0 && (
        <div
          data-testid="update-card-log"
          className="mt-2.5 p-2 rounded-lg border max-h-28 overflow-y-auto scroll-thin font-mono text-[10px] leading-relaxed space-y-1"
          style={{
            borderColor: 'var(--line-soft)',
            background: '#0a0807',
            color: '#d6c8bc',
          }}
        >
          {logs.map((entry) => (
            <div
              key={entry.id}
              style={{
                color:
                  entry.level === 'error'
                    ? '#fca5a5'
                    : entry.level === 'success'
                      ? '#86efac'
                      : '#d6c8bc',
              }}
            >
              [{entry.timestamp}] {entry.message}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <div>
          {(!isDownloading && !isError) && (
            <button
              type="button"
              data-testid="update-whats-new-btn"
              aria-expanded={showNotes}
              className="btn text-[11px]"
              onClick={() => setShowNotes((prev) => !prev)}
            >
              <i className={`fa-solid ${showNotes ? 'fa-chevron-up' : 'fa-sparkles'} text-[10px]`} />
              <span>{showNotes ? 'Hide Notes' : "What's New"}</span>
            </button>
          )}
          {(isDownloading || isError) && logs.length > 0 && (
            <button
              type="button"
              data-testid="update-details-toggle-btn"
              aria-expanded={showDetails}
              className="btn text-[11px]"
              onClick={() => setShowDetails((prev) => !prev)}
            >
              <i className="fa-solid fa-terminal text-[10px]" />
              <span>{showDetails ? 'Hide Log' : 'Details'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="update-remind-later-btn"
            className="btn text-[11.5px]"
            onClick={onRemindLater}
          >
            {isDownloading ? 'Hide' : 'Later'}
          </button>

          {isReady ? (
            <button
              type="button"
              data-testid="update-restart-now-btn"
              className="btn btn-accent text-[11.5px]"
              onClick={onRestartNow}
            >
              <i className="fa-solid fa-rotate text-[11px]" />
              <span>Restart to Update</span>
            </button>
          ) : isError ? (
            <button
              type="button"
              data-testid="update-retry-btn"
              className="btn btn-accent text-[11.5px]"
              onClick={onRetry}
            >
              <i className="fa-solid fa-rotate-right text-[11px]" />
              <span>Retry</span>
            </button>
          ) : isDownloading ? null : (
            <button
              type="button"
              data-testid="update-install-btn"
              className="btn btn-accent text-[11.5px]"
              onClick={onUpdateNow}
            >
              <i className="fa-solid fa-download text-[11px]" />
              <span>Update Now</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
