#!/usr/bin/env python3
"""Optional real-WebGL integration test; requires Python Playwright + Chromium.

Run from the repository root:
  python3 -m pip install playwright
  python3 -m playwright install chromium
  python3 site/test/browser-smoke.py --extended

The default uses Chromium's SwiftShader so it also runs without a GPU. Pass
--hardware to request the normal GPU path. This serves only local game files.
"""
import argparse
import http.server
import json
import math
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1]
BLOOM, POST, WET, GRADE = 1, 2, 4, 8
MATERIALS, AO, REFLECTION, SSS = 16, 32, 64, 128
PARTICLES, VOLUMETRIC, MOTION, SOFT_SHADOWS = 256, 512, 1024, 2048
ALL_FX = 4095
NEEDS_POST = BLOOM | POST | GRADE | AO | VOLUMETRIC | MOTION


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def log_message(self, *_args):
        pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass


def check(condition, label):
    if not condition:
        raise AssertionError(label)
    print("PASS", label, flush=True)


def create_page(browser, base, tier, mask, *, no_float=False, missing_scan=False, size=(480, 270)):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    if missing_scan:
        page.route("**/assets/photoscans/*.glb", lambda route: route.fulfill(status=404, body="test missing scan"))
    if no_float:
        page.add_init_script("""(() => {
          const original = WebGL2RenderingContext.prototype.getExtension;
          WebGL2RenderingContext.prototype.getExtension = function(name) {
            return name === 'EXT_color_buffer_float' ? null : original.call(this, name);
          };
        })();""")

    def console(message):
        if message.type == "error" or (message.type == "warning" and
                                       ("shader disabled:" in message.text or "post FX unavailable:" in message.text)):
            errors.append(f"{message.type}: {message.text}")

    page.on("console", console)
    page.on("pageerror", lambda error: errors.append(f"page: {error}"))
    # Isolate the established effect-mask tests from asynchronous hero swaps;
    # hero-browser.py exercises detailed GLBs and their integration separately.
    page.goto(f"{base}/?q={tier}&fx={mask}&audio=0&auto=0&traffic=0&hero=0&asphalt=0&foliage=0&horizon=0", wait_until="domcontentloaded")
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    if mask & NEEDS_POST:
        page.wait_for_function("window.__game?.post", timeout=180000)
    page.evaluate("() => { window.__game.loop.stop(); window.__game.step(2); }")
    return context, page, errors


def inspect_page(page):
    return page.evaluate("""() => {
      const g = window.__game, gl = g.renderer.getContext(), road = g.scene.getObjectByName('road');
      return {
        tier: g.tier, mask: g.fxBits, glError: gl.getError(), floatTargets: g.sky.hdrSupported,
        env: !!g.sky.envTexture, shadow: g.renderer.shadowMap.type,
        maps: !!(road.material.map && road.material.normalMap && road.material.roughnessMap && g.graphics.terrainMaps),
        wet: road.material.roughness < 0.4, reflection: !!g.graphics.reflection,
        scattering: !!g.props.meshes[1].material.userData.scattering,
        particles: !!g.graphics.particles, post: g.post?.info || null,
        depth: !!g.post?.screen?.pass.uniforms.tDepth.value,
        clouds: g.sky.cloudMode, water: g.water.mode, wind: !!g.props.meshes[1].material.userData.wind,
        splat: !!g.terrainMat.userData.splat, lakes: g.lakes.length,
        csm: g.shadows.mode === 'csm' && g.shadows.cascades >= 2,
        parallax: !!road.material.userData.parallax,
        paint: !!g.assembly.materials.paintMat.userData.flake,
        smoke: !!g.graphics.smoke, cube: !!g.graphics.carReflection,
        objectMotion: !!g.post?.objectMotion, photoscan: !!g.photoscans,
        fractal: g.props.fractal.depth >= 3 && g.props.fractal.segments > g.props.fractal.tips,
        alphaMask: !!g.props.meshes[1].material.map && g.props.meshes[1].material.alphaTest > 0,
        displaced: !!g.props.meshes[5].material.displacementMap,
        flowMap: !!g.graphics.particles?.flow?.map,
        lakeReflection: !!g.graphics.lakeReflection, shadowFilter: g.shadows.filter,
        volumeMaps: g.post?.screen?.pass.uniforms.uVolumeShadowCount.value || 0,
        compareSampler: !!g.post?.screen?.pass.material.defines.VM_SHADOW_COMPARE,
      };
    }""")


def check_mask(state, tier, mask, *, no_float=False):
    prefix = f"{tier} mask {mask}"
    check(state["tier"] == tier and state["mask"] == mask and state["glError"] == 0, prefix + ": boot + WebGL")
    check(state["maps"] == bool(mask & MATERIALS) and state["wet"] == bool(mask & WET), prefix + ": materials")
    check(state["reflection"] == bool(mask & REFLECTION), prefix + ": reflection switch")
    check(state["scattering"] == bool(mask & SSS) and state["particles"] == bool(mask & PARTICLES), prefix + ": foliage / particles")
    check(bool(state["post"]) == bool(mask & NEEDS_POST), prefix + ": composer switch")
    if state["post"]:
        for bit, key in [(BLOOM, "bloom"), (GRADE, "grade"), (AO, "ao"), (VOLUMETRIC, "volumetric"), (MOTION, "motion")]:
            check(state["post"][key] == bool(mask & bit), prefix + f": {key} switch")
        check(state["post"]["samples"] == (0 if tier == "low" else 4), prefix + ": MSAA selection")
        check(state["post"]["hdr"] == (not no_float), prefix + ": HDR target selection")
        if mask & (AO | VOLUMETRIC | MOTION):
            check(state["depth"], prefix + ": scene depth bound")
    check(state["floatTargets"] == (not no_float) and state["env"] == (not no_float), prefix + ": environment fallback")
    check(state["clouds"] == "volume" and state["water"] == "shader" and state["wind"] and state["lakes"] > 0,
          prefix + ": volumetric clouds, lake shader and wind")
    check(state["splat"] == bool(mask & MATERIALS), prefix + ": splat material switch")
    check(state["csm"] == bool(mask & SOFT_SHADOWS), prefix + ": cascaded shadow switch")
    check(state["parallax"] == bool(mask & MATERIALS) and state["paint"] == bool(mask & MATERIALS) and
          state["photoscan"] == bool(mask & MATERIALS), prefix + ": advanced material / photoscan switches")
    check(state["smoke"] == bool(mask & PARTICLES) and state["cube"] == bool(mask & REFLECTION) and
          state["objectMotion"] == bool(mask & MOTION), prefix + ": smoke / cube / object velocity switches")
    expected_shadow = 0 if mask & SOFT_SHADOWS else 1
    check(state["shadow"] == expected_shadow, prefix + ": shadow fallback")
    check(state["fractal"] and state["alphaMask"], prefix + ": fractal branches and masked foliage")
    check(state["displaced"] == bool(mask & MATERIALS) and state["flowMap"] == bool(mask & PARTICLES),
          prefix + ": vertex displacement and flow advection switches")
    check(state["lakeReflection"] == bool(mask & REFLECTION) and
          state["shadowFilter"] == ("pcss" if mask & SOFT_SHADOWS else "pcf"),
          prefix + ": lake planar reflection and shadow filter")
    if mask & AO:
        check(state["post"]["gtao"], prefix + ": GTAO active")
    if mask & VOLUMETRIC:
        check(state["post"]["shadowedVolume"] and state["volumeMaps"] > 0 and
              state["compareSampler"] == (not bool(mask & SOFT_SHADOWS)),
              prefix + ": volumetric shadow-map sampling mode")


# Toggle each effect on one stationary frame and read the actual GL framebuffer.
# A backlit probe sphere makes the foliage-transmission test deterministic.
PIXEL_TEST = """async () => {
  const T = await import('three'), g = window.__game, gl = g.renderer.getContext();
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, u = g.post.screen.pass.uniforms;
  const pos = g.camera.position.clone(), quat = g.camera.quaternion.clone();
  const originalSpeed = g.car.speed, originalHeat = u.uHeatStrength.value;
  g.car.speed = 25; u.uHeatStrength.value = 0; // motion tests represent a moving vehicle
  const shot = () => {
    g.post.render(() => g.graphics.renderReflection(g.car));
    const a = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
    return a;
  };
  const diff = (a, b) => {
    let pixels = 0, sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (d > 2) pixels++;
      sum += d;
    }
    return { pixels, mean: sum / (w * h * 3) };
  };
  u.uRays.value = u.uMotion.value = u.uAo.value = 0;
  const noAo = shot(); u.uAo.value = 1; const ao = diff(noAo, shot());
  u.uAo.value = 0;
  const r = g.graphics.reflection.uniforms;
  r.uRoadReflectionStrength.value = 0; const noReflection = shot();
  r.uRoadReflectionStrength.value = 0.28; const reflection = diff(noReflection, shot());
  const road = g.scene.getObjectByName('road').material;
  road.normalScale.set(0, 0); const noNormal = shot();
  road.normalScale.set(0.28, 0.28); const normal = diff(noNormal, shot());
  g.camera.position.copy(pos); g.camera.lookAt(pos.clone().addScaledVector(g.sky.sunDir, 300));
  u.uRays.value = 0; const noRays = shot(); const sunVisibility = u.uSunVisibility.value;
  u.uRays.value = 1; const rays = diff(noRays, shot());
  g.camera.position.copy(pos); g.camera.quaternion.copy(quat);
  u.uRays.value = 0; u.uMotion.value = 0; shot();
  g.camera.position.x += 0.9; u.uMotion.value = 1; const blur = shot();
  g.camera.position.copy(pos); g.camera.quaternion.copy(quat); u.uMotion.value = 0; shot();
  g.camera.position.x += 0.9; const motion = diff(blur, shot());
  const leaf = g.props.meshes[1].material;
  const probe = new T.Mesh(new T.SphereGeometry(1.8, 32, 16), leaf);
  probe.position.set(g.car.x, g.car.y + 8, g.car.z); g.scene.add(probe);
  g.camera.position.copy(probe.position).addScaledVector(g.sky.sunDir, -7); g.camera.lookAt(probe.position);
  leaf.userData.scattering.uScatterStrength.value = 0; const noSss = shot();
  leaf.userData.scattering.uScatterStrength.value = 0.32; const sss = diff(noSss, shot());
  g.scene.remove(probe); probe.geometry.dispose();
  // PMREM is a floating-point cubemap in the vendored three.js. Read all faces
  // to verify that the procedural sun really survives the bake above 1.0.
  const tex = g.sky.envTexture, texGL = g.renderer.properties.get(tex).__webglTexture;
  const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING), fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const ew = tex.image[0].width, eh = tex.image[0].height;
  let maxHdr = 0, complete = true, readErrors = 0;
  for (let face = 0; face < 6; face++) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, texGL, 0);
    complete = complete && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    const p = new Float32Array(ew * eh * 4);
    gl.readPixels(0, 0, ew, eh, gl.RGBA, gl.FLOAT, p);
    readErrors += gl.getError();
    for (let i = 0; i < p.length; i += 4) maxHdr = Math.max(maxHdr, p[i], p[i + 1], p[i + 2]);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, previous); gl.deleteFramebuffer(fb);
  g.camera.position.copy(pos); g.camera.quaternion.copy(quat);
  g.car.speed = originalSpeed; u.uHeatStrength.value = originalHeat;
  u.uAo.value = u.uRays.value = u.uMotion.value = 1;
  return { ao, reflection, normal, rays, sunVisibility, motion, sss, maxHdr, complete, readErrors, glError: gl.getError() };
}"""


def test_pixels(page):
    result = page.evaluate(PIXEL_TEST)
    for effect in ["ao", "reflection", "normal", "rays", "motion", "sss"]:
        check(result[effect]["pixels"] > 100 and result[effect]["mean"] > 0.01,
              f"{effect} changes rendered pixels ({result[effect]['pixels']})")
    check(result["sunVisibility"] > 0.9, "sun shafts respond to view direction")
    check(result["complete"] and result["readErrors"] == 0 and result["glError"] == 0, "HDR cubemap framebuffer is complete")
    check(math.isfinite(result["maxHdr"]) and result["maxHdr"] > 1.0, f"baked sky retains HDR radiance ({result['maxHdr']:.2f})")
    return result


# Compare real framebuffer pixels, not merely shader strings or object names.
WORLD_TEST = """async () => {
  const T = await import('three'), g = window.__game, gl = g.renderer.getContext();
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const shot = () => {
    g.sky.follow(g.camera.position);
    g.water.update(0, g.camera.position);
    g.renderer.setRenderTarget(null);
    g.renderer.render(g.scene, g.camera);
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  const diff = (a, b) => {
    let pixels = 0, sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (d > 2) pixels++;
      sum += d;
    }
    return { pixels, mean: sum / (w * h * 3) };
  };
  const previousShadow = g.renderer.shadowMap.autoUpdate;
  g.renderer.shadowMap.autoUpdate = false;
  const sky = g.sky.uniforms, oldSun = g.sky.sunDir.clone();
  g.camera.position.set(g.car.x, g.car.y + 12, g.car.z);
  g.camera.lookAt(g.car.x + 20, g.car.y + 110, g.car.z + 25);
  sky.uCloudCover.value = 0; const noCloud = shot();
  sky.uCloudCover.value = 1; const cloud = diff(noCloud, shot());
  sky.uCloudCover.value = 0;
  g.sky.sunDir.set(0.1, 0.45, -0.88).normalize(); const firstAtmosphere = shot();
  g.sky.sunDir.set(-0.7, 0.68, 0.2).normalize(); const atmosphere = diff(firstAtmosphere, shot());
  g.sky.sunDir.copy(oldSun); sky.uCloudCover.value = 1;

  const lake = g.lakes[0];
  g.chunks.update(lake.x, lake.z, 1500);
  g.camera.position.set(lake.x + 190, lake.y + 85, lake.z + 170);
  g.camera.lookAt(lake.x, lake.y, lake.z);
  const lakeMesh = g.water.meshes[0];
  lakeMesh.visible = false; const noWater = shot();
  lakeMesh.visible = true; g.water.uniforms.time.value = 0; const water0 = shot();
  const water = diff(noWater, water0);
  g.water.uniforms.time.value = 14; const waves = diff(water0, shot());
  const splatU = g.terrainMat.userData.splat;
  splatU.uSplatStrength.value = 0; const noSplat = shot();
  splatU.uSplatStrength.value = 1; const splat = diff(noSplat, shot());

  const matrix = new T.Matrix4(), tree = new T.Vector3(), rotation = new T.Quaternion(), scale = new T.Vector3();
  g.props.meshes[1].getMatrixAt(0, matrix); matrix.decompose(tree, rotation, scale);
  g.chunks.update(tree.x, tree.z, 1500);
  g.camera.position.set(tree.x + 8 * scale.x, tree.y + 5 * scale.y, tree.z + 10 * scale.z);
  g.camera.lookAt(tree.x, tree.y + 3.8 * scale.y, tree.z);
  const windU = g.props.wind.uniforms, oldStrength = windU.uWindStrength.value;
  windU.uWindTime.value = 4.2; windU.uWindStrength.value = 0; const noWind = shot();
  windU.uWindStrength.value = 1.2; const wind = diff(noWind, shot());
  windU.uWindStrength.value = oldStrength;

  const t0 = [g.water.uniforms.time.value, windU.uWindTime.value, sky.uTime.value];
  g.tick(2);
  const clocks = [g.water.uniforms.time.value > t0[0], windU.uWindTime.value > t0[1], sky.uTime.value > t0[2]];
  g.camState.mode = 'free'; g.camState.pos.set(1800, 100, -1900); g.tick(1);
  const s = g.chunks.stats();
  const stream = { x: s.centerX, z: s.centerZ, expectedX: Math.floor(g.camState.pos.x / 200),
    expectedZ: Math.floor(g.camState.pos.z / 200), playerX: Math.floor(g.car.x / 200) };
  g.renderer.shadowMap.autoUpdate = previousShadow;
  return { cloud, atmosphere, water, waves, splat, wind, clocks, stream,
    waterMode: g.water.mode, cloudMode: g.sky.cloudMode, gl: gl.getError() };
}"""


def test_procedural_world(page):
    result = page.evaluate(WORLD_TEST)
    for effect in ["cloud", "atmosphere", "water", "waves", "splat", "wind"]:
        check(result[effect]["pixels"] > 100 and result[effect]["mean"] > 0.01,
              f"{effect} changes rendered pixels ({result[effect]['pixels']})")
    check(all(result["clocks"]), "water, wind and cloud clocks advance")
    stream = result["stream"]
    check(stream["x"] == stream["expectedX"] and stream["z"] == stream["expectedZ"] and
          stream["x"] != stream["playerX"], "free-fly streams terrain around the camera, not the parked car")
    check(result["waterMode"] == "shader" and result["cloudMode"] == "volume" and result["gl"] == 0,
          "procedural shaders render without WebGL errors")


# New effects are verified in the live framebuffer, not only by shader names.
# The controlled probes use a stationary camera for the per-object blur test.
def test_advanced_graphics(page):
    page.set_viewport_size({"width": 320, "height": 180})
    page.wait_for_function("Math.abs(window.__game.camera.aspect - 16 / 9) < 0.001", timeout=30000)
    result = page.evaluate((SITE / "test" / "advanced-webgl.js").read_text())
    for effect in ["parallax", "flake", "csm", "smoke", "photo", "heat", "objectBlur"]:
        # Heat is intentionally confined to a much smaller exhaust region.
        min_pixels, min_mean = (25, 0.001) if effect in ("flake", "heat") else (100, 0.01)
        check(result[effect]["pixels"] > min_pixels and result[effect]["mean"] > min_mean,
              f"{effect} changes rendered pixels ({result[effect]['pixels']})")
    check(result["smokeActive"] > 0, "volumetric smoke emits ray-marched puffs")
    check(result["heatVisibility"] == 1, "heat shimmer projects into the camera view")
    check(result["velocityPixels"] > 100 and result["movingPixels"] > 100,
          "stationary-camera object motion produces nonzero per-pixel velocity")
    check(result["cubeCycles"] >= 1 and result["cubeAssigned"], "dynamic cube reflections reach car paint")
    check(result["gl"] == 0, "advanced effects render without WebGL errors")
    return result


def test_realism_graphics(page):
    page.set_viewport_size({"width": 320, "height": 180})
    page.wait_for_function("Math.abs(window.__game.camera.aspect - 16 / 9) < 0.001", timeout=30000)
    result = page.evaluate((SITE / "test" / "realism-webgl.js").read_text())
    for effect in ["pcss", "displacement", "alpha", "lake", "volume", "volumeShadow", "emission", "bloom"]:
        check(result[effect]["pixels"] > 100 and result[effect]["mean"] > 0.005,
              f"{effect} changes rendered pixels ({result[effect]['pixels']})")
    check(result["gtao"]["pixels"] > 100 and result["contactMid"] > 50 and
          result["planeMid"] < result["contactMid"] / 2 and result["aoBright"] < result["aoDark"] / 10 + 10,
          f"GTAO darkens a contact region without darkening the flat center ({result['contactMid']} vs {result['planeMid']})")
    check(result["baseline"]["pixels"] == 0, "stationary comparison has no background frame drift")
    check(result["rockShadow"] and result["leafShadow"], "shadow depth uses the same displacement and leaf alpha/wind")
    check(result["lakeCaptures"] > 0 and result["volumeMapCount"] >= 2,
          "lake reflection captures the scene and volume reads cascaded maps")
    check(result["gl"] == 0, "M12 effects render without WebGL errors")
    return result


def test_single_shadow_volume(page):
    result = page.evaluate("""async () => {
      const T=await import('three'), g=window.__game, gl=g.renderer.getContext(), u=g.post.screen.pass.uniforms;
      const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
      const read=()=>{g.post.render();const p=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
      const diff=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4)
        if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>2)n++;return n;};
      u.uRays.value=0;u.uHeatStrength.value=0;u.uVolumeStrength.value=0;const a=read();
      u.uVolumeStrength.value=0.65;const changed=diff(a,read());
      const oldPos=g.camera.position.clone(), oldQuat=g.camera.quaternion.clone();
      const cam=new T.Vector3(g.car.x,g.car.y+25,g.car.z), sun=g.sky.sunDir.clone().normalize();
      const back=new T.Vector3(-sun.x,0,-sun.z).normalize();
      g.camera.position.copy(cam);g.camera.lookAt(cam.clone().addScaledVector(back,100));
      g.camera.updateMatrixWorld();g.sky.follow(cam);
      const mat=new T.MeshStandardMaterial({color:0x444444}), box=new T.Mesh(new T.BoxGeometry(30,30,30),mat);
      box.position.copy(cam).addScaledVector(sun,45);box.castShadow=true;g.scene.add(box);
      g.shadows.follow(new T.Vector3(g.car.x,g.car.y,g.car.z));
      u.uVolumeShadowStrength.value=0;const unshadowed=read();u.uVolumeShadowStrength.value=1;
      const shadowChanged=diff(unshadowed,read());
      g.scene.remove(box);box.geometry.dispose();mat.dispose();
      g.camera.position.copy(oldPos);g.camera.quaternion.copy(oldQuat);g.sky.follow(oldPos);
      return {changed, shadowChanged, count:u.uVolumeShadowCount.value,
        compare:g.post.screen.pass.material.defines.VM_SHADOW_COMPARE, gl:gl.getError()};
    }""")
    check(result["changed"] > 100 and result["shadowChanged"] > 100 and result["count"] == 1 and
          result["compare"] == 1 and result["gl"] == 0,
          "volumetric lighting samples a single hardware-PCF shadow map")


def test_drive_and_resize(page):
    driven = page.evaluate("""() => {
      const g = window.__game, x = g.car.x, z = g.car.z;
      g.input.simulate('KeyW', true); g.tick(180); g.input.simulate('KeyW', false); g.step(1);
      return {distance: Math.hypot(g.car.x - x, g.car.z - z), speed: g.car.speed,
        particles: g.graphics.particles.active, gl: g.renderer.getContext().getError()};
    }""")
    check(driven["distance"] > 2 and driven["speed"] > 2, "keyboard driving advances the car")
    check(driven["particles"] > 0 and driven["gl"] == 0, "driving emits visible-pipeline tyre particles")
    page.set_viewport_size({"width": 360, "height": 240})
    page.wait_for_function("Math.abs(window.__game.camera.aspect - 1.5) < 0.001", timeout=30000)
    resized = page.evaluate("""() => {
      const g = window.__game; g.step(1);
      const u = g.post.screen.pass.uniforms.uResolution.value, r = g.graphics.reflection.target;
      const v = g.post.objectMotion.target, lake = g.graphics.lakeReflection.target;
      return {aspect: g.camera.aspect, screen: [u.x, u.y], reflection: [r.width, r.height],
        lake: [lake.width, lake.height], velocity: [v.width, v.height], gl: g.renderer.getContext().getError()};
    }""")
    check(abs(resized["aspect"] - 1.5) < 0.001 and resized["screen"] == [360, 240], "camera and post FX resize")
    check(resized["reflection"] == [360, 240] and resized["lake"] == [144, 96] and
          resized["velocity"] == [360, 240] and resized["gl"] == 0,
          "road/lake planar reflections and object velocity targets resize")


def test_garage_materials(page):
    result = page.evaluate("""async () => {
      const g = window.__game, { FLEET } = await import('./src/vehicle/fleet.js');
      const old = g.assembly.materials.paintMat, previous = g.profile.id;
      const next = FLEET.find(p => p.id !== previous);
      g.driver.setProfile(next.id); g.step(2);
      g.car.speed = 20; g.post.render(); // velocity pass is intentionally skipped while parked
      const paint = g.assembly.materials.paintMat;
      return {changed: g.profile.id !== previous, oldRemoved: !g.shadows.csm.shaders.has(old),
        csm: g.shadows.csm.shaders.has(paint), flake: !!paint.userData.flake,
        environment: paint.envMap === g.graphics.carReflection.target.texture,
        velocityMeshes: g.post.objectMotion.meshCount, gl: g.renderer.getContext().getError()};
    }""")
    check(result["changed"] and result["oldRemoved"] and result["csm"] and result["flake"] and
          result["environment"] and result["velocityMeshes"] > 0 and result["gl"] == 0,
          "garage swaps preserve CSM, clearcoat, dynamic environment and object velocity")


def test_missing_photoscan(browser, base):
    context, page, errors = create_page(browser, base, "low", MATERIALS, missing_scan=True, size=(320, 180))
    result = page.evaluate("""async () => {
      const g = window.__game; await g.photoscans.ready; g.step(1);
      return {status: g.photoscans.status, rocks: g.props.counts.rocks,
        displaced: !!g.props.meshes[5].material.displacementMap,
        loadingHidden: document.querySelector('#loading').classList.contains('hidden'),
        gl: g.renderer.getContext().getError()};
    }""")
    check(result["status"] == "fallback" and result["rocks"] > 0 and result["displaced"] and result["loadingHidden"] and result["gl"] == 0,
          "missing photoscan falls back to procedural rocks without breaking the game")
    unexpected = [error for error in errors if "404" not in error]
    check(not unexpected, f"missing scan: only the expected HTTP failure: {unexpected[:2]}")
    context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--extended", action="store_true", help="also exercise every individual feature mask")
    parser.add_argument("--hardware", action="store_true", help="use Chromium's normal GPU selection rather than SwiftShader")
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        with sync_playwright() as p:
            chromium_args = ["--disable-dev-shm-usage"]
            if not args.hardware:
                chromium_args += ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
            browser = p.chromium.launch(headless=True, args=chromium_args)
            try:
                for tier, mask, no_float in [("low", ALL_FX, False), ("mid", ALL_FX, False),
                                              ("low", 0, False), ("low", ALL_FX, True)]:
                    context, page, errors = create_page(browser, base, tier, mask, no_float=no_float)
                    state = inspect_page(page)
                    check_mask(state, tier, mask, no_float=no_float)
                    if tier == "low" and mask == ALL_FX and not no_float:
                        test_pixels(page)
                        test_drive_and_resize(page)
                        test_procedural_world(page)
                        test_advanced_graphics(page)
                        test_realism_graphics(page)
                        test_garage_materials(page)
                    if tier == "mid" and mask == ALL_FX:
                        result = page.evaluate(PIXEL_TEST)
                        check(result["ao"]["pixels"] > 100 and result["glError"] == 0, "AO reads depth from the 4x-MSAA target")
                    check(not errors, f"{tier} mask {mask}: no console/page errors: {errors[:2]}")
                    context.close()
                if args.extended:
                    test_missing_photoscan(browser, base)
                    for mask in [BLOOM, POST, WET, GRADE, MATERIALS, AO, REFLECTION, SSS, PARTICLES, VOLUMETRIC, MOTION, SOFT_SHADOWS]:
                        context, page, errors = create_page(browser, base, "low", mask, size=(320, 180))
                        check_mask(inspect_page(page), "low", mask)
                        if mask == VOLUMETRIC:
                            test_single_shadow_volume(page)
                        check(not errors, f"mask {mask}: no console/page errors: {errors[:2]}")
                        context.close()
                # Release accumulated WebGL contexts before the heavier asset
                # selftests, especially when running SwiftShader in small CI VMs.
                browser.close()
                browser = p.chromium.launch(headless=True, args=chromium_args)
                for tier in ["low", "mid", "high"]:
                    context = browser.new_context(viewport={"width": 320, "height": 180})
                    try:
                        page = context.new_page()
                        page.goto(f"{base}/selftest.html?q={tier}&fx=4095&audio=0",
                                  wait_until="domcontentloaded", timeout=90000)
                        page.wait_for_function("window.__SELFTEST_RESULT__", timeout=240000)
                        result = page.evaluate("window.__SELFTEST_RESULT__")
                        check(result["pass"], f"{tier} browser selftest: " + json.dumps([r for r in result["results"] if not r["pass"]]))
                    finally:
                        context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nBROWSER SMOKE: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
