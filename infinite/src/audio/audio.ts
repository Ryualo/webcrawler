import { clamp01 } from '../core/math';
import { Rng } from '../core/rng';
import { Biome, EmitterInfo, EmitterKind, ObjectKind, Theme } from '../core/types';
import { impulse, noiseBuffer } from './buffers';

type Noise = 'white' | 'pink' | 'brown';
interface Layer { noise: Noise; type: BiquadFilterType; freq: number; q: number; biome: [number, number, number, number, number]; indoor: number; gust: number; pan?: number }

/** Beds of air. Columns: gardens, architecture, flooded, fields, city. */
const LAYERS: Record<string, Layer> = {
  windLow: { noise: 'brown', type: 'lowpass', freq: 260, q: 0.3, biome: [0.16, 0.34, 0.14, 0.42, 0.22], indoor: 0.05, gust: 0.5, pan: -0.3 },
  windMid: { noise: 'pink', type: 'bandpass', freq: 520, q: 0.8, biome: [0.05, 0.13, 0.03, 0.2, 0.09], indoor: 0.006, gust: 0.9, pan: 0.35 },
  whistle: { noise: 'pink', type: 'bandpass', freq: 1150, q: 9, biome: [0, 0.06, 0.01, 0.05, 0.05], indoor: 0.0, gust: 1.6, pan: -0.5 },
  leaves: { noise: 'white', type: 'highpass', freq: 3600, q: 0.3, biome: [0.05, 0.006, 0.002, 0.002, 0.004], indoor: 0, gust: 1.2, pan: 0.2 },
  grass: { noise: 'white', type: 'bandpass', freq: 5200, q: 0.5, biome: [0.006, 0.003, 0, 0.055, 0], indoor: 0, gust: 1.1, pan: -0.15 },
  lap: { noise: 'brown', type: 'bandpass', freq: 430, q: 1.1, biome: [0.05, 0.03, 0.34, 0, 0], indoor: 0, gust: 0.4 },
  city: { noise: 'brown', type: 'lowpass', freq: 95, q: 0.8, biome: [0, 0.07, 0.1, 0, 0.42], indoor: 0.1, gust: 0.1 },
};

const ROOM: Record<Theme, { freq: number; gain: number; wet: number; long: boolean }> = {
  library: { freq: 170, gain: 0.1, wet: 0.35, long: false },
  museum: { freq: 260, gain: 0.09, wet: 0.7, long: true },
  hotel: { freq: 150, gain: 0.12, wet: 0.3, long: false },
  hall: { freq: 120, gain: 0.17, wet: 0.95, long: true },
  cistern: { freq: 90, gain: 0.2, wet: 1.1, long: true },
  conservatory: { freq: 420, gain: 0.08, wet: 0.45, long: false },
  stairwell: { freq: 110, gain: 0.16, wet: 1, long: true },
};

const EMIT: Record<EmitterKind, { gain: number; ref: number; max: number }> = {
  lamp: { gain: 0.035, ref: 1.6, max: 18 }, water: { gain: 0.14, ref: 3, max: 45 }, clock: { gain: 0.16, ref: 1.6, max: 22 }, leaves: { gain: 0.1, ref: 4, max: 40 },
  mast: { gain: 0.12, ref: 7, max: 90 }, drip: { gain: 0.3, ref: 3, max: 45 }, vent: { gain: 0.12, ref: 2.5, max: 34 }, radio: { gain: 0.1, ref: 1.6, max: 26 }, bridge: { gain: 0.22, ref: 12, max: 120 },
};

interface Voice { e: EmitterInfo; pan: PannerNode; gain: GainNode; stop: () => void; tick?: () => void; next: number }

/** Where the ears are, and what surrounds them. */
export interface Ears {
  x: number; y: number; z: number;
  fx: number; fz: number;
  weights: Float32Array;
  theme: Theme | null;
  night: number;
  /** 0..1, how uneasy the world is. */
  strain: number;
  emitters: Iterable<EmitterInfo>;
  inPassage: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private ambient!: GainNode;
  private world!: GainNode;
  private wetShort!: GainNode;
  private wetLong!: GainNode;
  private wetOut!: GainNode;
  private noise!: Record<Noise, AudioBuffer>;
  private layers: Record<string, { g: GainNode; f: BiquadFilterNode; l: Layer }> = {};
  private room!: { g: GainNode; f: BiquadFilterNode };
  private voices: Voice[] = [];
  private rng = new Rng(Date.now() | 0);
  private volMaster = 0.8;
  private volAmbient = 0.8;
  private paused = false;
  private slow = 0;
  private eventIn = 14;
  private padAt = -1e9;
  private gustT = 0;
  private echoB = -1;
  private echoLeft = 0;
  private ears: Ears | null = null;
  hrtf = true;

  get running() { return this.ctx?.state === 'running'; }
  get voiceCount() { return this.voices.length; }

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext;
    try { ctx = new AC({ latencyHint: 'balanced' }); } catch { return; }
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.35;
    this.master.connect(comp).connect(ctx.destination);
    this.ambient = this.gain(this.volAmbient, this.master);
    this.world = this.gain(1, this.master);
    this.noise = { white: noiseBuffer(ctx, 'white', 5, 1), pink: noiseBuffer(ctx, 'pink', 9, 2), brown: noiseBuffer(ctx, 'brown', 11, 3) };

    this.wetOut = this.gain(1, this.master);
    const conv = (b: AudioBuffer) => { const c = ctx.createConvolver(); c.buffer = b; const g = this.gain(0, c); c.connect(this.wetOut); return g; };
    this.wetShort = conv(impulse(ctx, 0.9, 0.7, [[0.011, 0.3], [0.023, 0.2]], 5));
    this.wetLong = conv(impulse(ctx, 3.6, 0.9, [[0.045, 0.35], [0.093, 0.25], [0.171, 0.16]], 6));

    for (const [k, l] of Object.entries(LAYERS)) {
      const f = ctx.createBiquadFilter();
      f.type = l.type; f.frequency.value = l.freq; f.Q.value = l.q;
      const g = this.gain(0);
      const p = ctx.createStereoPanner();
      p.pan.value = l.pan ?? 0;
      this.loop(l.noise, 0.9 + this.rng.next() * 0.2).connect(f).connect(g).connect(p).connect(this.ambient);
      this.layers[k] = { g, f, l };
    }
    const rf = ctx.createBiquadFilter();
    rf.type = 'lowpass'; rf.frequency.value = 160; rf.Q.value = 1.4;
    const rg = this.gain(0, this.ambient);
    this.loop('brown', 0.8).connect(rf).connect(rg);
    this.room = { g: rg, f: rf };
    this.fade();
    void ctx.resume();
  }

  // --- building blocks ----------------------------------------------------------------------------

  private gain(v: number, to?: AudioNode) { const g = this.ctx!.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
  private loop(n: Noise, rate = 1) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise[n]; s.loop = true; s.playbackRate.value = rate;
    s.start(0, this.rng.next() * 3);
    return s;
  }
  private filter(type: BiquadFilterType, freq: number, q = 0.7) { const f = this.ctx!.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  private env(g: GainNode, t: number, attack: number, peak: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  /** Shaped burst of noise. */
  private burst(out: AudioNode, t: number, o: { noise?: Noise; type?: BiquadFilterType; freq: number; to?: number; q?: number; attack?: number; decay: number; gain: number }) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise[o.noise ?? 'white'];
    s.loop = true;
    const f = this.filter(o.type ?? 'bandpass', o.freq, o.q ?? 1), g = this.gain(0, out);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + (o.attack ?? 0.004) + o.decay);
    this.env(g, t, o.attack ?? 0.004, o.gain, o.decay);
    s.connect(f).connect(g);
    s.start(t, this.rng.next() * 3);
    s.stop(t + (o.attack ?? 0.004) + o.decay + 0.05);
    s.onended = () => g.disconnect();
  }
  private tone(out: AudioNode, t: number, o: { freq: number; to?: number; type?: OscillatorType; attack?: number; decay: number; gain: number }) {
    const s = this.ctx!.createOscillator();
    s.type = o.type ?? 'sine';
    s.frequency.setValueAtTime(o.freq, t);
    if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + (o.attack ?? 0.004) + o.decay);
    const g = this.gain(0, out);
    this.env(g, t, o.attack ?? 0.004, o.gain, o.decay);
    s.connect(g);
    s.start(t);
    s.stop(t + (o.attack ?? 0.004) + o.decay + 0.05);
    s.onended = () => g.disconnect();
  }
  /** A place for a one-shot, positioned in the world with a share going to the reverb. */
  private spot(x: number, y: number, z: number, ref: number, wet: number, muffle = 20000, life = 8): AudioNode {
    const c = this.ctx!;
    const input = this.filter('lowpass', Math.min(muffle, c.sampleRate / 2 - 100), 0.4);
    const p = this.panner(x, y, z, ref);
    input.connect(p).connect(this.world);
    const s1 = this.gain(wet, this.wetShort), s2 = this.gain(wet, this.wetLong);
    p.connect(s1); p.connect(s2);
    setTimeout(() => { for (const n of [input, p, s1, s2]) n.disconnect(); }, life * 1000);
    return input;
  }
  private panner(x: number, y: number, z: number, ref: number, max = 300) {
    const p = this.ctx!.createPanner();
    p.panningModel = this.hrtf ? 'HRTF' : 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = 1.1;
    p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
    return p;
  }

  // --- volume ---------------------------------------------------------------------------------------

  setVolumes(master: number, ambient: number) { this.volMaster = master; this.volAmbient = ambient; this.fade(); }
  setPaused(p: boolean) { this.paused = p; this.fade(); }
  private fade() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volMaster * this.volMaster * (this.paused ? 0.25 : 1) * 1.5, t, 0.4);
    this.ambient.gain.setTargetAtTime(this.volAmbient * this.volAmbient * 1.5, t, 0.3);
  }

  // --- continuous -------------------------------------------------------------------------------------

  update(dt: number, e: Ears) {
    this.ears = e;
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime, L = c.listener;
    if (L.positionX) {
      L.positionX.value = e.x; L.positionY.value = e.y; L.positionZ.value = e.z;
      L.forwardX.value = e.fx; L.forwardY.value = 0; L.forwardZ.value = e.fz;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else {
      L.setPosition(e.x, e.y, e.z);
      L.setOrientation(e.fx, 0, e.fz, 0, 1, 0);
    }
    this.gustT += dt;
    this.slow -= dt;
    for (const v of this.voices) if (v.tick && t > v.next) v.tick();
    if (this.slow > 0) return;
    this.slow = 0.25;

    // Air comes in slow waves with long lulls between them.
    const g1 = 0.5 + 0.5 * Math.sin(this.gustT * 0.11) * Math.sin(this.gustT * 0.047 + 1.3), g2 = 0.5 + 0.5 * Math.sin(this.gustT * 0.37 + Math.sin(this.gustT * 0.13) * 2);
    const gust = g1 * 0.7 + g2 * 0.3;
    this.echoLeft -= 0.25;
    const echo = this.echoLeft > 0 ? clamp01(this.echoLeft / 6) * clamp01((26 - this.echoLeft) / 6) : 0;
    for (const { g, f, l } of Object.values(this.layers)) {
      let v = 0;
      if (e.theme || e.inPassage) v = l.indoor;
      else for (let i = 0; i < 5; i++) v += e.weights[i] * l.biome[i];
      if (echo > 0) v = v * (1 - echo * 0.6) + l.biome[this.echoB] * echo * 0.8;
      v *= 1 + (gust - 0.5) * 1.6 * Math.min(1, l.gust);
      if (l.gust > 1) v *= Math.max(0, (gust - 0.35) * l.gust);
      g.gain.setTargetAtTime(Math.max(0, v) * 0.55, t, e.inPassage ? 0.35 : 1.1);
      f.frequency.setTargetAtTime(l.freq * (0.75 + gust * 0.5) * (echo > 0 ? 0.7 : 1), t, 1.2);
    }
    const r = e.theme ? ROOM[e.theme] : null;
    this.room.g.gain.setTargetAtTime(r ? r.gain : e.inPassage ? 0.08 : 0, t, 0.8);
    this.room.f.frequency.setTargetAtTime(r ? r.freq * (1 - e.strain * 0.25) : 140, t, 1.5);
    // Open country barely echoes; concrete does.
    const open = e.weights[Biome.City] * 0.2 + e.weights[Biome.Monolith] * 0.34 + e.weights[Biome.Flooded] * 0.16 + 0.02;
    this.wetLong.gain.setTargetAtTime(r ? (r.long ? r.wet : r.wet * 0.12) : open, t, 0.3);
    this.wetShort.gain.setTargetAtTime(e.inPassage ? 0.9 : r ? (r.long ? 0.2 : r.wet) : 0.05, t, 0.3);

    this.emitters(e);
    this.eventIn -= 0.25;
    if (this.eventIn <= 0) {
      // Silence is the normal state. Unease does not mean more noise, only stranger timing.
      this.eventIn = this.rng.float(16, 52) * (this.rng.chance(0.2) ? 1.9 : 1);
      this.event(e.theme ? 'indoor' : this.pickBiome(e.weights), e);
    }
  }

  private pickBiome(w: Float32Array): Biome {
    let r = this.rng.next();
    for (let i = 0; i < 5; i++) { r -= w[i]; if (r <= 0) return i; }
    return Biome.Fields;
  }

  /** Keep the nearest few emitters sounding. */
  private emitters(e: Ears) {
    const near: { e: EmitterInfo; d: number }[] = [];
    for (const m of e.emitters) {
      if (m.kind === 'lamp' && !e.theme && e.night < 0.3) continue;
      const d = Math.hypot(m.x - e.x, m.y - e.y, m.z - e.z);
      if (d < EMIT[m.kind].max) near.push({ e: m, d: d / EMIT[m.kind].max });
    }
    near.sort((a, b) => a.d - b.d);
    const want = new Set(near.slice(0, this.hrtf ? 8 : 5).map((n) => n.e));
    this.voices = this.voices.filter((v) => {
      if (want.has(v.e)) { want.delete(v.e); return true; }
      v.gain.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.25);
      setTimeout(() => { v.stop(); v.pan.disconnect(); v.gain.disconnect(); }, 1200);
      return false;
    });
    for (const m of want) this.voices.push(this.voice(m));
  }

  private voice(e: EmitterInfo): Voice {
    const c = this.ctx!, t = c.currentTime, k = EMIT[e.kind];
    const pan = this.panner(e.x, e.y, e.z, k.ref, k.max);
    const gain = this.gain(0, pan);
    pan.connect(this.world);
    const send = this.gain(0.5, this.wetLong), send2 = this.gain(0.5, this.wetShort);
    pan.connect(send); pan.connect(send2);
    gain.gain.setTargetAtTime(k.gain, t, 0.5);
    const src: (AudioBufferSourceNode | OscillatorNode)[] = [];
    const noise = (n: Noise, type: BiquadFilterType, f: number, q: number, g = 1) => { const s = this.loop(n); s.connect(this.filter(type, f, q)).connect(this.gain(g, gain)); src.push(s); };
    const osc = (f: number, type: OscillatorType, g: number) => { const s = c.createOscillator(); s.type = type; s.frequency.value = f; s.connect(this.gain(g, gain)); s.start(); src.push(s); };
    const v: Voice = { e, pan, gain, next: 0, stop: () => { for (const s of src) { try { s.stop(); } catch { /* already stopped */ } } send.disconnect(); send2.disconnect(); } };
    switch (e.kind) {
      case 'lamp': osc(100, 'sawtooth', 0.12); osc(200.4, 'sine', 0.3); noise('white', 'bandpass', 6200, 3, 0.06); break;
      case 'water': noise('white', 'bandpass', 900, 0.8, 0.5); noise('pink', 'bandpass', 2300, 1.5, 0.5); break;
      case 'leaves': noise('white', 'highpass', 3800, 0.4, 0.5); break;
      case 'mast': osc(61.5, 'sine', 0.8); osc(123.6, 'sine', 0.35); osc(184.9, 'triangle', 0.1); break;
      case 'vent': noise('brown', 'bandpass', 210, 1, 1.6); osc(48, 'sine', 0.35); break;
      case 'bridge': osc(36.7, 'sine', 0.9); osc(55.1, 'sine', 0.4); noise('brown', 'lowpass', 120, 1, 0.5); break;
      case 'radio': {
        const s = this.loop('pink'), f = this.filter('bandpass', 1500, 2.2), am = this.gain(0.4, gain);
        const lfo = c.createOscillator(), lg = this.gain(0.35);
        lg.connect(am.gain);
        lfo.frequency.value = 3.1; lfo.connect(lg); lfo.start();
        s.connect(f).connect(am);
        src.push(s, lfo);
        break;
      }
      case 'clock':
        v.tick = () => {
          const n = c.currentTime;
          // Now and then a second takes slightly too long.
          v.next = Math.max(v.next + 1, n) + (this.rng.chance(0.03) ? 0.35 : 0);
          this.burst(gain, n, { freq: 2600, q: 5, decay: 0.035, gain: 1.6 });
          this.tone(gain, n, { freq: 1150, decay: 0.03, gain: 0.5 });
        };
        break;
      case 'drip':
        v.tick = () => {
          const n = c.currentTime, f = this.rng.float(700, 1500);
          v.next = n + this.rng.float(1.2, 7);
          this.tone(gain, n, { freq: f, to: f * 1.9, decay: 0.07, gain: 0.8 });
          this.tone(gain, n + 0.075, { freq: f * 1.5, to: f * 2.1, decay: 0.05, gain: 0.25 });
        };
        break;
    }
    return v;
  }

  // --- things that happen, far away ------------------------------------------------------------------

  private event(where: Biome | 'indoor', e: Ears, muffle = 0) {
    const c = this.ctx!, t = c.currentTime + 0.05, r = this.rng;
    const a = r.float(0, 6.28), d = r.float(26, 70);
    const far = (wet = 0.8, m = 1600) => this.spot(e.x + Math.sin(a) * d, e.y + r.float(-2, 14), e.z + Math.cos(a) * d, 14, wet, muffle || m, 14);
    const boom = () => { const o = far(1.2, 420); this.tone(o, t, { freq: r.float(44, 62), to: 34, attack: 0.03, decay: 2.8, gain: 0.55 }); this.burst(o, t, { noise: 'brown', type: 'lowpass', freq: 240, decay: 1.6, gain: 0.7 }); };
    const creak = () => {
      const o = far(1, 1400), n = r.int(3, 7);
      let q = t;
      for (let i = 0; i < n; i++) { const f = r.float(170, 330); this.tone(o, q, { type: 'sawtooth', freq: f, to: f * r.float(0.75, 1.3), attack: 0.03, decay: r.float(0.12, 0.45), gain: 0.05 }); q += r.float(0.1, 0.4); }
    };
    const knock = (f: number, n: number) => { const o = far(0.9, 1800); let q = t; for (let i = 0; i < n; i++) { this.tone(o, q, { freq: f * r.float(0.97, 1.03), to: f * 0.7, decay: 0.16, gain: 0.35 }); this.burst(o, q, { freq: f * 3, q: 2, decay: 0.05, gain: 0.16 }); q += r.float(0.45, 1.3); } };
    const moan = () => { const o = far(1.2, 900), f = r.float(82, 128); for (const m of [1, 1.503, 2.01]) this.tone(o, t, { freq: f * m, to: f * m * r.float(0.94, 1.05), attack: 1.8, decay: 4.5, gain: 0.09 / m }); };
    const door = () => { const o = far(1.2, 1100); this.burst(o, t, { noise: 'brown', type: 'lowpass', freq: 500, decay: 0.28, gain: 1.1 }); this.tone(o, t, { freq: 96, to: 52, decay: 0.3, gain: 0.45 }); this.burst(o, t + 0.05, { freq: 2100, q: 3, decay: 0.05, gain: 0.12 }); };
    const machine = () => { const o = far(0.9, 700); const f = r.pick([49, 55, 41.2]); this.tone(o, t, { type: 'triangle', freq: f, attack: 2.2, decay: 6, gain: 0.2 }); this.tone(o, t, { type: 'triangle', freq: f * 2.02, attack: 2.6, decay: 5, gain: 0.07 }); };
    const pebble = () => { const o = far(1.1, 3800); let q = t, k = 0.32; for (let i = 0; i < 6; i++) { this.burst(o, q, { freq: r.float(1500, 2600), q: 4, decay: 0.035, gain: k * 0.5 }); q += k; k *= 0.72; } };
    switch (where) {
      case Biome.Gardens: r.pick([() => knock(410, r.int(1, 2)), () => knock(280, 1), creak])(); break;
      case Biome.Monolith: r.pick([boom, moan, pebble, pebble, door])(); break;
      case Biome.Flooded: r.pick([moan, creak, () => knock(160, r.int(1, 3)), boom])(); break;
      case Biome.Fields: r.pick([moan, () => knock(210, 1), machine])(); break;
      case Biome.City: r.pick([door, machine, machine, () => knock(330, r.int(2, 4)), boom])(); break;
      case 'indoor': r.pick([creak, door, () => knock(130, r.int(1, 3)), boom, machine])(); break;
    }
  }

  /** Another place, heard from here. */
  echo(b: Biome) {
    this.echoB = b;
    this.echoLeft = 26;
    if (!this.running || !this.ears) return;
    this.event(b, this.ears, 700);
    setTimeout(() => { if (this.running && this.ears) this.event(b, this.ears, 900); }, 9000);
  }

  // --- things the player does --------------------------------------------------------------------------

  step(surface: 'ground' | 'hard' | 'water' | 'leaf', sprint: boolean) {
    const e = this.ears;
    if (!this.running || !e) return;
    const t = this.ctx!.currentTime, k = sprint ? 1.5 : 1, r = this.rng;
    const o = this.spot(e.x + r.float(-0.15, 0.15), e.y - 1.5, e.z, 1.6, e.theme || e.inPassage ? 0.5 : 0.35, 20000, 5);
    const v = r.float(0.8, 1.15) * k;
    if (surface === 'water') {
      this.burst(o, t, { freq: r.float(600, 900), to: 380, q: 0.9, attack: 0.02, decay: 0.24, gain: 0.32 * v });
      this.burst(o, t + 0.09, { freq: r.float(1700, 2600), q: 1.4, attack: 0.02, decay: 0.16, gain: 0.12 * v });
    } else if (surface === 'hard') {
      this.burst(o, t, { freq: r.float(1500, 2100), q: 1.3, decay: 0.05, gain: 0.17 * v });
      this.tone(o, t, { freq: r.float(120, 150), to: 70, decay: 0.07, gain: 0.2 * v });
      this.burst(o, t + 0.055, { freq: 3400, q: 0.8, decay: 0.045, gain: 0.05 * v });
    } else {
      this.burst(o, t, { noise: 'pink', freq: r.float(380, 620), q: 0.7, attack: 0.012, decay: 0.12, gain: 0.4 * v });
      this.burst(o, t + 0.02, { type: 'highpass', freq: 4200, q: 0.4, attack: 0.02, decay: 0.1, gain: 0.035 * v });
    }
  }
  land(speed: number) {
    const e = this.ears;
    if (!this.running || !e) return;
    const o = this.spot(e.x, e.y - 1.5, e.z, 1.6, 0.5, 20000, 5), t = this.ctx!.currentTime, k = Math.min(1, speed / 12);
    this.tone(o, t, { freq: 105, to: 46, decay: 0.16, gain: 0.5 * k });
    this.burst(o, t, { noise: 'pink', freq: 700, q: 0.6, decay: 0.12, gain: 0.5 * k });
  }
  door(x: number, y: number, z: number, open: boolean) {
    if (!this.running) return;
    const o = this.spot(x, y + 1.2, z, 3, 0.7), t = this.ctx!.currentTime, r = this.rng;
    if (open) {
      this.burst(o, t, { freq: 2300, q: 4, decay: 0.05, gain: 0.35 });
      this.tone(o, t + 0.02, { freq: 180, to: 110, decay: 0.09, gain: 0.3 });
      let q = t + 0.12;
      for (let i = 0; i < 7; i++) { const f = 190 + i * 14 + r.float(-20, 20); this.tone(o, q, { type: 'sawtooth', freq: f, to: f * 1.12, attack: 0.03, decay: 0.12, gain: 0.03 }); q += r.float(0.08, 0.16); }
      this.burst(o, t + 0.1, { noise: 'brown', type: 'lowpass', freq: 420, attack: 0.4, decay: 0.8, gain: 0.35 });
    } else {
      this.burst(o, t, { noise: 'brown', type: 'lowpass', freq: 640, decay: 0.24, gain: 1.2 });
      this.tone(o, t, { freq: 92, to: 50, decay: 0.24, gain: 0.5 });
      this.burst(o, t + 0.04, { freq: 2100, q: 3, decay: 0.05, gain: 0.25 });
    }
  }
  interact(kind: ObjectKind, x: number, y: number, z: number) {
    if (!this.running) return;
    const o = this.spot(x, y, z, 2, 0.4), t = this.ctx!.currentTime + 0.01, r = this.rng;
    const paper = () => { for (let i = 0; i < 4; i++) this.burst(o, t + i * 0.07, { type: 'highpass', freq: r.float(2200, 4200), q: 0.5, attack: 0.02, decay: 0.09, gain: 0.12 }); };
    switch (kind) {
      case 'note': case 'photo': case 'book': paper(); break;
      case 'suitcase': for (const q of [0, 0.16]) { this.burst(o, t + q, { freq: 2900, q: 6, decay: 0.04, gain: 0.5 }); this.tone(o, t + q, { freq: 900, decay: 0.05, gain: 0.12 }); } break;
      case 'clock': for (let i = 0; i < 4; i++) { this.burst(o, t + i, { freq: 2500, q: 5, decay: 0.035, gain: 0.6 }); this.tone(o, t + i, { freq: 1100, decay: 0.03, gain: 0.2 }); } break;
      case 'phone': this.burst(o, t, { freq: 1700, q: 3, decay: 0.04, gain: 0.3 }); for (const f of [350, 440]) this.tone(o, t + 0.15, { freq: f, attack: 0.02, decay: 2.6, gain: 0.05 }); break;
      case 'radio': this.burst(o, t, { noise: 'pink', freq: 1500, q: 2, attack: 0.05, decay: 1.4, gain: 0.5 }); break;
      case 'orb': for (const [i, f] of [523.3, 784, 1174.7].entries()) this.tone(o, t + i * 0.02, { freq: f, decay: 4.5 - i, gain: 0.09 / (i + 1) }); break;
      case 'mirror': this.tone(o, t, { freq: 1760, decay: 1.6, gain: 0.03 }); break;
      case 'reddoor': for (const q of [0, 0.22]) { this.burst(o, t + q, { freq: 1300, q: 3, decay: 0.05, gain: 0.45 }); this.tone(o, t + q, { freq: 160, to: 110, decay: 0.1, gain: 0.3 }); } break;
      default: this.burst(o, t, { noise: 'pink', freq: 520, q: 0.8, attack: 0.03, decay: 0.25, gain: 0.35 });
    }
  }
  /** A few held notes when somewhere new is found. Rare by design. */
  pad(biome: Biome) {
    if (!this.running) return;
    const t = this.ctx!.currentTime;
    if (t - this.padAt < 140) return;
    this.padAt = t;
    const root = [146.8, 110, 98, 130.8, 116.5][biome];
    const chord = this.rng.pick([[1, 1.5, 2.25], [1, 1.335, 2], [1, 1.5, 2.52], [0.5, 1.5, 2.245]]);
    for (const [i, m] of chord.entries())
      for (const det of [-1.2, 1.4]) this.tone(this.wetLong, t + i * 1.7, { type: i ? 'sine' : 'triangle', freq: root * m + det * 0.3, attack: 3.4, decay: 9, gain: 0.05 / (1 + i * 0.4) });
    for (const [i, m] of chord.entries()) this.tone(this.ambient, t + i * 1.7, { freq: root * m, attack: 3.4, decay: 9, gain: 0.03 / (1 + i * 0.4) });
  }
  ui() {
    if (!this.running) return;
    this.tone(this.master, this.ctx!.currentTime, { freq: 620, to: 540, decay: 0.05, gain: 0.018 });
  }

  silence() {
    for (const v of this.voices) { v.stop(); v.pan.disconnect(); v.gain.disconnect(); }
    this.voices = [];
  }
  dispose() { this.silence(); void this.ctx?.close(); this.ctx = null; }
}
