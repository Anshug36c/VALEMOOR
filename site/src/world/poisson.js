// Incremental Poisson-disk (random dart-throwing) acceptance with a spatial
// hash. Candidate generation can be biased toward forests or roadsides; every
// accepted point still obeys the hard minimum separation in its group.
export function createPoissonGrid(minDistance) {
  if (!(minDistance > 0) || !Number.isFinite(minDistance)) throw new RangeError("minDistance must be positive");
  const cell = minDistance / Math.SQRT2, minSq = minDistance * minDistance;
  const cells = new Map();
  let size = 0;
  const key = (x, z) => x + "," + z;
  return {
    minDistance,
    get size() { return size; },
    tryAdd(x, z) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const bucket = cells.get(key(cx + dx, cz + dz));
        if (!bucket) continue;
        for (const p of bucket) {
          const xx = x - p[0], zz = z - p[1];
          if (xx * xx + zz * zz < minSq) return false;
        }
      }
      const k = key(cx, cz), bucket = cells.get(k);
      if (bucket) bucket.push([x, z]);
      else cells.set(k, [[x, z]]);
      size++;
      return true;
    },
  };
}
