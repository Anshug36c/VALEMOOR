#!/usr/bin/env python3
"""Real-WebGL road/terrain, streaming and fallback checks.

Run: python3 site/test/road-clearance-browser.py [--hardware]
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


def check(value, label, detail=None):
    if not value:
        raise AssertionError(f"{label}: {json.dumps(detail)}")
    print("PASS", label, flush=True)


def open_game(browser, base, suffix="", fail_clearance=False):
    context = browser.new_context(viewport={"width": 320, "height": 180}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    if fail_clearance:
        page.route("**/src/world/road-clearance.js", lambda route: route.fulfill(
            status=200, content_type="application/javascript",
            body="export function createRoadClearance(){throw new Error('forced clearance failure');}"))
    page.goto(f"{base}/?q=low&fx=0&audio=0&auto=0&traffic=0&hero=0{suffix}",
              wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors


ROAD_AUDIT = """async()=>{
  const T=await import('three'),terrain=await import('./src/world/terrain.js'),g=window.__game;
  const x=1950,z=1400;g.teleport(x,z);
  let n=0;while(g.chunks.stats().queue&&n++<30)g.chunks.update(x,z,1500);
  g.horizon?.sync();g.scene.updateMatrixWorld(true);
  const road=g.scene.getObjectByName('road'),ray=new T.Raycaster(),meshes=new Map();
  for(const o of g.scene.children)if(o.userData.chunkKey)meshes.set(o.userData.chunkKey,o);
  let count=0,buried=0,max=-Infinity;const levels=new Set();
  for(let i=0;i<=90;i++){
    const s=g.roads.sampleSpur(.89+i*.0012),p=s.position;
    for(const side of [-3,0,3]){
      const wx=p.x-s.tangent.z*side,wz=p.z+s.tangent.x*side;
      if(Math.hypot(wx-x,wz-z)<450)continue;
      const chunk=meshes.get(Math.floor(wx/200)+','+Math.floor(wz/200));if(!chunk)continue;
      ray.set(new T.Vector3(wx,Math.max(p.y,terrain.heightAt(wx,wz))+100,wz),new T.Vector3(0,-1,0));
      const r=ray.intersectObject(road,false)[0],t=ray.intersectObject(chunk,false)[0];if(!r||!t)continue;
      const d=t.point.y-r.point.y;count++;max=Math.max(max,d);if(d>.05)buried++;
      levels.add(chunk.geometry.userData.gridSegments);
    }
  }
  g.renderer.render(g.scene,g.camera);
  return {count,buried,max,levels:[...levels],queue:g.chunks.stats().queue,
    clearance:g.chunks.roadClearance,horizon:!!g.horizon,border:g.horizon?.mesh.geometry.userData.horizon.border,
    gl:g.renderer.getContext().getError()};
}"""


STREAM_AUDIT = """()=>{
  const g=window.__game;let mismatch=0,peak=0,partial=0;
  for(let i=0;i<75;i++){
    const x=900+i*22,z=1000+i*10;g.chunks.update(x,z,.3,{x:22,z:10});g.horizon.sync();
    const keys=new Set(g.chunks.keys()),data=g.horizon.mask.image.data,stats=g.chunks.stats();
    peak=Math.max(peak,keys.size);if(stats.queue)partial++;
    if(keys.size!==g.chunks.keys().length)mismatch++;
    for(let cz=-15;cz<15;cz++)for(let cx=-15;cx<15;cx++){
      if((data[((cz+15)*30+cx+15)*4]>0)!==keys.has(cx+','+cz))mismatch++;
    }
  }
  let n=0;while(g.chunks.stats().queue&&n++<30)g.chunks.update(900+74*22,1000+74*10,1500);
  g.horizon.sync();g.renderer.render(g.scene,g.camera);
  return {mismatch,peak,partial,queue:g.chunks.stats().queue,gl:g.renderer.getContext().getError()};
}"""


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
                context, page, errors = open_game(browser, base)
                guarded = page.evaluate(ROAD_AUDIT)
                check(guarded["clearance"]["status"] == "ready" and guarded["horizon"] and
                      guarded["border"]["above"] < 0 and guarded["border"]["below"] > -16 and
                      guarded["queue"] == 0 and guarded["gl"] == 0 and not errors,
                      "road clearance and stitched background load in real WebGL", {"result": guarded, "errors": errors[:3]})
                check(guarded["count"] >= 50 and guarded["buried"] == 0 and guarded["max"] < -.02,
                      "distant mountain road remains above actual streamed triangles", guarded)
                streaming = page.evaluate(STREAM_AUDIT)
                check(streaming["mismatch"] == 0 and streaming["peak"] <= 55 and
                      streaming["partial"] > 0 and streaming["queue"] == 0 and streaming["gl"] == 0 and not errors,
                      "continuous streaming, queue churn and background mask remain synchronized", streaming)
                context.close()

                context, page, errors = open_game(browser, base, "&roadclearance=0")
                baseline = page.evaluate(ROAD_AUDIT)
                check(baseline["clearance"]["status"] == "disabled" and baseline["count"] >= 50 and
                      baseline["buried"] > 0 and baseline["gl"] == 0 and not errors,
                      "opt-out reproduces the old buried-road defect without breaking the game", baseline)
                context.close()

                context, page, errors = open_game(browser, base, fail_clearance=True)
                fallback = page.evaluate("""()=>{const g=window.__game,x=g.car.x,z=g.car.z;
                  g.input.simulate('KeyW',true);g.tick(180);g.input.simulate('KeyW',false);g.step(1);
                  return {clearance:g.chunks.roadClearance.status,horizon:!!g.horizon,
                    distance:Math.hypot(g.car.x-x,g.car.z-z),gl:g.renderer.getContext().getError()};}""")
                check(fallback["clearance"] == "fallback" and fallback["horizon"] and fallback["distance"] > 2 and
                      fallback["gl"] == 0 and not errors,
                      "forced clearance failure keeps the fallback terrain driveable", {"result": fallback, "errors": errors[:3]})
                context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nROAD CLEARANCE BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
