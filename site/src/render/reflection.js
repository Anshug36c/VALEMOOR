// A local mirrored probe follows the road's estimated slope and bank. Curved
// roads still cannot be represented exactly by one plane, so the result fades.
import * as THREE from "three";
import { createPlanarCapture } from "./planar-capture.js";

export function createRoadReflection({ renderer, scene, camera, road, tier = "high",
  captureOptions = {}, sampleHeight = null, stillInterval = 1 }) {
  const capture = createPlanarCapture({ renderer, scene, camera, receiver: road, tier, ...captureOptions });
  const { target, matrix: textureMatrix } = capture;
  target.texture.name = "valemoor.planar-road-reflection";
  const planePoint = new THREE.Vector3(), planeNormal = new THREE.Vector3(0, 1, 0);
  const lastCamera = new THREE.Vector3(), lastRotation = new THREE.Quaternion(), lastCar = new THREE.Vector3();
  let framesSinceCapture = 0, lastWidth = 0, lastHeight = 0;
  const uniforms = {
    uRoadReflection: { value: target.texture },
    uRoadReflectionMatrix: { value: textureMatrix },
    uRoadReflectionCenter: { value: new THREE.Vector3() },
    uRoadReflectionNormal: { value: new THREE.Vector3(0, 1, 0) },
    uRoadReflectionStrength: { value: 0.28 },
  };
  const material = road.material;
  const oldCompile = material.onBeforeCompile;
  const oldCacheKey = material.customProgramCacheKey;
  const oldUniforms = material.userData.planarReflection;
  let disposed = false;
  const inject = (shader, r) => {
    oldCompile.call(material, shader, r);
    // A later CSM hook can wrap this one. A disposed probe must not inject
    // a reference to its released target even when that wrapper is still live.
    if (disposed) return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nuniform mat4 uRoadReflectionMatrix;\nvarying vec4 vRoadReflection;\nvarying vec3 vRoadWorld;"
    ).replace(
      "#include <worldpos_vertex>",
      `#include <worldpos_vertex>
      vec4 roadWorld = modelMatrix * vec4(transformed, 1.0);
      vRoadWorld = roadWorld.xyz;
      vRoadReflection = uRoadReflectionMatrix * roadWorld;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform sampler2D uRoadReflection;\nuniform vec3 uRoadReflectionCenter;\nuniform vec3 uRoadReflectionNormal;\nuniform float uRoadReflectionStrength;\nvarying vec4 vRoadReflection;\nvarying vec3 vRoadWorld;"
    ).replace(
      "#include <opaque_fragment>",
      `#include <opaque_fragment>
      vec2 roadReflUv = vRoadReflection.xy / max(0.0001, vRoadReflection.w);
      float roadReflInside = step(0.0, roadReflUv.x) * step(roadReflUv.x, 1.0) *
        step(0.0, roadReflUv.y) * step(roadReflUv.y, 1.0) * step(0.0, vRoadReflection.w);
      float roadReflDist = 1.0 - smoothstep(35.0, 130.0, length(vRoadWorld.xz - uRoadReflectionCenter.xz));
      float roadReflHeight = 1.0 - smoothstep(0.25, 2.4, abs(dot(vRoadWorld - uRoadReflectionCenter, uRoadReflectionNormal)));
      vec3 roadView = normalize(cameraPosition - vRoadWorld);
      float roadFresnel = pow(1.0 - clamp(dot(roadView, uRoadReflectionNormal), 0.0, 1.0), 2.0);
      vec3 roadReflected = texture2D(uRoadReflection, clamp(roadReflUv, 0.001, 0.999)).rgb;
      float roadMix = uRoadReflectionStrength * (0.18 + 0.82 * roadFresnel) *
        roadReflInside * roadReflDist * roadReflHeight;
      gl_FragColor.rgb = mix(gl_FragColor.rgb, roadReflected, clamp(roadMix, 0.0, 0.65));`
    );
  };
  const cacheKey = () => `${oldCacheKey.call(material)}${disposed ? "" : "|valemoor-road-planar-v2"}`;
  material.onBeforeCompile = inject;
  material.customProgramCacheKey = cacheKey;
  material.userData.planarReflection = uniforms;
  material.needsUpdate = true;

  function render(car) {
    if (disposed || !car || !Number.isFinite(car.x + car.y + car.z) || !road.visible) return false;
    // Reuse the capture only while both camera and car are effectively still.
    // Moving views are recaptured rather than deliberately smearing the road.
    framesSinceCapture++;
    if (capture.captures && target.width === lastWidth && target.height === lastHeight &&
        framesSinceCapture < Math.max(1, stillInterval) && Math.abs(car.speed || 0) < 0.4 &&
        lastCamera.distanceToSquared(camera.position) < 0.0004 && lastRotation.angleTo(camera.quaternion) < 0.002 &&
        lastCar.distanceToSquared(planePoint.set(car.x, car.y, car.z)) < 0.0004) return false;
    planePoint.set(car.x, car.y + 0.08, car.z);
    planeNormal.set(0, 1, 0);
    if (typeof sampleHeight === "function") {
      // Finite differences estimate local pitch and bank; clamp on abrupt
      // junctions so the optical approximation cannot tilt unpredictably.
      try {
        const h = sampleHeight(car.x, car.z), dx = (sampleHeight(car.x + 2, car.z) - sampleHeight(car.x - 2, car.z)) / 4;
        const dz = (sampleHeight(car.x, car.z + 2) - sampleHeight(car.x, car.z - 2)) / 4;
        if (Number.isFinite(h + dx + dz)) {
          planePoint.y = h + 0.015;
          planeNormal.set(-THREE.MathUtils.clamp(dx, -0.35, 0.35), 1, -THREE.MathUtils.clamp(dz, -0.35, 0.35)).normalize();
        }
      } catch { /* retain horizontal fallback */ }
    }
    const captured = capture.render(planePoint, planeNormal);
    if (captured) {
      uniforms.uRoadReflectionCenter.value.copy(planePoint);
      uniforms.uRoadReflectionNormal.value.copy(planeNormal);
      lastCamera.copy(camera.position); lastRotation.copy(camera.quaternion); lastCar.set(car.x, car.y, car.z);
      lastWidth = target.width; lastHeight = target.height; framesSinceCapture = 0;
    }
    return captured;
  }
  return {
    render, resize: capture.resize, target, uniforms,
    get captures() { return capture.captures; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (material.onBeforeCompile === inject) material.onBeforeCompile = oldCompile;
      if (material.customProgramCacheKey === cacheKey) material.customProgramCacheKey = oldCacheKey;
      if (material.userData.planarReflection === uniforms) {
        if (oldUniforms === undefined) delete material.userData.planarReflection;
        else material.userData.planarReflection = oldUniforms;
      }
      material.needsUpdate = true;
      capture.dispose();
    },
  };
}
