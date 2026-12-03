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
