// Licensed player vehicles. Files are requested only for the selected profile;
// traffic continues to use its cheaper procedural geometry. Models are original
// designs or a concept study, not representations of licensed manufacturers.
import * as THREE from "three";
import { applyCarFlake } from "../render/car-paint.js";

export const HERO_VEHICLES = Object.freeze({
  miravel: { file: "concept.glb", rig: "concept", paint: "Paint 1 Carmine", label: "Car Concept" },
  aeris: { file: "widebody-drift-coupe.glb", rig: "vinish", paint: "Paint_Drift_Purple", label: "Widebody Drift Coupe" },
  solace: { file: "hypercar.glb", rig: "vinish", paint: "Paint_Lava", label: "Hypercar" },
  kestrel: { file: "grand-tourer.glb", rig: "vinish", paint: "Paint_Maroon", label: "Grand Tourer" },
  strada: { file: "sixties-sports-coupe.glb", rig: "vinish", paint: "Paint_Forest", label: "Sixties Sports Coupe" },
  lumen: { file: "electric-sports-saloon.glb", rig: "vinish", paint: "Paint_Pearl", label: "Electric Sports Saloon" },
  bravado: { file: "muscle-coupe.glb", rig: "vinish", paint: "Paint_Orange", label: "Muscle Coupe" },
  terra: { file: "boxy-off-roader.glb", rig: "vinish", paint: "Paint_Sand", label: "Boxy Off-Roader" },
});

const WHEEL_NAMES = {
  vinish: ["Wheel_FR", "Wheel_FL", "Wheel_RR", "Wheel_RL"],
  concept: ["WheelFrontR", "WheelFrontL", "WheelRearR", "WheelRearL"],
};
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// Capture ownership BEFORE the shared scene reflection is attached. In
// particular, the dynamic cube reflection belongs to graphics, not the car.
function collectResources(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  return { geometries, materials, textures };
}

function releaseResources({ geometries, materials, textures }) {
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  const images = new Set();
  for (const texture of textures) {
    const image = texture.source?.data;
    if (image?.close) images.add(image);
    texture.dispose();
  }
  for (const image of images) image.close();
  geometries.clear(); materials.clear(); textures.clear();
}

function findMaterial(resources, name) {
  return [...resources.materials].find((material) => material.name === name) || null;
}

/**
 * Adapt the imported model to the existing +Z-forward driver contract. The
 * visual radii are per wheel (the source has staggered tyres), while the
 * bicycle simulation retains one effective radius. Brake calipers follow
 * the steering and suspension pivots but do not spin with the rotors.
 */
export function createHeroAssembly(root, profile, spec, { paintEffects = true, tier = "high" } = {}) {
  const resources = collectResources(root);
  try {
    const names = WHEEL_NAMES[spec.rig];
    if (!names) throw new Error(`unsupported vehicle rig ${spec.rig}`);
    const sources = names.map((name) => root.getObjectByName(name));
    if (sources.some((wheel) => !wheel)) throw new Error(`${spec.label}: one or more wheel pivots are missing`);
    const paintMat = findMaterial(resources, spec.paint);
    const tailMat = findMaterial(resources, spec.rig === "concept" ? "Brakelight" : "LED_Red") ||
      findMaterial(resources, "Lens_Red") || findMaterial(resources, "Lamp_RedDark");
    const headMat = findMaterial(resources, spec.rig === "concept" ? "Headlight" : "LED") ||
      findMaterial(resources, "Lamp_Glass");
    if (!paintMat || !tailMat?.emissive) throw new Error(`${spec.label}: paint or rear lamp material missing`);
    if (headMat?.emissive && headMat.emissive.getHex() === 0) headMat.emissive.set(0xffe9c9);

    // The concept's refractive glass forces a whole-scene transmission render
    // for every reflection capture. Keep the physical version on high; low and
    // mid intentionally use cheaper alpha-blended glass, not refraction.
    const glass = spec.rig === "concept" ? findMaterial(resources, "Glass") : null;
    if (glass?.transmission > 0 && tier !== "high") {
      glass.transmission = 0;
      glass.transparent = true;
      glass.opacity = 0.28;
      glass.depthWrite = false;
      glass.forceSinglePass = true;
      glass.userData.approximateGlass = true;
      glass.needsUpdate = true;
    }

    // Static PBR geometry can cast and receive the game's cascaded shadows.
    // Transparent glazing should not cast an opaque shadow map silhouette.
    root.traverse((object) => {
      if (!object.isMesh) return;
      const mats = Array.isArray(object.material) ? object.material : [object.material];
      object.castShadow = !mats.some((m) => m?.transparent || m?.transmission > 0);
      object.receiveShadow = true;
    });
    paintMat.color.set(profile.color);
    if (paintEffects && paintMat.isMeshPhysicalMaterial) applyCarFlake(paintMat);
    paintMat.envMapIntensity = 1.3;
    if (tailMat.emissive.getHex() === 0) tailMat.emissive.set(0x9f0904);
    tailMat.emissiveIntensity = 1.3;
    tailMat.needsUpdate = true;

    root.updateMatrixWorld(true);
    const wheels = [], rotors = [], calipers = [], radii = [];
    const undoConceptSteer = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.PI / 6);
    for (let i = 0; i < sources.length; i++) {
      const wheel = sources[i];
      // The source groups have nontrivial parents; attach preserves the world
      // transform before placing them beneath our steering and spin pivots.
      root.attach(wheel);
      const position = wheel.position.clone();
      const radius = position.y; // source tyres rest on y=0, in metres
      if (!(radius > 0.15 && radius < 0.75)) throw new Error(`${spec.label}: invalid tyre radius ${radius}`);
      if (spec.rig === "concept" && i < 2) wheel.quaternion.premultiply(undoConceptSteer);
      const pivot = new THREE.Group(), rotor = new THREE.Group();
      pivot.name = `vehicle-wheel-pivot-${i}`;
      rotor.name = `vehicle-wheel-rotor-${i}`;
      pivot.position.copy(position);
      root.add(pivot); pivot.add(rotor);
      wheel.position.set(0, 0, 0);
      rotor.add(wheel);
      if (spec.rig === "concept") {
        const pad = wheel.getObjectByName(`${names[i]}BrakePad`);
        if (!pad) throw new Error(`${spec.label}: brake caliper missing from ${names[i]}`);
        const fixedCaliper = new THREE.Group();
        fixedCaliper.name = `vehicle-brake-caliper-${i}`;
        fixedCaliper.quaternion.copy(wheel.quaternion);
        wheel.remove(pad); fixedCaliper.add(pad); pivot.add(fixedCaliper);
        calipers.push(fixedCaliper);
      } else {
        // Preparation separated the static caliper triangles from Body. Keep
        // their world rest transform when parenting them to the steering hub.
        const pad = root.getObjectByName(`BrakeCaliper_${names[i].slice(-2)}`);
        if (!pad) throw new Error(`${spec.label}: brake caliper missing from ${names[i]}`);
        pivot.attach(pad);
        calipers.push(pad);
      }
      wheels.push(pivot); rotors.push(rotor); radii.push(radius);
    }
    // The original assets' axles are not always centered on z=0. Recenter
    // the complete body so the average contacts match the physics axle frame.
    const front = (wheels[0].position.z + wheels[1].position.z) * 0.5;
    const rear = (wheels[2].position.z + wheels[3].position.z) * 0.5;
    root.position.z -= (front + rear) * 0.5;

    const steering = root.getObjectByName(spec.rig === "concept" ? "InteriorSteeringCylinder" : "Steering_Wheel");
    if (!steering) throw new Error(`${spec.label}: steering wheel missing`);
    const steeringBase = steering.quaternion.clone(), steerRotation = new THREE.Quaternion();
    const group = new THREE.Group();
    group.name = `hero-${profile.id}`;
    group.add(root);
    let disposed = false;
    return {
      group, wheels, rotors, calipers, radii, steering, kind: "hero", asset: spec.label,
      materials: { paintMat, tailMat, headMat },
      syncParts(car, brake) {
        tailMat.emissiveIntensity = 1.3 + 5 * brake;
        for (let i = 0; i < 4; i++) {
          wheels[i].position.y = radii[i] + (car.wheelOffsets?.[i] || 0);
          wheels[i].rotation.y = i < 2 ? -car.steerAngle : 0;
          // An outer +X spin pivot works on BOTH sides, even though the
          // right-hand imported wheel is rotated 180 degrees about Y.
          rotors[i].rotation.x = car.wheelSpin * car.wheelRadius / radii[i];
        }
        // Steering wheel rotates about its own column, not world vertical.
        steering.quaternion.copy(steeringBase).multiply(steerRotation.setFromAxisAngle(Z_AXIS, -car.steerAngle * 4));
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        group.remove(root);
        releaseResources(resources);
      },
    };
  } catch (error) {
    releaseResources(resources);
    throw error;
  }
}

/** Resolve a fresh, independently owned assembly. Abort superseded downloads. */
export async function loadHeroVisual(profile, options = {}) {
  const spec = HERO_VEHICLES[profile.id];
  if (!spec) return null;
  const { signal } = options;
  const aborted = () => Object.assign(new Error("vehicle request cancelled"), { name: "AbortError" });
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  if (signal?.aborted) throw aborted();
  const url = new URL(`../../assets/vehicles/${spec.file}`, import.meta.url).href;
  // The GLBs are self-contained. Fetch directly so a rapid garage swap can
  // cancel the network transfer even in browsers without AbortSignal.any().
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`vehicle asset HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (signal?.aborted) throw aborted();
  const gltf = await new GLTFLoader().parseAsync(bytes, new URL(".", url).href);
  if (signal?.aborted) {
    // Parsing/image decoding cannot be cancelled, but its resources can be
    // released immediately when a superseded parse finishes.
    releaseResources(collectResources(gltf.scene));
    throw aborted();
  }
  return createHeroAssembly(gltf.scene, profile, spec, options);
}
