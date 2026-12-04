export type QualityTier = 'eco' | 'balanced' | 'ultra';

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
}

export const QUALITY_TIER_CONFIGS: Record<QualityTier, QualityTierConfig> = {
  eco: {
    id: 'eco',
    label: 'Eco',
    badge: 'Low Power',
    description: 'Lowest battery and GPU load for integrated graphics, virtual displays, and long idle sessions.',
    maxPixelRatio: 1,
    shadowMapSize: 512,
    shadowsEnabled: false,
    bloomEnabled: false,
    bloomStrength: 0,
    waterReflection: 0.14,
    forestDensity: 0.55,
    grassCount: 360,
    cloudsEnabled: false,
    physicalGlass: false,
    ambientAnimated: false,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    badge: 'Recommended',
    description: 'Default desktop profile: sharp visuals, demand-driven idle GPU, and smooth interactive framing.',
    maxPixelRatio: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.24,
    waterReflection: 0.24,
    forestDensity: 0.75,
    grassCount: 720,
    cloudsEnabled: true,
    physicalGlass: false,
    ambientAnimated: true,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    badge: 'High Quality',
    description: 'Full 2048px soft shadows, dense campus foliage, physical clearcoat glass, and full bloom.',
    maxPixelRatio: 2,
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
  },
};

export const QUALITY_TIER_LIST: readonly QualityTierConfig[] = [
  QUALITY_TIER_CONFIGS.eco,
  QUALITY_TIER_CONFIGS.balanced,
  QUALITY_TIER_CONFIGS.ultra,
];

const STORAGE_KEY = 'atelier.qualityTier.v1';
const MIGRATED_DEFAULT_KEY = 'atelier.qualityTier.migratedV2';

export function normalizeQualityTier(raw: unknown): QualityTier {
  if (raw === 'eco' || raw === 'balanced' || raw === 'ultra') return raw;
  if (raw === 'medium') return 'balanced';
  if (raw === 'high') return 'ultra';
  return 'balanced';
}

export function loadSavedQualityTier(): QualityTier {
  if (typeof window === 'undefined') return 'balanced';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return 'balanced';
    // Migrate untouched v1.0 default ('high') once to 'balanced' so upgraded laptops benefit immediately
    if (raw === 'high' && !window.localStorage.getItem(MIGRATED_DEFAULT_KEY)) {
      window.localStorage.setItem(STORAGE_KEY, 'balanced');
      window.localStorage.setItem(MIGRATED_DEFAULT_KEY, '1');
      return 'balanced';
    }
    return normalizeQualityTier(raw);
  } catch {
    return 'balanced';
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
