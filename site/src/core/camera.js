// Camera rig: chase cam behind the player car (default, "drive") + free-fly.
// Spec P.4 pass 9: spring follow, speed-driven FOV 58→70, terrain clearance.
// Owns camState; persists the mode to localStorage (legacy "cinematic" → drive).
import * as THREE from "three";
import { heightAt } from "../world/terrain.js";
import { fitVfov } from "./screen.js";

export function createCameraRig({ camera, startMode = "drive", sampleTerrain = null }) {
  const mode = startMode === "cinematic" ? "drive" : startMode;
  const camState = {
    mode,
    pos: new THREE.Vector3(),
    look: new THREE.Vector3(),
    orbitYaw: 0,
    orbitPitch: 0,
    yaw: 0.6, // free-fly orientation
    pitch: 0.18,
    dist: 8, // chase distance (m), grows with speed
    speed: 0,
    kmh: 0,
    freeVel: new THREE.Vector3(),
  };

  const _fwd = new THREE.Vector3();
  const _rgt = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _desired = new THREE.Vector3();
  const _lookOff = new THREE.Vector3();
  let snapped = false;
  let lastFov = -1; // -1 forces the first FOV write (and re-fit after a resize)
  let aspect = camera.aspect || 1;

  // The resident triangle sampler can be unavailable while chunks stream.
  // Never let an optional callback failure break the original analytic camera.
  function visibleGround(x, z) {
    if (typeof sampleTerrain === "function") {
      try {
        const h = sampleTerrain(x, z);
        if (Number.isFinite(h)) return h;
      } catch { /* use analytic fallback */ }
    }
    return heightAt(x, z);
  }
  function clearanceGround(x, z) {
    const analytic = heightAt(x, z);
    return typeof sampleTerrain === "function" ? Math.max(analytic, visibleGround(x, z)) : analytic;
  }

  // Writes the base FOV, fitted to the current aspect (portrait widens it).
  function applyFov(base) {
    camera.fov = fitVfov(base, aspect);
    camera.updateProjectionMatrix();
    lastFov = base;
  }

  /** Chase cam: spring-damped position, orbit-offset look, terrain clamp. */
  function driveChase(dt, look, car) {
    const speed = Math.abs(car.speed);
    camState.kmh = car.kmh;
    const yaw0 = car.heading + camState.orbitYaw;
    const fx = Math.cos(yaw0);
    const fz = Math.sin(yaw0);
    const dist = 7.2 + Math.min(7, speed * 0.13);

    _desired.set(
      car.x - fx * dist,
      car.y + 2.7 + speed * 0.012,
      car.z - fz * dist
    );
    // ground clearance for the camera itself
    const ground = clearanceGround(_desired.x, _desired.z) + 1.6;
    if (_desired.y < ground) _desired.y = ground;

    const snapNow = !snapped;
    if (snapNow) {
      camState.pos.copy(_desired);
      snapped = true;
    } else {
      const kPos = 1 - Math.exp(-5.5 * dt);
      camState.pos.lerp(_desired, kPos);
    }
    // The spring path can intersect a slope even when its destination is
    // clear. Clamp against both analytic and currently resident terrain.
    camState.pos.y = Math.max(camState.pos.y, clearanceGround(camState.pos.x, camState.pos.z) + 1.6);

    // A bounded, rate-limited upward correction helps preserve sight of the
    // car over intervening terrain. It samples rather than raycasts and does
    // not promise visibility behind cliffs, props or unstreamed terrain.
    if (typeof sampleTerrain === "function" && dt > 0) {
      const targetY = car.y + 0.8;
      let required = camState.pos.y;
      for (let i = 1; i < 10; i++) {
        const t = i / 10, x = camState.pos.x + (car.x - camState.pos.x) * t;
        const z = camState.pos.z + (car.z - camState.pos.z) * t;
        required = Math.max(required, (visibleGround(x, z) + 0.15 - targetY * t) / (1 - t));
      }
      const cap = Math.max(camState.pos.y, _desired.y + 8);
      // A teleport/mode change already snaps; resolve its first view at once.
      // Normal follow remains rate-limited to reduce abrupt camera movement.
      const liftRate = snapNow ? Infinity : 35 * dt;
      camState.pos.y += Math.min(Math.max(0, Math.min(required, cap) - camState.pos.y), liftRate);
    }

    // look target: car + forward lead, orbit pitch lifts/lowers it
    const lead = 4.5 + speed * 0.07;
    _lookOff.set(fx * lead, 1.25 + Math.tan(camState.orbitPitch) * lead, fz * lead);
    camState.look.set(car.x, car.y, car.z).add(_lookOff);

    // speed → FOV (spec: 58 idle → 70 flat out)
    const fov = 58 + Math.min(1, speed / 58) * 12;
    if (Math.abs(fov - lastFov) > 0.05) applyFov(fov);
  }

  function freeFly(dt, look, actions) {
    camState.yaw -= look.dx * 0.0032;
    camState.pitch = Math.max(-1.35, Math.min(1.35, camState.pitch - look.dy * 0.0032));
    _fwd.set(
      Math.cos(camState.pitch) * Math.cos(camState.yaw),
      Math.sin(camState.pitch),
      Math.cos(camState.pitch) * Math.sin(camState.yaw)
    );
    _rgt.crossVectors(_fwd, _up).normalize();
    const boost = actions.nitro ? 3 : 1;
    camState.freeVel
      .copy(_fwd).multiplyScalar((actions.throttle - actions.brake) * 90 * boost)
      .addScaledVector(_rgt, actions.steer * 70 * boost);
    camState.pos.addScaledVector(camState.freeVel, dt);
    camState.freeVel.multiplyScalar(1 - Math.min(1, dt * 2.4));
    camState.pos.x = Math.max(-2950, Math.min(2950, camState.pos.x));
    camState.pos.z = Math.max(-2950, Math.min(2950, camState.pos.z));
    const ground = clearanceGround(camState.pos.x, camState.pos.z);
    camState.pos.y = Math.max(ground + 1.6, Math.min(600, camState.pos.y));
    camState.look.copy(camState.pos).add(_fwd);
    camState.kmh = camState.freeVel.length() * 3.6;
    if (lastFov !== 62) applyFov(62);
  }

  function update(dt, look, actions, car) {
    if (camState.mode === "drive" && car) {
      camState.orbitYaw -= look.dx * 0.003;
      camState.orbitPitch = Math.max(-0.5, Math.min(0.7, camState.orbitPitch + look.dy * 0.003));
      driveChase(dt, look, car);
    } else {
      freeFly(dt, look, actions);
    }
  }

  function toggleMode() {
    camState.mode = camState.mode === "free" ? "drive" : "free";
    try { localStorage.setItem("valemoor.cam", camState.mode); } catch { /* storage is optional */ }
    snapped = false; // re-snap when returning to chase
    if (camState.mode === "free") {
      camState.freeVel.set(0, 0, 0);
      camState.yaw = Math.atan2(
        camState.look.z - camState.pos.z,
        camState.look.x - camState.pos.x
      );
      camState.pitch = 0;
    } else {
      camState.orbitYaw = 0;
      camState.orbitPitch = 0;
    }
    return camState.mode;
  }

  return {
    camState,
    update,
    toggleMode,
    /** Force the next drive-mode frame to snap instead of spring. */
    reSnap() {
      snapped = false;
    },
    /** Call on every resize or rotation: updates the projection and re-fits the FOV. */
    setAspect(a) {
      aspect = a;
      camera.aspect = a;
      lastFov = -1;
      camera.updateProjectionMatrix();
    },
  };
}
