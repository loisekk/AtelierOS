import type { QualityTier } from '../../simulation/qualitySettings';

export type GpuClass = 'software' | 'integrated' | 'discrete' | 'unknown';

export interface HardwareCapabilityProfile {
  gpuClass: GpuClass;
  isSoftwareRenderer: boolean;
  isIntegratedGpu: boolean;
  renderer: string;
  vendor: string;
  isWebGL2: boolean;
  maxTextureSize: number;
  maxRenderbufferSize: number;
  maxVertexTextureUnits: number;
  maxSamples: number;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  preferAntialias: boolean;
  recommendedTier: QualityTier;
}

const SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|softpipe|software|microsoft basic/i;
const DISCRETE_GPU_PATTERN = /(nvidia|geforce|rtx|gtx|quadro|radeon(?:\(tm\)|®)?\s+rx|radeon(?:\(tm\)|®)?\s+pro|rx\s+\d{3,4}|arc\s+[ab]\d{3})/i;
const INTEGRATED_GPU_PATTERN =
  /(intel.*(?:uhd|iris|hd graphics|graphics(?!.*arc\s+[ab]\d))|radeon(?:\(tm\)|®)?\s*graphics|amd\s+radeon(?:\(tm\)|®)?\s+graphics|vega\s*\d+|radeon(?:\(tm\)|®)?\s+(?:610m|660m|680m|740m|760m|780m|880m|890m)|renoir|cezanne|rembrandt|phoenix|hawk\s*point|apple\s+gpu|mali|adreno)/i;
const HIGH_PERF_IGPU_PATTERN =
  /(iris(?:\(r\)|®)?\s*(?:xe|plus)|radeon(?:\(tm\)|®)?\s+(?:680m|760m|780m|880m|890m)|arc\s*(?:\(tm\)|®)?\s*graphics|apple\s+m\d)/i;

let cachedSoftwareRenderer: boolean | null = null;
let cachedProfile: HardwareCapabilityProfile | null = null;

function readSafeWebGLInt(gl: WebGLRenderingContext | WebGL2RenderingContext, pname: number, fallback: number): number {
  try {
    const val = Number(gl.getParameter(pname));
    return Number.isFinite(val) && val > 0 ? val : fallback;
  } catch {
    return fallback;
  }
}

export function classifyHardwareCapabilitiesFromSignals(signals: {
  renderer: string;
  vendor: string;
  isWebGL2: boolean;
  maxTextureSize: number;
  maxRenderbufferSize: number;
  maxVertexTextureUnits: number;
  maxSamples: number;
  hardwareConcurrency?: number;
  deviceMemoryGb?: number | null;
}): HardwareCapabilityProfile {
  const desc = `${signals.renderer} ${signals.vendor}`.trim();
  const cores = Math.max(1, Math.round(signals.hardwareConcurrency ?? 4));
  const memGb = signals.deviceMemoryGb ?? null;

  const hasKnownHardwareVendor =
    DISCRETE_GPU_PATTERN.test(desc) ||
    INTEGRATED_GPU_PATTERN.test(desc) ||
    /(intel|nvidia|geforce|amd|radeon|apple)/i.test(desc);

  const isSoftware =
    SOFTWARE_RENDERER_PATTERN.test(desc) ||
    signals.maxTextureSize === 0 ||
    (!hasKnownHardwareVendor && !signals.isWebGL2 && signals.maxTextureSize <= 4096);

  const isDiscrete =
    !isSoftware &&
    DISCRETE_GPU_PATTERN.test(desc);

  const isIntegrated =
    !isSoftware &&
    !isDiscrete &&
    (INTEGRATED_GPU_PATTERN.test(desc) || (signals.renderer !== '' && signals.maxVertexTextureUnits < 32));

  let gpuClass: GpuClass = 'unknown';
  if (isSoftware) gpuClass = 'software';
  else if (isDiscrete) gpuClass = 'discrete';
  else if (isIntegrated) gpuClass = 'integrated';

  let recommendedTier: QualityTier;
  if (isSoftware || signals.maxTextureSize < 4096 || !signals.isWebGL2) {
    recommendedTier = 'eco';
  } else if (gpuClass === 'integrated') {
    recommendedTier = HIGH_PERF_IGPU_PATTERN.test(desc) && cores >= 8 && (memGb === null || memGb >= 8)
      ? 'balanced'
      : 'eco';
  } else if (gpuClass === 'discrete') {
    recommendedTier = signals.maxSamples >= 4 && signals.maxTextureSize >= 16384
      ? 'high'
      : 'balanced';
  } else {
    // Unknown / masked renderer string: start safely without requiring a dedicated GPU
    recommendedTier = signals.maxTextureSize >= 8192 && cores >= 6 ? 'balanced' : 'eco';
  }

  return {
    gpuClass,
    isSoftwareRenderer: isSoftware,
    isIntegratedGpu: gpuClass === 'integrated',
    renderer: signals.renderer || 'WebGL',
    vendor: signals.vendor || 'Unknown',
    isWebGL2: signals.isWebGL2,
    maxTextureSize: signals.maxTextureSize,
    maxRenderbufferSize: signals.maxRenderbufferSize,
    maxVertexTextureUnits: signals.maxVertexTextureUnits,
    maxSamples: signals.maxSamples,
    hardwareConcurrency: cores,
    deviceMemoryGb: memGb,
    // Hardware MSAA carries steep fillrate overhead on integrated tile GPUs; enable by default on capable discrete GPUs.
    preferAntialias: gpuClass === 'discrete' && signals.isWebGL2 && signals.maxSamples >= 4,
    recommendedTier,
  };
}

function openProbeContext(): { gl: WebGLRenderingContext | WebGL2RenderingContext | null; ownsProbe: boolean } {
  if (typeof document === 'undefined') return { gl: null, ownsProbe: false };
  const probe = document.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  const gl =
    (probe.getContext('webgl2', { powerPreference: 'high-performance' }) ??
      probe.getContext('webgl', { powerPreference: 'high-performance' }) ??
      probe.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
  return { gl, ownsProbe: gl !== null };
}

export function detectHardwareCapabilities(
  glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null,
): HardwareCapabilityProfile {
  if (!glCtx && cachedProfile) return cachedProfile;

  let gl = glCtx ?? null;
  let ownsProbe = false;
  if (!gl) {
    const probed = openProbeContext();
    gl = probed.gl;
    ownsProbe = probed.ownsProbe;
  }

  if (!gl) {
    const fallback = classifyHardwareCapabilitiesFromSignals({
      renderer: 'Unavailable',
      vendor: 'Unavailable',
      isWebGL2: false,
      maxTextureSize: 0,
      maxRenderbufferSize: 0,
      maxVertexTextureUnits: 0,
      maxSamples: 0,
      hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4,
      deviceMemoryGb: typeof navigator !== 'undefined' ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null) : null,
    });
    cachedProfile = fallback;
    cachedSoftwareRenderer = fallback.isSoftwareRenderer;
    return fallback;
  }

  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const unmaskedRenderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '') : '';
  const unmaskedVendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) ?? '') : '';
  const renderer = unmaskedRenderer || String(gl.getParameter(gl.RENDERER) ?? '');
  const vendor = unmaskedVendor || String(gl.getParameter(gl.VENDOR) ?? '');
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const maxTextureSize = readSafeWebGLInt(gl, gl.MAX_TEXTURE_SIZE, 4096);
  const maxRenderbufferSize = readSafeWebGLInt(gl, gl.MAX_RENDERBUFFER_SIZE, 4096);
  const maxVertexTextureUnits = readSafeWebGLInt(gl, gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS, 8);
  const maxSamples = isWebGL2 ? readSafeWebGLInt(gl, (gl as WebGL2RenderingContext).MAX_SAMPLES, 0) : 0;

  if (ownsProbe) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  const profile = classifyHardwareCapabilitiesFromSignals({
    renderer,
    vendor,
    isWebGL2,
    maxTextureSize,
    maxRenderbufferSize,
    maxVertexTextureUnits,
    maxSamples,
    hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4,
    deviceMemoryGb: typeof navigator !== 'undefined' ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null) : null,
  });

  if (!glCtx) {
    cachedProfile = profile;
    cachedSoftwareRenderer = profile.isSoftwareRenderer;
  }
  return profile;
}

/**
 * Detects CPU software WebGL drivers (SwiftShader, llvmpipe, Microsoft Basic) once and caches
 * the result so secondary views (e.g. Phaser 2D) do not allocate extra WebGL contexts.
 */
export function detectSoftwareWebGL(glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!glCtx && cachedSoftwareRenderer !== null) return cachedSoftwareRenderer;
  return detectHardwareCapabilities(glCtx).isSoftwareRenderer;
}

/** Detects lower-bandwidth integrated GPUs so Balanced/Eco tiers adapt fillrate/shadows gracefully. */
export function detectIntegratedWebGL(glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  return detectHardwareCapabilities(glCtx).isIntegratedGpu;
}
