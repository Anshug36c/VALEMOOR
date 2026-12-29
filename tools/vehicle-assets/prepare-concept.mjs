import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {clearNodeParent,join,prune} from '@gltf-transform/functions';
const [, , input, output]=process.argv;
if(!input||!output) throw Error('usage: node prepare-concept.mjs source.glb output.glb');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc=await io.read(input), root=doc.getRoot();
// The license specifically excludes logos/trademarks. Delete the plate and
// steering emblem, remove the logo emissive map everywhere it was reused, and
// replace the branded sidewall color AND normal maps with plain black rubber.
const mat=(name)=>{const m=root.listMaterials().find(x=>x.getName()===name);if(!m)throw Error(`missing ${name}`);return m;};
const licenseTexture=mat('License').getBaseColorTexture();
if(!licenseTexture)throw Error('missing logo plate texture');
let uses=0;for(const m of root.listMaterials()){if(m.getEmissiveTexture()===licenseTexture){m.setEmissiveTexture(null);m.setEmissiveFactor([0,0,0]);uses++;}}
if(!uses)throw Error('expected logo texture to occur as emissive map');
const tire=mat('Tireside');if(!tire.getBaseColorTexture()||!tire.getNormalTexture())throw Error('missing branded tire maps');
tire.setBaseColorTexture(null).setNormalTexture(null).setBaseColorFactor([0.01,0.01,0.01,1]);
for(const name of ['License Plate','InteriorSteeringEmblem']){
 const n=root.listNodes().find(x=>x.getName()===name);if(!n)throw Error(`missing logo node ${name}`);n.dispose();
}
// Alternate paint variants cannot survive consolidation and are unused by the
// game; game paint remains individually addressable for colour and reflections.
for(const x of root.listExtensionsUsed()) if(x.extensionName==='KHR_materials_variants')x.dispose();
const dynamicNames=new Set(['WheelFrontL','WheelFrontR','WheelRearL','WheelRearR','InteriorSteeringCylinder']);
function isDynamic(n){for(let p=n;p;p=p.getParentNode())if(dynamicNames.has(p.getName()))return true;return false;}
// Flatten only rigid stationary parts; each independently controlled wheel and
// steering assembly stays intact. Then join like-material sibling primitives.
for(const n of [...root.listNodes()])if(n.getMesh()&&!isDynamic(n))clearNodeParent(n);
await doc.transform(join({filter:(n)=>!isDynamic(n)}),prune());
await io.write(output,doc);
console.log('OUTPUT',output,'logo emissive slots removed',uses,'materials',root.listMaterials().length,'textures',root.listTextures().length,'nodes',root.listNodes().length);
