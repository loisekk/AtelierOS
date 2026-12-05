export const EVICT_2D_AFTER_MS = 30_000;

export interface EvictionClockHooks {
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
}

const defaultClock: EvictionClockHooks = {
  setTimeout: (cb, ms) => window.setTimeout(cb, ms),
  clearTimeout: (id) => window.clearTimeout(id),
};

/**
 * Schedules Phaser 2D teardown after `delayMs` continuous inactivity in 3D view
 * while keeping quick (<30s) 3D<->2D toggles instant and zero-rebuild.
 */
export class InactivityEvictionController {
  private timerId: number | null = null;
  private disposed = false;
  private readonly delayMs: number;
  private readonly onEvict: () => void;
  private readonly clock: EvictionClockHooks;

  constructor(
    onEvict: () => void,
    delayMs = EVICT_2D_AFTER_MS,
    clock: EvictionClockHooks = defaultClock,
  ) {
    this.onEvict = onEvict;
    this.delayMs = delayMs;
    this.clock = clock;
  }

  public isPending(): boolean {
    return this.timerId !== null;
  }

  public onViewChanged(is2DActive: boolean, isMounted: boolean): void {
    if (this.disposed) return;
    if (is2DActive || !isMounted) {
      this.cancel();
      return;
    }
    if (this.timerId !== null) return;
    this.timerId = this.clock.setTimeout(() => {
      this.timerId = null;
      if (!this.disposed) {
        this.onEvict();
      }
    }, this.delayMs);
  }

  public cancel(): void {
    if (this.timerId !== null) {
      this.clock.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cancel();
  }
}
