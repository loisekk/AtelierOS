import {
  isTauriDesktop,
  listDiscoveredProjects,
  type DiscoveredProjectRecord,
  type ProjectResolutionResult,
} from '../../platform/desktopBridge';

let cachedProjects: DiscoveredProjectRecord[] = [];
let inflightLoad: Promise<DiscoveredProjectRecord[]> | null = null;
const listeners = new Set<(projects: DiscoveredProjectRecord[]) => void>();

export function getCachedDiscoveredProjects(): DiscoveredProjectRecord[] {
  return cachedProjects;
}

export function setCachedDiscoveredProjects(projects: DiscoveredProjectRecord[]): void {
  cachedProjects = projects;
  for (const fn of listeners) {
    fn(projects);
  }
}

export function subscribeDiscoveredProjects(
  listener: (projects: DiscoveredProjectRecord[]) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function fetchDiscoveredProjectsCached(
  force = false,
): Promise<DiscoveredProjectRecord[]> {
  if (!isTauriDesktop()) return [];
  if (!force && cachedProjects.length > 0) {
    return cachedProjects;
  }
  if (!force && inflightLoad) {
    return inflightLoad;
  }
  inflightLoad = listDiscoveredProjects()
    .then((items) => {
      setCachedDiscoveredProjects(items);
      return items;
    })
    .finally(() => {
      inflightLoad = null;
    });
  return inflightLoad;
}

export function basenameFromWorkspacePath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, '');
  if (!cleaned || cleaned === '.') return 'Workspace Root';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? cleaned;
}

export function resolveProjectRecordForPath(
  rawPath: string | null | undefined,
  discovered: DiscoveredProjectRecord[],
): DiscoveredProjectRecord | null {
  const target = (rawPath ?? '').trim().toLowerCase();
  if (!target || target === '.') return null;
  return (
    discovered.find((p) => p.canonicalPath.trim().toLowerCase() === target) ?? null
  );
}

export function formatProjectShortLabel(
  rawPath: string | null | undefined,
  discovered: DiscoveredProjectRecord[],
): string {
  const match = resolveProjectRecordForPath(rawPath, discovered);
  if (match) {
    return `${match.displayName} · ${match.locationLabel}`;
  }
  if (!rawPath || rawPath.trim() === '' || rawPath.trim() === '.') {
    return 'Select Project';
  }
  const base = basenameFromWorkspacePath(rawPath);
  const parts = rawPath.trim().replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
  return parent ? `${base} · ${parent} / ${base}` : base;
}

export interface PreCodingConfirmationSummary {
  projectName: string;
  locationLabel: string;
  agentLabel: string;
  modelLabel: string;
  validationLabel: string;
  canonicalPath: string;
}

export function buildPreCodingConfirmation(input: {
  projectPath: string;
  discoveredProjects: DiscoveredProjectRecord[];
  agentName?: string | null;
  adapterLabel?: string | null;
  modelLabel?: string | null;
}): PreCodingConfirmationSummary {
  const matched = resolveProjectRecordForPath(input.projectPath, input.discoveredProjects);
  const cleanPath = input.projectPath.trim();
  const baseName = matched?.displayName ?? basenameFromWorkspacePath(cleanPath);
  const locationLabel =
    matched?.locationLabel ??
    formatProjectShortLabel(cleanPath, input.discoveredProjects).replace(`${baseName} · `, '');

  const agentBase = (input.agentName ?? '').trim() || 'Unassigned';
  const adapterPart = (input.adapterLabel ?? '').trim();
  const agentLabel = adapterPart ? `${agentBase} (${adapterPart})` : agentBase;
  const modelLabel = (input.modelLabel ?? '').trim() || 'CLI Default (Auto)';
  const validationLabel = matched
    ? `Validated project (${matched.projectType}${matched.gitBranch ? ` · ${matched.gitBranch}` : ''})`
    : cleanPath && cleanPath !== '.'
      ? 'Workspace path pending canonical validation'
      : 'No project selected';

  return {
    projectName: baseName,
    locationLabel,
    agentLabel,
    modelLabel,
    validationLabel,
    canonicalPath: matched?.canonicalPath ?? cleanPath,
  };
}

export function isAmbiguousProjectResolution(
  res: ProjectResolutionResult | null | undefined,
): boolean {
  return Boolean(res && res.status === 'ambiguous' && res.candidates.length > 0);
}

