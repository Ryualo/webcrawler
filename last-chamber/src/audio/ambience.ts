import { audio } from './engine';

/** The sounds that never stop: air, mains hum, ventilation, and a low musical bed. */
export class Ambience {
  private g: Record<'air' | 'hum' | 'fizz' | 'vent' | 'drone' | 'dread', GainNode>;
  private dreadPitch: OscillatorNode[] = [];
  private stops: (() => void)[] = [];

  constructor(lamp: readonly [number, number, number], vent: readonly [number, number, number]) {
    const ctx = audio.ctx!;
    const gain = () => new GainNode(ctx, { gain: 0 });
    this.g = { air: gain(), hum: gain(), fizz: gain(), vent: gain(), drone: gain(), dread: gain() };
    const loop = (kind: 'white' | 'pink' | 'brown', rate = 1) => {
      const s = new AudioBufferSourceNode(ctx, { buffer: audio.noise[kind], loop: true, playbackRate: rate });
      s.start(0, Math.random() * 3);
      this.stops.push(() => s.stop());
      return s;
    };
    const osc = (type: OscillatorType, frequency: number, detune = 0) => {
      const s = new OscillatorNode(ctx, { type, frequency, detune });
      s.start();
      this.stops.push(() => s.stop());
      return s;
    };
    const filt = (type: BiquadFilterType, frequency: number, Q = 1) => new BiquadFilterNode(ctx, { type, frequency, Q });

    loop('brown').connect(filt('lowpass', 150)).connect(this.g.air).connect(audio.buses.effects);

    const lampPan = audio.panner(lamp, { refDistance: 0.9 });
    lampPan.connect(audio.buses.effects);
    const humMix = new GainNode(ctx, { gain: 0.5 });
    for (const [f, a] of [[100, 0.5], [200, 0.35], [300, 0.12], [400, 0.16], [600, 0.06]]) osc('sine', f).connect(new GainNode(ctx, { gain: a })).connect(humMix);
    osc('sawtooth', 100).connect(filt('bandpass', 2_400, 3)).connect(new GainNode(ctx, { gain: 0.16 })).connect(humMix);
    humMix.connect(this.g.hum).connect(lampPan);
    loop('white').connect(filt('highpass', 5_200)).connect(this.g.fizz).connect(lampPan);

    const ventPan = audio.panner(vent, { refDistance: 1.1 });
    ventPan.connect(audio.buses.effects);
    const ventFilter = filt('bandpass', 420, 0.8);
    osc('sine', 0.13).connect(new GainNode(ctx, { gain: 130 })).connect(ventFilter.frequency);
    loop('pink', 0.8).connect(ventFilter).connect(this.g.vent);
    osc('sawtooth', 29).connect(filt('lowpass', 120)).connect(new GainNode(ctx, { gain: 0.22 })).connect(this.g.vent);
    this.g.vent.connect(ventPan);

    for (const [f, d] of [[41.2, 0], [61.7, 4], [82.4, -6]]) osc('sine', f, d).connect(new GainNode(ctx, { gain: 0.4 })).connect(this.g.drone);
    osc('triangle', 41.2, 8).connect(filt('lowpass', 160)).connect(new GainNode(ctx, { gain: 0.4 })).connect(this.g.drone);
    this.g.drone.connect(audio.buses.music);
    // A cluster that beats against itself, faded in only when things have gone wrong.
    const dreadFilter = filt('lowpass', 520, 0.6);
    osc('sine', 0.07).connect(new GainNode(ctx, { gain: 220 })).connect(dreadFilter.frequency);
    for (const f of [87.3, 92.5, 130.8, 138.6]) {
      const o = osc('sawtooth', f, Math.random() * 14 - 7);
      this.dreadPitch.push(o);
      o.connect(new GainNode(ctx, { gain: 0.14 })).connect(dreadFilter);
    }
    dreadFilter.connect(this.g.dread).connect(audio.buses.music);
    const wet = new GainNode(ctx, { gain: 0.5 });
    this.g.dread.connect(wet).connect(audio.room);
  }

  set(levels: { air: number; hum: number; fizz: number; vent: number; drone: number; dread: number }, tau = 0.12) {
    const t = audio.ctx!.currentTime;
    for (const k of Object.keys(this.g) as (keyof typeof levels)[]) this.g[k].gain.setTargetAtTime(levels[k], t, k === 'hum' || k === 'fizz' ? 0.012 : tau);
  }

  dispose() {
    for (const s of this.stops) s();
    for (const n of Object.values(this.g)) n.disconnect();
  }
}
