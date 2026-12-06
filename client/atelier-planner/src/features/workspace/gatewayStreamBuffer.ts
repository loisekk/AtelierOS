export const MAX_AGENT_LOG_LINES = 200;
export const STREAM_FLUSH_INTERVAL_MS = 120;

export interface StreamBatchFlush {
  logs: Record<string, string[]>;
  brainResponses: string[];
  dagSteps: Array<{ role: string; status: string }> | null;
  toast: string | null;
}

export interface BatchClockHooks {
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
}

const defaultBatchClock: BatchClockHooks = {
  setTimeout: (cb, ms) => window.setTimeout(cb, ms),
  clearTimeout: (id) => window.clearTimeout(id),
};

/**
 * Pure ring-buffer merge helper: appends newly flushed log lines per agent
 * while keeping total retained history bounded to `maxLines`.
 */
export function appendCappedLogs(
  prev: Record<string, string[]>,
  incomingByAgent: Record<string, string[]>,
  maxLines = MAX_AGENT_LOG_LINES,
): Record<string, string[]> {
  const entries = Object.entries(incomingByAgent);
  if (entries.length === 0) return prev;

  let next: Record<string, string[]> | null = null;
  for (const [agentId, added] of entries) {
    if (added.length === 0) continue;
    const existing = prev[agentId] ?? [];
    const total = existing.length + added.length;
    const merged = total <= maxLines
      ? existing.concat(added)
      : added.length >= maxLines
        ? added.slice(added.length - maxLines)
        : existing.slice(total - maxLines).concat(added);
    if (!next) next = { ...prev };
    next[agentId] = merged;
  }
  return next ?? prev;
}

/**
 * Coalesces high-frequency gateway stream chunks into <= ~8.3 Hz React commits,
 * keeping 24+ concurrent streaming agents smooth without main-thread O(N^2) allocations.
 */
export class GatewayStreamBatcher {
  private pendingLogs = new Map<string, string[]>();
  private pendingBrainResponses: string[] = [];
  private pendingDagSteps: Array<{ role: string; status: string }> | null = null;
  private pendingToast: string | null = null;
  private timerId: number | null = null;
  private disposed = false;
  private readonly flushIntervalMs: number;
  private readonly onFlush: (batch: StreamBatchFlush) => void;
  private readonly clock: BatchClockHooks;

  constructor(
    onFlush: (batch: StreamBatchFlush) => void,
    flushIntervalMs = STREAM_FLUSH_INTERVAL_MS,
    clock: BatchClockHooks = defaultBatchClock,
  ) {
    this.onFlush = onFlush;
    this.flushIntervalMs = flushIntervalMs;
    this.clock = clock;
  }

  public pushLog(agentId: string, line: string): void {
    let list = this.pendingLogs.get(agentId);
    if (!list) {
      list = [];
      this.pendingLogs.set(agentId, list);
    }
    list.push(line);
    if (list.length > MAX_AGENT_LOG_LINES) {
      list.splice(0, list.length - MAX_AGENT_LOG_LINES);
    }
    this.scheduleFlush();
  }

  public pushBrainResponse(entry: string): void {
    this.pendingBrainResponses.unshift(entry);
    if (this.pendingBrainResponses.length > 8) {
      this.pendingBrainResponses.length = 8;
    }
    this.scheduleFlush();
  }

  public setDagSteps(steps: Array<{ role: string; status: string }>): void {
    this.pendingDagSteps = steps;
    this.scheduleFlush();
  }

  public setToast(message: string): void {
    this.pendingToast = message;
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.disposed || this.timerId !== null) return;
    this.timerId = this.clock.setTimeout(() => {
      this.timerId = null;
      this.flushNow();
    }, this.flushIntervalMs);
  }

  public flushNow(): boolean {
    if (this.timerId !== null) {
      this.clock.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (
      this.disposed ||
      (this.pendingLogs.size === 0 &&
        this.pendingBrainResponses.length === 0 &&
        this.pendingDagSteps === null &&
        this.pendingToast === null)
    ) {
      return false;
    }

    const logs: Record<string, string[]> = {};
    for (const [k, v] of this.pendingLogs.entries()) {
      logs[k] = v;
    }
    const batch: StreamBatchFlush = {
      logs,
      brainResponses: this.pendingBrainResponses,
      dagSteps: this.pendingDagSteps,
      toast: this.pendingToast,
    };
    this.pendingLogs.clear();
    this.pendingBrainResponses = [];
    this.pendingDagSteps = null;
    this.pendingToast = null;
    this.onFlush(batch);
    return true;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.timerId !== null) {
      this.clock.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.pendingLogs.clear();
    this.pendingBrainResponses = [];
    this.pendingDagSteps = null;
    this.pendingToast = null;
  }
}
