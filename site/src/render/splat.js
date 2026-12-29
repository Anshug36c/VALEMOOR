// Four tileable generated material layers blended by per-vertex terrain masks.
// The PBR material and its existing normal/roughness maps are retained.
import * as THREE from "three";
import { buildNoiseField } from "./surface-maps.js";

export function createSplatMaps({ size = 128, seed = 1, anisotropy = 1 } = {}) {
  const field = buildNoiseField(size, seed);
  const names = ["grass", "soil", "rock", "snow"];
  const palettes = [[236, 250, 216], [248, 220, 184], [218, 216, 205], [252, 253, 255]];
  const maps = {};
  for (let layer = 0; layer < names.length; layer++) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4;
      const n = field[i];
      const detail = layer === 0 ? Math.sin((x * 8 + y * 3) * Math.PI * 2 / size) * 0.035 :
        layer === 1 ? Math.sin((x * 5 - y * 7) * Math.PI * 2 / size) * 0.025 :
        layer === 2 ? Math.abs(Math.sin((x * 3 + y * 5) * Math.PI * 2 / size)) * -0.045 : 0.015;
      const light = Math.max(0, 0.78 + n * 0.34 + detail);
      for (let c = 0; c < 3; c++) data[o + c] = Math.min(255, Math.round(palettes[layer][c] * light));
      data[o + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.name = `valemoor.splat.${names[layer]}`;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.max(1, Math.min(16, anisotropy || 1));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    maps[names[layer]] = tex;
  }
  return { ...maps, dispose() { Object.values(maps).forEach((t) => t.dispose()); } };
}

export function applySplatMapping(material, maps) {
  const uniforms = {
    uSplatGrass: { value: maps.grass }, uSplatSoil: { value: maps.soil },
    uSplatRock: { value: maps.rock }, uSplatSnow: { value: maps.snow },
    uSplatStrength: { value: 1 },
  };
  const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nattribute vec4 splatWeights;\nvarying vec4 vSplatWeights;\nvarying vec2 vSplatUv;"
    ).replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvSplatWeights = splatWeights;\nvSplatUv = uv;"
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform sampler2D uSplatGrass;\nuniform sampler2D uSplatSoil;\nuniform sampler2D uSplatRock;\nuniform sampler2D uSplatSnow;\nuniform float uSplatStrength;\nvarying vec4 vSplatWeights;\nvarying vec2 vSplatUv;"
    ).replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec4 splat = max(vSplatWeights, vec4(0.0));
      splat /= max(dot(splat, vec4(1.0)), 0.0001);
      vec3 layerColor = texture2D(uSplatGrass, vSplatUv * 1.5).rgb * splat.x +
        texture2D(uSplatSoil, vSplatUv * 1.1).rgb * splat.y +
        texture2D(uSplatRock, vSplatUv * 0.8).rgb * splat.z +
        texture2D(uSplatSnow, vSplatUv * 1.3).rgb * splat.w;
      diffuseColor.rgb *= mix(vec3(1.0), layerColor, clamp(uSplatStrength, 0.0, 1.0));`
    );
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|valemoor-splat-v1`;
  material.userData.splat = uniforms;
  material.needsUpdate = true;
  return uniforms;
}
