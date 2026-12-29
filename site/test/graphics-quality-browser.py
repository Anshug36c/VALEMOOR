#!/usr/bin/env python3
"""M14 real-WebGL presets, persistence, mobile sizing and frame-work checks.

Default Chromium uses SwiftShader; its timings are NOT phone/GPU FPS. Set
PLAYWRIGHT_BROWSERS_PATH if Chromium is installed outside the default cache.
Run sequentially with the other WebGL suites on memory-constrained machines.
"""
import argparse
import base64
import http.server
import json
import statistics
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1]
KEY = "valemoor.graphics.v1"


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


def check(value, label, details=None):
    if not value:
        raise AssertionError(label + (": " + json.dumps(details) if details is not None else ""))
    print("PASS", label, flush=True)


def errors_for(page):
    errors = []
    page.on("pageerror", lambda error: errors.append("page: " + str(error)))
    page.on("console", lambda msg: errors.append(msg.type + ": " + msg.text)
            if msg.type == "error" or "shader disabled:" in msg.text or "post FX unavailable:" in msg.text else None)
    return errors


def wait_ready(page):
    page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
    page.wait_for_function("window.__game.post", timeout=180000)
    return page.evaluate("""async()=>{
      const g=window.__game;g.loop.stop();
      await Promise.all([g.driver.visualReady,g.graphics.asphaltScan?.ready,g.props.leafAtlas?.ready,g.photoscans?.ready]);
      g.step(2);return true;
    }""")


STATE = """async()=>{
  const T=await import('three'),g=window.__game,gl=g.renderer.getContext(),q=g.graphicsSettings.preference;
  const maps=new Set();g.assembly.group.traverse(o=>{for(const m of(Array.isArray(o.material)?o.material:[o.material]))
    if(m)for(const[k,t] of Object.entries(m))if(k!=='envMap'&&t?.isTexture&&t.generateMipmaps&&t.magFilter!==T.NearestFilter)maps.add(t);});
  return {build:g.BUILD,mode:q.mode,values:q.values,recommended:g.graphicsSettings.recommended,
    software:g.graphicsSettings.capabilities.software,mobile:g.graphicsSettings.capabilities.mobile,
    tier:g.tier,fx:g.fxBits,dpr:g.renderer.getPixelRatio(),buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
    postSamples:g.post.info.samples,maxSamples:g.renderer.capabilities.maxSamples,hdr:g.post.info.hdr,
    maxAniso:g.renderer.capabilities.getMaxAnisotropy(),maxShadowSize:Math.min(g.renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
    screen:g.post.screen?[g.post.screen.pass.uniforms.uResolution.value.x,g.post.screen.pass.uniforms.uResolution.value.y]:null,
    velocity:g.post.objectMotion?[g.post.objectMotion.target.width,g.post.objectMotion.target.height]:null,
    shadow:[g.shadows.mode,g.shadows.mapSize,g.shadows.cascades],far:g.camera.far,fog:g.scene.fog.density,
    road:[g.graphics.reflection.target.width,g.graphics.reflection.target.height,g.graphics.reflection.target.samples],
    cube:g.graphics.carReflection.target.width,aniso:g.graphics.anisotropy,vehicleAniso:[...new Set([...maps].map(t=>t.anisotropy))],
    roadAsset:g.graphics.asphaltScan?.status,roadUrls:g.graphics.asphaltScan?.urls,
    leaves:g.props.leafAtlas?.status,alpha:g.props.meshes[1].material.alphaToCoverage,
    shrubShared:g.props.meshes[4].material===g.props.meshes[1].material,roadsideShrubs:g.props.counts.roadsideShrubs,
    trees:g.props.counts.trees,shrubCount:g.props.counts.shrub,treeDepth:g.props.fractal.depth,
    foliageTriangles:g.props.meshes[1].geometry.attributes.position.count/3,
    car:g.driver.visualStatus,horizon:!!g.horizon,gl:gl.getError()};
}"""


def new_preset_page(browser, base, mode, *, no_float=False, size=(320, 180), dpr=1.25):
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=dpr)
    if mode:
        payload = json.dumps({"version": 1, "mode": mode})
        context.add_init_script(f"""(()=>{{if(!sessionStorage.getItem('graphics-test-seeded')){{
          localStorage.setItem({json.dumps(KEY)}, {json.dumps(payload)});sessionStorage.setItem('graphics-test-seeded','1');}}}})()""")
    if no_float:
        context.add_init_script("""(()=>{const original=WebGL2RenderingContext.prototype.getExtension;
          WebGL2RenderingContext.prototype.getExtension=function(name){return name==='EXT_color_buffer_float'?null:original.call(this,name);};})()""")
    page = context.new_page()
    errors = errors_for(page)
    page.goto(base + "/?audio=0&auto=0&traffic=0", wait_until="domcontentloaded", timeout=90000)
    wait_ready(page)
    return context, page, errors


def timings(page):
    return page.evaluate("""()=>{
      const g=window.__game,gl=g.renderer.getContext(),car=g.car;g.loop.stop();g.shadows.update();
      function measure(speed,n){car.speed=speed;g.post.render(()=>g.graphics.renderReflection(car));gl.finish();
        const times=[],draws=[],startRoad=g.graphics.reflection.captures,startVelocity=g.post.objectMotion?.renders||0;
        for(let i=0;i<n;i++){const t=performance.now();g.post.render(()=>g.graphics.renderReflection(car));gl.finish();
          times.push(performance.now()-t);draws.push(g.renderer.info.render.calls);}
        return {times,draws,roadCaptures:g.graphics.reflection.captures-startRoad,
          velocityRenders:(g.post.objectMotion?.renders||0)-startVelocity};}
      return {still:measure(0,8),moving:measure(25,8),gl:gl.getError()};
    }""")


def test_motion_after_fractional_resize(page, errors):
    # Exercise the order that once left the object-depth attachment incomplete:
    # moving -> parked (depth sampler detached) -> resize -> parked -> moving.
    parked = page.evaluate("""()=>{const g=window.__game,m=g.post.objectMotion,u=g.post.screen.pass.uniforms;
      g.car.speed=0;const n=m.renders;g.post.render();return {skipped:m.renders===n,detached:u.tObjectDepth.value===null};}""")
    page.set_viewport_size({"width":317,"height":191})
    page.wait_for_function("Math.abs(window.__game.camera.aspect-317/191)<0.001", timeout=30000)
    result = page.evaluate("""async()=>{
      const T=await import('three'),g=window.__game,gl=g.renderer.getContext(),m=g.post.objectMotion,u=g.post.screen.pass.uniforms;
      const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight,n=m.renders;
      g.car.speed=0;g.post.render();const parkedSkipped=m.renders===n,parkedDetached=u.tObjectDepth.value===null;
      const canv=document.createElement('canvas');canv.width=128;canv.height=128;const ctx=canv.getContext('2d');
      for(let y=0;y<8;y++)for(let x=0;x<8;x++){ctx.fillStyle=(x+y)%2?'#fff':'#050505';ctx.fillRect(x*16,y*16,16,16);}
      const tex=new T.CanvasTexture(canv);tex.colorSpace=T.SRGBColorSpace;
      const checker=new T.Mesh(new T.PlaneGeometry(3,3),new T.MeshBasicMaterial({map:tex,side:T.DoubleSide}));
      // Lift the target clear of the detailed car's roof so both beauty and
      // velocity passes see it, independent of which car model is active.
      checker.position.set(0,4,-1);checker.rotation.y=Math.PI;g.assembly.group.add(checker);g.assembly.group.updateWorldMatrix(true,true);
      g.camera.position.copy(g.assembly.group.localToWorld(new T.Vector3(0,4,-8)));
      g.camera.lookAt(g.assembly.group.localToWorld(new T.Vector3(0,4,0)));
      g.renderer.shadowMap.autoUpdate=false;g.car.speed=25;u.uAo.value=u.uRays.value=0;
      u.uMotion.value=1;u.uHeatStrength.value=0;
      function shot(enabled){checker.position.x=0;u.uObjectMotion.value=enabled;g.post.render();
        checker.position.x=.85;g.post.render();const data=new Uint8Array(width*height*4);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,data);return data;}
      const plain=shot(0),motion=shot(1);let different=0;
      for(let i=0;i<plain.length;i+=4)if(Math.abs(plain[i]-motion[i])+Math.abs(plain[i+1]-motion[i+1])+Math.abs(plain[i+2]-motion[i+2])>2)different++;
      const velocities=new Uint8Array(width*height*4);g.renderer.readRenderTargetPixels(m.target,0,0,width,height,velocities);
      let covered=0,moving=0;for(let i=0;i<velocities.length;i+=4)if(velocities[i+3]>128){covered++;
        if(Math.abs(velocities[i]-128)>2||Math.abs(velocities[i+1]-128)>2)moving++;}
      const old=g.renderer.getRenderTarget();g.renderer.setRenderTarget(m.target);
      const framebuffer=gl.checkFramebufferStatus(gl.FRAMEBUFFER);g.renderer.setRenderTarget(old);
      const output={buffer:[width,height],velocity:[m.target.width,m.target.height],depth:[m.target.depthTexture.image.width,m.target.depthTexture.image.height],
        screen:[u.uResolution.value.x,u.uResolution.value.y],parkedSkipped,parkedDetached,covered,moving,different,
        framebuffer,complete:gl.FRAMEBUFFER_COMPLETE,togglePreserved:u.uObjectMotion.value===1,gl:gl.getError()};
      g.assembly.group.remove(checker);checker.geometry.dispose();checker.material.dispose();tex.dispose();return output;
    }""")
    check(parked['skipped'] and parked['detached'] and result['parkedSkipped'] and result['parkedDetached'] and
          result['buffer'] == [396,238] and result['screen'] == result['velocity'] == result['depth'] == result['buffer'] and
          result['framebuffer'] == result['complete'] and result['gl'] == 0 and result['covered'] > 100 and
          result['moving'] > 50 and result['different'] > 50 and result['togglePreserved'] and not errors,
          'fractional-DPR resize restores a complete moving velocity framebuffer with measurable blur', result)


def test_presets(browser, base):
    results = {}
    for mode in ("performance", "balanced", "high", "ultra"):
        context, page, errors = new_preset_page(browser, base, mode)
        try:
            state = page.evaluate(STATE)
            stats = timings(page)
            results[mode] = {"state": state, "timing": stats}
            check(state["build"] == "m14.0" and state["mode"] == mode and state["car"] == state["roadAsset"] == state["leaves"] == "ready"
                  and state["horizon"] and state["gl"] == stats["gl"] == 0 and not errors,
                  mode + ": detailed scene, assets and WebGL", {"state": state, "errors": errors[:4]})
            expected_samples = min({"performance": 2, "balanced": 2, "high": 4, "ultra": 4}[mode], state["maxSamples"])
            check(state["postSamples"] == expected_samples and state["alpha"] and state["shrubShared"] and state["roadsideShrubs"] > 50,
                  mode + ": MSAA, leaf coverage and roadside foliage", state)
            check(all(value == state["aniso"] for value in state["vehicleAniso"]) and bool(state["vehicleAniso"]),
                  mode + ": detailed car texture filtering", state["vehicleAniso"])
            check(stats["still"]["velocityRenders"] == 0 and
                  (stats["moving"]["velocityRenders"] == 8 if mode in ("high", "ultra") else True),
                  mode + ": skip stationary velocity work and restore it when moving", stats)
            for phase in ("still", "moving"):
                values = stats[phase]["times"]
                print("MEASURE", mode, phase, json.dumps({"p50_ms": round(statistics.median(values), 2),
                      "max_ms": round(max(values), 2), "draws": stats[phase]["draws"],
                      "roadCaptures": stats[phase]["roadCaptures"], "velocityRenders": stats[phase]["velocityRenders"]}), flush=True)
            if mode == "high":
                test_motion_after_fractional_resize(page, errors)
        finally:
            context.close()
    p,b,h,u=(results[name]["state"] for name in ("performance","balanced","high","ultra"))
    check(p["buffer"][0] < b["buffer"][0] == h["buffer"][0] < u["buffer"][0], "resolution controls produce distinct drawing buffers", results)
    check(p["shadow"][:2] == ["single", min(1024,p["maxShadowSize"])] and b["shadow"][:2] == ["single", min(1536,b["maxShadowSize"])] and
          h["shadow"][:2] == ["csm", min(2048,h["maxShadowSize"])] and u["shadow"][:2] == ["csm", min(3072,u["maxShadowSize"])],
          "shadow presets change actual map type and bounded size")
    check([p["cube"],b["cube"],h["cube"],u["cube"]] == [32,64,128,256] and
          p["road"][0] < b["road"][0] < h["road"][0] < u["road"][0] and
          h["road"][2] == min(2,h["maxSamples"]) and u["road"][2] == min(2,u["maxSamples"]),
          "reflection presets change planar resolution, samples and car probe")
    check(all("-1k.webp" in url for url in p["roadUrls"] + b["roadUrls"]) and
          all("-2k.webp" in url for url in h["roadUrls"] + u["roadUrls"]) and
          [s["aniso"] for s in (p,b,h,u)] == [max(1,min(request,s["maxAniso"] or 1)) for s,request in zip((p,b,h,u),(4,4,8,16))],
          "texture presets select actual assets and supported anisotropy")
    check(p["treeDepth"] == b["treeDepth"] == 3 and h["treeDepth"] == u["treeDepth"] == 4 and
          p["trees"] < b["trees"] < h["trees"] < u["trees"] and u["foliageTriangles"] > h["foliageTriangles"],
          "vegetation presets alter instance and crown detail")
    check([p["far"],b["far"],h["far"],u["far"]] == [2600,3600,5200,5200] and
          p["screen"] is None and b["screen"] is not None and not (b["fx"] & 1024) and (h["fx"] & 1024),
          "view distance and post-processing controls affect projection and effects")
    for name,state in (("balanced",b),("high",h),("ultra",u)):
        check(state["screen"] == state["buffer"] and (state["velocity"] in (None,state["buffer"])),
              name + ": integer colour, depth and velocity sizes match", state)
    return results


def test_menu_persistence(browser, base):
    context = browser.new_context(viewport={"width": 480, "height": 270}, device_scale_factor=1)
    context.add_init_script(f"""(()=>{{if(!sessionStorage.getItem('graphics-test-seeded')){{
      localStorage.setItem({json.dumps(KEY)},JSON.stringify({{mode:'ultra'}}));sessionStorage.setItem('graphics-test-seeded','1');}}}})()""")
    page=context.new_page();errors=errors_for(page)
    try:
        page.goto(base + "/?q=low&fx=4095&audio=0&auto=0&traffic=0", wait_until="domcontentloaded", timeout=90000)
        wait_ready(page)
        override=page.evaluate("""k=>{const g=window.__game;return {tier:g.tier,legacy:g.graphicsSettings.legacyTier,
          fx:g.fxBits,saved:JSON.parse(localStorage.getItem(k)).mode};}""", KEY)
        check(override == {"tier":"low", "legacy":"low", "fx":4095, "saved":"ultra"},
              'legacy q/fx diagnostics override but do not rewrite the stored preference', override)
        page.evaluate("window.__game.economy.adjust(123)")
        before = page.evaluate("window.__game.economy.credits")
        page.evaluate("window.__game.menu.open()")
        page.click('[data-act="graphics"]')
        check(page.locator('.graphics select[data-setting]').count() == 9, "pause menu shows the preset and eight controls")
        preset=page.locator('[data-setting="preset"]');preset.focus();page.keyboard.press('Home');page.keyboard.press('ArrowDown')
        check(preset.input_value() == 'performance', 'desktop keyboard can operate the native preset select')
        page.select_option('[data-setting="preset"]', "performance")
        values={"resolution":"0.65","textures":"ultra","shadows":"medium","reflections":"ultra",
                "antiAliasing":"off","vegetation":"low","viewDistance":"far","postProcessing":"light"}
        for key,value in values.items(): page.select_option(f'[data-setting="{key}"]',value)
        check(page.input_value('[data-setting="preset"]') == "custom", "independent edits select Custom")
        with page.expect_navigation(wait_until="domcontentloaded", timeout=90000):
            page.click('[data-act="graphics-apply"]', timeout=30000)
        wait_ready(page)
        state = page.evaluate(STATE)
        saved = page.evaluate("k=>JSON.parse(localStorage.getItem(k))", KEY)
        after = page.evaluate("window.__game.economy.credits")
        check(state["mode"] == "custom" and state["values"] == values and saved["values"] == values and before == after and
              "q=" not in page.url and "fx=" not in page.url and "audio=0" in page.url,
              "Apply persists controls and economy, clears diagnostic overrides, and reloads", {"state":state,"url":page.url,"errors":errors[:5]})
        check(state["postSamples"] == 0 and state["aniso"] == max(1,min(16,state["maxAniso"] or 1)) and
              state["shadow"][:2] == ["single",min(1536,state["maxShadowSize"])] and
              state["cube"] == 256 and state["treeDepth"] == 3 and state["far"] == 3600 and state["screen"] is None and not state["alpha"],
              "mixed custom controls independently reach the renderer", state)
        page.reload(wait_until="domcontentloaded", timeout=90000);wait_ready(page)
        persisted = page.evaluate(STATE)
        check(persisted["mode"] == "custom" and persisted["values"] == values and persisted["gl"] == 0 and not errors,
              "custom settings and clean WebGL survive a second reload", errors[:5])
        page.goto(base + '/?q=auto&fx=0&audio=0&auto=0&traffic=0',wait_until='domcontentloaded',timeout=90000)
        page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')",timeout=180000)
        auto=page.evaluate("""k=>{const g=window.__game;g.loop.stop();g.step(2);return {mode:g.graphicsSettings.preference.mode,
          recommended:g.graphicsSettings.recommended,fx:g.fxBits,post:!!g.post,saved:JSON.parse(localStorage.getItem(k)).mode,
          gl:g.renderer.getContext().getError()};}""",KEY)
        check(auto['mode']=='auto' and auto['recommended'] in ('performance','balanced','high') and auto['fx']==0 and
              not auto['post'] and auto['saved']=='custom' and auto['gl']==0,
              'explicit q=auto and fx=0 override saved custom settings for one load',auto)
        page.goto(base + '/?fx=invalid&audio=0&auto=0&traffic=0',wait_until='domcontentloaded',timeout=90000)
        wait_ready(page)
        invalid=page.evaluate("""()=>{const g=window.__game;return {mode:g.graphicsSettings.preference.mode,fx:g.fxBits,
          gl:g.renderer.getContext().getError()};}""")
        check(invalid == {"mode":"custom","fx":479,"gl":0} and not errors,
              'invalid fx falls back to the saved preset effects outside a legacy q diagnostic', {"state":invalid,"errors":errors[:5]})
    finally: context.close()


def test_blocked_storage(browser, base):
    context=browser.new_context(viewport={"width":320,"height":180},device_scale_factor=1)
    context.add_init_script("""Object.defineProperty(window,'localStorage',{configurable:true,get(){
      throw new DOMException('Storage denied','SecurityError');}});""")
    page=context.new_page();errors=errors_for(page)
    try:
        page.goto(base+'/?audio=0&auto=0&traffic=0',wait_until='domcontentloaded',timeout=90000);wait_ready(page)
        switched=page.evaluate("""()=>{const g=window.__game;g.economy.adjust(123);const before=g.camState.mode;
          g.input.simulate('KeyC',true);g.input.simulate('KeyC',false);g.menu.open();
          return {before,after:g.camState.mode,credits:g.economy.credits,mode:g.graphicsSettings.preference.mode,
            gl:g.renderer.getContext().getError()};}""")
        check(switched['before'] != switched['after'] and switched['credits'] == 423 and
              switched['mode'] == 'auto' and switched['gl'] == 0 and not errors,
              'game and camera remain usable when localStorage access is blocked', {'state':switched,'errors':errors[:5]})
        page.click('[data-act="graphics"]');page.select_option('[data-setting="preset"]','high')
        page.evaluate("window.__storagePageMarker='same page'")
        page.click('[data-act="graphics-apply"]')
        blocked=page.evaluate("""()=>({status:document.querySelector('[data-k=graphics-status]').textContent,
          marker:window.__storagePageMarker,credits:window.__game.economy.credits,open:window.__game.menu.isOpen,
          fatal:!document.querySelector('#fatal').classList.contains('hidden')})""")
        check('Could not save' in blocked['status'] and blocked['marker']=='same page' and blocked['credits']==423 and
              blocked['open'] and not blocked['fatal'] and not errors,
              'blocked graphics save reports an error without reloading or losing progress', {'state':blocked,'errors':errors[:5]})
    finally:context.close()


def test_phone(browser, base, artifacts):
    context = browser.new_context(viewport={"width": 301, "height": 431}, device_scale_factor=1.75, is_mobile=True, has_touch=True,
        user_agent="Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")
    page=context.new_page();errors=errors_for(page)
    try:
        page.goto(base + "/?audio=0&auto=0&traffic=0", wait_until="domcontentloaded", timeout=90000);wait_ready(page)
        state=page.evaluate(STATE)
        baseline_errors=list(errors)
        scale=float(state['values']['resolution'])
        expected_buffer=[int(301*1.75*scale),int(431*1.75*scale)]
        check(state["mode"] == "auto" and state["mobile"] and state["recommended"] in ("performance","balanced") and
              (not state["software"] or state["recommended"] == "performance") and
              state["buffer"] == expected_buffer and state["gl"] == 0,
              "Android-shaped fractional-DPR viewport picks a conservative automatic preset",state)
        # Capture both the scene and the real mobile settings panel.
        png=page.evaluate("window.__game.post.render(()=>window.__game.graphics.renderReflection(window.__game.car));window.__game.renderer.domElement.toDataURL('image/png')")
        if artifacts:
            artifacts.mkdir(parents=True,exist_ok=True)
            (artifacts/"phone-performance.png").write_bytes(base64.b64decode(png.split(',')[1]))
        page.evaluate("document.getElementById('rotate')?.classList.remove('show');window.__game.menu.open();document.querySelector('[data-act=graphics]').click()")
        check(page.locator('.graphics select[data-setting]').count() == 9, "phone graphics controls are present")
        if artifacts:
            page.screenshot(path=str(artifacts/"phone-graphics-menu.png"), timeout=90000)
        metrics=page.evaluate("""()=>{const panel=document.querySelector('#menu .panel'),apply=document.querySelector('[data-act=graphics-apply]');
          panel.scrollTop=panel.scrollHeight;const a=apply.getBoundingClientRect(),p=panel.getBoundingClientRect();
          return {scroll:panel.scrollTop,applyTop:a.top,applyBottom:a.bottom,panelTop:p.top,panelBottom:p.bottom};}""")
        check(metrics['scroll']>0 and metrics['applyTop']>=metrics['panelTop'] and metrics['applyBottom']<=metrics['panelBottom'],
              'phone settings scroll to the Apply button',metrics)
        page.evaluate("window.__game.menu.close()")
        page.set_viewport_size({"width":431,"height":301})
        page.wait_for_function("Math.abs(window.__game.camera.aspect-431/301)<0.001",timeout=30000)
        after=page.evaluate("""()=>{const g=window.__game,gl=g.renderer.getContext();g.car.speed=25;g.post.render();
          return {buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],aspect:g.camera.aspect,gl:gl.getError()};}""")
        check(after["buffer"] == list(reversed(expected_buffer)) and after["gl"] == 0 and not baseline_errors and not errors,
              "phone rotation resizes fractional-DPR buffers without WebGL errors", {"after":after,"errors":errors[:5]})
    finally: context.close()


def test_simulated_capabilities(browser,base):
    # Only reported capability metadata is simulated. The selected rendering
    # backend is unchanged; this does not measure the named device's FPS.
    context=browser.new_context(viewport={"width":320,"height":180},device_scale_factor=1.5,is_mobile=True,has_touch=True,
        user_agent="Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")
    context.add_init_script("""(()=>{
      Object.defineProperty(navigator,'hardwareConcurrency',{configurable:true,get:()=>8});
      Object.defineProperty(navigator,'deviceMemory',{configurable:true,get:()=>8});
      const ext=WebGL2RenderingContext.prototype.getExtension, param=WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getExtension=function(name){return name==='WEBGL_debug_renderer_info'?{UNMASKED_RENDERER_WEBGL:0x9246}:ext.call(this,name);};
      WebGL2RenderingContext.prototype.getParameter=function(name){return name===0x9246?'Simulated mobile GPU':param.call(this,name);};
    })()""")
    page=context.new_page();errors=errors_for(page)
    try:
        page.goto(base + '/?audio=0&auto=0&traffic=0',wait_until='domcontentloaded',timeout=90000);wait_ready(page)
        s=page.evaluate(STATE)
        check(s['mobile'] and not s['software'] and s['mode']=='auto' and s['recommended']=='balanced' and
              s['values']['postProcessing']=='standard' and s['screen'] is not None and s['gl']==0 and not errors,
              'simulated capable mobile metadata selects Balanced (rendering backend unchanged)',{'state':s,'errors':errors[:5]})
    finally:context.close()


def test_no_float(browser,base):
    context,page,errors=new_preset_page(browser,base,"high",no_float=True,size=(240,135),dpr=1)
    try:
        s=page.evaluate(STATE)
        check(not s["hdr"] and s["road"][2] == min(2,s["maxSamples"]) and s["gl"] == 0 and not errors,
              "high preset uses multisampled byte fallback without float render targets",{"state":s,"errors":errors[:5]})
    finally: context.close()


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--hardware',action='store_true');parser.add_argument('--artifacts',type=Path)
    args=parser.parse_args()
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),QuietHandler)
    threading.Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}'
    try:
        with sync_playwright() as p:
            flags=['--disable-dev-shm-usage', '--window-size=1024,768']
            if not args.hardware:flags+=['--use-angle=swiftshader','--enable-unsafe-swiftshader']
            browser=p.chromium.launch(headless=True,args=flags)
            try:
                test_presets(browser,base);test_menu_persistence(browser,base);test_blocked_storage(browser,base)
                test_phone(browser,base,args.artifacts);test_simulated_capabilities(browser,base);test_no_float(browser,base)
            finally:browser.close()
    finally:server.shutdown();server.server_close()
    print('GRAPHICS QUALITY: ALL PASS (software timings are not device FPS)',flush=True)


if __name__ == '__main__':main()
