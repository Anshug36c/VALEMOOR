// M13 image-based leaf texture and shadow-map ownership tests.
import { readFileSync } from "node:fs";

export async function runFoliageSection({ ok, THREE: T }) {
  console.log("\n[14] image-based broadleaf cutout (M13)");
  const { createLeafAtlas } = await import("../src/world/leaf-atlas.js");
  const bytes = readFileSync(new URL("../assets/foliage/leaf-cluster.webp", import.meta.url));
  ok(bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
    "leaf atlas: a local WebP cutout is bundled");

  function fixture() {
    const fallback = new T.Texture();
    const material = new T.MeshStandardMaterial({ color: 0x71974d, map: fallback, alphaTest: .48 });
    const shadow = new T.MeshDepthMaterial({ map: fallback, alphaTest: .48 });
    return { fallback, material, shadow, clean() { material.dispose(); shadow.dispose(); fallback.dispose(); } };
  }
  function tracked() {
    const texture = new T.Texture(); texture.disposals = 0;
    texture.addEventListener("dispose", () => texture.disposals++);
    return texture;
  }
  {
    const f = fixture(), originalColor = f.material.color.clone(), texture = tracked();
    const scan = createLeafAtlas({ material: f.material, shadowMaterial: f.shadow, anisotropy: 16,
      loader: { loadAsync: () => Promise.resolve(texture) } });
    ok(scan.status === "loading" && f.material.map === f.fallback && f.shadow.map === f.fallback,
      "leaf atlas: generated cutout stays active while the scan loads");
    ok((await scan.ready) === "ready" && f.material.map === texture && f.shadow.map === texture &&
       texture.colorSpace === T.SRGBColorSpace && texture.anisotropy === 16 &&
       f.material.userData.leafSource === "ambientcg-leafset004" && f.material.alphaTest === f.shadow.alphaTest,
      "leaf atlas: visible canopy and matching alpha-tested shadow share the image-based texture");
    scan.dispose(); scan.dispose();
    ok(f.material.map === f.fallback && f.shadow.map === f.fallback && f.material.color.equals(originalColor) &&
       !f.material.userData.leafSource && texture.disposals === 1 && scan.status === "disposed",
      "leaf atlas: disposal restores both materials and releases the owned image once");
    f.clean();
  }
  {
    const f = fixture(), texture = tracked(), replacement = new T.Texture();
    const scan = createLeafAtlas({ material: f.material, shadowMaterial: f.shadow,
      loader: { loadAsync: () => Promise.resolve(texture) } });
    await scan.ready;
    f.material.map = replacement; f.material.color.set("#123456");
    const color = f.material.color.clone();
    scan.dispose();
    ok(f.material.map === replacement && f.material.color.equals(color) && f.shadow.map === f.fallback && texture.disposals === 1,
      "leaf atlas: mixed ownership preserves a replacement visible map while restoring the shadow");
    replacement.dispose(); f.clean();
  }
  {
    const f = fixture(), texture = tracked(), replacement = new T.Texture(), color = f.material.color.clone();
    const scan = createLeafAtlas({ material: f.material, shadowMaterial: f.shadow,
      loader: { loadAsync: () => Promise.resolve(texture) } });
    await scan.ready;
    f.shadow.map = replacement;
    scan.dispose();
    ok(f.material.map === f.fallback && f.material.color.equals(color) && f.shadow.map === replacement && texture.disposals === 1,
      "leaf atlas: mixed ownership preserves a replacement shadow while restoring the visible map");
    replacement.dispose(); f.clean();
  }
  {
    const f = fixture();
    const scan = createLeafAtlas({ material: f.material, shadowMaterial: f.shadow,
      loader: { loadAsync: () => Promise.reject(new Error("missing leaf atlas")) } });
    ok((await scan.ready) === "fallback" && f.material.map === f.fallback && f.shadow.map === f.fallback &&
       scan.error?.message === "missing leaf atlas", "leaf atlas: failure keeps the generated canopy and shadow");
    scan.dispose(); f.clean();
  }
  {
    const f = fixture(), texture = tracked(); let finish;
    const scan = createLeafAtlas({ material: f.material, shadowMaterial: f.shadow,
      loader: { loadAsync: () => new Promise((resolve) => { finish = resolve; }) } });
    await Promise.resolve(); scan.dispose(); finish(texture);
    ok((await scan.ready) === "disposed" && f.material.map === f.fallback && f.shadow.map === f.fallback && texture.disposals === 1,
      "leaf atlas: a late load after disposal cannot install or leak its image");
    f.clean();
  }
}
