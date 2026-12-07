import assert from 'node:assert/strict';
import {
  checkForDesktopUpdate,
  classifyUpdaterError,
  compareSemver,
  createProgressTracker,
  downloadDesktopUpdate,
  formatLastCheckedLabel,
  formatUpdaterBytesMb,
  getDismissedUpdateVersion,
  getLastUpdateCheckAt,
  installDownloadedUpdate,
  isStoreManagedChannel,
  releaseUpdateHandle,
  setDismissedUpdateVersion,
  setLastUpdateCheckAt,
  type UpdaterStatus,
} from '../src/platform/updaterService';
import {
  AdaptiveQualityController,
  hasSavedQualityTier,
  loadSavedQualityTier,
  normalizeQualityTier,
  QUALITY_TIER_CONFIGS,
  QUALITY_TIER_LIST,
} from '../src/features/simulation/qualitySettings';
import {
  classifyHardwareCapabilitiesFromSignals,
} from '../src/features/canvas/engine/softwareRenderer';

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
assert.deepEqual(QUALITY_TIER_LIST.map((q) => q.id), ['eco', 'balanced', 'high', 'ultra']);
assert.equal(normalizeQualityTier('high'), 'high');
assert.equal(normalizeQualityTier('medium'), 'balanced');
assert.equal(normalizeQualityTier('low'), 'eco');
assert.equal(normalizeQualityTier('unknown'), 'balanced');

// One-time migration from v1.0.0 untouched default 'high' -> recommended default
window.localStorage.setItem('atelier.qualityTier.v1', 'high');
assert.equal(hasSavedQualityTier(), false);
assert.equal(loadSavedQualityTier('balanced'), 'balanced');
assert.equal(hasSavedQualityTier(), true);
// Explicit selection after migration persists across Eco/Balanced/High/Ultra
window.localStorage.setItem('atelier.qualityTier.v1', 'high');
assert.equal(loadSavedQualityTier('eco'), 'high');
window.localStorage.setItem('atelier.qualityTier.v1', 'ultra');
assert.equal(loadSavedQualityTier('balanced'), 'ultra');

const ecoCfg = QUALITY_TIER_CONFIGS.eco;
const balCfg = QUALITY_TIER_CONFIGS.balanced;
const highCfg = QUALITY_TIER_CONFIGS.high;
const ultraCfg = QUALITY_TIER_CONFIGS.ultra;
assert.equal(ecoCfg.bloomEnabled, false);
assert.equal(ecoCfg.shadowsEnabled, false);
assert.equal(ecoCfg.fastPBR, true);
assert.equal(balCfg.bloomEnabled, true);
assert.equal(balCfg.shadowsEnabled, true);
assert.equal(highCfg.bloomEnabled, true);
assert.equal(ultraCfg.physicalGlass, true);
assert.ok(
  ultraCfg.maxPixelRatio >= highCfg.maxPixelRatio &&
  highCfg.maxPixelRatio >= balCfg.maxPixelRatio &&
  balCfg.maxPixelRatio >= ecoCfg.maxPixelRatio,
);
assert.ok(
  ultraCfg.shadowMapSize >= highCfg.shadowMapSize &&
  highCfg.shadowMapSize >= balCfg.shadowMapSize &&
  balCfg.shadowMapSize >= ecoCfg.shadowMapSize,
);

// 6. Hardware GPU class profiler (discrete vs iGPU vs software vs masked fallback)
const rtxProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU Direct3D11 vs_5_0 ps_5_0)',
  vendor: 'Google Inc. (NVIDIA)',
  isWebGL2: true,
  maxTextureSize: 16384,
  maxRenderbufferSize: 16384,
  maxVertexTextureUnits: 32,
  maxSamples: 8,
  hardwareConcurrency: 12,
  deviceMemoryGb: 16,
});
assert.equal(rtxProfile.gpuClass, 'discrete');
assert.equal(rtxProfile.preferAntialias, true);
assert.equal(rtxProfile.recommendedTier, 'high');

const uhdProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0)',
  vendor: 'Google Inc. (Intel)',
  isWebGL2: true,
  maxTextureSize: 16384,
  maxRenderbufferSize: 16384,
  maxVertexTextureUnits: 16,
  maxSamples: 8,
  hardwareConcurrency: 12,
  deviceMemoryGb: 16,
});
assert.equal(uhdProfile.gpuClass, 'integrated');
assert.equal(uhdProfile.preferAntialias, false);
assert.equal(uhdProfile.recommendedTier, 'eco');

const irisXeProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0)',
  vendor: 'Google Inc. (Intel)',
  isWebGL2: true,
  maxTextureSize: 16384,
  maxRenderbufferSize: 16384,
  maxVertexTextureUnits: 16,
  maxSamples: 8,
  hardwareConcurrency: 12,
  deviceMemoryGb: 16,
});
assert.equal(irisXeProfile.gpuClass, 'integrated');
assert.equal(irisXeProfile.preferAntialias, false);
assert.equal(irisXeProfile.recommendedTier, 'balanced');

const amdApuProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'ANGLE (AMD, AMD Radeon 780M Graphics Direct3D11 vs_5_0 ps_5_0)',
  vendor: 'Google Inc. (AMD)',
  isWebGL2: true,
  maxTextureSize: 16384,
  maxRenderbufferSize: 16384,
  maxVertexTextureUnits: 16,
  maxSamples: 8,
  hardwareConcurrency: 16,
  deviceMemoryGb: 16,
});
assert.equal(amdApuProfile.gpuClass, 'integrated');
assert.equal(amdApuProfile.preferAntialias, false);
assert.equal(amdApuProfile.recommendedTier, 'balanced');

const swProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)))',
  vendor: 'Google Inc. (Google)',
  isWebGL2: true,
  maxTextureSize: 8192,
  maxRenderbufferSize: 8192,
  maxVertexTextureUnits: 16,
  maxSamples: 4,
  hardwareConcurrency: 8,
  deviceMemoryGb: 8,
});
assert.equal(swProfile.gpuClass, 'software');
assert.equal(swProfile.isSoftwareRenderer, true);
assert.equal(swProfile.recommendedTier, 'eco');

const lowCapsProfile = classifyHardwareCapabilitiesFromSignals({
  renderer: 'WebKit WebGL',
  vendor: 'WebKit',
  isWebGL2: false,
  maxTextureSize: 4096,
  maxRenderbufferSize: 4096,
  maxVertexTextureUnits: 8,
  maxSamples: 0,
  hardwareConcurrency: 4,
  deviceMemoryGb: 4,
});
assert.equal(lowCapsProfile.gpuClass, 'software');
assert.equal(lowCapsProfile.isSoftwareRenderer, true);
assert.equal(lowCapsProfile.recommendedTier, 'eco');

const maskedWebgl2Unknown = classifyHardwareCapabilitiesFromSignals({
  renderer: '',
  vendor: '',
  isWebGL2: true,
  maxTextureSize: 8192,
  maxRenderbufferSize: 8192,
  maxVertexTextureUnits: 16,
  maxSamples: 4,
  hardwareConcurrency: 6,
  deviceMemoryGb: 8,
});
assert.equal(maskedWebgl2Unknown.gpuClass, 'unknown');
assert.equal(maskedWebgl2Unknown.preferAntialias, false);
assert.equal(maskedWebgl2Unknown.recommendedTier, 'balanced');

// 7. Adaptive hysteresis controller: ignores single transient spike, respects sustain window & cooldown
const adaptive = new AdaptiveQualityController();
adaptive.reset(1000);
assert.equal(adaptive.recordActiveSample(1100, 80, 'high', false), null);
assert.equal(adaptive.recordActiveSample(2000, 16, 'high', false), null); // recovery keeps EMA low
let t = 17000;
for (let i = 0; i < 6; i++) {
  adaptive.recordActiveSample(t + i * 100, 16, 'high', false);
}
t = 18000;
let stepDown = null;
for (let i = 0; i < 36 && !stepDown; i++) {
  t += 200;
  stepDown = adaptive.recordActiveSample(t, 48, 'high', false);
}
assert.equal(stepDown?.nextTier, 'balanced');
// Immediate slow frames during 15s cooldown cannot cascade directly to eco
assert.equal(adaptive.recordActiveSample(t + 500, 60, 'balanced', false), null);
assert.equal(adaptive.recordActiveSample(t + 5500, 60, 'balanced', false), null);
// At eco floor, never degrades further
assert.equal(adaptive.recordActiveSample(t + 30000, 95, 'eco', false), null);

// 8. Two-phase updater lifecycle, Minisign rejection gate, backup hook & handle cleanup
assert.equal(getLastUpdateCheckAt(), null);
assert.equal(formatLastCheckedLabel(null), 'Never checked');
const ts = setLastUpdateCheckAt('2026-12-06T10:15:00.000Z');
assert.equal(getLastUpdateCheckAt(), ts);
assert.ok(formatLastCheckedLabel(ts).startsWith('Last checked '));

assert.equal((await checkForDesktopUpdate()).kind, 'unavailable');

let closedCount = 0;
await releaseUpdateHandle({
  async close() {
    closedCount += 1;
  },
} as never);
await releaseUpdateHandle({
  async close() {
    throw new Error('already released');
  },
} as never);
assert.equal(closedCount, 1);

// Phase 1 happy path: download verifies signature and transitions to 'ready' without calling install()
const phase1Statuses: UpdaterStatus[] = [];
const phase1Logs: string[] = [];
let phase1ProgressPercent: number | null = 0;
let phase1BackupCalls = 0;
let installCalls = 0;

const mockValidUpdate = {
  version: '1.2.0',
  currentVersion: '1.1.0',
  date: '2026-12-10T00:00:00Z',
  body: 'Performance and desktop stability update',
  async download(onEvent?: (ev: { event: 'Started' | 'Progress' | 'Finished'; data?: unknown }) => void) {
    onEvent?.({ event: 'Started', data: { contentLength: 4096 } });
    onEvent?.({ event: 'Progress', data: { chunkLength: 2048 } });
    onEvent?.({ event: 'Progress', data: { chunkLength: 2048 } });
    onEvent?.({ event: 'Finished' });
  },
  async install() {
    installCalls += 1;
  },
  async downloadAndInstall() {
    throw new Error('two-phase updater must not auto-install inside download phase');
  },
  async close() { },
};

await downloadDesktopUpdate(mockValidUpdate as never, {
  onStatus: (s) => phase1Statuses.push(s),
  onProgress: (p) => { phase1ProgressPercent = p.percent; },
  onLog: (m) => phase1Logs.push(m),
  onBeforeInstall: async () => {
    phase1BackupCalls += 1;
    return 'backup/pre-update-v1.2.0.db';
  },
});

assert.deepEqual(phase1Statuses, ['downloading', 'ready']);
assert.equal(phase1ProgressPercent, 100);
assert.equal(phase1BackupCalls, 1);
assert.equal(installCalls, 0, 'download phase must stop at ready and wait for user Restart confirmation');
assert.ok(phase1Logs.some((m) => m.includes('verified with Minisign and ready to install')));

// Phase 1 security rejection: forged/invalid Minisign signature must fail before reaching 'ready'
const forgedStatuses: UpdaterStatus[] = [];
await assert.rejects(
  () =>
    downloadDesktopUpdate(
      {
        ...mockValidUpdate,
        async download() {
          throw new Error('invalid minisign signature for windows-x86_64 bundle');
        },
      } as never,
      {
        onStatus: (s) => forgedStatuses.push(s),
        onProgress: () => { },
        onLog: () => { },
      },
    ),
  (err) => classifyUpdaterError(err).code === 'signature',
);
assert.ok(!forgedStatuses.includes('ready'), 'forged signature must never transition to ready');
assert.equal(installCalls, 0);

// Phase 2 explicit restart: flushes SQLite again and invokes handle.install()
const phase2Statuses: UpdaterStatus[] = [];
let phase2BackupCalls = 0;
await installDownloadedUpdate(mockValidUpdate as never, {
  onStatus: (s) => phase2Statuses.push(s),
  onLog: () => { },
  onBeforeInstall: async () => {
    phase2BackupCalls += 1;
    return null;
  },
});
assert.deepEqual(phase2Statuses, ['installing', 'restarting']);
assert.equal(phase2BackupCalls, 1);
assert.equal(installCalls, 1);

// Distribution channel gating: Microsoft Store MSIX builds disable GitHub self-updater
assert.equal(isStoreManagedChannel(null), false);
assert.equal(isStoreManagedChannel({ distributionChannel: 'github' }), false);
assert.equal(isStoreManagedChannel({ distributionChannel: 'microsoft-store' }), true);

(globalThis as unknown as { window?: { __TAURI_INTERNALS__?: object } }).window = {
  ...(globalThis as unknown as { window?: object }).window,
  __TAURI_INTERNALS__: {},
};
assert.deepEqual(
  await checkForDesktopUpdate({ distributionChannel: 'microsoft-store' }),
  { kind: 'unavailable' },
);
delete (globalThis as unknown as { window?: { __TAURI_INTERNALS__?: object } }).window?.__TAURI_INTERNALS__;

console.log('✓ SemVer, two-phase updater lifecycle, Minisign gate, error classification & dismiss state verified');
console.log('✓ 4-tier Eco/Balanced/High/Ultra quality settings, GPU profiler & adaptive hysteresis verified');
