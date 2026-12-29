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

The default is **Automatic**, a conservative recommendation based on available device hints, not a speed benchmark. Open **Pause → Graphics** to choose a preset or tune the settings below. To use a lighter diagnostic configuration try `?q=low&fx=0`; it still loads the selected detailed car and distant terrain. Add `&hero=0` for the procedural car. Actual device performance has not been established.

## Vehicles and world

- **Player fleet:** eight distinct CC BY 4.0 vehicle assets load one at a time for `miravel`, `aeris`, `solace`, `kestrel`, `strada`, `lumen`, `bravado` and `terra`. They have animated wheels, steering, brake calipers and lamps. The four remaining profiles and failed or disabled asset loads use the original procedural cars. Garage swaps preserve the existing fleet IDs and version-1 save format. See [vehicle provenance](assets/vehicles/README.md).
- **Roads and contact:** a banked Catmull–Rom loop and mountain spur have shoulders, kerbs and markings. Road-aware terrain correction reduces road burial. A bounded bank sampler improves player and traffic alignment; away from roads the player blends toward a reconstructed fine terrain surface. This is kinematic visual alignment, not four-wheel force-based suspension. Steep terrain, overlapping roads and different terrain LODs can still produce contact or camera artifacts.
- **Terrain and streaming:** seeded gradient-Perlin noise, thermal erosion and 200 m streamed chunks with distance LOD and 16 m skirts. Optional adaptive distant terrain fills unloaded cells; it is masked under resident chunks and falls back to the earlier fog/streaming path if safe construction fails. Only terrain is chunk-streamed; roads and vegetation are global. Chunk building runs on the main thread and its 6 ms budget is soft.
- **Vegetation:** deterministic Poisson filtering for trees, shrubs and rocks; instanced recursive broadleaf branches and crossed cards, with part of the existing shrub budget placed near roads. With material effects enabled, a locally bundled [ambientCG-derived leaf image](assets/foliage/README.md) is shared by the canopy, shrubs and canopy wind-shadow. Generated foliage is the fallback. Conifers remain stylized stacked cones.
- **Lake and sky:** a road-safe lake has animated water and optional planar reflections, but no buoyancy: cars drive on the bed and can appear submerged. The sky uses analytic scattering and 4/6/9-step cloud raymarching; the environment bake uses cheaper static clouds. Shader fallbacks are retained.
- **Traffic and audio:** lightweight kinematic traffic has approximate bank/grade and a batched set of rotating wheels. Engine, EV, skid and wind sounds are synthesized, not recordings. The attract driver follows a bounded racing-line heuristic; it does not plan overtakes or avoid traffic.

## Graphics settings

In the pause menu, **Graphics** offers Automatic, four presets and Custom. Changing any individual control selects Custom. Scroll to **Apply & reload**: garage/credits are saved and the current position is reset. Settings are stored separately at `localStorage["valemoor.graphics.v1"]`. If storage is blocked, the menu reports the failure and does not reload.

| Preset | Resolution | Textures | Shadows | Road reflection / car probe | AA | Vegetation | View distance | Post |
|---|---|---|---|---|---|---|---|---|
| Performance | 80% | 1K / 4× filtering | single 1K | 50% / 32 px | 2× | low | standard (2,600 m) | light |
| Balanced | 100% | 1K / 4× | single 1.5K | 70% / 64 px | 2× | medium | far (3,600 m) | standard |
| High | 100% | 2K / 8× | cascaded 2K | 90% / 128 px | 4× | high | extended (5,200 m) | full |
| Ultra | 120% | 2K / 16× | cascaded 3K | 100% / 256 px | 4× | ultra | extended (5,200 m) | full |

Resolution is relative to the native viewport; the main buffer is capped at four million pixels, DPR 2.5 and the GPU's size limit. Reflection sizes have additional caps. Filtering, shadow sizes and MSAA use reported device limits, so requested and actual values can differ; individual format/driver combinations remain unverified. Texture settings select the asphalt maps and filtering, not a different resolution for every asset. The panel reports the current buffer and composer samples. Automatic selects from device hints, not measured FPS, and may need manual adjustment. It does not dynamically adapt during play.

## Rendering

- **Materials and lights:** optional locally bundled [Poly Haven Asphalt 04](assets/materials/asphalt_04/README.md) supplies colour, OpenGL normals, roughness and height for UV-only parallax. Texture Low/Medium request 1K maps and High/Ultra request 2K; if any map fails, the procedural road material remains. Generated terrain maps, paint flakes and displaced procedural rocks remain available. `L` toggles two unshadowed, artist-tuned headlight beams.
- **Shadows and AO:** High/Ultra use cascaded PCSS; Performance/Balanced use a single hardware-PCF shadow. GTAO is a depth-derived screen-space approximation applied to final scene colour; it cannot see hidden/off-screen occluders and has no temporal denoiser.
- **Reflections:** mirrored-camera road and lake captures plus a time-sliced six-face cube probe for car paint. The road plane estimates local slope/bank and reuses some still frames; it can still stretch on curves or steep surfaces. Probes may be stale; this is not ray tracing.
- **Effects:** bloom and colour grading include restrained sharpening and reduced grain. Standard adds screen-space AO and atmosphere; Full adds camera/rigid-object motion blur. Parked motion and heat shimmer fade out, and the velocity pass is skipped until the player moves. Depth rejection reduces silhouette bleeding but cannot eliminate all artifacts. Volume light, particles, smoke and these effects remain real-time approximations.

Without floating-point render targets, direct light and sky remain but HDR environment lighting is disabled and post-processing uses 8-bit targets. The GTAO slice math is adapted from [three.js r187 GTAOShader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/shaders/GTAOShader.js) (MIT); planar capture math is adapted from its Reflector.

## Controls

`W`/`↑` throttle · `S`/`↓` brake/reverse · `A`/`D` steer · `Space` handbrake · `Shift` nitro · mouse-drag orbit/look · `C` camera · `L` headlights · `H` HUD · `R` respawn · `Esc` pause and garage. The car drives itself until you provide input, unless autopilot is disabled.

Touch screens get steering, pedals, handbrake, nitro, camera and menu buttons. The view adapts to portrait or landscape. Arrow keys and Space operate focused menu controls instead of driving. Progress uses `localStorage["valemoor.save"]`; headlights use `valemoor.lights`.

## URL flags

| Flag | Effect |
|---|---|
| `?q=high\|mid\|low` | temporary legacy tier/DPR diagnostic; overrides saved graphics, defaults to all effects |
| `?q=auto` | temporarily use the automatic recommendation even if a manual preset is saved |
| `?fx=N` | override the current preset's graphics bitmask with the explicit mask below |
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

Combine effect bits by adding their values. `?fx=0` disables optional effects; for example, `?fx=4087` enables everything except colour grading. An invalid mask falls back to `4095` with a legacy `q=low|mid|high`, otherwise to the selected preset's effects. These URL overrides do not change the saved preference. Applying settings from the menu removes `q` and `fx` from the URL so the new choice takes effect.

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
python3 site/test/graphics-quality-browser.py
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

The in-page self-test counts main, reflection, shadow, velocity and post passes, including a forced six-face cube capture. The legacy low/mid/high diagnostic runs use M13's separate, **raised** guards for distant terrain and detailed cars; passing them does not satisfy older budgets or establish performance for these presets or physical devices. Each cell below is draw calls / submitted triangles:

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
