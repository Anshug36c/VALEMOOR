// Per-object motion vectors for player/traffic geometry, not just camera blur.
// A dedicated moving-object pass stores current-vs-previous clip positions and
// depth. The post pass compares that depth with the beauty pass for occlusion.
// Rigid part transforms (including wheels) are tracked; no skinned meshes.
import * as THREE from "three";

export const VELOCITY_VERTEX = `
  uniform mat4 uPreviousModel;
  uniform mat4 uPreviousViewProjection;
  varying vec4 vCurrentClip;
  varying vec4 vPreviousClip;
  void main() {
    vec4 local = vec4(position, 1.0);
    vCurrentClip = projectionMatrix * viewMatrix * modelMatrix * local;
    vPreviousClip = uPreviousViewProjection * uPreviousModel * local;
    gl_Position = vCurrentClip;
  }`;
export const VELOCITY_FRAGMENT = `
  varying vec4 vCurrentClip;
  varying vec4 vPreviousClip;
  void main() {
    vec2 nowUv = vCurrentClip.xy / max(vCurrentClip.w, 0.00001) * 0.5 + 0.5;
    vec2 oldUv = vPreviousClip.xy / max(vPreviousClip.w, 0.00001) * 0.5 + 0.5;
    vec2 velocity = clamp(nowUv - oldUv, vec2(-0.125), vec2(0.125));
    gl_FragColor = vec4(velocity / 0.25 + (128.0 / 255.0), 0.0, 1.0);
  }`;

export function createObjectMotion({ renderer, camera, getMoving }) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true, stencilBuffer: false,
  });
  target.texture.name = "valemoor.object-velocity";
  target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  target.depthTexture.format = THREE.DepthFormat;
  target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter;
  const material = new THREE.ShaderMaterial({
    uniforms: { uPreviousModel: { value: new THREE.Matrix4() }, uPreviousViewProjection: { value: new THREE.Matrix4() } },
    vertexShader: VELOCITY_VERTEX, fragmentShader: VELOCITY_FRAGMENT,
    depthTest: true, depthWrite: true, toneMapped: false,
  });
  const proxyScene = new THREE.Scene(), records = new Map();
  const currentVP = new THREE.Matrix4(), previousVP = new THREE.Matrix4();
  const lastCamera = new THREE.Vector3(), lastQuaternion = new THREE.Quaternion();
  const oldColor = new THREE.Color(), oldPosition = new THREE.Vector3(), newPosition = new THREE.Vector3();
  let history = false, disposed = false, renders = 0;

  function visibleInHierarchy(o) {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }
  function sync() {
    const seen = new Set();
    for (const root of getMoving() || []) {
      if (!root) continue;
      root.updateWorldMatrix(true, true);
      root.traverse((source) => {
        if (!source.isMesh || source.isInstancedMesh || !source.geometry) return;
        seen.add(source);
        let rec = records.get(source);
        if (!rec) {
          const proxy = new THREE.Mesh(source.geometry, material);
          proxy.matrixAutoUpdate = false;
          proxy.frustumCulled = false;
          rec = { source, proxy, previous: source.matrixWorld.clone() };
          proxy.onBeforeRender = () => material.uniforms.uPreviousModel.value.copy(rec.previous);
          records.set(source, rec); proxyScene.add(proxy);
        }
        rec.proxy.geometry = source.geometry;
        rec.proxy.visible = visibleInHierarchy(source);
        rec.proxy.matrix.copy(source.matrixWorld);
        oldPosition.setFromMatrixPosition(rec.previous);
        newPosition.setFromMatrixPosition(source.matrixWorld);
        if (oldPosition.distanceToSquared(newPosition) > 625 || !history) rec.previous.copy(source.matrixWorld);
      });
    }
    for (const [source, rec] of records) if (!seen.has(source)) {
      proxyScene.remove(rec.proxy); records.delete(source);
    }
  }
  function resize(width, height, dpr = 1) {
    target.setSize(Math.max(1, Math.round(width * dpr)), Math.max(1, Math.round(height * dpr)));
    history = false;
  }
  function render() {
    if (disposed) return;
    camera.updateMatrixWorld();
    currentVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (history && (lastCamera.distanceToSquared(camera.position) > 625 || lastQuaternion.angleTo(camera.quaternion) > 0.8)) history = false;
    if (!history) previousVP.copy(currentVP);
    material.uniforms.uPreviousViewProjection.value.copy(previousVP);
    sync();
    const oldTarget = renderer.getRenderTarget(), oldAlpha = renderer.getClearAlpha();
    renderer.getClearColor(oldColor);
    const oldXr = renderer.xr.enabled, oldShadow = renderer.shadowMap.autoUpdate;
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(proxyScene, camera);
      renders++;
    } finally {
      renderer.setClearColor(oldColor, oldAlpha);
      renderer.xr.enabled = oldXr;
      renderer.shadowMap.autoUpdate = oldShadow;
      renderer.setRenderTarget(oldTarget);
    }
  }
  function finish() {
    if (disposed) return;
    for (const rec of records.values()) rec.previous.copy(rec.source.matrixWorld);
    previousVP.copy(currentVP);
    lastCamera.copy(camera.position); lastQuaternion.copy(camera.quaternion);
    history = true;
  }
  return {
    target, material, render, finish, resize,
    // A skipped pass invalidates old transforms so motion cannot jump when
    // speed resumes or the player has changed cars while parked.
    invalidate() { history = false; },
    get renders() { return renders; },
    get meshCount() { return records.size; },
    get hasHistory() { return history; },
    dispose() {
      if (disposed) return;
      disposed = true;
      records.clear(); proxyScene.clear(); material.dispose(); target.dispose();
    },
  };
}
