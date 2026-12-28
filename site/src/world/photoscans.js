// A small, locally bundled, decimated CC0 photogrammetry asset. Procedural
// rocks remain available if loading fails or optional materials are disabled.
import * as THREE from "three";
import { heightAt, isWaterAt, roadInfluenceAt } from "./terrain.js";

const ASSET = new URL("../../assets/photoscans/namaqualand_boulders_01_optimized.glb", import.meta.url).href;

export function createPhotoscans({ scene, roads, tier = "high", shadows, seed = 1 }) {
  let status = "loading", disposed = false;
  const meshes = [], ownedGeometries = new Set(), ownedMaterials = new Set(), ownedTextures = new Set();
  let state = seed >>> 0;
  const rand = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const cap = tier === "high" ? 24 : tier === "mid" ? 18 : 12;
  const line = roads.centreline;
  const dummy = new THREE.Object3D();

  const ready = (async () => {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const gltf = await new GLTFLoader().loadAsync(ASSET);
    const sources = [];
    gltf.scene.traverse((o) => { if (o.isMesh && o.geometry && o.material) sources.push(o); });
    if (!sources.length) throw new Error("photoscan contains no meshes");
    for (const src of sources) {
      const material = Array.isArray(src.material) ? src.material[0] : src.material;
      ownedGeometries.add(src.geometry); ownedMaterials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) ownedTextures.add(value);
      if (disposed) continue;
      material.side = THREE.FrontSide;
      shadows?.attach(material);
      const instances = new THREE.InstancedMesh(src.geometry, material, cap);
      instances.name = "photoscanned-namaqualand-boulder";
      instances.castShadow = instances.receiveShadow = true;
      instances.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      let count = 0;
      for (let i = 0; i < cap * 5 && count < cap; i++) {
        // Cover the whole route; include a cluster near the initial viewpoint.
        const u = i < 4 ? 0.08 + (i - 1.5) * 0.002 : rand();
        const j = ((Math.round(u * line.length) % line.length) + line.length) % line.length;
        const p = line[j], a = line[(j + line.length - 1) % line.length], b = line[(j + 1) % line.length];
        const dx = b.x - a.x, dz = b.z - a.z, inv = 1 / (Math.hypot(dx, dz) || 1);
        const offset = (i % 2 ? -1 : 1) * (15 + rand() * 22);
        const x = p.x - dz * inv * offset, z = p.z + dx * inv * offset;
        if (isWaterAt(x, z, 3) || roadInfluenceAt(x, z) > 0.15) continue;
        const size = 3.1 + rand() * 3.4; // source scan is ~0.5 m wide
        dummy.position.set(x, heightAt(x, z) - 0.06, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(size, size * (0.85 + rand() * 0.3), size);
        dummy.updateMatrix();
        instances.setMatrixAt(count++, dummy.matrix);
      }
      instances.count = count;
      instances.instanceMatrix.needsUpdate = true;
      instances.computeBoundingSphere();
      scene.add(instances);
      meshes.push(instances);
    }
    status = disposed ? "disposed" : "ready";
    if (disposed) release();
    return status;
  })().catch((error) => {
    status = disposed ? "disposed" : "fallback";
    if (!disposed) console.warn("Optional photoscan unavailable; using procedural rocks:", error.message);
    release();
    return status;
  });

  function release() {
    for (const mesh of meshes) scene.remove(mesh);
    meshes.length = 0;
    for (const geo of ownedGeometries) geo.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    for (const tex of ownedTextures) tex.dispose();
    ownedGeometries.clear(); ownedMaterials.clear(); ownedTextures.clear();
  }
  return {
    ready, meshes, get status() { return status; },
    dispose() { if (!disposed) { disposed = true; status = "disposed"; release(); } },
  };
}
