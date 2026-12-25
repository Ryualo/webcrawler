import { dist, insetPolygon, leftNormal, lerpPt, pointSegment, rectPolygon, ringsOf, subtract } from '@/core/polygon';
import type { Polygon, Pt } from '@/core/types';
import { stairShape, stairSteps } from '@/interior/stairs';
import { EXTERIOR_WALL, roomInfo, SLAB, type CoreSpec, type DerivedFloor, type FloorFinish, type WallRun } from '@/interior/types';
import { openingsOn, type Opening } from './facade';
import { MeshSet, shade, type MeshArrays, type MeshWriter } from './mesh';
import type { BuildingSpec } from './spec';

export type SurfaceKey = 'facade' | 'plaster' | 'trim' | 'cap' | 'ceiling' | `floor-${FloorFinish}`;

/** A window unit. Units of one size are drawn as instances of a single frame. */
export interface WindowUnit {
  at: Pt;
  z: number;
  angle: number;
  width: number;
  height: number;
}

export interface DoorLeaf {
  id: string;
  /** Hinge point, building space, at floor level. */
  hinge: Pt;
  z: number;
  /** Direction from hinge to latch when closed. */
  angle: number;
  width: number;
  height: number;
  kind: 'door' | 'elevator' | 'entrance';
}

export interface FloorDetail {
  index: number;
  surfaces: Partial<Record<SurfaceKey, MeshArrays>>;
  windows: WindowUnit[];
  doors: DoorLeaf[];
  lights: { at: Pt; z: number }[];
}

const FINISH: Record<FloorFinish, string> = { wood: '#b08a62', tile: '#b9b7b0', carpet: '#7c858a', concrete: '#97968f' };
const PAINT = '#e4dfd5';
const POCHE = '#2f3536';
const CEILING = '#ece9e2';

type Hole = { from: number; to: number; z0: number; z1: number };

/** One face of a wall with rectangular holes, as the fewest quads. Front is right of a→b. */
function face(w: MeshWriter, a: Pt, b: Pt, z0: number, z1: number, holes: Hole[], colour: string): void {
  const l = dist(a, b);
  if (l < 1e-4) return;
  const at = (d: number) => lerpPt(a, b, d / l);
  let cursor = 0;
  for (const h of [...holes].sort((x, y) => x.from - y.from)) {
    const from = Math.max(h.from, cursor);
    const to = Math.min(h.to, l);
    if (to <= from) continue;
    if (from > cursor + 1e-4) w.wall(at(cursor), at(from), z0, z1, colour, cursor);
    w.wall(at(from), at(to), z0, Math.max(z0, h.z0), colour, from);
    w.wall(at(from), at(to), Math.min(z1, h.z1), z1, colour, from);
    cursor = to;
  }
  if (cursor < l - 1e-4) w.wall(at(cursor), b, z0, z1, colour, cursor);
}

/** Windows that a partition runs into are narrowed to the larger side, or dropped. */
function settleWindows(openings: Opening[], a: Pt, b: Pt, walls: WallRun[]): Opening[] {
  const l = dist(a, b);
  const ends = walls.flatMap((w) => [w.a, w.b]);
  const hits = ends.map((e) => ({ hit: pointSegment(e, a, b) })).filter(({ hit }) => hit.d < EXTERIOR_WALL + 0.15).map(({ hit }) => hit.t * l);
  return openings.flatMap((o) => {
    if (o.kind === 'door') return [o];
    let from = o.offset - o.width / 2;
    let to = o.offset + o.width / 2;
    for (const h of hits) {
      if (h < from - 0.08 || h > to + 0.08) continue;
      if (h - from > to - h) to = h - 0.12;
      else from = h + 0.12;
    }
    return to - from < 0.45 ? [] : [{ ...o, offset: (from + to) / 2, width: to - from }];
  });
}

/**
 * Builds one storey in full: exterior walls with thickness, real openings, rooms, partitions
 * and stairs. Everything is in building space.
 */
export function buildFloorDetail(spec: BuildingSpec, index: number, derived: DerivedFloor | null, core: CoreSpec | null, wallThickness: number): FloorDetail {
  const set = new MeshSet<SurfaceKey>();
  const floor = spec.floors[index];
  const z0 = floor.elevation;
  const z1 = z0 + floor.height;
  const top = z1 - SLAB;
  const out: FloorDetail = { index, surfaces: {}, windows: [], doors: [], lights: [] };
  const inner = insetPolygon(spec.footprint, wallThickness);
  const aligned = inner && inner.outer.length === spec.footprint.outer.length ? inner : null;
  const innerEdges = aligned ? ringsOf(aligned).flatMap((r) => r.map((p, i): [Pt, Pt] => [p, r[(i + 1) % r.length]])) : null;

  spec.edges.forEach((e, k) => {
    const dir: Pt = [(e.b[0] - e.a[0]) / e.length, (e.b[1] - e.a[1]) / e.length];
    const n = leftNormal(e.a, e.b);
    const openings = settleWindows(openingsOn(spec, floor, k), e.a, e.b, derived?.walls ?? []);
    const holes: Hole[] = openings.map((o) => ({ from: o.offset - o.width / 2, to: o.offset + o.width / 2, z0: z0 + o.sill, z1: z0 + o.sill + o.height }));
    face(set.get('facade'), e.a, e.b, z0, z1, holes, spec.wallColour);
    if (innerEdges) {
      const [ia, ib] = innerEdges[k];
      const shift = (ia[0] - e.a[0]) * dir[0] + (ia[1] - e.a[1]) * dir[1];
      const l = dist(ia, ib);
      // The inner face looks the other way, so it is written from b to a.
      if ((ib[0] - ia[0]) * dir[0] + (ib[1] - ia[1]) * dir[1] > 0) {
        face(set.get('plaster'), ib, ia, z0, top, holes.map((h) => ({ ...h, from: l - (h.to - shift), to: l - (h.from - shift) })), PAINT);
        set.get('cap').quad([...e.a, top + 0.002], [...e.b, top + 0.002], [...ib, top + 0.002], [...ia, top + 0.002], POCHE);
      }
    }
    openings.forEach((o, i) => {
      const h = holes[i];
      const outA = lerpPt(e.a, e.b, h.from / e.length);
      const outB = lerpPt(e.a, e.b, h.to / e.length);
      const inA: Pt = [outA[0] + n[0] * wallThickness, outA[1] + n[1] * wallThickness];
      const inB: Pt = [outB[0] + n[0] * wallThickness, outB[1] + n[1] * wallThickness];
      const t = set.get('trim');
      const colour = shade(PAINT, 0.94);
      t.wall(outA, inA, h.z0, h.z1, colour);
      t.wall(inB, outB, h.z0, h.z1, colour);
      t.quad([...outA, h.z1], [...inA, h.z1], [...inB, h.z1], [...outB, h.z1], colour);
      t.quad([...outA, h.z0], [...outB, h.z0], [...inB, h.z0], [...inA, h.z0], colour);
      const angle = Math.atan2(dir[1], dir[0]);
      const mid = (d: number, depth: number): Pt => {
        const p = lerpPt(e.a, e.b, d / e.length);
        return [p[0] + n[0] * depth, p[1] + n[1] * depth];
      };
      if (o.kind === 'window') out.windows.push({ at: mid(o.offset, wallThickness * 0.45), z: h.z0, angle, width: o.width, height: o.height });
      else out.doors.push({ id: `entrance-${k}-${i}`, hinge: mid(h.from, wallThickness * 0.4), z: z0, angle, width: o.width, height: o.height, kind: 'entrance' });
    });
  });

  if (derived) writeRooms(set, derived, z0, top);
  else if (aligned) set.get('floor-concrete').polygon(aligned, z0, true, FINISH.concrete);
  if (derived) {
    for (const wall of derived.walls) writePartition(set, wall, z0, top, out.doors);
    out.lights = derived.lights.map((at) => ({ at, z: top }));
  }
  if (core?.stairs) writeStairs(set, core, spec, index);
  out.surfaces = set.toArrays();
  return out;
}

function writeRooms(set: MeshSet<SurfaceKey>, derived: DerivedFloor, z0: number, top: number): void {
  for (const room of derived.rooms) {
    const info = roomInfo(room.type);
    const cut = (p: Polygon, holes: typeof derived.slabHoles) => (holes.length && room.type === 'stairs' ? subtract(p, ...holes.map(rectPolygon)) : [p]);
    for (const p of cut(room.polygon, derived.slabHoles)) set.get(`floor-${info.finish}`).polygon(p, z0, true, FINISH[info.finish]);
    for (const p of cut(room.polygon, derived.ceilingHoles)) set.get('ceiling').polygon(p, top, false, CEILING);
  }
  // The cut edge of the slab around the stairwell.
  for (const h of derived.ceilingHoles) {
    const ring = rectPolygon(h).outer;
    for (let i = 0; i < 4; i++) set.get('trim').wall(ring[(i + 1) % 4], ring[i], top, top + SLAB, shade(PAINT, 0.85));
  }
}

function writePartition(set: MeshSet<SurfaceKey>, wall: WallRun, z0: number, top: number, doors: DoorLeaf[]): void {
  const l = dist(wall.a, wall.b);
  if (l < 0.02) return;
  const n = leftNormal(wall.a, wall.b);
  const h = wall.thickness / 2;
  const off = (p: Pt, s: number): Pt => [p[0] + n[0] * h * s, p[1] + n[1] * h * s];
  const holes: Hole[] = wall.openings.map((o) => ({ from: o.offset - o.width / 2, to: o.offset + o.width / 2, z0, z1: z0 + o.height }));
  const w = set.get('plaster');
  face(w, off(wall.a, -1), off(wall.b, -1), z0, top, holes, PAINT);
  face(w, off(wall.b, 1), off(wall.a, 1), z0, top, holes.map((x) => ({ ...x, from: l - x.to, to: l - x.from })), PAINT);
  w.wall(off(wall.a, 1), off(wall.a, -1), z0, top, PAINT);
  w.wall(off(wall.b, -1), off(wall.b, 1), z0, top, PAINT);
  set.get('cap').quad([...off(wall.a, -1), top + 0.004], [...off(wall.b, -1), top + 0.004], [...off(wall.b, 1), top + 0.004], [...off(wall.a, 1), top + 0.004], POCHE);
  const angle = Math.atan2(wall.b[1] - wall.a[1], wall.b[0] - wall.a[0]);
  wall.openings.forEach((o, i) => {
    const hole = holes[i];
    const a = lerpPt(wall.a, wall.b, hole.from / l);
    const b = lerpPt(wall.a, wall.b, hole.to / l);
    const t = set.get('trim');
    const c = o.kind === 'elevator' ? '#8f9698' : '#f0ece3';
    t.wall(off(a, -1), off(a, 1), z0, hole.z1, c);
    t.wall(off(b, 1), off(b, -1), z0, hole.z1, c);
    t.quad([...off(a, -1), hole.z1], [...off(a, 1), hole.z1], [...off(b, 1), hole.z1], [...off(b, -1), hole.z1], c);
    if (o.kind !== 'opening') doors.push({ id: o.doorId, hinge: a, z: z0, angle, width: o.width, height: o.height, kind: o.kind });
  });
}

function writeStairs(set: MeshSet<SurfaceKey>, core: CoreSpec, spec: BuildingSpec, index: number): void {
  const shape = stairShape(core.stairs!);
  const floor = spec.floors[index];
  const w = set.get('floor-concrete');
  const rail = set.get('trim');
  const angle = core.stairs!.run === 'u' ? 0 : Math.PI / 2;
  const block = (writer: MeshWriter, s0: number, s1: number, w0: number, w1: number, z0: number, z1: number, colour: string) => {
    const [x, y] = shape.toPlan((s0 + s1) / 2, (w0 + w1) / 2);
    writer.box(x, y, s1 - s0, w1 - w0, z0, z1, colour, angle, true);
  };
  const last = index === spec.floors.length - 1;
  if (!last) {
    const { steps, half } = stairSteps(shape, floor.height);
    for (const s of steps) {
      block(w, s.s0, s.s1, s.w0, s.w1, floor.elevation + Math.max(0, s.top - 0.36), floor.elevation + s.top, '#a29d92');
      const inner = s.w0 === 0 ? s.w1 : s.w0 - 0.04;
      block(rail, s.s0, s.s1, inner, inner + 0.04, floor.elevation + s.top + 0.82, floor.elevation + s.top + 0.92, '#4a4f50');
    }
    for (let i = 0; i < steps.length; i += 4) {
      const s = steps[i];
      block(rail, s.s0, s.s0 + 0.03, s.w0 === 0 ? s.w1 : s.w0 - 0.04, s.w0 === 0 ? s.w1 + 0.04 : s.w0, floor.elevation + s.top, floor.elevation + s.top + 0.85, '#4a4f50');
    }
    block(w, half.s0, half.s1, half.w0, half.w1, floor.elevation + half.top - 0.2, floor.elevation + half.top, '#a29d92');
  }
  if (index === 0 && !last) {
    // Close off the space under the returning flight.
    block(set.get('plaster'), shape.landing, shape.landing + 0.08, shape.width / 2, shape.width, floor.elevation, floor.elevation + floor.height * 0.72, PAINT);
  }
  if (last && index > 0) {
    block(rail, shape.landing, shape.landing + 0.05, 0, shape.width / 2, floor.elevation + 0.95, floor.elevation + 1.02, '#4a4f50');
    block(rail, shape.landing, shape.landing + 0.03, 0, shape.width / 2, floor.elevation, floor.elevation + 0.9, '#8d9293');
  }
}

