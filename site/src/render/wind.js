// Vertex-shader wind for instanced vegetation. The same deformation is applied
// to its depth material so directional-light shadows follow the moving leaves.
import * as THREE from "three";

export function createWind({ strength = 0.38, direction = [0.86, 0.51] } = {}) {
  const uniforms = {
    uWindTime: { value: 0 },
    uWindStrength: { value: strength },
    uWindDirection: { value: new THREE.Vector2(...direction).normalize() },
  };
  function attach(material) {
    const oldCompile = material.onBeforeCompile, oldKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      oldCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace(
        "#include <common>",
        "#include <common>\nuniform float uWindTime;\nuniform float uWindStrength;\nuniform vec2 uWindDirection;"
      ).replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec2 windOrigin = vec2(0.0);
        vec2 localWind = uWindDirection;
        #ifdef USE_INSTANCING
          windOrigin = instanceMatrix[3].xz;
          vec2 axisX = normalize(instanceMatrix[0].xz);
          vec2 axisZ = normalize(instanceMatrix[2].xz);
          localWind = vec2(dot(axisX, uWindDirection), dot(axisZ, uWindDirection));
        #endif
        float windHeight = max(transformed.y, 0.0);
        float windWeight = min(1.5, windHeight * windHeight * 0.055);
        float windPhase = dot(windOrigin, vec2(0.025, 0.019));
        float windGust = sin(uWindTime * 1.15 + windPhase) +
          0.34 * sin(uWindTime * 2.17 + windPhase * 1.8 + transformed.y * 0.6);
        transformed.xz += localWind * (uWindStrength * windWeight * windGust);`
      );
    };
    material.customProgramCacheKey = () => `${oldKey.call(material)}|valemoor-wind-v1`;
    material.userData.wind = uniforms;
    material.needsUpdate = true;
    return material;
  }
  return {
    uniforms, attach,
    update(dt) { if (Number.isFinite(dt) && dt > 0) uniforms.uWindTime.value = (uniforms.uWindTime.value + dt) % 36000; },
  };
}
