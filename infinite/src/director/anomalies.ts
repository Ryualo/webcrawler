import { Rng } from '../core/rng';
import { Biome, CHUNK, StructureInfo } from '../core/types';
import type { ChunkManager } from '../world/chunkManager';
import { TREE } from '../world/arch/context';
import type { AnomalyRecord, AnomalyType, Memory } from './memory';

/** What an anomaly may know about the present moment. */
export interface Scene {
  x: number;
  z: number;
  /** Heading as a unit vector. */
  fx: number;
  fz: number;
  biome: Biome;
  /** Interior id while inside one. */
  interior: string | null;
  chunks: ChunkManager;
  /** Out of view and far enough away to be altered. */
  hidden(cx: number, cz: number): boolean;
  /** Is a world point outside the view? */
  unseen(x: number, z: number): boolean;
  echo(biome: Biome): void;
  shiftTime(hours: number): void;
}

export interface Anomaly {
  type: AnomalyType;
  /** Lowest intensity level at which it can occur. */
  level: number;
  weight: number;
  /** Look for something in the player's history to work with. Applies the change and says what it used. */
  attempt(m: Memory, s: Scene, r: Rng, level: number): Partial<AnomalyRecord> & { source: string } | null;
}

const dist = (cx: number, cz: number, s: Scene) => Math.hypot((cx + 0.5) * CHUNK - s.x, (cz + 0.5) * CHUNK - s.z);
const here = (s: Scene): [number, number] => [Math.floor(s.x / CHUNK), Math.floor(s.z / CHUNK)];

/** Can chunk (cx, cz) be changed right now? Never the one underfoot. */
function alterable(cx: number, cz: number, s: Scene) {
  if (!s.interior && dist(cx, cz, s) < CHUNK * 1.1) return false;
  return !s.chunks.get(cx, cz) || s.interior !== null || s.hidden(cx, cz);
}

/** Weighted pick that favours what the player knows best. */
function familiar<T>(items: T[], score: (t: T) => number, r: Rng): T | null {
  const l = items.map((t) => [t, Math.max(0, score(t))] as const).filter((p) => p[1] > 0);
  return l.length ? r.weighted(l) : null;
}

function pickStructure(m: Memory, s: Scene, r: Rng, minSeen: number) {
  const list = Object.entries(m.s.structures).filter(([id, q]) =>
    q.mutable && q.seen >= minSeen && m.now - q.at > 45 && alterable(q.cx, q.cz, s) && dist(q.cx, q.cz, s) < 900 &&
    !(m.s.mods[q.cx + ',' + q.cz] ?? []).some((k) => 'sid' in k && k.sid === id));
  return familiar(list, ([, q]) => q.seen + m.visits(q.cx, q.cz) * 0.7 + (dist(q.cx, q.cz, s) < 300 ? 2 : 0), r);
}

export const ANOMALIES: Anomaly[] = [
  {
    // An object the player has seen turns up somewhere else, and is gone from where it was.
    type: 'displacement', level: 1, weight: 10,
    attempt(m, s, r) {
      const list = Object.entries(m.s.objects).filter(([id, o]) => !o.interior && !id.includes('~') && m.now - o.at > 40 && alterable(o.cx, o.cz, s) && o.kind !== 'reddoor' && o.kind !== 'sign');
      const src = familiar(list, ([, o]) => o.seen + o.touched * 3, r);
      if (!src) return null;
      // Put it where the player is likely to come next: ahead, or on a route they often take.
      const [hx, hz] = here(s);
      const spots: { cx: number; cz: number; w: number }[] = [];
      s.chunks.each((c) => {
        const d = Math.hypot(c.cx - hx, c.cz - hz);
        if (d < 1.5 || d > 6 || !s.hidden(c.cx, c.cz) || c.slots.length < 4 || (c.cx === src[1].cx && c.cz === src[1].cz)) return;
        if (c.objects.some((o) => o.origin)) return;
        const ahead = ((c.cx - hx) * s.fx + (c.cz - hz) * s.fz) / d;
        spots.push({ cx: c.cx, cz: c.cz, w: 1 + Math.max(0, ahead) * 2 + m.visits(c.cx, c.cz) * 1.5 + (c.biome !== m.s.structures[src[0]]?.biome ? 0.5 : 0) });
      });
      const to = familiar(spots, (q) => q.w, r);
      if (!to) return null;
      const [id, o] = src;
      m.addMod(o.cx, o.cz, { t: 'removeObject', id });
      m.addMod(to.cx, to.cz, { t: 'addObject', id: `${id}~${m.s.anomalies.length}`, kind: o.kind, seed: o.seed, slot: r.int(0, 20), origin: id });
      s.chunks.refresh(o.cx, o.cz);
      s.chunks.refresh(to.cx, to.cz);
      return { source: id, cx: to.cx, cz: to.cz };
    },
  },
  {
    type: 'tree', level: 1, weight: 9,
    attempt(m, s, r) {
      const list = Object.entries(m.s.trees).filter(([, t]) => m.now - t.at > 35 && alterable(t.cx, t.cz, s) && !(m.s.mods[t.cx + ',' + t.cz] ?? []).some((k) => k.t === 'tree' && k.index === t.i));
      const src = familiar(list, ([, t]) => t.t, r);
      if (!src) return null;
      const t = src[1];
      const same = r.chance(0.55);
      const species = same ? t.species : t.species === TREE.RED ? r.pick([TREE.WHITE, TREE.BARE]) : t.species === TREE.BARE ? TREE.RED : r.pick([TREE.BARE, TREE.RED]);
      m.addMod(t.cx, t.cz, { t: 'tree', index: t.i, species, scale: same ? r.pick([0.72, 1.32]) : r.float(0.9, 1.1) });
      s.chunks.refresh(t.cx, t.cz);
      return { source: src[0], cx: t.cx, cz: t.cz };
    },
  },
  {
    type: 'feature', level: 2, weight: 7,
    attempt(m, s, r) {
      const q = pickStructure(m, s, r, 1);
      if (!q) return null;
      m.addMod(q[1].cx, q[1].cz, { t: 'feature', sid: q[0], n: 1 });
      s.chunks.refresh(q[1].cx, q[1].cz);
      return { source: q[0], cx: q[1].cx, cz: q[1].cz };
    },
  },
  {
    type: 'reconstruction', level: 2, weight: 7,
    attempt(m, s, r) {
      // Half the time an interior the player knows is subtly rearranged instead.
      const rooms = Object.entries(m.s.interiors).filter(([id, i]) => id !== s.interior && i.variant < 4 && m.now - i.last > 40);
      if (rooms.length && r.chance(0.5)) {
        const q = familiar(rooms, ([, i]) => i.visits * 2 + i.t / 60, r)!;
        q[1].variant++;
        const [cx, cz] = q[0].slice(2).split(',').map(Number);
        return { source: q[0], cx, cz };
      }
      const q = pickStructure(m, s, r, 2);
      if (!q) return null;
      m.addMod(q[1].cx, q[1].cz, { t: 'rebuild', sid: q[0], n: r.int(1, 999) });
      s.chunks.refresh(q[1].cx, q[1].cz);
      return { source: q[0], cx: q[1].cx, cz: q[1].cz };
    },
  },
  {
    type: 'expansion', level: 2, weight: 8,
    attempt(m, s, r) {
      const q = familiar(Object.entries(m.s.interiors).filter(([id, i]) => id !== s.interior && i.extraRooms < 5 && m.now - i.last > 30), ([, i]) => i.visits + i.t / 90, r);
      if (!q) return null;
      q[1].extraRooms += r.int(1, 2);
      const [cx, cz] = q[0].slice(2).split(',').map(Number);
      return { source: q[0], cx, cz };
    },
  },
  {
    type: 'echo', level: 1, weight: 6,
    attempt(m, s, r) {
      const list = m.s.biomeTime.map((t, b) => ({ b: b as Biome, t })).filter((q) => q.t > 45 && (q.b !== s.biome || s.interior));
      const q = familiar(list, (k) => k.t, r);
      if (!q) return null;
      s.echo(q.b);
      return { source: 'biome:' + q.b, met: m.now };
    },
  },
  {
    type: 'approach', level: 2, weight: 6,
    attempt(m, s, r) {
      const list = [...s.chunks.megas.values()].filter((g) => {
        const p = s.chunks.megaPos(g), d = Math.hypot(p.x - s.x, p.z - s.z);
        return (m.s.megas[g.info.id]?.t ?? 0) > 3 && d > 420 && d < 2300 && (s.interior || s.unseen(p.x, p.z));
      });
      const g = familiar(list, (k) => m.s.megas[k.info.id].t, r);
      if (!g) return null;
      const p = s.chunks.megaPos(g), dx = s.x - p.x, dz = s.z - p.z, d = Math.hypot(dx, dz);
      const move = Math.min(d - 330, d * r.float(0.12, 0.26));
      if (move < 20) return null;
      g.offset.x += (dx / d) * move;
      g.offset.z += (dz / d) * move;
      m.s.megaShift[g.info.id] = { ...g.offset };
      s.chunks.placeMega(g);
      return { source: g.info.id };
    },
  },
  {
    // An unexplored place ahead turns out to be one the player has already been to.
    type: 'duplication', level: 3, weight: 6,
    attempt(m, s, r) {
      const known = Object.values(m.s.structures).filter((q) => q.seen >= 1 && !q.enterable && q.kind !== 'hub' && q.kind !== 'street' && (m.visits(q.cx, q.cz) > 0));
      const src = familiar(known, (q) => q.seen + m.visits(q.cx, q.cz), r);
      if (!src) return null;
      const [hx, hz] = here(s);
      const out: { cx: number; cz: number; w: number }[] = [];
      for (let j = -8; j <= 8; j++)
        for (let i = -8; i <= 8; i++) {
          const cx = hx + i, cz = hz + j, d = Math.hypot(i, j);
          if (d < 3 || m.visits(cx, cz) > 0 || m.s.mods[cx + ',' + cz] || Math.hypot(cx - src.cx, cz - src.cz) < 4) continue;
          if (s.chunks.get(cx, cz) && !s.hidden(cx, cz)) continue;
          const ahead = (i * s.fx + j * s.fz) / d;
          if (ahead < 0.3) continue;
          const c = s.chunks.gen.classify(cx, cz);
          if (c.biome !== src.biome || s.chunks.gen.isHub(cx, cz)) continue;
          out.push({ cx, cz, w: 3 + ahead * 3 - d * 0.3 });
        }
      const to = familiar(out, (q) => q.w, r);
      if (!to) return null;
      m.addMod(to.cx, to.cz, { t: 'duplicate', cx: src.cx, cz: src.cz });
      s.chunks.refresh(to.cx, to.cz);
      return { source: `${src.cx},${src.cz}`, cx: to.cx, cz: to.cz };
    },
  },
  {
    type: 'absence', level: 3, weight: 5,
    attempt(m, s, r) {
      const q = pickStructure(m, s, r, 2);
      if (!q) return null;
      m.addMod(q[1].cx, q[1].cz, { t: 'absent', sid: q[0] });
      s.chunks.refresh(q[1].cx, q[1].cz);
      return { source: q[0], cx: q[1].cx, cz: q[1].cz };
    },
  },
  {
    // Something that was missing is back, as if it had never been gone.
    type: 'return', level: 1, weight: 4,
    attempt(m, s, r) {
      const gone = m.s.anomalies.filter((a) => a.type === 'absence' && a.met !== undefined && m.now - a.met > 60 && a.cx !== undefined && alterable(a.cx, a.cz!, s));
      const a = gone.length ? r.pick(gone) : null;
      if (!a) return null;
      const k = a.cx + ',' + a.cz;
      const before = m.s.mods[k]?.length ?? 0;
      m.s.mods[k] = (m.s.mods[k] ?? []).filter((q) => !(q.t === 'absent' && q.sid === a.source));
      if (m.s.mods[k].length === before) return null;
      s.chunks.refresh(a.cx!, a.cz!);
      return { source: a.source, cx: a.cx, cz: a.cz };
    },
  },
  {
    // A door the player has never opened leads into a building they already know.
    type: 'contradiction', level: 3, weight: 9,
    attempt(m, s, r) {
      if (s.interior) return null;
      const near: StructureInfo[] = [];
      s.chunks.each((c) => c.structures.forEach((q) => { if (q.enterable && Math.hypot(q.x - s.x, q.z - s.z) < 260) near.push(q); }));
      const fresh = near.filter((q) => { const id = 'i:' + q.id.split(':')[0]; return !m.s.interiors[id] && !m.s.links[`b:${q.id.split(':')[0]}:0`]; });
      const known = Object.entries(m.s.interiors).filter(([, i]) => i.t > 15);
      if (!fresh.length || !known.length) return null;
      const door = r.pick(fresh).id.split(':')[0];
      const [id] = familiar(known, ([, i]) => i.visits + i.t / 60, r)!;
      m.s.links[`b:${door}:0`] = { to: `${id}#0`, left: 1 };
      const [cx, cz] = door.split(',').map(Number);
      return { source: id, cx, cz };
    },
  },
  {
    // The way out leads back in.
    type: 'loop', level: 3, weight: 10,
    attempt(m, s) {
      const id = s.interior;
      if (!id || m.s.links[`${id}#1`] || (m.s.interiors[id]?.t ?? 0) < 12 || (m.s.interiors[id]?.variant ?? 9) >= 4) return null;
      m.s.links[`${id}#1`] = { to: `${id}#0`, left: 1, bumpVariant: id };
      return { source: id };
    },
  },
  {
    // The back door opens somewhere else that the player knows.
    type: 'relocation', level: 3, weight: 7,
    attempt(m, s, r) {
      const id = s.interior;
      if (!id || m.s.links[`${id}#1`]) return null;
      const own = id.slice(2);
      const doors = Object.entries(m.s.structures).filter(([sid, q]) => q.enterable && sid.split(':')[0] !== own && !(m.s.mods[q.cx + ',' + q.cz] ?? []).length);
      const q = familiar(doors, ([sid, k]) => k.seen + (m.s.passages[`b:${sid.split(':')[0]}:0`] ?? 0) * 2, r);
      if (!q) return null;
      m.s.links[`${id}#1`] = { to: `b:${q[0].split(':')[0]}:1`, left: 1 };
      return { source: q[0], cx: q[1].cx, cz: q[1].cz };
    },
  },
  {
    type: 'timeslip', level: 2, weight: 4,
    attempt(m, s, r, level) {
      if (!s.interior) return null; // only while the sky is out of sight
      s.shiftTime(level >= 4 ? r.float(-7, 7) : r.float(-1.6, 1.6));
      return { source: 'clock:' + s.interior, met: m.now };
    },
  },
];
