# Known limitations and unverified items — M9

## Rendering approximations and fallbacks

- The sky is procedural, not a photographic HDRI. On a device with floating-point render targets it is baked into a half-float environment map; without them the visible sky and direct/hemisphere lights remain, but HDR image-based lighting is disabled. Bloom uses 8-bit targets and soft shadows fall back from VSM to PCF in that case.
- Ambient occlusion and sun shafts are screen-space approximations. They cannot account for occluders outside the view and the shafts are not a full 3D volumetric simulation.
- Motion blur uses camera reprojection; it does not calculate independent per-object motion vectors. Foliage uses a back-lit thin-surface transmission term, not physically simulated subsurface diffusion.
- The road reflection uses a mirrored camera and a horizontal plane near the player. It fades with distance and height, so it can be imperfect on steep, curved or banked road sections and when the player is off-road.
- Soft shadows use a single player-following VSM shadow region when supported, not a cascaded shadow map. Fog remains uniform `FogExp2`, not height fog. Time-of-day presets and weather are not implemented.
- The high tier and all effects are the default by request. Reflection adds a second scene render; particles, filtered shadows and post effects add cost. If it is too slow, use `?q=low&fx=0`, or select `?q=auto` to use the tier heuristic. No frame-rate guarantee has been established.
- The old 22-request target remains exceeded: a local Chromium load observed approximately 45 successful requests for `?fx=0` and 55 with the full effect mask. Results can vary by browser and cache. There is no bundling/build step.

## What has been checked

- Deterministic Node tests, jsdom UI and stub-WebGL boot tests pass.
- Headless Chromium using **SwiftShader software WebGL** passed the in-browser self-test on low, mid and high tiers. The browser integration test exercises the individual effect masks, driving/particles, resize, the no-float fallback, a 4×-MSAA depth path, and framebuffer differences for the effects. The baked sky was read back with radiance above 1.0.
- Software rendering is not representative of physical GPU speed, drivers, mobile browsers or battery use. A physical GPU and real phone have not been tested in this environment.

## Manual checks still needed

1. **Real-device look and performance:** check wet-road brightness, reflection stretching at road bends, VSM light bleeding/acne, AO edges, sun shafts, foliage and exposure in desktop and mobile browsers. Measure frame-time spikes and thermal/battery impact, especially at high resolution.
2. **Driving feel and camera:** steering/grip, braking, chase-camera comfort, autopilot and mesh orientation were tested numerically but not by extended hands-on play.
3. **Audio:** engine, skid and wind are synthesized; their balance has not been assessed by ear.
4. **Touch and rotation:** button sizing, multi-touch, portrait FOV, rotation prompt and short-landscape layout need a physical phone/tablet check.
5. **Traffic and economy:** lane convention, near-miss/contact thresholds, garage usability and pricing need playtesting. Traffic is kinematic and its vehicles have no wheels.
6. **Keyboard accessibility:** Space is both handbrake and the activation key for a focused menu button. Keyboard-only garage navigation may need a different binding.
7. **Deployment edge cases:** test the 404/deep-link experience and GitHub Pages on additional browsers.

Other deferred work includes worker-based chunk generation and SMAA. The game currently uses composer MSAA on mid/high tiers and runs chunk generation on the main thread.
