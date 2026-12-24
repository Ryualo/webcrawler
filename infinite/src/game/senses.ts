import { CHUNK, COL_STRIDE, ObjectKind, PlaceInfo, TREE_STRIDE, WorldObject } from '../core/types';
import type { Memory } from '../director/memory';
import { VERB, titleOf } from '../interact/stories';
import type { ChunkManager } from '../world/chunkManager';
import type { Interior } from '../world/interiors';
import type { Door } from './doors';

/** Height of the part people look at, and how generous the aim is. */
const SHAPE: Record<ObjectKind, [number, number, number]> = {
  bench: [0.2, 0.6, 0.75], chair: [0.2, 0.9, 0.3], clock: [0.8, 3.3, 0.35], sign: [0.8, 2.4, 0.4], suitcase: [0.1, 0.5, 0.35], shoes: [0.02, 0.15, 0.25], note: [0.3, 0.66, 0.34], photo: [0.3, 0.66, 0.34], book: [0.3, 0.66, 0.34],
  phone: [0.8, 1.6, 0.35], mirror: [0.3, 1.9, 0.5], orb: [0.3, 1.5, 0.6], radio: [0.45, 0.9, 0.35], umbrella: [0.1, 0.9, 0.5], reddoor: [0.3, 2, 0.5],
};
const REACH: Partial<Record<ObjectKind, number>> = { clock: 4.2, sign: 3.6, orb: 3.4, mirror: 3.4 };

export type Target = { t: 'object'; o: WorldObject; verb: string; title: string } | { t: 'door'; d: Door; verb: string; title: string };

function* around(chunks: ChunkManager, x: number, z: number) {
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const c = chunks.get(cx + i, cz + j); if (c) yield c.data; }
}

/** Is there something solid between the eye and a point? */
function blocked(near: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const d = Math.hypot(bx - ax, by - ay, bz - az), n = Math.ceil(d / 0.12);
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if ((1 - t) * d < 0.75) return false;
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
    for (let i = 0; i < near.length; i += COL_STRIDE) {
      if (near[i] >= 1) continue;
      if (Math.abs(y - near[i + 2]) > near[i + 5]) continue;
      const dx = x - near[i + 1], dz = z - near[i + 3], s = near[i + 7], c = near[i + 8];
      if (Math.abs(dx * c - dz * s) < near[i + 4] && Math.abs(dx * s + dz * c) < near[i + 6]) return true;
    }
  }
  return false;
}

/** What the reticle is resting on. */
export function findTarget(chunks: ChunkManager, interior: Interior | null, doors: Iterable<Door>, eye: [number, number, number], dir: [number, number, number], near: number[]): Target | null {
  let best: Target | null = null, score = 1;
  const [ex, ey, ez] = eye, [dx, dy, dz] = dir;
  const ray = (x: number, y: number, z: number) => {
    const vx = x - ex, vy = y - ey, vz = z - ez, t = vx * dx + vy * dy + vz * dz;
    return t < 0.1 ? 9 : Math.hypot(vx - dx * t, vy - dy * t, vz - dz * t);
  };
  const objects = function* () { if (interior) yield* interior.data.objects; else for (const c of around(chunks, ex, ez)) yield* c.objects; };
  for (const o of objects()) {
    const [lo, hi, fat] = SHAPE[o.kind];
    const h = Math.hypot(o.x - ex, o.z - ez);
    if (h > (REACH[o.kind] ?? 2.7) || Math.abs(o.y - ey) > 4.5) continue;
    let q = 9, qy = 0;
    for (let i = 0; i <= 5; i++) { const y = o.y + lo + ((hi - lo) * i) / 5, r = ray(o.x, y, o.z); if (r < q) { q = r; qy = y; } }
    const s = q / fat + h * 0.06;
    if (q > fat || s >= score || blocked(near, ex, ey, ez, o.x, qy, o.z)) continue;
    score = s;
    best = { t: 'object', o, verb: VERB[o.kind], title: titleOf(o.kind) };
  }
  if (!interior)
    for (const d of doors) {
      if (d.target === 1) continue;
      const h = Math.hypot(d.p.x - ex, d.p.z - ez);
      if (h > 3) continue;
      const q = ray(d.p.x, d.p.y + 1.2, d.p.z);
      if (q < 1.1 && q / 1.1 < score) { score = q / 1.1; best = { t: 'door', d, verb: 'Open', title: 'A red door' }; }
    }
  return best;
}

/** Remember what has come into view. Runs a couple of times a second. */
export function perceive(m: Memory, chunks: ChunkManager, interior: Interior | null, x: number, y: number, z: number, fx: number, fz: number, dt: number) {
  const seen = (ox: number, oz: number, reach: number, cone: number) => {
    const dx = ox - x, dz = oz - z, d = Math.hypot(dx, dz);
    return d < reach && (d < 2 || (dx * fx + dz * fz) / d > cone);
  };
  if (interior) {
    for (const o of interior.data.objects) if (Math.abs(o.y - y) < 4 && seen(o.x, o.z, 9, 0.6)) m.sawObject(o.id, { kind: o.kind, seed: o.seed, cx: 0, cz: 0, interior: interior.data.id });
    return;
  }
  for (const c of around(chunks, x, z)) {
    for (const o of c.objects) if (seen(o.x, o.z, 15, 0.6)) m.sawObject(o.id, { kind: o.kind, seed: o.seed, cx: c.cx, cz: c.cz });
    for (const s of c.structures) if (seen(s.x, s.z, s.r + 26, 0.4)) m.sawStructure(s.id, { kind: s.kind, name: s.name, cx: c.cx, cz: c.cz, biome: c.biome, enterable: s.enterable, mutable: s.mutable });
    for (let i = 0; i < c.trees.length; i += TREE_STRIDE) if (seen(c.trees[i], c.trees[i + 2], 17, 0.75)) m.sawTree(c.cx, c.cz, i / TREE_STRIDE, c.trees[i + 5], dt);
  }
  for (const g of chunks.megas.values()) {
    const p = chunks.megaPos(g);
    if (seen(p.x, p.z, 2300, 0.75)) { const k = (m.s.megas[g.info.id] ??= { name: g.info.name, t: 0 }); k.t += dt; }
  }
}

/** The named place the player is standing in, if any. */
export function placeAt(chunks: ChunkManager, x: number, z: number): { p: PlaceInfo; biome: number } | null {
  let best: { p: PlaceInfo; biome: number } | null = null, bd = 1e9;
  for (const c of around(chunks, x, z))
    for (const p of c.places) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < p.r * 0.75 + 5 && d < bd) { bd = d; best = { p, biome: c.biome }; }
    }
  if (best) return best;
  for (const g of chunks.megas.values()) {
    const q = chunks.megaPos(g);
    if (Math.hypot(q.x - x, q.z - z) < g.info.r + 45) return { p: { id: g.info.id, name: g.info.name, kind: 'mega', x: q.x, y: g.info.y, z: q.z, r: g.info.r }, biome: 3 };
  }
  return null;
}
