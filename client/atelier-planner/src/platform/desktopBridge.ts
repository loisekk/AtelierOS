import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import Database from '@tauri-apps/plugin-sql';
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
export const DESKTOP_SCHEMA_VERSION = 1;

const DESKTOP_SETTING_KEYS = [
  ACTIVE_WORKSPACE_KEY,
  'atelier.qualityTier.v1',
  'atelier.brainPreset.v1',
  'atelier.simTime.v1',
  'atelier.gatewayEnabled.v1',
  'atelier.gatewayUrl.v1',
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
}

export interface DesktopRecoveryNotice {
  kind: 'restored_from_backup' | 'reseeded_starter';
  workspaceId: string;
  detail: string;
}

interface WorkspaceSqlRow {
  workspace_id: string;
  payload_json: string;
  updated_at: string;
}

interface WorkspaceBackupSqlRow {
  id: number;
  payload_json: string;
  created_at: string;
}

interface SettingSqlRow {
  key: string;
  value: string;
}

let dbInstancePromise: Promise<Database> | null = null;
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

async function getDesktopDb(): Promise<Database> {
  if (!dbInstancePromise) {
    dbInstancePromise = (async () => {
      const info = await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info').catch(() => null);
      if (info) {
        cachedRuntimeInfo = info;
      }
      return Database.load(info?.sqliteDbUrl || DESKTOP_DB_URL);
    })();
  }
  return dbInstancePromise;
}

function enqueueDbTask(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task).catch((err) => {
    console.warn('[desktopBridge] SQLite write skipped/recovered:', err);
  });
  writeQueue = next;
  return next;
}

async function ensureSchemaMeta(db: Database): Promise<void> {
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO schema_meta (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ['app_schema_version', String(DESKTOP_SCHEMA_VERSION), now],
  );
  let appVersion = '1.1.0';
  try {
    appVersion = await getVersion();
  } catch {
    // Fallback when running outside desktop bundle context
  }
  await db.execute(
    `INSERT INTO schema_meta (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ['app_version', appVersion, now],
  );
}

async function upsertWorkspaceRow(
  db: Database,
  record: PersistedWorkspaceRecord,
  backupReason?: string,
): Promise<void> {
  const payload = JSON.stringify(record);
  const checksum = computeRecordChecksum(payload);
  const safeId = sanitizeWorkspaceId(record.workspaceId);

  if (backupReason) {
    const existingRows = await db.select<WorkspaceSqlRow[]>(
      'SELECT workspace_id, payload_json, updated_at FROM workspaces WHERE workspace_id = $1 LIMIT 1',
      [safeId],
    );
    if (existingRows.length > 0 && existingRows[0].payload_json) {
      await db.execute(
        'INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at) VALUES ($1, $2, $3, $4)',
        [safeId, backupReason, existingRows[0].payload_json, new Date().toISOString()],
      );
      await db.execute(
        `DELETE FROM workspace_backups
         WHERE workspace_id = $1
           AND id NOT IN (
             SELECT id FROM workspace_backups WHERE workspace_id = $1 ORDER BY id DESC LIMIT 12
           )`,
        [safeId],
      );
    }
  }

  await db.execute(
    `INSERT INTO workspaces (
       workspace_id, preset, starter_preset_id, starter_preset_version,
       workspace_schema_version, item_count, payload_json, checksum,
       initialized_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT(workspace_id) DO UPDATE SET
       preset = excluded.preset,
       starter_preset_id = excluded.starter_preset_id,
       starter_preset_version = excluded.starter_preset_version,
       workspace_schema_version = excluded.workspace_schema_version,
       item_count = excluded.item_count,
       payload_json = excluded.payload_json,
       checksum = excluded.checksum,
       initialized_at = excluded.initialized_at,
       updated_at = excluded.updated_at`,
    [
      safeId,
      record.preset,
      record.initialization.starterPresetId,
      record.initialization.starterPresetVersion,
      record.initialization.workspaceSchemaVersion,
      record.items.length,
      payload,
      checksum,
      record.initialization.initializedAt,
      record.initialization.updatedAt,
    ],
  );
}

async function upsertSettingRow(db: Database, key: string, value: string): Promise<void> {
  await db.execute(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, new Date().toISOString()],
  );
}

async function recoverCorruptWorkspaceRow(
  db: Database,
  workspaceId: string,
  corruptPayload: string,
): Promise<void> {
  const safeId = sanitizeWorkspaceId(workspaceId);
  try {
    await invoke<string>('backup_workspace_database', { reason: 'corrupt_quarantine' });
  } catch {
    // Non-fatal if OS copy cannot run; SQLite quarantine still preserves payload
  }

  await db.execute(
    'INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at) VALUES ($1, $2, $3, $4)',
    [safeId, 'corrupt_quarantine', corruptPayload, new Date().toISOString()],
  );

  const backupCandidates = await db.select<WorkspaceBackupSqlRow[]>(
    `SELECT id, payload_json, created_at
     FROM workspace_backups
     WHERE workspace_id = $1 AND reason != 'corrupt_quarantine'
     ORDER BY id DESC
     LIMIT 5`,
    [safeId],
  );

  for (const candidate of backupCandidates) {
    const parsed = parseWorkspaceRecord(candidate.payload_json);
    if (parsed) {
      await upsertWorkspaceRow(db, parsed);
      writeWorkspaceRecordAtomic(parsed);
      recoveryNotice = {
        kind: 'restored_from_backup',
        workspaceId: safeId,
        detail: `Recovered workspace "${safeId}" from snapshot dated ${candidate.created_at}.`,
      };
      return;
    }
  }

  const seeded = createStarterWorkspaceRecord(safeId);
  await upsertWorkspaceRow(db, seeded);
  writeWorkspaceRecordAtomic(seeded);
  recoveryNotice = {
    kind: 'reseeded_starter',
    workspaceId: safeId,
    detail: `Corrupted layout data for "${safeId}" was quarantined and restored to Starter Workspace v1.`,
  };
}

function attachDesktopObservers(): void {
  registerWorkspacePersistenceObserver({
    onWorkspaceSaved: (record, reason) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertWorkspaceRow(db, record, reason);
      });
    },
    onWorkspaceReset: (record) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertWorkspaceRow(db, record, 'pre_reset');
      });
    },
    onActiveWorkspaceChanged: (workspaceId) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertSettingRow(db, ACTIVE_WORKSPACE_KEY, workspaceId);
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
    const db = await getDesktopDb();
    await ensureSchemaMeta(db);

    const settingRows = await db.select<SettingSqlRow[]>('SELECT key, value FROM app_settings');
    const settingsMap = new Map(settingRows.map((row) => [row.key, row.value]));

    for (const key of DESKTOP_SETTING_KEYS) {
      const fromDb = settingsMap.get(key);
      if (fromDb !== undefined) {
        window.localStorage.setItem(key, fromDb);
      } else {
        const fromLocal = window.localStorage.getItem(key);
        if (fromLocal !== null) {
          await upsertSettingRow(db, key, fromLocal);
        }
      }
    }

    const sqlRows = await db.select<WorkspaceSqlRow[]>(
      'SELECT workspace_id, payload_json, updated_at FROM workspaces',
    );
    const syncedWorkspaceIds = new Set<string>();

    for (const row of sqlRows) {
      const parsed = parseWorkspaceRecord(row.payload_json);
      if (!parsed) {
        await recoverCorruptWorkspaceRow(db, row.workspace_id, row.payload_json);
        syncedWorkspaceIds.add(sanitizeWorkspaceId(row.workspace_id));
        continue;
      }

      // Guard against partial item truncation on valid JSON envelope with empty payload mismatch
      writeWorkspaceRecordAtomic(parsed);
      syncedWorkspaceIds.add(parsed.workspaceId);
    }

    // Preserve any existing localStorage workspace records not yet recorded in SQLite.
    for (const localId of listPersistedWorkspaceIds()) {
      if (syncedWorkspaceIds.has(localId)) continue;
      const rawLocal = window.localStorage.getItem(workspaceStorageKey(localId));
      const parsedLocal = parseWorkspaceRecord(rawLocal);
      if (parsedLocal) {
        await upsertWorkspaceRow(db, parsedLocal, 'initial_migration');
        syncedWorkspaceIds.add(localId);
      }
    }

    // First-run desktop launch: seed default Starter Workspace v1 directly into SQLite + localStorage.
    const activeId = resolveActiveWorkspaceId();
    if (!syncedWorkspaceIds.has(activeId)) {
      const starter = createStarterWorkspaceRecord(activeId);
      writeWorkspaceRecordAtomic(starter);
      await upsertWorkspaceRow(db, starter);
      await upsertSettingRow(db, ACTIVE_WORKSPACE_KEY, activeId);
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
    const db = await getDesktopDb();
    await upsertSettingRow(db, key, value);
  });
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
