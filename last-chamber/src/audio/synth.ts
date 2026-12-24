import type { DistantSound } from '../../shared/timeline';
import { type Bus, audio } from './engine';

type Pos = readonly [number, number, number];

/** Every sound in the game is synthesised here. Nothing is sampled, so nothing needs a licence. */

interface Out {
  node: AudioNode;
  t: number;
}

/** Output chain for a one-shot: optional position, plus a send to the room. */
function out(at: number, gain: number, pos?: Pos, wet = 0.35, bus: Bus = 'effects'): Out | null {
  const ctx = audio.ctx;
  if (!ctx || ctx.state !== 'running') return null;
  const g = new GainNode(ctx, { gain });
  if (pos) g.connect(audio.panner(pos)).connect(audio.buses[bus]);
  else g.connect(audio.buses[bus]);
  if (wet > 0) {
    const w = new GainNode(ctx, { gain: wet });
    g.connect(w).connect(audio.room);
  }
  return { node: g, t: Math.max(at || ctx.currentTime, ctx.currentTime) };
}

function env(o: Out, points: [number, number][], curve: 'exp' | 'lin' = 'exp') {
  const g = new GainNode(audio.ctx!, { gain: 0 });
  const p = g.gain;
  p.setValueAtTime(0.0001, o.t);
  for (const [dt, v] of points) curve === 'exp' ? p.exponentialRampToValueAtTime(Math.max(v, 0.0001), o.t + dt) : p.linearRampToValueAtTime(v, o.t + dt);
  g.connect(o.node);
  return g;
}

function noise(o: Out, kind: 'white' | 'pink' | 'brown', len: number, dest: AudioNode, rate = 1) {
  const s = new AudioBufferSourceNode(audio.ctx!, { buffer: audio.noise[kind], loop: true, playbackRate: rate });
  s.connect(dest);
  s.start(o.t, Math.random() * 3);
  s.stop(o.t + len);
  return s;
}
function tone(o: Out, type: OscillatorType, f: number, len: number, dest: AudioNode, to?: number, glide = len) {
  const s = new OscillatorNode(audio.ctx!, { type, frequency: f });
  s.frequency.setValueAtTime(f, o.t);
  if (to) s.frequency.exponentialRampToValueAtTime(to, o.t + glide);
  s.connect(dest);
  s.start(o.t);
  s.stop(o.t + len);
  return s;
}
const filt = (type: BiquadFilterType, frequency: number, Q = 1) => new BiquadFilterNode(audio.ctx!, { type, frequency, Q });

export const synth = {
  tick(at: number, gain: number, pos: Pos, tock: boolean) {
    const o = out(at, 0.32 * gain, pos, 0.4);
    if (!o) return;
    const f = filt('bandpass', tock ? 1_900 : 2_500, 6);
    f.connect(env(o, [[0.001, 1], [0.035, 0.0001]]));
    noise(o, 'white', 0.05, f);
    tone(o, 'triangle', tock ? 620 : 780, 0.05, env(o, [[0.001, 0.25], [0.04, 0.0001]]));
  },

  distant(kind: DistantSound, at: number, gain: number, pos: Pos) {
    const wet = 1.1;
    switch (kind) {
      case 'drip': {
        const o = out(at, 0.22 * gain, pos, wet);
        if (o) tone(o, 'sine', 900, 0.14, env(o, [[0.002, 1], [0.12, 0.0001]]), 2_100, 0.05);
        break;
      }
      case 'thud': {
        const o = out(at, 0.9 * gain, pos, wet);
        if (!o) return;
        tone(o, 'sine', 74, 0.7, env(o, [[0.006, 1], [0.6, 0.0001]]), 32, 0.4);
        const f = filt('lowpass', 210);
        f.connect(env(o, [[0.004, 0.8], [0.3, 0.0001]]));
        noise(o, 'brown', 0.35, f);
        break;
      }
      case 'groan': {
        const o = out(at, 0.16 * gain, pos, wet);
        if (!o) return;
        const e = env(o, [[0.7, 1], [2.2, 0.6], [3.4, 0.0001]]);
        for (const [f, q] of [[190, 22], [312, 28], [505, 30], [887, 34]]) {
          const b = filt('bandpass', f, q);
          b.frequency.setValueAtTime(f, o.t);
          b.frequency.linearRampToValueAtTime(f * (0.86 + Math.random() * 0.22), o.t + 3.2);
          b.connect(e);
          tone(o, 'sawtooth', 47, 3.5, b, 39);
          noise(o, 'pink', 3.5, b);
        }
        break;
      }
      case 'footsteps':
        for (let i = 0; i < 4; i++) {
          const o = out((at || audio.ctx!.currentTime) + i * 0.72 + Math.random() * 0.06, 0.5 * gain * (1 - i * 0.12), pos, wet);
          if (!o) return;
          tone(o, 'sine', 92, 0.16, env(o, [[0.004, 0.8], [0.13, 0.0001]]), 50);
          const f = filt('lowpass', 480);
          f.connect(env({ ...o, t: o.t + 0.07 }, [[0.01, 0.35], [0.09, 0.0001]]));
          noise(o, 'brown', 0.25, f);
        }
        break;
      case 'scrape': {
        const o = out(at, 0.28 * gain, pos, wet);
        if (!o) return;
        const f = filt('bandpass', 640, 5);
        f.frequency.linearRampToValueAtTime(980, o.t + 1.4);
        const trem = new GainNode(audio.ctx!, { gain: 0.6 });
        tone(o, 'square', 23, 1.6, new GainNode(audio.ctx!, { gain: 0.4 })).connect(new GainNode(audio.ctx!, { gain: 0.4 })).connect(trem.gain);
        f.connect(trem).connect(env(o, [[0.25, 1], [1.1, 0.7], [1.5, 0.0001]]));
        noise(o, 'pink', 1.6, f);
        break;
      }
      case 'whisper': {
        const o = out(at, 0.16 * gain, pos, 0.8);
        if (!o) return;
        // Unvoiced syllables: noise through moving formants. No words, only their shape.
        let t = o.t;
        for (let i = 0; i < 9; i++) {
          const len = 0.09 + Math.random() * 0.17;
          const s = { ...o, t };
          const e = env(s, [[len * 0.3, 0.5 + Math.random() * 0.5], [len, 0.0001]]);
          const a = 500 + Math.random() * 900;
          for (const [f, q] of [[a, 7], [a * 2.3, 9], [4_300, 3]]) {
            const b = filt('bandpass', f, q);
            b.connect(e);
            noise(s, 'white', len + 0.02, b);
          }
          t += len + 0.02 + (Math.random() < 0.25 ? 0.22 : 0);
        }
        break;
      }
      case 'knock':
        for (let i = 0; i < 3; i++) {
          const o = out((at || audio.ctx!.currentTime) + i * 0.46, 0.55 * gain, pos, wet);
          if (!o) return;
          tone(o, 'triangle', 176, 0.13, env(o, [[0.002, 1], [0.11, 0.0001]]), 118);
          tone(o, 'sine', 431, 0.1, env(o, [[0.002, 0.3], [0.08, 0.0001]]));
        }
        break;
      case 'breath': {
        const o = out(at, 0.2 * gain, pos, 0.7);
        if (!o) return;
        const f = filt('bandpass', 700, 1.4);
        f.frequency.linearRampToValueAtTime(1_150, o.t + 1.1);
        f.frequency.linearRampToValueAtTime(520, o.t + 3);
        f.connect(env(o, [[1, 0.7], [1.35, 0.06], [1.9, 1], [3.1, 0.0001]], 'lin'));
        noise(o, 'pink', 3.2, f);
        break;
      }
    }
  },

  chair(pos: Pos) {
    const o = out(0, 0.2, pos, 0.4);
    if (!o) return;
    for (let i = 0; i < 3; i++) {
      const s = { ...o, t: o.t + i * 0.09 + Math.random() * 0.04 };
      const f = filt('bandpass', 380 + Math.random() * 420, 14);
      f.connect(env(s, [[0.02, 0.9], [0.13, 0.0001]]));
      tone(s, 'sawtooth', 62 + Math.random() * 25, 0.15, f, 88);
    }
  },

  ui(kind: 'click' | 'select' | 'back') {
    const o = out(0, 0.12, undefined, 0.15);
    if (!o) return;
    const f = filt('bandpass', kind === 'back' ? 700 : 1_300, 3);
    f.connect(env(o, [[0.002, 1], [0.05, 0.0001]]));
    noise(o, 'white', 0.06, f);
    if (kind === 'select') tone(o, 'sine', 196, 0.3, env(o, [[0.004, 0.5], [0.28, 0.0001]]), 147);
  },

  /** The choice locks in: an iron latch, then the mechanism taking up slack. */
  commit(pos: Pos) {
    const o = out(0, 0.6, pos, 0.5);
    if (!o) return;
    for (const [dt, f, g] of [[0, 1_450, 1], [0.055, 980, 0.8]]) {
      const s = { ...o, t: o.t + dt };
      const b = filt('bandpass', f, 9);
      b.connect(env(s, [[0.001, g], [0.09, 0.0001]]));
      noise(s, 'white', 0.1, b);
      tone(s, 'triangle', f / 7, 0.2, env(s, [[0.002, g * 0.5], [0.18, 0.0001]]));
    }
  },

  /** One tooth of the ratchet while the Vessel turns. */
  ratchet(pos: Pos, gain: number) {
    const o = out(0, 0.16 * gain, pos, 0.4);
    if (!o) return;
    const b = filt('bandpass', 1_150 + Math.random() * 260, 8);
    b.connect(env(o, [[0.001, 1], [0.045, 0.0001]]));
    noise(o, 'white', 0.05, b);
  },

  heartbeat(at: number, gain: number) {
    for (const [dt, g] of [[0, 1], [0.21, 0.68]]) {
      const o = out((at || audio.ctx?.currentTime || 0) + dt, 0.75 * gain * g, undefined, 0);
      if (!o) return;
      tone(o, 'sine', 64, 0.2, env(o, [[0.012, 1], [0.17, 0.0001]]), 38);
    }
  },

  hollow(pos: Pos) {
    const o = out(0, 0.42, pos, 0.9);
    if (!o) return;
    const f = filt('bandpass', 1_500, 0.9);
    f.frequency.exponentialRampToValueAtTime(380, o.t + 1.5);
    f.connect(env(o, [[0.03, 0.55], [1.5, 0.0001]]));
    noise(o, 'pink', 1.6, f);
    for (const [k, g] of [[1, 0.35], [2.76, 0.16], [5.4, 0.07]]) tone(o, 'sine', 392 * k, 2.6, env(o, [[0.006, g], [2.5 / Math.sqrt(k), 0.0001]]));
  },

  marked(pos: Pos) {
    const o = out(0, 1, pos, 0.9);
    if (!o) return;
    tone(o, 'sine', 118, 2.2, env(o, [[0.005, 1], [0.35, 0.55], [2.1, 0.0001]]), 27, 1.3);
    const f = filt('lowpass', 1_900);
    f.frequency.exponentialRampToValueAtTime(90, o.t + 0.9);
    f.connect(env(o, [[0.004, 0.9], [0.9, 0.0001]]));
    noise(o, 'brown', 1, f);
    for (const k of [1, 1.06, 1.498, 2.13]) tone(o, 'sawtooth', 82.4 * k, 2.8, lowInto(env(o, [[0.05, 0.11], [2.7, 0.0001]])));
  },

  /** A wick pinched out. */
  snuff(pos: Pos, delay = 0) {
    const o = out((audio.ctx?.currentTime ?? 0) + delay, 0.32, pos, 0.4);
    if (!o) return;
    const f = filt('highpass', 2_600);
    f.connect(env(o, [[0.008, 0.8], [0.06, 0.25], [0.5, 0.0001]]));
    noise(o, 'white', 0.55, f);
  },

  whisperTo() {
    const c = audio.ctx;
    if (!c) return;
    // Right at the ear: no room, close to one side.
    synth.distant('whisper', c.currentTime, 2.2, [0.5, 1.2, 0]);
  },

  /** Lamp dying or catching. */
  lamp(pos: Pos, on: boolean) {
    const o = out(0, on ? 0.2 : 0.34, pos, 0.6);
    if (!o) return;
    const b = filt('bandpass', on ? 3_200 : 900, 5);
    b.connect(env(o, [[0.001, 1], [on ? 0.03 : 0.12, 0.0001]]));
    noise(o, 'white', 0.15, b);
    if (on) tone(o, 'triangle', 1_870, 0.4, env(o, [[0.002, 0.16], [0.36, 0.0001]]));
    else tone(o, 'sine', 100, 0.5, env(o, [[0.004, 0.8], [0.45, 0.0001]]), 48);
  },

  /** Rising air before something is decided. */
  swell(seconds: number, level = 1) {
    const o = out(0, 0.16 * level, undefined, 0.6, 'music');
    if (!o) return;
    const f = filt('bandpass', 140, 2.2);
    f.frequency.exponentialRampToValueAtTime(900, o.t + seconds);
    f.connect(env(o, [[seconds * 0.96, 1], [seconds, 0.0001]]));
    noise(o, 'pink', seconds + 0.05, f);
    tone(o, 'sawtooth', 55, seconds, lowInto(env(o, [[seconds * 0.95, 0.4], [seconds, 0.0001]])), 73.4);
  },

  boom() {
    const o = out(0, 0.8, undefined, 1, 'music');
    if (!o) return;
    tone(o, 'sine', 68, 3.4, env(o, [[0.01, 1], [3.3, 0.0001]]), 26, 2);
    tone(o, 'triangle', 34.6, 4, env(o, [[0.05, 0.4], [3.9, 0.0001]]));
  },

  ending(won: boolean) {
    const o = out(0, 0.3, undefined, 1, 'music');
    if (!o) return;
    // Winning is only a colder kind of quiet.
    const notes = won ? [[0, 110], [0.9, 164.8], [2.1, 220], [3.6, 246.9]] : [[0, 110], [0.7, 103.8], [1.7, 77.8], [3, 51.9]];
    for (const [dt, f] of notes) {
      const s = { ...o, t: o.t + dt };
      tone(s, 'sine', f, 6, env(s, [[0.4, 0.6], [5.8, 0.0001]]));
      tone(s, 'triangle', f * 2.003, 5, env(s, [[0.6, 0.12], [4.6, 0.0001]]));
      tone(s, 'sawtooth', f * 0.5, 5, lowInto(env(s, [[0.8, won ? 0.12 : 0.3], [4.8, 0.0001]])));
    }
  },
};

function lowInto(dest: AudioNode) {
  const f = filt('lowpass', 420, 0.7);
  f.connect(dest);
  return f;
}
