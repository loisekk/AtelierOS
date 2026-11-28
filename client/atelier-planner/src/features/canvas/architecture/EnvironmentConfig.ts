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


export interface DynamicEnvironmentState {
  minutesOfDay: number;
  nightFactor: number;
  duskFactor: number;
  sunDirection: [number, number, number];
  skySunPosition: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  exposure: number;
  envIntensity: number;
  bloomStrength: number;
  skyTurbidity: number;
  skyRayleigh: number;
  skyMieCoefficient: number;
  skyMieDirectionalG: number;
  starOpacity: number;
  ambientTint2D: { color: number; alpha: number; bgColor: string };
}

interface EnvKeyframe {
  minute: number;
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  exposure: number;
  envIntensity: number;
  bloomStrength: number;
  skyTurbidity: number;
  skyRayleigh: number;
  skyMieCoefficient: number;
  skyMieDirectionalG: number;
  starOpacity: number;
  tint2DColor: number;
  tint2DAlpha: number;
}

const ENV_KEYFRAMES: readonly EnvKeyframe[] = [
  {
    minute: 0, // Midnight — deep nocturnal courtyard contrasting warmly lit indoor LED zones
    sunColor: 0x7096DE,
    sunIntensity: 0.18,
    hemiSkyColor: 0x162547,
    hemiGroundColor: 0x0C0B10,
    hemiIntensity: 0.16,
    ambientColor: 0x182542,
    ambientIntensity: 0.10,
    fogColor: 0x0B101D,
    fogNear: 140,
    fogFar: 400,
    exposure: 0.96,
    envIntensity: 0.14,
    bloomStrength: 0.22,
    skyTurbidity: 1.6,
    skyRayleigh: 0.22,
    skyMieCoefficient: 0.0012,
    skyMieDirectionalG: 0.62,
    starOpacity: 0.96,
    tint2DColor: 0x0A1224,
    tint2DAlpha: 0.44,
  },
  {
    minute: 315, // Pre-dawn (05:15)
    sunColor: 0x8BA6E6,
    sunIntensity: 0.34,
    hemiSkyColor: 0x293960,
    hemiGroundColor: 0x17141D,
    hemiIntensity: 0.30,
    ambientColor: 0x314062,
    ambientIntensity: 0.20,
    fogColor: 0x1C243B,
    fogNear: 145,
    fogFar: 420,
    exposure: 1.00,
    envIntensity: 0.28,
    bloomStrength: 0.20,
    skyTurbidity: 3.4,
    skyRayleigh: 0.95,
    skyMieCoefficient: 0.0030,
    skyMieDirectionalG: 0.74,
    starOpacity: 0.72,
    tint2DColor: 0x18203D,
    tint2DAlpha: 0.34,
  },
  {
    minute: 380, // Dawn sunrise (06:20)
    sunColor: 0xFFB17B,
    sunIntensity: 1.08,
    hemiSkyColor: 0xF0BAA5,
    hemiGroundColor: 0x4E4246,
    hemiIntensity: 0.48,
    ambientColor: 0xB89197,
    ambientIntensity: 0.22,
    fogColor: 0xDFBBA8,
    fogNear: 160,
    fogFar: 460,
    exposure: 1.15,
    envIntensity: 0.45,
    bloomStrength: 0.16,
    skyTurbidity: 5.5,
    skyRayleigh: 1.85,
    skyMieCoefficient: 0.0045,
    skyMieDirectionalG: 0.80,
    starOpacity: 0.08,
    tint2DColor: 0xFFA778,
    tint2DAlpha: 0.14,
  },
  {
    minute: 540, // Morning (09:00)
    sunColor: 0xFFF2DC,
    sunIntensity: 1.60,
    hemiSkyColor: 0xCBE0EA,
    hemiGroundColor: 0x8A7862,
    hemiIntensity: 0.46,
    ambientColor: 0xEAE3D8,
    ambientIntensity: 0.16,
    fogColor: 0xCEE0EC,
    fogNear: 175,
    fogFar: 500,
    exposure: 1.22,
    envIntensity: 0.52,
    bloomStrength: 0.14,
    skyTurbidity: 2.4,
    skyRayleigh: 1.15,
    skyMieCoefficient: 0.0022,
    skyMieDirectionalG: 0.76,
    starOpacity: 0.0,
    tint2DColor: 0xFFFFFF,
    tint2DAlpha: 0.0,
  },
  {
    minute: 780, // Midday (13:00)
    sunColor: 0xFFF7EA,
    sunIntensity: 1.70,
    hemiSkyColor: 0xD2E6F2,
    hemiGroundColor: 0x94806A,
    hemiIntensity: 0.48,
    ambientColor: 0xF1ECE3,
    ambientIntensity: 0.16,
    fogColor: 0xD4E5F0,
    fogNear: 185,
    fogFar: 520,
    exposure: 1.22,
    envIntensity: 0.54,
    bloomStrength: 0.14,
    skyTurbidity: 2.0,
    skyRayleigh: 0.95,
    skyMieCoefficient: 0.0018,
    skyMieDirectionalG: 0.74,
    starOpacity: 0.0,
    tint2DColor: 0xFFFFFF,
    tint2DAlpha: 0.0,
  },
  {
    minute: 1025, // Golden Hour (17:05)
    sunColor: 0xFFBC74,
    sunIntensity: 1.44,
    hemiSkyColor: 0xF5CCA2,
    hemiGroundColor: 0x6A5442,
    hemiIntensity: 0.48,
    ambientColor: 0xD4B094,
    ambientIntensity: 0.20,
    fogColor: 0xE5BC92,
    fogNear: 165,
    fogFar: 470,
    exposure: 1.18,
    envIntensity: 0.48,
    bloomStrength: 0.16,
    skyTurbidity: 5.2,
    skyRayleigh: 1.85,
    skyMieCoefficient: 0.0045,
    skyMieDirectionalG: 0.80,
    starOpacity: 0.0,
    tint2DColor: 0xF59E56,
    tint2DAlpha: 0.12,
  },
  {
    minute: 1115, // Sunset (18:35)
    sunColor: 0xFF7F58,
    sunIntensity: 0.92,
    hemiSkyColor: 0xB87792,
    hemiGroundColor: 0x352831,
    hemiIntensity: 0.46,
    ambientColor: 0x6F5472,
    ambientIntensity: 0.27,
    fogColor: 0x9C6B7C,
    fogNear: 155,
    fogFar: 440,
    exposure: 1.10,
    envIntensity: 0.40,
    bloomStrength: 0.18,
    skyTurbidity: 6.4,
    skyRayleigh: 2.45,
    skyMieCoefficient: 0.006,
    skyMieDirectionalG: 0.82,
    starOpacity: 0.36,
    tint2DColor: 0x9A4866,
    tint2DAlpha: 0.22,
  },
  {
    minute: 1190, // Dusk to Night transition (19:50)
    sunColor: 0x7096DE,
    sunIntensity: 0.20,
    hemiSkyColor: 0x1B2B50,
    hemiGroundColor: 0x0E0D14,
    hemiIntensity: 0.19,
    ambientColor: 0x1D2C4D,
    ambientIntensity: 0.12,
    fogColor: 0x0E1526,
    fogNear: 140,
    fogFar: 400,
    exposure: 0.98,
    envIntensity: 0.16,
    bloomStrength: 0.22,
    skyTurbidity: 1.8,
    skyRayleigh: 0.30,
    skyMieCoefficient: 0.0015,
    skyMieDirectionalG: 0.64,
    starOpacity: 0.90,
    tint2DColor: 0x0C152B,
    tint2DAlpha: 0.40,
  },
  {
    minute: 1440,
    sunColor: 0x7096DE,
    sunIntensity: 0.18,
    hemiSkyColor: 0x162547,
    hemiGroundColor: 0x0C0B10,
    hemiIntensity: 0.16,
    ambientColor: 0x182542,
    ambientIntensity: 0.10,
    fogColor: 0x0B101D,
    fogNear: 140,
    fogFar: 400,
    exposure: 0.96,
    envIntensity: 0.14,
    bloomStrength: 0.22,
    skyTurbidity: 1.6,
    skyRayleigh: 0.22,
    skyMieCoefficient: 0.0012,
    skyMieDirectionalG: 0.62,
    starOpacity: 0.96,
    tint2DColor: 0x0A1224,
    tint2DAlpha: 0.44,
  },
];

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHex(c1: number, c2: number, t: number): number {
  const r1 = (c1 >> 16) & 255;
  const g1 = (c1 >> 8) & 255;
  const b1 = c1 & 255;
  const r2 = (c2 >> 16) & 255;
  const g2 = (c2 >> 8) & 255;
  const b2 = c2 & 255;
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return (r << 16) | (g << 8) | b;
}

function smoothstepEnv(e0: number, e1: number, x: number): number {
  const u = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
  return u * u * (3 - 2 * u);
}

/**
 * Evaluate continuous physically-inspired atmosphere, sun/moon position, fog,
 * tone-mapping exposure, and 2D tint across a full 24h cycle (`0..1440` minutes).
 */
export function evaluateEnvironmentAtTime(minutesOfDay: number): DynamicEnvironmentState {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  let k0 = ENV_KEYFRAMES[0];
  let k1 = ENV_KEYFRAMES[ENV_KEYFRAMES.length - 1];
  for (let i = 0; i < ENV_KEYFRAMES.length - 1; i++) {
    if (m >= ENV_KEYFRAMES[i].minute && m <= ENV_KEYFRAMES[i + 1].minute) {
      k0 = ENV_KEYFRAMES[i];
      k1 = ENV_KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(1e-4, k1.minute - k0.minute);
  const u = (m - k0.minute) / span;
  const t = u * u * (3 - 2 * u);

  // Sky sun vector: elevation peaks at 12:30 (750), drops negative at night
  const dayStart = 360;  // 06:00
  const dayEnd = 1125;   // 18:45
  const dayFrac = (m - dayStart) / (dayEnd - dayStart);
  const rawElevDeg = dayFrac >= 0 && dayFrac <= 1
    ? Math.sin(dayFrac * Math.PI) * 60 + 2
    : -Math.abs(Math.sin(((m < dayStart ? m + 1440 : m) - dayEnd) / (1440 - (dayEnd - dayStart)) * Math.PI)) * 18 - 3;
  const azimDeg = 82 + Math.max(-0.15, Math.min(1.15, dayFrac)) * 184;

  const phi = ((90 - rawElevDeg) * Math.PI) / 180;
  const theta = (azimDeg * Math.PI) / 180;
  const skyX = Math.sin(phi) * Math.sin(theta) * 400;
  const skyY = Math.cos(phi) * 400;
  const skyZ = Math.sin(phi) * Math.cos(theta) * 400;

  // Directional light follows sun by day and hands off smoothly to high moon angle at night
  const nightFactor = m < 720
    ? 1 - smoothstepEnv(315, 415, m)
    : smoothstepEnv(1065, 1175, m);
  const dawnBell = Math.exp(-Math.pow((m - 375) / 55, 2));
  const duskBell = Math.exp(-Math.pow((m - 1110) / 55, 2));
  const duskFactor = Math.max(0, Math.min(1, dawnBell + duskBell));

  const dayLightDirX = Math.sin(phi) * Math.sin(theta) * 78;
  const dayLightDirY = Math.max(16, Math.cos(phi) * 78);
  const dayLightDirZ = Math.sin(phi) * Math.cos(theta) * 78;
  const moonX = -38;
  const moonY = 52;
  const moonZ = 30;
  const sunDirection: [number, number, number] = [
    lerpNum(dayLightDirX, moonX, nightFactor),
    lerpNum(dayLightDirY, moonY, nightFactor),
    lerpNum(dayLightDirZ, moonZ, nightFactor),
  ];

  const fogColor = lerpHex(k0.fogColor, k1.fogColor, t);
  const bgColor = `#${fogColor.toString(16).padStart(6, '0')}`;

  return {
    minutesOfDay: m,
    nightFactor,
    duskFactor,
    sunDirection,
    skySunPosition: [skyX, skyY, skyZ],
    sunColor: lerpHex(k0.sunColor, k1.sunColor, t),
    sunIntensity: lerpNum(k0.sunIntensity, k1.sunIntensity, t),
    hemiSkyColor: lerpHex(k0.hemiSkyColor, k1.hemiSkyColor, t),
    hemiGroundColor: lerpHex(k0.hemiGroundColor, k1.hemiGroundColor, t),
    hemiIntensity: lerpNum(k0.hemiIntensity, k1.hemiIntensity, t),
    ambientColor: lerpHex(k0.ambientColor, k1.ambientColor, t),
    ambientIntensity: lerpNum(k0.ambientIntensity, k1.ambientIntensity, t),
    fogColor,
    fogNear: lerpNum(k0.fogNear, k1.fogNear, t),
    fogFar: lerpNum(k0.fogFar, k1.fogFar, t),
    exposure: lerpNum(k0.exposure, k1.exposure, t),
    envIntensity: lerpNum(k0.envIntensity, k1.envIntensity, t),
    bloomStrength: lerpNum(k0.bloomStrength, k1.bloomStrength, t),
    skyTurbidity: lerpNum(k0.skyTurbidity, k1.skyTurbidity, t),
    skyRayleigh: lerpNum(k0.skyRayleigh, k1.skyRayleigh, t),
    skyMieCoefficient: lerpNum(k0.skyMieCoefficient, k1.skyMieCoefficient, t),
    skyMieDirectionalG: lerpNum(k0.skyMieDirectionalG, k1.skyMieDirectionalG, t),
    starOpacity: lerpNum(k0.starOpacity, k1.starOpacity, t),
    ambientTint2D: {
      color: lerpHex(k0.tint2DColor, k1.tint2DColor, t),
      alpha: lerpNum(k0.tint2DAlpha, k1.tint2DAlpha, t),
      bgColor: nightFactor > 0.6 ? '#0e1422' : bgColor,
    },
  };
}
