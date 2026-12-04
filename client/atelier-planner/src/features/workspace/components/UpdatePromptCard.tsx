import React from 'react';
import type { UpdateMetadata } from '../../../platform/updaterService';

export interface UpdatePromptCardProps {
  update: UpdateMetadata;
  onUpdateNow: () => void;
  onRemindLater: () => void;
}

function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const UpdatePromptCard: React.FC<UpdatePromptCardProps> = ({
  update,
  onUpdateNow,
  onRemindLater,
}) => {
  const formattedDate = formatReleaseDate(update.date);

  return (
    <aside
      role="dialog"
      aria-label="Software update available"
      data-testid="update-notification-card"
      className="fixed bottom-4 right-4 z-[160] w-[360px] max-w-[calc(100vw-24px)] rounded-xl border p-4 shadow-2xl"
      style={{
        background: 'rgba(20, 16, 15, 0.96)',
        borderColor: 'rgba(212, 98, 43, 0.42)',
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
              background: 'linear-gradient(135deg, var(--accent), #7c3aed)',
              boxShadow: '0 4px 12px rgba(212, 98, 43, 0.3)',
            }}
          >
            <i className="fa-solid fa-arrow-up-right-from-square text-white text-xs" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-[12.5px] font-bold" style={{ color: 'var(--charcoal)' }}>
                Update Available
              </span>
              <span
                className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded"
                style={{
                  background: 'rgba(124, 58, 237, 0.22)',
                  color: '#e9d5ff',
                  border: '1px solid rgba(168, 85, 247, 0.35)',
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
          aria-label="Remind me later"
          onClick={onRemindLater}
          className="win-ctrl-btn"
          title="Dismiss for now"
        >
          <i className="fa-solid fa-xmark text-[11px]" />
        </button>
      </div>

      <div
        className="mt-3 p-2.5 rounded-lg border text-[11px] leading-relaxed max-h-28 overflow-y-auto scroll-thin whitespace-pre-wrap"
        style={{
          borderColor: 'var(--line-soft)',
          background: 'rgba(12, 10, 9, 0.65)',
          color: 'var(--charcoal-2)',
        }}
      >
        {update.body || `AtelierOS v${update.version} includes performance, desktop layout, and stability improvements.`}
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          data-testid="update-remind-later-btn"
          className="btn text-[11.5px]"
          onClick={onRemindLater}
        >
          Remind me later
        </button>
        <button
          type="button"
          data-testid="update-install-btn"
          className="btn btn-accent text-[11.5px]"
          onClick={onUpdateNow}
        >
          <i className="fa-solid fa-download text-[11px]" />
          <span>Update</span>
        </button>
      </div>
    </aside>
  );
};
