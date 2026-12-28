// M7 section: rotation fit, rotate prompt rule, post FX flags, grade shader.
// All pure functions (no three.js, no DOM). Called from node-test.mjs.
import { orientationOf, fitVfov, shouldShowRotate } from "../src/core/screen.js";
import { parseFx, FX, ALL_FX, NEEDS_COMPOSER } from "../src/render/fx.js";
import { GRADE_SHADER, gradeCompiles } from "../src/render/grade.js";

const hfov = (v, a) => (2 * Math.atan(Math.tan((v * Math.PI) / 360) * a) * 180) / Math.PI;

export function runM7Section({ ok }) {
  // orientation
  ok(orientationOf(1280, 720) === "landscape", "orientation: 1280x720 is landscape");
  ok(orientationOf(390, 844) === "portrait", "orientation: 390x844 is portrait");
  ok(orientationOf(500, 500) === "landscape", "orientation: square counts as landscape");

  // landscape keeps the spec FOV exactly
  ok(fitVfov(62, 16 / 9) === 62, "fit: 16:9 leaves 62° untouched");
  ok(fitVfov(70, 1.0) === 70, "fit: square leaves FOV untouched");

  // portrait keeps at least 65° horizontal, capped vertically
  const phone = fitVfov(62, 390 / 844);
  ok(hfov(phone, 390 / 844) >= 64.99, `fit: phone portrait keeps ≥65° horizontal (got ${hfov(phone, 390 / 844).toFixed(1)}°)`);
  ok(phone <= 110 + 1e-9, `fit: phone vertical FOV capped at 110° (got ${phone.toFixed(1)}°)`);
  const tab = fitVfov(62, 768 / 1024);
  ok(hfov(tab, 768 / 1024) >= 64.99 && tab < phone, "fit: tablet portrait needs less vertical FOV than a phone");
  ok(fitVfov(62, 0.3) === 110, "fit: extreme aspect hits the 110° cap");
  let mono = true;
  for (let a = 0.4; a < 1; a += 0.05) if (fitVfov(62, a + 0.05) > fitVfov(62, a) + 1e-9) mono = false;
  ok(mono, "fit: widening the window never increases the vertical FOV");

  // rotate prompt: only portrait + touch + not dismissed
  const combos = [
    [true, true, false, true], [true, false, false, false], [false, true, false, false],
    [true, true, true, false], [false, false, false, false],
  ];
  const rotOk = combos.every(([p, c, d, want]) => shouldShowRotate({ portrait: p, coarse: c, dismissed: d }) === want);
  ok(rotOk, "rotate prompt: shown only for portrait touch devices that have not dismissed it");

  // FX flags
  ok(parseFx("") === ALL_FX, "fx: maximum-quality default");
  ok(parseFx("?q=low") === ALL_FX, "fx: quality mask is independent of tier");
  ok(parseFx("?fx=0") === 0, "fx: ?fx=0 turns optional effects off");
  ok(parseFx("?fx=8") === 8, "fx: ?fx=8 enables only the grade");
  ok(parseFx("?fx=15") === 15, "fx: legacy 15 mask remains compatible");
  ok(parseFx(`?fx=${ALL_FX}`) === ALL_FX, "fx: full mask is accepted");
  ok(parseFx(`?fx=${ALL_FX + 1}`) === ALL_FX && parseFx("?fx=-1") === ALL_FX, "fx: out-of-range values fall back");
  ok(parseFx("?fx=abc") === ALL_FX && parseFx("?fx=2.5") === ALL_FX, "fx: non-integer values fall back");
  ok(NEEDS_COMPOSER === (FX.BLOOM | FX.POST | FX.GRADE | FX.AO | FX.VOLUMETRIC | FX.MOTION), "fx: depth effects and grading need the composer");
  ok((NEEDS_COMPOSER & FX.WET) === 0, "fx: wet road alone does not need the composer");

  // grade shader: uniforms declared in GLSL match the JS uniform table
  const frag = GRADE_SHADER.fragmentShader;
  const declared = [...frag.matchAll(/uniform\s+\w+\s+(\w+);/g)].map((m) => m[1]).sort();
  const js = Object.keys(GRADE_SHADER.uniforms).sort();
  ok(JSON.stringify(declared) === JSON.stringify(js), `grade: GLSL uniforms match JS (${declared.join(",")})`);
  const balance = (t) => [...t].reduce((n, ch) => n + (ch === "{" ? 1 : ch === "}" ? -1 : 0), 0);
  ok(balance(frag) === 0 && balance(GRADE_SHADER.vertexShader) === 0, "grade: braces balance in both shaders");
  ok(/gl_FragColor/.test(frag) && /texture2D/.test(frag), "grade: uses the GLSL-1 names three maps for ShaderMaterial");
  ok(GRADE_SHADER.uniforms.uWarm.value >= 0 && GRADE_SHADER.uniforms.uVignette.value <= 1, "grade: default strengths are in range");

  // runtime guard: a fake context that rejects the fragment stage must disable the grade
  const fakeGl = (failStage) => {
    const log = [];
    return {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3,
      createShader: (t) => ({ t }),
      shaderSource: (sh, src) => { sh.src = src; },
      compileShader: (sh) => { sh.good = !(failStage === "frag" && sh.t === 2) && !(failStage === "vert" && sh.t === 1); log.push(sh.t); },
      getShaderParameter: (sh) => sh.good,
      getShaderInfoLog: () => "fake error",
      deleteShader: () => {},
    };
  };
  ok(gradeCompiles(fakeGl("none")) === true, "grade guard: compiling both stages passes");
  ok(gradeCompiles(fakeGl("frag")) === false, "grade guard: a fragment error disables the grade pass");
  ok(gradeCompiles(fakeGl("vert")) === false, "grade guard: a vertex error disables the grade pass");
}
