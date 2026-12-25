import { centroid, distanceToBoundary, pointInPolygon, rectArea, ringBounds, type Rect } from '@/core/polygon';
import type { Polygon, Pt } from '@/core/types';
import type { FloorSpec } from '@/reconstruction/spec';
import { boundariesOf, boundaryOfDoor, linePoint, piecesOf, type Boundary, type Piece } from './partition';
import { DOOR_HEIGHT, roomInfo, SLAB, WALL, type CoreSpec, type DerivedFloor, type FloorLayout, type Room, type RoomType, type StairSpec, type WallOpening, type WallRun } from './types';

export interface DeriveInput {
  inner: Polygon;
  core: CoreSpec;
  layout: FloorLayout;
  floor: FloorSpec;
  floorCount: number;
  /** Points just inside the entrances; only meaningful on the ground floor. */
  entries: Pt[];
}

/** The hole the flights need in a slab: everything but the arrival landing. */
export function stairVoid(s: StairSpec): Rect {
  const r = s.rect;
  if (s.run === 'u') return s.dir === 1 ? { ...r, u0: r.u0 + s.landing } : { ...r, u1: r.u1 - s.landing };
  return s.dir === 1 ? { ...r, v0: r.v0 + s.landing } : { ...r, v1: r.v1 - s.landing };
}

/** Turns an editable layout into rooms, walls with openings, lights and a list of problems. */
export function deriveFloor(input: DeriveInput): DerivedFloor {
  const { inner, core, layout, floor, floorCount } = input;
  const pieces = piecesOf(inner, layout.cells);
  const boundaries = boundariesOf(inner, pieces);
  const issues: string[] = [];
  const clear = floor.height - SLAB;

  const placed = new Map<Boundary, WallOpening[]>();
  const graph = new Map<Piece, Piece[]>();
  for (const d of layout.doors) {
    const b = boundaryOfDoor(d, boundaries);
    if (!b) {
      issues.push('A door no longer fits its wall and was left out.');
      continue;
    }
    const height = d.kind === 'opening' ? Math.min(2.5, clear - 0.1) : Math.min(DOOR_HEIGHT, clear - 0.08);
    placed.set(b, [...(placed.get(b) ?? []), { doorId: d.id, offset: d.pos, width: d.width, height, kind: d.kind }]);
    if (b.low && b.high) {
      graph.set(b.low, [...(graph.get(b.low) ?? []), b.high]);
      graph.set(b.high, [...(graph.get(b.high) ?? []), b.low]);
    }
  }

  const accessible = reachable(pieces, graph, layout.index === 0 ? input.entries : []);
  const totals = new Map<RoomType, number>();
  for (const p of pieces) totals.set(p.cell.type, (totals.get(p.cell.type) ?? 0) + 1);
  const counts = new Map<RoomType, number>();
  const rooms = pieces.map((p): Room => {
    // A cut-off fragment of an otherwise reachable room is dead space.
    const type: RoomType = p.id !== p.cell.id && !accessible.has(p) ? 'void' : p.cell.type;
    const n = (counts.get(type) ?? 0) + 1;
    counts.set(type, n);
    const info = roomInfo(type);
    return {
      id: p.id, cellId: p.cell.id, type, polygon: p.polygon, area: p.area, centre: labelPoint(p.polygon), accessible: accessible.has(p),
      name: (type === 'void' ? undefined : p.cell.name) ?? (totals.get(type)! > 1 && type !== 'void' ? `${info.label} ${n}` : info.label),
    };
  });
  const cut = rooms.filter((r) => !r.accessible && r.type !== 'void');
  if (cut.length) issues.push(`${cut.length === 1 ? `${cut[0].name} has` : `${cut.length} rooms have`} no way in. Add a door.`);

  const upper = layout.index > 0;
  const top = layout.index === floorCount - 1;
  return {
    index: layout.index,
    elevation: floor.elevation,
    height: floor.height,
    rooms,
    walls: wallsFrom(boundaries, placed),
    slabHoles: core.stairs && upper ? [stairVoid(core.stairs)] : [],
    ceilingHoles: core.stairs && !top ? [stairVoid(core.stairs)] : [],
    lights: rooms.flatMap(lightsIn),
    items: layout.items,
    issues: [...new Set(issues)],
  };
}

function reachable(pieces: Piece[], graph: Map<Piece, Piece[]>, entries: Pt[]): Set<Piece> {
  const start = pieces.filter((p) => p.cell.type === 'stairs' || entries.some((e) => pointInPolygon(e, p.polygon)));
  if (!start.length && pieces.length) start.push(pieces.reduce((a, b) => (b.area > a.area ? b : a)));
  const seen = new Set(start);
  const queue = [...start];
  while (queue.length) {
    for (const n of graph.get(queue.pop()!) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/** Joins boundary stretches along one line into continuous walls. */
function wallsFrom(boundaries: Boundary[], openings: Map<Boundary, WallOpening[]>): WallRun[] {
  const lines = new Map<string, Boundary[]>();
  for (const b of boundaries) {
    const key = `${b.axis}${Math.round(b.at / 0.02)}`;
    const l = lines.get(key);
    if (l) l.push(b);
    else lines.set(key, [b]);
  }
  const out: WallRun[] = [];
  for (const list of lines.values()) {
    list.sort((a, b) => a.from - b.from);
    let run: Boundary[] = [];
    const flush = () => {
      if (!run.length) return;
      const { axis, at } = run[0];
      // Reach half a wall further at both ends so corners close; the overlap is hidden inside the wall it meets.
      const from = run[0].from - WALL / 2;
      const to = Math.max(...run.map((r) => r.to)) + WALL / 2;
      const seen = new Set<string>();
      out.push({
        a: linePoint(axis, at, from),
        b: linePoint(axis, at, to),
        thickness: WALL,
        line: { axis, at },
        openings: run
          .flatMap((r) => openings.get(r) ?? [])
          .filter((o) => !seen.has(o.doorId) && seen.add(o.doorId))
          .map((o) => ({ ...o, offset: o.offset - from }))
          .sort((a, b) => a.offset - b.offset),
      });
      run = [];
    };
    for (const b of list) {
      if (run.length && b.from > Math.max(...run.map((r) => r.to)) + 0.02) flush();
      run.push(b);
    }
    flush();
  }
  return out;
}

/** A point well inside the room, for its label and for placing the visitor. */
export function labelPoint(p: Polygon): Pt {
  const c = centroid(p.outer);
  let best: Pt = c;
  let bestD = pointInPolygon(c, p) ? distanceToBoundary(c, p) : -1;
  const b = ringBounds(p.outer);
  if (bestD < 0.3 * Math.min(b.u1 - b.u0, b.v1 - b.v0)) {
    for (let i = 1; i < 8; i++) {
      for (let j = 1; j < 8; j++) {
        const q: Pt = [b.u0 + ((b.u1 - b.u0) * i) / 8, b.v0 + ((b.v1 - b.v0) * j) / 8];
        if (!pointInPolygon(q, p)) continue;
        const d = distanceToBoundary(q, p);
        if (d > bestD + 0.05) [best, bestD] = [q, d];
      }
    }
  }
  return best;
}

function lightsIn(room: Room): Pt[] {
  if (room.type === 'void' || room.type === 'stairs') return [];
  const b = ringBounds(room.polygon.outer);
  const spacing = room.area > 400 ? 7 : room.area > 60 ? 4.5 : 3.6;
  const nu = Math.max(1, Math.round((b.u1 - b.u0) / spacing));
  const nv = Math.max(1, Math.round((b.v1 - b.v0) / spacing));
  const out: Pt[] = [];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const p: Pt = [b.u0 + ((b.u1 - b.u0) * (i + 0.5)) / nu, b.v0 + ((b.v1 - b.v0) * (j + 0.5)) / nv];
      if (pointInPolygon(p, room.polygon) && (nu * nv === 1 || distanceToBoundary(p, room.polygon) > 0.4)) out.push(p);
    }
  }
  return out.length || rectArea(b) < 1 ? out : [room.centre];
}
