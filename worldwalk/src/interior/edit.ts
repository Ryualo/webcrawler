import { WorldwalkError } from '@/core/errors';
import { pointInPolygon, rectArea, type Rect } from '@/core/polygon';
import type { Polygon, Pt } from '@/core/types';
import { furniture } from './catalogue';
import { newId } from './layout';
import { boundariesOf, boundaryOfDoor, linePoint, piecesOf } from './partition';
import type { Cell, Door, FloorLayout, Item, RoomType } from './types';

/*
 * Every edit takes a layout and returns a new one, so undo is just keeping the old value.
 * Impossible edits throw a WorldwalkError explaining why.
 */

const EPS = 0.011;
export const MIN_ROOM = 0.9;
const refuse = (message: string) => new WorldwalkError('unsupported', message);
const edited = (l: FloorLayout, change: Partial<FloorLayout>): FloorLayout => ({ ...l, ...change, edited: true });

type Axis = 'u' | 'v';
const keys = (axis: Axis) => (axis === 'u' ? (['u0', 'u1', 'v0', 'v1'] as const) : (['v0', 'v1', 'u0', 'u1'] as const));

/**
 * The cells that must move together when a wall line shifts: starting from the wall under
 * the pointer, neighbours are added until both sides cover the same stretch.
 */
export function wallGroup(cells: Cell[], axis: Axis, at: number, pos: number): { before: Cell[]; after: Cell[]; from: number; to: number } | null {
  const [lo, hi, a, b] = keys(axis);
  const befores = cells.filter((c) => Math.abs(c.rect[hi] - at) < EPS);
  const afters = cells.filter((c) => Math.abs(c.rect[lo] - at) < EPS);
  const hit = (list: Cell[]) => list.find((c) => pos >= c.rect[a] - EPS && pos <= c.rect[b] + EPS);
  const x = hit(befores);
  const y = hit(afters);
  if (!x || !y) return null;
  const before = new Set([x]);
  const after = new Set([y]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const [from, to, pool] of [[before, after, afters], [after, before, befores]] as const) {
      for (const c of [...from]) {
        for (const d of pool) {
          if (!to.has(d) && d.rect[a] < c.rect[b] - EPS && d.rect[b] > c.rect[a] + EPS) {
            to.add(d);
            grown = true;
          }
        }
      }
    }
  }
  const all = [...before, ...after];
  return { before: [...before], after: [...after], from: Math.min(...all.map((c) => c.rect[a])), to: Math.max(...all.map((c) => c.rect[b])) };
}

/** How far a wall may move each way, or null when it cannot move at all. */
export function wallRange(layout: FloorLayout, axis: Axis, at: number, pos: number): { min: number; max: number } | null {
  const g = wallGroup(layout.cells, axis, at, pos);
  if (!g || [...g.before, ...g.after].some((c) => c.fixed)) return null;
  const [lo, hi] = keys(axis);
  const min = Math.max(...g.before.map((c) => c.rect[lo])) + MIN_ROOM;
  const max = Math.min(...g.after.map((c) => c.rect[hi])) - MIN_ROOM;
  return max > min ? { min, max } : null;
}

export function moveWall(layout: FloorLayout, inner: Polygon, axis: Axis, at: number, pos: number, target: number): FloorLayout {
  const g = wallGroup(layout.cells, axis, at, pos);
  if (!g) throw refuse('There is no movable wall here.');
  if ([...g.before, ...g.after].some((c) => c.fixed)) throw refuse('Walls around stairs and shafts are fixed: they line up through every floor.');
  const range = wallRange(layout, axis, at, pos);
  if (!range) throw refuse('There is no room to move this wall.');
  const to = Math.max(range.min, Math.min(range.max, target));
  const [lo, hi] = keys(axis);
  const before = new Set(g.before);
  const after = new Set(g.after);
  const cells = layout.cells.map((c) => (before.has(c) ? { ...c, rect: { ...c.rect, [hi]: to } } : after.has(c) ? { ...c, rect: { ...c.rect, [lo]: to } } : c));
  const doors = layout.doors.map((d) => (d.axis === axis && Math.abs(d.at - at) < EPS && d.pos > g.from && d.pos < g.to ? { ...d, at: to } : d));
  const touched = new Set([...before, ...after].map((c) => c.id));
  return settle(edited(layout, { cells, doors }), inner, touched);
}

/** Slides a room between its neighbours by moving both of its side walls. */
export function moveRoom(layout: FloorLayout, inner: Polygon, cellId: string, axis: Axis, delta: number): FloorLayout {
  const c = cellOf(layout, cellId);
  if (c.fixed) throw refuse('Stairs and shafts cannot move: they line up through every floor.');
  const [lo, hi, a, b] = keys(axis);
  const mid = (c.rect[a] + c.rect[b]) / 2;
  const near = wallRange(layout, axis, c.rect[lo], mid);
  const far = wallRange(layout, axis, c.rect[hi], mid);
  if (!near || !far) throw refuse('This room has a fixed wall on one side, so it cannot slide that way.');
  // Only neighbours limit a slide; the room itself keeps its size.
  const width = c.rect[hi] - c.rect[lo];
  const start = Math.max(near.min, Math.min(far.max - width, c.rect[lo] + delta));
  const first = delta > 0 ? 'far' : 'near';
  let out = layout;
  const shift = (which: 'near' | 'far') => {
    const from = which === 'near' ? c.rect[lo] : c.rect[hi];
    out = moveWall(out, inner, axis, from, mid, which === 'near' ? start : start + width);
  };
  shift(first);
  shift(first === 'far' ? 'near' : 'far');
  return out;
}

const cellOf = (l: FloorLayout, id: string): Cell => {
  const c = l.cells.find((x) => x.id === id);
  if (!c) throw refuse('That room no longer exists.');
  return c;
};

/** Adds a wall across a room. */
export function splitRoom(layout: FloorLayout, inner: Polygon, cellId: string, axis: Axis, at: number): FloorLayout {
  const c = cellOf(layout, cellId);
  if (c.fixed) throw refuse('Stairs and shafts cannot be divided.');
  const [lo, hi] = keys(axis);
  if (at - c.rect[lo] < MIN_ROOM || c.rect[hi] - at < MIN_ROOM) throw refuse('That would leave a room narrower than 0.9 m.');
  const other: Cell = { ...c, id: newId('r'), name: undefined, rect: { ...c.rect, [lo]: at } };
  const cells = layout.cells.flatMap((x) => (x === c ? [{ ...c, rect: { ...c.rect, [hi]: at } }, other] : [x]));
  // Doors that ended up under the new wall go.
  const doors = layout.doors.filter((d) => !(d.axis !== axis && Math.abs(d.pos - at) < d.width / 2 + 0.1 && onEdge(d, c.rect)));
  return settle(edited(layout, { cells, doors }), inner, new Set([c.id, other.id]));
}

const onEdge = (d: Door, r: Rect) =>
  d.axis === 'u' ? (Math.abs(d.at - r.u0) < EPS || Math.abs(d.at - r.u1) < EPS) && d.pos > r.v0 && d.pos < r.v1 : (Math.abs(d.at - r.v0) < EPS || Math.abs(d.at - r.v1) < EPS) && d.pos > r.u0 && d.pos < r.u1;

/** Removes the wall between two rooms when together they form a rectangle. */
export function mergeRooms(layout: FloorLayout, inner: Polygon, aId: string, bId: string): FloorLayout {
  const a = cellOf(layout, aId);
  const b = cellOf(layout, bId);
  if (a.fixed || b.fixed) throw refuse('Stairs and shafts cannot be joined to a room.');
  const rect: Rect = { u0: Math.min(a.rect.u0, b.rect.u0), v0: Math.min(a.rect.v0, b.rect.v0), u1: Math.max(a.rect.u1, b.rect.u1), v1: Math.max(a.rect.v1, b.rect.v1) };
  if (a === b || Math.abs(rectArea(rect) - rectArea(a.rect) - rectArea(b.rect)) > 0.05) throw refuse('Only rooms that share one whole wall can be joined.');
  const keep = rectArea(a.rect) >= rectArea(b.rect) ? a : b;
  const cells = layout.cells.filter((c) => c !== a && c !== b).concat({ ...keep, rect });
  const doors = layout.doors.filter((d) => {
    const inside = d.axis === 'u' ? d.at > rect.u0 + EPS && d.at < rect.u1 - EPS && d.pos > rect.v0 && d.pos < rect.v1 : d.at > rect.v0 + EPS && d.at < rect.v1 - EPS && d.pos > rect.u0 && d.pos < rect.u1;
    return !inside;
  });
  return settle(edited(layout, { cells, doors }), inner, new Set([keep.id]));
}

export function setRoom(layout: FloorLayout, cellId: string, change: { type?: RoomType; name?: string }): FloorLayout {
  const c = cellOf(layout, cellId);
  if (c.fixed && change.type) throw refuse('Stairs and shafts keep their use.');
  return edited(layout, { cells: layout.cells.map((x) => (x === c ? { ...c, ...change, name: change.name === undefined ? (change.type ? undefined : c.name) : change.name.trim() || undefined } : x)) });
}

/** Puts a door in the wall nearest to a point. */
export function addDoor(layout: FloorLayout, inner: Polygon, at: Pt, width = 0.9): FloorLayout {
  const boundaries = boundariesOf(inner, piecesOf(inner, layout.cells));
  let best: { door: Door; d: number } | null = null;
  for (const b of boundaries) {
    if (!b.low || !b.high || [b.low, b.high].some((p) => p.cell.fixed)) continue;
    const [across, along] = b.axis === 'u' ? at : [at[1], at[0]];
    const d = Math.abs(across - b.at);
    const lo = b.from + width / 2 + 0.08;
    const hi = b.to - width / 2 - 0.08;
    if (hi < lo || along < b.from - 0.3 || along > b.to + 0.3 || d > 0.8 || (best && d >= best.d)) continue;
    best = { d, door: { id: newId('d'), axis: b.axis, at: b.at, pos: Math.max(lo, Math.min(hi, along)), width, kind: 'door' } };
  }
  if (!best) throw refuse('Tap closer to a wall between two rooms that is long enough for a door.');
  const { door } = best;
  if (layout.doors.some((d) => d.axis === door.axis && Math.abs(d.at - door.at) < EPS && Math.abs(d.pos - door.pos) < (d.width + door.width) / 2)) {
    throw refuse('There is already a door here.');
  }
  const [u, v] = linePoint(door.axis, door.at, door.pos);
  const items = layout.items.filter((i) => Math.hypot(i.u - u, i.v - v) > reach(i) * 0.7 + 0.55);
  return edited(layout, { doors: [...layout.doors, door], items });
}

const reach = (i: Item) => {
  const f = furniture(i.type);
  return f ? Math.min(f.w, f.d) / 2 : 0.3;
};

export function removeDoor(layout: FloorLayout, doorId: string): FloorLayout {
  const d = layout.doors.find((x) => x.id === doorId);
  if (!d) throw refuse('That door no longer exists.');
  if (d.kind === 'elevator') throw refuse('The elevator needs its door.');
  return edited(layout, { doors: layout.doors.filter((x) => x !== d) });
}

export function addItem(layout: FloorLayout, inner: Polygon, type: string, at: Pt, angle = 0): FloorLayout {
  if (!furniture(type)) throw refuse('Unknown furniture.');
  if (!pointInPolygon(at, inner)) throw refuse('Place furniture inside the building.');
  return edited(layout, { items: [...layout.items, { id: newId('i'), type, u: at[0], v: at[1], angle }] });
}

export function updateItem(layout: FloorLayout, inner: Polygon, id: string, change: Partial<Pick<Item, 'u' | 'v' | 'angle'>>): FloorLayout {
  const item = layout.items.find((i) => i.id === id);
  if (!item) throw refuse('That piece no longer exists.');
  const next = { ...item, ...change };
  if (!pointInPolygon([next.u, next.v], inner)) throw refuse('Keep furniture inside the building.');
  return edited(layout, { items: layout.items.map((i) => (i === item ? next : i)) });
}

export function removeItem(layout: FloorLayout, id: string): FloorLayout {
  return edited(layout, { items: layout.items.filter((i) => i.id !== id) });
}

/** After walls move: drop doors that lost their wall and furniture now standing in one. */
function settle(layout: FloorLayout, inner: Polygon, touched: Set<string>): FloorLayout {
  const pieces = piecesOf(inner, layout.cells);
  const boundaries = boundariesOf(inner, pieces);
  const doors = layout.doors.filter((d) => boundaryOfDoor(d, boundaries));
  const items = layout.items.filter((i) => {
    const home = pieces.find((p) => pointInPolygon([i.u, i.v], p.polygon));
    if (!home) return false;
    if (!touched.has(home.cell.id)) return true;
    const f = furniture(i.type);
    if (!f || f.h < 0.05) return true;
    const c = Math.cos(i.angle);
    const s = Math.sin(i.angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => {
      const x = (a * f.w) / 2.05;
      const y = (b * f.d) / 2.05;
      return pointInPolygon([i.u + x * c - y * s, i.v + x * s + y * c], home.polygon);
    });
  });
  return { ...layout, doors, items };
}
