let cachedWebGLSupport: boolean | null = null;

/**
 * Safely checks whether the current browser environment can create a WebGL
 * context without throwing or leaking a probe context.
 */
export function supportsWebGL(): boolean {
  if (cachedWebGLSupport !== null) return cachedWebGLSupport;
  if (typeof window === "undefined" || typeof document === "undefined") {
    cachedWebGLSupport = false;
    return false;
  }
  if (typeof WebGL2RenderingContext === "undefined" && typeof WebGLRenderingContext === "undefined") {
    cachedWebGLSupport = false;
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    // Three.js needs WebGL 2. A software fallback can starve the whole console.
    const gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) {
      cachedWebGLSupport = false;
      return false;
    }
    try {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      cachedWebGLSupport = !/swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver/i.test(renderer);
      return cachedWebGLSupport;
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}
