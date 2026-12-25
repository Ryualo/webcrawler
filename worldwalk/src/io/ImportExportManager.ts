import * as THREE from 'three';
import { strFromU8, strToU8, unzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { WorldwalkError } from '@/core/errors';
import type { InteriorModel } from '@/interior/types';
import type { BuildingSpec } from '@/reconstruction/spec';
import { parseProject, type Project } from '@/storage/projects';
import { fileName } from './download';
import { canShare, contributionClass, type Contribution } from './contributions';

/** Travels inside every exported model, so nobody mistakes a simulated interior for a survey. */
export function modelMetadata(spec: BuildingSpec, interior: InteriorModel | null): Record<string, unknown> {
  const s = (v: { value: unknown; basis: string; source: string }) => ({ value: v.value, basis: v.basis, source: v.source });
  return {
    generator: 'WORLDWALK',
    notice: 'Exterior rebuilt from open data; see each value’s basis. Not a survey.',
    building: { id: spec.id, name: spec.name ?? null, longitude: spec.frame.lonLat[0], latitude: spec.frame.lonLat[1], confidence: spec.confidence },
    dimensions: { height: s(spec.height), floors: s(spec.floorCount), roofShape: s(spec.roofShape), category: s(spec.category) },
    facade: { openings: 'assumed', colours: spec.colourBasis },
    interior: interior
      ? {
          classification: interior.classification, source: interior.source, attribution: interior.attribution ?? null,
          notice: interior.classification === 'simulated' ? 'SIMULATED. These rooms were invented by a generator and do not represent the real interior.' : interior.classification === 'contributed' ? 'User-contributed and not independently verified.' : 'Verified by a reviewer.',
        }
      : null,
    data: { provider: spec.provenance.provider, dataset: spec.provenance.dataset, attribution: spec.provenance.attribution, license: spec.provenance.license, retrievedAt: spec.provenance.retrievedAt },
  };
}

/** Many viewers ignore glTF instancing, so instances become ordinary nodes that share one mesh. */
export function expandInstances(root: THREE.Object3D): void {
  const instanced: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.push(o as THREE.InstancedMesh);
  });
  for (const m of instanced) {
    const g = new THREE.Group();
    g.name = m.name;
    g.position.copy(m.position);
    g.quaternion.copy(m.quaternion);
    g.scale.copy(m.scale);
    const at = new THREE.Matrix4();
    for (let i = 0; i < m.count; i++) {
      m.getMatrixAt(i, at);
      const one = new THREE.Mesh(m.geometry, m.material);
      one.name = m.name;
      at.decompose(one.position, one.quaternion, one.scale);
      g.add(one);
    }
    m.parent?.add(g);
    m.removeFromParent();
  }
}

/** Moves work in and out of the browser as files. Never talks to a server. */
export class ImportExportManager {
  async exportGLB(root: THREE.Group, metadata: Record<string, unknown>): Promise<Blob> {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    expandInstances(root);
    const scene = new THREE.Scene();
    scene.name = root.name;
    scene.userData = { worldwalk: metadata };
    scene.add(root);
    const data = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, maxTextureSize: 1024 });
    return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
  }

  /** Uploads are left out unless the caller passes them, so sharing a project never leaks a private scan. */
  async exportProject(project: Project, uploads: { contribution: Contribution; file: Blob | null }[] = []): Promise<Blob> {
    const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify(project)) };
    if (uploads.length) files['uploads.json'] = strToU8(JSON.stringify(uploads.map((u) => u.contribution)));
    for (const u of uploads) if (u.file) files[`uploads/${u.contribution.id}`] = new Uint8Array(await u.file.arrayBuffer());
    return new Blob([zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  }

  async importProject(file: Blob): Promise<{ project: Project; uploads: { contribution: Contribution; file: Blob | null }[] }> {
    if (file.size > 400_000_000) throw new WorldwalkError('unsupported', 'This file is too large to be a project.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    let entries: Record<string, Uint8Array>;
    let raw: unknown;
    try {
      entries = zipped ? unzipSync(bytes) : { 'project.json': bytes };
      raw = JSON.parse(strFromU8(entries['project.json']));
    } catch {
      throw new WorldwalkError('bad-response', 'This is not a WORLDWALK project file.');
    }
    const project = parseProject(raw);
    const uploads: { contribution: Contribution; file: Blob | null }[] = [];
    if (entries['uploads.json']) {
      const list = JSON.parse(strFromU8(entries['uploads.json'])) as Contribution[];
      for (const c of Array.isArray(list) ? list : []) {
        if (typeof c?.id !== 'string' || typeof c.name !== 'string' || !c.review) continue;
        const data = entries[`uploads/${c.id}`];
        // Reviews don't travel: what someone else approved starts private here.
        uploads.push({ contribution: { ...c, review: { state: 'private', checks: [] }, verified: undefined }, file: data ? new Blob([data as Uint8Array<ArrayBuffer>], { type: c.file?.type }) : null });
      }
    }
    return { project, uploads };
  }

  /** A package someone could submit to an open archive. Refuses anything that has not passed review. */
  async exportContribution(c: Contribution, file: Blob | null): Promise<Blob> {
    if (!canShare(c)) throw new WorldwalkError('unsupported', 'Only contributions that passed review can be packaged for sharing.');
    const files: Record<string, Uint8Array> = {
      'contribution.json': strToU8(JSON.stringify({ ...c, classification: contributionClass(c) }, null, 2)),
      'LICENCE.txt': strToU8(`${c.name}\nBy ${c.author}\nLicence: ${c.licence}\nOrigin: ${c.origin}\n`),
    };
    if (file && c.file) files[fileName(c.name, c.file.format)] = new Uint8Array(await file.arrayBuffer());
    return new Blob([zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  }
}
