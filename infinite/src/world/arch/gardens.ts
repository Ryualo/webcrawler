import { hashInt, Rng } from '../../core/rng';
import type { Theme } from '../../core/types';
import { building } from './building';
import { FACE, L } from './builder';
import { addEmitter, addLight, addObject, addTree, PAL, TREE, tint } from './context';
import { placeName } from './names';
import { bollard, planter, shrub } from './props';
import { PlanEnv, Site, site } from './site';

const STONE = [0.68, 0.65, 0.6] as const;

export function planGardens(env: PlanEnv): Site[] {
  const s0 = hashInt(env.seed, env.cx, env.cz, 60);
  const rng = new Rng(s0);
  const sites: Site[] = [];
  const g0 = env.raw(32, 32);
  const origin = env.cx === 0 && env.cz === 0;
  type K = 'pool' | 'allee' | 'moongate' | 'pergola' | 'court' | 'pavilion' | 'grove' | 'meadow';
  let kind = rng.weighted<K>([['pool', 20], ['allee', 14], ['moongate', 13], ['pergola', 11], ['court', 10], ['pavilion', 14], ['grove', 12], ['meadow', 10]]);
  if (origin) kind = 'pool';
  if (env.cx === 0 && env.cz === 1) kind = 'pavilion';
  if (env.cx === -1 && env.cz === 0) kind = 'moongate';
  if (kind === 'pool' && (g0 > 3.6 || g0 < 0.6) && !origin) kind = 'moongate';
  if (g0 < 0.4 && kind !== 'pool') kind = 'meadow';
  const ss = hashInt(s0, 2);
  const yaw = origin ? 0 : rng.int(0, 3) * (Math.PI / 2);
  const swap = Math.abs(Math.sin(yaw)) > 0.5;
  const mk = (k: string, hw: number, hd: number, build: Site['build'], extra: Partial<Site> = {}) => {
    const a = swap ? hd : hw, b = swap ? hw : hd;
    sites.push(site({ kind: k, name: placeName(ss, k), x: 32, z: 32, yaw, seed: ss, pad: { x: 32, z: 32, hw: a, hd: b, y: Math.max(g0, 0.9), falloff: Math.min(11, 31 - Math.max(a, b)) }, build, ...extra }));
  };

  switch (kind) {
    case 'pool': {
      // Long formal basin cut down to the water plane, framed by a broad kerb and red trees.
      const W = 8, D = 18;
      const y = Math.min(Math.max(origin ? 0.4 : g0, 0.4), 1.3);
      const a = swap ? D : W, d = swap ? W : D;
      sites.push(site({
        kind: 'pool', name: origin ? 'The Vermilion Mirror' : placeName(ss, 'pool'), x: 32, z: 32, yaw, seed: ss, r: 30, y,
        pad: { x: 32, z: 32, hw: a + 5, hd: d + 5, y, falloff: 7, basin: { hw: a, hd: d, y: -0.75 } },
        build: (c, s) => {
          const r = new Rng(s.seed), { b } = c;
          b.baseY = -0.4;
          b.set(L.PANEL, tint(r, STONE, 0.04), 0.2);
          const k = 2.2, top = 0.1, lo = -y - 1.2;
          b.box(-W - k, lo, -D - k, W + k, top, -D + 0.3);
          b.box(-W - k, lo, D - 0.3, W + k, top, D + k);
          b.box(-W - k, lo, -D + 0.3, -W + 0.3, top, D - 0.3, FACE.NZ | FACE.PZ);
          b.box(W - 0.3, lo, -D + 0.3, W + k, top, D - 0.3, FACE.NZ | FACE.PZ);
          // Steps down into the water at one end.
          b.set(L.RAW, STONE, 0.15);
          const n = 6, rise = (y + 0.75 + top) / n;
          b.stairs(0, -y - 0.75, D - 0.3 - n * 0.4, 5, n, rise, 0.4, 0.4);
          // Stepping slabs across, just proud of the surface.
          const zc = origin ? -3 : r.float(-6, 6);
          b.set(L.PAVING, [0.6, 0.58, 0.55], 0.3);
          for (let i = 0; i < 7; i++) b.block(-W + 1.3 + (i * (2 * W - 2.6)) / 6, -y - 1, zc + (i % 2) * 0.3, 1.5, y + 1.08, 1.5);
          // The object at the head of the axis.
          b.push(0, top, -D - 1);
          const v = origin ? 0 : r.int(0, 3);
          if (v === 0) { b.set(L.PANEL, tint(r, PAL.concrete[0]), 0.16); b.push(0, 0, -5); b.apertureWall(-10, 10, -2, 13, 1.4, 0, 5.4, 4.6 + (s.feature ? 0.8 : 0)); b.pop(); }
          else if (v === 1) { b.set(L.BOARD, tint(r, PAL.concrete[1]), 0.14); for (const x of [-6, -2, 2, 6]) b.block(x, -2, -4, 1, 13 - Math.abs(x), 1); b.box(-7, 8, -4.6, 7, 9.2, -3.4); }
          else if (v === 2) { b.set(L.MARBLE, [0.09, 0.09, 0.1], 0.95); b.sphere(0, 3.1, -4, 3, 36); }
          else { b.set(L.BOARD, tint(r, PAL.concrete[3]), 0.14); b.taper(0, -2, -4, 3, 16, 3, 2, 2); }
          b.pop();
          for (const sx of [-1, 1])
            for (let i = 0; i < 4; i++) {
              const z = -D + 4 + i * 9.4;
              addTree(c, r, sx * (W + 5.4), z, TREE.RED, r.float(1.05, 1.35));
              if (i < 3) bollard(c, sx * (W + k + 0.3), 0, z + 4.7);
            }
          addObject(c, s.seed + ':bench0', 'bench', -W - 1.2, top, 2, -Math.PI / 2, 9 + Math.floor(r.next() * 1e8) * 3);
          if (r.chance(0.7) || origin) addObject(c, s.seed + ':bench1', 'bench', W + 1.2, top, -8, Math.PI / 2, Math.floor(r.next() * 1e8) * 3);
          if (origin) addObject(c, s.seed + ':note', 'note', 5, top, D + 1.1, 0.4, 7);
          else if (r.chance(0.4)) addObject(c, s.seed + ':x', r.pick(['photo', 'book', 'shoes', 'umbrella', 'note'] as const), -W - 1.2, top, -6, r.float(0, 6), Math.floor(r.next() * 1e9));
          addEmitter(c, 'water', 0, -y, 0);
        },
      }));
      break;
    }
    case 'allee':
      mk('allee', 9, 28, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y - 0.1;
        b.set(L.PAVING, STONE, 0.2);
        for (let i = 0; i < 19; i++) b.box(-1.7, -0.6, -28 + i * 3, 1.7, 0.06, -28 + i * 3 + 2.86);
        for (let i = 0; i < 6; i++)
          for (const sx of [-1, 1]) {
            const z = -25 + i * 10;
            if (r.chance(0.05)) continue;
            addTree(c, r, sx * 5.4, z, TREE.RED, 1.15);
            b.set(L.RAW, STONE, 0.12);
            b.ghost(() => { b.box(sx * 5.4 - 1.2, -0.3, z - 1.2, sx * 5.4 + 1.2, 0.12, z + 1.2); });
            if (i < 5 && r.chance(0.5)) addObject(c, `${s.seed}:bench${i}${sx}`, 'bench', sx * 2.9, 0, z + 5, sx > 0 ? Math.PI / 2 : -Math.PI / 2, Math.floor(r.next() * 1e8) * 3);
            else if (i < 5) bollard(c, sx * 2.5, 0, z + 5);
          }
        if (r.chance(0.5)) addObject(c, s.seed + ':x', r.pick(['clock', 'sign', 'photo', 'suitcase'] as const), 2.6, 0, -15, r.float(-0.6, 0.6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'moongate':
      mk('moongate', 16, 16, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(2, 4) + (s.feature ? 1 : 0);
        for (let i = 0; i < n; i++) {
          const z = -8 + (i * 16) / Math.max(1, n - 1), R = 2.9 + i * 0.75;
          b.push(0, 0, z);
          b.set(i % 2 ? L.PANEL : L.PLASTER, tint(r, i % 2 ? PAL.concrete[0] : PAL.white, 0.05), 0.15);
          b.apertureWall(-R - 4 - i, R + 4 + i, -1.5, R * 2 + 1.2, 0.7, 0, R - 0.45, R);
          b.pop();
        }
        b.set(L.PAVING, STONE, 0.2);
        for (let i = 0; i < 12; i++) b.box(-1.4, -0.6, -17 + i * 3, 1.4, 0.05, -17 + i * 3 + 2.8);
        addTree(c, r, 9, 12, TREE.RED, 1.3);
        addTree(c, r, -10, -13, TREE.RED, 1.1);
        addTree(c, r, 11, -10, TREE.WHITE, 0.9);
        for (let i = 0; i < 6; i++) shrub(b, r.float(3, 9) * (i % 2 ? 1 : -1), 0, r.float(-14, 14), r.float(0.5, 1), r, r.chance(0.5));
        addObject(c, s.seed + ':o', r.pick(['bench', 'note', 'photo', 'orb'] as const), -4, 0, 3, 1.57, Math.floor(r.next() * 1e8) * 3);
      });
      break;
    case 'pergola':
      mk('pergola', 8, 22, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        b.set(L.PAVING, STONE, 0.22);
        b.box(-4, -1.2, -21, 4, 0.08, 21);
        const n = 8;
        for (let i = 0; i < n; i++) {
          const z = -20 + (i * 40) / (n - 1);
          b.set(L.BOARD, tint(r, PAL.concrete[0]), 0.14);
          b.block(-3.4, 0, z, 0.6, 4.4, 0.6);
          b.block(3.4, 0, z, 0.6, 4.4, 0.6);
          b.ghost(() => {
            b.box(-4.6, 4.4, z - 0.22, 4.6, 4.95, z + 0.22);
            if (i < n - 1) for (let k = 1; k < 5; k++) b.box(-4.2, 4.6, z + k * 1.14 - 0.07, 4.2, 4.86, z + k * 1.14 + 0.07);
          });
          if (i < n - 1 && r.chance(0.5)) shrub(b, (r.chance(0.5) ? 1 : -1) * 3.6, 4.7, z + 2.8, r.float(0.8, 1.3), r, true);
        }
        b.ghost(() => { b.set(L.BOARD, PAL.concrete[0], 0.14); for (const x of [-3.4, 3.4]) b.box(x - 0.2, 4.15, -20, x + 0.2, 4.4, 20); });
        for (const z of [-11, 3, 14]) if (r.chance(0.7)) addObject(c, `${s.seed}:bench${z}`, 'bench', 2.7, 0.08, z, Math.PI / 2, Math.floor(r.next() * 1e8) * 3);
        addObject(c, s.seed + ':end', r.pick(['clock', 'mirror', 'orb', 'chair'] as const), 0, 0.08, 19, Math.PI, Math.floor(r.next() * 1e9));
        addLight(c, 0, 3.9, 0, [1, 0.72, 0.42], 6, 12, 1);
        addTree(c, r, -7.5, -16, TREE.RED, 1.1); addTree(c, r, 7.8, 8, TREE.RED, 1.2);
      });
      break;
    case 'court':
      mk('court', 16, 16, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const H = 4.2;
        b.set(L.PANEL, tint(r, PAL.concrete[2]), 0.15);
        for (let i = 0; i < 4; i++) {
          b.push(0, 0, 0, i * Math.PI / 2);
          b.box(-14, -1.5, -14.4, -2, H, -13.8);
          b.box(2, -1.5, -14.4, 14, H, -13.8);
          if (i % 2 === 0) b.box(-2.6, H, -14.6, 2.6, H + 0.7, -13.6);
          b.pop();
        }
        b.set(L.PAVING, STONE, 0.22);
        b.box(-13.8, -1, -13.8, 13.8, 0.05, 13.8);
        planter(b, 0, 0.05, 0, 6, 6, 0.6);
        addTree(c, r, 0, 0, TREE.RED, 1.6, 0.5);
        for (const [x, z] of [[-10, -10], [10, -10], [10, 10], [-10, 10]]) { b.set(L.MARBLE, [0.12, 0.12, 0.13], 0.8); b.block(x, 0, z, 1.6, r.float(1, 3.6), 1.6); }
        addObject(c, s.seed + ':bench', 'bench', 0, 0.05, 5.4, Math.PI, Math.floor(r.next() * 1e8) * 3);
        addObject(c, s.seed + ':o', r.pick(['book', 'shoes', 'note', 'radio', 'photo'] as const), -6, 0.05, -3, r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'pavilion': {
      const theme = rng.weighted<Theme>([['conservatory', 5], ['library', 3], ['museum', 2], ['cistern', 2]]);
      mk('public', 14, 18, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.set(L.PAVING, STONE, 0.2);
        b.box(-11.5, -1.5, -13.5, 11.5, 0.1, 13.5);
        b.push(0, 0.3, 0);
        building(c, { w: 16, d: 18, floors: s.feature ? 1 : 0, floorH: 3.4, bay: 3.2, style: 'deep', layer: L.PANEL, color: tint(r, PAL.concrete[0]), accent: PAL.vermilion, ground: 'arcade', groundH: 4.6, seed: s.seed, theme, depth: 2 });
        b.pop();
        for (const y of [0, Math.PI]) {
          b.push(0, 0, 0, y);
          b.set(L.PAVING, STONE, 0.2);
          for (let i = 0; i < 4; i++) b.box(-4.6, -0.6, -15 - i * 1.7, -1.8, 0.04, -13.6 - i * 1.7);
          bollard(c, -5.4, 0, -15); bollard(c, -1, 0, -15);
          addTree(c, r, 9, -16.5, TREE.RED, 1.15);
          b.pop();
        }
        addObject(c, s.seed + ':bench', 'bench', 4, 0.1, -12.6, 0, Math.floor(r.next() * 1e8) * 3);
      }, { name: placeName(ss, theme), enterable: true, mutable: false });
      break;
    }
    case 'grove':
      mk('grove', 3, 3, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        for (let i = 0; i < 15; i++) {
          const a = i * 2.399, d = 5.5 + Math.sqrt(i) * 5.6;
          addTree(c, r, Math.sin(a) * d, Math.cos(a) * d, r.chance(0.86) ? TREE.RED : TREE.OCHRE, r.float(0.9, 1.7));
        }
        b.set(L.RAW, STONE, 0.12);
        b.block(0, -1, 0, 2.4, 1.3, 2.4);
        addObject(c, s.seed + ':o', r.pick(['orb', 'chair', 'book', 'mirror', 'reddoor'] as const), 0, 0.3, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'meadow':
      sites.push(site({
        kind: 'meadow', name: '', x: 32, z: 32, seed: ss, notable: false, r: 20,
        build: (c, s) => {
          const r = new Rng(s.seed);
          for (let i = 0; i < 6; i++) {
            const x = r.float(-26, 26), z = r.float(-26, 26);
            const [wx, , wz] = c.b.world(x, 0, z);
            if (c.ground(wx, wz) > 0.15) addTree(c, r, x, z, r.chance(0.7) ? TREE.RED : TREE.WHITE, r.float(0.7, 1.3));
          }
        },
      }));
      break;
  }
  return sites;
}
