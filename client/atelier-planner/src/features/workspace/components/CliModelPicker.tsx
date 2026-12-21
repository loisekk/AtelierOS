import React, { useEffect, useMemo, useState } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import type { UnifiedModelOption } from '../../../platform/providerGateway';
import type {
  CliModelCatalogResponse,
  RuntimeInstallation,
} from '../../../platform/runtimeSupervisor';
import {
  buildCliCatalogCacheKey,
  fetchCliModelCatalogCached,
  formatCliStatusSummary,
  getCachedCliModelCatalog,
  mergeDiscoveredAndGatewayModels,
  type CliStatusSummary,
} from '../cliModelCatalog';
import { ProviderLogo } from './ProviderLogo';

export interface CliModelPickerProps {
  adapterId: string;
  providerId?: string | null;
  workspaceRoot?: string | null;
  value: string;
  onChange: (nextModelId: string) => void;
  runtimeInstallation?: RuntimeInstallation | null;
  gatewayModels?: UnifiedModelOption[];
  compact?: boolean;
  autoLabel?: string;
  selectTestId?: string;
  refreshTestId?: string;
  allowAdvancedRawInput?: boolean;
  disabled?: boolean;
}

export const CliModelPicker: React.FC<CliModelPickerProps> = ({
  adapterId,
  providerId,
  workspaceRoot,
  value,
  onChange,
  runtimeInstallation,
  gatewayModels = [],
  compact = false,
  autoLabel = 'CLI Default (Auto)',
  selectTestId = 'cli-model-select',
  refreshTestId = 'cli-model-refresh-btn',
  allowAdvancedRawInput = true,
  disabled = false,
}) => {
  const desktop = isTauriDesktop();
  const canProbe = desktop && Boolean(adapterId) && adapterId !== 'gateway_api' && adapterId !== 'custom';
  const activeKey = buildCliCatalogCacheKey(adapterId, workspaceRoot);
  const [resolvedByKey, setResolvedByKey] = useState<Record<string, CliModelCatalogResponse | null>>({});
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const cachedSync = canProbe ? getCachedCliModelCatalog(adapterId, workspaceRoot) : null;
  const catalog = canProbe ? (cachedSync ?? resolvedByKey[activeKey] ?? null) : null;
  const isProbeSettled = !canProbe || cachedSync !== null || activeKey in resolvedByKey;
  const loading = manualRefreshing || !isProbeSettled;

  useEffect(() => {
    if (!canProbe || cachedSync !== null) {
      return;
    }
    let cancelled = false;
    void fetchCliModelCatalogCached(adapterId, workspaceRoot, false)
      .then((res) => {
        if (!cancelled) {
          setResolvedByKey((prev) => ({ ...prev, [activeKey]: res }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedByKey((prev) => ({ ...prev, [activeKey]: null }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canProbe, cachedSync, adapterId, workspaceRoot, activeKey]);

  const handleRefresh = async () => {
    if (!canProbe || loading) return;
    setManualRefreshing(true);
    try {
      const res = await fetchCliModelCatalogCached(adapterId, workspaceRoot, true);
      setResolvedByKey((prev) => ({ ...prev, [activeKey]: res }));
    } finally {
      setManualRefreshing(false);
    }
  };

  const normalizedValue =
    value === 'unconfigured' || value === '__unconfigured__' ? '' : value;

  const choices = useMemo(
    () =>
      mergeDiscoveredAndGatewayModels({
        adapterId,
        providerId,
        catalog,
        gatewayModels,
        currentValue: normalizedValue,
        autoLabel,
      }),
    [adapterId, providerId, catalog, gatewayModels, normalizedValue, autoLabel],
  );

  const status = useMemo(
    () =>
      formatCliStatusSummary({
        isDesktop: desktop,
        adapterId,
        installation: runtimeInstallation,
        catalog,
        gatewayModelCount: gatewayModels.filter((g) => !providerId || g.providerId === providerId).length,
      }),
    [desktop, adapterId, runtimeInstallation, catalog, gatewayModels, providerId],
  );

  const toneColors: Record<CliStatusSummary['tone'], { bg: string; border: string; fg: string }> = {
    ready: {
      bg: 'rgba(34, 197, 94, 0.12)',
      border: 'rgba(34, 197, 94, 0.35)',
      fg: '#86efac',
    },
    warn: {
      bg: 'rgba(245, 158, 11, 0.12)',
      border: 'rgba(245, 158, 11, 0.35)',
      fg: '#fde68a',
    },
    error: {
      bg: 'rgba(239, 68, 68, 0.12)',
      border: 'rgba(239, 68, 68, 0.35)',
      fg: '#fca5a5',
    },
    muted: {
      bg: 'rgba(148, 163, 184, 0.10)',
      border: 'rgba(148, 163, 184, 0.25)',
      fg: 'var(--charcoal-2)',
    },
  };
  const palette = toneColors[status.tone];

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        {(adapterId === 'agy' || adapterId === 'codex' || adapterId === 'antigravity' || adapterId === 'openai_codex') && (
          <ProviderLogo providerKey={adapterId} size={16} />
        )}
        <select
          data-testid={selectTestId}
          aria-label="Model selection"
          disabled={disabled}
          value={normalizedValue}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded border bg-[#141110] ${compact ? 'px-2 py-1 text-[11px]' : 'px-2 py-1.5 text-[11.5px]'}`}
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
        >
          {choices.map((opt) => (
            <option key={opt.value || '__auto__'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {canProbe && (
          <button
            type="button"
            data-testid={refreshTestId}
            disabled={loading || disabled}
            onClick={() => void handleRefresh()}
            title="Refresh discovered CLI models"
            aria-label="Refresh discovered CLI models"
            className="btn px-2 py-1 text-[10px] shrink-0"
          >
            <i className={`fa-solid ${loading ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'}`} />
          </button>
        )}
      </div>

      {!compact && (
        <div
          data-testid="cli-model-status-pill"
          className="px-2 py-1 rounded border text-[10px] leading-snug"
          style={{ background: palette.bg, borderColor: palette.border, color: palette.fg }}
        >
          <div className="font-medium">{loading ? `Probing ${adapterId} models…` : status.label}</div>
          {status.detail && (
            <div className="text-[9.5px] opacity-85 mt-0.5">{status.detail}</div>
          )}
        </div>
      )}

      {allowAdvancedRawInput && (
        <details className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
          <summary className="cursor-pointer select-none hover:underline">
            Advanced: custom model ID / source details
          </summary>
          <div className="mt-1.5 space-y-1 p-2 rounded border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)' }}>
            <input
              type="text"
              value={normalizedValue}
              disabled={disabled}
              onChange={(e) => onChange(e.target.value)}
              placeholder="Optional exact model override (leave blank for CLI Auto)"
              className="w-full px-2 py-1 rounded border font-mono text-[10.5px] bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            />
            {catalog && (
              <div className="font-mono text-[9.5px] break-all">
                Source: {catalog.discoverySource} · Catalog: {catalog.catalogState}
                {catalog.projectScope ? ` · Scope: ${catalog.projectScope}` : ''}
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
};
