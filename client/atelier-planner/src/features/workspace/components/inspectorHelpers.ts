export type ToneKind = 'ok' | 'warn' | 'err' | 'ai' | 'neutral';

export function statusTone(val?: string | null): ToneKind {
  const s = (val ?? '').toLowerCase();
  if (
    s === 'done' ||
    s === 'completed' ||
    s === 'approved' ||
    s === 'ready' ||
    s === 'exited' ||
    s === 'pass' ||
    s === 'connected'
  ) {
    return 'ok';
  }
  if (
    s === 'doing' ||
    s === 'working' ||
    s === 'running' ||
    s === 'starting' ||
    s === 'queued' ||
    s === 'pending' ||
    s === 'waiting_approval' ||
    s === 'waiting_input' ||
    s === 'partial'
  ) {
    return 'warn';
  }
  if (
    s === 'failed' ||
    s === 'denied' ||
    s === 'blocked' ||
    s === 'error' ||
    s === 'expired' ||
    s === 'disconnected' ||
    s === 'fail'
  ) {
    return 'err';
  }
  if (s === 'review' || s === 'ai') return 'ai';
  return 'neutral';
}

export function toneStyle(kind: ToneKind): { bg: string; color: string; border: string } {
  if (kind === 'ok') {
    return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  }
  if (kind === 'warn') {
    return { bg: 'rgba(212, 98, 43, 0.16)', color: '#fb923c', border: 'rgba(212, 98, 43, 0.45)' };
  }
  if (kind === 'err') {
    return { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
  }
  if (kind === 'ai') {
    return { bg: 'rgba(168, 85, 247, 0.16)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.45)' };
  }
  return { bg: 'rgba(255, 255, 255, 0.05)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

export function formatShortTimestamp(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function parseJsonStringList(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
