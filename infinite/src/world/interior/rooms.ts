import type { InteriorData, LightInfo, Theme } from '../../core/types';
import { Rng } from '../../core/rng';
import { Builder, L, RGB } from '../arch/builder';
import type { Ctx } from '../arch/context';

/** Every doorway in every interior sits at this height; water, where there is any, lies at 0. */
export const LEVEL = 0.3;
export const WALL = 0.5;

export const DAYPANE = 22;

export type Side = 0 | 1 | 2 | 3; // S(-z) E(+x) N(+z) W(-x)

export interface Hole {
  /** Along the wall, measured from its start (see wallFrame). */
  a: number;
  b: number;
  y0: number;
  y1: number;
  kind: 'door' | 'window' | 'passage';
}

export interface Room {
  id: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  h: number;
  /** Floor drop below LEVEL. */
  sunk: number;
  holes: [Hole[], Hole[], Hole[], Hole[]];
  use: 'main' | 'side' | 'corridor';
}

export interface Look {
  wall: number;
  wallColor: RGB;
  floor: number;
  floorColor: RGB;
  floorGloss: number;
  ceil: number;
  ceilColor: RGB;
}

/** Small ways in which a second visit can differ from the first. */
export interface Variation {
  n: number;
  turn: number;
  skip: number;
  tint: number;
  lampOut: number;
  tree: boolean;
  redDoor: boolean;
  flip: boolean;
}

export interface IntCtx extends Ctx {
  beams: Builder;
  look: Look;
  theme: Theme;
  v: Variation;
  data: Pick<InteriorData, 'rooms'>;
}

export const roomW = (r: Room) => r.x1 - r.x0;
export const roomD = (r: Room) => r.z1 - r.z0;

/** Frame of a wall: origin at its left end seen from inside, +x along it, +z pointing into the room. */
export function wallFrame(r: Room, s: Side): { x: number; z: number; yaw: number; len: number } {
  switch (s) {
    case 0: return { x: r.x0, z: r.z0, yaw: 0, len: roomW(r) };
    case 1: return { x: r.x1, z: r.z0, yaw: -Math.PI / 2, len: roomD(r) };
    case 2: return { x: r.x1, z: r.z1, yaw: Math.PI, len: roomW(r) };
    default: return { x: r.x0, z: r.z1, yaw: Math.PI / 2, len: roomD(r) };
  }
}

export function onWall(b: Builder, r: Room, s: Side, fn: (len: number) => void) {
  const f = wallFrame(r, s);
  b.push(f.x, LEVEL, f.z, f.yaw);
  fn(f.len);
  b.pop();
}

/** Is a stretch of wall free of holes? */
export function wallFree(r: Room, s: Side, a: number, b: number, y1 = 99) {
  return !r.holes[s].some((h) => h.a < b && h.b > a && h.y0 < y1);
}

export function buildShell(c: IntCtx, r: Room) {
  const { b, look } = c;
  const H = r.h;
  b.room = r.id;
  b.sky = 1;
  b.baseY = LEVEL - r.sunk;
  b.ceilY = LEVEL + H;
  const fy = LEVEL - r.sunk;
  b.set(look.floor, look.floorColor, look.floorGloss);
  b.quad([r.x0, fy, r.z1], [r.x1, fy, r.z1], [r.x1, fy, r.z0], [r.x0, fy, r.z0]);
  b.colBox(r.x0 - WALL, fy - 0.6, r.z0 - WALL, r.x1 + WALL, fy, r.z1 + WALL);
  b.colBox(r.x0 - WALL, LEVEL + H, r.z0 - WALL, r.x1 + WALL, LEVEL + H + 0.6, r.z1 + WALL);
  for (let s = 0 as Side; s < 4; s = (s + 1) as Side) {
    onWall(b, r, s, (len) => {
      const holes = [...r.holes[s]].sort((p, q) => p.a - q.a);
      const lo = -r.sunk;
      b.set(look.wall, look.wallColor, 0.14);
      const face = (xa: number, xb: number, ya: number, yb: number, col = true) => {
        if (xb - xa < 0.001 || yb - ya < 0.001) return;
        b.quad([xa, ya, 0], [xb, ya, 0], [xb, yb, 0], [xa, yb, 0]);
        if (col) b.colBox(xa, ya, -WALL, xb, yb, 0);
      };
      let x = 0;
      for (const h of holes) {
        face(x, h.a, lo, H);
        face(h.a, h.b, lo, h.y0);
        face(h.a, h.b, h.y1, H);
        if (h.kind === 'door') {
          // Jambs, lintel and threshold fill half of the shared wall; the neighbour fills the rest.
          b.set(L.PANEL, [look.wallColor[0] * 0.7, look.wallColor[1] * 0.7, look.wallColor[2] * 0.7], 0.2);
          b.quad([h.a, h.y0, 0], [h.a, h.y0, -WALL], [h.a, h.y1, -WALL], [h.a, h.y1, 0].map((v) => v));
          b.quad([h.b, h.y0, -WALL], [h.b, h.y0, 0], [h.b, h.y1, 0], [h.b, h.y1, -WALL]);
          b.quad([h.a, h.y1, -WALL], [h.b, h.y1, -WALL], [h.b, h.y1, 0], [h.a, h.y1, 0]);
          b.quad([h.a, h.y0, 0], [h.b, h.y0, 0], [h.b, h.y0, -WALL], [h.a, h.y0, -WALL]);
          b.ghost(() => {
            b.box(h.a - 0.16, h.y0, 0, h.a, h.y1 + 0.16, 0.05);
            b.box(h.b, h.y0, 0, h.b + 0.16, h.y1 + 0.16, 0.05);
            b.box(h.a, h.y1, 0, h.b, h.y1 + 0.16, 0.05);
          });
          b.set(look.wall, look.wallColor, 0.14);
        } else if (h.kind === 'window') {
          const d = 0.45;
          b.quad([h.a, h.y0, 0], [h.a, h.y0, -d], [h.a, h.y1, -d], [h.a, h.y1, 0]);
          b.quad([h.b, h.y0, -d], [h.b, h.y0, 0], [h.b, h.y1, 0], [h.b, h.y1, -d]);
          b.quad([h.a, h.y1, -d], [h.b, h.y1, -d], [h.b, h.y1, 0], [h.a, h.y1, 0]);
          b.quad([h.a, h.y0, 0], [h.b, h.y0, 0], [h.b, h.y0, -d], [h.a, h.y0, -d]);
          b.colBox(h.a, h.y0, -d - 0.2, h.b, h.y1, -d);
          b.set(DAYPANE, [1, 1, 1], 0.2, 1);
          b.quad([h.a, h.y0, -d], [h.b, h.y0, -d], [h.b, h.y1, -d], [h.a, h.y1, -d], [0, 0, 1, 0, 1, 1, 0, 1]);
          b.ghost(() => {
            b.set(L.METAL, [0.1, 0.1, 0.1], 0.3);
            const w = h.b - h.a, n = Math.max(1, Math.round(w / 1.1)), m = Math.max(1, Math.round((h.y1 - h.y0) / 1.7));
            for (let i = 1; i < n; i++) { const xx = h.a + (w * i) / n; b.box(xx - 0.025, h.y0, -d, xx + 0.025, h.y1, -d + 0.07); }
            for (let i = 1; i < m; i++) { const yy = h.y0 + ((h.y1 - h.y0) * i) / m; b.box(h.a, yy - 0.025, -d, h.b, yy + 0.025, -d + 0.07); }
          });
          b.set(look.wall, look.wallColor, 0.14);
        }
        x = h.b;
      }
      face(x, len, lo, H);
    });
  }
  // Skirting ties walls to floor.
  b.ghost(() => {
    for (let s = 0 as Side; s < 4; s = (s + 1) as Side)
      onWall(b, r, s, (len) => {
        b.set(L.WOOD, [look.wallColor[0] * 0.45, look.wallColor[1] * 0.42, look.wallColor[2] * 0.4], 0.3);
        let x = 0;
        for (const h of [...r.holes[s]].filter((q) => q.y0 < 0.2).sort((p, q) => p.a - q.a)) {
          if (h.a > x) b.box(x, -r.sunk, 0, h.a - 0.16, 0.16 - r.sunk, 0.035);
          x = h.b + 0.16;
        }
        if (len > x) b.box(x, -r.sunk, 0, len, 0.16 - r.sunk, 0.035);
      });
  });
  c.data.rooms.push({ x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, y: LEVEL - r.sunk, h: H + r.sunk });
}

export function plainCeiling(c: IntCtx, r: Room, beams = 0) {
  const { b, look } = c;
  b.room = r.id;
  b.set(look.ceil, look.ceilColor, 0.1);
  const y = LEVEL + r.h;
  b.quad([r.x0, y, r.z0], [r.x1, y, r.z0], [r.x1, y, r.z1], [r.x0, y, r.z1]);
  if (beams > 0) {
    b.ghost(() => {
      const n = Math.max(2, Math.round(roomD(r) / beams));
      b.set(look.ceil, [look.ceilColor[0] * 0.85, look.ceilColor[1] * 0.85, look.ceilColor[2] * 0.85], 0.1);
      for (let i = 1; i < n; i++) {
        const z = r.z0 + (roomD(r) * i) / n;
        b.box(r.x0, y - 0.6, z - 0.22, r.x1, y, z + 0.22);
      }
    });
  }
}

/** Ceiling with a row of glowing roof lights. */
export function skylightCeiling(c: IntCtx, r: Room, axis: 'x' | 'z', width: number, count = 1) {
  const { b, look } = c;
  b.room = r.id;
  const y = LEVEL + r.h;
  const span = axis === 'z' ? roomW(r) : roomD(r);
  const cell = span / count;
  for (let i = 0; i < count; i++) {
    const c0 = (axis === 'z' ? r.x0 : r.z0) + i * cell;
    const a = c0 + (cell - width) / 2, e = a + width;
    const Q = (u0: number, u1: number, yy: number) =>
      axis === 'z'
        ? b.quad([u0, yy, r.z0], [u1, yy, r.z0], [u1, yy, r.z1], [u0, yy, r.z1])
        : b.quad([r.x0, yy, u0], [r.x1, yy, u0], [r.x1, yy, u1], [r.x0, yy, u1]);
    b.set(look.ceil, look.ceilColor, 0.1);
    Q(c0, a, y);
    Q(e, c0 + cell, y);
    b.set(DAYPANE, [1, 1, 1], 0.2, 1);
    Q(a, e, y + 1.2);
    b.ghost(() => {
      b.set(look.ceil, look.ceilColor, 0.1);
      const len = axis === 'z' ? roomD(r) : roomW(r);
      const n = Math.max(2, Math.round(len / 2.6));
      if (axis === 'z') {
        b.box(a - 0.1, y, r.z0, a, y + 1.2, r.z1);
        b.box(e, y, r.z0, e + 0.1, y + 1.2, r.z1);
        for (let k = 0; k <= n; k++) { const z = r.z0 + (len * k) / n; b.box(a, y - 0.05, z - 0.09, e, y + 1.1, z + 0.09); }
      } else {
        b.box(r.x0, y, a - 0.1, r.x1, y + 1.2, a);
        b.box(r.x0, y, e, r.x1, y + 1.2, e + 0.1);
        for (let k = 0; k <= n; k++) { const x = r.x0 + (len * k) / n; b.box(x - 0.09, y - 0.05, a, x + 0.09, y + 1.1, e); }
      }
    });
    // Light falls straight down from it.
    const mid = (a + e) / 2;
    const n = Math.max(1, Math.round((axis === 'z' ? roomD(r) : roomW(r)) / 13));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = axis === 'z' ? mid : r.x0 + roomW(r) * t, z = axis === 'z' ? r.z0 + roomD(r) * t : mid;
      dayLight(c, x, y - 1.4, z, r.id, 30, Math.max(18, r.h * 2.1));
    }
  }
}

export function dayLight(c: IntCtx, x: number, y: number, z: number, room: number, power: number, radius: number) {
  c.lights.push({ x, y, z, r: power, g: power, b: power, radius, room, mode: 3 });
}
export function lamp(c: IntCtx, x: number, y: number, z: number, room: number, power = 5, radius = 9, color: RGB = [1, 0.7, 0.4], mode = 0) {
  const l: LightInfo = { x, y, z, r: color[0] * power, g: color[1] * power, b: color[2] * power, radius, room, mode };
  c.lights.push(l);
}

/** Tall windows along one wall, with light shafts and patches of light on the floor. */
export function addWindows(r: Room, s: Side, w: number, gap: number, y0: number, y1: number, blocked: (a: number, b: number) => boolean) {
  const { len } = wallFrame(r, s);
  const n = Math.floor((len - gap) / (w + gap));
  const off = (len - n * w - (n - 1) * gap) / 2;
  for (let i = 0; i < n; i++) {
    const a = off + i * (w + gap);
    if (!wallFree(r, s, a - 0.4, a + w + 0.4) || blocked(a, a + w)) continue;
    r.holes[s].push({ a, b: a + w, y0, y1, kind: 'window' });
  }
}

export function windowLight(c: IntCtx, r: Room) {
  const { beams } = c;
  for (let s = 0 as Side; s < 4; s = (s + 1) as Side) {
    const wins = r.holes[s].filter((h) => h.kind === 'window');
    if (!wins.length) continue;
    const f = wallFrame(r, s);
    const depth = s % 2 ? roomW(r) : roomD(r);
    beams.push(f.x, LEVEL, f.z, f.yaw);
    for (const h of wins) {
      // Sunlight slants in at a fixed 38 degrees with a slight drift sideways.
      const k = 1.25, drift = 0.28;
      const reach = Math.min(depth - 0.3, h.y1 * k);
      const P = (x: number, y: number) => {
        const t = Math.min(reach / k, y + r.sunk);
        return [x + t * drift, y - t, t * k];
      };
      const q = (a: number[], b2: number[], c2: number[], d: number[], fade = 1) => {
        beams.set(L.FLAT, [fade, 0, 0], 0, 0);
        beams.quad(a, b2, c2, d, [0, 0, 1, 0, 1, 1, 0, 1]);
      };
      const A = [h.a, h.y1, -0.2], B = [h.b, h.y1, -0.2], C = [h.a, h.y0, -0.2], D = [h.b, h.y0, -0.2];
      q(A, B, P(h.b, h.y1), P(h.a, h.y1), 0.6);
      q(C, D, P(h.b, h.y0), P(h.a, h.y0), 0.6);
      q(A, C, P(h.a, h.y0), P(h.a, h.y1), 0.6);
      q(B, D, P(h.b, h.y0), P(h.b, h.y1), 0.6);
      // Patch on the floor, divided like the window.
      const n = Math.max(1, Math.round((h.b - h.a) / 1.1)), m = Math.max(1, Math.round((h.y1 - h.y0) / 1.7));
      for (let i = 0; i < n; i++)
        for (let j = 0; j < m; j++) {
          const xa = h.a + ((h.b - h.a) * (i + 0.04)) / n, xb = h.a + ((h.b - h.a) * (i + 0.96)) / n;
          const ya = h.y0 + ((h.y1 - h.y0) * (j + 0.03)) / m, yb = h.y0 + ((h.y1 - h.y0) * (j + 0.97)) / m;
          if ((yb + r.sunk) * k > depth - 0.2) continue;
          const F = (x: number, y: number) => [x + (y + r.sunk) * drift, 0.02 - r.sunk, (y + r.sunk) * k];
          beams.set(L.FLAT, [0, 1, 0], 0, 0);
          beams.quad(F(xa, yb), F(xb, yb), F(xb, ya), F(xa, ya), [0, 0, 1, 0, 1, 1, 0, 1]);
        }
    }
    beams.pop();
    const groups = Math.max(1, Math.round(wins.length / 2));
    for (let g = 0; g < groups; g++) {
      const hs = wins.slice(Math.floor((g * wins.length) / groups), Math.floor(((g + 1) * wins.length) / groups));
      const mx = hs.reduce((t, h) => t + (h.a + h.b) / 2, 0) / hs.length;
      const [wx, , wz] = new FrameProbe(f).at(mx, 2.2);
      dayLight(c, wx, LEVEL + (hs[0].y0 + hs[0].y1) / 2, wz, r.id, 15 + 5 * hs.length, 17);
    }
  }
}

class FrameProbe {
  constructor(private f: { x: number; z: number; yaw: number }) {}
  at(x: number, z: number): [number, number, number] {
    const s = Math.sin(this.f.yaw), c = Math.cos(this.f.yaw);
    return [this.f.x + x * c + z * s, 0, this.f.z - x * s + z * c];
  }
}

export function makeVariation(seed: number, n: number): Variation {
  const r = new Rng(seed ^ (n * 7919));
  return {
    n,
    turn: n === 0 ? 0 : n === 1 ? r.pick([0, Math.PI, 0.5]) : Math.PI,
    skip: n === 0 ? 0 : Math.min(0.5, 0.12 * n),
    tint: n === 0 ? 0 : Math.min(1, 0.25 * n),
    lampOut: n === 0 ? 0 : Math.min(0.6, 0.2 * n),
    tree: n >= 2,
    redDoor: n >= 1,
    flip: n % 2 === 1 && n > 2,
  };
}
