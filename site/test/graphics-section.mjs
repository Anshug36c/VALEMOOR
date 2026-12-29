// Regression checks for procedural surfaces, world alignment and graphics effects.
import { ALL_FX, FX, NEEDS_COMPOSER, parseFx } from "../src/render/fx.js";
import { buildNoiseField, createSurfaceMaps } from "../src/render/surface-maps.js";
import { addFoliageScattering } from "../src/render/scattering.js";
import { createParticles } from "../src/render/particles.js";
import { createRoadReflection } from "../src/render/reflection.js";
import { SCREEN_SHADER } from "../src/render/screen-fx.js";
import { createShadows } from "../src/render/shadows.js";
import { detectTier } from "../src/render/renderer.js";

export function runGraphicsSection({ ok, THREE, road, chunksMod }) {
  console.log("\n[8] procedural graphics and world alignment");
  const values = Object.values(FX);
  ok(new Set(values).size === values.length && values.every((n) => n > 0 && (n & (n - 1)) === 0), "graphics: every feature has a distinct flag");
  ok(parseFx("") === ALL_FX && parseFx("?fx=0") === 0, "graphics: full quality default and explicit fallback");
  const oldLocation = globalThis.location;
  globalThis.location = { search: "" };
  try {
    ok(detectTier() === "low" && detectTier("low") === "low", "graphics: no WebGL probe chooses a conservative tier; explicit override still works");
    globalThis.location.search = "?q=mid";
    ok(detectTier() === "mid", "graphics: quality override is read from the URL");
  } finally {
    if (oldLocation === undefined) delete globalThis.location;
    else globalThis.location = oldLocation;
  }
  ok((NEEDS_COMPOSER & (FX.AO | FX.VOLUMETRIC | FX.MOTION)) === (FX.AO | FX.VOLUMETRIC | FX.MOTION), "graphics: depth effects request a composer");

  const a = buildNoiseField(32, 123), b = buildNoiseField(32, 123), c = buildNoiseField(32, 124);
  ok(a.every((v, i) => v === b[i]) && a.some((v, i) => v !== c[i]), "noise: deterministic per seed and varies across seeds");
  ok(a.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) && Math.max(...a) - Math.min(...a) > 0.1, "noise: bounded, finite and non-flat");
  const maps = createSurfaceMaps({ size: 32, seed: 123, kind: "asphalt" });
  const pixels = maps.normal.image.data;
  ok(maps.color.image.width === 32 && maps.roughness.image.width === 32, "maps: colour and roughness textures are generated");
  ok(maps.normal.wrapS === THREE.RepeatWrapping && pixels.some((v, i) => i % 4 === 0 && v !== 128), "maps: tileable tangent-space normals contain detail");
  ok(maps.color.colorSpace === THREE.SRGBColorSpace && maps.normal.colorSpace !== THREE.SRGBColorSpace, "maps: colour is sRGB and data maps are linear");
  maps.dispose();

  const scene = new THREE.Scene();
  const chunks = chunksMod.createChunks({ scene, material: new THREE.MeshStandardMaterial(), tier: "low", seed: 1 });
  chunks.update(650, 272, 1500);
  for (let i = 0; chunks.stats().queue && i < 20; i++) chunks.update(650, 272, 100);
  const geo = chunks.getGeometry("3,1");
  const position = geo?.getAttribute("position"), uv = geo?.getAttribute("uv");
  ok(!!position && position.getX(0) === 600 && position.getZ(0) === 200, "chunks: player cell is built at the correct world position");
  ok(!!uv && uv.count === position.count && Math.abs(uv.getX(0) - 25) < 1e-6, "chunks: world-space texture UVs");
  const next = chunks.getGeometry("4,1"), rightEdge = geo.userData.gridSegments;
  ok(!!next && position.getX(rightEdge) === next.getAttribute("position").getX(0) &&
    Math.abs(uv.getX(rightEdge) - next.getAttribute("uv").getX(0)) < 1e-6,
    "chunks: adjacent cells share geometry and UV boundaries");
  chunks.update(-1, -1, 1500);
  const negative = chunks.getGeometry("-1,-1")?.getAttribute("position");
  ok(!!negative && negative.getX(0) === -200 && negative.getZ(0) === -200, "chunks: negative world coordinates use floor-aligned cells");
  ok(road.geometries.every((g) => g.getAttribute("uv")?.count === g.getAttribute("position").count), "roads: every geometry has texture UVs");
  const roadPos = road.geometries[0].getAttribute("position"), roadUv = road.geometries[0].getAttribute("uv");
  ok(Math.abs(roadUv.getX(0) - roadPos.getX(0) / 12) < 1e-4 && Math.abs(roadUv.getY(0) - roadPos.getZ(0) / 12) < 1e-4, "roads: texture coordinates match their world position");

  const leaf = new THREE.MeshStandardMaterial();
  leaf.onBeforeCompile = (shader) => { shader.uniforms.uPreviousHook = { value: 1 }; };
  leaf.customProgramCacheKey = () => "previous-hook";
  const sunDir = new THREE.Vector3(0.3, 0.6, -0.7).normalize();
  addFoliageScattering(leaf, sunDir);
  const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  leaf.onBeforeCompile(shader, null);
  ok(shader.fragmentShader.includes("scatterBack") && shader.uniforms.uScatterSun.value === sunDir, "foliage: back-lit scattering is injected with the live sun direction");
  ok(shader.uniforms.uPreviousHook.value === 1 && leaf.customProgramCacheKey().includes("previous-hook"), "foliage: existing shader hooks and cache keys are preserved");
  const sun = new THREE.DirectionalLight();
  const shadows = createShadows(sun, sunDir, "high", { soft: true });
  shadows.follow(new THREE.Vector3(2, 3, 4));
  ok(sun.shadow.blurSamples === 12 && sun.shadow.radius > 1.6 && Number.isFinite(sun.position.x), "shadows: filtered soft shadow settings and follow transform");

  const particleScene = new THREE.Scene();
  const particles = createParticles({ scene: particleScene, tier: "low", seed: 7 });
  particles.update(0.2, { x: 0, y: 0, z: 0, heading: 0, speed: 20, slip: 0.4, track: 1.5, wheelbase: 2.5 });
  ok(particles.active > 0 && particleScene.getObjectByName("tyre-particles") === particles.points, "particles: driving emits a pooled tyre trail");
  ok(particles.points.geometry.getAttribute("position").array.every(Number.isFinite), "particles: all particle positions remain finite");
  particles.dispose();
  ok(!particleScene.getObjectByName("tyre-particles"), "particles: dispose removes the points from the scene");

  const declared = [...SCREEN_SHADER.fragmentShader.matchAll(/uniform\s+\w+\s+(\w+);/g)].map((m) => m[1]).sort();
  ok(JSON.stringify(declared) === JSON.stringify(Object.keys(SCREEN_SHADER.uniforms).sort()), "screen FX: shader uniforms match AO, shafts and motion settings");
  ok(SCREEN_SHADER.fragmentShader.includes("uPreviousViewProjection") && SCREEN_SHADER.fragmentShader.includes("tDepth"), "screen FX: camera reprojection and depth are wired");

  const previousWindow = globalThis.window;
  globalThis.window = { innerWidth: 640, innerHeight: 360, addEventListener() {}, removeEventListener() {} };
  try {
    const reflectionScene = new THREE.Scene();
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial());
    const previousCompile = surface.material.onBeforeCompile, previousCacheKey = surface.material.customProgramCacheKey;
    surface.rotation.x = -Math.PI / 2;
    reflectionScene.add(surface);
    const camera = new THREE.PerspectiveCamera(60, 640 / 360, 0.3, 5200);
    camera.position.set(0, 5, 12); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    let target = null, calls = 0, hiddenDuringCapture = false;
    const renderer = {
      getContext: () => ({ getExtension: () => null }), getRenderTarget: () => target,
      setRenderTarget: (t) => { target = t; }, xr: { enabled: true }, shadowMap: { autoUpdate: true },
      state: { buffers: { depth: { setMask() {} } } }, autoClear: true,
      render: () => { calls++; hiddenDuringCapture = !surface.visible; },
    };
    const reflection = createRoadReflection({ renderer, scene: reflectionScene, camera, road: surface, tier: "low" });
    reflection.render({ x: 0, y: 0, z: 0 });
    ok(calls === 1 && hiddenDuringCapture && surface.visible && target === null, "reflection: mirrored render hides the road and restores renderer state");
    ok(reflection.uniforms.uRoadReflectionMatrix.value.elements.every(Number.isFinite), "reflection: projection matrix stays finite");
    const reflectedShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    surface.material.onBeforeCompile(reflectedShader, renderer);
    ok(reflectedShader.fragmentShader.includes("roadReflected") && reflectedShader.uniforms.uRoadReflection.value === reflection.target.texture, "reflection: projection is bound to the road material");
    // A failed capture must retain the previous matrix/centre as well as
    // restoring renderer state; otherwise the old image is projected wrongly.
    const lastMatrix = reflection.uniforms.uRoadReflectionMatrix.value.clone();
    const lastCenter = reflection.uniforms.uRoadReflectionCenter.value.clone();
    camera.position.x += 1; camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    renderer.render = () => { throw new Error("simulated render failure"); };
    let threw = false;
    try { reflection.render({ x: 0, y: 0, z: 0 }); } catch (_) { threw = true; }
    ok(threw && surface.visible && target === null && renderer.xr.enabled && renderer.shadowMap.autoUpdate &&
      reflection.uniforms.uRoadReflectionMatrix.value.equals(lastMatrix) && reflection.uniforms.uRoadReflectionCenter.value.equals(lastCenter),
      "reflection: failed capture restores state and keeps the last image projection");
    reflection.dispose();
    ok(surface.material.onBeforeCompile === previousCompile && surface.material.customProgramCacheKey === previousCacheKey && !surface.material.userData.planarReflection, "reflection: dispose restores the original material hooks");

    calls = 0;
    renderer.render = () => { calls++; };
    renderer.getPixelRatio = () => 2;
    const banked = createRoadReflection({ renderer, scene: reflectionScene, camera, road: surface, tier: "high",
      sampleHeight: (x, z) => 0.1 * x + 0.05 * z, stillInterval: 3,
      captureOptions: { physicalPixels: true, scale: 1, maxSize: 1000 } });
    const parked = { x: 0, y: 0, z: 0, speed: 0 };
    const first = banked.render(parked), skipped = !banked.render(parked) && !banked.render(parked);
    const normal = banked.uniforms.uRoadReflectionNormal.value;
    ok(first && skipped && calls === 1 && normal.x < -0.09 && normal.z < -0.04 && normal.y > 0.99 &&
      banked.target.width === 1000 && banked.target.height === 563,
      "reflection: bank-aware plane, physical-pixel capture and still-frame reuse are bounded");
    camera.position.x += 0.1;
    ok(banked.render(parked) && calls === 2, "reflection: camera movement immediately refreshes the road capture");
    banked.dispose();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
}
