# Known limitations and unverified items — M10

## Procedural-world approximations

- Terrain uses deterministic gradient Perlin noise and thermal erosion. Road splines and terrain are rebuilt from the seed; the landscape differs from earlier builds.
- Wheel IK is a bounded **visual, one-axis joint per wheel**. It follows sampled ground within its travel range but does not apply suspension forces or individually simulated tyre contacts. Extreme terrain can exceed its travel.
- Splat weights are per-vertex slope/height/shore masks, not a painted high-resolution splat texture. Four generated colour layers are blended when effect bit 16 is enabled; without it, vertex colours are used.
- Lake water uses animated procedural waves and an **analytic sky/sun reflection**, not a dynamic reflection of scene objects. There is no buoyancy, water collision or swimming: the car drives on the carved lake bed and may appear underwater. The lake is kept away from roads and vegetation.
- Volumetric clouds are a fixed-step raymarch through a bounded 3-D density slab, not a full weather simulation; they do not cast cloud shadows into the world. The environment-lighting PMREM uses a cheaper static 2-D cloud layer until the sun is rebaked. Sky scattering is an analytic Rayleigh/Mie single-scattering approximation, not a physically complete atmosphere. World fog remains uniform `FogExp2`, not height fog.
- Only terrain meshes are chunk-streamed; roads and vegetation remain global. Generation is on the main thread. The 6 ms update budget is **soft**: one chunk build can exceed it. Edge skirts conceal LOD cracks but do not eliminate all possible transitions or popping.
- Poisson filtering enforces separate minimum distances within the combined tree group, within shrubs and within rocks; it does not enforce one shared distance between different groups.

## Rendering fallbacks and remaining limits

- If the volume sky shader fails, a 2-D cloud layer is tried, followed by a plain sky. A failed water shader uses a standard material. On devices without floating-point render targets the visible sky and direct/hemisphere lights remain, but HDR image-based lighting is disabled; bloom uses 8-bit targets and VSM shadows fall back to PCF.
- Ambient occlusion and sun shafts are screen-space approximations. Motion blur follows camera motion, not independent object vectors. Foliage transmission is a thin-surface approximation.
- The road reflection is a mirrored camera on a horizontal plane near the player, so it can stretch on steep, curved or banked roads. Soft shadows use one player-following region, not cascades.
- High quality and all effects remain the default. `?q=low&fx=0` is lighter, but still renders the core lake, wind and low-step volumetric clouds; `?q=auto` enables the tier heuristic. No frame-rate guarantee has been established.
- The old 22-request target remains exceeded. A local uncached Chromium load observed approximately **50** successful same-origin requests with `?fx=0` and **60** with the full effect mask; counts vary with browser and cache. There is no bundling/build step.

## What has been checked

- Deterministic Node tests cover different terrain seeds, spline joins, lake/road clearance, actual Poisson spacing, splat weights, wheel contact targets and travel, LOD skirts, eviction and disposal, and simulated shader fallbacks. The jsdom UI and stub-WebGL boot tests pass.
- Headless Chromium using **SwiftShader software WebGL** passed in-browser self-tests on low, mid and high tiers. Framebuffer comparisons show clouds, atmospheric scattering, lake water and moving waves, splat layers and wind change pixels. The extended browser suite also checks individual effect masks, driving/particles, resize, a simulated no-float fallback, MSAA depth, and HDR sky readback.
- Software rendering is not representative of physical GPU speed, drivers, mobile browsers or battery use. A physical GPU and real phone have not been tested in this environment.

## Manual checks still needed

1. **Real-device look and performance:** inspect terrain transitions, water shoreline and reflections, cloud quality, wind shadows, VSM light bleeding, AO, exposure and frame-time spikes on desktop and mobile GPUs. Measure battery and thermal impact at high resolution.
2. **Driving feel and camera:** try the wheel suspension, steering/grip, braking, camera and autopilot through extended hands-on play, including uneven ground and lake edges.
3. **Audio:** engine, skid and wind are synthesized; their balance has not been assessed by ear.
4. **Touch and rotation:** button sizing, multi-touch, portrait FOV, rotation prompt and short-landscape layout need a physical phone/tablet check.
5. **Traffic and economy:** lane convention, near-miss/contact thresholds, garage usability and pricing need playtesting. Traffic is kinematic and its vehicles have no wheels.
6. **Keyboard accessibility:** Space is both handbrake and the activation key for a focused menu button. Keyboard-only garage navigation may need a different binding.
7. **Deployment edge cases:** test the 404/deep-link experience and GitHub Pages on additional browsers.

Worker-based chunk generation, cascaded shadows, time-of-day presets and SMAA remain deferred.
