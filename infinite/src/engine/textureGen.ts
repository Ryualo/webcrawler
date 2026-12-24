import { hash01, Rng } from '../core/rng';
import { clamp01, smoothstep } from '../core/math';

/** Procedural, tileable surface textures. Runs in a worker, one layer per job. */
export const LAYERS = 16;

function pnoise(x: number, y: number, px: number, py: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const X0 = ((xi % px) + px) % px, X1 = (X0 + 1) % px, Y0 = ((yi % py) + py) % py, Y1 = (Y0 + 1) % py;
  const a = hash01(X0, Y0, seed), b = hash01(X1, Y0, seed), c = hash01(X0, Y1, seed), d = hash01(X1, Y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function pfbm(x: number, y: number, px: number, py: number, oct: number, seed: number): number {
  let s = 0, a = 0.5, t = 0;
  for (let i = 0; i < oct; i++) {
    s += pnoise(x * px, y * py, px, py, seed + i * 13) * a;
    t += a;
    a *= 0.5;
    px *= 2;
    py *= 2;
  }
  return s / t;
}

interface Px { r: number; g: number; b: number; h: number; rough: number }
type Fn = (u: number, v: number, o: Px) => void;
const grey = (o: Px, k: number) => { o.r = o.g = o.b = k; };

function layerFn(layer: number): { fn: Fn; bump: number } {
  switch (layer) {
    case 0: // board-marked concrete, 4 m
      return {
        bump: 2.4,
        fn: (u, v, o) => {
          const B = 20, bi = Math.floor(v * B), bf = v * B - bi;
          const t = hash01(bi, 5, 3), jo = hash01(bi, 6, 3), je = Math.abs(((u + jo) * 2) % 1 - 0.5) * 2;
          const grain = pfbm(u + t, v, 5, 128, 2, 21 + bi);
          const blotch = pfbm(u, v, 4, 4, 4, 40);
          const edge = smoothstep(0, 0.07, bf) * smoothstep(0, 0.07, 1 - bf);
          const end = smoothstep(0, 0.006, 1 - je);
          const pit = smoothstep(0.8, 0.86, pnoise(u * 90, v * 90, 90, 90, 77));
          const k = 0.78 + t * 0.13 + (grain - 0.5) * 0.17 + (blotch - 0.5) * 0.34;
          grey(o, k * (0.7 + 0.3 * edge * end) * (1 - pit * 0.16));
          o.g *= 0.992; o.b *= 0.972;
          o.h = 0.4 + t * 0.35 + grain * 0.18 - (1 - edge) * 0.45 - (1 - end) * 0.3 - pit * 0.16;
          o.rough = 0.78 + blotch * 0.15;
        },
      };
    case 1: // smooth panels with tie holes, 4 m
      return {
        bump: 1.6,
        fn: (u, v, o) => {
          const pu = (u * 2) % 1, pv = (v * 2) % 1;
          const e = Math.min(pu, 1 - pu, pv, 1 - pv);
          const joint = smoothstep(0.002, 0.007, e);
          const hx = Math.min(Math.abs(pu - 0.25), Math.abs(pu - 0.75)), hy = Math.min(Math.abs(pv - 0.25), Math.abs(pv - 0.75));
          const d = Math.hypot(hx, hy);
          const hole = smoothstep(0.013, 0.017, d);
          const id = hash01(Math.floor(u * 2), Math.floor(v * 2), 9);
          const cloud = pfbm(u, v, 3, 3, 5, 51), fine = pfbm(u, v, 40, 40, 2, 52);
          grey(o, (0.82 + (id - 0.5) * 0.07 + (cloud - 0.5) * 0.28 + (fine - 0.5) * 0.06) * (0.55 + 0.45 * joint) * (0.42 + 0.58 * hole));
          o.b *= 0.98;
          o.h = 0.6 + fine * 0.05 - (1 - joint) * 0.5 - (1 - hole) * 0.6;
          o.rough = 0.55 + cloud * 0.22;
        },
      };
    case 2: // raw concrete, 6 m
      return {
        bump: 2,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 5, 5, 6, 61), f = pfbm(u, v, 60, 60, 2, 62);
          const pit = smoothstep(0.8, 0.9, pnoise(u * 180, v * 180, 180, 180, 63));
          grey(o, (0.8 + (n - 0.5) * 0.45 + (f - 0.5) * 0.12) * (1 - pit * 0.14));
          o.b *= 0.98;
          o.h = n * 0.4 + f * 0.25 - pit * 0.14;
          o.rough = 0.85;
        },
      };
    case 3: // plaster, 5 m
      return {
        bump: 1,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 4, 4, 5, 71), f = pfbm(u, v, 50, 50, 2, 72);
          const cr = Math.abs(pfbm(u, v, 5, 5, 4, 73) - 0.5);
          const crack = smoothstep(0, 0.006, cr);
          grey(o, (0.88 + (n - 0.5) * 0.22 + (f - 0.5) * 0.04) * (0.96 + 0.04 * crack));
          o.h = 0.5 + n * 0.2 + f * 0.1 - (1 - crack) * 0.05;
          o.rough = 0.8;
        },
      };
    case 4: // paving slabs, 4 m
      return {
        bump: 2.6,
        fn: (u, v, o) => {
          const row = Math.floor(v * 6), rf = v * 6 - row;
          const uu = u * 4 + (row % 2) * 0.5, col = Math.floor(uu) % 4, cf = uu - Math.floor(uu);
          const e = Math.min(cf / 1.5, (1 - cf) / 1.5, rf, 1 - rf);
          const j = smoothstep(0.004, 0.022, e);
          const id = hash01(row, col, 81), n = pfbm(u, v, 9, 9, 5, 82);
          grey(o, (0.72 + id * 0.2 + (n - 0.5) * 0.36) * (0.58 + 0.42 * j));
          o.r *= 1.01; o.b *= 0.96;
          o.h = 0.5 + id * 0.12 + n * 0.18 - (1 - j) * 0.5;
          o.rough = 0.62 + n * 0.25;
        },
      };
    case 5: // small tiles, 1.2 m
      return {
        bump: 2,
        fn: (u, v, o) => {
          const a = u * 6, b = v * 6, i = Math.floor(a), k = Math.floor(b), fa = a - i, fb = b - k;
          const e = Math.min(fa, 1 - fa, fb, 1 - fb), j = smoothstep(0.02, 0.06, e);
          const id = hash01(i, k, 91), n = pfbm(u, v, 7, 7, 4, 92);
          grey(o, (0.74 + id * 0.2 + (n - 0.5) * 0.2) * (0.45 + 0.55 * j));
          o.h = 0.5 - (1 - j) * 0.5 + id * 0.04;
          o.rough = 0.3 + (1 - j) * 0.5 + n * 0.2;
        },
      };
    case 6: // planks, 3 m
      return {
        bump: 1.4,
        fn: (u, v, o) => {
          const B = 20, bi = Math.floor(v * B), bf = v * B - bi, t = hash01(bi, 7, 14);
          const warp = pfbm(u, v, 3, 20, 3, 101 + (bi % 5)) * 0.03;
          const g = pfbm(u + t, v + warp, 4, 160, 3, 102);
          const e = smoothstep(0, 0.05, bf) * smoothstep(0, 0.05, 1 - bf);
          const k = (0.68 + t * 0.26 + (g - 0.5) * 0.5) * (0.45 + 0.55 * e);
          o.r = k; o.g = k * 0.96; o.b = k * 0.9;
          o.h = 0.5 + g * 0.2 - (1 - e) * 0.5;
          o.rough = 0.45 + g * 0.3;
        },
      };
    case 7: // painted metal, 3 m
      return {
        bump: 0.8,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 5, 5, 5, 111), s = pfbm(u, v, 3, 90, 2, 112);
          const rust = smoothstep(0.62, 0.74, n);
          const k = 0.86 + (s - 0.5) * 0.12;
          o.r = k * (1 - rust * 0.1); o.g = k * (1 - rust * 0.45); o.b = k * (1 - rust * 0.65);
          o.h = 0.5 + rust * 0.2 * pnoise(u * 80, v * 80, 80, 80, 113);
          o.rough = 0.35 + rust * 0.5;
        },
      };
    case 8: // cloth, 2.4 m
      return {
        bump: 1.2,
        fn: (u, v, o) => {
          const w = 0.5 + 0.25 * (Math.sin(u * 6.2832 * 120) + Math.sin(v * 6.2832 * 120));
          const n = pfbm(u, v, 6, 6, 4, 121);
          grey(o, 0.78 + (w - 0.5) * 0.14 + (n - 0.5) * 0.3);
          o.h = w * 0.35 + n * 0.5;
          o.rough = 0.95;
        },
      };
    case 9: // polished stone, 5 m
      return {
        bump: 0.4,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 3, 3, 5, 131), m = Math.abs(pfbm(u + n * 0.15, v, 4, 4, 5, 132) - 0.5);
          const vein = 1 - smoothstep(0, 0.03, m);
          const pu = (u * 5) % 1, pv = (v * 5) % 1, j = smoothstep(0.004, 0.012, Math.min(pu, 1 - pu, pv, 1 - pv));
          const id = hash01(Math.floor(u * 5), Math.floor(v * 5), 133);
          grey(o, (0.8 + (n - 0.5) * 0.25 + vein * 0.14 + (id - 0.5) * 0.08) * (0.6 + 0.4 * j));
          o.h = 0.5 - (1 - j) * 0.3;
          o.rough = 0.16 + (1 - j) * 0.5 + n * 0.08;
        },
      };
    case 10: { // book spines, 2.4 m, rows of 0.4 m
      const rows: { x: number; c: number[]; h: number; d: number }[][] = [];
      for (let r = 0; r < 6; r++) {
        const rng = new Rng(500 + r * 31);
        const list: { x: number; c: number[]; h: number; d: number }[] = [];
        let x = 0;
        while (x < 1) {
          const pal = rng.pick([[0.42, 0.13, 0.1], [0.16, 0.22, 0.27], [0.24, 0.27, 0.16], [0.5, 0.4, 0.26], [0.28, 0.19, 0.13], [0.62, 0.55, 0.42], [0.1, 0.1, 0.12]]);
          const k = rng.float(0.7, 1.15), gap = rng.chance(0.03);
          list.push({ x, c: gap ? [0.03, 0.025, 0.02] : pal.map((q) => q * k), h: gap ? 0 : rng.float(0.62, 0.88), d: rng.float(0.5, 1) });
          x += rng.float(0.008, 0.022);
        }
        rows.push(list);
      }
      return {
        bump: 3,
        fn: (u, v, o) => {
          const r = Math.min(5, Math.floor(v * 6)), rf = v * 6 - r, L = rows[r];
          let lo = 0, hi = L.length - 1;
          while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L[m].x <= u) lo = m; else hi = m - 1; }
          const s = L[lo], nx = lo + 1 < L.length ? L[lo + 1].x : 1, f = (u - s.x) / (nx - s.x);
          if (rf > s.h || rf < 0.09) { o.r = 0.05; o.g = 0.035; o.b = 0.025; o.h = 0; o.rough = 0.9; return; }
          const round = Math.sin(f * Math.PI) ** 0.4;
          const band = Math.abs(rf - 0.09 - s.h * 0.78) < 0.015 || Math.abs(rf - 0.09 - s.h * 0.2) < 0.01 ? 1 : 0;
          const n = 0.85 + pnoise(u * 200, v * 60, 200, 60, 141) * 0.3;
          o.r = (s.c[0] * (1 - band) + 0.6 * band) * n * (0.35 + 0.65 * round);
          o.g = (s.c[1] * (1 - band) + 0.46 * band) * n * (0.35 + 0.65 * round);
          o.b = (s.c[2] * (1 - band) + 0.22 * band) * n * (0.35 + 0.65 * round);
          o.h = 0.4 + s.d * 0.3 + round * 0.3;
          o.rough = 0.55;
        },
      };
    }
    case 11: // grass, 5 m
      return {
        bump: 1.6,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 6, 6, 5, 151), s = pfbm(u + n * 0.05, v, 90, 40, 2, 152), t = pfbm(u, v, 40, 90, 2, 153);
          const k = 0.55 + (n - 0.5) * 0.5 + (Math.max(s, t) - 0.5) * 0.9;
          o.r = k * 1.02; o.g = k; o.b = k * 0.82;
          o.h = Math.max(s, t);
          o.rough = 0.95;
        },
      };
    case 12: // soil and leaf litter, 4 m
      return {
        bump: 2,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 8, 8, 5, 161), f = pfbm(u, v, 70, 70, 2, 162);
          const leaf = smoothstep(0.6, 0.66, pfbm(u, v, 36, 36, 2, 163));
          const k = 0.5 + (n - 0.5) * 0.5 + (f - 0.5) * 0.4;
          o.r = k * 1.05 + leaf * 0.25; o.g = k * 0.94 + leaf * 0.17; o.b = k * 0.8 + leaf * 0.1;
          o.h = n * 0.4 + f * 0.3 + leaf * 0.35;
          o.rough = 0.95;
        },
      };
    case 13: // asphalt, 5 m
      return {
        bump: 1.4,
        fn: (u, v, o) => {
          const n = pfbm(u, v, 4, 4, 5, 171), f = pnoise(u * 220, v * 220, 220, 220, 172);
          const c = Math.abs(pfbm(u, v, 5, 5, 5, 173) - 0.5), crack = smoothstep(0, 0.008, c);
          grey(o, (0.44 + (n - 0.5) * 0.3 + (f - 0.5) * 0.3) * (0.55 + 0.45 * crack));
          o.h = f * 0.5 - (1 - crack) * 0.4;
          o.rough = 0.72 + n * 0.2;
        },
      };
    case 14: // rock, 9 m
      return {
        bump: 3.4,
        fn: (u, v, o) => {
          const w = pfbm(u, v, 4, 4, 4, 181), s = pfbm(u + w * 0.2, v + w * 0.12, 3, 22, 4, 182), f = pfbm(u, v, 30, 30, 3, 183);
          const k = 0.62 + (s - 0.5) * 0.6 + (f - 0.5) * 0.3;
          o.r = k; o.g = k * 0.975; o.b = k * 0.93;
          o.h = s * 0.7 + f * 0.3;
          o.rough = 0.9;
        },
      };
    default: // brick, 2 m
      return {
        bump: 2.6,
        fn: (u, v, o) => {
          const R = 26, row = Math.floor(v * R), rf = v * R - row, uu = u * 8 + (row % 2) * 0.5, col = Math.floor(uu) % 8, cf = uu - Math.floor(uu);
          const j = smoothstep(0.015, 0.04, Math.min(cf, 1 - cf)) * smoothstep(0.06, 0.15, Math.min(rf, 1 - rf));
          const id = hash01(row, col, 191), n = pfbm(u, v, 24, 24, 3, 192);
          const k = clamp01(0.62 + id * 0.3 + (n - 0.5) * 0.3);
          o.r = k * j + 0.7 * (1 - j); o.g = k * 0.95 * j + 0.68 * (1 - j); o.b = k * 0.9 * j + 0.64 * (1 - j);
          o.h = 0.3 + j * 0.45 + n * 0.12 + id * 0.08;
          o.rough = 0.82;
        },
      };
  }
}

/** Returns gamma-encoded albedo + height, and normal.xy + roughness. */
export function generateLayer(layer: number, size: number): { a: Uint8Array; b: Uint8Array } {
  const { fn, bump } = layerFn(layer);
  const a = new Uint8Array(size * size * 4), b = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);
  const o: Px = { r: 0, g: 0, b: 0, h: 0.5, rough: 0.8 };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      fn((x + 0.5) / size, (y + 0.5) / size, o);
      const i = y * size + x, k = i * 4;
      a[k] = Math.sqrt(clamp01(o.r)) * 255;
      a[k + 1] = Math.sqrt(clamp01(o.g)) * 255;
      a[k + 2] = Math.sqrt(clamp01(o.b)) * 255;
      a[k + 3] = clamp01(o.h) * 255;
      b[k + 2] = clamp01(o.rough) * 255;
      b[k + 3] = 255;
      h[i] = o.h;
    }
  const s = bump * (size / 512);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (h[y * size + ((x + 1) % size)] - h[y * size + ((x + size - 1) % size)]) * s;
      const dy = (h[((y + 1) % size) * size + x] - h[((y + size - 1) % size) * size + x]) * s;
      const l = Math.hypot(dx, dy, 1);
      b[i * 4] = (-dx / l) * 127 + 128;
      b[i * 4 + 1] = (-dy / l) * 127 + 128;
    }
  return { a, b };
}

/** Four independent tileable noises, used by sky, water, wind, fog and weathering. */
export function generateNoise(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, k = (y * size + x) * 4;
      const st = (n: number) => clamp01((n - 0.5) * 1.7 + 0.5) * 255;
      out[k] = st(pfbm(u, v, 4, 4, 6, 11));
      out[k + 1] = st(pfbm(u, v, 8, 8, 5, 12));
      out[k + 2] = st(pfbm(u, v, 16, 16, 4, 13));
      out[k + 3] = st(pfbm(u, v, 32, 32, 3, 14));
    }
  return out;
}
