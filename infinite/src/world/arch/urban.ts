import { hashInt, Rng } from '../../core/rng';
import { Biome, Theme } from '../../core/types';
import { building, BuildingSpec, FacadeStyle } from './building';
import { L, RGB } from './builder';
import { addEmitter, addObject, addTree, Ctx, PAL, TREE, tint } from './context';
import { placeName } from './names';
import { coveredCar, planter, shrub, streetLamp } from './props';
import { PlanEnv, Site, site } from './site';

/** Colours and proportions shared by a whole region. */
function regionStyle(region: number, flooded: boolean) {
  const r = new Rng(hashInt(region, 900));
  const colors: RGB[] = flooded
    ? [[0.6, 0.58, 0.52], [0.52, 0.55, 0.53], [0.64, 0.56, 0.48]]
    : [[0.7, 0.67, 0.62], [0.62, 0.62, 0.61], [0.72, 0.64, 0.56], [0.58, 0.55, 0.52], [0.76, 0.72, 0.66]];
  r.shuffle(colors);
  const styles: FacadeStyle[] = r.shuffle(['grid', 'ribbon', 'fins', 'loggia', 'punched', 'deep']);
  return { colors: colors.slice(0, 3), styles: styles.slice(0, 4), accent: r.pick([PAL.vermilion, [0.16, 0.26, 0.28], [0.45, 0.3, 0.14]] as RGB[]) };
}

const LAYERS = [L.BOARD, L.PANEL, L.RAW, L.PLASTER, L.BRICK];

function spec(rng: Rng, env: PlanEnv, o: Partial<BuildingSpec> & Pick<BuildingSpec, 'w' | 'd' | 'floors' | 'seed'>): BuildingSpec {
  const st = regionStyle(env.region, env.biome === Biome.Flooded);
  return {
    floorH: rng.pick([3, 3.1, 3.3]),
    bay: rng.pick([2.6, 3, 3.4, 3.8]),
    style: rng.pick(st.styles),
    sideStyle: rng.chance(0.5) ? 'blank' : undefined,
    layer: rng.pick(LAYERS),
    color: tint(rng, rng.pick(st.colors), 0.06),
    accent: st.accent,
    ground: rng.pick(['solid', 'pilotis', 'solid', 'arcade'] as const),
    groundH: rng.float(3.8, 4.8),
    depth: 2,
    ...o,
  };
}

export type UrbanKind = 'slab' | 'twin' | 'court' | 'tower' | 'public' | 'park' | 'plaza' | 'terraced';

export function urbanKind(seed: number, cx: number, cz: number, flooded: boolean): UrbanKind {
  const r = new Rng(hashInt(seed, cx, cz, 31));
  return r.weighted<UrbanKind>(
    flooded
      ? [['slab', 20], ['twin', 12], ['court', 10], ['tower', 12], ['public', 18], ['park', 12], ['plaza', 8], ['terraced', 8]]
      : [['slab', 18], ['twin', 15], ['court', 13], ['tower', 15], ['public', 15], ['park', 11], ['plaza', 7], ['terraced', 6]],
  );
}

/** Rough building masses for the far horizon: x, z, w, h, d relative to the chunk. Mirrors planUrban. */
export function urbanMassing(seed: number, cx: number, cz: number, flooded: boolean): number[] {
  const kind = urbanKind(seed, cx, cz, flooded);
  const r = new Rng(hashInt(seed, cx, cz, 32));
  const f = floorsFor(kind, r, flooded);
  const h = f * 3.1 + 4.3;
  switch (kind) {
    case 'slab': return [32, 26, 44, h, 14];
    case 'twin': return [32, 18, 42, h, 12, 32, 46, 42, h * 0.8, 12];
    case 'court': return [32, 15, 46, h, 12, 15, 38, 12, h, 32, 49, 38, 12, h, 32];
    case 'tower': return [32, 32, 22, h, 22];
    case 'public': return [32, 34, 34, h, 24];
    case 'terraced': return [32, 32, 44, h * 0.5, 34, 32, 36, 36, h, 20];
    default: return [];
  }
}

function floorsFor(kind: UrbanKind, r: Rng, flooded: boolean): number {
  const k = flooded ? 0.7 : 1;
  switch (kind) {
    case 'slab': return Math.round(r.int(7, 15) * k);
    case 'twin': return Math.round(r.int(5, 11) * k);
    case 'court': return Math.round(r.int(4, 8) * k);
    case 'tower': return Math.round(r.int(16, 30) * k);
    case 'public': return r.int(2, 5);
    case 'terraced': return Math.round(r.int(7, 10) * k);
    default: return 0;
  }
}

function lawnTrees(c: Ctx, rng: Rng, spots: [number, number][], flooded: boolean) {
  for (const [x, z] of spots) {
    const sp = flooded ? rng.pick([TREE.BARE, TREE.OLIVE, TREE.BARE]) : rng.pick([TREE.OCHRE, TREE.OLIVE, TREE.OCHRE, TREE.POPLAR]);
    addTree(c, rng, x, z, sp, rng.float(0.8, 1.2));
  }
}

export function planUrban(env: PlanEnv): Site[] {
  const flooded = env.biome === Biome.Flooded;
  const { seed, cx, cz } = env;
  const kind = urbanKind(seed, cx, cz, flooded);
  const fr = new Rng(hashInt(seed, cx, cz, 32));
  const floors = floorsFor(kind, fr, flooded);
  const s0 = hashInt(seed, cx, cz, 33);
  const rng = new Rng(s0);
  const level = flooded ? 0.18 : env.level ? 3.34 : env.raw(32, 32) + 0.14;
  const sites: Site[] = [];
  const street = site({ kind: 'street', name: '', x: 32, z: 32, seed: hashInt(s0, 1), mutable: false, notable: false, build: (c, s) => buildStreet(c, s, flooded, kind) });
  if (env.level || flooded) sites.push(street);

  const pad = (hw: number, hd: number, x = 32, z = 32) => ({ x, z, hw, hd, y: flooded ? -0.35 : level - 0.14, falloff: flooded ? 3 : 7 });
  const flip = rng.chance(0.5) ? Math.PI : 0;
  const quarter = kind === 'tower' || kind === 'public' ? rng.int(0, 3) * (Math.PI / 2) : flip;

  if (kind === 'public') {
    const theme = rng.weighted<Theme>(
      flooded
        ? [['cistern', 5], ['hotel', 3], ['library', 2], ['museum', 1], ['stairwell', 1]]
        : [['library', 4], ['museum', 4], ['hotel', 4], ['hall', 2], ['conservatory', 1], ['stairwell', 1]],
    );
    const ss = hashInt(s0, 2);
    sites.push(site({
      kind: 'public', name: placeName(ss, theme), x: 32, z: 32, yaw: quarter, seed: ss, enterable: true, mutable: false, pad: pad(21, 21), r: 30,
      build: (c, s) => {
        const r = new Rng(s.seed);
        const { b } = c;
        const w = r.pick([26, 30, 34]), d = r.pick([20, 24]);
        // Broad plinth with steps on both faces.
        b.baseY = b.f.y - 0.5;
        b.set(L.PAVING, [0.68, 0.66, 0.62], 0.2);
        const ph = 0.72;
        b.box(-w / 2 - 4, -2, -d / 2 - 4, w / 2 + 4, ph, d / 2 + 4);
        for (const y of [0, Math.PI]) {
          b.push(0, 0, 0, y);
          b.stairs(-3.2, -0.18, -d / 2 - 4 - 5 * 0.36, 9, 5, 0.18, 0.36, 1.2);
          b.pop();
        }
        b.push(0, ph, 0);
        building(c, { ...spec(r, env, { w, d, floors, seed: s.seed }), floorH: 4.2, bay: r.pick([3.2, 4.2]), style: r.pick(['fins', 'deep', 'grid'] as const), sideStyle: r.pick(['fins', 'deep', 'blank'] as const), ground: r.chance(0.6) ? 'arcade' : 'solid', groundH: 5.2, theme, feature: s.feature });
        b.pop();
        addObject(c, s.seed + ':bench', 'bench', w / 2 + 2.2, ph, 0, Math.PI / 2, r.next() * 1e9);
        for (const sx of [-1, 1]) {
          planter(b, sx * (w / 2 + 1.6), ph, -d / 2 - 2, 3, 3);
          addTree(c, r, sx * (w / 2 + 1.6), -d / 2 - 2, flooded ? TREE.BARE : TREE.RED, 0.55, ph + 0.5);
        }
      },
    }));
    return sites;
  }

  if (kind === 'park') {
    const ss = hashInt(s0, 3);
    sites.push(site({
      kind: 'park', name: placeName(ss, 'park'), x: 32, z: 32, yaw: quarter, seed: ss, r: 24, pad: pad(23, 23),
      build: (c, s) => {
        const r = new Rng(s.seed);
        const { b } = c;
        b.set(L.PAVING, [0.62, 0.6, 0.56], 0.2);
        b.baseY = b.f.y - 0.3;
        b.box(-1.6, -0.5, -23, 1.6, 0.03, 23);
        b.box(-23, -0.5, -1.6, -1.6, 0.03, 1.6);
        b.box(1.6, -0.5, -1.6, 23, 0.03, 1.6);
        b.cyl(0, -0.5, 0, 6, 6, 0.55, 28);
        // Centrepiece
        const k = r.int(0, 2);
        b.set(L.RAW, tint(r, PAL.concrete[2]), 0.15);
        if (k === 0) { b.block(0, 0.05, 0, 2.6, 0.7, 2.6); b.ghost(() => { b.push(0, 3.6, 0, r.float(0, 1)); b.apertureWall(-2, 2, -2.9, 2.2, 0.8, 0.2, 0.1, 1.35); b.pop(); }); b.colBox(-2, 0, -0.5, 2, 5, 0.5); }
        else if (k === 1) { b.set(L.MARBLE, [0.1, 0.1, 0.11], 0.95); b.sphere(0, 2.2, 0, 2.1, 32); }
        else addObject(c, s.seed + ':clock', 'clock', 0, 0.05, 0, 0.3, r.next() * 1e9);
        const spots: [number, number][] = [];
        for (let i = 0; i < 13; i++) {
          const x = r.float(-21, 21), z = r.float(-21, 21);
          if (Math.abs(x) < 3.4 || Math.abs(z) < 3.4 || Math.hypot(x, z) < 8.5) continue;
          if (spots.some(([a, d]) => Math.hypot(a - x, d - z) < 5)) continue;
          spots.push([x, z]);
        }
        lawnTrees(c, r, spots, flooded);
        for (let i = 0; i < 4; i++) {
          const a = i * Math.PI / 2 + Math.PI / 4;
          if (r.chance(0.75)) addObject(c, s.seed + ':bench' + i, 'bench', Math.sin(a) * 5, 0.05, Math.cos(a) * 5, a, Math.floor(r.next() * 1e9));
        }
        for (let i = 0; i < 9; i++) shrub(b, r.float(4, 21) * (r.chance(0.5) ? 1 : -1), 0, r.float(4, 21) * (r.chance(0.5) ? 1 : -1), r.float(0.5, 1), r);
      },
    }));
    return sites;
  }

  if (kind === 'plaza') {
    const ss = hashInt(s0, 4);
    sites.push(site({
      kind: 'plaza', name: placeName(ss, 'plaza'), x: 32, z: 32, yaw: quarter, seed: ss, r: 26, pad: pad(23, 23),
      build: (c, s) => {
        const r = new Rng(s.seed);
        const { b } = c;
        b.baseY = b.f.y - 0.3;
        b.set(L.PAVING, [0.7, 0.67, 0.62], 0.25);
        b.box(-23, -1, -23, 23, 0.04, 23);
        const v = r.int(0, 2);
        b.set(L.PANEL, tint(r, PAL.concrete[0]), 0.2);
        if (v === 0) {
          // Slabs leaning on nothing.
          for (let i = 0; i < 5; i++) b.taper(-14 + i * 7, 0.04, r.float(-1, 1), 1, 9 + i * 1.6, 6, 0.8, 6 - i * 0.5);
        } else if (v === 1) {
          for (let i = 0; i < 6; i++) b.block(0, 0.04 + i * 0.34, 0, 17 - i * 2.4, 0.34, 17 - i * 2.4);
          b.block(0, 2.08, 0, 1.4, 11, 1.4);
        } else {
          b.push(0, 0, 0);
          b.archWall(-9, 9, 0, 13, 3, 0, 5, 6);
          b.pop();
        }
        for (let i = 0; i < 4; i++) {
          const x = (i % 2 ? 1 : -1) * 17, z = (i < 2 ? 1 : -1) * 17;
          planter(b, x, 0.04, z, 5, 5);
          addTree(c, r, x, z, flooded ? TREE.BARE : TREE.RED, 0.8, 0.5);
          if (r.chance(0.7)) addObject(c, s.seed + ':bench' + i, 'bench', x * 0.72, 0.04, z, x > 0 ? -Math.PI / 2 : Math.PI / 2, Math.floor(r.next() * 1e9));
        }
        if (r.chance(0.5)) addObject(c, s.seed + ':clock', 'clock', 12, 0.04, 0, r.float(0, 3), Math.floor(r.next() * 1e9));
      },
    }));
    return sites;
  }

  // Housing.
  const style = new Rng(hashInt(s0, 5));
  const parts: [number, number, number, number, number, number][] = [];
  if (kind === 'slab') parts.push([32, 26, 44, 14, floors, flip]);
  if (kind === 'twin') parts.push([32, 18, 42, 12, floors, 0], [32, 46, 42, 12, Math.max(3, Math.round(floors * 0.8)), Math.PI]);
  if (kind === 'court') parts.push([32, 15, 46, 12, floors, 0], [15, 38, 32, 12, floors, -Math.PI / 2], [49, 38, 32, 12, floors, Math.PI / 2]);
  if (kind === 'tower') parts.push([32, 32, 22, 22, floors, quarter]);
  if (kind === 'terraced') parts.push([32, 36, 36, 20, floors, 0]);
  const hotel = kind === 'slab' && rng.chance(0.3);
  const shared = spec(style, env, { w: 1, d: 1, floors: 1, seed: 1 });
  parts.forEach(([x, z, w, d, f, yaw], i) => {
    const ss = hashInt(s0, 10 + i);
    const enter = (hotel || (kind === 'tower' && rng.chance(0.25))) && i === 0;
    const depthD = enter ? Math.max(d, 18) : d;
    sites.push(site({
      kind: kind === 'tower' ? 'tower' : 'slab', name: placeName(ss, kind === 'tower' ? 'tower' : enter ? 'hotel' : 'slab'),
      x, z, yaw, seed: ss, r: 26, enterable: enter, mutable: !enter, notable: enter || kind === 'tower', pad: i === 0 ? pad(23, 23) : undefined,
      build: (c, s) => {
        const r = new Rng(s.seed);
        building(c, { ...shared, ...(s.seed !== ss ? spec(r, env, { w: 1, d: 1, floors: 1, seed: 1 }) : {}), w, d: depthD, floors: f + (s.seed !== ss ? r.int(-1, 2) : 0), seed: s.seed, theme: enter ? 'hotel' : undefined, ground: enter ? 'solid' : shared.ground, groundH: Math.max(shared.groundH, 4.2), lift: enter ? (flooded ? 0.6 : 0.2) : 0, feature: s.feature });
        if (kind === 'terraced') {
          const { b } = c;
          // Planted setbacks in front of the main volume.
          for (let k = 0; k < 4; k++) {
            b.set(shared.layer, tint(r, shared.color), 0.12);
            const h = (4 - k) * 3;
            b.box(-22, h - 3, -13 - 3.2 * k - 0.2, 22, h, -10 - 3.2 * k + (k ? 0.2 : 0));
            b.ghost(() => { for (let q = 0; q < 6; q++) shrub(b, r.float(-20, 20), h, -11.6 - 3.2 * k, r.float(0.5, 0.9), r, r.chance(0.6)); });
          }
        }
      },
    }));
  });
  const gs = hashInt(s0, 20);
  sites.push(site({
    kind: 'yard', name: '', x: 32, z: 32, seed: gs, notable: false, r: 14,
    build: (c, s) => {
      const r = new Rng(s.seed);
      const spots: [number, number][] =
        kind === 'slab' ? [[-16, 9], [-8, 14], [2, 10], [11, 15], [18, 9]] : kind === 'twin' ? [[-14, 0], [-4, 1], [7, -1], [16, 0]] : kind === 'court' ? [[-3, 4], [5, 10], [0, 18]] : kind === 'tower' ? [[-17, -17], [17, -17], [17, 17], [-17, 17]] : [];
      lawnTrees(c, r, spots.filter(() => r.chance(0.85)), flooded);
      if (r.chance(0.7) && spots.length) addObject(c, s.seed + ':bench', 'bench', spots[0][0] + 3.4, 0, spots[0][1] + 1.6, r.float(-0.2, 0.2), Math.floor(r.next() * 1e9));
      if (r.chance(0.22) && spots.length > 1) addObject(c, s.seed + ':x', r.pick(['chair', 'suitcase', 'shoes', 'phone', 'mirror', 'radio'] as const), spots[1][0] + 2.6, 0, spots[1][1] - 2.2, r.float(0, 6), Math.floor(r.next() * 1e9));
      for (let i = 0; i < 5 && spots.length; i++) {
        const t = r.pick(spots);
        shrub(c.b, t[0] + r.float(-3, 3), 0, t[1] + r.float(-2, 2), r.float(0.4, 0.8), r);
      }
    },
  }));
  return sites;
}

/** Pavements, lamps and what was left at the kerb. Roads themselves live in the terrain shader. */
function buildStreet(c: Ctx, s: Site, flooded: boolean, kind: UrbanKind) {
  const { b } = c;
  const r = new Rng(s.seed);
  const y = flooded ? 0.18 : 0.14 + 3.2;
  b.push(0, y - b.f.y, 0);
  b.baseY = y - 0.14;
  const inner = kind === 'park' ? 24 : 23, outer = 26.6;
  const hard = kind !== 'park' && kind !== 'slab' && kind !== 'twin' && !flooded;
  for (let side = 0; side < 4; side++) {
    b.push(0, 0, 0, side * Math.PI / 2);
    const n = flooded ? 6 : 1;
    const len = outer + inner;
    for (let i = 0; i < n; i++) {
      const a = -outer + (len * i) / n, e = -outer + (len * (i + 1)) / n;
      const drop = flooded ? (r.chance(0.32) ? r.float(0.24, 0.5) : r.float(0, 0.07)) : 0;
      b.set(L.PAVING, tint(r, [0.62, 0.6, 0.57], 0.05), 0.2);
      b.box(a, -1.6, -outer, e - (flooded ? 0.05 : 0), -drop, -inner);
      b.set(L.RAW, [0.7, 0.68, 0.64], 0.15);
      b.box(a, -1.6, -outer - 0.24, e, 0.02 - drop, -outer);
    }
    // Lamps, spaced so that neighbouring blocks alternate.
    for (const lx of [-14, 12]) if (r.chance(flooded ? 0.72 : 0.92)) streetLamp(c, lx, 0, -outer + 0.7, Math.PI, flooded || r.chance(0.04) ? 0 : 1);
    if (!flooded && r.chance(0.5)) coveredCar(b, r.float(-20, 20), -0.14, -28.2, Math.PI / 2 + (r.chance(0.5) ? Math.PI : 0), r);
    if (!flooded) {
      for (const tx of [-20, -8, 4, 18]) if (r.chance(0.45)) addTree(c, r, tx, -outer + 0.9, TREE.OCHRE, 0.62, 0);
      if (r.chance(0.14)) addObject(c, s.seed + ':st' + side, r.pick(['phone', 'sign', 'suitcase', 'umbrella', 'chair'] as const), r.float(-6, 0), 0, -inner - 0.6, r.float(0, 6), Math.floor(r.next() * 1e9));
    } else if (r.chance(0.22)) addObject(c, s.seed + ':st' + side, r.pick(['suitcase', 'sign', 'chair', 'umbrella', 'photo'] as const), r.float(-6, 0), 0, -inner - 0.8, r.float(0, 6), Math.floor(r.next() * 1e9));
    b.pop();
  }
  if (hard) {
    b.set(L.PAVING, [0.6, 0.58, 0.55], 0.2);
    b.box(-inner, -1.6, -inner, inner, -0.01, inner);
  }
  if (flooded) addEmitter(c, 'water', -28, -0.2, 0);
  b.pop();
}
