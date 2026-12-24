import { hashInt, Rng } from '../../core/rng';
import type { InteriorData, InteriorMods, Theme, WorldObject } from '../../core/types';
import { Builder, L, RGB } from '../arch/builder';
import { PAL, TreeSpec } from '../arch/context';
import { buildPassage, P_H, P_HALF, P_L } from '../arch/passage';
import { buildObject } from '../arch/props';
import { furnishMain, furnishSide } from './furnish';
import { addWindows, buildShell, IntCtx, LEVEL, Look, makeVariation, Room, roomD, roomW, Side, WALL, wallFrame, windowLight } from './rooms';

interface Rect { x0: number; z0: number; x1: number; z1: number }
const overlaps = (a: Rect, b: Rect, m = 0) => a.x0 < b.x1 + m && a.x1 > b.x0 - m && a.z0 < b.z1 + m && a.z1 > b.z0 - m;

const LOOKS: Record<Theme, Look> = {
  library: { wall: L.PLASTER, wallColor: [0.46, 0.36, 0.27], floor: L.WOOD, floorColor: [0.4, 0.26, 0.17], floorGloss: 0.55, ceil: L.WOOD, ceilColor: [0.34, 0.23, 0.16] },
  museum: { wall: L.PLASTER, wallColor: [0.84, 0.82, 0.78], floor: L.MARBLE, floorColor: [0.62, 0.6, 0.57], floorGloss: 0.7, ceil: L.PLASTER, ceilColor: [0.8, 0.79, 0.76] },
  hotel: { wall: L.PLASTER, wallColor: [0.3, 0.38, 0.35], floor: L.MARBLE, floorColor: [0.42, 0.38, 0.34], floorGloss: 0.75, ceil: L.PLASTER, ceilColor: [0.6, 0.54, 0.45] },
  hall: { wall: L.BOARD, wallColor: [0.6, 0.58, 0.55], floor: L.PANEL, floorColor: [0.46, 0.45, 0.44], floorGloss: 0.55, ceil: L.RAW, ceilColor: [0.5, 0.49, 0.47] },
  cistern: { wall: L.BRICK, wallColor: [0.5, 0.42, 0.35], floor: L.TILE, floorColor: [0.4, 0.38, 0.34], floorGloss: 0.4, ceil: L.BRICK, ceilColor: [0.46, 0.38, 0.32] },
  conservatory: { wall: L.PANEL, wallColor: [0.68, 0.65, 0.6], floor: L.PAVING, floorColor: [0.58, 0.55, 0.5], floorGloss: 0.35, ceil: L.PANEL, ceilColor: [0.66, 0.64, 0.6] },
  stairwell: { wall: L.BOARD, wallColor: [0.62, 0.59, 0.55], floor: L.PAVING, floorColor: [0.5, 0.48, 0.45], floorGloss: 0.4, ceil: L.RAW, ceilColor: [0.5, 0.48, 0.46] },
};

const shift = (c: RGB, t: number): RGB => [c[0] * (1 + 0.12 * t), c[1] * (1 - 0.1 * t), c[2] * (1 - 0.2 * t)];

/** Room taken up outside a wall by a passage whose opening is centred at `at`. */
function passageRect(r: Room, s: Side, at: number): Rect {
  const f = wallFrame(r, s);
  const S = Math.sin(f.yaw), C = Math.cos(f.yaw);
  // Passage frame is the wall frame turned by 180 degrees, so its +x runs towards the wall's -x.
  const pts = [[at + 1.6, 0], [at - P_L - 1.6, -8]].map(([x, z]) => [f.x + x * C + z * S, f.z - x * S + z * C]);
  return { x0: Math.min(pts[0][0], pts[1][0]), x1: Math.max(pts[0][0], pts[1][0]), z0: Math.min(pts[0][1], pts[1][1]), z1: Math.max(pts[0][1], pts[1][1]) };
}

export interface InteriorRequest {
  id: string;
  seed: number;
  theme: Theme;
  name: string;
  mods: InteriorMods;
}

export function generateInterior(q: InteriorRequest): InteriorData {
  const rng = new Rng(q.seed);
  const theme = q.theme;
  const v = makeVariation(q.seed, q.mods.variant);
  const look0 = LOOKS[theme];
  const look: Look = { ...look0, wallColor: shift(look0.wallColor, v.tint) };

  const dims: Record<Theme, [number, number, number]> = {
    library: [rng.float(24, 28), rng.float(34, 48), 9.4],
    museum: [rng.float(20, 26), rng.float(30, 44), 6.6],
    hotel: [rng.float(20, 25), rng.float(26, 34), 6.2],
    hall: [rng.float(26, 34), rng.float(46, 68), rng.float(15, 21)],
    cistern: [rng.float(28, 38), rng.float(38, 54), 7.6],
    conservatory: [rng.float(20, 26), rng.float(28, 40), 9.5],
    stairwell: [15, 15, rng.float(26, 40)],
  };
  const [w, d, h] = dims[theme];
  const mk = (id: number, x0: number, z0: number, x1: number, z1: number, hh: number, use: Room['use'], sunk = 0): Room => ({ id, x0, z0, x1, z1, h: hh, sunk, use, holes: [[], [], [], []] });
  const main = mk(1, -w / 2, 0, w / 2, d, h, 'main', theme === 'cistern' ? 0.85 : 0);
  const rooms: Room[] = [main];
  const reserved: Rect[] = [];

  // Entrance in the south wall.
  const at0 = w / 2 + P_L * 0.25;
  main.holes[0].push({ a: at0 - P_HALF, b: at0 + P_HALF, y0: 0, y1: P_H, kind: 'passage' });
  reserved.push(passageRect(main, 0, at0));

  // Exit: opposite wall, or at the head of the stair.
  const stair = theme === 'stairwell' ? planStair(main) : null;
  const at1 = stair ? stair.exitAt : w / 2;
  const s1: Side = stair ? stair.exitSide : 2;
  const exitY = stair ? stair.exitY : 0;
  main.holes[s1].push({ a: at1 - P_HALF, b: at1 + P_HALF, y0: exitY, y1: exitY + P_H, kind: 'passage' });
  if (!stair) reserved.push(passageRect(main, s1, at1));

  const attach = (r: Rng, count: number) => {
    let tries = 0;
    while (count > 0 && tries++ < 90) {
      const parent = r.chance(0.55) ? main : r.pick(rooms);
      let s = r.int(0, 3) as Side;
      if (stair && parent === main) s = 1; // the only wall whose foot is clear of the climb
      const f = wallFrame(parent, s);
      const corridor = parent.use !== 'corridor' && r.chance(0.42);
      const along = corridor ? r.float(2.8, 3.2) : r.float(7, 13);
      const out = corridor ? r.float(16, 34) : r.float(7, 13);
      const hh = corridor ? 2.9 : r.float(3.6, Math.max(4, Math.min(6, parent.h)));
      const dw = corridor ? 1.5 : f.len < 5 ? 1.5 : r.float(1.6, 3);
      const cAt = f.len < 5 ? f.len / 2 : r.float(1.4 + dw, f.len - 1.4 - dw);
      const dh = Math.min(hh - 0.5, corridor ? 2.4 : r.float(2.4, 3.4));
      if (parent.holes[s].some((o) => o.a < cAt + dw / 2 + 0.7 && o.b > cAt - dw / 2 - 0.7)) continue;
      if (parent.h - 0.4 < dh) continue;
      const lat = corridor ? 0 : r.float(-0.3, 0.3) * (along - dw - 1);
      const S = Math.sin(f.yaw), C = Math.cos(f.yaw);
      const P = (x: number, z: number) => [f.x + x * C + z * S, f.z - x * S + z * C];
      const p0 = P(cAt + lat - along / 2, -WALL), p1 = P(cAt + lat + along / 2, -WALL - out);
      const rect = { x0: Math.min(p0[0], p1[0]), x1: Math.max(p0[0], p1[0]), z0: Math.min(p0[1], p1[1]), z1: Math.max(p0[1], p1[1]) };
      if (rooms.some((o) => o !== parent && overlaps(rect, o, WALL + 0.15))) continue;
      if (reserved.some((o) => overlaps(rect, o, 0.4))) continue;
      const room = mk(rooms.length + 1, rect.x0, rect.z0, rect.x1, rect.z1, hh, corridor ? 'corridor' : 'side');
      parent.holes[s].push({ a: cAt - dw / 2, b: cAt + dw / 2, y0: 0, y1: dh, kind: 'door' });
      const os = ((s + 2) % 4) as Side;
      const of = wallFrame(room, os);
      const [wx, wz] = P(cAt, -WALL);
      const oS = Math.sin(of.yaw), oC = Math.cos(of.yaw);
      const oa = (wx - of.x) * oC - (wz - of.z) * oS;
      room.holes[os].push({ a: oa - dw / 2, b: oa + dw / 2, y0: 0, y1: dh, kind: 'door' });
      rooms.push(room);
      count--;
    }
  };
  attach(rng.fork(5), { library: 4, museum: 6, hotel: 6, hall: 3, cistern: 3, conservatory: 3, stairwell: 2 }[theme]);
  // Rooms gained later come from their own stream, so the ones you know stay where they were.
  if (q.mods.extraRooms > 0) attach(new Rng(hashInt(q.seed, 4242)), q.mods.extraRooms);

  // Windows go wherever nothing stands behind the wall.
  const behind = (r: Room, s: Side) => (a: number, b: number) => {
    const f = wallFrame(r, s);
    const S = Math.sin(f.yaw), C = Math.cos(f.yaw);
    const p0 = [f.x + a * C - S, f.z - a * S - C], p1 = [f.x + b * C - 2 * S, f.z - b * S - 2 * C];
    const rect = { x0: Math.min(p0[0], p1[0]), x1: Math.max(p0[0], p1[0]), z0: Math.min(p0[1], p1[1]), z1: Math.max(p0[1], p1[1]) };
    return rooms.some((o) => o !== r && overlaps(rect, o, 0.2)) || reserved.some((o) => overlaps(rect, o, 0.2));
  };
  const win: Partial<Record<Theme, [number, number, number, number]>> = {
    library: [1.6, 2.4, 5.4, 8.6],
    hotel: [1.7, 2.6, 0.9, 4.9],
    hall: [2.4, 4.6, 4, h - 3],
    conservatory: [2.6, 1.6, 0.6, 7.6],
  };
  const wp = win[theme];
  const sunSide = rng.pick([1, 3] as const);
  if (wp) addWindows(main, sunSide, ...wp, behind(main, sunSide));
  if (wp && (theme === 'conservatory' || theme === 'hall')) addWindows(main, 2, ...wp, behind(main, 2));
  for (const r of rooms) if (r.use === 'side' && theme !== 'cistern' && theme !== 'museum' && r.id % 2 === 0) addWindows(r, sunSide, 1.3, 1.6, 0.9, Math.min(3, r.h - 0.6), behind(r, sunSide));

  const b = new Builder();
  const beams = new Builder();
  beams.solid = false;
  const trees: TreeSpec[] = [];
  const objects: WorldObject[] = [];
  const c: IntCtx = { b, beams, look, theme, v, id: q.id, trees, objects, passages: [], lights: [], emitters: [], places: [], structures: [], slots: [], ground: () => LEVEL, data: { rooms: [] } };

  for (const r of rooms) {
    buildShell(c, r);
    windowLight(c, r);
    const rr = new Rng(hashInt(q.seed, r.id, 91));
    if (r === main) furnishMain(c, r, rr);
    else furnishSide(c, r, rr);
  }
  if (stair) buildStair(c, main, stair);

  for (const [i, s, at, y] of [[0, 0, at0, 0], [1, s1, at1, exitY]] as [number, Side, number, number][]) {
    const f = wallFrame(main, s);
    b.push(f.x, LEVEL + y, f.z, f.yaw);
    b.push(at, 0, 0, Math.PI);
    buildPassage(b, `${q.id}#${i}`, { hasDoor: false }, c.passages, c.lights);
    b.room = main.id;
    b.sky = 1;
    b.set(L.PANEL, [look.wallColor[0] * 0.75, look.wallColor[1] * 0.75, look.wallColor[2] * 0.75], 0.2);
    b.ghost(() => {
      b.box(-P_HALF - 0.35, 0, -0.16, -P_HALF, P_H + 0.35, 0);
      b.box(P_HALF, 0, -0.16, P_HALF + 0.35, P_H + 0.35, 0);
      b.box(-P_HALF, P_H, -0.16, P_HALF, P_H + 0.35, 0);
      b.set(L.FLAT, [1, 0.6, 0.36], 0, 0.5);
      b.box(-0.35, P_H + 0.1, -0.18, 0.35, P_H + 0.16, -0.16);
    });
    b.pop();
    b.pop();
  }

  b.room = main.id;
  const prefix = q.id + ':';
  for (const o of objects) {
    o.id = prefix + o.id;
    const r = rooms.find((k) => o.x > k.x0 && o.x < k.x1 && o.z > k.z0 && o.z < k.z1);
    b.room = r?.id ?? main.id;
    b.sky = 1;
    b.ceilY = 1e4;
    buildObject(b, o);
  }

  const T = new Float32Array(trees.length * 7);
  trees.forEach((t, i) => T.set([t.x, t.y, t.z, t.yaw, t.scale, t.species, t.tint], i * 7));
  return {
    id: q.id,
    theme,
    name: q.name,
    variant: q.mods.variant,
    arch: b.finish(),
    beams: beams.empty ? null : beams.finish(),
    colliders: b.finishColliders(),
    trees: T,
    objects,
    passages: c.passages,
    lights: c.lights,
    emitters: c.emitters,
    hasWater: theme === 'cistern',
    rooms: c.data.rooms,
  };
}

// --- the stairwell -----------------------------------------------------------------------------

interface StairPlan { flights: number; rise: number; exitSide: Side; exitAt: number; exitY: number }
const SW = 2.1; // stair width
/** Starts on the west wall: the south wall has the entrance in it. */
const stairSide = (k: number) => (3 - (k % 4)) as Side;

function planStair(r: Room): StairPlan {
  const flights = Math.max(6, Math.floor((r.h - 5) / 2.88));
  const rise = 2.88;
  // Flight k runs along wall stairSide(k), ending on a corner landing. The exit opens off the last one.
  const exitSide = stairSide(flights - 1);
  return { flights, rise, exitSide, exitAt: 1.5, exitY: flights * rise };
}

function buildStair(c: IntCtx, r: Room, p: StairPlan) {
  const { b } = c;
  const len = Math.min(roomW(r), roomD(r));
  const steps = 16;
  const landing = 3;
  const run = (len - landing * 2) / steps;
  b.room = r.id;
  b.sky = 1;
  for (let k = 0; k < p.flights; k++) {
    // Climb direction runs against the wall frame's +x so that successive walls follow on.
    const f = wallFrame(r, stairSide(k));
    const y = LEVEL + k * p.rise;
    b.baseY = y;
    b.push(f.x, y, f.z, f.yaw);
    b.set(L.RAW, PAL.concrete[2], 0.15);
    // from x = len - landing down to x = landing
    b.push(len - landing, 0, SW / 2, -Math.PI / 2);
    b.stairs(0, 0, 0, SW, steps, p.rise / steps, run, 0, 0.24);
    b.pop();
    b.box(0, p.rise - 0.26, 0, landing, p.rise, landing);
    b.set(L.BOARD, PAL.concrete[0], 0.13);
    b.ghost(() => {
      // Stepped balustrade on the open side.
      for (let i = 0; i < 8; i++) {
        const xa = len - landing - ((i + 1) * (len - landing * 2)) / 8, xb = xa + (len - landing * 2) / 8;
        b.box(xa, (i * p.rise) / 8 - 0.2, SW, xb, ((i + 1) * p.rise) / 8 + 0.95, SW + 0.12);
      }
    });
    for (let i = 0; i < 8; i++) {
      const xa = len - landing - ((i + 1) * (len - landing * 2)) / 8, xb = xa + (len - landing * 2) / 8;
      b.colBox(xa, (i * p.rise) / 8 - 0.2, SW, xb, ((i + 1) * p.rise) / 8 + 0.95, SW + 0.12);
    }
    // Landing guards on its two open edges, leaving room for the next flight.
    b.box(landing, p.rise - 0.26, SW + 0.12, landing + 0.12, p.rise + 0.95, landing);
    if (k === p.flights - 1) b.box(0, p.rise - 0.26, landing, landing + 0.12, p.rise + 0.95, landing + 0.12);
    else b.box(SW, p.rise - 0.26, landing, landing + 0.12, p.rise + 0.95, landing + 0.12);
    b.pop();
    if (k % 2 === 1) {
      const S = Math.sin(f.yaw), C = Math.cos(f.yaw);
      const lx = f.x + 1.5 * C + 1.5 * S, lz = f.z - 1.5 * S + 1.5 * C;
      c.lights.push({ x: lx, y: y + p.rise + 2, z: lz, r: 4, g: 2.8, b: 1.6, radius: 9, room: r.id, mode: 0 });
    }
  }
}
