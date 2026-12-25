import earcut from 'earcut';
import type { Polygon, Pt } from '@/core/types';

export type Vec3 = [number, number, number];

/** Plain arrays any renderer can upload. z is up. Colours are linear RGBA bytes. */
export interface MeshArrays {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  color: Uint8Array;
  index: Uint32Array;
}

const colourCache = new Map<string, Vec3>();

/** sRGB hex to linear 0..255. */
export function linear(hex: string): Vec3 {
  let c = colourCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return Math.round((s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * 255);
    }) as Vec3;
    colourCache.set(hex, c);
  }
  return c;
}

export function shade(hex: string, factor: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor))).toString(16).padStart(2, '0');
  return `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

export class MeshWriter {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly t: number[] = [];
  private readonly c: number[] = [];
  private readonly i: number[] = [];

  get indexCount(): number {
    return this.i.length;
  }
  get empty(): boolean {
    return this.i.length === 0;
  }

  private vertex(v: Vec3, n: Vec3, u: number, w: number, c: Vec3): number {
    this.p.push(v[0], v[1], v[2]);
    this.n.push(n[0], n[1], n[2]);
    this.t.push(u, w);
    this.c.push(c[0], c[1], c[2], 255);
    return this.p.length / 3 - 1;
  }

  /** Counter-clockwise when seen from the front. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, colour: string, uv?: [number, number, number, number]): void {
    // A corner may coincide with its neighbour (gable ends, dome tops), so use whichever half has area.
    const n = normal(a, b, Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) > Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]) ? c : d);
    const col = linear(colour);
    const w = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const [u0, v0, u1, v1] = uv ?? [0, 0, w, h];
    const k = this.vertex(a, n, u0, v0, col);
    this.vertex(b, n, u1, v0, col);
    this.vertex(c, n, u1, v1, col);
    this.vertex(d, n, u0, v1, col);
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  /** A vertical wall from a to b whose front is on the right-hand side of a→b. */
  wall(a: Pt, b: Pt, z0: number, z1: number, colour: string, u0 = 0): void {
    if (z1 - z0 < 1e-4) return;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], colour, [u0, z0, u0 + l, z1]);
  }

  /** A flat or sloped polygon. z may vary per vertex; up decides which side is the front. */
  polygon(poly: Polygon, z: number | ((p: Pt) => number), up: boolean, colour: string): void {
    const flat: number[] = [];
    const holes: number[] = [];
    const pts: Pt[] = [];
    for (const [k, ring] of [poly.outer, ...poly.holes].entries()) {
      if (k) holes.push(pts.length);
      for (const q of ring) {
        pts.push(q);
        flat.push(q[0], q[1]);
      }
    }
    const tris = earcut(flat, holes, 2);
    const at = typeof z === 'number' ? () => z : z;
    const v3 = pts.map((q): Vec3 => [q[0], q[1], at(q)]);
    const col = linear(colour);
    if (typeof z === 'number') {
      const n: Vec3 = [0, 0, up ? 1 : -1];
      const base = this.p.length / 3;
      for (const v of v3) this.vertex(v, n, v[0], v[1], col);
      for (let k = 0; k < tris.length; k += 3) this.orient(v3, tris[k], tris[k + 1], tris[k + 2], base, up);
      return;
    }
    for (let k = 0; k < tris.length; k += 3) this.triangle(v3[tris[k]], v3[tris[k + 1]], v3[tris[k + 2]], up, col);
  }

  private orient(v: Vec3[], a: number, b: number, c: number, base: number, up: boolean): void {
    const cross = (v[b][0] - v[a][0]) * (v[c][1] - v[a][1]) - (v[b][1] - v[a][1]) * (v[c][0] - v[a][0]);
    if (cross > 0 === up) this.i.push(base + a, base + b, base + c);
    else this.i.push(base + a, base + c, base + b);
  }

  triangle(a: Vec3, b: Vec3, c: Vec3, up: boolean, col: Vec3): void {
    let n = normal(a, b, c);
    if (n[2] >= 0 !== up) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
    }
    const k = this.vertex(a, n, a[0], a[1], col);
    this.vertex(b, n, b[0], b[1], col);
    this.vertex(c, n, c[0], c[1], col);
    this.i.push(k, k + 1, k + 2);
  }

  /** A box centred on (x, y), rotated by angle about z, from z0 to z1. */
  box(x: number, y: number, sx: number, sy: number, z0: number, z1: number, colour: string, angle = 0, bottom = false): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const at = (dx: number, dy: number): Pt => [x + dx * c - dy * s, y + dx * s + dy * c];
    const hx = sx / 2;
    const hy = sy / 2;
    const ring: Pt[] = [at(-hx, -hy), at(hx, -hy), at(hx, hy), at(-hx, hy)];
    for (let k = 0; k < 4; k++) this.wall(ring[k], ring[(k + 1) % 4], z0, z1, colour);
    this.quad([...ring[0], z1], [...ring[1], z1], [...ring[2], z1], [...ring[3], z1], colour);
    if (bottom) this.quad([...ring[3], z0], [...ring[2], z0], [...ring[1], z0], [...ring[0], z0], colour);
  }

  toArrays(): MeshArrays {
    return {
      position: new Float32Array(this.p),
      normal: new Float32Array(this.n),
      uv: new Float32Array(this.t),
      color: new Uint8Array(this.c),
      index: new Uint32Array(this.i),
    };
  }
}

function normal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const y = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** A set of writers keyed by material. */
export class MeshSet<K extends string> {
  private readonly writers = new Map<K, MeshWriter>();
  get(key: K): MeshWriter {
    let w = this.writers.get(key);
    if (!w) this.writers.set(key, (w = new MeshWriter()));
    return w;
  }
  toArrays(): Partial<Record<K, MeshArrays>> {
    const out: Partial<Record<K, MeshArrays>> = {};
    for (const [k, w] of this.writers) if (!w.empty) out[k] = w.toArrays();
    return out;
  }
}
