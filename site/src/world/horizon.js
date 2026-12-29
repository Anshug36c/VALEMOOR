// Coarse, seed-matched scenery outside the streamed terrain chunks. This mesh
// is visual only: physics and the nearby surface still use terrain.js/chunks.js.
// Its chunk-aligned edge vertices match the outer LOD's 20 m edge spacing.
import * as THREE from "three";
import { WORLD_SIZE, heightAt, colorAt, normalAt, splatWeights, lakeRadial } from "./terrain.js";
import { CHUNK, LOD_SEGMENTS, OUTER_SEGMENTS, SKIRT_DEPTH } from "./chunks.js";
import { applySplatMapping } from "../render/splat.js";

const TILES = WORLD_SIZE / CHUNK; // 30 × 30 at the current world size
const FINE_PER_TILE = OUTER_SEGMENTS;
const COARSE_PER_TILE = FINE_PER_TILE / 2;
const FINE = TILES * FINE_PER_TILE;
const COARSE = TILES * COARSE_PER_TILE;
const STEP = CHUNK / FINE_PER_TILE;
const COARSE_STEP = CHUNK / COARSE_PER_TILE;
const HALF = WORLD_SIZE / 2;
const EPSILON = 1e-6;
const EDGE_LOWER_LIMIT = Math.min(8, Math.max(0, SKIRT_DEPTH - 4));
const INTERIOR_LOWER_LIMIT = 24;
const ROAD_MARGIN = 0.8;
const LAKE_MARGIN = 0.8;

/** Build a stitched visual surface. Road and lake corrections never affect physics. */
export function buildHorizonGeometry({ roads = null, lakes = [], height = heightAt, color = colorAt,
  normal = normalAt, splat = splatWeights, edgeHeight = null, edgeLevels = null } = {}) {
  if (!Number.isInteger(TILES) || !Number.isInteger(COARSE_PER_TILE))
    throw new Error("distant terrain requires whole tiles and an even outer LOD");
  const side = FINE + 1, lookup = new Int32Array(side * side);
  lookup.fill(-1);
  const xs = [], zs = [], heights = [], original = [], edge = [], indices = [];
  const starts = new Uint32Array(COARSE * COARSE + 1), detailed = new Uint8Array(COARSE * COARSE);
  const roadSamples = [];
  function markBounds(x0, z0, x1, z1) {
    const ax = Math.max(0, Math.floor((x0 + HALF) / COARSE_STEP));
    const bx = Math.min(COARSE - 1, Math.floor((x1 + HALF) / COARSE_STEP));
    const az = Math.max(0, Math.floor((z0 + HALF) / COARSE_STEP));
    const bz = Math.min(COARSE - 1, Math.floor((z1 + HALF) / COARSE_STEP));
    for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) detailed[z * COARSE + x] = 1;
  }
  // Use extra triangles only around roads and water, where a coarse surface
  // needs enough freedom to stay below the visible road and lake meshes.
  if (roads) for (const kind of ["Loop", "Spur"]) {
    const sample = roads[`sample${kind}`];
    if (typeof sample !== "function") throw new Error("distant terrain requires both road samplers");
    for (let i = 0; i <= 4000; i++) {
      const p = sample(i / 4000), x = p.position.x, y = p.position.y, z = p.position.z;
      const tx = p.tangent.x, tz = p.tangent.z;
      if (!Number.isFinite(x + y + z + tx + tz)) throw new Error("distant terrain road sample must be finite");
      roadSamples.push(x, y, z, tx, tz);
      markBounds(x - 4.3, z - 4.3, x + 4.3, z + 4.3);
    }
  }
  for (const lake of lakes) markBounds(lake.x - lake.rx * 1.2, lake.z - lake.rz * 1.2,
    lake.x + lake.rx * 1.2, lake.z + lake.rz * 1.2);

  // Vertices on tile borders are 20 m apart, while the interior is coarser.
  // Shared indices ensure adjacent background tiles have the same border.
  function vertex(gx, gz) {
    const k = gz * side + gx;
    if (lookup[k] >= 0) return lookup[k];
    const i = xs.length, x = -HALF + gx * STEP, z = -HALF + gz * STEP, y = height(x, z);
    if (!Number.isFinite(y)) throw new Error("distant terrain height must be finite");
    lookup[k] = i;
    xs.push(x); zs.push(z); heights.push(y); original.push(y);
    edge.push(gx % FINE_PER_TILE === 0 || gz % FINE_PER_TILE === 0);
    return i;
  }
  const triangle = (a, b, c) => indices.push(a, b, c);
  const cross = (a, b, p) => (zs[b] - zs[a]) * (xs[p] - xs[a]) - (xs[b] - xs[a]) * (zs[p] - zs[a]);
  function triangulateRing(ring) {
    // Do not cut across an edge midpoint: a point on an ear's boundary also
    // blocks that ear. This preserves every 20 m vertex on the chunk borders.
    while (ring.length > 3) {
      let removed = false;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
        if (cross(a, b, c) <= 1e-8) continue;
        let obstructed = false;
        for (const p of ring) {
          if (p !== a && p !== b && p !== c && cross(a, b, p) >= -1e-8 &&
            cross(b, c, p) >= -1e-8 && cross(c, a, p) >= -1e-8) { obstructed = true; break; }
        }
        if (obstructed) continue;
        triangle(a, b, c); ring.splice(i, 1); removed = true; break;
      }
      if (!removed) throw new Error("degenerate distant terrain cell");
    }
    if (cross(ring[0], ring[1], ring[2]) <= 1e-8) throw new Error("degenerate distant terrain triangle");
    triangle(ring[0], ring[1], ring[2]);
  }
  for (let z = 0; z < COARSE; z++) for (let x = 0; x < COARSE; x++) {
    const cell = z * COARSE + x;
    starts[cell] = indices.length;
    const gx = x * 2, gz = z * 2, localX = x % COARSE_PER_TILE, localZ = z % COARSE_PER_TILE;
    const a = vertex(gx, gz), b = vertex(gx, gz + 2), c = vertex(gx + 2, gz + 2), d = vertex(gx + 2, gz);
    const boundary = localX === 0 || localX === COARSE_PER_TILE - 1 ||
      localZ === 0 || localZ === COARSE_PER_TILE - 1;
    if (!boundary && !detailed[cell]) { triangle(a, b, d); triangle(d, b, c); continue; }
    const ring = [a];
    if (localX === 0) ring.push(vertex(gx, gz + 1));
    ring.push(b);
    if (localZ === COARSE_PER_TILE - 1) ring.push(vertex(gx + 1, gz + 2));
    ring.push(c);
    if (localX === COARSE_PER_TILE - 1) ring.push(vertex(gx + 2, gz + 1));
    ring.push(d);
    if (localZ === 0) ring.push(vertex(gx + 1, gz));
    if (detailed[cell]) {
      const centre = vertex(gx + 1, gz + 1);
      for (let i = 0; i < ring.length; i++) triangle(centre, ring[i], ring[(i + 1) % ring.length]);
    } else triangulateRing(ring);
  }
  starts[COARSE * COARSE] = indices.length;

  // Find the visual triangle under a road/lake sample. Reused scratch arrays
  // avoid allocations in the correction loop. This is not a collision query.
  const found = new Int32Array(3), weights = new Float64Array(3);
  function findTriangle(x, z) {
    if (x < -HALF || x > HALF || z < -HALF || z > HALF) return false;
    const cx = Math.min(COARSE - 1, Math.floor((x + HALF) / COARSE_STEP));
    const cz = Math.min(COARSE - 1, Math.floor((z + HALF) / COARSE_STEP));
    const cell = cz * COARSE + cx;
    for (let j = starts[cell]; j < starts[cell + 1]; j += 3) {
      const a = indices[j], b = indices[j + 1], c = indices[j + 2];
      const v0x = xs[b] - xs[a], v0z = zs[b] - zs[a], v1x = xs[c] - xs[a], v1z = zs[c] - zs[a];
      const v2x = x - xs[a], v2z = z - zs[a], det = v0x * v1z - v1x * v0z;
      const u = (v2x * v1z - v1x * v2z) / det, v = (v0x * v2z - v2x * v0z) / det, w = 1 - u - v;
      if (u >= -1e-7 && v >= -1e-7 && w >= -1e-7) {
        found[0] = a; found[1] = b; found[2] = c;
        weights[0] = w; weights[1] = u; weights[2] = v;
        return true;
      }
    }
    throw new Error("distant terrain triangulation gap");
  }
  let limited = 0;
  function lower(x, z, target) {
    if (!findTriangle(x, z)) return;
    let remaining = heights[found[0]] * weights[0] + heights[found[1]] * weights[1] +
      heights[found[2]] * weights[2] - target;
    if (remaining <= 0) return;
    // Keep border corrections inside the streamed skirt depth. If that cap
    // cannot accommodate a sample, abandon this optional scenery rather than
    // silently carving an unbounded hole at a streaming transition.
    for (let iteration = 0; iteration < 4 && remaining > 1e-6; iteration++) {
      let total = 0;
      for (let i = 0; i < 3; i++) {
        const k = found[i], limit = edge[k] ? EDGE_LOWER_LIMIT : INTERIOR_LOWER_LIMIT;
        if (original[k] - heights[k] < limit - 1e-5) total += Math.max(0, weights[i]);
      }
      if (total < 1e-8) break;
      const requested = remaining / total;
      let changed = 0;
      for (let i = 0; i < 3; i++) {
        if (weights[i] <= 1e-8) continue;
        const k = found[i], limit = edge[k] ? EDGE_LOWER_LIMIT : INTERIOR_LOWER_LIMIT;
        const room = Math.max(0, limit - (original[k] - heights[k]));
        const delta = Math.min(room, requested);
        heights[k] -= delta;
        changed += delta * weights[i];
      }
      if (changed < 1e-8) break;
      remaining -= changed;
    }
    if (remaining > 1e-4) limited++;
  }

  for (let i = 0; i < roadSamples.length; i += 5) {
    const x = roadSamples[i], y = roadSamples[i + 1], z = roadSamples[i + 2];
    const tx = roadSamples[i + 3], tz = roadSamples[i + 4];
    for (const lateral of [-4.2, 0, 4.2]) lower(x - tz * lateral, z + tx * lateral, y - ROAD_MARGIN);
  }
  for (const lake of lakes) {
    for (let dz = -lake.rz * 1.3; dz <= lake.rz * 1.3; dz += 3) {
      for (let dx = -lake.rx * 1.3; dx <= lake.rx * 1.3; dx += 3) {
        const x = lake.x + dx, z = lake.z + dz;
        if (lakeRadial(lake, x, z) < 1.04) lower(x, z, lake.y - LAKE_MARGIN);
      }
    }
  }
  if (limited) throw new Error(`distant terrain could not clear ${limited} road/lake samples safely`);

  // A loaded chunk may temporarily expose *any* permitted LOD at its border.
  // Its edge is piecewise linear at 5/10/20 m. Lower the 20 m background edge
  // to the lower envelope of those actual, road-corrected profiles. Checking
  // every finest-LOD breakpoint also bounds the portions between them.
  let border = null;
  if (edgeHeight || edgeLevels) {
    if (typeof edgeHeight !== "function" || typeof edgeLevels !== "function")
      throw new Error("distant terrain needs both chunk boundary queries");
    const finestStep = CHUNK / Math.max(...LOD_SEGMENTS), pieces = STEP / finestStep;
    if (!Number.isInteger(pieces) || !LOD_SEGMENTS.every((seg) => Number.isInteger(seg / OUTER_SEGMENTS)))
      throw new Error("incompatible chunk boundary spacings");
    const caches = new Map(LOD_SEGMENTS.map((seg) => [seg, new Map()])), levelCache = new Map();
    function exactHeight(x, z, seg) {
      const step = CHUNK / seg, side = WORLD_SIZE / step + 1;
      const id = Math.round((x + HALF) / step) + Math.round((z + HALF) / step) * side;
      const cache = caches.get(seg);
      if (!cache) throw new Error("unknown streamed boundary LOD");
      let h = cache.get(id);
      if (h === undefined) {
        h = edgeHeight(x, z, seg);
        if (!Number.isFinite(h)) throw new Error("chunk boundary height must be finite");
        cache.set(id, h);
      }
      return h;
    }
    function streamHeight(x, z, dx, dz, distance, seg) {
      const step = CHUNK / seg, start = Math.floor(distance / step) * step;
      const end = Math.min(STEP, start + step), t = end === start ? 0 : (distance - start) / (end - start);
      return exactHeight(x + dx * start, z + dz * start, seg) * (1 - t) +
        exactHeight(x + dx * end, z + dz * end, seg) * t;
    }
    function levelsAt(cx, cz) {
      const key = `${cx},${cz}`;
      if (!levelCache.has(key)) {
        const levels = edgeLevels(cx, cz);
        if (!Array.isArray(levels) || !levels.length || !levels.every((seg) => caches.has(seg)))
          throw new Error("invalid streamed boundary LODs");
        levelCache.set(key, levels);
      }
      return levelCache.get(key);
    }
    function walkBorders(visit) {
      for (let axis = 0; axis < 2; axis++) for (let b = 0; b <= TILES; b++) for (let q = 0; q < FINE; q++) {
        const gx = axis ? q : b * FINE_PER_TILE, gz = axis ? b * FINE_PER_TILE : q;
        const a = lookup[gz * side + gx], c = lookup[(gz + 1 - axis) * side + gx + axis];
        if (a < 0 || c < 0) throw new Error("missing distant terrain border vertex");
        const x = xs[a], z = zs[a], dx = axis, dz = 1 - axis;
        const cx = Math.floor((x + (axis ? EPSILON : 0)) / CHUNK);
        const cz = Math.floor((z + (axis ? 0 : EPSILON)) / CHUNK);
        const adjacent = axis ? [[cx, cz - 1], [cx, cz]] : [[cx - 1, cz], [cx, cz]];
        const allowed = new Set();
        for (const [ix, iz] of adjacent) {
          if (ix < -TILES / 2 || ix >= TILES / 2 || iz < -TILES / 2 || iz >= TILES / 2) continue;
          for (const seg of levelsAt(ix, iz)) allowed.add(seg);
        }
        if (!allowed.size) throw new Error("missing streamed boundary LOD");
        for (let k = 0; k <= pieces; k++) {
          const t = k / pieces, distance = k * finestStep;
          let lowest = Infinity, highest = -Infinity;
          for (const seg of allowed) {
            const h = streamHeight(x, z, dx, dz, distance, seg);
            lowest = Math.min(lowest, h); highest = Math.max(highest, h);
          }
          visit(a, c, t, lowest, highest);
        }
      }
    }
    let capped = 0;
    walkBorders((a, b, t, lowest) => {
      let remaining = heights[a] * (1 - t) + heights[b] * t - lowest + 0.01;
      for (let i = 0; i < 3 && remaining > 1e-6; i++) {
        const wa = 1 - t, wb = t;
        const roomA = Math.max(0, EDGE_LOWER_LIMIT - (original[a] - heights[a]));
        const roomB = Math.max(0, EDGE_LOWER_LIMIT - (original[b] - heights[b]));
        const available = (roomA > 1e-6 ? wa : 0) + (roomB > 1e-6 ? wb : 0);
        if (available < 1e-8) break;
        const request = remaining / available;
        const da = wa > 1e-8 ? Math.min(roomA, request) : 0;
        const db = wb > 1e-8 ? Math.min(roomB, request) : 0;
        heights[a] -= da; heights[b] -= db;
        const change = da * wa + db * wb;
        if (change < 1e-8) break;
        remaining -= change;
      }
      if (remaining > 1e-4) capped++;
    });
    let above = -Infinity, below = Infinity;
    walkBorders((a, b, t, lowest, highest) => {
      const h = heights[a] * (1 - t) + heights[b] * t;
      above = Math.max(above, h - lowest); below = Math.min(below, h - highest);
    });
    // If the shared edge cannot fit inside a chunk skirt, retain the original
    // fog/streamer fallback rather than hiding a hole or an exposed ridge.
    if (capped || above > -0.005 || below < -SKIRT_DEPTH + 0.005)
      throw new Error(`distant terrain could not stitch safely (${capped} capped; ${below.toFixed(2)} to ${above.toFixed(2)} m)`);
    border = { above, below };
  }

  const count = xs.length, positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2), splats = new Float32Array(count * 4);
  const tint = new THREE.Color(), n = new THREE.Vector3(), w = new Float32Array(4);
  let maxLower = 0;
  for (let i = 0; i < count; i++) {
    const j = i * 3, x = xs[i], z = zs[i], h = original[i];
    positions[j] = x; positions[j + 1] = heights[i]; positions[j + 2] = z;
    normal(x, z, n);
    color(h, n.y, x, z, tint);
    colors[j] = tint.r; colors[j + 1] = tint.g; colors[j + 2] = tint.b;
    uv[i * 2] = x / 24; uv[i * 2 + 1] = z / 24;
    splat(h, n.y, x, z, w); splats.set(w, i * 4);
    maxLower = Math.max(maxLower, h - heights[i]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("splatWeights", new THREE.BufferAttribute(splats, 4));
  const IndexArray = count <= 65535 ? Uint16Array : Uint32Array;
  geometry.setIndex(new THREE.BufferAttribute(new IndexArray(indices), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.userData.horizon = { vertices: count, triangles: indices.length / 3,
    edgeSpacing: STEP, edgeLowerLimit: EDGE_LOWER_LIMIT, maxLower, border };
  return geometry;
}

/** Own the background mesh and the small loaded-chunk mask texture. */
export function createHorizon({ scene, chunks, terrainMaterial, splatMaps = null, roads, lakes = [] } = {}) {
  if (!scene?.isScene || !chunks?.stats || !chunks?.keys || !terrainMaterial?.isMaterial)
    throw new Error("distant terrain requires a scene, chunk streamer and terrain material");
  const hasBoundaries = typeof chunks.boundaryHeight === "function" && typeof chunks.boundaryLevels === "function";
  const geometry = buildHorizonGeometry({ roads, lakes,
    edgeHeight: hasBoundaries ? (x, z, seg) => chunks.boundaryHeight(x, z, seg) : null,
    edgeLevels: hasBoundaries ? (cx, cz) => chunks.boundaryLevels(cx, cz) : null });
  const material = new THREE.MeshStandardMaterial({ vertexColors: true,
    color: terrainMaterial.color, roughness: terrainMaterial.roughness, metalness: terrainMaterial.metalness,
    envMapIntensity: terrainMaterial.envMapIntensity, map: terrainMaterial.map,
    normalMap: terrainMaterial.normalMap, roughnessMap: terrainMaterial.roughnessMap });
  material.normalScale.copy(terrainMaterial.normalScale);
  if (splatMaps) applySplatMapping(material, splatMaps);

  // One texel per world chunk. Only draw the background where no streamed
  // chunk exists; this avoids z-fighting and cannot cover local roads or lakes.
  const data = new Uint8Array(TILES * TILES * 4);
  const mask = new THREE.DataTexture(data, TILES, TILES, THREE.RGBAFormat, THREE.UnsignedByteType);
  mask.name = "valemoor.loaded-terrain-mask";
  mask.minFilter = mask.magFilter = THREE.NearestFilter;
  mask.generateMipmaps = false;
  const uniforms = { uHorizonLoaded: { value: mask } };
  const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>",
      "#include <common>\nvarying vec2 vHorizonWorld;").replace("#include <begin_vertex>",
      "#include <begin_vertex>\nvHorizonWorld = (modelMatrix * vec4(position, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>",
      "#include <common>\nuniform sampler2D uHorizonLoaded;\nvarying vec2 vHorizonWorld;")
      .replace("#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
        vec2 hCell = clamp(floor((vHorizonWorld + vec2(${HALF.toFixed(1)})) / ${CHUNK.toFixed(1)}),
          vec2(0.0), vec2(${(TILES - 1).toFixed(1)}));
        if (texture2D(uHorizonLoaded, (hCell + vec2(0.5)) / ${TILES.toFixed(1)}).r > 0.5) discard;`);
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|valemoor-horizon-mask-v2`;
  material.userData.horizon = uniforms;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "distant-terrain";
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  let disposed = false, lastGenerated = -1, lastEvicted = -1, lastLoaded = -1;
  function sync() {
    if (disposed) return false;
    const stats = chunks.stats();
    if (stats.generated === lastGenerated && stats.evicted === lastEvicted && stats.loaded === lastLoaded) return false;
    data.fill(0);
    for (const key of chunks.keys()) {
      const [cx, cz] = key.split(",").map(Number), x = cx + TILES / 2, z = cz + TILES / 2;
      if (Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < TILES && z >= 0 && z < TILES)
        data[(z * TILES + x) * 4] = 255;
    }
    mask.needsUpdate = true;
    lastGenerated = stats.generated; lastEvicted = stats.evicted; lastLoaded = stats.loaded;
    return true;
  }
  sync();
  scene.add(mesh);
  return {
    mesh, mask, uniforms, sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.remove(mesh); geometry.dispose(); material.dispose(); mask.dispose();
    },
  };
}
