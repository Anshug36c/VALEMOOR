// Animated procedural lake surface, with an optional mirrored scene capture.
// Wave distortion and shoreline fade are visual approximations, not fluid simulation.
import * as THREE from "three";
import { shaderCompiles } from "./glcheck.js";
import { lakeShape } from "../world/terrain.js";

const VERT = /* glsl */ `
uniform float uTime;
uniform vec2 uCenter;
uniform vec2 uRadius;
uniform float uLakeY;
uniform mat4 uWaterReflectionMatrix;
varying vec4 vWaterReflection;
varying vec3 vWaterWorld;
varying float vWaterRadius;
void main() {
  vec3 p = position;
  vec2 world = uCenter + p.xz * uRadius;
  float r = length(uv * 2.0 - 1.0);
  float shore = 1.0 - smoothstep(0.82, 1.0, r);
  float wave = sin(world.x * 0.065 + world.y * 0.027 + uTime * 0.9) * 0.06 +
    sin(world.x * -0.034 + world.y * 0.091 - uTime * 0.7) * 0.035;
  p.y += wave * shore;
  vWaterWorld = vec3(world.x, uLakeY + p.y, world.y);
  vWaterReflection = uWaterReflectionMatrix * vec4(vWaterWorld, 1.0);
  vWaterRadius = r;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uCamera;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform sampler2D uWaterReflection;
uniform float uWaterReflectionStrength;
varying vec4 vWaterReflection;
varying vec3 vWaterWorld;
varying float vWaterRadius;
void main() {
  float edge = 1.0 - smoothstep(0.955, 1.0, vWaterRadius);
  if (edge < 0.001) discard;
  vec2 p = vWaterWorld.xz;
  float a = p.x * 0.065 + p.y * 0.027 + uTime * 0.9;
  float b = p.x * -0.034 + p.y * 0.091 - uTime * 0.7;
  float c = p.x * 0.13 - p.y * 0.105 + uTime * 1.2;
  vec3 n = normalize(vec3(-0.14 * cos(a) + 0.08 * cos(b) - 0.025 * cos(c), 1.0,
    -0.06 * cos(a) - 0.14 * cos(b) + 0.025 * cos(c)));
  if (!gl_FrontFacing) n = -n;
  vec3 view = normalize(uCamera - vWaterWorld);
  float fresnel = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 5.0);
  vec3 reflected = reflect(-view, n);
  vec3 sky = mix(uHorizon * 0.75, uTop * 1.25 + vec3(0.035, 0.055, 0.07),
    smoothstep(0.0, 0.65, max(reflected.y, 0.0)));
  float shallow = smoothstep(0.65, 1.0, vWaterRadius);
  vec3 body = mix(vec3(0.018, 0.105, 0.13), vec3(0.085, 0.27, 0.25), shallow);
  float ripple = 0.96 + 0.04 * sin(a * 1.5 + b);
  vec3 col = mix(body * ripple, sky, clamp(0.28 + 0.68 * fresnel, 0.0, 0.96));
  if (uWaterReflectionStrength > 0.001 && vWaterReflection.w > 0.0) {
    vec2 projected = vWaterReflection.xy / vWaterReflection.w;
    float inside = step(0.0, projected.x) * step(projected.x, 1.0) *
      step(0.0, projected.y) * step(projected.y, 1.0);
    vec2 distorted = clamp(projected + n.xz * 0.008, 0.001, 0.999);
    vec3 planar = texture2D(uWaterReflection, distorted).rgb;
    col = mix(col, planar, clamp(uWaterReflectionStrength * inside * (0.30 + 0.70 * fresnel), 0.0, 0.8));
  }
  float glint = pow(max(dot(reflect(-normalize(uSunDir), n), view), 0.0), 100.0);
  col += uSunCol * glint * 1.5;
  float foam = smoothstep(0.91, 0.985, vWaterRadius) * (0.5 + 0.5 * sin(a * 2.0 + b * 1.7));
  col = mix(col, uHorizon * 0.8, foam * 0.16);
  float dist = length(uCamera - vWaterWorld);
  float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
  gl_FragColor = vec4(col, edge * 0.93);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createWater({ scene, renderer, lakes, sky }) {
  const gl = renderer.getContext();
  const supported = shaderCompiles(gl, VERT, FRAG);
  const clock = { value: 0 }, camera = { value: new THREE.Vector3() };
  const meshes = [], materials = [], geometries = [];
  for (const lake of lakes) {
    const geo = new THREE.CircleGeometry(1, 96);
    geo.rotateX(-Math.PI / 2);
    const position = geo.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i);
      const shape = lakeShape(Math.atan2(z, x), lake.phase || 0);
      position.setX(i, x * shape); position.setZ(i, z * shape);
    }
    position.needsUpdate = true;
    geo.computeBoundingSphere();
    const uniforms = {
      uTime: clock, uCamera: camera,
      uCenter: { value: new THREE.Vector2(lake.x, lake.z) },
      uRadius: { value: new THREE.Vector2(lake.rx, lake.rz) },
      uLakeY: { value: lake.y }, uSunDir: { value: sky.sunDir }, uSunCol: { value: sky.sunColor },
      uWaterReflection: { value: null }, uWaterReflectionMatrix: { value: new THREE.Matrix4() },
      uWaterReflectionStrength: { value: 0 },
      uTop: sky.uniforms.uTop, uHorizon: sky.uniforms.uHorizon,
      uFogColor: { value: scene.fog?.color || new THREE.Color("#cbb995") },
      uFogDensity: { value: scene.fog?.density ?? 0 },
    };
    const mat = supported ? new THREE.ShaderMaterial({
      uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: true,
    }) : new THREE.MeshStandardMaterial({
      color: "#397f83", metalness: 0.12, roughness: 0.24, transparent: true,
      opacity: 0.86, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "lake-water";
    mesh.position.set(lake.x, lake.y, lake.z);
    mesh.scale.set(lake.rx, 1, lake.rz);
    mesh.userData.lake = lake;
    scene.add(mesh);
    meshes.push(mesh); materials.push(mat); geometries.push(geo);
  }
  return {
    meshes, lakes, mode: supported ? "shader" : "standard-fallback",
    uniforms: { time: clock, camera },
    update(dt, cameraPosition) {
      if (Number.isFinite(dt) && dt > 0) clock.value = (clock.value + dt) % 36000;
      if (cameraPosition) camera.value.copy(cameraPosition);
    },
    dispose() {
      for (const mesh of meshes) scene.remove(mesh);
      geometries.forEach((g) => g.dispose()); materials.forEach((m) => m.dispose());
    },
  };
}
