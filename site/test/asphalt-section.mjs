// M13 scanned-asphalt ownership, fallback and asynchronous lifecycle tests.
import { readFileSync } from "node:fs";

export async function runAsphaltSection({ ok, THREE: T }) {
  console.log("\n[13] scanned road material (M13)");
  const { createSurfaceMaps } = await import("../src/render/surface-maps.js");
  const { applyParallax } = await import("../src/render/parallax.js");
  const { createScannedAsphalt } = await import("../src/render/asphalt-scan.js");

  let files = true;
  for (const size of ["1k", "2k"]) for (const kind of ["color", "normal", "height-roughness"]) {
    const bytes = readFileSync(new URL(`../assets/materials/asphalt_04/${kind}-${size}.webp`, import.meta.url));
    files &&= bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  }
  ok(files, "asphalt assets: local 1K and 2K colour, normal and packed data images exist");

  function fixture() {
    const maps = createSurfaceMaps({ size: 8, kind: "asphalt" });
    const mat = new T.MeshStandardMaterial({ color: 0x333333, map: maps.color, normalMap: maps.normal, roughnessMap: maps.roughness });
    mat.normalScale.set(.28, .28);
    applyParallax(mat, maps.height);
    return { maps, mat, clean() { mat.dispose(); maps.dispose(); } };
  }
  function tracked() {
    const texture = new T.Texture(); texture.disposals = 0;
    texture.addEventListener("dispose", () => texture.disposals++);
    return texture;
  }

  {
    const f = fixture(), originals = [f.mat.map, f.mat.normalMap, f.mat.roughnessMap, f.mat.userData.parallax.uParallaxHeight.value];
    const textures = [tracked(), tracked(), tracked()]; let i = 0;
    const scan = createScannedAsphalt({ material: f.mat, tier: "high", anisotropy: 16, wet: true,
      loader: { loadAsync: () => Promise.resolve(textures[i++]) } });
    ok(scan.status === "loading" && f.mat.map === originals[0] && scan.urls.every((url) => url.includes("-2k.webp")),
      "asphalt: procedural fallback remains active during high-tier loading");
    const status = await scan.ready, packed = f.mat.userData.parallax.uParallaxHeight.value;
    ok(status === "ready" && scan.status === "ready" && f.mat.userData.asphaltSource === "polyhaven-asphalt-04" &&
       f.mat.map === textures[0] && f.mat.normalMap === textures[1] && f.mat.roughnessMap === packed && packed === textures[2] &&
       textures[0].colorSpace === T.SRGBColorSpace && textures[1].colorSpace === T.NoColorSpace &&
       textures.every((tex) => tex.wrapS === T.RepeatWrapping && Math.abs(tex.repeat.x - 12 / 4.04) < 1e-9 && tex.anisotropy === 16),
      "asphalt: all maps install atomically with physical tiling, colour space and packed height/roughness");
    scan.dispose(); scan.dispose();
    ok(f.mat.map === originals[0] && f.mat.normalMap === originals[1] && f.mat.roughnessMap === originals[2] &&
       f.mat.userData.parallax.uParallaxHeight.value === originals[3] && !f.mat.userData.asphaltSource &&
       textures.every((tex) => tex.disposals === 1) && scan.status === "disposed",
      "asphalt: disposal restores procedural maps and releases each owned texture once");
    f.clean();
  }

  {
    const f = fixture(), original = { map: f.mat.map, color: f.mat.color.clone(), normal: f.mat.normalMap,
      normalScale: f.mat.normalScale.clone(), roughness: f.mat.roughnessMap,
      height: f.mat.userData.parallax.uParallaxHeight.value, scale: f.mat.userData.parallax.uParallaxScale.value };
    const textures = [tracked(), tracked(), tracked()], replacement = new T.Texture(); let i = 0;
    const scan = createScannedAsphalt({ material: f.mat,
      loader: { loadAsync: () => Promise.resolve(textures[i++]) } });
    await scan.ready;
    // Another owner changes only the visible colour and roughness slots.
    f.mat.map = replacement; f.mat.color.set("#123456"); f.mat.roughnessMap = replacement;
    const replacementColor = f.mat.color.clone();
    scan.dispose();
    ok(f.mat.map === replacement && f.mat.color.equals(replacementColor) && f.mat.roughnessMap === replacement &&
       f.mat.normalMap === original.normal && f.mat.normalScale.equals(original.normalScale) &&
       f.mat.userData.parallax.uParallaxHeight.value === original.height &&
       f.mat.userData.parallax.uParallaxScale.value === original.scale && textures.every((tex) => tex.disposals === 1),
      "asphalt: mixed ownership preserves replacement colour/roughness while restoring owned normal and height");
    replacement.dispose(); f.clean();
  }

  {
    const f = fixture(), original = { map: f.mat.map, color: f.mat.color.clone(), roughness: f.mat.roughnessMap };
    const textures = [tracked(), tracked(), tracked()], replacement = new T.Texture(); let i = 0;
    const scan = createScannedAsphalt({ material: f.mat,
      loader: { loadAsync: () => Promise.resolve(textures[i++]) } });
    await scan.ready;
    f.mat.normalMap = replacement; f.mat.normalScale.set(.17, .23);
    f.mat.userData.parallax.uParallaxHeight.value = replacement;
    f.mat.userData.parallax.uParallaxScale.value = .014;
    scan.dispose();
    ok(f.mat.map === original.map && f.mat.color.equals(original.color) && f.mat.roughnessMap === original.roughness &&
       f.mat.normalMap === replacement && f.mat.normalScale.x === .17 && f.mat.normalScale.y === .23 &&
       f.mat.userData.parallax.uParallaxHeight.value === replacement &&
       f.mat.userData.parallax.uParallaxScale.value === .014 && textures.every((tex) => tex.disposals === 1),
      "asphalt: mixed ownership preserves replacement normal/height while restoring owned colour and roughness");
    replacement.dispose(); f.clean();
  }

  {
    const f = fixture(), fallback = f.mat.map, textures = [tracked(), tracked()]; let i = 0;
    const scan = createScannedAsphalt({ material: f.mat, tier: "low", loader: { loadAsync: (url) =>
      url.includes("normal-") ? Promise.reject(new Error("missing normal")) : Promise.resolve(textures[i++]) } });
    const status = await scan.ready;
    ok(status === "fallback" && f.mat.map === fallback && !f.mat.userData.asphaltSource &&
       textures.every((tex) => tex.disposals === 1) && scan.error?.message === "missing normal",
      "asphalt: a missing map releases partial results and keeps the full procedural fallback");
    scan.dispose(); f.clean();
  }

  {
    const f = fixture(), fallback = f.mat.map, pending = [], textures = [tracked(), tracked(), tracked()];
    const scan = createScannedAsphalt({ material: f.mat, tier: "mid", loader: { loadAsync: () =>
      new Promise((resolve) => pending.push(resolve)) } });
    await Promise.resolve();
    scan.dispose(); pending.forEach((resolve, i) => resolve(textures[i]));
    ok((await scan.ready) === "disposed" && f.mat.map === fallback && textures.every((tex) => tex.disposals === 1),
      "asphalt: a late load after disposal cannot install or leak textures");
    f.clean();
  }
}
