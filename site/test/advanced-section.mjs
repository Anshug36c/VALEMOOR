// Deterministic M11 regressions; live pixels are covered by advanced-webgl.js.
import { readFileSync } from "node:fs";
import { CSM } from "three/addons/csm/CSM.js";
import { buildRacingLine } from "../src/vehicle/attract.js";
import { buildCar } from "../src/vehicle/body.js";
import { DEFAULT_CAR } from "../src/vehicle/fleet.js";
import { createSurfaceMaps } from "../src/render/surface-maps.js";
import { createSplatMaps, applySplatMapping } from "../src/render/splat.js";
import { applyParallax } from "../src/render/parallax.js";
import { createWind } from "../src/render/wind.js";
import { createCascadedShadows } from "../src/render/shadows.js";
import { createSmoke, SMOKE_FRAGMENT } from "../src/render/smoke.js";
import { createObjectMotion } from "../src/render/object-motion.js";

export function runAdvancedSection({ ok, THREE, road }) {
  console.log("\n[10] advanced graphics and racing line (M11)");
  const line = buildRacingLine(road.centreline);
  const line2 = buildRacingLine(road.centreline);
  ok(line.offsets.every((x, i) => Number.isFinite(x) && Math.abs(x) <= line.limit + 1e-5 && x === line2.offsets[i]),
    "racing line: deterministic and constrained to the road corridor");
  ok(line.offsets.some((x) => Math.abs(x) > 0.1), "racing line: trajectory differs from the centreline through corners");
  const circle = Array.from({ length: 128 }, (_, i) => ({ x: 100 * Math.cos(i * Math.PI / 64), z: 100 * Math.sin(i * Math.PI / 64) }));
  const rounded = buildRacingLine(circle);
  const circumference = (x, z) => x.reduce((sum, _, i) => sum + Math.hypot(x[(i + 1) % x.length] - x[i], z[(i + 1) % z.length] - z[i]), 0);
  ok(circumference(rounded.x, rounded.z) < circumference(circle.map(p => p.x), circle.map(p => p.z)) && rounded.offsets.every(Number.isFinite),
    "racing line: bounded relaxation cuts a circular corner smoothly");

  const originalDocument = globalThis.document;
  let puts = 0;
  try {
    globalThis.document = { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => { puts++; } }),
    }) };
    const maps = createSurfaceMaps({ size: 16, seed: 4, kind: "asphalt" });
    ok(maps.color.isCanvasTexture && maps.normal.isCanvasTexture && maps.roughness.isCanvasTexture && maps.height.isCanvasTexture && puts === 4,
      "surface maps: colour, normal, roughness and height upload from canvas");
    ok(maps.color.colorSpace === THREE.SRGBColorSpace && maps.height.colorSpace !== THREE.SRGBColorSpace && !maps.color.flipY,
      "canvas maps: colour space and orientation match the data-texture fallback");
    maps.dispose();
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
  const maps = createSurfaceMaps({ size: 16, seed: 4, kind: "asphalt" });
  const roadMat = new THREE.MeshStandardMaterial({ map: maps.color, normalMap: maps.normal, roughnessMap: maps.roughness });
  const pom = applyParallax(roadMat, maps.height);
  const roadShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  roadMat.onBeforeCompile(roadShader, null);
  ok(!!pom && roadShader.fragmentShader.includes("vmSurface") && roadShader.fragmentShader.includes("vmLastUv") &&
    roadShader.fragmentShader.includes("texture2D( normalMap, vmParallaxUv )") && roadShader.uniforms.uParallaxHeight.value === maps.height,
    "POM: height ray-march, intersection refinement and displaced normal/colour sampling");
  roadMat.dispose(); maps.dispose();

  const assembly = buildCar(DEFAULT_CAR), fallback = buildCar(DEFAULT_CAR, { paintEffects: false });
  const paint = assembly.materials.paintMat, fallbackPaint = fallback.materials.paintMat;
  const paintShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  paint.onBeforeCompile(paintShader, null);
  ok(paint.isMeshPhysicalMaterial && paint.clearcoat > 0 && !!paint.userData.flake && paintShader.fragmentShader.includes("vmFlakeHash"),
    "paint: physical clearcoat and object-space flake shader are attached");
  ok(!fallbackPaint.isMeshPhysicalMaterial && !fallbackPaint.userData.flake, "paint: low-cost material fallback remains available");
  for (const model of [assembly, fallback]) {
    model.group.traverse(o => o.geometry?.dispose());
    Object.values(model.materials).forEach(m => m.dispose());
  }

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 5200);
  camera.position.set(10, 8, 20); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const sun = new THREE.DirectionalLight(0xffd9a0, 3.1); scene.add(sun, sun.target);
  const sunDir = new THREE.Vector3(1, 2, 1).normalize();
  const cascade = createCascadedShadows({ scene, camera, sunLight: sun, sunDir, tier: "high", soft: true, CSM });
  const layers = createSplatMaps({ size: 16, seed: 9 }), terrainMat = new THREE.MeshStandardMaterial();
  applySplatMapping(terrainMat, layers); createWind().attach(terrainMat);
  const previousCompile = terrainMat.onBeforeCompile, previousKey = terrainMat.customProgramCacheKey;
  cascade.attach(terrainMat); cascade.update();
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  terrainMat.onBeforeCompile(shader, null);
  ok(cascade.cascades === 3 && cascade.csm.breaks.length === 3 && cascade.csm.breaks[0] < cascade.csm.breaks[1] &&
    cascade.csm.breaks[2] === 1 && cascade.csm.lights.every(l => l.castShadow && l.shadow.mapSize.x === 2048) && !sun.visible,
    "CSM: three distinct practical camera-frustum splits and shadow maps replace the single sun");
  ok(shader.uniforms.CSM_cascades.value.length === 3 && shader.uniforms.uWindTime && shader.uniforms.uSplatGrass &&
    shader.vertexShader.includes("windGust") && shader.vertexShader.includes("splatWeights") &&
    terrainMat.customProgramCacheKey().includes("valemoor-csm"),
    "CSM: cascade, splat and wind shader hooks compose on the same material");
  sunDir.set(-1, 3, 2).normalize(); cascade.update();
  ok(cascade.csm.lightDirection.distanceTo(sunDir.clone().negate()) < 1e-6,
    "CSM: changing the procedural sun updates every cascade direction");
  cascade.dispose();
  ok(sun.visible && terrainMat.onBeforeCompile === previousCompile && terrainMat.customProgramCacheKey === previousKey &&
    !terrainMat.defines.USE_CSM, "CSM: disposal restores original material hooks and sun");
  terrainMat.dispose(); layers.dispose();

  const smokeScene = new THREE.Scene(), smoke = createSmoke({ scene: smokeScene, tier: "low", seed: 12 });
  const emitter = { x: 1, y: 2, z: 3, heading: 0.4, speed: 18, slip: 0.8, track: 1.5, wheelbase: 2.5 };
  for (let i = 0; i < 15; i++) smoke.update(0.1, emitter);
  ok(smoke.active > 0 && smoke.mesh.isInstancedMesh && smoke.mesh.instanceMatrix.array.every(Number.isFinite) &&
    SMOKE_FRAGMENT.includes("opticalDepth") && SMOKE_FRAGMENT.includes("for (int i = 0; i < 9"),
    "smoke: pooled instanced puffs integrate optical density through a volume");
  smoke.dispose();
  ok(smokeScene.children.length === 0, "smoke: disposal removes the puff pool");

  let target = null, alpha = 1;
  const frames = [];
  const fakeRenderer = {
    xr: { enabled: true }, shadowMap: { autoUpdate: true },
    getRenderTarget: () => target, setRenderTarget: (t) => { target = t; },
    getClearAlpha: () => alpha, getClearColor: (c) => c.setHex(0x234567),
    setClearColor: (_c, a) => { alpha = a; }, clear() {},
    render(proxyScene) {
      proxyScene.updateMatrixWorld(true);
      const proxy = proxyScene.children[0];
      if (proxy) {
        proxy.onBeforeRender();
        frames.push({ current: proxy.matrixWorld.elements[12], previous: proxy.material.uniforms.uPreviousModel.value.elements[12] });
      }
    },
  };
  const moving = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  const motion = createObjectMotion({ renderer: fakeRenderer, camera, getMoving: () => [moving] });
  motion.resize(128, 64, 1); motion.render(); motion.finish();
  moving.position.x = 1.25; motion.render();
  ok(frames.length === 2 && Math.abs(frames[1].current - 1.25) < 1e-6 && frames[1].previous === 0 &&
    motion.target.depthTexture && motion.meshCount === 1 && target === null && fakeRenderer.xr.enabled && fakeRenderer.shadowMap.autoUpdate,
    "motion: rigid object history yields independent current/previous transforms and restores renderer state");
  moving.position.x = 100; motion.render();
  ok(frames[2].previous === 100, "motion: teleport invalidates the affected object's previous transform");
  motion.dispose(); moving.geometry.dispose(); moving.material.dispose();

  const glb = readFileSync(new URL("../assets/photoscans/namaqualand_boulders_01_optimized.glb", import.meta.url));
  const length = glb.readUInt32LE(12), json = JSON.parse(glb.subarray(20, 20 + length).toString("utf8").trim());
  const triangles = json.meshes.reduce((n, m) => n + m.primitives.reduce((q, p) => q + json.accessors[p.indices].count / 3, 0), 0);
  ok(glb.toString("ascii", 0, 4) === "glTF" && json.meshes.length === 2 && triangles === 2446 &&
    json.images.length === 3 && json.images.every(image => image.bufferView !== undefined) && json.buffers.every(b => !b.uri),
    "photoscan: bundled GLB has two simplified meshes and embedded local textures");
}
