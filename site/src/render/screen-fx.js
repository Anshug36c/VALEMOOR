// Depth-aware screen effects: SSAO, sun shafts, local heat shimmer and
// camera/per-object motion blur. These are screen-space approximations, not
// path-traced lighting; moving rigid objects provide a separate velocity pass.
import * as THREE from "three";
import { shaderCompiles } from "./glcheck.js";
import { FX } from "./fx.js";

export const SCREEN_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    tObjectVelocity: { value: null },
    tObjectDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uInvProjection: { value: new THREE.Matrix4() },
    uInvViewProjection: { value: new THREE.Matrix4() },
    uPreviousViewProjection: { value: new THREE.Matrix4() },
    uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
    uSunColor: { value: new THREE.Color(1, 0.75, 0.45) },
    uSunVisibility: { value: 0 },
    uProjectionScale: { value: 1 },
    uHistory: { value: 0 },
    uAo: { value: 0 },
    uRays: { value: 0 },
    uMotion: { value: 0 },
    uObjectMotion: { value: 0 },
    uHeatUv: { value: new THREE.Vector2(0.5, 0.5) },
    uHeatDepth: { value: 1 },
    uHeatStrength: { value: 0 },
    uHeatVisibility: { value: 0 },
    uHeatTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform sampler2D tObjectVelocity;
    uniform sampler2D tObjectDepth;
    uniform vec2 uResolution;
    uniform mat4 uInvProjection;
    uniform mat4 uInvViewProjection;
    uniform mat4 uPreviousViewProjection;
    uniform vec2 uSunUv;
    uniform vec3 uSunColor;
    uniform float uSunVisibility;
    uniform float uProjectionScale;
    uniform float uHistory;
    uniform float uAo;
    uniform float uRays;
    uniform float uMotion;
    uniform float uObjectMotion;
    uniform vec2 uHeatUv;
    uniform float uHeatDepth;
    uniform float uHeatStrength;
    uniform float uHeatVisibility;
    uniform float uHeatTime;
    varying vec2 vUv;
    vec3 viewAt(vec2 uv, float depth) {
      vec4 p = uInvProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      return p.xyz / max(abs(p.w), 0.00001);
    }
    float hash12(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    void main() {
      float depth = texture2D(tDepth, vUv).r;
      vec2 heatUv = vUv;
      if (uHeatStrength > 0.0 && uHeatVisibility > 0.0) {
        vec2 heatDelta = (vUv - uHeatUv) * vec2(uResolution.x / uResolution.y, 1.0);
        float heatShape = 1.0 - smoothstep(0.025, 0.19, length(heatDelta));
        float heatUnoccluded = smoothstep(uHeatDepth - 0.001, uHeatDepth + 0.001, depth);
        float phase = uHeatTime * 3.4;
        vec2 shimmer = vec2(sin(vUv.y * 116.0 + phase + sin(vUv.x * 53.0 - phase)),
          cos(vUv.x * 78.0 - phase * 0.8 + sin(vUv.y * 63.0 + phase)));
        heatUv = clamp(vUv + shimmer * uHeatStrength * heatShape * heatUnoccluded * uHeatVisibility, 0.001, 0.999);
      }
      vec4 source = texture2D(tDiffuse, heatUv);
      vec3 color = source.rgb;
      if (uMotion > 0.5 && uHistory > 0.5 && depth < 0.99999) {
        vec4 world = uInvViewProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        world /= max(abs(world.w), 0.00001);
        vec4 previous = uPreviousViewProjection * world;
        if (previous.w > 0.0) {
          vec2 prevUv = previous.xy / previous.w * 0.5 + 0.5;
          vec2 velocity = (vUv - prevUv) * 0.55;
          if (uObjectMotion > 0.5) {
            vec4 objectVelocity = texture2D(tObjectVelocity, vUv);
            float objectDepth = texture2D(tObjectDepth, vUv).r;
            if (objectVelocity.a > 0.5 && abs(objectDepth - depth) < 0.0001) {
              velocity = (objectVelocity.rg - vec2(128.0 / 255.0)) * 0.25 * 0.55;
            }
          }
          float amount = length(velocity);
          if (amount > 0.0001) {
            velocity *= min(1.0, 0.028 / amount);
            vec3 blurred = color * 0.28;
            blurred += texture2D(tDiffuse, clamp(vUv - velocity * 0.50, 0.001, 0.999)).rgb * 0.18;
            blurred += texture2D(tDiffuse, clamp(vUv - velocity * 0.25, 0.001, 0.999)).rgb * 0.18;
            blurred += texture2D(tDiffuse, clamp(vUv + velocity * 0.25, 0.001, 0.999)).rgb * 0.18;
            blurred += texture2D(tDiffuse, clamp(vUv + velocity * 0.50, 0.001, 0.999)).rgb * 0.18;
            color = blurred;
          }
        }
      }
      if (uAo > 0.5 && depth < 0.99999) {
        vec3 center = viewAt(vUv, depth);
        vec3 n = normalize(cross(dFdx(center), dFdy(center)));
        if (n.z < 0.0) n = -n;
        float radiusPixels = clamp(0.5 * uResolution.y * uProjectionScale * 1.25 / max(1.0, -center.z), 2.0, 26.0);
        float angle = hash12(gl_FragCoord.xy) * 6.2831853;
        float occlusion = 0.0;
        for (int i = 0; i < 12; i++) {
          float a = angle + float(i) * 2.3999632;
          float ring = 0.3 + 0.7 * sqrt((float(i) + 0.5) / 12.0);
          vec2 offset = vec2(cos(a), sin(a)) * radiusPixels * ring / uResolution;
          vec2 sampleUv = clamp(vUv + offset, 0.001, 0.999);
          float sampleDepth = texture2D(tDepth, sampleUv).r;
          if (sampleDepth < 0.99999) {
            vec3 delta = viewAt(sampleUv, sampleDepth) - center;
            float distanceToSample = length(delta);
            float facing = max(dot(n, delta / max(distanceToSample, 0.0001)) - 0.08, 0.0);
            occlusion += facing * (1.0 - smoothstep(0.15, 2.5, distanceToSample));
          }
        }
        color *= 1.0 - clamp(occlusion * 0.14, 0.0, 0.5);
      }
      if (uRays > 0.5 && uSunVisibility > 0.001) {
        vec2 stepUv = (vUv - uSunUv) * 0.068;
        vec2 sampleUv = vUv;
        float scatter = 0.0;
        float weight = 1.0;
        for (int i = 0; i < 12; i++) {
          sampleUv -= stepUv;
          vec2 bounded = clamp(sampleUv, 0.001, 0.999);
          float sky = smoothstep(0.9994, 0.99999, texture2D(tDepth, bounded).r);
          float inside = step(0.0, sampleUv.x) * step(sampleUv.x, 1.0) * step(0.0, sampleUv.y) * step(sampleUv.y, 1.0);
          scatter += sky * weight * inside;
          weight *= 0.93;
        }
        float falloff = exp(-length((vUv - uSunUv) * vec2(uResolution.x / uResolution.y, 1.0)) * 1.6);
        color += uSunColor * (scatter / 12.0) * falloff * uSunVisibility * 0.20;
      }
      gl_FragColor = vec4(max(color, vec3(0.0)), source.a);
    }`,
};

export function screenCompiles(gl) {
  return shaderCompiles(gl, SCREEN_SHADER.vertexShader, SCREEN_SHADER.fragmentShader);
}

export function createScreenController({ ShaderPass, camera, sunDir, sunColor, bits }) {
  const pass = new ShaderPass(SCREEN_SHADER);
  const u = pass.uniforms;
  u.uAo.value = bits & FX.AO ? 1 : 0;
  u.uRays.value = bits & FX.VOLUMETRIC ? 1 : 0;
  u.uMotion.value = bits & FX.MOTION ? 1 : 0;
  u.uHeatStrength.value = bits & FX.VOLUMETRIC ? 0.006 : 0;
  pass.material.depthTest = false;
  pass.material.depthWrite = false;
  const draw = pass.render.bind(pass);
  pass.render = (renderer, writeBuffer, readBuffer, ...args) => {
    u.tDepth.value = readBuffer.depthTexture;
    draw(renderer, writeBuffer, readBuffer, ...args);
  };
  const current = new THREE.Matrix4();
  const previous = new THREE.Matrix4();
  const sunPoint = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const heatPoint = new THREE.Vector3();
  const lastPosition = new THREE.Vector3();
  const lastQuaternion = new THREE.Quaternion();
  let hasHistory = false;

  function resize(width, height, dpr) {
    u.uResolution.value.set(Math.max(1, width * dpr), Math.max(1, height * dpr));
    hasHistory = false;
  }
  function prepare(car = null) {
    camera.updateMatrixWorld();
    current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.uInvProjection.value.copy(camera.projectionMatrixInverse);
    u.uInvViewProjection.value.copy(current).invert();
    if (hasHistory && (lastPosition.distanceToSquared(camera.position) > 625 || lastQuaternion.angleTo(camera.quaternion) > 0.8)) hasHistory = false;
    u.uPreviousViewProjection.value.copy(hasHistory ? previous : current);
    u.uHistory.value = hasHistory ? 1 : 0;
    u.uProjectionScale.value = camera.projectionMatrix.elements[5];
    camera.getWorldDirection(forward);
    const facing = Math.max(0, Math.min(1, (forward.dot(sunDir) - 0.03) * 4));
    sunPoint.copy(camera.position).addScaledVector(sunDir, 1200).project(camera);
    u.uSunUv.value.set(sunPoint.x * 0.5 + 0.5, sunPoint.y * 0.5 + 0.5);
    u.uSunVisibility.value = facing;
    u.uSunColor.value.copy(sunColor);
    if (car && Number.isFinite(car.x + car.y + car.z)) {
      const heading = Number.isFinite(car.heading) ? car.heading : 0;
      const rear = (car.wheelbase || 2.5) * 0.6;
      heatPoint.set(car.x - Math.cos(heading) * rear, car.y + 0.65, car.z - Math.sin(heading) * rear).project(camera);
      u.uHeatUv.value.set(heatPoint.x * 0.5 + 0.5, heatPoint.y * 0.5 + 0.5);
      u.uHeatDepth.value = heatPoint.z * 0.5 + 0.5;
      u.uHeatVisibility.value = heatPoint.z > -1 && heatPoint.z < 1 && Math.abs(heatPoint.x) < 1.5 && Math.abs(heatPoint.y) < 1.5 ? 1 : 0;
    } else u.uHeatVisibility.value = 0;
    u.uHeatTime.value = performance.now() * 0.001;
  }
  function finish() {
    previous.copy(current);
    lastPosition.copy(camera.position);
    lastQuaternion.copy(camera.quaternion);
    hasHistory = true;
  }
  function setObjectMotion(motion) {
    u.tObjectVelocity.value = motion?.target.texture || null;
    u.tObjectDepth.value = motion?.target.depthTexture || null;
    u.uObjectMotion.value = motion ? 1 : 0;
  }
  return { pass, prepare, finish, resize, setObjectMotion };
}
