export type ProviderLogoKind = 'antigravity' | 'codex' | null;

export function resolveProviderLogoKind(key?: string | null): ProviderLogoKind {
  const k = (key ?? '').trim().toLowerCase();
  if (!k) return null;
  if (k === 'agy' || k.includes('antigravity')) return 'antigravity';
  if (k === 'codex' || k === 'openai_codex' || k === 'codex_cli' || k.includes('codex')) return 'codex';
  return null;
}
