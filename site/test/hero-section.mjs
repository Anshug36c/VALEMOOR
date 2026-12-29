// M13 player-vehicle ownership, articulation, cancellation and audio tests.
// Runs inside the deterministic Node suite; browser tests exercise real GLBs.
import { readFileSync } from "node:fs";

export async function runHeroSection({ ok, THREE: T, road }) {
  console.log("\n[12] detailed player vehicles (M13)");
  const { HERO_VEHICLES, createHeroAssembly, loadHeroVisual } = await import("../src/vehicle/hero.js");
  const { FLEET, getProfile } = await import("../src/vehicle/fleet.js");
  const { syncCarMesh } = await import("../src/vehicle/body.js");
  const { createCar } = await import("../src/vehicle/physics.js");
  const { createDriver } = await import("../src/game/driver.js");
  const { createHeadlights } = await import("../src/vehicle/headlights.js");
  const { engineVoiceTargets, createEngineAudio } = await import("../src/audio/engine.js");

  // Every asset is self-contained, has its specific articulation nodes and is
  // uniquely assigned. It is not enough for eight IDs to reuse one model.
  let structureOK = true, unique = new Set(), noMarks = true;
  for (const [id, spec] of Object.entries(HERO_VEHICLES)) {
    const bytes = readFileSync(new URL(`../assets/vehicles/${spec.file}`, import.meta.url));
    const json = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
    const names = new Set(json.nodes.map((n) => n.name));
    const wheels = spec.rig === "vinish" ? ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR", "Steering_Wheel",
      "BrakeCaliper_FL", "BrakeCaliper_FR", "BrakeCaliper_RL", "BrakeCaliper_RR"]
      : ["WheelFrontL", "WheelFrontR", "WheelRearL", "WheelRearR", "InteriorSteeringCylinder"];
    structureOK &&= getProfile(id).id === id && wheels.every((name) => names.has(name)) &&
      json.materials.some((m) => m.name === spec.paint) &&
      (json.images || []).every((im) => im.bufferView !== undefined) &&
      (json.buffers || []).every((buffer) => !buffer.uri);
    if (spec.rig === "concept") noMarks &&= !names.has("License Plate") && !names.has("InteriorSteeringEmblem");
    unique.add(spec.file);
  }
  ok(Object.keys(HERO_VEHICLES).length === 8 && unique.size === 8 && structureOK,
    "hero GLBs: eight distinct local files with editable paints and articulated nodes");
  ok(noMarks, "hero GLBs: excluded concept plate and steering emblem nodes absent");
  ok(FLEET.find((p) => p.id === "lumen").cylinders === 0 && FLEET.find((p) => p.id === "nimbus").cylinders === 0,
    "fleet: electric profiles retain zero cylinders");

  function fixture(rig) {
    const root = new T.Group(), paint = new T.MeshPhysicalMaterial({ color: 0xffffff });
    const tail = new T.MeshStandardMaterial({ emissive: 0x220000 });
    paint.name = rig === "concept" ? "Paint 1 Carmine" : "Paint_Maroon";
    tail.name = rig === "concept" ? "Brakelight" : "LED_Red";
    const texture = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    paint.map = texture;
    const bodyGeo = new T.BoxGeometry(2, 1, 4), tyreGeo = new T.BoxGeometry(.2, .6, .6);
    root.add(new T.Mesh(bodyGeo, [paint, tail]));
    const names = rig === "concept" ? ["WheelFrontR", "WheelFrontL", "WheelRearR", "WheelRearL"]
      : ["Wheel_FR", "Wheel_FL", "Wheel_RR", "Wheel_RL"];
    for (let i = 0; i < 4; i++) {
      const wheel = new T.Group(); wheel.name = names[i];
      wheel.position.set(i % 2 ? .8 : -.8, .35, i < 2 ? 1.4 : -1.4);
      if (i % 2 === 0) wheel.rotation.y = Math.PI;
      wheel.add(new T.Mesh(tyreGeo, tail));
      if (rig === "concept") {
        const pad = new T.Mesh(tyreGeo, tail); pad.name = `${names[i]}BrakePad`; wheel.add(pad);
      } else {
        const pad = new T.Mesh(tyreGeo, tail); pad.name = `BrakeCaliper_${names[i].slice(-2)}`; root.add(pad);
      }
      root.add(wheel);
    }
    const steering = new T.Group(); steering.name = rig === "concept" ? "InteriorSteeringCylinder" : "Steering_Wheel";
    root.add(steering);
    return { root, paint, tail, texture, bodyGeo, tyreGeo, steering };
  }

  for (const rig of ["vinish", "concept"]) {
    const f = fixture(rig), id = rig === "concept" ? "miravel" : "kestrel", spec = HERO_VEHICLES[id];
    const events = { body: 0, tyre: 0, paint: 0, texture: 0, shared: 0 };
    f.bodyGeo.addEventListener("dispose", () => events.body++);
    f.tyreGeo.addEventListener("dispose", () => events.tyre++);
    f.paint.addEventListener("dispose", () => events.paint++);
    f.texture.addEventListener("dispose", () => events.texture++);
    const assembly = createHeroAssembly(f.root, getProfile(id), spec);
    const sharedEnvironment = new T.Texture();
    sharedEnvironment.addEventListener("dispose", () => events.shared++);
    f.paint.envMap = sharedEnvironment; // graphics, not this assembly, owns it
    const car = createCar(getProfile(id));
    const before = assembly.steering.quaternion.clone();
    car.steerAngle = 0.25; car.wheelSpin = 1.25; car.lastInput.brake = 1; car.wheelOffsets[0] = .04;
    syncCarMesh(car, assembly);
    ok(assembly.wheels.length === 4 && assembly.wheels[0].rotation.y === -.25 &&
       assembly.wheels[2].rotation.y === 0 && Math.abs(assembly.rotors[0].rotation.x - 1.25 * car.wheelRadius / .35) < 1e-8 &&
       Math.abs(assembly.wheels[0].position.y - .39) < 1e-6 && before.angleTo(assembly.steering.quaternion) > .9 &&
       assembly.materials.tailMat.emissiveIntensity > 6,
      `${rig} rig: steering, rolling, wheel travel, cabin wheel and braking respond`);
    ok(assembly.wheels.every((pivot, i) => {
      const caliper = assembly.calipers[i];
      return caliper && caliper.parent === pivot && !assembly.rotors[i].children.includes(caliper);
    }), `${rig} rig: calipers steer with the hub without spinning with the disc`);
    assembly.dispose(); assembly.dispose();
    ok(events.body === 1 && events.tyre === 1 && events.paint === 1 && events.texture === 1 && events.shared === 0,
      `${rig} rig: owned shared resources dispose once, dynamic environment stays alive`);
    sharedEnvironment.dispose();
  }

  for (const tier of ["low", "mid", "high"]) {
    const f = fixture("concept");
    const glass = new T.MeshPhysicalMaterial({ transmission: 1 }); glass.name = "Glass";
    f.root.add(new T.Mesh(new T.BoxGeometry(1, 1, 1), glass));
    const assembly = createHeroAssembly(f.root, getProfile("miravel"), HERO_VEHICLES.miravel, { tier });
    ok(tier === "high" ? glass.transmission === 1 && !glass.userData.approximateGlass
      : glass.transmission === 0 && glass.transparent && glass.userData.approximateGlass,
      `concept glass: ${tier} tier ${tier === "high" ? "retains physical transmission" : "uses documented alpha fallback"}`);
    assembly.dispose();
  }

  // A reusable pair of unshadowed spotlights follows each replacement vehicle
  // rather than being disposed as part of its predecessor.
  const lamps = createHeadlights();
  const bulbA = new T.MeshStandardMaterial({ emissive: 0xffffff });
  const bulbB = new T.MeshStandardMaterial({ emissive: 0xffffff });
  const a = { group: new T.Group(), materials: { headMat: bulbA } };
  const b = { group: new T.Group(), materials: { lightMat: bulbB } };
  lamps.attach(a, getProfile("kestrel"));
  ok(!lamps.enabled && lamps.spots.every((light) => !light.visible) && bulbA.emissiveIntensity === .05,
    "headlights: start off with no active spotlight shader cost");
  lamps.toggle();
  ok(lamps.enabled && lamps.spots.every((light) => light.visible && light.intensity === 8 && !light.castShadow &&
       light.target.position.z > light.position.z) && bulbA.emissiveIntensity > 4,
    "headlights: front-facing unshadowed beams and emissive bulbs turn on together");
  lamps.attach(b, getProfile("nimbus"));
  ok(lamps.group.parent === b.group && !a.group.children.includes(lamps.group) && lamps.enabled && bulbB.emissiveIntensity > 4,
    "headlights: enabled state and shared beams survive a vehicle replacement");
  lamps.setEnabled(false); lamps.dispose(); lamps.dispose();
  ok(lamps.group.parent === null && lamps.spots.every((light) => !light.visible) && bulbB.emissiveIntensity === .05,
    "headlights: off and dispose remove active beams safely");
  bulbA.dispose(); bulbB.dispose();

  // Force a late result from a deliberately uncooperative loader: generation
  // tokens must still prevent it replacing the newer vehicle after abort.
  const jobs = [], scene = new T.Scene(), attached = [];
  const economy = { stats: { bestKmh: 0 }, event() {}, addDistance() {} };
  const driver = createDriver({ scene, roads: road, heightAt: () => 0, economy, autoOn: false,
    profileId: "kestrel", onAssembly: (a) => attached.push(a),
    loadVisual: (p, options) => new Promise((resolve, reject) => jobs.push({ id: p.id, options, resolve, reject })),
  });
  const initial = driver.visualReady;
  await Promise.resolve();
  const p0 = { x: driver.car.x, z: driver.car.z };
  ok(driver.visualStatus === "loading" && !driver.assembly.kind && jobs.length === 1,
    "driver: playable procedural fallback is present synchronously while detail loads");
  driver.setProfile("miravel"); const second = driver.visualReady;
  await Promise.resolve();
  ok(jobs[0].options.signal.aborted && jobs[1].id === "miravel" && driver.profile.id === "miravel",
    "driver: selecting another car aborts the superseded transfer");
  function fakeHero() {
    return { group: new T.Group(), kind: "hero", materials: {}, syncParts() {}, disposed: 0,
      dispose() { this.disposed++; } };
  }
  const current = fakeHero(), stale = fakeHero();
  jobs[1].resolve(current);
  const secondResult = await second;
  jobs[0].resolve(stale);
  const firstResult = await initial;
  ok(secondResult === "ready" && firstResult === "stale" && driver.assembly === current && stale.disposed === 1 &&
     scene.children.filter((o) => o.isGroup).length === 1 && Math.hypot(driver.car.x - p0.x, driver.car.z - p0.z) < 1e-8,
    "driver: late completion is disposed and cannot replace the selected car");
  driver.setProfile("terra"); const failed = driver.visualReady;
  await Promise.resolve();
  const warn = console.warn; console.warn = () => {};
  jobs[2].reject(new Error("intentional test failure"));
  const failResult = await failed;
  console.warn = warn;
  ok(failResult === "fallback" && driver.visualStatus === "fallback" && !driver.assembly.kind && current.disposed === 1 &&
     scene.children.filter((o) => o.isGroup).length === 1,
    "driver: failed load leaves one working procedural vehicle and releases the old model");
  driver.setProfile("aeris"); const abandoned = driver.visualReady;
  await Promise.resolve();
  driver.setProfile("nimbus"); const procedural = await driver.visualReady;
  jobs[3].resolve(fakeHero());
  ok((await abandoned) === "stale" && procedural === "procedural" && driver.profile.id === "nimbus" && jobs[3].options.signal.aborted,
    "driver: switching to a non-hero profile also cancels an in-flight load");
  ok(attached.length >= 4, "driver: vehicle changes invoke render-registration callback");

  const abort = new AbortController(); abort.abort();
  let abortName = "";
  try { await loadHeroVisual(getProfile("kestrel"), { signal: abort.signal }); } catch (error) { abortName = error.name; }
  ok(abortName === "AbortError", "hero loader: an already-aborted request stops before fetch");

  const v8 = engineVoiceTargets(getProfile("bravado"), 5000, .7, 20);
  const classic = engineVoiceTargets(getProfile("strada"), 5000, .7, 20);
  const electric = engineVoiceTargets(getProfile("lumen"), 5000, .7, 20);
  const fastElectric = engineVoiceTargets(getProfile("lumen"), 5000, .7, 40);
  ok(!v8.electric && !classic.electric && v8.tune !== classic.tune && v8.frequency !== classic.frequency &&
     electric.electric && fastElectric.frequency > electric.frequency,
    "audio: per-car harmonic profiles differ and EV whine follows speed");

  // Minimal WebAudio stand-in verifies that synthesis routing really changes,
  // rather than merely changing metadata or labeling a V8 sound as electric.
  class Param { constructor(value = 0) { this.value = value; } setTargetAtTime(v) { this.value = v; } }
  class Node { connect(to) { this.next = to; return to; } }
  class FakeContext {
    static last = null;
    constructor() { FakeContext.last = this; this.sampleRate = 16; this.currentTime = 0; this.state = "running"; this.destination = new Node(); this.oscillators = []; }
    createGain() { const n = new Node(); n.gain = new Param(); return n; }
    createBiquadFilter() { const n = new Node(); n.frequency = new Param(); n.Q = new Param(); return n; }
    createOscillator() { const n = new Node(); n.frequency = new Param(); n.start = () => {}; n.stop = () => { n.stopped = true; }; this.oscillators.push(n); return n; }
    createBuffer(_channels, length) { return { getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { const n = new Node(); n.start = () => {}; return n; }
    close() { this.closed = true; }
  }
  const previousWindow = globalThis.window;
  globalThis.window = { AudioContext: FakeContext };
  const audio = createEngineAudio(); audio.start();
  const ctx = FakeContext.last;
  audio.update(5000, .7, 20, 0, getProfile("lumen"));
  const electricRoute = ctx.oscillators.slice(0, 4).every((o) => o.next.gain.value === 0) &&
    ctx.oscillators.slice(4).every((o) => o.type === "sine" && o.next.gain.value > 0);
  audio.update(5000, .7, 20, 0, getProfile("bravado"));
  const combustionRoute = ctx.oscillators.slice(0, 4).every((o) => o.next.gain.value > 0) &&
    ctx.oscillators.slice(4).every((o) => o.next.gain.value === 0);
  audio.dispose();
  ok(electricRoute && combustionRoute && ctx.oscillators.every((o) => o.stopped) && ctx.closed,
    "audio graph: EV/combustion voices cross-fade and oscillators stop on disposal");
  if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
}
