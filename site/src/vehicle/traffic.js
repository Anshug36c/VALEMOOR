// Traffic (M5): kinematic AI cars on two lanes either side of the loop
// centreline. Kinematic on purpose — cheap, deterministic, and it avoids the
// lane-keeping problems the tyre-model autopilot had. Each car follows its lane
// polyline at a cruise speed, with a simple car-following rule (slows behind a
// leader within 25 m). Bumps and near-misses are reported against the player.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FLEET } from "./fleet.js";
import { buildBodyGeometry, buildWheelGeometry } from "./body.js";

export const LANE_OFFSET = 2.1; // metres from centreline (lane centre, road half-width 4.2)
const SAMPLE_M = 2.9; // centreline spacing (roads.js SAMPLE_STEP)
const FOLLOW_M = 25; // car-following horizon
const HALF_LEN = 2.2; // collision box half-length (metres)
const BUMP_LAT = 1.9; // lateral overlap threshold for a bump
const NEAR_LAT = 2.9; // lateral band for a near-miss
const COOLDOWN = 2.0; // seconds between events per car
const RESPAWN_M = 450; // recycle cars farther than this from the player
const SPAWN_MIN_M = 220; // respawn at least this far from the player
const BANK_SAMPLE = 0.8; // metres to either side of each lane centre
const MAX_PITCH = 0.45, MAX_ROLL = 0.35; // visual-only limits at ambiguous overlaps

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Lightweight, open-spoke hub rather than an opaque silver disk. All ten
// faces, rings and hubs are merged once; each wheel still draws in one batch.
function trafficRimGeometry() {
  const pieces = [];
  for (const side of [-1, 1]) {
    const orient = (geometry) => {
      geometry.rotateY(side * Math.PI / 2);
      geometry.translate(side * 0.132, 0, 0);
      pieces.push(geometry);
    };
    orient(new THREE.RingGeometry(0.48, 0.62, 12));
    orient(new THREE.CircleGeometry(0.12, 12));
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.PlaneGeometry(0.075, 0.42);
      spoke.translate(0, 0.29, 0);
      spoke.rotateZ(i * Math.PI * 2 / 5);
      orient(spoke);
    }
  }
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return geometry;
}

// Preserve the existing loft and its paint/window boundary while merging its
// two material groups into vertex colours. Traffic is a distant approximation;
// its paint and glass share one material in exchange for fewer shadow draws.
function trafficBodyGeometry(profile) {
  const indexed = buildBodyGeometry(profile, 1), geometry = indexed.toNonIndexed();
  indexed.dispose();
  const paint = new THREE.Color(profile.color), glass = new THREE.Color("#19242c");
  const values = new Float32Array(geometry.getAttribute("position").count * 3);
  for (const group of geometry.groups) {
    const color = group.materialIndex === 1 ? glass : paint;
    for (let i = group.start; i < group.start + group.count; i++) {
      values[i * 3] = color.r; values[i * 3 + 1] = color.g; values[i * 3 + 2] = color.b;
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(values, 3));
  geometry.clearGroups();
  return geometry;
}

/** Build the two lanes as {x,y,z,h} arrays. Lane 0 follows the loop; lane 1 is
 *  the reverse direction offset to its own right (= the other side of the road).
 *  An optional surface sampler lifts lane centres to the banked road. */
export function buildLanes(centreline, heightAt = null) {
  const n = centreline.length;
  const make = (dir) => {
    const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n), h = new Float32Array(n);
    const pitch = new Float32Array(n), roll = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const i = dir > 0 ? j : n - 1 - j;
      const a = centreline[(i - 1 + n) % n], b = centreline[(i + 1) % n];
      let tx = b.x - a.x, tz = b.z - a.z;
      const L = Math.hypot(tx, tz) || 1;
      tx *= dir / L;
      tz *= dir / L;
      // travel direction tangent (tx,tz); its right-hand normal is (-tz, tx)
      x[j] = centreline[i].x - tz * LANE_OFFSET;
      z[j] = centreline[i].z + tx * LANE_OFFSET;
      const surfaceY = heightAt?.(x[j], z[j]);
      y[j] = Number.isFinite(surfaceY) ? surfaceY : centreline[i].y;
      h[j] = Math.atan2(tz, tx);
      // Approximate the local bank from two samples straddling this lane.
      // Bad/missing samplers simply keep the previous level visual fallback.
      const rightY = heightAt?.(x[j] - tz * BANK_SAMPLE, z[j] + tx * BANK_SAMPLE);
      const leftY = heightAt?.(x[j] + tz * BANK_SAMPLE, z[j] - tx * BANK_SAMPLE);
      if (Number.isFinite(rightY) && Number.isFinite(leftY)) {
        roll[j] = THREE.MathUtils.clamp(Math.atan2(rightY - leftY, 2 * BANK_SAMPLE), -MAX_ROLL, MAX_ROLL);
      }
    }
    // Use neighbouring lane centres for the road grade. Samples wrap across
    // the loop seam and are precomputed, not queried for every car each frame.
    for (let j = 0; j < n; j++) {
      const a = (j + n - 1) % n, b = (j + 1) % n;
      pitch[j] = THREE.MathUtils.clamp(Math.atan2(y[b] - y[a], Math.hypot(x[b] - x[a], z[b] - z[a])),
        -MAX_PITCH, MAX_PITCH);
    }
    return { x, y, z, h, pitch, roll, n };
  };
  return [make(1), make(-1)];
}

export function createTraffic({ scene, centreline, count, seed = 1, start, heightAt = null }) {
  if (count === 0) {
    const result = { bumps: 0, nearMisses: 0 };
    return { cars: [], count: 0, wheelMeshes: [],
      update() { result.bumps = result.nearMisses = 0; return result; },
      stats: () => ({ count: 0, finite: true, minGap: null }), dispose() {} };
  }
  const lanes = buildLanes(centreline, heightAt);
  const n = lanes[0].n;
  const rand = rng(seed);
  const geoCache = new Map();
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, metalness: 0.85, roughness: 0.32, envMapIntensity: 1.3,
  });

  // Merge a dark tyre and an open-spoke rim into a single vertex-coloured
  // mesh. One shared instanced batch avoids a draw per wheel per shadow pass.
  // Its unit-radius geometry is scaled to each fleet profile at runtime.
  let wheelBatch = null, wheelGeo = null, wheelMat = null;
  const axisX = new THREE.Vector3(1, 0, 0), wheelPos = new THREE.Vector3();
  const wheelRotation = new THREE.Quaternion(), wheelScale = new THREE.Vector3();
  const wheelMatrix = new THREE.Matrix4();
  if (count > 0) {
    const { tire, rim: unusedRim } = buildWheelGeometry(1, 1);
    unusedRim.dispose();
    const rim = trafficRimGeometry();
    for (const [geometry, hex] of [[tire, "#101113"], [rim, "#999c9f"]]) {
      const color = new THREE.Color(hex), values = new Float32Array(geometry.getAttribute("position").count * 3);
      for (let i = 0; i < values.length; i += 3) { values[i] = color.r; values[i + 1] = color.g; values[i + 2] = color.b; }
      geometry.setAttribute("color", new THREE.BufferAttribute(values, 3));
    }
    wheelGeo = mergeGeometries([tire, rim]);
    tire.dispose(); rim.dispose();
    if (!wheelGeo) throw new Error("could not assemble traffic wheel geometry");
    // One PBR material is a deliberate roughness/metalness compromise between
    // rubber and alloy, in return for one draw call for all traffic wheels.
    wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .25, roughness: .68, envMapIntensity: 1 });
    wheelBatch = new THREE.InstancedMesh(wheelGeo, wheelMat, count * 4);
    wheelBatch.name = "traffic-wheels";
    wheelBatch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Individual instances recycle around the world, so a static batch
    // bounding sphere would become stale after respawns.
    wheelBatch.frustumCulled = false;
    wheelBatch.castShadow = wheelBatch.receiveShadow = true;
    scene.add(wheelBatch);
  }
  let disposed = false;

  function visualFor(profile) {
    if (!geoCache.has(profile.id)) geoCache.set(profile.id, trafficBodyGeometry(profile));
    const mesh = new THREE.Mesh(geoCache.get(profile.id), bodyMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  const cars = [];
  for (let i = 0; i < count; i++) {
    const profile = FLEET[Math.floor(rand() * FLEET.length) % FLEET.length];
    const car = {
      profile, lane: i % 2, k: 0, v: 0, cruise: 12 + rand() * 7,
      x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, spin: 0, instance: i,
      cool: 0, recycleWait: 0, mesh: visualFor(profile),
    };
    scene.add(car.mesh);
    cars.push(car);
  }

  function place(car, k) {
    const L = lanes[car.lane], wrapped = ((k % n) + n) % n;
    const j = Math.floor(wrapped), next = (j + 1) % n, t = wrapped - j;
    // Preserve the fractional lane index: rounding it away every frame made
    // normal 60 Hz traffic unable to advance. Interpolate across the seam and
    // take the short angular path to avoid visible 3 m position jumps.
    car.k = wrapped;
    car.x = THREE.MathUtils.lerp(L.x[j], L.x[next], t);
    car.y = THREE.MathUtils.lerp(L.y[j], L.y[next], t);
    car.z = THREE.MathUtils.lerp(L.z[j], L.z[next], t);
    const dh = Math.atan2(Math.sin(L.h[next] - L.h[j]), Math.cos(L.h[next] - L.h[j]));
    car.h = L.h[j] + dh * t;
    car.pitch = THREE.MathUtils.lerp(L.pitch[j], L.pitch[next], t);
    car.roll = THREE.MathUtils.lerp(L.roll[j], L.roll[next], t);
    car.mesh.position.set(car.x, car.y, car.z);
    car.mesh.rotation.set(-car.pitch, Math.PI / 2 - car.h, -car.roll, "YXZ");
    car.mesh.updateMatrix();
    const { track, wheelbase, wheelRadius } = car.profile;
    wheelScale.set(1, wheelRadius, wheelRadius);
    wheelRotation.setFromAxisAngle(axisX, car.spin);
    for (let i = 0; i < 4; i++) {
      wheelPos.set((i % 2 ? 1 : -1) * track / 2, wheelRadius,
        (i < 2 ? 1 : -1) * wheelbase / 2);
      wheelMatrix.compose(wheelPos, wheelRotation, wheelScale).premultiply(car.mesh.matrix);
      wheelBatch.setMatrixAt(car.instance * 4 + i, wheelMatrix);
    }
  }

  function flushWheels() {
    if (wheelBatch) wheelBatch.instanceMatrix.needsUpdate = true;
  }

  // arc distance (metres) between two loop indices, either direction
  const arcM = (a, b) => Math.min(Math.abs(a - b), n - Math.abs(a - b)) * SAMPLE_M;

  /** Uniformly pick a free lane sample in the player's 220–450 m annulus,
   *  with ≥ 40 m of same-lane spacing. When the player is far from the loop,
   *  there may be no valid sample; return false rather than repeatedly
   *  teleporting to another point that is still beyond the recycle radius. */
  function respawn(car, p) {
    const L = lanes[car.lane], min2 = SPAWN_MIN_M * SPAWN_MIN_M, max2 = RESPAWN_M * RESPAWN_M;
    let selected = -1, seen = 0;
    for (let k = 0; k < n; k++) {
      const dx = L.x[k] - p.x, dz = L.z[k] - p.z, distance2 = dx * dx + dz * dz;
      if (distance2 < min2 || distance2 > max2) continue;
      let occupied = false;
      for (const other of cars) if (other !== car && other.lane === car.lane && arcM(other.k, k) < 40) {
        occupied = true; break;
      }
      if (occupied) continue;
      // Reservoir sampling avoids allocating an array of candidate indices.
      if (rand() * ++seen < 1) selected = k;
    }
    if (selected < 0) return false;
    place(car, selected);
    return true;
  }

  // initial placement: spread along the loop, away from the start point
  const origin = start || { x: 0, z: 0 };
  cars.forEach((car, i) => {
    // Lane arrays run in opposite directions. Interleave their physical
    // starting positions instead of putting opposing cars side-by-side.
    const laneCount = Math.ceil((count - car.lane) / 2);
    const along = (Math.floor(i / 2) + 0.5 + car.lane * 0.5) / laneCount;
    place(car, Math.floor((along % 1) * n));
    car.recycleWait = 0;
  });
  cars.forEach((car) => {
    const distance = Math.hypot(car.x - origin.x, car.z - origin.z);
    if ((distance < SPAWN_MIN_M || distance > RESPAWN_M) && !respawn(car, origin)) car.recycleWait = 2;
  });
  flushWheels();

  const result = { bumps: 0, nearMisses: 0 };
  const sampleLen = SAMPLE_M;

  function leaderGap(car) {
    // nearest car ahead in the same lane (index-based, wraps the loop)
    let best = null, bestD = Infinity;
    for (const o of cars) {
      if (o === car || o.lane !== car.lane) continue;
      const d = ((o.k - car.k + n) % n) * sampleLen;
      if (d > 0 && d < FOLLOW_M && d < bestD) { bestD = d; best = o; }
    }
    return best ? { d: bestD, v: best.v } : null;
  }

  return {
    cars,
    count: cars.length,
    wheelMeshes: wheelBatch ? [wheelBatch] : [],
    /** Advance all cars by dt. `car` = player physics car; `human` = player is driving. */
    update(dt, car, human) {
      result.bumps = 0;
      result.nearMisses = 0;
      for (const c of cars) { // gap lookups are O(N²) — N is ≤ 12
        const g = leaderGap(c);
        let target = c.cruise;
        if (g) target = Math.min(target, Math.max(0, g.v + (g.d - 10) * 0.8));
        const a = Math.max(-6, Math.min(2.5, (target - c.v) * 1.5));
        c.v = Math.max(0, c.v + a * dt);
        c.k += (c.v * dt) / sampleLen;
        c.k = ((c.k % n) + n) % n;
        c.spin = (c.spin + c.v * dt / c.profile.wheelRadius) % (Math.PI * 2);
        c.cool = Math.max(0, c.cool - dt);
        place(c, c.k);
        if (car) checkPlayer(c, car, human);
        c.recycleWait = Math.max(0, c.recycleWait - dt);
        if (car && c.recycleWait === 0 && Math.hypot(c.x - car.x, c.z - car.z) > RESPAWN_M) {
          if (!respawn(c, car)) c.recycleWait = 2; // no free slot yet: retry in 2 s
        }
      }
      flushWheels();
      return result;
    },
    /** Summary for diagnostics and selftests. */
    stats() {
      let finite = true, minGap = Infinity;
      for (const c of cars) {
        if (!Number.isFinite(c.x + c.y + c.z + c.v)) finite = false;
      }
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          if (cars[i].lane !== cars[j].lane) continue;
          const d = Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z);
          if (d < minGap) minGap = d;
        }
      }
      return { count: cars.length, finite, minGap: minGap === Infinity ? null : minGap };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const c of cars) scene.remove(c.mesh);
      if (wheelBatch) {
        scene.remove(wheelBatch);
        wheelBatch.dispose(); wheelGeo.dispose(); wheelMat.dispose();
      }
      for (const g of geoCache.values()) g.dispose();
      bodyMat.dispose();
    },
  };

  function checkPlayer(c, p, human) {
    // player position in the traffic car's frame: long = forward, lat = right
    const dx = p.x - c.x, dz = p.z - c.z;
    const cs = Math.cos(c.h), sn = Math.sin(c.h);
    const lng = dx * cs + dz * sn;
    const lat = -dx * sn + dz * cs;
    if (Math.abs(lng) > HALF_LEN * 2 || Math.abs(lat) > NEAR_LAT) return;
    if (c.cool > 0) return;
    if (Math.abs(lng) < HALF_LEN * 2 && Math.abs(lat) < BUMP_LAT) {
      // impact: shove the player sideways out of the box and scrub speed
      const push = lat >= 0 ? 1 : -1;
      p.vLat += push * 2.5;
      p.vLong *= 0.85;
      p.yawRate += push * 0.4;
      c.cool = COOLDOWN;
      result.bumps += 1;
    } else if (human) {
      c.cool = COOLDOWN;
      result.nearMisses += 1;
    }
  }
}
