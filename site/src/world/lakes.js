// Select a deterministic, road-safe lake site and carve it through terrain.js.
// The water is visual only: the car continues to drive on the lake bed.
import { baseHeight, setWaterBodies, WORLD_SIZE, lakeShape } from "./terrain.js";

/** Find a relatively level basin near, but never intersecting, the spline roads. */
export function chooseLakes(roads, seed = 1, sampleHeight = baseHeight) {
  const line = roads?.centreline || [];
  if (line.length < 3) return [];
  const all = [...line, ...(roads.spurLine || [])];
  const spawn = line[Math.floor(line.length * 0.08)];
  const rx = 108 + ((seed >>> 3) % 18), rz = 78 + ((seed >>> 9) % 17);
  const maxRadius = Math.max(rx, rz), phase = (seed % 6283) / 1000;
  let best = null, bestScore = Infinity;
  const stride = Math.max(1, Math.floor(line.length / 72));
  for (let i = 0; i < line.length; i += stride) {
    const p = line[i], a = line[(i - 1 + line.length) % line.length], b = line[(i + 1) % line.length];
    const dx = b.x - a.x, dz = b.z - a.z, inv = 1 / (Math.hypot(dx, dz) || 1);
    for (const side of [-1, 1]) for (const offset of [165, 195, 225, 255]) {
      const x = p.x - dz * inv * offset * side, z = p.z + dx * inv * offset * side;
      if (Math.abs(x) + rx * 1.3 > WORLD_SIZE / 2 || Math.abs(z) + rz * 1.3 > WORLD_SIZE / 2) continue;
      let nearestSq = Infinity;
      for (const q of all) {
        const ddx = q.x - x, ddz = q.z - z;
        nearestSq = Math.min(nearestSq, ddx * ddx + ddz * ddz);
      }
      const nearest = Math.sqrt(nearestSq);
      if (nearest < maxRadius * 1.27 + 24) continue;
      const h = sampleHeight(x, z);
      if (!Number.isFinite(h) || h > 55) continue;
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j < 48; j++) {
        const angle = j * Math.PI / 24;
        const shape = lakeShape(angle, phase);
        const y = sampleHeight(x + Math.cos(angle) * rx * shape, z + Math.sin(angle) * rz * shape);
        lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
      // Prefer a shore near the driving route, a level rim and a site near spawn.
      const score = Math.abs(nearest - (maxRadius + 72)) * 0.035 + (hi - lo) * 0.55 +
        Math.max(0, h - lo) * 0.18 + Math.hypot(x - spawn.x, z - spawn.z) * 0.0015;
      if (score < bestScore) {
        bestScore = score;
        best = { x, z, rx, rz, phase, y: lo - 0.7, depth: 3.6, roadDistance: nearest };
      }
    }
  }
  return best ? [best] : [];
}

export function configureLakes(roads, seed = 1) {
  const lakes = chooseLakes(roads, seed);
  setWaterBodies(lakes);
  return lakes;
}
