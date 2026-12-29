#!/usr/bin/env python3
"""Compare identical drive/camera paths and resident LODs with/without fine contact.

Run: python3 site/test/ground-contact-paired-browser.py [--hardware]
The fixed-step paths use the same controls in two fresh browser contexts. The
LOD audit compares both samplers to resident terrain triangles at the same
positions, including positions away from the streaming centre. Timing is a
warmed sampler microbenchmark, not a frame-rate or physical-device benchmark.
The camera-to-car terrain ray is sampled, not a proof of pixel visibility.
"""
import argparse
import http.server
import json
import math
import statistics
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


PATHS = """async()=>{
  const g=window.__game,T=await import('three');
  const {roadSurfaceIndex}=await import('./test/road-markings-section.mjs');
  const road=roadSurfaceIndex(g.roads.geometries[0]),point=new T.Vector3();
  // Interpolate independently from the actual resident Float32 grid vertices.
  function meshAt(x,z){
    const cx=Math.floor(x/200),cz=Math.floor(z/200),geo=g.chunks.getGeometry(cx+','+cz);
    if(!geo)return null;
    const seg=geo.userData.gridSegments,step=200/seg,n=seg+1,p=geo.attributes.position;
    const fx=(x-cx*200)/step,fz=(z-cz*200)/step;
    const ix=Math.max(0,Math.min(seg-1,Math.floor(fx))),iz=Math.max(0,Math.min(seg-1,Math.floor(fz)));
    const u=fx-ix,v=fz-iz,a=iz*n+ix;
    const y=u+v<=1?p.getY(a)*(1-u-v)+p.getY(a+1)*u+p.getY(a+n)*v:
      p.getY(a+1)*(1-v)+p.getY(a+n)*(1-u)+p.getY(a+n+1)*(u+v-1);
    return {y,seg};
  }
  function sample(){
    const c=g.car,cam=g.camera.position,ground=meshAt(cam.x,cam.z),wheels=[];
    for(const wheel of g.assembly.wheels){
      wheel.getWorldPosition(point);const bottom=point.y-c.wheelRadius,h=meshAt(point.x,point.z);
      wheels.push(h?{err:bottom-h.y,seg:h.seg,road:road(point.x,point.z,bottom).hits>0}:null);
    }
    let los=Infinity,missing=0;
    for(let i=1;i<20;i++){
      const t=i/20,x=cam.x+(c.x-cam.x)*t,z=cam.z+(c.z-cam.z)*t;
      const h=meshAt(x,z);if(!h){missing++;continue;}
      los=Math.min(los,cam.y+(c.y+.8-cam.y)*t-h.y);
    }
    return {x:c.x,z:c.z,y:c.y,cam:ground?cam.y-ground.y:null,los:Number.isFinite(los)?los:null,
      missing,wheels};
  }
  const out=[];
  for(const [name,kind,t,offset,angle,speed] of [
    ['loop-verge','Loop',.1682,0,Math.PI/2,8],
    ['spur-verge','Spur',.9,0,Math.PI/2,8],
    ['junction','Spur',.002,0,0,8],
    ['steep-up','Spur',.990,10,Math.PI/2,12],
    ['steep-down','Spur',.990,10,-Math.PI/2,12],
    ['steep-tangent','Spur',.990,10,0,18]]){
    const s=g.roads['sample'+kind](t),x=s.position.x-s.tangent.z*offset,z=s.position.z+s.tangent.x*offset;
    g.teleport(x,z);g.driver.placeAt(x,z,Math.atan2(s.tangent.z,s.tangent.x)+angle);g.car.vLong=speed;
    let prev=g.car.y,prevCam=null,maxYStep=0,maxCameraStep=0,finite=true;const samples=[];
    g.input.simulate('KeyW',true);
    for(let i=0;i<240;i++){
      if(i%4===0){g.step(1);samples.push(sample());}else g.tick(1);
      const c=g.car;maxYStep=Math.max(maxYStep,Math.abs(c.y-prev));prev=c.y;
      if(prevCam!==null)maxCameraStep=Math.max(maxCameraStep,Math.abs(g.camState.pos.y-prevCam));
      prevCam=g.camState.pos.y;finite&&=Number.isFinite(c.x+c.y+c.z+c.pitch+c.roll+c.speed+prevCam);
    }
    g.input.simulate('KeyW',false);out.push({name,maxYStep,maxCameraStep,finite,samples});
  }
  return {fine:g.roadContact.stats.fineGround,paths:out,gl:g.renderer.getContext().getError()};
}"""


LOD_AND_COST = """async()=>{
  const g=window.__game,T=await import('three');
  const {alignCar,createCar}=await import('./src/vehicle/physics.js');
  const {roadSurfaceIndex}=await import('./test/road-markings-section.mjs');
  const road=roadSurfaceIndex(g.roads.geometries[0]),c=g.roadContact,s=g.roads.sampleSpur(.990);
  const centre=s.position;g.teleport(centre.x,centre.z);
  let passes=0;while(g.chunks.stats().queue&&passes++<40)g.chunks.update(centre.x,centre.z,1500);
  const remaining=g.chunks.stats().queue,heading=Math.atan2(s.tangent.z,s.tangent.x);
  function meshAt(x,z){
    const cx=Math.floor(x/200),cz=Math.floor(z/200),geo=g.chunks.getGeometry(cx+','+cz);
    if(!geo)return null;
    const seg=geo.userData.gridSegments,step=200/seg,n=seg+1,p=geo.attributes.position;
    const fx=(x-cx*200)/step,fz=(z-cz*200)/step;
    const ix=Math.max(0,Math.min(seg-1,Math.floor(fx))),iz=Math.max(0,Math.min(seg-1,Math.floor(fz)));
    const u=fx-ix,v=fz-iz,a=iz*n+ix;
    const y=u+v<=1?p.getY(a)*(1-u-v)+p.getY(a+1)*u+p.getY(a+n)*v:
      p.getY(a+1)*(1-v)+p.getY(a+n)*(1-u)+p.getY(a+n+1)*(u+v-1);
    return {y,seg};
  }
  const old=createCar(g.profile),fine=createCar(g.profile),point=new T.Vector3();
  const rotation=new T.Euler(0,0,0,'YXZ'),origin=new T.Vector3(),levels={},positions=[];
  let skippedRoad=0,missing=0,differentLevel=0;
  function wheel(car,w){
    rotation.set(-car.pitch,Math.PI/2-car.heading,-car.roll,'YXZ');origin.set(car.x,car.y,car.z);
    point.set((w%2?1:-1)*car.track/2,car.wheelRadius+car.wheelOffsets[w],
      (w<2?1:-1)*car.wheelbase/2).applyEuler(rotation).add(origin);
    const bottom=point.y-car.wheelRadius,h=meshAt(point.x,point.z);
    return h?{error:Math.abs(bottom-h.y),seg:h.seg,road:road(point.x,point.z,bottom).hits>0}:null;
  }
  for(let dx=-720;dx<=720;dx+=48)for(let dz=-720;dz<=720;dz+=48){
    const x=centre.x+dx,z=centre.z+dz;if(!meshAt(x,z))continue;
    positions.push([x,z]);old.x=fine.x=x;old.z=fine.z=z;old.heading=fine.heading=heading;
    alignCar(old,c.heightAt);alignCar(fine,c.driveHeightAt);
    for(let w=0;w<4;w++){
      const a=wheel(old,w),b=wheel(fine,w);if(!a||!b){missing++;continue;}
      if(a.road||b.road){skippedRoad++;continue;}
      if(a.seg!==b.seg){differentLevel++;continue;}
      const row=levels[a.seg]||(levels[a.seg]={old:[],fine:[],regress05:0,improve05:0});
      row.old.push(a.error);row.fine.push(b.error);
      if(b.error>a.error+.05)row.regress05++;if(a.error>b.error+.05)row.improve05++;
    }
  }
  function p(a,q){a.sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.floor(a.length*q))];}
  for(const r of Object.values(levels)){
    const a=r.old,b=r.fine;r.n=a.length;
    r.old={p95:p(a,.95),max:p(a,1)};r.fine={p95:p(b,.95),max:p(b,1)};
  }
  // Identical fixed positions, warmed and alternated; no renderer or chunk work.
  let checksum=0;const ms={old:[],fine:[]};
  function run(fn,n){const start=performance.now();for(let i=0;i<n;i++){
    const a=positions[(i*73)%positions.length];checksum+=fn(a[0],a[1]);
  }return performance.now()-start;}
  run(c.heightAt,30000);run(c.driveHeightAt,30000);
  for(let i=0;i<5;i++)for(const name of i%2?['fine','old']:['old','fine'])
    ms[name].push(run(name==='old'?c.heightAt:c.driveHeightAt,200000));
  return {remaining,positions:positions.length,skippedRoad,missing,differentLevel,levels,ms,checksum};
}"""


def run_context(browser, base, fine):
    context = browser.new_context(viewport={"width": 320, "height": 180}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    suffix = "" if fine else "&groundcontact=0"
    try:
        page.goto(f"{base}/?q=low&fx=0&audio=0&auto=0&hero=0&traffic=0{suffix}",
                  wait_until="domcontentloaded", timeout=90000)
        page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
        page.evaluate("window.__game.loop.stop()")
        paths = page.evaluate(PATHS)
        lod = page.evaluate(LOD_AND_COST) if fine else None
        assert paths["fine"] == fine and paths["gl"] == 0 and not errors, (paths["fine"], paths["gl"], errors[:3])
        return paths["paths"], lod
    finally:
        context.close()


def percentile(values, p):
    values = sorted(values)
    return values[min(len(values) - 1, int(len(values) * p))]


def report(old_paths, fine_paths, lod):
    assert len(old_paths) == len(fine_paths) == 6
    reports = []
    for old, fine in zip(old_paths, fine_paths):
        assert old["name"] == fine["name"] and old["finite"] and fine["finite"]
        assert len(old["samples"]) == len(fine["samples"]) == 60
        max_xy = max(abs(a["x"]-b["x"]) + abs(a["z"]-b["z"])
                     for a, b in zip(old["samples"], fine["samples"]))
        assert max_xy < 1e-6, (old["name"], max_xy)
        row = {"path": old["name"], "maxXYDelta": max_xy}
        for label, path in (("roadOnly", old), ("fine", fine)):
            samples = path["samples"]
            assert all(a["cam"] is not None and a["los"] is not None and not a["missing"] for a in samples)
            row[label] = {"maxYStep": path["maxYStep"], "maxCameraYStep": path["maxCameraStep"],
                          "cameraMinClearance": min(a["cam"] for a in samples),
                          "occluded": sum(a["los"] < 0 for a in samples), "losMin": min(a["los"] for a in samples)}
            assert row[label]["cameraMinClearance"] >= 1.59, (old["name"], label, row[label])
        errors = {"roadOnly": [], "fine": []}
        for a, b in zip(old["samples"], fine["samples"]):
            for wa, wb in zip(a["wheels"], b["wheels"]):
                if wa is None or wb is None or wa["road"] or wb["road"]:
                    continue
                errors["roadOnly"].append(abs(wa["err"]))
                errors["fine"].append(abs(wb["err"]))
        row["pairedOffroadWheels"] = len(errors["fine"])
        if errors["fine"]:
            for label in errors:
                row[label]["wheelP95"] = percentile(errors[label], .95)
                row[label]["wheelMax"] = max(errors[label])
        if old["name"].startswith("steep"):
            assert row["pairedOffroadWheels"] > 100 and row["fine"]["wheelP95"] < row["roadOnly"]["wheelP95"], row
            # Finite regression bounds, not a guarantee of visibility on all terrain.
            sightline_limit = {"steep-up": 1, "steep-down": 6, "steep-tangent": 2}[old["name"]]
            assert all(row[label]["occluded"] <= sightline_limit for label in ("roadOnly", "fine")), row
        reports.append(row)
    assert lod["remaining"] == 0 and lod["positions"] > 100 and set(lod["levels"]) >= {"10", "20", "40"}, lod
    assert all(row["n"] > 50 for row in lod["levels"].values()), lod
    assert math.isfinite(lod["checksum"])
    timing = {name: statistics.median(runs) for name, runs in lod["ms"].items()}
    return {"paths": reports, "residentLODs": lod["levels"],
            "lodAudit": {k: lod[k] for k in ("positions", "skippedRoad", "missing", "differentLevel")},
            "microbenchmarkMsPer200kCalls": timing,
            "microbenchmarkFineToRoadOnly": timing["fine"] / timing["old"]}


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
                old_paths, _ = run_context(browser, base, False)
                fine_paths, lod = run_context(browser, base, True)
                print(json.dumps(report(old_paths, fine_paths, lod), indent=2), flush=True)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("PAIRED GROUND CONTACT BROWSER: COMPARISON COMPLETE", flush=True)


if __name__ == "__main__":
    main()
