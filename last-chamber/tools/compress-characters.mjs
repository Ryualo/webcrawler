// Optimises the raw character GLBs: weld, simplify, quantize, meshopt. Emits a full and a low LOD.
//   node tools/compress-characters.mjs <raw dir> <public/models dir>
import { cp, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [raw, out] = process.argv.slice(2);
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const quiet = { debug() {}, info() {}, warn() {}, error: console.error };
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// ratio per node: [full, low]. The face keeps the most detail; legs live under the table.
const RATIO = { skin: [0.8, 0.34], eyes: [1, 0.6], hair: [0.9, 0.5], legs: [0.35, 0.12], knit: [0.4, 0.14], suit: [0.45, 0.17], hood: [0.42, 0.24] };

for (const name of (await readdir(raw, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)) {
  await mkdir(path.join(out, name), { recursive: true });
  for (const [lod, suffix] of [[0, ''], [1, '-low']]) {
    const doc = await io.read(path.join(raw, name, `${name}.glb`));
    doc.setLogger(quiet);
    let tris = 0;
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        weldPrimitive(prim);
        const ratio = RATIO[mesh.getName()][lod];
        if (ratio < 1) simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: lod ? 0.02 : 0.004, lockBorder: false });
        tris += prim.getIndices().getCount() / 3;
      }
    }
    await doc.transform(dedup({ propertyTypes: ['Accessor'] }), prune({ keepAttributes: true, keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeTexcoord: 12, quantizeColor: 8 }));
    const file = path.join(out, name, `${name}${suffix}.glb`);
    await io.write(file, doc);
    console.log(name + suffix, `${tris} tris`, `${((await stat(file)).size / 1024).toFixed(0)} KB`);
  }
  for (const f of await readdir(path.join(raw, name))) if (f.endsWith('.webp')) await cp(path.join(raw, name, f), path.join(out, name, f));
}
await cp(path.join(raw, 'hair.webp'), path.join(out, 'hair.webp'));
