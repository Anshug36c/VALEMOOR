// M10 deterministic tests: algorithms, seams, contact targets and lifecycle.
import { chooseLakes, configureLakes } from "../src/world/lakes.js";
import { createPoissonGrid } from "../src/world/poisson.js";
import { createSplatMaps, applySplatMapping } from "../src/render/splat.js";
import { createWind } from "../src/render/wind.js";
import { createWater } from "../src/render/water.js";
import { createSky } from "../src/render/sky.js";
import { createCar, alignCar, resetCar } from "../src/vehicle/physics.js";
import { buildCar, syncCarMesh } from "../src/vehicle/body.js";
import { DEFAULT_CAR } from "../src/vehicle/fleet.js";

export function runProceduralSection({ ok, THREE, terrain, road, chunksMod, propsMod }) {
  console.log("\n[9] procedural world systems (M10)");
  const seed = 20261224;
  const a = terrain.perlin2(0.321, -2.47, seed);
  ok(a === terrain.perlin2(0.321, -2.47, seed) && a !== terrain.perlin2(0.321, -2.47, seed + 1),
    "Perlin: stable for a seed and changes for another seed");
  ok(terrain.perlin2(-4, 9, seed) === 0 && terrain.perlin2(0, 0, seed) === 0,
    "Perlin: gradient dot products vanish at integer lattice points");
  const eps = 1e-4, f = (x) => terrain.perlin2(x, 1.37, seed);
  ok(Math.abs((f(1) - f(1 - eps)) / eps - (f(1 + eps) - f(1)) / eps) < 0.005,
    "Perlin: first derivative is continuous across lattice edges");
  const h1 = terrain.buildHeightfield(seed), h2 = terrain.buildHeightfield(seed + 1);
  ok(h1.some((v, i) => v !== h2[i]), "Perlin: heightfield uses its explicit seed, not the active world's seed");

  const seamA = road.sampleLoop(0), seamB = road.sampleLoop(0.999999);
  ok(seamA.position.distanceTo(seamB.position) < 0.02 && seamA.tangent.dot(seamB.tangent) > 0.999,
    "spline road: elevated position and tangent are continuous at the loop seam");
  ok(Math.abs(seamA.bank - seamB.bank) < 0.002 && Math.abs(seamA.bank) <= 0.1,
    "spline road: curvature-based banking is continuous and bounded");
  ok(road.sampleSpur(0).position.distanceTo(road.sampleLoop(0.62).position) < 0.2,
    "spline road: smoothed spur joins the elevated loop");
  ok(road.sampleSpur(-1).position.distanceTo(road.sampleSpur(0).position) < 1e-6 &&
    road.sampleSpur(2).position.distanceTo(road.sampleSpur(1).position) < 1e-6,
    "spline road: open spur sampler clamps its endpoints");

  const testGrid = createPoissonGrid(10);
  ok(testGrid.tryAdd(0, 0) && !testGrid.tryAdd(9.99, 0) && testGrid.tryAdd(-10, 0) && !testGrid.tryAdd(NaN, 1),
    "Poisson: neighbouring cells and negative coordinates enforce minimum spacing");
  const points = Array.from({ length: 500 }, (_, i) => [Math.sin(i * 12.1) * 90, Math.cos(i * 7.3) * 90]);
  const scatter = () => { const g = createPoissonGrid(8); return points.filter(([x, z]) => g.tryAdd(x, z)); };
  ok(JSON.stringify(scatter()) === JSON.stringify(scatter()), "Poisson: deterministic candidate filtering");

  const originalRoadHeights = road.centreline.filter((_, i) => i % 37 === 0).map((p) => terrain.heightAt(p.x, p.z));
  const selected = chooseLakes(road, seed), repeated = chooseLakes(road, seed);
  ok(selected.length === 1 && JSON.stringify(selected) === JSON.stringify(repeated), "lake: deterministic site near the route");
  const lakes = configureLakes(road, seed), lake = lakes[0];
  const nearest = Math.min(...[...road.centreline, ...road.spurLine].map((p) => Math.hypot(p.x - lake.x, p.z - lake.z)));
  ok(nearest > Math.max(lake.rx, lake.rz) * 1.14 + 24, "lake: irregular shoreline has a buffer from both road splines");
  ok(terrain.isWaterAt(lake.x, lake.z) && terrain.heightAt(lake.x, lake.z) <= lake.y - lake.depth + 1e-5,
    "lake: water footprint covers a carved basin");
  let roadIndex = 0, roadUnchanged = true;
  for (let i = 0; i < road.centreline.length; i += 37) {
    const p = road.centreline[i];
    if (Math.abs(terrain.heightAt(p.x, p.z) - originalRoadHeights[roadIndex++]) > 1e-6) roadUnchanged = false;
  }
  ok(roadUnchanged, "lake: basin carving does not alter the road surface");
  ok(terrain.lakeShape(0, lake.phase) !== terrain.lakeShape(1, lake.phase), "lake: shoreline is not a perfect ellipse");

  const grass = terrain.splatWeights(20, 1, 50, 0), rock = terrain.splatWeights(30, 0.5, 0, 0), snow = terrain.splatWeights(220, 1, 0, 0);
  const bounded = [grass, rock, snow].every((w) => [...w].every((v) => v >= 0 && v <= 1) && Math.abs([...w].reduce((x, y) => x + y, 0) - 1) < 1e-6);
  ok(bounded && grass[0] > 0.5 && rock[2] > 0.95 && snow[3] > 0.95,
    "splat: normalised weights select grass, steep rock and high-altitude snow");
  const maps = createSplatMaps({ size: 32, seed: 44 });
  const mapsAgain = createSplatMaps({ size: 32, seed: 44 });
  ok(maps.grass.image.data.every((v, i) => v === mapsAgain.grass.image.data[i]) &&
    maps.grass.image.data.some((v, i) => v !== maps.rock.image.data[i]),
    "splat: four distinct, deterministic generated texture layers");
  const mat = new THREE.MeshStandardMaterial();
  mat.onBeforeCompile = (shader) => { shader.uniforms.previous = { value: true }; };
  mat.customProgramCacheKey = () => "old-hook";
  const splatUniforms = applySplatMapping(mat, maps);
  const splatShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mat.onBeforeCompile(splatShader, null);
  ok(splatShader.vertexShader.includes("splatWeights") && splatShader.fragmentShader.includes("uSplatRock") &&
    splatShader.uniforms.previous.value && splatShader.uniforms.uSplatGrass.value === maps.grass && mat.customProgramCacheKey().includes("old-hook"),
    "splat: material shader blends all layers and preserves prior hooks");
  ok(splatUniforms.uSplatStrength.value === 1 && maps.snow.colorSpace === THREE.SRGBColorSpace,
    "splat: blend defaults on and layer textures use sRGB");
  mat.dispose(); maps.dispose(); mapsAgain.dispose();

  const wind = createWind();
  const foliage = new THREE.MeshStandardMaterial(), depth = new THREE.MeshDepthMaterial();
  foliage.onBeforeCompile = (shader) => { shader.uniforms.previousWind = { value: 7 }; };
  foliage.customProgramCacheKey = () => "foliage-hook";
  wind.attach(foliage); wind.attach(depth); wind.update(2);
  const windShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader };
  const depthShader = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader };
  foliage.onBeforeCompile(windShader, null); depth.onBeforeCompile(depthShader, null);
  ok(windShader.vertexShader.includes("windGust") && depthShader.vertexShader.includes("windGust") &&
    windShader.uniforms.uWindTime === depthShader.uniforms.uWindTime && windShader.uniforms.uWindTime.value === 2,
    "wind: animated foliage and its shadow depth use the same deformation and clock");
  ok(windShader.uniforms.previousWind.value === 7 && foliage.customProgramCacheKey().includes("foliage-hook"),
    "wind: prior material hooks remain intact");
  foliage.dispose(); depth.dispose();

  const car = createCar(DEFAULT_CAR), carModel = buildCar(DEFAULT_CAR);
  const saddle = (x, z) => 0.12 * x * z;
  alignCar(car, saddle); syncCarMesh(car, carModel); carModel.group.updateMatrixWorld(true);
  let maxError = 0;
  for (const wheel of carModel.wheels) {
    const p = wheel.getWorldPosition(new THREE.Vector3());
    maxError = Math.max(maxError, Math.abs(p.y - car.wheelRadius - saddle(p.x, p.z)));
  }
  ok(maxError < 1e-5 && Math.max(...car.wheelOffsets) > 0.05 && Math.min(...car.wheelOffsets) < -0.05,
    `wheel IK: four joints reach an uneven saddle (max error ${maxError.toFixed(6)} m)`);
  alignCar(car, (x, z) => 20 * x * z);
  ok([...car.wheelOffsets].every((v) => Number.isFinite(v) && v >= -0.321 && v <= 0.401),
    "wheel IK: suspension travel is bounded on extreme terrain");
  resetCar(car, 0, 0, 0);
  ok([...car.wheelOffsets].every((v) => v === 0), "wheel IK: reset clears suspension offsets");
  carModel.group.traverse((o) => { o.geometry?.dispose(); if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material?.dispose(); });

  const propScene = new THREE.Scene();
  const props = propsMod.createProps({ scene: propScene, tier: "low", roads: road, seed });
  const matrix = new THREE.Matrix4(), treePoints = [];
  for (const mesh of [props.meshes[0], props.meshes[2]]) for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix); treePoints.push([matrix.elements[12], matrix.elements[14]]);
  }
  let separated = true, clear = true;
  for (let i = 0; i < treePoints.length; i++) {
    const [x, z] = treePoints[i];
    if (terrain.isWaterAt(x, z) || terrain.roadInfluenceAt(x, z) > 0.201) clear = false;
    for (let j = 0; j < i; j++) {
      if (Math.hypot(x - treePoints[j][0], z - treePoints[j][1]) < props.spacing.trees - 0.002) separated = false;
    }
  }
  ok(treePoints.length > 200 && separated, `Poisson: all ${treePoints.length} broadleaf/conifer instances share a hard tree-spacing rule`);
  ok(clear, "scatter: trees avoid the lake and road verge");
  const oldTime = props.wind.uniforms.uWindTime.value; props.update(0.5);
  ok(props.wind.uniforms.uWindTime.value > oldTime && props.meshes[1].customDepthMaterial?.userData.wind,
    "wind: world updates its foliage clock and attaches a matching shadow material");
  props.dispose();
  ok(propScene.children.length === 0, "scatter: disposal removes all instances");

  const scene = new THREE.Scene(), groundMat = new THREE.MeshStandardMaterial();
  const chunks = chunksMod.createChunks({ scene, material: groundMat, tier: "low", seed, initialX: lake.x, initialZ: lake.z });
  const chunkKey = `${Math.floor(lake.x / 200)},${Math.floor(lake.z / 200)}`;
  const geo = chunks.getGeometry(chunkKey), segments = geo.userData.gridSegments, n = segments + 1;
  const pos = geo.getAttribute("position"), weights = geo.getAttribute("splatWeights");
  ok(pos.count === n * n + 4 * n && weights.count === pos.count &&
    Math.abs(pos.getY(n * n) - (pos.getY(0) - geo.userData.skirtDepth)) < 1e-5,
    "streaming: each LOD has splat weights and crack-hiding edge skirts");
  chunks.update(2990, 2990, 1500);
  ok(chunks.keys().every((key) => key.split(",").every((v) => Number(v) >= -15 && Number(v) <= 14)),
    "streaming: no chunks are generated beyond the world bounds");
  ok(chunks.stats().evicted > 0 && chunks.stats().centerX === 14 && chunks.stats().centerZ === 14,
    "streaming: distant chunks evict and the center follows the requested viewpoint");
  chunks.dispose(); groundMat.dispose();
  ok(scene.children.length === 0 && chunks.count() === 0, "streaming: disposal removes and releases terrain chunks");

  const gl = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true, deleteShader() {} };
  const waterScene = new THREE.Scene(); waterScene.fog = new THREE.FogExp2(0xcbb995, 0.00135);
  const fakeSky = { sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color("white"),
    uniforms: { uTop: { value: new THREE.Color("blue") }, uHorizon: { value: new THREE.Color("white") } } };
  const water = createWater({ scene: waterScene, renderer: { getContext: () => gl }, lakes, sky: fakeSky });
  const edge = water.meshes[0].geometry.getAttribute("position");
  let shorelineMatches = true;
  for (let i = 1; i < edge.count; i++) {
    const x = lake.x + edge.getX(i) * lake.rx, z = lake.z + edge.getZ(i) * lake.rz;
    if (Math.abs(terrain.lakeRadial(lake, x, z) - 1) > 1e-5) shorelineMatches = false;
  }
  water.update(1.5, new THREE.Vector3(1, 2, 3));
  ok(water.mode === "shader" && shorelineMatches && water.uniforms.time.value === 1.5 && water.uniforms.camera.value.y === 2,
    "water: animated shader mesh matches the carved shoreline and follows the camera");
  water.dispose();
  ok(waterScene.children.length === 0, "water: disposal removes the surface");

  const failingGL = (patterns) => ({
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3,
    createShader: () => ({}), shaderSource: (shader, text) => { shader.source = text; },
    compileShader() {}, getShaderParameter: (shader) => !patterns.some((pattern) => shader.source.includes(pattern)),
    getShaderInfoLog: () => "simulated compiler failure", deleteShader() {}, getExtension: () => null,
  });
  const warn = console.warn;
  try {
    console.warn = () => {}; // compiler failures below are intentional
    const layerScene = new THREE.Scene();
    const layerSky = createSky({ getContext: () => failingGL(["#define CLOUD_STEPS"]) }, layerScene, { tier: "low" });
    ok(layerSky.cloudMode === "layer" && !layerSky.hdrSupported && !layerSky.envTexture,
      "sky fallback: failed volume shader uses the cloud layer without requiring float targets");
    layerSky.dispose();
    const plainScene = new THREE.Scene();
    const plainSky = createSky({ getContext: () => failingGL(["#define CLOUD_STEPS", "float noise2"]) }, plainScene, { tier: "low" });
    ok(plainSky.cloudMode === "plain" && plainScene.children.length === 1,
      "sky fallback: failed volume and layer shaders retain a plain visible dome");
    plainSky.dispose();
    const fallbackScene = new THREE.Scene();
    const fallbackWater = createWater({ scene: fallbackScene, renderer: { getContext: () => failingGL(["vWaterWorld"]) }, lakes, sky: fakeSky });
    ok(fallbackWater.mode === "standard-fallback" && fallbackWater.meshes[0].material.isMeshStandardMaterial,
      "water fallback: failed shader uses a standard visible material");
    fallbackWater.dispose();
  } finally {
    console.warn = warn;
  }
}
