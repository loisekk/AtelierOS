import assert from 'node:assert/strict';
import { SingleFrameScheduler, type FrameClockHooks } from '../src/features/canvas/engine/SingleFrameScheduler';
import {
  AdaptiveQualityController,
  loadSavedQualityMode,
  loadSavedTargetFps,
  normalizeQualityMode,
  normalizeTargetFps,
  saveQualityMode,
  saveQualityTier,
  saveTargetFps,
} from '../src/features/simulation/qualitySettings';
import { classifyHardwareCapabilitiesFromSignals } from '../src/features/canvas/engine/softwareRenderer';
import {
  attachCanvasWheelListener,
  teardownPhaserGameSafely,
  type WheelTargetElement,
} from '../src/features/office2d/evictionController';
import {
  isEditableKeyboardTarget,
  ORTHO_ZOOM_LIMITS,
} from '../src/platform/keyboardUtils';

// Ensure browser localStorage shim for headless test run
const store = new Map<string, string>();
if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    },
    configurable: true,
  });
}

// 1. Frame scheduler 60 FPS cap on 144 Hz clock aligns cleanly (~60 ticks/sec, zero duplicate handles)
{
  let nowMs = 1000;
  let nextId = 1;
  const rafs = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const clock: FrameClockHooks = {
    scheduleRaf: (cb) => { const id = nextId++; rafs.set(id, cb); return id; },
    cancelRaf: (id) => { rafs.delete(id); },
    scheduleTimeout: (cb) => { const id = nextId++; timers.set(id, cb); return id; },
    cancelTimeout: (id) => { timers.delete(id); },
    now: () => nowMs,
  };

  let executed = 0;
  const sched = new SingleFrameScheduler(() => {
    executed++;
    return { continueLoop: true };
  }, clock, 60);

  sched.request(0);
  // Simulate 144 Hz vblanks for 1 second (144 * 6.944 ms)
  for (let i = 0; i < 144; i++) {
    const first = rafs.entries().next();
    assert.ok(!first.done, 'Expected scheduled rAF');
    assert.equal(rafs.size, 1, 'Strict single-rAF invariant');
    const [id, cb] = first.value;
    rafs.delete(id);
    cb();
    nowMs += 1000 / 144;
  }
  assert.ok(executed >= 55 && executed <= 65, `Expected ~60 executed frames under 144 Hz cap, got ${executed}`);
  sched.dispose();
  assert.equal(rafs.size, 0);
}

// 2. QualityMode + TargetFps defaults, normalization & persistence
store.clear();
assert.equal(loadSavedQualityMode(), 'auto');
assert.equal(loadSavedTargetFps(), 60);
assert.equal(normalizeQualityMode('manual'), 'manual');
assert.equal(normalizeQualityMode('garbage'), 'auto');
assert.equal(normalizeTargetFps(30), 30);
assert.equal(normalizeTargetFps(0), 0);
assert.equal(normalizeTargetFps(999), 60);

saveQualityTier('ultra');
saveQualityMode('manual');
saveTargetFps(30);
assert.equal(loadSavedQualityMode(), 'manual');
assert.equal(loadSavedTargetFps(), 30);

// 3. AdaptiveQualityController step-down + step-up vs Manual non-downgrade advisory
{
  const ctrl = new AdaptiveQualityController();
  ctrl.reset(0);
  let t = 16000;
  let down = null;
  for (let i = 0; i < 40 && !down; i++) {
    t += 200;
    down = ctrl.recordActiveSample(t, 45, 'high', false, 'high');
  }
  assert.equal(down?.nextTier, 'balanced');
  assert.equal(down?.direction, 'down');

  // Recover smoothly back to 'high' once headroom returns
  t += 19000;
  let up = null;
  for (let i = 0; i < 80 && !up; i++) {
    t += 220;
    up = ctrl.recordActiveSample(t, 8, 'balanced', false, 'high');
  }
  assert.equal(up?.nextTier, 'high');
  assert.equal(up?.direction, 'up');

  // Manual mode lag advisory fires at most once and never mutates tier
  const man = new AdaptiveQualityController();
  man.reset(0);
  let advCount = 0;
  for (let i = 0; i < 60; i++) {
    if (man.checkManualLagAdvisory(1000 + i * 250, 50, 'ultra', true)) {
      advCount++;
    }
  }
  assert.equal(advCount, 1);
}

// 4. RTX 3050 (even with lower MSAA maxSamples) always classifies discrete -> 'high', never Eco/Balanced
{
  const rtx = classifyHardwareCapabilitiesFromSignals({
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU Direct3D11 vs_5_0 ps_5_0)',
    vendor: 'Google Inc. (NVIDIA)',
    isWebGL2: true,
    maxTextureSize: 16384,
    maxRenderbufferSize: 16384,
    maxVertexTextureUnits: 32,
    maxSamples: 0,
    hardwareConcurrency: 12,
    deviceMemoryGb: 16,
  });
  assert.equal(rtx.gpuClass, 'discrete');
  assert.equal(rtx.recommendedTier, 'high');
}

// 5. Passive-wheel safety: non-passive canvas wheel listener, clean removal & zero preventDefault on UI overlays
{
  const listeners = new Map<(ev: WheelEvent) => void, AddEventListenerOptions>();
  const canvasMock: WheelTargetElement = {
    addEventListener(_type, fn, options) {
      listeners.set(fn, options ?? { passive: true });
    },
    removeEventListener(_type, fn, options) {
      const reg = listeners.get(fn);
      assert.ok(reg, 'Expected listener to be registered before removal');
      assert.equal(Boolean(reg.capture), Boolean(options?.capture), 'Cleanup capture option must match registration');
      listeners.delete(fn);
    },
  };

  let handled = 0;
  let active2D = true;
  const detach = attachCanvasWheelListener(canvasMock, () => active2D, () => { handled++; });
  assert.equal(listeners.size, 1, 'Expected single canvas wheel listener');
  const [[fn, opts]] = Array.from(listeners.entries());
  assert.equal(opts.passive, false, 'Canvas wheel listener must explicitly register { passive: false }');

  // Calling over an HTML modal/panel target must NOT call preventDefault() or zoom
  let modalPrevented = 0;
  fn({
    target: { id: 'settings-sheet' } as unknown as EventTarget,
    cancelable: true,
    preventDefault: () => { modalPrevented++; },
  } as unknown as WheelEvent);
  assert.equal(modalPrevented, 0);
  assert.equal(handled, 0);

  // Calling on the canvas target calls preventDefault safely only when registered { passive: false }
  let canvasPrevented = 0;
  fn({
    target: canvasMock as unknown as EventTarget,
    cancelable: true,
    preventDefault: () => {
      assert.equal(opts.passive, false, 'Unable to preventDefault inside passive event listener!');
      canvasPrevented++;
    },
  } as unknown as WheelEvent);
  assert.equal(canvasPrevented, 1);
  assert.equal(handled, 1);

  active2D = false;
  fn({
    target: canvasMock as unknown as EventTarget,
    cancelable: true,
    preventDefault: () => { canvasPrevented++; },
  } as unknown as WheelEvent);
  assert.equal(handled, 1, 'Inactive 2D canvas must not consume wheel events');

  detach();
  assert.equal(listeners.size, 0, 'Detach must remove the wheel listener cleanly');
}

// 6. Synchronous Phaser teardown ordering before WEBGL_lose_context prevents "Renderer disabled" warning
{
  const order: string[] = [];
  const fakeCanvas = {
    width: 1280,
    height: 720,
    getContext: () => ({
      getExtension: (name: string) => (name === 'WEBGL_lose_context' ? {
        loseContext: () => { order.push('loseContext'); },
      } : null),
    }),
  } as unknown as HTMLCanvasElement;
  const intentional = new WeakSet<HTMLCanvasElement>();
  const fakeGame = {
    canvas: fakeCanvas,
    pendingDestroy: false,
    destroy() {
      order.push('game.destroy');
      this.pendingDestroy = true;
    },
    runDestroy() {
      order.push('game.runDestroy(renderer.destroy)');
      this.pendingDestroy = false;
    },
  };
  const fakeScene = {
    cleanupLifecycle() {
      order.push('scene.cleanupLifecycle');
    },
  };
  const released = teardownPhaserGameSafely(fakeGame, fakeScene, intentional, true);
  assert.equal(released, true);
  assert.equal(intentional.has(fakeCanvas), true);
  assert.deepEqual(order, [
    'scene.cleanupLifecycle',
    'game.destroy',
    'game.runDestroy(renderer.destroy)',
    'loseContext',
  ]);
  assert.equal(fakeCanvas.width, 0);
  assert.equal(fakeCanvas.height, 0);
}

// 7. Keyboard target protection avoids hijacking text/select/contentEditable fields & sets ortho zoom bounds
{
  assert.equal(ORTHO_ZOOM_LIMITS.min, 0.28);
  assert.equal(ORTHO_ZOOM_LIMITS.max, 4.0);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'INPUT' } as unknown as EventTarget }), true);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'textarea' } as unknown as EventTarget }), true);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'SELECT' } as unknown as EventTarget }), true);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget }), true);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'DIV', contentEditable: 'true' } as unknown as EventTarget }), true);
  assert.equal(isEditableKeyboardTarget({ target: { tagName: 'CANVAS' } as unknown as EventTarget }), false);
}

console.log('✓ v1.2 stabilization regression checks passed (7/7 suites)');
