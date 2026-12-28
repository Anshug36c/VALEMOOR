// Steep parallax occlusion mapping for the UV-mapped asphalt. A small height
// field is ray-marched in tangent space, with a final intersection refinement.
// It changes shading/UVs only; the road silhouette and collision stay flat.
import * as THREE from "three";

export function applyParallax(material, heightMap, { scale = 0.035 } = {}) {
  if (!heightMap || !material.map || !material.normalMap) return null;
  const uniforms = { uParallaxHeight: { value: heightMap }, uParallaxScale: { value: scale } };
  const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform sampler2D uParallaxHeight;\nuniform float uParallaxScale;"
    ).replace(
      "#include <map_fragment>",
      `vec2 vmParallaxUv = vMapUv;
      #if defined(USE_MAP) && defined(USE_NORMALMAP_TANGENTSPACE) && !defined(USE_TANGENT)
        vec3 vmN = normalize(vNormal);
        mat3 vmTbn = getTangentFrame(-vViewPosition, vmN, vMapUv);
        vec3 vmV = normalize(vViewPosition);
        vec3 vmTangentView = vec3(dot(vmV, vmTbn[0]), dot(vmV, vmTbn[1]), dot(vmV, vmTbn[2]));
        vec2 vmStep = vmTangentView.xy / max(abs(vmTangentView.z), 0.22) * (uParallaxScale / 14.0);
        vmStep = clamp(vmStep, vec2(-0.012), vec2(0.012));
        float vmDepth = 0.0;
        float vmSurface = 1.0 - texture2D(uParallaxHeight, vmParallaxUv).r;
        vec2 vmLastUv = vmParallaxUv;
        float vmLastDepth = vmDepth, vmLastSurface = vmSurface;
        for (int vmI = 0; vmI < 14; vmI++) {
          if (vmDepth >= vmSurface) break;
          vmLastUv = vmParallaxUv; vmLastDepth = vmDepth; vmLastSurface = vmSurface;
          vmParallaxUv -= vmStep;
          vmDepth += 1.0 / 14.0;
          vmSurface = 1.0 - texture2D(uParallaxHeight, vmParallaxUv).r;
        }
        float vmAfter = vmSurface - vmDepth;
        float vmBefore = vmLastSurface - vmLastDepth;
        float vmWeight = clamp(vmAfter / min(-0.00001, vmAfter - vmBefore), 0.0, 1.0);
        vmParallaxUv = mix(vmParallaxUv, vmLastUv, vmWeight);
      #endif
      ${THREE.ShaderChunk.map_fragment.replaceAll("vMapUv", "vmParallaxUv")}`
    ).replace(
      "#include <roughnessmap_fragment>", THREE.ShaderChunk.roughnessmap_fragment.replaceAll("vRoughnessMapUv", "vmParallaxUv")
    ).replace(
      "#include <normal_fragment_maps>", THREE.ShaderChunk.normal_fragment_maps.replaceAll("vNormalMapUv", "vmParallaxUv")
    );
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|valemoor-parallax-v1`;
  material.userData.parallax = uniforms;
  material.needsUpdate = true;
  return uniforms;
}
