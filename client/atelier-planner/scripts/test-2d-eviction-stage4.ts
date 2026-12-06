import assert from 'node:assert/strict';
import {
  EVICT_2D_AFTER_MS,
  InactivityEvictionController,
  type EvictionClockHooks,
} from '../src/features/office2d/evictionController';

function createClockHarness(): {
  clock: EvictionClockHooks;
  pendingCount: () => number;
  lastDelayMs: () => number | null;
  fireNext: () => boolean;
} {
  let nextId = 1;
  const timers = new Map<number, { cb: () => void; ms: number }>();
  return {
    pendingCount: () => timers.size,
    lastDelayMs: () => {
      const vals = Array.from(timers.values());
      return vals.length > 0 ? vals[vals.length - 1].ms : null;
    },
    fireNext: () => {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      timers.delete(id);
      entry.cb();
      return true;
    },
    clock: {
      setTimeout(cb, ms) {
        const id = nextId++;
        timers.set(id, { cb, ms });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
  };
}

assert.equal(EVICT_2D_AFTER_MS, 30_000, 'Default 2D eviction delay must be 30 seconds');

// 1. Rapid 3D<->2D switching cancels eviction timer without tearing down Phaser
{
  const h = createClockHarness();
  let evictCount = 0;
  const ctrl = new InactivityEvictionController(() => { evictCount++; }, EVICT_2D_AFTER_MS, h.clock);

  for (let i = 0; i < 100; i++) {
    ctrl.onViewChanged(false, true);
    assert.equal(h.pendingCount(), 1);
    assert.equal(h.lastDelayMs(), 30_000);
    ctrl.onViewChanged(true, true);
    assert.equal(h.pendingCount(), 0);
  }
  assert.equal(evictCount, 0, 'Rapid switches (<30s) must never trigger eviction');
}

// 2. Staying in 3D continuously for 30s triggers exactly one eviction
{
  const h = createClockHarness();
  let evictCount = 0;
  const ctrl = new InactivityEvictionController(() => { evictCount++; }, 30_000, h.clock);

  ctrl.onViewChanged(false, true);
  assert.equal(ctrl.isPending(), true);
  assert.equal(h.fireNext(), true);
  assert.equal(evictCount, 1);
  assert.equal(ctrl.isPending(), false);

  // When already unmounted, leaving 2D must not re-schedule
  ctrl.onViewChanged(false, false);
  assert.equal(h.pendingCount(), 0);
}

// 3. Dispose cancels pending timer cleanly
{
  const h = createClockHarness();
  let evictCount = 0;
  const ctrl = new InactivityEvictionController(() => { evictCount++; }, 30_000, h.clock);
  ctrl.onViewChanged(false, true);
  assert.equal(h.pendingCount(), 1);
  ctrl.dispose();
  assert.equal(h.pendingCount(), 0);
  assert.equal(h.fireNext(), false);
  assert.equal(evictCount, 0);
}

console.log('✓ Stage 4 2D inactivity eviction controller checks passed (3/3 scenarios)');
