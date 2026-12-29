#!/usr/bin/env python3
"""Real-WebGL checks for streamed/background terrain and road alignment.

Run: python3 site/test/horizon-browser.py [--hardware]
SwiftShader verifies correctness, not physical-device performance.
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


def open_game(browser, base, query, size=(640, 360), fail_horizon=False):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(f"page: {error}"))
    page.on("console", lambda msg: errors.append(f"console: {msg.text}") if msg.type == "error" else None)
    if fail_horizon:
        page.route("**/src/world/horizon.js", lambda route: route.fulfill(
            status=200, content_type="application/javascript",
            body="export function createHorizon() { throw new Error('forced background failure'); }"))
    page.goto(f"{base}/?{query}", wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors


def test_streaming_and_road(browser, base):
    context, page, errors = open_game(browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0&hero=0")
    result = page.evaluate("""async()=>{const T=await import('three'),g=window.__game;g.step(2);
      const m=g.horizon.mesh,cam=g.camera,c=g.car,gl=g.renderer.getContext(),fx=Math.cos(c.heading),fz=Math.sin(c.heading);
      cam.position.set(c.x-fx*5,c.y+2.5,c.z-fz*5);cam.lookAt(c.x+fx*8,c.y+.15,c.z+fz*8);
      cam.near=.1;cam.far=5200;cam.updateProjectionMatrix();cam.updateMatrixWorld();g.sky.follow(cam.position);
      g.assembly.group.visible=false;
      function read(on){m.visible=on;g.renderer.render(g.scene,cam);const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
      function diff(a,b){let changed=0;for(let i=0;i<a.length;i+=4){let d=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);if(d>8)changed++;}return changed;}
      const far=diff(read(true),read(false));
      cam.position.set(c.x,c.y+80,c.z);cam.lookAt(c.x,c.y,c.z);cam.far=300;
      cam.updateProjectionMatrix();cam.updateMatrixWorld();g.sky.follow(cam.position);
      const near=diff(read(true),read(false));m.visible=true;
      function checkMask(){const data=g.horizon.mask.image.data,keys=new Set(g.chunks.keys());let mismatches=0,count=0;
        for(let z=-15;z<15;z++)for(let x=-15;x<15;x++){const on=data[((z+15)*30+x+15)*4]>0;
          if(on)count++;if(on!==keys.has(x+','+z))mismatches++;}return {mismatches,count,loaded:keys.size};}
      const first=checkMask();g.teleport(1950,1400);const teleport=checkMask();
      g.camState.mode='free';g.camState.pos.set(1100,90,-800);g.tick(1);
      const flying=checkMask(),stat=g.chunks.stats(),fly=g.camState.pos;
      // A zero-budget hop evicts chunks before replacements build; the mask must
      // still describe the currently loaded cells, not a guessed circular area.
      g.chunks.forceCenter();g.chunks.update(-1800,-1200,0);g.horizon.sync();const partial=checkMask();
      return {far,near,first,teleport,flying,partial,flyCenter:[stat.centerX-Math.floor(fly.x/200),
        stat.centerZ-Math.floor(fly.z/200)],topology:m.geometry.userData.horizon,fog:g.scene.fog.density,gl:gl.getError()};}""")
    masks = [result[k] for k in ("first", "teleport", "flying", "partial")]
    check(result["far"] > 500 and result["near"] == 0 and 63000 <= result["topology"]["triangles"] < 68000 and
          abs(result["fog"] - .00065) < 1e-9 and result["gl"] == 0 and not errors,
          "distant mountains render while loaded local chunks remain unchanged", {"result": result, "errors": errors[:3]})
    check(all(v["mismatches"] == 0 and v["count"] == v["loaded"] for v in masks) and
          max(map(abs, result["flyCenter"])) == 0,
          "background mask follows teleports, free-fly and a partially streamed hop", result)

    result = page.evaluate("""async()=>{const T=await import('three'),g=window.__game,terrain=await import('./src/world/terrain.js');
      const gl=g.renderer.getContext(),lake=g.lakes[0],spur=g.roads.sampleSpur(.82).position;
      const positions=[['spawn',g.spawn.x,g.spawn.z],['near lake',lake.x-510,lake.z],
        ['mountain',spur.x,spur.z],['world edge',2840,2840]],out=[];
      for(const [label,x,z] of positions){g.teleport(x,z);let i=0;while(g.chunks.stats().queue&&i++<30)g.chunks.update(x,z,1500);g.horizon.sync();
        const cam=new T.OrthographicCamera(-600,600,600,-600,.1,1500);cam.position.set(x,500,z);cam.up.set(0,0,-1);
        cam.lookAt(x,0,z);cam.updateProjectionMatrix();cam.updateMatrixWorld();g.sky.follow(cam.position);g.water.update(0,cam.position);
        function read(on){g.horizon.mesh.visible=on;g.renderer.render(g.scene,cam);let a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
          gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
        const a=read(true),b=read(false),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;let changed=0;
        for(let py=0;py<h;py++)for(let px=0;px<w;px++){const wx=(px/w-.5)*1200,wz=(py/h-.5)*1200,r=Math.hypot(wx,wz);
          if(r>550)continue;const k=(py*w+px)*4,d=Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]);if(d>8)changed++;}
        out.push({label,changed,queue:g.chunks.stats().queue});}
      g.horizon.mesh.visible=true;
      // Reproduce the steep-spur defect with the actual road and streamed mesh.
      g.teleport(spur.x,spur.z);let loops=0;while(g.chunks.stats().queue&&loops++<30)g.chunks.update(spur.x,spur.z,1500);g.horizon.sync();
      const chunks=g.scene.children.filter(o=>o.userData.chunkKey),road=g.scene.getObjectByName('road'),ray=new T.Raycaster();
      let count=0,buried=0,max=-Infinity;
      for(let i=0;i<=40;i++){const p=g.roads.sampleSpur(.78+i*.002),dx=p.tangent.x,dz=p.tangent.z;
        for(const lateral of [-3,0,3]){const x=p.position.x-dz*lateral,z=p.position.z+dx*lateral,h=terrain.heightAt(x,z);
          ray.set(new T.Vector3(x,Math.max(h,p.position.y)+70,z),new T.Vector3(0,-1,0));
          const rh=ray.intersectObject(road,false)[0],th=ray.intersectObjects(chunks,false)[0];
          if(!rh||!th)continue;const d=th.point.y-rh.point.y;max=Math.max(max,d);if(d>.05)buried++;count++;}}
      return {views:out,road:{count,buried,max},gl:gl.getError()};}""")
    check(all(v["changed"] == 0 and v["queue"] == 0 for v in result["views"]) and result["gl"] == 0 and not errors,
          "background does not cover loaded terrain near spawn, lake, mountain or world edge", {"result": result, "errors": errors[:3]})
    check(result["road"]["count"] >= 100 and result["road"]["buried"] == 0 and result["road"]["max"] < .05,
          "steep spur: rendered terrain no longer buries the road at sampled lanes", result["road"])
    context.close()


def test_full_reflections_and_opt_out(browser, base):
    context, page, errors = open_game(browser, base, "q=high&fx=4095&audio=0&auto=0&traffic=0", size=(320, 180))
    page.wait_for_function("window.__game?.post", timeout=180000)
    result = page.evaluate("""async()=>{const T=await import('three'),g=window.__game;
      await g.driver.visualReady;await g.props.leafAtlas.ready;await g.graphics.asphaltScan.ready;await g.photoscans.ready;g.step(3);
      const h=g.horizon,m=h.mesh,L=g.lakes[0],gl=g.renderer.getContext(),attached=g.shadows.csm.shaders.has(m.material);
      g.teleport(L.x-210,L.z-20);const cam=g.camera;cam.position.set(L.x-210,L.y+24,L.z-20);cam.lookAt(L.x,L.y,L.z);
      cam.updateProjectionMatrix();cam.updateMatrixWorld();g.sky.follow(cam.position);g.water.update(0,cam.position);g.shadows.update();
      const lake=g.graphics.lakeReflection,road=g.graphics.reflection;
      function read(){const t=lake.target,a=t.texture.type===T.HalfFloatType?new Uint16Array(t.width*t.height*4):new Uint8Array(t.width*t.height*4);
        g.renderer.readRenderTargetPixels(t,0,0,t.width,t.height,a);return a;}
      m.visible=true;for(let i=0;i<4;i++)lake.render();const on=read();
      m.visible=false;for(let i=0;i<4;i++)lake.render();const off=read();m.visible=true;road.render(g.car);
      let changed=0;for(let i=0;i<on.length;i++)if(Math.abs(on[i]-off[i])>2)changed++;
      const result={vertices:m.geometry.userData.horizon.vertices,attached,hero:g.assembly.kind,
        leaves:g.props.leafAtlas.status,asphalt:g.graphics.asphaltScan.status,lakeCaptures:lake.captures,
        roadCaptures:road.captures,reflectionChanged:changed,gl:gl.getError()};
      let masks=0,shared=0;h.mask.addEventListener('dispose',()=>masks++);
      g.terrainMat.map?.addEventListener('dispose',()=>shared++);const mat=m.material;h.dispose();h.dispose();
      result.disposal={removed:!m.parent,csmRemoved:!g.shadows.csm.shaders.has(mat),masks,shared};return result;}""")
    check(32101 <= result["vertices"] < 35000 and result["attached"] and result["hero"] == "hero" and
          result["leaves"] == "ready" and result["asphalt"] == "ready" and result["gl"] == 0 and not errors,
          "high full-effects: distant terrain coexists with CSM, vehicle, leaf atlas and asphalt", {"result": result, "errors": errors[:3]})
    check(result["lakeCaptures"] > 0 and result["roadCaptures"] > 0 and result["reflectionChanged"] > 100 and
          result["disposal"] == {"removed": True, "csmRemoved": True, "masks": 1, "shared": 0},
          "planar reflections capture distant terrain; disposal releases its CSM and owned mask", result)
    context.close()

    for forced in (False, True):
        context, page, errors = open_game(browser, base,
            "q=low&fx=0&audio=0&auto=0&traffic=0&hero=0" + ("" if forced else "&horizon=0"),
            size=(320, 180), fail_horizon=forced)
        result = page.evaluate("""()=>({horizon:!!window.__game.horizon,fog:window.__game.scene.fog.density,
          waterFog:window.__game.water.meshes[0].material.uniforms?.uFogDensity.value,
          gl:window.__game.renderer.getContext().getError()})""")
        check(not result["horizon"] and abs(result["fog"] - .00135) < 1e-9 and
              abs(result["waterFog"] - .00135) < 1e-9 and result["gl"] == 0 and not errors,
              ("forced construction failure" if forced else "horizon=0") + ": streamed fallback and original haze remain usable",
              {"result": result, "errors": errors[:3]})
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
                test_streaming_and_road(browser, base)
                test_full_reflections_and_opt_out(browser, base)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nHORIZON BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
