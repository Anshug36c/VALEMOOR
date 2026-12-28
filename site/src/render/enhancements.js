// Owns generated surface maps, tyre particles, and the road reflection probe.
import { FX } from "./fx.js";
import { createSurfaceMaps } from "./surface-maps.js";
import { createSplatMaps } from "./splat.js";
import { createParticles } from "./particles.js";
import { createRoadReflection } from "./reflection.js";

export function createGraphics({ renderer, scene, camera, tier, bits, seed }) {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const terrainMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 41, anisotropy, kind: "terrain" }) : null;
  const asphaltMaps = bits & FX.MATERIALS
    ? createSurfaceMaps({ seed: seed + 73, anisotropy, kind: "asphalt" }) : null;
  const splatMaps = bits & FX.MATERIALS ? createSplatMaps({ seed: seed + 127, anisotropy }) : null;
  const particles = bits & FX.PARTICLES ? createParticles({ scene, tier, seed: seed + 97 }) : null;
  let reflection = null;
  function resize() { particles?.resize(window.innerHeight, renderer.getPixelRatio()); }
  if (particles) { resize(); window.addEventListener("resize", resize); }
  return {
    terrainMaps, asphaltMaps, splatMaps, particles,
    get reflection() { return reflection; },
    attachRoad(road) {
      reflection?.dispose();
      reflection = null;
      if ((bits & FX.REFLECTION) && road) reflection = createRoadReflection({ renderer, scene, camera, road, tier });
    },
    update(dt, car) { particles?.update(dt, car); },
    renderReflection(car) { reflection?.render(car); },
    dispose() {
      window.removeEventListener("resize", resize);
      reflection?.dispose(); particles?.dispose(); terrainMaps?.dispose(); asphaltMaps?.dispose(); splatMaps?.dispose();
    },
  };
}
