import assert from 'node:assert/strict';
import {
  appendCappedLogs,
  GatewayStreamBatcher,
  MAX_AGENT_LOG_LINES,
  type BatchClockHooks,
  type StreamBatchFlush,
} from '../src/features/workspace/gatewayStreamBuffer';
import {
  dispatchGatewaySocketMessage,
  sanitizeGatewayUrl,
  stripGatewayTokenFromUrl,
} from '../src/features/workspace/hooks/useGateway';

function createTimerHarness(): {
  clock: BatchClockHooks;
  flushTimerCount: () => number;
  fireNextTimer: () => boolean;
} {
  let nextId = 1;
  const timers = new Map<number, () => void>();
  return {
    flushTimerCount: () => timers.size,
    fireNextTimer: () => {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      timers.delete(id);
      cb();
      return true;
    },
    clock: {
      setTimeout(cb) {
        const id = nextId++;
        timers.set(id, cb);
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
  };
}

// 1. Burst of 1,000 events across 24 agents coalesces into ONE React flush with <= 200 lines/agent
{
  const h = createTimerHarness();
  const flushes: StreamBatchFlush[] = [];
  let stateLogs: Record<string, string[]> = {};

  const batcher = new GatewayStreamBatcher((b) => {
    flushes.push(b);
    stateLogs = appendCappedLogs(stateLogs, b.logs);
  }, 120, h.clock);

  for (let round = 0; round < 25; round++) {
    for (let agent = 0; agent < 24; agent++) {
      batcher.pushLog(`agent_${agent}`, `chunk-${round}-${agent}`);
    }
    batcher.pushBrainResponse(`step-${round}`);
    batcher.setDagSteps([{ role: 'Engineering', status: round === 24 ? 'completed' : 'working' }]);
    batcher.setToast(`toast-${round}`);
  }

  assert.equal(h.flushTimerCount(), 1, 'High-volume burst must arm strictly 1 timer');
  assert.equal(flushes.length, 0, 'Must coalesce before flush timer fires');

  assert.equal(h.fireNextTimer(), true);
  assert.equal(flushes.length, 1, 'Entire 600-log burst collapses into 1 React commit');
  assert.equal(Object.keys(stateLogs).length, 24);
  assert.equal(flushes[0].brainResponses.length, 8, 'Brain response list capped at 8');
  assert.equal(flushes[0].dagSteps?.[0]?.status, 'completed', 'Latest DAG snapshot retained per batch');
  assert.equal(flushes[0].toast, 'toast-24', 'Latest toast retained per batch');

  // Push > 250 more lines for a single agent across multiple flushes -> ring buffer stays bounded at 200
  for (let i = 0; i < 260; i++) {
    batcher.pushLog('agent_0', `overflow-${i}`);
  }
  assert.equal(batcher.flushNow(), true);
  assert.equal(stateLogs.agent_0.length, MAX_AGENT_LOG_LINES, 'Per-agent ring buffer capped at 200 lines');
  assert.equal(stateLogs.agent_0[0], 'overflow-60');
  assert.equal(stateLogs.agent_0[MAX_AGENT_LOG_LINES - 1], 'overflow-259');
  batcher.dispose();
}

// 2. WebSocket URL sanitization strips any ?token= query parameter so secrets never enter logs/URL history
assert.equal(
  stripGatewayTokenFromUrl('ws://127.0.0.1:8000/ws/cognitive?token=secret-token-123'),
  'ws://127.0.0.1:8000/ws/cognitive',
);
assert.equal(
  sanitizeGatewayUrl('ws://localhost:8000/ws/cognitive?token=leak&foo=bar'),
  'ws://localhost:8000/ws/cognitive?foo=bar',
);
assert.equal(
  sanitizeGatewayUrl('ws://evil.example.com/ws/cognitive'),
  null,
);

// 3. P1-04 outbound gateway dispatch never fails silently when disabled, disconnected, or unauthenticated
{
  const disabledRes = dispatchGatewaySocketMessage(null, false, false, { type: 'dispatch' });
  assert.equal(disabledRes.sent, false);
  assert.ok(disabledRes.error && disabledRes.error.toLowerCase().includes('disabled'));

  const disconnectedRes = dispatchGatewaySocketMessage(null, true, false, { type: 'dispatch' }, 'Sidecar stopped');
  assert.equal(disconnectedRes.sent, false);
  assert.equal(disconnectedRes.error, 'Sidecar stopped');

  const sentPayloads: string[] = [];
  const fakeSocket = {
    readyState: 1,
    send: (data: string) => {
      sentPayloads.push(data);
    },
  };
  const unauthRes = dispatchGatewaySocketMessage(fakeSocket, true, false, { type: 'dispatch' });
  assert.equal(unauthRes.sent, false);
  assert.equal(sentPayloads.length, 0);

  const okRes = dispatchGatewaySocketMessage(fakeSocket, true, true, { type: 'dispatch', task_id: 't-1' });
  assert.equal(okRes.sent, true);
  assert.equal(sentPayloads.length, 1);
  assert.equal(JSON.parse(sentPayloads[0]).task_id, 't-1');
}

console.log('✓ Stage 5 gateway ring-buffer batching, token URL & disconnected error checks passed');
