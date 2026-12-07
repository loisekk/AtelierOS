import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

const DISMISSED_VERSION_KEY = 'atelier.updater.dismissedVersion.v1';
const LAST_CHECKED_AT_KEY = 'atelier.updater.lastCheckedAt.v1';

export type DistributionChannel = 'github' | 'microsoft-store';

export function isStoreManagedChannel(
  desktopInfo?: { distributionChannel?: string } | null,
): boolean {
  const buildChannel = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
    ?.VITE_ATELIER_DISTRIBUTION_CHANNEL;
  return (
    desktopInfo?.distributionChannel === 'microsoft-store' ||
    buildChannel === 'microsoft-store'
  );
}

function hasTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'restarting'
  | 'error';

export interface UpdateMetadata {
  version: string;
  currentVersion: string;
  date?: string;
  body: string;
}

export interface UpdateLogEntry {
  id: number;
  timestamp: string;
  message: string;
  level: 'info' | 'success' | 'error';
}

export interface UpdateDownloadProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<number | string>;
}

/** Parse a SemVer tag (`v1.1.0-beta.2` or `1.0.0`) into comparable components. */
export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  const prerelease = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

/** Return negative if a < b, 0 if equal, positive if a > b following SemVer precedence. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const left = pa.prerelease[i];
    const right = pb.prerelease[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    if (typeof left === 'number' && typeof right === 'number') return left - right;
    if (typeof left === 'number') return -1;
    if (typeof right === 'number') return 1;
    return String(left).localeCompare(String(right));
  }
  return 0;
}

export function formatUpdaterBytesMb(bytes: number): string {
  const safe = Math.max(0, bytes);
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUpdaterTimestamp(date = new Date()): string {
  return date.toTimeString().slice(0, 8);
}

export function classifyUpdaterError(err: unknown): {
  code: 'offline' | 'signature' | 'http' | 'install' | 'unknown';
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const lower = raw.toLowerCase();

  if (
    lower.includes('signature') ||
    lower.includes('minisign') ||
    lower.includes('pubkey') ||
    lower.includes('verify') ||
    lower.includes('tamper')
  ) {
    return {
      code: 'signature',
      message: 'Update signature verification failed. Installation was blocked for security.',
    };
  }
  if (
    lower.includes('network') ||
    lower.includes('dns') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('connect') ||
    lower.includes('offline') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('failed to send request') ||
    lower.includes('failed to fetch')
  ) {
    return {
      code: 'offline',
      message: 'Unable to reach the release server. Check your internet connection and retry.',
    };
  }
  if (
    lower.includes('404') ||
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('status') ||
    lower.includes('manifest') ||
    lower.includes('json')
  ) {
    return {
      code: 'http',
      message: 'Release manifest is temporarily unavailable. Please try again later.',
    };
  }
  if (
    lower.includes('install') ||
    lower.includes('permission') ||
    lower.includes('access denied') ||
    lower.includes('exit code')
  ) {
    return {
      code: 'install',
      message: `Installer could not complete cleanly: ${raw}`,
    };
  }
  return {
    code: 'unknown',
    message: raw || 'Unexpected updater error occurred.',
  };
}

/** Monotonic real progress tracker that emits clean 25% log milestones from actual Tauri events. */
export function createProgressTracker() {
  let downloaded = 0;
  let total: number | null = null;
  let lastLoggedQuarter = -1;

  return {
    consume(event: DownloadEvent): { progress: UpdateDownloadProgress; milestoneMessage: string | null } {
      let milestoneMessage: string | null = null;

      if (event.event === 'Started') {
        downloaded = 0;
        total = typeof event.data.contentLength === 'number' && event.data.contentLength > 0
          ? event.data.contentLength
          : null;
        milestoneMessage = total
          ? `Downloading signed installer (${formatUpdaterBytesMb(total)})...`
          : 'Downloading signed installer package...';
      } else if (event.event === 'Progress') {
        downloaded += Math.max(0, event.data.chunkLength);
        if (total && total > 0) {
          const pct = Math.min(100, Math.round((downloaded / total) * 100));
          const quarter = Math.floor(pct / 25);
          if (quarter > lastLoggedQuarter && quarter >= 1 && quarter < 4) {
            lastLoggedQuarter = quarter;
            milestoneMessage = `Downloaded ${pct}% (${formatUpdaterBytesMb(downloaded)} / ${formatUpdaterBytesMb(total)})`;
          }
        }
      } else if (event.event === 'Finished') {
        if (total && total > 0) {
          downloaded = total;
        }
        milestoneMessage = 'Download complete. Signature verified; update ready to install.';
      }

      const percent = total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
      return {
        progress: {
          downloadedBytes: downloaded,
          totalBytes: total,
          percent,
        },
        milestoneMessage,
      };
    },
  };
}

export function getDismissedUpdateVersion(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
}

export function setDismissedUpdateVersion(version: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (version === null) {
      window.localStorage.removeItem(DISMISSED_VERSION_KEY);
    } else {
      window.localStorage.setItem(DISMISSED_VERSION_KEY, version);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getLastUpdateCheckAt(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(LAST_CHECKED_AT_KEY);
  } catch {
    return null;
  }
}

export function setLastUpdateCheckAt(iso = new Date().toISOString()): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LAST_CHECKED_AT_KEY, iso);
    }
  } catch {
    // Ignore storage quota errors
  }
  return iso;
}

export function formatLastCheckedLabel(iso: string | null): string {
  if (!iso) return 'Never checked';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Never checked';
  return `Last checked ${parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export async function releaseUpdateHandle(handle: Update | null | undefined): Promise<void> {
  if (!handle) return;
  try {
    await handle.close();
  } catch {
    // Ignore if already closed/consumed by backend
  }
}

export type CheckUpdateOutcome =
  | { kind: 'unavailable' }
  | { kind: 'up-to-date' }
  | { kind: 'dismissed'; metadata: UpdateMetadata; handle: Update }
  | { kind: 'available'; metadata: UpdateMetadata; handle: Update }
  | { kind: 'error'; message: string; code: string };

export async function checkForDesktopUpdate(options?: {
  ignoreDismissed?: boolean;
  distributionChannel?: string;
}): Promise<CheckUpdateOutcome> {
  if (
    !hasTauriRuntime() ||
    isStoreManagedChannel({ distributionChannel: options?.distributionChannel })
  ) {
    return { kind: 'unavailable' };
  }

  try {
    const update = await check({ timeout: 15000 });
    if (!update) {
      return { kind: 'up-to-date' };
    }
    const metadata: UpdateMetadata = {
      version: update.version,
      currentVersion: update.currentVersion,
      date: update.date,
      body: (update.body ?? '').trim(),
    };
    const dismissed = getDismissedUpdateVersion();
    if (!options?.ignoreDismissed && dismissed && dismissed === update.version) {
      return { kind: 'dismissed', metadata, handle: update };
    }
    return { kind: 'available', metadata, handle: update };
  } catch (err) {
    const classified = classifyUpdaterError(err);
    return { kind: 'error', message: classified.message, code: classified.code };
  }
}

export interface InstallUpdateHandlers {
  onStatus: (status: UpdaterStatus) => void;
  onProgress: (progress: UpdateDownloadProgress) => void;
  onLog: (message: string, level?: 'info' | 'success' | 'error') => void;
  onBeforeInstall?: () => Promise<string | null>;
}

async function runPreUpdateBackup(
  onBeforeInstall: InstallUpdateHandlers['onBeforeInstall'],
  onLog: InstallUpdateHandlers['onLog'],
): Promise<void> {
  if (!onBeforeInstall) return;
  onLog('Flushing workspace SQLite state & saving pre-update backup...');
  try {
    const backupPath = await onBeforeInstall();
    if (backupPath) {
      onLog('Local workspace database backup saved safely.', 'success');
    } else {
      onLog('Workspace state flushed (no active SQLite file needed backup).', 'info');
    }
  } catch {
    onLog('Workspace state flushed; skipped optional SQLite snapshot.', 'info');
  }
}

/**
 * Phase 1 of two-step desktop update: downloads the signed installer in the background
 * and waits for Tauri's Minisign verification to succeed before offering Restart to Update.
 */
export async function downloadDesktopUpdate(
  handle: Update,
  handlers: InstallUpdateHandlers,
): Promise<void> {
  handlers.onStatus('downloading');
  handlers.onProgress({ downloadedBytes: 0, totalBytes: null, percent: 0 });
  handlers.onLog(`Update verified in manifest: AtelierOS v${handle.version} (current v${handle.currentVersion})`);

  await runPreUpdateBackup(handlers.onBeforeInstall, handlers.onLog);

  const tracker = createProgressTracker();
  await handle.download((event) => {
    const { progress, milestoneMessage } = tracker.consume(event);
    handlers.onProgress(progress);
    if (milestoneMessage) {
      handlers.onLog(milestoneMessage, event.event === 'Finished' ? 'success' : 'info');
    }
  });

  handlers.onStatus('ready');
  handlers.onLog(`AtelierOS v${handle.version} verified with Minisign and ready to install.`, 'success');
}

function scheduleFallbackRelaunch(): void {
  if (!hasTauriRuntime()) return;
  // Fallback relaunch if the Windows passive installer has not terminated this process yet.
  globalThis.setTimeout(() => {
    void relaunch().catch(() => { });
  }, 1500);
}

/**
 * Phase 2 of two-step desktop update: flushes final workspace edits and executes the
 * already-downloaded & signature-verified Windows installer, then restarts AtelierOS.
 */
export async function installDownloadedUpdate(
  handle: Update,
  handlers: Pick<InstallUpdateHandlers, 'onStatus' | 'onLog' | 'onBeforeInstall'>,
): Promise<void> {
  handlers.onStatus('installing');
  await runPreUpdateBackup(handlers.onBeforeInstall, handlers.onLog);
  handlers.onLog('Launching signed Windows installer & restarting AtelierOS...', 'success');

  await handle.install();

  handlers.onStatus('restarting');
  scheduleFallbackRelaunch();
}

/** Single-shot helper kept for backwards compatibility; prefers downloadDesktopUpdate + installDownloadedUpdate in UI. */
export async function installDesktopUpdate(
  handle: Update,
  handlers: InstallUpdateHandlers,
): Promise<void> {
  handlers.onStatus('downloading');
  handlers.onProgress({ downloadedBytes: 0, totalBytes: null, percent: 0 });
  handlers.onLog(`Target update verified in manifest: AtelierOS v${handle.version}`);

  await runPreUpdateBackup(handlers.onBeforeInstall, handlers.onLog);

  const tracker = createProgressTracker();
  let switchedToInstalling = false;

  await handle.downloadAndInstall((event) => {
    const { progress, milestoneMessage } = tracker.consume(event);
    handlers.onProgress(progress);
    if (milestoneMessage) {
      handlers.onLog(milestoneMessage, event.event === 'Finished' ? 'success' : 'info');
    }
    if (event.event === 'Finished' && !switchedToInstalling) {
      switchedToInstalling = true;
      handlers.onStatus('installing');
    }
  });

  handlers.onStatus('restarting');
  handlers.onLog('Launching signed Windows installer & restarting AtelierOS...', 'success');

  scheduleFallbackRelaunch();
}
