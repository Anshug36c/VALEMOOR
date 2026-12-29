// HDR scene → GTAO/volume/shafts/motion → bloom → output → colour grade.
// Addons load after the first frame; ?fx=0 retains the direct-render fallback.
import * as THREE from "three";
import { GRADE_SHADER, gradeCompiles } from "./grade.js";
import { createScreenController, screenCompiles } from "./screen-fx.js";
import { FX } from "./fx.js";
import { createObjectMotion } from "./object-motion.js";

export { FX, ALL_FX, NEEDS_COMPOSER, parseFx } from "./fx.js";

export async function createPost({ renderer, scene, camera, tier, bits, sunDir, sunColor, shadows = null, getMoving = () => [], getCar = () => null }) {
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }] = await Promise.all([
    import("three/addons/postprocessing/EffectComposer.js"),
    import("three/addons/postprocessing/RenderPass.js"),
    import("three/addons/postprocessing/UnrealBloomPass.js"),
    import("three/addons/postprocessing/OutputPass.js"),
    import("three/addons/postprocessing/ShaderPass.js"),
  ]);

  const gl = renderer.getContext();
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  const samples = tier === "low" ? 0 : 4;
  const needsDepth = !!(bits & (FX.AO | FX.VOLUMETRIC | FX.MOTION));
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples, depthBuffer: true,
  });
  if (needsDepth) {
    target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    target.depthTexture.format = THREE.DepthFormat;
    target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter;
    target.resolveDepthBuffer = true;
  }

  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const volume = !!(bits & FX.VOLUMETRIC), shadowCompare = renderer.shadowMap.type === THREE.PCFShadowMap;
  const screen = needsDepth && screenCompiles(gl, { volume, shadowCompare })
    ? createScreenController({ ShaderPass, camera, sunDir, sunColor, bits, shadows, tier, shadowCompare }) : null;
  const objectMotion = screen && (bits & FX.MOTION) ? createObjectMotion({ renderer, camera, getMoving }) : null;
  screen?.setObjectMotion(objectMotion);
  if (screen) composer.addPass(screen.pass); // reads the beauty pass's own depth
  const bloom = bits & FX.BLOOM ? new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.45, 0.88) : null;
  if (bloom) {
    // The vendored bloom addon defaults to half-float even on LDR hardware.
    // Select byte targets before first use when float framebuffer support is absent.
    if (!hdr) {
      for (const rt of [bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]) {
        rt.texture.type = THREE.UnsignedByteType;
      }
    }
    composer.addPass(bloom);
  }
  composer.addPass(new OutputPass()); // HDR to ACES/sRGB
  const grade = (bits & FX.GRADE) && gradeCompiles(gl) ? new ShaderPass(GRADE_SHADER) : null;
  if (grade) composer.addPass(grade);

  // Count the reflection and every post pass, not just the final fullscreen draw.
  renderer.info.autoReset = false;
  function resize() {
    const dpr = renderer.getPixelRatio();
    composer.setPixelRatio(dpr);
    composer.setSize(window.innerWidth, window.innerHeight);
    screen?.resize(window.innerWidth, window.innerHeight, dpr);
    objectMotion?.resize(window.innerWidth, window.innerHeight, dpr);
  }
  resize();
  window.addEventListener("resize", resize);

  return {
    render(beforeRender) {
      renderer.info.reset();
      if (beforeRender) beforeRender();
      objectMotion?.render();
      screen?.prepare(getCar());
      composer.render();
      screen?.finish();
      objectMotion?.finish();
    },
    resize,
    info: {
      hdr, samples, bloom: !!bloom, grade: !!grade,
      ao: !!screen && !!(bits & FX.AO), gtao: !!screen && !!(bits & FX.AO),
      shadowedVolume: !!screen && !!(bits & FX.VOLUMETRIC) && !!shadows,
      volumetric: !!screen && !!(bits & FX.VOLUMETRIC),
      motion: !!screen && !!(bits & FX.MOTION),
      objectMotion: !!objectMotion,
      heatHaze: !!screen && !!(bits & FX.VOLUMETRIC),
    },
    grade, bloom,
    screen, objectMotion,
    dispose() {
      window.removeEventListener("resize", resize);
      objectMotion?.dispose();
      for (const pass of composer.passes) pass.dispose?.();
      composer.dispose();
    },
  };
}
