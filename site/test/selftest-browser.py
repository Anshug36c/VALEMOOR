#!/usr/bin/env python3
"""Run the in-page full-effects self-test across quality tiers.

Examples:
  python3 site/test/selftest-browser.py --mode assets
  python3 site/test/selftest-browser.py --mode procedural
  python3 site/test/selftest-browser.py --mode background --tiers low

Default Chromium uses SwiftShader; these checks do not measure real GPU FPS.
"""
import argparse
import http.server
import json
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1]
MODES = {
    "assets": "",
    "background": "&hero=0&asphalt=0&foliage=0",
    "procedural": "&hero=0&asphalt=0&foliage=0&horizon=0",
}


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
    parser.add_argument("--mode", choices=MODES, default="assets")
    parser.add_argument("--tiers", nargs="+", choices=["low", "mid", "high"], default=["low", "mid", "high"])
    parser.add_argument("--ground-off", action="store_true", help="exercise the fine-ground-only opt-out")
    parser.add_argument("--hardware", action="store_true")
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    failed = False
    try:
        with sync_playwright() as p:
            flags = ["--disable-dev-shm-usage"]
            if not args.hardware:
                flags += ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
            browser = p.chromium.launch(headless=True, args=flags)
            try:
                for tier in args.tiers:
                    context = browser.new_context(viewport={"width": 320, "height": 180}, device_scale_factor=1)
                    page = context.new_page()
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
                    try:
                        ground_flag = "&groundcontact=0" if args.ground_off else ""
                        page.goto(f"{base}/selftest.html?q={tier}&fx=4095&audio=0{MODES[args.mode]}{ground_flag}",
                                  wait_until="domcontentloaded", timeout=90000)
                        page.wait_for_function("window.__SELFTEST_RESULT__", timeout=240000)
                        state = page.evaluate("""()=>{const g=window.__game;return {report:window.__SELFTEST_RESULT__,
                          diagnostics:window.__diag(),gl:g.renderer.getContext().getError(),horizon:!!g.horizon,
                          visual:g.driver.visualStatus,road:g.graphics.asphaltScan?.status||null,
                          leaves:g.props.leafAtlas?.status||null,fineGround:g.roadContact?.stats.fineGround};}""")
                        expected_horizon = args.mode != "procedural"
                        expected_assets = args.mode == "assets"
                        valid = state["report"]["pass"] and state["gl"] == 0 and not errors and state["horizon"] == expected_horizon and \
                            state["fineGround"] == (not args.ground_off)
                        if expected_assets:
                            valid = valid and state["visual"] == "ready" and state["road"] == "ready" and state["leaves"] == "ready"
                        else:
                            valid = valid and state["visual"] == "procedural" and state["road"] is None and state["leaves"] is None
                        failed |= not valid
                        details = {"pass": valid, "failures": [r for r in state["report"]["results"] if not r["pass"]],
                                   "resource": [r for r in state["report"]["results"] if r["id"] in ("t4", "t4-peak", "t5")],
                                   "status": {k: state[k] for k in ("gl", "horizon", "visual", "road", "leaves", "fineGround")},
                                   "errors": errors[:4]}
                        print(args.mode, tier, json.dumps(details), flush=True)
                    finally:
                        context.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    if failed:
        raise SystemExit(1)
    print("SELFTEST BROWSER: ALL PASS", flush=True)


if __name__ == "__main__":
    main()
