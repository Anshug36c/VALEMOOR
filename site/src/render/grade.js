import * as THREE from "three";
import { shaderCompiles } from "./glcheck.js";
// Colour grade (M7, fx bit 8): a display-space pass after the output stage.
// Warm highlights and cool shadows (golden-hour split tone), a soft S-curve for
// contrast, and a gentle vignette. Uniforms are tunable from the console:
//   __game.post.grade.uniforms.uWarm.value = 0.2
export const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uWarm: { value: 0.14 },     // highlight warmth, 0..1
    uCool: { value: 0.08 },      // shadow coolness, 0..1
    uContrast: { value: 0.13 },  // S-curve blend, 0..1
    uVignette: { value: 0.2 },   // edge darkening, 0..1
    uSaturation: { value: 0.08 },
    uGrain: { value: 0.002 },
    uSharpness: { value: 0.12 },
    uTexel: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uWarm;
    uniform float uCool;
    uniform float uContrast;
    uniform float uVignette;
    uniform float uSaturation;
    uniform float uGrain;
    uniform float uSharpness;
    uniform vec2 uTexel;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = clamp(tex.rgb, 0.0, 1.0);
      // Modest contrast-limited sharpening: avoid boosting noise in flat
      // regions or overshooting strong silhouettes into bright/dark halos.
      if (uSharpness > 0.001) {
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;
        vec3 lo = min(c, min(min(n, s), min(e, w)));
        vec3 hi = max(c, max(max(n, s), max(e, w)));
        float contrast = dot(hi - lo, vec3(0.2126, 0.7152, 0.0722));
        float gate = smoothstep(0.012, 0.055, contrast) * (1.0 - smoothstep(0.18, 0.42, contrast));
        c = clamp(c + (c - (n + s + e + w) * 0.25) * uSharpness * gate, lo, hi);
      }
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 warm = vec3(1.0, 0.93, 0.8);
      vec3 cool = vec3(0.84, 0.93, 1.0);
      c = mix(c, c * warm, uWarm * smoothstep(0.4, 0.95, l));
      c = mix(c, c * cool, uCool * (1.0 - smoothstep(0.08, 0.5, l)));
      c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
      c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + uSaturation);
      vec2 d = vUv - 0.5;
      float v = 1.0 - uVignette * dot(d, d) * 2.2;
      c *= clamp(v, 0.0, 1.0);
      float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      c += grain * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), tex.a);
    }`,
};

// Runtime guard for this shader (see glcheck.js).
export function gradeCompiles(gl) {
  return shaderCompiles(gl, GRADE_SHADER.vertexShader, GRADE_SHADER.fragmentShader);
}
