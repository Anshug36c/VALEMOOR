// Planar reflection probe for the local wet road. A mirrored camera renders the
// scene above a horizontal plane near the car; a distance/height fade limits the
// projection on the banked, non-planar road. Reflection-camera and oblique clip
// math adapted from three.js Reflector (MIT; see vendor/three/LICENSE-three.txt).
import * as THREE from "three";

export function createRoadReflection({ renderer, scene, camera, road, tier = "high" }) {
  const gl = renderer.getContext();
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
  });
  target.texture.name = "valemoor.planar-road-reflection";
  const reflectedCamera = camera.clone();
  const textureMatrix = new THREE.Matrix4();
  const normal = new THREE.Vector3(0, 1, 0);
  const planePoint = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const view = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const rotation = new THREE.Matrix4();
  const clipPlane = new THREE.Vector4();
  const q = new THREE.Vector4();
  const plane = new THREE.Plane();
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
  const inject = (shader, r) => {
    oldCompile.call(material, shader, r);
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
  const cacheKey = () => `${oldCacheKey.call(material)}|valemoor-road-planar-v1`;
  material.onBeforeCompile = inject;
  material.customProgramCacheKey = cacheKey;
  material.userData.planarReflection = uniforms;
  material.needsUpdate = true;
  let disposed = false;

  function resize() {
    if (disposed) return;
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const cap = tier === "high" ? 1536 : tier === "mid" ? 1024 : 720;
    const scale = Math.min(1, cap / Math.max(w, h));
    target.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  }
  resize();
  window.addEventListener("resize", resize);

  function render(car) {
    if (disposed || !car || !Number.isFinite(car.y) || !road.visible) return;
    camera.updateMatrixWorld();
    planePoint.set(car.x, car.y + 0.08, car.z);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(planePoint, camPos);
    if (view.dot(normal) >= -0.01) return; // no reflection from below the plane
    view.reflect(normal).negate().add(planePoint);
    rotation.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rotation).add(camPos);
    focus.subVectors(planePoint, look).reflect(normal).negate().add(planePoint);
    reflectedCamera.position.copy(view);
    reflectedCamera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal);
    reflectedCamera.lookAt(focus);
    reflectedCamera.far = camera.far;
    reflectedCamera.updateMatrixWorld();
    reflectedCamera.projectionMatrix.copy(camera.projectionMatrix);
    reflectedCamera.projectionMatrix.elements[8] *= -1;
    reflectedCamera.projectionMatrix.elements[12] *= -1;
    textureMatrix.set(
      0.5, 0, 0, 0.5,
      0, 0.5, 0, 0.5,
      0, 0, 0.5, 0.5,
      0, 0, 0, 1
    ).multiply(reflectedCamera.projectionMatrix).multiply(reflectedCamera.matrixWorldInverse);
    uniforms.uRoadReflectionCenter.value.copy(planePoint);

    plane.setFromNormalAndCoplanarPoint(normal, planePoint).applyMatrix4(reflectedCamera.matrixWorldInverse);
    clipPlane.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const proj = reflectedCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
    q.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
    q.z = -1;
    q.w = (1 + proj.elements[10]) / proj.elements[14];
    const dot = clipPlane.dot(q);
    if (Math.abs(dot) < 1e-6) return;
    clipPlane.multiplyScalar(2 / dot);
    proj.elements[2] = clipPlane.x; proj.elements[6] = clipPlane.y;
    proj.elements[10] = clipPlane.z + 1 - 0.003; proj.elements[14] = clipPlane.w;
    reflectedCamera.projectionMatrixInverse.copy(proj).invert();

    const oldTarget = renderer.getRenderTarget();
    const oldXr = renderer.xr.enabled;
    const oldShadowUpdate = renderer.shadowMap.autoUpdate;
    const oldVisible = road.visible;
    try {
      road.visible = false; // never sample the target while writing to it
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.state.buffers.depth.setMask(true);
      if (!renderer.autoClear) renderer.clear();
      renderer.render(scene, reflectedCamera);
    } finally {
      road.visible = oldVisible;
      renderer.xr.enabled = oldXr;
      renderer.shadowMap.autoUpdate = oldShadowUpdate;
      renderer.setRenderTarget(oldTarget);
    }
  }
  return {
    render, resize, target, uniforms,
    dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener("resize", resize);
      if (material.onBeforeCompile === inject) material.onBeforeCompile = oldCompile;
      if (material.customProgramCacheKey === cacheKey) material.customProgramCacheKey = oldCacheKey;
      if (material.userData.planarReflection === uniforms) {
        if (oldUniforms === undefined) delete material.userData.planarReflection;
        else material.userData.planarReflection = oldUniforms;
      }
      material.needsUpdate = true;
      target.dispose();
    },
  };
}
