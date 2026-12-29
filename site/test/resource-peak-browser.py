#!/usr/bin/env python3
"""Sample multipass render counts over consecutive frames, not device FPS.

Example: python3 site/test/resource-peak-browser.py --tier low --mode procedural
"""
import argparse
import http.server
import json
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1]
MODES = {"assets": "", "background": "&hero=0&asphalt=0&foliage=0",
         "procedural": "&hero=0&asphalt=0&foliage=0&horizon=0"}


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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tier", choices=["low", "mid", "high"], default="low")
    parser.add_argument("--mode", choices=MODES, default="assets")
    parser.add_argument("--frames", type=int, default=24, choices=range(2, 121))
    parser.add_argument("--hardware", action="store_true")
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            flags = ["--disable-dev-shm-usage"]
            if not args.hardware:
                flags += ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
            browser = p.chromium.launch(headless=True, args=flags)
            page = browser.new_page(viewport={"width": 320, "height": 180}, device_scale_factor=1)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
            try:
                page.goto(f"http://127.0.0.1:{server.server_port}/?q={args.tier}&fx=4095&audio=0&auto=0{MODES[args.mode]}",
                          wait_until="domcontentloaded", timeout=90000)
                page.wait_for_function("window.__game?.post", timeout=180000)
                state = page.evaluate("""async frames=>{const g=window.__game;g.loop.stop();
                  await g.driver.visualReady;await g.graphics.asphaltScan?.ready;await g.props.leafAtlas?.ready;await g.photoscans?.ready;
                  g.tick(600);const probe=g.graphics.carReflection;
                  // Request a fresh six-face cycle on normal frames so every
                  // face, including the first one, contributes to the counts.
                  if(probe){for(let i=0;i<6&&probe.face>=0;i++)probe.render(g.car);
                    probe.requestCapture();}
                  const samples=[],faces=[];
                  for(let i=0;i<frames;i++){
                    const before=probe?.face;g.step(1);const d=window.__diag(),after=probe?.face;
                    // face is the *next* face; a transition -1→1 captured face 0.
                    if(probe&&i<6)faces.push(before<0&&after===1?0:before);
                    samples.push({draws:d.drawCalls,tris:d.triangles,materials:d.materials,textures:d.textures,
                      programs:d.programs,faceBefore:before,faceAfter:after});
                  }
                  const max=k=>Math.max(...samples.map(s=>s[k]));return {frames,faces,peak:{draws:max('draws'),triangles:max('tris'),
                    materials:max('materials'),textures:max('textures'),programs:max('programs')},samples,
                    gl:g.renderer.getContext().getError(),visual:g.driver.visualStatus,horizon:!!g.horizon};}""", args.frames)
                print(json.dumps({"tier": args.tier, "mode": args.mode, **state, "errors": errors[:4]}), flush=True)
                if state["gl"] != 0 or errors or (args.frames >= 6 and state["faces"] != [0, 1, 2, 3, 4, 5]):
                    raise SystemExit(1)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
