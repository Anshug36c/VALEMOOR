// Tileable procedural colour, tangent-space normal and roughness maps.
// Deterministic generated canvas textures in browsers; data textures provide
// the same pixels in headless environments without a working 2D canvas.
import * as THREE from "three";

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const wrap = (n, period) => ((n % period) + period) % period;
const FREQUENCIES = [4, 8, 16, 32, 64];

function hash(x, y, seed) {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x, y, period, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(wrap(ix, period), wrap(iy, period), seed);
  const b = hash(wrap(ix + 1, period), wrap(iy, period), seed);
  const c = hash(wrap(ix, period), wrap(iy + 1, period), seed);
  const d = hash(wrap(ix + 1, period), wrap(iy + 1, period), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function buildNoiseField(size = 256, seed = 1) {
  if (!Number.isInteger(size) || size < 8 || size > 1024) throw new RangeError("texture size must be 8–1024");
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let value = 0, weight = 0, amp = 1;
      for (const frequency of FREQUENCIES) {
        value += amp * valueNoise(x * frequency / size, y * frequency / size, frequency, seed + frequency);
        weight += amp;
        amp *= 0.53;
      }
      const grain = hash(x, y, seed + 701);
      out[y * size + x] = clamp01(0.86 * value / weight + 0.14 * grain);
    }
  }
  return out;
}

function texture(data, size, anisotropy, color = false) {
  let t = null;
  // The procedural pixels remain deterministic; canvas is an upload source,
  // not an external asset. Headless/unsupported 2D contexts retain DataTexture.
  try {
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      const image = ctx?.createImageData(size, size);
      if (image?.data?.length === data.length) {
        image.data.set(data);
        ctx.putImageData(image, 0, 0);
        t = new THREE.CanvasTexture(canvas);
        t.flipY = false; // matches DataTexture and the generated normal map
      }
    }
  } catch (_) { /* no usable 2D context: deterministic data-texture fallback */ }
  if (!t) t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.max(1, Math.min(16, anisotropy || 1));
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createSurfaceMaps({ size = 256, seed = 1, anisotropy = 1, kind = "terrain" } = {}) {
  const field = buildNoiseField(size, seed);
  const color = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const height = new Uint8Array(size * size * 4);
  const normalStrength = kind === "asphalt" ? 3.6 : 2.5;
  const range = kind === "asphalt" ? 0.44 : 0.27;
  const at = (x, y) => field[wrap(y, size) * size + wrap(x, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = field[i];
      const nx = (at(x - 1, y) - at(x + 1, y)) * normalStrength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * normalStrength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      normal[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
      const lum = Math.round(255 * clamp01(0.77 + 0.35 * h));
      color[o] = color[o + 1] = color[o + 2] = lum;
      color[o + 3] = 255;
      const r = Math.round(255 * clamp01(0.73 + (h - 0.5) * range));
      rough[o] = rough[o + 1] = rough[o + 2] = r;
      rough[o + 3] = 255;
      height[o] = height[o + 1] = height[o + 2] = Math.round(h * 255);
      height[o + 3] = 255;
    }
  }
  const maps = {
    color: texture(color, size, anisotropy, true),
    normal: texture(normal, size, anisotropy),
    roughness: texture(rough, size, anisotropy),
    height: texture(height, size, anisotropy),
  };
  return { ...maps, dispose() { Object.values(maps).forEach((map) => map.dispose()); } };
}
