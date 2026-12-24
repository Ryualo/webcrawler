import { COL_BOX, COL_CYL, COL_RAMP, COL_STRIDE, GeometryData } from '../../core/types';

/** Surface layers. 0-15 index the procedural texture array; the rest are handled in the shader. */
export const L = {
  BOARD: 0,
  PANEL: 1,
  RAW: 2,
  PLASTER: 3,
  PAVING: 4,
  TILE: 5,
  WOOD: 6,
  METAL: 7,
  CARPET: 8,
  MARBLE: 9,
  BOOKS: 10,
  GRASS: 11,
  SOIL: 12,
  ASPHALT: 13,
  ROCK: 14,
  BRICK: 15,
  GLASS: 20,
  FLAT: 21,
} as const;

export type RGB = readonly [number, number, number];

/** Room value that marks a passage: lit by constants so both ends look identical. */
export const ROOM_PASSAGE = 255;

export const FACE = { NX: 1, PX: 2, NY: 4, PY: 8, NZ: 16, PZ: 32 } as const;

class Grow<T extends Float32Array | Uint8Array | Int8Array | Uint32Array> {
  n = 0;
  constructor(public a: T) {}
  ensure(k: number) {
    if (this.n + k <= this.a.length) return;
    let len = this.a.length * 2;
    while (len < this.n + k) len *= 2;
    const C = this.a.constructor as new (n: number) => T;
    const b = new C(len);
    b.set(this.a as never);
    this.a = b;
  }
  done(): T {
    return this.a.slice(0, this.n) as T;
  }
}

interface Frame {
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  c: number;
}

/** Collects quads into one interleaving-free mesh plus matching colliders. */
export class Builder {
  private pos = new Grow(new Float32Array(3 * 1024));
  private nor = new Grow(new Int8Array(4 * 1024));
  private uv = new Grow(new Float32Array(2 * 1024));
  private aux = new Grow(new Float32Array(2 * 1024));
  private col = new Grow(new Uint8Array(4 * 1024));
  private mat = new Grow(new Uint8Array(4 * 1024));
  private idx = new Grow(new Uint32Array(6 * 1024));
  private vcount = 0;
  colliders: number[] = [];

  private stack: Frame[] = [];
  f: Frame = { x: 0, y: 0, z: 0, yaw: 0, s: 0, c: 1 };

  layer: number = L.RAW;
  color: RGB = [1, 1, 1];
  emissive = 0;
  gloss = 0.15;
  room = 0;
  sky = 1;
  /** Floor height used for contact darkening. */
  baseY = 0;
  /** Ceiling height, or a large number outdoors. */
  ceilY = 1e4;
  uvOff = 0;
  solid = true;

  push(x: number, y: number, z: number, yaw = 0) {
    const p = this.f;
    this.stack.push(p);
    const ny = p.yaw + yaw;
    this.f = {
      x: p.x + x * p.c + z * p.s,
      y: p.y + y,
      z: p.z - x * p.s + z * p.c,
      yaw: ny,
      s: Math.sin(ny),
      c: Math.cos(ny),
    };
    return this;
  }
  pop() {
    this.f = this.stack.pop()!;
    return this;
  }
  /** Local point to output space. */
  world(x: number, y: number, z: number): [number, number, number] {
    const f = this.f;
    return [f.x + x * f.c + z * f.s, f.y + y, f.z - x * f.s + z * f.c];
  }

  set(layer: number, color: RGB, gloss = 0.15, emissive = 0) {
    this.layer = layer;
    this.color = color;
    this.gloss = gloss;
    this.emissive = emissive;
    return this;
  }

  /** Run without creating colliders. */
  ghost(fn: () => void) {
    const s = this.solid;
    this.solid = false;
    fn();
    this.solid = s;
  }

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, sky = this.sky) {
    const f = this.f;
    const { pos, nor, uv, aux, col, mat } = this;
    pos.ensure(3);
    nor.ensure(4);
    uv.ensure(2);
    aux.ensure(2);
    col.ensure(4);
    mat.ensure(4);
    const wy = f.y + y;
    pos.a[pos.n++] = f.x + x * f.c + z * f.s;
    pos.a[pos.n++] = wy;
    pos.a[pos.n++] = f.z - x * f.s + z * f.c;
    nor.a[nor.n++] = Math.round((nx * f.c + nz * f.s) * 127);
    nor.a[nor.n++] = Math.round(ny * 127);
    nor.a[nor.n++] = Math.round((-nx * f.s + nz * f.c) * 127);
    nor.a[nor.n++] = 0;
    uv.a[uv.n++] = u + this.uvOff;
    uv.a[uv.n++] = v;
    aux.a[aux.n++] = wy - this.baseY;
    aux.a[aux.n++] = this.ceilY - wy;
    const c = this.color;
    col.a[col.n++] = Math.max(0, Math.min(255, c[0] * 255));
    col.a[col.n++] = Math.max(0, Math.min(255, c[1] * 255));
    col.a[col.n++] = Math.max(0, Math.min(255, c[2] * 255));
    col.a[col.n++] = sky * 255;
    mat.a[mat.n++] = this.layer;
    mat.a[mat.n++] = Math.min(255, this.emissive * 255);
    mat.a[mat.n++] = this.gloss * 255;
    mat.a[mat.n++] = this.room;
    return this.vcount++;
  }

  private tri(a: number, b: number, c: number) {
    this.idx.ensure(3);
    this.idx.a[this.idx.n++] = a;
    this.idx.a[this.idx.n++] = b;
    this.idx.a[this.idx.n++] = c;
  }

  /** Counter-clockwise quad with a flat normal. UVs in metres unless given. */
  quad(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    d: readonly number[],
    uvs?: readonly number[],
    skies?: readonly number[],
  ) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let t = uvs;
    if (!t) {
      if (Math.abs(ny) > 0.75) t = [a[0], a[2], b[0], b[2], c[0], c[2], d[0], d[2]];
      else if (Math.abs(nx) > Math.abs(nz)) t = [a[2], a[1], b[2], b[1], c[2], c[1], d[2], d[1]];
      else t = [a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]];
    }
    const s = skies;
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz, t[0], t[1], s ? s[0] : undefined);
    this.vert(b[0], b[1], b[2], nx, ny, nz, t[2], t[3], s ? s[1] : undefined);
    this.vert(c[0], c[1], c[2], nx, ny, nz, t[4], t[5], s ? s[2] : undefined);
    this.vert(d[0], d[1], d[2], nx, ny, nz, t[6], t[7], s ? s[3] : undefined);
    this.tri(i, i + 1, i + 2);
    this.tri(i, i + 2, i + 3);
  }

  /** Axis-aligned box in the current frame. `skip` is a FACE mask. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 0) {
    if (!(skip & FACE.PY)) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (!(skip & FACE.NY)) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    if (!(skip & FACE.PZ)) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (!(skip & FACE.NZ)) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    if (!(skip & FACE.PX)) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    if (!(skip & FACE.NX)) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (this.solid) this.colBox(x0, y0, z0, x1, y1, z1);
  }
  /** Box by centre-bottom and size. */
  block(cx: number, y: number, cz: number, w: number, h: number, d: number, skip: number = FACE.NY) {
    this.box(cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, skip);
  }

  /** Box whose top face is inset: plinths, pyramids, chamfers. */
  taper(cx: number, y: number, cz: number, w: number, h: number, d: number, tw: number, td: number) {
    const a = w / 2, b = d / 2, c = tw / 2, e = td / 2, t = y + h;
    const B = [[cx - a, y, cz - b], [cx + a, y, cz - b], [cx + a, y, cz + b], [cx - a, y, cz + b]];
    const T = [[cx - c, t, cz - e], [cx + c, t, cz - e], [cx + c, t, cz + e], [cx - c, t, cz + e]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(B[j], B[i], T[i], T[j]);
    }
    this.quad(T[3], T[2], T[1], T[0]);
    this.quad(B[0], B[1], B[2], B[3]);
    if (this.solid) this.colBox(cx - Math.max(a, c), y, cz - Math.max(b, e), cx + Math.max(a, c), t, cz + Math.max(b, e));
  }

  cyl(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, n = 12, cap = true) {
    const base = this.vcount;
    const slope = (r0 - r1) / h;
    const nl = Math.hypot(1, slope);
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const s = Math.sin(a), c = Math.cos(a);
      const u = (i / n) * Math.PI * 2 * Math.max(r0, r1);
      this.vert(cx + s * r0, y0, cz + c * r0, s / nl, slope / nl, c / nl, u, y0);
      this.vert(cx + s * r1, y0 + h, cz + c * r1, s / nl, slope / nl, c / nl, u, y0 + h);
    }
    for (let i = 0; i < n; i++) {
      const k = base + i * 2;
      this.tri(k, k + 2, k + 3);
      this.tri(k, k + 3, k + 1);
    }
    if (cap && r1 > 0.001) this.disc(cx, y0 + h, cz, r1, n, true);
    if (this.solid) this.colCyl(cx, y0, cz, Math.max(r0, r1), h);
  }

  disc(cx: number, y: number, cz: number, r: number, n = 16, up = true) {
    const ny = up ? 1 : -1;
    const c0 = this.vert(cx, y, cz, 0, ny, 0, cx, cz);
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
      this.vert(x, y, z, 0, ny, 0, x, z);
    }
    for (let i = 0; i < n; i++) {
      if (up) this.tri(c0, c0 + 1 + i, c0 + 2 + i);
      else this.tri(c0, c0 + 2 + i, c0 + 1 + i);
    }
  }

  sphere(cx: number, cy: number, cz: number, r: number, n = 16, sy = 1) {
    const rows = Math.max(6, n >> 1);
    const base = this.vcount;
    for (let j = 0; j <= rows; j++) {
      const p = (j / rows) * Math.PI;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = Math.sin(p) * Math.sin(a), y = Math.cos(p), z = Math.sin(p) * Math.cos(a);
        this.vert(cx + x * r, cy + y * r * sy, cz + z * r, x, y, z, (i / n) * 6.28 * r, (j / rows) * 3.14 * r);
      }
    }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const k = base + j * (n + 1) + i;
        this.tri(k, k + n + 1, k + n + 2);
        this.tri(k, k + n + 2, k + 1);
      }
    if (this.solid) this.colCyl(cx, cy - r * sy, cz, r * 0.9, r * 2 * sy);
  }

  /** Square-section bar between two arbitrary points. Never solid. */
  bar(a: readonly number[], b: readonly number[], w: number, h = w) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const d = [dx / len, dy / len, dz / len];
    let s = [d[2], 0, -d[0]];
    const sl = Math.hypot(s[0], s[2]);
    s = sl < 0.01 ? [1, 0, 0] : [s[0] / sl, 0, s[2] / sl];
    const u = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]];
    const P = (p: readonly number[], i: number, j: number) => [
      p[0] + s[0] * i * w * 0.5 + u[0] * j * h * 0.5,
      p[1] + s[1] * i * w * 0.5 + u[1] * j * h * 0.5,
      p[2] + s[2] * i * w * 0.5 + u[2] * j * h * 0.5,
    ];
    const uv = [0, 0, len, 0, len, w, 0, w];
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const p = c[i], q = c[(i + 1) % 4];
      this.quad(P(a, q[0], q[1]), P(a, p[0], p[1]), P(b, p[0], p[1]), P(b, q[0], q[1]), uv);
    }
    this.quad(P(a, -1, -1), P(a, -1, 1), P(a, 1, 1), P(a, 1, -1), [0, 0, 0, h, w, h, w, 0]);
    this.quad(P(b, 1, -1), P(b, 1, 1), P(b, -1, 1), P(b, -1, -1), [0, 0, 0, h, w, h, w, 0]);
  }

  /**
   * Straight flight rising along +z. Origin: centre of the first riser at floor level.
   * Solid down to `down` metres below the start. Walks as a smooth ramp.
   */
  stairs(x: number, y: number, z: number, w: number, steps: number, rise: number, run: number, down = 0, thickness = 0) {
    const x0 = x - w / 2, x1 = x + w / 2;
    for (let i = 0; i < steps; i++) {
      const ya = y + i * rise, yb = ya + rise;
      const za = z + i * run, zb = za + run;
      this.quad([x1, ya, za], [x0, ya, za], [x0, yb, za], [x1, yb, za]);
      this.quad([x0, yb, zb], [x1, yb, zb], [x1, yb, za], [x0, yb, za]);
      const lo = thickness > 0 ? Math.max(y - down, yb - thickness - rise) : y - down;
      this.quad([x0, lo, za], [x0, lo, zb], [x0, yb, zb], [x0, yb, za]);
      this.quad([x1, lo, zb], [x1, lo, za], [x1, yb, za], [x1, yb, zb]);
      if (thickness > 0) this.quad([x0, lo, za], [x1, lo, za], [x1, lo, zb], [x0, lo, zb]);
    }
    const H = steps * rise, D = steps * run;
    const lo = thickness > 0 ? y : y - down;
    this.quad([x0, thickness > 0 ? y + H - thickness - rise : lo, z + D], [x1, thickness > 0 ? y + H - thickness - rise : lo, z + D], [x1, y + H, z + D], [x0, y + H, z + D]);
    if (this.solid) this.colRamp(x0, y, z, x1, y + H, z + D, thickness > 0 ? thickness + rise : 50);
    return { y: y + H, z: z + D };
  }

  /** Wall in the XY plane (thickness along z, centred) with one round-topped opening. */
  archWall(x0: number, x1: number, y0: number, y1: number, t: number, ax: number, r: number, spring: number, seg = 12) {
    const z0 = -t / 2, z1 = t / 2;
    const top = (x: number) => spring + Math.sqrt(Math.max(0, r * r - (x - ax) * (x - ax)));
    this.box(x0, y0, z0, ax - r, y1, z1, FACE.PX);
    this.box(ax + r, y0, z0, x1, y1, z1, FACE.NX);
    this.quad([ax - r, y0, z1], [ax - r, y0, z0], [ax - r, spring, z0], [ax - r, spring, z1]);
    this.quad([ax + r, y0, z0], [ax + r, y0, z1], [ax + r, spring, z1], [ax + r, spring, z0]);
    for (let i = 0; i < seg; i++) {
      const a0 = Math.PI - (i / seg) * Math.PI, a1 = Math.PI - ((i + 1) / seg) * Math.PI;
      const xa = ax + Math.cos(a0) * r, xb = ax + Math.cos(a1) * r;
      const ya = top(xa), yb = top(xb);
      this.quad([xa, ya, z1], [xb, yb, z1], [xb, y1, z1], [xa, y1, z1]);
      this.quad([xb, yb, z0], [xa, ya, z0], [xa, y1, z0], [xb, y1, z0]);
      this.quad([xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]);
    }
    this.quad([ax - r, y1, z1], [ax + r, y1, z1], [ax + r, y1, z0], [ax - r, y1, z0]);
    if (this.solid) {
      const k = 5;
      for (let i = 0; i < k; i++) {
        const xa = ax - r + (i / k) * 2 * r, xb = xa + (2 * r) / k;
        const mid = Math.abs(xa - ax) < Math.abs(xb - ax) ? xb : xa;
        this.colBox(xa, Math.max(top(mid), spring + r * 0.3), z0, xb, y1, z1);
      }
    }
  }

  /** Wall in the XY plane pierced by a circle. Walkable through if the circle reaches the ground. */
  apertureWall(x0: number, x1: number, y0: number, y1: number, t: number, cx: number, cy: number, r: number, seg = 28) {
    const z0 = -t / 2, z1 = t / 2;
    this.box(x0, y0, z0, cx - r, y1, z1, FACE.PX);
    this.box(cx + r, y0, z0, x1, y1, z1, FACE.NX);
    const half = seg / 2;
    for (let i = 0; i < half; i++) {
      const a0 = Math.PI - (i / half) * Math.PI, a1 = Math.PI - ((i + 1) / half) * Math.PI;
      const xa = cx + Math.cos(a0) * r, xb = cx + Math.cos(a1) * r;
      const ha = Math.sin(a0) * r, hb = Math.sin(a1) * r;
      const ta = Math.min(y1, cy + ha), tb = Math.min(y1, cy + hb);
      const ba = Math.max(y0, cy - ha), bb = Math.max(y0, cy - hb);
      this.quad([xa, ta, z1], [xb, tb, z1], [xb, y1, z1], [xa, y1, z1]);
      this.quad([xb, tb, z0], [xa, ta, z0], [xa, y1, z0], [xb, y1, z0]);
      this.quad([xa, ta, z0], [xb, tb, z0], [xb, tb, z1], [xa, ta, z1]);
      if (ba > y0 || bb > y0) {
        this.quad([xa, y0, z1], [xb, y0, z1], [xb, bb, z1], [xa, ba, z1]);
        this.quad([xb, y0, z0], [xa, y0, z0], [xa, ba, z0], [xb, bb, z0]);
        this.quad([xa, ba, z1], [xb, bb, z1], [xb, bb, z0], [xa, ba, z0]);
      }
      if (this.solid) {
        this.colBox(xa, Math.max(ta, tb), z0, xb, y1 + 0.01, z1);
        if (Math.max(ba, bb) > y0) this.colBox(xa, y0 - 0.5, z0, xb, Math.min(ba, bb), z1);
      }
    }
    this.quad([cx - r, y1, z1], [cx + r, y1, z1], [cx + r, y1, z0], [cx - r, y1, z0]);
  }

  /** Upright ring in the XY plane with a rectangular section. Colliders only near the ground. */
  ring(cx: number, cy: number, r: number, w: number, d: number, seg = 48, gapFrom = 0, gapTo = 0) {
    const ro = r + w / 2, ri = r - w / 2, z0 = -d / 2, z1 = d / 2;
    for (let i = 0; i < seg; i++) {
      const t0 = i / seg, t1 = (i + 1) / seg;
      if (gapTo > gapFrom && t0 >= gapFrom && t0 < gapTo) continue;
      const a0 = t0 * Math.PI * 2, a1 = t1 * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p = (R: number, c: number, s: number, z: number) => [cx + c * R, cy + s * R, z];
      const u0 = a0 * r, u1 = a1 * r;
      this.quad(p(ri, c0, s0, z1), p(ro, c0, s0, z1), p(ro, c1, s1, z1), p(ri, c1, s1, z1), [0, u0, w, u0, w, u1, 0, u1]);
      this.quad(p(ro, c0, s0, z0), p(ri, c0, s0, z0), p(ri, c1, s1, z0), p(ro, c1, s1, z0), [0, u0, w, u0, w, u1, 0, u1]);
      this.quad(p(ro, c0, s0, z1), p(ro, c0, s0, z0), p(ro, c1, s1, z0), p(ro, c1, s1, z1), [0, u0, d, u0, d, u1, 0, u1]);
      this.quad(p(ri, c0, s0, z0), p(ri, c0, s0, z1), p(ri, c1, s1, z1), p(ri, c1, s1, z0), [0, u0, d, u0, d, u1, 0, u1]);
      if (gapTo > gapFrom && (Math.abs(t1 - gapFrom) < 1e-6 || Math.abs(t0 - gapTo) < 1e-6)) {
        const e = Math.abs(t0 - gapTo) < 1e-6;
        const c = e ? c0 : c1, s = e ? s0 : s1;
        if (e) this.quad(p(ri, c, s, z0), p(ro, c, s, z0), p(ro, c, s, z1), p(ri, c, s, z1));
        else this.quad(p(ri, c, s, z1), p(ro, c, s, z1), p(ro, c, s, z0), p(ri, c, s, z0));
      }
      if (this.solid) {
        const ys = [cy + s0 * ri, cy + s1 * ri, cy + s0 * ro, cy + s1 * ro];
        const xs = [cx + c0 * ri, cx + c1 * ri, cx + c0 * ro, cx + c1 * ro];
        this.colBox(Math.min(...xs), Math.min(...ys), z0, Math.max(...xs), Math.max(...ys), z1);
      }
    }
  }

  // --- colliders -------------------------------------------------------------------------------

  colBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const [cx, , cz] = this.world((x0 + x1) / 2, 0, (z0 + z1) / 2);
    this.colliders.push(COL_BOX, cx, this.f.y + (y0 + y1) / 2, cz, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2, this.f.s, this.f.c);
  }
  colCyl(x: number, y: number, z: number, r: number, h: number) {
    const [cx, , cz] = this.world(x, 0, z);
    this.colliders.push(COL_CYL, cx, this.f.y + y + h / 2, cz, r, h / 2, r, 0, 1);
  }
  /** Ramp rising along local +z. `thick` lets the player walk underneath thin flights. */
  colRamp(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, thick = 50) {
    const [cx, , cz] = this.world((x0 + x1) / 2, 0, (z0 + z1) / 2);
    // hz sign is free, so thickness travels in the unused type fraction.
    this.colliders.push(COL_RAMP + Math.min(0.99, thick / 100), cx, this.f.y + (y0 + y1) / 2, cz, Math.abs(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2, this.f.s, this.f.c);
  }

  get empty() {
    return this.vcount === 0;
  }
  get vertices() {
    return this.vcount;
  }

  finish(): GeometryData {
    const position = this.pos.done();
    const b = new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (let i = 0; i < position.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const v = position[i + k];
        if (v < b[k]) b[k] = v;
        if (v > b[k + 3]) b[k + 3] = v;
      }
    return {
      position,
      normal: this.nor.done(),
      uv: this.uv.done(),
      aux: this.aux.done(),
      color: this.col.done(),
      mat: this.mat.done(),
      index: this.idx.done(),
      bounds: b,
    };
  }
  finishColliders() {
    return new Float32Array(this.colliders);
  }
}

export { COL_STRIDE };
