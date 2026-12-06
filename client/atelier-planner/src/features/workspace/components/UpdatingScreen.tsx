import React, { useEffect, useRef } from 'react';
import {
  formatUpdaterBytesMb,
  type UpdateDownloadProgress,
  type UpdateLogEntry,
  type UpdateMetadata,
  type UpdaterStatus,
} from '../../../platform/updaterService';

export interface UpdatingScreenProps {
  status: UpdaterStatus;
  update: UpdateMetadata;
  progress: UpdateDownloadProgress;
  logs: UpdateLogEntry[];
  errorMessage: string | null;
  onRetry: () => void;
  onCancelToWorkspace: () => void;
}

const STATUS_LABEL: Record<UpdaterStatus, string> = {
  idle: 'Preparing update...',
  checking: 'Checking signed update manifest...',
  'up-to-date': 'AtelierOS is up to date.',
  available: 'Update available',
  downloading: 'Downloading signed update package...',
  ready: 'Update verified and ready to restart',
  installing: 'Launching Windows installer...',
  restarting: 'Restarting AtelierOS...',
  error: 'Update paused',
};

export const UpdatingScreen: React.FC<UpdatingScreenProps> = ({
  status,
  update,
  progress,
  logs,
  errorMessage,
  onRetry,
  onCancelToWorkspace,
}) => {
  const logBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = logBoxRef.current;
    if (box) {
      box.scrollTop = box.scrollHeight;
    }
  }, [logs.length]);

  const percent = progress.percent ?? 0;
  const hasKnownSize = typeof progress.totalBytes === 'number' && progress.totalBytes > 0;
  const isError = status === 'error';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Updating AtelierOS"
      data-testid="updating-screen"
      className="fixed inset-0 z-[220] flex flex-col items-center justify-center p-6"
      style={{
        background:
          'radial-gradient(circle at 50% 24%, rgba(124, 58, 237, 0.16), rgba(14, 11, 10, 0.98) 56%), #0e0b0a',
      }}
    >
      <div className="w-full max-w-[600px]">
        {/* Brand emblem + header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div
            className="w-14 h-14 rounded-2xl flex items-center justify-center mb-3"
            style={{
              background: 'linear-gradient(135deg, var(--accent), #7c3aed)',
              boxShadow: '0 10px 30px rgba(212, 98, 43, 0.35)',
            }}
          >
            <i className={`fa-solid ${isError ? 'fa-triangle-exclamation' : 'fa-brain'} text-white text-2xl`} />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="font-display font-bold text-[22px] tracking-tight" style={{ color: '#f5ede4' }}>
              AtelierOS
            </h1>
            <span className="topbar-beta-pill">BETA</span>
          </div>
          <p className="text-[12px] font-mono mt-1" style={{ color: '#a89688' }}>
            {STATUS_LABEL[status]} · v{update.currentVersion} → v{update.version}
          </p>
        </div>

        {/* Main branded progress + real log terminal card */}
        <div
          className="rounded-2xl border p-5"
          style={{
            background: 'rgba(22, 18, 17, 0.92)',
            borderColor: isError ? 'rgba(220, 38, 38, 0.45)' : 'var(--glass-border)',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          }}
        >
          <div className="flex items-center justify-between text-[11px] font-mono mb-2">
            <span style={{ color: isError ? '#fca5a5' : '#e9d5ff' }}>
              {isError ? 'Verification / Network Error' : STATUS_LABEL[status]}
            </span>
            <span style={{ color: 'var(--charcoal-2)' }}>
              {hasKnownSize
                ? `${formatUpdaterBytesMb(progress.downloadedBytes)} / ${formatUpdaterBytesMb(progress.totalBytes ?? 0)} (${percent}%)`
                : status === 'installing' || status === 'restarting'
                  ? 'Verified'
                  : 'Waiting for stream...'}
            </span>
          </div>

          <div
            className="h-2 w-full rounded-full overflow-hidden mb-4"
            style={{ background: 'rgba(255, 255, 255, 0.08)' }}
          >
            <div
              className="h-full transition-all duration-200"
              style={{
                width: `${status === 'installing' || status === 'restarting' ? 100 : percent}%`,
                background: isError
                  ? 'var(--danger)'
                  : 'linear-gradient(90deg, var(--accent), #7c3aed)',
              }}
            />
          </div>

          <div
            ref={logBoxRef}
            data-testid="updating-activity-log"
            className="rounded-xl border p-3.5 h-52 overflow-y-auto scroll-thin font-mono text-[11px] leading-relaxed space-y-1.5"
            style={{
              background: '#0a0807',
              borderColor: 'var(--line-soft)',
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
                <span style={{ color: '#78685c' }}>[{entry.timestamp}] &gt; </span>
                <span>{entry.message}</span>
              </div>
            ))}
          </div>

          {errorMessage && (
            <div
              className="mt-3 p-3 rounded-lg border text-[11.5px]"
              style={{
                background: 'rgba(220, 38, 38, 0.12)',
                borderColor: 'rgba(220, 38, 38, 0.35)',
                color: '#fecaca',
              }}
            >
              {errorMessage}
            </div>
          )}

          {isError && (
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="updating-cancel-btn"
                className="btn"
                onClick={onCancelToWorkspace}
              >
                Return to Workspace
              </button>
              <button
                type="button"
                data-testid="updating-retry-btn"
                className="btn btn-accent"
                onClick={onRetry}
              >
                <i className="fa-solid fa-rotate-right text-[11px]" />
                <span>Retry Update</span>
              </button>
            </div>
          )}
        </div>

        <div className="text-center mt-4 text-[10.5px] font-mono" style={{ color: '#78685c' }}>
          Your local SQLite workspace (%APPDATA%\com.atelieros.desktop\atelieros.db) is preserved across updates.
        </div>
      </div>
    </div>
  );
};
