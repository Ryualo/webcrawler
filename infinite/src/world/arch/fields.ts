import { hashInt, Rng } from '../../core/rng';
import { FACE, L } from './builder';
import { building } from './building';
import { addEmitter, addObject, addTree, PAL, TREE, tint } from './context';
import { placeName } from './names';
import { shrub, streetLamp } from './props';
import { PlanEnv, Site, site } from './site';

export function planFields(env: PlanEnv): Site[] {
  const s0 = hashInt(env.seed, env.cx, env.cz, 80);
  const rng = new Rng(s0);
  const sites: Site[] = [];
  const x = rng.float(26, 38), z = rng.float(26, 38);
  const g = env.raw(x, z);
  const ss = hashInt(s0, 2);
  type K = 'none' | 'tree' | 'door' | 'stones' | 'lamps' | 'house' | 'watertower' | 'stairs' | 'chairs' | 'moongate' | 'phone' | 'copse';
  let kind = rng.weighted<K>([['none', 34], ['tree', 13], ['door', 5], ['stones', 7], ['lamps', 6], ['house', 9], ['watertower', 5], ['stairs', 5], ['chairs', 4], ['moongate', 6], ['phone', 3], ['copse', 9]]);
  if (g < 0.5) kind = 'none';
  const yaw = rng.float(0, 6.28);
  const mk = (k: string, r: number, build: Site['build'], extra: Partial<Site> = {}) =>
    sites.push(site({ kind: k, name: placeName(ss, k), x, z, yaw, seed: ss, r: 26, pad: r ? { x, z, hw: r, hd: r, y: g, falloff: 9 } : undefined, build, ...extra }));

  switch (kind) {
    case 'tree':
      mk('tree', 0, (c, s) => {
        const r = new Rng(s.seed);
        addTree(c, r, 0, 0, r.weighted([[TREE.RED, 5], [TREE.WHITE, 2], [TREE.OLIVE, 4], [TREE.BARE, 2]]), r.float(1.6, 2.3));
        const [wx, wy, wz] = c.b.world(2.6, 0, 1.4);
        if (r.chance(0.7)) addObject(c, s.seed + ':bench', r.pick(['bench', 'bench', 'chair', 'suitcase'] as const), 2.6, c.ground(wx, wz) - (wy - 0), 1.4, Math.PI / 2, Math.floor(r.next() * 1e8) * 3);
      });
      break;
    case 'copse':
      mk('grove', 0, (c, s) => {
        const r = new Rng(s.seed);
        const sp = r.pick([TREE.POPLAR, TREE.OCHRE, TREE.OLIVE]);
        for (let i = 0; i < 11; i++) {
          const a = i * 2.399, d = 2 + Math.sqrt(i) * 4;
          addTree(c, r, Math.sin(a) * d, Math.cos(a) * d, sp, r.float(0.9, 1.4));
        }
      }, { notable: false });
      break;
    case 'door':
      mk('door', 2, (c, s) => {
        c.b.set(L.RAW, [0.6, 0.58, 0.55], 0.12);
        c.b.block(0, -0.8, 0, 3, 0.95, 2);
        addObject(c, s.seed + ':door', 'reddoor', 0, 0.15, 0, 0, s.seed % 1e9);
      });
      break;
    case 'stones':
      mk('stones', 11, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(9, 13);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.2832;
          b.push(Math.sin(a) * 10, 0, Math.cos(a) * 10, a);
          b.set(L.BOARD, tint(r, PAL.concrete[i % 5], 0.06), 0.12);
          b.box(-0.9, -2, -0.35, 0.9, i === 0 && s.feature ? 9 : r.float(3.4, 5.4), 0.35);
          b.pop();
        }
        addObject(c, s.seed + ':o', r.pick(['orb', 'chair', 'photo', 'shoes'] as const), 0, 0, 0, r.float(0, 6), Math.floor(r.next() * 1e9));
      });
      break;
    case 'lamps':
      // Street lamps with no street. They are always on.
      mk('lamps', 0, (c, s) => {
        for (let i = -2; i <= 2; i++) {
          const [wx, , wz] = c.b.world(0, 0, i * 10.5);
          const y = c.ground(wx, wz) - c.b.f.y;
          streetLamp(c, 0, y, i * 10.5, Math.PI / 2, i === 1 ? 2 : 0);
        }
        const [wx, , wz] = c.b.world(2, 0, 0);
        if (s.seed % 2) addObject(c, s.seed + ':o', 'phone', 2.2, c.ground(wx, wz) - c.b.f.y, 0, -Math.PI / 2, s.seed % 1e9);
      });
      break;
    case 'house':
      mk('house', 13, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.push(0, 0.25, 0);
        building(c, { w: 14, d: 18, floors: 1 + (s.feature ? 1 : 0), floorH: 3.1, bay: 3.4, style: r.pick(['punched', 'grid'] as const), layer: r.pick([L.PLASTER, L.BRICK, L.BOARD]), color: tint(r, r.pick(PAL.concrete)), accent: PAL.vermilion, ground: 'solid', groundH: 3.6, seed: s.seed, theme: r.pick(['hotel', 'library', 'stairwell'] as const), depth: 3 });
        b.pop();
        b.set(L.PAVING, [0.6, 0.58, 0.55], 0.2);
        for (const y of [0, Math.PI]) { b.push(0, 0, 0, y); for (let i = 0; i < 3; i++) b.box(-4.4, -0.8, -11 - i * 1.7, -2, 0.08, -9.4 - i * 1.7 + (i ? 0 : 0.5)); b.pop(); }
        addTree(c, r, 10, -8, r.pick([TREE.OLIVE, TREE.RED, TREE.BARE]), 1.3);
        addObject(c, s.seed + ':o', r.pick(['chair', 'suitcase', 'umbrella', 'shoes'] as const), 1.4, 0, -10.4, r.float(-0.6, 0.6), Math.floor(r.next() * 1e9));
      }, { name: placeName(ss, 'house'), enterable: true, mutable: false });
      break;
    case 'watertower':
      mk('watertower', 7, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        b.set(L.BOARD, tint(r, PAL.concrete[1]), 0.12);
        const H = r.float(15, 21) + (s.feature ? 4 : 0);
        b.cyl(0, -2, 0, 1.9, 1.5, H, 18, false);
        b.ghost(() => {
          b.cyl(0, H - 4, 0, 1.5, 7, 4.5, 28, false);
          b.cyl(0, H + 0.5, 0, 7, 7, 2.6, 28);
          b.cyl(0, H + 3.1, 0, 7.2, 1, 1.4, 28);
        });
        addEmitter(c, 'mast', 0, H, 0);
      });
      break;
    case 'stairs':
      mk('stairs', 9, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const n = r.int(26, 40);
        b.set(L.BOARD, tint(r, PAL.concrete[2]), 0.12);
        const e = b.stairs(0, 0, -n * 0.15, 3, n, 0.18, 0.3, 1.5);
        b.box(-1.5, -1.5, e.z, 1.5, e.y, e.z + 2.4, FACE.NZ);
        addObject(c, s.seed + ':o', r.pick(['chair', 'note', 'photo', 'book'] as const), 0, e.y, e.z + 1.2, 0, Math.floor(r.next() * 1e9));
      });
      break;
    case 'chairs':
      mk('chairs', 6, (c, s) => {
        const r = new Rng(s.seed);
        const n = r.int(6, 9);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.2832;
          if (i === 2) continue;
          addObject(c, `${s.seed}:c${i}`, 'chair', Math.sin(a) * 3.2, 0, Math.cos(a) * 3.2, a, i === 0 ? 4 : 5 + i * 2 + (i % 2 ? 0 : 1));
        }
      });
      break;
    case 'moongate':
      mk('wall', 6, (c, s) => {
        const r = new Rng(s.seed), { b } = c;
        b.baseY = b.f.y;
        const R = r.float(3.4, 5);
        b.set(L.PANEL, tint(r, PAL.concrete[0]), 0.16);
        b.apertureWall(-R - 3, R + 3, -2.5, R * 2 + 2, 1, 0, R - 0.5, R);
        shrub(b, R + 2, 0, 1.4, 0.8, r);
        addTree(c, r, -R - 1, 5, TREE.RED, 1.2);
      });
      break;
    case 'phone':
      mk('door', 2, (c, s) => {
        c.b.set(L.RAW, [0.6, 0.58, 0.55], 0.12);
        c.b.block(0, -0.8, 0, 2, 0.86, 2);
        addObject(c, s.seed + ':phone', 'phone', 0, 0.06, 0, 0, s.seed % 1e9);
      });
      break;
  }
  // Sparse trees that ignore the composition.
  if (kind === 'none' || kind === 'lamps') {
    const ts = hashInt(s0, 4);
    sites.push(site({
      kind: 'meadow', name: '', x: 32, z: 32, seed: ts, notable: false,
      build: (c, s) => {
        const r = new Rng(s.seed);
        const n = r.chance(0.4) ? r.int(1, 3) : 0;
        for (let i = 0; i < n; i++) {
          const tx = r.float(-26, 26), tz = r.float(-26, 26);
          const [wx, , wz] = c.b.world(tx, 0, tz);
          if (c.ground(wx, wz) > 0.3) addTree(c, r, tx, tz, r.pick([TREE.OLIVE, TREE.OCHRE, TREE.POPLAR]), r.float(0.9, 1.5));
        }
      },
    }));
  }
  return sites;
}
