import * as THREE from 'three';
import { hashInt } from '../core/rng';
import type { InteriorData, InteriorMods, Theme } from '../core/types';
import { staticMesh, toGeometry } from '../engine/geometry';
import type { Materials } from '../engine/materials';
import type { TreeSource } from '../engine/vegetation';
import type { WorkerPool } from './workerPool';

export interface Interior extends TreeSource {
  key: string;
  data: InteriorData;
  group: THREE.Group;
}

export const interiorId = (passage: string) => 'i:' + passage.split(':')[1];

/** Interiors live in their own space. They are prepared as the player nears a door. */
export class InteriorManager {
  readonly group = new THREE.Group();
  private items = new Map<string, Interior>();
  private busy = new Set<string>();
  private order: string[] = [];

  constructor(
    private seed: number,
    private pool: WorkerPool,
    private mats: Materials,
    private modsFor: (id: string) => InteriorMods,
    private info: (id: string) => { theme: Theme; name: string } | null,
  ) {}

  key(id: string, variantOffset = 0) {
    const m = this.modsFor(id);
    return `${id}@${m.variant + variantOffset}+${m.extraRooms}`;
  }
  get(id: string, variantOffset = 0) { return this.items.get(this.key(id, variantOffset)); }
  byKey(k: string) { return this.items.get(k); }

  /** Start building an interior if it is not there yet. Returns true when ready. */
  prepare(id: string, variantOffset = 0): boolean {
    const k = this.key(id, variantOffset);
    if (this.items.has(k)) { this.touch(k); return true; }
    if (this.busy.has(k)) return false;
    const info = this.info(id);
    if (!info) return false;
    const [cx, cz] = id.slice(2).split(',').map(Number);
    const m = this.modsFor(id);
    this.busy.add(k);
    this.pool.run({ k: 'interior', req: { id, seed: hashInt(this.seed, cx, cz, 6060), theme: info.theme, name: info.name, mods: { variant: m.variant + variantOffset, extraRooms: m.extraRooms } } }, -15).then((d) => {
      this.busy.delete(k);
      this.add(k, d);
    }, (e: Error) => { this.busy.delete(k); if (e.message !== 'cancelled') console.error('interior', k, e); });
    return false;
  }

  private touch(k: string) { this.order = this.order.filter((o) => o !== k); this.order.push(k); }

  private add(k: string, d: InteriorData) {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.visible = false;
    group.add(staticMesh(toGeometry(d.arch), this.mats.arch));
    if (d.beams) {
      const b = staticMesh(toGeometry(d.beams), this.mats.beam);
      b.renderOrder = 15;
      b.layers.set(1);
      group.add(b);
    }
    this.group.add(group);
    const b = d.arch.bounds;
    const room = (x: number, z: number) => { const i = d.rooms.findIndex((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1); return i < 0 ? 1 : i + 1; };
    this.items.set(k, { key: k, data: d, group, trees: d.trees, room, cx: (b[0] + b[3]) / 2, cy: (b[1] + b[4]) / 2, cz: (b[2] + b[5]) / 2, r: Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2 });
    this.touch(k);
  }

  show(k: string | null) { for (const i of this.items.values()) i.group.visible = i.key === k; }

  /** Keep only the few most recently needed. */
  trim(keep: Set<string>, max = 4) {
    for (const k of [...this.order]) {
      if (this.items.size <= max) return;
      if (keep.has(k)) continue;
      this.drop(k);
    }
  }
  private drop(k: string) {
    const i = this.items.get(k);
    if (!i) return;
    this.group.remove(i.group);
    for (const m of i.group.children) (m as THREE.Mesh).geometry.dispose();
    this.items.delete(k);
    this.order = this.order.filter((o) => o !== k);
  }
  setMaterials() {
    for (const i of this.items.values()) i.group.children.forEach((m, n) => { (m as THREE.Mesh).material = n ? this.mats.beam : this.mats.arch; });
  }
  dispose() { for (const k of [...this.items.keys()]) this.drop(k); }
}
