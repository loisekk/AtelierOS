import type { LayoutPreset } from '../../features/canvas/architecture/RoomFurnisher';
import { ITEM_CATALOG } from '../../features/furniture/catalog';
import {
  buildStarterWorkspaceItems,
  STARTER_WORKSPACE_V1_MANIFEST,
} from './starterWorkspaceV1';
import {
  STARTER_PRESET_ID,
  STARTER_PRESET_VERSION,
  WORKSPACE_SCHEMA_VERSION,
  type PersistedWorkspaceItem,
  type PersistedWorkspaceRecord,
} from './types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface WorkspacePersistenceObserver {
  onWorkspaceSaved?: (record: PersistedWorkspaceRecord, reason?: string) => void;
  onWorkspaceReset?: (record: PersistedWorkspaceRecord) => void;
  onActiveWorkspaceChanged?: (workspaceId: string) => void;
}

export const ACTIVE_WORKSPACE_KEY = 'atelier.activeWorkspaceId.v1';
export const WORKSPACE_KEY_PREFIX = 'atelier.workspace.v1.';
const DEFAULT_WORKSPACE_ID = 'default';

let persistenceObserver: WorkspacePersistenceObserver | null = null;

export function registerWorkspacePersistenceObserver(
  observer: WorkspacePersistenceObserver | null,
): void {
  persistenceObserver = observer;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return null;
}

export function sanitizeWorkspaceId(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');
  return safe.length > 0 ? safe.slice(0, 48) : DEFAULT_WORKSPACE_ID;
}

export function resolveActiveWorkspaceId(storage: StorageLike | null = getBrowserStorage()): string {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const fromUrl = new URLSearchParams(window.location.search).get('workspace');
      if (fromUrl && fromUrl.trim().length > 0) {
        const sanitized = sanitizeWorkspaceId(fromUrl);
        storage?.setItem(ACTIVE_WORKSPACE_KEY, sanitized);
        return sanitized;
      }
    }
    const stored = storage?.getItem(ACTIVE_WORKSPACE_KEY);
    if (stored && stored.trim().length > 0) {
      return sanitizeWorkspaceId(stored);
    }
  } catch {
    // Fallback cleanly
  }
  return DEFAULT_WORKSPACE_ID;
}

export function setActiveWorkspaceId(
  workspaceId: string,
  storage: StorageLike | null = getBrowserStorage(),
): string {
  const safe = sanitizeWorkspaceId(workspaceId);
  try {
    storage?.setItem(ACTIVE_WORKSPACE_KEY, safe);
  } catch {
    // Ignore quota errors
  }
  persistenceObserver?.onActiveWorkspaceChanged?.(safe);
  return safe;
}

export function workspaceStorageKey(workspaceId: string): string {
  return `${WORKSPACE_KEY_PREFIX}${sanitizeWorkspaceId(workspaceId)}`;
}

function isValidPersistedItem(raw: unknown): raw is PersistedWorkspaceItem {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Partial<PersistedWorkspaceItem>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    typeof item.type === 'string' &&
    Boolean(ITEM_CATALOG[item.type]) &&
    typeof item.x === 'number' &&
    Number.isFinite(item.x) &&
    typeof item.z === 'number' &&
    Number.isFinite(item.z) &&
    typeof item.rotation === 'number' &&
    Number.isFinite(item.rotation)
  );
}

export function parseWorkspaceRecord(raw: string | null): PersistedWorkspaceRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceRecord>;
    if (
      !parsed ||
      typeof parsed.workspaceId !== 'string' ||
      !parsed.initialization ||
      parsed.initialization.initialized !== true ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }

    const seenIds = new Set<string>();
    const validItems: PersistedWorkspaceItem[] = [];
    for (const entry of parsed.items) {
      if (!isValidPersistedItem(entry) || seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      validItems.push({
        id: entry.id,
        type: entry.type,
        x: entry.x,
        z: entry.z,
        rotation: entry.rotation,
        dy: typeof entry.dy === 'number' && Number.isFinite(entry.dy) ? entry.dy : 0,
        ws: Boolean(entry.ws),
        role: typeof entry.role === 'string' ? entry.role : undefined,
        status: entry.status,
        config: entry.config ? { ...entry.config } : undefined,
      });
    }

    return {
      workspaceId: sanitizeWorkspaceId(parsed.workspaceId),
      preset: parsed.preset ?? 'default',
      initialization: {
        initialized: true,
        starterPresetId: String(parsed.initialization.starterPresetId || STARTER_PRESET_ID),
        starterPresetVersion: String(parsed.initialization.starterPresetVersion || STARTER_PRESET_VERSION),
        workspaceSchemaVersion: Number(parsed.initialization.workspaceSchemaVersion || WORKSPACE_SCHEMA_VERSION),
        initializedAt: String(parsed.initialization.initializedAt || new Date().toISOString()),
        updatedAt: String(parsed.initialization.updatedAt || new Date().toISOString()),
      },
      items: validItems,
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceRecordAtomic(
  record: PersistedWorkspaceRecord,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) return false;
  const key = workspaceStorageKey(record.workspaceId);
  const nextRecord: PersistedWorkspaceRecord = {
    ...record,
    workspaceId: sanitizeWorkspaceId(record.workspaceId),
    initialization: {
      ...record.initialization,
      initialized: true,
      updatedAt: new Date().toISOString(),
    },
  };
  try {
    const serialized = JSON.stringify(nextRecord);
    storage.setItem(key, serialized);
    const verified = parseWorkspaceRecord(storage.getItem(key));
    return verified !== null && verified.items.length === nextRecord.items.length;
  } catch {
    return false;
  }
}

export function createStarterWorkspaceRecord(workspaceId: string): PersistedWorkspaceRecord {
  const now = new Date().toISOString();
  return {
    workspaceId: sanitizeWorkspaceId(workspaceId),
    preset: 'default',
    initialization: {
      initialized: true,
      starterPresetId: STARTER_WORKSPACE_V1_MANIFEST.presetId,
      starterPresetVersion: STARTER_WORKSPACE_V1_MANIFEST.presetVersion,
      workspaceSchemaVersion: STARTER_WORKSPACE_V1_MANIFEST.workspaceSchemaVersion,
      initializedAt: now,
      updatedAt: now,
    },
    items: buildStarterWorkspaceItems(),
  };
}

/**
 * Idempotent workspace initializer:
 * - Genuinely fresh workspaces (no existing valid record or initialized !== true) receive
 *   Starter Workspace v1 atomically on first open.
 * - Existing initialized workspaces are NEVER overwritten automatically, even if a future
 *   starter preset version or schema version ships.
 */
export function loadOrInitializeWorkspace(
  workspaceId = resolveActiveWorkspaceId(),
  storage: StorageLike | null = getBrowserStorage(),
): { record: PersistedWorkspaceRecord; wasFreshlySeeded: boolean } {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const existing = storage ? parseWorkspaceRecord(storage.getItem(workspaceStorageKey(safeId))) : null;
  if (existing) {
    return { record: existing, wasFreshlySeeded: false };
  }

  const seeded = createStarterWorkspaceRecord(safeId);
  writeWorkspaceRecordAtomic(seeded, storage);
  return { record: seeded, wasFreshlySeeded: true };
}

export function saveWorkspaceItems(
  workspaceId: string,
  preset: LayoutPreset,
  items: PersistedWorkspaceItem[],
  storage: StorageLike | null = getBrowserStorage(),
): PersistedWorkspaceRecord {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const existing = storage ? parseWorkspaceRecord(storage.getItem(workspaceStorageKey(safeId))) : null;
  const now = new Date().toISOString();
  const deduped: PersistedWorkspaceItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item?.id || seen.has(item.id) || !ITEM_CATALOG[item.type]) continue;
    seen.add(item.id);
    deduped.push({
      id: item.id,
      type: item.type,
      x: item.x,
      z: item.z,
      rotation: item.rotation,
      dy: item.dy,
      ws: item.ws,
      role: item.role,
      status: item.status,
      config: item.config ? { ...item.config } : undefined,
    });
  }

  const record: PersistedWorkspaceRecord = {
    workspaceId: safeId,
    preset,
    initialization: existing?.initialization ?? {
      initialized: true,
      starterPresetId: STARTER_PRESET_ID,
      starterPresetVersion: STARTER_PRESET_VERSION,
      workspaceSchemaVersion: WORKSPACE_SCHEMA_VERSION,
      initializedAt: now,
      updatedAt: now,
    },
    items: deduped,
  };
  writeWorkspaceRecordAtomic(record, storage);
  persistenceObserver?.onWorkspaceSaved?.(record);
  return record;
}

export function listPersistedWorkspaceIds(
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  if (!storage) return [];
  const ids: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(WORKSPACE_KEY_PREFIX)) {
      ids.push(key.slice(WORKSPACE_KEY_PREFIX.length));
    }
  }
  return ids.sort();
}

export function resetPersistedWorkspaceToStarter(
  workspaceId: string,
  preset: LayoutPreset = 'default',
  items?: PersistedWorkspaceItem[],
  storage: StorageLike | null = getBrowserStorage(),
): PersistedWorkspaceRecord {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const base = createStarterWorkspaceRecord(safeId);
  const record: PersistedWorkspaceRecord = {
    ...base,
    preset,
    items: items ?? base.items,
  };
  writeWorkspaceRecordAtomic(record, storage);
  persistenceObserver?.onWorkspaceReset?.(record);
  return record;
}
