// A real mirrored-camera planar capture for the currently generated lake.
// Reuses the road probe's clip-plane implementation at a lower resolution and
// updates only while the lake is visible, amortizing the extra scene render.
import * as THREE from "three";
import { createPlanarCapture } from "./planar-capture.js";

export function createLakeReflection({ renderer, scene, camera, water, tier = "high", captureOptions = null }) {
  const mesh = water?.meshes?.[0], uniforms = mesh?.material?.uniforms;
  if (!mesh || !uniforms?.uWaterReflection) return null;
  const capture = createPlanarCapture({ renderer, scene, camera, receiver: mesh, tier,
    scale: tier === "high" ? 0.65 : tier === "mid" ? 0.5 : 0.4, ...captureOptions });
  capture.target.texture.name = "valemoor.planar-lake-reflection";
  uniforms.uWaterReflection.value = capture.target.texture;
  uniforms.uWaterReflectionMatrix.value = capture.matrix;
  const planePoint = new THREE.Vector3(), projection = new THREE.Matrix4(), frustum = new THREE.Frustum();
  let frame = 0, disposed = false;
  function render() {
    if (disposed || !mesh.visible) return false;
    camera.updateMatrixWorld();
    mesh.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    const lake = mesh.userData.lake;
    const near = Math.hypot(camera.position.x - lake.x, camera.position.z - lake.z) < 1100;
    const visible = near && camera.position.y > lake.y + 0.05 && frustum.intersectsObject(mesh);
    if (!visible) { uniforms.uWaterReflectionStrength.value = 0; return false; }
    const interval = tier === "high" ? 2 : 3;
    if (capture.captures && frame++ % interval !== 0) return false;
    planePoint.set(lake.x, lake.y, lake.z);
    const captured = capture.render(planePoint);
    if (captured) uniforms.uWaterReflectionStrength.value = 0.72;
    return captured;
  }
  return {
    target: capture.target, uniforms, render, resize: capture.resize,
    get captures() { return capture.captures; },
    dispose() {
      if (disposed) return;
      disposed = true;
      uniforms.uWaterReflection.value = null;
      uniforms.uWaterReflectionStrength.value = 0;
      capture.dispose();
    },
  };
}
