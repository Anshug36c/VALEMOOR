# Known limitations and unverified items — M12

## Rendering approximations and fallbacks

- **PCSS cascaded shadows:** high uses three camera-frustum cascades; mid/low use two. PCSS searches eight raw-depth blockers and filters twelve samples with a distance-dependent radius; it is a finite-sample approximation with possible noise, bias and cascade seams, not a physical area-light solution. With bit 2048 off, a single player-following hardware-PCF shadow is used. Custom sky/water shaders do not receive the scene shadows; reflection cameras reuse the main camera's maps. PCSS itself does not require float colour targets.
- **GTAO:** the depth-derived, screen-space horizon search uses three slices and four steps on each side, an analytic slice integral, a near-surface bias and a distance fade. It has no temporal denoiser or separate normal pre-pass. Occluders outside the screen or behind the first depth layer are unavailable; haloing, quantization and self-occlusion artifacts remain possible. AO multiplies the composited scene colour, including direct light and emission, rather than only indirect irradiance.
- **Planar and cube reflections:** the local road plane may stretch or fade on banked/steep surfaces. The first generated lake uses a lower-resolution, visibility-gated mirrored capture updated every two frames on high or every three on mid/low; waves perturb the projection and fast movement can reveal staleness. With bit 64 off, water falls back to an analytic sky. The car cube probe captures one face per frame over six frames, then waits about 1.2 seconds; it can be stale or inconsistent. These techniques are not ray tracing.
- **Displacement and materials:** generated rocks use vertex displacement from a procedural height texture, including the shadow depth pass; the effect depends on mesh tessellation and does not alter physics. Terrain and the bundled scanned rocks are not displaced. Asphalt POM changes shading/UVs only, not geometry or collision. Paint flakes are procedural rather than measured automotive data.
- **Foliage:** broadleaf branch geometry is a low-depth recursive fractal, shared by instances. Generated alpha-cutout cards and their wind-deformed shadow are stylized; conifers remain stacked cones. Leaf transmission uses a Beer–Lambert-style backlighting approximation, not volumetric subsurface diffusion, and its added term does not incorporate shadow attenuation.
- **Flow particles, smoke and heat:** tyre particles are pooled sprites advected on the CPU by a periodic 2-D generated flow map. They do not solve a fluid simulation or collide with the world. Smoke puffs ray-march density impostors and are not individually depth-sorted. Heat haze is localized screen-space distortion, not thermodynamics.
- **Volumetric lighting:** a bounded 6/8/10-step camera-ray integration accumulates height-dependent density and samples available directional shadow maps, up to 280 m. It is a single-scattering approximation with visible sampling/banding and imperfect cascade coverage, not a complete participating-media or cloud-shadow simulation. Screen-space sun shafts remain a separate effect.
- **Emission and bloom:** headlights and brake-responsive tail lights use emissive materials; bloom is thresholded and applied to the whole HDR scene rather than a selective emissive layer. On an 8-bit fallback target, saturated coloured emitters can clip below the luminance threshold and bloom less.
- **Motion blur:** the velocity/depth pass tracks rigid player-car parts (including wheels) and traffic meshes, not wind-deformed foliage, particles, skinned meshes or arbitrary vertex deformation. Teleports reset history. Velocity is quantized into an 8-bit buffer; disocclusion and edges are approximate.
- **Photogrammetry asset:** bundled Poly Haven boulders are decimated and use 512 px textures. The [credit file](assets/photoscans/README.md) records the CC0 license, source and collection-level capture evidence; the public article does not provide a per-mesh capture log. Generated displaced rocks remain if the optional scan fails.
- A failed volume-sky shader tries a 2-D cloud layer then a plain sky; a failed water shader uses a standard material. Without float colour targets, HDR environment lighting is disabled and post targets are 8-bit. Screen effects are guarded by shader compilation and may be skipped if the driver rejects them.
- High quality and all effects remain the default. `?q=low&fx=0` is lighter but still renders core lake, wind, masked foliage and low-step clouds; `?q=auto` enables the tier heuristic. No frame-rate guarantee has been established. The M11/M12 self-test limits supersede earlier budgets; passing them does not prove the old limits or a frame rate.
- The historical 22-request target remains exceeded. One uncached local Chromium Resource Timing run recorded **63** entries for `?fx=0` and **77** for full effects. Counts can include non-HTTP resources and vary by cache/browser; these are not production compressed-transfer measurements.

## Procedural-world and gameplay approximations

- Terrain uses deterministic gradient Perlin noise and thermal erosion; roads and terrain are rebuilt from the seed. Splat weights are per-vertex slope/height/shore masks, not a painted high-resolution splat texture.
- Wheel IK is a bounded visual one-axis joint per wheel. It does not apply suspension forces or simulate individual tyre contacts. Extreme terrain can exceed its travel.
- The lake has no buoyancy, water collision or swimming: cars drive on the bed and may appear underwater. Its basin is kept away from roads and vegetation.
- Clouds use a bounded 3-D density raymarch, not a complete weather simulation, and do not cast cloud shadows. The environment PMREM uses a cheaper static cloud layer until rebaked. Sky scattering is analytic; the separate scene fog remains uniform `FogExp2`.
- Only terrain is chunk-streamed; roads, vegetation and scanned boulders are global. Generation runs on the main thread. The 6 ms budget is soft: a single chunk build can exceed it. Edge skirts conceal, but do not eliminate, LOD transitions.
- Poisson filtering enforces separate distances within trees, shrubs and procedural rocks, not one shared distance across all groups.
- The racing line is a deterministic road-bounded geometric relaxation with pure-pursuit steering and braking. It is not globally optimal and does not plan overtaking or avoid oncoming traffic. Traffic remains kinematic.

## What has been checked

- **202 deterministic Node checks** cover the above algorithms, material/shadow hook composition, alpha masks, displacement, flow-map trajectories, recursive trees, emitter response and reflection lifecycle. The jsdom UI suite and six stub-WebGL boot variants passed.
- Headless Chromium with **SwiftShader software WebGL** passed low/mid/high self-tests, every individual feature mask, the no-float fallback, 4× MSAA depth and scan-load failure recovery. Controlled framebuffer checks show PCSS, GTAO contact darkening, displacement, masked leaves, lake reflection, shadowed volume, emission and bloom change pixels; shadow passes received the corresponding displacement and alpha/wind. Earlier graphics and motion tests also passed. This verifies test scenes, not every angle or device.
- No physical GPU, real mobile browser, thermal behaviour or battery use has been tested. Software timings are not representative of those devices.

## Manual checks still needed

1. **Real-device look and performance:** inspect PCSS penumbras, GTAO halos/noise, lake capture staleness, volume banding, reflections and frame-time spikes on desktop and mobile GPUs. Measure battery and thermal impact.
2. **Driving and camera:** try racing-line autopilot, steering, braking, suspension and camera through extended play, including traffic, uneven ground and lake edges.
3. **Audio:** synthesized engine, skid and wind balance has not been assessed by ear.
4. **Touch and rotation:** button sizing, multi-touch, portrait FOV and short-landscape layout need physical phone/tablet checks.
5. **Traffic and economy:** collision/near-miss thresholds, garage usability and pricing need playtesting. Traffic vehicles have no wheels.
6. **Keyboard accessibility:** Space is both handbrake and the activation key for a focused menu button; keyboard-only garage navigation may need a different binding.
7. **Deployment edge cases:** test 404/deep-link behaviour and GitHub Pages on additional browsers.

Worker-based chunk generation, full scene height fog, time-of-day presets and SMAA remain deferred.
