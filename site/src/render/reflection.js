// Mirrored planar probe for the local wet road. The non-planar banked road
// fades the projection by distance and height from its local horizontal plane.
import * as THREE from "three";
import { createPlanarCapture } from "./planar-capture.js";

export function createRoadReflection({ renderer, scene, camera, road, tier = "high" }) {
  const capture = createPlanarCapture({ renderer, scene, camera, receiver: road, tier });
  const { target, matrix: textureMatrix } = capture;
  target.texture.name = "valemoor.planar-road-reflection";
  const planePoint = new THREE.Vector3();
  const uniforms = {
    uRoadReflection: { value: target.texture },
    uRoadReflectionMatrix: { value: textureMatrix },
    uRoadReflectionCenter: { value: new THREE.Vector3() },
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
      "#include <common>\nuniform sampler2D uRoadReflection;\nuniform vec3 uRoadReflectionCenter;\nuniform float uRoadReflectionStrength;\nvarying vec4 vRoadReflection;\nvarying vec3 vRoadWorld;"
    ).replace(
      "#include <opaque_fragment>",
      `#include <opaque_fragment>
      vec2 roadReflUv = vRoadReflection.xy / max(0.0001, vRoadReflection.w);
      float roadReflInside = step(0.0, roadReflUv.x) * step(roadReflUv.x, 1.0) *
        step(0.0, roadReflUv.y) * step(roadReflUv.y, 1.0) * step(0.0, vRoadReflection.w);
      float roadReflDist = 1.0 - smoothstep(35.0, 130.0, length(vRoadWorld.xz - uRoadReflectionCenter.xz));
      float roadReflHeight = 1.0 - smoothstep(0.25, 2.4, abs(vRoadWorld.y - uRoadReflectionCenter.y));
      vec3 roadView = normalize(cameraPosition - vRoadWorld);
      float roadFresnel = pow(1.0 - clamp(roadView.y, 0.0, 1.0), 2.0);
      vec3 roadReflected = texture2D(uRoadReflection, clamp(roadReflUv, 0.001, 0.999)).rgb;
      float roadMix = uRoadReflectionStrength * (0.18 + 0.82 * roadFresnel) *
        roadReflInside * roadReflDist * roadReflHeight;
      gl_FragColor.rgb = mix(gl_FragColor.rgb, roadReflected, clamp(roadMix, 0.0, 0.65));`
    );
  };
  const cacheKey = () => `${oldCacheKey.call(material)}${disposed ? "" : "|valemoor-road-planar-v1"}`;
  material.onBeforeCompile = inject;
  material.customProgramCacheKey = cacheKey;
  material.userData.planarReflection = uniforms;
  material.needsUpdate = true;

  function render(car) {
    if (disposed || !car || !Number.isFinite(car.y) || !road.visible) return false;
    planePoint.set(car.x, car.y + 0.08, car.z);
    uniforms.uRoadReflectionCenter.value.copy(planePoint);
    return capture.render(planePoint);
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
