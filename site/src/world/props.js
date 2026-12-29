// Instanced vegetation and rocks (M3, M8). Three tree species and shrubs placed
// by altitude, slope and a clumped forest mask, with Poisson-disk spacing,
// clear road verges and lake shores.
// Draw calls: broadleaf trunk + canopy, conifer trunk + cones, shrubs, rocks.
import * as THREE from "three";
import { heightAt, normalAt, roadInfluenceAt, isWaterAt } from "./terrain.js";
import { createPoissonGrid } from "./poisson.js";
import { addFoliageScattering } from "../render/scattering.js";
import { createWind } from "../render/wind.js";
import { buildFractalTree, createLeafTexture } from "./fractal-tree.js";
import { createLeafAtlas } from "./leaf-atlas.js";

const VERGE = 0.2; // road influence above this keeps vegetation out (~12 m from centreline)
const UP = new THREE.Vector3(0, 1, 0);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Concatenate non-indexed copies of several geometries into one buffer.
function mergeGeos(parts) {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const n = flat.reduce((s, g) => s + g.getAttribute("position").count, 0);
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0, t = 0;
  for (const g of flat) {
    const p = g.getAttribute("position").array;
    const q = g.getAttribute("normal").array;
    pos.set(p, o);
    nor.set(q, o);
    const tex = g.getAttribute("uv");
    if (tex) uv.set(tex.array, t);
    o += p.length; t += p.length / 3 * 2;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  for (let i = 0; i < flat.length; i++) if (flat[i] !== parts[i]) flat[i].dispose();
  return out;
}

function makeTrunk(height = 2.4, rTop = 0.16, rBot = 0.26) {
  const g = new THREE.CylinderGeometry(rTop, rBot, height, 5, 1);
  g.translate(0, height / 2, 0);
  return g;
}

function makeConifer() { // three stacked cones, merged into one geometry
  const tiers = [[1.6, 2.6, 2.4], [1.2, 2.2, 3.9], [0.75, 1.7, 5.2]];
  const parts = tiers.map(([r, h, y]) => {
    const c = new THREE.ConeGeometry(r, h, 7, 1);
    c.translate(0, y, 0);
    return c;
  });
  const conifer = mergeGeos(parts);
  parts.forEach((g) => g.dispose());
  return conifer;
}

function makeShrub() {
  // Reuse the existing leaf cutout rather than a solid faceted green blob.
  // Three crossed cards remain cheaper than the former icosahedron.
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const card = new THREE.PlaneGeometry(2.0, 1.6);
    if (i === 2) card.rotateX(-0.38);
    card.rotateY(i * Math.PI / 3);
    card.translate(0, 0.65, 0);
    parts.push(card);
  }
  const shrub = mergeGeos(parts);
  parts.forEach((g) => g.dispose());
  return shrub;
}

function makeRock() {
  const g = new THREE.DodecahedronGeometry(1, 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.82 + 0.36 * Math.abs(Math.sin(x * 3.1 + y * 2.3 + z * 1.7));
    p.setXYZ(i, x * n, y * n * 0.7, z * n);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.boundingSphere.radius += 0.3; // bounds include the vertex displacement
  return g;
}

function instanced(geo, mat, cap, shadow) {
  const m = new THREE.InstancedMesh(geo, mat, cap);
  m.castShadow = m.receiveShadow = shadow;
  m.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  return m;
}

export function createProps({ scene, tier, roads = null, scattering = false, sunDir = null, displacementMap = null,
  imageLeaves = false, anisotropy = 1, alphaToCoverage = false, seed = 0xa11ce }) {
  const rng = mulberry32(seed);
  const caps = {
    broad: tier === "low" ? 300 : tier === "mid" ? 450 : tier === "ultra" ? 750 : 600,
    conifer: tier === "low" ? 250 : tier === "mid" ? 380 : tier === "ultra" ? 650 : 520,
    shrub: tier === "low" ? 500 : tier === "mid" ? 800 : tier === "ultra" ? 1400 : 1100,
    rock: tier === "low" ? 140 : tier === "ultra" ? 320 : 260,
  };

  const fractal = buildFractalTree({ depth: imageLeaves && (tier === "high" || tier === "ultra") ? 4 : 3,
    cardsPerTip: tier === "ultra" ? 4 : 3, seed: seed ^ 0x7ee5 });
  const trunkGeo = fractal.wood;
  const canopyGeo = fractal.foliage;
  const leafTexture = createLeafTexture({ seed: seed ^ 0x1eaf });
  leafTexture.anisotropy = Math.max(1, Math.min(16, anisotropy || 1));
  const coniferTrunkGeo = makeTrunk(2.0, 0.12, 0.2);
  const coniferGeo = makeConifer();
  const shrubGeo = makeShrub();
  const rockGeo = makeRock();

  const barkMat = new THREE.MeshStandardMaterial({ color: "#4a3a2c", roughness: 0.95, metalness: 0 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: "#71974d", roughness: 0.9, metalness: 0,
    map: leafTexture, alphaTest: 0.48, alphaToCoverage, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  const coniferMat = new THREE.MeshStandardMaterial({ color: "#3e7251", roughness: 0.92, metalness: 0 });
  const shrubMat = canopyMat; // shared cutout, filtering, wind and light response
  const rockMat = new THREE.MeshStandardMaterial({ color: "#8d8578", roughness: 0.92, metalness: 0,
    displacementMap, displacementScale: 0.28, displacementBias: -0.14 });
  if (scattering && sunDir) {
    addFoliageScattering(canopyMat, sunDir, 0.32);
    addFoliageScattering(coniferMat, sunDir, 0.24);
  }

  // Foliage and its shadow depth pass use exactly the same wind uniforms.
  const wind = createWind();
  [canopyMat, coniferMat].forEach(wind.attach);
  const windDepth = wind.attach(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const windLeafDepth = wind.attach(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking,
    map: leafTexture, alphaTest: 0.48, side: THREE.DoubleSide }));
  const leafAtlas = imageLeaves ? createLeafAtlas({ material: canopyMat, shadowMaterial: windLeafDepth, anisotropy }) : null;

  const broadTrunks = instanced(trunkGeo, barkMat, caps.broad, true);
  const broadCanopies = instanced(canopyGeo, canopyMat, caps.broad, true);
  const coniferTrunks = instanced(coniferTrunkGeo, barkMat, caps.conifer, true);
  const coniferCones = instanced(coniferGeo, coniferMat, caps.conifer, true);
  const shrubs = instanced(shrubGeo, shrubMat, caps.shrub, false);
  const rocks = instanced(rockGeo, rockMat, caps.rock, true);
  broadCanopies.customDepthMaterial = windLeafDepth;
  coniferCones.customDepthMaterial = windDepth;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const col = new THREE.Color();
  const n = { broad: 0, conifer: 0, shrub: 0, rock: 0 };
  const treeGrid = createPoissonGrid(13);
  const grids = { broad: treeGrid, conifer: treeGrid, shrub: createPoissonGrid(5.5), rock: createPoissonGrid(6) };

  // Shared placement rules. `sample` picks a candidate; `accept` returns false to skip.
  function place(kind, attempts, radius, accept, put) {
    for (let i = 0; i < attempts && n[kind] < caps[kind]; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * radius;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (isWaterAt(x, z, 3) || roadInfluenceAt(x, z) > VERGE) continue;
      const h = heightAt(x, z);
      normalAt(x, z, nrm);
      if (!accept(x, z, h) || !grids[kind].tryAdd(x, z)) continue;
      put(x, h, z, n[kind]++);
    }
  }

  // forest mask: clumps, not uniform scatter (shared by the two tree species)
  const forest = (x, z) => Math.sin(x * 0.0031) * Math.cos(z * 0.0027) + Math.sin((x + z) * 0.0013);

  function putBroad(x, h, z, i) {
    const s = 0.7 + rng() * 1.5;
    pos.set(x, h - 0.1, z);
    q.setFromAxisAngle(UP, rng() * Math.PI * 2);
    scl.set(s, s * (0.85 + rng() * 0.5), s);
    m.compose(pos, q, scl);
    broadTrunks.setMatrixAt(i, m);
    broadCanopies.setMatrixAt(i, m);
    const tint = 0.82 + rng() * 0.36;
    col.setRGB(tint * (0.9 + rng() * 0.15), tint, tint * (0.72 + rng() * 0.2));
    broadCanopies.setColorAt(i, col);
  }

  // Reserve part of the existing instance budget for forest groves visible
  // from the driving route, while leaving the road and its verge clear.
  const line = roads?.centreline || [];
  const roadsideLimit = Math.floor(caps.broad * 0.6);
  if (line.length > 2) {
    for (let i = 0; i < roadsideLimit * 5 && n.broad < roadsideLimit; i++) {
      const j = Math.floor(rng() * line.length);
      const p = line[j], a = line[(j + line.length - 1) % line.length], b = line[(j + 1) % line.length];
      const dx = b.x - a.x, dz = b.z - a.z, inv = 1 / (Math.hypot(dx, dz) || 1);
      const offset = (rng() < 0.5 ? -1 : 1) * (22 + rng() * 48);
      const x = p.x - dz * inv * offset, z = p.z + dx * inv * offset;
      if (isWaterAt(x, z, 3) || roadInfluenceAt(x, z) > VERGE) continue;
      const h = heightAt(x, z);
      normalAt(x, z, nrm);
      if (h > 70 || nrm.y < 0.72 || forest(x, z) <= 0.15 || !treeGrid.tryAdd(x, z)) continue;
      putBroad(x, h, z, n.broad++);
    }
  }
  const roadside = n.broad;
  place("broad", caps.broad * 6, 2400, (x, z, h) => {
    if (h > 70 || nrm.y < 0.72) return false;
    return forest(x, z) > 0.15;
  }, putBroad);

  place("conifer", caps.conifer * 6, 2500, (x, z, h) => {
    if (h < 35 || h > 130 || nrm.y < 0.6) return false;
    return forest(x + 900, z - 500) > -0.1; // its own clump field, mostly on the high ground
  }, (x, h, z, i) => {
    const s = 0.9 + rng() * 1.1;
    pos.set(x, h - 0.1, z);
    q.setFromAxisAngle(UP, rng() * Math.PI * 2);
    scl.set(s, s * (0.95 + rng() * 0.4), s);
    m.compose(pos, q, scl);
    coniferTrunks.setMatrixAt(i, m);
    coniferCones.setMatrixAt(i, m);
    const g = 0.5 + rng() * 0.3; // dark green to blue-green
    col.setRGB(g * 0.55, g * 0.9, g * 0.8);
    coniferCones.setColorAt(i, col);
  });

  function putShrub(x, h, z, i) {
    const s = 0.5 + rng() * 0.9;
    pos.set(x, h - 0.05, z);
    q.setFromAxisAngle(UP, rng() * Math.PI * 2);
    scl.set(s, s * (0.8 + rng() * 0.5), s);
    m.compose(pos, q, scl);
    shrubs.setMatrixAt(i, m);
    const tint = 0.9 + rng() * 0.2;
    col.setRGB(tint * (0.50 + rng() * 0.08), tint * 0.62, tint * (0.42 + rng() * 0.08));
    shrubs.setColorAt(i, col);
  }
  // Reallocate part of the existing instanced shrub budget near the route.
  // This adds visible detail without extra draw calls or blocking the road.
  const roadsideShrubLimit = Math.floor(caps.shrub * 0.38);
  if (line.length > 2) for (let i = 0; i < roadsideShrubLimit * 6 && n.shrub < roadsideShrubLimit; i++) {
    const j = Math.floor(rng() * line.length), p = line[j];
    const a = line[(j + line.length - 1) % line.length], b = line[(j + 1) % line.length];
    const dx = b.x - a.x, dz = b.z - a.z, inv = 1 / (Math.hypot(dx, dz) || 1);
    const offset = (rng() < 0.5 ? -1 : 1) * (16 + rng() * 37);
    const x = p.x - dz * inv * offset, z = p.z + dx * inv * offset;
    if (isWaterAt(x, z, 3) || roadInfluenceAt(x, z) > VERGE) continue;
    const h = heightAt(x, z);
    normalAt(x, z, nrm);
    if (h > 95 || nrm.y < 0.6 || !grids.shrub.tryAdd(x, z)) continue;
    putShrub(x, h, z, n.shrub++);
  }
  const roadsideShrubs = n.shrub;
  place("shrub", caps.shrub * 4, 2600, (x, z, h) => {
    if (h > 95 || nrm.y < 0.6) return false;
    return rng() < 0.55;
  }, putShrub);

  place("rock", caps.rock * 5, 2700, (x, z, h) => {
    const steep = nrm.y < 0.8;
    if (!steep && rng() < 0.75) return false; // mostly on slopes and high ground
    return !(h < 4 && rng() < 0.6);
  }, (x, h, z, i) => {
    const s = 0.3 + rng() * rng() * 2.4;
    pos.set(x, h - s * 0.25, z);
    q.setFromAxisAngle(UP, rng() * Math.PI * 2);
    scl.set(s, s * (0.6 + rng() * 0.8), s);
    m.compose(pos, q, scl);
    rocks.setMatrixAt(i, m);
  });

  const all = [broadTrunks, broadCanopies, coniferTrunks, coniferCones, shrubs, rocks];
  const counts = { broad: n.broad, conifer: n.conifer, shrub: n.shrub, rock: n.rock };
  broadTrunks.count = broadCanopies.count = n.broad;
  coniferTrunks.count = coniferCones.count = n.conifer;
  shrubs.count = n.shrub;
  rocks.count = n.rock;
  for (const mesh of all) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  scene.add(...all);

  return {
    counts: { trees: n.broad + n.conifer, rocks: n.rock, roadside, roadsideShrubs, ...counts },
    meshes: all, wind, leafAtlas,
    get leafTexture() { return canopyMat.map; },
    fractal: { depth: fractal.depth, segments: fractal.segments, tips: fractal.tips },
    spacing: { trees: treeGrid.minDistance, shrubs: grids.shrub.minDistance, rocks: grids.rock.minDistance },
    update(dt) { wind.update(dt); },
    dispose() {
      leafAtlas?.dispose();
      for (const mesh of all) scene.remove(mesh);
      [trunkGeo, coniferTrunkGeo, canopyGeo, coniferGeo, shrubGeo, rockGeo].forEach((g) => g.dispose());
      [barkMat, canopyMat, coniferMat, rockMat, windDepth, windLeafDepth].forEach((mat) => mat.dispose());
      leafTexture.dispose();
    },
  };
}
