// Self-verification (P.9): assertions the builder can run without eyes.
// Every test is deterministic; anything not yet implemented reports PENDING
// rather than silently passing. Output: JSON verdict for selftest.html.
import { buildHeightfield, heightHash, isReady } from "../world/terrain.js";
import { vehicleChecks } from "./selftest-vehicle.js";
import { m5Checks } from "./selftest-m5.js";
import { FX, NEEDS_COMPOSER } from "../render/fx.js";
import { BasicShadowMap, PCFShadowMap } from "three";

// Quality-first budgets count the reflection, shadow and post passes too.
// They supersede the original single-pass limits; see README and PROGRESS.
const BUDGET = {
  // M11 adds 2–3 shadow cascades, a time-sliced cube face, photoscan
  // instances, and a moving-object velocity pass. These are new limits,
  // not evidence that the older M10 budgets or any frame-rate target hold.
  high: { draws: 500, tris: 3.2e6 },
  mid: { draws: 350, tris: 1.5e6 },
  low: { draws: 300, tris: 1.1e6 },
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

  // t4 — per-tier render budgets
  t("t4", "draw calls + triangles within tier budget", () => {
    g.step(2); // ensure at least one fresh render populated renderer.info
    const d = window.__diag();
    const b = BUDGET[d.tier];
    assert(b, "unknown tier " + d.tier);
    assert(d.drawCalls <= b.draws, `draws ${d.drawCalls} > ${b.draws}`);
    assert(d.triangles <= b.tris, `tris ${d.triangles} > ${b.tris}`);
    return `draws ${d.drawCalls}/${b.draws}, tris ${Math.round(d.triangles)}/${b.tris}`;
  });

  // t5 — resource counts
  t("t5", "material / texture / program counts", () => {
    const d = window.__diag();
    assert(d.materials <= 48, "materials " + d.materials);
    assert(d.textures <= 56, "textures " + d.textures);
    assert(d.programs <= 56, "programs " + d.programs + " > 56");
    return `mat ${d.materials}/48, tex ${d.textures}/56, progs ${d.programs}/56`;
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
