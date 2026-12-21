import { syncDesktopSetting } from '../../platform/desktopBridge';

export const APPEARANCE_SETTING_KEY = 'atelier.appearance.v1';

export type InterfaceFontOption = 'manrope' | 'archivo' | 'jetbrains_mono' | 'system';
export type MonoFontOption = 'jetbrains_mono' | 'system_mono';
export type FontScaleOption = 'compact' | 'default' | 'comfortable' | 'large';
export type UiScaleOption = 0.95 | 1 | 1.08;
export type DensityOption = 'compact' | 'comfortable' | 'spacious';

export interface AppearancePreferences {
  interfaceFont: InterfaceFontOption;
  monoFont: MonoFontOption;
  fontScale: FontScaleOption;
  uiScale: UiScaleOption;
  density: DensityOption;
  reducedMotion: boolean;
  navHoverReveal: boolean;
  technicalLabelsReadable: boolean;
}

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  interfaceFont: 'jetbrains_mono',
  monoFont: 'jetbrains_mono',
  fontScale: 'default',
  uiScale: 1,
  density: 'comfortable',
  reducedMotion: false,
  navHoverReveal: true,
  technicalLabelsReadable: true,
};

export const INTERFACE_FONT_OPTIONS: Array<{
  id: InterfaceFontOption;
  label: string;
  description: string;
  cssFamily: string;
}> = [
  {
    id: 'jetbrains_mono',
    label: 'JetBrains Mono',
    description: 'Uniform offline monospace across UI & terminal (default)',
    cssFamily: "'JetBrains Mono', ui-monospace, 'Cascadia Mono', Consolas, monospace",
  },
  {
    id: 'manrope',
    label: 'Manrope',
    description: 'Clean proportional UI font',
    cssFamily: "'Manrope', system-ui, sans-serif",
  },
  {
    id: 'archivo',
    label: 'Archivo',
    description: 'Structured geometric sans-serif',
    cssFamily: "'Archivo', 'Manrope', system-ui, sans-serif",
  },
  {
    id: 'system',
    label: 'System Sans',
    description: 'Native OS proportional typeface',
    cssFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  },
];

export const MONO_FONT_OPTIONS: Array<{
  id: MonoFontOption;
  label: string;
  description: string;
  cssFamily: string;
}> = [
  {
    id: 'jetbrains_mono',
    label: 'JetBrains Mono (OFL 1.1)',
    description: 'Locally bundled monospace for IDs, tokens & code',
    cssFamily: "'JetBrains Mono', ui-monospace, monospace",
  },
  {
    id: 'system_mono',
    label: 'System Monospace',
    description: 'OS default monospace font stack',
    cssFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace",
  },
];

export const FONT_SCALE_OPTIONS: Array<{
  id: FontScaleOption;
  label: string;
  factor: number;
}> = [
  { id: 'compact', label: 'Small (93%)', factor: 0.93 },
  { id: 'default', label: 'Default (100%)', factor: 1 },
  { id: 'comfortable', label: 'Large (107%)', factor: 1.07 },
  { id: 'large', label: 'Extra Large (115%)', factor: 1.15 },
];

export const UI_SCALE_OPTIONS: Array<{ value: UiScaleOption; label: string }> = [
  { value: 0.95, label: '95%' },
  { value: 1, label: '100%' },
  { value: 1.08, label: '108%' },
];

export const DENSITY_OPTIONS: Array<{
  id: DensityOption;
  label: string;
  description: string;
}> = [
  { id: 'compact', label: 'Compact', description: 'Tighter rows and smaller padding' },
  { id: 'comfortable', label: 'Comfortable', description: 'Balanced spacing (default)' },
  { id: 'spacious', label: 'Spacious', description: 'Expanded breathing room' },
];

export function systemPrefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

export function sanitizeAppearancePreferences(raw: unknown): AppearancePreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...DEFAULT_APPEARANCE_PREFERENCES,
      reducedMotion: systemPrefersReducedMotion(),
    };
  }
  const obj = raw as Record<string, unknown>;
  const interfaceFont = INTERFACE_FONT_OPTIONS.some((o) => o.id === obj.interfaceFont)
    ? (obj.interfaceFont as InterfaceFontOption)
    : DEFAULT_APPEARANCE_PREFERENCES.interfaceFont;
  const monoFont = MONO_FONT_OPTIONS.some((o) => o.id === obj.monoFont)
    ? (obj.monoFont as MonoFontOption)
    : DEFAULT_APPEARANCE_PREFERENCES.monoFont;
  const fontScale = FONT_SCALE_OPTIONS.some((o) => o.id === obj.fontScale)
    ? (obj.fontScale as FontScaleOption)
    : DEFAULT_APPEARANCE_PREFERENCES.fontScale;
  const uiScale = UI_SCALE_OPTIONS.some((o) => o.value === obj.uiScale)
    ? (obj.uiScale as UiScaleOption)
    : DEFAULT_APPEARANCE_PREFERENCES.uiScale;
  const density = DENSITY_OPTIONS.some((o) => o.id === obj.density)
    ? (obj.density as DensityOption)
    : DEFAULT_APPEARANCE_PREFERENCES.density;
  const reducedMotion =
    typeof obj.reducedMotion === 'boolean'
      ? obj.reducedMotion
      : DEFAULT_APPEARANCE_PREFERENCES.reducedMotion;
  const navHoverReveal =
    typeof obj.navHoverReveal === 'boolean'
      ? obj.navHoverReveal
      : DEFAULT_APPEARANCE_PREFERENCES.navHoverReveal;
  const technicalLabelsReadable =
    typeof obj.technicalLabelsReadable === 'boolean'
      ? obj.technicalLabelsReadable
      : DEFAULT_APPEARANCE_PREFERENCES.technicalLabelsReadable;

  return {
    interfaceFont,
    monoFont,
    fontScale,
    uiScale,
    density,
    reducedMotion,
    navHoverReveal,
    technicalLabelsReadable,
  };
}

export function applyAppearancePreferences(
  prefs: AppearancePreferences,
  targetDoc?: Document,
): void {
  const doc = targetDoc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!doc) return;
  const root = doc.documentElement;
  const uiFamily =
    INTERFACE_FONT_OPTIONS.find((o) => o.id === prefs.interfaceFont)?.cssFamily ??
    INTERFACE_FONT_OPTIONS[0].cssFamily;
  const monoFamily =
    MONO_FONT_OPTIONS.find((o) => o.id === prefs.monoFont)?.cssFamily ??
    MONO_FONT_OPTIONS[0].cssFamily;
  const fontScaleFactor =
    FONT_SCALE_OPTIONS.find((o) => o.id === prefs.fontScale)?.factor ?? 1;

  root.style.setProperty('--font-ui', uiFamily);
  root.style.setProperty('--font-mono', monoFamily);
  root.style.setProperty('--font-scale', String(fontScaleFactor));
  root.style.setProperty('--ui-scale', String(prefs.uiScale));
  root.style.setProperty('--tech-weight', prefs.technicalLabelsReadable ? '500' : '400');
  root.style.setProperty('--tech-letter-spacing', prefs.technicalLabelsReadable ? '0.01em' : '0');
  root.dataset.density = prefs.density;
  root.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';
  root.dataset.techReadability = prefs.technicalLabelsReadable ? 'high' : 'standard';
}

export function loadAppearancePreferences(): AppearancePreferences {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_SETTING_KEY);
    if (!raw) {
      return {
        ...DEFAULT_APPEARANCE_PREFERENCES,
        reducedMotion: systemPrefersReducedMotion(),
      };
    }
    return sanitizeAppearancePreferences(JSON.parse(raw));
  } catch {
    return {
      ...DEFAULT_APPEARANCE_PREFERENCES,
      reducedMotion: systemPrefersReducedMotion(),
    };
  }
}

export function saveAppearancePreferences(prefs: AppearancePreferences): AppearancePreferences {
  const normalized = sanitizeAppearancePreferences(prefs);
  applyAppearancePreferences(normalized);
  syncDesktopSetting(APPEARANCE_SETTING_KEY, JSON.stringify(normalized));
  return normalized;
}
