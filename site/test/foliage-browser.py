#!/usr/bin/env python3
"""Real-WebGL checks for the optional image-based leaf canopy and shadow fallback.

Run: python3 site/test/foliage-browser.py [--hardware]
SwiftShader is the default and is not a hardware performance benchmark.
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
            pass


def check(condition, label, detail=None):
    if not condition:
        raise AssertionError(f"{label}: {json.dumps(detail)}")
    print("PASS", label, flush=True)


def open_game(browser, base, query, *, blocked=False, size=(480, 270)):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=1)
    page = context.new_page()
    errors, requests = [], []
    if blocked:
        page.route("**/assets/foliage/leaf-cluster.webp", lambda route: route.fulfill(status=404, body="missing leaf atlas"))
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(f"page: {error}"))
    page.on("console", lambda message: errors.append(f"console: {message.text}") if message.type == "error" else None)
    page.goto(f"{base}/?{query}", wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors, requests


def test_pixels(browser, base):
    context, page, errors, requests = open_game(browser, base,
        "q=low&fx=16&audio=0&auto=0&traffic=0&hero=0", size=(640, 360))
    result = page.evaluate("""async()=>{const T=await import('three'),g=window.__game,s=g.props.leafAtlas;
      const status=await s.ready;await g.graphics.asphaltScan.ready;await g.photoscans.ready;g.step(2);
      const canopy=g.props.meshes[1],mat=canopy.material,depth=canopy.customDepthMaterial,tex=mat.map;
      const img=document.createElement('canvas');img.width=img.height=512;const ctx=img.getContext('2d');
      ctx.drawImage(tex.image,0,0);const rgba=ctx.getImageData(0,0,512,512).data;let clear=0,solid=0;
      for(let i=3;i<rgba.length;i+=4){if(rgba[i]<32)clear++;if(rgba[i]>223)solid++;}
      const state={status,size:[tex.image.width,tex.image.height],source:mat.userData.leafSource,
        same:tex===depth.map&&tex===g.props.leafTexture,alpha:mat.alphaTest===depth.alphaTest&&mat.alphaTest>0,
        color:tex.colorSpace===T.SRGBColorSpace,wind:!!mat.userData.wind&&!!depth.userData.wind,clear,solid,depth:g.props.fractal.depth};
      const matrix=new T.Matrix4(),p=new T.Vector3();let near=null,best=Infinity;
      for(let i=0;i<canopy.count;i++){canopy.getMatrixAt(i,matrix);p.setFromMatrixPosition(matrix);
        const d=p.distanceToSquared(new T.Vector3(g.car.x,g.car.y,g.car.z));if(d<best){best=d;near=p.clone();}}
      const cam=g.camera;cam.position.set(near.x+8,near.y+5.5,near.z+12);cam.lookAt(near.x,near.y+4,near.z);
      cam.near=.1;cam.fov=42;cam.updateProjectionMatrix();cam.updateMatrixWorld();const gl=g.renderer.getContext();
      function read(){g.renderer.render(g.scene,cam);const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
      const scanned=read();let disposed=0;tex.addEventListener('dispose',()=>disposed++);s.dispose();const fallback=read();
      let changed=0,delta=0;for(let i=0;i<scanned.length;i+=4){let d=Math.abs(scanned[i]-fallback[i])+Math.abs(scanned[i+1]-fallback[i+1])+Math.abs(scanned[i+2]-fallback[i+2]);if(d>8)changed++;delta+=d;}
      return {...state,changed,delta,disposed,restored:mat.map===depth.map&&mat.map===g.props.leafTexture&&
        !mat.userData.leafSource&&mat.map.name==='valemoor.procedural-leaf-cutout',gl:gl.getError()};}""")
    check(result["status"] == "ready" and result["size"] == [512, 512] and result["source"] == "ambientcg-leafset004" and
          result["same"] and result["alpha"] and result["color"] and result["wind"] and result["clear"] > 50000 and
          result["solid"] > 50000 and result["depth"] == 3 and result["gl"] == 0,
          "low tier: decoded leaf cutout is shared by visible foliage and its wind-shadow material", result)
    check(result["changed"] > 1000 and result["delta"] > 10000 and result["disposed"] == 1 and result["restored"],
          "leaf atlas changes actual tree pixels; disposal restores both fallback materials", result)
    assets = [url for url in requests if "/assets/foliage/" in url]
    check(len(assets) == 1 and not errors, "one local leaf atlas requested without browser errors", {"requests": assets, "errors": errors[:3]})
    context.close()


def test_high(browser, base):
    context, page, errors, _requests = open_game(browser, base,
        "q=high&fx=16&audio=0&auto=0&traffic=0&hero=0", size=(320, 180))
    result = page.evaluate("""async()=>{const g=window.__game,status=await g.props.leafAtlas.ready;
      await g.graphics.asphaltScan.ready;await g.photoscans.ready;g.step(2);
      return {status,depth:g.props.fractal.depth,tips:g.props.fractal.tips,triangles:g.props.meshes[1].geometry.attributes.position.count/3,
        gl:g.renderer.getContext().getError()};}""")
    check(result["status"] == "ready" and result["depth"] == 4 and result["tips"] == 12 and result["triangles"] == 72 and
          result["gl"] == 0 and not errors, "high tier: deeper procedural branches with the image-based cutout", {"result": result, "errors": errors[:3]})
    context.close()


def test_fallback(browser, base):
    context, page, errors, _requests = open_game(browser, base,
        "q=low&fx=16&audio=0&auto=0&traffic=0&hero=0", blocked=True, size=(320, 180))
    result = page.evaluate("""async()=>{const g=window.__game,status=await g.props.leafAtlas.ready;
      await g.graphics.asphaltScan.ready;await g.photoscans.ready;g.step(2);const leaf=g.props.meshes[1];
      return {status,map:leaf.material.map.name,shared:leaf.material.map===leaf.customDepthMaterial.map&&leaf.material.map===g.props.leafTexture,
        fatal:!document.querySelector('#fatal').classList.contains('hidden'),gl:g.renderer.getContext().getError()};}""")
    unexpected = [e for e in errors if "404" not in e and "Failed to load resource" not in e]
    check(result == {"status": "fallback", "map": "valemoor.procedural-leaf-cutout", "shared": True, "fatal": False, "gl": 0} and not unexpected,
          "missing atlas: generated foliage and its matching shadow remain usable", {"result": result, "errors": unexpected[:3]})
    context.close()
    for suffix in ["fx=0", "fx=16&foliage=0"]:
        context, page, errors, requests = open_game(browser, base,
            f"q=low&{suffix}&audio=0&auto=0&traffic=0&hero=0", size=(320, 180))
        result = page.evaluate("""async()=>{const g=window.__game;await g.graphics.asphaltScan?.ready;await g.photoscans?.ready;
          return {scan:!!g.props.leafAtlas,depth:g.props.fractal.depth,gl:g.renderer.getContext().getError()};}""")
        check(not result["scan"] and result["depth"] == 3 and result["gl"] == 0 and
              not any("/assets/foliage/" in url for url in requests) and not errors,
              f"{suffix}: no leaf atlas requested", {"result": result, "errors": errors[:3]})
        context.close()


def test_full_effects(browser, base):
    context, page, errors, _requests = open_game(browser, base,
        "q=low&fx=4095&audio=0&auto=0&traffic=0", size=(320, 180))
    page.wait_for_function("window.__game?.post", timeout=180000)
    result = page.evaluate("""async()=>{const g=window.__game;await g.driver.visualReady;await g.props.leafAtlas.ready;
      await g.graphics.asphaltScan.ready;await g.photoscans.ready;const canopy=g.props.meshes[1];let shadow=false;
      const old=canopy.onBeforeShadow;canopy.onBeforeShadow=(_r,_o,_c,_s,_g,material)=>{
        if(material.map===g.props.leafTexture&&material.alphaTest>0&&material.userData.wind)shadow=true;};
      g.input.simulate('KeyL',true);g.input.simulate('KeyL',false);g.step(3);canopy.onBeforeShadow=old;
      return {hero:g.assembly.kind,road:g.graphics.asphaltScan.status,leaves:g.props.leafAtlas.status,
        csm:g.shadows.csm.shaders.has(canopy.material),shadow,lights:g.headlights.enabled,gl:g.renderer.getContext().getError()};}""")
    check(result == {"hero": "hero", "road": "ready", "leaves": "ready", "csm": True, "shadow": True,
                     "lights": True, "gl": 0} and not errors,
          "full effects: real leaf alpha and wind reach the CSM shadow pass alongside road, vehicle and headlights", {"result": result, "errors": errors[:3]})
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
                test_high(browser, base)
                test_fallback(browser, base)
                test_full_effects(browser, base)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nFOLIAGE BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
