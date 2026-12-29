// Reusable mirrored-camera planar capture with an oblique clip plane.
// Camera/clip math is adapted from the three.js Reflector addon (MIT).
import * as THREE from "three";

export function createPlanarCapture({ renderer, scene, camera, receiver, tier = "high", scale = 1,
  physicalPixels = false, maxSize = null, samples = 0 }) {
  const gl = renderer.getContext();
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  let maxSamples = 0, maxBuffer = renderer.capabilities?.maxTextureSize || 4096;
  try {
    maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
    maxBuffer = Math.min(maxBuffer, Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || maxBuffer);
  } catch { /* retain safe texture limit and no multisampling */ }
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
    samples: Math.max(0, Math.min(samples, maxSamples)),
  });
  const reflectedCamera = camera.clone(), matrix = new THREE.Matrix4(), nextMatrix = new THREE.Matrix4();
  const normal = new THREE.Vector3(0, 1, 0), camPos = new THREE.Vector3(), look = new THREE.Vector3();
  const view = new THREE.Vector3(), focus = new THREE.Vector3(), rotation = new THREE.Matrix4();
  const clipPlane = new THREE.Vector4(), q = new THREE.Vector4(), plane = new THREE.Plane();
  let disposed = false, captures = 0;

  function resize() {
    if (disposed) return;
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const cap = Math.min(maxBuffer, maxSize || (tier === "high" ? 1536 : tier === "mid" ? 1024 : 720));
    const dpr = physicalPixels ? (renderer.getPixelRatio?.() || 1) : 1;
    const s = Math.min(scale * dpr, cap / Math.max(w, h));
    target.setSize(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
  }
  resize();
  window.addEventListener("resize", resize);

  function render(point, planeNormal = null) {
    if (disposed || !point || !receiver.visible) return false;
    normal.set(0, 1, 0);
    if (planeNormal && Number.isFinite(planeNormal.x + planeNormal.y + planeNormal.z) && planeNormal.lengthSq() > 1e-6) {
      normal.copy(planeNormal).normalize();
      if (normal.y < 0) normal.negate();
    }
    camera.updateMatrixWorld();
    camPos.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(point, camPos);
    if (view.dot(normal) >= -0.01) return false;
    view.reflect(normal).negate().add(point);
    rotation.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rotation).add(camPos);
    focus.subVectors(point, look).reflect(normal).negate().add(point);
    reflectedCamera.position.copy(view);
    reflectedCamera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal);
    reflectedCamera.lookAt(focus);
    reflectedCamera.far = camera.far;
    reflectedCamera.updateMatrixWorld();
    reflectedCamera.projectionMatrix.copy(camera.projectionMatrix);
    reflectedCamera.projectionMatrix.elements[8] *= -1;
    reflectedCamera.projectionMatrix.elements[12] *= -1;
    nextMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(reflectedCamera.projectionMatrix).multiply(reflectedCamera.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(reflectedCamera.matrixWorldInverse);
    clipPlane.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const proj = reflectedCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
    q.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
    q.z = -1; q.w = (1 + proj.elements[10]) / proj.elements[14];
    const dot = clipPlane.dot(q);
    if (Math.abs(dot) < 1e-6) return false;
    clipPlane.multiplyScalar(2 / dot);
    proj.elements[2] = clipPlane.x; proj.elements[6] = clipPlane.y;
    proj.elements[10] = clipPlane.z + 1 - 0.003; proj.elements[14] = clipPlane.w;
    reflectedCamera.projectionMatrixInverse.copy(proj).invert();
    const oldTarget = renderer.getRenderTarget(), oldXr = renderer.xr.enabled;
    const oldShadow = renderer.shadowMap.autoUpdate, oldVisible = receiver.visible;
    try {
      receiver.visible = false;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.state.buffers.depth.setMask(true);
      if (!renderer.autoClear) renderer.clear();
      renderer.render(scene, reflectedCamera);
      matrix.copy(nextMatrix);
      captures++;
    } finally {
      receiver.visible = oldVisible;
      renderer.xr.enabled = oldXr;
      renderer.shadowMap.autoUpdate = oldShadow;
      renderer.setRenderTarget(oldTarget);
    }
    return true;
  }
  return {
    target, matrix, reflectedCamera, render, resize,
    get captures() { return captures; },
    dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener("resize", resize);
      target.dispose();
    },
  };
}
