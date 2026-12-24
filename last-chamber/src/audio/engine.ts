import { useSettings } from '../settings/settings';
import { live } from '../stores/live';

export type Bus = 'music' | 'effects' | 'voice';

/**
 * One AudioContext, created only by a user gesture. Buses:
 *   music, effects, voice -> master -> limiter -> speakers
 * `room` is a shared convolver that makes everything sound like it is inside concrete.
 */
class AudioEngine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  buses!: Record<Bus, GainNode>;
  room!: ConvolverNode;
  voiceRoom!: ConvolverNode;
  noise!: Record<'white' | 'pink' | 'brown', AudioBuffer>;
  private listeners = new Set<() => void>();

  /** Must be called from a click, tap or key press. Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) this.build();
    if (this.ctx!.state !== 'running') void this.ctx!.resume().catch(() => {});
  }
  get ready() {
    return this.ctx?.state === 'running';
  }
  onReady(fn: () => void) {
    if (this.ctx) fn();
    else this.listeners.add(fn);
  }

  private build() {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -8, knee: 6, ratio: 12, attack: 0.003, release: 0.2 });
    this.master = new GainNode(ctx);
    this.master.connect(limiter).connect(ctx.destination);
    this.buses = { music: new GainNode(ctx), effects: new GainNode(ctx), voice: new GainNode(ctx) };
    for (const b of Object.values(this.buses)) b.connect(this.master);
    this.noise = { white: noiseBuffer(ctx, 'white'), pink: noiseBuffer(ctx, 'pink'), brown: noiseBuffer(ctx, 'brown') };
    this.room = new ConvolverNode(ctx, { buffer: impulse(ctx, 2.6, 2.6, 3200) });
    this.room.connect(this.buses.effects);
    this.voiceRoom = new ConvolverNode(ctx, { buffer: impulse(ctx, 0.9, 4.2, 4200) });
    this.voiceRoom.connect(this.buses.voice);
    this.applyVolumes(true);
    useSettings.subscribe(() => this.applyVolumes());
    // iOS suspends the context after calls and lock screens; any touch brings it back.
    const wake = () => this.ctx && this.ctx.state !== 'running' && void this.ctx.resume().catch(() => {});
    for (const e of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(e, wake, { passive: true });
    for (const fn of this.listeners) fn();
    this.listeners.clear();
  }

  private applyVolumes(now = false) {
    const s = useSettings.getState();
    const set = (p: AudioParam, v: number) => (now ? (p.value = v) : p.setTargetAtTime(v, this.ctx!.currentTime, 0.04));
    set(this.master.gain, s.muted ? 0 : s.master ** 1.6);
    set(this.buses.music.gain, s.music ** 1.6);
    set(this.buses.effects.gain, s.effects ** 1.6);
    // Voice can be pushed past unity: phone microphones are quiet.
    set(this.buses.voice.gain, s.voice ** 1.6 * 1.5);
  }

  /** Point the ears. `base` is the direction the chair faces. */
  setListener(x: number, y: number, z: number, base: number) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const a = base + live.yaw;
    const c = Math.cos(live.pitch);
    const f = [-Math.sin(a) * c, Math.sin(live.pitch), -Math.cos(a) * c];
    const u = [Math.sin(a) * Math.sin(live.pitch), c, Math.cos(a) * Math.sin(live.pitch)];
    if (l.positionX) {
      const t = this.ctx.currentTime;
      const s = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.03);
      s(l.positionX, x); s(l.positionY, y); s(l.positionZ, z);
      s(l.forwardX, f[0]); s(l.forwardY, f[1]); s(l.forwardZ, f[2]);
      s(l.upX, u[0]); s(l.upY, u[1]); s(l.upZ, u[2]);
    } else {
      // Firefox
      l.setPosition(x, y, z);
      l.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]);
    }
  }

  panner(pos: readonly [number, number, number], o: PannerOptions = {}) {
    return new PannerNode(this.ctx!, {
      panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.4, rolloffFactor: 0.8, maxDistance: 30,
      positionX: pos[0], positionY: pos[1], positionZ: pos[2], ...o,
    });
  }
}

function noiseBuffer(ctx: BaseAudioContext, kind: 'white' | 'pink' | 'brown'): AudioBuffer {
  const n = ctx.sampleRate * 4;
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  let p0 = 0, p1 = 0, p2 = 0, br = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') d[i] = w;
    else if (kind === 'pink') {
      p0 = 0.99765 * p0 + w * 0.099046;
      p1 = 0.963 * p1 + w * 0.2965164;
      p2 = 0.57 * p2 + w * 1.0526913;
      d[i] = (p0 + p1 + p2 + w * 0.1848) * 0.2;
    } else {
      br = (br + 0.02 * w) / 1.02;
      d[i] = br * 3.5;
    }
  }
  // Crossfade the ends so loops do not click.
  const f = 2_000;
  for (let i = 0; i < f; i++) d[i] = d[i] * Math.sqrt(i / f) + d[n - f + i] * Math.sqrt(1 - i / f);
  return trim(ctx, b, n - f);
}
function trim(ctx: BaseAudioContext, b: AudioBuffer, n: number) {
  const o = ctx.createBuffer(1, n, b.sampleRate);
  o.copyToChannel(b.getChannelData(0).subarray(0, n), 0);
  return o;
}

/** Synthetic room: a few early slaps off hard walls, then a dull, dense tail. */
function impulse(ctx: BaseAudioContext, seconds: number, decay: number, cutoff: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const b = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const k = 1 - Math.exp((-2 * Math.PI * cutoff * (1 - t * 0.75)) / sr);
      lp += k * ((Math.random() * 2 - 1) * (1 - t) ** decay - lp);
      d[i] = lp * 0.5;
    }
    for (const [ms, g] of [[9, 0.5], [13, -0.42], [17.5, 0.36], [24, -0.25], [31, 0.2]]) d[Math.floor(((ms + c * 1.3) / 1000) * sr)] += g;
  }
  return b;
}

export const audio = new AudioEngine();
