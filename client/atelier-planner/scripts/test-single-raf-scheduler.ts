import assert from 'node:assert/strict';
import {
  SingleFrameScheduler,
  type FrameClockHooks,
  type TickScheduleResult,
} from '../src/features/canvas/engine/SingleFrameScheduler';

interface Harness {
  clock: FrameClockHooks;
  flushNextRaf: () => boolean;
  flushNextTimer: () => boolean;
  pendingRafCount: () => number;
  pendingTimerCount: () => number;
  totalRafScheduled: number;
  totalTimersScheduled: number;
}

function createHarness(): Harness {
  let nextId = 1;
  const rafs = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const harness: Harness = {
    totalRafScheduled: 0,
    totalTimersScheduled: 0,
    pendingRafCount: () => rafs.size,
    pendingTimerCount: () => timers.size,
    clock: {
      scheduleRaf(cb) {
        const id = nextId++;
        rafs.set(id, cb);
        harness.totalRafScheduled++;
        return id;
      },
      cancelRaf(id) {
        rafs.delete(id);
      },
      scheduleTimeout(cb) {
        const id = nextId++;
        timers.set(id, cb);
        harness.totalTimersScheduled++;
        return id;
      },
      cancelTimeout(id) {
        timers.delete(id);
      },
    },
    flushNextRaf() {
      const first = rafs.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      rafs.delete(id);
      cb();
      return true;
    },
    flushNextTimer() {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      timers.delete(id);
      cb();
      return true;
    },
  };
  return harness;
}

function createCheckedScheduler(
  fn: (self: SingleFrameScheduler) => TickScheduleResult | void,
  clock: FrameClockHooks,
): SingleFrameScheduler {
  const ref: { current?: SingleFrameScheduler } = {};
  const scheduler = new SingleFrameScheduler(() => fn(ref.current!), clock);
  ref.current = scheduler;
  return scheduler;
}

function assertSingleHandleInvariant(scheduler: SingleFrameScheduler, harness: Harness, phase: string): void {
  const totalHandles = harness.pendingRafCount() + harness.pendingTimerCount();
  assert.ok(totalHandles <= 1, `${phase}: expected <= 1 pending handle, got ${totalHandles}`);
  assert.equal(scheduler.activeHandleCount(), totalHandles, `${phase}: scheduler handle count mismatch`);
}

// 1. Re-entrant OrbitControls 'change' + zoom burst inside animate() must NEVER spawn >1 rAF
{
  const h = createHarness();
  let ticks = 0;
  let orbitDampingFrames = 120;
  const scheduler = createCheckedScheduler((self) => {
    ticks++;
    assertSingleHandleInvariant(self, h, `reentrant tick ${ticks}`);
    if (orbitDampingFrames > 0) {
      orbitDampingFrames--;
      // Simulate OrbitControls 'change' calling invalidateRender() multiple times inside animate()
      self.request(0);
      self.request(0);
      assert.equal(h.pendingRafCount(), 0, 'Must never enqueue a raw rAF inside active tick');
    }
    return { continueLoop: self.hasRescheduleRequest() };
  }, h.clock);

  // External interaction + redundant burst
  assert.equal(scheduler.request(0), true);
  assert.equal(scheduler.request(0), false);
  assert.equal(scheduler.request(0), false);
  assertSingleHandleInvariant(scheduler, h, 'initial request burst');

  while (h.flushNextRaf()) {
    assertSingleHandleInvariant(scheduler, h, `after flush tick ${ticks}`);
  }

  assert.equal(ticks, 121, '120 damping frames + 1 final settling frame');
  assert.equal(h.totalRafScheduled, 121, 'Exactly one rAF scheduled per frame (no multiplier explosion)');
  assert.equal(scheduler.isScheduled(), false, 'Should go completely idle once settled');
}

// 2. Active agents + yield timer + GPU backpressure never overlap timer and rAF
{
  const h = createHarness();
  let phase = 0;
  const scheduler = createCheckedScheduler((self) => {
    phase++;
    self.request(0);
    if (phase === 1) return { continueLoop: true, delayMs: 60 }; // heavy frame -> yield timer
    if (phase === 2) return { continueLoop: true, delayMs: 0 };  // backpressure wait -> next vsync
    return { continueLoop: false };
  }, h.clock);

  scheduler.request(0);
  assertSingleHandleInvariant(scheduler, h, 'yield start');
  assert.equal(h.flushNextRaf(), true);
  assert.equal(h.pendingTimerCount(), 1);
  assert.equal(h.pendingRafCount(), 0);
  assertSingleHandleInvariant(scheduler, h, 'yield timer pending');

  // External invalidate while timer is waiting must NOT stack a parallel rAF
  assert.equal(scheduler.request(0), false);
  assertSingleHandleInvariant(scheduler, h, 'external invalidate during yield');

  assert.equal(h.flushNextTimer(), true);
  assert.equal(h.pendingTimerCount(), 0);
  assert.equal(h.pendingRafCount(), 1);
  assert.equal(h.flushNextRaf(), true);
  assert.equal(h.pendingRafCount(), 1);
  assert.equal(h.flushNextRaf(), true);
  assert.equal(h.pendingRafCount(), 0);
  assert.equal(h.pendingTimerCount(), 0);
}

// 3. visibilitychange / WebGL context lost cancels pending work and resumes cleanly
{
  const h = createHarness();
  let ranWhileBlocked = false;
  let blocked = false;
  const scheduler = createCheckedScheduler(() => {
    if (blocked) ranWhileBlocked = true;
    return { continueLoop: true, delayMs: 40 };
  }, h.clock);

  scheduler.request(0);
  h.flushNextRaf();
  assert.equal(h.pendingTimerCount(), 1);

  blocked = true;
  scheduler.setBlocked(true);
  assert.equal(h.pendingTimerCount(), 0);
  assert.equal(h.pendingRafCount(), 0);
  assert.equal(scheduler.request(0), false, 'Requests ignored while hidden / context lost');

  blocked = false;
  scheduler.setBlocked(false);
  assert.equal(scheduler.request(0), true);
  assert.equal(h.flushNextRaf(), true);
  assert.equal(ranWhileBlocked, false);
}

// 4. Explicit continueLoop: false (e.g. renderingPaused in 2D with idle agents) overrides re-entrant invalidate
{
  const h = createHarness();
  const scheduler = createCheckedScheduler((self) => {
    self.request(0);
    return { continueLoop: false };
  }, h.clock);

  scheduler.request(0);
  h.flushNextRaf();
  assert.equal(h.pendingRafCount(), 0);
  assert.equal(h.pendingTimerCount(), 0);
}

// 5. Dispose inside tick leaves zero leaked handles
{
  const h = createHarness();
  const scheduler = createCheckedScheduler((self) => {
    self.request(0);
    self.dispose();
    return { continueLoop: true };
  }, h.clock);

  scheduler.request(0);
  h.flushNextRaf();
  assertSingleHandleInvariant(scheduler, h, 'after dispose inside tick');
  assert.equal(scheduler.request(0), false);
}

console.log('✓ SingleFrameScheduler regression checks passed (5/5 scenarios)');
