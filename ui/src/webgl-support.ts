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
    const gl =
      canvas.getContext("webgl2", { alpha: true, antialias: true }) ??
      canvas.getContext("webgl", { alpha: true, antialias: true });
    if (!gl) {
      cachedWebGLSupport = false;
      return false;
    }
    const loseContext = (gl as WebGLRenderingContext).getExtension?.("WEBGL_lose_context");
    loseContext?.loseContext();
    cachedWebGLSupport = true;
    return true;
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}
