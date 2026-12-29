// Percentage-closer soft shadows for Three r188's *raw depth* BasicShadowMap.
// The directional CSM lights are orthographic: search for blocker depths,
// estimate the penumbra from receiver/blocker separation, then PCF-filter with
// that variable radius. The CSM itself still chooses and blends the cascades.
import { ShaderChunk } from "three";

const MARKER = "\t#else\n\t\tfloat getShadow( sampler2D shadowMap";
const END = "\n\t#endif\n\t#if NUM_SUN_LIGHT_SHADOWS";
const PCSS_BASIC = /* glsl */ `
  #else
    float vmPcssNoise(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }
    vec2 vmPcssDisk(int i, float count, float angle) {
      float r = sqrt((float(i) + 0.5) / count);
      float a = float(i) * 2.39996323 + angle;
      return vec2(cos(a), sin(a)) * r;
    }
    float vmPcssDepth(sampler2D map, vec2 uv) {
      float d = textureLod(map, clamp(uv, vec2(0.00001), vec2(0.99999)), 0.0).r;
      #ifdef USE_REVERSED_DEPTH_BUFFER
        d = 1.0 - d;
      #endif
      return d;
    }
    float getShadow(sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity,
      float shadowBias, float shadowRadius, vec4 shadowCoord) {
      shadowCoord.xyz /= shadowCoord.w;
      #ifdef USE_REVERSED_DEPTH_BUFFER
        shadowCoord.z -= shadowBias;
        float receiver = 1.0 - shadowCoord.z;
      #else
        shadowCoord.z += shadowBias;
        float receiver = shadowCoord.z;
      #endif
      bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 &&
        shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0 && receiver >= 0.0 && receiver <= 1.0;
      if (!inFrustum) return 1.0;
      vec2 texel = 1.0 / shadowMapSize;
      float angle = vmPcssNoise(gl_FragCoord.xy) * 6.2831853;
      float slopeBias = min(0.002, max(abs(dFdx(receiver)), abs(dFdy(receiver))) * 1.5);
      float blockerSum = 0.0, blockerCount = 0.0;
      float searchRadius = max(2.0, shadowRadius * 2.5);
      for (int i = 0; i < 8; i++) {
        float d = vmPcssDepth(shadowMap, shadowCoord.xy + vmPcssDisk(i, 8.0, angle) * texel * searchRadius);
        if (d < receiver - 0.000025 - slopeBias) { blockerSum += d; blockerCount += 1.0; }
      }
      if (blockerCount < 0.5) return 1.0;
      float blocker = blockerSum / blockerCount;
      // Normalized orthographic depth is linear. The scale corresponds to the
      // configured light depth range; clamp limits noisy far-field penumbras.
      float separation = max(0.0, receiver - blocker);
      float filterRadius = clamp(0.75 + separation * 1100.0 * shadowRadius * 0.35, 0.75, 12.0);
      float visibility = 0.0;
      for (int i = 0; i < 12; i++) {
        float d = vmPcssDepth(shadowMap, shadowCoord.xy + vmPcssDisk(i, 12.0, angle) * texel * filterRadius);
        visibility += step(receiver, d);
      }
      return mix(1.0, visibility / 12.0, shadowIntensity);
    }`;

/** Expand just the shadow chunk in a material shader; do not mutate global chunks. */
export function injectPcss(fragmentShader) {
  const chunk = ShaderChunk.shadowmap_pars_fragment;
  const start = chunk.indexOf(MARKER), end = chunk.indexOf(END, start);
  if (start < 0 || end < 0) throw new Error("unsupported three.js shadow chunk: PCSS could not be installed");
  if (!fragmentShader.includes("#include <shadowmap_pars_fragment>")) throw new Error("material has no shadow chunk");
  const patched = chunk.slice(0, start) + PCSS_BASIC + chunk.slice(end);
  return fragmentShader.replace("#include <shadowmap_pars_fragment>", patched);
}
