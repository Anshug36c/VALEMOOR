// Pooled, camera-facing ray-marched density volumes for tyres/exhaust. Each
// puff integrates density through a sphere; it is a volumetric impostor, not a
// fluid simulation, and instances are not individually depth-sorted.
import * as THREE from "three";

export const SMOKE_VERTEX = `
  attribute float aOpacity;
  varying vec2 vPuff;
  varying float vOpacity;
  void main() {
    vPuff = position.xy;
    vOpacity = aOpacity;
    vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float radius = length(instanceMatrix[0].xyz);
    center.xy += position.xy * radius;
    gl_Position = projectionMatrix * center;
  }`;
export const SMOKE_FRAGMENT = `
  uniform float uSmokeTime;
  uniform vec3 uSmokeColor;
  uniform float uSmokeStrength;
  varying vec2 vPuff;
  varying float vOpacity;
  void main() {
    float rr = dot(vPuff, vPuff);
    if (rr >= 1.0 || vOpacity < 0.001) discard;
    float halfDepth = sqrt(max(0.0, 1.0 - rr));
    float opticalDepth = 0.0;
    for (int i = 0; i < 9; i++) {
      float z = mix(-halfDepth, halfDepth, (float(i) + 0.5) / 9.0);
      vec3 p = vec3(vPuff, z);
      float envelope = max(0.0, 1.0 - dot(p, p));
      vec3 q = p * 6.2 + vec3(0.0, uSmokeTime * 0.34, 0.0);
      float turbulence = 0.62 + 0.19 * sin(q.x + sin(q.z * 1.7)) * sin(q.y * 1.3 + q.z) +
        0.15 * sin(q.x * 2.3 - q.y * 1.8 + q.z * 2.1);
      opticalDepth += envelope * max(turbulence, 0.0) * (2.0 * halfDepth / 9.0);
    }
    float alpha = (1.0 - exp(-opticalDepth * 2.6)) * vOpacity * uSmokeStrength;
    vec3 tint = uSmokeColor * (0.85 + 0.15 * halfDepth);
    gl_FragColor = vec4(tint, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function createSmoke({ scene, tier = "high", seed = 1 }) {
  const capacity = tier === "high" ? 64 : tier === "mid" ? 40 : 24;
  let state = seed >>> 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const life = new Float32Array(capacity), maxLife = new Float32Array(capacity);
  const xyz = new Float32Array(capacity * 3), vel = new Float32Array(capacity * 3);
  const sizes = new Float32Array(capacity), opacity = new Float32Array(capacity);
  const geometry = new THREE.PlaneGeometry(2, 2);
  geometry.setAttribute("aOpacity", new THREE.InstancedBufferAttribute(opacity, 1).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.ShaderMaterial({
    uniforms: { uSmokeTime: { value: 0 }, uSmokeColor: { value: new THREE.Color("#c4b9ac") }, uSmokeStrength: { value: 0.55 } },
    vertexShader: SMOKE_VERTEX, fragmentShader: SMOKE_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = "raymarched-smoke-puffs";
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  const matrix = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), scale = new THREE.Vector3();
  let cursor = 0, emission = 0, active = 0;

  function emit(car) {
    const i = cursor++ % capacity, k = i * 3;
    const heading = Number.isFinite(car.heading) ? car.heading : 0;
    const dx = Math.cos(heading), dz = Math.sin(heading);
    const side = (random() < 0.5 ? -1 : 1) * (car.track || 1.5) * 0.4;
    const rear = (car.wheelbase || 2.5) * 0.47;
    xyz[k] = car.x - dx * rear - dz * side;
    xyz[k + 1] = car.y + 0.26 + random() * 0.18;
    xyz[k + 2] = car.z - dz * rear + dx * side;
    vel[k] = -dx * (0.4 + random()) + (random() - 0.5) * 0.6;
    vel[k + 1] = 0.5 + random() * 0.55;
    vel[k + 2] = -dz * (0.4 + random()) + (random() - 0.5) * 0.6;
    sizes[i] = 0.34 + random() * 0.24;
    maxLife[i] = life[i] = 1.15 + random() * 1.2;
  }
  function update(dt, car) {
    if (!car || !Number.isFinite(dt) || dt <= 0) return;
    const speed = Math.abs(car.speed || 0), slip = Math.abs(car.slip || 0);
    emission += (speed > 4 ? 2.4 + Math.max(0, slip - 0.08) * 20 : 0.7) * Math.min(dt, 0.25);
    while (emission >= 1) { emit(car); emission--; }
    active = 0;
    for (let i = 0; i < capacity; i++) {
      life[i] = Math.max(0, life[i] - dt);
      if (life[i] <= 0) { opacity[i] = 0; continue; }
      active++;
      const k = i * 3, age = 1 - life[i] / maxLife[i];
      xyz[k] += vel[k] * dt; xyz[k + 1] += vel[k + 1] * dt; xyz[k + 2] += vel[k + 2] * dt;
      vel[k] *= 0.99; vel[k + 2] *= 0.99;
      sizes[i] += dt * 0.52;
      opacity[i] = Math.min(1, age * 5) * (1 - age);
      p.set(xyz[k], xyz[k + 1], xyz[k + 2]);
      scale.setScalar(sizes[i]); matrix.compose(p, q, scale); mesh.setMatrixAt(i, matrix);
    }
    material.uniforms.uSmokeTime.value += dt;
    mesh.instanceMatrix.needsUpdate = true;
    geometry.attributes.aOpacity.needsUpdate = true;
  }
  return {
    mesh, material, capacity, update, get active() { return active; },
    dispose() { scene.remove(mesh); geometry.dispose(); material.dispose(); },
  };
}
