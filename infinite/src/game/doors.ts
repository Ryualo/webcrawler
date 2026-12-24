import * as THREE from 'three';
import { clamp01 } from '../core/math';
import { COL_BOX, PassageInfo } from '../core/types';
import { staticMesh, toGeometry } from '../engine/geometry';
import type { Materials } from '../engine/materials';
import { Builder, L } from '../world/arch/builder';
import { PAL } from '../world/arch/context';
import { P_H, P_HALF } from '../world/arch/passage';
import type { ChunkManager } from '../world/chunkManager';

export interface Door { p: PassageInfo; open: number; target: number; left: THREE.Mesh; right: THREE.Mesh; collider: Float32Array }

/** One leaf, hinged on its left edge and reaching along +x. */
function leaf(): THREE.BufferGeometry {
  const b = new Builder();
  b.solid = false;
  b.ceilY = P_H;
  const w = P_HALF - 0.015, h = P_H - 0.02;
  b.set(L.WOOD, PAL.vermilion, 0.5);
  b.box(0.01, 0.015, -0.03, w, h, 0.03);
  b.set(L.WOOD, [PAL.vermilion[0] * 0.8, PAL.vermilion[1] * 0.75, PAL.vermilion[2] * 0.75], 0.5);
  for (const z of [-0.045, 0.03]) for (const [a, c] of [[0.18, 1.1], [1.28, 2.45]]) b.box(0.16, a, z, w - 0.18, c, z + 0.015);
  b.set(L.METAL, PAL.brass, 0.85);
  for (const s of [-1, 1]) {
    b.bar([w - 0.1, 0.92, s * 0.08], [w - 0.1, 1.38, s * 0.08], 0.03);
    b.bar([w - 0.1, 0.96, s * 0.03], [w - 0.1, 0.96, s * 0.08], 0.02);
    b.bar([w - 0.1, 1.34, s * 0.03], [w - 0.1, 1.34, s * 0.08], 0.02);
  }
  return toGeometry(b.finish());
}

/** The red double doors that lead indoors. */
export class Doors {
  private doors = new Map<string, Door>();
  private geo = leaf();
  private timer = 0;
  onMove: (d: Door, open: boolean) => void = () => {};

  constructor(private group: THREE.Group, private mats: Materials) {}

  get(id: string) { return this.doors.get(id); }
  all() { return this.doors.values(); }

  private ensure(p: PassageInfo): Door {
    let d = this.doors.get(p.id);
    if (!d) {
      const mk = () => { const m = staticMesh(this.geo, this.mats.arch); this.group.add(m); return m; };
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
      d = { p, open: 0, target: 0, left: mk(), right: mk(), collider: new Float32Array([COL_BOX, p.x, p.y + P_H / 2, p.z, P_HALF, P_H / 2, 0.06, s, c]) };
      this.doors.set(p.id, d);
    }
    return d;
  }

  open(id: string, now = false) {
    const d = this.doors.get(id);
    if (!d || d.target === 1) return;
    d.target = 1;
    if (now) d.open = 1;
    else this.onMove(d, true);
  }

  /** @param inside passage the player is standing in, whose door must not shut on them */
  update(dt: number, x: number, z: number, chunks: ChunkManager, ox: number, oz: number, inside: string | null) {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.4;
      const seen = new Set<string>();
      chunks.each((c) => {
        for (const p of c.passages) if (p.hasDoor && Math.hypot(p.x - x, p.z - z) < 240) { seen.add(p.id); this.ensure(p); }
      });
      for (const [id, d] of this.doors) if (!seen.has(id)) { this.group.remove(d.left, d.right); this.doors.delete(id); }
    }
    for (const d of this.doors.values()) {
      if (d.p.id === inside) { if (d.target === 0) this.open(d.p.id); }
      else if (d.target === 1 && Math.hypot(d.p.x - x, d.p.z - z) > 13) { d.target = 0; this.onMove(d, false); }
      d.open = clamp01(d.open + Math.sign(d.target - d.open) * Math.min(Math.abs(d.target - d.open), dt * (d.target ? 1.15 : 1.6)));
      const k = d.open * d.open * (3 - 2 * d.open) * 1.46;
      const { p } = d;
      const base = new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x - ox, p.y, p.z - oz);
      d.left.matrix.copy(base).multiply(new THREE.Matrix4().makeRotationY(-k).setPosition(-P_HALF, 0, 0.09));
      d.right.matrix.copy(base).multiply(new THREE.Matrix4().makeRotationY(Math.PI + k).setPosition(P_HALF, 0, 0.09));
      d.left.matrixWorld.copy(d.left.matrix);
      d.right.matrixWorld.copy(d.right.matrix);
    }
  }

  dispose() {
    for (const d of this.doors.values()) this.group.remove(d.left, d.right);
    this.doors.clear();
    this.geo.dispose();
  }
}
