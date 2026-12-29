// Shadow-map controllers: a texel-snapped single sun for fallback and
// revision-matched cascaded maps for the high-quality path.
import * as THREE from "three";
import { injectPcss } from "./pcss.js";

const UP = new THREE.Vector3(0, 1, 0);

export function createShadows(sunLight, sunDir, tier, { soft = false, mapSizeOverride = null } = {}) {
  const mapSize = mapSizeOverride || (tier === "high" ? 2048 : tier === "mid" ? 1536 : 1024);
  const extent = tier === "high" ? 170 : tier === "mid" ? 140 : 110;
  const dist = 420;

  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(mapSize, mapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = dist * 2;
  sunLight.shadow.camera.left = -extent;
  sunLight.shadow.camera.right = extent;
  sunLight.shadow.camera.top = extent;
  sunLight.shadow.camera.bottom = -extent;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.radius = soft ? 3.2 : 1.6;
  sunLight.shadow.blurSamples = soft ? 12 : 8; // used only by a VSM renderer

  // Precompute the light's basis for texel snapping (sun direction is fixed).
  const zAxis = sunDir.clone().normalize(); // light-space +Z points at the sun
  let xAxis = new THREE.Vector3().crossVectors(UP, zAxis);
  if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
  xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  const texel = (2 * extent) / mapSize;

  const snapped = new THREE.Vector3();
  const center = new THREE.Vector3();

  function follow(target) {
    center.copy(target);
    // project center into light space, quantise to whole texels, project back
    const lx = center.dot(xAxis);
    const ly = center.dot(yAxis);
    const lz = center.dot(zAxis);
    const sx = Math.round(lx / texel) * texel;
    const sy = Math.round(ly / texel) * texel;
    snapped
      .set(0, 0, 0)
      .addScaledVector(xAxis, sx)
      .addScaledVector(yAxis, sy)
      .addScaledVector(zAxis, lz);

    sunLight.position.copy(snapped).addScaledVector(zAxis, dist);
    sunLight.target.position.copy(snapped);
    sunLight.target.updateMatrixWorld();
  }

  return { mode: "single", filter: "pcf", cascades: 1, lights: [sunLight], follow, update() {}, register() {}, attach() {}, dispose() {}, extent, mapSize };
}

/**
 * Real camera-frustum cascades using the revision-matched three.js CSM addon.
 * Every lit material must be registered: the cascades are one sun, not three
 * independent lights. Existing wind/splat/paint hooks are deliberately chained.
 */
export function createCascadedShadows({ scene, camera, sunLight, sunDir, tier = "high", soft = false, CSM, mapSizeOverride = null }) {
  if (!scene || !camera || !CSM) throw new Error("CSM requires a scene, camera and addon");
  const cascades = tier === "high" ? 3 : 2;
  const mapSize = mapSizeOverride || (tier === "high" ? 2048 : tier === "mid" ? 1536 : 1024);
  const csm = new CSM({
    camera, parent: scene, cascades, maxFar: tier === "high" ? 500 : tier === "mid" ? 350 : 240,
    mode: "practical", shadowMapSize: mapSize, shadowBias: -0.00035,
    lightDirection: sunDir.clone().negate().normalize(), lightIntensity: sunLight.intensity,
    lightNear: 1, lightFar: 1100, lightMargin: 300,
  });
  csm.fade = true;
  csm.updateFrustums();
  for (const light of csm.lights) {
    light.color.copy(sunLight.color);
    light.shadow.normalBias = 0.035;
    light.shadow.radius = soft ? 3.2 : 1.6;
  }
  const originalVisible = sunLight.visible, originalCast = sunLight.castShadow;
  sunLight.visible = false;
  sunLight.castShadow = false;
  const saved = new Map();
  let disposed = false, projectionKey = "";

  function attach(material) {
    if (!material || saved.has(material) || disposed) return;
    if (!(material.isMeshStandardMaterial || material.isMeshLambertMaterial || material.isMeshPhongMaterial || material.isMeshToonMaterial)) return;
    const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey;
    csm.setupMaterial(material); // addon overwrites the hook; compose rather than losing it
    const cascadeCompile = material.onBeforeCompile;
    const onDispose = () => { csm.shaders.delete(material); saved.delete(material); };
    material.addEventListener("dispose", onDispose);
    saved.set(material, { previous, previousKey, onDispose });
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      cascadeCompile.call(material, shader, renderer);
      if (soft) shader.fragmentShader = injectPcss(shader.fragmentShader);
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|valemoor-csm-${cascades}${soft ? "-pcss" : ""}`;
    material.needsUpdate = true;
  }
  function register(root) {
    root.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(attach);
    });
  }
  function resize() { if (!disposed) csm.updateFrustums(); }
  if (typeof window !== "undefined") window.addEventListener("resize", resize);
  return {
    mode: "csm", filter: soft ? "pcss" : "renderer-default", cascades, mapSize, csm, lights: csm.lights, attach, register, resize,
    follow() {}, // the cascades follow the camera, not the vehicle
    update() {
      const key = [camera.fov, camera.aspect, camera.near, camera.far, camera.zoom].join(",");
      if (key !== projectionKey) { projectionKey = key; csm.updateFrustums(); }
      csm.lightDirection.copy(sunDir).negate().normalize();
      camera.updateMatrixWorld(); csm.update();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (typeof window !== "undefined") window.removeEventListener("resize", resize);
      csm.remove(); csm.dispose();
      for (const [material, old] of saved) {
        material.removeEventListener("dispose", old.onDispose);
        material.onBeforeCompile = old.previous;
        material.customProgramCacheKey = old.previousKey;
        material.needsUpdate = true;
      }
      saved.clear();
      for (const light of csm.lights) light.shadow.dispose();
      sunLight.visible = originalVisible; sunLight.castShadow = originalCast;
    },
  };
}
