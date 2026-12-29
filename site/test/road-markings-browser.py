#!/usr/bin/env python3
"""Rendered road paint and overlapping-ribbon occlusion checks.

Run: python3 site/test/road-markings-browser.py [--hardware]
The default SwiftShader run verifies particular views, not all seeds or GPUs.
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


def open_game(browser, base, full):
    context = browser.new_context(viewport={"width": 640, "height": 360}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    fx = "4095" if full else "0"
    page.goto(f"{base}/?q=low&fx={fx}&audio=0&auto=0&traffic=0&hero=0",
              wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    if full:
        page.wait_for_function("window.__game?.post && window.__game.graphics.asphaltScan?.status !== 'loading'", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors


PAINT_AUDIT = """(full)=>{
  const g=window.__game,gl=g.renderer.getContext();
  if(g.post)g.post.screen.pass.uniforms.uMotion.value=0;
  const a=g.roads.sampleSpur(.86).position,b=g.roads.sampleSpur(.985).position;
  g.teleport(a.x,a.z);let n=0;while(g.chunks.stats().queue&&n++<30)g.chunks.update(a.x,a.z,1500);
  g.horizon?.sync();const cam=g.camera;
  cam.position.set(a.x,a.y+8,a.z);cam.lookAt(b.x,b.y+.5,b.z);
  cam.near=.1;cam.far=5200;cam.updateProjectionMatrix();cam.updateMatrixWorld();
  g.sky.follow(cam.position);g.water.update(0,cam.position);g.shadows.update();g.assembly.group.visible=false;
  function read(){
    if(full)g.post.render(()=>g.graphics.renderReflection(g.car));else g.renderer.render(g.scene,cam);
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
  }
  function diff(a,b){
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;let all=0,near=0,far=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const k=(y*w+x)*4,d=Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]);
      if(d>8){all++;if(y<h*.45)near++;else if(y<h*.72)far++;}
    }
    return {all,near,far};
  }
  const marks=['edgeL','edgeR','dash'].map(name=>g.scene.getObjectByName(name)),on=read(),layers={};
  for(const mark of marks){mark.visible=false;layers[mark.name]=diff(on,read());mark.visible=true;}
  return {layers,queue:g.chunks.stats().queue,asphalt:g.graphics.asphaltScan?.status||null,gl:gl.getError()};
}"""


# Find an actual triangle of painted road hidden below a higher crossing, then
# render a small overhead depth test with the real meshes and materials. This
# reports the known limitation; it does not require that a defect persist forever.
OVERLAP_AUDIT = """async()=>{
  const T=await import('three'),{roadSurfaceIndex}=await import('./test/road-markings-section.mjs'),g=window.__game;
  const surface=roadSurfaceIndex(g.roads.geometries[0]),road=g.scene.getObjectByName('road'),ray=new T.Raycaster();
  let best=null,found=0,checked=0,scanned=0;
  for(const layer of [1,2,3]){
    const geo=g.roads.geometries[layer],p=geo.getAttribute('position'),idx=geo.index.array;
    const mark=g.scene.getObjectByName(['','edgeL','edgeR','dash'][layer]);
    for(let i=0;i<idx.length;i+=3){
      let x=0,y=0,z=0;for(let k=0;k<3;k++){x+=p.getX(idx[i+k])/3;y+=p.getY(idx[i+k])/3;z+=p.getZ(idx[i+k])/3;}
      scanned++;const hit=surface(x,z,y-.02);if(!hit.hits||hit.highest<y+.1)continue;found++;
      if(best&&hit.highest-y<=best.delta)continue;checked++;
      ray.set(new T.Vector3(x,hit.highest+5,z),new T.Vector3(0,-1,0));
      const visibleMarks=ray.intersectObject(mark,false);
      if(visibleMarks.length&&Math.abs(visibleMarks[0].point.y-y)<.001)
        best={x,y,z,top:hit.highest,delta:hit.highest-y,layer};
    }
  }
  if(!best)return {found,checked,scanned};
  const mark=g.scene.getObjectByName(['','edgeL','edgeR','dash'][best.layer]),scene=new T.Scene();
  scene.background=new T.Color(0x101010);scene.add(new T.AmbientLight(0xffffff,1));
  const upperRoad=new T.Mesh(road.geometry,road.material),paint=new T.Mesh(mark.geometry,mark.material);
  scene.add(upperRoad,paint);
  const cam=new T.OrthographicCamera(-1,1,.5625,-.5625,.1,100);
  cam.up.set(0,0,-1);cam.position.set(best.x,best.top+10,best.z);cam.lookAt(best.x,best.y,best.z);
  cam.updateProjectionMatrix();cam.updateMatrixWorld();const gl=g.renderer.getContext();
  function read(){g.renderer.render(scene,cam);const v=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,v);return v;}
  function centreDiff(a,b){const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;let count=0;
    for(let y=Math.floor(h/2)-5;y<Math.floor(h/2)+5;y++)for(let x=Math.floor(w/2)-5;x<Math.floor(w/2)+5;x++){
      const i=(y*w+x)*4;if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>8)count++;
    }return count;}
  const on=read();paint.visible=false;const off=read();
  upperRoad.visible=false;paint.visible=true;const exposed=read();paint.visible=false;const empty=read();
  return {found,checked,scanned,best,covered:centreDiff(on,off),exposed:centreDiff(exposed,empty),gl:gl.getError()};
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
                for full in (False, True):
                    context, page, errors = open_game(browser, base, full)
                    result = page.evaluate(PAINT_AUDIT, full)
                    layers = result["layers"]
                    check(all(layers[name]["near"] > 100 and layers[name]["far"] > 8
                              for name in ("edgeL", "edgeR", "dash")) and result["queue"] == 0 and
                          result["gl"] == 0 and (not full or result["asphalt"] == "ready") and not errors,
                          ("full-effects" if full else "direct-render") + " mountain view: all paint layers contribute near and distant pixels",
                          {"result": result, "errors": errors[:3]})
                    print("  pixel differences:", json.dumps(layers), flush=True)
                    if not full:
                        overlap = page.evaluate(OVERLAP_AUDIT)
                        check(overlap["scanned"] > 1000 and not errors, "junction overlap audit sampled actual marking triangles", overlap)
                        if overlap["found"]:
                            check("best" in overlap and overlap["covered"] <= 5 and overlap["exposed"] >= 80 and overlap["gl"] == 0,
                                  "controlled depth test reproduces the reported crossing occlusion", overlap)
                            print("  NOTE lower marking hidden by a higher ribbon:", json.dumps(overlap["best"]), flush=True)
                        else:
                            print("  No >0.1 m overlapping-ribbon occlusion found in these triangle-centre samples.", flush=True)
                    context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nROAD MARKINGS BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
