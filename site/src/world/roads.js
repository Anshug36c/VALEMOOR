// Road network: Catmull-Rom splines → banked ribbon mesh + markings + kerbs,
// plus a rasterised influence field the terrain blends against (M3).
// One draw call per layer for the whole network.
import * as THREE from "three";
import { WORLD_SIZE, baseHeight, setRoadField } from "./terrain.js";

const SAMPLE_STEP = 3; // metres between cross-sections
const HALF_W = 4.2; // half carriageway
const LIFT = 0.08; // keeps the ribbon clear of the terrain (no z-fighting)
const FIELD_CELL = 8;
const FIELD_RES = Math.ceil(WORLD_SIZE / FIELD_CELL);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smooth(y, window, closed) {
  const n = y.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = -window; k <= window; k++) {
      let j = i + k;
      if (closed) j = (j + n) % n;
      else j = Math.max(0, Math.min(n - 1, j));
      s += y[j]; c++;
    }
    out[i] = s / c;
  }
  return out;
}

function buildCenterlines(seed) {
  const rng = mulberry32(seed ^ 0x51ed);
  // main loop through the valley
  const loopPts = [];
  const N = 16;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const rj = 0.72 + rng() * 0.55;
    loopPts.push(new THREE.Vector3(Math.cos(a) * 980 * rj, 0, Math.sin(a) * 690 * rj));
  }
  const loop = new THREE.CatmullRomCurve3(loopPts, true, "catmullrom", 0.5);
  // spur: from the loop out to a mountain vista
  const start = loop.getPointAt(0.62);
  const spur = new THREE.CatmullRomCurve3([
    start.clone(),
    new THREE.Vector3(1450, 0, 900),
    new THREE.Vector3(1950, 0, 1500),
    new THREE.Vector3(2150, 0, 2150),
  ], false, "catmullrom", 0.5);
  return { loop, spur };
}

function sampleCurve(curve, closed) {
  const len = curve.getLength();
  const count = Math.max(2, Math.round(len / SAMPLE_STEP));
  const pts = [];
  const last = closed ? count - 1 : count;
  for (let i = 0; i <= last; i++) pts.push(curve.getPointAt(i / count));
  return pts;
}

function elevations(pts, closed) {
  const y = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i++) y[i] = baseHeight(pts[i].x, pts[i].z);
  const sm = smooth(y, pts.length > 60 ? 14 : 6, closed);
  for (let i = 0; i < pts.length; i++) pts[i].y = sm[i];
  return pts;
}

/** Cross-section frames with central-difference curvature, including the loop seam. */
function frames(pts, closed) {
  const n = pts.length;
  const UP = new THREE.Vector3(0, 1, 0);
  const tangent = [];
  const at = (i) => closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i));
  for (let i = 0; i < n; i++) {
    const t = new THREE.Vector3().subVectors(pts[at(i + 1)], pts[at(i - 1)]);
    t.y = 0;
    if (t.lengthSq() < 1e-8) t.set(1, 0, 0);
    tangent.push(t.normalize());
  }
  return pts.map((p, i) => {
    const t = tangent[i];
    const right = new THREE.Vector3().crossVectors(t, UP).normalize();
    const up = new THREE.Vector3().crossVectors(right, t).normalize();
    const before = tangent[at(i - 1)], after = tangent[at(i + 1)];
    const angle = Math.atan2(before.x * after.z - before.z * after.x, before.dot(after));
    const a = pts[at(i - 1)], b = pts[at(i + 1)];
    const distance = Math.hypot(b.x - a.x, b.z - a.z) || SAMPLE_STEP;
    const turn = angle / distance;
    const bank = Math.max(-0.1, Math.min(0.1, -turn * 34));
    return { p, t, right, up, turn, bank };
  });
}

/** Arc-length-ish sampler over the same elevated frames used by the ribbon. */
function makeSampler(f, closed) {
  return (progress) => {
    const u = closed ? ((progress % 1) + 1) % 1 : Math.max(0, Math.min(1, progress));
    const p = u * (closed ? f.length : f.length - 1);
    const i = Math.min(f.length - 1, Math.floor(p));
    const j = closed ? (i + 1) % f.length : Math.min(i + 1, f.length - 1);
    const t = p - i;
    return {
      position: f[i].p.clone().lerp(f[j].p, t),
      tangent: f[i].t.clone().lerp(f[j].t, t).normalize(),
      curvature: THREE.MathUtils.lerp(f[i].turn, f[j].turn, t),
      bank: THREE.MathUtils.lerp(f[i].bank, f[j].bank, t),
    };
  };
}

/**
 * Indexed strip swept along frames. cross = [{s, dy}] in metres.
 * skip(i) punches gaps (dashes). Winding is chosen so normals point up/out.
 */
function strip(framesArr, cross, skip, closed) {
  const cs = cross.length;
  const runs = [];
  let run = [];
  for (let i = 0; i < framesArr.length; i++) {
    if (skip && skip(i)) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(i);
  }
  if (run.length) runs.push(run);

  const pos = [];
  const idx = [];
  const _v = new THREE.Vector3();
  for (const r of runs) {
    if (r.length < 2) continue;
    const base = pos.length / 3;
    for (const i of r) {
      const f = framesArr[i];
      // The carriageway has just two vertices across each frame. Its surface
      // therefore interpolates linearly between the banked edges; applying
      // max(0, bank * s) separately to a centre marking puts that marking below
      // the interpolated road. Use the same edge-to-edge plane for every
      // strip, with a small extrapolation for the kerbs and shoulders.
      const leftRise = Math.max(0, -f.bank * HALF_W);
      const rightRise = Math.max(0, f.bank * HALF_W);
      for (const c of cross) {
        const bankRise = leftRise + (rightRise - leftRise) * ((c.s + HALF_W) / (2 * HALF_W));
        const rise = LIFT + c.dy + bankRise;
        _v.copy(f.p).addScaledVector(f.right, c.s).addScaledVector(f.up, rise);
        pos.push(_v.x, _v.y, _v.z);
      }
    }
    const full = closed && r.length === framesArr.length;
    const rows = full ? r.length : r.length - 1;
    for (let rIdx = 0; rIdx < rows; rIdx++) {
      const rowA = base + rIdx * cs;
      // full closed runs wrap last→first; open runs and dash segments don't
      const rowB = base + (full ? (rIdx + 1) % r.length : rIdx + 1) * cs;
      for (let cIdx = 0; cIdx < cs - 1; cIdx++) {
        const a = rowA + cIdx;
        const b = rowB + cIdx;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Place a narrow painted strip directly on the road's triangles. The two
// triangles in each road quad meet along A-right to B-left; simply building a
// second, narrower quad chooses a different diagonal and can put paint below
// a twisting road, even when all four corners have the right height. On
// non-planar frames, split at the same diagonal and interpolate on the road.
// Nearly planar frames retain two triangles to limit the extra render cost.
function stripMarking(framesArr, cross, skip, closed) {
  // Ascending cross-road coordinates give all markings upward winding,
  // including the right edge whose historical inputs were reversed.
  const u0 = (Math.min(cross[0].s, cross[1].s) + HALF_W) / (2 * HALF_W);
  const u1 = (Math.max(cross[0].s, cross[1].s) + HALF_W) / (2 * HALF_W);
  const lift = cross[0].dy;
  const pos = [], idx = [];
  const al = new THREE.Vector3(), ar = new THREE.Vector3();
  const bl = new THREE.Vector3(), br = new THREE.Vector3();
  const a0 = new THREE.Vector3(), a1 = new THREE.Vector3();
  const d0 = new THREE.Vector3(), d1 = new THREE.Vector3();
  const b0 = new THREE.Vector3(), b1 = new THREE.Vector3();
  function roadEdge(frame, s, out) {
    return out.copy(frame.p).addScaledVector(frame.right, s)
      .addScaledVector(frame.up, LIFT + Math.max(0, frame.bank * s));
  }
  // Dashed runs do not wrap the loop seam, matching strip()'s skip behavior.
  const rows = closed && !skip ? framesArr.length : framesArr.length - 1;
  for (let i = 0; i < rows; i++) {
    const j = (i + 1) % framesArr.length;
    if (skip && (skip(i) || skip(j))) continue;
    roadEdge(framesArr[i], -HALF_W, al); roadEdge(framesArr[i], HALF_W, ar);
    roadEdge(framesArr[j], -HALF_W, bl); roadEdge(framesArr[j], HALF_W, br);
    a0.copy(al).lerp(ar, u0); a1.copy(al).lerp(ar, u1);
    b0.copy(bl).lerp(br, u0); b1.copy(bl).lerp(br, u1);
    const base = pos.length / 3;
    // The fourth road vertex's distance from the first triangle's height
    // plane bounds the difference between a simple strip and the road. The
    // 8 mm tolerance is small compared with the 20 mm marking lift.
    const ux = ar.x - al.x, uz = ar.z - al.z, vx = bl.x - al.x, vz = bl.z - al.z;
    const det = ux * vz - uz * vx, px = br.x - al.x, pz = br.z - al.z;
    const u = (px * vz - pz * vx) / det, v = (ux * pz - uz * px) / det;
    const planeY = al.y + u * (ar.y - al.y) + v * (bl.y - al.y);
    if (Number.isFinite(planeY) && Math.abs(br.y - planeY) < 0.008) {
      for (const point of [a0, a1, b0, b1]) pos.push(point.x, point.y + lift, point.z);
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    } else {
      d0.copy(ar).lerp(bl, 1 - u0); d1.copy(ar).lerp(bl, 1 - u1);
      for (const point of [a0, a1, d0, d1, b0, b1]) pos.push(point.x, point.y + lift, point.z);
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2,
        base + 2, base + 3, base + 4, base + 3, base + 5, base + 4);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Sample the nearest *polyline* segment in XZ near the road. Interpolating
// the old 8 m height raster could bury the ribbon on a steep, winding spur.
// Each expanded segment is inserted in every grid cell it can influence, so
// heightAt needs only one lookup even far from the road. The raster remains
// available as a cheap vegetation-exclusion estimate.
function buildRoadSampler(loopPts, spurPts) {
  const CELL = 32, RADIUS = 14.5, buckets = new Map();
  const scratch = { distance: 0, height: 0 };
  const key = (x, z) => (x + 512) + (z + 512) * 1024;
  const cell = (v) => Math.floor((v + WORLD_SIZE / 2) / CELL);
  function addLine(points, closed) {
    const last = closed ? points.length : points.length - 1;
    for (let i = 0; i < last; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-10) continue;
      const segment = { x: a.x, z: a.z, y: a.y, dx, dz, dy: b.y - a.y, inv: 1 / lengthSq };
      const x0 = cell(Math.min(a.x, b.x) - RADIUS), x1 = cell(Math.max(a.x, b.x) + RADIUS);
      const z0 = cell(Math.min(a.z, b.z) - RADIUS), z1 = cell(Math.max(a.z, b.z) + RADIUS);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const k = key(x, z), bucket = buckets.get(k);
        if (bucket) bucket.push(segment); else buckets.set(k, [segment]);
      }
    }
  }
  addLine(loopPts, true); addLine(spurPts, false);
  return (x, z) => {
    const bucket = buckets.get(key(cell(x), cell(z)));
    if (!bucket) return null;
    let best = RADIUS * RADIUS, h = 0, found = false;
    for (let i = 0; i < bucket.length; i++) {
      const p = bucket[i], u = Math.max(0, Math.min(1, ((x - p.x) * p.dx + (z - p.z) * p.dz) * p.inv));
      const ex = x - (p.x + p.dx * u), ez = z - (p.z + p.dz * u), d = ex * ex + ez * ez;
      if (d < best) { best = d; h = p.y + p.dy * u; found = true; }
    }
    if (!found) return null;
    scratch.distance = Math.sqrt(best); scratch.height = h;
    return scratch; // reused internally; callers must consume it immediately
  };
}

function rasterizeField(loopPts, spurPts) {
  const allPts = [...loopPts, ...spurPts];
  const inf = new Float32Array(FIELD_RES * FIELD_RES);
  const hgt = new Float32Array(FIELD_RES * FIELD_RES);
  const plateau = 5.5; // full influence up to this offset from centreline
  const falloff = 9;
  const R = plateau + falloff;
  for (const p of allPts) {
    const c0x = Math.floor((p.x + WORLD_SIZE / 2 - R) / FIELD_CELL);
    const c0z = Math.floor((p.z + WORLD_SIZE / 2 - R) / FIELD_CELL);
    const c1x = Math.ceil((p.x + WORLD_SIZE / 2 + R) / FIELD_CELL);
    const c1z = Math.ceil((p.z + WORLD_SIZE / 2 + R) / FIELD_CELL);
    for (let gz = Math.max(0, c0z); gz <= Math.min(FIELD_RES - 1, c1z); gz++) {
      for (let gx = Math.max(0, c0x); gx <= Math.min(FIELD_RES - 1, c1x); gx++) {
        const wx = -WORLD_SIZE / 2 + gx * FIELD_CELL;
        const wz = -WORLD_SIZE / 2 + gz * FIELD_CELL;
        const d = Math.hypot(wx - p.x, wz - p.z);
        if (d > R) continue;
        const v = d <= plateau ? 1 : 1 - (d - plateau) / falloff;
        const i = gz * FIELD_RES + gx;
        if (v > inf[i]) {
          inf[i] = v;
          hgt[i] = p.y;
        }
      }
    }
  }
  setRoadField({ res: FIELD_RES, cell: FIELD_CELL, inf, hgt, nearest: buildRoadSampler(loopPts, spurPts) });
}

function merge(list) {
  const pos = [], idx = [], nor = [];
  let offset = 0;
  for (const g of list) {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    pos.push(...p.array);
    nor.push(...n.array);
    const gi = g.getIndex();
    for (let i = 0; i < gi.count; i++) idx.push(gi.getX(i) + offset);
    offset += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0, u = 0; i < pos.length; i += 3) {
    uv[u++] = pos[i] / 12;
    uv[u++] = pos[i + 2] / 12;
  }
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

export function buildRoads(seed) {
  const { loop, spur } = buildCenterlines(seed);
  const loopPts = elevations(sampleCurve(loop, true), true);
  const spurPts = elevations(sampleCurve(spur, false), false);
  // The separately smoothed open spur must meet the smoothed closed loop.
  // Feather the height correction over the first 120 m rather than a step.
  const join = loopPts[Math.round(loopPts.length * 0.62) % loopPts.length].y;
  const correction = join - spurPts[0].y;
  for (let i = 0; i < Math.min(40, spurPts.length); i++) {
    const t = 1 - i / 40;
    spurPts[i].y += correction * t * t;
  }
  const loopF = frames(loopPts, true);
  const spurF = frames(spurPts, false);

  rasterizeField(loopPts, spurPts);

  const roadCross = [{ s: -HALF_W, dy: 0 }, { s: HALF_W, dy: 0 }];
  // Marking vertices are projected onto the road triangles below; a small
  // vertical lift and material polygon offset prevent z-fighting.
  const edgeL = [{ s: -HALF_W + 0.32, dy: 0.02 }, { s: -HALF_W + 0.16, dy: 0.02 }];
  const edgeR = [{ s: HALF_W - 0.16, dy: 0.02 }, { s: HALF_W - 0.32, dy: 0.02 }];
  const centreDash = [{ s: -0.09, dy: 0.02 }, { s: 0.09, dy: 0.02 }];
  const kerbR = [
    { s: HALF_W, dy: 0 }, { s: HALF_W, dy: 0.13 },
    { s: HALF_W + 0.4, dy: 0.13 }, { s: HALF_W + 0.4, dy: -0.7 },
  ];
  const kerbL = kerbR.map((c) => ({ s: -c.s, dy: c.dy })).reverse();
  // gravel shoulders (M8): sit just outside the kerb, inside the flattened road plateau
  const shoulderR = [{ s: HALF_W + 0.4, dy: 0.04 }, { s: HALF_W + 1.2, dy: 0.04 }];
  const shoulderL = shoulderR.map((c) => ({ s: -c.s, dy: c.dy })).reverse();

  const dash = (i) => i % 5 >= 3; // 9 m dash / 6 m gap at 3 m sampling
  const mk = (cross, skip) => merge([
    strip(loopF, cross, skip, true),
    strip(spurF, cross, skip, false),
  ]);
  const marking = (cross, skip) => merge([
    stripMarking(loopF, cross, skip, true),
    stripMarking(spurF, cross, skip, false),
  ]);

  const geometries = [
    mk(roadCross),   // 0 carriageway
    marking(edgeL),  // 1 left edge line
    marking(edgeR),  // 2 right edge line
    marking(centreDash, dash), // 3 centre dashes
    mk(kerbR),       // 4 right kerb
    mk(kerbL),       // 5 left kerb
    merge([mk(shoulderR), mk(shoulderL)]), // 6 gravel shoulders (both sides)
  ];

  const length = loop.getLength() + spur.getLength();
  return {
    geometries, length, curve: loop, centreline: loopPts, spurLine: spurPts,
    sampleLoop: makeSampler(loopF, true), sampleSpur: makeSampler(spurF, false),
  };
}
