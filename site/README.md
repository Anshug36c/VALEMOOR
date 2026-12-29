# VALEMOOR

An original, playable open-world 3D driving sandbox for the browser. Explore seeded terrain, drive 12 vehicles and use keyboard or touch controls. Eight player vehicles use individually credited, locally bundled detailed models; the other four and all traffic use procedural models. Procedural cars remain the fallback if a model cannot load. The game has no account or analytics; progress is stored in the browser.

The supplied automotive, forest and mountain/lake images are visual references, not backdrops. The current world and rendering are real-time approximations and **do not yet match the references' photorealism**. See [known limitations](UNVERIFIED.md), the [upgrade plan](PHOTOREALISM_PLAN.md) and [asset credits and licenses](CREDITS.html).

## Run

Requires a WebGL 2-capable browser. The published game is at [anshug36c.github.io/VALEMOOR](https://anshug36c.github.io/VALEMOOR/).

```sh
cd site
python3 -m http.server 8080
# Open http://localhost:8080/
```

The default is **high** quality with all effects enabled, even on slower devices. For a lighter configuration try `?q=low&fx=0`; it still loads the selected detailed car and distant terrain. To use the procedural car too, add `&hero=0`. `?q=auto` opts into hardware-based tier selection, but does not turn effects off. Actual device performance has not been established.

## Vehicles and world

- **Player fleet:** eight distinct CC BY 4.0 vehicle assets load one at a time for `miravel`, `aeris`, `solace`, `kestrel`, `strada`, `lumen`, `bravado` and `terra`. They have animated wheels, steering, brake calipers and lamps. The four remaining profiles and failed or disabled asset loads use the original procedural cars. Garage swaps preserve the existing fleet IDs and version-1 save format. See [vehicle provenance](assets/vehicles/README.md).
- **Roads and contact:** a banked Catmull–Rom loop and mountain spur have shoulders, kerbs and markings. Road-aware terrain correction reduces road burial. A bounded bank sampler improves player and traffic alignment; away from roads the player blends toward a reconstructed fine terrain surface. This is kinematic visual alignment, not four-wheel force-based suspension. Steep terrain, overlapping roads and different terrain LODs can still produce contact or camera artifacts.
- **Terrain and streaming:** seeded gradient-Perlin noise, thermal erosion and 200 m streamed chunks with distance LOD and 16 m skirts. Optional adaptive distant terrain fills unloaded cells; it is masked under resident chunks and falls back to the earlier fog/streaming path if safe construction fails. Only terrain is chunk-streamed; roads and vegetation are global. Chunk building runs on the main thread and its 6 ms budget is soft.
- **Vegetation:** deterministic Poisson filtering for trees, shrubs and rocks; instanced recursive broadleaf branches and crossed cards. With material effects enabled, a locally bundled [ambientCG-derived leaf image](assets/foliage/README.md) is shared by the canopy and its wind-deformed shadow. Generated foliage is the fallback. Conifers remain stylized stacked cones.
- **Lake and sky:** a road-safe lake has animated water and optional planar reflections, but no buoyancy: cars drive on the bed and can appear submerged. The sky uses analytic scattering and 4/6/9-step cloud raymarching; the environment bake uses cheaper static clouds. Shader fallbacks are retained.
- **Traffic and audio:** lightweight kinematic traffic has approximate bank/grade and a batched set of rotating wheels. Engine, EV, skid and wind sounds are synthesized, not recordings. The attract driver follows a bounded racing-line heuristic; it does not plan overtakes or avoid traffic.

## Graphics

- **Materials and lights:** optional locally bundled [Poly Haven Asphalt 04](assets/materials/asphalt_04/README.md) supplies colour, OpenGL normals, roughness and height for UV-only parallax. Low/mid request 1K maps, high requests 2K; if any map fails, the whole procedural road material remains. Generated terrain maps, paint flakes and displaced procedural rocks remain available. `L` toggles two real but unshadowed, artist-tuned headlight beams.
- **Shadows and AO:** PCSS uses two or three cascades, with a single hardware-PCF fallback. GTAO is a depth-derived screen-space approximation applied to the final scene colour; it cannot see hidden/off-screen occluders and has no temporal denoiser.
- **Reflections:** mirrored-camera road and lake captures plus a time-sliced six-face cube probe for car paint. The probes may be stale and the local road plane can stretch on steep/banked surfaces; this is not ray tracing.
- **Effects:** height-dependent single-scattering volume light, sun shafts, bloom, pooled flow-advected tyre particles, ray-marched smoke, heat shimmer and camera/rigid-object motion blur. These are bounded approximations, not full atmosphere, fluid or deformation simulations. Instanced traffic wheels are not included in the per-object motion-vector pass.

Without floating-point render targets, direct light and sky remain but HDR environment lighting is disabled and post-processing uses 8-bit targets. Mid/high use 4× composer MSAA where supported; low does not. The GTAO slice math is adapted from [three.js r187 GTAOShader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/shaders/GTAOShader.js) (MIT); planar capture math is adapted from its Reflector.

## Controls

`W`/`↑` throttle · `S`/`↓` brake/reverse · `A`/`D` steer · `Space` handbrake · `Shift` nitro · mouse-drag orbit/look · `C` camera · `L` headlights · `H` HUD · `R` respawn · `Esc` pause and garage. The car drives itself until you provide input, unless autopilot is disabled.

Touch screens get steering, pedals, handbrake, nitro, camera and menu buttons. The view adapts to portrait or landscape. Progress uses `localStorage["valemoor.save"]`; headlights use `valemoor.lights`.

## URL flags

| Flag | Effect |
|---|---|
| `?q=high\|mid\|low\|auto` | quality tier; default `high`, `auto` uses device heuristics |
| `?fx=N` | graphics bitmask below; default `4095` on every tier |
| `?cam=free` | start in free-fly mode |
| `?auto=0` / `?audio=0` | disable attract autopilot / mute audio |
| `?traffic=0` | disable traffic and its lane construction |
| `?hero=0` | use procedural player cars without requesting GLBs |
| `?asphalt=0` / `?foliage=0` | retain the respective generated material instead of loading local image assets |
| `?horizon=0` | disable distant terrain and restore the original haze |
| `?roadclearance=0` | disable road-aware terrain correction; also disables fine-ground driving contact |
| `?roadcontact=0` | disable both banked-road and fine-ground contact; use analytic height |
| `?groundcontact=0` | disable only the fine-ground driver blend, retaining banked-road contact and visual clearance |
| `?stats=1` | show diagnostics |
| `?touch=1` / `?touch=0` | force touch controls on or off |

Combine effect bits by adding their values. `?fx=0` disables optional effects; for example, `?fx=4087` enables everything except colour grading. Invalid masks fall back to `4095`.

| Bit | Effect |
|---:|---|
| 1 | bloom |
| 2 | post composer / HDR output and MSAA where supported |
| 4 | wet road material |
| 8 | colour grading |
| 16 | surface maps and optional asphalt/leaf images, displaced generated rocks, terrain splat, asphalt POM, paint flakes and optional rock scans |
| 32 | horizon-integrated screen-space GTAO |
| 64 | planar road/lake captures and time-sliced car cube reflection |
| 128 | thin-leaf foliage transmission approximation |
| 256 | flow-map-advected tyre particles and ray-marched smoke puffs |
| 512 | shadowed volumetric light, screen-space sun shafts and local heat haze |
| 1024 | camera and rigid-object motion blur |
| 2048 | cascaded PCSS soft shadows (single PCF shadow when off) |

Bloom, grading, AO, shafts and motion blur also enable the composer when needed. Existing masks `0`–`15` retain their original meanings.

## Tests

The in-browser self-test reports JSON and changes its title to PASS or FAIL at `/selftest.html`. From the repository root, the deterministic Node suite requires Node 20+ but no downloaded dependencies:

```sh
node site/test/node-test.mjs
npm install --prefix /tmp/valemoor-test jsdom@24
NODE_PATH=/tmp/valemoor-test/node_modules node site/test/dom-smoke.mjs
NODE_PATH=/tmp/valemoor-test/node_modules node --import ./site/test/boot-register.mjs site/test/boot-smoke.mjs
```

Optional real-WebGL checks require Python Playwright and Chromium. They default to SwiftShader software rendering; `--hardware` requests the normal GPU path. Run browser suites sequentially on memory-constrained machines:

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 site/test/browser-smoke.py --extended
python3 site/test/selftest-browser.py --mode assets
python3 site/test/selftest-browser.py --mode background
python3 site/test/selftest-browser.py --mode procedural
python3 site/test/selftest-browser.py --mode procedural --tiers low --ground-off
python3 site/test/hero-browser.py
python3 site/test/asphalt-browser.py
python3 site/test/foliage-browser.py
python3 site/test/horizon-browser.py
python3 site/test/road-clearance-browser.py
python3 site/test/road-markings-browser.py
python3 site/test/road-contact-browser.py
python3 site/test/ground-contact-paired-browser.py
python3 site/test/startup-browser.py
python3 site/test/resource-peak-browser.py --mode assets --tier high --frames 12
```

### Diagnostic guards, not FPS guarantees

The in-page self-test counts main, reflection, shadow, velocity and post passes, including a forced six-face cube capture. M13 uses separate, **raised** guards for distant terrain and detailed cars; passing them does not satisfy the older budgets or establish physical-device performance. Each cell below is draw calls / submitted triangles:

| Active scene | low | mid | high |
|---|---:|---:|---:|
| Procedural car, no distant terrain | 300 / 1.1 M | 350 / 1.5 M | 500 / 3.2 M |
| Procedural car + distant terrain | 325 / 1.4 M | 350 / 1.8 M | 500 / 3.2 M |
| Detailed car | 550 / 2.5 M | 575 / 2.9 M | 900 / 5.3 M |

Material / texture / program guards are 48 / 56 / 56 for procedural cars and 54 / 84 / 72 for detailed cars. Counts are scene-dependent and not equivalent to memory use or a frame-rate target. See [PROGRESS.md](PROGRESS.md) for sampled counts and [UNVERIFIED.md](UNVERIFIED.md) for remaining checks.

## Deploy and layout

`.github/workflows/pages.yml` syntax-checks the game, runs the deterministic Node suite and publishes `site/` to GitHub Pages when `main` changes. Asset paths remain relative for repository subpaths.

- `src/` — game modules; interfaces are in [CONTRACTS.md](CONTRACTS.md).
- `vendor/three/` — vendored three.js 0.188.0 and matching CSM/glTF addons (MIT; `LICENSE-three.txt`).
- `assets/` — locally bundled vehicle models, road/leaf imagery and rock scan with provenance and license notes.
- `test/` — deterministic, DOM, boot and optional real-WebGL tests.
- [PROGRESS.md](PROGRESS.md) and [UNVERIFIED.md](UNVERIFIED.md) — milestone history, approximations and remaining checks.
