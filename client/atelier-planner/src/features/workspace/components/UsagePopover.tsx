import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { createPortal } from 'react-dom';
import type { UsageSummaryResponse } from '../../../platform/orchestration';
import { formatRssBytes, type RuntimeInstallation } from '../../../platform/runtimeSupervisor';
import { ProviderLogo } from './ProviderLogo';

interface UsagePopoverProps {
  desktopMode: boolean;
  liveSessionsCount: number;
  usageSummary: UsageSummaryResponse | null;
  usageLoading: boolean;
  usageError: string | null;
  installations?: RuntimeInstallation[];
  open: boolean;
  onToggleOpen: () => void;
  onRefresh: () => void;
}

type ProviderAvailability =
  | 'Available'
  | 'Refreshing'
  | 'Stale'
  | 'Not available'
  | 'Not authenticated'
  | 'Not installed'
  | 'Unsupported'
  | 'Unknown';

interface NormalizedProviderQuotaRow {
  key: string;
  name: string;
  planLabel: string;
  icon: string;
  availability: ProviderAvailability;
  usedPct: number | null;
  remainingLabel: string;
  unitNote: string;
  resetLabel: string | null;
  detailText: string;
}

function parseUsedPercentFromLabel(label: string): number | null {
  const mUsed = label.match(/(\d+(?:\.\d+)?)\s*%\s*used/i);
  if (mUsed) {
    const n = Number(mUsed[1]);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
  }
  const mLeft = label.match(/(\d+(?:\.\d+)?)\s*%\s*left/i);
  if (mLeft) {
    const n = Number(mLeft[1]);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, 100 - n)) : null;
  }
  return null;
}

function iconForProvider(key: string): string {
  const k = key.toLowerCase();
  if (k.includes('opencode')) return 'fa-terminal';
  if (k.includes('codex') || k.includes('openai')) return 'fa-code';
  if (k.includes('claude')) return 'fa-asterisk';
  if (k.includes('agy') || k.includes('antigravity') || k.includes('gemini')) return 'fa-wand-magic-sparkles';
  return 'fa-microchip';
}

function badgeColor(avail: ProviderAvailability): { bg: string; color: string; border: string } {
  switch (avail) {
    case 'Available':
      return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
    case 'Refreshing':
      return { bg: 'rgba(56, 189, 248, 0.14)', color: '#7dd3fc', border: 'rgba(56, 189, 248, 0.35)' };
    case 'Stale':
      return { bg: 'rgba(245, 158, 11, 0.16)', color: '#fde68a', border: 'rgba(245, 158, 11, 0.35)' };
    case 'Not authenticated':
      return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fdba74', border: 'rgba(212, 98, 43, 0.35)' };
    default:
      return { bg: 'rgba(255, 255, 255, 0.06)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
  }
}

export const UsagePopover: FC<UsagePopoverProps> = ({
  desktopMode,
  liveSessionsCount,
  usageSummary,
  usageLoading,
  usageError,
  installations = [],
  open,
  onToggleOpen,
  onRefresh,
}) => {
  const [barFilter, setBarFilter] = useState<'all' | 'available'>('all');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; right: number }>({ top: 58, right: 16 });

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const right = Math.max(12, Math.round(window.innerWidth - rect.right));
      const top = Math.min(window.innerHeight - 120, Math.round(rect.bottom + 8));
      setCoords({ top, right });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      onToggleOpen();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggleOpen();
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onToggleOpen]);

  const formatCliVersion = (raw?: string | null): string => {
    const clean = (raw ?? '').trim();
    if (!clean) return '';
    return /^[0-9]/.test(clean) ? `v${clean}` : clean;
  };

  const rows = useMemo<NormalizedProviderQuotaRow[]>(() => {
    const out: NormalizedProviderQuotaRow[] = [];
    const seen = new Set<string>();

    if (usageSummary) {
      const gw = usageSummary.gatewayUsage;
      out.push({
        key: 'gateway',
        name: 'AtelierOS Gateway',
        planLabel: gw.hasReportedCost ? 'Reported spend' : 'BYO API Keys',
        icon: 'fa-brain',
        availability: usageLoading
          ? 'Refreshing'
          : gw.hasReportedTokens || gw.hasReportedCost
            ? 'Available'
            : 'Not available',
        usedPct: null,
        remainingLabel: gw.accountCreditsRemaining || 'Not available',
        unitNote: gw.hasReportedTokens
          ? `${(gw.totalTokens ?? 0).toLocaleString()} reported tokens`
          : 'No token usage reported yet',
        resetLabel: null,
        detailText: gw.hasReportedCost && gw.spendUsd !== null
          ? `Recorded spend: $${gw.spendUsd.toFixed(4)} · Credits: ${gw.accountCreditsRemaining || 'Not available'}`
          : 'Official account quota limits are not exposed by API-key gateways.',
      });
      seen.add('gateway');

      for (const cli of Object.values(usageSummary.cliProviders)) {
        seen.add(cli.providerKey.toLowerCase());
        const installed = installations.find(
          (i) => i.adapterId.toLowerCase() === cli.providerKey.toLowerCase(),
        );
        const notInstalled =
          installed?.installationState === 'not_installed' ||
          /not installed/i.test(cli.freshnessStatus);
        const unauth =
          installed?.authState === 'unauthenticated' ||
          /unauth|login/i.test(cli.freshnessStatus);
        const usedPct = cli.accountQuota.available
          ? parseUsedPercentFromLabel(cli.accountQuota.remainingLabel)
          : null;

        let availability: ProviderAvailability = 'Not available';
        if (usageLoading) availability = 'Refreshing';
        else if (notInstalled) availability = 'Not installed';
        else if (unauth) availability = 'Not authenticated';
        else if (cli.accountQuota.available) {
          availability = /stale/i.test(cli.freshnessStatus) ? 'Stale' : 'Available';
        } else if (/unsupported/i.test(cli.freshnessStatus)) {
          availability = 'Unsupported';
        } else if (/unknown/i.test(cli.freshnessStatus)) {
          availability = 'Unknown';
        }

        out.push({
          key: cli.providerKey,
          name: cli.displayName,
          planLabel: formatCliVersion(cli.version) || installed?.authDetail || '',
          icon: iconForProvider(cli.providerKey),
          availability,
          usedPct,
          remainingLabel: cli.accountQuota.available
            ? cli.accountQuota.remainingLabel
            : availability === 'Not installed'
              ? 'Not installed'
              : 'Not available',
          unitNote:
            cli.sessionConsumption.totalTokens != null
              ? `${cli.sessionConsumption.totalTokens.toLocaleString()} session tokens`
              : cli.freshnessStatus,
          resetLabel: cli.accountQuota.resetAt ? `Resets ${cli.accountQuota.resetAt}` : null,
          detailText: cli.accountQuota.available
            ? `${cli.accountQuota.remainingLabel}${cli.freshnessStatus ? ` · ${cli.freshnessStatus}` : ''}`
            : availability === 'Not installed'
              ? `${cli.displayName} is not installed on this computer.`
              : `${cli.displayName} does not expose readable account quota limits to AtelierOS.`,
        });
      }
    }

    for (const inst of installations) {
      const norm = inst.adapterId.toLowerCase();
      if (seen.has(norm) || norm === 'shell') continue;
      seen.add(norm);
      const isMissing = inst.installationState === 'not_installed';
      const isUnauth = inst.authState === 'unauthenticated';
      out.push({
        key: inst.adapterId,
        name: inst.displayName,
        planLabel: formatCliVersion(inst.version) || inst.authDetail || '',
        icon: iconForProvider(inst.adapterId),
        availability: isMissing ? 'Not installed' : isUnauth ? 'Not authenticated' : 'Not available',
        usedPct: null,
        remainingLabel: isMissing ? 'Not installed' : 'Not available',
        unitNote: isMissing ? 'Not installed' : 'Quota not probed yet',
        resetLabel: null,
        detailText: isMissing
          ? `${inst.displayName} is not installed on this computer.`
          : 'Open Usage and click Refresh to query supported read-only quota endpoints.',
      });
    }

    return out;
  }, [usageSummary, usageLoading, installations]);

  const topIndicators = useMemo(() => {
    const filtered = barFilter === 'available'
      ? rows.filter((r) => r.availability === 'Available' && r.usedPct !== null)
      : rows;
    return filtered.slice(0, 3);
  }, [rows, barFilter]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="topbar-usage-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        className="btn whitespace-nowrap flex items-center gap-2 px-2.5"
        onClick={onToggleOpen}
        title="Usage limits, quotas, and active CLI sessions"
      >
        {topIndicators.length > 0 ? (
          <span className="flex items-center gap-2">
            {topIndicators.map((ind) => (
              <span key={ind.key} className="flex flex-col items-start leading-none gap-0.5">
                <span className="flex items-center gap-1 font-mono text-[10px]">
                  <ProviderLogo
                    providerKey={ind.key}
                    size={11}
                    fallbackIconClass={ind.icon}
                    fallbackColor={ind.availability === 'Available' ? '#86efac' : 'var(--charcoal-3)'}
                  />
                  <span>{ind.usedPct !== null ? `${Math.round(ind.usedPct)}%` : '—'}</span>
                </span>
                <span className="w-8 h-[2px] rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.12)' }}>
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: ind.usedPct !== null ? `${ind.usedPct}%` : '0%',
                      background: ind.usedPct !== null && ind.usedPct >= 85 ? '#ef4444' : '#d4622b',
                    }}
                  />
                </span>
              </span>
            ))}
          </span>
        ) : (
          <>
            <i className="fa-solid fa-gauge-high text-[10px]" style={{ color: liveSessionsCount > 0 ? '#86efac' : 'var(--charcoal-3)' }} />
            <span>{liveSessionsCount > 0 ? `${liveSessionsCount} CLI` : 'Usage'}</span>
          </>
        )}
        <i className={`fa-solid fa-chevron-${open ? 'up' : 'down'} text-[9px]`} style={{ color: 'var(--charcoal-3)' }} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            data-testid="topbar-usage-popover"
            role="dialog"
            aria-label="Usage limits"
            className="fixed w-[368px] max-w-[92vw] rounded-xl p-3.5 border text-xs space-y-2.5"
            style={{
              top: `${coords.top}px`,
              right: `${coords.right}px`,
              zIndex: 1200,
              borderColor: 'var(--line)',
              background: 'rgba(18, 15, 14, 0.98)',
              boxShadow: '0 20px 48px rgba(0, 0, 0, 0.78)',
            }}
          >
          <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
            <div>
              <div className="font-semibold text-[13px]" style={{ color: 'var(--charcoal)' }}>
                Usage limits
              </div>
              <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                {usageSummary?.generatedAt ? `Refreshed ${usageSummary.generatedAt}` : 'Truthful read-only provider telemetry'}
              </div>
            </div>
            <button
              type="button"
              data-testid="usage-refresh-btn"
              disabled={!desktopMode || usageLoading}
              onClick={onRefresh}
              className="btn text-[10.5px] py-1 px-2 disabled:opacity-40"
              title="Refresh quota sources"
            >
              <i className={`fa-solid fa-rotate ${usageLoading ? 'fa-spin' : ''} text-[10px]`} />
              <span>{usageLoading ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>

          {usageError && (
            <div className="rounded p-2 text-[10.5px]" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5' }}>
              {usageError}
            </div>
          )}

          {!desktopMode ? (
            <div className="text-[11px] py-2" style={{ color: 'var(--charcoal-3)' }}>
              Usage telemetry requires the native AtelierOS Windows desktop runtime.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto scroll-thin pr-1">
              {rows.length === 0 ? (
                <div className="text-[11px] py-2" style={{ color: 'var(--charcoal-3)' }}>
                  No provider quotas loaded yet. Click Refresh to query documented read-only CLI sources.
                </div>
              ) : (
                rows.map((row) => {
                  const tone = badgeColor(row.availability);
                  return (
                    <div
                      key={row.key}
                      className="rounded-lg p-2.5 border space-y-1.5"
                      style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ProviderLogo
                            providerKey={row.key}
                            size={14}
                            fallbackIconClass={row.icon}
                            fallbackColor="#d4622b"
                          />
                          <span className="font-semibold text-[12px] truncate" style={{ color: 'var(--charcoal)' }}>
                            {row.name}
                          </span>
                          {row.planLabel && (
                            <span className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                              {row.planLabel}
                            </span>
                          )}
                        </div>
                        <span
                          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border shrink-0"
                          style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                        >
                          {row.availability}
                        </span>
                      </div>

                      {row.usedPct !== null ? (
                        <>
                          <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.09)' }}>
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${row.usedPct}%`,
                                background: row.usedPct >= 85 ? '#ef4444' : 'linear-gradient(90deg, #d4622b, #a855f7)',
                              }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono" style={{ color: 'var(--charcoal-2)' }}>
                            <span>{Math.round(row.usedPct)}% used</span>
                            <span>{Math.max(0, Math.round(100 - row.usedPct))}% left</span>
                          </div>
                        </>
                      ) : (
                        <div className="text-[10.5px] leading-snug" style={{ color: 'var(--charcoal-3)' }}>
                          {row.detailText}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        <span className="truncate">{row.unitNote}</span>
                        {row.resetLabel && <span className="shrink-0">{row.resetLabel}</span>}
                      </div>
                    </div>
                  );
                })
              )}

              {usageSummary && usageSummary.activeTerminals.length > 0 && (
                <div className="rounded-lg p-2.5 border space-y-1" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}>
                  <div className="text-[10px] font-semibold uppercase" style={{ color: 'var(--charcoal-3)' }}>
                    Active Terminal Trees ({usageSummary.activeTerminals.length})
                  </div>
                  {usageSummary.activeTerminals.map((t) => (
                    <div key={t.sessionId} className="flex justify-between text-[10.5px]">
                      <span className="truncate">
                        {t.detectedCli ? `${t.detectedCli} (${t.executionModeLabel})` : `${t.adapterId} (${t.executionModeLabel})`}
                      </span>
                      <span className="font-mono shrink-0">{formatRssBytes(t.totalRssBytes)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t flex items-center justify-between gap-2 text-[10px]" style={{ borderColor: 'var(--line-soft)' }}>
            <span style={{ color: 'var(--charcoal-3)' }}>Show in top bar</span>
            <select
              aria-label="Usage top bar filter"
              value={barFilter}
              onChange={(e) => setBarFilter(e.target.value as 'all' | 'available')}
              className="rounded px-1.5 py-0.5 border bg-[#141110] text-[10px]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            >
              <option value="all">All engines</option>
              <option value="available">Measured quotas only</option>
            </select>
          </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
