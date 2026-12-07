export const EVICT_2D_AFTER_MS = 30_000;
export const CANVAS_WHEEL_LISTENER_OPTIONS: AddEventListenerOptions = { passive: false };

export interface WheelTargetElement {
  addEventListener: (
    type: 'wheel',
    listener: (ev: WheelEvent) => void,
    options?: AddEventListenerOptions,
  ) => void;
  removeEventListener: (
    type: 'wheel',
    listener: (ev: WheelEvent) => void,
    options?: EventListenerOptions,
  ) => void;
}

/**
 * Registers a single non-passive wheel listener directly on the target canvas so overlaid
 * DOM panels/modals scroll natively while canvas wheel zoom cancels default page gestures.
 */
export function attachCanvasWheelListener(
  canvas: WheelTargetElement,
  shouldHandle: (ev: WheelEvent) => boolean,
  onCanvasWheel: (ev: WheelEvent) => void,
): () => void {
  const listener = (ev: WheelEvent) => {
    if (ev.target !== (canvas as unknown as EventTarget) || !shouldHandle(ev)) return;
    if (ev.cancelable) ev.preventDefault();
    onCanvasWheel(ev);
  };
  canvas.addEventListener('wheel', listener, CANVAS_WHEEL_LISTENER_OPTIONS);
  return () => {
    canvas.removeEventListener('wheel', listener, CANVAS_WHEEL_LISTENER_OPTIONS);
  };
}

export interface PhaserDestroyableGame {
  canvas?: HTMLCanvasElement | null;
  pendingDestroy?: boolean;
  destroy: (removeCanvas: boolean, noReturn?: boolean) => void;
  runDestroy?: () => void;
}

export interface PhaserDestroyableScene {
  cleanupLifecycle: () => void;
}

/**
 * Completes Phaser scene + WebGLRenderer destruction synchronously before losing the GPU
 * context so dormant-2D eviction never invokes Phaser's lost-context warning while hidden.
 */
export function teardownPhaserGameSafely(
  game: PhaserDestroyableGame | null | undefined,
  scene: PhaserDestroyableScene | null | undefined,
  intentionalCanvases?: WeakSet<HTMLCanvasElement>,
  loseContextAfterDestroy = true,
): boolean {
  const canvas = game?.canvas ?? null;
  if (canvas && intentionalCanvases) {
    intentionalCanvases.add(canvas);
  }
  scene?.cleanupLifecycle();
  if (game) {
    game.destroy(true, false);
    if (game.pendingDestroy && typeof game.runDestroy === 'function') {
      game.runDestroy();
    }
  }
  if (canvas && loseContextAfterDestroy) {
    try {
      const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Canvas renderer fallback has no WebGL context to lose
    }
    canvas.width = 0;
    canvas.height = 0;
  }
  return Boolean(canvas);
}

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

