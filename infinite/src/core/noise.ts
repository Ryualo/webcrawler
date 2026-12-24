import { Rng } from './rng';

/** Seeded gradient noise, roughly in [-1, 1]. */
export class Noise2 {
  private perm = new Uint8Array(512);
  private gx = new Float32Array(256);
  private gz = new Float32Array(256);
  constructor(seed: number) {
    const rng = new Rng(seed);
    const p: number[] = Array.from({ length: 256 }, (_, i) => i);
    rng.shuffle(p);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    for (let i = 0; i < 256; i++) {
      const a = rng.next() * Math.PI * 2;
      this.gx[i] = Math.cos(a);
      this.gz[i] = Math.sin(a);
    }
  }
  get(x: number, z: number): number {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    const xf = x - xi;
    const zf = z - zi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
    const { perm, gx, gz } = this;
    const X = xi & 255;
    const Z = zi & 255;
    const a = perm[perm[X] + Z];
    const b = perm[perm[(X + 1) & 255] + Z];
    const c = perm[perm[X] + ((Z + 1) & 255)];
    const d = perm[perm[(X + 1) & 255] + ((Z + 1) & 255)];
    const n00 = gx[a] * xf + gz[a] * zf;
    const n10 = gx[b] * (xf - 1) + gz[b] * zf;
    const n01 = gx[c] * xf + gz[c] * (zf - 1);
    const n11 = gx[d] * (xf - 1) + gz[d] * (zf - 1);
    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return (nx0 + (nx1 - nx0) * v) * 1.5;
  }
  fbm(x: number, z: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += this.get(x, z) * amp;
      x = x * 2.03 + 17.1;
      z = z * 2.03 - 9.7;
      amp *= 0.5;
    }
    return sum;
  }
}
