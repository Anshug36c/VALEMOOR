// Improve grazing-angle sampling on detailed vehicle maps without changing
// authored palette/nearest-filter textures or the dynamic reflection probe.
import * as THREE from "three";

const MIP_FILTERS = new Set([
  THREE.NearestMipmapNearestFilter, THREE.NearestMipmapLinearFilter,
  THREE.LinearMipmapNearestFilter, THREE.LinearMipmapLinearFilter,
]);
export function tuneVehicleTextures(root, anisotropy = 1) {
  if (!root?.traverse) return 0;
  const seen = new Set();
  const level = Math.max(1, Math.min(16, Number(anisotropy) || 1));
  root.traverse((object) => {
    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
      if (!material) continue;
      for (const [slot, texture] of Object.entries(material)) {
        if (slot === "envMap" || !texture?.isTexture || seen.has(texture)) continue;
        seen.add(texture);
        // Pixel-art/palette maps deliberately use nearest filtering. Do not
        // turn on mipmaps or blur those source textures to manufacture detail.
        if (!texture.generateMipmaps || texture.magFilter === THREE.NearestFilter || !MIP_FILTERS.has(texture.minFilter)) continue;
        if (texture.anisotropy !== level) { texture.anisotropy = level; texture.needsUpdate = true; }
      }
    }
  });
  return seen.size;
}
