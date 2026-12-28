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
- **Water:** a road-safe, irregular lake basin with animated ripples, Fresnel, sky/sun colour and a shoreline fade. Water is visual only: cars drive on the bed and can appear submerged; there is no buoyancy or dynamic scene reflection.
- **Vegetation:** deterministic Poisson-disk filtering enforces minimum spacing for trees (shared across species), shrubs and rocks. Road verges and water are kept clear. A wind shader moves foliage and its shadow.
- **Sky:** the visible cloud layer raymarches a moving 3-D density field with 4/6/9 steps on low/mid/high; the sky uses an analytic Rayleigh/Mie scattering approximation and HDR sun. Environment lighting uses a cheaper, static 2-D cloud approximation until the sun is rebaked. Failed sky/water shaders fall back to simpler materials.
- **Streaming:** 200 m terrain chunks use distance LOD, crack-hiding skirts, bounded eviction and forward-prioritised loading. Streaming follows the car while driving and the camera in free-fly mode. Roads and vegetation remain globally instanced rather than chunk-streamed.

## Graphics

The default is the **high** quality tier with all effects enabled, even on slower devices. Existing lofted vehicles, instanced vegetation, shadow mapping, particles, sky and HUD are retained. The expanded renderer adds:

- **Cascaded shadows:** three camera-frustum cascades on high, two on mid/low, with VSM filtering when supported. Disabling bit 2048 restores the single follow-camera shadow.
- **Materials:** generated browser canvas colour, normal, roughness and height textures (data-texture fallback); ray-marched parallax occlusion on asphalt; physical car clearcoat with procedural local-space flakes; and thin-leaf transmission on the stylized foliage.
- **Reflections:** a real-time mirrored road pass and a local cube probe for car paint, captured one face per frame and refreshed periodically. Both are approximations; the road plane fades on steep/banked terrain, and the probe is not a perfect reflection of moving geometry.
- **Smoke and screen effects:** pooled tyre particles plus ray-marched density puffs, local screen-space heat shimmer, depth-aware sun shafts and AO, and camera **and rigid-object** motion blur from a separate velocity/depth pass. Bloom and colour grading remain available.
- **Photogrammetry-derived rocks:** two instanced, simplified boulders from Poly Haven's Namaqualand collection. The bundled file and source/process/license details are in [asset credits](assets/photoscans/README.md); no external asset service is used at runtime. If loading fails, procedural rocks remain.
- **Racing-line AI:** the attract driver follows a bounded, relaxed racing line with a braking-distance speed profile. This is a geometric heuristic rather than a globally optimal or traffic-aware race planner.

These are real-time approximations, not path tracing or fluid simulation. Motion vectors cover rigid player/traffic parts, not wind-deformed foliage or particles; volumetric puffs are not a simulated fluid; translucency uses stylized canopies. Without floating-point render targets, the visible sky and direct lights remain, with LDR post-processing and PCF cascades instead of HDR environment lighting and VSM. See [UNVERIFIED.md](UNVERIFIED.md).

For a lighter fallback, use **`?q=low&fx=0`**. This disables optional effects including splat textures, but the core lake, wind and low-step clouds remain. `?q=auto` opts into hardware-based tier selection; it does not disable effects. Mid/high use 4× MSAA in the composer; low uses no composer MSAA. Chunk generation remains on the main thread; its 6 ms update budget is soft because a single build cannot be interrupted. Performance depends substantially on the device and resolution.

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
| 16 | canvas surface maps, terrain splat, asphalt POM, clearcoat flakes and optional bundled photoscans |
| 32 | screen-space ambient occlusion |
| 64 | planar road reflection and time-sliced car cube reflection |
| 128 | thin-leaf foliage transmission approximation |
| 256 | tyre dust/spray and ray-marched smoke puffs |
| 512 | screen-space sun shafts and local heat haze |
| 1024 | camera and rigid-object motion blur |
| 2048 | cascaded shadow maps (VSM, with PCF fallback) |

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

Optional real-WebGL integration tests use Python Playwright and Chromium. By default they use SwiftShader (software rendering); `--hardware` requests the normal GPU path. The extended run checks every individual effect mask. Framebuffer tests compare clouds, atmosphere, water, splat, wind, cascaded shadows, POM, clearcoat flakes, smoke, scans, heat haze and rigid-object motion; they also exercise free-fly streaming and a stationary-camera motion-vector probe.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 site/test/browser-smoke.py --extended
```

The M11 quality-first self-test budgets count reflection, cascade, velocity and post passes as well as the main scene. They were raised from M10 to accommodate the extra passes and assets; passing them does **not** establish compliance with the old limits or guarantee a frame rate.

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
