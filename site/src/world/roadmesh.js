// Road meshes (M3): one draw call per layer. Carriageway uses a dark asphalt,
// markings and kerbs use polygonOffset so they never z-fight the ribbon.
import * as THREE from "three";
import { applyParallax } from "../render/parallax.js";

// wet: darker, glossier asphalt so the sky env and the sun glint on it (M6 FX bit 4)
export function addRoadMeshes(scene, roads, { wet = false, maps = null } = {}) {
  const mk = (color, rough, metal, offset, env = 0.7) => new THREE.MeshStandardMaterial({
    color, roughness: rough, metalness: metal, envMapIntensity: env,
    polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset,
  });
  const roadMat = wet ? mk("#25282c", 0.38, 0.04, 1, 1.0) : mk("#2e3134", 0.72, 0.02, 1);
  if (maps) {
    roadMat.map = maps.color;
    roadMat.normalMap = maps.normal;
    // Subtle grain reads as damp asphalt; a stronger normal looked like water.
    roadMat.normalScale.set(0.28, 0.28);
    roadMat.roughnessMap = maps.roughness;
    applyParallax(roadMat, maps.height);
  }
  const markMat = new THREE.MeshStandardMaterial({
    color: "#e8e4d8", roughness: 0.6, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const kerbMat = new THREE.MeshStandardMaterial({
    color: "#9a958a", roughness: 0.9, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: "#7d7466", roughness: 0.97, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const names = ["road", "edgeL", "edgeR", "dash", "kerbR", "kerbL", "shoulder"];
  let road = null;
  roads.geometries.forEach((g, i) => {
    const mat = i === 0 ? roadMat : i === 6 ? shoulderMat : i === 4 || i === 5 ? kerbMat : markMat;
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false; // ground-level geometry never casts
    mesh.name = names[i];
    if (i === 0) road = mesh;
    scene.add(mesh);
  });
  return { road, roadMaterial: roadMat };
}
