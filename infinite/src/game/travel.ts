import type { Memory } from '../director/memory';
import { CHUNK, PassageInfo } from '../core/types';
import type { PlayerController } from '../player/controller';
import { crossPassage, P_D, P_DEPTH, P_H, P_HALF, P_L, toPassage } from '../world/arch/passage';
import type { ChunkManager } from '../world/chunkManager';
import type { InteriorManager } from '../world/interiors';

export interface Destination { to: string; bump?: string }

/** Which space the player is in and what every doorway currently leads to. */
export class Travel {
  /** Interior id, or null in the open. */
  interior: string | null = null;
  /** Passage the player is standing in. */
  inside: string | null = null;
  private last: { at: string; back: string } | null = null;
  onCross: (to: string, wasReturn: boolean) => void = () => {};

  constructor(private m: Memory, private chunks: ChunkManager, private interiors: InteriorManager) {}

  current() { return this.interior ? this.interiors.get(this.interior) ?? null : null; }

  /** Where a passage leads right now. Turning round mid-passage always leads back the way you came. */
  leadsTo(id: string): Destination {
    if (this.last?.at === id) return { to: this.last.back };
    const l = this.m.s.links[id];
    if (l) return { to: l.to, bump: l.bumpVariant };
    if (id[0] === 'b') { const [, c, n] = id.split(':'); return { to: `i:${c}#${n}` }; }
    const [c, n] = id.slice(2).split('#');
    return { to: `b:${c}:${n}` };
  }

  find(id: string, bump = 0): PassageInfo | null {
    if (id[0] === 'b') {
      const [cx, cz] = id.split(':')[1].split(',').map(Number);
      return this.chunks.get(cx, cz)?.data.passages.find((p) => p.id === id) ?? null;
    }
    const i = id.split('#')[0];
    return this.interiors.get(i, bump)?.data.passages.find((p) => p.id === id) ?? null;
  }

  /** Doorways in the current space near a point. */
  nearby(x: number, z: number): PassageInfo[] {
    const c = this.current();
    if (c) return c.data.passages;
    const out: PassageInfo[] = [];
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const k = this.chunks.get(cx + i, cz + j); if (k) out.push(...k.data.passages); }
    return out;
  }

  /** Get the far sides ready before anyone can reach them. */
  prepare(x: number, z: number) {
    for (const p of this.nearby(x, z)) {
      if (!this.interior && Math.hypot(p.x - x, p.z - z) > 40) continue;
      const d = this.leadsTo(p.id);
      if (d.to[0] === 'i') this.interiors.prepare(d.to.split('#')[0], d.bump ? 1 : 0);
    }
  }

  /** World positions that must be kept loaded while the player is indoors. */
  exits(): { x: number; z: number; r: number }[] {
    const out: { x: number; z: number; r: number }[] = [];
    const add = (id: string) => {
      if (id[0] !== 'b') return;
      const [cx, cz] = id.split(':')[1].split(',').map(Number);
      if (!out.some((o) => Math.hypot(o.x - (cx + 0.5) * CHUNK, o.z - (cz + 0.5) * CHUNK) < 1)) out.push({ x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK, r: 3 });
    };
    if (this.last) add(this.last.back);
    for (const p of this.current()?.data.passages ?? []) add(this.leadsTo(p.id).to);
    if (this.interior) add(`b:${this.interior.slice(2)}:0`);
    return out;
  }

  /** After movement: carry the player across if they have reached the middle of a passage. */
  update(player: PlayerController): void {
    const b = player.body;
    this.inside = null;
    for (const p of this.nearby(b.x, b.z)) {
      const [lx, lz] = toPassage(p, b.x, b.z);
      if (lz < 0 || lz > P_DEPTH || lx < -P_HALF - 0.1 || lx > P_L + P_HALF || b.y < p.y - 0.6 || b.y > p.y + P_H) continue;
      this.inside = p.id;
      if (lx < P_L / 2 || Math.abs(lz - P_D) > P_HALF) break;
      const d = this.leadsTo(p.id);
      const q = this.find(d.to, d.bump ? 1 : 0);
      if (!q) {
        // The other side is still being built. Hold the player just short of the middle.
        const over = lx - P_L / 2 + 0.03;
        b.x -= Math.cos(p.yaw) * over;
        b.z += Math.sin(p.yaw) * over;
        player.vx *= 0.2;
        player.vz *= 0.2;
        break;
      }
      const back = this.last?.at === p.id;
      const link = back ? undefined : this.m.s.links[p.id];
      if (link && --link.left <= 0) delete this.m.s.links[p.id];
      if (d.bump) { const i = this.m.s.interiors[d.bump]; if (i) i.variant++; }
      const n = crossPassage(p, q, b.x, b.y, b.z, player.yaw);
      player.carry(n.x, n.y, n.z, n.yaw);
      this.interior = q.id[0] === 'i' ? q.id.split('#')[0] : null;
      this.inside = q.id;
      this.last = { at: q.id, back: p.id };
      if (!back) this.m.usedPassage(p.id);
      this.onCross(q.id, back);
      break;
    }
    if (!this.inside) this.last = null;
  }
}
