// Owns generated surface maps, tyre particles, and the road reflection probe.
import { FX } from "./fx.js";
import { createSurfaceMaps } from "./surface-maps.js";
import { createSplatMaps } from "./splat.js";
import { createParticles } from "./particles.js";
import { createSmoke } from "./smoke.js";
import { createCarReflection } from "./car-reflection.js";
import { createRoadReflection } from "./reflection.js";
import { createLakeReflection } from "./lake-reflection.js";

export function createGraphics({ renderer, scene, camera, tier, bits, seed }) {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const terrainMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 41, anisotropy, kind: "terrain" }) : null;
  const asphaltMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 73, anisotropy, kind: "asphalt" }) : null;
  const splatMaps = bits & FX.MATERIALS ? createSplatMaps({ seed: seed + 127, anisotropy }) : null;
  const particles = bits & FX.PARTICLES ? createParticles({ scene, tier, seed: seed + 97 }) : null;
  const smoke = bits & FX.PARTICLES ? createSmoke({ scene, tier, seed: seed + 149 }) : null;
  const carReflection = bits & FX.REFLECTION ? createCarReflection({ renderer, scene, tier }) : null;
  let reflection = null, lakeReflection = null;
  function resize() { particles?.resize(window.innerHeight, renderer.getPixelRatio()); }
  if (particles) { resize(); window.addEventListener("resize", resize); }
  return {
    terrainMaps, asphaltMaps, splatMaps, particles, smoke, carReflection,
    get reflection() { return reflection; },
    get lakeReflection() { return lakeReflection; },
    attachRoad(road) {
      reflection?.dispose();
      reflection = null;
      if ((bits & FX.REFLECTION) && road) reflection = createRoadReflection({ renderer, scene, camera, road, tier });
    },
    attachWater(water) {
      lakeReflection?.dispose();
      lakeReflection = bits & FX.REFLECTION ? createLakeReflection({ renderer, scene, camera, water, tier }) : null;
    },
    attachVehicle(assembly) { carReflection?.attach(assembly); },
    update(dt, car) { particles?.update(dt, car); smoke?.update(dt, car); },
    renderReflection(car) { reflection?.render(car); lakeReflection?.render(); carReflection?.render(car); },
    dispose() {
      window.removeEventListener("resize", resize);
      reflection?.dispose(); lakeReflection?.dispose(); carReflection?.dispose(); particles?.dispose(); smoke?.dispose(); terrainMaps?.dispose(); asphaltMaps?.dispose(); splatMaps?.dispose();
    },
  };
}
