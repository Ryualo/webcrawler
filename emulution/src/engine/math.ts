// Deterministic maths. Only + - * / and Math.sqrt/floor/abs are used, because those are exact
// under IEEE-754 in every browser, while Math.sin/exp/tanh may differ in the last bit between
// engines. The same seed therefore gives the same world, and the same run, on every device.

export const TAU = 6.283185307179586;
const PI = 3.141592653589793;
const HALF_PI = 1.5707963267948966;

export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Wrap an angle to [-PI, PI). */
export function wrapAngle(a: number): number {
  return a - TAU * Math.floor((a + PI) / TAU);
}

export function sin(a: number): number {
  let x = wrapAngle(a);
  if (x > HALF_PI) x = PI - x;
  else if (x < -HALF_PI) x = -PI - x;
  const y = x * x;
  return x * (1 + y * (-1 / 6 + y * (1 / 120 + y * (-1 / 5040 + y * (1 / 362880 - y / 39916800)))));
}
export const cos = (a: number) => sin(a + HALF_PI);

/** atan2 with an error below 2e-4 rad. */
export function atan2(y: number, x: number): number {
  const ax = Math.abs(x), ay = Math.abs(y);
  if (ax === 0 && ay === 0) return 0;
  const m = ax > ay ? ay / ax : ax / ay;
  const s = m * m;
  let r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * m + m;
  if (ay > ax) r = HALF_PI - r;
  if (x < 0) r = PI - r;
  return y < 0 ? -r : r;
}

/** tanh as a rational function; error below 2e-4 over the whole line. */
export function tanh(x: number): number {
  if (x > 4.8) return 1;
  if (x < -4.8) return -1;
  const s = x * x;
  return clamp((x * (135135 + s * (17325 + s * (378 + s)))) / (135135 + s * (62370 + s * (3150 + s * 28))), -1, 1);
}

/** sfc32: small, fast, and its whole state is four integers, so it can be saved. */
export class Rng {
  a = 0; b = 0; c = 0; d = 1;
  constructor(seed: number) {
    this.a = seed | 0;
    this.b = 0x9e3779b9 | 0;
    this.c = 0x243f6a88 | 0;
    for (let i = 0; i < 12; i++) this.next();
  }
  next(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) + t | 0;
    return (t >>> 0) / 4294967296;
  }
  range(lo: number, hi: number) { return lo + (hi - lo) * this.next(); }
  int(n: number) { return Math.floor(this.next() * n); }
  /** Approximately normal (sum of four uniforms): bounded at ±3.46, no log/cos needed. */
  gauss() { return (this.next() + this.next() + this.next() + this.next() - 2) * 1.7320508; }
  get state(): [number, number, number, number] { return [this.a, this.b, this.c, this.d]; }
  set state(s: [number, number, number, number]) { [this.a, this.b, this.c, this.d] = s; }
}

/** FNV-1a: turns any seed text into a 32-bit number. */
export function hashText(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (0xedb88320 & -(n & 1));
  return n;
});
export function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
