export interface FrameClockHooks {
  scheduleRaf: (cb: () => void) => number;
  cancelRaf: (id: number) => void;
  scheduleTimeout: (cb: () => void, ms: number) => number;
  cancelTimeout: (id: number) => void;
  now?: () => number;
}

export interface TickScheduleResult {
  continueLoop: boolean;
  delayMs?: number;
}

const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const defaultClockHooks: FrameClockHooks = {
  scheduleRaf: (cb) => requestAnimationFrame(cb),
  cancelRaf: (id) => cancelAnimationFrame(id),
  scheduleTimeout: (cb, ms) => window.setTimeout(cb, ms),
  cancelTimeout: (id) => window.clearTimeout(id),
  now: defaultNow,
};

/**
 * Single-handle animation frame scheduler with optional VSync-aligned frame-rate cap.
 * Guarantees at most one pending requestAnimationFrame or yield timer exists at any moment,
 * preventing re-entrant callbacks (e.g., OrbitControls 'change' inside animate) from spawning duplicate rAF chains.
 */
export class SingleFrameScheduler {
  private rafId = 0;
  private timerId: number | null = null;
  private inTick = false;
  private rescheduleRequested = false;
  private blocked = false;
  private disposed = false;
  private targetFps = 0;
  private minIntervalMs = 0;
  private nextAllowedAt = 0;
  private readonly clock: FrameClockHooks;
  private readonly getNow: () => number;
  private readonly onTick: () => TickScheduleResult | void;

  constructor(
    onTick: () => TickScheduleResult | void,
    clock: FrameClockHooks = defaultClockHooks,
    targetFps = 0,
  ) {
    this.onTick = onTick;
    this.clock = clock;
    this.getNow = clock.now ?? defaultNow;
    this.setTargetFps(targetFps);
  }

  public setTargetFps(fps: number): void {
    const normalized = Number.isFinite(fps) && fps > 0 ? Math.max(10, Math.min(240, Math.round(fps))) : 0;
    this.targetFps = normalized;
    this.minIntervalMs = normalized > 0 ? 1000 / normalized : 0;
    if (normalized === 0) {
      this.nextAllowedAt = 0;
    }
  }

  public getTargetFps(): number {
    return this.targetFps;
  }

  public isScheduled(): boolean {
    return this.rafId !== 0 || this.timerId !== null;
  }

  public isRunningTick(): boolean {
    return this.inTick;
  }

  public isBlocked(): boolean {
    return this.blocked;
  }

  public activeHandleCount(): number {
    return (this.rafId !== 0 ? 1 : 0) + (this.timerId !== null ? 1 : 0);
  }

  public hasRescheduleRequest(): boolean {
    return this.rescheduleRequested;
  }

  public setBlocked(blocked: boolean): void {
    this.blocked = blocked;
    if (blocked) {
      this.nextAllowedAt = 0;
      this.cancel();
    }
  }

  public cancel(): void {
    this.rescheduleRequested = false;
    if (this.rafId !== 0) {
      this.clock.cancelRaf(this.rafId);
      this.rafId = 0;
    }
    if (this.timerId !== null) {
      this.clock.cancelTimeout(this.timerId);
      this.timerId = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  public request(delayMs = 0): boolean {
    if (this.disposed || this.blocked) return false;
    if (this.inTick) {
      this.rescheduleRequested = true;
      return false;
    }
    if (this.rafId !== 0 || this.timerId !== null) return false;
    if (delayMs > 0) {
      this.timerId = this.clock.scheduleTimeout(() => {
        this.timerId = null;
        if (this.disposed || this.blocked || this.inTick || this.rafId !== 0) return;
        this.rafId = this.clock.scheduleRaf(this.runFrame);
      }, delayMs);
      return true;
    }
    this.rafId = this.clock.scheduleRaf(this.runFrame);
    return true;
  }

  public readonly runFrame = (): void => {
    this.rafId = 0;
    if (this.disposed || this.blocked || this.inTick) return;

    if (this.minIntervalMs > 0) {
      const now = this.getNow();
      // Align cleanly to compositor VSync while allowing instant wake after idle sleep
      if (this.nextAllowedAt > 0 && now + 1.5 < this.nextAllowedAt) {
        this.request(0);
        return;
      }
      const nextBase = this.nextAllowedAt > 0 && now - this.nextAllowedAt < this.minIntervalMs
        ? this.nextAllowedAt
        : now;
      this.nextAllowedAt = nextBase + this.minIntervalMs;
    }

    this.inTick = true;
    this.rescheduleRequested = false;
    let result: TickScheduleResult | void;
    try {
      result = this.onTick();
    } finally {
      this.inTick = false;
    }
    const shouldContinue = Boolean(result ? result.continueLoop : this.rescheduleRequested);
    const delayMs = result?.delayMs ?? 0;
    this.rescheduleRequested = false;
    if (shouldContinue && !this.disposed && !this.blocked) {
      this.request(delayMs);
    } else {
      this.nextAllowedAt = 0;
    }
  };
}
