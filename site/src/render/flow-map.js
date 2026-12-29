// Deterministic, periodic vector map for particle advection. The CPU samples
// the very same RG-encoded pixels as a conventional flow texture, with bilinear
// interpolation and wrap at the tile boundaries.
import * as THREE from "three";

const fract = (x) => x - Math.floor(x);

export function createFlowMap({ size = 64, seed = 1 } = {}) {
  if (!Number.isInteger(size) || size < 4 || size > 512) throw new RangeError("flow map size must be 4–512");
  const data = new Uint8Array(size * size * 4);
  const phase = ((Math.imul(seed | 0, 0x9e3779b1) >>> 0) / 4294967296) * Math.PI * 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = x * 2 * Math.PI / size, b = y * 2 * Math.PI / size;
    // Two periodic vortical components with a small prevailing wind.
    const vx = Math.max(-1, Math.min(1, 0.16 + 0.54 * Math.cos(a + phase) * Math.cos(b) + 0.18 * Math.cos(2 * b - phase)));
    const vz = Math.max(-1, Math.min(1, -0.08 + 0.54 * Math.sin(a + phase) * Math.sin(b) - 0.18 * Math.sin(2 * a + phase)));
    const i = (y * size + x) * 4;
    data[i] = Math.round((vx * 0.5 + 0.5) * 255);
    data[i + 1] = Math.round((vz * 0.5 + 0.5) * 255);
    data[i + 2] = 128; data[i + 3] = 255;
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.name = "valemoor.particle-flow-map";
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return map;
}

/** Sample periodic UV coordinates into an existing {x,z} object. */
export function sampleFlowMap(map, u, v, out = { x: 0, z: 0 }) {
  const { data, width: w, height: h } = map.image;
  const px = fract(u) * w, py = fract(v) * h;
  const x0 = Math.floor(px), y0 = Math.floor(py), x1 = (x0 + 1) % w, y1 = (y0 + 1) % h;
  const tx = px - x0, ty = py - y0;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
  out.x = (data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11) / 127.5 - 1;
  out.z = (data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11) / 127.5 - 1;
  return out;
}
