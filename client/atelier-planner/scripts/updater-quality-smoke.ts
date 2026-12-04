import assert from 'node:assert/strict';
import {
  classifyUpdaterError,
  compareSemver,
  createProgressTracker,
  formatUpdaterBytesMb,
  getDismissedUpdateVersion,
  setDismissedUpdateVersion,
} from '../src/platform/updaterService';
import {
  loadSavedQualityTier,
  normalizeQualityTier,
  QUALITY_TIER_CONFIGS,
  QUALITY_TIER_LIST,
} from '../src/features/simulation/qualitySettings';

function installMemoryStorage(): void {
  const store = new Map<string, string>();
  const mockStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockStorage },
    configurable: true,
    writable: true,
  });
}

installMemoryStorage();

// 1. SemVer comparison including beta/prerelease ordering
assert.ok(compareSemver('1.0.0', '1.1.0-beta.1') < 0, '1.0.0 < 1.1.0-beta.1');
assert.ok(compareSemver('1.1.0-beta.1', '1.1.0-beta.2') < 0, 'beta.1 < beta.2');
assert.ok(compareSemver('1.1.0-beta.2', '1.1.0') < 0, 'beta.2 < stable 1.1.0');
assert.equal(compareSemver('v1.1.0-beta.1', '1.1.0-beta.1'), 0, 'leading v normalized');

// 2. Real updater progress tracker
const tracker = createProgressTracker();
const s = tracker.consume({ event: 'Started', data: { contentLength: 1000 } });
assert.equal(s.progress.percent, 0);
assert.ok(s.milestoneMessage?.includes('MB'));

const p1 = tracker.consume({ event: 'Progress', data: { chunkLength: 300 } });
assert.equal(p1.progress.downloadedBytes, 300);
assert.equal(p1.progress.percent, 30);
assert.ok(p1.milestoneMessage?.includes('30%'));

const p2 = tracker.consume({ event: 'Progress', data: { chunkLength: 100 } });
assert.equal(p2.progress.percent, 40);
assert.equal(p2.milestoneMessage, null, 'same 25% bucket does not spam activity log');

const fin = tracker.consume({ event: 'Finished' });
assert.equal(fin.progress.percent, 100);
assert.ok(fin.milestoneMessage?.includes('Signature verified'));
assert.equal(formatUpdaterBytesMb(1024 * 1024 * 25), '25.0 MB');

// 3. Error classification
assert.equal(classifyUpdaterError(new Error('invalid minisign signature')).code, 'signature');
assert.equal(classifyUpdaterError(new Error('dns timed out while trying to connect')).code, 'offline');
assert.equal(classifyUpdaterError(new Error('HTTP 404 loading release manifest')).code, 'http');

// 4. Remind-me-later persistence
assert.equal(getDismissedUpdateVersion(), null);
setDismissedUpdateVersion('1.1.0-beta.2');
assert.equal(getDismissedUpdateVersion(), '1.1.0-beta.2');
setDismissedUpdateVersion(null);
assert.equal(getDismissedUpdateVersion(), null);

// 5. Quality tier normalization, legacy migration & hardware capabilities
assert.deepEqual(QUALITY_TIER_LIST.map((q) => q.id), ['eco', 'balanced', 'ultra']);
assert.equal(normalizeQualityTier('high'), 'ultra');
assert.equal(normalizeQualityTier('medium'), 'balanced');
assert.equal(normalizeQualityTier('low'), 'balanced');
assert.equal(normalizeQualityTier('unknown'), 'balanced');

// One-time migration from v1.0.0 untouched default 'high' -> 'balanced'
window.localStorage.setItem('atelier.qualityTier.v1', 'high');
assert.equal(loadSavedQualityTier(), 'balanced');
// Explicit selection of 'ultra' after migration stays 'ultra'
window.localStorage.setItem('atelier.qualityTier.v1', 'ultra');
assert.equal(loadSavedQualityTier(), 'ultra');

const ecoCfg = QUALITY_TIER_CONFIGS.eco;
const balCfg = QUALITY_TIER_CONFIGS.balanced;
const ultraCfg = QUALITY_TIER_CONFIGS.ultra;
assert.equal(ecoCfg.bloomEnabled, false);
assert.equal(ecoCfg.shadowsEnabled, false);
assert.equal(balCfg.bloomEnabled, true);
assert.ok(ultraCfg.maxPixelRatio >= balCfg.maxPixelRatio && balCfg.maxPixelRatio >= ecoCfg.maxPixelRatio);
assert.ok(ultraCfg.shadowMapSize >= balCfg.shadowMapSize && balCfg.shadowMapSize >= ecoCfg.shadowMapSize);

console.log('✓ SemVer, real updater progress tracker, error classification & dismiss state verified');
console.log('✓ Eco / Balanced / Ultra quality normalization & rendering capabilities verified');
