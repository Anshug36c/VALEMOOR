// Self-verification (P.9): assertions the builder can run without eyes.
// Every test is deterministic; anything not yet implemented reports PENDING
// rather than silently passing. Output: JSON verdict for selftest.html.
import { buildHeightfield, heightHash, isReady } from "../world/terrain.js";
import { SKIRT_DEPTH } from "../world/chunks.js";
import { vehicleChecks } from "./selftest-vehicle.js";
import { m5Checks } from "./selftest-m5.js";
import { FX, NEEDS_COMPOSER } from "../render/fx.js";
import { BasicShadowMap, PCFShadowMap } from "three";
import { HERO_VEHICLES } from "../vehicle/hero.js";

// Quality-first budgets count the reflection, shadow and post passes too.
// They supersede the original single-pass limits; see README and PROGRESS.
const BUDGET = {
  // Original procedural-car multipass guards, retained for ?hero=0.
  high: { draws: 500, tris: 3.2e6 },
  mid: { draws: 350, tris: 1.5e6 },
  low: { draws: 300, tris: 1.1e6 },
};
// Distant scenery adds geometry to the main, planar and time-sliced cube
// passes. These guards supersede—not satisfy—the old procedural limits.
const BACKGROUND_BUDGET = {
  high: { draws: 500, tris: 3.2e6 },
  mid: { draws: 350, tris: 1.8e6 },
  low: { draws: 325, tris: 1.4e6 },
};
// Higher guards for the detailed vehicles also supersede the old limits;
// neither set of guards implies a physical-device frame-rate target.
const HERO_BUDGET = {
  high: { draws: 900, tris: 5.3e6 },
  mid: { draws: 575, tris: 2.9e6 },
  low: { draws: 550, tris: 2.5e6 },
};

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export async function runSelfTests(g) {
  const results = [];
  const t = (id, label, fn) => {
    try {
      const detail = fn();
      results.push({ id, label, pass: true, detail: detail ?? "ok" });
    } catch (e) {
      results.push({ id, label, pass: false, detail: String(e && e.message ? e.message : e) });
    }
  };

  // t1 — boot produced zero errors
  t("t1", "boot: zero console errors", () => {
    const errs = g.diag.errors;
    assert(errs.length === 0, "errors: " + errs.join(" | "));
    return "0 errors";
  });

  // t2 — 600 fixed updates stay finite (physics lands in M4; camera/chunks now)
  t("t2", "600 fixed steps: no NaN in transforms", () => {
    g.tick(600);
    const els = g.camera.matrixWorld.elements;
    for (let i = 0; i < 16; i++) assert(Number.isFinite(els[i]), "camera matrix NaN at " + i);
    let bad = 0;
    g.scene.traverse((o) => {
      if (o.isMesh && o.geometry) {
        const p = o.geometry.getAttribute("position");
        if (p) {
          for (let i = 0; i < Math.min(p.count * 3, 3000); i++) {
            if (!Number.isFinite(p.array[i])) bad++;
          }
        }
      }
    });
    assert(bad === 0, bad + " non-finite position values");
    return "camera + sampled geometry finite";
  });

  // t3 — __diag contract shape
  t("t3", "__diag() contract", () => {
    const d = window.__diag();
    for (const k of ["build", "tier", "fps", "frameMs", "drawCalls", "triangles",
      "geometries", "materials", "textures", "programs", "chunks", "player", "seed", "errors"]) {
      assert(k in d, "missing key: " + k);
    }
    assert(typeof d.frameMs.p95 === "number", "frameMs.p95 not a number");
    assert(d.build === g.BUILD, "build mismatch");
    return "all keys present";
  });

  function renderBudget(tier) {
    const hero = g.assembly.kind === "hero", background = !!g.horizon;
    return { budget: (hero ? HERO_BUDGET : background ? BACKGROUND_BUDGET : BUDGET)[tier],
      label: hero ? "detailed" : background ? "procedural + distant terrain" : "procedural" };
  }

  // t4 — one fresh frame and a forced time-sliced cube-reflection cycle.
  t("t4", "sampled draw calls + triangles within tier guard", () => {
    g.step(2);
    const d = window.__diag(), { budget: b, label } = renderBudget(d.tier);
    assert(b, "unknown tier " + d.tier);
    assert(d.drawCalls <= b.draws, `draws ${d.drawCalls} > ${b.draws}`);
    assert(d.triangles <= b.tris, `tris ${d.triangles} > ${b.tris}`);
    return `${label}: draws ${d.drawCalls}/${b.draws}, tris ${Math.round(d.triangles)}/${b.tris}`;
  });
  t("t4-peak", "reflection-cycle draw and triangle guard", () => {
    const probe = g.graphics.carReflection;
    if (!probe) return "not requested: reflections disabled";
    // Finish any in-flight cycle, then request a new one on ordinary frames
    // so the counters include each of the six faces and all other passes.
    for (let i = 0; i < 6 && probe.face >= 0; i++) probe.render(g.car);
    const cycles = probe.cycles;
    probe.requestCapture();
    let draws = 0, tris = 0;
    for (let i = 0; i < 6; i++) {
      g.step(1);
      const d = window.__diag();
      draws = Math.max(draws, d.drawCalls); tris = Math.max(tris, d.triangles);
      assert(probe.face === (i === 5 ? -1 : i + 1), `reflection face did not advance at frame ${i}`);
    }
    assert(probe.cycles === cycles + 1, "reflection cycle did not complete");
    const { budget: b, label } = renderBudget(g.tier);
    assert(b, "unknown tier " + g.tier);
    assert(draws <= b.draws, `peak draws ${draws} > ${b.draws}`);
    assert(tris <= b.tris, `peak tris ${tris} > ${b.tris}`);
    return `${label}: peak draws ${draws}/${b.draws}, tris ${Math.round(tris)}/${b.tris}`;
  });

  // t5 — resource counts
  t("t5", "material / texture / program counts", () => {
    const d = window.__diag(), hero = g.assembly.kind === "hero";
    const [m, t, p] = hero ? [54, 84, 72] : [48, 56, 56];
    assert(d.materials <= m, `materials ${d.materials} > ${m}`);
    assert(d.textures <= t, `textures ${d.textures} > ${t}`);
    assert(d.programs <= p, `programs ${d.programs} > ${p}`);
    return `${hero ? "detailed" : "procedural"}: mat ${d.materials}/${m}, tex ${d.textures}/${t}, progs ${d.programs}/${p}`;
  });

  t("hero", "selected player vehicle loaded or deliberately disabled", () => {
    const expected = !!HERO_VEHICLES[g.profile.id];
    const disabled = new URLSearchParams(location.search).get("hero") === "0";
    if (expected && !disabled) assert(g.driver.visualStatus === "ready" && g.assembly.kind === "hero",
      "detailed vehicle failed to load; fallback is active");
    return expected && !disabled ? `${g.profile.id}: detailed vehicle ready` : "procedural vehicle selected";
  });

  t("graphics", "requested graphics effects are attached", () => {
    const bits = g.fxBits;
    const road = g.scene.getObjectByName("road");
    assert(road, "road mesh missing");
    if (bits & FX.MATERIALS) {
      assert(road.material.map && road.material.normalMap && road.material.roughnessMap, "road surface maps missing");
      assert(g.graphics.terrainMaps?.normal, "terrain normal map missing");
      assert(road.material.userData.parallax, "parallax occlusion missing");
      assert(g.assembly.materials.paintMat.userData.flake, "clearcoat flakes missing");
      assert(g.photoscans, "optional photoscan loader missing");
      assert(g.props.meshes[5].material.displacementMap && g.props.meshes[5].material.displacementScale > 0, "displaced rock missing");
    }
    if (bits & FX.REFLECTION) assert(g.graphics.reflection && g.graphics.carReflection &&
      (g.water.mode !== "shader" || g.graphics.lakeReflection), "dynamic reflection missing");
    if (bits & FX.PARTICLES) assert(g.graphics.particles?.flow?.map && g.graphics.smoke, "flow particles or volume smoke missing");
    if (bits & FX.SSS) assert(g.props.meshes[1].material.userData.scattering, "foliage transmission missing");
    if (bits & NEEDS_COMPOSER) assert(g.post, "post-processing did not load");
    for (const [flag, key] of [[FX.BLOOM, "bloom"], [FX.GRADE, "grade"], [FX.AO, "ao"],
      [FX.VOLUMETRIC, "volumetric"], [FX.MOTION, "motion"]]) {
      if (bits & flag) assert(g.post?.info[key], `${key} pass unavailable`);
    }
    if (bits & (FX.AO | FX.VOLUMETRIC | FX.MOTION)) {
      assert(g.post?.screen?.pass.uniforms.tDepth.value, "scene depth missing");
    }
    if (bits & FX.MOTION) assert(g.post?.objectMotion, "per-object velocity pass missing");
    if (bits & FX.AO) assert(g.post?.info.gtao, "GTAO missing");
    if (bits & FX.VOLUMETRIC) assert(g.post?.info.heatHaze && g.post?.info.shadowedVolume &&
      g.post.screen.pass.uniforms.uVolumeShadowCount.value > 0, "shadowed volume or heat haze missing");
    if (bits & FX.SOFT_SHADOWS) assert(g.shadows.mode === "csm" && g.shadows.cascades >= 2 &&
      g.shadows.filter === "pcss", "cascaded PCSS shadows missing");
    const floatTargets = !!g.renderer.getContext().getExtension("EXT_color_buffer_float");
    const expectedShadow = bits & FX.SOFT_SHADOWS ? BasicShadowMap : PCFShadowMap;
    assert(g.renderer.shadowMap.type === expectedShadow, "unexpected shadow fallback");
    assert(g.sky.sunIntensity > 1, "procedural sky radiance missing");
    if (floatTargets) assert(g.sky.envTexture, "HDR sky environment missing");
    else assert(!g.sky.hdrSupported && !g.sky.envTexture, "unsupported HDR framebuffer was not avoided");
    return `mask ${bits}, ${g.post ? "composer ready" : "direct render"}`;
  });

  t("procedural-world", "terrain layers, lake, wind, sky and wheel IK", () => {
    assert(g.lakes.length > 0 && g.water.meshes.length === g.lakes.length, "lake surface missing");
    assert(["shader", "standard-fallback"].includes(g.water.mode), "invalid water fallback");
    assert(["volume", "layer", "plain"].includes(g.sky.cloudMode), "invalid sky fallback");
    assert(g.sky.dome.position.distanceTo(g.camera.position) < 0.01, "sky does not follow camera");
    assert(g.props.fractal.depth >= 3 && g.props.fractal.segments > g.props.fractal.tips &&
      g.props.meshes[1].material.map === g.props.leafTexture && g.props.meshes[1].material.alphaTest > 0,
      "fractal branches or alpha-masked leaf cards missing");
    assert(g.props.meshes[1].material.userData.wind && g.props.meshes[1].customDepthMaterial?.userData.wind,
      "wind or matching shadow deformation missing");
    assert(g.car.wheelOffsets.length === 4 && [...g.car.wheelOffsets].every((v) => Number.isFinite(v) && v >= -0.321 && v <= 0.401),
      "wheel suspension IK invalid");
    const k = `${g.chunks.stats().centerX},${g.chunks.stats().centerZ}`;
    const geo = g.chunks.getGeometry(k);
    assert(geo?.getAttribute("splatWeights") && geo.userData.skirtDepth > 0, "chunk splat masks or LOD skirts missing");
    if (g.fxBits & FX.MATERIALS) assert(g.terrainMat.userData.splat && g.graphics.splatMaps, "splat material missing");
    return `water ${g.water.mode}, clouds ${g.sky.cloudMode} (${g.sky.cloudSteps} steps)`;
  });

  t("world-stitch", "road-aware streamed terrain and distant edges", () => {
    const params = new URLSearchParams(location.search), disabled = params.get("roadclearance") === "0";
    const status = g.chunks.roadClearance?.status;
    assert(status === (disabled ? "disabled" : "ready"), `road clearance ${status || "missing"}`);
    if (params.get("horizon") !== "0") {
      const border = g.horizon?.mesh.geometry.userData.horizon.border;
      assert(border && border.above < 0 && border.below > -SKIRT_DEPTH, "distant terrain edge fallback is active");
    }
    return `road clearance ${status}, distant terrain ${g.horizon ? "stitched" : "disabled"}`;
  });

  t("road-contact", "optional banked wheel-height sampler", () => {
    const params = new URLSearchParams(location.search), disabled = params.get("roadcontact") === "0";
    assert(g.roadContactStatus === (disabled ? "disabled" : "ready"), `road contact ${g.roadContactStatus}`);
    if (!disabled) {
      const p = g.roads.sampleLoop(.17).position, offset = g.roadContact.offsetAt(p.x, p.z);
      assert(Number.isFinite(offset) && offset >= 0 && offset <= .500001 && g.roadContact.stats.segments > 0,
        "invalid banked contact correction");
      const fineExpected = g.chunks.roadClearance.status === "ready" && params.get("groundcontact") !== "0";
      assert(g.roadContact.stats.fineGround === fineExpected && Number.isFinite(g.roadContact.driveHeightAt(p.x, p.z)),
        "invalid fine-terrain contact fallback");
    }
    return `road contact ${g.roadContactStatus}`;
  });

  // t6 — chunk streaming stays bounded across 20 teleports
  t("t6", "chunk streaming: bounded, unique, queue drains", () => {
    const maxLoaded = (2 * (g.tier === "high" ? 4 : 3) + 1) ** 2 + 6;
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const r = 400 + (i % 5) * 420;
      g.teleport(Math.cos(a) * r, Math.sin(a) * r);
      const s = g.chunks.stats();
      peak = Math.max(peak, s.loaded);
      assert(s.loaded <= maxLoaded, `loaded ${s.loaded} > ${maxLoaded} at hop ${i}`);
      assert(s.queue === 0, `queue not drained at hop ${i} (${s.queue})`);
    }
    const keys = g.chunks.keys();
    assert(new Set(keys).size === keys.length, "duplicate chunk keys");
    assert(g.chunks.totalGenerated() > 0, "nothing generated");
    return `peak ${peak}/${maxLoaded}, generated ${g.chunks.totalGenerated()}`;
  });

  // t7, t10–t15 — M4 vehicle, physics, camera and audio checks
  results.push(...vehicleChecks(g));
  results.push(...m5Checks(g));

  // t8 — LOD switches with distance for the same chunk
  t("t8", "LOD level changes with distance", () => {
    g.teleport(0, 0);
    const keyNear = "0,0";
    const nearGeo = findChunkGeo(g, keyNear);
    const nearVerts = nearGeo ? nearGeo.getAttribute("position").count : null;
    assert(nearVerts, "chunk 0,0 not found near origin");
    g.teleport(520, 0);
    const farGeo = findChunkGeo(g, keyNear);
    assert(farGeo, "chunk 0,0 evicted at 520 m (should stay in radius)");
    const farVerts = farGeo.getAttribute("position").count;
    assert(farVerts !== nearVerts, `LOD stuck: ${nearVerts} vs ${farVerts} verts`);
    return `${nearVerts} → ${farVerts} verts`;
  });

  // t9 — input bindings produce the documented action state
  t("t9", "input bindings", () => {
    g.input.simulate("KeyW", true);
    assert(g.input.actions.throttle === 1, "throttle not set");
    g.input.simulate("KeyW", false);
    assert(g.input.actions.throttle === 0, "throttle not cleared");
    g.input.simulate("KeyA", true);
    assert(g.input.actions.steer === -1, "steerLeft → -1 failed");
    g.input.simulate("KeyA", false);
    g.input.simulate("Space", true);
    assert(g.input.actions.handbrake === 1, "handbrake not set");
    g.input.simulate("Space", false);
    return "throttle/steer/handbrake ok";
  });

  // t10 — settings persist across a session (localStorage round-trip)
  t("t10", "settings round-trip", () => {
    const before = g.camState.mode;
    g.input.simulate("KeyC", true); // toggles camera mode + persists
    g.input.simulate("KeyC", false);
    const stored = localStorage.getItem("valemoor.cam");
    assert(stored === g.camState.mode, `storage ${stored} != mode ${g.camState.mode}`);
    assert(g.camState.mode !== before, "mode did not toggle");
    // toggle back
    g.input.simulate("KeyC", true);
    g.input.simulate("KeyC", false);
    return `persisted "${stored}"`;
  });

  // t11 — determinism: same seed → identical heightfield, identical hash
  await tAsync("t11", "determinism: seed → identical heightfield", async () => {
    const a = buildHeightfield(20261224);
    const b = buildHeightfield(20261224);
    const different = buildHeightfield(20261225);
    assert(a.length === b.length, "length mismatch");
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) throw new Error(`grid diverges at ${i}: ${a[i]} vs ${b[i]}`);
    }
    assert(a.some((v, i) => v !== different[i]), "different seed produced the same heightfield");
    const h1 = heightHash();
    const h2 = heightHash();
    assert(h1 === h2, "heightHash not stable");
    assert(isReady(), "terrain not ready");
    return `same-seed grid ${a.length} cells identical, different seed differs, hash ${h1}`;
  });

  function tAsync(id, label, fn) {
    return fn().then(
      (detail) => results.push({ id, label, pass: true, detail: detail ?? "ok" }),
      (e) => results.push({ id, label, pass: false, detail: String(e && e.message ? e.message : e) })
    );
  }

  // ---- sky sanity (extra, not in the numbered list) -----------------------
  t("sky", "procedural sky and environment fallback", () => {
    if (g.sky.hdrSupported) {
      assert(g.sky.envTexture, "HDR environment texture missing");
      return "HDR PMREM ok";
    }
    assert(!g.sky.envTexture, "unsupported HDR environment was not disabled");
    return "visible sky + direct-light fallback (no float framebuffer)";
  });

  const pass = results.every((r) => r.pass);
  return { build: g.BUILD, tier: g.tier, pass, results };
}

function findChunkGeo(g, key) {
  return g.chunks.getGeometry ? g.chunks.getGeometry(key) : null;
}
