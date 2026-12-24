/**
 * The chamber's shared clock. Given the seed and stage history the server hands out, every
 * function here is deterministic in server time, so both players see the same flicker and hear
 * the same distant sound at the same instant, including after a refresh.
 */
import type { Stage } from './rules';
import { STAGES } from './rules';

export type AnomalyId = 'tally' | 'clockReverse' | 'photo' | 'chair' | 'door' | 'footprints' | 'crate' | 'stains';

export interface EnvState {
  seed: number;
  startedAt: number;
  /** Stage changes in order. */
  stages: { stage: Stage; at: number }[];
  /** Lasting changes to the room. Each one happens in the dark, during a blackout at `at`. */
  anomalies: { id: AnomalyId; at: number }[];
}

export type DistantSound = 'thud' | 'groan' | 'drip' | 'footsteps' | 'scrape' | 'whisper' | 'knock' | 'breath';

export interface SoundEvent {
  key: string;
  kind: DistantSound;
  at: number;
  /** Position in the room, metres. */
  pos: [number, number, number];
  gain: number;
}

export const SLOT = 4_000;
export const BLACKOUT_MS = 900;

/** Small, fast, well-mixed hash to [0,1). Not for secrets: game outcomes never use this. */
export function rnd(seed: number, a: number, b = 0): number {
  let h = (seed ^ Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function stageAt(env: EnvState, t: number): Stage {
  let s: Stage = 'early';
  for (const e of env.stages) if (t >= e.at) s = e.stage;
  return s;
}

const FLICKER_CHANCE: Record<Stage, number> = { early: 0.04, middle: 0.26, late: 0.5, final: 0.3 };
const BASE_LEVEL: Record<Stage, number> = { early: 1, middle: 0.94, late: 0.8, final: 0.42 };

/** Lamp brightness, 0..~1. Never drops below a readable floor except in the brief blackouts. */
export function lampLevel(env: EnvState, t: number): number {
  const stage = stageAt(env, t);
  const since = t - (env.stages.at(-1)?.at ?? env.startedAt);
  let level = BASE_LEVEL[stage];
  // ease into a new stage instead of jumping
  const prev = env.stages.at(-2)?.stage;
  if (prev && since >= 0 && since < 3_000) level += (BASE_LEVEL[prev] - level) * (1 - since / 3_000);
  // mains ripple
  level *= 1 - 0.015 * Math.sin(t / 37) - (stage === 'late' || stage === 'final' ? 0.05 * Math.sin(t / 913) : 0);

  const slot = Math.floor(t / SLOT);
  if (rnd(env.seed, slot, 1) < FLICKER_CHANCE[stage]) {
    const start = slot * SLOT + rnd(env.seed, slot, 2) * (SLOT - 1_700);
    const len = 220 + rnd(env.seed, slot, 3) * (stage === 'late' ? 1_300 : 650);
    const dt = t - start;
    if (dt >= 0 && dt < len) {
      const cell = Math.floor(dt / 45);
      const r = rnd(env.seed, slot * 97 + cell, 4);
      level *= r < 0.45 ? 0.3 + r * 0.5 : 0.75 + r * 0.35;
    }
  }
  for (const a of env.anomalies) level *= blackout(t - a.at, rnd(env.seed, a.at % 100_003, 9));
  return Math.max(level, 0);
}

/** One failing-tube blackout: dies, stays dark, catches, holds. */
export function blackout(dt: number, r: number): number {
  const d = dt + BLACKOUT_MS / 2;
  if (d < 0 || d > BLACKOUT_MS + 500) return 1;
  if (d < 90) return 0.35;
  if (d < BLACKOUT_MS) return 0.015;
  const cell = Math.floor((d - BLACKOUT_MS) / 60);
  return cell % 2 === 0 ? 0.25 + 0.2 * r : 0.9;
}

/** True once an anomaly has taken hold (it switches at the darkest moment). */
export const anomalyActive = (env: EnvState | null, id: AnomalyId, t: number) =>
  !!env?.anomalies.some((a) => a.id === id && t >= a.at);

const SOUNDS: Record<Stage, { chance: number; kinds: DistantSound[] }> = {
  early: { chance: 0.12, kinds: ['drip', 'drip', 'thud'] },
  middle: { chance: 0.24, kinds: ['drip', 'thud', 'groan', 'footsteps', 'scrape'] },
  late: { chance: 0.42, kinds: ['groan', 'footsteps', 'scrape', 'whisper', 'knock', 'breath'] },
  final: { chance: 0.12, kinds: ['breath', 'whisper', 'knock'] },
};

const PLACE: Record<DistantSound, [number, number, number][]> = {
  drip: [[-1.9, 0.1, 2.4], [1.9, 0.1, -2.6]],
  thud: [[0, 4.5, 2], [2, 4.5, -3], [-3, 2, -5]],
  groan: [[-2, 2.4, 1], [3.5, 1, 0]],
  footsteps: [[0, 4.2, 0], [-0.7, 1, -5]],
  scrape: [[-0.75, 0.5, -3.6], [1.5, 0.2, -2.2]],
  whisper: [[-2, 2.36, 2.7], [0.35, 1.55, -2.9]],
  knock: [[-0.75, 1.2, -3.1]],
  breath: [[-2, 2.36, -0.9], [1.2, 1.1, 2.4]],
};

/** Distant sounds that begin inside a slot. */
export function soundsInSlot(env: EnvState, slot: number): SoundEvent[] {
  const at = slot * SLOT + rnd(env.seed, slot, 11) * SLOT;
  const { chance, kinds } = SOUNDS[stageAt(env, at)];
  if (at < env.startedAt || rnd(env.seed, slot, 12) >= chance) return [];
  const kind = kinds[Math.floor(rnd(env.seed, slot, 13) * kinds.length)];
  const places = PLACE[kind];
  return [{ key: `s${slot}`, kind, at, pos: places[Math.floor(rnd(env.seed, slot, 14) * places.length)], gain: 0.55 + 0.45 * rnd(env.seed, slot, 15) }];
}

/**
 * The clock ticks on whole seconds of server time. As the stages pass, ticks drift, double and
 * drop out. Returns null for a tick that does not happen.
 */
export function clockTick(env: EnvState | null, n: number): { at: number; gain: number } | null {
  const at = n * 1_000;
  if (!env) return { at, gain: 1 };
  const i = STAGES.indexOf(stageAt(env, at));
  const r = rnd(env.seed, n, 21);
  if (i === 3) return n % 2 ? null : { at, gain: 0.55 };
  if (r < [0, 0.05, 0.16][i]) return null;
  return { at: at + (rnd(env.seed, n, 22) - 0.5) * [0, 180, 460][i], gain: 1 - rnd(env.seed, n, 23) * 0.3 };
}

/** Seconds shown by the clock's hands. It runs backwards once that anomaly has happened. */
export function clockSeconds(env: EnvState | null, t: number): number {
  const base = Math.floor(t / 1_000);
  const rev = env?.anomalies.find((a) => a.id === 'clockReverse');
  if (!rev || t < rev.at) return base;
  const turn = Math.floor(rev.at / 1_000);
  return turn - (base - turn);
}

/** 0..1 amount of optical unease. Zero until late. */
export function distortion(env: EnvState, t: number): number {
  const s = stageAt(env, t);
  if (s !== 'late' && s !== 'final') return 0;
  const slow = 0.5 + 0.5 * Math.sin(t / 7_300 + env.seed);
  return (s === 'late' ? 0.35 : 0.5) * slow * slow;
}
