// Procedural sky: a Rayleigh/Mie single-scattering approximation and a
// raymarched 3-D cloud layer. The visible dome is animated; the cheaper 2-D
// cloud approximation in the HDR PMREM is rebaked only when the sun changes.
import * as THREE from "three";
import { shaderCompiles } from "./glcheck.js";

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w;
}`;

const SKY_COMMON = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform float uSunIntensity;
uniform float uTime;
uniform float uCloudCover;
uniform vec3 uCamera;
varying vec3 vDir;

// Analytic single-scattering approximation: wavelength-dependent Rayleigh
// extinction and phase, plus a forward-scattering Mie aerosol phase lobe.
vec3 atmosphere(vec3 dir) {
  float elev = max(dir.y, 0.0);
  float mu = clamp(dot(dir, uSunDir), -1.0, 1.0);
  float airMass = 1.0 / (0.18 + elev * 2.8);
  vec3 betaR = vec3(0.19, 0.40, 0.82);
  vec3 extinction = exp(-betaR * airMass * 0.36);
  float rayleighPhase = 0.75 * (1.0 + mu * mu);
  float g = 0.76;
  float miePhase = (1.0 - g * g) / pow(max(0.04, 1.0 + g * g - 2.0 * g * mu), 1.5);
  vec3 rayleigh = (vec3(1.0) - extinction) * betaR * rayleighPhase * 0.26;
  vec3 zenith = uTop * (0.72 + 0.28 * rayleighPhase) + rayleigh;
  float haze = exp(-elev * 7.0);
  vec3 col = mix(zenith, uHorizon * 0.76 + rayleigh * 0.45, haze * 0.86);
  col += uSunCol * miePhase * (0.012 + haze * 0.012);
  float d = max(mu, 0.0);
  float glow = pow(d, 220.0) * 0.75 + pow(d, 24.0) * 0.13;
  float disc = smoothstep(0.99935, 0.99975, d);
  return col + uSunCol * (glow + disc * uSunIntensity);
}
`;

// Noise for the inexpensive static PMREM cloud layer and shader fallback.
const LAYER_NOISE = /* glsl */ `
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
    mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0)), f.x), f.y);
}
`;
const FRAG_LAYER = /* glsl */ `${SKY_COMMON}${LAYER_NOISE}
void main() {
  vec3 dir = normalize(vDir);
  vec3 col = atmosphere(dir);
  if (dir.y > 0.0 && uCloudCover > 0.0) {
    vec2 p = dir.xz / (dir.y + 0.12) * 1.6 + vec2(uTime * 0.001, uTime * 0.0004);
    float n = 0.65 * noise2(p) + 0.35 * noise2(p * 2.1 + vec2(17.0, 8.0));
    float cloud = smoothstep(0.47, 0.72, n) * smoothstep(0.0, 0.22, dir.y) * uCloudCover;
    vec3 light = mix(uHorizon * 0.7, uSunCol, 0.5) * (0.8 + 0.2 * max(dot(dir, uSunDir), 0.0));
    col = mix(col, light, clamp(cloud * 0.68, 0.0, 1.0));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FRAG_PLAIN = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform float uSunIntensity;
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  float t = smoothstep(-0.02, 0.55, dir.y);
  vec3 col = mix(uHorizon, uTop, t);
  float d = max(dot(dir, uSunDir), 0.0);
  col += uSunCol * (pow(d, 220.0) * 0.9 + pow(d, 24.0) * 0.18 +
    smoothstep(0.99935, 0.99975, d) * uSunIntensity);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function volumeFragment(steps) {
  return /* glsl */ `#define CLOUD_STEPS ${steps}
${SKY_COMMON}
float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x);
  float b = mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x);
  float c = mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x);
  float d = mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
float cloudDensity(vec3 p) {
  float h = clamp((p.y - 900.0) / 750.0, 0.0, 1.0);
  float layer = smoothstep(0.0, 0.20, h) * (1.0 - smoothstep(0.72, 1.0, h));
  p.xz += vec2(uTime * 7.0, uTime * 2.7);
  float n = (noise3(p * 0.0018) + 0.38 * noise3(p * 0.0041 + vec3(18.0, 37.0, 12.0))) / 1.38;
  return smoothstep(0.43, 0.68, n) * layer * uCloudCover;
}
void main() {
  vec3 dir = normalize(vDir);
  vec3 col = atmosphere(dir);
  if (dir.y > 0.035 && uCloudCover > 0.001) {
    // Integrate transmittance through an actual 3-D density field in a slab.
    vec3 ro = uCamera;
    float start = max(0.0, (900.0 - ro.y) / dir.y);
    float end = min(16000.0, (1650.0 - ro.y) / dir.y);
    float stepLen = max(0.0, end - start) / float(CLOUD_STEPS);
    float trans = 1.0;
    vec3 cloudLight = vec3(0.0);
    float sunAngle = max(dot(dir, uSunDir), 0.0);
    for (int i = 0; i < CLOUD_STEPS; i++) {
      float travel = start + (float(i) + 0.5) * stepLen;
      vec3 p = ro + dir * travel;
      float density = cloudDensity(p);
      float alpha = 1.0 - exp(-density * stepLen * 0.0024);
      float heightLight = clamp((p.y - 900.0) / 750.0, 0.0, 1.0);
      vec3 shade = mix(vec3(0.28, 0.36, 0.43), uHorizon * 0.66, 0.35);
      vec3 lit = mix(uHorizon, uSunCol, 0.55) * (0.78 + 0.22 * heightLight);
      vec3 light = mix(shade, lit, clamp(0.55 + heightLight * 0.3 - density * 0.2, 0.0, 1.0));
      light += uSunCol * pow(sunAngle, 12.0) * 0.18;
      cloudLight += trans * alpha * light;
      trans *= 1.0 - alpha;
    }
    float horizonFade = smoothstep(0.035, 0.16, dir.y);
    col = mix(col, cloudLight + col * trans, horizonFade);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
}

export function createSky(renderer, scene, { tier = "high" } = {}) {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.85).normalize() },
    uTop: { value: new THREE.Color("#3469a6") },
    uHorizon: { value: new THREE.Color("#e0c9a4") },
    uSunCol: { value: new THREE.Color("#ffd9a0") },
    uSunIntensity: { value: 18.0 },
    uTime: { value: 0 }, uCloudCover: { value: 1 }, uCamera: { value: new THREE.Vector3() },
  };
  const cloudSteps = tier === "low" ? 4 : tier === "mid" ? 6 : 9;
  const gl = renderer.getContext();
  let visibleFrag = volumeFragment(cloudSteps), envFrag = FRAG_LAYER, cloudMode = "volume";
  const volumeOk = shaderCompiles(gl, VERT, visibleFrag);
  const layerOk = shaderCompiles(gl, VERT, envFrag);
  if (!layerOk) envFrag = FRAG_PLAIN;
  if (!volumeOk) {
    visibleFrag = layerOk ? FRAG_LAYER : FRAG_PLAIN;
    cloudMode = layerOk ? "layer" : "plain";
  }
  const geo = new THREE.SphereGeometry(2600, 40, 20);
  const matDisplay = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: visibleFrag,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: true,
  });
  const matEnv = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: envFrag,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  });
  const dome = new THREE.Mesh(geo, matDisplay);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);
  const envScene = new THREE.Scene(), envDome = new THREE.Mesh(geo, matEnv);
  envDome.frustumCulled = false;
  envScene.add(envDome);
  const hdrSupported = !!gl.getExtension("EXT_color_buffer_float");
  const pmrem = hdrSupported ? new THREE.PMREMGenerator(renderer) : null;
  let envRT = null, dirty = true;
  function bake() {
    if (!pmrem) { dirty = false; return null; }
    const prev = envRT;
    envRT = pmrem.fromScene(envScene, 0.0, 1, 5000);
    scene.environment = envRT.texture;
    prev?.dispose();
    dirty = false;
    return envRT;
  }
  let elevation = 0.24, azimuth = 3.7;
  function setSun(el, az) {
    elevation = el; azimuth = az;
    const ce = Math.cos(elevation);
    uniforms.uSunDir.value.set(ce * Math.cos(azimuth), Math.sin(elevation), ce * Math.sin(azimuth)).normalize();
    const low = 1 - Math.min(1, elevation / 0.6);
    uniforms.uSunCol.value.setRGB(1.0, 0.86 - low * 0.22, 0.66 - low * 0.34);
    dirty = true;
  }
  function follow(position) {
    if (!position) return;
    dome.position.copy(position);
    uniforms.uCamera.value.copy(position);
  }
  function update(dt = 0) {
    if (Number.isFinite(dt) && dt > 0) uniforms.uTime.value = (uniforms.uTime.value + dt) % 36000;
    if (dirty) bake();
  }
  setSun(elevation, azimuth);
  bake();
  return {
    update, follow, setSun, uniforms, dome, cloudMode, cloudSteps,
    get sunDir() { return uniforms.uSunDir.value; },
    get sunColor() { return uniforms.uSunCol.value; },
    get envTexture() { return envRT ? envRT.texture : null; },
    get sunIntensity() { return uniforms.uSunIntensity.value; },
    hdrSupported,
    dispose() {
      scene.remove(dome);
      if (scene.environment === envRT?.texture) scene.environment = null;
      geo.dispose(); matDisplay.dispose(); matEnv.dispose(); envRT?.dispose(); pmrem?.dispose();
    },
  };
}
