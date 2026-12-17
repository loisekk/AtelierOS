import { useState, type FC, type ReactNode } from 'react';
import { statusTone, toneStyle, type ToneKind } from './inspectorHelpers';

export const StatusPill: FC<{ value: string; tone?: ToneKind; testId?: string }> = ({
  value,
  tone,
  testId,
}) => {
  const st = toneStyle(tone ?? statusTone(value));
  return (
    <span
      data-testid={testId}
      className="px-2 py-0.5 rounded border text-[10px] font-mono inline-flex items-center gap-1"
      style={{ background: st.bg, color: st.color, borderColor: st.border }}
    >
      {value}
    </span>
  );
};

export interface CollapsibleInspectorSectionProps {
  id: string;
  title: string;
  badge?: string;
  badgeTone?: ToneKind;
  defaultOpen?: boolean;
  icon?: string;
  children: ReactNode;
}

/** Accessible progressive-disclosure accordion section shared by RightPanel & AgentInspectorView. */
export const CollapsibleInspectorSection: FC<CollapsibleInspectorSectionProps> = ({
  id,
  title,
  badge,
  badgeTone = 'neutral',
  defaultOpen = false,
  icon = 'fa-layer-group',
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      className="rounded border overflow-hidden"
      style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}
      data-testid={`inspector-section-${id}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`inspector-body-${id}`}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-[11px] font-semibold transition-colors hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        style={{ color: 'var(--charcoal)' }}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <i className={`fa-solid ${icon} text-[10px]`} style={{ color: 'var(--charcoal-3)' }} aria-hidden="true" />
          <span className="truncate">{title}</span>
        </span>
        <span className="inline-flex items-center gap-2 shrink-0">
          {badge && <StatusPill value={badge} tone={badgeTone} />}
          <i
            className={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} text-[9px]`}
            style={{ color: 'var(--charcoal-3)' }}
            aria-hidden="true"
          />
        </span>
      </button>
      <div
        id={`inspector-body-${id}`}
        hidden={!open}
        className={open ? 'px-3 pb-3 pt-1.5 border-t space-y-2 text-[11px]' : 'hidden'}
        style={{ borderColor: 'var(--line-soft)' }}
      >
        {children}
      </div>
    </section>
  );
};

export interface EmptyOperationalStateProps {
  icon?: string;
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
  testId?: string;
}

export const EmptyOperationalState: FC<EmptyOperationalStateProps> = ({
  icon = 'fa-inbox',
  title,
  detail,
  actionLabel,
  onAction,
  testId,
}) => (
  <div
    data-testid={testId}
    className="rounded border p-4 text-center space-y-1.5"
    style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.015)' }}
  >
    <div className="text-sm" style={{ color: 'var(--charcoal-3)' }}>
      <i className={`fa-solid ${icon}`} aria-hidden="true" />
    </div>
    <div className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>
      {title}
    </div>
    <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
      {detail}
    </div>
    {actionLabel && onAction && (
      <div className="pt-1">
        <button type="button" className="btn btn-primary text-[11px]" onClick={onAction}>
          {actionLabel}
        </button>
      </div>
    )}
  </div>
);
