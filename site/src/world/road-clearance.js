// Keep the *rendered* terrain triangles below the road, kerb tops and gravel
// shoulders. A terrain grid can cut through them even when its underlying
// height function matches the road centreline: interpolating 5–20 m vertices
// loses the narrow roadbed. These sparse, deterministic corrections are visual
// only; the continuous terrain height used by the vehicle is not modified.
import { WORLD_SIZE } from "./terrain.js";

const HALF = WORLD_SIZE / 2;
const EPS = 1e-7;
const ROAD_MARGIN = 0.06;
const MAX_COARSE_LOWER = 1; // refine a chunk instead of making a large ditch

const cross = (a, b, p) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);

// Clip an XZ road triangle to one counterclockwise terrain triangle. Both
// surfaces are planar on the resulting polygon, so their largest difference is
// at one of its vertices, not an arbitrary centreline sample.
function clipTriangle(subject, boundary) {
  let poly = subject;
  for (let edge = 0; edge < 3 && poly.length; edge++) {
    const a = boundary[edge], b = boundary[(edge + 1) % 3], input = poly;
    poly = [];
    let prev = input[input.length - 1], pd = cross(a, b, prev), inside = pd >= -EPS;
    for (const point of input) {
      const d = cross(a, b, point), nextInside = d >= -EPS;
      if (inside !== nextInside) {
        const t = pd / (pd - d);
        poly.push({ x: prev.x + (point.x - prev.x) * t, z: prev.z + (point.z - prev.z) * t });
      }
      if (nextInside) poly.push(point);
      prev = point; pd = d; inside = nextInside;
    }
  }
  return poly;
}

function markChunks(map, x, z, chunkSize, amount) {
  const cx = Math.floor(x / chunkSize), cz = Math.floor(z / chunkSize);
  const xs = x % chunkSize === 0 ? [cx - 1, cx] : [cx];
  const zs = z % chunkSize === 0 ? [cz - 1, cz] : [cz];
  for (const iz of zs) for (const ix of xs) {
    const key = `${ix},${iz}`;
    map.set(key, Math.max(map.get(key) || 0, amount));
  }
}

function makeLayer(roads, height, chunkSize, segments) {
  const step = chunkSize / segments, cells = WORLD_SIZE / step, side = cells + 1;
  if (!Number.isInteger(cells) || !Number.isInteger(side)) throw new Error("road clearance requires a whole terrain grid");
  const base = new Map(), lower = new Map();
  function vertex(id) {
    if (!base.has(id)) {
      const x = -HALF + (id % side) * step, z = -HALF + Math.floor(id / side) * step;
      const h = height(x, z);
      if (!Number.isFinite(h)) throw new Error("road clearance requires finite terrain heights");
      base.set(id, h);
    }
    return base.get(id) - (lower.get(id) || 0);
  }
  let roadTriangles = 0, constraints = 0;
  for (const road of roads) {
    const position = road.getAttribute("position"), index = road.getIndex();
    if (!position || !index) throw new Error("road clearance requires indexed road triangles");
    for (let i = 0; i < index.count; i += 3) {
      const roadPoints = [];
      for (let k = 0; k < 3; k++) {
        const j = index.getX(i + k);
        roadPoints.push({ x: position.getX(j), y: position.getY(j), z: position.getZ(j) });
      }
      const [a, b, c] = roadPoints;
      if (!Number.isFinite(a.x + a.y + a.z + b.x + b.y + b.z + c.x + c.y + c.z))
        throw new Error("road clearance requires finite road vertices");
      const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - a.x, vz = c.z - a.z;
      const det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-9) continue;
      roadTriangles++;
      const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) + HALF - EPS) / step));
      const x1 = Math.min(cells - 1, Math.floor((Math.max(a.x, b.x, c.x) + HALF + EPS) / step));
      const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) + HALF - EPS) / step));
      const z1 = Math.min(cells - 1, Math.floor((Math.max(a.z, b.z, c.z) + HALF + EPS) / step));
      for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
        const x = -HALF + ix * step, z = -HALF + iz * step;
        const p00 = { x, z }, p10 = { x: x + step, z }, p01 = { x, z: z + step }, p11 = { x: x + step, z: z + step };
        // Same diagonal as chunks.js. The listed boundaries wind CCW in XZ.
        const triangles = [
          { points: [p00, p10, p01], ids: [iz * side + ix, iz * side + ix + 1, (iz + 1) * side + ix], upper: false },
          { points: [p10, p11, p01], ids: [iz * side + ix + 1, (iz + 1) * side + ix + 1, (iz + 1) * side + ix], upper: true },
        ];
        for (const tri of triangles) {
          const polygon = clipTriangle(roadPoints, tri.points);
          for (const point of polygon) {
            const px = point.x - a.x, pz = point.z - a.z;
            const u = (px * vz - pz * vx) / det, v = (ux * pz - uz * px) / det;
            const roadY = a.y + u * (b.y - a.y) + v * (c.y - a.y);
            const fx = (point.x - x) / step, fz = (point.z - z) / step;
            const weights = tri.upper ? [1 - fz, fx + fz - 1, 1 - fx] : [1 - fx - fz, fx, fz];
            // Ignore tiny clipping round-off outside the terrain triangle.
            for (let j = 0; j < 3; j++) weights[j] = Math.max(0, weights[j]);
            const sum = weights[0] + weights[1] + weights[2];
            if (sum < EPS) continue;
            for (let j = 0; j < 3; j++) weights[j] /= sum;
            const ground = weights[0] * vertex(tri.ids[0]) + weights[1] * vertex(tri.ids[1]) +
              weights[2] * vertex(tri.ids[2]);
            const deficit = ground - roadY + ROAD_MARGIN;
            if (deficit <= 1e-8) continue;
            let used = 0;
            for (const weight of weights) if (weight > 1e-8) used += weight;
            if (used < EPS) continue;
            // Lower only. Later constraints cannot invalidate earlier ones.
            const change = deficit / used;
            for (let j = 0; j < 3; j++) if (weights[j] > 1e-8)
              lower.set(tri.ids[j], (lower.get(tri.ids[j]) || 0) + change);
            constraints++;
          }
        }
      }
    }
  }
  if (!roadTriangles) throw new Error("road clearance found no usable road triangles");
  const chunkMax = new Map();
  let maxLower = 0;
  for (const [id, amount] of lower) {
    const x = -HALF + (id % side) * step, z = -HALF + Math.floor(id / side) * step;
    markChunks(chunkMax, x, z, chunkSize, amount);
    maxLower = Math.max(maxLower, amount);
  }
  // Include a one-chunk halo so normals adjacent to a lowered vertex can be
  // adjusted even if the vertex itself is just across the chunk boundary.
  const affected = new Set();
  for (const key of chunkMax.keys()) {
    const [x, z] = key.split(",").map(Number);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) affected.add(`${x + dx},${z + dz}`);
  }
  return { step, cells, side, lower, chunkMax, affected, maxLower, constraints, roadTriangles };
}

/**
 * Precompute sparse road/terrain intersection corrections for the chunk LODs.
 * The finest level must be first and all levels must share chunk boundaries.
 * Corrections at a particular LOD are shared by every chunk using that LOD.
 */
export function createRoadClearance({ roads, height, chunkSize, segments, fineLowerLimit }) {
  if (!roads?.geometries?.[0] || typeof height !== "function" || !Array.isArray(segments) ||
      segments.length !== 3 || !segments.every((s) => Number.isInteger(s) && s > 0) ||
      !(segments[0] > segments[1] && segments[1] > segments[2]))
    throw new Error("invalid road clearance inputs");
  // Non-indexed-in-XZ vertical kerb faces are ignored by makeLayer; the
  // horizontal kerb tops and both shoulder ribbons still need clearance.
  const surfaces = [0, 4, 5, 6].map((i) => roads.geometries[i]).filter(Boolean);
  const layers = segments.map((seg) => makeLayer(surfaces, height, chunkSize, seg));
  if (Number.isFinite(fineLowerLimit) && layers[0].maxLower > fineLowerLimit)
    throw new Error(`road terrain correction exceeds ${fineLowerLimit} m at the finest LOD`);
  const bySegments = new Map(segments.map((seg, i) => [seg, layers[i]]));
  const stats = { margin: ROAD_MARGIN, maxFineLower: layers[0].maxLower,
    correctedVertices: layers.map((layer) => layer.lower.size),
    constraints: layers.map((layer) => layer.constraints) };
  let disposed = false;
  function lowering(x, z, seg) {
    const layer = bySegments.get(seg);
    if (disposed || !layer || x < -HALF || x > HALF || z < -HALF || z > HALF) return 0;
    const ix = Math.round((x + HALF) / layer.step), iz = Math.round((z + HALF) / layer.step);
    return layer.lower.get(iz * layer.side + ix) || 0;
  }
  return {
    stats, lowering,
    level(cx, cz, desired) {
      const key = `${cx},${cz}`;
      let level = desired;
      while (level > 0 && (layers[level].chunkMax.get(key) || 0) > MAX_COARSE_LOWER) level--;
      return level;
    },
    affects(cx, cz, seg) { return !disposed && !!bySegments.get(seg)?.affected.has(`${cx},${cz}`); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const layer of layers) { layer.lower.clear(); layer.chunkMax.clear(); layer.affected.clear(); }
      bySegments.clear();
    },
  };
}
