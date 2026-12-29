// A small, real pair of unshadowed spotlights on the selected car. They are
// owned independently of the asynchronous vehicle model so a garage swap does
// not recreate GPU resources or change the driver's on/off choice.
import * as THREE from "three";

export function createHeadlights({ enabled = false } = {}) {
  const group = new THREE.Group();
  group.name = "player-headlights";
  const spots = [];
  for (let i = 0; i < 2; i++) {
    // These unshadowed spots really illuminate scene materials; brightness is
    // artist-tuned to this scene's exposure, not measured photometry or IES.
    const light = new THREE.SpotLight(0xe5efff, 0, 70, 0.43, 0.58, 2);
    light.name = i ? "headlight-left" : "headlight-right";
    light.castShadow = false;
    group.add(light, light.target);
    spots.push(light);
  }
  let on = !!enabled, headMat = null, disposed = false;

  function apply() {
    for (const spot of spots) {
      spot.intensity = on ? 8 : 0;
      spot.visible = on; // no spot-light shader cost while disabled
    }
    if (headMat?.emissive) headMat.emissiveIntensity = on ? 4.5 : 0.05;
  }
  function attach(assembly, profile) {
    if (disposed || !assembly?.group) return;
    assembly.group.add(group);
    headMat = assembly.materials?.headMat || assembly.materials?.lightMat || null;
    const z = (profile?.len || 4.5) * 0.49 + 0.08;
    const y = Math.max(0.42, (profile?.clearance || 0.1) + (profile?.hgt || 1.2) * 0.35);
    const half = (profile?.wid || 1.9) * 0.32;
    spots.forEach((spot, i) => {
      const x = (i ? 1 : -1) * half;
      spot.position.set(x, y, z);
      spot.target.position.set(x * 1.18, 0.05, z + 24);
    });
    apply();
  }
  apply();
  return {
    group, spots, attach,
    get enabled() { return on; },
    setEnabled(value) { on = !!value; apply(); return on; },
    toggle() { return this.setEnabled(!on); },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const spot of spots) spot.shadow.dispose();
      headMat = null;
    },
  };
}
