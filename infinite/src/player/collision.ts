import { COL_CYL, COL_RAMP, COL_STRIDE } from '../core/types';

export interface ColliderSet {
  data: Float32Array;
  /** Added to every collider position. */
  ox: number;
  oy: number;
  oz: number;
}

export interface Body { x: number; y: number; z: number; vy: number; grounded: boolean; surface: 'ground' | 'hard' | 'water' }

export const RADIUS = 0.34;
export const HEIGHT = 1.76;
export const STEP_UP = 0.46;

/** Colliders that can matter to a body near (x, z), copied into one compact list. */
export function gather(sets: ColliderSet[], x: number, z: number, reach: number, out: number[]) {
  out.length = 0;
  for (const s of sets) {
    const d = s.data, lx = x - s.ox, lz = z - s.oz;
    for (let i = 0; i < d.length; i += COL_STRIDE) {
      const hx = d[i + 4], hz = d[i + 6], r = (hx > hz ? hx : hz) * 1.4143 + reach;
      const dx = d[i + 1] - lx, dz = d[i + 3] - lz;
      if (dx > r || dx < -r || dz > r || dz < -r) continue;
      out.push(d[i], d[i + 1] + s.ox, d[i + 2] + s.oy, d[i + 3] + s.oz, hx, d[i + 5], hz, d[i + 7], d[i + 8]);
    }
  }
}

function rampTop(c: number[], i: number, lz: number) {
  const hz = c[i + 6], hy = c[i + 5];
  const t = Math.max(-1, Math.min(1, lz / hz));
  return c[i + 2] + t * hy;
}

/** Highest surface under the feet that can be stood on, or -Infinity. */
export function floorAt(c: number[], x: number, y: number, z: number, step = STEP_UP, r = RADIUS * 0.72): number {
  let best = -Infinity;
  for (let i = 0; i < c.length; i += COL_STRIDE) {
    const type = Math.floor(c[i]);
    const dx = x - c[i + 1], dz = z - c[i + 3];
    let top: number;
    if (type === COL_CYL) {
      if (Math.hypot(dx, dz) > c[i + 4] + r * 0.5) continue;
      top = c[i + 2] + c[i + 5];
    } else {
      const s = c[i + 7], k = c[i + 8];
      const lx = dx * k - dz * s, lz = dx * s + dz * k;
      if (Math.abs(lx) > c[i + 4] + r || Math.abs(lz) > c[i + 6] + r) continue;
      top = type === COL_RAMP ? rampTop(c, i, lz) : c[i + 2] + c[i + 5];
    }
    if (top <= y + step && top > best) best = top;
  }
  return best;
}

/** Lowest underside above the head. */
export function ceilingAt(c: number[], x: number, y: number, z: number): number {
  let best = Infinity;
  const r = RADIUS * 0.6;
  for (let i = 0; i < c.length; i += COL_STRIDE) {
    const type = Math.floor(c[i]);
    const dx = x - c[i + 1], dz = z - c[i + 3];
    let bottom: number;
    if (type === COL_CYL) {
      if (Math.hypot(dx, dz) > c[i + 4]) continue;
      bottom = c[i + 2] - c[i + 5];
    } else {
      const s = c[i + 7], k = c[i + 8];
      const lx = dx * k - dz * s, lz = dx * s + dz * k;
      if (Math.abs(lx) > c[i + 4] + r || Math.abs(lz) > c[i + 6] + r) continue;
      bottom = type === COL_RAMP ? rampTop(c, i, lz) - (c[i] - COL_RAMP) * 100 : c[i + 2] - c[i + 5];
    }
    if (bottom > y + 1 && bottom < best) best = bottom;
  }
  return best;
}

/** Push a vertical cylinder out of walls. Low obstacles are left for the feet to climb. */
export function pushOut(c: number[], b: { x: number; y: number; z: number }): boolean {
  let hit = false;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let i = 0; i < c.length; i += COL_STRIDE) {
      const type = Math.floor(c[i]);
      const dx = b.x - c[i + 1], dz = b.z - c[i + 3];
      if (type === COL_CYL) {
        const top = c[i + 2] + c[i + 5], bot = c[i + 2] - c[i + 5];
        if (top <= b.y + STEP_UP || bot >= b.y + HEIGHT) continue;
        const R = c[i + 4] + RADIUS, d = Math.hypot(dx, dz);
        if (d >= R) continue;
        const k = d > 1e-5 ? (R - d) / d : 0;
        b.x += d > 1e-5 ? dx * k : R;
        b.z += dz * k;
        moved = true;
        continue;
      }
      const s = c[i + 7], k = c[i + 8];
      let lx = dx * k - dz * s, lz = dx * s + dz * k;
      const hx = c[i + 4], hz = c[i + 6];
      if (Math.abs(lx) > hx + RADIUS || Math.abs(lz) > hz + RADIUS) continue;
      let top: number, bot: number;
      if (type === COL_RAMP) {
        top = rampTop(c, i, lz);
        const th = (c[i] - COL_RAMP) * 100;
        bot = th > 40 ? -Infinity : top - th;
      } else {
        top = c[i + 2] + c[i + 5];
        bot = c[i + 2] - c[i + 5];
      }
      if (top <= b.y + STEP_UP || bot >= b.y + HEIGHT) continue;
      const qx = Math.max(-hx, Math.min(hx, lx)), qz = Math.max(-hz, Math.min(hz, lz));
      let ex = lx - qx, ez = lz - qz;
      const d2 = ex * ex + ez * ez;
      if (d2 > RADIUS * RADIUS) continue;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2), m = (RADIUS - d) / d;
        ex *= m; ez *= m;
      } else {
        // Centre is inside: leave by the nearest face.
        const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
        ex = ez = 0;
        if (px < pz) ex = (lx < 0 ? -1 : 1) * (px + RADIUS);
        else ez = (lz < 0 ? -1 : 1) * (pz + RADIUS);
      }
      lx = ex; lz = ez;
      b.x += lx * k + lz * s;
      b.z += -lx * s + lz * k;
      moved = true;
    }
    if (!moved) break;
    hit = true;
  }
  return hit;
}
