# PROGRESS

Current status: 2026-12-28 · build `m14.0` · branch `main`

## M14 — configurable sharpness and conservative defaults

- Added persistent **Automatic, Performance, Balanced, High, Ultra and Custom** graphics settings with eight independently selectable controls. Automatic is a capability-hint heuristic, not a benchmark or runtime adaptive scaler. Main-buffer area/DPR, reflection targets, shadows, anisotropy and MSAA are bounded by configured and device limits. Performance/Balanced request 80%/100% native resolution; High/Ultra request 100%/120%. The menu saves garage/credits before reloading and reports blocked storage without losing the running session. Keyboard arrows/Space now reach focused native menu controls.
- Kept explicit legacy `?q=low|mid|high` and `?fx` diagnostics; `?q=auto` temporarily forces Automatic even if a manual preference was saved. Applying settings removes `q`/`fx` from the URL. Texture options select actual 1K/2K asphalt assets and anisotropic filtering; filtering is also applied to eligible vehicle and foliage textures without changing nearest-filter palette maps.
- Reduced grade grain and added modest contrast-limited sharpening. Heat shimmer is smaller and speed-gated; motion blur is speed-gated, weaker and rejects taps across depth layers. Parked frames skip object-velocity rendering and invalidate its history. A resize bug that could leave the velocity framebuffer incomplete was fixed by matching integer drawing-buffer sizes and detaching its depth sampler until after the target has been rendered again.
- Road reflections use a locally estimated slope/bank, quality-scaled physical-pixel targets and still-frame reuse; one plane remains an approximation on a curved road. A part of the existing shrub instance budget is placed near roads and uses crossed leaf cards; the broader world remains stylized and sparse in places.
- **Verification:** Node **301/301**, DOM, six stub-WebGL variants, Chromium/SwiftShader **43 graphics-quality**, **388 extended effects**, **40 vehicle** checks, asphalt and foliage suites, and three repository-subpath startups passed. The quality suite verifies preset/custom persistence, diagnostic precedence, blocked storage, keyboard controls, simulated phone rotation, the byte-target fallback and a complete fractional-DPR velocity framebuffer with measurable moving pixels. These checks are not physical-device certification.
- **Controlled visual/work samples:** at 480×660 High/SwiftShader, parked motion/heat on versus off and a parked camera-orbit motion toggle both produced mean RGB difference **0/255**; a moving-camera motion toggle at simulated speed 25 m/s produced **0.596/255**. In one eight-frame stationary run, velocity renders were zero; road captures were 3/8 Performance, 4/8 Balanced and High, and 8/8 Ultra. Software timing varied substantially and is not FPS, battery or thermal evidence. The screenshot artifact's universal cause has not been established.
- **Remaining limits:** no physical GPU/phone, sustained FPS, thermal or battery measurement; Automatic can misclassify devices. One-plane reflections, front-sided/opaque proxy motion, stylized conifers, sparse vegetation, repeating ground, terrain/road junction and contact/camera approximations remain. See [UNVERIFIED.md](UNVERIFIED.md).

## M13 — partial reference-inspired vehicle and world upgrade

- Kept the sandbox as actual playable 3D, not a projected reference image. Added eight distinct, credited, locally bundled CC BY 4.0 player models with rolling/steering wheels, fixed calipers and lamps. Models load one at a time, with cancellation and a procedural fallback; four player profiles remain procedural. Existing fleet IDs and the version-1 save format are retained. Added toggleable, unshadowed headlight beams and distinct synthesized combustion/EV voices. [Credits](CREDITS.html) and asset READMEs record sources, modifications, licenses and hashes.
- Added optional CC0 Asphalt 04 colour/normal/roughness/height maps and an ambientCG-derived leaf cutout shared by the visible and wind-shadow materials. Missing assets retain generated fallbacks. The leaf source is labelled an approximation, not a verified scan. No runtime asset service is required.
- Added adaptive distant terrain with a loaded-chunk mask and guarded LOD edge envelope; reduced distant haze when it succeeds. Road-aware correction lowers streamed terrain below sampled road/kerb/shoulder surfaces and refines difficult chunks. Banked road contact improves sampled driver and traffic alignment. The driver also blends toward reconstructed fine-ground triangles off road; `?groundcontact=0` disables that blend alone. Traffic has fractional lane motion, approximate bank/grade, annular respawn and one instanced rolling-wheel batch.
- **Finite geometry audits:** 140,910 actual road samples improved contact p95 error from 0.415 to 0.002 m; 18,960 player-wheel samples improved from 0.334 to 0.014 m. Of 71,768 sampled off-road wheel pivots, p95 fine-mesh error improved 0.240 to 0.106 m, while a sampled maximum remained 2.437 m; a larger audit found a 3.04 m maximum and individual regressions. Across 570,000 paired 0.1 m lateral steps, 626 increased by more than 5 cm versus the prior sampler; none was more than 5 cm farther from the fine-mesh slope in that sample. These are not universal collision guarantees.
- **Camera and paired ground audit:** chase/free cameras now clamp to resident terrain when available; chase uses a bounded, sampled terrain sightline lift with analytic fallback. On three fixed steep paths, sampled fine-contact sightline occlusion changed from **7/60, 11/60, 1/60** before that change to **0/60, 2/60, 0/60** afterward. This is not a visibility guarantee and the hard clearance clamp can move abruptly. Identical horizontal paths confirmed lower fine-contact wheel p95 on those three paths; mixed LODs still produced individual regressions and metre-scale errors. See [UNVERIFIED.md](UNVERIFIED.md) for the comparison and sampler cost caveats.
- **Known remaining defects:** overlapping road ribbons can hide junction markings (one actual 0.271 m occlusion was reproduced). Terrain can still occlude the chase view; mixed LOD surfaces, bounded wheel travel, sparse stylized vegetation, repeating ground and hazy sun-facing views remain. Detailed reference parity is not claimed.
- **Verification:** Node **286/286**; DOM and six stub-WebGL boot variants passed. Chromium/SwiftShader passed all nine low/mid/high × procedural/background/assets six-face self-tests, the isolated **388-check** extended effects suite, and targeted hero, asphalt, foliage, horizon, clearance, marking, contact, camera and fallback browser tests. A representative M12 version-1 save containing all 12 IDs retained its progress, selected detailed/procedural cars and reload state. Asset hashes matched their provenance notes. These are finite software-rendered checks, not physical-device validation.
- **Resource snapshots:** six-face self-test peaks for detailed assets were low **448 draws / 1.89 M triangles**, mid **461 / 2.32 M**, high **581 / 3.55 M**, across passes, with GL error 0. The active detailed-car guards were raised to **550 / 2.5 M**, **575 / 2.9 M**, **900 / 5.3 M** respectively. A separate local startup/subpath run recorded 75 responses / 7.76 MB declared bodies for low `fx=0`, and 90 / 10.20 MB low or 90 / 16.46 MB high with full effects. Neither counts nor local software timings establish device FPS, VRAM or production transfer.
- Full limitations, fallback flags, open device/audio/playtesting and the performance caveats are in [UNVERIFIED.md](UNVERIFIED.md); reference interpretation and deferred work are in [PHOTOREALISM_PLAN.md](PHOTOREALISM_PLAN.md).

## M12 — fractal foliage and physically motivated real-time effects

- Added seeded recursive broadleaf branching, instanced crossed leaf cards with a generated alpha mask shared by the wind-deformed shadow pass, and height-map vertex displacement on generated rocks. Existing procedural surface maps remain; the terrain and scanned rocks are not displaced.
- Replaced the cascade filter with raw-depth PCSS (8 blocker / 12 PCF samples) and replaced the older obscurance approximation with three-slice horizon-integrated screen-space GTAO. The single-shadow path remains hardware PCF. GTAO is applied to final scene colour, not just indirect light.
- Extended the planar reflection system to the lake with a visibility-gated, reduced-resolution mirrored capture. Advected tyre particles with a CPU-sampled periodic flow map. Added 6/8/10-step shadow-map-sampled volume lighting and brake-responsive emissive tail lights feeding the existing bloom.
- Fixed the comparison-sampler precision in the single-PCF volumetric shader variant and guarded the road reflection hook against disposal underneath a CSM wrapper. Default high quality and `fx=4095` are unchanged; the M11 budgets were not increased.
- Node: **202/202**; DOM and six stub-WebGL boot variants pass. The extended Chromium/SwiftShader suite passes all individual masks, low/mid/high self-tests, no-float and missing-scan fallbacks, MSAA depth, and controlled pixel checks for PCSS, GTAO, displacement, leaf masks/shadows, lake reflection, shadowed volume, emissive bloom and earlier effects. A flat center remained undarkened in the GTAO contact test. No physical GPU or phone was tested.
- At 320×180 after seven frames with traffic disabled, one SwiftShader snapshot reported low **202 draws / 792,184 submitted triangles**, mid **206 / 1,126,424**, high **273 / 1,596,960**, and high **47 textures / 47 programs**. A local uncached Resource Timing run recorded **63** entries (`fx=0`) and **77** (full). These are scene-dependent multipass snapshots, not frame-rate or production-transfer benchmarks.
- See [UNVERIFIED.md](UNVERIFIED.md) for approximation, performance and device-testing caveats.

## M11 — advanced driving graphics

- Kept the lofted vehicles, GPU-instanced props, sky shader, particles, HUD, planar road reflection and screen-space god rays. Added a road-bounded relaxed racing line and braking profile for the attract driver.
- Added browser canvas surface maps (data-texture fallback), height-field parallax occlusion on asphalt, physical clearcoat with local-space flakes, two/three real camera-frustum shadow cascades, and thin-leaf absorption on the existing stylized foliage. Existing material hooks are composed with the CSM addon.
- Added instanced ray-marched smoke puffs, local screen-space heat distortion, a time-sliced real-time cube probe on the car paint, and a separate rigid-object velocity/depth pass for motion blur. Added a bundled, simplified CC0 Poly Haven boulder scan with [provenance and attribution](assets/photoscans/README.md).
- The default remains high and `fx=4095`; `?q=low&fx=0` is the lighter fallback. M11 self-test budgets were raised to high 500 draws/3.2 M triangles, mid 350/1.5 M, low 300/1.1 M, with material/texture/program limits 48/56/56. They do not imply the older budgets or frame-rate targets are met.
- Node: **180/180**; DOM and five jsdom boot variants pass. The extended Chromium/SwiftShader suite passes all individual masks, low/mid/high self-tests, no-float fallback and real-framebuffer checks including cascades, POM, flakes, smoke, scans, heat and stationary-camera per-object motion blur. No physical GPU or phone was tested.
- One 320×180 SwiftShader startup snapshot after the scan and cube probe loaded, with traffic disabled, reported high **300 draws / 2,301,114 submitted triangles / 47 textures / 43 programs**; low reported **220 draws / 762,740 triangles / 44 textures / 43 programs**. These are multipass resource snapshots, not device benchmarks. Uncached local Resource Timing logged about **58** entries (`fx=0`) and **72** (full); entries can include non-HTTP resources.
- See [UNVERIFIED.md](UNVERIFIED.md) for rendering/physics approximations and real-device checks still needed.

## M10 — procedural world

- Replaced the heightfield foundation with seeded gradient Perlin noise and fixed `buildHeightfield(seed)` to use its argument. Reworked spline banking at the loop seam, joined the spur elevation and exposed elevated road samplers.
- Added bounded per-wheel visual suspension IK, four-layer generated splat mapping, an irregular road-safe carved lake with an animated water shader, and Poisson-disk filtering for vegetation and rocks. Wind animates foliage and its matching shadow pass.
- Added fixed-step 3-D cloud raymarching and analytic Rayleigh/Mie sky scattering, with guarded shader fallbacks and a cheaper static PMREM cloud layer. Terrain streaming now has LOD skirts, bounded world cells, directional loading priority and free-fly camera following.
- Deterministic Node suite: **163/163**. Five jsdom boot variants and the DOM suite pass. Chromium/SwiftShader passed low/mid/high self-tests, all individual effect masks, the no-float fallback and framebuffer differences for clouds, atmosphere, water, waves, splat and wind. These tests do not establish physical-GPU or phone performance.
- `?fx=0` disables optional material effects including splat textures but retains core water, wind and low-step clouds. The 6 ms chunk budget is soft and only terrain is streamed. Local uncached request counts are approximately **50** (`fx=0`) / **60** (full effects), over the historical 22-request target.
- See [UNVERIFIED.md](UNVERIFIED.md) for the visual/physical approximations, lack of water physics, and real-device checks still needed.

## M9 — quality-first graphics

- Added deterministic procedural colour, normal and roughness textures for terrain and asphalt, and corrected terrain chunk coordinates/UV alignment.
- Improved the procedural HDR cloud sky and environment bake; added VSM soft shadows, a local planar road reflection, thin-foliage transmission, pooled tyre particles, screen-space AO and sun shafts, camera-motion blur and expanded colour grading.
- Defaulted to the high tier and all 12 effect bits (`4095`); `?q=low&fx=0` is the lighter fallback and `?q=auto` enables tier detection.
- Improved the road and vegetation presentation, with roadside groves within the existing instance budget. HDR environment lighting and VSM fall back safely when floating-point render targets are unavailable.
- Added graphics/terrain regression checks and an optional real-WebGL browser suite. Node: **126/126**; jsdom DOM/boot: pass; Chromium SwiftShader: individual masks, pixel changes, HDR readback, driving, resize, 4× MSAA depth and no-float fallback pass. Browser self-test passed on low, mid and high. No physical GPU or real phone was tested.
- The quality-first self-test counts additional reflection/shadow/post passes and now budgets high 400 draws/1.8 M triangles, mid 250/750 k, low 200/600 k; shader-program cap is 40. These supersede the older budgets below, not measured frame-rate guarantees.

M12 and the sections below are **historical milestone notes**; older statements about defaults, assets, traffic, VSM, shadows, motion blur, budgets or browser availability are superseded by M14. Current limitations are in [UNVERIFIED.md](UNVERIFIED.md).

## Milestones

- [x] **M1** repo skeleton, import map, vendored three@0.188.0, renderer,
      sky+IBL, ACES tonemap, ground, Pages workflow, .nojekyll
- [x] **M2** terrain heightfield + thermal erosion, 200 m chunk streaming with
      LOD + time budget, FogExp2 haze, texel-snapped follow shadows
- [x] **M3** road spline network (loop + spur), banked ribbon, edge lines,
      centre dashes, kerbs, instanced trees/rocks, influence-field blending
- [x] **M4** procedural car: lofted body with 3 LODs (tri caps 12k/4k/1.2k),
      12 fleet profiles, 240 Hz bicycle-model physics (600 s no-NaN soak),
      chase camera (spring follow, speed FOV), procedural engine/skid/wind
      audio (WebAudio, no files), attract autopilot for the preview
- [x] **M5** traffic (10/7/4 by tier, two lanes), driving HUD with toasts,
      pause menu + garage (12 cars, buy/select), economy (credits, persisted
      to localStorage), on-screen touch controls (phones/tablets)

- [~] **M6** (partial) post FX behind `?fx=`: HDR composer with 4× MSAA on
      mid/high, unreal bloom (lazy-loaded addon), ACES/sRGB output pass, wet
      road material, `PCFShadowMap` (the removed PCFSoft fell back with a warning on
      every boot). Not done: height fog, two-cascade CSM, SSAO, time-of-day,
      Worker chunks (see Deviations and Next step).

- [x] **M7** rotation: camera aspect now follows the window (it never did
      before), portrait FOV fit (≥65° horizontal, ≤110° vertical), rotate prompt
      for upright phones, portrait and short-landscape control layouts. Visual:
      colour grade pass (split tone, S-curve, vignette) behind `?fx=8`, guarded
      by a runtime shader compile.

## Verification

| Check | Result |
|---|---|
| `node --check` on every module and test | PASS |
| ESLint `no-undef`, `no-unreachable`, `no-redeclare` over src + test | clean |
| `node site/test/node-test.mjs` | ALL PASS — 67 assertions |
| `NODE_PATH=… node site/test/dom-smoke.mjs` (jsdom) | ALL PASS — 53 checks |
| `NODE_PATH=… node --import ./site/test/boot-register.mjs site/test/boot-smoke.mjs` | ALL PASS — **real `main.js` boots** against a stub WebGL 2; 10 checks |
| Boot variants `?q=low` · `?q=mid&fx=0` · `?q=mid&fx=5` · `?q=high&fx=1` | ALL PASS each (composer on/off, wet on/off) |
| Module line cap (≤300) | max 298 (`main.js`) |
| Gzip payload, boot path + post addons | 503 KB (cap 1 800 KB) |
| HTTP requests | **45** (35 boot-path + 10 lazy post addons) vs spec cap 22 — OVER, see UNVERIFIED #1 |

Stub-GL boot smoke catches wiring, import and runtime errors through the real
three.js renderer, composer and render loop. It cannot judge pixels, GPU timings or
shader correctness.

**Not run here:** `main.js` boot itself (needs WebGL 2), `selftest.html` in a
real browser, and any frame-time or draw-call number. The jsdom harness covers
the UI modules; the 3D path is only covered by the modules it imports.

## Bugs found and fixed in M5

- **Camera key C never worked.** Edge keys fire on press and release and the
  handler toggled on both, so the mode flipped twice. Handlers now act only on
  press (`onAction(name, isDown)`).
- **H (HUD toggle) never fired.** `hud` was not in the boolean action set, so
  no event was emitted. Now it is.
- **Traffic recycle could stack cars.** Recycling picked random loop positions
  with no overlap check; now a slot must be ≥40 m from any car in its lane and
  ≥220 m from the player, otherwise it retries in 2 s.
- **Esc double-toggle.** The menu closed itself on its own keydown and the
  global pause action reopened it. Esc now goes through one path.
- **Unused variables** removed from `chunks.js` (M2) and `traffic.js`.

## M7 verification

| Check | Result |
|---|---|
| node suite | ALL PASS — 94 (67 earlier + 27 M7: orientation, fit, rotate rule, fx flags, grade GLSL/uniform match, shader guard) |
| DOM suite (jsdom) | ALL PASS — 58 (53 + 5 rotate-prompt checks) |
| Boot smoke, 5 variants | ALL PASS — adds b11 portrait re-fit, b12 landscape restore, b13 grade attach |
| Lint, syntax, line cap | clean; max 300 lines (`main.js`, at the cap) |

Real bug found by the rotation check: the camera aspect was set once at boot, so
after rotating the view stretched and the car could leave the frame.

## Bugs found and fixed in M6

- **`PCFSoftShadowMap` was removed in three r18x.** Every boot printed a warning and
  fell back to PCF. Now `PCFShadowMap` with `shadow.radius` for the softness.
- **Composer would have hidden draw counts.** Each composer pass resets
  `renderer.info`, so `diag` would show only the last pass. `autoReset` is off
  while the composer runs and one reset happens per frame.
- **Bloom without the composer did nothing.** Bit 1 now implies the composer path.

## Deviations from the prompt spec (each also in UNVERIFIED.md)

1. **One shadow cascade, not two** — three.js applies each light's shadow only
   to that light's own contribution; a real CSM needs onBeforeCompile work (M6).
2. **FogExp2, not exponential-squared height fog** — uniform haze. Height fog is
   still deferred (needs a material shader injection).
3. **Chunk generation on the main thread** with a 6 ms/frame budget instead of
   a Worker; workers are an M6 option.
4. **Program ceiling 18, not 14** — shadow depth programs add ~1 per casting
   material; counted separately in selftest t5 detail.
5. **Detailed game docs live in `site/`** — the game stays a self-contained
   folder for Pages upload; the root README links to them.
6. **MSAA instead of SMAA** for high/mid AA. MSAA now sits on the composer's HDR
   target (4×); SMAA is still not added (it needs more addon files).
7. **Tyre stiffness ×4.5 (≈60–80 kN/rad per axle)** — at 15 kN/rad a 0.4 g
   corner needed ~20° of slip, so cars slid off the line.
8. **Steering authority ∝ 1/(1+0.01·v²)** — keeps the actuator inside the
   grip-limited turn at speed.
9. **Autopilot steers on the direction of travel and brakes on a
   braking-distance profile**, capped at 22 m/s (~80 km/h).
10. **Physics runs at 240 Hz inside the 60 Hz fixed step** — deterministic; no Worker.
11. **Engine audio is synthetic** (detuned oscillators + filtered noise). No
    recorded samples, by spec.
12. **Traffic is kinematic, not tyre-modelled.** Cheaper, deterministic, and it
    avoids the lane-keeping problems the physics autopilot had. Traffic cars
    are drawn as bodies only (no wheels) to keep draw calls down.
13. **Traffic count capped by tier** (high 10, mid 7, low 4). The draw-call
    cost is estimated, not measured — see UNVERIFIED.md.
14. **Economy is local.** Credits and garage state live in `localStorage`
    under `valemoor.save`. Nothing is sent anywhere, and no cookies are set.
15. **Touch is on-screen buttons only** (no virtual joystick): hold buttons for
    steer, gas, brake, handbrake, nitro; tap buttons for camera and menu. Drag on the
    canvas orbits the camera.
16. **Post addons are lazy-loaded** with dynamic `import()` after frame 1 (10 files).
    The boot path and the low tier do not wait for them. Cost: 10 extra requests.
17. **Wet road is a material change, not a reflection pass.** Lower roughness plus
    the sky env map, and a darker albedo. No planar or screen-space reflections.
18. **Bloom threshold 0.88 on linear HDR**, strength 0.32, radius 0.45. Chosen
    blind; tune by eye.

## Spec note

The original build-spec file (`gh-pages-3d-driving-game-prompt.md`) is no
longer on disk in this workspace. M5 was built from the scope recorded in the
build notes (traffic, HUD/menus, touch, economy), not from the spec's written
M5 acceptance numbers. Re-check those against the spec before calling M5 done.

## M8 — environment (in progress, not yet merged)

- [x] ground cover palette in `colorAt` (forest floor, meadow, dry patches, valley soil)
- [x] `roadInfluenceAt` export; vegetation clears the road verge
- [x] conifers, shrubs and a second broadleaf type in `props.js`; clumped forest mask
- [x] gravel road shoulders (seventh road layer)
- [x] cloud layer and wider sun glow in `sky.js`, with a fallback if the shader fails
- [x] `glcheck.js`: shared shader-compile guard (`grade.js` delegates to it)
- [x] node 94/94, DOM all pass, boot smoke all pass on six configurations, eslint clean
- [ ] visual check on a real GPU (clouds, ground cover, vegetation mix) — not done
- [ ] request count (50 on mid/high, 40 on low; cap 22) — blocking, not changed
- [x] Removed the unrelated Android FPS monitor and its Gradle build.

Measured in the jsdom boot run (one frame, default start position):

| tier | draws (cap) | triangles (cap) |
|------|-------------|-----------------|
| high | 66 (320)    | 210k (1.2M)     |
| mid  | 66 (220)    | 184k (500k)     |
| low  | 47 (120)    | 146k (180k)     |

Gzip of all shipped files: 498 KiB (cap 1 800 KiB).

## Next step (after M7)

Still open, unchanged from M6: height fog, two-cascade CSM, SSAO, time-of-day.
New in M7: the grade shader and the portrait FOV need a look on a real GPU. The
request count (45 vs cap 22) is still the blocking decision.

## Next step (superseded)

M6 is partly done: post FX, wet road, PCF fix. Still open:

- height fog (exp² with a height term) on terrain, road and prop materials
- two-cascade CSM (three's `CSM` addon or a custom split)
- SSAO and time-of-day presets
- Worker chunk generation (optional in the spec)

Blocking item before more features: the request count is 45, not 22. Decide
whether to bundle the modules (a build step) or to accept the overrun. Then a
human should open `selftest.html` and the game in a desktop browser, look at the
golden-hour scene, and try the garage and touch controls on a phone (UNVERIFIED.md).
