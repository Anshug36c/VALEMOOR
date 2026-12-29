# VALEMOOR

An original, open-world 3D driving sandbox for the browser. Explore procedural terrain, drive 12 cars, and use keyboard or touch controls. Most geometry, textures, sky lighting and engine audio are generated in code; optional CC0 scanned rocks are bundled locally. There is no analytics or account service.

## Run

Requires a WebGL 2-capable browser. The published game is at [anshug36c.github.io/VALEMOOR](https://anshug36c.github.io/VALEMOOR/).

To run locally:

```sh
cd site
python3 -m http.server 8080
# Open http://localhost:8080/
```

## Procedural world

- **Terrain:** seeded gradient-Perlin noise and thermal erosion. The same seed produces the same heightfield; different seeds produce different terrain.
- **Roads:** Catmull–Rom loop and spur, sampled into an elevated, banked ribbon with shoulders and markings. The spur joins the loop and terrain blends to the route.
- **Wheel IK:** each player wheel has a bounded vertical suspension joint aimed at the ground under it. This is visual kinematics, not force-based suspension or a tyre-contact simulation.
- **Splat mapping:** grass, soil, rock and snow textures are blended using per-vertex terrain weights from slope, height and shoreline. This is part of effect bit 16; vertex colours remain as the fallback.
- **Water:** a road-safe, irregular lake basin with animated ripples, Fresnel and a shoreline fade. With reflections enabled, a mirrored scene capture is projected onto the lake; otherwise it reflects an analytic sky. Water is visual only: cars drive on the bed and can appear submerged; there is no buoyancy.
- **Vegetation:** deterministic Poisson-disk filtering enforces minimum spacing for trees (shared across species), shrubs and rocks. Broadleaf trunks and branches are recursively generated and instanced; crossed leaf cards use a generated alpha-cutout texture. A wind shader moves foliage and its matching masked shadow. Road verges and water are kept clear.
- **Sky:** the visible cloud layer raymarches a moving 3-D density field with 4/6/9 steps on low/mid/high; the sky uses an analytic Rayleigh/Mie scattering approximation and HDR sun. Environment lighting uses a cheaper, static 2-D cloud approximation until the sun is rebaked. Failed sky/water shaders fall back to simpler materials.
- **Streaming:** 200 m terrain chunks use distance LOD, crack-hiding skirts, bounded eviction and forward-prioritised loading. Streaming follows the car while driving and the camera in free-fly mode. Roads and vegetation remain globally instanced rather than chunk-streamed.

## Graphics

The default is the **high** quality tier with all effects enabled, even on slower devices. The renderer includes:

- **PCSS cascaded shadows:** three practical camera-frustum cascades on high, two on mid/low. A raw-depth blocker search and variable-radius percentage-closer filter produce contact-hardening soft shadows (8 blocker and 12 filter taps). Turning bit 2048 off restores a single hardware-PCF shadow.
- **GTAO:** depth-derived view normals, two horizon searches per direction and an analytic cosine-weighted slice integral (three rotated slices, four steps per side). This is a screen-space approximation applied to the final scene colour, not offline ground truth; it has no temporal denoiser and cannot see hidden or off-screen occluders.
- **Procedural materials:** browser canvas colour, normal, roughness and height textures (data-texture fallback); ray-marched parallax occlusion on asphalt; physical clearcoat with local-space flakes; stylized leaf transmission; and actual height-map **vertex displacement on the generated rocks**, including their shadow pass. Terrain, scanned rocks and physics are not displaced.
- **Planar and cube reflections:** mirrored-camera road and lake captures with oblique clipping, plus a time-sliced cube probe for car paint. The lake capture runs only when visible and is refreshed every two or three frames at reduced resolution. The local road plane fades on banked/steep terrain; the probes can be stale and are not ray tracing.
- **Particles and light:** pooled tyre particles are advected on the CPU by bilinear samples of a seeded, repeating flow-vector map. Tyre smoke uses ray-marched density puffs. Directional light integrates height-dependent participating-media density along the camera ray, sampling the sun's shadow maps at 6/8/10 steps (low/mid/high); depth-aware screen-space sun shafts and local heat shimmer remain separate. This is not a fluid or full atmospheric light-transport simulation.
- **Emissive bloom and motion:** HDR headlights and brake-responsive tail lights feed thresholded bloom. Camera and rigid-object motion blur use a separate velocity/depth pass; colour grading and AO remain optional.
- **Photogrammetry-derived rocks and AI:** two instanced, simplified boulders from Poly Haven's Namaqualand collection are bundled locally; see [asset credits](assets/photoscans/README.md). The attract driver follows a bounded, relaxed racing line with a braking profile, not a globally optimal or traffic-aware planner.

Without floating-point render targets, visible sky and direct light remain but HDR environment lighting is disabled and post-processing uses 8-bit targets, which limits coloured emissive bloom. PCSS uses raw depth and does not require float targets. The GTAO slice math is adapted from [three.js r187 GTAOShader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/shaders/GTAOShader.js) (MIT); planar capture math is adapted from its Reflector. See [UNVERIFIED.md](UNVERIFIED.md) for limitations.

For a lighter fallback, use **`?q=low&fx=0`**. This disables optional effects including displacement and planar captures, but core cutout foliage, lake, wind and low-step clouds remain. `?q=auto` opts into hardware-based tier selection; it does not disable effects. Mid/high use 4× MSAA in the composer; low uses no composer MSAA. Chunk generation remains on the main thread; its 6 ms update budget is soft because a single build cannot be interrupted. Performance depends substantially on the device and resolution.

## Controls

`W`/`↑` throttle · `S`/`↓` brake/reverse · `A`/`D` steer · `Space` handbrake · `Shift` nitro · mouse-drag orbit/look · `C` camera · `H` HUD · `R` respawn · `Esc` pause and garage. The car drives itself until you provide input, unless autopilot is disabled.

Touch screens get steering, pedal, handbrake, nitro, camera and menu buttons. Rotate the phone freely; the view adapts to portrait or landscape. Progress is stored locally in this browser under `valemoor.save`.

## URL flags

| Flag | Effect |
|---|---|
| `?q=high\|mid\|low\|auto` | quality tier; default `high`, `auto` uses device heuristics |
| `?fx=N` | graphics bitmask below; default `4095` on every tier |
| `?cam=free` | start in free-fly mode |
| `?auto=0` | disable the attract autopilot |
| `?audio=0` | mute engine audio |
| `?stats=1` | show performance diagnostics |
| `?traffic=0` | disable traffic |
| `?touch=1` / `?touch=0` | force touch controls on or off |

Combine effect bits by adding their values. `?fx=0` disables optional effects; for example, `?fx=4087` enables everything except colour grading. Invalid masks fall back to `4095`.

| Bit | Effect |
|---:|---|
| 1 | bloom |
| 2 | post composer / HDR output and MSAA where supported |
| 4 | wet road material |
| 8 | colour grading |
| 16 | procedural surface maps, displaced generated rocks, terrain splat, asphalt POM, clearcoat flakes and optional photoscans |
| 32 | horizon-integrated screen-space GTAO |
| 64 | planar road/lake captures and time-sliced car cube reflection |
| 128 | thin-leaf foliage transmission approximation |
| 256 | flow-map-advected tyre particles and ray-marched smoke puffs |
| 512 | shadowed volumetric light, screen-space sun shafts and local heat haze |
| 1024 | camera and rigid-object motion blur |
| 2048 | cascaded PCSS soft shadows (single PCF shadow when off) |

Bloom, grading, AO, shafts and motion blur also enable the composer when needed. Existing masks `0`–`15` retain their original meanings.

## Tests

The in-browser self-test reports a JSON verdict and changes its title to PASS or FAIL:

```text
http://localhost:8080/selftest.html
```

The deterministic Node suite requires Node 20+ but no downloaded dependencies; a test-only loader resolves the vendored copy of three.js:

```sh
node site/test/node-test.mjs
```

The DOM and stub-WebGL boot tests use `jsdom` installed outside the repository:

```sh
npm install --prefix /tmp/valemoor-test jsdom@24
NODE_PATH=/tmp/valemoor-test/node_modules node site/test/dom-smoke.mjs
NODE_PATH=/tmp/valemoor-test/node_modules node --import ./site/test/boot-register.mjs site/test/boot-smoke.mjs
# Optional: BOOT_QS='?q=low&fx=0&audio=0' for the direct-render path
```

Optional real-WebGL integration tests use Python Playwright and Chromium. By default they use SwiftShader (software rendering); `--hardware` requests the normal GPU path. The extended run checks every individual effect mask. Framebuffer tests compare PCSS, GTAO contact darkening, vertex displacement, alpha-cutout shadows, lake reflections, volumetric shadowing and emissive bloom, as well as the earlier clouds, splat, wind, POM, paint, smoke, scans and motion blur. They also exercise free-fly streaming and stationary-camera motion vectors.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 site/test/browser-smoke.py --extended
```

The M11/M12 quality-first self-test budgets count reflection, cascade, velocity and post passes as well as the main scene. They were raised in M11 relative to M10; M12 does not raise them further. Passing them does **not** establish compliance with old limits or guarantee a frame rate.

| Per-frame diagnostic | high | mid | low |
|---|---:|---:|---:|
| draw calls | 500 | 350 | 300 |
| triangles submitted across passes | 3.2 M | 1.5 M | 1.1 M |
| materials / textures / shader programs | 48 / 56 / 56 | 48 / 56 / 56 | 48 / 56 / 56 |

## Deploy and layout

`.github/workflows/pages.yml` syntax-checks the game, runs the deterministic Node suite, and publishes `site/` to GitHub Pages when `main` changes. Pages paths must remain relative.

- `src/` — game modules; interfaces are documented in [CONTRACTS.md](CONTRACTS.md).
- `vendor/three/` — vendored three.js 0.188.0 and matching CSM/glTF addons (MIT; `LICENSE-three.txt`).
- `assets/photoscans/` — locally bundled CC0 scan and provenance/license notes.
- `test/` — Node, DOM, boot and optional browser tests.
- [PROGRESS.md](PROGRESS.md) and [UNVERIFIED.md](UNVERIFIED.md) — project history, approximations and remaining checks.
