# Known limitations and unverified items — M11

## Rendering approximations and fallbacks

- **Cascaded shadows:** high uses three camera-frustum cascades; mid/low use two. Without bit 2048, the earlier single follow-camera shadow is used. VSM falls back to PCF if float render targets are unavailable. Standard/physical scene materials receive cascades; custom sky and water shaders do not receive their shadows. The reflection cameras reuse the main camera's shadow maps.
- **Car and road reflections:** the road uses a local horizontal planar reflection that can stretch or fade on banked or steep surfaces. The car's cube probe captures one face per frame over six frames and waits about 1.2 seconds before starting the next capture; it can be stale or inconsistent during fast motion. The car is hidden during capture. Neither technique is ray tracing or full-scene screen-space reflection. Water reflects an analytic sky/sun, not scene objects.
- **Parallax and paint:** asphalt POM ray-marches a generated height field for shading only; it does not alter geometry, collision or silhouettes. Procedural local-space flake perturbation sits beneath a physical clearcoat lobe; it is not measured automotive paint data.
- **Foliage:** thin-leaf transmission uses a Beer–Lambert-style absorption term and view-dependent backlighting on stylized canopy geometry, not individually modelled leaves or volumetric subsurface diffusion. The added transmission term does not incorporate shadow attenuation.
- **Smoke and heat:** smoke puffs ray-march a spherical density impostor and are instanced without per-puff depth sorting. They do not simulate fluid flow or exact intersections. Heat haze is a localized, depth-tested screen-space distortion around the car, not a thermodynamic simulation. Sun shafts and ambient occlusion are also screen-space approximations.
- **Motion blur:** a separate velocity/depth pass tracks rigid player-car parts (including wheels) and traffic meshes; it does not track wind-deformed foliage, particles, skinned meshes or general vertex deformation. Camera and object teleports reset history. Motion is quantized into an 8-bit buffer and disocclusion/edges are approximate.
- **Photogrammetry asset:** the bundled Poly Haven boulders are decimated and use 512 px textures. The [credit file](assets/photoscans/README.md) documents the CC0 license, source, transformations and collection-level capture evidence; the public collection article does not provide a separate per-mesh capture log. If the optional scan fails to load, generated rocks remain.
- A failed volume-sky shader tries a 2-D cloud layer and then a plain sky; a failed water shader uses a standard material. Without floating-point render targets, the visible sky and direct/hemisphere lights remain, but HDR image-based lighting is disabled and post targets are 8-bit.
- High quality and all effects remain the default. `?q=low&fx=0` is lighter, but still renders the core lake, wind and low-step clouds; `?q=auto` enables the tier heuristic. No frame-rate guarantee has been established. The M11 self-test's draw/triangle/resource limits were raised to account for the additional passes; passing them does not establish compliance with earlier budgets.
- The historical 22-request target remains exceeded. Local uncached Chromium resource timing recorded approximately **58** entries for `?fx=0` and **72** for full effects, including the local scan; counts vary with browser and cache and can include non-HTTP resources. There is no bundling/build step.

## Procedural-world and gameplay approximations

- Terrain uses deterministic gradient Perlin noise and thermal erosion; roads and terrain are rebuilt from the seed. Splat weights are per-vertex slope/height/shore masks, not a painted high-resolution splat texture.
- Wheel IK is a bounded visual one-axis joint per wheel. It does not apply suspension forces or individually simulated tyre contacts. Extreme terrain can exceed its travel.
- The lake has no buoyancy, water collision or swimming: cars drive on the bed and may appear underwater. The lake is kept away from roads and vegetation.
- Volumetric clouds use a bounded fixed-step 3-D density raymarch, not a complete weather simulation, and do not cast cloud shadows. The environment PMREM uses a cheaper static cloud layer until rebaked. Atmospheric scattering is an analytic approximation; world fog is uniform `FogExp2`, not height fog.
- Only terrain is chunk-streamed; roads, vegetation and scanned boulders are global. Generation is on the main thread. The 6 ms budget is soft: one chunk build can exceed it. Edge skirts conceal, but do not eliminate, all LOD transitions.
- Poisson filtering enforces separate distances within trees, shrubs and procedural rocks, not one shared distance across all groups.
- The racing line is a deterministic, road-bounded geometric relaxation followed with pure-pursuit steering and a braking profile. It is not a globally optimal lap-time solution and does not plan overtaking or avoid oncoming traffic. Traffic itself remains kinematic.

## What has been checked

- **180 deterministic Node checks** cover terrain, roads, vehicle simulation, racing-line bounds, canvas/data texture fallback, shader-hook composition, CSM splits, smoke pooling, object history and bundled glTF structure. The jsdom UI test and five stub-WebGL boot variants pass.
- Headless Chromium with **SwiftShader software WebGL** passed low/mid/high browser self-tests, individual feature masks, no-float fallback and MSAA depth tests. Controlled framebuffer comparisons show clouds, water, splat, wind, POM, clearcoat flakes, CSM, scanned rocks, volume puffs, heat shimmer and rigid-object blur affect pixels; the object-motion probe keeps the camera stationary. This verifies those test scenes, not every camera angle or device.
- A physical GPU, real mobile browser, thermal behaviour and battery use have not been tested. Software timings are not representative of those devices.

## Manual checks still needed

1. **Real-device look and performance:** inspect cascade seams, light bleeding, reflection staleness, POM aliasing, smoke blending, blur edges, shadows and frame-time spikes on desktop and mobile GPUs. Measure battery and thermal impact.
2. **Driving and camera:** try racing-line autopilot, steering, braking, suspension and camera through extended play, including traffic, uneven ground and lake edges.
3. **Audio:** synthesized engine, skid and wind balance has not been assessed by ear.
4. **Touch and rotation:** button sizing, multi-touch, portrait FOV and short-landscape layout need physical phone/tablet checks.
5. **Traffic and economy:** collision/near-miss thresholds, garage usability and pricing need playtesting. Traffic vehicles have no wheels.
6. **Keyboard accessibility:** Space is both handbrake and the activation key for a focused menu button; keyboard-only garage navigation may need a different binding.
7. **Deployment edge cases:** test 404/deep-link behaviour and GitHub Pages on additional browsers.

Worker-based chunk generation, height fog, time-of-day presets and SMAA remain deferred.
