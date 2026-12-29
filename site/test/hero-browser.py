#!/usr/bin/env python3
"""Real-WebGL regression for the detailed player fleet (Playwright/Chromium).

Run from the repository root: python3 site/test/hero-browser.py
Pass --hardware for Chromium's normal GPU path. The default SwiftShader run is
for correctness, not device performance. Tests are deliberately sequential.
"""
import argparse
import http.server
import json
import math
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
            pass  # an aborted vehicle request can close the browser stream


def check(condition, message, detail=None):
    if not condition:
        raise AssertionError(f"{message}: {json.dumps(detail)}")
    print("PASS", message, flush=True)


def open_game(browser, base, query, *, blocked=None, size=(480, 270), legacy_save=None):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=1)
    page = context.new_page()
    errors, requests = [], []
    if blocked:
        page.route(f"**/assets/vehicles/{blocked}", lambda route: route.fulfill(status=404, body="missing for test"))
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(f"page: {error}"))
    page.on("console", lambda message: errors.append(f"console: {message.text}") if message.type == "error" else None)
    if legacy_save is not None:
        # Seed the same-origin storage once, before the game reads it. Unlike an
        # init script this does not overwrite changes again on every reload.
        page.goto(f"{base}/CREDITS.html", wait_until="domcontentloaded", timeout=90000)
        page.evaluate("save => localStorage.setItem('valemoor.save', JSON.stringify(save))", legacy_save)
    page.goto(f"{base}/?{query}", wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.evaluate("window.__game.loop.stop()")
    return context, page, errors, requests


def test_legacy_save(browser, base):
    # A representative M12/version-1 save, including every existing fleet ID.
    save = {"v": 1, "credits": 4321.75,
            "owned": ["kestrel", "miravel", "aeris", "solace", "strada", "lumen", "bravado",
                      "stallion", "haulman", "caravan", "terra", "nimbus"],
            "selected": "aeris", "stats": {"km": 12.5, "bumps": 3, "nearMisses": 4, "driftSec": 5.25, "bestKmh": 180}}
    context, page, errors, _requests = open_game(
        browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0", size=(320, 180), legacy_save=save)
    try:
        state = page.evaluate("""async()=>{const g=window.__game;const visual=await g.driver.visualReady;g.step(1);
          return {save:g.economy.snapshot(),profile:g.profile.id,visual,asset:g.assembly.asset,gl:g.renderer.getContext().getError()};}""")
        check(state["save"] == save and state["profile"] == "aeris" and state["visual"] == "ready" and
              state["asset"] == "Widebody Drift Coupe" and state["gl"] == 0 and not errors,
              "M12 version-1 save restores all fleet IDs, progress and the selected detailed car", state)
        changed = page.evaluate("""async()=>{const g=window.__game;const selected=g.economy.select('nimbus');
          g.driver.setProfile('nimbus');return {selected,visual:await g.driver.visualReady};}""")
        check(changed["selected"]["ok"] and changed["visual"] == "procedural", "legacy save can select an owned procedural car", changed)
        page.reload(wait_until="domcontentloaded", timeout=90000)
        page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
        restored = page.evaluate("""async()=>{const g=window.__game;g.loop.stop();const visual=await g.driver.visualReady;
          g.step(1);return {save:g.economy.snapshot(),profile:g.profile.id,visual,gl:g.renderer.getContext().getError()};}""")
        save["selected"] = "nimbus"
        check(restored["save"] == save and restored["profile"] == "nimbus" and restored["visual"] == "procedural" and
              restored["gl"] == 0 and not errors, "version-1 save survives selection and browser reload", restored)
    finally:
        context.close()


def test_fleet(browser, base):
    context, page, errors, _requests = open_game(browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0")
    results = []
    for car in ["kestrel", "miravel", "aeris", "solace", "strada", "lumen", "bravado", "terra", "kestrel"]:
        result = page.evaluate("""async id => {
          const { syncCarMesh } = await import('./src/vehicle/body.js');
          const g = window.__game;
          await g.driver.visualReady;
          const old = g.assembly, oldId = g.profile.id, oldPaint = old.materials.paintMat;
          let paintDisposals = 0, geometryDisposals = 0, textureDisposals = 0, geometry = null, texture = null;
          oldPaint.addEventListener('dispose', () => paintDisposals++);
          old.group.traverse(o => {
            if (!geometry && o.geometry) geometry = o.geometry;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            if (!texture) for (const m of mats) if (m?.map) { texture = m.map; break; }
          });
          geometry?.addEventListener('dispose', () => geometryDisposals++);
          texture?.addEventListener('dispose', () => textureDisposals++);
          const x = g.car.x, z = g.car.z;
          g.driver.setProfile(id);
          const immediate = { profile: g.profile.id, status: g.driver.visualStatus,
            synchronousFallback: id === oldId || !g.assembly.kind, pos: Math.hypot(g.car.x-x,g.car.z-z) };
          const status = await g.driver.visualReady, a = g.assembly, c = g.car;
          const base = a.steering.quaternion.clone();
          c.steerAngle=0;c.wheelSpin=0;c.wheelOffsets[0]=0;syncCarMesh(c,a);a.group.updateMatrixWorld(true);
          const caliperRest=a.calipers[0].matrixWorld.clone();
          c.wheelSpin=1.25;syncCarMesh(c,a);a.group.updateMatrixWorld(true);
          const caliperDoesNotSpin=caliperRest.elements.every((v,i)=>Math.abs(v-a.calipers[0].matrixWorld.elements[i])<1e-7);
          c.steerAngle = .25; c.wheelOffsets[0] = .04; c.lastInput.brake = 1;
          syncCarMesh(c, a);a.group.updateMatrixWorld(true);
          const caliperSteers=caliperRest.elements.some((v,i)=>Math.abs(v-a.calipers[0].matrixWorld.elements[i])>1e-4);
          const moving = { steer: a.wheels[0].rotation.y, rear: a.wheels[2].rotation.y,
            roll: a.rotors[0].rotation.x, offset: a.wheels[0].position.y - a.radii[0],
            column: base.angleTo(a.steering.quaternion), brake: a.materials.tailMat.emissiveIntensity };
          const calipers = caliperDoesNotSpin && caliperSteers &&
            a.wheels.every((w,i) => a.calipers[i]?.parent === w && !a.rotors[i].children.includes(a.calipers[i]));
          g.step(1);
          return { id, status, kind: a.kind, asset: a.asset, immediate, moving, calipers,
            headlamp: !!a.materials.headMat && a.materials.headMat.emissiveIntensity === .05,
            oldId, oldKind: old.kind || 'procedural', paintDisposals, geometryDisposals, textureDisposals,
            oldDetached: id === oldId || old.group.parent === null, groups: g.scene.children.filter(o=>o.isGroup && (o.name.startsWith('hero-') || o===a.group)).length,
            gl: g.renderer.getContext().getError() };
        }""", car)
        results.append(result)
        move = result["moving"]
        check(result["status"] == "ready" and result["kind"] == "hero" and result["immediate"]["profile"] == car and
              result["immediate"]["synchronousFallback"] and result["immediate"]["pos"] < 1e-7 and
              math.isclose(move["steer"], -.25) and math.isclose(move["rear"], 0) and move["roll"] > 1 and
              abs(move["offset"] - .04) < 1e-6 and move["column"] > .9 and move["brake"] > 6 and
              result["calipers"] and result["headlamp"] and result["oldDetached"] and result["gl"] == 0,
              f"{car}: real GLB, controls, wheels, calipers, cabin steering and lamps", result)
        if result["oldId"] != car and result["oldKind"] == "hero":
            check(result["paintDisposals"] == 1 and result["geometryDisposals"] == 1 and result["textureDisposals"] == 1,
                  f"{result['oldId']} → {car}: old model resources disposed exactly once", result)
    check(len({r["asset"] for r in results}) == 8, "eight different detailed geometries are selected")
    memory = page.evaluate("""async()=>{const g=window.__game,out=[];
      for(const id of ['terra','kestrel','terra','kestrel']){g.driver.setProfile(id);await g.driver.visualReady;g.step(2);
        const d=window.__diag();out.push([id,d.geometries,d.textures,d.programs]);}return out;}""")
    check(memory[1] == memory[3] and memory[0] == memory[2],
          "repeated swaps: geometry, texture and shader counts return to the same values", memory)

    # Compare actual rendered pixels around the imported rear lamps, not just
    # the JavaScript emissive uniform. Direct rendering avoids tone-map timing.
    for car in ["kestrel", "strada"]:
        pixels = page.evaluate("""async id => {
          const {syncCarMesh} = await import('./src/vehicle/body.js');
          const g=window.__game;g.driver.setProfile(id);await g.driver.visualReady;g.step(1);
          const c=g.car, a=g.assembly, cam=g.camera, gl=g.renderer.getContext();
          const ox=cam.position.clone(), oq=cam.quaternion.clone(), oldFov=cam.fov, oldNear=cam.near;
          const fx=Math.cos(c.heading), fz=Math.sin(c.heading);
          cam.position.set(c.x-fx*5.4,c.y+1.15,c.z-fz*5.4);
          cam.near=.05;cam.fov=38;cam.updateProjectionMatrix();cam.lookAt(c.x-fx*1.5,c.y+.55,c.z-fz*1.5);cam.updateMatrixWorld();
          function read(brake){c.lastInput.brake=brake;syncCarMesh(c,a);g.renderer.render(g.scene,cam);
            const out=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
            gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,out);return out;}
          const idle=read(0), active=read(1);let changed=0, delta=0;
          for(let i=0;i<idle.length;i+=4){const d=Math.abs(active[i]-idle[i])+Math.abs(active[i+1]-idle[i+1])+Math.abs(active[i+2]-idle[i+2]);if(d>8)changed++;delta+=d;}
          cam.position.copy(ox);cam.quaternion.copy(oq);cam.fov=oldFov;cam.near=oldNear;cam.updateProjectionMatrix();
          c.lastInput.brake=0;syncCarMesh(c,a);return {changed,delta,gl:gl.getError()};
        }""", car)
        check(pixels["changed"] > 5 and pixels["delta"] > 100 and pixels["gl"] == 0,
              f"{car}: braking changes actual rear-lamp pixels", pixels)

    # Real OfflineAudioContext synthesis confirms the graph outputs distinct
    # non-silent EV and combustion signals; this is not a listening judgment.
    audio = page.evaluate("""async () => {
      const {createEngineAudio}=await import('./src/audio/engine.js');
      const {getProfile}=await import('./src/vehicle/fleet.js');
      const Native=window.AudioContext;let offline;
      class Harness extends OfflineAudioContext {
        constructor(){super(1,44100,44100);offline=this;}
        resume(){return Promise.resolve();}
      }
      window.AudioContext=Harness;
      async function render(id){const a=createEngineAudio();a.start();a.update(5000,.7,20,0,getProfile(id));
        const buffer=await offline.startRendering();const data=buffer.getChannelData(0);let energy=0,cross=0;
        for(let i=1;i<data.length;i++){energy+=data[i]*data[i];if((data[i-1]<0)!==(data[i]<0))cross++;}
        a.dispose();return {data:Array.from(data.slice(5000,9000)),rms:Math.sqrt(energy/data.length),cross};}
      try{const ice=await render('bravado'),ev=await render('lumen');let diff=0;
        for(let i=0;i<ice.data.length;i++)diff+=Math.abs(ice.data[i]-ev.data[i]);
        return {ice:ice.rms,ev:ev.rms,iceCross:ice.cross,evCross:ev.cross,difference:diff/ice.data.length};
      }finally{window.AudioContext=Native;}
    }""")
    check(audio["ice"] > .001 and audio["ev"] > .001 and audio["difference"] > .001 and audio["iceCross"] != audio["evCross"],
          "WebAudio: EV and V8 render distinct non-silent signals", audio)

    # Exercise the actual garage purchase/selection path and persisted reload.
    persisted = page.evaluate("""async()=>{const g=window.__game;g.economy.adjust(10000);g.menu._pick('terra');
      const status=await g.driver.visualReady;return {selected:g.economy.selected,profile:g.profile.id,status};}""")
    check(persisted == {"selected": "terra", "profile": "terra", "status": "ready"}, "garage selects and saves a detailed car", persisted)
    page.reload(wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    restored = page.evaluate("""async()=>{const g=window.__game;g.loop.stop();const status=await g.driver.visualReady;g.step(1);
      return {selected:g.economy.selected,profile:g.profile.id,status,asset:g.assembly.asset,gl:g.renderer.getContext().getError()};}""")
    check(restored["selected"] == "terra" and restored["profile"] == "terra" and restored["status"] == "ready" and
          restored["asset"] == "Boxy Off-Roader" and restored["gl"] == 0, "garage selection survives browser reload", restored)
    check(not errors, "fleet: no unexpected browser errors", errors[:4])
    context.close()


def test_headlights(browser, base):
    context, page, errors, _requests = open_game(browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0", size=(480, 270))
    pixels = page.evaluate("""async()=>{
      const g=window.__game;await g.driver.visualReady;const T=await import('three');
      const car=g.assembly.group, savedPos=car.position.clone(), savedQ=car.quaternion.clone();
      const dark=new T.Scene(), panel=new T.Mesh(new T.PlaneGeometry(8,3),
        new T.MeshLambertMaterial({color:0xffffff,side:T.DoubleSide}));
      dark.add(car);car.position.set(0,0,0);car.quaternion.identity();panel.position.set(0,1.4,11);dark.add(panel);
      const cam=new T.PerspectiveCamera(50,480/270,.1,50);cam.position.set(0,3,3.5);cam.lookAt(0,.7,11);cam.updateMatrixWorld(true);
      const gl=g.renderer.getContext();function read(){g.renderer.render(dark,cam);
        const ar=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,ar);return ar;}
      const off=read();g.input.simulate('KeyL',true);g.input.simulate('KeyL',false);const on=read();
      let changed=0,delta=0;for(let i=0;i<off.length;i+=4){const d=on[i]-off[i]+on[i+1]-off[i+1]+on[i+2]-off[i+2];if(d>8)changed++;delta+=d;}
      const result={changed,delta,enabled:g.headlights.enabled,bulb:g.assembly.materials.headMat?.emissiveIntensity,
        visible:g.headlights.spots.every(s=>s.visible&&!s.castShadow),saved:localStorage.getItem('valemoor.lights'),gl:gl.getError()};
      g.scene.add(car);car.position.copy(savedPos);car.quaternion.copy(savedQ);panel.geometry.dispose();panel.material.dispose();
      g.step(1);result.gameGl=gl.getError();return result;
    }""")
    check(pixels["changed"] > 1000 and pixels["delta"] > 50000 and pixels["enabled"] and pixels["bulb"] > 4 and
          pixels["visible"] and pixels["saved"] == "on" and pixels["gl"] == pixels["gameGl"] == 0,
          "headlights: L toggles bulbs and real unshadowed beams illuminate a dark surface", pixels)
    swaps = page.evaluate("""async()=>{const g=window.__game, lights=g.headlights.group,out=[];
      for(const id of ['strada','nimbus','miravel']){g.driver.setProfile(id);const status=await g.driver.visualReady;
        const mat=g.assembly.materials.headMat||g.assembly.materials.lightMat;g.step(1);
        out.push({id,status,parent:lights.parent===g.assembly.group,on:g.headlights.enabled,emission:mat?.emissiveIntensity,
          gl:g.renderer.getContext().getError()});}
      g.menu.open();g.menu.el.querySelector('[data-act="headlights"]').click();
      const off=!g.headlights.enabled && /off/.test(g.menu.el.querySelector('[data-act="headlights"]').textContent);
      g.menu.el.querySelector('[data-act="headlights"]').click();
      const on=g.headlights.enabled && /on/.test(g.menu.el.querySelector('[data-act="headlights"]').textContent);
      return {out,off,on};}""")
    check(all(x["parent"] and x["on"] and x["emission"] > 4 and x["gl"] == 0 for x in swaps["out"]) and
          [x["status"] for x in swaps["out"]] == ["ready", "procedural", "ready"] and swaps["off"] and swaps["on"],
          "headlights: state follows detailed and procedural swaps and the pause-menu toggle", swaps)
    page.reload(wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    restored = page.evaluate("""async()=>{const g=window.__game;g.loop.stop();await g.driver.visualReady;g.step(1);
      return {on:g.headlights.enabled,parent:g.headlights.group.parent===g.assembly.group,gl:g.renderer.getContext().getError()};}""")
    check(restored == {"on": True, "parent": True, "gl": 0}, "headlight setting survives reload", restored)
    check(not errors, "headlights: no unexpected browser errors", errors[:4])
    context.close()


def test_effect_lifecycle(browser, base):
    context, page, errors, _requests = open_game(browser, base, "q=low&fx=4095&audio=0&auto=0&traffic=0", size=(320, 180))
    page.wait_for_function("window.__game?.post", timeout=180000)
    result = page.evaluate("""async()=>{
      const g=window.__game;await g.driver.visualReady;await g.photoscans.ready;g.step(8);
      const old=g.assembly, oldPaint=old.materials.paintMat, target=g.graphics.carReflection.target.texture;
      let targetDisposed=0;target.addEventListener('dispose',()=>targetDisposed++);
      const cycles=g.graphics.carReflection.cycles;
      g.driver.setProfile('miravel');const fallback=!g.assembly.kind;const status=await g.driver.visualReady;g.step(3);
      const a=g.assembly, paint=a.materials.paintMat;let glass=null;
      a.group.traverse(o=>{for(const m of(Array.isArray(o.material)?o.material:[o.material]))if(m?.name==='Glass')glass=m;});
      g.input.simulate('KeyL',true);g.input.simulate('KeyL',false);g.step(1);
      g.car.speed=20;g.post.render(); // exercise velocity tracking while moving
      return {cycles,fallback,status,asset:a.asset,lights:g.headlights.enabled && g.headlights.spots.every(s=>s.visible),oldRemoved:!g.shadows.csm.shaders.has(oldPaint),
        oldDetached:old.group.parent===null,csm:g.shadows.csm.shaders.has(paint),flake:!!paint.userData.flake,
        reflection:paint.envMap===target,targetDisposed,motion:g.post.objectMotion.meshCount,
        glass:glass&&{transmission:glass.transmission,transparent:glass.transparent,approximate:glass.userData.approximateGlass},
        gl:g.renderer.getContext().getError()};
    }""")
    check(result["cycles"] > 0 and result["fallback"] and result["status"] == "ready" and result["asset"] == "Car Concept" and
          result["lights"] and result["oldRemoved"] and result["oldDetached"] and result["csm"] and result["flake"] and result["reflection"] and
          result["targetDisposed"] == 0 and result["motion"] > 0 and result["glass"]["transmission"] == 0 and
          result["glass"]["transparent"] and result["glass"]["approximate"] and result["gl"] == 0,
          "full effects: swap retains CSM, flake, reflection ownership, motion and low-tier glass fallback", result)
    check(not errors, "full-effects swap: no unexpected browser errors", errors[:4])
    context.close()


def test_daylight_headlight(browser, base):
    # The old artist setting made an enormous blown-out pool on the wet road.
    # Compare the actual all-effects framebuffer at a fixed, daytime front view.
    context, page, errors, _requests = open_game(browser, base,
        "q=low&fx=4095&audio=0&auto=0&traffic=0", size=(320, 180))
    page.wait_for_function("window.__game?.post", timeout=180000)
    result = page.evaluate("""async()=>{const g=window.__game;await g.driver.visualReady;
      await g.graphics.asphaltScan.ready;await g.props.leafAtlas.ready;await g.photoscans.ready;g.step(4);
      const c=g.car,cam=g.camera,fx=Math.cos(c.heading),fz=Math.sin(c.heading),gl=g.renderer.getContext();
      g.post.screen.pass.uniforms.uMotion.value=0;
      cam.position.set(c.x+fx*7,c.y+2.2,c.z+fz*7);cam.lookAt(c.x,c.y+.6,c.z);
      cam.near=.1;cam.updateProjectionMatrix();cam.updateMatrixWorld();g.sky.follow(cam.position);
      function read(){g.shadows.update();g.post.render();const out=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,out);return out;}
      g.headlights.setEnabled(false);const off=read();g.headlights.setEnabled(true);const on=read();
      const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;let delta=0,changed=0,count=0;
      for(let y=Math.floor(h*.03);y<Math.floor(h*.39);y++)for(let x=Math.floor(w*.16);x<Math.floor(w*.84);x++){
        const i=(y*w+x)*4,d=Math.abs(on[i]-off[i])+Math.abs(on[i+1]-off[i+1])+Math.abs(on[i+2]-off[i+2]);
        delta+=d;if(d>8)changed++;count++;}
      return {changed,meanDelta:delta/(count*3),intensity:g.headlights.spots[0].intensity,
        groundNormal:g.terrainMat.normalScale.x,gl:gl.getError()};}""")
    check(result["changed"] > 100 and 0.5 < result["meanDelta"] < 25 and result["intensity"] == 8 and
          abs(result["groundNormal"] - .22) < 1e-7 and result["gl"] == 0 and not errors,
          "full-effects daylight: headlights remain visible without washing out the foreground", {"result": result, "errors": errors[:3]})
    context.close()


def test_cancel(browser, base):
    context = browser.new_context(viewport={"width": 320, "height": 180}, device_scale_factor=1)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""(() => {
      const nativeFetch=window.fetch.bind(window);window.__slowVehicle={started:0,aborted:0};
      window.fetch=(url,options={})=>String(url).includes('/vehicles/concept.glb')
        ? new Promise((resolve,reject)=>{
          window.__slowVehicle.started++;
          const signal=options.signal;
          signal.addEventListener('abort',()=>{window.__slowVehicle.aborted++;reject(new DOMException('cancelled','AbortError'));},{once:true});
          setTimeout(()=>{if(!signal.aborted)nativeFetch(url,options).then(resolve,reject);},10000);
        }) : nativeFetch(url,options);
    })();""")
    page.goto(f"{base}/?q=low&fx=0&audio=0&auto=0&traffic=0", wait_until="domcontentloaded", timeout=90000)
    page.wait_for_function("window.__game", timeout=180000)
    page.evaluate("""async()=>{const g=window.__game;g.loop.stop();await g.driver.visualReady;
      g.driver.setProfile('miravel');window.__superseded=g.driver.visualReady;}""")
    page.wait_for_function("window.__slowVehicle.started===1", timeout=30000)
    result = page.evaluate("""async()=>{const g=window.__game;g.driver.setProfile('terra');const status=await g.driver.visualReady;
      const old=await window.__superseded;g.step(1);return {status,old,profile:g.profile.id,asset:g.assembly.asset,
        started:window.__slowVehicle.started,aborted:window.__slowVehicle.aborted,gl:g.renderer.getContext().getError()};}""")
    check(result == {"status": "ready", "old": "stale", "profile": "terra", "asset": "Boxy Off-Roader", "started": 1, "aborted": 1, "gl": 0} and not errors,
          "rapid garage swap aborts a slow transfer and never installs its stale model", {"result": result, "errors": errors})
    context.close()


def test_missing(browser, base):
    context, page, errors, requests = open_game(browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0", blocked="grand-tourer.glb", size=(320, 180))
    result = page.evaluate("""async()=>{const g=window.__game;const status=await g.driver.visualReady;const x=g.car.x,z=g.car.z;
      g.input.simulate('KeyW',true);g.tick(180);g.input.simulate('KeyW',false);g.step(1);
      return {status,kind:g.assembly.kind||'procedural',distance:Math.hypot(g.car.x-x,g.car.z-z),
        fatal:!document.querySelector('#fatal').classList.contains('hidden'),gl:g.renderer.getContext().getError()};}""")
    check(result["status"] == "fallback" and result["kind"] == "procedural" and result["distance"] > 2 and not result["fatal"] and result["gl"] == 0,
          "missing vehicle: fallback remains driveable without a fatal error", result)
    unexpected = [e for e in errors if "404" not in e and "Failed to load resource" not in e]
    check(not unexpected, "missing vehicle: no unexpected browser errors", unexpected[:3])
    context.close()
    context, page, errors, requests = open_game(browser, base, "q=low&fx=0&audio=0&auto=0&traffic=0&hero=0", size=(320, 180))
    state = page.evaluate("""async()=>({status:await window.__game.driver.visualReady, kind:window.__game.assembly.kind||'procedural'})""")
    check(state == {"status": "procedural", "kind": "procedural"} and not any("/assets/vehicles/" in r for r in requests),
          "hero=0: procedural mode does not request detailed assets", state)
    check(not errors, "procedural opt-out: no browser errors", errors[:3])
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
                test_legacy_save(browser, base)
                test_fleet(browser, base)
                test_headlights(browser, base)
                test_effect_lifecycle(browser, base)
                test_daylight_headlight(browser, base)
                test_cancel(browser, base)
                test_missing(browser, base)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("\nHERO BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
