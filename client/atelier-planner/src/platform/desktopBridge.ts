import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ACTIVE_WORKSPACE_KEY,
  WORKSPACE_KEY_PREFIX,
  createStarterWorkspaceRecord,
  listPersistedWorkspaceIds,
  parseWorkspaceRecord,
  registerWorkspacePersistenceObserver,
  resolveActiveWorkspaceId,
  sanitizeWorkspaceId,
  workspaceStorageKey,
  writeWorkspaceRecordAtomic,
} from '../data/starter-workspace/workspacePersistence';
import type { PersistedWorkspaceRecord } from '../data/starter-workspace/types';

export const DESKTOP_DB_URL = 'sqlite:atelieros.db';
export const DESKTOP_SCHEMA_VERSION = 2;

const DESKTOP_SETTING_KEYS = [
  ACTIVE_WORKSPACE_KEY,
  'atelier.qualityTier.v1',
  'atelier.qualityTier.migratedV2',
  'atelier.qualityMode.v1',
  'atelier.targetFps.v1',
  'atelier.brainPreset.v1',
  'atelier.appearance.v1',
  'atelier.simTime.v1',
  'atelier.gatewayEnabled.v1',
  'atelier.gatewayUrl.v1',
  'atelier.projectorBindings.v1',
  'atelier.activeProjectId.v1',
  'atelier.activeProjectRoot.v1',
  'atelier.voicePrefs.v1',
] as const;

export interface DesktopRuntimeInfo {
  appName: string;
  appVersion: string;
  identifier: string;
  appDataDir: string;
  appConfigDir: string;
  sqliteDbUrl: string;
  sqliteDbExists: boolean;
  os: string;
  arch: string;
  debugBuild: boolean;
  distributionChannel?: 'github' | 'microsoft-store';
  defaultWorkspaceRoot?: string;
  isolatedDataMode?: boolean;
  activeDataDir?: string;
}

export interface DesktopRecoveryNotice {
  kind: 'restored_from_backup' | 'reseeded_starter';
  workspaceId: string;
  detail: string;
}

export interface WorkspaceSqlRow {
  workspace_id: string;
  payload_json: string;
  item_count?: number;
  checksum?: string;
  updated_at: string;
}

export interface WorkspaceBackupSqlRow {
  id: number;
  payload_json: string;
  created_at: string;
}

export type WorkspaceRowValidationResult =
  | { ok: true; record: PersistedWorkspaceRecord }
  | { ok: false; reason: 'missing_checksum' | 'checksum_mismatch' | 'invalid_workspace_payload' | 'item_count_mismatch' };

export function validateWorkspaceSqlRow(row: WorkspaceSqlRow): WorkspaceRowValidationResult {
  const normalizedChecksum = (row.checksum ?? '').trim().toLowerCase();
  if (!normalizedChecksum) {
    return { ok: false, reason: 'missing_checksum' };
  }
  const expectedChecksum = computeRecordChecksum(row.payload_json);
  if (normalizedChecksum !== expectedChecksum) {
    return { ok: false, reason: 'checksum_mismatch' };
  }
  const parsed = parseWorkspaceRecord(row.payload_json);
  if (!parsed) {
    return { ok: false, reason: 'invalid_workspace_payload' };
  }
  if (typeof row.item_count === 'number' && Number.isFinite(row.item_count) && row.item_count !== parsed.items.length) {
    return { ok: false, reason: 'item_count_mismatch' };
  }
  return { ok: true, record: parsed };
}

export function pickRecoveryBackupCandidate(
  workspaceId: string,
  candidates: WorkspaceBackupSqlRow[],
): { record: PersistedWorkspaceRecord; createdAt: string } | null {
  const safeId = sanitizeWorkspaceId(workspaceId);
  let emptyFallback: { record: PersistedWorkspaceRecord; createdAt: string } | null = null;
  for (const candidate of candidates) {
    const parsed = parseWorkspaceRecord(candidate.payload_json);
    if (!parsed) continue;
    if (safeId === 'default' && parsed.items.length === 0) {
      if (!emptyFallback) {
        emptyFallback = { record: parsed, createdAt: candidate.created_at };
      }
      continue;
    }
    return { record: parsed, createdAt: candidate.created_at };
  }
  return emptyFallback;
}

interface SettingSqlRow {
  key: string;
  value: string;
}

interface DbBootstrapSnapshot {
  settings: SettingSqlRow[];
  workspaces: WorkspaceSqlRow[];
}

let writeQueue: Promise<void> = Promise.resolve();
let recoveryNotice: DesktopRecoveryNotice | null = null;
let cachedRuntimeInfo: DesktopRuntimeInfo | null = null;
let persistenceBootstrapped = false;

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getDesktopRecoveryNotice(): DesktopRecoveryNotice | null {
  return recoveryNotice;
}

export function clearDesktopRecoveryNotice(): void {
  recoveryNotice = null;
}

export function computeRecordChecksum(payload: string): string {
  // Fast FNV-1a 32-bit integrity digest for detecting truncated/corrupted JSON rows.
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function enqueueDbTask(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task).catch((err) => {
    console.warn('[desktopBridge] SQLite write skipped/recovered:', err);
  });
  writeQueue = next;
  return next;
}

async function upsertWorkspaceRow(
  record: PersistedWorkspaceRecord,
  backupReason?: string,
): Promise<void> {
  const payload = JSON.stringify(record);
  const checksum = computeRecordChecksum(payload);
  const safeId = sanitizeWorkspaceId(record.workspaceId);

  await invoke<void>('db_upsert_workspace', {
    record: {
      workspaceId: safeId,
      preset: record.preset,
      starterPresetId: record.initialization.starterPresetId,
      starterPresetVersion: record.initialization.starterPresetVersion,
      workspaceSchemaVersion: record.initialization.workspaceSchemaVersion,
      itemCount: record.items.length,
      payloadJson: payload,
      checksum,
      initializedAt: record.initialization.initializedAt,
      updatedAt: record.initialization.updatedAt,
    },
    backupReason: backupReason ?? null,
    nowIso: new Date().toISOString(),
  });
}

async function upsertSettingRow(key: string, value: string): Promise<void> {
  await invoke<void>('db_upsert_setting', {
    key,
    value,
    nowIso: new Date().toISOString(),
  });
}

async function recoverCorruptWorkspaceRow(
  workspaceId: string,
  corruptPayload: string,
  failureReason = 'corrupt_payload',
): Promise<void> {
  const safeId = sanitizeWorkspaceId(workspaceId);
  try {
    await invoke<string>('backup_workspace_database', { reason: 'corrupt_quarantine' });
  } catch {
    // Non-fatal if OS copy cannot run; SQLite quarantine still preserves payload
  }

  const backupCandidates = await invoke<WorkspaceBackupSqlRow[]>('db_recover_corrupt_workspace', {
    workspaceId: safeId,
    corruptPayload,
    nowIso: new Date().toISOString(),
  });

  const restored = pickRecoveryBackupCandidate(safeId, backupCandidates);
  if (restored) {
    await upsertWorkspaceRow(restored.record);
    writeWorkspaceRecordAtomic(restored.record);
    recoveryNotice = {
      kind: 'restored_from_backup',
      workspaceId: safeId,
      detail: `Detected ${failureReason} for "${safeId}"; recovered from backup dated ${restored.createdAt}.`,
    };
    return;
  }

  const seeded = createStarterWorkspaceRecord(safeId);
  await upsertWorkspaceRow(seeded);
  writeWorkspaceRecordAtomic(seeded);
  recoveryNotice = {
    kind: 'reseeded_starter',
    workspaceId: safeId,
    detail: `Detected ${failureReason} for "${safeId}"; quarantined corrupt data and restored Starter Workspace v1.`,
  };
}

function attachDesktopObservers(): void {
  registerWorkspacePersistenceObserver({
    onWorkspaceSaved: (record, reason) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        await upsertWorkspaceRow(record, reason);
      });
    },
    onWorkspaceReset: (record) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        await upsertWorkspaceRow(record, 'pre_reset');
      });
    },
    onActiveWorkspaceChanged: (workspaceId) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        await upsertSettingRow(ACTIVE_WORKSPACE_KEY, workspaceId);
      });
    },
  });

  if (typeof window !== 'undefined') {
    const flushNow = () => {
      void flushDesktopPersistence();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushNow();
    });
  }
}

export async function bootstrapDesktopPersistence(timeoutMs = 2500): Promise<void> {
  if (persistenceBootstrapped) return;
  persistenceBootstrapped = true;

  if (!isTauriDesktop()) return;

  attachDesktopObservers();

  const runBootstrap = async () => {
    const snapshot = await invoke<DbBootstrapSnapshot>('db_bootstrap', {
      appSchemaVersion: String(DESKTOP_SCHEMA_VERSION),
      nowIso: new Date().toISOString(),
    });

    const settingsMap = new Map(snapshot.settings.map((row) => [row.key, row.value]));

    for (const key of DESKTOP_SETTING_KEYS) {
      const fromDb = settingsMap.get(key);
      if (fromDb !== undefined) {
        window.localStorage.setItem(key, fromDb);
      } else {
        const fromLocal = window.localStorage.getItem(key);
        if (fromLocal !== null) {
          await upsertSettingRow(key, fromLocal);
        }
      }
    }

    const syncedWorkspaceIds = new Set<string>();

    for (const row of snapshot.workspaces) {
      const validation = validateWorkspaceSqlRow(row);
      if (!validation.ok) {
        console.warn(`[desktopBridge] Workspace "${row.workspace_id}" failed integrity check (${validation.reason}); initiating backup recovery.`);
        await recoverCorruptWorkspaceRow(row.workspace_id, row.payload_json, validation.reason);
        syncedWorkspaceIds.add(sanitizeWorkspaceId(row.workspace_id));
        continue;
      }

      writeWorkspaceRecordAtomic(validation.record);
      syncedWorkspaceIds.add(validation.record.workspaceId);
    }

    // Preserve any existing localStorage workspace records not yet recorded in SQLite.
    for (const localId of listPersistedWorkspaceIds()) {
      if (syncedWorkspaceIds.has(localId)) continue;
      const rawLocal = window.localStorage.getItem(workspaceStorageKey(localId));
      const parsedLocal = parseWorkspaceRecord(rawLocal);
      if (parsedLocal) {
        await upsertWorkspaceRow(parsedLocal, 'initial_migration');
        syncedWorkspaceIds.add(localId);
      }
    }

    // First-run desktop launch: seed default Starter Workspace v1 directly into SQLite + localStorage.
    const activeId = resolveActiveWorkspaceId();
    if (!syncedWorkspaceIds.has(activeId)) {
      const starter = createStarterWorkspaceRecord(activeId);
      writeWorkspaceRecordAtomic(starter);
      await upsertWorkspaceRow(starter);
      await upsertSettingRow(ACTIVE_WORKSPACE_KEY, activeId);
    }

    try {
      cachedRuntimeInfo = await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info');
    } catch {
      cachedRuntimeInfo = null;
    }
  };

  try {
    await Promise.race([
      runBootstrap(),
      new Promise<void>((resolve) => {
        window.setTimeout(() => {
          console.warn('[desktopBridge] SQLite bootstrap timed out; continuing with synchronous cache.');
          resolve();
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    console.warn('[desktopBridge] Falling back to localStorage persistence:', err);
  }
}

export async function flushDesktopPersistence(): Promise<void> {
  if (!isTauriDesktop()) return;
  await writeQueue;
}

export function syncDesktopSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
  if (!isTauriDesktop()) return;
  void enqueueDbTask(async () => {
    await upsertSettingRow(key, value);
  });
}

export function getDesktopSetting(key: string, fallback = ''): string {
  if (typeof window === 'undefined') return fallback;
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function setDesktopSetting(key: string, value: string): void {
  syncDesktopSetting(key, value);
}

export async function getDesktopRuntimeInfo(): Promise<DesktopRuntimeInfo | null> {
  if (!isTauriDesktop()) return null;
  try {
    cachedRuntimeInfo = await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info');
    return cachedRuntimeInfo;
  } catch {
    return cachedRuntimeInfo;
  }
}

export async function createManualDatabaseBackup(reason = 'manual'): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  await flushDesktopPersistence();
  return invoke<string>('backup_workspace_database', { reason });
}

export async function setNativeDesktopFullscreen(fullscreen: boolean): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    await invoke<void>('set_window_fullscreen', { fullscreen });
    return true;
  } catch {
    return false;
  }
}

let desktopWindowRevealed = false;

/** Show the hidden main window on first painted UI frame without white/black flash. */
export async function revealDesktopWindow(): Promise<void> {
  if (!isTauriDesktop() || desktopWindowRevealed) return;
  desktopWindowRevealed = true;
  try {
    const win = getCurrentWindow();
    const visible = await win.isVisible();
    if (!visible) {
      await win.show();
    }
    await win.setFocus();
  } catch {
    // Rust setup failsafe handles fallback visibility if frontend invoke fails
  }
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Ignore when window handle is closing
  }
}

export async function toggleMaximizeDesktopWindow(): Promise<boolean | null> {
  if (!isTauriDesktop()) return null;
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return null;
  }
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().close();
  } catch {
    // Ignore close errors during shutdown
  }
}

export async function startDesktopWindowDragging(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    // Ignore unsupported drag calls
  }
}

export async function isDesktopWindowMaximized(): Promise<boolean> {
  if (!isTauriDesktop()) return true;
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export function subscribeDesktopWindowMaximized(
  onChange: (maximized: boolean) => void,
): () => void {
  if (!isTauriDesktop()) return () => { };
  let active = true;
  let unlisten: (() => void) | null = null;
  const win = getCurrentWindow();

  const sync = () => {
    void win.isMaximized().then((maximized) => {
      if (active) onChange(maximized);
    }).catch(() => { });
  };
  sync();

  void win.onResized(() => {
    sync();
  }).then((fn) => {
    if (!active) {
      fn();
    } else {
      unlisten = fn;
    }
  }).catch(() => { });

  return () => {
    active = false;
    unlisten?.();
    unlisten = null;
  };
}

export function hasDesktopStorageKey(key: string): boolean {
  return key.startsWith(WORKSPACE_KEY_PREFIX) || DESKTOP_SETTING_KEYS.includes(key as (typeof DESKTOP_SETTING_KEYS)[number]);
}

export interface ApprovedRootRecord {
  id: string;
  label: string;
  canonicalPath: string;
  source: string;
  enabled: boolean;
  lastScannedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuggestedUserRoot {
  label: string;
  canonicalPath: string;
  source: string;
}

export interface DiscoveredProjectRecord {
  id: string;
  displayName: string;
  canonicalPath: string;
  locationLabel: string;
  approvedRootId: string | null;
  projectType: string;
  markers: string[];
  isGitRepo: boolean;
  gitBranch: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectCandidateMatch {
  project: DiscoveredProjectRecord;
  confidence: number;
  matchReason: string;
  approvedRootMembership: boolean;
}

export interface ProjectResolutionResult {
  status: 'matched' | 'ambiguous' | 'not_found' | string;
  query: string;
  selected: ProjectCandidateMatch | null;
  candidates: ProjectCandidateMatch[];
  reason: string;
}

export interface ProjectScanSummary {
  scanId: string;
  scannedDirs: number;
  skippedReparse: number;
  foundProjects: number;
  cancelled: boolean;
  durationMs: number;
  projects: DiscoveredProjectRecord[];
}

export interface ProjectScanProgress {
  scanId: string;
  scannedDirs: number;
  foundProjects: number;
  currentPath: string;
  done: boolean;
  cancelled: boolean;
}

export async function listSuggestedProjectRoots(): Promise<SuggestedUserRoot[]> {
  if (!isTauriDesktop()) return [];
  return invoke<SuggestedUserRoot[]>('projects_list_suggested_roots');
}

export async function listApprovedProjectRoots(): Promise<ApprovedRootRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<ApprovedRootRecord[]>('projects_list_approved_roots');
}

export async function upsertApprovedProjectRoot(input: {
  label: string;
  canonicalPath: string;
  source?: string;
  enabled?: boolean;
}): Promise<ApprovedRootRecord> {
  return invoke<ApprovedRootRecord>('projects_upsert_approved_root', {
    label: input.label,
    canonicalPath: input.canonicalPath,
    source: input.source ?? 'user_selected',
    enabled: input.enabled ?? true,
  });
}

export async function removeApprovedProjectRoot(rootId: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  return invoke<boolean>('projects_remove_approved_root', { rootId });
}

export async function scanApprovedProjects(
  rootId?: string | null,
  scanId?: string | null,
): Promise<ProjectScanSummary> {
  return invoke<ProjectScanSummary>('projects_scan_approved', {
    rootId: rootId ?? null,
    scanId: scanId ?? null,
  });
}

export async function cancelProjectScan(scanId: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  return invoke<boolean>('projects_cancel_scan', { scanId });
}

export async function listDiscoveredProjects(): Promise<DiscoveredProjectRecord[]> {
  if (!isTauriDesktop()) return [];
  return invoke<DiscoveredProjectRecord[]>('projects_list_discovered');
}

export async function searchApprovedProjects(
  query: string,
  limit = 10,
): Promise<ProjectResolutionResult> {
  if (!isTauriDesktop()) {
    return {
      status: 'not_found',
      query,
      selected: null,
      candidates: [],
      reason: 'Approved folder search requires the native AtelierOS Windows desktop runtime.',
    };
  }
  return invoke<ProjectResolutionResult>('projects_search', { query, limit });
}

export async function registerOrMarkProjectUsed(
  canonicalPath: string,
  markUsed = true,
): Promise<DiscoveredProjectRecord> {
  return invoke<DiscoveredProjectRecord>('projects_register_or_mark_used', {
    canonicalPath,
    markUsed,
  });
}

export async function pickProjectFolder(
  promptTitle?: string,
): Promise<DiscoveredProjectRecord | null> {
  if (!isTauriDesktop()) return null;
  return invoke<DiscoveredProjectRecord | null>('projects_pick_folder', {
    promptTitle: promptTitle ?? null,
  });
}
