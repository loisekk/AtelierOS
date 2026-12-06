export type QualityTier = 'eco' | 'balanced' | 'high' | 'ultra';

export interface QualityTierConfig {
  id: QualityTier;
  label: string;
  badge?: string;
  description: string;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  bloomEnabled: boolean;
  bloomStrength: number;
  waterReflection: number;
  forestDensity: number;
  grassCount: number;
  cloudsEnabled: boolean;
  physicalGlass: boolean;
  ambientAnimated: boolean;
  fastPBR: boolean;
  displaySweepMs: number;
  displayRedrawBudget: number;
}

export const QUALITY_TIER_CONFIGS: Record<QualityTier, QualityTierConfig> = {
  eco: {
    id: 'eco',
    label: 'Eco',
    badge: 'iGPU',
    description: 'Smooth 30+ FPS mode for integrated graphics and battery laptops: lightweight shading, no shadows or bloom.',
    maxPixelRatio: 0.65,
    shadowMapSize: 512,
    shadowsEnabled: false,
    bloomEnabled: false,
    bloomStrength: 0,
    waterReflection: 0.14,
    forestDensity: 0.55,
    grassCount: 240,
    cloudsEnabled: false,
    physicalGlass: false,
    ambientAnimated: false,
    fastPBR: true,
    displaySweepMs: 480,
    displayRedrawBudget: 1,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    badge: 'Adaptive',
    description: 'Adaptive desktop baseline: sharp architecture, controlled shadow updates, and responsive iGPU/dGPU framing.',
    maxPixelRatio: 1.0,
    shadowMapSize: 512,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.22,
    waterReflection: 0.22,
    forestDensity: 0.72,
    grassCount: 540,
    cloudsEnabled: true,
    physicalGlass: false,
    ambientAnimated: true,
    fastPBR: false,
    displaySweepMs: 360,
    displayRedrawBudget: 2,
  },
  high: {
    id: 'high',
    label: 'High',
    badge: 'dGPU',
    description: 'Crisp native detail, 1024px shadows, dynamic clouds, and subtle bloom for capable iGPUs and RTX/RX cards.',
    maxPixelRatio: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.26,
    waterReflection: 0.30,
    forestDensity: 0.85,
    grassCount: 920,
    cloudsEnabled: true,
    physicalGlass: false,
    ambientAnimated: true,
    fastPBR: false,
    displaySweepMs: 280,
    displayRedrawBudget: 2,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    badge: 'Max',
    description: 'Full 2048px soft shadows, dense campus foliage, physical clearcoat glass, and full bloom.',
    maxPixelRatio: 2.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.34,
    waterReflection: 0.42,
    forestDensity: 1.0,
    grassCount: 1450,
    cloudsEnabled: true,
    physicalGlass: true,
    ambientAnimated: true,
    fastPBR: false,
    displaySweepMs: 240,
    displayRedrawBudget: 3,
  },
};

export const QUALITY_TIER_LIST: readonly QualityTierConfig[] = [
  QUALITY_TIER_CONFIGS.eco,
  QUALITY_TIER_CONFIGS.balanced,
  QUALITY_TIER_CONFIGS.high,
  QUALITY_TIER_CONFIGS.ultra,
];

const TIER_ORDER: readonly QualityTier[] = ['eco', 'balanced', 'high', 'ultra'];
const STORAGE_KEY = 'atelier.qualityTier.v1';
const MIGRATED_DEFAULT_KEY = 'atelier.qualityTier.migratedV2';

export function normalizeQualityTier(raw: unknown): QualityTier {
  if (raw === 'eco' || raw === 'balanced' || raw === 'high' || raw === 'ultra') return raw;
  if (raw === 'low') return 'eco';
  if (raw === 'medium') return 'balanced';
  return 'balanced';
}

export function peekSavedQualityTier(fallback: QualityTier = 'balanced'): QualityTier {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    if (raw === 'high' && !window.localStorage.getItem(MIGRATED_DEFAULT_KEY)) {
      return fallback;
    }
    return normalizeQualityTier(raw);
  } catch {
    return fallback;
  }
}

export function hasSavedQualityTier(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    if (raw === 'high' && !window.localStorage.getItem(MIGRATED_DEFAULT_KEY)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function loadSavedQualityTier(recommendedDefault: QualityTier = 'balanced'): QualityTier {
  if (typeof window === 'undefined') return recommendedDefault;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return recommendedDefault;
    // Migrate untouched v1.0 default ('high') once so integrated-GPU laptops avoid overshooting hardware limits
    if (raw === 'high' && !window.localStorage.getItem(MIGRATED_DEFAULT_KEY)) {
      const migrated = normalizeQualityTier(recommendedDefault);
      window.localStorage.setItem(STORAGE_KEY, migrated);
      window.localStorage.setItem(MIGRATED_DEFAULT_KEY, '1');
      return migrated;
    }
    return normalizeQualityTier(raw);
  } catch {
    return recommendedDefault;
  }
}

export function saveQualityTier(tier: QualityTier): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, tier);
    window.localStorage.setItem(MIGRATED_DEFAULT_KEY, '1');
  } catch {
    // ignore storage quota / private mode
  }
}

export interface AdaptiveDecision {
  nextTier: QualityTier;
  reason: string;
}

/**
 * Hysteresis + cooldown controller for automatic runtime quality scaling under sustained GPU contention.
 * Requires sustained slow intervals across an active window before stepping down one tier and enforces
 * a cooldown period so quality never oscillates across transient spikes.
 */
export class AdaptiveQualityController {
  private lastTransitionMs = -Infinity;
  private slowWindowStartMs: number | null = null;
  private emaIntervalMs = 16.7;
  private sampleCount = 0;

  private readonly sustainMs: number;
  private readonly cooldownMs: number;
  private readonly degradeThresholdMs: number;

  constructor(options?: { sustainMs?: number; cooldownMs?: number; degradeThresholdMs?: number }) {
    this.sustainMs = options?.sustainMs ?? 4500;
    this.cooldownMs = options?.cooldownMs ?? 15000;
    this.degradeThresholdMs = options?.degradeThresholdMs ?? 38;
  }

  public reset(nowMs: number): void {
    this.slowWindowStartMs = null;
    this.emaIntervalMs = 16.7;
    this.sampleCount = 0;
    this.lastTransitionMs = nowMs;
  }

  public recordActiveSample(
    nowMs: number,
    observedIntervalMs: number,
    currentTier: QualityTier,
    gpuBackpressured: boolean,
  ): AdaptiveDecision | null {
    if (!Number.isFinite(observedIntervalMs) || observedIntervalMs <= 0) return null;
    const boundedMs = Math.min(observedIntervalMs, 250);
    this.sampleCount++;
    const effectiveSample = gpuBackpressured ? Math.max(boundedMs, this.degradeThresholdMs + 8) : boundedMs;
    this.emaIntervalMs = this.sampleCount === 1
      ? effectiveSample
      : this.emaIntervalMs * 0.85 + effectiveSample * 0.15;

    const currentIdx = TIER_ORDER.indexOf(currentTier);
    if (currentIdx <= 0) {
      this.slowWindowStartMs = null;
      return null;
    }

    if (nowMs - this.lastTransitionMs < this.cooldownMs) {
      return null;
    }

    if (this.emaIntervalMs >= this.degradeThresholdMs) {
      if (this.slowWindowStartMs === null) {
        this.slowWindowStartMs = nowMs;
      } else if (nowMs - this.slowWindowStartMs >= this.sustainMs && this.sampleCount >= 24) {
        const nextTier = TIER_ORDER[currentIdx - 1];
        this.lastTransitionMs = nowMs;
        this.slowWindowStartMs = null;
        this.emaIntervalMs = 24;
        this.sampleCount = 0;
        return {
          nextTier,
          reason: `Sustained GPU frame time (${Math.round(boundedMs)}ms avg > ${this.degradeThresholdMs}ms)`,
        };
      }
    } else if (this.emaIntervalMs < this.degradeThresholdMs - 6) {
      // Hysteresis band prevents flickering near the threshold
      this.slowWindowStartMs = null;
    }

    return null;
  }
}
