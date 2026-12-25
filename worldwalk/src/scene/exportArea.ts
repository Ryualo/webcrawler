import * as THREE from 'three';
import type { WorkerPool } from '@/core/workerPool';
import type { BuildingSpec } from '@/reconstruction/spec';
import { toGeometry } from './materials';

/** The exteriors of a whole area as one y-up model, one node per building so each can be picked out later. */
export async function areaGroup(specs: BuildingSpec[], pool: WorkerPool, name: string, signal?: AbortSignal, onProgress?: (fraction: number) => void): Promise<THREE.Group> {
  const root = new THREE.Group();
  root.name = name;
  root.rotation.x = -Math.PI / 2;
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, name: 'massing' });
  let done = 0;
  await Promise.all(
    specs.map(async (s) => {
      const { mesh } = await pool.run('buildChunk', [[s], 1, s.frame.origin], { signal });
      const m = new THREE.Mesh(toGeometry(mesh), material);
      m.name = s.name ?? s.id;
      m.position.set(s.frame.origin[0], s.frame.origin[1], 0);
      m.userData = { id: s.id, heightBasis: s.height.basis, heightSource: s.height.source, attribution: s.provenance.attribution };
      root.add(m);
      onProgress?.(++done / specs.length);
    }),
  );
  return root;
}
