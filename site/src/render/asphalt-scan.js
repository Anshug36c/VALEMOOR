// Optional, locally bundled CC0 asphalt. The procedural road stays usable
// until all three maps have loaded; a partial failure never installs a mixture.
import * as THREE from "three";

const TILE_REPEAT = 12 / 4.04; // road UVs are world x/z divided by 12 metres

export function createScannedAsphalt({ material, tier = "low", anisotropy = 1, wet = false,
  loader = new THREE.TextureLoader() } = {}) {
  if (!material?.map || !material.normalMap || !material.roughnessMap || !material.userData.parallax) {
    throw new Error("scanned asphalt requires the procedural PBR fallback");
  }
  const uniforms = material.userData.parallax;
  const original = {
    map: material.map, normalMap: material.normalMap, roughnessMap: material.roughnessMap,
    height: uniforms.uParallaxHeight.value, scale: uniforms.uParallaxScale.value,
    color: material.color.clone(), normalScale: material.normalScale.clone(),
  };
  const size = tier === "high" ? "2k" : "1k";
  const folder = new URL("../../assets/materials/asphalt_04/", import.meta.url);
  const urls = [`color-${size}.webp`, `normal-${size}.webp`, `height-roughness-${size}.webp`]
    .map((name) => new URL(name, folder).href);
  let status = "loading", owned = [], disposed = false, error = null;

  function release(textures) {
    for (const texture of new Set(textures)) texture?.dispose?.();
  }
  function configure(texture, color) {
    if (!texture?.isTexture) throw new Error("invalid asphalt texture");
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.setScalar(TILE_REPEAT);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.max(1, Math.min(16, anisotropy || 1));
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.needsUpdate = true;
  }
  const ready = Promise.allSettled(urls.map((url) => Promise.resolve().then(() => loader.loadAsync(url)))).then((results) => {
    const textures = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    const failed = results.find((r) => r.status === "rejected");
    if (disposed || failed) {
      release(textures);
      if (!disposed) { status = "fallback"; error = failed.reason; }
      return status;
    }
    const [color, normal, packed] = textures;
    try {
      configure(color, true); configure(normal, false); configure(packed, false);
    } catch (reason) {
      release(textures.filter((texture) => texture?.dispose));
      status = "fallback"; error = reason;
      return status;
    }
    owned = textures;
    material.map = color;
    material.normalMap = normal;
    material.roughnessMap = packed; // green channel
    uniforms.uParallaxHeight.value = packed; // red channel
    uniforms.uParallaxScale.value = 0.006;
    material.color.set(wet ? "#b9c0c6" : "#f1f1f1");
    material.normalScale.set(0.48, 0.48);
    material.userData.asphaltSource = "polyhaven-asphalt-04";
    material.needsUpdate = true;
    status = "ready";
    return status;
  });

  return {
    ready, urls,
    get status() { return status; },
    get error() { return error; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (status === "ready") {
        // Do not leave the material referencing textures we are about to free.
        if (material.map === owned[0]) { material.map = original.map; material.color.copy(original.color); }
        if (material.normalMap === owned[1]) { material.normalMap = original.normalMap; material.normalScale.copy(original.normalScale); }
        if (material.roughnessMap === owned[2]) material.roughnessMap = original.roughnessMap;
        if (uniforms.uParallaxHeight.value === owned[2]) {
          uniforms.uParallaxHeight.value = original.height;
          uniforms.uParallaxScale.value = original.scale;
        }
        if (material.userData.asphaltSource === "polyhaven-asphalt-04") delete material.userData.asphaltSource;
        material.needsUpdate = true;
        release(owned);
        owned = [];
      }
      status = "disposed";
    },
  };
}
