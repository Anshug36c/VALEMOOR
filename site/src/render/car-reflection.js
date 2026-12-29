// Time-sliced dynamic cube reflection probe for the player paint. One face is
// captured per frame, then the physical material's PMREM is refreshed. The
// car is hidden during capture to avoid sampling the texture being written.
import * as THREE from "three";

export function createCarReflection({ renderer, scene, tier = "high", sizeOverride = null }) {
  const size = sizeOverride || (tier === "high" ? 128 : tier === "mid" ? 64 : 32);
  const hdr = !!renderer.getContext().getExtension("EXT_color_buffer_float");
  const target = new THREE.WebGLCubeRenderTarget(size, { type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true });
  target.texture.name = "valemoor.dynamic-car-reflection";
  const cube = new THREE.CubeCamera(0.25, 850, target);
  cube.coordinateSystem = renderer.coordinateSystem;
  cube.updateCoordinateSystem();
  let assembly = null, paint = null, oldEnv = null, face = -1, nextCapture = 0, cycles = 0, disposed = false;

  function attach(next) {
    if (paint && paint.envMap === target.texture) { paint.envMap = oldEnv; paint.needsUpdate = true; }
    assembly = next;
    paint = assembly?.materials?.paintMat || null;
    oldEnv = paint?.envMap || null;
    if (paint && cycles) { paint.envMap = target.texture; paint.needsUpdate = true; }
  }
  function render(car, now = performance.now()) {
    if (disposed || !car || !assembly || !paint || !Number.isFinite(car.x + car.y + car.z)) return;
    if (face < 0) {
      if (now < nextCapture) return;
      face = 0;
      cube.position.set(car.x, car.y + 0.9, car.z);
      cube.updateMatrixWorld(true);
    }
    const oldTarget = renderer.getRenderTarget(), oldFace = renderer.getActiveCubeFace(), oldMip = renderer.getActiveMipmapLevel();
    const oldXr = renderer.xr.enabled, oldShadow = renderer.shadowMap.autoUpdate, visible = assembly.group.visible;
    try {
      assembly.group.visible = false;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target, face);
      if (!renderer.autoClear) renderer.clear();
      renderer.render(scene, cube.children[face]);
    } finally {
      assembly.group.visible = visible;
      renderer.xr.enabled = oldXr;
      renderer.shadowMap.autoUpdate = oldShadow;
      renderer.setRenderTarget(oldTarget, oldFace, oldMip);
    }
    if (++face === 6) {
      face = -1; cycles++; nextCapture = now + 1200;
      target.texture.needsPMREMUpdate = true;
      if (paint.envMap !== target.texture) { paint.envMap = target.texture; paint.needsUpdate = true; }
    }
  }
  return {
    target, attach, render,
    // Schedule the next capture on a normal render without interrupting an
    // in-flight cycle. Also useful when diagnosing all six face costs.
    requestCapture() { if (!disposed) nextCapture = 0; },
    get cycles() { return cycles; }, get face() { return face; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (paint && paint.envMap === target.texture) { paint.envMap = oldEnv; paint.needsUpdate = true; }
      target.dispose();
    },
  };
}
