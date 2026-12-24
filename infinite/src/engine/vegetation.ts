import * as THREE from 'three';
import { TREE_STRIDE } from '../core/types';
import type { Preset } from '../graphics/presets';
import type { Materials } from './materials';
import { growTree } from './treeGen';

const SPECIES = 6;

interface Batch {
  meshes: THREE.Mesh[];
  pos: THREE.InstancedBufferAttribute;
  info: THREE.InstancedBufferAttribute;
  count: number;
}

export interface TreeSource {
  /** World-space origin to subtract (render origin). */
  trees: Float32Array;
  room?: (x: number, z: number) => number;
  /** Bounding sphere for culling, world space. */
  cx: number;
  cy: number;
  cz: number;
  r: number;
}

/** All trees in the world are drawn as a dozen instanced batches, refilled as the view moves. */
export class Vegetation {
  readonly group = new THREE.Group();
  readonly shadowGroup = new THREE.Group();
  private batches: Batch[][] = []; // [lod][species]
  private shadow: Batch[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private timer = 0;
  private lastDir = new THREE.Vector3();
  private dirty = true;
  private frustum = new THREE.Frustum();
  private sphere = new THREE.Sphere();
  drawn = 0;

  build(m: Materials) {
    this.dispose();
    const batch = (geos: (THREE.BufferGeometry | null)[], mats: THREE.Material[], cap: number, parent: THREE.Group): Batch => {
      const pos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const info = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const meshes: THREE.Mesh[] = [];
      geos.forEach((g, i) => {
        if (!g) return;
        const ig = new THREE.InstancedBufferGeometry();
        ig.index = g.index;
        for (const k of ['position', 'normal', 'uv', 'flex']) ig.setAttribute(k, g.getAttribute(k));
        ig.setAttribute('iPos', pos);
        ig.setAttribute('iInfo', info);
        ig.instanceCount = 0;
        const mesh = new THREE.Mesh(ig, mats[i]);
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        parent.add(mesh);
        meshes.push(mesh);
        this.geos.push(ig);
      });
      return { meshes, pos, info, count: 0 };
    };
    this.batches = [[], []];
    for (let s = 0; s < SPECIES; s++) {
      const near = growTree(s, 0), far = growTree(s, 1);
      this.batches[0].push(batch([near.bark, near.leaf], [m.bark, m.leaves[s]], 400, this.group));
      this.batches[1].push(batch([far.bark, far.leaf], [m.bark, m.leaves[s]], 2600, this.group));
      this.shadow.push(batch([far.bark, far.leaf], [m.barkDepth, m.leafDepth], 700, this.shadowGroup));
    }
    this.dirty = true;
  }

  invalidate() { this.dirty = true; }

  /** Refill instance buffers. Positions are relative to the render origin (ox, oz). */
  update(dt: number, cam: THREE.PerspectiveCamera, sources: Iterable<TreeSource>, ox: number, oz: number, p: Preset, shadowRange: number) {
    this.timer -= dt;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    if (!this.dirty && this.timer > 0 && dir.dot(this.lastDir) > 0.985) return;
    this.dirty = false;
    this.timer = 0.3;
    this.lastDir.copy(dir);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    // Loosened so that quick turns do not reveal gaps before the next refill.
    for (const pl of this.frustum.planes) pl.constant += 14;
    for (const b of [...this.batches[0], ...this.batches[1], ...this.shadow]) b.count = 0;
    const ex = cam.position.x, ez = cam.position.z;
    const d1 = p.treeLod * p.treeLod, d2 = p.treeDistance * p.treeDistance, ds = (shadowRange + 10) ** 2;
    const put = (b: Batch, t: Float32Array, i: number, x: number, z: number, room: number) => {
      const k = b.count * 4;
      if (k >= b.pos.array.length) return;
      b.pos.array[k] = x; b.pos.array[k + 1] = t[i + 1]; b.pos.array[k + 2] = z; b.pos.array[k + 3] = t[i + 3];
      b.info.array[k] = t[i + 4]; b.info.array[k + 1] = t[i + 6]; b.info.array[k + 2] = room; b.info.array[k + 3] = 1;
      b.count++;
    };
    for (const s of sources) {
      const dx = s.cx - ox - ex, dz = s.cz - oz - ez;
      if (dx * dx + dz * dz > (p.treeDistance + s.r) ** 2) continue;
      this.sphere.center.set(s.cx - ox, s.cy, s.cz - oz);
      this.sphere.radius = s.r;
      const vis = this.frustum.intersectsSphere(this.sphere);
      const t = s.trees;
      for (let i = 0; i < t.length; i += TREE_STRIDE) {
        const x = t[i] - ox, z = t[i + 2] - oz;
        const q = (x - ex) ** 2 + (z - ez) ** 2;
        const room = s.room ? s.room(t[i], t[i + 2]) : 0;
        if (vis && q < d2) put(this.batches[q < d1 ? 0 : 1][t[i + 5]], t, i, x, z, room);
        if (q < ds) put(this.shadow[t[i + 5]], t, i, x, z, room);
      }
    }
    this.drawn = 0;
    for (const b of [...this.batches[0], ...this.batches[1], ...this.shadow]) {
      for (const a of [b.pos, b.info]) { a.clearUpdateRanges(); a.addUpdateRange(0, b.count * 4); a.needsUpdate = b.count > 0; }
      for (const m of b.meshes) { m.visible = b.count > 0; (m.geometry as THREE.InstancedBufferGeometry).instanceCount = b.count; }
    }
    for (const l of this.batches) for (const b of l) this.drawn += b.count;
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    this.geos = [];
    this.group.clear();
    this.shadowGroup.clear();
    this.batches = [];
    this.shadow = [];
  }
}
