export type DayPhaseId = 'dawn' | 'morning' | 'midday' | 'golden_hour' | 'sunset' | 'night';

export interface DayPhasePreset {
  id: DayPhaseId;
  label: string;
  shortLabel: string;
  minutes: number;
  icon: string;
  badgeColor: string;
}

export const DAY_PHASE_PRESETS: readonly DayPhasePreset[] = [
  { id: 'dawn', label: 'Dawn', shortLabel: 'Dawn', minutes: 375, icon: 'fa-sunrise', badgeColor: '#FDBA74' },
  { id: 'morning', label: 'Morning', shortLabel: 'Morning', minutes: 570, icon: 'fa-sun', badgeColor: '#FDE047' },
  { id: 'midday', label: 'Midday', shortLabel: 'Midday', minutes: 765, icon: 'fa-sun', badgeColor: '#FEF08A' },
  { id: 'golden_hour', label: 'Golden Hour', shortLabel: 'Golden', minutes: 1035, icon: 'fa-cloud-sun', badgeColor: '#FB923C' },
  { id: 'sunset', label: 'Sunset', shortLabel: 'Sunset', minutes: 1115, icon: 'fa-sunset', badgeColor: '#F472B6' },
  { id: 'night', label: 'Night', shortLabel: 'Night', minutes: 1335, icon: 'fa-moon', badgeColor: '#818CF8' },
];

export const DAY_LENGTH_OPTIONS: readonly { label: string; realMinutes: number }[] = [
  { label: 'Demo (2m / day)', realMinutes: 2 },
  { label: 'Brisk (15m / day)', realMinutes: 15 },
  { label: 'Standard (60m / day)', realMinutes: 60 },
  { label: 'Slow (120m / day)', realMinutes: 120 },
];

export interface SimulationTimeState {
  minutesOfDay: number;
  dayCount: number;
  paused: boolean;
  dayLengthRealMinutes: number;
  phase: DayPhaseId;
  phaseLabel: string;
  formattedTime: string;
  hour: number;
  minute: number;
  nightFactor: number;
  duskFactor: number;
  isNightShiftHours: boolean;
}

const STORAGE_KEY = 'atelier.simTime.v1';
const DEFAULT_MINUTES = 615; // 10:15 AM natural daylight default
const DEFAULT_DAY_LENGTH_MIN = 60;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function resolveDayPhase(minutesOfDay: number): DayPhaseId {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  if (m >= 315 && m < 435) return 'dawn';       // 05:15 - 07:15
  if (m >= 435 && m < 690) return 'morning';    // 07:15 - 11:30
  if (m >= 690 && m < 930) return 'midday';     // 11:30 - 15:30
  if (m >= 930 && m < 1070) return 'golden_hour'; // 15:30 - 17:50
  if (m >= 1070 && m < 1170) return 'sunset';   // 17:50 - 19:30
  return 'night';
}

export function formatMinutes24h(minutesOfDay: number): { hour: number; minute: number; text: string } {
  const wrapped = ((Math.floor(minutesOfDay) % 1440) + 1440) % 1440;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return {
    hour,
    minute,
    text: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function computeNightAndDuskFactors(minutesOfDay: number): { nightFactor: number; duskFactor: number } {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  // Morning fade from night (05:10..06:50 -> 1..0) and evening rise (17:45..19:35 -> 0..1)
  const dawnClear = 1 - smoothstep(310, 410, m);
  const eveRise = smoothstep(1065, 1175, m);
  const nightFactor = Math.max(0, Math.min(1, m < 720 ? dawnClear : eveRise));

  const dawnBell = Math.exp(-Math.pow((m - 375) / 55, 2));
  const duskBell = Math.exp(-Math.pow((m - 1110) / 55, 2));
  const duskFactor = Math.max(0, Math.min(1, dawnBell + duskBell));
  return { nightFactor, duskFactor };
}

class SimulationTimeManager {
  private minutesOfDay = DEFAULT_MINUTES;
  private dayCount = 1;
  private paused = false;
  private dayLengthRealMinutes = DEFAULT_DAY_LENGTH_MIN;
  private listeners = new Set<(state: SimulationTimeState) => void>();
  private lastUiNotifyMinute = -1;
  private lastPersistedAt = 0;

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{
        minutesOfDay: number;
        dayCount: number;
        paused: boolean;
        dayLengthRealMinutes: number;
      }>;
      if (typeof parsed.minutesOfDay === 'number' && Number.isFinite(parsed.minutesOfDay)) {
        this.minutesOfDay = ((parsed.minutesOfDay % 1440) + 1440) % 1440;
      }
      if (typeof parsed.dayCount === 'number' && parsed.dayCount >= 1) {
        this.dayCount = Math.floor(parsed.dayCount);
      }
      if (typeof parsed.paused === 'boolean') {
        this.paused = parsed.paused;
      }
      if (typeof parsed.dayLengthRealMinutes === 'number' && parsed.dayLengthRealMinutes >= 0.5) {
        this.dayLengthRealMinutes = Math.max(0.5, Math.min(240, parsed.dayLengthRealMinutes));
      }
    } catch {
      // Ignore storage unavailable errors
    }
  }

  private save(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastPersistedAt < 4000) return;
    this.lastPersistedAt = now;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          minutesOfDay: Number(this.minutesOfDay.toFixed(2)),
          dayCount: this.dayCount,
          paused: this.paused,
          dayLengthRealMinutes: this.dayLengthRealMinutes,
        }),
      );
    } catch {
      // Ignore quota errors
    }
  }

  public getState(): SimulationTimeState {
    const phase = resolveDayPhase(this.minutesOfDay);
    const preset = DAY_PHASE_PRESETS.find((p) => p.id === phase) ?? DAY_PHASE_PRESETS[1];
    const fmt = formatMinutes24h(this.minutesOfDay);
    const { nightFactor, duskFactor } = computeNightAndDuskFactors(this.minutesOfDay);
    const isNightShiftHours = this.minutesOfDay >= 1140 || this.minutesOfDay < 360; // 19:00..06:00
    return {
      minutesOfDay: this.minutesOfDay,
      dayCount: this.dayCount,
      paused: this.paused,
      dayLengthRealMinutes: this.dayLengthRealMinutes,
      phase,
      phaseLabel: preset.label,
      formattedTime: fmt.text,
      hour: fmt.hour,
      minute: fmt.minute,
      nightFactor,
      duskFactor,
      isNightShiftHours,
    };
  }

  public subscribe(listener: (state: SimulationTimeState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snapshot = this.getState();
    this.lastUiNotifyMinute = snapshot.minute + snapshot.hour * 60;
    this.listeners.forEach((cb) => cb(snapshot));
  }

  public step(realDtSeconds: number): SimulationTimeState {
    if (!this.paused && realDtSeconds > 0) {
      const clampedDt = Math.min(realDtSeconds, 0.25);
      const simMinsPerSec = 1440 / (this.dayLengthRealMinutes * 60);
      this.minutesOfDay += clampedDt * simMinsPerSec;
      while (this.minutesOfDay >= 1440) {
        this.minutesOfDay -= 1440;
        this.dayCount += 1;
      }
      const wholeMinute = Math.floor(this.minutesOfDay);
      if (wholeMinute !== this.lastUiNotifyMinute) {
        this.notify();
      }
      this.save(false);
    }
    return this.getState();
  }

  public setTimeMinutes(minutes: number): SimulationTimeState {
    if (!Number.isFinite(minutes)) return this.getState();
    this.minutesOfDay = ((minutes % 1440) + 1440) % 1440;
    this.save(true);
    this.notify();
    return this.getState();
  }

  public setPhasePreset(phase: DayPhaseId): SimulationTimeState {
    const preset = DAY_PHASE_PRESETS.find((p) => p.id === phase);
    if (!preset) return this.getState();
    return this.setTimeMinutes(preset.minutes);
  }

  public setPaused(paused: boolean): SimulationTimeState {
    this.paused = paused;
    this.save(true);
    this.notify();
    return this.getState();
  }

  public togglePaused(): SimulationTimeState {
    return this.setPaused(!this.paused);
  }

  public setDayLengthRealMinutes(minutesPerDay: number): SimulationTimeState {
    if (!Number.isFinite(minutesPerDay)) return this.getState();
    this.dayLengthRealMinutes = Math.max(0.5, Math.min(240, minutesPerDay));
    this.save(true);
    this.notify();
    return this.getState();
  }
}

export const simulationTime = new SimulationTimeManager();
