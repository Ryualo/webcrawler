import { dist, pointInPolygon, ringBounds, ringsOf, segmentHitsRect, rectsOverlap, type Rect } from '@/core/polygon';
import { Rng } from '@/core/rng';
import type { Pt } from '@/core/types';
import { CATALOGUE, furniture, type FurnitureId } from './catalogue';
import { linePoint } from './partition';
import type { Door, Item, Room, RoomType } from './types';
import { WALL } from './types';

const BODY = 0.28; // walker radius used when checking that a room stays passable

const HALF_PI = Math.PI / 2;

/** Axis-aligned bounds of an item. Generated items always sit at quarter turns. */
export function itemRect(i: Pick<Item, 'type' | 'u' | 'v' | 'angle'>, grow = 0): Rect {
  const f = furniture(i.type);
  const [w, d] = f ? [f.w, f.d] : [0.5, 0.5];
  const c = Math.abs(Math.cos(i.angle));
  const s = Math.abs(Math.sin(i.angle));
  const hu = (w * c + d * s) / 2 + grow;
  const hv = (w * s + d * c) / 2 + grow;
  return { u0: i.u - hu, u1: i.u + hu, v0: i.v - hv, v1: i.v + hv };
}

/** Space in front of a door that has to stay clear on both sides. */
function doorZone(d: Door): Rect {
  const [u, v] = linePoint(d.axis, d.at, d.pos);
  const along = d.width / 2 + 0.05;
  const deep = 0.85;
  return d.axis === 'u' ? { u0: u - deep, u1: u + deep, v0: v - along, v1: v + along } : { u0: u - along, u1: u + along, v0: v - deep, v1: v + deep };
}

class RoomPlanner {
  readonly items: Item[] = [];
  readonly box: Rect;
  private readonly zones: Rect[];
  constructor(
    readonly room: Room,
    readonly doors: Door[],
    extraZones: Rect[],
    readonly rng: Rng,
    private readonly density: number,
    private readonly prefix: string,
  ) {
    const b = ringBounds(room.polygon.outer);
    const g = WALL / 2 + 0.02;
    this.box = { u0: b.u0 + g, u1: b.u1 - g, v0: b.v0 + g, v1: b.v1 - g };
    this.zones = [...doors.map(doorZone), ...extraZones];
  }

  get width() {
    return this.box.u1 - this.box.u0;
  }
  get depth() {
    return this.box.v1 - this.box.v0;
  }

  fits(rect: Rect, ignoreItems = false): boolean {
    const b = this.box;
    if (rect.u0 < b.u0 - 1e-6 || rect.u1 > b.u1 + 1e-6 || rect.v0 < b.v0 - 1e-6 || rect.v1 > b.v1 + 1e-6) return false;
    if (![[rect.u0, rect.v0], [rect.u1, rect.v0], [rect.u1, rect.v1], [rect.u0, rect.v1]].every((p) => pointInPolygon(p as Pt, this.room.polygon))) return false;
    for (const ring of ringsOf(this.room.polygon)) {
      for (let i = 0; i < ring.length; i++) if (segmentHitsRect(ring[i], ring[(i + 1) % ring.length], rect)) return false;
    }
    if (this.zones.some((z) => rectsOverlap(z, rect))) return false;
    return ignoreItems || !this.items.some((i) => i.type !== 'rug' && rectsOverlap(itemRect(i), rect));
  }

  put(type: FurnitureId, u: number, v: number, angle: number): boolean {
    const item: Item = { id: `${this.prefix}${this.items.length}`, type, u, v, angle };
    if (!this.fits(itemRect(item, type === 'rug' ? 0 : 0.01), type === 'rug')) return false;
    this.items.push(item);
    return true;
  }

  /** Backs an item against a wall, trying each wall in turn. Returns where it went. */
  wall(type: FurnitureId, options: { sides?: number[]; near?: Pt; chance?: number; inset?: number } = {}): Item | null {
    if (options.chance !== undefined && !this.rng.chance(options.chance * this.density)) return null;
    const f = CATALOGUE[type];
    const b = this.box;
    const sides = options.sides ?? this.rng.shuffle([0, 1, 2, 3]);
    const spots: { u: number; v: number; angle: number; score: number }[] = [];
    for (const [order, side] of sides.entries()) {
      // 0: back to −v, 1: back to +u, 2: back to +v, 3: back to −u
      const angle = side * HALF_PI;
      const span = side % 2 ? this.depth : this.width;
      const steps = Math.max(1, Math.floor((span - f.w) / 0.3));
      if (span < f.w) continue;
      for (let k = 0; k <= steps; k++) {
        const along = f.w / 2 + ((span - f.w) * k) / steps;
        // Slanted walls: step forward until the item clears them.
        for (const forward of [0, 0.3, 0.6, 1, 1.5]) {
          const back = f.d / 2 + (options.inset ?? 0) + forward;
          const pos: Pt = side === 0 ? [b.u0 + along, b.v0 + back] : side === 1 ? [b.u1 - back, b.v0 + along] : side === 2 ? [b.u0 + along, b.v1 - back] : [b.u0 + back, b.v0 + along];
          if (!this.fits(itemRect({ type, u: pos[0], v: pos[1], angle }, 0.01))) continue;
          const corner = Math.min(along - f.w / 2, span - along - f.w / 2);
          const score = options.near ? dist(pos, options.near) : order * 4 + forward * 3 + (corner < 0.05 ? 0 : 0.8) + this.rng.next() * 0.6;
          spots.push({ u: pos[0], v: pos[1], angle, score });
          break;
        }
      }
    }
    spots.sort((x, y) => x.score - y.score);
    const s = spots[0];
    return s && this.put(type, s.u, s.v, s.angle) ? this.items[this.items.length - 1] : null;
  }

  /** A point relative to an item: x across it, y in front of it. */
  beside(i: Item, x: number, y: number): Pt {
    const c = Math.cos(i.angle);
    const s = Math.sin(i.angle);
    return [i.u + x * c - y * s, i.v + x * s + y * c];
  }

  put2(type: FurnitureId, at: Pt, angle: number): boolean {
    return this.put(type, at[0], at[1], angle);
  }

  /** A table with chairs tucked round it, as near the middle of the room as it goes. */
  tableSet(tableType: FurnitureId, chairType: FurnitureId, perSide: number, ends: boolean, at?: Pt): boolean {
    const f = CATALOGUE[tableType];
    const turned = at ? false : this.depth > this.width;
    const c = at ?? this.room.centre;
    const angle = turned ? HALF_PI : 0;
    for (const [du, dv] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.8, 0.8], [-0.8, -0.8]]) {
      const u = c[0] + du;
      const v = c[1] + dv;
      if (!this.fits(itemRect({ type: tableType, u, v, angle }, at ? 0.05 : 0.45))) continue;
      this.put(tableType, u, v, angle);
      const t = this.items[this.items.length - 1];
      for (let i = 0; i < perSide; i++) {
        const x = (i - (perSide - 1) / 2) * (f.w / perSide);
        this.put2(chairType, this.beside(t, x, f.d / 2 + 0.28), angle + Math.PI);
        this.put2(chairType, this.beside(t, x, -f.d / 2 - 0.28), angle);
      }
      if (ends) {
        this.put2(chairType, this.beside(t, f.w / 2 + 0.28, 0), angle + HALF_PI);
        this.put2(chairType, this.beside(t, -f.w / 2 - 0.28, 0), angle - HALF_PI);
      }
      return true;
    }
    return false;
  }

  /** Rows of an item with aisles between them. */
  rows(type: FurnitureId, options: { gapAcross: number; gapAlong: number; margin: number; companion?: { type: FurnitureId; y: number }; max: number; backToBack?: boolean; runs?: number }): number {
    const f = CATALOGUE[type];
    const alongU = this.width >= this.depth;
    const angle = alongU ? 0 : HALF_PI;
    const span = alongU ? this.width : this.depth;
    const across = alongU ? this.depth : this.width;
    const deep = f.d * (options.backToBack ? 2 : 1) + (options.companion ? options.companion.y * (options.backToBack ? 2 : 1) : 0);
    const pitch = deep + options.gapAcross;
    const nAcross = Math.floor((across - 2 * options.margin + options.gapAcross) / pitch);
    const runs = options.runs ?? 1;
    const group = f.w * runs;
    const nAlong = Math.floor((span - 2 * options.margin + options.gapAlong) / (group + options.gapAlong));
    let placed = 0;
    const o0 = (across - nAcross * pitch + options.gapAcross) / 2;
    const a0 = (span - nAlong * (group + options.gapAlong) + options.gapAlong) / 2;
    for (let r = 0; r < nAcross; r++) {
      for (let k = 0; k < nAlong; k++) {
        for (let m = 0; m < runs; m++) {
          if (placed >= options.max || !this.rng.chance(0.35 + 0.65 * this.density)) continue;
          const s = a0 + k * (group + options.gapAlong) + f.w * (m + 0.5);
          const faces = options.backToBack ? [0, 1] : [0];
          for (const side of faces) {
            const mid = o0 + r * pitch + deep / 2;
            // Single rows: back at the low side, companion in front. Double rows: backs together.
            const t = options.backToBack ? mid + (side ? f.d / 2 : -f.d / 2) : o0 + r * pitch + f.d / 2;
            const at: Pt = alongU ? [this.box.u0 + s, this.box.v0 + t] : [this.box.u1 - t, this.box.v0 + s];
            const turn = angle + (options.backToBack && !side ? Math.PI : 0);
            if (!this.put(type, at[0], at[1], turn)) continue;
            placed++;
            if (options.companion) {
              const item = this.items[this.items.length - 1];
              this.put2(options.companion.type, this.beside(item, 0, f.d / 2 + options.companion.y / 2), turn + Math.PI);
            }
          }
        }
      }
    }
    return placed;
  }
}

type Recipe = (r: RoomPlanner) => void;

const wetRoom: Recipe = (r) => {
  r.wall('toilet');
  r.wall('basin');
  if (r.room.area > 4.5) r.wall(r.width > 1.9 && r.depth > 1.9 && r.rng.chance(0.5) ? 'bathtub' : 'shower') ?? r.wall('shower');
};

const RECIPES: Partial<Record<RoomType, Recipe>> = {
  living(r) {
    const tv = r.wall('tvunit');
    if (tv) {
      for (const d of [2.9, 2.5, 2.1]) {
        if (!r.put2('sofa', r.beside(tv, 0, d), tv.angle + Math.PI)) continue;
        r.put2('coffeetable', r.beside(tv, 0, d - 1.05), tv.angle);
        r.put2('rug', r.beside(tv, 0, d - 0.9), tv.angle);
        break;
      }
    }
    if (!r.items.some((i) => i.type === 'sofa')) r.wall('sofa');
    if (r.room.area > 16) r.wall('armchair', { chance: 0.9 });
    r.wall('bookshelf', { chance: 0.8 });
    r.wall('plant', { chance: 0.7 });
    if (r.room.area > 26) r.tableSet('diningtable', 'chair', 2, true);
  },
  kitchen(r) {
    const k = r.wall('kitchenunit') ?? r.wall('counter');
    if (k) r.wall('fridge', { near: [k.u, k.v] });
    if (r.room.area > 9) r.tableSet('smalltable', 'chair', 1, r.room.area > 11);
  },
  dining(r) {
    r.tableSet('diningtable', 'chair', 2, r.room.area > 11);
    r.wall('cabinet', { chance: 0.8 });
    r.wall('plant', { chance: 0.6 });
  },
  bedroom(r) {
    const double = r.room.area > 9;
    const bed = r.wall(double ? 'bed' : 'singlebed', { inset: 0.02 }) ?? r.wall('singlebed');
    if (bed) {
      const off = CATALOGUE[bed.type as FurnitureId].w / 2 + 0.26;
      r.put2('nightstand', r.beside(bed, off, -0.8), bed.angle);
      if (double) r.put2('nightstand', r.beside(bed, -off, -0.8), bed.angle);
    }
    r.wall('wardrobe');
    if (r.room.area > 13) {
      const d = r.wall('desk', { chance: 0.7 });
      if (d) r.put2('officechair', r.beside(d, 0, 0.65), d.angle + Math.PI);
    }
  },
  guestroom(r) {
    const bed = r.wall('bed');
    if (bed) {
      r.put2('nightstand', r.beside(bed, 1.06, -0.8), bed.angle);
      r.put2('nightstand', r.beside(bed, -1.06, -0.8), bed.angle);
    }
    r.wall('wardrobe');
    r.wall('armchair', { chance: 0.8 });
    r.wall('tvunit', { chance: 0.6 });
  },
  bathroom: wetRoom,
  wc(r) {
    const n = Math.min(8, Math.floor(r.room.area / 4.5) + 1);
    for (let i = 0; i < n; i++) {
      r.wall('toilet', { sides: [i % 2, 2, 3, 0, 1] });
      r.wall('basin');
    }
  },
  study(r) {
    const d = r.wall('desk');
    if (d) r.put2('officechair', r.beside(d, 0, 0.65), d.angle + Math.PI);
    r.wall('bookshelf');
    r.wall('armchair', { chance: 0.6 });
  },
  utility(r) {
    r.wall('washer');
    r.wall('lowrack');
  },
  storage(r) {
    for (let i = 0; i < Math.min(8, r.room.area / 4); i++) r.wall('lowrack');
  },
  hall(r) {
    if (r.room.area > 5) r.wall('cabinet', { chance: 0.5 });
  },
  lobby(r) {
    if (r.room.area > 16) {
      const d = r.wall('reception', { inset: 0.8 });
      if (d) r.put2('officechair', r.beside(d, 0, -0.75), d.angle);
    }
    r.wall('bench', { chance: 0.9 });
    r.wall('plant');
    if (r.room.area > 24) r.wall('plant');
  },
  corridor(r) {
    for (let i = 0; i < Math.min(4, (r.room.area / 40) * 1); i++) r.wall('plant', { chance: 0.4 });
  },
  openplan(r) {
    r.rows('desk', { gapAcross: 1.1, gapAlong: 1.2, margin: 0.9, companion: { type: 'officechair', y: 0.62 }, max: 90, backToBack: true, runs: 3 });
    for (let i = 0; i < Math.min(5, r.room.area / 40); i++) {
      r.wall('cabinet', { chance: 0.7 });
      r.wall('plant', { chance: 0.7 });
    }
  },
  office(r) {
    const d = r.wall('desk', { inset: 0.95 }) ?? r.wall('desk');
    if (d) {
      r.put2('officechair', r.beside(d, 0, -0.68), d.angle);
      r.put2('chair', r.beside(d, 0, 0.75), d.angle + Math.PI);
    }
    r.wall('cabinet');
    r.wall('bookshelf', { chance: 0.6 });
    r.wall('plant', { chance: 0.5 });
  },
  meeting(r) {
    if (!r.tableSet('meetingtable', 'officechair', 3, r.room.area > 18)) r.tableSet('smalltable', 'officechair', 1, true);
    r.wall('whiteboard');
  },
  breakroom(r) {
    r.wall('kitchenunit');
    r.wall('fridge');
    r.tableSet('smalltable', 'chair', 1, true);
    r.wall('sofa', { chance: 0.6 });
  },
  staffroom(r) {
    r.tableSet('meetingtable', 'chair', 3, false);
    r.wall('kitchenunit', { chance: 0.7 });
    r.wall('lockers');
    r.wall('sofa', { chance: 0.7 });
  },
  classroom(r) {
    const alongU = r.width >= r.depth;
    const board = r.wall('whiteboard', { sides: alongU ? [3, 1] : [0, 2] });
    if (board) {
      const t = r.beside(board, 1.4, 1.2);
      r.put2('desk', t, board.angle + Math.PI);
    }
    seats(r, board, 'schooldesk', 'schoolchair', 0.62, 0.62);
    r.wall('cabinet', { chance: 0.8 });
    r.wall('bookshelf', { chance: 0.6 });
  },
  lab(r) {
    r.wall('whiteboard');
    r.rows('labbench', { gapAcross: 1.3, gapAlong: 1.1, margin: 1.1, companion: { type: 'schoolchair', y: 0.55 }, max: 20 });
    r.wall('cabinet');
    r.wall('cabinet');
  },
  library(r) {
    r.rows('bookshelf', { gapAcross: 1.5, gapAlong: 1.4, margin: 1.1, max: 60, backToBack: true, runs: 4 });
    r.tableSet('meetingtable', 'chair', 3, false);
    r.wall('armchair');
  },
  sales(r) {
    const grocery = r.rng.chance(0.55);
    r.wall('checkout', { near: r.doors[0] && linePoint(r.doors[0].axis, r.doors[0].at, r.doors[0].pos), inset: 0.9 });
    if (r.room.area > 180) r.wall('checkout', { near: r.items[0] && [r.items[0].u, r.items[0].v], inset: 0.9 });
    r.rows(grocery ? 'gondola' : 'rail', { gapAcross: 1.7, gapAlong: 1.6, margin: 1.4, max: 220, runs: grocery ? 3 : 1 });
  },
  shop(r) {
    r.wall('checkout', { inset: 0.8 });
    if (r.rng.chance(0.5)) r.rows('rail', { gapAcross: 1.4, gapAlong: 1.2, margin: 1.2, max: 30 });
    else r.rows('gondola', { gapAcross: 1.5, gapAlong: 1.3, margin: 1.2, max: 24 });
    r.wall('plant', { chance: 0.6 });
  },
  cafe(r) {
    r.wall('counter', { inset: 0.8 });
    const step = 2.3;
    for (let u = r.box.u0 + 1.2; u < r.box.u1 - 1; u += step) {
      for (let v = r.box.v0 + 1.2; v < r.box.v1 - 1; v += step) if (r.rng.chance(0.85)) r.tableSet('smalltable', 'chair', 1, r.rng.chance(0.4), [u, v]);
    }
    r.wall('plant');
  },
  stockroom(r) {
    r.rows('lowrack', { gapAcross: 1.1, gapAlong: 1, margin: 0.7, max: 40, runs: 2 });
    r.wall('crates', { chance: 0.8 });
  },
  workshop(r) {
    r.rows('machine', { gapAcross: 2.4, gapAlong: 2.4, margin: 2.2, max: 60 });
    for (let i = 0; i < Math.min(8, r.room.area / 60); i++) {
      r.wall('workbench');
      r.wall('crates', { chance: 0.7 });
    }
  },
  warehouse(r) {
    if (r.room.area < 60) {
      for (let i = 0; i < 4; i++) r.wall('lowrack');
      r.wall('workbench', { chance: 0.7 });
      return;
    }
    r.rows('rack', { gapAcross: 2.8, gapAlong: 2.8, margin: 1.8, max: 260, runs: 4, backToBack: true });
  },
};

/** Rows of desks facing the board. */
function seats(r: RoomPlanner, board: Item | null, desk: FurnitureId, seat: FurnitureId, gap: number, back: number): void {
  if (!board) return;
  const f = CATALOGUE[desk];
  const facing = board.angle; // the board looks this way; pupils look back at it
  const c = Math.round(Math.cos(facing));
  const s = Math.round(Math.sin(facing));
  const b = r.box;
  // Coordinates: x across the board, y away from it.
  const across = c ? b.u1 - b.u0 : b.v1 - b.v0;
  const deep = c ? b.v1 - b.v0 : b.u1 - b.u0;
  const n = Math.floor((across - 1.2 + gap) / (f.w + gap));
  const rows = Math.min(7, Math.floor((deep - 3) / (f.d + back + 0.35)));
  const x0 = -(n * (f.w + gap) - gap) / 2 + f.w / 2;
  const mid: Pt = [(b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2];
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < n; k++) {
      const x = x0 + k * (f.w + gap);
      const y = 2.5 + i * (f.d + back + 0.35);
      const at = (dy: number): Pt => {
        const wall: Pt = c ? [mid[0], board.v] : [board.u, mid[1]];
        return [wall[0] + x * c - (y + dy) * s, wall[1] + x * s + (y + dy) * c];
      };
      if (r.put2(desk, at(0), facing + Math.PI)) r.put2(seat, at(f.d / 2 + 0.25), facing + Math.PI);
    }
  }
}

/**
 * Furnishes one room, then removes whatever blocks the way until every door can be
 * reached from every other. Rooms without doors stay empty.
 */
export function furnishRoom(room: Room, doors: Door[], extraZones: Rect[], density: number, seed: number): Item[] {
  if (density <= 0 || !room.accessible) return [];
  const recipe = RECIPES[room.type];
  if (!recipe) return [];
  const planner = new RoomPlanner(room, doors, extraZones, new Rng(seed), density, `${room.id}.`);
  recipe(planner);
  const goals = doorPoints(room, doors, extraZones);
  const items = [...planner.items];
  const grid = new RoomGrid(room);
  while (items.length && !grid.passable(items, goals)) {
    // Drop the solid piece nearest the middle: that is what blocks a route.
    let k = -1;
    let best = Infinity;
    items.forEach((it, i) => {
      if (furniture(it.type)?.soft) return;
      const d = Math.min(...goals.map((g) => dist(g, [it.u, it.v])));
      if (d < best) [k, best] = [i, d];
    });
    if (k < 0) break;
    items.splice(k, 1);
  }
  return items;
}

function doorPoints(room: Room, doors: Door[], zones: Rect[]): Pt[] {
  const out: Pt[] = [];
  for (const d of doors) {
    const p = linePoint(d.axis, d.at, d.pos);
    for (const side of [-1, 1]) {
      const q: Pt = d.axis === 'u' ? [p[0] + side * 0.5, p[1]] : [p[0], p[1] + side * 0.5];
      if (pointInPolygon(q, room.polygon)) out.push(q);
    }
  }
  for (const z of zones) {
    const q: Pt = [(z.u0 + z.u1) / 2, (z.v0 + z.v1) / 2];
    if (pointInPolygon(q, room.polygon)) out.push(q);
  }
  return out;
}

/** The walkable part of a room as a grid, reused while furniture is tried and removed. */
export class RoomGrid {
  private readonly base: Uint8Array;
  private readonly cell: number;
  private readonly nu: number;
  private readonly nv: number;
  private readonly b: Rect;

  constructor(private readonly room: Room) {
    const b = (this.b = ringBounds(room.polygon.outer));
    const cell = (this.cell = Math.max(0.15, Math.sqrt(((b.u1 - b.u0) * (b.v1 - b.v0)) / 30000)));
    const nu = (this.nu = Math.ceil((b.u1 - b.u0) / cell));
    const nv = (this.nv = Math.ceil((b.v1 - b.v0) / cell));
    this.base = new Uint8Array(nu * nv);
    const m = WALL / 2 + BODY - 0.05;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const p: Pt = [b.u0 + (i + 0.5) * cell, b.v0 + (j + 0.5) * cell];
        this.base[j * nu + i] = p[0] > b.u0 + m && p[0] < b.u1 - m && p[1] > b.v0 + m && p[1] < b.v1 - m && pointInPolygon(p, room.polygon) ? 1 : 0;
      }
    }
  }

  /** Flood fill: can a person get from the first goal to all the others? */
  passable(items: Item[], goals: Pt[]): boolean {
    if (goals.length === 0) return true;
    const { b, cell, nu, nv, room } = this;
    const free = this.base.slice();
    for (const it of items) {
      if (furniture(it.type)?.soft) continue;
      const r = itemRect(it, BODY);
      for (let j = Math.max(0, Math.floor((r.v0 - b.v0) / cell)); j <= Math.min(nv - 1, Math.floor((r.v1 - b.v0) / cell)); j++) {
        for (let i = Math.max(0, Math.floor((r.u0 - b.u0) / cell)); i <= Math.min(nu - 1, Math.floor((r.u1 - b.u0) / cell)); i++) free[j * nu + i] = 0;
      }
    }
    const index = (p: Pt) => {
      const ci = Math.floor((p[0] - b.u0) / cell);
      const cj = Math.floor((p[1] - b.v0) / cell);
      let best = -1;
      let bestD = 1e9;
      const reach = Math.ceil(0.45 / cell);
      for (let j = Math.max(0, cj - reach); j <= Math.min(nv - 1, cj + reach); j++) {
        for (let i = Math.max(0, ci - reach); i <= Math.min(nu - 1, ci + reach); i++) {
          const d = (i - ci) ** 2 + (j - cj) ** 2;
          if (free[j * nu + i] && d < bestD) [best, bestD] = [j * nu + i, d];
        }
      }
      return best;
    };
    const targets = goals.map(index);
    if (targets.some((t) => t < 0)) return false;
    const queue = [targets[0]];
    free[targets[0]] = 2;
    let seen = 1;
    while (queue.length) {
      const c = queue.pop()!;
      const i = c % nu;
      for (const n of [i > 0 ? c - 1 : -1, i < nu - 1 ? c + 1 : -1, c - nu, c + nu]) {
        if (n >= 0 && n < free.length && free[n] === 1) {
          free[n] = 2;
          seen++;
          queue.push(n);
        }
      }
    }
    if (!targets.every((t) => free[t] === 2)) return false;
    // One door: make sure there is somewhere to stand beyond the doorway.
    return targets.length > 1 || seen * cell * cell > Math.min(1.2, room.area * 0.12);
  }
}
