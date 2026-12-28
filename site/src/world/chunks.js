// Terrain is streamed in bounded 200 m cells around the active viewpoint.
// LOD rebuilds and evictions are intentional; the frame budget is soft because
// an individual geometry build cannot be interrupted on the main thread.
import * as THREE from "three";
import { WORLD_SIZE, heightAt, colorAt, normalAt, splatWeights } from "./terrain.js";

export const CHUNK = 200;
const MIN_CELL = Math.floor(-WORLD_SIZE / 2 / CHUNK);
const MAX_CELL = Math.ceil(WORLD_SIZE / 2 / CHUNK) - 1;
const SKIRT_DEPTH = 8;
const LEVELS = [
  { maxDist: 260, seg: 40 },
  { maxDist: 540, seg: 20 },
  { maxDist: Infinity, seg: 10 },
];
const cellAt = (v) => Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(v / CHUNK)));

function levelFor(d) {
  for (let i = 0; i < LEVELS.length; i++) if (d < LEVELS[i].maxDist) return i;
  return LEVELS.length - 1;
}

function buildGeometry(cx, cz, seg) {
  const x0 = cx * CHUNK, z0 = cz * CHUNK, n = seg + 1;
  const gridCount = n * n, count = gridCount + 4 * n;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const splat = new Float32Array(count * 4);
  const idx = new Uint32Array(seg * seg * 6 + 4 * seg * 6);
  const step = CHUNK / seg;
  const c = new THREE.Color(), nv = new THREE.Vector3(), weights = new Float32Array(4);

  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const i = iz * n + ix, p = i * 3, t = i * 2;
    const x = x0 + ix * step, z = z0 + iz * step, y = heightAt(x, z);
    pos[p] = x; pos[p + 1] = y; pos[p + 2] = z;
    normalAt(x, z, nv);
    nor[p] = nv.x; nor[p + 1] = nv.y; nor[p + 2] = nv.z;
    colorAt(y, nv.y, x, z, c);
    col[p] = c.r; col[p + 1] = c.g; col[p + 2] = c.b;
    uv[t] = x / 24; uv[t + 1] = z / 24;
    splatWeights(y, nv.y, x, z, weights);
    splat.set(weights, i * 4);
  }
  let q = 0;
  for (let iz = 0; iz < seg; iz++) for (let ix = 0; ix < seg; ix++) {
    const a = iz * n + ix, b = a + n;
    idx[q++] = a; idx[q++] = b; idx[q++] = a + 1;
    idx[q++] = a + 1; idx[q++] = b; idx[q++] = b + 1;
  }
  // Downward edge skirts hide T-junction cracks between unlike LODs. Each
  // edge runs in the direction that gives its outward-facing triangles.
  for (let edge = 0; edge < 4; edge++) {
    const top = (i) => edge === 0 ? i : edge === 1 ? i * n + seg :
      edge === 2 ? seg * n + seg - i : (seg - i) * n;
    const bottom = gridCount + edge * n;
    for (let i = 0; i < n; i++) {
      const a = top(i), b = bottom + i;
      pos.set(pos.subarray(a * 3, a * 3 + 3), b * 3);
      pos[b * 3 + 1] -= SKIRT_DEPTH;
      nor.set(nor.subarray(a * 3, a * 3 + 3), b * 3);
      col.set(col.subarray(a * 3, a * 3 + 3), b * 3);
      uv.set(uv.subarray(a * 2, a * 2 + 2), b * 2);
      splat.set(splat.subarray(a * 4, a * 4 + 4), b * 4);
      if (i < seg) {
        const next = top(i + 1);
        idx[q++] = a; idx[q++] = next; idx[q++] = b;
        idx[q++] = next; idx[q++] = b + 1; idx[q++] = b;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setAttribute("splatWeights", new THREE.BufferAttribute(splat, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.userData.gridSegments = seg;
  geo.userData.skirtDepth = SKIRT_DEPTH;
  geo.computeBoundingSphere();
  return geo;
}

export function createChunks({ scene, material, tier, seed, initialX = 0, initialZ = 0 }) {
  const radius = tier === "high" ? 4 : 3;
  const chunks = new Map(), queue = [], queued = new Set();
  const center = { x: cellAt(initialX), z: cellAt(initialZ) };
  let generated = 0, evicted = 0, lodRebuilt = 0, disposed = false;
  let aheadX = 0, aheadZ = 0;
  let stats = { loaded: 0, generated: 0, queue: 0 };
  const key = (cx, cz) => cx + "," + cz;

  function needed(cx, cz) {
    if (cx < MIN_CELL || cx > MAX_CELL || cz < MIN_CELL || cz > MAX_CELL) return -1;
    const d = Math.hypot(cx - center.x, cz - center.z) * CHUNK;
    return d <= radius * CHUNK + CHUNK ? levelFor(d) : -1;
  }

  function refreshQueue() {
    queue.length = 0;
    queued.clear();
    for (let cz = center.z - radius; cz <= center.z + radius; cz++) {
      for (let cx = center.x - radius; cx <= center.x + radius; cx++) {
        const lv = needed(cx, cz);
        if (lv < 0) continue;
        const k = key(cx, cz), have = chunks.get(k);
        if (have && have.level === lv) continue;
        queue.push({ cx, cz, lv, k, priority: Math.hypot(cx - center.x - aheadX, cz - center.z - aheadZ) + (have ? 0.25 : 0) });
        queued.add(k);
      }
    }
    queue.sort((a, b) => a.priority - b.priority);
  }

  function disposeChunk(ch) {
    scene.remove(ch.mesh);
    ch.mesh.geometry.dispose();
  }
  function buildOne(item) {
    const existing = chunks.get(item.k);
    if (existing) {
      if (existing.level === item.lv) return;
      disposeChunk(existing);
      chunks.delete(item.k);
      lodRebuilt++;
    }
    const mesh = new THREE.Mesh(buildGeometry(item.cx, item.cz, LEVELS[item.lv].seg), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData.chunkKey = item.k;
    mesh.updateMatrix();
    scene.add(mesh);
    chunks.set(item.k, { mesh, level: item.lv });
    generated++;
  }
  function record() {
    stats = { loaded: chunks.size, generated, queue: queue.length, evicted, lodRebuilt, centerX: center.x, centerZ: center.z };
    return stats;
  }
  function update(x, z, budgetMs, velocity = null) {
    if (disposed) return stats;
    const cx = cellAt(x), cz = cellAt(z);
    // A short look-ahead affects ordering only, never the bounded loaded area.
    if (velocity) {
      aheadX = Math.max(-1, Math.min(1, (velocity.x || 0) * 3 / CHUNK));
      aheadZ = Math.max(-1, Math.min(1, (velocity.z || 0) * 3 / CHUNK));
    }
    if (cx !== center.x || cz !== center.z) {
      center.x = cx; center.z = cz;
      for (const [k, ch] of chunks) {
        const [ix, iz] = k.split(",").map(Number);
        if (needed(ix, iz) < 0) {
          disposeChunk(ch); chunks.delete(k); evicted++;
        }
      }
      refreshQueue();
    } else if (queue.length === 0) refreshQueue();
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < Math.max(0, budgetMs)) {
      const item = queue.shift();
      queued.delete(item.k);
      if (chunks.get(item.k)?.level !== item.lv) buildOne(item);
    }
    return record();
  }

  refreshQueue();
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < 1400) {
    const item = queue.shift();
    queued.delete(item.k);
    buildOne(item);
  }
  record();

  return {
    update, stats: () => stats, keys: () => Array.from(chunks.keys()), count: () => chunks.size,
    getGeometry: (k) => chunks.get(k)?.mesh.geometry || null,
    getLevel: (k) => chunks.get(k)?.level ?? null,
    totalGenerated: () => generated,
    forceCenter() { center.x = Infinity; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const ch of chunks.values()) disposeChunk(ch);
      chunks.clear(); queue.length = 0; queued.clear();
      record();
    },
    seed,
  };
}
