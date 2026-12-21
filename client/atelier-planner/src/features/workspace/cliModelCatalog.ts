import { isTauriDesktop } from '../../platform/desktopBridge';
import type { UnifiedModelOption } from '../../platform/providerGateway';
import {
  probeCliModels,
  type CliDiscoveredModel,
  type CliModelCatalogResponse,
  type RuntimeInstallation,
} from '../../platform/runtimeSupervisor';

export const CLI_AUTO_MODEL_SENTINEL = '';

const catalogCache = new Map<string, CliModelCatalogResponse>();
const inflightProbes = new Map<string, Promise<CliModelCatalogResponse | null>>();

export function resetCliModelPickerCache(): void {
  catalogCache.clear();
  inflightProbes.clear();
}

export function buildCliCatalogCacheKey(adapterId: string, workspaceRoot?: string | null): string {
  return `${adapterId.trim().toLowerCase()}::${workspaceRoot?.trim() || 'global'}`;
}

export function getCachedCliModelCatalog(
  adapterId: string,
  workspaceRoot?: string | null,
): CliModelCatalogResponse | null {
  return catalogCache.get(buildCliCatalogCacheKey(adapterId, workspaceRoot)) ?? null;
}

export async function fetchCliModelCatalogCached(
  adapterId: string,
  workspaceRoot?: string | null,
  refresh = false,
): Promise<CliModelCatalogResponse | null> {
  if (!isTauriDesktop() || !adapterId || adapterId === 'gateway_api' || adapterId === 'custom') {
    return null;
  }
  const key = buildCliCatalogCacheKey(adapterId, workspaceRoot);
  if (!refresh && catalogCache.has(key)) {
    return catalogCache.get(key) ?? null;
  }
  if (!refresh && inflightProbes.has(key)) {
    return inflightProbes.get(key)!;
  }
  const promise = probeCliModels(adapterId, workspaceRoot, refresh)
    .then((res) => {
      if (res) {
        catalogCache.set(key, res);
      }
      return res;
    })
    .finally(() => {
      inflightProbes.delete(key);
    });
  inflightProbes.set(key, promise);
  return promise;
}

export interface CliStatusSummary {
  label: string;
  tone: 'ready' | 'warn' | 'muted' | 'error';
  detail: string | null;
}

export function formatCliStatusSummary(input: {
  isDesktop: boolean;
  adapterId: string;
  installation?: RuntimeInstallation | null;
  catalog?: CliModelCatalogResponse | null;
  gatewayModelCount?: number;
}): CliStatusSummary {
  const { isDesktop, adapterId, installation, catalog, gatewayModelCount = 0 } = input;
  if (adapterId === 'gateway_api') {
    return {
      label: gatewayModelCount > 0 ? `Gateway · ${gatewayModelCount} model(s)` : 'Gateway API · Configure provider',
      tone: gatewayModelCount > 0 ? 'ready' : 'warn',
      detail: 'HTTP/OpenAI-compatible provider gateway',
    };
  }
  if (!isDesktop) {
    return {
      label: 'Web Preview · Native runtime required for CLI discovery',
      tone: 'muted',
      detail: 'Using CLI Default (Auto) or configured gateway entries.',
    };
  }
  const installState = catalog?.installationState ?? installation?.installationState ?? 'unprobed';
  const displayName = catalog?.displayName ?? installation?.displayName ?? adapterId;
  if (installState === 'not_installed') {
    return {
      label: `${displayName} — Not installed`,
      tone: 'warn',
      detail: installation?.installHint ?? catalog?.error ?? null,
    };
  }
  if (installState === 'invalid_binary') {
    return {
      label: `${displayName} — Binary invalid`,
      tone: 'error',
      detail: installation?.installHint ?? catalog?.error ?? null,
    };
  }
  const auth = catalog?.authState ?? installation?.authState ?? 'unknown';
  const catState = catalog?.catalogState ?? installation?.catalogState ?? 'not_loaded';
  const nonDefaultModels = catalog ? catalog.models.filter((m) => !m.isDefault).length : 0;

  if (auth === 'unauthenticated') {
    return {
      label: `${displayName} — Installed · Sign in required`,
      tone: 'warn',
      detail: catalog?.authDetail ?? installation?.authDetail ?? null,
    };
  }
  if (catState === 'error') {
    return {
      label: `${displayName} — Installed · Catalog unavailable (Auto ready)`,
      tone: 'warn',
      detail: catalog?.error ?? catalog?.authDetail ?? null,
    };
  }
  const authPrefix = auth === 'authenticated' ? 'Authenticated' : 'Installed (Auth unverified)';
  if (catState === 'loaded' && nonDefaultModels > 0) {
    return {
      label: `${displayName} — ${authPrefix} · ${nonDefaultModels} models listed`,
      tone: auth === 'authenticated' ? 'ready' : 'muted',
      detail: catalog?.authDetail ?? catalog?.limitationNote ?? null,
    };
  }
  if (catState === 'unsupported') {
    return {
      label: `${displayName} — ${authPrefix} · Auto / documented aliases`,
      tone: auth === 'authenticated' ? 'ready' : 'muted',
      detail: catalog?.limitationNote ?? catalog?.authDetail ?? null,
    };
  }
  return {
    label: `${displayName} — ${installState === 'ready' ? 'Installed' : 'Unprobed'} · CLI Default available`,
    tone: 'muted',
    detail: installation?.version ? `v${installation.version}` : null,
  };
}

export interface MergedModelChoice {
  value: string;
  label: string;
  group: string;
  entitlementStatus: string;
  isDefault: boolean;
  description: string | null;
}

export function mergeDiscoveredAndGatewayModels(input: {
  adapterId: string;
  providerId?: string | null;
  catalog?: CliModelCatalogResponse | null;
  gatewayModels?: UnifiedModelOption[];
  currentValue?: string | null;
  autoLabel?: string;
}): MergedModelChoice[] {
  const {
    adapterId,
    providerId,
    catalog,
    gatewayModels = [],
    currentValue,
    autoLabel = 'CLI Default (Auto)',
  } = input;
  const choices: MergedModelChoice[] = [];
  const seen = new Set<string>();

  if (adapterId !== 'gateway_api') {
    choices.push({
      value: '',
      label: autoLabel,
      group: 'Default',
      entitlementStatus: 'auto_default',
      isDefault: true,
      description: 'Delegates model choice to your active CLI account/project profile.',
    });
    seen.add('');
  }

  const cliModels: CliDiscoveredModel[] = catalog?.models ?? [];
  for (const m of cliModels) {
    if (m.isDefault || seen.has(m.id)) continue;
    seen.add(m.id);
    const scopeHint = m.entitlementStatus === 'catalog_listed' ? ' · catalog' : '';
    choices.push({
      value: m.id,
      label: `${m.displayName} (${m.provider}${scopeHint})`,
      group: `${m.provider} (${m.discoverySource})`,
      entitlementStatus: m.entitlementStatus,
      isDefault: false,
      description: m.description ?? m.limitationNote,
    });
  }

  const filteredGw = providerId
    ? gatewayModels.filter((g) => g.providerId === providerId)
    : adapterId === 'gateway_api'
      ? gatewayModels
      : [];

  for (const g of filteredGw) {
    if (!g.modelId || seen.has(g.modelId)) continue;
    seen.add(g.modelId);
    choices.push({
      value: g.modelId,
      label: `${g.displayName} (${g.providerName} · Gateway)`,
      group: `${g.providerName} (Gateway)`,
      entitlementStatus: g.source === 'discovered' ? 'catalog_listed' : 'unknown',
      isDefault: false,
      description: null,
    });
  }

  const cleanedCurrent = (currentValue ?? '').trim();
  if (
    cleanedCurrent &&
    cleanedCurrent !== 'unconfigured' &&
    cleanedCurrent !== '__unconfigured__' &&
    !seen.has(cleanedCurrent)
  ) {
    choices.push({
      value: cleanedCurrent,
      label: `${cleanedCurrent} (Current Saved)`,
      group: 'Saved',
      entitlementStatus: 'unknown',
      isDefault: false,
      description: null,
    });
  }

  return choices;
}

