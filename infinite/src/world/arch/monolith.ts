import { hashInt, Rng } from '../../core/rng';
import type { Theme } from '../../core/types';
import { building } from './building';
import { Builder, FACE, L, RGB } from './builder';
import { addEmitter, addLight, addObject, addTree, Ctx, PAL, TREE, tint } from './context';
import { placeName } from './names';
import { bollard, planter, shrub } from './props';
import { PlanEnv, Site, site } from './site';

/** Every elevated walkway in the world runs at this height, so distant bridges always line up. */
export const DECK = 23;
const BW = 2.1; // bridge half width

function parapet(b: Builder, x0: number, z0: number, x1: number, z1: number, y: number, h = 1.05) {
  const t = 0.11;
  if (Math.abs(x1 - x0) > Math.abs(z1 - z0)) b.box(Math.min(x0, x1), y, z0 - t, Math.max(x0, x1), y + h, z0 + t);
  else b.box(x0 - t, y, Math.min(z0, z1), x0 + t, y + h, Math.max(z0, z1));
}

/** Dog-leg stair between two levels. Occupies x -1.9..1.9, z 0..zl. Enter and leave at z = 0. */
export function stairTower(b: Builder, y0: number, y1: number, color: RGB) {
  const H = y1 - y0;
  let n = Math.max(2, Math.round(H / 2.2));
  if (n % 2) n++;
  const per = Math.max(3, Math.round(H / n / 0.18));
  const rise = H / n / per;
  const run = 0.3;
  const L0 = per * run;
  const zl = L0 + 1.8 * 2;
  for (let i = 0; i < n; i++) {
    const up = i % 2 === 0;
    const y = y0 + (i * H) / n;
    b.set(L.RAW, color, 0.12);
    if (up) {
      b.push(-0.95, y, 1.8, 0);
      b.stairs(0, 0, 0, 1.8, per, rise, run, 0, 0.2);
      b.pop();
    } else {
      b.push(0.95, y, 1.8 + L0, Math.PI);
      b.stairs(0, 0, 0, 1.8, per, rise, run, 0, 0.2);
      b.pop();
    }
    const yt = y + H / n;
    if (up) b.box(-1.9, yt - 0.22, zl - 1.8, 1.9, yt, zl);
    else b.box(-1.9, yt - 0.22, 0, 1.9, yt, 1.8);
    b.set(L.BOARD, color, 0.12);
    // Outer guards: solid at the far landing, waist-high along the flights.
    if (up) {
      b.box(-1.9, yt, zl - 0.18, 1.9, yt + 1.05, zl);
      b.box(-2.05, y + H / n - 0.2, 1.8 + L0, -1.9, yt + 1.05, zl);
      b.box(1.9, y + H / n - 0.2, 1.8 + L0, 2.05, yt + 1.05, zl);
    }
  }
  // Central spine and side walls with long slots.
  b.set(L.BOARD, color, 0.12);
  b.box(-0.05, y0 - 2, 1.8, 0.05, y1 + 1, 1.8 + L0);
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? 1.9 : -2.08, x1 = sx > 0 ? 2.08 : -1.9;
    b.box(x0, y0 - 2, 1.8, x1, y1 + 1.05, 2.3);
    b.box(x0, y0 - 2, 1.3 + L0, x1, y1 + 1.05, 1.8 + L0);
    b.colBox(x0, y0 - 2, 2.3, x1, y1 + 1.05, 1.3 + L0);
    b.ghost(() => {
      for (let y = y0 + 0.4; y < y1; y += 1.15) b.box(x0, y, 2.3, x1, y + 0.16, 1.3 + L0, FACE.NZ | FACE.PZ);
    });
  }
  return zl;
}

function concrete(env: PlanEnv): RGB {
  return new Rng(hashInt(env.region, 700)).pick(PAL.concrete);
}

export function planMonolith(env: PlanEnv): Site[] {
  const s0 = hashInt(env.seed, env.cx, env.cz, 40);
  const rng = new Rng(s0);
  const col = concrete(env);
  const g0 = env.raw(32, 32);
  const sites: Site[] = [];

  if (env.hub) {
    const ss = hashInt(s0, 1);
    sites.push(site({
      kind: 'hub', name: placeName(ss, 'hub'), x: 32, z: 32, seed: ss, r: 30, mutable: false, pad: { x: 32, z: 32, hw: 13, hd: 13, y: Math.min(g0, DECK - 7), falloff: 12 },
      build: (c, s) => buildHub(c, s, env, col),
    }));
    return sites;
  }

  const kinds = ['arch', 'wall', 'suspended', 'ziggurat', 'colonnade', 'stairs', 'blades', 'amphi', 'bunker', 'grove'] as const;
  const kind = rng.weighted<(typeof kinds)[number]>([
    ['arch', 13], ['wall', 12], ['suspended', 13], ['ziggurat', 12], ['colonnade', 13], ['stairs', 9], ['blades', 10], ['amphi', 7], ['bunker', 15], ['grove', 7],
  ]);
  const ss = hashInt(s0, 2);
  const yaw = rng.int(0, 3) * (Math.PI / 2);
  const base = { x: 32, z: 32, seed: ss, yaw, r: 28 };
  const pad = (hw: number, hd = hw) => ({ x: 32, z: 32, hw, hd, y: g0, falloff: Math.min(12, 31 - Math.max(hw, hd)) });
  const mk = (k: string, hw: number, build: Site['build'], extra: Partial<Site> = {}) =>
    sites.push(site({ ...base, kind: k, name: placeName(ss, k), pad: pad(hw), build, ...extra }));

  switch (kind) {
    case 'arch':
      mk('arch', 19, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(3, 5), R = r.float(5, 7.5), H = r.float(17, 25);
        for (let i = 0; i < n; i++) {
          b.push(0, 0, -16 + (i * 32) / (n - 1), 0);
          b.set(r.chance(0.5) ? L.BOARD : L.PANEL, tint(r, col, 0.07), 0.13);
          const k = 1 - i * 0.1;
          b.archWall(-R - 5, R + 5, -3, H * k + (s.feature ? 4 : 0), 2.6, 0, R * k, H * k - R * k - 3);
          b.pop();
        }
        b.set(L.PAVING, [0.62, 0.6, 0.56], 0.2);
        b.box(-3, -1, -21, 3, 0.05, 21);
        addObject(c, s.seed + ':o', r.pick(['bench', 'note', 'chair', 'photo'] as const), 0, 0.05, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
        for (const z of [-8, 8]) bollard(c, 3.5, 0, z);
      });
      break;
    case 'wall':
      mk('wall', 20, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const R = r.float(6, 8.5), H = r.float(20, 27);
        b.set(L.PANEL, tint(r, col), 0.18);
        b.apertureWall(-22, 22, -3, H, 2, r.float(-5, 5), R - 0.9, R);
        // A shallow step carries you through the lowest point of the circle.
        b.set(L.PAVING, [0.6, 0.58, 0.55], 0.2);
        b.box(-9, -1, -9, 9, 0.04, 9);
        b.set(L.RAW, tint(r, col), 0.12);
        b.block(-16, 0, 6, 3, r.float(3, 7), 3);
        b.block(14, 0, -7, 5, 1.1, 2);
        addTree(c, r, r.float(-3, 3), r.chance(0.5) ? 13 : -13, TREE.RED, 1.25);
        addObject(c, s.seed + ':o', r.pick(['bench', 'orb', 'chair'] as const), 5, 0.04, 6, Math.PI, Math.floor(r.next() * 1e9));
      });
      break;
    case 'suspended':
      mk('suspended', 18, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const y = r.float(9, 14), w = r.float(26, 34), d = r.float(16, 24);
        b.set(L.BOARD, tint(r, col), 0.12);
        // One thin blade carries the whole mass.
        b.box(-w * 0.36, -3, -0.7, -w * 0.36 + 5, y, 0.7);
        b.set(L.METAL, PAL.dark, 0.4);
        b.cyl(w * 0.4, -1, d * 0.38, 0.14, 0.14, y + 1, 8);
        b.push(0, y, 0);
        building(c, { w, d, floors: r.int(3, 5) + (s.feature ? 1 : 0), floorH: 3.2, bay: r.pick([3, 4]), style: r.pick(['deep', 'ribbon', 'grid', 'fins'] as const), layer: L.BOARD, color: tint(r, col), accent: PAL.vermilion, ground: 'solid', groundH: 1.6, seed: s.seed, depth: 0 });
        b.set(L.RAW, [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8], 0.1);
        b.quad([-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2]);
        // Coffers under the belly.
        b.ghost(() => { for (let i = 0; i < 7; i++) b.box(-w / 2 + 1 + i * (w - 2) / 7, -0.45, -d / 2, -w / 2 + 1.4 + i * (w - 2) / 7, 0, d / 2, FACE.PY); });
        b.pop();
        b.set(L.PAVING, [0.6, 0.58, 0.55], 0.25);
        b.box(-8, -1, -8, 8, 0.04, 8);
        addLight(c, 0, y - 0.8, 0, [1, 0.85, 0.65], 14, 20, 1);
        addObject(c, s.seed + ':o', r.pick(['chair', 'orb', 'suitcase', 'mirror', 'bench'] as const), 0, 0.04, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
        addEmitter(c, 'bridge', 0, y, 0);
      });
      break;
    case 'ziggurat':
      mk('ziggurat', 21, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(4, 6) + (s.feature ? 1 : 0), h = 3.06, S = 40;
        for (let i = 0; i < n; i++) {
          const w = S - i * 6.4;
          b.set(L.BOARD, tint(r, col, 0.05), 0.12);
          b.box(-w / 2, i ? i * h : -3, -w / 2, w / 2, (i + 1) * h, w / 2, FACE.NY);
          b.ghost(() => b.box(-w / 2 - 0.15, (i + 1) * h - 0.35, -w / 2 - 0.15, w / 2 + 0.15, (i + 1) * h + 0.02, w / 2 + 0.15));
          // Stair cut into the front terrace.
          b.set(L.RAW, tint(r, col), 0.12);
          b.stairs(0, i * h, -w / 2 - 17 * 0.29, 4, 17, h / 17, 0.29, 0.5);
          if (i < n - 1) {
            const t = 1.6;
            for (const [px, pz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
              const x = px * (w / 2 - 1.5), z = pz * (w / 2 - 1.5);
              if (r.chance(0.72)) { planter(b, x, (i + 1) * h, z, t, t, 0.45); addTree(c, r, x, z, TREE.RED, r.float(0.34, 0.5), (i + 1) * h + 0.4); }
            }
            b.ghost(() => { for (let q = 0; q < 5; q++) shrub(b, r.float(-w / 2 + 3, w / 2 - 3), (i + 1) * h, w / 2 - 0.8, r.float(0.4, 0.8), r, r.chance(0.7)); });
          }
        }
        addObject(c, s.seed + ':o', r.pick(['orb', 'chair', 'note', 'reddoor'] as const), 0, n * h, 0, 0, Math.floor(r.next() * 1e9));
      });
      break;
    case 'colonnade':
      mk('colonnade', 20, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(5, 7), sp = 38 / (n - 1), H = r.float(9, 13);
        b.set(L.PAVING, [0.6, 0.58, 0.55], 0.3);
        b.box(-21, -2, -21, 21, 0.04, 21);
        const round = r.chance(0.5);
        for (let i = 0; i < n; i++)
          for (let k = 0; k < n; k++) {
            if (r.chance(0.07)) continue;
            b.set(L.BOARD, tint(r, col, 0.05), 0.12);
            const x = -19 + i * sp, z = -19 + k * sp;
            if (round) b.cyl(x, 0, z, 0.75, 0.75, H, 14, false);
            else b.taper(x, 0, z, 1.05, H, 1.05, 1.7, 1.7);
          }
        // Roof with a regular grid of light wells.
        b.set(L.RAW, tint(r, col), 0.1);
        const hole = sp * 0.5;
        for (let i = 0; i <= n - 1; i++) b.box(-19 + i * sp - (sp - hole) / 2, H, -21, -19 + i * sp + (sp - hole) / 2, H + 1.4, 21);
        b.ghost(() => { for (let k = 0; k <= n - 1; k++) b.box(-21, H + 0.05, -19 + k * sp - (sp - hole) / 2, 21, H + 1.35, -19 + k * sp + (sp - hole) / 2); });
        addTree(c, r, -19 + sp * 1.5, -19 + sp * 1.5, TREE.RED, 0.9, 0.02);
        addObject(c, s.seed + ':o', r.pick(['bench', 'clock', 'chair', 'photo', 'radio'] as const), sp * 0.5, 0.04, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
        addLight(c, 0, H - 1, 0, [1, 0.8, 0.55], 10, 20, 1);
      });
      break;
    case 'stairs':
      mk('stairs', 17, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        // Climbs to a platform with a door standing on it.
        const steps = r.int(52, 76), rise = 0.18, run = 0.3;
        const D = steps * run, H = steps * rise;
        b.set(L.BOARD, tint(r, col), 0.12);
        b.stairs(0, 0, -D / 2 - 3, 5, steps, rise, run, 2);
        b.box(-3.6, -2, D / 2 - 3, 3.6, H, D / 2 + 5);
        b.set(L.PANEL, tint(r, col), 0.15);
        for (const x of [-2.75, 2.75]) {
          // Stepped side walls.
          for (let i = 0; i < 6; i++) {
            const za = -D / 2 - 3 + (i * D) / 6, zb = za + D / 6, y = ((i + 1) * H) / 6 + 1.0;
            b.box(x - 0.25, -2, za, x + 0.25, y, zb);
          }
        }
        addObject(c, s.seed + ':door', 'reddoor', 0, H, D / 2 + 1.6, 0, Math.floor(r.next() * 1e9));
      });
      break;
    case 'blades':
      mk('blades', 21, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(7, 10);
        const ph = r.float(0, 6);
        for (let i = 0; i < n; i++) {
          const z = -20 + (i * 40) / (n - 1);
          const H = 6 + 9 * Math.abs(Math.sin(i * 0.7 + ph)) + (s.feature ? 3 : 0);
          const gap = Math.sin(i * 0.9 + ph) * 10;
          b.set(i % 3 === 1 ? L.PANEL : L.BOARD, tint(r, col, 0.06), 0.14);
          b.box(-21, -3, z - 0.35, gap - 1.7, H, z + 0.35);
          b.box(gap + 1.7, -3, z - 0.35, 21, H, z + 0.35);
          b.box(gap - 1.7, 3.4, z - 0.35, gap + 1.7, H, z + 0.35, FACE.NX | FACE.PX);
        }
        const mid = Math.floor(n / 2);
        addObject(c, s.seed + ':o', r.pick(['chair', 'mirror', 'note', 'photo', 'shoes'] as const), Math.sin(mid * 0.9 + ph) * 10 + 4, 0, -20 + ((mid + 0.5) * 40) / (n - 1), r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'amphi':
      mk('amphi', 20, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = 7;
        b.set(L.PAVING, [0.62, 0.6, 0.56], 0.2);
        b.cyl(0, -1, 0, 7, 7, 1.04, 32);
        for (let i = 0; i < n; i++) {
          const r0 = 8.5 + i * 1.6, r1 = r0 + 1.6, h = 0.42 * (i + 1);
          b.set(L.RAW, tint(r, col, 0.03), 0.12);
          const seg = 22;
          for (let k = 0; k < seg; k++) {
            const a0 = -0.35 + (k / seg) * 3.85, a1 = -0.35 + ((k + 1) / seg) * 3.85;
            if (k % 7 === 3) continue;
            const am = (a0 + a1) / 2;
            b.push(0, 0, 0, am);
            const hw = Math.tan((a1 - a0) / 2) * r1 + 0.02;
            b.box(-hw, -1, r0, hw, h, r1 + (i === n - 1 ? 0.5 : 0), FACE.NY);
            b.pop();
          }
          // Aisles
          for (const k of [3, 10, 17]) {
            const am = -0.35 + ((k + 0.5) / seg) * 3.85;
            b.push(0, 0, 0, am);
            b.box(-1.2, -1, r0, 1.2, h - 0.21, r0 + 0.8, FACE.NY);
            b.box(-1.2, -1, r0 + 0.8, 1.2, h, r1, FACE.NY);
            b.pop();
          }
        }
        // Something is always on stage.
        addObject(c, s.seed + ':o', r.pick(['chair', 'chair', 'radio', 'mirror', 'orb'] as const), 0, 0.04, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'bunker': {
      const theme = rng.weighted<Theme>([['hall', 5], ['stairwell', 4], ['cistern', 3], ['museum', 2], ['conservatory', 2]]);
      mk('public', 19, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.push(0, 0.2, 0);
        building(c, { w: r.pick([18, 22, 28]), d: r.pick([18, 20]), floors: r.int(0, 2) + (s.feature ? 1 : 0), floorH: 4, bay: 4, style: 'deep', sideStyle: 'blank', layer: L.BOARD, color: tint(r, col), accent: PAL.vermilion, ground: 'solid', groundH: 5.6, seed: s.seed, theme, depth: 4 });
        b.pop();
        b.set(L.PAVING, [0.6, 0.58, 0.55], 0.2);
        for (const y of [0, Math.PI]) {
          b.push(0, 0, 0, y);
          b.box(-5.4, -2, -17, -1, 0.1, -6);
          for (const z of [-15, -12]) bollard(c, -0.6, 0.1, z);
          b.pop();
        }
        addTree(c, r, 13, -14, TREE.RED, 1);
        addObject(c, s.seed + ':o', r.pick(['bench', 'sign', 'suitcase'] as const), 3, 0, -14, r.float(-0.5, 0.5), Math.floor(r.next() * 1e9));
      }, { name: placeName(ss, theme), enterable: true, mutable: false });
      break;
    }
    case 'grove':
      mk('grove', 4, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4, d = 5 + i * 1.7;
          addTree(c, r, Math.sin(a) * d, Math.cos(a) * d, r.chance(0.8) ? TREE.RED : TREE.WHITE, r.float(0.8, 1.4));
        }
        b.set(L.RAW, tint(r, col), 0.12);
        b.block(0, -1, 0, 3, 1.4, 3);
        addObject(c, s.seed + ':o', r.pick(['orb', 'note', 'book'] as const), 0, 0.4, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
  }
  return sites;
}

function buildHub(c: Ctx, s: Site, env: PlanEnv, col: RGB) {
  const r = new Rng(s.seed), { b } = c;
  b.baseY = b.f.y;
  const H = DECK - b.f.y;
  const R = 8.5;
  const [n, e, so, w] = env.bridges;
  // Four piers under a square deck with an open middle.
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    b.set(L.BOARD, tint(r, col, 0.04), 0.12);
    b.block(x * 5.6, -3, z * 5.6, 2.6, H + 3 - 1, 2.6);
  }
  b.set(L.RAW, tint(r, col), 0.12);
  b.box(-R, H - 1, -R, R, H, R);
  b.ghost(() => {
    for (let i = 0; i < 6; i++) b.box(-R, H - 1.35, -R + 0.6 + i * 3.16, R, H - 1, -R + 1 + i * 3.16, FACE.PY);
  });
  // Bridges reach exactly to the chunk border and continue in the neighbour.
  const arms: [boolean, number][] = [[n, Math.PI], [e, Math.PI / 2], [so, 0], [w, -Math.PI / 2]];
  // The stair takes the first side without a bridge.
  const free = arms.findIndex((a) => !a[0]);
  arms.forEach(([on, yaw], i) => {
    b.push(0, H, 0, yaw);
    b.set(L.BOARD, tint(r, col, 0.03), 0.12);
    if (on) {
      b.box(-BW, -0.9, R, BW, 0, 32);
      b.ghost(() => b.box(-0.7, -1.9, R, 0.7, -0.9, 32, FACE.PY));
      parapet(b, -BW, R, -BW, 32, 0);
      parapet(b, BW, R, BW, 32, 0);
      b.set(L.RAW, tint(r, col), 0.12);
      // One pier near the border keeps the span believable.
      b.block(0, -H - 8, 23, 1.6, H + 8 - 0.9, 1.6);
      parapet(b, -R, R, -BW, R, 0);
      parapet(b, BW, R, R, R, 0);
      addLight(c, 0, 1.2, 20, [1, 0.75, 0.48], 6, 13, 1);
    } else if (i === free) {
      parapet(b, -R, R, -2, R, 0);
      parapet(b, 2, R, R, R, 0);
      b.push(0, -H, R, 0);
      const zl = stairTower(b, 0, H, tint(r, col, 0.03));
      b.pop();
      void zl;
    } else parapet(b, -R, R, R, R, 0);
    b.pop();
  });
  // A small structure on the deck.
  b.push(0, H, 0, r.int(0, 3) * (Math.PI / 2));
  const k = r.int(0, 3);
  b.set(L.PANEL, tint(r, col), 0.18);
  if (k === 0) {
    b.box(-3, 0, -3, 3, 0.4, 3);
    planter(b, 0, 0.4, 0, 3.4, 3.4, 0.5);
    addTree(c, r, 0, 0, TREE.RED, 0.75, 0.7);
  } else if (k === 1) {
    b.push(0, 0, -2);
    b.apertureWall(-4, 4, 0, 6.4, 0.6, 0, 2.7, 2.1);
    b.pop();
  } else if (k === 2) {
    for (const x of [-3, 3]) b.box(x - 0.3, 0, -2.5, x + 0.3, 3.2, 2.5);
    b.box(-3.6, 3.2, -3, 3.6, 3.6, 3);
  } else {
    b.set(L.MARBLE, [0.09, 0.09, 0.1], 0.95);
    b.box(-1.2, 0, -1.2, 1.2, 4 + (s.feature ? 3 : 0), 1.2);
  }
  addObject(c, s.seed + ':bench', 'bench', 0, 0, 5.6, Math.PI, Math.floor(r.next() * 1e9));
  if (r.chance(0.6)) addObject(c, s.seed + ':o', r.pick(['note', 'photo', 'book', 'suitcase', 'clock', 'radio'] as const), 5, 0, -4.5, r.float(0, 6), Math.floor(r.next() * 1e9));
  b.pop();
  addEmitter(c, 'bridge', 0, H, 0);
  addTree(c, r, 0, 0, TREE.RED, 1.1, 0);
}
