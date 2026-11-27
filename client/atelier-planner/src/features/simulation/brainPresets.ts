export type BrainColorPresetId = 'neural_violet' | 'amber_intelligence' | 'crimson_signal';

export interface BrainColorPreset {
  id: BrainColorPresetId;
  label: string;
  description: string;
  primaryHex: string;
  secondaryHex: string;
  highlightHex: string;
  coreHex: string;
  ringHex: string;
  lightHex: string;
}

export const BRAIN_COLOR_PRESETS: Record<BrainColorPresetId, BrainColorPreset> = {
  neural_violet: {
    id: 'neural_violet',
    label: 'Neural Violet',
    description: 'Deep magenta-violet cortex with luminous lavender synaptic pulses',
    primaryHex: '#C026D3',
    secondaryHex: '#6366F1',
    highlightHex: '#E9D5FF',
    coreHex: '#9333EA',
    ringHex: '#A855F7',
    lightHex: '#9D6CFF',
  },
  amber_intelligence: {
    id: 'amber_intelligence',
    label: 'Amber Intelligence',
    description: 'Warm sandstone gold and solar amber synaptic waves',
    primaryHex: '#D97706',
    secondaryHex: '#F59E0B',
    highlightHex: '#FEF3C7',
    coreHex: '#B45309',
    ringHex: '#FBBF24',
    lightHex: '#F5B041',
  },
  crimson_signal: {
    id: 'crimson_signal',
    label: 'Crimson Signal',
    description: 'High-contrast crimson core with rose-coral neural telemetry',
    primaryHex: '#E11D48',
    secondaryHex: '#FB7185',
    highlightHex: '#FFE4E6',
    coreHex: '#BE123C',
    ringHex: '#F43F5E',
    lightHex: '#FB7185',
  },
};

export const BRAIN_PRESET_LIST: readonly BrainColorPreset[] = [
  BRAIN_COLOR_PRESETS.neural_violet,
  BRAIN_COLOR_PRESETS.amber_intelligence,
  BRAIN_COLOR_PRESETS.crimson_signal,
];

const STORAGE_KEY = 'atelier.brainPreset.v1';

export function loadSavedBrainPresetId(): BrainColorPresetId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && raw in BRAIN_COLOR_PRESETS) {
      return raw as BrainColorPresetId;
    }
  } catch {
    // Ignore storage unavailable in headless/sandbox environments
  }
  return 'neural_violet';
}

export function saveBrainPresetId(id: BrainColorPresetId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
