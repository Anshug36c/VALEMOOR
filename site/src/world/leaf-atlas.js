// A locally bundled CC0 leaf illustration replaces the generated atlas when available.
// The same texture is bound to the visible canopy and its wind-deformed shadow.
import * as THREE from "three";

const URL = new globalThis.URL("../../assets/foliage/leaf-cluster.webp", import.meta.url).href;

export function createLeafAtlas({ material, shadowMaterial, anisotropy = 1,
  loader = new THREE.TextureLoader() } = {}) {
  if (!material?.map || !shadowMaterial?.map) throw new Error("leaf atlas requires procedural fallback maps");
  const fallback = { map: material.map, shadowMap: shadowMaterial.map, color: material.color.clone() };
  let status = "loading", disposed = false, owned = null, error = null;
  const ready = Promise.resolve().then(() => loader.loadAsync(URL)).then((texture) => {
    if (disposed) { texture?.dispose?.(); return status; }
    try {
      if (!texture?.isTexture) throw new Error("invalid leaf texture");
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = Math.max(1, Math.min(16, anisotropy || 1));
      texture.needsUpdate = true;
      owned = texture;
      material.map = shadowMaterial.map = texture;
      material.color.set("#ffffff"); // the authored atlas already contains leaf colour
      material.userData.leafSource = "ambientcg-leafset004";
      material.needsUpdate = shadowMaterial.needsUpdate = true;
      status = "ready";
    } catch (reason) {
      texture?.dispose?.();
      status = "fallback"; error = reason;
    }
    return status;
  }, (reason) => {
    if (!disposed) { status = "fallback"; error = reason; }
    return status;
  });
  return {
    ready, url: URL,
    get status() { return status; },
    get error() { return error; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (owned) {
        if (material.map === owned) { material.map = fallback.map; material.color.copy(fallback.color); }
        if (shadowMaterial.map === owned) shadowMaterial.map = fallback.shadowMap;
        if (material.userData.leafSource === "ambientcg-leafset004") delete material.userData.leafSource;
        material.needsUpdate = shadowMaterial.needsUpdate = true;
        owned.dispose(); owned = null;
      }
      status = "disposed";
    },
  };
}
