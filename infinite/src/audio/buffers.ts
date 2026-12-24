import { Rng } from '../core/rng';

/** Every sound in the game starts from one of these. There are no audio files. */
export function noiseBuffer(ctx: BaseAudioContext, kind: 'white' | 'pink' | 'brown', seconds: number, seed: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const r = new Rng(seed);
  let a = 0, b = 0, c = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const w = r.next() * 2 - 1;
    if (kind === 'white') d[i] = w * 0.5;
    else if (kind === 'pink') {
      a = 0.99765 * a + w * 0.099046;
      b = 0.963 * b + w * 0.2965164;
      c = 0.57 * c + w * 1.0526913;
      d[i] = (a + b + c + w * 0.1848) * 0.16;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    }
  }
  // Blend the end into the start so that the loop has no click.
  const f = Math.min(n >> 2, ctx.sampleRate >> 1);
  for (let i = 0; i < f; i++) { const t = i / f; d[i] = d[i] * Math.sqrt(t) + d[n - f + i] * Math.sqrt(1 - t); }
  const out = ctx.createBuffer(1, n - f, ctx.sampleRate);
  out.getChannelData(0).set(d.subarray(0, n - f));
  return out;
}

/** Impulse response of a space: discrete early echoes, then a decaying tail that darkens. */
export function impulse(ctx: BaseAudioContext, seconds: number, dark: number, echoes: [number, number][], seed: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch), r = new Rng(seed + ch * 31);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const k = 0.55 * (1 - dark * t) + 0.02;
      lp += ((r.next() * 2 - 1) - lp) * k;
      d[i] = lp * Math.pow(1 - t, 3.2) * Math.min(1, i / (ctx.sampleRate * 0.012));
    }
    for (const [at, g] of echoes) {
      const k = Math.floor((at + ch * 0.0031) * ctx.sampleRate);
      for (let j = 0; j < 90 && k + j < n; j++) d[k + j] += (r.next() * 2 - 1) * g * (1 - j / 90);
    }
  }
  return buf;
}
