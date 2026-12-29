// WebGL renderer and conservative capability-based default selection.
import * as THREE from "three";
import { inspectCapabilities, tierFor, GRAPHICS_PRESETS } from "./settings.js";

export function detectTier(override) {
  const q = override || new URLSearchParams(globalThis.location?.search || "").get("q");
  if (q === "low" || q === "mid" || q === "high") return q;
  let gl = null;
  try { gl = globalThis.document?.createElement("canvas").getContext("webgl2"); } catch { /* no canvas */ }
  const name = gl ? inspectCapabilities(gl).recommended : "performance";
  try { gl?.getExtension("WEBGL_lose_context")?.loseContext(); } catch { /* optional */ }
  return tierFor(GRAPHICS_PRESETS[name]);
}

// Use physical pixels but bound total attachment area and edge length. The
// displayed percentage can therefore be capped on large/high-DPR displays.
export function safePixelRatio(width, height, nativeDpr, scale, maxSize = 4096) {
  const w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
  const dpr = Math.max(0.1, Number(nativeDpr) || 1), factor = Math.max(0.1, Number(scale) || 1);
  const edge = Math.max(1, Number(maxSize) || 4096);
  return Math.max(0.01, Math.min(dpr * factor, 2.5, Math.sqrt(4000000 / (w * h)), edge / w, edge / h));
}

export function createRenderer(canvas, tier, { softShadows = false, renderScale = null, antialias = null } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: antialias === null ? tier !== "low" : !!antialias,
    powerPreference: "high-performance",
    stencil: false,
    depth: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = softShadows ? THREE.BasicShadowMap : THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.setClearColor(0x0b0e12, 1);
  const gl = renderer.getContext();
  let maxSize = renderer.capabilities.maxTextureSize || 4096;
  try { maxSize = Math.min(maxSize, Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || maxSize); } catch { /* keep texture limit */ }

  function resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const native = window.devicePixelRatio || 1;
    // Diagnostic ?q links keep the pre-existing tier caps.
    const dpr = renderScale === null
      ? Math.min(native, tier === "high" ? 2 : tier === "mid" ? 1.5 : 1)
      : safePixelRatio(w, h, native, renderScale, maxSize);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    return { w, h, dpr };
  }

  const size = resize();
  window.addEventListener("resize", resize);
  return { renderer, size, resize };
}
