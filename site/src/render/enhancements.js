// Owns generated surface maps, tyre particles, and the reflection probes.
import { FX } from "./fx.js";
import { textureAnisotropy } from "./settings.js";
import { tuneVehicleTextures } from "./texture-quality.js";
import { createSurfaceMaps } from "./surface-maps.js";
import { createScannedAsphalt } from "./asphalt-scan.js";
import { createSplatMaps } from "./splat.js";
import { createParticles } from "./particles.js";
import { createSmoke } from "./smoke.js";
import { createCarReflection } from "./car-reflection.js";
import { createRoadReflection } from "./reflection.js";
import { createLakeReflection } from "./lake-reflection.js";

// Scales are relative to the actual main drawing buffer rather than CSS pixels.
// Capture limits prevent unexpectedly large HDR/MSAA allocations on phones.
export const REFLECTION_QUALITY = Object.freeze({
  low: { road: { scale: 0.5, physicalPixels: true, maxSize: 640, samples: 0 },
    lake: { scale: 0.3, physicalPixels: true, maxSize: 640 }, cubeSize: 32, stillInterval: 3 },
  medium: { road: { scale: 0.7, physicalPixels: true, maxSize: 1024, samples: 0 },
    lake: { scale: 0.45, physicalPixels: true, maxSize: 720 }, cubeSize: 64, stillInterval: 2 },
  high: { road: { scale: 0.9, physicalPixels: true, maxSize: 1536, samples: 2 },
    lake: { scale: 0.6, physicalPixels: true, maxSize: 1024 }, cubeSize: 128, stillInterval: 2 },
  ultra: { road: { scale: 1, physicalPixels: true, maxSize: 2048, samples: 2 },
    lake: { scale: 0.8, physicalPixels: true, maxSize: 1536, samples: 2 }, cubeSize: 256, stillInterval: 1 },
});

export function createGraphics({ renderer, scene, camera, tier, bits, seed, assetRoad = true,
  textureQuality = null, reflectionQuality = null }) {
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const anisotropy = textureQuality ? textureAnisotropy(textureQuality, maxAnisotropy) : Math.max(1, Math.min(8, maxAnisotropy || 1));
  const textureTier = textureQuality ? (["high", "ultra"].includes(textureQuality) ? "high" : "low") : tier;
  const profile = reflectionQuality ? REFLECTION_QUALITY[reflectionQuality] : null;
  const terrainMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 41, anisotropy, kind: "terrain" }) : null;
  const asphaltMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 73, anisotropy, kind: "asphalt" }) : null;
  const splatMaps = bits & FX.MATERIALS ? createSplatMaps({ seed: seed + 127, anisotropy }) : null;
  const particles = bits & FX.PARTICLES ? createParticles({ scene, tier, seed: seed + 97 }) : null;
  const smoke = bits & FX.PARTICLES ? createSmoke({ scene, tier, seed: seed + 149 }) : null;
  const carReflection = bits & FX.REFLECTION ? createCarReflection({ renderer, scene, tier,
    sizeOverride: profile?.cubeSize || null }) : null;
  let reflection = null, lakeReflection = null, asphaltScan = null;
  function resize() { particles?.resize(window.innerHeight, renderer.getPixelRatio()); }
  if (particles) { resize(); window.addEventListener("resize", resize); }
  return {
    terrainMaps, asphaltMaps, splatMaps, particles, smoke, carReflection, anisotropy, textureTier,
    get asphaltScan() { return asphaltScan; },
    get reflection() { return reflection; },
    get lakeReflection() { return lakeReflection; },
    attachRoad(road, { sampleHeight = null } = {}) {
      reflection?.dispose();
      asphaltScan?.dispose();
      reflection = null; asphaltScan = null;
      if ((bits & FX.REFLECTION) && road) reflection = createRoadReflection({ renderer, scene, camera, road, tier,
        captureOptions: profile?.road || {}, stillInterval: profile?.stillInterval || 1, sampleHeight });
      if (assetRoad && asphaltMaps && road) asphaltScan = createScannedAsphalt({
        material: road.material, tier: textureTier, anisotropy, wet: !!(bits & FX.WET),
      });
    },
    attachWater(water) {
      lakeReflection?.dispose();
      lakeReflection = bits & FX.REFLECTION ? createLakeReflection({ renderer, scene, camera, water, tier,
        captureOptions: profile?.lake || null }) : null;
    },
    attachVehicle(assembly) {
      tuneVehicleTextures(assembly?.group, anisotropy);
      carReflection?.attach(assembly);
    },
    update(dt, car) { particles?.update(dt, car); smoke?.update(dt, car); },
    renderReflection(car) { reflection?.render(car); lakeReflection?.render(); carReflection?.render(car); },
    dispose() {
      window.removeEventListener("resize", resize);
      reflection?.dispose(); lakeReflection?.dispose(); carReflection?.dispose(); particles?.dispose(); smoke?.dispose();
      asphaltScan?.dispose(); terrainMaps?.dispose(); asphaltMaps?.dispose(); splatMaps?.dispose();
    },
  };
}
