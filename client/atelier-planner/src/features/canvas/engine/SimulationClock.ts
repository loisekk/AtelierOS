export const FIXED_SIM_STEP_S = 1 / 30;
export const MAX_SIM_CATCHUP_S = 0.5;
export const MIN_SIM_STEP_S = 0.001;

/**
 * Fixed-ceiling simulation clock decoupling logical time (agents, pets, doors,
 * simulation day clock) from render stalls and GPU fence backpressure.
 *
 * - Normal high-FPS ticks (<= 33.3 ms) pass smooth frame deltas directly.
 * - Delayed / backpressured ticks sub-step in bounded <= 33.3 ms slices up to
 *   MAX_SIM_CATCHUP_S (0.50 s) so movement/timers neither slow down nor teleport.
 */
export class SimulationClock {
  private lastTickMs: number | null = null;
  private accumS = 0;
  private simTimeS = 0;
  private stepCount = 0;

  public reset(nowMs: number): void {
    this.lastTickMs = nowMs;
    this.accumS = 0;
  }

  public consumeSteps(nowMs: number, minStepIntervalS = 0): number[] {
    if (this.lastTickMs === null) {
      this.lastTickMs = nowMs;
      if (minStepIntervalS > 0) return [];
      this.simTimeS += FIXED_SIM_STEP_S;
      this.stepCount++;
      return [FIXED_SIM_STEP_S];
    }

    const rawWallS = Math.max(0, (nowMs - this.lastTickMs) * 0.001);
    this.lastTickMs = nowMs;
    this.accumS = Math.min(MAX_SIM_CATCHUP_S, this.accumS + rawWallS);

    const thresholdS = Math.max(MIN_SIM_STEP_S, minStepIntervalS);
    if (this.accumS < thresholdS) {
      return [];
    }

    const steps: number[] = [];
    while (this.accumS > FIXED_SIM_STEP_S + 1e-6) {
      steps.push(FIXED_SIM_STEP_S);
      this.accumS -= FIXED_SIM_STEP_S;
    }
    if (minStepIntervalS <= 0 && this.accumS >= MIN_SIM_STEP_S) {
      steps.push(this.accumS);
      this.accumS = 0;
    }

    for (const s of steps) {
      this.simTimeS += s;
      this.stepCount++;
    }
    return steps;
  }

  public getSimTimeSeconds(): number {
    return this.simTimeS;
  }

  public getStepCount(): number {
    return this.stepCount;
  }
}
