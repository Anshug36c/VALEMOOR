// M12 deterministic algorithms and lifecycle checks. Pixel and real-WebGL
// regressions live in realism-webgl.js and browser-smoke.py.
import { buildFractalTree, createLeafTexture } from "../src/world/fractal-tree.js";
import { createSurfaceMaps } from "../src/render/surface-maps.js";
import { createFlowMap, sampleFlowMap } from "../src/render/flow-map.js";
import { createParticles } from "../src/render/particles.js";
import { injectPcss } from "../src/render/pcss.js";
import { SCREEN_SHADER, screenCompiles } from "../src/render/screen-fx.js";
import { createLakeReflection } from "../src/render/lake-reflection.js";
import { createRoadReflection } from "../src/render/reflection.js";
import { createCascadedShadows } from "../src/render/shadows.js";
import { CSM } from "three/addons/csm/CSM.js";
import { buildCar, syncCarMesh } from "../src/vehicle/body.js";
import { createCar, resetCar } from "../src/vehicle/physics.js";
import { DEFAULT_CAR } from "../src/vehicle/fleet.js";

export function runRealismSection({ ok, THREE, road, propsMod }) {
  console.log("\n[11] fractal foliage, PCSS, GTAO and volume (M12)");
  const shallow = buildFractalTree({ depth: 2, seed: 7 });
  const tree = buildFractalTree({ depth: 3, seed: 7 });
  const repeated = buildFractalTree({ depth: 3, seed: 7 });
  const alternate = buildFractalTree({ depth: 3, seed: 8 });
  const a = tree.wood.getAttribute("position").array;
  ok(shallow.segments === 4 && shallow.tips === 3 && tree.segments === 10 && tree.tips === 6 &&
    tree.foliage.userData.leafCards === tree.tips * 3, "fractal trees: recursive branches and terminal crossed cards grow with depth");
  ok(a.every((v, i) => Number.isFinite(v) && v === repeated.wood.getAttribute("position").array[i]) &&
    a.some((v, i) => v !== alternate.wood.getAttribute("position").array[i]),
    "fractal trees: geometry is deterministic and seed-dependent");
  ok(tree.wood.getAttribute("uv").count === tree.wood.getAttribute("position").count &&
    tree.foliage.getAttribute("uv").count === tree.foliage.getAttribute("position").count,
    "fractal trees: wood and cutout cards retain texture coordinates");
  [shallow, tree, repeated, alternate].forEach((t) => { t.wood.dispose(); t.foliage.dispose(); });

  const leaf = createLeafTexture({ size: 64, seed: 11 }), leaf2 = createLeafTexture({ size: 64, seed: 11 });
  const pixels = leaf.image.data;
  ok(pixels.every((v, i) => v === leaf2.image.data[i]) && leaf.userData.coverage > 0.2 && leaf.userData.coverage < 0.8 &&
    pixels.some((v, i) => i % 4 === 3 && v === 0) && pixels.some((v, i) => i % 4 === 3 && v === 255),
    "alpha mask: generated RGBA foliage has deterministic transparent and opaque regions");
  ok(leaf.colorSpace === THREE.SRGBColorSpace && leaf.generateMipmaps, "procedural leaves: color is sRGB and mipmapped");
  leaf.dispose(); leaf2.dispose();

  const maps = createSurfaceMaps({ size: 32, seed: 9 });
  const propScene = new THREE.Scene();
  const props = propsMod.createProps({ scene: propScene, tier: "low", roads: road, seed: 7,
    displacementMap: maps.height, scattering: true, sunDir: new THREE.Vector3(1, 2, 3).normalize() });
  const canopy = props.meshes[1], rock = props.meshes[5];
  ok(canopy.material.map === props.leafTexture && canopy.material.alphaTest > 0 &&
    canopy.customDepthMaterial.map === props.leafTexture && canopy.customDepthMaterial.alphaTest === canopy.material.alphaTest &&
    canopy.material.userData.wind === canopy.customDepthMaterial.userData.wind,
    "foliage: alpha mask and wind are shared by visible leaves and shadow depth");
  ok(rock.material.displacementMap === maps.height && rock.material.displacementScale > 0 &&
    rock.geometry.getAttribute("position").count > 100 && !!rock.geometry.getAttribute("uv") &&
    THREE.ShaderChunk.displacementmap_vertex.includes("displacementMap"),
    "displacement: tessellated rock vertices sample the generated height texture");
  props.dispose(); maps.dispose();
  ok(propScene.children.length === 0, "fractal foliage and displaced rock instances dispose cleanly");

  const originalChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const pcss = injectPcss(THREE.ShaderLib.standard.fragmentShader);
  ok(pcss.includes("blockerSum") && pcss.includes("blockerCount") && pcss.includes("separation") &&
    pcss.includes("filterRadius") && pcss.includes("visibility / 12.0"),
    "PCSS: raw-depth blocker search, distance-dependent penumbra and PCF filtering are installed");
  ok(THREE.ShaderChunk.shadowmap_pars_fragment === originalChunk && pcss.includes("SHADOWMAP_TYPE_PCF"),
    "PCSS: injection does not mutate the global chunk or remove the PCF fallback");

  const flowA = createFlowMap({ size: 32, seed: 21 }), flowB = createFlowMap({ size: 32, seed: 21 });
  const flowC = createFlowMap({ size: 32, seed: 22 });
  ok(flowA.image.data.every((v, i) => v === flowB.image.data[i]) &&
    flowA.image.data.some((v, i) => v !== flowC.image.data[i]), "flow map: periodic vector field is seeded and repeatable");
  const f0 = sampleFlowMap(flowA, 0.137, -0.461), f1 = sampleFlowMap(flowA, 2.137, 1.539);
  ok(Math.abs(f0.x - f1.x) < 1e-9 && Math.abs(f0.z - f1.z) < 1e-9 &&
    Number.isFinite(f0.x + f0.z) && Math.abs(f0.x) <= 1 && Math.abs(f0.z) <= 1,
    "flow map: bilinear vector sampling wraps continuously across tiles");
  flowA.dispose(); flowB.dispose(); flowC.dispose();

  const systems = [0, 1, 2].map(() => createParticles({ scene: new THREE.Scene(), tier: "low", seed: 19 }));
  systems[1].flow.strength = 0;
  const emitter = { x: 0, y: 0, z: 0, heading: 0.3, speed: 20, slip: 0.7, track: 1.5, wheelbase: 2.5 };
  for (let i = 0; i < 90; i++) systems.forEach((p) => p.update(1 / 60, emitter));
  const arrays = systems.map((p) => p.points.geometry.getAttribute("position").array);
  const maxDifference = arrays[0].reduce((max, v, i) => Math.max(max, Math.abs(v - arrays[1][i])), 0);
  ok(systems.every((p) => p.active > 0) && maxDifference > 0.05 && arrays[0].every(Number.isFinite),
    "flow particles: sampled field changes particle trajectories while staying finite");
  ok(arrays[0].every((v, i) => v === arrays[2][i]), "flow particles: identical seeds and inputs give identical trajectories");
  systems.forEach((p) => p.dispose());

  const car = createCar(DEFAULT_CAR), model = buildCar(DEFAULT_CAR);
  syncCarMesh(car, model); const idleEmission = model.materials.tailMat.emissiveIntensity;
  car.lastInput.brake = 1; syncCarMesh(car, model); const brakeEmission = model.materials.tailMat.emissiveIntensity;
  resetCar(car, 0, 0, 0); syncCarMesh(car, model);
  ok(brakeEmission > idleEmission + 4 && model.materials.tailMat.emissiveIntensity === idleEmission && car.lastInput.brake === 0,
    "emissive lights: braking brightens the HDR tail lamps and reset clears the input");
  model.group.traverse((o) => o.geometry?.dispose());
  Object.values(model.materials).forEach((m) => m.dispose());

  const fragment = SCREEN_SHADER.fragmentShader;
  ok(fragment.includes("gtaoSlice") && fragment.includes("openSlice") && fragment.includes("horizons.x") &&
    fragment.includes("horizons.y") && fragment.includes("acos(c.y)"),
    "GTAO: two horizon searches and an analytic cosine-weighted slice integral are present");
  ok(fragment.includes("uInvViewProjection") && fragment.includes("transmittance") && fragment.includes("volumeShadow(position)") &&
    fragment.includes("uVolumeShadowMatrix0") && fragment.includes("uVolumeShadowMatrix2"),
    "volumetric lighting: world-space density integration samples directional shadow maps");
  const compiled = [];
  const fakeGL = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3,
    createShader: (type) => ({ type }), shaderSource: (shader, text) => { shader.text = text; }, compileShader: (shader) => compiled.push(shader),
    getShaderParameter: () => true, deleteShader() {} };
  ok(screenCompiles(fakeGL, { volume: true, shadowCompare: true }) &&
    compiled.some((shader) => shader.type === 2 && shader.text.includes("#define VM_SHADOW_COMPARE 1") &&
      shader.text.includes("highp sampler2DShadow")), "volumetric lighting: PCF comparison-sampler shader variant is compiled");

  const oldWindow = globalThis.window;
  globalThis.window = { innerWidth: 640, innerHeight: 360, addEventListener() {}, removeEventListener() {} };
  try {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 640 / 360, 0.3, 5200);
    camera.position.set(0, 8, 12); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const uniforms = { uWaterReflection: { value: null }, uWaterReflectionMatrix: { value: new THREE.Matrix4() },
      uWaterReflectionStrength: { value: 0 } };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShaderMaterial({ uniforms }));
    mesh.rotation.x = -Math.PI / 2; mesh.userData.lake = { x: 0, y: 0, z: 0 }; scene.add(mesh);
    let target = null, calls = 0, hidden = false;
    const renderer = { getContext: () => ({ getExtension: () => null }), getRenderTarget: () => target,
      setRenderTarget: (t) => { target = t; }, xr: { enabled: true }, shadowMap: { autoUpdate: true },
      state: { buffers: { depth: { setMask() {} } } }, autoClear: true,
      render() { calls++; hidden = !mesh.visible; } };
    const reflection = createLakeReflection({ renderer, scene, camera, water: { meshes: [mesh] }, tier: "low" });
    reflection.render();
    ok(calls === 1 && hidden && mesh.visible && target === null && reflection.captures === 1 &&
      uniforms.uWaterReflection.value === reflection.target.texture && uniforms.uWaterReflectionStrength.value > 0,
      "lake reflection: mirrored capture hides the water and binds its projected texture");
    renderer.render = () => { throw new Error("simulated capture failure"); };
    let threw = false;
    try { reflection.render(); } catch (_) { threw = true; }
    ok(threw && mesh.visible && target === null && renderer.xr.enabled && renderer.shadowMap.autoUpdate,
      "lake reflection: renderer state is restored if a capture throws");
    reflection.dispose();
    ok(uniforms.uWaterReflection.value === null && uniforms.uWaterReflectionStrength.value === 0,
      "lake reflection: disposal detaches its texture and disables projection");
    mesh.geometry.dispose(); mesh.material.dispose();

    // In the game the CSM wraps the existing road probe hook. Disposing the
    // probe first must not re-inject a released target through that wrapper.
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial());
    scene.add(roadMesh);
    const roadProbe = createRoadReflection({ renderer, scene, camera, road: roadMesh, tier: "low" });
    const sun = new THREE.DirectionalLight(); scene.add(sun, sun.target);
    const cascades = createCascadedShadows({ scene, camera, sunLight: sun, sunDir: new THREE.Vector3(1, 2, 1).normalize(),
      tier: "low", soft: true, CSM });
    cascades.attach(roadMesh.material); roadProbe.dispose();
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    roadMesh.material.onBeforeCompile(shader, renderer);
    ok(!shader.uniforms.uRoadReflection && !roadMesh.material.customProgramCacheKey().includes("valemoor-road-planar") &&
      shader.fragmentShader.includes("vmPcssDepth"), "road reflection: disposing under a CSM wrapper cannot bind a released target");
    cascades.dispose(); roadMesh.geometry.dispose(); roadMesh.material.dispose();
  } finally {
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
  }
}
