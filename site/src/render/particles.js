// Pooled, procedural tyre dust / road spray. One draw call, no images or DOM.
import * as THREE from "three";
import { createFlowMap, sampleFlowMap } from "./flow-map.js";

const VERT = `
  attribute float aOpacity;
  attribute float aSize;
  varying float vOpacity;
  uniform float uScale;
  void main() {
    vOpacity = aOpacity;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 1.0, 96.0);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = `
  uniform vec3 uColor;
  varying float vOpacity;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = dot(p, p);
    if (r > 1.0 || vOpacity < 0.001) discard;
    float soft = (1.0 - smoothstep(0.08, 1.0, r));
    gl_FragColor = vec4(uColor, soft * vOpacity * 0.32);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function rng32(seed) {
  let n = seed >>> 0;
  return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
}

export function createParticles({ scene, tier = "high", seed = 1 }) {
  const capacity = tier === "high" ? 480 : tier === "mid" ? 300 : 180;
  const positions = new Float32Array(capacity * 3);
  const velocities = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity);
  const maxLife = new Float32Array(capacity);
  const opacity = new Float32Array(capacity);
  const sizes = new Float32Array(capacity);
  const random = rng32(seed);
  const flow = { map: createFlowMap({ size: 64, seed: seed + 307 }), strength: 1.15, clock: 0 };
  const flowVector = { x: 0, z: 0 };
  let cursor = 0, emission = 0, active = 0;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("aOpacity", new THREE.BufferAttribute(opacity, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color("#d9c8ab") }, uScale: { value: 450 } },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.name = "tyre-particles";
  scene.add(points);

  function emit(car) {
    const i = cursor++ % capacity, p = i * 3;
    const heading = Number.isFinite(car.heading) ? car.heading : 0;
    const dx = Math.cos(heading), dz = Math.sin(heading);
    const side = (random() < 0.5 ? -1 : 1) * (car.track || 1.5) * 0.46;
    const rear = (car.wheelbase || 2.5) * 0.48;
    positions[p] = car.x - dx * rear - dz * side;
    positions[p + 1] = car.y + 0.18 + random() * 0.15;
    positions[p + 2] = car.z - dz * rear + dx * side;
    const kick = 0.4 + Math.abs(car.speed || 0) * 0.035;
    velocities[p] = -dx * kick + (random() - 0.5) * 1.3;
    velocities[p + 1] = 0.25 + random() * 0.65;
    velocities[p + 2] = -dz * kick + (random() - 0.5) * 1.3;
    maxLife[i] = life[i] = 0.65 + random() * 1.1;
    sizes[i] = 0.45 + random() * 0.55;
  }

  function update(dt, car) {
    if (!car || !Number.isFinite(dt) || dt <= 0) return;
    const speed = Math.abs(car.speed || 0);
    flow.clock = (flow.clock + dt) % 36000;
    emission += Math.min(80, Math.max(0, speed - 2) * 2.1 + Math.abs(car.slip || 0) * 12) * dt;
    while (emission >= 1) { emit(car); emission--; }
    active = 0;
    for (let i = 0; i < capacity; i++) {
      if (life[i] <= 0) { opacity[i] = 0; continue; }
      life[i] = Math.max(0, life[i] - dt);
      if (!life[i]) { opacity[i] = 0; continue; }
      active++;
      const p = i * 3;
      // Read a smoothly interpolated flow vector in world space. The field
      // scrolls slowly while its encoded, periodic map stays deterministic.
      sampleFlowMap(flow.map, (positions[p] + flow.clock * 0.7) / 150,
        (positions[p + 2] - flow.clock * 0.45) / 150, flowVector);
      velocities[p] += flowVector.x * flow.strength * dt;
      velocities[p + 2] += flowVector.z * flow.strength * dt;
      positions[p] += velocities[p] * dt;
      positions[p + 1] += velocities[p + 1] * dt;
      positions[p + 2] += velocities[p + 2] * dt;
      velocities[p] *= 0.99; velocities[p + 2] *= 0.99;
      sizes[i] += dt * 0.65;
      const age = 1 - life[i] / maxLife[i];
      opacity[i] = Math.min(1, age * 7) * (1 - age);
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aOpacity.needsUpdate = true;
    geometry.attributes.aSize.needsUpdate = true;
  }
  function resize(height, dpr = 1) { material.uniforms.uScale.value = Math.max(1, height * dpr * 0.85); }
  return {
    points, update, resize, capacity, flow,
    get active() { return active; },
    dispose() { scene.remove(points); geometry.dispose(); material.dispose(); flow.map.dispose(); },
  };
}
