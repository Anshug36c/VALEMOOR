// Metallic automotive flake under a real three.js physical clearcoat lobe.
// The cell noise is material-local, so the flakes move with the car rather
// than swimming in screen space. This is a stochastic material approximation.
export function applyCarFlake(material, strength = 0.65) {
  const uniforms = { uFlakeStrength: { value: strength } };
  const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>", "#include <common>\nvarying vec3 vPaintPosition;"
    ).replace(
      "#include <begin_vertex>", "#include <begin_vertex>\nvPaintPosition = position;"
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      `#include <common>
      varying vec3 vPaintPosition;
      uniform float uFlakeStrength;
      float vmFlakeHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`
    ).replace(
      "#include <clearcoat_normal_fragment_maps>",
      `#include <clearcoat_normal_fragment_maps>
      #ifdef USE_CLEARCOAT
        vec3 vmCell = floor(vPaintPosition * 115.0);
        float vmA = vmFlakeHash(vmCell), vmB = vmFlakeHash(vmCell + 19.73);
        float vmMask = smoothstep(0.66, 0.96, vmFlakeHash(vmCell + 7.11));
        float vmFootprint = max(length(dFdx(vPaintPosition * 115.0)), length(dFdy(vPaintPosition * 115.0)));
        float vmFade = 1.0 - smoothstep(1.0, 4.0, vmFootprint);
        vec3 vmTilt = vec3(vmA - 0.5, vmB - 0.5, (vmA - vmB) * 0.35);
        clearcoatNormal = normalize(clearcoatNormal + vmTilt * vmMask * vmFade * uFlakeStrength);
      #endif`
    );
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|valemoor-clearcoat-flake-v1`;
  material.userData.flake = uniforms;
  material.needsUpdate = true;
  return uniforms;
}
