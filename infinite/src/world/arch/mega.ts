import { hash01, hashInt, Rng } from '../../core/rng';
import type { MegaData, MegaInfo } from '../../core/types';
import type { Terrain } from '../terrain';
import { Builder, FACE, L } from './builder';
import { PAL, tint } from './context';
import { placeName } from './names';

/** Structures so large that they belong to the horizon rather than to any chunk. */
export const MEGA_CELL = 1150;
const KINDS = ['ring', 'gate', 'stair', 'slab', 'needle', 'frame'] as const;

export function megaAt(seed: number, ix: number, iz: number, terrain: Terrain): MegaInfo | null {
  const s = hashInt(seed, ix, iz, 5000);
  const home = ix === 0 && iz === 0;
  if (!home && hash01(s, 1) < 0.22) return null;
  // The first one is always in view from where you wake.
  const x = home ? 60 : (ix + (hash01(s, 2) - 0.5) * 0.6) * MEGA_CELL;
  const z = home ? -560 : (iz + (hash01(s, 3) - 0.5) * 0.6) * MEGA_CELL;
  const kind = home ? 'ring' : KINDS[Math.floor(hash01(s, 4) * KINDS.length)];
  return { id: `m:${ix},${iz}`, kind, name: placeName(s, 'mega'), x, z, y: terrain.height(x, z), seed: s, r: 75, height: 160 };
}

export function buildMega(info: MegaInfo): MegaData {
  const b = new Builder();
  const r = new Rng(info.seed);
  const col = tint(r, r.pick(PAL.concrete), 0.05);
  b.baseY = 0;
  b.push(0, 0, 0, info.kind === 'ring' ? r.float(-0.5, 0.5) : r.float(0, 6.28));
  b.set(L.BOARD, col, 0.12);
  switch (info.kind) {
    case 'ring': {
      const R = r.float(66, 82);
      b.ring(0, R * 0.86, R, 11, 9, 72, 0.18, 0.205);
      b.set(L.RAW, col, 0.1);
      b.block(-R * 0.5, -14, 0, 22, 20, 16);
      b.block(R * 0.5, -14, 0, 22, 20, 16);
      break;
    }
    case 'gate': {
      const H = r.float(110, 150), W = r.float(34, 46);
      b.archWall(-W, W, -14, H, 17, 0, W * 0.56, H * 0.62, 24);
      for (let i = 1; i < 7; i++) b.ghost(() => { b.box(-W - 0.8, (i * H) / 7, -9.3, W + 0.8, (i * H) / 7 + 1.2, -8.5); b.box(-W - 0.8, (i * H) / 7, 8.5, W + 0.8, (i * H) / 7 + 1.2, 9.3); });
      break;
    }
    case 'stair': {
      // Four storeys of steps for something with a four metre stride.
      const n = 26;
      for (let i = 0; i < n; i++) b.box(-13, -14, -n * 2.6 + i * 5.2, 13, (i + 1) * 4.4, -n * 2.6 + (i + 1) * 5.2 + 0.01, i ? FACE.NY : FACE.NY);
      b.set(L.PANEL, tint(r, col), 0.15);
      b.box(-15.5, -14, -n * 2.6, -13, 26, n * 2.6);
      b.box(13, -14, -n * 2.6, 15.5, 26, n * 2.6);
      break;
    }
    case 'slab': {
      // An apartment block the size of a mountain, standing on two legs.
      const H = r.float(70, 95);
      b.box(-60, -14, -9, -38, H * 0.45, 9);
      b.box(34, -14, -9, 60, H * 0.45, 9);
      b.box(-70, H * 0.45, -12, 70, H + 20, 12);
      b.ghost(() => {
        const rows = 14, cols = 44;
        for (const s of [-1, 1])
          for (let i = 0; i < rows; i++)
            for (let k = 0; k < cols; k++) {
              if (r.chance(0.1)) continue;
              const y = H * 0.45 + 3 + i * ((H * 0.55 + 14) / rows), x = -67 + k * (134 / cols);
              b.set(L.GLASS, [r.next(), r.next(), 0.5], 0.9, r.next());
              const z = s * 12.03;
              if (s > 0) b.quad([x, y, z], [x + 2, y, z], [x + 2, y + 2.6, z], [x, y + 2.6, z], [0, 0, 1, 0, 1, 1, 0, 1]);
              else b.quad([x + 2, y, z], [x, y, z], [x, y + 2.6, z], [x + 2, y + 2.6, z], [0, 0, 1, 0, 1, 1, 0, 1]);
            }
      });
      break;
    }
    case 'needle': {
      let y = -14;
      let w = 30;
      const n = 9;
      for (let i = 0; i < n; i++) {
        const h = 22 - i * 0.6;
        b.set(i % 3 === 2 ? L.PANEL : L.BOARD, tint(r, col, 0.04), 0.13);
        b.push(0, 0, 0, i * 0.11);
        b.block(0, y, 0, w, h, w);
        b.ghost(() => b.block(0, y + h - 1, 0, w + 2, 1, w + 2, 0));
        b.pop();
        y += h;
        w *= 0.86;
      }
      break;
    }
    case 'frame': {
      // An empty cube, drawn in concrete.
      const S = r.float(80, 100), t = 7;
      for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(x * S / 2 - t / 2, -14, z * S / 2 - t / 2, x * S / 2 + t / 2, S, z * S / 2 + t / 2);
      for (const y of [S - t / 2]) {
        for (const z of [-1, 1]) b.box(-S / 2, y - t / 2, z * S / 2 - t / 2, S / 2, y + t / 2, z * S / 2 + t / 2);
        for (const x of [-1, 1]) b.box(x * S / 2 - t / 2, y - t / 2, -S / 2, x * S / 2 + t / 2, y + t / 2, S / 2);
      }
      b.set(L.MARBLE, [0.08, 0.08, 0.09], 0.95);
      b.push(0, S * 0.55, 0);
      b.sphere(0, 0, 0, 13, 40);
      b.pop();
      break;
    }
  }
  b.pop();
  return { info, arch: b.finish(), colliders: b.finishColliders() };
}
