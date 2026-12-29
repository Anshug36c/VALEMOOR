// Actual streamed triangle and LOD-boundary regressions for M13.
import { buildRoads } from "../src/world/roads.js";
import { configureLakes } from "../src/world/lakes.js";
import { CHUNK, SKIRT_DEPTH, createChunks } from "../src/world/chunks.js";
import { buildHorizonGeometry } from "../src/world/horizon.js";
import { backgroundSampler } from "./world-alignment-section.mjs";

// Sample the same two indexed terrain triangles that the renderer receives.
function chunkHeight(geometry, cx, cz, x, z) {
  const p = geometry.getAttribute("position"), seg = geometry.userData.gridSegments, n = seg + 1;
  const step = CHUNK / seg, fx = (x - cx * CHUNK) / step, fz = (z - cz * CHUNK) / step;
  const ix = Math.max(0, Math.min(seg - 1, Math.floor(fx))), iz = Math.max(0, Math.min(seg - 1, Math.floor(fz)));
  const u = fx - ix, v = fz - iz, a = iz * n + ix;
  if (u + v <= 1) return p.getY(a) * (1 - u - v) + p.getY(a + 1) * u + p.getY(a + n) * v;
  return p.getY(a + 1) * (1 - v) + p.getY(a + n) * (1 - u) + p.getY(a + n + 1) * (u + v - 1);
}

export function runRoadClearanceSection({ ok, THREE, terrain }) {
  console.log("\n[17] road triangles and streamed LOD boundaries (M13)");
  const barycentric = [[1 / 3, 1 / 3, 1 / 3], [.8, .1, .1], [.1, .8, .1], [.1, .1, .8]];
  let ready = true, bounded = true, roadCount = 0, roadMax = -Infinity, maxFineLower = 0;
  let borderCount = 0, borderAbove = -Infinity, borderBelow = Infinity;
  let neighbourCount = 0, neighbourMax = 0, equalLodMax = 0;
  let vergeCount = 0, vergeMax = -Infinity, normalCount = 0, normalError = 0, fineCount = 0, fineError = 0;
  let residentCount = 0, residentError = 0, residentFallback = true;
  const levels = new Set(), expectedNormal = new THREE.Vector3(), baseNormal = new THREE.Vector3();
  for (const seed of [20261224, 1776, 42]) {
    terrain.initTerrain(seed);
    const roads = buildRoads(seed), lakes = configureLakes(roads, seed);
    const road = roads.geometries[0], p = road.getAttribute("position"), indices = road.index.array;
    const material = new THREE.MeshStandardMaterial();
    for (const tier of ["low", "high"]) {
      const chunks = createChunks({ scene: new THREE.Scene(), material, tier, seed, roads });
      ready &&= chunks.roadClearance.status === "ready";
      maxFineLower = Math.max(maxFineLower, chunks.roadClearance.maxFineLower || 0);
      const geometry = buildHorizonGeometry({ roads, lakes,
        edgeHeight: (x, z, seg) => chunks.boundaryHeight(x, z, seg),
        edgeLevels: (cx, cz) => chunks.boundaryLevels(cx, cz) });
      const background = backgroundSampler(geometry), metadata = geometry.userData.horizon.border;
      ready &&= !!metadata && metadata.above < 0 && metadata.below > -SKIRT_DEPTH;
      const views = [[0, 0, 1500], [1950, 1400, 1500], [2130, 2120, 1500],
        [lakes[0].x - 210, lakes[0].z, 1500], [2999, 2500, 1500], [-900, 400, .1], [-650, 400, 1500]];
      for (const [x, z, budget] of views) {
        chunks.update(x, z, budget);
        const keys = new Set(chunks.keys());
        bounded &&= keys.size <= (tier === "high" ? 87 : 55) && keys.size === chunks.keys().length;
        for (let j = 0; j < indices.length; j += 3) for (const w of barycentric) {
          let wx = 0, wz = 0, roadY = 0;
          for (let k = 0; k < 3; k++) {
            const v = indices[j + k];
            wx += p.getX(v) * w[k]; wz += p.getZ(v) * w[k]; roadY += p.getY(v) * w[k];
          }
          const cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK), geo = chunks.getGeometry(`${cx},${cz}`);
          if (!geo) continue;
          const delta = chunkHeight(geo, cx, cz, wx, wz) - roadY;
          levels.add(geo.userData.gridSegments); roadMax = Math.max(roadMax, delta); roadCount++;
        }
        // Kerb top and shoulder triangles are independently sampled against
        // the actual resident mesh. Vertical kerb walls project to zero area
        // in XZ and are intentionally not treated as drivable surfaces.
        for (const layer of [4, 5, 6]) {
          const surface = roads.geometries[layer], sp = surface.getAttribute("position"), si = surface.index.array;
          for (let j = 0; j < si.length; j += 3) {
            const a = si[j], b = si[j + 1], c = si[j + 2];
            const area = (sp.getX(b) - sp.getX(a)) * (sp.getZ(c) - sp.getZ(a)) -
              (sp.getZ(b) - sp.getZ(a)) * (sp.getX(c) - sp.getX(a));
            if (Math.abs(area) < 1e-8) continue;
            for (const w of barycentric) {
              let wx = 0, wz = 0, y = 0;
              for (let k = 0; k < 3; k++) {
                const v = si[j + k];
                wx += sp.getX(v) * w[k]; wz += sp.getZ(v) * w[k]; y += sp.getY(v) * w[k];
              }
              const cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK), geo = chunks.getGeometry(`${cx},${cz}`);
              if (!geo) continue;
              vergeMax = Math.max(vergeMax, chunkHeight(geo, cx, cz, wx, wz) - y); vergeCount++;
            }
          }
        }
        for (const key of keys) {
          const [cx, cz] = key.split(",").map(Number), geo = chunks.getGeometry(key), seg = geo.userData.gridSegments;
          for (const [u, v] of [[.131, .719], [.649, .227], [.912, .873]]) {
            const wx = (cx + u) * CHUNK, wz = (cz + v) * CHUNK, expected = chunkHeight(geo, cx, cz, wx, wz);
            residentError = Math.max(residentError, Math.abs(chunks.residentHeightAt(wx, wz) - expected));
            residentCount++;
            if (seg === 40) {
              fineError = Math.max(fineError, Math.abs(chunks.fineHeightAt(wx, wz) - expected));
              fineCount++;
            }
          }
          // Check the displayed normal against the analytic terrain normal
          // plus finite differences of the actual per-LOD lowering field.
          const position = geo.getAttribute("position"), normal = geo.getAttribute("normal"), step = CHUNK / seg;
          const stride = Math.max(1, Math.floor(seg / 8)), n = seg + 1;
          for (let iz = 0; iz <= seg; iz += stride) for (let ix = 0; ix <= seg; ix += stride) {
            const i = iz * n + ix, wx = position.getX(i), wz = position.getZ(i);
            const amount = terrain.heightAt(wx, wz) - position.getY(i);
            if (amount < .001) continue;
            const lowering = (x, z) => terrain.heightAt(x, z) - chunks.boundaryHeight(x, z, seg);
            const dx = (lowering(wx + step, wz) - lowering(wx - step, wz)) / (2 * step);
            const dz = (lowering(wx, wz + step) - lowering(wx, wz - step)) / (2 * step);
            terrain.normalAt(wx, wz, baseNormal);
            expectedNormal.set(baseNormal.x / baseNormal.y + dx, 1, baseNormal.z / baseNormal.y + dz).normalize();
            normalError = Math.max(normalError, Math.abs(normal.getX(i) - expectedNormal.x),
              Math.abs(normal.getY(i) - expectedNormal.y), Math.abs(normal.getZ(i) - expectedNormal.z));
            normalCount++;
          }
          // Compare actual neighbouring chunk edge profiles, including unlike LODs.
          for (const [dx, dz] of [[1, 0], [0, 1]]) {
            const neighbour = chunks.getGeometry(`${cx + dx},${cz + dz}`);
            if (!neighbour) continue;
            for (let i = 0; i <= 40; i++) {
              const wx = dx ? (cx + 1) * CHUNK : cx * CHUNK + i * 5;
              const wz = dz ? (cz + 1) * CHUNK : cz * CHUNK + i * 5;
              const delta = Math.abs(chunkHeight(geo, cx, cz, wx, wz) -
                chunkHeight(neighbour, cx + dx, cz + dz, wx, wz));
              neighbourCount++; neighbourMax = Math.max(neighbourMax, delta);
              if (seg === neighbour.userData.gridSegments) equalLodMax = Math.max(equalLodMax, delta);
            }
          }
          // Compare the actual loaded profile to the visible background on each
          // exposed edge, not just to the analytic height function at vertices.
          for (const [dx, dz, edge] of [[-1, 0, "left"], [1, 0, "right"], [0, -1, "front"], [0, 1, "back"]]) {
            if (keys.has(`${cx + dx},${cz + dz}`) || cx + dx < -15 || cx + dx > 14 || cz + dz < -15 || cz + dz > 14) continue;
            for (let i = 0; i <= 40; i++) {
              const f = i / 40, wx = edge === "left" ? cx * CHUNK : edge === "right" ? (cx + 1) * CHUNK : (cx + f) * CHUNK;
              const wz = edge === "front" ? cz * CHUNK : edge === "back" ? (cz + 1) * CHUNK : (cz + f) * CHUNK;
              const delta = background(wx, wz) - chunkHeight(geo, cx, cz, wx, wz);
              borderCount++; borderAbove = Math.max(borderAbove, delta); borderBelow = Math.min(borderBelow, delta);
            }
          }
        }
      }
      residentFallback &&= Number.isNaN(chunks.residentHeightAt(-2999, -2999)) &&
        Number.isNaN(chunks.residentHeightAt(3000, 0)) && Number.isNaN(chunks.residentHeightAt(NaN, 0));
      geometry.dispose(); chunks.dispose(); chunks.dispose();
      residentFallback &&= Number.isNaN(chunks.residentHeightAt(0, 0));
      ready &&= chunks.roadClearance.status === "disposed" && chunks.count() === 0 && Number.isNaN(chunks.fineHeightAt(0, 0));
    }
    roads.geometries.forEach((geometry) => geometry.dispose()); material.dispose();
  }
  ok(ready && bounded && maxFineLower < 6,
    `road clearance: ready, bounded and disposed across seeds/tiers (max fine lowering ${maxFineLower.toFixed(3)} m)`);
  ok(roadCount > 100000 && roadMax < -.02 && [10, 20, 40].every((seg) => levels.has(seg)),
    `road clearance: ${roadCount} sampled points on actual banked road triangles stay above loaded LODs (max ${roadMax.toFixed(3)} m)`);
  ok(vergeCount > 100000 && vergeMax < -.02,
    `kerbs and shoulders: ${vergeCount} sampled points stay above loaded LODs (max ${vergeMax.toFixed(3)} m)`);
  ok(normalCount > 50 && normalError < 1e-5,
    `corrected normals: ${normalCount} sampled lowered vertices match finite differences (error ${normalError.toExponential(2)})`);
  ok(fineCount > 300 && fineError < 1e-6,
    `fine terrain sampler: ${fineCount} resident 40-segment mesh samples match exactly (error ${fineError.toExponential(2)})`);
  ok(residentCount > 1000 && residentError < 1e-6 && residentFallback,
    `resident terrain sampler: ${residentCount} mixed-LOD points match mesh; missing/disposed cells return NaN (error ${residentError.toExponential(2)})`);
  ok(borderCount > 10000 && borderAbove < .001 && borderBelow > -SKIRT_DEPTH - .001,
    `distant/loaded edges: ${borderCount} samples fit inside skirts (${borderBelow.toFixed(3)} to ${borderAbove.toFixed(3)} m)`);
  ok(neighbourCount > 10000 && neighbourMax < SKIRT_DEPTH && equalLodMax < .001,
    `loaded neighbours: ${neighbourCount} samples fit inside skirts; same-LOD edges match (${neighbourMax.toFixed(3)} / ${equalLodMax.toFixed(6)} m)`);

  // Bad road data must not take down the streamed-terrain fallback.
  const scene = new THREE.Scene(), material = new THREE.MeshStandardMaterial(), warn = console.warn;
  let fallback;
  try {
    console.warn = () => {};
    fallback = createChunks({ scene, material, tier: "low", seed: 1, roads: { geometries: [] } });
  } finally { console.warn = warn; }
  ok(fallback.roadClearance.status === "fallback" && fallback.count() > 0,
    "road clearance: invalid road data retains usable original terrain");
  fallback.dispose(); material.dispose();
  let rejected = false;
  try {
    buildHorizonGeometry({ height: () => 0, edgeHeight: () => -100, edgeLevels: () => [40] });
  } catch (error) { rejected = /stitch safely/.test(error.message); }
  ok(rejected, "distant terrain: an impossible chunk-edge envelope fails closed");
  terrain.setRoadField(null); terrain.setWaterBodies([]);
}
