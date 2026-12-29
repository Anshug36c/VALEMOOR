// VALEMOOR entry point: boot sequence, quality-first graphics, and main loop.
import * as THREE from "three";
import { CSM } from "three/addons/csm/CSM.js";
import { createLoop } from "./core/loop.js";
import { createInput } from "./core/input.js";
import { createDiag } from "./core/diag.js";
import { createCameraRig } from "./core/camera.js";
import { createEconomy } from "./core/economy.js";
import { createRenderer } from "./render/renderer.js";
import { inspectCapabilities, loadPreference, savePreference, resolvePreference, legacyPreference, tierFor, effectsFor,
  aaSamples, viewSettings, PRESET_LABELS } from "./render/settings.js";
import { explicitFx } from "./render/fx.js";
import { createSky } from "./render/sky.js";
import { createWater } from "./render/water.js";
import { applySplatMapping } from "./render/splat.js";
import { createShadows, createCascadedShadows } from "./render/shadows.js";
import { createGraphics } from "./render/enhancements.js";
import { initTerrain, heightAt, getTerrainSeed } from "./world/terrain.js";
import { createChunks } from "./world/chunks.js";
import { createHorizon } from "./world/horizon.js";
import { createRoadContact } from "./world/road-contact.js";
import { buildRoads } from "./world/roads.js";
import { configureLakes } from "./world/lakes.js";
import { createProps } from "./world/props.js";
import { createPhotoscans } from "./world/photoscans.js";
import { addRoadMeshes } from "./world/roadmesh.js";
import { parseFx, createPost, FX, NEEDS_COMPOSER } from "./render/post.js";
import { createOrient } from "./ui/orient.js";
import { createDriver } from "./game/driver.js";
import { loadHeroVisual } from "./vehicle/hero.js";
import { createHeadlights } from "./vehicle/headlights.js";
import { createTraffic } from "./vehicle/traffic.js";
import { createSound } from "./game/sound.js";
import { createHud } from "./ui/hud.js";
import { reportTraffic } from "./game/events.js";
import { createMenu } from "./ui/menu.js";
import { createTouch } from "./ui/touch.js";
import { runSelfTests } from "./core/selftest.js";

const BUILD = "m14.0";
const SEED = 20261224;
const TRAFFIC_BY_TIER = { high: 10, mid: 7, low: 4 };

const stageEl = document.getElementById("load-stage");
const barEl = document.getElementById("load-bar");
const fatalEl = document.getElementById("fatal");
const fatalMsg = document.getElementById("fatal-msg");

function stage(text, pct) {
  if (stageEl) stageEl.textContent = text;
  if (barEl) barEl.style.width = pct + "%";
}

function fatal(err) {
  console.error(err);
  if (fatalEl) {
    fatalEl.classList.remove("hidden");
    fatalMsg.textContent = String(err && err.message ? err.message : err);
  }
  document.getElementById("loading")?.classList.add("hidden");
}

window.addEventListener("error", (e) => fatal(e.error || e.message));
window.addEventListener("unhandledrejection", (e) => fatal(e.reason));

async function boot() {
  const params = new URLSearchParams(location.search);
  stage("Checking WebGL 2…", 6);
  const probe = document.createElement("canvas"), probeGl = probe.getContext("webgl2");
  if (!probeGl) {
    fatal(new Error("WebGL 2 is not available in this browser."));
    return;
  }
  const capabilities = inspectCapabilities(probeGl);
  try { probeGl.getExtension("WEBGL_lose_context")?.loseContext(); } catch { /* optional */ }
  let storage = null;
  try { storage = window.localStorage; } catch { /* private/blocked storage */ }
  const savedGraphics = loadPreference(storage, capabilities.recommended);
  const q = params.get("q");
  const legacyTier = ["low", "mid", "high"].includes(q) ? q : null;
  // Explicit links override saved graphics for this load only. ?q=auto always
  // means automatic, even if the player has saved a manual preset.
  const preference = legacyTier ? legacyPreference(legacyTier) :
    q === "auto" ? resolvePreference(null, capabilities.recommended) : savedGraphics;
  const quality = preference.values;
  const tier = legacyTier || tierFor(quality);
  const fxBits = explicitFx(location.search) ?? (legacyTier ? parseFx(location.search) : effectsFor(quality));
  const view = legacyTier ? viewSettings("extended") : viewSettings(quality.viewDistance);
  const requestedSamples = legacyTier ? null : aaSamples(quality.antiAliasing);
  stage(`Renderer [${tier}]…`, 14);
  const { renderer } = createRenderer(document.getElementById("view"), tier, {
    softShadows: !!(fxBits & FX.SOFT_SHADOWS),
    renderScale: legacyTier ? null : Number(quality.resolution),
    antialias: legacyTier ? null : requestedSamples > 0,
  });

  const scene = new THREE.Scene();
  const horizonEnabled = params.get("horizon") !== "0";
  // Keep the original haze if optional distant terrain cannot be built.
  scene.fog = new THREE.FogExp2(0xcbb995, 0.00135);

  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, view.far);
  camera.position.set(0, 60, 260);

  stage("Baking sky lighting…", 26);
  const sky = createSky(renderer, scene, { tier });

  // lights: hemisphere fill + the sun (shadow-casting)
  const hemi = new THREE.HemisphereLight(0x9dbbe0, 0x50603c, 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd9a0, 3.1);
  sun.position.copy(sky.sunDir).multiplyScalar(420);
  scene.add(sun, sun.target);
  const shadowTier = legacyTier || (quality.shadows === "low" ? "low" : quality.shadows === "medium" ? "mid" : "high");
  const requestedShadowSize = { low: 1024, medium: 1536, high: 2048, ultra: 3072 }[quality.shadows];
  const gl = renderer.getContext();
  const shadowLimit = Math.min(renderer.capabilities.maxTextureSize || 4096, Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096);
  const shadowSize = legacyTier ? null : Math.min(requestedShadowSize, shadowLimit);
  const shadows = fxBits & FX.SOFT_SHADOWS
    ? createCascadedShadows({ scene, camera, sunLight: sun, sunDir: sky.sunDir, tier: shadowTier,
      soft: true, CSM, mapSizeOverride: shadowSize })
    : createShadows(sun, sky.sunDir, shadowTier, { soft: false, mapSizeOverride: shadowSize });
  const graphics = createGraphics({ renderer, scene, camera, tier, bits: fxBits, seed: SEED,
    assetRoad: params.get("asphalt") !== "0",
    textureQuality: legacyTier ? null : quality.textures, reflectionQuality: legacyTier ? null : quality.reflections });

  stage("Building terrain…", 40);
  initTerrain(SEED);

  stage("Laying roads…", 55);
  const roads = buildRoads(SEED);
  stage("Carving lakes…", 61);
  const lakes = configureLakes(roads, SEED);
  const water = createWater({ scene, renderer, lakes, sky });
  graphics.attachWater(water);

  stage("Growing forests…", 68);
  const vegetationTier = legacyTier || (quality.vegetation === "medium" ? "mid" : quality.vegetation);
  const props = createProps({ scene, tier: vegetationTier, roads, seed: SEED ^ 0xa11ce, scattering: !!(fxBits & FX.SSS),
    sunDir: sky.sunDir, displacementMap: graphics.terrainMaps?.height || null,
    imageLeaves: !!(fxBits & FX.MATERIALS) && params.get("foliage") !== "0",
    anisotropy: graphics.anisotropy,
    alphaToCoverage: legacyTier ? tier !== "low" : requestedSamples > 0 });

  stage("Streaming world…", 80);
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.35,
    map: graphics.terrainMaps?.color || null,
    normalMap: graphics.terrainMaps?.normal || null,
    roughnessMap: graphics.terrainMaps?.roughness || null,
  });
  // The broad procedural ground normal otherwise reads like rippling water.
  terrainMat.normalScale.set(0.22, 0.22);
  if (graphics.splatMaps) applySplatMapping(terrainMat, graphics.splatMaps);
  const initial = roads.curve.getPointAt(0.08);
  const chunks = createChunks({ scene, material: terrainMat, tier, seed: SEED,
    initialX: initial.x, initialZ: initial.z, roads: params.get("roadclearance") === "0" ? null : roads });
  let horizon = null;
  if (horizonEnabled) {
    try {
      horizon = createHorizon({ scene, chunks, terrainMaterial: terrainMat, splatMaps: graphics.splatMaps, roads, lakes });
      scene.fog.density = view.fog;
      // Water's custom shader keeps its own copy of the scene haze density.
      for (const mesh of water.meshes) {
        if (mesh.material.uniforms?.uFogDensity) mesh.material.uniforms.uFogDensity.value = scene.fog.density;
      }
    } catch (error) {
      console.warn("Distant terrain unavailable; using streamed terrain and original haze.", error);
    }
  }

  const roadMeshes = addRoadMeshes(scene, roads, { wet: !!(fxBits & FX.WET), maps: graphics.asphaltMaps });

  // ---- economy, player car, traffic (M4–M5) -------------------------------
  stage("Assembling vehicle…", 86);
  let roadContact = null, roadContactStatus = "disabled";
  if (params.get("roadcontact") !== "0") {
    try {
      roadContact = createRoadContact({ roads, height: heightAt,
        ground: chunks.roadClearance.status === "ready" && params.get("groundcontact") !== "0"
          ? chunks.fineHeightAt : null });
      roadContactStatus = "ready";
    } catch (error) {
      roadContactStatus = "fallback";
      console.warn("Banked road contact unavailable; using analytic terrain height.", error);
    }
  }
  const contactHeight = roadContact?.heightAt || heightAt;
  graphics.attachRoad(roadMeshes.road, { sampleHeight: contactHeight });
  const driverHeight = roadContact?.driveHeightAt || heightAt;
  const economy = createEconomy();
  let savedHeadlights = false;
  try { savedHeadlights = localStorage.getItem("valemoor.lights") === "on"; } catch { /* storage is optional */ }
  const headlights = createHeadlights({ enabled: !window.__SELFTEST__ && savedHeadlights });
  const driver = createDriver({
    scene, roads, heightAt: driverHeight, economy,
    autoOn: params.get("auto") !== "0" && !window.__SELFTEST__,
    profileId: economy.selected,
    paintEffects: !!(fxBits & FX.MATERIALS),
    visualTier: tier,
    loadVisual: params.get("hero") === "0" ? null : loadHeroVisual,
    onAssembly(assembly, profile) {
      shadows.register(assembly.group); graphics.attachVehicle(assembly); headlights.attach(assembly, profile);
    },
  });
  const trafficCount = params.get("traffic") === "0" ? 0 : TRAFFIC_BY_TIER[tier] || 4;
  const traffic = createTraffic({
    scene, centreline: roads.centreline, count: trafficCount, seed: SEED, start: driver.spawn,
    heightAt: contactHeight,
  });

  // Register all lit materials, including shared instanced/terrain materials.
  // The optional scan loads asynchronously and registers its own materials.
  shadows.register(scene);
  const photoscans = fxBits & FX.MATERIALS ? createPhotoscans({ scene, roads, tier, shadows, seed: SEED + 211 }) : null;

  // ---- camera rig (chase + free-fly) -------------------------------------
  let storedMode = null;
  try { storedMode = storage?.getItem("valemoor.cam") || null; } catch { /* storage is optional */ }
  const startMode = window.__SELFTEST__ ? "drive" : params.get("cam") ||
    (storedMode === "free" || storedMode === "drive" || storedMode === "cinematic"
      ? storedMode : "drive");
  const rig = createCameraRig({ camera, startMode, sampleTerrain: chunks.residentHeightAt });
  const camState = rig.camState;
  createOrient({ onChange: (w, h) => rig.setAspect(w / h) }); // rotation: aspect + FOV fit

  // ---- UI: HUD, pause menu/garage, touch ----------------------------------
  const hud = createHud();
  let driveHudOn = true;
  hud.setVisible(true);

  // ---- input --------------------------------------------------------------
  const input = createInput({
    canvas: document.getElementById("view"),
    // edge actions fire on press (true) and release (false); act on press only
    onAction(action, down) {
      if (!down) return;
      if (action === "camera") rig.toggleMode();
      if (action === "headlights") toggleHeadlights();
      if (action === "reset") {
        driver.reset(() => rig.reSnap());
        hud.toast("Respawned on the road", "info");
      }
      if (action === "hud") {
        driveHudOn = !driveHudOn;
        hud.setVisible(driveHudOn);
        document.getElementById("hud")?.classList.toggle("hidden", !driveHudOn);
      }
      if (action === "pause") menu.escape();
    },
  });

  function toggleHeadlights() {
    const on = headlights.toggle();
    try { localStorage.setItem("valemoor.lights", on ? "on" : "off"); } catch { /* storage is optional */ }
    hud.toast(`Headlights ${on ? "on" : "off"}`, "info");
    if (menu.isOpen) menu.refreshOptions();
    return on;
  }
  const sound = createSound({ enabled: params.get("audio") !== "0" });
  const menu = createMenu({
    economy, driver,
    graphics: {
      initial: preference,
      recommended: capabilities.recommended,
      effective: () => {
        const gl = renderer.getContext();
        const aa = post ? `${post.info.samples}× composer MSAA` : "direct rendering";
        const diagnostic = params.has("q") || params.has("fx")
          ? " Diagnostic q/fx overrides are removed when you apply." : "";
        return `Current buffer ${gl.drawingBufferWidth} × ${gl.drawingBufferHeight} · ${aa}.${diagnostic}`;
      },
      onApply(selection) {
        // Do not discard unsaved progress if browser storage is blocked.
        if (!economy.save(true) || !savePreference(storage, selection, capabilities.recommended)) return false;
        const url = new URL(window.location.href);
        url.searchParams.delete("q"); url.searchParams.delete("fx");
        window.location.assign(url.href);
        return true;
      },
    },
    options: () => ({
      camMode: camState.mode,
      autopilot: driver.autopilotEnabled,
      headlights: headlights.enabled,
      audio: sound.on,
      onCamera: () => rig.toggleMode(),
      onAutopilot: () => driver.setAutopilot(!driver.autopilotEnabled),
      onHeadlights: toggleHeadlights,
      onAudio: () => sound.set(!sound.on),
    }),
  });
  const touch = createTouch({ input });

  // ---- diagnostics --------------------------------------------------------
  const diag = createDiag({ renderer, scene, tier, build: BUILD });
  diag.set("seed", getTerrainSeed());
  diag.set("vehicles", 1 + traffic.count);
  diag.set("flags", {
    cam: camState.mode, q: params.get("q") || preference.mode, fx: fxBits,
    graphics: preference.mode === "auto" ? `Auto / ${PRESET_LABELS[capabilities.recommended]}` : preference.mode,
    auto: params.get("auto") !== "0" ? "on" : "off",
  });

  // ---- loop ---------------------------------------------------------------
  const alphaPos = new THREE.Vector3();
  let prevPos = camState.pos.clone();
  const _target = new THREE.Vector3();
  const _carPos = new THREE.Vector3();
  const streamVelocity = { x: 0, z: 0 };
  let saveTimer = 0;
  let tFrame = performance.now();

  function update(dt) {
    input.update();
    const look = input.consumeLook();
    const a = input.actions;
    const paused = menu.isOpen;
    sound.setPaused(paused);
    touch.setVisible(!paused);
    if (paused) {
      rig.update(0, look, a, driver.car); // keeps camera responsive while paused
      return;
    }

    const human = a.throttle > 0 || a.brake > 0 || a.steer !== 0 || a.handbrake > 0;
    const drive = driver.step(dt, a, human, camState.mode);
    const car = driver.car;
    graphics.update(dt, car);
    props.update(dt);
    water.update(dt);
    const humanDriving = human && camState.mode === "drive";

    reportTraffic(traffic.update(dt, car, humanDriving), humanDriving, economy, hud);

    rig.update(dt, look, a, car);
    const flying = camState.mode === "free";
    if (flying) {
      streamVelocity.x = camState.freeVel.x; streamVelocity.z = camState.freeVel.z;
    } else {
      const cs = Math.cos(car.heading), sn = Math.sin(car.heading);
      streamVelocity.x = car.vLong * cs - car.vLat * sn;
      streamVelocity.z = car.vLong * sn + car.vLat * cs;
    }
    // Soft 6 ms budget: a single synchronous chunk build may exceed it.
    const streamX = flying ? camState.pos.x : car.x, streamZ = flying ? camState.pos.z : car.z;
    chunks.update(streamX, streamZ, 6, streamVelocity);
    horizon?.sync();
    sky.update(dt);
    _carPos.set(car.x, car.y, car.z);
    shadows.follow(_carPos);
    sound.engine.update(car.rpm, drive.throttle, car.speed, car.slip, driver.profile);

    saveTimer += dt;
    if (saveTimer > 3) {
      saveTimer = 0;
      economy.save();
    }
    if (driveHudOn) {
      hud.update({
        kmh: car.kmh, gear: car.gear, reverse: car.speed < -0.5, rpm: car.rpm,
        mode: driver.autopilot ? "autopilot" : camState.mode === "drive" ? "drive" : "free-fly",
        credits: economy.credits,
      });
    }
  }

  function renderReflection() { graphics.renderReflection(driver.car); }
  function render(alpha) {
    // critically-damped style smoothing between fixed updates
    alphaPos.copy(prevPos).lerp(camState.pos, alpha);
    camera.position.copy(alphaPos);
    _target.copy(camState.look);
    camera.lookAt(_target);
    prevPos.copy(camState.pos);
    sky.follow(camera.position);
    water.update(0, camera.position);
    shadows.update();

    diag.frame(performance.now() - tFrame);
    tFrame = performance.now();
    if (post) post.render(renderReflection);
    else { renderReflection(); renderer.render(scene, camera); }
    diag.set("chunks", chunks.stats());
    const car = driver.car;
    diag.set("player", { x: car.x, y: car.y, z: car.z, kmh: car.kmh, gear: car.gear });
  }

  let post = null; // composer, attached after the first frame
  const loop = createLoop({
    fixedStep: 1 / 60,
    update,
    render,
    onError: (err) => {
      diag.reportError(err);
      fatal(err);
    },
  });

  // warm the world around the car before the first frame
  stage("Compiling shaders…", 92);
  chunks.update(driver.car.x, driver.car.z, 1500);
  horizon?.sync();
  rig.reSnap();
  sky.follow(camera.position);
  water.update(0, camera.position);
  shadows.update();
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);

  stage("Ready", 100);
  document.getElementById("loading")?.classList.add("hidden");
  loop.start();
  const postReady = fxBits & NEEDS_COMPOSER
    ? createPost({ renderer, scene, camera, tier, bits: fxBits, sunDir: sky.sunDir, sunColor: sky.sunColor, shadows,
      requestedSamples, postQuality: legacyTier ? "full" : quality.postProcessing,
      getMoving: () => [driver.assembly.group, ...traffic.cars.map((car) => car.mesh)],
      getCar: () => driver.car })
      .then((p) => { post = p; diag.set("fx", { bits: fxBits, ...p.info }); return p; },
        (err) => { console.warn("post FX unavailable:", err); return null; })
    : Promise.resolve(null);

  // expose hooks for the self-test and console debugging
  window.__game = {
    BUILD, tier, scene, camera, renderer, loop, chunks, horizon, roads, roadContact, props, lakes, water, terrainMat, shadows, photoscans,
    sky, input, diag, camState, sound, economy, traffic, hud, menu, touch, headlights, fxBits, graphics,
    graphicsSettings: { preference, recommended: capabilities.recommended, capabilities, legacyTier, view },
    get roadContactStatus() { return roadContact?.disposed ? "disposed" : roadContactStatus; },
    get post() { return post; },
    get driver() { return driver; },
    get car() { return driver.car; },
    get assembly() { return driver.assembly; },
    get profile() { return driver.profile; },
    get attract() { return driver.attract; },
    spawn: driver.spawn,
    step(n) {
      for (let i = 0; i < n; i++) {
        update(1 / 60);
        render(1);
      }
    },
    tick(n) {
      for (let i = 0; i < n; i++) update(1 / 60);
    },
    teleport(x, z) {
      driver.placeAt(x, z);
      camState.pos.set(x, heightAt(x, z) + 30, z);
      prevPos.copy(camState.pos);
      rig.reSnap();
      chunks.update(x, z, 1500);
      horizon?.sync();
    },
  };

  if (window.__SELFTEST__) {
    // Include the lazy-loaded composer and selected vehicle in diagnostics.
    await postReady;
    await driver.visualReady;
    await graphics.asphaltScan?.ready;
    await props.leafAtlas?.ready;
    // The test drives fixed updates and frames explicitly. Stop the hidden
    // canvas loop so completed reports do not keep rendering in the background.
    loop.stop();
    const report = await runSelfTests(window.__game);
    // The synchronous garage test changes back to the original profile; let
    // its asynchronous detailed asset settle before publishing the result.
    await driver.visualReady;
    const out = document.getElementById("out");
    if (out) out.textContent = JSON.stringify(report, null, 2);
    document.title = (report.pass ? "PASS" : "FAIL") + " — selftest";
    window.__SELFTEST_RESULT__ = report;
  }
}

boot().catch(fatal);
