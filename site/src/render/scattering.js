// A lightweight thin-foliage subsurface-scattering approximation for the
// existing instanced trees and shrubs. This is not volumetric diffusion: it
// adds a warm, view-dependent back-lit transmission term to standard PBR.
import * as THREE from "three";

export function addFoliageScattering(material, sunDirection, strength = 0.28) {
  const uniforms = {
    uScatterSun: { value: sunDirection },
    uScatterColor: { value: new THREE.Color("#b9d47b") },
    uScatterStrength: { value: strength },
  };
  const previousCompile = material.onBeforeCompile;
  const previousCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previousCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform vec3 uScatterSun;\nuniform vec3 uScatterColor;\nuniform float uScatterStrength;"
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      vec3 scatterSun = normalize((viewMatrix * vec4(uScatterSun, 0.0)).xyz);
      float scatterBack = pow(max(dot(-normal, scatterSun), 0.0), 1.4);
      float scatterForward = pow(max(dot(normalize(vViewPosition), -scatterSun), 0.0), 3.0);
      reflectedLight.directDiffuse += diffuseColor.rgb * uScatterColor * uScatterStrength *
        scatterBack * (0.3 + 0.7 * scatterForward);`
    );
  };
  material.customProgramCacheKey = () => `${previousCacheKey.call(material)}|valemoor-foliage-scatter-v1`;
  material.userData.scattering = uniforms;
  material.needsUpdate = true;
  return uniforms;
}
