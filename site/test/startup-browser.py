#!/usr/bin/env python3
"""Cold local startup and subpath smoke test; not a device-speed benchmark.

Run: python3 site/test/startup-browser.py [--hardware]
Each case uses a fresh browser context, serves the game under /site/ as Pages
serves it under a repository subpath, and checks that local assets load there.
"""
import argparse
import http.server
import json
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *_args):
        pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass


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
                for tier, mask in [("low", 0), ("low", 4095), ("high", 4095)]:
                    context = browser.new_context(viewport={"width": 320, "height": 180}, device_scale_factor=1)
                    page = context.new_page()
                    errors, responses = [], []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)

                    def received(response):
                        if response.url.startswith(base + "/"):
                            headers = response.headers
                            length = headers.get("content-length", "0")
                            responses.append({"path": urlparse(response.url).path, "status": response.status,
                                              "length": int(length) if length.isdigit() else 0})

                    page.on("response", received)
                    try:
                        start = time.perf_counter()
                        page.goto(f"{base}/site/?q={tier}&fx={mask}&audio=0&auto=0", wait_until="domcontentloaded", timeout=90000)
                        page.wait_for_function("window.__game && document.querySelector('#loading').classList.contains('hidden')", timeout=180000)
                        first = time.perf_counter()
                        page.evaluate("window.__game.loop.stop()")
                        if mask:
                            page.wait_for_function("window.__game?.post", timeout=180000)
                        state = page.evaluate("""async()=>{
                          const g=window.__game;
                          await Promise.all([g.driver.visualReady,g.graphics.asphaltScan?.ready,g.props.leafAtlas?.ready,g.photoscans?.ready]);
                          g.step(2);return {build:g.BUILD,profile:g.profile.id,visual:g.driver.visualStatus,
                            road:g.graphics.asphaltScan?.status||null,leaves:g.props.leafAtlas?.status||null,
                            rocks:g.photoscans?.status||null,horizon:!!g.horizon,contact:g.roadContactStatus,
                            gl:g.renderer.getContext().getError()};
                        }""")
                        ready = time.perf_counter()
                        failed = [r for r in responses if r["status"] >= 400 or not r["path"].startswith("/site/")]
                        cars = [r["path"] for r in responses if "/assets/vehicles/" in r["path"] and r["path"].endswith(".glb")]
                        expected = state["build"] == "m13.0" and state["visual"] == "ready" and state["horizon"] and \
                            state["contact"] == "ready" and state["gl"] == 0 and len(cars) == 1
                        if mask:
                            expected = expected and state["road"] == state["leaves"] == state["rocks"] == "ready"
                        else:
                            expected = expected and state["road"] is None and state["leaves"] is None and state["rocks"] is None
                        result = {"tier": tier, "mask": mask, "firstReadySeconds": round(first - start, 2),
                                  "assetsReadySeconds": round(ready - start, 2), "responses": len(responses),
                                  "declaredBodyBytes": sum(r["length"] for r in responses), "cars": cars,
                                  "state": state, "failed": failed[:5], "errors": errors[:5]}
                        print(json.dumps(result), flush=True)
                        if not expected or failed or errors:
                            raise SystemExit(1)
                    finally:
                        context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("STARTUP / SUBPATH: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
