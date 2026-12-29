// Depth-reconstructed GTAO, shadowed single-scattering volume, screen shafts,
// heat shimmer and camera/per-object motion blur. These are real-time
// approximations; moving rigid objects provide a separate velocity pass.
// The GTAO horizon integration is adapted from three.js r187 GTAOShader (MIT).
import * as THREE from "three";
import { shaderCompiles } from "./glcheck.js";
import { FX } from "./fx.js";

export const SCREEN_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    tObjectVelocity: { value: null },
    tObjectDepth: { value: null },
    tVolumeShadow0: { value: null },
    tVolumeShadow1: { value: null },
    tVolumeShadow2: { value: null },
    uVolumeShadowMatrix0: { value: new THREE.Matrix4() },
    uVolumeShadowMatrix1: { value: new THREE.Matrix4() },
    uVolumeShadowMatrix2: { value: new THREE.Matrix4() },
    uVolumeShadowCount: { value: 0 },
    uCameraWorld: { value: new THREE.Vector3() },
    uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uVolumeStrength: { value: 0 },
    uVolumeShadowStrength: { value: 1 },
    uVolumeSteps: { value: 6 },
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
    uMotionStrength: { value: 0 },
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
    #ifdef VM_VOLUME_SHADOWS
      #ifdef VM_SHADOW_COMPARE
        uniform highp sampler2DShadow tVolumeShadow0;
        uniform highp sampler2DShadow tVolumeShadow1;
        uniform highp sampler2DShadow tVolumeShadow2;
      #else
        uniform sampler2D tVolumeShadow0;
        uniform sampler2D tVolumeShadow1;
        uniform sampler2D tVolumeShadow2;
      #endif
      uniform mat4 uVolumeShadowMatrix0;
      uniform mat4 uVolumeShadowMatrix1;
      uniform mat4 uVolumeShadowMatrix2;
      uniform float uVolumeShadowCount;
    #endif
    uniform vec3 uCameraWorld;
    uniform vec3 uSunDirection;
    uniform float uVolumeStrength;
    uniform float uVolumeShadowStrength;
    uniform float uVolumeSteps;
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
    uniform float uMotionStrength;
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
    // Reject taps on a different depth layer: otherwise silhouettes bleed
    // across the car/road and create a double-image during camera movement.
    void motionTap(vec2 uv, float centerZ, float weight, inout vec3 sum, inout float total) {
      if (uv.x <= 0.001 || uv.x >= 0.999 || uv.y <= 0.001 || uv.y >= 0.999) return;
      float sampleDepth = texture2D(tDepth, uv).r;
      float sampleZ = -viewAt(uv, sampleDepth).z;
      float accept = 1.0 - smoothstep(max(0.12, centerZ * 0.008), max(0.45, centerZ * 0.035), abs(sampleZ - centerZ));
      sum += texture2D(tDiffuse, uv).rgb * (weight * accept);
      total += weight * accept;
    }
    // Analytic cosine-weighted visibility integral between the two horizons
    // of one view-space slice. GTAO uses multiple rotated slices.
    float gtaoSlice(vec2 horizons, vec3 sliceNormal, vec3 sliceTangent, vec3 viewDir) {
      vec2 c = clamp(horizons, -0.99999, 0.99999);
      vec2 sn = sqrt(max(vec2(0.0), 1.0 - c * c));
      float nx = dot(sliceNormal, sliceTangent), ny = dot(sliceNormal, viewDir);
      float xb = 0.5 * (acos(c.y) - acos(c.x) + sn.x * c.x - sn.y * c.y);
      float yb = 0.5 * (2.0 - c.x * c.x - c.y * c.y);
      return clamp(nx * xb + ny * yb, 0.0, 1.0);
    }
    #ifdef VM_VOLUME_SHADOWS
      bool volumeInside(vec3 c) {
        return c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z > 0.0 && c.z < 1.0;
      }
      #ifdef VM_SHADOW_COMPARE
        float volumeDepth(highp sampler2DShadow tex, vec3 c) { return texture(tex, vec3(c.xy, c.z - 0.0003)); }
      #else
        float volumeDepth(sampler2D tex, vec3 c) { return step(c.z - 0.0003, texture2D(tex, c.xy).r); }
      #endif
      float volumeShadow(vec3 world) {
        vec4 p;
        if (uVolumeShadowCount > 0.5) {
          p = uVolumeShadowMatrix0 * vec4(world, 1.0); vec3 c = p.xyz / p.w;
          if (volumeInside(c)) return volumeDepth(tVolumeShadow0, c);
        }
        if (uVolumeShadowCount > 1.5) {
          p = uVolumeShadowMatrix1 * vec4(world, 1.0); vec3 c = p.xyz / p.w;
          if (volumeInside(c)) return volumeDepth(tVolumeShadow1, c);
        }
        if (uVolumeShadowCount > 2.5) {
          p = uVolumeShadowMatrix2 * vec4(world, 1.0); vec3 c = p.xyz / p.w;
          if (volumeInside(c)) return volumeDepth(tVolumeShadow2, c);
        }
        return 1.0;
      }
    #else
      float volumeShadow(vec3 world) { return 1.0; }
    #endif
    void main() {
      float depth = texture2D(tDepth, vUv).r;
      vec2 heatUv = vUv;
      if (uHeatStrength > 0.0 && uHeatVisibility > 0.0) {
        vec2 heatDelta = (vUv - uHeatUv) * vec2(uResolution.x / uResolution.y, 1.0);
        float heatShape = 1.0 - smoothstep(0.012, 0.075, length(heatDelta));
        float heatUnoccluded = smoothstep(uHeatDepth - 0.001, uHeatDepth + 0.001, depth);
        float phase = uHeatTime * 3.4;
        vec2 shimmer = vec2(sin(vUv.y * 116.0 + phase + sin(vUv.x * 53.0 - phase)),
          cos(vUv.x * 78.0 - phase * 0.8 + sin(vUv.y * 63.0 + phase)));
        heatUv = clamp(vUv + shimmer * uHeatStrength * heatShape * heatUnoccluded * uHeatVisibility, 0.0, 1.0);
      }
      vec4 source = texture2D(tDiffuse, heatUv);
      vec3 color = source.rgb;
      if (uMotion > 0.5 && uMotionStrength > 0.001 && uHistory > 0.5 && depth < 0.99999) {
        vec4 world = uInvViewProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        world /= max(abs(world.w), 0.00001);
        vec4 previous = uPreviousViewProjection * world;
        if (previous.w > 0.0) {
          vec2 prevUv = previous.xy / previous.w * 0.5 + 0.5;
          vec2 velocity = (vUv - prevUv) * 0.4 * uMotionStrength;
          if (uObjectMotion > 0.5) {
            vec4 objectVelocity = texture2D(tObjectVelocity, vUv);
            float objectDepth = texture2D(tObjectDepth, vUv).r;
            if (objectVelocity.a > 0.5 && abs(objectDepth - depth) < 0.0001) {
              velocity = (objectVelocity.rg - vec2(128.0 / 255.0)) * 0.25 * 0.4 * uMotionStrength;
            }
          }
          float amount = length(velocity);
          if (amount > 0.0001) {
            velocity *= min(1.0, 0.009 / amount);
            float centerZ = max(0.0, -viewAt(vUv, depth).z);
            vec3 blurred = color * 0.4;
            float total = 0.4;
            motionTap(vUv - velocity * 0.50, centerZ, 0.15, blurred, total);
            motionTap(vUv - velocity * 0.25, centerZ, 0.15, blurred, total);
            motionTap(vUv + velocity * 0.25, centerZ, 0.15, blurred, total);
            motionTap(vUv + velocity * 0.50, centerZ, 0.15, blurred, total);
            color = blurred / max(total, 0.0001);
          }
        }
      }
      if (uAo > 0.5 && depth < 0.99999) {
        vec3 center = viewAt(vUv, depth);
        vec3 n = normalize(cross(dFdx(center), dFdy(center)));
        vec3 viewDir = normalize(-center);
        if (dot(n, viewDir) < 0.0) n = -n;
        float radiusPixels = clamp(0.5 * uResolution.y * uProjectionScale * 2.5 / max(1.0, -center.z), 2.0, 30.0);
        float angle = hash12(gl_FragCoord.xy) * 3.14159265;
        float occlusion = 0.0;
        for (int i = 0; i < 3; i++) {
          float a = angle + float(i) * 1.04719755;
          vec2 dir = vec2(cos(a), sin(a));
          vec3 sliceBitangent = normalize(cross(vec3(dir, 0.0), viewDir));
          vec3 sliceTangent = cross(sliceBitangent, viewDir);
          vec3 projectedNormal = n - sliceBitangent * dot(n, sliceBitangent);
          vec3 sliceNormal = projectedNormal / max(length(projectedNormal), 0.00001);
          vec3 tangentToNormal = cross(sliceNormal, sliceBitangent);
          vec2 horizons = clamp(vec2(dot(viewDir, tangentToNormal), dot(viewDir, -tangentToNormal)), -0.9999, 0.9999);
          float openSlice = gtaoSlice(horizons, sliceNormal, sliceTangent, viewDir);
          for (int j = 0; j < 4; j++) {
            float ring = (float(j) + 0.7) / 4.0;
            vec2 offset = dir * radiusPixels * ring / uResolution;
            for (int side = 0; side < 2; side++) {
              float signSide = side == 0 ? 1.0 : -1.0;
              vec2 sampleUv = vUv + signSide * offset;
              if (sampleUv.x > 0.001 && sampleUv.x < 0.999 && sampleUv.y > 0.001 && sampleUv.y < 0.999) {
                float sampleDepth = texture2D(tDepth, sampleUv).r;
                if (sampleDepth < 0.99999) {
                  vec3 delta = viewAt(sampleUv, sampleDepth) - center;
                  float dist = length(delta);
                  if (dist > 0.0001 && abs(delta.z) < 2.5 && dot(n, delta) > 0.10 + dist * 0.06) {
                    float candidate = dot(viewDir, delta / dist);
                    float weight = 1.0 - smoothstep(0.5, 2.5, dist);
                    if (side == 0) horizons.x = max(horizons.x, mix(horizons.x, candidate, weight));
                    else horizons.y = max(horizons.y, mix(horizons.y, candidate, weight));
                  }
                }
              }
            }
          }
          occlusion += max(0.0, openSlice - gtaoSlice(horizons, sliceNormal, sliceTangent, viewDir));
        }
        float distanceFade = 1.0 - smoothstep(70.0, 150.0, -center.z);
        color *= 1.0 - clamp(occlusion * 0.6 * distanceFade, 0.0, 0.55);
      }
      // Integrate participating-media density between camera and opaque depth.
      // Each world-space step samples the active directional shadow maps.
      if (uVolumeStrength > 0.001) {
        vec4 endpoint = uInvViewProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        endpoint /= max(abs(endpoint.w), 0.00001);
        vec3 ray = endpoint.xyz - uCameraWorld;
        float rayDistance = min(length(ray), 280.0);
        vec3 rayDir = ray / max(length(ray), 0.00001);
        float stepLength = rayDistance / max(1.0, uVolumeSteps);
        float jitter = hash12(gl_FragCoord.xy + vec2(9.7, 2.3));
        float transmittance = 1.0, scattered = 0.0;
        for (int i = 0; i < 12; i++) {
          if (float(i) >= uVolumeSteps) break;
          vec3 position = uCameraWorld + rayDir * ((float(i) + 0.25 + jitter * 0.5) * stepLength);
          float density = 0.0042 * exp(-max(position.y, 0.0) * 0.006);
          float extinction = density * stepLength;
          float visibility = mix(1.0, volumeShadow(position), clamp(uVolumeShadowStrength, 0.0, 1.0));
          scattered += transmittance * (1.0 - exp(-extinction)) * visibility;
          transmittance *= exp(-extinction);
        }
        float phase = 0.22 + 0.78 * pow(max(dot(rayDir, normalize(uSunDirection)), 0.0), 7.0);
        color += uSunColor * scattered * phase * uVolumeStrength;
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

export function screenCompiles(gl, { volume = false, shadowCompare = false } = {}) {
  const defines = (volume ? "#define VM_VOLUME_SHADOWS 1\n" : "") +
    (shadowCompare ? "#define VM_SHADOW_COMPARE 1\n" : "");
  return shaderCompiles(gl, SCREEN_SHADER.vertexShader, defines + SCREEN_SHADER.fragmentShader);
}

export function createScreenController({ ShaderPass, camera, sunDir, sunColor, bits, shadows = null, tier = "high", shadowCompare = false }) {
  const pass = new ShaderPass(SCREEN_SHADER);
  const u = pass.uniforms;
  if (bits & FX.VOLUMETRIC) {
    pass.material.defines.VM_VOLUME_SHADOWS = 1;
    if (shadowCompare) pass.material.defines.VM_SHADOW_COMPARE = 1;
    pass.material.needsUpdate = true;
  }
  u.uVolumeStrength.value = bits & FX.VOLUMETRIC ? 0.65 : 0;
  u.uVolumeSteps.value = tier === "high" ? 10 : tier === "mid" ? 8 : 6;
  u.uAo.value = bits & FX.AO ? 1 : 0;
  u.uRays.value = bits & FX.VOLUMETRIC ? 1 : 0;
  u.uMotion.value = bits & FX.MOTION ? 1 : 0;
  u.uHeatStrength.value = bits & FX.VOLUMETRIC ? 0.0012 : 0;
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
    // A parked car stays sharp even if the user orbits the camera. Effects
    // gradually return with driving speed rather than abruptly switching on.
    const speed = Number.isFinite(car?.speed) ? Math.abs(car.speed) : 0;
    u.uMotionStrength.value = THREE.MathUtils.smoothstep(speed, 4, 18);
    const heatActivity = THREE.MathUtils.smoothstep(speed, 3, 16);
    camera.updateMatrixWorld();
    current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.uInvProjection.value.copy(camera.projectionMatrixInverse);
    u.uInvViewProjection.value.copy(current).invert();
    if (hasHistory && (lastPosition.distanceToSquared(camera.position) > 625 || lastQuaternion.angleTo(camera.quaternion) > 0.8)) hasHistory = false;
    u.uPreviousViewProjection.value.copy(hasHistory ? previous : current);
    u.uHistory.value = hasHistory ? 1 : 0;
    u.uProjectionScale.value = camera.projectionMatrix.elements[5];
    u.uCameraWorld.value.setFromMatrixPosition(camera.matrixWorld);
    u.uSunDirection.value.copy(sunDir).normalize();
    if (bits & FX.VOLUMETRIC) {
      const available = (shadows?.lights || []).filter((light) => light.shadow?.map?.depthTexture);
      u.uVolumeShadowCount.value = Math.min(3, available.length);
      for (let i = 0; i < 3; i++) {
        const shadow = (available[i] || available[0])?.shadow;
        u[`tVolumeShadow${i}`].value = shadow?.map?.depthTexture || null;
        if (shadow) u[`uVolumeShadowMatrix${i}`].value = shadow.matrix;
      }
    }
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
      u.uHeatVisibility.value = heatPoint.z > -1 && heatPoint.z < 1 && Math.abs(heatPoint.x) < 1.5 && Math.abs(heatPoint.y) < 1.5 ? heatActivity : 0;
    } else u.uHeatVisibility.value = 0;
    u.uHeatTime.value = performance.now() * 0.001;
  }
  function finish() {
    previous.copy(current);
    lastPosition.copy(camera.position);
    lastQuaternion.copy(camera.quaternion);
    hasHistory = true;
  }
  function bindObjectMotion(motion) {
    u.tObjectVelocity.value = motion?.target.texture || null;
    u.tObjectDepth.value = motion?.target.depthTexture || null;
  }
  function setObjectMotion(motion) {
    bindObjectMotion(motion);
    u.uObjectMotion.value = motion ? 1 : 0;
  }
  return { pass, prepare, finish, resize, setObjectMotion, bindObjectMotion };
}
