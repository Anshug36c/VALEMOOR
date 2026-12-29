// M14 preferences, capability heuristics and filtering are deterministic.
import { GRAPHICS_FIELDS, GRAPHICS_PRESETS, GRAPHICS_KEY, recommendPreset, resolvePreference, loadPreference,
  savePreference, effectsFor, tierFor, textureAnisotropy, aaSamples, viewSettings } from "../src/render/settings.js";
import { explicitFx, FX } from "../src/render/fx.js";
import { safePixelRatio } from "../src/render/renderer.js";
import { tuneVehicleTextures } from "../src/render/texture-quality.js";

export function runGraphicsSettingsSection({ ok, THREE: T }) {
  console.log("\n[20] graphics preferences and sharpness (M14)");
  const fields = Object.keys(GRAPHICS_FIELDS);
  ok(fields.length === 8 && Object.keys(GRAPHICS_PRESETS).length === 4 &&
    Object.values(GRAPHICS_PRESETS).every((p) => fields.every((k) => GRAPHICS_FIELDS[k].options.some(([v]) => p[k] === v))),
    "settings: four complete presets cover all eight valid controls");
  ok(recommendPreset({ software: true, cores: 32, memory: 32, nativePixels: 1000 }) === "performance" &&
    recommendPreset({ mobile: true, cores: 8, memory: 0, nativePixels: 2000000 }) === "performance" &&
    recommendPreset({ mobile: true, cores: 8, memory: 8, nativePixels: 2000000 }) === "balanced" &&
    recommendPreset({ cores: 12, memory: 16, nativePixels: 2000000 }) === "high" &&
    recommendPreset({ cores: 12, memory: 16, nativePixels: 9000000 }) === "balanced",
    "settings: software, unknown-memory phones and large screens get conservative defaults");
  const auto = resolvePreference(null, "performance");
  ok(auto.mode === "auto" && auto.values.resolution === GRAPHICS_PRESETS.performance.resolution &&
    resolvePreference({ mode: "auto" }, "high").values.vegetation === "high",
    "settings: automatic mode re-resolves to the current recommendation");
  const malicious = resolvePreference({ mode: "custom", values: { ...GRAPHICS_PRESETS.high, resolution: "Infinity", shadows: "bad", extra: 9 } }, "balanced");
  ok(malicious.mode === "custom" && malicious.values.resolution === GRAPHICS_PRESETS.balanced.resolution &&
    malicious.values.shadows === "medium" && !("extra" in malicious.values) && malicious.values.reflections === "high",
    "settings: invalid custom values are discarded, valid fields retained");
  const mem = new Map(), storage = { getItem: (key) => mem.get(key), setItem: (key, value) => mem.set(key, value) };
  ok(savePreference(storage, { mode: "ultra", values: GRAPHICS_PRESETS.performance }, "balanced") &&
    loadPreference(storage, "performance").values.reflections === "ultra" && mem.has(GRAPHICS_KEY),
    "settings: named presets persist without being silently modified");
  const custom = { mode: "custom", values: { ...GRAPHICS_PRESETS.high, antiAliasing: "off", textures: "low" } };
  ok(savePreference(storage, custom, "balanced") && loadPreference(storage, "performance").values.antiAliasing === "off" &&
    loadPreference(storage, "performance").values.textures === "low",
    "settings: custom independent fields persist");
  mem.set(GRAPHICS_KEY, "{bad");
  ok(loadPreference(storage, "balanced").mode === "auto" && !savePreference({ setItem() { throw Error("blocked"); } }, custom, "high"),
    "settings: corrupt or blocked storage fails safely");
  const low = effectsFor(GRAPHICS_PRESETS.performance), high = effectsFor(GRAPHICS_PRESETS.high);
  ok(!!(low & FX.WET) && !!(low & FX.REFLECTION) && !!(low & FX.MATERIALS) && !(low & FX.MOTION) &&
    !!(high & FX.MOTION) && !!(high & FX.VOLUMETRIC) && !!(high & FX.SOFT_SHADOWS) && tierFor(GRAPHICS_PRESETS.high) === "high",
    "settings: presets map to actual effect bits and tier");
  ok(explicitFx("?fx=0") === 0 && explicitFx("?fx=4095") === 4095 && explicitFx("?fx=-1") === null && explicitFx("") === null,
    "settings: diagnostic effect mask distinguishes zero, invalid and absent");
  ok(aaSamples("off") === 0 && aaSamples("2x") === 2 && aaSamples("4x") === 4 &&
    textureAnisotropy("ultra", 8) === 8 && textureAnisotropy("medium", 16) === 4 &&
    viewSettings("standard").far < viewSettings("far").far && viewSettings("far").far < viewSettings("extended").far,
    "settings: AA, anisotropy and view distance produce bounded renderer values");
  ok(Math.abs(safePixelRatio(320, 240, 1, 0.8) - 0.8) < 1e-9 &&
    Math.abs(safePixelRatio(1000, 1000, 3, 1, 8192) - 2) < 1e-9 &&
    Math.abs(safePixelRatio(4000, 1000, 2, 1.2, 2048) - 0.512) < 1e-9,
    "settings: native resolution is limited by a four-megapixel and GPU edge budget");

  const smooth = new T.Texture(), palette = new T.Texture(), env = new T.Texture();
  smooth.generateMipmaps = true; smooth.minFilter = T.LinearMipmapLinearFilter; smooth.magFilter = T.LinearFilter;
  palette.generateMipmaps = false; palette.magFilter = T.NearestFilter; palette.minFilter = T.NearestFilter;
  const mat = new T.MeshStandardMaterial({ map: smooth, normalMap: palette, envMap: env });
  const mesh = new T.Mesh(new T.BoxGeometry(), mat), group = new T.Group(); group.add(mesh);
  tuneVehicleTextures(group, 8);
  ok(smooth.anisotropy === 8 && palette.anisotropy === 1 && env.anisotropy === 1 && palette.magFilter === T.NearestFilter,
    "textures: vehicle mipmaps get anisotropy without altering palette or environment maps");
  mesh.geometry.dispose(); mat.dispose(); smooth.dispose(); palette.dispose(); env.dispose();
}
