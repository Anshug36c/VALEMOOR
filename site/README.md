# VALEMOOR

An original, open-world 3D driving sandbox for the browser. Explore procedural terrain, drive 12 cars, and use keyboard or touch controls. Geometry, textures, sky lighting and engine audio are generated in code; there is no analytics or account service.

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

The default is the **high** quality tier with all effects enabled, even on slower devices. In addition to the world systems above, the renderer uses generated normal and roughness maps, HDR environment lighting, filtered soft shadows, screen-space ambient occlusion, a local planar wet-road reflection, foliage transmission, tyre particles, sun shafts, camera-motion blur, bloom and colour grading.

These are real-time approximations, not path tracing: foliage scattering is a thin-surface effect; sun shafts and ambient occlusion are screen-space; motion blur follows the camera rather than individual objects; and the road reflection uses a horizontal plane near the car, fading on curved or banked road sections. Without floating-point render targets, the visible sky and direct lights remain, with LDR post-processing and PCF shadows instead of HDR environment lighting and VSM shadows. See [UNVERIFIED.md](UNVERIFIED.md).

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
| 16 | procedural terrain and road colour, normal and roughness maps, including terrain splat layers |
| 32 | screen-space ambient occlusion |
| 64 | local planar road reflection |
| 128 | foliage transmission / subsurface approximation |
| 256 | tyre dust and spray particles |
| 512 | screen-space sun shafts |
| 1024 | camera-motion blur |
| 2048 | filtered soft shadows (VSM, with PCF fallback) |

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

Optional real-WebGL integration tests use Python Playwright and Chromium. By default they use SwiftShader (software rendering); `--hardware` requests the normal GPU path. The extended run checks every individual effect mask. Framebuffer tests compare cloud, atmosphere, water, wave, splat and wind effects, and exercise free-fly streaming.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 site/test/browser-smoke.py --extended
```

The quality-first self-test budgets below count reflection, shadow and post-processing passes as well as the main scene. They replace the earlier single-pass targets and are not frame-rate guarantees.

| Per-frame diagnostic | high | mid | low |
|---|---:|---:|---:|
| draw calls | 400 | 250 | 200 |
| triangles submitted across passes | 1.8 M | 750 k | 600 k |
| materials / textures / shader programs | 40 each | 40 each | 40 each |

## Deploy and layout

`.github/workflows/pages.yml` syntax-checks the game, runs the deterministic Node suite, and publishes `site/` to GitHub Pages when `main` changes. Pages paths must remain relative.

- `src/` — game modules; interfaces are documented in [CONTRACTS.md](CONTRACTS.md).
- `vendor/three/` — vendored three.js 0.188.0 (MIT; `LICENSE-three.txt`).
- `test/` — Node, DOM, boot and optional browser tests.
- [PROGRESS.md](PROGRESS.md) and [UNVERIFIED.md](UNVERIFIED.md) — project history, approximations and remaining checks.
