import { clamp, intersect, lineInside, pointInPolygon, polygonArea, rectInside, rectPolygon, type Rect } from '@/core/polygon';
import { Rng } from '@/core/rng';
import type { Polygon, Pt } from '@/core/types';
import { roomInfo, type Cell, type CoreSpec, type Door, type RoomType, type StairSpec } from './types';

/** A connected piece of a cell. An odd outline can cut one cell into several. */
export interface Piece {
  id: string;
  cell: Cell;
  polygon: Polygon;
  area: number;
}

/** A stretch of wall line with the piece on its low-coordinate and high-coordinate side. */
export interface Boundary {
  axis: 'u' | 'v';
  at: number;
  from: number;
  to: number;
  low: Piece | null;
  high: Piece | null;
}

const EPS = 0.011;
const MIN_PIECE = 0.7;

export function piecesOf(inner: Polygon, cells: Cell[]): Piece[] {
  const out: Piece[] = [];
  for (const cell of cells) {
    const { u0, u1, v0, v1 } = cell.rect;
    if (u1 - u0 < 0.02 || v1 - v0 < 0.02) continue;
    const polys = rectInside(inner, cell.rect, 0.001) ? [rectPolygon(cell.rect)] : intersect(inner, rectPolygon(cell.rect));
    polys
      .map((polygon) => ({ polygon, area: polygonArea(polygon) }))
      .filter((p) => p.area >= MIN_PIECE)
      .sort((a, b) => b.area - a.area)
      .forEach((p, i) => out.push({ id: i ? `${cell.id}#${i}` : cell.id, cell, ...p }));
  }
  return out;
}

export const linePoint = (axis: 'u' | 'v', at: number, pos: number): Pt => (axis === 'u' ? [at, pos] : [pos, at]);

export function boundariesOf(inner: Polygon, pieces: Piece[]): Boundary[] {
  const byCell = new Map<Cell, Piece[]>();
  for (const p of pieces) byCell.set(p.cell, [...(byCell.get(p.cell) ?? []), p]);
  const cells = [...byCell.keys()];
  const out: Boundary[] = [];
  const locate = (cell: Cell, pt: Pt) => byCell.get(cell)!.find((p) => pointInPolygon(pt, p.polygon)) ?? null;
  for (const axis of ['u', 'v'] as const) {
    const lo = (r: Rect) => (axis === 'u' ? [r.u0, r.v0, r.v1] : [r.v0, r.u0, r.u1]);
    const hi = (r: Rect) => (axis === 'u' ? [r.u1, r.v0, r.v1] : [r.v1, r.u0, r.u1]);
    const starts = cells.map((c) => ({ c, k: lo(c.rect) })).sort((a, b) => a.k[0] - b.k[0]);
    for (const a of cells) {
      const [at, a0, a1] = hi(a.rect);
      // Binary search for cells that start where this one ends.
      let i = 0;
      let j = starts.length;
      while (i < j) {
        const m = (i + j) >> 1;
        if (starts[m].k[0] < at - EPS) i = m + 1;
        else j = m;
      }
      for (; i < starts.length && starts[i].k[0] <= at + EPS; i++) {
        const { c: b, k } = starts[i];
        const from = Math.max(a0, k[1]);
        const to = Math.min(a1, k[2]);
        if (b === a || to - from < 0.02) continue;
        for (const [f, t] of lineInside(inner, axis, at, from, to)) {
          const mid = (f + t) / 2;
          out.push({ axis, at, from: f, to: t, low: locate(a, linePoint(axis, at - 0.03, mid)), high: locate(b, linePoint(axis, at + 0.03, mid)) });
        }
      }
    }
  }
  return out;
}

/** The stretch of a stairwell's edge where you can step on or off: beside the arrival landing. */
export function landingRect(s: StairSpec): Rect {
  const r = s.rect;
  if (s.run === 'u') return s.dir === 1 ? { ...r, u1: r.u0 + s.landing } : { ...r, u0: r.u1 - s.landing };
  return s.dir === 1 ? { ...r, v1: r.v0 + s.landing } : { ...r, v0: r.v1 - s.landing };
}

const isPublic = (p: Piece) => !!roomInfo(p.cell.type).circulation && p.cell.unit === undefined && p.cell.type !== 'stairs';

/** How acceptable it is to walk through a room to reach the next one. */
const THROUGH: Partial<Record<RoomType, number>> = {
  living: 4, dining: 4, sales: 4, shop: 5, cafe: 5, openplan: 4, workshop: 4, warehouse: 4, kitchen: 6, library: 7, study: 9, utility: 9,
  office: 11, meeting: 11, classroom: 12, lab: 12, staffroom: 11, breakroom: 8, bedroom: 14, guestroom: 14, stockroom: 9, storage: 30, bathroom: 45, wc: 45, stairs: 2,
};

function cost(from: Piece, to: Piece): number {
  const a = from.cell;
  const b = to.cell;
  if (a.type === 'void' || b.type === 'void' || a.type === 'elevator') return Infinity;
  if (isPublic(from)) {
    if (isPublic(to)) return 0.1;
    if (b.type === 'stairs') return 0.2;
    if (b.type === 'elevator') return 0.5;
    if (b.unit !== undefined) return b.type === 'hall' ? 1 : b.type === 'living' ? 2 : 60;
    return 1;
  }
  const base = a.type === 'hall' ? 1 : (THROUGH[a.type] ?? 15);
  if (b.type === 'elevator') return base + 20;
  if (a.unit !== b.unit) return a.unit !== undefined && isPublic(to) ? base + 1 : base + 200;
  return base + (b.type === 'hall' ? 0 : 0.5);
}

const NARROW = new Set<RoomType>(['bathroom', 'wc', 'storage', 'utility']);
const WIDE = new Set<RoomType>(['sales', 'warehouse', 'workshop', 'stockroom', 'library', 'cafe', 'shop']);

/** Usable stretch of a boundary, after stair and elevator restrictions. */
function usable(b: Boundary, core: CoreSpec): { from: number; to: number } | null {
  let { from, to } = b;
  for (const p of [b.low, b.high]) {
    if (p?.cell.type === 'stairs' && core.stairs) {
      const l = landingRect(core.stairs);
      const [near, far, lo, hi] = b.axis === 'u' ? [l.u0, l.u1, l.v0, l.v1] : [l.v0, l.v1, l.u0, l.u1];
      if (Math.abs(b.at - near) > EPS && Math.abs(b.at - far) > EPS) return null;
      from = Math.max(from, lo);
      to = Math.min(to, hi);
    }
    if (p?.cell.type === 'elevator' && core.elevator) {
      const { rect: r, facing } = core.elevator;
      const want = b.axis === 'u' ? (facing[0] ? (facing[0] > 0 ? r.u1 : r.u0) : null) : facing[1] ? (facing[1] > 0 ? r.v1 : r.v0) : null;
      if (want === null || Math.abs(want - b.at) > EPS) return null;
    }
  }
  return to - from > 0.78 ? { from, to } : null;
}

function makeDoor(b: Boundary, span: { from: number; to: number }, id: string, rng: Rng, atEnd?: 'from' | 'to'): Door {
  const types = [b.low!.cell.type, b.high!.cell.type];
  const length = span.to - span.from;
  const open = (isPublic(b.low!) || types.includes('stairs')) && (isPublic(b.high!) || types.includes('stairs'));
  const kind = types.includes('elevator') ? 'elevator' : open ? 'opening' : 'door';
  const want = kind === 'elevator' ? 1.1 : open ? Math.min(length - 0.24, 2.4) : types.some((t) => NARROW.has(t)) ? 0.8 : types.some((t) => WIDE.has(t)) ? 1.2 : 0.9;
  const width = Math.min(want, length - 0.12);
  const pad = Math.min(0.28, (length - width) / 2);
  const lo = span.from + pad + width / 2;
  const hi = span.to - pad - width / 2;
  const pos = open || kind === 'elevator' ? (span.from + span.to) / 2 : atEnd ? (atEnd === 'from' ? lo : hi) : rng.chance(0.5) ? lo : hi;
  return { id, axis: b.axis, at: b.at, pos: clamp(pos, lo, hi), width, kind };
}

/**
 * Connects every room with as few doors as good plans need: a spanning tree that always
 * takes the most natural next door (off a corridor before through a bedroom), then a few
 * extra openings where circulation spaces meet.
 */
export function connect(boundaries: Boundary[], pieces: Piece[], core: CoreSpec, start: Pt | null, seed: number): Door[] {
  const rng = new Rng(seed ^ 0x5bd1e995);
  const doors: Door[] = [];
  const links = new Map<Piece, { other: Piece; b: Boundary; span: { from: number; to: number } }[]>();
  const usableBoundaries: { b: Boundary; span: { from: number; to: number } }[] = [];
  for (const b of boundaries) {
    if (!b.low || !b.high || b.low === b.high) continue;
    const span = usable(b, core);
    if (!span) continue;
    usableBoundaries.push({ b, span });
    for (const [p, other] of [[b.low, b.high], [b.high, b.low]] as const) links.set(p, [...(links.get(p) ?? []), { other, b, span }]);
  }
  const first =
    (start && pieces.find((p) => pointInPolygon(start, p.polygon))) ??
    pieces.find((p) => p.cell.type === 'stairs') ??
    pieces.filter((p) => isPublic(p)).sort((a, b) => b.area - a.area)[0] ??
    [...pieces].sort((a, b) => b.area - a.area)[0];
  if (!first) return doors;

  const joined = new Set<string>();
  const pair = (a: Piece, b: Piece) => (a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`);
  const reached = new Set([first]);
  type Edge = { c: number; b: Boundary; span: { from: number; to: number }; from: Piece; to: Piece };
  let frontier: Edge[] = [];
  const grow = (p: Piece) => {
    for (const l of links.get(p) ?? []) {
      if (reached.has(l.other)) continue;
      const c = cost(p, l.other) + 0.4 / (l.span.to - l.span.from);
      if (Number.isFinite(c)) frontier.push({ c, b: l.b, span: l.span, from: p, to: l.other });
    }
  };
  grow(first);
  for (;;) {
    if (!frontier.length) {
      // A pinch in the outline can split a building in two. Connect the other part around its own stairs.
      const seed = pieces.find((p) => p.cell.type === 'stairs' && !reached.has(p));
      if (!seed) break;
      reached.add(seed);
      grow(seed);
      if (!frontier.length) break;
    }
    let i = 0;
    for (let k = 1; k < frontier.length; k++) if (frontier[k].c < frontier[i].c) i = k;
    const e = frontier[i];
    doors.push(makeDoor(e.b, e.span, `d${doors.length}`, rng));
    joined.add(pair(e.from, e.to));
    reached.add(e.to);
    frontier = frontier.filter((f) => !reached.has(f.to));
    grow(e.to);
  }

  for (const { b, span } of usableBoundaries) {
    const [x, y] = [b.low!, b.high!];
    const key = pair(x, y);
    const meet = (isPublic(x) || x.cell.type === 'stairs') && (isPublic(y) || y.cell.type === 'stairs');
    if (meet && !joined.has(key) && reached.has(x)) {
      doors.push(makeDoor(b, span, `d${doors.length}`, rng));
      joined.add(key);
    }
    // A second way out of large rooms.
    const [pub, room] = isPublic(x) ? [x, y] : [y, x];
    if (isPublic(pub) && !isPublic(room) && room.area > 75 && span.to - span.from > 8 && joined.has(key)) {
      const existing = doors.find((d) => d.axis === b.axis && Math.abs(d.at - b.at) < EPS && d.pos > span.from && d.pos < span.to);
      if (existing) doors.push(makeDoor(b, span, `d${doors.length}`, rng, existing.pos < (span.from + span.to) / 2 ? 'to' : 'from'));
    }
  }
  return doors;
}

/** The boundary a door sits in, if it still has room for it. */
export function boundaryOfDoor(d: Door, boundaries: Boundary[]): Boundary | null {
  return (
    boundaries.find((b) => b.axis === d.axis && Math.abs(b.at - d.at) < EPS && d.pos - d.width / 2 >= b.from - 0.02 && d.pos + d.width / 2 <= b.to + 0.02) ?? null
  );
}
