// A lightweight thin-foliage subsurface-scattering approximation for the
// existing instanced trees and shrubs. This is not volumetric diffusion: it
// adds Beer-Lambert thin-leaf, view-dependent back-lit transmission to PBR.
// The foliage is stylized canopy geometry, not individual scanned leaves.
import * as THREE from "three";

export function addFoliageScattering(material, sunDirection, strength = 0.28) {
  const uniforms = {
    uScatterSun: { value: sunDirection },
    uScatterColor: { value: new THREE.Color("#b9d47b") },
    uScatterStrength: { value: strength },
    uLeafThickness: { value: 0.52 },
    uLeafAbsorption: { value: new THREE.Vector3(0.8, 0.34, 1.15) },
  };
  const previousCompile = material.onBeforeCompile;
  const previousCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previousCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform vec3 uScatterSun;\nuniform vec3 uScatterColor;\nuniform float uScatterStrength;\nuniform float uLeafThickness;\nuniform vec3 uLeafAbsorption;"
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      vec3 scatterSun = normalize((viewMatrix * vec4(uScatterSun, 0.0)).xyz);
      float scatterBack = pow(max(dot(-normal, scatterSun), 0.0), 1.4);
      float scatterForward = pow(max(dot(normalize(vViewPosition), -scatterSun), 0.0), 3.0);
      // Beer-Lambert absorption through a thin leaf, with a bounded grazing path.
      vec3 leafTransmission = exp(-uLeafAbsorption * uLeafThickness / max(0.2, scatterBack));
      reflectedLight.directDiffuse += diffuseColor.rgb * uScatterColor * leafTransmission * uScatterStrength *
        scatterBack * (0.3 + 0.7 * scatterForward);`
    );
  };
  material.customProgramCacheKey = () => `${previousCacheKey.call(material)}|valemoor-foliage-scatter-v1`;
  material.userData.scattering = uniforms;
  material.needsUpdate = true;
  return uniforms;
}
