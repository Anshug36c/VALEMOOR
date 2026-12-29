# CONTRACTS — module interfaces

Read this before writing any file; update it after changing one. Signatures are
authoritative — callers may depend on them without reading the implementation.

Flags (URL query): `?q=low|mid|high` temporary legacy tier override; `?q=auto` temporarily forces the automatic recommendation. With no valid `q`, the saved graphics preference is used (default Automatic). · `?cam=free|drive`
camera mode (`drive`|`free`; legacy `cinematic` = `drive`) · `?stats=1` HUD ·
`?auto=0` disables attract autopilot · `?audio=0` mutes engine audio ·
`?traffic=0` no traffic · `?touch=1|0` force touch controls on/off ·
`?hero=0`, `?asphalt=0`, `?foliage=0`, `?horizon=0` disable the respective optional assets/background ·
`?roadclearance=0` disables visual road clearance and fine-ground contact · `?roadcontact=0` disables all bank/fine contact ·
`?groundcontact=0` disables only the fine-ground driver blend ·
`?fx=N` temporary graphics bitmask (0–4095); an absent/invalid mask uses the current preset, except legacy `q=low|mid|high` defaults to 4095. Applying menu settings removes `q`/`fx` and retains other parameters. Bits: 1 bloom, 2 composer, 4 wet road, 8 grade, 16 surface maps/asphalt and leaf images/displaced procedural rocks/POM/paint flakes/photoscan, 32 GTAO, 64 road/lake/car reflections, 128 foliage transmission, 256 flow particles/volume smoke, 512 shadowed volume/sun shafts/heat haze, 1024 camera and object motion blur, 2048 cascaded PCSS. Bloom, grade, AO, shafts and motion imply the composer.

## src/core/loop.js
```js
createLoop({ fixedStep, update, render, onError }) → {
  start(), stop(), running: boolean, updateHz: number
}
```
`update(dt)` runs at fixedStep; `render(alpha)` gets interpolation alpha ∈ [0,1).
Any throw in update/render stops the loop and calls `onError(err)`.

## src/core/input.js
```js
createInput({ canvas, onAction }) → {
  actions: { throttle, brake, steer, handbrake, nitro,
             camera, reset, pause },   // numbers 0..1 / -1..1, booleans
  look: { dx, dy, dragging, active },
  update(),                            // gamepad poll + combine (once per fixed step)
  consumeLook() → { dx, dy },          // drains pointer/touch drag delta
  setVirtual(name, down),              // touch hold buttons: throttle|brake|steerLeft|steerRight|handbrake|nitro
  tap(name),                           // edge action forwarded to onAction
  simulate(code, down),                // selftest hook — emits real handlers
  dispose()
}
```
Sources (keyboard, gamepad, touch) are kept apart and combined on every change:
pedals take the max, steering is a clamped sum. A touch button never cancels a
held key. `onAction(name, isDown)` fires on press **and** release for edge
actions (camera, reset, pause, hud, map, headlights): handlers must act only when `isDown`.
Keys other than Escape are not intercepted when an input, select, textarea, button or editable element has focus. (Before M5 the camera key toggled twice per press and H never fired.)

## src/core/diag.js
```js
createDiag({ renderer, scene, tier, build }) → {
  frame(ms), reportError(err), set(key, value), errors: string[],
  snapshot() → report           // same object window.__diag() returns
}
window.__diag() → { build, tier, fps, frameMs:{p50,p95,max}, drawCalls,
  triangles, geometries, materials, textures, programs, heapMB,
  chunks:{loaded,generated,queue}, vehicles, player:{x,y,z,kmh,gear},
  seed, flags, errors }
```

## src/core/camera.js
```js
createCameraRig({ camera, startMode, sampleTerrain? }) → {   // camera: THREE.PerspectiveCamera
  camState: { mode: "drive"|"free", pos, look, orbitYaw, orbitPitch,
              yaw, pitch, dist, speed, kmh, freeVel },
  update(dt, look, actions, car),  // car = physics car (drive mode); free-fly otherwise
  toggleMode() → mode,             // persists localStorage["valemoor.cam"] when available
  reSnap(),                        // next drive frame snaps instead of springing
  setAspect(aspect)                // refit projection on resize/rotation
}
```
Drive mode: spring-follow behind the car (7.2 m + speed term), look target ahead of the car, FOV 58→70 with speed. The desired and final spring position are clamped above both analytic height and the optional resident-mesh callback. Nine terrain samples between camera and car can add a bounded upward sightline correction; it is rate-limited except when snapping. The hard ground clamp can still move abruptly. Missing, non-finite or throwing callbacks fall back to analytic terrain; neither clearance nor visibility is guaranteed for unloaded terrain, props or between samples. Free mode uses the same ground clamp. `startMode:"cinematic"` (legacy) maps to `"drive"`.

## src/vehicle/fleet.js
```js
FLEET: Profile[12]        // 3 super · 3 gt · 2 muscle · 4 utility
getProfile(id) → Profile  // unknown id → DEFAULT_CAR
DEFAULT_CAR               // "kestrel" (spawn car)
Profile = { id, name, cls, silhouette, len, wid, hgt, clearance, color, wing,
  mass, wheelbase, track, wheelRadius, power, vmax, brakeMax, mu, cornering, cylinders }
```
One table feeds both body lofting and physics. `vmax` here is the *target*
top speed (m/s); the physics derate ceiling is `vmax × 1.22`. `cornering` is
the per-axle stiffness (N/rad) after the ×4.5 scale applied in `fleet.js`.

## src/vehicle/physics.js
```js
SUBSTEP_HZ = 240
createCar(profile, x, z, heading) → Car
resetCar(car, x, z, heading)
stepCar(car, input, dt)     // ≤16 substeps of 1/240 s; zero allocations
alignCar(car, heightFn)     // body pose plus four bounded wheel-suspension IK offsets
input = { throttle 0..1, brake 0..1, steer -1..1, handbrake, nitro }  // booleans/numbers
Car: x, y, z, heading θ, pitch, roll, vLong, vLat, yawRate, speed, kmh,
     gear 1..6, rpm 800..11000, steerAngle, wheelSpin, slip 0..1,
     wheelOffsets: Float32Array(4)  // visual vertical joints, [-0.32, 0.40] m
```
Frame: forward = (cos θ, sin θ) on XZ; body right = (−sin θ, cos θ);
ω > 0 turns right. Bicycle model, linear tyres clamped to μ·Fz, weight transfer,
aero + rolling drag, steering authority ∝ 1/(1+0.01·v²).

## src/vehicle/body.js
```js
buildBodyGeometry(profile, lod)     // lod 0|1|2 → BufferGeometry, groups [paint, glass]
buildWheelGeometry(radius, lod)     // { tire, rim }
buildCar(profile, { paintEffects=true }?) → { group, lod: THREE.LOD (3 levels), wheels: Group[4], wheelMeshes, materials }
syncCarMesh(car, assembly)          // transform, wheel spin/steer and suspension offsets
```
Mesh convention: local +Z = forward, local +X = car's LEFT. Tri caps per procedural LOD:
12k / 4k / 1.2k (node-tested for all 12 cars).

## src/vehicle/hero.js and headlights.js
```js
HERO_VEHICLES                  // eight fleet-ID → local GLB/rig mappings
loadHeroVisual(profile, { paintEffects?, tier?, signal? }) → Promise<assembly|null>
createHeroAssembly(root, profile, spec, { paintEffects?, tier? }) → assembly
createHeadlights({ enabled=false }) → { group, spots, attach(assembly, profile),
  enabled, setEnabled(value), toggle(), dispose() }
```
A hero assembly supplies `group`, wheel/rotor/caliper pivots, material references, `syncParts` and idempotent `dispose`. Loading fetches the selected self-contained GLB only, supports abort, and cleans resources from a stale parse. The two spotlights are unshadowed and owned independently so the same on/off state follows a garage swap. Source credits and adaptations are recorded under `assets/vehicles/` and `CREDITS.html`.

## src/vehicle/attract.js
```js
buildRacingLine(centreline, { halfWidth=4.2, margin=1.6, iterations=140 }?) → { x, z, offsets, limit }
createAttract(centreline: Vector3[]) → {
  line, compute(car) → { throttle, brake, steer, handbrake, nitro, lost },
  noteInput(hasInput, dt) → idleSeconds, idle,
  poseAt(i?) → { x, z, h }          // nearest racing-line pose (respawn target)
}
```
The deterministic relaxed line stays within the road corridor; it is a geometric heuristic, not a globally optimal or traffic-aware racer. Pure pursuit follows the direction of travel with a braking-distance speed profile (A_BRAKE 6 m/s², lateral 6 m/s², cap 22 m/s ≈ 80 km/h). `lost` when > 15 m off the line; main respawns on the line.

## src/audio/engine.js
```js
rpmToFreq(rpm, cylinders) → Hz    // (rpm/60)·cylinders/2 (EV: 2 synthetic)
harmonics() → [[mult, gain]…]
engineVoiceTargets(profile, rpm, throttle, speed, out?) → targets  // optional reused output
ENGINE_VOICES                       // ID-specific synthesis tuning
createEngineAudio({ enabled }) → { start() (needs gesture), setEnabled(on),
  update(rpm, throttle, speed, slip, profile), dispose(), running }
```
All procedural: detuned oscillators + lowpass, speed-dependent EV tones and filtered noise for skid/wind. The legacy numeric cylinder argument remains accepted by `engineVoiceTargets`.

## src/core/selftest-vehicle.js
```js
vehicleChecks(game) → [{id,label,pass,detail}]   // t7, t10–t15
```

## src/core/economy.js
```js
createEconomy({ storage?, key? }) → {       // storage defaults to localStorage
  credits, stats:{km,bumps,nearMisses,driftSec,bestKmh}, selected, earnPerMetre,
  owns(id), adjust(amount) → credits,      // charge floors at 0
  addDistance(metres),                     // 1 cr per 20 m of human driving
  event(kind, value?) → credits,           // "nearMiss" +15 · "drift" +1/s · "bump" −20 · "speed"
  buy(profile) → {ok, reason},             // reason: "owned" | "need N cr" | "bought"
  select(id) → {ok, reason},               // reason: "locked" | "selected"
  save(force?) → boolean,                  // writes only when dirty
  reset(), snapshot()
}
sanitize(raw) → save        // coerces any JSON; never throws
priceOf(profile) → cr       // by class: super 2500 · gt 1200 · muscle 900 · truck/van 700 · suv 800
```
Save key `valemoor.save`, version 1. Unknown ids and bad numbers are dropped.

## src/game/driver.js
```js
createDriver({ scene, roads, heightAt, economy, autoOn?, profileId?, paintEffects?, visualTier?, onAssembly?, loadVisual? }) → {
  car, profile, assembly, spawn:{x,z,h}, attract,
  visualStatus: 'procedural'|'loading'|'ready'|'fallback', visualReady: Promise,
  autopilot: boolean,                 // true while the autopilot is driving
  autopilotEnabled: boolean,          // user toggle
  setAutopilot(on), setProfile(id) → profile,   // garage swap: keeps place, zero speed
  placeAt(x, z, h?), reset(onReset),
  step(dt, actions, human, camMode) → drive    // physics + mesh + economy tally
}
```
Owns the player car. A procedural assembly is installed first; `loadVisual(profile, {paintEffects, tier, signal})` may replace it asynchronously. Generation tokens and aborts prevent stale installs. The previous assembly is removed and disposed; `onAssembly(assembly, profile)` registers new shadows, reflections and headlights.

## src/vehicle/traffic.js
```js
LANE_OFFSET = 2.1                       // m from centreline (road half-width 4.2)
buildLanes(centreline, heightAt?) → [lane0, lane1] // x/y/z/heading/pitch/roll arrays
createTraffic({ scene, centreline, count, seed, start, heightAt? }) → {
  cars[], count, wheelMeshes[],
  update(dt, playerCar, humanDriving) → { bumps, nearMisses },
  stats() → { count, finite, minGap },  dispose()
}
```
Kinematic cars on two lanes with car-following (slows within 25 m of a leader). Lane positions are fractionally interpolated, with approximate road bank/grade and a single instanced rolling-wheel batch; body and wheel materials use vertex colours. A bump shoves the player (`vLat ±2.5`, `vLong ×0.85`); near-misses count only when `humanDriving`. Cars farther than 450 m recycle to a free slot in an annulus ≥220 m from the player. Count zero skips lane construction.

## src/game/events.js
```js
reportTraffic(result, humanDriving, economy, hud)   // bumps → penalty + toast, near-misses → reward + toast
TOAST = { bump, nearMiss }
```

## src/game/sound.js
```js
createSound({ enabled }) → { engine, on, set(v), setPaused(p) }
```
Engine sound is muted while the menu is open and starts on the first gesture.

## src/ui/hud.js
```js
createHud(doc?) → { el, update({kmh,gear,reverse,rpm,mode,credits}), toast(text, kind), setVisible(on) }
fmtKmh(v), fmtGear(g, reverse), fmtCredits(n), rpmFrac(rpm)     // pure, node-tested
```
Bottom-right panel (`#drive-hud`) and top-centre toasts (max 4, 2.2 s each).
DOM is written only when a value changes.

## src/ui/menu.js
```js
createMenu({ doc?, economy, driver, options, graphics? }) → {
  el, isOpen, open(), close(), toggle(), escape(),   // escape(): submenu → main, else toggle
}
// options() → { camMode, autopilot, headlights, audio, onCamera(), onAutopilot(), onHeadlights(), onAudio() }
// graphics → { initial, recommended, effective(), onApply(selection) → false|other }
createGraphicsPanel({ doc, initial, recommended, effective?, onApply }) → {
  el, show(), hide(), apply(), selection
}
```
Pause menu: Resume · Garage · Graphics · camera · autopilot · headlights · engine sound. The simulation is paused while open. The graphics panel validates each draft, shows a storage error if `onApply` returns false and keeps the current session open. Main's successful handler saves and reloads.

## src/ui/touch.js
```js
touchWanted(search, coarse) → boolean   // ?touch=1 on, ?touch=0 off, else coarse pointer
createTouch({ doc?, input, search? }) → { el, setVisible(on), visible }
```
Hold buttons: ◀ ▶ BRAKE GAS HAND NITRO. Tap buttons: CAM MENU.

## src/world/roadmesh.js
```js
addRoadMeshes(scene, roads, { wet=false, maps=null }) → { road, roadMaterial }
// seven layers; wet = darker, glossier carriageway (roughness 0.38); optional generated maps
```

## src/core/selftest-m5.js
```js
m5Checks(game) → [{id,label,pass,detail}]     // t16 traffic, t17 economy, t18 menu, t19 touch channel, t20 garage swap
```

## src/core/selftest.js
(Vehicle checks are delegated to `selftest-vehicle.js`.)
```js
runSelfTests(game) → Promise<{ build, tier, pass, results:[{id,label,pass,detail}] }>
```
`game` is `window.__game`. No PENDING entries remain (M4 closed t7).

## src/render/settings.js and renderer.js
```js
GRAPHICS_KEY = "valemoor.graphics.v1"
GRAPHICS_FIELDS, GRAPHICS_PRESETS, PRESET_LABELS
recommendPreset(capabilities?) → "performance"|"balanced"|"high"
inspectCapabilities(gl, win?, nav?) → { software, mobile, cores, memory, nativePixels, maxTextureSize, recommended }
resolvePreference(raw, recommended?) → { mode, values }
loadPreference(storage, recommended), savePreference(storage, selection, recommended) → preference | boolean
legacyPreference(tier), tierFor(values), effectsFor(values), textureAnisotropy(quality, supported)
aaSamples(value), viewSettings(value), sanitizeValues(values, fallback?)
detectTier(override?) → "low"|"mid"|"high"   // explicit tier or conservative recommendation
safePixelRatio(width, height, nativeDpr, scale, maxSize?) → number
createRenderer(canvas, tier, { softShadows=false, renderScale=null, antialias=null }?) → { renderer, size:{w,h,dpr}, resize() }
```
The eight fields are resolution, textures, shadows, reflections, antiAliasing, vegetation, viewDistance and postProcessing. Named presets ignore stored value overrides; Custom validates every field; Auto re-resolves for current capabilities. The recommendation is a heuristic, not a benchmark. Main-buffer sizing caps area at four million pixels, ratio at 2.5 and edge at the device limit. `renderScale=null` keeps legacy tier DPR caps. The renderer uses raw BasicShadowMap for PCSS when requested; otherwise hardware PCF.

## src/render/sky.js
```js
createSky(renderer, scene, { tier='high' }?) → {
  update(dt=0),                    // advances cloud time; bakes env only when dirty
  follow(cameraPosition),          // keeps dome and ray origin on the viewing camera
  setSun(elevationRad, azimuthRad),
  sunDir: Vector3, sunColor: Color, sunIntensity: number, uniforms, dome,
  cloudMode: 'volume'|'layer'|'plain', cloudSteps: number,
  hdrSupported: boolean, envTexture: Texture|null, dispose()
}
```
The visible dome combines analytic Rayleigh/Mie scattering with a raymarched 3-D cloud slab (4/6/9 steps for low/mid/high). The raw HDR environment bake uses a cheaper 2-D cloud approximation and is not continuously rebaked as clouds move. Without float targets, `envTexture` is null. Failed shaders fall back from volume → layer → plain sky. Default sun: el 0.24 rad, az 3.7 rad.

## src/render/post.js
```js
// fx.js exports FX, ALL_FX=4095, NEEDS_COMPOSER, explicitFx(search), parseFx(search).
// post.js re-exports FX, ALL_FX, NEEDS_COMPOSER and parseFx.
createPost({ renderer, scene, camera, tier, bits, sunDir, sunColor, shadows?, requestedSamples?, postQuality?, getMoving?, getCar? }) → Promise<{
  render(beforeRender?), resize(),
  info: { hdr, samples, bloom, grade, ao, gtao, volumetric, shadowedVolume, motion, objectMotion, heatHaze },
  grade, bloom, screen, objectMotion, dispose()
}>
```
Loads postprocessing addons after the first frame. Float targets fall back to 8-bit; requested MSAA is clamped to device support. Integer drawing-buffer dimensions are shared by the composer, beauty depth, screen and velocity targets. The screen pass shares beauty depth for GTAO, shadowed volumetric integration, shafts, localized heat haze and camera motion; a separate velocity/depth pass supplies rigid-object motion. `shadows.lights` provides raw or hardware-comparison depth maps and world-to-shadow matrices. `getMoving()` supplies the player assembly and traffic roots; `getCar()` supplies the heat source and speed. Parked velocity rendering is skipped, with history invalidated and resized motion samplers detached until rendered. Teleports invalidate history. Motion does not track vertex deformation and uses front-sided opaque proxies.

## src/render/shadows.js
```js
createShadows(sunLight, sunDir, tier, { soft=false, mapSizeOverride=null }?) → {
  mode: 'single', filter: 'pcf', cascades: 1, lights, follow(target), update(), register(), attach(), dispose(), extent, mapSize
}
createCascadedShadows({ scene, camera, sunLight, sunDir, tier, soft, CSM, mapSizeOverride? }) → {
  mode: 'csm', filter: 'pcss'|'renderer-default', cascades, mapSize, csm, lights, attach(material), register(root), resize(), follow(), update(), dispose()
}
```
High/Ultra shadow settings use the vendored three.js r188 CSM addon: three practical frustum splits on high, two on mid/low diagnostics, faded transitions and texel-snapped light transforms. `attach` composes prior `onBeforeCompile` and cache-key hooks; register every new lit material, including garage swaps and loaded assets. `update` must follow the main camera and projection change before rendering. With `soft=true`, raw depth is used by an 8-tap blocker search and a 12-tap variable-radius PCF filter; the filter is injected per material rather than changing the global shadow chunk. The fallback in the game is a single player-following hardware-PCF shadow.

## src/render graphics enhancements
```js
buildNoiseField(size=256, seed=1) → Float32Array
createSurfaceMaps({ size=256, seed=1, anisotropy=1, kind='terrain' }) → { color, normal, roughness, height, dispose() }
applyParallax(material, heightMap, { scale=0.035 }?) → uniforms|null
applyCarFlake(material, strength=0.65) → uniforms
createGraphics({ renderer, scene, camera, tier, bits, seed, assetRoad?, textureQuality?, reflectionQuality? }) → {
  terrainMaps, asphaltMaps, asphaltScan, splatMaps, particles, smoke, carReflection, reflection, lakeReflection, anisotropy, textureTier,
  attachRoad(road, { sampleHeight? }?), attachWater(water), attachVehicle(assembly), update(dt,car), renderReflection(car), dispose()
}
REFLECTION_QUALITY                 // per-preset bounded capture options, probe size and still interval
createPlanarCapture({ renderer, scene, camera, receiver, tier, scale=1, physicalPixels?, maxSize?, samples? }) → { target, matrix, reflectedCamera, render(point, planeNormal?), resize(), captures, dispose() }
createRoadReflection({ renderer, scene, camera, road, tier, captureOptions?, sampleHeight?, stillInterval? }) → { render(car), resize(), target, uniforms, captures, dispose() }
createLakeReflection({ renderer, scene, camera, water, tier, captureOptions? }) → { render(), resize(), target, uniforms, captures, dispose() }|null
createCarReflection({ renderer, scene, tier, sizeOverride? }) → { target, attach(assembly), render(car,now?), requestCapture(), cycles, face, dispose() }
createFlowMap({ size=64, seed=1 }) → DataTexture
sampleFlowMap(map, u, v, out?) → { x, z }
createParticles({ scene, tier, seed }) → { points, update(dt,car), resize(height,dpr), capacity, active, flow:{map,strength,clock}, dispose() }
createSmoke({ scene, tier, seed }) → { mesh, material, capacity, update(dt,car), active, dispose() }
createObjectMotion({ renderer, camera, getMoving }) → { target, material, render(), finish(), resize(width,height,dpr), invalidate(), renders, meshCount, hasHistory, dispose() }
tuneVehicleTextures(group, anisotropy)     // skips env and nearest-filter palette textures
addFoliageScattering(material, sunDirection, strength?) → uniforms
createSplatMaps({ size=128, seed=1, anisotropy=1 }) → { grass, soil, rock, snow, dispose() }
applySplatMapping(material, maps) → uniforms
createWind({ strength=0.38, direction=[0.86,0.51] }?) → { uniforms, attach(material), update(dt) }
createWater({ scene, renderer, lakes, sky }) → { meshes, lakes, mode, uniforms, update(dt,cameraPosition), dispose() }
createScreenController({ ShaderPass, camera, sunDir, sunColor, bits, shadows?, tier?, shadowCompare? }) → {
  pass, prepare(car?), finish(), resize(width,height,dpr), setObjectMotion(motion), bindObjectMotion(motion)
}
screenCompiles(gl, { volume=false, shadowCompare=false }?) → boolean
injectPcss(fragmentShader) → patchedShader
```
Surface maps use `CanvasTexture` when a 2-D canvas is available, otherwise `DataTexture`. Generated rock vertices and their shadow depth use the height map; POM changes asphalt UV shading only. Fractal leaf cards use a generated or image-based alpha mask shared with shadow depth. `sampleFlowMap` bilinearly reads the encoded periodic RG field on the CPU for particle advection. The lake uses a visibility-gated, reduced-resolution planar capture; the cube probe captures one face/frame. GTAO integrates screen-space horizons over three slices; volume lighting ray-marches world-space density and samples one to three shadow maps. These and the smoke, transmission, reflections and motion have the limitations in UNVERIFIED.md. Splat, wind, reflection and PCSS hooks compose with CSM.

## src/render/asphalt-scan.js and src/world/leaf-atlas.js
```js
createScannedAsphalt({ material, tier?, anisotropy?, wet?, loader? }) → {
  ready: Promise<'ready'|'fallback'|'disposed'>, urls, status, error, dispose()
}
createLeafAtlas({ material, shadowMaterial, anisotropy?, loader? }) → {
  ready: Promise<'ready'|'fallback'|'disposed'>, url, status, error, dispose()
}
```
Both retain generated maps until every required local image has loaded, restore owned material slots on disposal and ignore/release late loads. Asphalt uses three 1K or 2K images; height/roughness share red/green channels. The same leaf atlas is used for the canopy and its masked shadow.

## src/world/photoscans.js
```js
createPhotoscans({ scene, roads, tier='high', shadows, seed=1 }) → {
  ready: Promise<'ready'|'fallback'|'disposed'>, meshes, status, dispose()
}
```
Loads a local, self-contained CC0 glTF asynchronously; instances two optimized boulder meshes near the route, registers lit materials with CSM, and retains procedural rocks on failure. Asset source, capture evidence, adaptation and license are in `assets/photoscans/README.md`.

## src/world/terrain.js
```js
WORLD_SIZE = 6000                    // XZ ∈ [-3000, 3000]
initTerrain(seed)                    // replaces the heightfield and clears road/lake fields
buildHeightfield(seed) → Float32Array(COARSE²)   // uses explicit seed; deterministic
perlin2(x, z, seed=1) → number       // gradient Perlin with quintic fade
vnoise(x, z, seed) → number          // value noise retained for masks
heightAt(x, z) → number              // terrain + road blend + carved lake bed
baseHeight(x, z) → number            // pre-road/pre-lake (for spline elevation)
normalAt(x, z, out?) → Vector3
colorAt(h, ny, x, z, out) → Color
splatWeights(h, ny, x, z, out?) → Float32Array(4)  // grass, soil, rock, snow; sums to 1
roadInfluenceAt(x, z) → 0..1
setRoadField({ res, cell, inf, hgt, nearest? })
setWaterBodies(lakes), getWaterBodies(), isWaterAt(x, z, padding=0)
lakeShape(angle, phase=0), lakeRadial(lake, x, z, padding=0)
heightHash() → string; getTerrainSeed(); isReady()
```

## src/world/lakes.js
```js
chooseLakes(roads, seed=1, sampleHeight=baseHeight) → Lake[]
configureLakes(roads, seed=1) → Lake[]    // also calls setWaterBodies
// Lake = { x, z, rx, rz, phase, y, depth, roadDistance }
```
A deterministic site is chosen near but clear of the loop and spur. The terrain module carves its bed; no water physics is applied.

## src/world/chunks.js
```js
CHUNK = 200; LOD_SEGMENTS = [40, 20, 10]; SKIRT_DEPTH = 16
createChunks({ scene, material, tier, seed, initialX=0, initialZ=0, roads=null }) → {
  update(x, z, budgetMs, velocity?) → stats,  // soft budget, velocity {x,z} biases order
  stats() → { loaded, generated, queue, evicted, lodRebuilt, centerX, centerZ },
  keys() → string[], count(), getGeometry(key) → BufferGeometry|null,
  fineHeightAt(x,z), residentHeightAt(x,z), roadClearance, boundaryHeight(x,z,segments), boundaryLevels(cx,cz),
  getLevel(key) → number|null, totalGenerated(), forceCenter(), dispose()
}
```
Desired levels by distance: <260 m seg40 · <540 m seg20 · else seg10. Road clearance may refine a chunk further. Radius: high 4 · mid/low 3. Cell keys are world-space `floor(x/CHUNK)` and are bounded to the 6 km world. `fineHeightAt` reconstructs the guarded seg40 surface independent of residency and returns NaN outside the world or after disposal; it can differ from displayed mixed LODs. `residentHeightAt` interpolates the actual loaded LOD's top triangles and returns NaN for missing/out-of-world cells or after disposal; it is not a raycast against skirts, roads or props. `boundaryHeight` expects a grid vertex. UVs are world-aligned; vertices carry four splat weights; skirts conceal different-LOD gaps. Main streams around the car in drive mode and the camera in free mode. `budgetMs` cannot interrupt a single synchronous build.

## src/world/road-clearance.js, road-contact.js and horizon.js
```js
createRoadClearance({ roads, height, chunkSize, segments, fineLowerLimit }) → {
  stats, lowering(x,z,segments), level(cx,cz,desired), affects(cx,cz,segments), dispose()
}
createRoadContact({ roads, height, ground=null }) → {
  heightAt(x,z), driveHeightAt(x,z), offsetAt(x,z), stats, disposed, dispose()
}
buildHorizonGeometry({ roads?, lakes?, height?, color?, normal?, splat?, edgeHeight?, edgeLevels? }) → BufferGeometry
createHorizon({ scene, chunks, terrainMaterial, splatMaps?, roads, lakes? }) → { mesh, mask, uniforms, sync(), dispose() }
```
Clearance clips road, kerb and shoulder triangles against terrain-grid triangles and lowers grid vertices; `lowering` rounds to the nearest grid vertex and is not an arbitrary-point height query. Construction throws on invalid inputs or an excessive fine correction, allowing the caller to retain uncorrected terrain. Contact adds a smoothly weighted, bounded bank offset to `height`; `driveHeightAt` blends toward optional fine terrain outside the road and falls back on missing/non-finite ground or disposal. Horizon geometry is visual only, uses a per-chunk mask to avoid drawing over resident terrain, and fails closed if its safety envelope cannot be met. Skirts/mixed LOD and junction ambiguity remain limitations.

## src/world/roads.js
```js
buildRoads(seed) → {
  geometries: [road, edgeL, edgeR, dash, kerbR, kerbL, shoulder],
  length: number, curve: CatmullRomCurve3, centreline: Vector3[], spurLine: Vector3[],
  sampleLoop(t), sampleSpur(t) → { position, tangent, curvature, bank }
}
```
Side effect: builds the terrain road field, including indexed nearest-road height blending. Samplers interpolate elevated, banked frames; the loop wraps, the spur clamps. Marking strips follow their own banked ribbon; overlapping ribbons can still occlude paint. Curvature-derived banking is continuous at the loop seam and the spur's elevation is blended to its loop junction.

## src/world/poisson.js and props.js
```js
createPoissonGrid(minDistance) → { minDistance, size, tryAdd(x,z) → boolean }
buildFractalTree({ depth=3, seed=1, cardsPerTip=3 }) → { wood, foliage, depth, segments, tips }
createLeafTexture({ size=128, seed=1 }) → DataTexture
createProps({ scene, tier, roads=null, scattering=false, sunDir=null, displacementMap=null,
  imageLeaves=false, anisotropy=1, alphaToCoverage=false, seed=0xa11ce }) → {
  counts:{trees,rocks,roadside,roadsideShrubs,broad,conifer,shrub,rock}, meshes:[],
  spacing:{trees,shrubs,rocks}, wind, leafTexture, leafAtlas, fractal:{depth,segments,tips}, update(dt), dispose()
}
```
Random dart candidates follow altitude, slope and forest/roadside masks; a spatial hash rejects points closer than each group's Poisson radius. Broadleaf and conifers share one tree grid; shrubs and rocks have separate grids. Road verges and lakes remain clear. Broadleaf wood recursively branches; crossed canopy and shrub cards use a generated fallback or optional image atlas. Canopy wind/alpha also reaches its shadow. High/Ultra image foliage uses depth 4; Ultra uses four cards per tip. Generated rocks accept an optional vertex-displacement map. Caps low/mid/high/ultra: broad 300/450/600/750, conifer 250/380/520/650, shrub 500/800/1100/1400, rock 140/260/260/320.

## src/main.js (entry)
Boots the scene, exposes `window.__game`:
```js
{ BUILD, tier, scene, camera, renderer, loop, chunks, horizon, roads, roadContact, roadContactStatus,
  props, lakes, water, terrainMat, shadows, photoscans, sky, input, headlights,
  diag, camState, sound, economy, traffic, hud, menu, touch,
  driver, car, assembly, profile, attract, spawn,      // getters follow the live driver
  fxBits, graphics, graphicsSettings, post,            // post = composer or null until attached
  step(n), tick(n), teleport(x, z) }
```
Fixed step 1/60 s; the car integrates at 240 Hz inside each step. The attract
autopilot drives until the first human input and resumes after 4 s idle. While
the menu is open the simulation, traffic and engine sound are paused.
Persists camera mode at `localStorage["valemoor.cam"]`, headlight state at `valemoor.lights` and graphics at `valemoor.graphics.v1`; the version-1 economy save remains `valemoor.save`. Unavailable storage does not prevent boot or camera switching. If `window.__SELFTEST__` is set (selftest.html), runs the suite and writes JSON into `#out`.

## M7 — rotation, portrait/landscape, colour grade

### src/core/screen.js (pure)
```js
orientationOf(w, h) → "portrait" | "landscape"            // square = landscape
fitVfov(vfovDeg, aspect, { minHfovDeg=65, maxVfovDeg=110 }) → deg
  // landscape (aspect ≥ 1): unchanged. Portrait: widens vertical FOV so the
  // horizontal view is ≥ 65°, capped at 110° vertically.
shouldShowRotate({ portrait, coarse, dismissed }) → boolean
```

### src/ui/orient.js
```js
createOrient({ doc?, win?, onChange(w, h) }) → { sync(), dismiss() }
```
Listens to `resize`, `orientationchange` (re-syncs 150 ms later for iOS) and
`screen.orientation`. Sets `<html data-orient="portrait|landscape">`, shows `#rotate`
on touch devices held upright, and calls `onChange` on every change. `main.js` wires
`onChange` to `rig.setAspect(w / h)`.

### src/core/camera.js (changed)
- `setAspect(a)`: sets `camera.aspect`, re-fits FOV on the next frame. Before M7
  the aspect was never updated after boot, so rotating stretched the image.
- Every FOV write goes through `applyFov(base)` → `fitVfov(base, aspect)`.
- Speed FOV (58→70) and free-fly FOV (62) are unchanged in landscape.

### src/render/fx.js (pure)
`FX` defines the 12 bit flags listed at the top of this file; `ALL_FX=4095`, `NEEDS_COMPOSER`, and `parseFx(search)` are re-exported by `post.js`. `explicitFx(search)` returns null for absent/invalid input and preserves an explicit zero; `parseFx` falls back to 4095.

### src/render/grade.js
- `GRADE_SHADER`: display-space ShaderPass. Defaults: `uWarm 0.14`, `uCool 0.08`, `uContrast 0.13`, `uVignette 0.2`, `uSaturation 0.08`, `uGrain 0.002`, `uSharpness 0.12`; `uTexel` follows the drawing buffer.
- `gradeCompiles(gl)`: compiles both stages on the live context. On failure the grade is skipped and `shader disabled:` is logged.

### post.js (changed)
`createPost` returns `grade` (the ShaderPass, for runtime tuning) and
`info.grade`. Tune with `__game.post.grade.uniforms.uWarm.value = 0.2`.

### Test hooks
`window.__game.fxBits`, `window.__game.post`, `document.documentElement.dataset.orient`.

