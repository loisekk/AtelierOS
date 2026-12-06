import assert from 'node:assert/strict';
import { FIXED_SIM_STEP_S, MAX_SIM_CATCHUP_S, SimulationClock } from '../src/features/canvas/engine/SimulationClock';

// 1. 144 Hz high-refresh rendering passes smooth per-frame deltas without extra drift
{
  const clk = new SimulationClock();
  clk.reset(1000);
  let now = 1000;
  for (let i = 0; i < 144; i++) {
    now += 1000 / 144;
    const steps = clk.consumeSteps(now, 0);
    assert.equal(steps.length, 1);
    assert.ok(steps[0] <= FIXED_SIM_STEP_S);
  }
  assert.ok(Math.abs(clk.getSimTimeSeconds() - 1.0) < 1e-6, `Expected ~1.0s sim time, got ${clk.getSimTimeSeconds()}`);
}

// 2. Heavy GPU fence backpressure (minStepIntervalS = 1/30) keeps exact wall time across 16 Hz frames & 250ms spikes
{
  const clk = new SimulationClock();
  clk.reset(0);
  let totalWallMs = 0;
  const frameDelays = [16, 16, 16, 16, 68, 68, 180, 250, 68, 68]; // 766 ms including 180ms + 250ms stalls
  for (const dtMs of frameDelays) {
    totalWallMs += dtMs;
    const steps = clk.consumeSteps(totalWallMs, FIXED_SIM_STEP_S);
    for (const s of steps) {
      assert.ok(s <= FIXED_SIM_STEP_S + 1e-6, `Substep ${s} exceeded FIXED_SIM_STEP_S`);
    }
  }
  // Flush final residual (< 1/30 s) on unblocked tick
  clk.consumeSteps(totalWallMs, 0);
  assert.ok(
    Math.abs(clk.getSimTimeSeconds() - totalWallMs * 0.001) < 1e-3,
    `Expected wall-accurate simulation time (${totalWallMs * 0.001}s), got ${clk.getSimTimeSeconds()}s`,
  );
}

// 3. Long suspend/sleep is clamped to MAX_SIM_CATCHUP_S so tabs never spiral after 60s backgrounded
{
  const clk = new SimulationClock();
  clk.reset(1000);
  const steps = clk.consumeSteps(61_000, 0);
  const sum = steps.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - MAX_SIM_CATCHUP_S) < 1e-6, `Expected catchup cap ${MAX_SIM_CATCHUP_S}s, got ${sum}`);
  assert.ok(steps.every((s) => s <= FIXED_SIM_STEP_S + 1e-6));
}

console.log('✓ Stage 3.1 fixed-step SimulationClock verification passed (3/3 scenarios)');
