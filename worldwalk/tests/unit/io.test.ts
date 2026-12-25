// @vitest-environment happy-dom
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { describe, expect, it } from 'vitest';
import { amend, canShare, CHECKS, contributionClass, review, reviewBlockers, submit, submitBlockers, withdraw, type CheckId, type Contribution, type Decision } from '@/io/contributions';
import { fileName } from '@/io/download';
import { ImportExportManager, modelMetadata } from '@/io/ImportExportManager';
import { importModel, parseIndoorGeoJSON } from '@/io/importers';
import { PROFILES } from '@/quality/RenderingQualityManager';
import { ActiveBuilding } from '@/scene/activeBuilding';
import { AssetManager } from '@/scene/materials';
import { PROJECT_VERSION, type Project } from '@/storage/projects';
import { building, documented, interiors, rect, spec } from '../helpers';

const files = new ImportExportManager();

describe('model export', () => {
  const s = spec(building(rect(12, 9), { levels: documented(2), height: documented(7) }, { name: 'Test house' }), { category: 'residential' });
  let model = interiors.create(s);
  for (const f of s.floors) model = interiors.withFloor(s, model, f.index);
  const active = new ActiveBuilding(s, model.core, (i) => interiors.derive(s, model, i), new AssetManager(PROFILES.low), PROFILES.low);

  it('writes a GLB that loads again, at real size and with its labels', async () => {
    const root = active.exportGroup();
    root.userData = {};
    const blob = await files.exportGLB(root, modelMetadata(s, model));
    const bytes = await blob.arrayBuffer();
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('glTF');
    expect(new DataView(bytes).getUint32(8, true)).toBe(bytes.byteLength);
    const gltf = await new GLTFLoader().parseAsync(bytes, '');
    const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
    expect(size.y).toBeGreaterThan(6.9); // glTF is y-up
    expect(size.y).toBeLessThan(8);
    expect(Math.max(size.x, size.z)).toBeGreaterThan(11.9);
    let meshes = 0;
    gltf.scene.traverse((o) => void ((o as THREE.Mesh).isMesh && meshes++));
    expect(meshes).toBeGreaterThan(5);
    const meta = gltf.scene.userData.worldwalk;
    expect(meta.interior.classification).toBe('simulated');
    expect(meta.interior.notice).toMatch(/do not represent the real interior/);
    expect(meta.dimensions.height).toMatchObject({ value: 7, basis: 'documented' });
    expect(meta.data.attribution).toBe('none');
  });
});

const plain: Contribution = {
  id: 'c', kind: 'floorplan', name: 'Plan', createdAt: '2026-01-01', buildingId: 'b', position: null, floor: 0, file: { name: 'plan.webp', type: 'image/webp', bytes: 4, format: 'webp' },
  author: 'Ada', licence: 'CC-BY-4.0', origin: 'Measured by hand', space: 'public', consent: false, review: { state: 'private', checks: [] }, details: { warnings: [] },
};
const pass: Decision = { approve: true, reviewer: 'Grace', checks: Object.keys(CHECKS) as CheckId[], note: '' };

describe('uploads and moderation', () => {
  it('start private and cannot be packaged', async () => {
    expect(canShare(plain)).toBe(false);
    await expect(files.exportContribution(plain, null)).rejects.toThrow(/passed review/);
  });
  it('need an author, origin, building and open licence', () => {
    expect(submitBlockers({ ...plain, author: '', origin: '', buildingId: null, licence: 'All rights reserved' })).toHaveLength(4);
    expect(() => submit({ ...plain, author: '' })).toThrow();
  });
  it('hold homes to a stricter rule', () => {
    expect(submitBlockers({ ...plain, space: 'home' })).toHaveLength(1);
    expect(submitBlockers({ ...plain, space: 'home', consent: true })).toEqual([]);
  });
  it('cannot be approved by their own author or with a check missing', () => {
    const c = submit(plain);
    expect(reviewBlockers(c, { ...pass, reviewer: ' ada ' }).join()).toMatch(/other than the author/);
    expect(reviewBlockers(c, { ...pass, checks: ['rights'] }).join()).toMatch(/Every check/);
    expect(reviewBlockers(plain, pass).join()).toMatch(/not been submitted/);
  });
  it('are only “verified” when the reviewer says how', () => {
    expect(contributionClass(review(submit(plain), pass))).toBe('contributed');
    expect(() => review(submit(plain), { ...pass, verification: { method: 'Laser', reference: '' } })).toThrow();
    expect(contributionClass(review(submit(plain), { ...pass, verification: { method: 'Laser', reference: 'Survey 12' } }))).toBe('verified');
  });
  it('lose approval when anything that was reviewed changes', () => {
    const c = review(submit(plain), pass);
    expect(amend(c, { name: 'Other' }).review.state).toBe('private');
    expect(amend(c, { placement: { u: 0, v: 0, z: 0, angle: 0, scale: 1 } }).review.state).toBe('approved');
    expect(withdraw(c).review.state).toBe('private');
  });
  it('travel with licence and classification once approved', async () => {
    const zip = unzipSync(new Uint8Array(await (await files.exportContribution(review(submit(plain), pass), new Blob(['data']))).arrayBuffer()));
    expect(Object.keys(zip).sort()).toEqual(['LICENCE.txt', 'contribution.json', 'plan.webp']);
    expect(JSON.parse(strFromU8(zip['contribution.json'])).classification).toBe('contributed');
  });
});

describe('project files', () => {
  const p: Project = {
    version: PROJECT_VERSION, id: 'p', name: 'P', createdAt: '1', updatedAt: '1', area: { centre: [4, 52], bbox: [4, 52, 4.1, 52.1], radius: 100, label: 'x' }, source: { provider: 'T', attribution: '', license: '', retrievedAt: '1' },
    buildings: [building(rect(10, 10))], context: { roads: [], water: [], green: [], trees: [] }, overrides: {}, interiors: {}, activeBuildingId: null,
  };
  it('round-trip, and never contain uploads unless asked', async () => {
    const file = await files.exportProject(p);
    expect(Object.keys(unzipSync(new Uint8Array(await file.arrayBuffer())))).toEqual(['project.json']);
    const back = await files.importProject(file);
    expect(back.project.buildings).toEqual(p.buildings);
    expect(back.uploads).toEqual([]);
  });
  it('bring uploads back private and unverified', async () => {
    const c = review(submit(plain), { ...pass, verification: { method: 'a', reference: 'b' } });
    const back = await files.importProject(await files.exportProject(p, [{ contribution: c, file: new Blob(['data']) }]));
    expect(back.uploads[0].contribution).toMatchObject({ review: { state: 'private' } });
    expect(back.uploads[0].contribution.verified).toBeUndefined();
    expect(await back.uploads[0].file!.text()).toBe('data');
  });
  it('refuse nonsense politely', async () => await expect(files.importProject(new Blob(['nope']))).rejects.toThrow());
});

describe('model import', () => {
  it('reads OBJ and reports its size in metres', async () => {
    const m = await importModel(new Blob(['v 0 0 0\nv 2 0 0\nv 0 3 0\nf 1 2 3\n']), 'a.obj');
    expect(m.triangles).toBe(1);
    expect([...m.size].map((v) => +v.toFixed(6)).sort()).toEqual([0, 2, 3]);
  });
  it('refuses unknown formats and empty models', async () => {
    await expect(importModel(new Blob(['x']), 'a.fbx')).rejects.toThrow();
    await expect(importModel(new Blob(['# nothing']), 'a.obj')).rejects.toThrow();
  });
  it('reads indoor GeoJSON and explains what is missing', () => {
    const ring = [[4, 52], [4.1, 52], [4.1, 52.1], [4, 52]];
    const f = (properties: object) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [ring] } }] });
    expect(parseIndoorGeoJSON(f({ indoor: 'room', level: '0;1', name: 'A' }), 's').areas).toHaveLength(2);
    expect(() => parseIndoorGeoJSON(f({}), 's')).toThrow(/indoor/);
    expect(() => parseIndoorGeoJSON('{', 's')).toThrow(/JSON/);
  });
  it('makes safe file names', () => {
    expect(fileName('Hôtel / Café: №1', 'glb')).toMatch(/^[\w-]+\.glb$/);
    expect(fileName('///', 'glb')).toBe('worldwalk.glb');
  });
});
