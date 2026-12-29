import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {palette, join, prune} from '@gltf-transform/functions';
const [, , input, output]=process.argv;
if(!input || !output) throw Error('usage: node prepare.mjs input.glb output.glb');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
const root = doc.getRoot();
// The source combines the four stationary calipers into Body geometry. Split
// only triangles close to the corresponding wheel hub into separate nodes.
// Some models also reuse a Caliper_* material for unrelated trim, so proximity
// rather than material name alone decides which triangles to move.
const body = root.listNodes().find((n) => n.getName() === 'Body');
const bodyMesh = body?.getMesh();
if (!bodyMesh) throw Error('missing Body mesh');
const wheelNames = ['Wheel_FR', 'Wheel_FL', 'Wheel_RR', 'Wheel_RL'];
const wheelNodes = wheelNames.map((name) => root.listNodes().find((n) => n.getName() === name));
if (wheelNodes.some((n) => !n)) throw Error('missing wheel pivot');
const hubs = wheelNodes.map((n) => n.getTranslation());
const caliperMeshes = wheelNames.map((name) => doc.createMesh(`BrakeCaliper_${name.slice(-2)}`));
const extracted = [0, 0, 0, 0];
for (const primitive of [...bodyMesh.listPrimitives()]) {
  if (!/^Caliper_/i.test(primitive.getMaterial()?.getName() || '')) continue;
  if (primitive.getMode() !== 4 || primitive.listTargets().length) throw Error('unsupported caliper primitive');
  const positions = primitive.getAttribute('POSITION'), indices = primitive.getIndices();
  if (!positions || !indices) throw Error('expected indexed caliper geometry');
  const split = [[], [], [], [], []], point = [0, 0, 0], centroid = [0, 0, 0];
  for (let i = 0; i < indices.getCount(); i += 3) {
    const tri = [indices.getScalar(i), indices.getScalar(i + 1), indices.getScalar(i + 2)];
    centroid.fill(0);
    for (const j of tri) {
      positions.getElement(j, point);
      for (let k = 0; k < 3; k++) centroid[k] += point[k] / 3;
    }
    let best = 4, distance = Infinity;
    for (let h = 0; h < 4; h++) {
      const hub = hubs[h], lateral = Math.abs(centroid[0] - hub[0]);
      const radial = Math.hypot(centroid[1] - hub[1], centroid[2] - hub[2]);
      if (lateral < 0.24 && radial < hub[1] * 1.15 && radial < distance) { best = h; distance = radial; }
    }
    split[best].push(...tri);
  }
  const Type = indices.getArray().constructor, buffer = indices.getBuffer();
  const makeIndices = (arr) => doc.createAccessor().setType('SCALAR').setArray(new Type(arr)).setBuffer(buffer);
  for (let h = 0; h < 4; h++) if (split[h].length) {
    const piece = doc.createPrimitive().setMode(primitive.getMode()).setMaterial(primitive.getMaterial()).setIndices(makeIndices(split[h]));
    for (const semantic of primitive.listSemantics()) piece.setAttribute(semantic, primitive.getAttribute(semantic));
    caliperMeshes[h].addPrimitive(piece); extracted[h] += split[h].length / 3;
  }
  if (split[4].length) primitive.setIndices(makeIndices(split[4]));
  else { bodyMesh.removePrimitive(primitive); primitive.dispose(); }
}
if (extracted.some((count) => count < 100)) throw Error(`could not isolate all calipers: ${extracted}`);
const scene = root.getDefaultScene() || root.listScenes()[0];
if (!scene) throw Error('missing glTF scene');
for (let h = 0; h < 4; h++) scene.addChild(doc.createNode(caliperMeshes[h].getName()).setMesh(caliperMeshes[h]));
console.log('Extracted caliper triangles FR,FL,RR,RL:', extracted.join(','));
const protectedMats = root.listMaterials().filter(m => !m.getBaseColorTexture() && (/^Paint/i.test(m.getName()) || /^(LED|Lamp_RedDark|Lamp_Glass|Lens_Red)/i.test(m.getName())));
// Palette may not merge a material with a baseColor texture. Attach a temporary
// unreferenced-by-output sentinel so editable paint and lamps stay separate.
const sentinel = doc.createTexture('temporary-sentinel').setImage(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+m3e0AAAAASUVORK5CYII=','base64')).setMimeType('image/png');
for (const m of protectedMats) m.setBaseColorTexture(sentinel);
await doc.transform(palette({min:5}));
for (const m of protectedMats) m.setBaseColorTexture(null);
sentinel.dispose();
await doc.transform(join({keepMeshes:true}),prune());
await io.write(output,doc);
console.log('OUTPUT',output,'MATERIALS',root.listMaterials().length,'TEXTURES',root.listTextures().length,'NODES',root.listNodes().length);
