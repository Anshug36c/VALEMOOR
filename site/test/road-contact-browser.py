#!/usr/bin/env python3
"""Real-WebGL checks for banked wheel contact, traffic motion and fallback.

Run: python3 site/test/road-contact-browser.py [--hardware]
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


def open_game(browser, base, suffix="", fail_contact=False):
    context = browser.new_context(viewport={"width": 480, "height": 270}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    if fail_contact:
        page.route("**/src/world/road-contact.js", lambda route: route.fulfill(
            status=200, content_type="application/javascript",
            body="export function createRoadContact(){throw new Error('forced road contact failure');}"))
    page.goto(f"{base}/?q=low&fx=0&audio=0&auto=0&hero=0{suffix}",
              wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors


WHEEL_AUDIT = """async()=>{
  const T=await import('three'),g=window.__game,s=g.roads.sampleLoop(.1682),p=s.position;
  const heading=Math.atan2(s.tangent.z,s.tangent.x);g.driver.placeAt(p.x,p.z,heading);
  g.scene.updateMatrixWorld(true);
  const road=g.scene.getObjectByName('road'),ray=new T.Raycaster(),origin=new T.Vector3(),down=new T.Vector3(0,-1,0);
  let max=0,count=0;
  for(const wheel of g.assembly.wheels){
    wheel.getWorldPosition(origin);const bottom=origin.y-g.car.wheelRadius;
    ray.set(new T.Vector3(origin.x,bottom+50,origin.z),down);
    const hits=ray.intersectObject(road,false);if(!hits.length)continue;
    let best=Infinity;for(const h of hits)best=Math.min(best,Math.abs(h.point.y-bottom));
    max=Math.max(max,best);count++;
  }
  const traffic=g.traffic.cars[0],x=traffic.x,z=traffic.z;let maxStep=0;
  for(let i=0;i<180;i++){
    const px=traffic.x,pz=traffic.z;g.traffic.update(1/60,null,false);
    maxStep=Math.max(maxStep,Math.hypot(traffic.x-px,traffic.z-pz));
  }
  g.renderer.render(g.scene,g.camera);
  return {status:g.roadContactStatus,count,max,trafficCount:g.traffic.count,
    trafficDistance:Math.hypot(traffic.x-x,traffic.z-z),trafficStep:maxStep,
    trafficFinite:g.traffic.stats().finite,gl:g.renderer.getContext().getError()};
}"""


TRAFFIC_VISUAL_AUDIT = """()=>{
  const g=window.__game,c=g.traffic.cars[0],cam=g.camera,gl=g.renderer.getContext();
  g.teleport(c.x,c.z);let n=0;while(g.chunks.stats().queue&&n++<30)g.chunks.update(c.x,c.z,1500);
  g.horizon?.sync();g.assembly.group.visible=false;
  const fx=Math.cos(c.h),fz=Math.sin(c.h),rx=-fz,rz=fx;
  cam.position.set(c.x+fx*4+rx*7,c.y+2.2,c.z+fz*4+rz*7);
  cam.lookAt(c.x,c.y+.7,c.z);cam.near=.1;cam.updateProjectionMatrix();cam.updateMatrixWorld();
  g.sky.follow(cam.position);g.water.update(0,cam.position);g.shadows.update();
  function read(){g.renderer.render(g.scene,cam);const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
  function diff(a,b){let pixels=0;for(let i=0;i<a.length;i+=4){
    if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>8)pixels++;}return pixels;}
  c.spin=0;g.traffic.update(0,null,false);const on=read();
  c.spin=Math.PI/5;g.traffic.update(0,null,false);const rotated=read();
  for(const mesh of g.traffic.wheelMeshes)mesh.visible=false;const off=read();
  for(const mesh of g.traffic.wheelMeshes)mesh.visible=true;
  return {wheels:diff(rotated,off),rotation:diff(on,rotated),batches:g.traffic.wheelMeshes.length,
    instances:g.traffic.wheelMeshes.map(m=>m.count),pitch:c.pitch,roll:c.roll,gl:gl.getError()};
}"""


OFFROAD_AUDIT = """async()=>{
  const T=await import('three'),g=window.__game,x=2127.51606169901,z=2117.985823742517;
  const s=g.roads.sampleSpur(.991),heading=Math.atan2(s.tangent.z,s.tangent.x);
  g.teleport(x,z);let n=0;while(g.chunks.stats().queue&&n++<30)g.chunks.update(x,z,1500);
  g.driver.placeAt(x,z,heading);g.scene.updateMatrixWorld(true);
  const key=Math.floor(x/200)+','+Math.floor(z/200),chunk=g.scene.children.find(o=>o.userData.chunkKey===key);
  const ray=new T.Raycaster(),origin=new T.Vector3(),down=new T.Vector3(0,-1,0);
  function meshHeight(x,z){ray.set(new T.Vector3(x,g.car.y+50,z),down);return ray.intersectObject(chunk,false)[0]?.point.y;}
  const ground=meshHeight(x,z),errors=[];
  for(const wheel of g.assembly.wheels){wheel.getWorldPosition(origin);
    errors.push(origin.y-g.car.wheelRadius-meshHeight(origin.x,origin.z));}
  g.renderer.render(g.scene,g.camera);
  return {fine:!!g.roadContact?.stats.fineGround,clearance:g.chunks.roadClearance.status,
    level:chunk.geometry.userData.gridSegments,delta:g.car.y-ground,wheels:errors,gl:g.renderer.getContext().getError()};
}"""


# Inspect the actual rendered chase/free-camera positions against resident
# chunk geometry. The line-of-sight counter intentionally reports, rather
# than hides, the known steep-hillside occlusion limitation.
CAMERA_AUDIT = """async()=>{
  const T=await import('three'),terrain=await import('./src/world/terrain.js'),g=window.__game;
  function meshAt(x,z){
    const cx=Math.floor(x/200),cz=Math.floor(z/200),geo=g.chunks.getGeometry(cx+','+cz);
    if(!geo)return null;
    const seg=geo.userData.gridSegments,step=200/seg,n=seg+1,p=geo.attributes.position;
    const fx=(x-cx*200)/step,fz=(z-cz*200)/step,ix=Math.max(0,Math.min(seg-1,Math.floor(fx))),
      iz=Math.max(0,Math.min(seg-1,Math.floor(fz))),u=fx-ix,v=fz-iz,a=iz*n+ix;
    const y=u+v<=1?p.getY(a)*(1-u-v)+p.getY(a+1)*u+p.getY(a+n)*v:
      p.getY(a+1)*(1-v)+p.getY(a+n)*(1-u)+p.getY(a+n+1)*(u+v-1);
    return {y,seg};
  }
  const out=[],checks=[];
  function sample(r,chase){
    const cam=g.camera.position,ground=meshAt(cam.x,cam.z);
    if(!ground){r.missing++;return;}
    r.n++;r.min=Math.min(r.min,cam.y-ground.y);if(cam.y<ground.y)r.below++;
    if(chase){
      let clearance=Infinity;const target={x:g.car.x,y:g.car.y+.8,z:g.car.z};
      for(let i=1;i<20;i++){
        const t=i/20,x=cam.x+(target.x-cam.x)*t,z=cam.z+(target.z-cam.z)*t;
        const h=meshAt(x,z);if(h)clearance=Math.min(clearance,cam.y+(target.y-cam.y)*t-h.y);
      }
      if(clearance<0)r.occluded++;
    }
  }
  function rayCheck(){
    const cam=g.camera.position,ground=meshAt(cam.x,cam.z),key=Math.floor(cam.x/200)+','+Math.floor(cam.z/200);
    const mesh=g.scene.children.find(m=>m.userData.chunkKey===key);
    if(!ground||!mesh)return;
    const ray=new T.Raycaster(new T.Vector3(cam.x,ground.y+100,cam.z),new T.Vector3(0,-1,0));
    const hit=ray.intersectObject(mesh,false)[0];if(hit)checks.push(Math.abs(hit.point.y-ground.y));
  }
  function result(name){return {name,n:0,missing:0,below:0,occluded:0,min:Infinity};}
  for(const [name,kind,t,offset,angle,speed] of [
    ['loop','Loop',.1682,0,Math.PI/2,8],['spur','Spur',.9,0,Math.PI/2,8],
    ['junction','Spur',.002,0,0,8],['steep-up','Spur',.990,10,Math.PI/2,12],
    ['steep-down','Spur',.990,10,-Math.PI/2,12]]){
    if(g.camState.mode!=='drive')g.input.tap('camera');
    const s=g.roads['sample'+kind](t),x=s.position.x-s.tangent.z*offset,z=s.position.z+s.tangent.x*offset;
    g.teleport(x,z);g.driver.placeAt(x,z,Math.atan2(s.tangent.z,s.tangent.x)+angle);g.car.vLong=speed;
    g.input.simulate('KeyW',true);const r=result(name);
    for(let i=0;i<240;i++){
      if(i%4===0){g.step(1);sample(r,true);if(i%80===0)rayCheck();}else g.tick(1);
    }
    g.input.simulate('KeyW',false);out.push(r);
  }
  if(g.camState.mode!=='free')g.input.tap('camera');
  for(const [name,x,z,yaw] of [['free-north',2027.7517,1707.4545,0],
      ['free-south',2027.7517,1707.4545,Math.PI]]){
    g.camState.pos.set(x,terrain.heightAt(x,z)+1.61,z);g.camState.yaw=yaw;g.camState.pitch=0;
    g.chunks.update(x,z,1500);g.horizon?.sync();g.input.simulate('KeyW',true);const r=result(name);
    for(let i=0;i<120;i++){
      if(i%4===0){g.step(1);sample(r,false);if(i%40===0)rayCheck();}else g.tick(1);
    }
    g.input.simulate('KeyW',false);out.push(r);
  }
  return {paths:out,rayChecks:checks.length,rayError:Math.max(0,...checks),gl:g.renderer.getContext().getError()};
}"""


DRIVING_AUDIT = """()=>{
  const g=window.__game,out=[];
  for(const [name,kind,t,angle] of [['loop to verge','Loop',.1682,Math.PI/2],
      ['spur to verge','Spur',.9,Math.PI/2],['junction','Spur',.002,0]]){
    const s=g.roads['sample'+kind](t),heading=Math.atan2(s.tangent.z,s.tangent.x)+angle;
    g.teleport(s.position.x,s.position.z);g.driver.placeAt(s.position.x,s.position.z,heading);g.car.vLong=8;
    const x=g.car.x,z=g.car.z;let previous=g.car.y,maxY=0,maxAngle=0,finite=true;
    g.input.simulate('KeyW',true);
    for(let i=0;i<240;i++){
      g.tick(1);const car=g.car;maxY=Math.max(maxY,Math.abs(car.y-previous));previous=car.y;
      maxAngle=Math.max(maxAngle,Math.abs(car.roll),Math.abs(car.pitch));
      finite=finite&&Number.isFinite(car.x+car.y+car.z+car.roll+car.pitch+car.speed);
    }
    g.input.simulate('KeyW',false);g.renderer.render(g.scene,g.camera);
    out.push({name,distance:Math.hypot(g.car.x-x,g.car.z-z),maxY,maxAngle,finite,gl:g.renderer.getContext().getError()});
  }
  return out;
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
                corrected = page.evaluate(WHEEL_AUDIT)
                check(corrected["status"] == "ready" and corrected["count"] == 4 and corrected["max"] < .05 and
                      corrected["gl"] == 0 and not errors,
                      "all four wheel pivots align to the real banked road in WebGL", {"result": corrected, "errors": errors[:3]})
                check(corrected["trafficCount"] == 4 and corrected["trafficFinite"] and
                      corrected["trafficDistance"] > 5 and corrected["trafficStep"] < .3,
                      "traffic actually moves smoothly at 60 Hz", corrected)
                visual = page.evaluate(TRAFFIC_VISUAL_AUDIT)
                check(visual["wheels"] > 50 and visual["rotation"] > 5 and visual["batches"] == 1 and
                      visual["instances"] == [16] and visual["gl"] == 0 and not errors,
                      "batched traffic wheels render and visibly rotate in WebGL", {"result": visual, "errors": errors[:3]})
                offroad = page.evaluate(OFFROAD_AUDIT)
                check(offroad["fine"] and offroad["clearance"] == "ready" and offroad["level"] == 40 and
                      abs(offroad["delta"]) < 1 and max(map(abs, offroad["wheels"])) < .9 and offroad["gl"] == 0 and not errors,
                      "steep off-road view: fine-mesh contact reduces the floating gap", {"result": offroad, "errors": errors[:3]})
                print("  remaining off-road wheel errors (m):", json.dumps(offroad["wheels"]), flush=True)
                paths = page.evaluate(DRIVING_AUDIT)
                check(all(path["finite"] and path["distance"] > 80 and path["maxY"] < .4 and
                          path["maxAngle"] < 1 and path["gl"] == 0 for path in paths) and not errors,
                      "driving: sampled loop, mountain verge and junction trajectories stay finite", {"paths": paths, "errors": errors[:3]})
                print("  maximum per-step vertical changes (m):", json.dumps({p["name"]: p["maxY"] for p in paths}), flush=True)
                cameras = page.evaluate(CAMERA_AUDIT)
                check(all(path["n"] >= 30 and path["missing"] == 0 and path["below"] == 0 and path["min"] > 1.59
                          for path in cameras["paths"]) and cameras["rayChecks"] >= 10 and cameras["rayError"] < .000001 and
                      cameras["gl"] == 0 and not errors,
                      "chase and free cameras maintain 1.6 m sampled resident-terrain clearance", {"result": cameras, "errors": errors[:3]})
                print("  NOTE terrain occludes the car on some steep chase-camera samples:",
                      json.dumps({p["name"]: p["occluded"] for p in cameras["paths"] if p["name"].startswith("steep")}), flush=True)
                disposed = page.evaluate("""()=>{const g=window.__game,p=g.roads.sampleLoop(.1682).position;
                  g.roadContact.dispose();g.roadContact.dispose();return {status:g.roadContactStatus,offset:g.roadContact.offsetAt(p.x,p.z)};}""")
                check(disposed == {"status": "disposed", "offset": 0}, "disposing contact restores the zero-correction fallback", disposed)
                context.close()

                context, page, errors = open_game(browser, base, "&groundcontact=0")
                road_only = page.evaluate(WHEEL_AUDIT)
                old_ground = page.evaluate(OFFROAD_AUDIT)
                check(road_only["status"] == "ready" and road_only["count"] == 4 and road_only["max"] < .05 and
                      not old_ground["fine"] and old_ground["delta"] > 2 and old_ground["clearance"] == "ready" and
                      road_only["gl"] == 0 and old_ground["gl"] == 0 and not errors,
                      "fine-ground opt-out keeps banked road contact and terrain clearance", {"road": road_only, "ground": old_ground})
                context.close()

                context, page, errors = open_game(browser, base, "&roadcontact=0")
                baseline = page.evaluate(WHEEL_AUDIT)
                check(baseline["status"] == "disabled" and baseline["count"] == 4 and baseline["max"] > .1 and
                      baseline["gl"] == 0 and not errors,
                      "contact opt-out retains the old analytic-height behavior", {"result": baseline, "errors": errors[:3]})
                uncorrected = page.evaluate(OFFROAD_AUDIT)
                check(not uncorrected["fine"] and uncorrected["delta"] > 2 and uncorrected["gl"] == 0 and not errors,
                      "off-road opt-out reproduces the larger original mesh/contact gap", uncorrected)
                context.close()

                context, page, errors = open_game(browser, base, fail_contact=True)
                fallback = page.evaluate("""()=>{const g=window.__game,x=g.car.x,z=g.car.z;
                  g.input.simulate('KeyW',true);g.tick(180);g.input.simulate('KeyW',false);g.step(1);
                  return {status:g.roadContactStatus,contact:!!g.roadContact,distance:Math.hypot(g.car.x-x,g.car.z-z),
                    trafficFinite:g.traffic.stats().finite,gl:g.renderer.getContext().getError()};}""")
                check(fallback["status"] == "fallback" and not fallback["contact"] and fallback["distance"] > 2 and
                      fallback["trafficFinite"] and fallback["gl"] == 0 and not errors,
                      "forced contact failure keeps driving and traffic operational", {"result": fallback, "errors": errors[:3]})
                context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nROAD CONTACT BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
