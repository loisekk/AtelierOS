export interface FrameClockHooks {
  scheduleRaf: (cb: () => void) => number;
  cancelRaf: (id: number) => void;
  scheduleTimeout: (cb: () => void, ms: number) => number;
  cancelTimeout: (id: number) => void;
}

export interface TickScheduleResult {
  continueLoop: boolean;
  delayMs?: number;
}

const defaultClockHooks: FrameClockHooks = {
  scheduleRaf: (cb) => requestAnimationFrame(cb),
  cancelRaf: (id) => cancelAnimationFrame(id),
  scheduleTimeout: (cb, ms) => window.setTimeout(cb, ms),
  cancelTimeout: (id) => window.clearTimeout(id),
};

/**
 * Single-handle animation frame scheduler.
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
  private readonly clock: FrameClockHooks;
  private readonly onTick: () => TickScheduleResult | void;

  constructor(onTick: () => TickScheduleResult | void, clock: FrameClockHooks = defaultClockHooks) {
    this.onTick = onTick;
    this.clock = clock;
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
    }
  };
}
