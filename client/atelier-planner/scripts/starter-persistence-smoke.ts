import assert from 'node:assert/strict';
import type { StorageLike } from '../src/data/starter-workspace/workspacePersistence';

const { validateStarterWorkspaceManifest } = await import('../src/data/starter-workspace/assetManifest');
const { STARTER_WORKSPACE_V1_MANIFEST, computeStarterCatalogTotals } = await import(
  '../src/data/starter-workspace/starterWorkspaceV1'
);
const {
  loadOrInitializeWorkspace,
  parseWorkspaceRecord,
  resetPersistedWorkspaceToStarter,
  saveWorkspaceItems,
  workspaceStorageKey,
} = await import('../src/data/starter-workspace/workspacePersistence');
const { getGatewayConfig, sanitizeGatewayUrl } = await import('../src/features/workspace/hooks/useGateway');
const {
  computeRecordChecksum,
  pickRecoveryBackupCandidate,
  validateWorkspaceSqlRow,
} = await import('../src/platform/desktopBridge');

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
}

const storage = new MemoryStorage();

// 1. Manifest integrity
const manifestCheck = validateStarterWorkspaceManifest(STARTER_WORKSPACE_V1_MANIFEST);
assert.equal(manifestCheck.valid, true, `Manifest check failed: ${manifestCheck.errors.join(', ')}`);
assert.equal(STARTER_WORKSPACE_V1_MANIFEST.authoritativeObjectCount, 291);
assert.equal(STARTER_WORKSPACE_V1_MANIFEST.computedCatalogTotals.totalObjects, 291);
const totals = computeStarterCatalogTotals();
assert.equal(totals.totalObjects, 291);
console.log('✓ Starter Workspace v1 manifest & catalog totals validated (291 objects)');

// 2. First-run initialization seeds Starter Workspace v1 idempotently
const firstBoot = loadOrInitializeWorkspace('default', storage);
assert.equal(firstBoot.wasFreshlySeeded, true);
assert.equal(firstBoot.record.items.length, 291);
assert.equal(firstBoot.record.initialization.initialized, true);
console.log('✓ First-run launch seeds 291 objects atomically');

// 3. Subsequent launches preserve user edits without re-seeding
const trimmed = firstBoot.record.items.slice(0, 200);
saveWorkspaceItems('default', 'default', trimmed, storage);
const secondBoot = loadOrInitializeWorkspace('default', storage);
assert.equal(secondBoot.wasFreshlySeeded, false);
assert.equal(secondBoot.record.items.length, 200);
console.log('✓ Restart preserves customized workspace items without overwriting');

// 4. Corrupt payload detection returns null and re-seeds cleanly when missing
assert.equal(parseWorkspaceRecord('{corrupt json'), null);
assert.equal(parseWorkspaceRecord(JSON.stringify({ workspaceId: 'default', items: [] })), null);
storage.setItem(workspaceStorageKey('corrupt_ws'), '{bad');
const recovered = loadOrInitializeWorkspace('corrupt_ws', storage);
assert.equal(recovered.wasFreshlySeeded, true);
assert.equal(recovered.record.items.length, 291);
console.log('✓ Corrupt storage records rejected and safely recovered');

// 5. Explicit reset restores 291 Starter Workspace v1 items
const resetRecord = resetPersistedWorkspaceToStarter('default', 'default', undefined, storage);
assert.equal(resetRecord.items.length, 291);
console.log('✓ Explicit reset restores official 291-object Starter Workspace v1');

// 6. Security helpers: gateway URL sanitization, opt-in default config & deterministic FNV-1a checksums
assert.equal(sanitizeGatewayUrl('ws://127.0.0.1:8000/ws/cognitive'), 'ws://127.0.0.1:8000/ws/cognitive');
assert.equal(sanitizeGatewayUrl('wss://gateway.atelieros.local/ws'), 'wss://gateway.atelieros.local/ws');
assert.equal(sanitizeGatewayUrl('ws://untrusted.example.com/ws'), null);
assert.equal(sanitizeGatewayUrl('javascript:alert(1)'), null);

const prevWin = (globalThis as Record<string, unknown>).window;
try {
  const mockStorage = new MemoryStorage();
  (globalThis as Record<string, unknown>).window = {
    localStorage: mockStorage,
    location: { search: '' },
  };
  assert.equal(getGatewayConfig().enabled, false);

  mockStorage.setItem('atelier.gatewayEnabled.v1', 'true');
  assert.equal(getGatewayConfig().enabled, true);

  (globalThis as Record<string, unknown>).window = {
    localStorage: mockStorage,
    location: { search: '?gateway=off' },
  };
  assert.equal(getGatewayConfig().enabled, false);

  mockStorage.setItem('atelier.gatewayEnabled.v1', 'false');
  (globalThis as Record<string, unknown>).window = {
    localStorage: mockStorage,
    location: { search: '?gateway=ws://127.0.0.1:8000/ws/cognitive' },
  };
  assert.equal(getGatewayConfig().enabled, true);
} finally {
  if (prevWin === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    (globalThis as Record<string, unknown>).window = prevWin;
  }
}

assert.equal(computeRecordChecksum('atelier-test'), computeRecordChecksum('atelier-test'));
assert.notEqual(computeRecordChecksum('atelier-test'), computeRecordChecksum('atelier-test-2'));

// 7. P1-01 SQLite row checksum, item count, and intentional empty custom workspace verification
const starter293 = {
  ...firstBoot.record,
  items: [
    ...firstBoot.record.items,
    { ...firstBoot.record.items[0], id: 'extra_item_292' },
    { ...firstBoot.record.items[0], id: 'extra_item_293' },
  ],
};
const payload293 = JSON.stringify(starter293);
const validStarterCheck = validateWorkspaceSqlRow({
  workspace_id: 'default',
  payload_json: payload293,
  item_count: 293,
  checksum: computeRecordChecksum(payload293),
  updated_at: '2026-12-13T00:00:00Z',
});
assert.equal(validStarterCheck.ok, true);
if (validStarterCheck.ok) {
  assert.equal(validStarterCheck.record.items.length, 293);
}

// Intentionally empty custom workspace must NOT be treated as corrupt when checksum + item_count match
const emptyCustom = {
  workspaceId: 'custom_blank',
  preset: 'default' as const,
  initialization: {
    initialized: true,
    starterPresetId: 'custom-blank',
    starterPresetVersion: '1',
    workspaceSchemaVersion: 1,
    initializedAt: '2026-12-13T00:00:00Z',
    updatedAt: '2026-12-13T00:00:00Z',
  },
  items: [],
};
const emptyCustomJson = JSON.stringify(emptyCustom);
const emptyCustomCheck = validateWorkspaceSqlRow({
  workspace_id: 'custom_blank',
  payload_json: emptyCustomJson,
  item_count: 0,
  checksum: computeRecordChecksum(emptyCustomJson),
  updated_at: '2026-12-13T00:00:00Z',
});
assert.equal(emptyCustomCheck.ok, true);

// Corrupted checksum or truncated item_count triggers detection
const badChecksum = validateWorkspaceSqlRow({
  workspace_id: 'default',
  payload_json: payload293,
  item_count: 293,
  checksum: 'deadbeef',
  updated_at: '2026-12-13T00:00:00Z',
});
assert.deepEqual(badChecksum, { ok: false, reason: 'checksum_mismatch' });

const truncatedCount = validateWorkspaceSqlRow({
  workspace_id: 'default',
  payload_json: emptyCustomJson,
  item_count: 293,
  checksum: computeRecordChecksum(emptyCustomJson),
  updated_at: '2026-12-13T00:00:00Z',
});
assert.deepEqual(truncatedCount, { ok: false, reason: 'item_count_mismatch' });

const missingChecksum = validateWorkspaceSqlRow({
  workspace_id: 'default',
  payload_json: payload293,
  item_count: 293,
  checksum: '',
  updated_at: '2026-12-13T00:00:00Z',
});
assert.deepEqual(missingChecksum, { ok: false, reason: 'missing_checksum' });

// Backup candidate selection skips corrupted JSON and prefers populated default backup over empty default
const picked = pickRecoveryBackupCandidate('default', [
  { id: 3, payload_json: '{bad', created_at: '2026-12-13T03:00:00Z' },
  { id: 2, payload_json: JSON.stringify({ ...emptyCustom, workspaceId: 'default' }), created_at: '2026-12-13T02:00:00Z' },
  { id: 1, payload_json: payload293, created_at: '2026-12-13T01:00:00Z' },
]);
assert.ok(picked);
assert.equal(picked.record.items.length, 293);
console.log('✓ Gateway URL validation, offline default config & P1-01 SQLite integrity checks verified');
