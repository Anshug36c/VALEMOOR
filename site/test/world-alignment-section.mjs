// Multi-seed road sampling and distant-terrain seam/clearance regressions.
import { buildRoads } from "../src/world/roads.js";
import { configureLakes } from "../src/world/lakes.js";
import { buildHorizonGeometry } from "../src/world/horizon.js";
import { SKIRT_DEPTH } from "../src/world/chunks.js";

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Independent brute-force nearest-road reference for the spatially indexed sampler.
function nearestRoad(road, x, z) {
  let best = 14.5 * 14.5, height = 0;
  for (const [points, closed] of [[road.centreline, true], [road.spurLine, false]]) {
    for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
      const a = points[i], b = points[(i + 1) % points.length], dx = b.x - a.x, dz = b.z - a.z;
      const len = dx * dx + dz * dz;
      if (len < 1e-10) continue;
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len));
      const ex = x - a.x - u * dx, ez = z - a.z - u * dz, d = ex * ex + ez * ez;
      if (d < best) { best = d; height = a.y + u * (b.y - a.y); }
    }
  }
  if (best === 14.5 * 14.5) return null;
  return { distance: Math.sqrt(best), height };
}

// Read the actual triangulated background, rather than the analytic terrain.
export function backgroundSampler(geometry) {
  const p = geometry.getAttribute("position"), idx = geometry.index.array, starts = new Int32Array(150 * 150 + 1);
  starts.fill(-1);
  let previous = -1;
  for (let j = 0; j < idx.length; j += 3) {
    const x = (p.getX(idx[j]) + p.getX(idx[j + 1]) + p.getX(idx[j + 2])) / 3;
    const z = (p.getZ(idx[j]) + p.getZ(idx[j + 1]) + p.getZ(idx[j + 2])) / 3;
    const cx = Math.min(149, Math.max(0, Math.floor((x + 3000) / 40)));
    const cz = Math.min(149, Math.max(0, Math.floor((z + 3000) / 40))), cell = cz * 150 + cx;
    if (cell < previous) throw new Error("unexpected distant terrain triangle ordering");
    if (starts[cell] < 0) starts[cell] = j;
    previous = cell;
  }
  starts[150 * 150] = idx.length;
  if (starts.some((v) => v < 0)) throw new Error("missing distant terrain cell");
  return (x, z) => {
    const cx = Math.min(149, Math.max(0, Math.floor((x + 3000) / 40)));
    const cz = Math.min(149, Math.max(0, Math.floor((z + 3000) / 40)));
    const cell = cz * 150 + cx;
    for (let j = starts[cell]; j < starts[cell + 1]; j += 3) {
      const a = idx[j], b = idx[j + 1], c = idx[j + 2], ax = p.getX(a), az = p.getZ(a);
      const v0x = p.getX(b) - ax, v0z = p.getZ(b) - az, v1x = p.getX(c) - ax, v1z = p.getZ(c) - az;
      const v2x = x - ax, v2z = z - az, det = v0x * v1z - v1x * v0z;
      const u = (v2x * v1z - v1x * v2z) / det, v = (v0x * v2z - v2x * v0z) / det, w = 1 - u - v;
      if (u >= -1e-7 && v >= -1e-7 && w >= -1e-7) return p.getY(a) * w + p.getY(b) * u + p.getY(c) * v;
    }
    throw new Error(`background triangle missing at ${x}, ${z}`);
  };
}

export function runWorldAlignmentSection({ ok, terrain }) {
  console.log("\n[16] road and distant-terrain alignment (M13)");
  let samplerError = 0, spurError = 0, roadMax = -Infinity, waterMax = -Infinity;
  let seamAbove = -Infinity, seamBelow = Infinity, deterministic = true, samples = 0;
  for (const seed of [20261224, 1776, 42]) {
    terrain.initTerrain(seed);
    const road = buildRoads(seed), random = rng(seed ^ 0x53414d50);
    for (const kind of ["Loop", "Spur"]) for (let i = 0; i < 150; i++) {
      const p = road[`sample${kind}`](random()), offset = random() * 40 - 20;
      let x = p.position.x - p.tangent.z * offset, z = p.position.z + p.tangent.x * offset;
      // Exercise points on either side of the sampler's 32 m bucket edges.
      if (i % 6 === 0) x = -3000 + Math.round((x + 3000) / 32) * 32 + (i % 12 ? 1e-6 : -1e-6);
      if (i % 6 === 1) z = -3000 + Math.round((z + 3000) / 32) * 32 + (i % 12 ? 1e-6 : -1e-6);
      const nearest = nearestRoad(road, x, z), base = terrain.baseHeight(x, z);
      let expected = base;
      if (nearest) {
        const q = Math.max(0, Math.min(1, (nearest.distance - 5.5) / 9));
        expected += (nearest.height - expected) * (1 - q * q * (3 - 2 * q));
      }
      samplerError = Math.max(samplerError, Math.abs(terrain.heightAt(x, z) - expected));
      samples++;
    }
    const p = road.sampleSpur(.82).position;
    spurError = Math.max(spurError, Math.abs(terrain.heightAt(p.x, p.z) - p.y));
    const lakes = configureLakes(road, seed), geo = buildHorizonGeometry({ roads: road, lakes });
    const sample = backgroundSampler(geo);
    for (const kind of ["Loop", "Spur"]) for (let i = 0; i <= 3001; i++) {
      const a = road[`sample${kind}`](i / 3001);
      for (const lateral of [-4.2, -2, 0, 2, 4.2]) {
        const x = a.position.x - a.tangent.z * lateral, z = a.position.z + a.tangent.x * lateral;
        roadMax = Math.max(roadMax, sample(x, z) - a.position.y);
      }
    }
    for (const lake of lakes) for (let i = 0; i < 8000; i++) {
      const x = lake.x + (random() - 0.5) * lake.rx * 2.3, z = lake.z + (random() - 0.5) * lake.rz * 2.3;
      if (terrain.lakeRadial(lake, x, z) <= 1) waterMax = Math.max(waterMax, sample(x, z) - lake.y);
    }
    // Every background border segment shares its two endpoints with outer
    // streamed-LOD segments; checking those endpoints bounds the whole edge.
    for (let axis = 0; axis < 2; axis++) for (let b = 0; b <= 30; b++) for (let q = 0; q <= 300; q++) {
      const fixed = -3000 + b * 200, other = -3000 + q * 20;
      const x = axis ? other : fixed, z = axis ? fixed : other, d = sample(x, z) - terrain.heightAt(x, z);
      seamAbove = Math.max(seamAbove, d); seamBelow = Math.min(seamBelow, d);
    }
    if (seed === 20261224) {
      const again = buildHorizonGeometry({ roads: road, lakes });
      const first = geo.getAttribute("position").array, second = again.getAttribute("position").array;
      deterministic = first.length === second.length && first.every((v, i) => v === second[i]) &&
        geo.index.array.every((v, i) => v === again.index.array[i]);
      again.dispose();
    }
    geo.dispose(); road.geometries.forEach((g) => g.dispose());
  }
  ok(samplerError < 1e-5 && spurError < 1e-5,
    `road blend: indexed samples match brute force (${samples} points, max ${samplerError.toExponential(2)} m); steep spur stays aligned`);
  ok(roadMax < 0 && waterMax < 0,
    `background: sampled road and lake stay above distant terrain (max ${roadMax.toFixed(3)} / ${waterMax.toFixed(3)} m)`);
  const edgeLimit = Math.min(8, Math.max(0, SKIRT_DEPTH - 4));
  ok(seamAbove < .001 && seamBelow > -edgeLimit - .001,
    `background: sampled 20 m border vertices stay within the ${edgeLimit} m lowering cap (${seamBelow.toFixed(3)} to ${seamAbove.toFixed(3)} m)`);
  ok(deterministic, "background: repeated construction for the same world is byte-for-byte deterministic");
  // Older/custom road fields retain the raster fallback path.
  terrain.setWaterBodies([]);
  terrain.setRoadField({ res: 2, cell: 6000, inf: new Float32Array([1, 1, 1, 1]), hgt: new Float32Array([10, 10, 10, 10]) });
  ok(Math.abs(terrain.heightAt(0, 0) - 10) < 1e-6, "road blend: legacy raster-only fields still work");
  terrain.setRoadField(null);
}
