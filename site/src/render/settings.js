// Graphics preferences are deliberately separate from the vehicle/economy save.
// A named preset is immutable; editing a field produces a validated custom set.
import { ALL_FX, FX } from "./fx.js";

export const GRAPHICS_KEY = "valemoor.graphics.v1";
export const GRAPHICS_FIELDS = Object.freeze({
  resolution: { label: "Render resolution", options: [
    ["0.65", "65% of native"], ["0.8", "80% of native"],
    ["1", "100% of native"], ["1.2", "120% supersampling"],
  ] },
  textures: { label: "Texture quality", options: [
    ["low", "Low · 1K / 1×"], ["medium", "Medium · 1K / 4×"],
    ["high", "High · 2K / 8×"], ["ultra", "Ultra · 2K / 16×"],
  ] },
  shadows: { label: "Shadows", options: [
    ["low", "Low · single 1K"], ["medium", "Medium · single 1.5K"],
    ["high", "High · cascaded 2K"], ["ultra", "Ultra · cascaded 3K"],
  ] },
  reflections: { label: "Reflections", options: [
    ["low", "Low · half resolution"], ["medium", "Medium"],
    ["high", "High · 90%"], ["ultra", "Ultra · 100%"],
  ] },
  antiAliasing: { label: "Anti-aliasing", options: [
    ["off", "Off"], ["2x", "2× MSAA"], ["4x", "4× MSAA"],
  ] },
  vegetation: { label: "Vegetation", options: [
    ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["ultra", "Ultra"],
  ] },
  viewDistance: { label: "View distance", options: [
    ["standard", "Standard"], ["far", "Far"], ["extended", "Extended"],
  ] },
  postProcessing: { label: "Post-processing", options: [
    ["light", "Light · bloom + colour"],
    ["standard", "Standard · AO + haze"],
    ["full", "Full · motion + AO"],
  ] },
});

export const GRAPHICS_PRESETS = Object.freeze({
  performance: Object.freeze({ resolution: "0.8", textures: "medium", shadows: "low", reflections: "low",
    antiAliasing: "2x", vegetation: "low", viewDistance: "standard", postProcessing: "light" }),
  balanced: Object.freeze({ resolution: "1", textures: "medium", shadows: "medium", reflections: "medium",
    antiAliasing: "2x", vegetation: "medium", viewDistance: "far", postProcessing: "standard" }),
  high: Object.freeze({ resolution: "1", textures: "high", shadows: "high", reflections: "high",
    antiAliasing: "4x", vegetation: "high", viewDistance: "extended", postProcessing: "full" }),
  ultra: Object.freeze({ resolution: "1.2", textures: "ultra", shadows: "ultra", reflections: "ultra",
    antiAliasing: "4x", vegetation: "ultra", viewDistance: "extended", postProcessing: "full" }),
});
export const PRESET_LABELS = Object.freeze({ performance: "Performance", balanced: "Balanced", high: "High", ultra: "Ultra" });

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export function sanitizeValues(values, fallback = GRAPHICS_PRESETS.balanced) {
  const result = {};
  for (const [name, field] of Object.entries(GRAPHICS_FIELDS)) {
    const value = values?.[name];
    result[name] = field.options.some(([id]) => id === value) ? value : fallback[name];
  }
  return result;
}

/** Conservative capability heuristic, not a benchmark or a guarantee of FPS. */
export function recommendPreset({ software = false, mobile = false, cores = 0, memory = 0,
  nativePixels = 0, maxTextureSize = 0 } = {}) {
  if (software || (maxTextureSize > 0 && maxTextureSize < 2048)) return "performance";
  // Device memory is absent on many browsers. Treat unknown memory as modest,
  // especially on phones; do not infer a high-end GPU from CPU count alone.
  const cpu = Number.isFinite(cores) && cores > 0 ? cores : 4;
  const mem = Number.isFinite(memory) && memory > 0 ? memory : 4;
  if (mobile) return cpu >= 8 && mem >= 6 && nativePixels <= 4.2e6 ? "balanced" : "performance";
  if (cpu >= 8 && mem >= 8 && nativePixels > 0 && nativePixels <= 4.2e6) return "high";
  return "balanced";
}

export function inspectCapabilities(gl, win = globalThis.window, nav = globalThis.navigator) {
  let name = "", maxTextureSize = 0;
  try {
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    if (debug) name = String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) || "");
    maxTextureSize = Number(gl?.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
  } catch { /* optional driver information can be unavailable */ }
  const ratio = Number(win?.devicePixelRatio) || 1;
  const nativePixels = Math.max(1, Number(win?.innerWidth) || 1) * Math.max(1, Number(win?.innerHeight) || 1) * ratio * ratio;
  const ua = String(nav?.userAgent || "");
  let coarse = false;
  try { coarse = !!win?.matchMedia?.("(pointer: coarse)")?.matches; } catch { /* optional */ }
  const capabilities = {
    software: /swiftshader|software|llvmpipe|softpipe|basic render/i.test(name),
    mobile: /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (coarse && (nav?.maxTouchPoints || 0) > 0),
    cores: Number(nav?.hardwareConcurrency) || 0,
    memory: Number(nav?.deviceMemory) || 0,
    nativePixels, maxTextureSize,
  };
  return { ...capabilities, recommended: recommendPreset(capabilities) };
}

/** Resolve stored preferences without allowing malformed values into renderers. */
export function resolvePreference(raw, recommended = "balanced") {
  if (!own(GRAPHICS_PRESETS, recommended)) recommended = "balanced";
  const mode = typeof raw?.mode === "string" ? raw.mode : "auto";
  if (mode === "custom") return { mode, values: sanitizeValues(raw.values, GRAPHICS_PRESETS[recommended]) };
  if (own(GRAPHICS_PRESETS, mode)) return { mode, values: { ...GRAPHICS_PRESETS[mode] } };
  return { mode: "auto", values: { ...GRAPHICS_PRESETS[recommended] } };
}
export function loadPreference(storage, recommended) {
  try { return resolvePreference(JSON.parse(storage?.getItem(GRAPHICS_KEY) || "null"), recommended); }
  catch { return resolvePreference(null, recommended); }
}
export function savePreference(storage, selection, recommended) {
  try {
    const valid = resolvePreference(selection, recommended);
    if (!storage || typeof storage.setItem !== "function") return false;
    storage.setItem(GRAPHICS_KEY, JSON.stringify({ version: 1, ...valid }));
    return true;
  } catch { return false; }
}

export function tierFor(values) {
  if (["high", "ultra"].includes(values.vegetation) || ["high", "ultra"].includes(values.shadows) || values.postProcessing === "full") return "high";
  if (values.vegetation === "medium" || values.shadows === "medium" || values.postProcessing === "standard") return "mid";
  return "low";
}
export function effectsFor(values) {
  let bits = FX.BLOOM | FX.POST | FX.WET | FX.GRADE | FX.MATERIALS | FX.REFLECTION | FX.SSS | FX.PARTICLES;
  if (values.postProcessing !== "light") bits |= FX.AO | FX.VOLUMETRIC;
  if (values.postProcessing === "full") bits |= FX.MOTION;
  if (values.shadows === "high" || values.shadows === "ultra") bits |= FX.SOFT_SHADOWS;
  return bits & ALL_FX;
}
export function textureAnisotropy(quality, supported) {
  const requested = { low: 1, medium: 4, high: 8, ultra: 16 }[quality] || 1;
  return Math.max(1, Math.min(requested, Number(supported) || 1));
}
export function aaSamples(value) { return value === "4x" ? 4 : value === "2x" ? 2 : 0; }
export function viewSettings(value) {
  return value === "standard" ? { far: 2600, fog: 0.00085 } :
    value === "far" ? { far: 3600, fog: 0.0007 } : { far: 5200, fog: 0.00065 };
}

// Explicit legacy diagnostic links retain the previous tier/DPR/effect behaviour.
export function legacyPreference(tier) {
  const mode = tier === "low" ? "performance" : tier === "mid" ? "balanced" : "high";
  const values = { ...GRAPHICS_PRESETS[mode], viewDistance: "extended", postProcessing: "full",
    antiAliasing: tier === "low" ? "off" : "4x" };
  return { mode: "custom", values };
}
