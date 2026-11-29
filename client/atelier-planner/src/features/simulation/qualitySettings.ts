import { syncDesktopSetting } from '../../platform/desktopBridge';

export type QualityTier = 'medium' | 'high';

export interface QualityTierConfig {
  id: QualityTier;
  label: string;
  description: string;
  shadowMapSize: number;
  maxPixelRatio: number;
  grassCount: number;
  forestDensity: number;
  cloudsEnabled: boolean;
  waterReflection: number;
}

export const QUALITY_TIER_CONFIGS: Record<QualityTier, QualityTierConfig> = {
  medium: {
    id: 'medium',
    label: 'Balanced',
    description: 'Optimized foliage tufts, 1024px shadows, smooth integrated GPU frame rate',
    shadowMapSize: 1024,
    maxPixelRatio: 1.15,
    grassCount: 360,
    forestDensity: 0.72,
    cloudsEnabled: true,
    waterReflection: 0.95,
  },
  high: {
    id: 'high',
    label: 'Ultra Campus',
    description: 'Full meadow grass density, lush forest groves, 1536px shadows & pond reflections',
    shadowMapSize: 1536,
    maxPixelRatio: 1.35,
    grassCount: 740,
    forestDensity: 1.0,
    cloudsEnabled: true,
    waterReflection: 1.55,
  },
};

export const QUALITY_TIER_LIST: readonly QualityTierConfig[] = [
  QUALITY_TIER_CONFIGS.medium,
  QUALITY_TIER_CONFIGS.high,
];

const STORAGE_KEY = 'atelier.qualityTier.v1';

export function loadSavedQualityTier(): QualityTier {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'medium' || raw === 'high') return raw;
  } catch {
    // Ignore storage unavailable errors
  }
  return 'high';
}

export function saveQualityTier(tier: QualityTier): void {
  syncDesktopSetting(STORAGE_KEY, tier);
}
