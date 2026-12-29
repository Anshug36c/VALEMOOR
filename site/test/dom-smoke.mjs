// DOM smoke test (M5): drives the real UI modules (input, HUD, economy, menu,
// touch) through jsdom, then runs the M5 browser selftests against a stand-in
// game object. Needs jsdom, which is NOT a repo dependency:
//   npm i --prefix /tmp/domtest jsdom@24
//   NODE_PATH=/tmp/domtest/node_modules node site/test/dom-smoke.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire, register } from "node:module";
register("./boot-hooks.mjs", import.meta.url); // resolve the vendored three.js without a symlink
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(here, "..");
const SRC_DIR = path.join(SITE, "src");
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const dom0 = new JSDOM(`<!doctype html><html><body><canvas id="view"></canvas><div id="hud" class="hidden"><pre id="stats"></pre></div></body></html>`, { url: "http://localhost/", pretendToBeVisual: true });
const W = dom0.window;
globalThis.window = W; globalThis.document = W.document; globalThis.localStorage = W.localStorage;
globalThis.matchMedia = () => ({ matches: false });
globalThis.requestAnimationFrame = (f) => setTimeout(f, 16);
try { globalThis.location = W.location; } catch { /* node provides its own */ }

// ---- part 1: UI modules ----

const SRC = SRC_DIR;
const { createInput } = await import(SRC + "/core/input.js");
const { createHud, fmtCredits, fmtKmh, fmtGear, rpmFrac } = await import(SRC + "/ui/hud.js");
const { createEconomy, priceOf, sanitize } = await import(SRC + "/core/economy.js");
const { createMenu } = await import(SRC + "/ui/menu.js");
const { createTouch, touchWanted } = await import(SRC + "/ui/touch.js");
const { FLEET } = await import(SRC + "/vehicle/fleet.js");

let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const key = (type, code) => window.dispatchEvent(new W.KeyboardEvent(type, { code, bubbles: true }));
function ptr(el, type, id = 1) {
  const e = new W.MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "pointerId", { value: id });
  el.dispatchEvent(e);
}

// ---------- input ----------
const canvas = document.getElementById("view");
const events = [];
const input = createInput({ canvas, onAction: (a, d) => events.push([a, d]) });
key("keydown", "KeyL"); key("keyup", "KeyL");
ok(JSON.stringify(events) === '[["headlights",true],["headlights",false]]', "keyboard L → headlight edge action");
events.length = 0;
key("keydown", "KeyW"); input.update();
ok(input.actions.throttle === 1, "keyboard W → throttle");
key("keyup", "KeyW"); input.update();
ok(input.actions.throttle === 0, "keyup W → throttle released");
input.setVirtual("throttle", true); key("keydown", "KeyW"); key("keyup", "KeyW"); input.update();
ok(input.actions.throttle === 1, "touch GAS held survives a keyboard tap of W");
input.setVirtual("throttle", false); input.update();
ok(input.actions.throttle === 0, "touch GAS release → 0");
input.setVirtual("steerLeft", true); input.setVirtual("steerRight", true); input.update();
ok(input.actions.steer === 0, "both steer buttons → net 0");
input.setVirtual("steerRight", false); input.update();
ok(input.actions.steer === -1, "steer left only → -1");
input.setVirtual("steerLeft", false); input.update();
events.length = 0;
key("keydown", "Escape"); key("keyup", "Escape");
ok(JSON.stringify(events) === '[["pause",true],["pause",false]]', "Esc emits pause press+release");
events.length = 0;
input.tap("camera");
ok(JSON.stringify(events) === '[["camera",true],["camera",false]]', "tap emits press+release");
events.length = 0;
key("keydown", "KeyH"); key("keyup", "KeyH");
ok(events.some(([a, d]) => a === "hud" && d === true), "H key reaches onAction (was dead before M5)");
ptr(canvas, "pointerdown", 7); ptr(window, "pointermove", 7);
ok(true, "pointer drag path runs without throwing");
const look = input.consumeLook();
ok(look.dx === 0 && look.dy === 0, "drag delta with zero movementX is 0 (no crash)");

// ---------- hud formatters + DOM ----------
ok(fmtCredits(1234567) === "1,234,567 cr" && fmtCredits(-5) === "0 cr" && fmtCredits(NaN) === "0 cr", "fmtCredits");
ok(fmtKmh(199.6) === "200" && fmtKmh(-3) === "0" && fmtKmh(NaN) === "0", "fmtKmh");
ok(fmtGear(3) === "3" && fmtGear(9) === "6" && fmtGear(0, true) === "R", "fmtGear");
ok(rpmFrac(800) === 0 && rpmFrac(11000) === 1 && rpmFrac(50000) === 1, "rpmFrac clamps");
const hud = createHud();
hud.update({ kmh: 123.4, gear: 4, rpm: 6000, mode: "drive", credits: 2500 });
ok(document.querySelector('[data-k="kmh"]').textContent === "123", "HUD speed text");
ok(document.querySelector('[data-k="cash"]').textContent === "2,500 cr", "HUD credits text");
hud.toast("Bump! −20 cr", "bad");
ok(document.querySelectorAll(".toast").length === 1, "toast appended");
for (let i = 0; i < 6; i++) hud.toast("t" + i, "info");
ok(document.querySelectorAll(".toast").length <= 4, "toasts capped at 4");

// ---------- economy ----------
const mem = new Map();
const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
const eco = createEconomy({ storage: store });
ok(eco.credits === 300 && eco.owns("kestrel") && eco.selected === "kestrel", "fresh save: 300 cr, kestrel owned+selected");
const sup = FLEET.find((p) => p.cls === "super");
ok(priceOf(sup) === 2500, "supercar price 2500");
const r1 = eco.buy(sup);
ok(!r1.ok && /need/.test(r1.reason), "cannot buy supercar with 300 cr: " + r1.reason);
eco.addDistance(20000); // +1000 cr
ok(Math.round(eco.credits) === 1300, "20 km → +1000 cr (300 → 1300): " + Math.round(eco.credits));
eco.addDistance(60000); // +3000 cr → 4300
ok(Math.round(eco.credits) === 4300, "60 km more → 4300 cr");
const r2 = eco.buy(sup);
ok(r2.ok && eco.owns(sup.id) && Math.round(eco.credits) === 1800, "buy supercar debits 2500 → 1800 left");
ok(eco.select(sup.id).ok && eco.selected === sup.id, "select owned car");
ok(eco.select("nimbus").ok === false && eco.selected === sup.id, "select unowned car is refused");
eco.event("nearMiss"); eco.event("bump");
eco.save(true);
const eco2 = createEconomy({ storage: store });
ok(eco2.owns(sup.id) && eco2.selected === sup.id, "save persists owned + selected across reload");
ok(Math.abs(eco2.credits - eco.credits) < 1e-6, "save persists credits");
mem.set("valemoor.save", "{not json");
ok(createEconomy({ storage: store }).credits === 300, "corrupt save falls back to defaults");
const s = sanitize({ credits: "x", owned: ["bogus", "gt"], selected: "bogus", stats: { km: -4 } });
ok(s.credits === 300 && s.owned.includes("kestrel") && !s.owned.includes("bogus") && s.selected === "kestrel" && s.stats.km === 0, "sanitize drops bad fields");
ok(sanitize({ credits: 1e12 }).credits === 1e9, "credit cap at 1e9");
ok(eco.adjust(-1e9) === 0, "charge floors at zero");

// ---------- menu + garage ----------
const selectCalls = [];
const driver = { setProfile: (id) => { selectCalls.push(id); return { id }; } };
let camToggles = 0, apToggles = 0, audioToggles = 0, lightToggles = 0, graphicsApplied = null;
let graphicsBlocked = false;
const menu = createMenu({
  economy: eco, driver,
  graphics: { initial: { mode: "auto" }, recommended: "balanced", effective: () => "Current buffer: test",
    onApply: (selection) => { if (graphicsBlocked) return false; graphicsApplied = selection; return true; } },
  options: () => ({ camMode: "drive", autopilot: true, audio: true, headlights: lightToggles % 2 === 1,
    onCamera: () => camToggles++, onAutopilot: () => apToggles++, onAudio: () => audioToggles++, onHeadlights: () => lightToggles++ }),
});
ok(!menu.isOpen, "menu starts closed");
menu.escape();
ok(menu.isOpen && !document.getElementById("menu").classList.contains("hidden"), "Esc opens menu");
document.querySelector('[data-act="garage"]').click();
ok(document.querySelectorAll("#menu .car").length === 12, "garage lists 12 cars");
const gt = document.querySelector('#menu .car[data-id="strada"]');
gt.click();
ok(eco.owns("strada") === false && /Not enough/.test(document.querySelector('[data-k="status"]').textContent), "garage refuses an unaffordable GT when the wallet is empty");
menu.escape();
ok(menu.isOpen && document.querySelector(".garage").classList.contains("hidden"), "Esc inside garage returns to main menu, stays open");
menu.escape();
ok(!menu.isOpen, "second Esc closes the menu");
menu.open();
document.querySelector('[data-act="camera"]').click();
document.querySelector('[data-act="autopilot"]').click();
document.querySelector('[data-act="audio"]').click();
document.querySelector('[data-act="headlights"]').click();
ok(camToggles === 1 && apToggles === 1 && audioToggles === 1 && lightToggles === 1, "menu toggles call handlers once each");
ok(/on/.test(document.querySelector('[data-act="headlights"]').textContent), "headlight menu label tracks the option");
ok(/chase|free/.test(document.querySelector('[data-act="camera"]').textContent), "camera label updates");
menu.escape();

// buy & select a cheap car with enough credits
eco.adjust(5000);
menu.open(); document.querySelector('[data-act="garage"]').click();
document.querySelector('#menu .car[data-id="stallion"]').click();
ok(eco.owns("stallion") && selectCalls.at(-1) === "stallion", "garage purchase swaps car via driver.setProfile");
menu.escape(); menu.escape();

// Graphics submenu: preset, all eight independent controls, failure and back.
menu.open(); document.querySelector('[data-act="graphics"]').click();
const gfx = document.querySelector("#menu .graphics");
const presetSelect = gfx.querySelector('[data-setting="preset"]');
ok(!gfx.classList.contains("hidden") && gfx.querySelectorAll('select[data-setting]').length === 9 && presetSelect.value === "auto",
  "graphics submenu exposes preset plus eight controls");
const downOnSelect = new W.KeyboardEvent("keydown", { code: "ArrowDown", bubbles: true, cancelable: true });
presetSelect.dispatchEvent(downOnSelect);
ok(!downOnSelect.defaultPrevented && input.actions.brake === 0, "arrow keys remain available to native graphics selects");
const spaceOnButton = new W.KeyboardEvent("keydown", { code: "Space", bubbles: true, cancelable: true });
gfx.querySelector('[data-act="back"]').dispatchEvent(spaceOnButton);
ok(!spaceOnButton.defaultPrevented && input.actions.handbrake === 0, "Space remains available to menu buttons");
presetSelect.value = "high"; presetSelect.dispatchEvent(new W.Event("change", { bubbles: true }));
ok(gfx.querySelector('[data-setting="textures"]').value === "high" && gfx.querySelector('[data-setting="antiAliasing"]').value === "4x",
  "choosing High fills the actual quality fields");
const antiAliasing = gfx.querySelector('[data-setting="antiAliasing"]');
antiAliasing.value = "2x"; antiAliasing.dispatchEvent(new W.Event("change", { bubbles: true }));
ok(presetSelect.value === "custom" && gfx.querySelector('[data-setting="textures"]').value === "high",
  "editing one control switches to Custom without losing other choices");
graphicsBlocked = true; gfx.querySelector('[data-act="graphics-apply"]').click();
ok(/Could not save/.test(gfx.querySelector('[data-k="graphics-status"]').textContent) && !graphicsApplied,
  "blocked storage reports failure and keeps the menu open");
graphicsBlocked = false; gfx.querySelector('[data-act="graphics-apply"]').click();
ok(graphicsApplied?.mode === "custom" && graphicsApplied.values.antiAliasing === "2x" && graphicsApplied.values.textures === "high",
  "Apply submits the selected custom settings");
menu.escape();
ok(menu.isOpen && gfx.classList.contains("hidden"), "Esc returns from Graphics to the pause menu");
menu.escape();

// ---------- touch ----------
ok(touchWanted("?touch=1", false) && !touchWanted("", false) && touchWanted("", true) && !touchWanted("?touch=0", true), "touch visibility rules");
const t = createTouch({ input, search: "?touch=1" });
ok(t.visible, "touch shown with ?touch=1");
const gas = document.querySelector('.tbtn[data-id="throttle"]');
ptr(gas, "pointerdown", 3);
input.update();
ok(input.actions.throttle === 1 && gas.classList.contains("on"), "GAS pointerdown → throttle 1");
ptr(gas, "pointerup", 3);
input.update();
ok(input.actions.throttle === 0, "GAS pointerup → throttle 0");
events.length = 0;
ptr(document.querySelector('.tbtn[data-id="headlights"]'), "pointerdown", 2);
ok(JSON.stringify(events) === '[["headlights",true],["headlights",false]]', "LIGHT tap → headlight press+release");
events.length = 0;
ptr(document.querySelector('.tbtn[data-id="menu"]'), "pointerdown", 4);
ok(JSON.stringify(events) === '[["pause",true],["pause",false]]', "MENU tap → pause press+release");
t.setVisible(false);
ok(!t.visible, "touch hides while menu is open");
t.setVisible(true);




// ---- part 2: M5 browser selftests on a stand-in game ----
document.body.innerHTML = '<canvas id="view"></canvas>'; // fresh DOM for the stand-in game
{
const SRC = SRC_DIR;
const THREE = await import(pathToFileURL(path.join(SITE, "vendor/three/three.module.js")).href);
globalThis.THREE = THREE;
const terrain = await import(SRC + "/world/terrain.js");
const roadsMod = await import(SRC + "/world/roads.js");
const { createTraffic } = await import(SRC + "/vehicle/traffic.js");
const { createDriver } = await import(SRC + "/game/driver.js");
const { createEconomy } = await import(SRC + "/core/economy.js");
const { createInput } = await import(SRC + "/core/input.js");
const { createMenu } = await import(SRC + "/ui/menu.js");
const { createHud } = await import(SRC + "/ui/hud.js");
const { createTouch } = await import(SRC + "/ui/touch.js");
const { m5Checks } = await import(SRC + "/core/selftest-m5.js");
terrain.initTerrain(20261224);
const roads = roadsMod.buildRoads(20261224);
const scene = new THREE.Scene();
const economy = createEconomy({ storage: { getItem: () => null, setItem() {} }, key: "x" });
const driver = createDriver({ scene, roads, heightAt: terrain.heightAt, economy, autoOn: false, profileId: "kestrel" });
const traffic = createTraffic({ scene, centreline: roads.centreline, count: 10, seed: 20261224, start: driver.spawn });
const input = createInput({ canvas: document.getElementById("view"), onAction() {} });
const menu = createMenu({ economy, driver, options: () => ({ camMode: "drive", autopilot: false, audio: true, onCamera() {}, onAutopilot() {}, onAudio() {} }) });
const hud = createHud();
const touch = createTouch({ input, search: "?touch=1" });
const g = { tier: "high", scene, traffic, input, menu, hud, touch, driver, economy,
  get car() { return driver.car; }, get profile() { return driver.profile; } };
const res = m5Checks(g);
for (const r of res) { console.log(r.pass ? "PASS" : "FAIL", r.id, r.label, "—", r.detail); if (!r.pass) fails++; }

}

// ---- part 3: rotate prompt and orientation sync (M7) ----
{
  const { createOrient } = await import(pathToFileURL(path.join(SRC_DIR, "ui/orient.js")).href);
  const d = new JSDOM(`<!doctype html><html><body><div id="rotate"></div></body></html>`, { url: "http://localhost/" });
  const win = d.window, doc = win.document, rot = doc.getElementById("rotate");
  win.matchMedia = (q) => ({ matches: /pointer: coarse/.test(q) }); // a touch device
  win.innerWidth = 390; win.innerHeight = 844;
  let last = null;
  createOrient({ doc, win, onChange: (w, h) => { last = [w, h]; } });
  ok(doc.documentElement.dataset.orient === "portrait" && rot.classList.contains("show"), "rotate: touch device held upright shows the prompt");
  ok(last && last[0] === 390 && last[1] === 844, "rotate: onChange receives the current size");
  rot.dispatchEvent(new win.Event("click"));
  ok(!rot.classList.contains("show"), "rotate: 'Keep portrait' hides the prompt");
  win.innerWidth = 844; win.innerHeight = 390;
  win.dispatchEvent(new win.Event("resize"));
  ok(doc.documentElement.dataset.orient === "landscape" && !rot.classList.contains("show"), "rotate: landscape sets data-orient and keeps the prompt hidden");

  // a desktop window held tall must not nag: no touch, no prompt
  const d2 = new JSDOM(`<!doctype html><html><body><div id="rotate"></div></body></html>`, { url: "http://localhost/" });
  d2.window.matchMedia = () => ({ matches: false });
  d2.window.innerWidth = 500; d2.window.innerHeight = 900;
  createOrient({ doc: d2.window.document, win: d2.window, onChange: () => {} });
  ok(!d2.window.document.getElementById("rotate").classList.contains("show"), "rotate: desktop portrait window shows no prompt");
}

console.log(fails === 0 ? "\nDOM SMOKE: ALL PASS" : `\nDOM SMOKE: ${fails} FAILED`);
process.exit(fails ? 1 : 0);
