// Independent wheel/traffic contact regressions; these sample actual road
// triangles, not just the implementation's own banked centreline formula.
import { buildRoads } from "../src/world/roads.js";
import { createChunks } from "../src/world/chunks.js";
import { configureLakes } from "../src/world/lakes.js";
import { createRoadContact } from "../src/world/road-contact.js";
import { createCar, alignCar } from "../src/vehicle/physics.js";
import { DEFAULT_CAR } from "../src/vehicle/fleet.js";
import { buildLanes, createTraffic } from "../src/vehicle/traffic.js";
import { roadSurfaceIndex } from "./road-markings-section.mjs";

function quantile(values, q) {
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(q * values.length))];
}

export function runRoadContactSection({ ok, THREE, terrain }) {
  console.log("\n[19] banked wheel contact and traffic height (M13)");
  const bary = [[1 / 3, 1 / 3, 1 / 3], [.8, .1, .1], [.1, .8, .1], [.1, .1, .8], [.5, .5, 0], [0, .5, .5], [.5, 0, .5]];
  const rawError = [], contactError = [], rawWheel = [], contactWheel = [], laneError = [], trafficWheelError = [];
  const oldGroundError = [], newGroundError = [];
  let missing = 0, trafficWheelMissing = 0, finite = true, maxOffset = 0, maxEpsilon = 0, worseJumps = 0, offRoad = true, disposal = true;
  let onRoadGroundDifference = 0, newEpsilonJumps = 0, groundFallback = true;
  let pairedSteps = 0, pairedWorse05 = 0, pairedMeshWorse05 = 0, maxPairedIncrease = 0;
  let worstContact = 0, maxJumpOld = 0, maxJumpNew = 0;
  const point = new THREE.Vector3(), origin = new THREE.Vector3(), rotation = new THREE.Euler(0, 0, 0, "YXZ");
  for (const seed of [20261224, 1776, 42]) {
    terrain.initTerrain(seed);
    const roads = buildRoads(seed);
    configureLakes(roads, seed);
    const material = new THREE.MeshStandardMaterial();
    const chunks = createChunks({ scene: new THREE.Scene(), material, tier: "low", seed, roads });
    const contact = createRoadContact({ roads, height: terrain.heightAt, ground: chunks.fineHeightAt });
    const road = roads.geometries[0], p = road.getAttribute("position"), indices = road.index.array;
    const surface = roadSurfaceIndex(road);
    for (let i = 0; i < indices.length; i += 3) for (const w of bary) {
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < 3; j++) {
        const id = indices[i + j];
        x += w[j] * p.getX(id); y += w[j] * p.getY(id); z += w[j] * p.getZ(id);
      }
      const before = terrain.heightAt(x, z), offset = contact.offsetAt(x, z), after = contact.heightAt(x, z);
      finite &&= Number.isFinite(before + offset + after) && offset >= 0 && offset <= .500001;
      maxOffset = Math.max(maxOffset, offset);
      rawError.push(Math.abs(before - y)); contactError.push(Math.abs(after - y));
      worstContact = Math.max(worstContact, Math.abs(after - y));
    }
    // Four actual wheel pivots after body pitch/roll and joint travel, at
    // centre and lane offsets on both the loop and mountain spur.
    const car = createCar(DEFAULT_CAR);
    for (const kind of ["Loop", "Spur"]) for (let i = 5; i < 795; i++) {
      const q = roads[`sample${kind}`](i / 800), lateral = (i % 3 - 1) * 1.8;
      car.x = q.position.x - q.tangent.z * lateral;
      car.z = q.position.z + q.tangent.x * lateral;
      car.heading = Math.atan2(q.tangent.z, q.tangent.x);
      for (const [height, errors] of [[terrain.heightAt, rawWheel], [contact.heightAt, contactWheel]]) {
        alignCar(car, height);
        rotation.set(-car.pitch, Math.PI / 2 - car.heading, -car.roll, "YXZ");
        origin.set(car.x, car.y, car.z);
        for (let j = 0; j < 4; j++) {
          const lx = (j % 2 ? 1 : -1) * car.track / 2, lz = (j < 2 ? 1 : -1) * car.wheelbase / 2;
          point.set(lx, car.wheelRadius + car.wheelOffsets[j], lz).applyEuler(rotation).add(origin);
          const bottom = point.y - car.wheelRadius, hit = surface(point.x, point.z, bottom);
          if (!hit.hits) { missing++; continue; }
          errors.push(Math.abs(bottom - hit.nearest));
        }
      }
    }
    for (const lane of buildLanes(roads.centreline, contact.heightAt)) for (let i = 0; i < lane.n; i += 3) {
      const hit = surface(lane.x[i], lane.z[i], lane.y[i]);
      if (!hit.hits) { missing++; continue; }
      laneError.push(Math.abs(lane.y[i] - hit.nearest));
    }
    // Sample the transformed bottoms of all four instanced traffic wheels
    // against independently indexed road triangles (both travel directions).
    const traffic = createTraffic({ scene: new THREE.Scene(), centreline: roads.centreline, count: 1, seed: 9,
      start: { x: 1e6, z: 1e6 }, heightAt: contact.heightAt });
    const tc = traffic.cars[0], matrix = new THREE.Matrix4();
    for (let lane = 0; lane < 2; lane++) for (let i = 0; i < roads.centreline.length; i += 3) {
      tc.lane = lane; tc.k = i + .35; traffic.update(0, null, false);
      for (let wheel = 0; wheel < 4; wheel++) {
        traffic.wheelMeshes[0].getMatrixAt(wheel, matrix);
        const e = matrix.elements, normal = Math.hypot(e[5], e[9]);
        point.set(0, -e[5] / normal, -e[9] / normal).applyMatrix4(matrix);
        const hit = surface(point.x, point.z, point.y);
        if (!hit.hits) { trafficWheelMissing++; continue; }
        trafficWheelError.push(Math.abs(point.y - hit.nearest));
      }
    }
    traffic.dispose();
    // Compare actual wheel pivots to the reconstructed, independently checked
    // fine terrain triangles off the asphalt, on both sides of both routes.
    for (const kind of ["Loop", "Spur"]) for (let i = 0; i < 250; i++) {
      const q = roads[`sample${kind}`](i / 250);
      for (const side of [-1, 1]) {
        for (const lateral of [0, 1.8, 3.5]) {
          const x = q.position.x - q.tangent.z * side * lateral, z = q.position.z + q.tangent.x * side * lateral;
          onRoadGroundDifference = Math.max(onRoadGroundDifference, Math.abs(contact.heightAt(x, z) - contact.driveHeightAt(x, z)));
        }
        for (const lateral of [9, 11, 13, 16, 20, 24]) {
          car.x = q.position.x - q.tangent.z * side * lateral;
          car.z = q.position.z + q.tangent.x * side * lateral;
          car.heading = Math.atan2(q.tangent.z, q.tangent.x);
          for (const [height, errors] of [[contact.heightAt, oldGroundError], [contact.driveHeightAt, newGroundError]]) {
            alignCar(car, height); rotation.set(-car.pitch, Math.PI / 2 - car.heading, -car.roll, "YXZ");
            origin.set(car.x, car.y, car.z);
            for (let j = 0; j < 4; j++) {
              point.set((j % 2 ? 1 : -1) * car.track / 2, car.wheelRadius + car.wheelOffsets[j],
                (j < 2 ? 1 : -1) * car.wheelbase / 2).applyEuler(rotation).add(origin);
              const bottom = point.y - car.wheelRadius;
              if (surface(point.x, point.z, bottom).hits) continue; // a crossing is not bare ground
              errors.push(Math.abs(bottom - chunks.fineHeightAt(point.x, point.z)));
            }
          }
        }
        // This blend follows terrain mesh slopes; compare sub-millimetre
        // changes with the old sampler rather than asserting a flat ground.
        for (const lateral of [6, 8, 10, 12, 15, 20]) {
          const x = q.position.x - q.tangent.z * side * lateral, z = q.position.z + q.tangent.x * side * lateral;
          const dx = q.tangent.x * .0001, dz = q.tangent.z * .0001;
          const oldJump = Math.abs(contact.heightAt(x + dx, z + dz) - contact.heightAt(x - dx, z - dz));
          const newJump = Math.abs(contact.driveHeightAt(x + dx, z + dz) - contact.driveHeightAt(x - dx, z - dz));
          if (newJump > oldJump + .005) newEpsilonJumps++;
        }
        // Compare *paired* 0.1 m steps, not just their separate quantiles.
        // A terrain triangle can legitimately be steeper than analytic height;
        // compare the signed step with that same fine-mesh slope as well.
        let previous = null;
        for (let j = 0; j <= 190; j++) {
          const lateral = side * (3 + j * .1);
          const x = q.position.x - q.tangent.z * lateral, z = q.position.z + q.tangent.x * lateral;
          const old = contact.heightAt(x, z), next = contact.driveHeightAt(x, z), mesh = chunks.fineHeightAt(x, z);
          if (previous) {
            const oldStep = old - previous.old, newStep = next - previous.next, meshStep = mesh - previous.mesh;
            const increase = Math.abs(newStep) - Math.abs(oldStep);
            pairedSteps++;
            if (increase > .05) pairedWorse05++;
            if (Math.abs(newStep - meshStep) > Math.abs(oldStep - meshStep) + .05) pairedMeshWorse05++;
            maxPairedIncrease = Math.max(maxPairedIncrease, increase);
          }
          previous = { old, next, mesh };
        }
      }
    }
    // Check the correction itself on either side of segment boundaries and
    // compare finite lateral steps with the unmodified analytic height. The
    // underlying nearest-road height can still jump at overlapping routes.
    for (const kind of ["Loop", "Spur"]) for (let i = 0; i < 500; i++) {
      const q = roads[`sample${kind}`](i / 500);
      for (const side of [-1, 1]) {
        let oldPrevious = null, newPrevious = null;
        for (let j = 0; j <= 70; j++) {
          const lateral = side * (3 + j * .1), x = q.position.x - q.tangent.z * lateral, z = q.position.z + q.tangent.x * lateral;
          const old = terrain.heightAt(x, z), next = contact.heightAt(x, z), epsilon = .0001;
          const a = contact.offsetAt(x - q.tangent.x * epsilon, z - q.tangent.z * epsilon);
          const b = contact.offsetAt(x + q.tangent.x * epsilon, z + q.tangent.z * epsilon);
          maxEpsilon = Math.max(maxEpsilon, Math.abs(a - b));
          if (oldPrevious !== null) {
            const oldJump = Math.abs(old - oldPrevious), newJump = Math.abs(next - newPrevious);
            maxJumpOld = Math.max(maxJumpOld, oldJump); maxJumpNew = Math.max(maxJumpNew, newJump);
            if (newJump > oldJump + .05) worseJumps++;
          }
          oldPrevious = old; newPrevious = next;
        }
      }
    }
    offRoad &&= contact.offsetAt(2990, -2990) === 0;
    const q = roads.sampleLoop(.17).position, ground = terrain.heightAt(q.x, q.z);
    chunks.dispose(); chunks.dispose(); material.dispose();
    groundFallback &&= contact.driveHeightAt(2800, -2800) === contact.heightAt(2800, -2800);
    contact.dispose(); contact.dispose();
    disposal &&= contact.disposed && contact.offsetAt(q.x, q.z) === 0 && contact.heightAt(q.x, q.z) === ground &&
      contact.driveHeightAt(q.x, q.z) === ground;
    roads.geometries.forEach((geometry) => geometry.dispose());
  }
  const roadOld95 = quantile(rawError, .95), roadNew95 = quantile(contactError, .95);
  const wheelOld95 = quantile(rawWheel, .95), wheelNew95 = quantile(contactWheel, .95), lane95 = quantile(laneError, .95);
  ok(finite && maxOffset <= .500001 && offRoad && disposal,
    `road contact: bounded, finite, zero away from the route and idempotently disposed (max ${maxOffset.toFixed(3)} m)`);
  ok(contactError.length > 100000 && roadNew95 < .01 && roadNew95 < roadOld95 * .1,
    `road contact: ${contactError.length} actual-triangle samples, p95 error ${roadOld95.toFixed(3)} → ${roadNew95.toFixed(3)} m`);
  ok(missing === 0 && contactWheel.length > 15000 && wheelNew95 < .03 && wheelNew95 < wheelOld95 * .2,
    `wheel pivots: ${contactWheel.length} samples, p95 error ${wheelOld95.toFixed(3)} → ${wheelNew95.toFixed(3)} m`);
  ok(laneError.length > 3000 && lane95 < .01,
    `traffic lanes: ${laneError.length} samples, p95 centre-height error ${lane95.toFixed(4)} m`);
  const trafficWheel95 = quantile(trafficWheelError, .95), trafficWheelMax = trafficWheelError[trafficWheelError.length - 1];
  ok(trafficWheelMissing === 0 && trafficWheelError.length > 15000 && trafficWheel95 < .01,
    `traffic wheels: ${trafficWheelError.length} actual-triangle samples, p95 ${trafficWheel95.toFixed(4)} m (max ${trafficWheelMax.toFixed(3)} m)`);
  const oldGround95 = quantile(oldGroundError, .95), newGround95 = quantile(newGroundError, .95);
  const oldGroundMax = oldGroundError[oldGroundError.length - 1], newGroundMax = newGroundError[newGroundError.length - 1];
  ok(oldGroundError.length > 60000 && newGroundError.length === oldGroundError.length && newGround95 < oldGround95 * .7 &&
     onRoadGroundDifference < 1e-9 && groundFallback && newEpsilonJumps === 0,
    `off-road wheels: ${newGroundError.length} samples, p95 fine-mesh error ${oldGround95.toFixed(3)} → ${newGround95.toFixed(3)} m; road unchanged`);
  console.log(`  NOTE off-road wheel error remains: sampled max ${oldGroundMax.toFixed(3)} → ${newGroundMax.toFixed(3)} m`);
  ok(pairedSteps >= 500000 && pairedMeshWorse05 === 0,
    `off-road slopes: ${pairedSteps} paired 0.1 m steps, none >5 cm farther from the fine-mesh slope`);
  console.log(`  NOTE ${pairedWorse05} paired steps became >5 cm steeper than analytic contact; max increase ${maxPairedIncrease.toFixed(3)} m`);
  ok(maxEpsilon < .001 && worseJumps === 0,
    `road contact: sampled correction is smooth at 0.2 mm; no added >5 cm lateral jumps (max ${maxEpsilon.toFixed(6)} m)`);
  console.log(`  NOTE remaining sampled road contact error ${worstContact.toFixed(3)} m; old/new maximum 0.1 m lateral steps ${maxJumpOld.toFixed(3)}/${maxJumpNew.toFixed(3)} m`);
  let rejected = false;
  try { createRoadContact({ roads: {}, height: terrain.heightAt }); } catch { rejected = true; }
  ok(rejected, "road contact: invalid construction inputs fail closed for the caller's fallback");
  terrain.setRoadField(null); terrain.setWaterBodies([]);
}
