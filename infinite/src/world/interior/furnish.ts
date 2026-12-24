import { Rng } from '../../core/rng';
import type { ObjectKind } from '../../core/types';
import { Builder, FACE, L, RGB } from '../arch/builder';
import { addEmitter, addObject, addTree, PAL, TREE, tint } from '../arch/context';
import { planter, shrub } from '../arch/props';
import { dayLight, IntCtx, lamp, LEVEL, onWall, plainCeiling, Room, roomD, roomW, Side, skylightCeiling, wallFree } from './rooms';

const cx = (r: Room) => (r.x0 + r.x1) / 2;
const cz = (r: Room) => (r.z0 + r.z1) / 2;

function obj(c: IntCtx, key: string, kind: ObjectKind, x: number, y: number, z: number, yaw: number, seed: number) {
  addObject(c, key, kind, x, LEVEL + y, z, yaw + (kind === 'chair' ? c.v.turn : 0), Math.floor(seed * 1e9));
}

/** Bookcase against a wall, in the wall frame. */
function shelf(b: Builder, a: number, e: number, h: number, d = 0.42) {
  b.set(L.WOOD, [0.3, 0.19, 0.12], 0.3);
  b.box(a, 0, 0, a + 0.06, h, d);
  b.box(e - 0.06, 0, 0, e, h, d);
  b.box(a, h, 0, e, h + 0.12, d + 0.05);
  b.colBox(a, 0, 0, e, h, d);
  b.ghost(() => {
    const n = Math.round(h / 0.4);
    for (let i = 0; i <= n; i++) b.box(a + 0.06, (i * (h - 0.05)) / n, 0.02, e - 0.06, (i * (h - 0.05)) / n + 0.035, d);
    b.set(L.BOOKS, [1, 1, 1], 0.2);
    b.quad([a + 0.06, 0, d - 0.1], [e - 0.06, 0, d - 0.1], [e - 0.06, h, d - 0.1], [a + 0.06, h, d - 0.1], [0, 0, e - a, 0, e - a, n * 0.4, 0, n * 0.4]);
  });
}

/** Freestanding double-sided bookcase centred on the frame, running along z. */
function stack(b: Builder, len: number, h: number) {
  for (const s of [0, 1]) {
    b.push(0, 0, 0, s ? Math.PI / 2 : -Math.PI / 2);
    b.push(-len / 2, 0, 0, 0);
    shelf(b, 0, len, h, 0.36);
    b.pop();
    b.pop();
  }
  b.set(L.WOOD, [0.27, 0.17, 0.11], 0.3);
  b.box(-0.4, 0, -len / 2 - 0.05, 0.4, h + 0.14, -len / 2);
  b.box(-0.4, 0, len / 2, 0.4, h + 0.14, len / 2 + 0.05);
}

function table(b: Builder, x: number, z: number, w: number, d: number, col: RGB = [0.36, 0.22, 0.14]) {
  b.set(L.WOOD, col, 0.45);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.ghost(() => b.block(x + sx * (w / 2 - 0.1), LEVEL, z + sz * (d / 2 - 0.1), 0.08, 0.74, 0.08));
  b.box(x - w / 2, LEVEL + 0.74, z - d / 2, x + w / 2, LEVEL + 0.8, z + d / 2);
  b.colBox(x - w / 2, LEVEL, z - d / 2, x + w / 2, LEVEL + 0.74, z + d / 2);
}

function deskLamp(c: IntCtx, x: number, y: number, z: number, room: number, on: boolean) {
  const { b } = c;
  b.ghost(() => {
    b.set(L.METAL, PAL.brass, 0.7);
    b.cyl(x, LEVEL + y, z, 0.09, 0.07, 0.03, 10);
    b.bar([x, LEVEL + y, z], [x, LEVEL + y + 0.4, z], 0.02);
    b.set(L.FLAT, on ? [0.42, 0.75, 0.45] : [0.05, 0.12, 0.08], 0.6, on ? 0.45 : 0);
    b.box(x - 0.17, LEVEL + y + 0.36, z - 0.06, x + 0.17, LEVEL + y + 0.45, z + 0.06);
  });
  if (on) lamp(c, x, LEVEL + y + 0.32, z, room, 1.7, 5, [1, 0.8, 0.45]);
}

function pendant(c: IntCtx, x: number, z: number, y: number, top: number, room: number, on = true, power = 7) {
  const { b } = c;
  b.ghost(() => {
    b.set(L.METAL, PAL.dark, 0.3);
    b.bar([x, y + 0.3, z], [x, top, z], 0.025);
    b.cyl(x, y + 0.12, z, 0.34, 0.1, 0.24, 14);
    b.set(L.FLAT, on ? [1, 0.82, 0.55] : [0.2, 0.2, 0.2], 0.3, on ? 0.9 : 0);
    b.sphere(x, y + 0.08, z, 0.15, 12);
  });
  if (on) lamp(c, x, y, z, room, power, 12);
}

/** Abstract picture in the wall frame. */
function picture(b: Builder, x: number, y: number, w: number, h: number, rng: Rng, flip = false) {
  b.ghost(() => {
    b.set(L.WOOD, rng.chance(0.5) ? [0.12, 0.1, 0.09] : [0.55, 0.42, 0.24], 0.4);
    b.box(x - w / 2 - 0.07, y - 0.07, 0, x + w / 2 + 0.07, y + h + 0.07, 0.05);
    const pal: RGB[] = [[0.75, 0.7, 0.6], [0.55, 0.1, 0.06], [0.12, 0.17, 0.2], [0.66, 0.5, 0.33], [0.32, 0.38, 0.36]];
    const horizon = rng.float(0.25, 0.6);
    const q = (x0: number, y0: number, x1: number, y1: number, c: RGB, z: number) => {
      if (flip) { const t = x0; x0 = 1 - x1; x1 = 1 - t; }
      b.set(L.FLAT, c, 0.3);
      const X = (u: number) => x - w / 2 + u * w, Y = (v: number) => y + v * h;
      b.quad([X(x0), Y(y0), z], [X(x1), Y(y0), z], [X(x1), Y(y1), z], [X(x0), Y(y1), z]);
    };
    // Always the same picture: a horizon, something standing on it, and a red shape.
    q(0, 0, 1, 1, pal[0], 0.055);
    q(0, 0, 1, horizon, rng.pick([pal[2], pal[4], pal[3]]), 0.058);
    const n = rng.int(1, 3);
    for (let i = 0; i < n; i++) { const u = rng.float(0.1, 0.8); q(u, horizon - 0.02, u + rng.float(0.04, 0.16), horizon + rng.float(0.1, 0.38), rng.pick([pal[2], pal[4]]), 0.061); }
    const u = rng.float(0.1, 0.8);
    q(u, horizon - 0.04, u + 0.05, horizon + 0.09, pal[1], 0.064);
  });
}

function sculpture(b: Builder, x: number, z: number, rng: Rng, turn: number) {
  b.push(x, LEVEL, z, rng.float(0, 6) + turn);
  b.set(L.PLASTER, PAL.white, 0.15);
  b.block(0, 0, 0, 1.1, 0.9, 1.1);
  const k = rng.int(0, 4);
  b.ghost(() => {
    b.set(rng.chance(0.4) ? L.MARBLE : L.RAW, rng.pick([[0.1, 0.1, 0.11], [0.7, 0.67, 0.62], PAL.vermilion] as RGB[]), 0.6);
    if (k === 0) b.sphere(0, 1.35, 0, 0.45, 22);
    else if (k === 1) { b.push(0, 1.65, 0); b.ring(0, 0, 0.55, 0.2, 0.25, 28); b.pop(); }
    else if (k === 2) for (let i = 0; i < 5; i++) { b.push(0, 0.9 + i * 0.26, 0, i * 0.35); b.block(0, 0, 0, 0.6 - i * 0.05, 0.26, 0.6 - i * 0.05, 0); b.pop(); }
    else if (k === 3) { b.push(0, 0.9, 0); b.archWall(-0.45, 0.45, 0, 1.2, 0.3, 0, 0.26, 0.5); b.pop(); }
    else b.taper(0, 0.9, 0, 0.5, 1.5, 0.5, 0.12, 0.12);
  });
  b.pop();
}

/** Gallery along a long wall with its own stair. `s` is 1 or 3. */
function mezzanine(c: IntCtx, r: Room, s: Side, y: number, d = 2.9) {
  const { b, look } = c;
  onWall(b, r, s, (len) => {
    const stairLen = Math.ceil(y / 0.18) * 0.29;
    b.set(L.RAW, look.ceilColor, 0.12);
    b.box(0, y - 0.32, 0, len, y, d);
    b.set(look.wall === L.PLASTER ? L.WOOD : look.wall, look.wallColor, 0.2);
    b.ghost(() => {
      b.box(0, y, d - 0.12, len - 1.8, y + 0.98, d);
    });
    b.colBox(0, y, d - 0.12, len - 1.8, y + 0.98, d);
    const n = Math.max(2, Math.round(len / 5.4));
    for (let i = 0; i <= n; i++) {
      const x = 0.3 + ((len - 0.6) * i) / n;
      if (wallFree(r, s, x - 0.6, x + 0.6, 3)) b.block(x, -r.sunk, d - 0.3, 0.34, y - 0.32 + r.sunk, 0.34);
    }
    // Stair rises parallel to the wall, just beyond the edge.
    const steps = Math.ceil(y / 0.18);
    b.push(len - 1.8 - stairLen, 0, d + 0.85, Math.PI / 2);
    b.set(L.RAW, look.ceilColor, 0.15);
    b.stairs(0, -r.sunk, 0, 1.5, steps, (y + r.sunk) / steps, 0.29, 0, 0.2);
    b.pop();
    b.set(L.RAW, look.ceilColor, 0.12);
    b.box(len - 1.8, y - 0.32, d, len, y, d + 1.7);
  });
}

export function furnishMain(c: IntCtx, r: Room, rng: Rng) {
  const { b, v, theme } = c;
  b.room = r.id;
  b.baseY = LEVEL - r.sunk;
  b.ceilY = LEVEL + r.h;
  const W = roomW(r), D = roomD(r), X = cx(r), Z = cz(r);

  switch (theme) {
    case 'library': {
      plainCeiling(c, r, 4.2);
      const my = 4.4;
      mezzanine(c, r, 1, my);
      mezzanine(c, r, 3, my);
      for (const s of [1, 3] as Side[])
        onWall(b, r, s, (len) => {
          for (let a = 0.6; a + 2.6 < len; a += 2.8) {
            if (wallFree(r, s, a - 0.1, a + 2.7, 3.6)) shelf(b, a, a + 2.6, 3.4);
            if (wallFree(r, s, a - 0.1, a + 2.7, 99)) { b.push(0, my, 0); shelf(b, a, a + 2.6, 3); b.pop(); }
          }
        });
      const rows = Math.floor((D - 14) / 3.4);
      for (let i = 0; i < rows; i++) {
        const z = r.z0 + 7 + i * 3.4;
        for (const sx of [-1, 1]) {
          if (rng.chance(0.08)) continue;
          b.push(X + sx * (W * 0.5 - 6.4), LEVEL, z, Math.PI / 2);
          stack(b, Math.min(4.2, W / 2 - 7.4), 2.7);
          b.pop();
        }
      }
      for (let i = 0; i < Math.floor((D - 12) / 4.6); i++) {
        const z = r.z0 + 7.5 + i * 4.6;
        table(b, X, z, 1.5, 3);
        for (const dz of [-0.8, 0.8]) deskLamp(c, X, 0.8, z + dz, r.id, !rng.chance(0.12 + v.lampOut));
        for (const [sx, dz] of [[-1, -0.7], [-1, 0.8], [1, -0.8], [1, 0.7]]) {
          const keep = !rng.chance(0.14), s = rng.next();
          if (keep && !rng.chance(v.skip)) obj(c, `ch${i}${sx}${dz}`, 'chair', X + sx * 1.15, 0, z + dz, sx > 0 ? Math.PI / 2 : -Math.PI / 2, s);
        }
        if (rng.chance(0.5)) b.ghost(() => { b.set(L.CARPET, tint(rng, [0.35, 0.1, 0.08], 0.3), 0.3); b.block(X + rng.float(-0.4, 0.4), LEVEL + 0.8, z + rng.float(-1, 1), 0.22, 0.05, 0.3); });
      }
      for (let i = 0; i < 3; i++) pendant(c, X, r.z0 + (D * (i + 0.5)) / 3, LEVEL + 5.6, LEVEL + r.h, r.id, !rng.chance(v.lampOut), 12);
      obj(c, 'book', 'book', X - 2.6, 0, r.z1 - 5, 0.3, rng.next());
      obj(c, 'note', 'note', X + 2.8, 0, r.z0 + 5, 0.3, rng.next());
      break;
    }
    case 'museum': {
      skylightCeiling(c, r, 'z', 3, 2);
      const n = Math.floor(D / 7);
      for (let i = 0; i < n; i++)
        for (const sx of [-1, 1]) if (!rng.chance(0.18)) sculpture(b, X + sx * W * 0.22, r.z0 + 5 + i * 7, rng, v.turn);
      for (const s of [0, 1, 2, 3] as Side[])
        onWall(b, r, s, (len) => {
          for (let a = 3; a < len - 2; a += 5.5) {
            const w = rng.float(1.6, 3), h = rng.float(1.2, 2.2);
            const pr = rng.fork(a * 10 + s);
            if (wallFree(r, s, a - w / 2 - 0.4, a + w / 2 + 0.4)) picture(b, a, 1.3, w, h, pr, v.n > 0 && pr.chance(0.5));
          }
        });
      for (let i = 0; i < 2; i++) obj(c, 'bench' + i, 'bench', X, 0, r.z0 + D * (0.33 + i * 0.33), Math.PI / 2 + v.turn, 0.300000003 * (i + 1));
      obj(c, 'photo', 'photo', X + W * 0.4, 0, r.z1 - 2, 0, rng.next());
      break;
    }
    case 'hotel': {
      plainCeiling(c, r, 5);
      b.ghost(() => {
        b.set(L.CARPET, [0.5, 0.09, 0.06], 0.05);
        b.box(X - 2.2, LEVEL, r.z0 + 0.2, X + 2.2, LEVEL + 0.015, r.z1 - 0.2, FACE.NY);
        b.box(X - W * 0.42, LEVEL, Z - 3.4, X + W * 0.42, LEVEL + 0.013, Z + 3.4, FACE.NY);
      });
      for (const sx of [-1, 1])
        for (let i = 0; i < Math.floor(D / 5.5); i++) {
          const z = r.z0 + 3.4 + i * 5.5;
          b.set(L.WOOD, [0.34, 0.2, 0.13], 0.4);
          b.block(X + sx * W * 0.25, LEVEL, z, 0.75, r.h, 0.75, FACE.NY | FACE.PY);
          b.ghost(() => { b.set(L.METAL, PAL.brass, 0.75); b.block(X + sx * W * 0.25, LEVEL, z, 0.82, 0.22, 0.82); b.block(X + sx * W * 0.25, LEVEL + r.h - 0.3, z, 0.95, 0.3, 0.95); });
          const on = !rng.chance(0.08 + v.lampOut);
          b.ghost(() => { b.set(L.FLAT, on ? [1, 0.78, 0.48] : [0.25, 0.22, 0.2], 0.3, on ? 0.7 : 0); b.block(X + sx * (W * 0.25 - 0.46), LEVEL + 2.1, z, 0.14, 0.5, 0.26, 0); });
          if (on) lamp(c, X + sx * (W * 0.25 - 1), LEVEL + 2.5, z, r.id, 4.4, 9.5);
        }
      // Reception desk with a clock and a wall of keys.
      onWall(b, r, 3, (len) => {
        const m = len / 2;
        b.set(L.WOOD, [0.3, 0.16, 0.1], 0.5);
        b.box(m - 3.4, 0, 2.2, m + 3.4, 1.1, 2.9);
        b.set(L.MARBLE, [0.16, 0.15, 0.15], 0.8);
        b.box(m - 3.5, 1.1, 2.1, m + 3.5, 1.17, 3);
        if (wallFree(r, 3, m - 3, m + 3)) {
          b.ghost(() => {
            b.set(L.WOOD, [0.26, 0.15, 0.1], 0.35);
            b.box(m - 2.6, 1, 0, m + 2.6, 2.9, 0.18);
            for (let i = 0; i < 12; i++) for (let k = 0; k < 5; k++) {
              b.set(L.FLAT, [0.05, 0.035, 0.03], 0.1);
              b.box(m - 2.45 + i * 0.41, 1.12 + k * 0.35, 0.17, m - 2.1 + i * 0.41, 1.4 + k * 0.35, 0.185);
              if (rng.chance(0.75)) { b.set(L.METAL, PAL.brass, 0.8); b.box(m - 2.3 + i * 0.41, 1.16 + k * 0.35, 0.185, m - 2.24 + i * 0.41, 1.32 + k * 0.35, 0.2); }
            }
          });
        }
      });
      for (let i = 0; i < 3; i++) {
        const z = r.z0 + D * (0.25 + i * 0.25);
        if (Math.abs(z - Z) < 2.5) continue;
        const x = X + W * 0.38;
        for (const d of [-1.3, 1.3]) {
          if (rng.chance(v.skip)) continue;
          b.push(x, LEVEL, z + d, (d < 0 ? 0 : Math.PI) + v.turn * 0.5);
          b.set(L.CARPET, tint(rng, [0.2, 0.26, 0.26], 0.1), 0.15);
          b.box(-0.5, 0.12, -0.45, 0.5, 0.45, 0.45);
          b.box(-0.5, 0.45, -0.5, 0.5, 1.0, -0.28);
          b.box(-0.62, 0.12, -0.5, -0.46, 0.66, 0.45);
          b.box(0.46, 0.12, -0.5, 0.62, 0.66, 0.45);
          b.pop();
        }
        table(b, x, z, 0.8, 0.8, [0.25, 0.15, 0.1]);
      }
      obj(c, 'clock', 'clock', X, 0, Z + 5, 0, rng.next());
      obj(c, 'suit', 'suitcase', X - W * 0.18, 0, Z + 4.2, 0.4, rng.next());
      if (!rng.chance(0.4)) obj(c, 'phone', 'phone', r.x1 - 1.3, 0, r.z0 + 2.4, -Math.PI / 2, rng.next());
      break;
    }
    case 'hall': {
      skylightCeiling(c, r, 'z', 4.4, 1);
      const n = Math.floor(D / 8);
      for (const sx of [-1, 1])
        for (let i = 0; i <= n; i++) {
          const z = r.z0 + 1.2 + ((D - 2.4) * i) / n;
          b.set(L.BOARD, tint(rng, PAL.concrete[1], 0.04), 0.13);
          b.taper(X + sx * W * 0.32, LEVEL, z, 1.5, r.h - 1.4, 1.5, 1.1, 1.1);
          b.ghost(() => b.box(sx > 0 ? X + W * 0.32 - 2.2 : r.x0, LEVEL + r.h - 1.6, z - 0.4, sx > 0 ? r.x1 : X - W * 0.32 + 2.2, LEVEL + r.h, z + 0.4));
        }
      mezzanine(c, r, 1, 5.4, 3.2);
      // Dormant machines.
      for (let i = 0; i < Math.floor(D / 15); i++) {
        const z = r.z0 + 11 + i * 14;
        b.set(L.RAW, PAL.concrete[3], 0.12);
        b.box(X - 2.8, LEVEL, z - 3.4, X + 2.8, LEVEL + 0.5, z + 3.4);
        b.ghost(() => {
          b.set(L.METAL, i % 2 === (v.flip ? 1 : 0) ? [0.42, 0.1, 0.07] : [0.2, 0.29, 0.29], 0.5);
          const seg = 20, R = 1.9;
          for (let k = 0; k < seg; k++) {
            const a0 = (k / seg) * Math.PI, a1 = ((k + 1) / seg) * Math.PI;
            const P = (a: number, zz: number, rr = R) => [X + Math.cos(a) * rr, LEVEL + 0.5 + Math.sin(a) * rr, zz];
            b.quad(P(a0, z + 2.6), P(a0, z - 2.6), P(a1, z - 2.6), P(a1, z + 2.6));
            b.quad([X, LEVEL + 0.5, z + 2.6], P(a0, z + 2.6), P(a1, z + 2.6), [X, LEVEL + 0.5, z + 2.6]);
            b.quad([X, LEVEL + 0.5, z - 2.6], P(a1, z - 2.6), P(a0, z - 2.6), [X, LEVEL + 0.5, z - 2.6]);
            for (const q of [-1.8, 0, 1.8]) b.quad(P(a0, z + q + 0.15, R + 0.12), P(a0, z + q - 0.15, R + 0.12), P(a1, z + q - 0.15, R + 0.12), P(a1, z + q + 0.15, R + 0.12));
          }
        });
        b.colBox(X - 1.9, LEVEL, z - 2.6, X + 1.9, LEVEL + 2.2, z + 2.6);
        addEmitter(c, 'vent', X, LEVEL + 2, z);
      }
      for (let i = 0; i < 3; i++) pendant(c, X - W * 0.4, r.z0 + (D * (i + 0.5)) / 3, LEVEL + 4.2, LEVEL + r.h, r.id, !rng.chance(0.2 + v.lampOut), 9);
      obj(c, 'chair', 'chair', X + W * 0.22, 0, r.z0 + 5, 0.4, rng.next());
      obj(c, 'note', 'note', X - W * 0.2, 0, r.z1 - 6, 0.4, rng.next());
      break;
    }
    case 'cistern': {
      plainCeiling(c, r);
      const nx = Math.max(3, Math.round(W / 6)), nz = Math.max(4, Math.round(D / 6));
      const sx = W / nx, sz = D / nz;
      const spring = 3.6, fy = LEVEL - r.sunk;
      for (let k = 1; k < nz; k++) {
        const z = r.z0 + k * sz;
        for (let i = 0; i < nx; i++) {
          const x0 = r.x0 + i * sx;
          b.push(x0 + sx / 2, LEVEL, z);
          b.ghost(() => {
            // Arch between two columns, drawn without its legs.
            const R = sx / 2 - 0.45, seg = 10, t = 0.35;
            b.set(L.BRICK, tint(rng, [0.55, 0.46, 0.38], 0.05), 0.15);
            for (let q = 0; q < seg; q++) {
              const a0 = Math.PI - (q / seg) * Math.PI, a1 = Math.PI - ((q + 1) / seg) * Math.PI;
              const xa = Math.cos(a0) * R, xb = Math.cos(a1) * R, ya = spring + Math.sin(a0) * R, yb = spring + Math.sin(a1) * R;
              b.quad([xa, ya, t], [xb, yb, t], [xb, r.h, t], [xa, r.h, t]);
              b.quad([xb, yb, -t], [xa, ya, -t], [xa, r.h, -t], [xb, r.h, -t]);
              b.quad([xa, ya, -t], [xb, yb, -t], [xb, yb, t], [xa, ya, t]);
            }
            b.box(-sx / 2, spring, -t, -R, r.h, t, FACE.PY);
            b.box(R, spring, -t, sx / 2, r.h, t, FACE.PY);
          });
          b.pop();
          if (i > 0) {
            b.set(L.RAW, tint(rng, [0.6, 0.55, 0.48], 0.05), 0.2);
            b.cyl(x0, fy, z, 0.42, 0.38, spring + r.sunk, 14, false);
            b.ghost(() => { b.taper(x0, LEVEL + spring - 0.5, z, 0.8, 0.5, 0.75, 1.0, 0.8); b.block(x0, fy, z, 1.2, r.sunk + 0.12, 1.2); });
          }
        }
      }
      // Dry walkway along the walls and one causeway through the middle.
      b.set(L.PAVING, [0.52, 0.48, 0.43], 0.35);
      const w = 2.2;
      b.box(r.x0, fy, r.z0, r.x1, LEVEL, r.z0 + w);
      b.box(r.x0, fy, r.z1 - w, r.x1, LEVEL, r.z1);
      b.box(r.x0, fy, r.z0 + w, r.x0 + w, LEVEL, r.z1 - w);
      b.box(r.x1 - w, fy, r.z0 + w, r.x1, LEVEL, r.z1 - w);
      b.box(X - 0.9 - sx * (v.flip ? 1 : 0), fy, r.z0 + w, X + 0.9 - sx * (v.flip ? 1 : 0), LEVEL - 0.14, r.z1 - w);
      for (let i = 0; i < 5; i++) {
        const x = r.x0 + sx * rng.int(1, nx - 1), z = r.z0 + sz * (rng.int(0, nz - 1) + 0.5);
        const on = !rng.chance(v.lampOut);
        b.ghost(() => { b.set(L.METAL, PAL.dark, 0.4); b.bar([x, LEVEL + 3, z], [x, LEVEL + r.h, z], 0.02); b.set(L.FLAT, [1, 0.72, 0.4], 0.2, on ? 0.95 : 0); b.sphere(x, LEVEL + 2.9, z, 0.17, 12); });
        if (on) lamp(c, x, LEVEL + 2.7, z, r.id, 9, 13, [1, 0.62, 0.32]);
      }
      // One opening to the sky.
      const ox = X + sx * 0.5, oz = Z + (nz % 2 ? 0 : sz / 2);
      b.ghost(() => { b.set(22, [1, 1, 1], 0.2, 1); b.push(ox, LEVEL + r.h - 0.02, oz); b.disc(0, 0, 0, 1.25, 24, false); b.pop(); });
      dayLight(c, ox, LEVEL + r.h - 2, oz, r.id, 26, 18);
      const bm = c.beams;
      bm.set(L.FLAT, [0.75, 0, 0], 0, 0);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * 6.2832, e = ((i + 1) / 16) * 6.2832;
        bm.quad([ox + Math.sin(a) * 1.2, LEVEL + r.h, oz + Math.cos(a) * 1.2], [ox + Math.sin(e) * 1.2, LEVEL + r.h, oz + Math.cos(e) * 1.2], [ox + Math.sin(e) * 1.7, 0, oz + Math.cos(e) * 1.7], [ox + Math.sin(a) * 1.7, 0, oz + Math.cos(a) * 1.7], [0, 0, 1, 0, 1, 1, 0, 1]);
      }
      addEmitter(c, 'drip', ox, 0, oz);
      addEmitter(c, 'water', r.x0 + 4, 0, r.z1 - 6);
      obj(c, 'chair', 'chair', X, -0.14, Z, 0, rng.next());
      obj(c, 'umb', 'umbrella', r.x1 - 1.2, 0, r.z0 + D * 0.7, 0.4, rng.next());
      break;
    }
    case 'conservatory': {
      skylightCeiling(c, r, 'x', roomD(r) / 5, 3);
      b.set(L.PAVING, [0.6, 0.57, 0.5], 0.3);
      const nz = Math.max(2, Math.floor((D - 8) / 8));
      for (let i = 0; i < nz; i++)
        for (const sx of [-1, 1]) {
          const x = X + sx * W * 0.27, z = r.z0 + 7 + i * 8;
          planter(b, x, LEVEL, z, W * 0.24, 5.4, 0.5);
          addTree(c, rng, x, z, v.n > 1 ? TREE.WHITE : rng.chance(0.75) ? TREE.RED : TREE.OLIVE, rng.float(0.55, 0.8), LEVEL + 0.5);
          for (let k = 0; k < 5; k++) shrub(b, x + rng.float(-W * 0.09, W * 0.09), LEVEL + 0.5, z + rng.float(-2.2, 2.2), rng.float(0.35, 0.65), rng, rng.chance(0.4));
        }
      for (let i = 0; i < nz; i++) if (!rng.chance(0.3 + v.skip)) obj(c, 'bench' + i, 'bench', X - 1.6, 0, r.z0 + 7 + i * 8, -Math.PI / 2 + v.turn, rng.next());
      obj(c, 'shoes', 'shoes', X + 1.2, 0, r.z1 - 4, 2.2, rng.next());
      obj(c, 'note', 'note', X + 2, 0, r.z0 + 4, 0.2, rng.next());
      addEmitter(c, 'leaves', X, LEVEL + 4, Z);
      addEmitter(c, 'drip', X + 3, LEVEL, Z);
      break;
    }
    case 'stairwell': {
      plainCeiling(c, r);
      // The climb itself is built by the generator; here is only what stands at the bottom.
      b.ghost(() => { b.set(22, [1, 1, 1], 0.2, 1); b.push(X, LEVEL + r.h - 0.02, Z); b.disc(0, 0, 0, 2.2, 28, false); b.pop(); });
      dayLight(c, X, LEVEL + r.h - 3, Z, r.id, 60, 34);
      dayLight(c, X, LEVEL + r.h * 0.4, Z, r.id, 14, 24);
      const bm = c.beams;
      bm.set(L.FLAT, [0.8, 0, 0], 0, 0);
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * 6.2832, e = ((i + 1) / 18) * 6.2832;
        bm.quad([X + Math.sin(a) * 2.1, LEVEL + r.h, Z + Math.cos(a) * 2.1], [X + Math.sin(e) * 2.1, LEVEL + r.h, Z + Math.cos(e) * 2.1], [X + Math.sin(e) * 2.7, LEVEL, Z + Math.cos(e) * 2.7], [X + Math.sin(a) * 2.7, LEVEL, Z + Math.cos(a) * 2.7], [0, 0, 1, 0, 1, 1, 0, 1]);
      }
      if (v.tree) { planter(b, X, LEVEL, Z, 3, 3, 0.5); addTree(c, rng, X, Z, TREE.RED, 0.9, LEVEL + 0.4); }
      else obj(c, 'center', rng.pick(['orb', 'chair', 'mirror'] as const), X, 0, Z, rng.float(0, 6), rng.next());
      break;
    }
  }

  if (v.tree && theme !== 'conservatory' && theme !== 'stairwell' && theme !== 'cistern') {
    // It has clearly been growing here for decades.
    const tx = X + W * 0.12, tz = Z + D * 0.12;
    b.set(L.SOIL, [0.7, 0.65, 0.6], 0.05);
    b.taper(tx, LEVEL, tz, 3, 0.35, 3, 1.6, 1.6);
    addTree(c, rng, tx, tz, TREE.RED, Math.min(1.1, r.h / 10), LEVEL + 0.2);
  }
  if (v.redDoor) obj(c, 'red', 'reddoor', X - W * 0.34, 0, r.z1 - 1.2, 0, rng.next());
}

export function furnishSide(c: IntCtx, r: Room, rng: Rng) {
  const { b, v, theme } = c;
  b.room = r.id;
  b.baseY = LEVEL;
  b.ceilY = LEVEL + r.h;
  const W = roomW(r), D = roomD(r), X = cx(r), Z = cz(r);
  const long = W > D;

  if (r.use === 'corridor') {
    plainCeiling(c, r);
    const len = Math.max(W, D);
    const n = Math.max(2, Math.floor(len / 6));
    b.ghost(() => {
      b.set(L.CARPET, theme === 'hotel' ? [0.5, 0.09, 0.06] : [0.3, 0.29, 0.27], 0.05);
      if (long) b.box(r.x0 + 0.1, LEVEL, Z - 0.7, r.x1 - 0.1, LEVEL + 0.014, Z + 0.7, FACE.NY);
      else b.box(X - 0.7, LEVEL, r.z0 + 0.1, X + 0.7, LEVEL + 0.014, r.z1 - 0.1, FACE.NY);
    });
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = long ? r.x0 + W * t : X, z = long ? Z : r.z0 + D * t;
      const on = !rng.chance(0.1 + v.lampOut);
      b.ghost(() => { b.set(L.FLAT, on ? [1, 0.82, 0.56] : [0.3, 0.3, 0.3], 0.3, on ? 0.8 : 0); b.cyl(x, LEVEL + r.h - 0.12, z, 0.22, 0.22, 0.1, 14, false); b.disc(x, LEVEL + r.h - 0.12, z, 0.22, 14, false); });
      if (on) lamp(c, x, LEVEL + r.h - 0.5, z, r.id, 3.6, 8);
    }
    // Closed doors down both sides; numbers do not run in order.
    const sides: Side[] = long ? [0, 2] : [1, 3];
    for (const s of sides)
      onWall(b, r, s, (L0) => {
        for (let a = 2; a < L0 - 1.6; a += 3.4) {
          if (!wallFree(r, s, a - 0.8, a + 0.8)) continue;
          const red = v.redDoor && rng.chance(0.08);
          b.ghost(() => {
            b.set(L.WOOD, [0.2, 0.12, 0.08], 0.35);
            b.box(a - 0.6, 0, 0, a - 0.48, 2.3, 0.07); b.box(a + 0.48, 0, 0, a + 0.6, 2.3, 0.07); b.box(a - 0.6, 2.18, 0, a + 0.6, 2.3, 0.07);
            b.set(L.WOOD, red ? PAL.vermilion : [0.36, 0.22, 0.14], 0.4);
            b.box(a - 0.48, 0, 0, a + 0.48, 2.18, 0.03);
            b.set(L.METAL, PAL.brass, 0.8);
            b.box(a + 0.34, 0.98, 0.03, a + 0.4, 1.12, 0.09);
            b.box(a - 0.1, 1.6, 0.03, a + 0.1, 1.72, 0.04);
          });
        }
      });
    if (rng.chance(0.55)) obj(c, `cor${r.id}`, rng.pick(['shoes', 'suitcase', 'chair', 'radio', 'umbrella'] as const), long ? r.x0 + W * rng.float(0.3, 0.8) : X - 0.9, 0, long ? Z - 0.9 : r.z0 + D * rng.float(0.3, 0.8), rng.float(0, 6), rng.next());
    return;
  }

  if (theme === 'museum' || theme === 'conservatory') skylightCeiling(c, r, long ? 'x' : 'z', 2, 1);
  else plainCeiling(c, r, 3.6);
  const k = rng.int(0, 4);
  if (theme === 'library' || (theme === 'hotel' && k === 0)) {
    for (const s of [0, 1, 2, 3] as Side[])
      onWall(b, r, s, (len) => { for (let a = 0.5; a + 2 < len; a += 2.2) if (wallFree(r, s, a - 0.1, a + 2.1, 3.3)) shelf(b, a, a + 2, Math.min(3.2, r.h - 0.6)); });
    table(b, X, Z, 1.4, 2.4);
    deskLamp(c, X, 0.8, Z, r.id, !rng.chance(v.lampOut));
    obj(c, `s${r.id}c`, 'chair', X + 1.05, 0, Z, Math.PI / 2, rng.next());
  } else if (theme === 'museum') {
    if (k < 2) sculpture(b, X, Z, rng, v.turn);
    else obj(c, `s${r.id}`, rng.pick(['orb', 'mirror', 'chair', 'reddoor'] as const), X, 0, Z, rng.float(0, 6), rng.next());
    for (const s of [0, 1, 2, 3] as Side[])
      onWall(b, r, s, (len) => { const pr = rng.fork(s + 3); if (wallFree(r, s, len / 2 - 1.6, len / 2 + 1.6)) picture(b, len / 2, 1.3, 2.2, 1.6, pr, v.n > 0); });
  } else if (theme === 'hall' || theme === 'stairwell' || theme === 'cistern') {
    b.set(L.BOARD, tint(rng, PAL.concrete[2]), 0.13);
    if (k < 2) for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.block(X + sx * W * 0.26, LEVEL, Z + sz * D * 0.26, 0.7, r.h, 0.7, FACE.NY | FACE.PY);
    else if (k === 2) b.block(X, LEVEL, Z, 1.8, r.h * 0.6, 1.8);
    obj(c, `s${r.id}`, rng.pick(['chair', 'radio', 'mirror', 'orb', 'note', 'photo'] as const), X + (k === 2 ? 2.2 : 0), 0, Z, rng.float(0, 6), rng.next());
  } else {
    // Sitting room: seats around nothing in particular.
    const n = rng.int(3, 6);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832, R = Math.min(W, D) * 0.27;
      if (!rng.chance(v.skip)) obj(c, `s${r.id}c${i}`, 'chair', X + Math.sin(a) * R, 0, Z + Math.cos(a) * R, a, rng.next());
    }
    if (theme === 'conservatory') { planter(b, X, LEVEL, Z, 1.8, 1.8, 0.5); addTree(c, rng, X, Z, TREE.RED, 0.45, LEVEL + 0.4); }
    else obj(c, `s${r.id}x`, rng.pick(['radio', 'suitcase', 'phone', 'mirror', 'book'] as const), X, 0, Z, rng.float(0, 6), rng.next());
  }
  const on = !rng.chance(0.1 + v.lampOut);
  pendant(c, X, Z + 0.01, LEVEL + Math.min(3, r.h - 1), LEVEL + r.h, r.id, on, 6.5);
  if (rng.chance(0.5)) obj(c, `s${r.id}n`, rng.pick(['note', 'photo', 'book'] as const), r.x0 + 1, 0, r.z0 + 1, 0.4, rng.next());
}
