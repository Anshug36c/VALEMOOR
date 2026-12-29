#!/usr/bin/env python3
"""Real-WebGL regression for the local asphalt maps and procedural fallback.

Run: python3 site/test/asphalt-browser.py [--hardware]
The default SwiftShader run checks correctness, not device performance.
"""
import argparse
import http.server
import json
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def log_message(self, *_args):
        pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass  # a browser context may close while an optional asset streams


def check(condition, label, detail=None):
    if not condition:
        raise AssertionError(f"{label}: {json.dumps(detail)}")
    print("PASS", label, flush=True)


def open_game(browser, base, query, *, blocked=None, size=(480, 270)):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=1)
    page = context.new_page()
    errors, requests = [], []
    if blocked:
        page.route(f"**/assets/materials/asphalt_04/{blocked}",
                   lambda route: route.fulfill(status=404, body="missing map for test"))
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(f"page: {error}"))
    page.on("console", lambda message: errors.append(f"console: {message.text}") if message.type == "error" else None)
    page.goto(f"{base}/?{query}", wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors, requests


def test_pixels(browser, base):
    context, page, errors, requests = open_game(browser, base,
        "q=low&fx=20&audio=0&auto=0&traffic=0&hero=0", size=(640, 360))
    result = page.evaluate("""async()=>{
      const T=await import('three'), g=window.__game, scan=g.graphics.asphaltScan;
      const status=await scan.ready;await g.photoscans.ready;g.step(2);
      const road=g.scene.getObjectByName('road'),m=road.material,u=m.userData.parallax;
      const maps=[m.map,m.normalMap,m.roughnessMap],disposed=[0,0,0];
      maps.forEach((t,i)=>t.addEventListener('dispose',()=>disposed[i]++));
      const state={status,source:m.userData.asphaltSource,size:[m.map.image.width,m.map.image.height],
        repeat:m.map.repeat.x,colors:m.map.colorSpace===T.SRGBColorSpace&&m.normalMap.colorSpace===T.NoColorSpace,
        packed:m.roughnessMap===u.uParallaxHeight.value&&m.roughnessMap.colorSpace===T.NoColorSpace};
      const c=g.car,cam=g.camera,fx=Math.cos(c.heading),fz=Math.sin(c.heading);
      cam.position.set(c.x-fx*5,c.y+2.5,c.z-fz*5);cam.lookAt(c.x+fx*8,c.y+.15,c.z+fz*8);
      cam.near=.1;cam.updateProjectionMatrix();cam.updateMatrixWorld();g.assembly.group.visible=false;
      const gl=g.renderer.getContext();function read(){g.renderer.render(g.scene,cam);
        const ar=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,ar);return ar;}
      const scanned=read();scan.dispose();const procedural=read();let changed=0,delta=0;
      for(let i=0;i<scanned.length;i+=4){let d=Math.abs(scanned[i]-procedural[i])+Math.abs(scanned[i+1]-procedural[i+1])+Math.abs(scanned[i+2]-procedural[i+2]);if(d>8)changed++;delta+=d;}
      return {...state,changed,delta,disposed,restored:m.map===g.graphics.asphaltMaps.color&&
        m.normalMap===g.graphics.asphaltMaps.normal&&m.roughnessMap===g.graphics.asphaltMaps.roughness&&
        u.uParallaxHeight.value===g.graphics.asphaltMaps.height&&!m.userData.asphaltSource,gl:gl.getError()};
    }""")
    check(result["status"] == "ready" and result["source"] == "polyhaven-asphalt-04" and result["size"] == [1024, 1024] and
          abs(result["repeat"] - 12 / 4.04) < 1e-8 and result["colors"] and result["packed"] and result["gl"] == 0,
          "low tier: 1K local PBR maps, world scale, color spaces and packed channels", result)
    check(result["changed"] > 1000 and result["delta"] > 10000 and result["restored"] and result["disposed"] == [1, 1, 1],
          "scanned road changes actual pixels; disposal restores the procedural road", result)
    assets = [url for url in requests if "/assets/materials/asphalt_04/" in url]
    check(len(assets) == 3 and all("-1k.webp" in url for url in assets) and not errors,
          "low tier requests exactly its three local maps without browser errors", {"requests": assets, "errors": errors[:3]})
    context.close()


def test_tiers(browser, base):
    for tier, size in [("mid", 1024), ("high", 2048)]:
        context, page, errors, requests = open_game(browser, base,
            f"q={tier}&fx=16&audio=0&auto=0&traffic=0&hero=0", size=(320, 180))
        result = page.evaluate("""async()=>{const g=window.__game,s=g.graphics.asphaltScan,status=await s.ready;g.step(2);
          const m=g.scene.getObjectByName('road').material;return {status,size:m.map.image.width,
            source:m.userData.asphaltSource,gl:g.renderer.getContext().getError()};}""")
        check(result == {"status": "ready", "size": size, "source": "polyhaven-asphalt-04", "gl": 0} and not errors,
              f"{tier} tier: correct texture resolution and real WebGL", {"result": result, "errors": errors[:3]})
        context.close()


def test_missing_and_disabled(browser, base):
    context, page, errors, _requests = open_game(browser, base,
        "q=low&fx=16&audio=0&auto=0&traffic=0&hero=0", blocked="height-roughness-1k.webp", size=(320, 180))
    result = page.evaluate("""async()=>{const g=window.__game,s=g.graphics.asphaltScan,status=await s.ready;g.step(2);
      const m=g.scene.getObjectByName('road').material;return {status,source:m.userData.asphaltSource||'procedural',
        complete:m.map===g.graphics.asphaltMaps.color&&m.normalMap===g.graphics.asphaltMaps.normal&&
          m.roughnessMap===g.graphics.asphaltMaps.roughness&&m.userData.parallax.uParallaxHeight.value===g.graphics.asphaltMaps.height,
        fatal:!document.querySelector('#fatal').classList.contains('hidden'),gl:g.renderer.getContext().getError()};}""")
    unexpected = [e for e in errors if "404" not in e and "Failed to load resource" not in e]
    check(result == {"status": "fallback", "source": "procedural", "complete": True, "fatal": False, "gl": 0} and not unexpected,
          "missing map: complete procedural fallback stays usable without a fatal error", {"result": result, "errors": unexpected[:3]})
    context.close()
    for suffix in ["fx=0", "fx=16&asphalt=0"]:
        context, page, errors, requests = open_game(browser, base,
            f"q=low&{suffix}&audio=0&auto=0&traffic=0&hero=0", size=(320, 180))
        result = page.evaluate("""()=>({scan:!!window.__game.graphics.asphaltScan,gl:window.__game.renderer.getContext().getError()})""")
        check(not result["scan"] and result["gl"] == 0 and not any("/assets/materials/asphalt_04/" in url for url in requests) and not errors,
              f"{suffix}: no scan requested", {"result": result, "errors": errors[:3]})
        context.close()


def test_full_effects(browser, base):
    context, page, errors, _requests = open_game(browser, base,
        "q=low&fx=4095&audio=0&auto=0&traffic=0", size=(320, 180))
    page.wait_for_function("window.__game?.post", timeout=180000)
    result = page.evaluate("""async()=>{const g=window.__game;await g.driver.visualReady;await g.graphics.asphaltScan.ready;
      await g.photoscans.ready;g.input.simulate('KeyL',true);g.input.simulate('KeyL',false);g.step(3);
      const m=g.scene.getObjectByName('road').material;return {hero:g.assembly.kind,scan:g.graphics.asphaltScan.status,
        csm:g.shadows.csm.shaders.has(m),parallax:!!m.userData.parallax,reflection:!!g.graphics.reflection,
        lights:g.headlights.enabled,gl:g.renderer.getContext().getError()};}""")
    check(result == {"hero": "hero", "scan": "ready", "csm": True, "parallax": True, "reflection": True,
                     "lights": True, "gl": 0} and not errors,
          "full effects: scan, detailed vehicle, headlights, CSM, parallax and reflection coexist", {"result": result, "errors": errors[:3]})
    context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--hardware", action="store_true")
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        with sync_playwright() as p:
            flags = ["--disable-dev-shm-usage"]
            if not args.hardware:
                flags += ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
            browser = p.chromium.launch(headless=True, args=flags)
            try:
                test_pixels(browser, base)
                test_tiers(browser, base)
                test_missing_and_disabled(browser, base)
                test_full_effects(browser, base)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nASPHALT BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
