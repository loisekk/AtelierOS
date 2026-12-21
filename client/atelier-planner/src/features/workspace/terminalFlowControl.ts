export interface FlowControlConfig {
  highWatermarkBytes: number;
  lowWatermarkBytes: number;
  ackIntervalBytes: number;
}

export const DEFAULT_TERMINAL_FLOW_CONFIG: FlowControlConfig = {
  highWatermarkBytes: 128 * 1024,
  lowWatermarkBytes: 32 * 1024,
  ackIntervalBytes: 16 * 1024,
};

/**
 * Watermark-based xterm.js write flow controller.
 * Batches ack callbacks every ~16 KiB (or when crossing high watermark) so fast producers
 * neither starve keystroke rendering nor pay per-chunk callback overhead.
 */
export class TerminalFlowController {
  private pendingBytes = 0;
  private bytesSinceAck = 0;
  private paused = false;
  private readonly cfg: FlowControlConfig;
  private readonly onPauseChange?: (paused: boolean) => void;

  constructor(
    cfg: FlowControlConfig = DEFAULT_TERMINAL_FLOW_CONFIG,
    onPauseChange?: (paused: boolean) => void,
  ) {
    this.cfg = cfg;
    this.onPauseChange = onPauseChange;
  }

  public getPendingBytes(): number {
    return this.pendingBytes;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public reset(): void {
    this.pendingBytes = 0;
    this.bytesSinceAck = 0;
    if (this.paused) {
      this.paused = false;
      this.onPauseChange?.(false);
    }
  }

  /**
   * Account for an outgoing write to xterm.js and return an optional completion callback
   * to pass into `terminal.write(data, cb)`.
   */
  public enqueueWrite(byteLength: number): (() => void) | undefined {
    const size = Math.max(0, byteLength);
    if (size === 0) return undefined;

    this.pendingBytes += size;
    this.bytesSinceAck += size;

    const crossedHigh = !this.paused && this.pendingBytes >= this.cfg.highWatermarkBytes;
    if (crossedHigh) {
      this.paused = true;
      this.onPauseChange?.(true);
    }

    if (crossedHigh || this.bytesSinceAck >= this.cfg.ackIntervalBytes) {
      const acked = this.bytesSinceAck;
      this.bytesSinceAck = 0;
      let called = false;
      return () => {
        if (called) return;
        called = true;
        this.pendingBytes = Math.max(0, this.pendingBytes - acked);
        if (this.paused && this.pendingBytes <= this.cfg.lowWatermarkBytes) {
          this.paused = false;
          this.onPauseChange?.(false);
        }
      };
    }
    return undefined;
  }
}

export function formatTruncationBanner(deltaDroppedBytes: number): string {
  const kib = (Math.max(1, deltaDroppedBytes) / 1024).toFixed(1);
  return `\r\n\x1b[33m[AtelierOS: ${kib} KiB of older output truncated by bounded buffer]\x1b[0m\r\n`;
}
