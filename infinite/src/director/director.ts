import { clamp01, smoothstep } from '../core/math';
import { Rng } from '../core/rng';
import { CHUNK } from '../core/types';
import { ANOMALIES, Scene } from './anomalies';
import type { AnomalyRecord, AnomalyType, Memory } from './memory';

export type Temper = 'faint' | 'natural' | 'restless';
export const LEVEL_NAMES = ['dormant', 'trace', 'drift', 'dissonance', 'rupture'];

/** Seconds between attempts at each level, before randomisation. */
const PACE = [Infinity, 150, 112, 82, 60];
const TEMPER: Record<Temper, { gain: number; max: number }> = {
  faint: { gain: 0.55, max: 2 },
  natural: { gain: 1, max: 4 },
  restless: { gain: 1.7, max: 4 },
};

/**
 * Decides when the world changes, and how much. It reads only the player's own history: how much they
 * have seen, how often they return, how long they linger. Most of the time it does nothing.
 */
export class Director {
  level = 0;
  private wait = 90;
  private meetT = 0;
  private rng: Rng;
  /** Some sessions are simply quiet. */
  readonly session: 'quiet' | 'even' | 'uneasy';
  private recent: AnomalyType[] = [];
  onAnomaly: (a: AnomalyRecord) => void = () => {};

  constructor(private m: Memory, seed: number, private temper: Temper) {
    this.rng = new Rng(seed ^ Math.imul(m.s.stats.sessions + 1, 0x9e3779b1));
    const r = this.rng.next();
    this.session = r < 0.24 ? 'quiet' : r < 0.8 ? 'even' : 'uneasy';
  }

  /** 0..1: how well the player believes they know this world. */
  private familiarity(): number {
    const m = this.m, s = m.s;
    const seen = smoothstep(6, 90, m.uniqueChunks);
    const back = smoothstep(1, 40, m.revisits);
    const time = smoothstep(120, 2700, s.stats.play);
    const inside = smoothstep(0, 7, Object.values(s.interiors).reduce((n, i) => n + i.visits, 0));
    const care = smoothstep(0, 25, s.stats.interactions);
    return clamp01(seen * 0.26 + back * 0.24 + time * 0.28 + inside * 0.12 + care * 0.1);
  }

  private evaluate() {
    const s = this.m.s;
    const target = this.familiarity() * TEMPER[this.temper].gain * (this.session === 'quiet' ? 0.6 : this.session === 'uneasy' ? 1.25 : 1);
    // People who keep looking over their shoulder are already doing the work. Ease off for them.
    const nervous = clamp01((s.stats.lookBack / Math.max(3, s.stats.play / 60)) / 5);
    s.tension += (clamp01(target * (1 - 0.18 * nervous)) - s.tension) * 0.12;
    const t = s.tension;
    let l = t < 0.07 ? 0 : t < 0.2 ? 1 : t < 0.42 ? 2 : t < 0.72 ? 3 : 4;
    if (this.session === 'quiet') l = Math.min(l, 2);
    this.level = Math.min(l, TEMPER[this.temper].max);
  }

  tick(dt: number, scene: Scene) {
    this.meetT -= dt;
    if (this.meetT <= 0) { this.meetT = 1; this.meet(scene); this.evaluate(); }
    this.wait -= dt;
    if (this.wait > 0 || this.level === 0) return;
    // Changes that have not been found yet keep. Do not pile more on top.
    const pending = this.m.s.anomalies.filter((a) => a.met === undefined && a.cx !== undefined && this.m.now - a.at < 900).length;
    if (pending >= 2 + this.level) { this.wait = 30; return; }
    const done = this.attempt(scene);
    this.wait = done ? PACE[this.level] * this.rng.float(0.65, 1.7) : 14;
  }

  attempt(scene: Scene, only?: AnomalyType): AnomalyRecord | null {
    const lv = only ? 4 : this.level;
    const pool = ANOMALIES.filter((a) => (only ? a.type === only : a.level <= lv)).map((a) => ({ a, w: a.weight * this.rng.float(0.4, 1) * (this.recent.includes(a.type) ? 0.25 : 1) * (a.level === lv ? 1.3 : 1) }));
    pool.sort((p, q) => q.w - p.w);
    for (const { a } of pool.slice(0, only ? 1 : 5)) {
      const r = a.attempt(this.m, scene, this.rng, lv);
      if (!r) continue;
      const rec: AnomalyRecord = { type: a.type, at: this.m.now, level: lv, ...r };
      this.m.s.anomalies.push(rec);
      this.recent = [a.type, ...this.recent].slice(0, 2);
      this.onAnomaly(rec);
      return rec;
    }
    return null;
  }

  /** Mark anomalies the player has come across. After an encounter the world holds still for a while. */
  private meet(s: Scene) {
    if (s.interior) {
      for (const a of this.m.s.anomalies) if (a.met === undefined && a.source === s.interior) this.met(a);
      return;
    }
    for (const a of this.m.s.anomalies) {
      if (a.met !== undefined || a.cx === undefined || a.cz === undefined) continue;
      if (Math.hypot((a.cx + 0.5) * CHUNK - s.x, (a.cz + 0.5) * CHUNK - s.z) < 42) this.met(a);
    }
  }
  private met(a: AnomalyRecord) {
    a.met = this.m.now;
    this.wait = Math.max(this.wait, 45 + this.rng.float(0, 40));
  }

  /** 0..1, for tiny pressures on light and sound. */
  get strain() { return this.level < 2 ? 0 : smoothstep(0.3, 1, this.m.s.tension); }
}
