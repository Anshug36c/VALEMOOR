// Independent, actual-triangle road marking regression for M13.
import { buildRoads } from "../src/world/roads.js";

// Index the actual road triangles in world XZ. A road crossing can return
// several heights; callers distinguish the matching ribbon from a higher,
// overlapping ribbon rather than pretending the junction is fully merged.
export function roadSurfaceIndex(geometry) {
  const p = geometry.getAttribute("position"), indices = geometry.index.array;
  const cells = new Map(), cellSize = 16;
  const cell = (v) => Math.floor(v / cellSize);
  const key = (x, z) => `${x},${z}`;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const ax = p.getX(a), az = p.getZ(a), ay = p.getY(a);
    const ux = p.getX(b) - ax, uz = p.getZ(b) - az;
    const vx = p.getX(c) - ax, vz = p.getZ(c) - az;
    const det = ux * vz - uz * vx;
    if (Math.abs(det) < 1e-10) continue;
    const triangle = { ax, az, ay, ux, uz, vx, vz, uy: p.getY(b) - ay, vy: p.getY(c) - ay, inv: 1 / det };
    const x0 = cell(Math.min(ax, ax + ux, ax + vx)), x1 = cell(Math.max(ax, ax + ux, ax + vx));
    const z0 = cell(Math.min(az, az + uz, az + vz)), z1 = cell(Math.max(az, az + uz, az + vz));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const id = key(x, z), bucket = cells.get(id);
      if (bucket) bucket.push(triangle); else cells.set(id, [triangle]);
    }
  }
  return (x, z, target) => {
    let nearest = null, highest = -Infinity, hits = 0;
    for (const t of cells.get(key(cell(x), cell(z))) || []) {
      const dx = x - t.ax, dz = z - t.az;
      const u = (dx * t.vz - dz * t.vx) * t.inv, v = (t.ux * dz - t.uz * dx) * t.inv;
      // Float32 road and marking coordinates are rounded independently.
      if (u < -0.0001 || v < -0.0001 || u + v > 1.0001) continue;
      const h = t.ay + u * t.uy + v * t.vy;
      if (nearest === null || Math.abs(h - target) < Math.abs(nearest - target)) nearest = h;
      highest = Math.max(highest, h);
      hits++;
    }
    return { nearest, highest, hits };
  };
}

export function runRoadMarkingsSection({ ok, terrain }) {
  console.log("\n[18] banked road markings and winding (M13)");
  const bary = [[1 / 3, 1 / 3, 1 / 3], [.8, .1, .1], [.1, .8, .1], [.1, .1, .8]];
  let count = 0, missing = 0, min = Infinity, max = -Infinity, upward = true;
  let overlapped = 0, overlapMax = -Infinity;
  for (const seed of [20261224, 1776, 42]) {
    terrain.initTerrain(seed);
    const roads = buildRoads(seed), roadHeight = roadSurfaceIndex(roads.geometries[0]);
    for (const layer of [1, 2, 3]) {
      const geometry = roads.geometries[layer], p = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
      for (let i = 0; i < normal.count; i++) upward &&= Number.isFinite(normal.getY(i)) && normal.getY(i) > 0.25;
      const indices = geometry.index.array;
      for (let i = 0; i < indices.length; i += 3) for (const w of bary) {
        let x = 0, y = 0, z = 0;
        for (let j = 0; j < 3; j++) {
          const id = indices[i + j];
          x += w[j] * p.getX(id); y += w[j] * p.getY(id); z += w[j] * p.getZ(id);
        }
        const hit = roadHeight(x, z, y - .02);
        if (!hit.hits) { missing++; continue; }
        const delta = hit.nearest - y;
        min = Math.min(min, delta); max = Math.max(max, delta); count++;
        // At crossings an independent, higher road ribbon may still cover
        // this one. Count it as a known junction limitation, not a false pass.
        if (hit.highest > y + .005) { overlapped++; overlapMax = Math.max(overlapMax, hit.highest - y); }
      }
    }
    roads.geometries.forEach((geometry) => geometry.dispose());
  }
  ok(missing === 0 && count > 200000 && max < -.014 && min > -.03,
    `markings: ${count} samples sit close above their own banked triangles (${min.toFixed(4)} to ${max.toFixed(4)} m)`);
  ok(upward, "markings: both edge lines and centre dashes have upward-facing normals");
  console.log(`  NOTE road overlaps: ${overlapped} marking samples may be hidden by another ribbon (max ${Math.max(0, overlapMax).toFixed(3)} m)`);
  terrain.setRoadField(null); terrain.setWaterBodies([]);
}
