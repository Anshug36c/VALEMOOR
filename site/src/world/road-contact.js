// A bounded, smoothly weighted approximation of the banked road's height for
// the existing kinematic wheel alignment. An optional fine-terrain sampler can
// blend the driver toward the rendered terrain away from roads. Neither changes
// horizontal dynamics; junction and mixed-LOD ambiguities still remain.
import { WORLD_SIZE } from "./terrain.js";

const HALF = WORLD_SIZE / 2;
const CELL = 32;
const RADIUS = 14.5;
const ROAD_HALF_WIDTH = 4.2;
const ROAD_LIFT = 0.08;
const MAX_BANK_RISE = 0.42;
const FADE_START = 5.4;
const FADE_END = 9;
const GROUND_BLEND_END = 12;

const cell = (v) => Math.floor((v + HALF) / CELL);
const key = (x, z) => (x + 512) + (z + 512) * 1024;
function smoothstep(a, b, value) {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Create an optional, road-relative wheel-height sampler. The correction is a
 * compact weighted average of nearby segment banks, rather than selecting the
 * highest overlapping triangle. It tapers off outside the road/shoulder and
 * preserves the original analytic terrain callback as a fallback.
 */
export function createRoadContact({ roads, height, ground = null }) {
  if (typeof height !== "function" || (ground !== null && typeof ground !== "function") || !Array.isArray(roads?.centreline) || roads.centreline.length < 3 ||
      !Array.isArray(roads?.spurLine) || roads.spurLine.length < 2 ||
      typeof roads.sampleLoop !== "function" || typeof roads.sampleSpur !== "function")
    throw new Error("invalid road contact inputs");
  const buckets = new Map();
  let segments = 0, disposed = false;

  function addLine(points, sample, closed) {
    const count = points.length, last = closed ? count : count - 1;
    const frames = points.map((_, i) => {
      const f = sample(i / (closed ? count : count - 1));
      const tx = f?.tangent?.x, tz = f?.tangent?.z, bank = f?.bank;
      const length = Math.hypot(tx, tz);
      if (!Number.isFinite(tx + tz + bank) || length < 1e-8 || Math.abs(bank) > 0.100001)
        throw new Error("road contact requires finite, bounded banked frames");
      return { rx: -tz / length, rz: tx / length, bank };
    });
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % count, a = points[i], b = points[j];
      const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
      if (!Number.isFinite(a.x + a.z + b.x + b.z + lengthSq))
        throw new Error("road contact requires finite centreline points");
      if (lengthSq < 1e-10) continue;
      const f = frames[i], next = frames[j];
      const left = Math.max(0, -f.bank * ROAD_HALF_WIDTH), right = Math.max(0, f.bank * ROAD_HALF_WIDTH);
      const nextLeft = Math.max(0, -next.bank * ROAD_HALF_WIDTH), nextRight = Math.max(0, next.bank * ROAD_HALF_WIDTH);
      const segment = { x: a.x, z: a.z, dx, dz, inv: 1 / lengthSq,
        left, right, dLeft: nextLeft - left, dRight: nextRight - right,
        rx: f.rx, rz: f.rz, dRx: next.rx - f.rx, dRz: next.rz - f.rz };
      segments++;
      const x0 = cell(Math.min(a.x, b.x) - RADIUS), x1 = cell(Math.max(a.x, b.x) + RADIUS);
      const z0 = cell(Math.min(a.z, b.z) - RADIUS), z1 = cell(Math.max(a.z, b.z) + RADIUS);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const id = key(x, z), bucket = buckets.get(id);
        if (bucket) bucket.push(segment); else buckets.set(id, [segment]);
      }
    }
  }
  addLine(roads.centreline, roads.sampleLoop, true);
  addLine(roads.spurLine, roads.sampleSpur, false);
  if (!segments) throw new Error("road contact found no usable segments");
  const stats = { segments, buckets: buckets.size, maxCorrection: ROAD_LIFT + MAX_BANK_RISE,
    fineGround: !!ground };
  const sample = { distance: RADIUS, offset: 0 };

  // Reused scratch: all callers consume the result synchronously, before any
  // further contact query. The nearest-distance minimum is continuous across
  // the expanded segment buckets, even where several segments overlap.
  function sampleAt(x, z) {
    sample.distance = RADIUS; sample.offset = 0;
    if (disposed || !Number.isFinite(x + z)) return sample;
    const bucket = buckets.get(key(cell(x), cell(z)));
    if (!bucket) return sample;
    let closestSq = RADIUS * RADIUS, weightSum = 0, weightedRise = 0;
    for (let i = 0; i < bucket.length; i++) {
      const s = bucket[i];
      const u = Math.max(0, Math.min(1, ((x - s.x) * s.dx + (z - s.z) * s.dz) * s.inv));
      const ex = x - (s.x + s.dx * u), ez = z - (s.z + s.dz * u), distanceSq = ex * ex + ez * ez;
      if (distanceSq >= RADIUS * RADIUS) continue;
      closestSq = Math.min(closestSq, distanceSq);
      // This compact kernel is continuous across segment and bucket edges.
      const distance = Math.sqrt(distanceSq);
      const weight = (1 - smoothstep(12, RADIUS, distance)) * Math.exp(-distanceSq / 4);
      if (weight < 1e-28) continue;
      const rx = s.rx + s.dRx * u, rz = s.rz + s.dRz * u;
      const inv = 1 / (Math.hypot(rx, rz) || 1), lateral = (rx * ex + rz * ez) * inv;
      const left = s.left + s.dLeft * u, right = s.right + s.dRight * u;
      const across = Math.max(0, Math.min(1, (lateral + ROAD_HALF_WIDTH) / (2 * ROAD_HALF_WIDTH)));
      weightedRise += (ROAD_LIFT + left + (right - left) * across) * weight;
      weightSum += weight;
    }
    sample.distance = Math.sqrt(closestSq);
    if (weightSum < 1e-28) return sample;
    const fade = 1 - smoothstep(FADE_START, FADE_END, sample.distance);
    sample.offset = Math.max(0, Math.min(ROAD_LIFT + MAX_BANK_RISE, weightedRise / weightSum)) * fade;
    return sample;
  }
  function offsetAt(x, z) { return sampleAt(x, z).offset; }
  function contactHeight(x, z) { return height(x, z) + offsetAt(x, z); }
  function driveHeight(x, z) {
    if (!ground || disposed) return contactHeight(x, z);
    const q = sampleAt(x, z), mix = smoothstep(FADE_START, GROUND_BLEND_END, q.distance);
    if (mix <= 0) return height(x, z) + q.offset;
    const meshHeight = ground(x, z);
    if (mix >= 1 && Number.isFinite(meshHeight)) return meshHeight;
    const roadHeight = height(x, z) + q.offset;
    return Number.isFinite(meshHeight) ? roadHeight + (meshHeight - roadHeight) * mix : roadHeight;
  }
  return {
    heightAt: contactHeight, driveHeightAt: driveHeight, offsetAt, stats,
    get disposed() { return disposed; },
    dispose() { if (!disposed) { disposed = true; buckets.clear(); } },
  };
}
