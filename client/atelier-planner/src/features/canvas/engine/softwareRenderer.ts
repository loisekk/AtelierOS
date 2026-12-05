let cachedSoftwareRenderer: boolean | null = null;

const SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|software|microsoft basic/i;

/**
 * Detects CPU software WebGL drivers (SwiftShader, llvmpipe, Microsoft Basic) once and caches
 * the result so secondary views (e.g. Phaser 2D) do not allocate extra WebGL contexts.
 */
export function detectSoftwareWebGL(glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (cachedSoftwareRenderer !== null) return cachedSoftwareRenderer;

  let ownsProbe = false;
  let gl = glCtx ?? null;
  if (!gl && typeof document !== 'undefined') {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    gl = (probe.getContext('webgl2') ?? probe.getContext('webgl')) as WebGLRenderingContext | null;
    ownsProbe = gl !== null;
  }

  if (!gl) {
    cachedSoftwareRenderer = false;
    return false;
  }

  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '') : '';
  const baseRenderer = String(gl.getParameter(gl.RENDERER) ?? '');
  cachedSoftwareRenderer = SOFTWARE_RENDERER_PATTERN.test(`${unmasked} ${baseRenderer}`);

  if (ownsProbe) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return cachedSoftwareRenderer;
}

const INTEGRATED_GPU_PATTERN = /(intel.*(?:uhd|iris|hd graphics)|radeon\(tm\) graphics|vega\s*\d|mali|adreno)/i;
const DISCRETE_GPU_PATTERN = /(nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|arc\s+a\d)/i;

/** Detects lower-bandwidth integrated GPUs so Balanced tier adapts fillrate/shadows gracefully. */
export function detectIntegratedWebGL(glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!glCtx || detectSoftwareWebGL(glCtx)) return false;
  const dbg = glCtx.getExtension('WEBGL_debug_renderer_info');
  const unmasked = dbg ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '') : '';
  const desc = `${unmasked} ${String(glCtx.getParameter(glCtx.RENDERER) ?? '')}`;
  if (DISCRETE_GPU_PATTERN.test(desc)) return false;
  return INTEGRATED_GPU_PATTERN.test(desc);
}
