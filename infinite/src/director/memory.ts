import type { ChunkMod, InteriorMods, ObjectKind, Theme } from '../core/types';

export interface ChunkMemory { n: number; t: number; first: number; last: number }
export interface ObjectMemory { kind: ObjectKind; seed: number; cx: number; cz: number; interior?: string; seen: number; touched: number; at: number }
export interface StructureMemory { kind: string; name: string; cx: number; cz: number; biome: number; seen: number; at: number; enterable: boolean; mutable: boolean }
export interface TreeMemory { cx: number; cz: number; i: number; species: number; t: number; at: number }
export interface InteriorMemory { theme: Theme; name: string; visits: number; t: number; last: number; variant: number; extraRooms: number }
export interface PlaceMemory { id: string; name: string; kind: string; biome: number; at: number; x: number; z: number; interior?: boolean; thumb?: string; visits: number }
export interface FoundMemory { id: string; kind: ObjectKind; title: string; text: string; at: number; place: string }
export interface LinkOverride { to: string; left: number; bumpVariant?: string }

export type AnomalyType =
  | 'displacement' | 'tree' | 'feature' | 'reconstruction' | 'expansion' | 'echo' | 'approach'
  | 'duplication' | 'absence' | 'return' | 'contradiction' | 'loop' | 'relocation' | 'timeslip';

export interface AnomalyRecord {
  type: AnomalyType;
  at: number;
  level: number;
  /** What it was built from: the id of something the player has actually seen. */
  source: string;
  cx?: number;
  cz?: number;
  /** Play time at which the player came close enough to notice. */
  met?: number;
}

/** Everything a save contains besides seed and position. Plain data. */
export interface WorldState {
  chunks: Record<string, ChunkMemory>;
  objects: Record<string, ObjectMemory>;
  structures: Record<string, StructureMemory>;
  trees: Record<string, TreeMemory>;
  interiors: Record<string, InteriorMemory>;
  places: PlaceMemory[];
  found: FoundMemory[];
  routes: Record<string, number>;
  passages: Record<string, number>;
  regions: string[];
  biomeTime: number[];
  mods: Record<string, ChunkMod[]>;
  links: Record<string, LinkOverride>;
  megaShift: Record<string, { x: number; z: number }>;
  megas: Record<string, { name: string; t: number }>;
  anomalies: AnomalyRecord[];
  stats: { play: number; distance: number; sprint: number; still: number; lookBack: number; interactions: number; sessions: number };
  tension: number;
}

export const emptyState = (): WorldState => ({
  chunks: {}, objects: {}, structures: {}, trees: {}, interiors: {}, places: [], found: [], routes: {}, passages: {}, regions: [], biomeTime: [0, 0, 0, 0, 0],
  mods: {}, links: {}, megaShift: {}, megas: {}, anomalies: [],
  stats: { play: 0, distance: 0, sprint: 0, still: 0, lookBack: 0, interactions: 0, sessions: 0 }, tension: 0,
});

const cap = <T extends { at?: number; last?: number }>(r: Record<string, T>, max: number) => {
  const k = Object.keys(r);
  if (k.length <= max) return;
  k.sort((a, b) => (r[a].at ?? r[a].last ?? 0) - (r[b].at ?? r[b].last ?? 0));
  for (const q of k.slice(0, k.length - max)) delete r[q];
};

/** Records what the player has actually experienced. The director works from nothing else. */
export class Memory {
  private chunk = '';
  private lookYaw = 0;
  private lookT = 0;

  constructor(public s: WorldState) {}

  get now() { return this.s.stats.play; }
  get uniqueChunks() { return Object.keys(this.s.chunks).length; }
  get revisits() { let n = 0; for (const c of Object.values(this.s.chunks)) n += c.n - 1; return n; }

  visits(cx: number, cz: number) { return this.s.chunks[cx + ',' + cz]?.n ?? 0; }

  tick(dt: number, cx: number, cz: number, weights: Float32Array | null, yaw: number, speed: number, sprint: boolean) {
    const s = this.s;
    s.stats.play += dt;
    s.stats.distance += speed * dt;
    if (sprint) s.stats.sprint += dt;
    if (speed < 0.2) s.stats.still += dt;
    if (weights) {
      const k = cx + ',' + cz;
      const c = (s.chunks[k] ??= { n: 0, t: 0, first: s.stats.play, last: s.stats.play });
      if (k !== this.chunk) {
        if (this.chunk) { const r = this.chunk + '>' + k; s.routes[r] = (s.routes[r] ?? 0) + 1; }
        // Stepping back and forth over a border is not a second visit.
        if (c.n === 0 || s.stats.play - c.last > 25) c.n++;
        this.chunk = k;
      }
      c.t += dt;
      c.last = s.stats.play;
      for (let i = 0; i < 5; i++) s.biomeTime[i] += weights[i] * dt;
    }
    // Turning round quickly to check what is behind.
    this.lookT += dt;
    if (this.lookT > 1.4) {
      const d = Math.abs(Math.atan2(Math.sin(yaw - this.lookYaw), Math.cos(yaw - this.lookYaw)));
      if (d > 2.3) s.stats.lookBack++;
      this.lookYaw = yaw;
      this.lookT = 0;
    }
  }

  sawObject(id: string, o: Omit<ObjectMemory, 'seen' | 'touched' | 'at'>) {
    const m = (this.s.objects[id] ??= { ...o, seen: 0, touched: 0, at: 0 });
    m.seen++;
    m.at = this.now;
  }
  sawStructure(id: string, o: Omit<StructureMemory, 'seen' | 'at'>) {
    const m = (this.s.structures[id] ??= { ...o, seen: 0, at: this.now });
    if (m.seen === 0 || this.now - m.at > 20) m.seen++;
    m.at = this.now;
  }
  sawTree(cx: number, cz: number, i: number, species: number, dt: number) {
    const k = `${cx},${cz}#${i}`;
    const m = (this.s.trees[k] ??= { cx, cz, i, species, t: 0, at: 0 });
    m.t += dt;
    m.at = this.now;
  }
  enter(id: string, theme: Theme, name: string) {
    const m = (this.s.interiors[id] ??= { theme, name, visits: 0, t: 0, last: 0, variant: 0, extraRooms: 0 });
    m.visits++;
    m.last = this.now;
    return m;
  }
  interiorMods(id: string): InteriorMods {
    const m = this.s.interiors[id];
    return { variant: m?.variant ?? 0, extraRooms: m?.extraRooms ?? 0 };
  }
  usedPassage(id: string) { this.s.passages[id] = (this.s.passages[id] ?? 0) + 1; }

  addMod(cx: number, cz: number, m: ChunkMod) { (this.s.mods[cx + ',' + cz] ??= []).push(m); }

  /** Keep the save from growing without bound. Oldest impressions fade first. */
  prune() {
    cap(this.s.objects, 500);
    cap(this.s.structures, 500);
    cap(this.s.trees, 300);
    cap(this.s.chunks, 6000);
    const r = Object.entries(this.s.routes);
    if (r.length > 4000) this.s.routes = Object.fromEntries(r.sort((a, b) => b[1] - a[1]).slice(0, 3000));
    if (this.s.anomalies.length > 400) this.s.anomalies = this.s.anomalies.slice(-300);
  }
}
