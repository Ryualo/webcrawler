import * as THREE from 'three';
import type { Reaction } from '../../shared/protocol';
import { rnd } from '../../shared/timeline';
import { MORPH, type Rig } from './rig';

export interface Mood {
  /** Seconds, on the shared server clock. */
  t: number;
  seed: number;
  yaw: number;
  pitch: number;
  /** 0..1 */
  voice: number;
  /** 0..1 how badly this person wants to be elsewhere. */
  tension: number;
  /** ms since they lost a candle, or -1. */
  hitAt: number;
  /** ms since they survived something, or -1. */
  spareAt: number;
  gesture: { kind: Reaction; ms: number } | null;
  /** 0..1 slack, for someone whose connection dropped. */
  absent: number;
  calm: boolean;
}

const wave = (t: number, f: number, s: number) => Math.sin(t * f + s * 6.283);
/** Slow wandering value in -1..1. */
const drift = (t: number, seed: number, k: number, period: number) => {
  const x = t / period + seed * 13.7;
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const at = (n: number) => rnd(Math.floor(seed * 1e6), n, k) * 2 - 1;
  return at(i) * (1 - u) + at(i + 1) * u;
};
const pulse = (ms: number, attack: number, decay: number) => (ms < 0 ? 0 : ms < attack ? ms / attack : Math.exp(-(ms - attack) / decay));
const bell = (ms: number, a: number, b: number) => (ms < a || ms > b ? 0 : Math.sin(((ms - a) / (b - a)) * Math.PI) ** 2);
const L = new THREE.Vector3(), R = new THREE.Vector3();

/**
 * Idle life, attention and reactions. Deterministic in server time apart from gaze and voice,
 * which come from the player. It dresses the scene; it is not a readout of what anyone feels.
 */
export function animate(rig: Rig, m: Mood, self: boolean) {
  const { t, seed } = m;
  const live = (1 - m.absent) * (m.calm ? 0.45 : 1);
  const tense = m.tension * live;
  const hit = pulse(m.hitAt - 130, 70, 620);
  const spared = bell(m.spareAt, 500, 2_600);
  const g = (k: Reaction) => (m.gesture?.kind === k ? m.gesture.ms : -1);
  const lean = bell(g('lean'), 0, 3_600);
  const sigh = bell(g('sigh'), 0, 2_400) + spared * 0.8;
  const stare = g('stare') >= 0 && g('stare') < 4_500 ? 1 : 0;

  const rate = 1.35 + tense * 1.5;
  const breath = Math.sin(t * rate + seed * 9) * (0.7 + tense * 0.5) + sigh * 1.6;
  const shiver = tense * 0.0035 * Math.sin(t * 47 + seed);
  const slump = m.absent;

  rig.shift('hips', drift(t, seed, 1, 9) * 0.006 * live, 0, 0);
  rig.rot('spine', 0.02 * lean * 8 - 0.05 * tense - hit * 0.12 + slump * 0.16 + drift(t, seed, 2, 7) * 0.014 * live + shiver, m.yaw * 0.07, drift(t, seed, 3, 8) * 0.012 * live);
  rig.rot('chest', breath * 0.0085 + lean * 0.12 + slump * 0.12 - hit * 0.05, m.yaw * 0.07, shiver);
  const lift = breath * 0.008 + tense * 0.075 + hit * 0.16 - sigh * 0.05;
  rig.rot('shoulderL', 0, 0, lift);
  rig.rot('shoulderR', 0, 0, -lift);

  // Hands stay where they are, and give people away.
  const grip = tense * 0.5 + hit * 0.7;
  L.set(-0.012 * tense, 0.004 * tense + hit * 0.03, -0.02 * lean * -1 - hit * 0.05 - slump * 0.02);
  R.set(0.012 * tense, 0.004 * tense + hit * 0.02, 0.02 * lean - hit * 0.045 - slump * 0.02);
  const tap = g('tap');
  const tapping = tap >= 0 && tap < 1_300 ? Math.max(0, Math.sin(tap / 66)) : 0;
  rig.reach('L', L, -grip * 0.12 + shiver * 2);
  rig.reach('R', R, -grip * 0.14 - shiver * 2 - tapping * 0.1);
  for (let f = 1; f <= 5; f++) {
    const fidget = Math.max(0, drift(t * 1.5, seed + f * 0.11, 20 + f, 2.2) - 0.55) * live;
    // Restless drumming, now and then, when nothing else is happening.
    const drum = drift(t, seed, 40, 11) > 0.45 - tense * 0.3 ? Math.max(0, Math.sin(t * 9 - f * 0.9)) * 0.09 * live : 0;
    rig.curl('L', f, grip * 0.16 - fidget * 0.12, grip * 0.5);
    rig.curl('R', f, grip * 0.14 - drum - (f === 2 ? tapping * 0.42 : tapping * 0.05), grip * 0.42);
  }

  if (self) return;

  // Attention: eyes lead, head follows, body last.
  const nod = g('nod') >= 0 && g('nod') < 1_300 ? Math.sin(g('nod') / 118) * (1 - g('nod') / 1_300) : 0;
  const shake = g('shake') >= 0 && g('shake') < 1_500 ? Math.sin(g('shake') / 105) * (1 - g('shake') / 1_500) : 0;
  const wander = stare ? 0 : live * (1 - tense * 0.6);
  const glance = drift(t, seed, 5, 3.1);
  const away = Math.abs(glance) > 0.72 ? Math.sign(glance) * (Math.abs(glance) - 0.72) * 1.1 * wander : 0;
  const yaw = m.yaw + drift(t, seed, 6, 6) * 0.035 * wander;
  const pitch = m.pitch - slump * 0.55 - lean * -0.1 - sigh * 0.1 + hit * 0.22 + drift(t, seed, 7, 5) * 0.03 * wander;
  rig.rot('neck', -pitch * 0.35 + nod * 0.09 - lean * 0.1, yaw * 0.3 + shake * 0.14, drift(t, seed, 8, 7) * 0.02 * live);
  rig.rot('head', -pitch * 0.42 + nod * 0.13 - lean * 0.12 + breath * 0.004, yaw * 0.42 + shake * 0.2, drift(t, seed, 9, 8) * 0.035 * live + hit * 0.06);
  const sac = Math.floor(t * 1.7 + seed * 5);
  const jit = (k: number) => (rnd(sac, 3, k) - 0.5) * 0.05 * (stare ? 0.2 : 1) * live;
  const ex = THREE.MathUtils.clamp(yaw * 0.18 + away + jit(1), -0.5, 0.5);
  const ey = THREE.MathUtils.clamp(-pitch * 0.2 + jit(2), -0.3, 0.3);
  rig.rot('eyeL', ey, ex);
  rig.rot('eyeR', ey, ex);

  const every = 3.6 + tense * 2.2 + (stare ? 40 : 0);
  const cell = Math.floor(t / every);
  const bt = (t - (cell + 0.15 + rnd(cell, 1, Math.floor(seed * 99)) * 0.7) * every) * 1_000;
  const blink = Math.max(bell(bt, 0, 190), slump, sigh * 0.55, bell(m.hitAt, 60, 520));
  rig.morph(MORPH.blink, blink * 0.98);
  rig.morph(MORPH.wide, Math.max(0, 0.16 + tense * 0.5 + stare * 0.35 + bell(m.hitAt, 500, 2_400) * 0.6 - blink));
  const speech = Math.min(1, m.voice * 7);
  rig.morph(MORPH.jaw, Math.min(0.62, speech * (0.45 + 0.25 * wave(t, 21, seed) + 0.15 * wave(t, 33, 0)) + sigh * 0.12 + hit * 0.25));
  rig.morph(MORPH.browUp, 0.12 + tense * 0.55 + bell(m.hitAt, 200, 2_600) * 0.5 + speech * 0.15);
  rig.morph(MORPH.browDown, Math.max(0, stare * 0.7 + drift(t, seed, 10, 9) * 0.25 - tense * 0.2));
  rig.morph(MORPH.press, Math.max(0, (tense * 0.7 + drift(t, seed, 11, 6) * 0.25) * (1 - speech)));
  rig.morph(MORPH.grimace, hit * 0.6 + bell(m.hitAt, 0, 900) * 0.3);
}
