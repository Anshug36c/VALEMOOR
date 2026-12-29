// M13 distant-terrain topology, chunk masking and ownership tests.
export async function runHorizonSection({ ok, THREE: T }) {
  console.log("\n[15] chunk-matched distant terrain (M13)");
  const { buildHorizonGeometry, createHorizon } = await import("../src/world/horizon.js");
  const { SKIRT_DEPTH } = await import("../src/world/chunks.js");
  const edgeLowerLimit = Math.min(8, Math.max(0, SKIRT_DEPTH - 4));
  const geometry = buildHorizonGeometry({ height: (x, z) => .001 * x + .002 * z,
    normal: (_x, _z, out) => out.set(-.001, 1, -.002).normalize(),
    color: (_h, _ny, _x, _z, out) => out.setRGB(.2, .3, .4),
    splat: (_h, _ny, _x, _z, out) => { out.set([1, 0, 0, 0]); return out; } });
  const pos = geometry.getAttribute("position"), normal = geometry.getAttribute("normal"), col = geometry.getAttribute("color");
  let correct = pos.count === 32101 && geometry.index.count === 63000 * 3;
  const boundary = new Set();
  for (let i = 0; i < pos.count; i++) {
    correct &&= Math.abs(pos.getY(i) - (.001 * pos.getX(i) + .002 * pos.getZ(i))) < .001;
    correct &&= normal.getY(i) > .99 && Math.abs(col.getY(i) - .3) < 1e-6;
    if (pos.getX(i) === 0) boundary.add(pos.getZ(i));
  }
  const index = geometry.index.array;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    const area = (pos.getZ(b) - pos.getZ(a)) * (pos.getX(c) - pos.getX(a)) -
      (pos.getX(b) - pos.getX(a)) * (pos.getZ(c) - pos.getZ(a));
    if (area <= 0) correct = false;
  }
  ok(correct && boundary.size === 301 && geometry.boundingSphere.radius > 4000 &&
    geometry.userData.horizon.edgeSpacing === 20 && geometry.userData.horizon.edgeLowerLimit === edgeLowerLimit &&
    geometry.getAttribute("splatWeights").count === pos.count && geometry.getAttribute("uv").count === pos.count,
    "horizon: upward coarse mesh matches a plane and shares 20 m vertices along chunk borders");
  geometry.dispose();
  let badHeight = false, badRoad = false, unsafe = false;
  try { buildHorizonGeometry({ height: () => NaN }); } catch (error) { badHeight = /finite/.test(error.message); }
  try { buildHorizonGeometry({ height: () => 0, roads: {} }); } catch (error) { badRoad = /samplers/.test(error.message); }
  const impossible = () => ({ position: { x: 0, y: -100, z: 0 }, tangent: { x: 1, z: 0 } });
  try { buildHorizonGeometry({ height: () => 0, roads: { sampleLoop: impossible, sampleSpur: impossible } }); }
  catch (error) { unsafe = /could not clear/.test(error.message); }
  ok(badHeight && badRoad && unsafe, "horizon: non-finite heights, missing road samplers and unsafe clearances fail closed");

  let keys = ["0,0", "-1,3"], stats = { generated: 2, evicted: 0, loaded: 2 };
  const chunks = { keys: () => keys, stats: () => stats };
  const scene = new T.Scene(), shared = new T.Texture(), terrainMaterial = new T.MeshStandardMaterial({ map: shared });
  const horizon = createHorizon({ scene, chunks, terrainMaterial }), mesh = horizon.mesh, mat = mesh.material;
  const shader = { uniforms: {}, vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <clipping_planes_fragment>" };
  mat.onBeforeCompile(shader, null);
  const texel = (x, z) => horizon.mask.image.data[((z + 15) * 30 + x + 15) * 4];
  const firstVersion = horizon.mask.version;
  ok(mesh.parent === scene && !mesh.castShadow && !mesh.receiveShadow && mat.map === shared &&
    shader.uniforms.uHorizonLoaded === horizon.uniforms.uHorizonLoaded &&
    shader.fragmentShader.includes("texture2D(uHorizonLoaded") &&
    mat.customProgramCacheKey().includes("valemoor-horizon-mask-v2") &&
    texel(0, 0) === 255 && texel(-1, 3) === 255 && texel(1, 1) === 0 && !horizon.sync() &&
    horizon.mask.version === firstVersion,
    "horizon: loaded chunk cells are masked and unchanged streams do not upload the texture again");
  keys = ["1,1"]; stats = { generated: 3, evicted: 2, loaded: 1 };
  ok(horizon.sync() && texel(0, 0) === 0 && texel(-1, 3) === 0 && texel(1, 1) === 255 &&
    horizon.mask.version > firstVersion,
    "horizon: mask follows newly streamed and evicted chunks");
  let geos = 0, mats = 0, masks = 0, sharedDisposed = 0;
  mesh.geometry.addEventListener("dispose", () => geos++); mat.addEventListener("dispose", () => mats++);
  horizon.mask.addEventListener("dispose", () => masks++); shared.addEventListener("dispose", () => sharedDisposed++);
  horizon.dispose(); horizon.dispose();
  ok(mesh.parent === null && geos === 1 && mats === 1 && masks === 1 && sharedDisposed === 0 && !horizon.sync(),
    "horizon: idempotent disposal releases owned resources but not shared terrain textures");
  terrainMaterial.dispose(); shared.dispose();
}
