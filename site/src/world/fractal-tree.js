// A shared, deterministic branching tree mesh and a procedural cutout leaf
// atlas. Each branch recursively produces smaller, rotated branches; the
// resulting geometry is instanced by props.js rather than rebuilt per tree.
import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);

function rng32(seed) {
  let n = seed >>> 0;
  return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
}

function merge(parts) {
  const flat = parts.map((g) => g.index ? g.toNonIndexed() : g);
  const count = flat.reduce((n, g) => n + g.getAttribute("position").count, 0);
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  let p = 0, t = 0;
  for (const g of flat) {
    const pos = g.getAttribute("position"), normal = g.getAttribute("normal"), uv = g.getAttribute("uv");
    positions.set(pos.array, p); normals.set(normal.array, p);
    if (uv) uvs.set(uv.array, t);
    p += pos.count * 3; t += pos.count * 2;
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  result.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  result.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  result.computeBoundingSphere();
  flat.forEach((g, i) => { if (g !== parts[i]) g.dispose(); });
  parts.forEach((g) => g.dispose());
  return result;
}

/** One low-poly self-similar branching structure plus intersecting leaf cards. */
export function buildFractalTree({ depth = 3, seed = 1, cardsPerTip = 3 } = {}) {
  depth = Math.max(2, Math.min(4, Math.floor(depth)));
  cardsPerTip = Math.max(3, Math.min(4, Math.floor(cardsPerTip)));
  const random = rng32(seed), branches = [], cards = [], tips = [];
  let segments = 0;
  function branch(start, direction, length, radius, level) {
    const end = start.clone().addScaledVector(direction, length);
    const cylinder = new THREE.CylinderGeometry(radius * 0.64, radius, length, 5, 1, true);
    cylinder.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, direction));
    cylinder.translate((start.x + end.x) * 0.5, (start.y + end.y) * 0.5, (start.z + end.z) * 0.5);
    branches.push(cylinder); segments++;
    if (level + 1 >= depth) { tips.push(end); return; }
    const basis = new THREE.Quaternion().setFromUnitVectors(UP, direction);
    const children = level === 0 ? 3 : 2;
    const phase = random() * Math.PI * 2;
    for (let i = 0; i < children; i++) {
      const angle = phase + i * Math.PI * 2 / children;
      const spread = (level === 0 ? 0.72 : 0.58) + (random() - 0.5) * 0.17;
      const child = new THREE.Vector3(Math.cos(angle) * Math.sin(spread), Math.cos(spread),
        Math.sin(angle) * Math.sin(spread)).applyQuaternion(basis).normalize();
      branch(end, child, length * (0.62 + random() * 0.10), radius * 0.58, level + 1);
    }
  }
  branch(new THREE.Vector3(), UP, 2.35, 0.26, 0);
  for (const tip of tips) {
    const phase = random() * Math.PI;
    for (let i = 0; i < cardsPerTip; i++) {
      const card = new THREE.PlaneGeometry(2.45, 1.95);
      if (i === 3) card.rotateX(-0.7); // one angled crown card for the Ultra setting
      card.rotateY(phase + i * Math.PI / 3);
      card.translate(tip.x, tip.y + 0.18 + i * 0.045, tip.z);
      cards.push(card);
    }
  }
  const wood = merge(branches), foliage = merge(cards);
  wood.userData.fractalDepth = foliage.userData.fractalDepth = depth;
  wood.userData.branchSegments = segments;
  foliage.userData.leafCards = tips.length * cardsPerTip;
  return { wood, foliage, depth, segments, tips: tips.length };
}

/** RGBA cutout made from many overlapping procedural leaflets; no image file. */
export function createLeafTexture({ size = 128, seed = 1 } = {}) {
  if (!Number.isInteger(size) || size < 16 || size > 512) throw new RangeError("leaf texture size must be 16–512");
  const random = rng32(seed), leaves = [];
  for (let i = 0; i < 25; i++) {
    const a = i * 2.39996323, r = 0.06 + 0.67 * Math.sqrt((i + 0.5) / 25);
    const angle = a + 0.5 * (random() - 0.5);
    leaves.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, c: Math.cos(angle), s: Math.sin(angle),
      w: 0.16 + random() * 0.08, h: 0.28 + random() * 0.1 });
  }
  const data = new Uint8Array(size * size * 4);
  let covered = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = (x + 0.5) * 2 / size - 1, py = (y + 0.5) * 2 / size - 1;
    let shape = 0;
    for (const leaf of leaves) {
      const dx = px - leaf.x, dy = py - leaf.y;
      const lx = (dx * leaf.c + dy * leaf.s) / leaf.w;
      const ly = (-dx * leaf.s + dy * leaf.c) / leaf.h;
      const d = lx * lx + ly * ly;
      shape = Math.max(shape, Math.max(0, Math.min(1, (1.04 - d) * size * 0.09)));
    }
    const i = (y * size + x) * 4;
    const grain = Math.floor(random() * 20);
    data[i] = 232 + grain; data[i + 1] = 235 + grain; data[i + 2] = 223 + grain;
    data[i + 3] = Math.round(shape * 255);
    if (data[i + 3] >= 128) covered++;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = "valemoor.procedural-leaf-cutout";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  texture.userData.coverage = covered / (size * size);
  return texture;
}
