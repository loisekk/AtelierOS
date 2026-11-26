export interface EnvironmentPresetConfig {
  id: 'daytime';
  skyZenith: string;
  skyUpper: string;
  skyHorizon: string;
  skyGround: string;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  sunDirection: readonly [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  exposure: number;
  envIntensity: number;
}

/**
 * Reusable data-driven daytime lighting preset.
 * Future time-of-day / weather controllers can swap or interpolate presets
 * without rewriting the renderer or shader pipeline.
 */
export const DAYTIME_ENVIRONMENT_PRESET: EnvironmentPresetConfig = {
  id: 'daytime',
  skyZenith: '#4A79B0',
  skyUpper: '#86AFDB',
  skyHorizon: '#D4E1EB',
  skyGround: '#6B7E5C',
  fogColor: 0xCBD9E4,
  fogNear: 115,
  fogFar: 250,
  sunDirection: [42, 64, 34],
  sunColor: 0xFFF3DD,
  sunIntensity: 2.15,
  hemiSkyColor: 0xC6DFFA,
  hemiGroundColor: 0x6F5E49,
  hemiIntensity: 0.62,
  ambientColor: 0xFFF4E6,
  ambientIntensity: 0.16,
  exposure: 1.04,
  envIntensity: 0.36,
};
