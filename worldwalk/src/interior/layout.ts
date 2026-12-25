import { clamp, lineInside, rectInside, type Rect } from '@/core/polygon';
import { Rng } from '@/core/rng';
import type { BuildingCategory, Polygon, Pt } from '@/core/types';
import { HOTEL_UPPER, RULES, WAREHOUSE_CLASSES, type CategoryRules, type RoomChoice, type Strategy } from './rules';
import type { Cell, CoreSpec, InteriorPreferences, RoomType, StairSpec } from './types';
import { decompose, type Wing } from './wings';

/*
 * Layouts are worked out in a wing's own coordinates: s runs along its long axis, t across it.
 * The skeleton (corridors, stairs, elevator) is shared by all floors; the rooms in between
 * are drawn again for each floor from that floor's seed.
 */

interface Span {
  a: number;
  b: number;
}

interface Band extends Span {
  /** Which edge touches the corridor: the low-t side (-1), the high-t side (1), or both (0). */
  corridorSide: -1 | 0 | 1;
}

interface Skeleton {
  wing: Wing;
  kind: Strategy | 'row' | 'single';
  corridors: Span[];
  bands: Band[];
  /** Cells present on every floor. */
  fixed: Cell[];
  /** s-intervals already used, per band. */
  taken: Span[][];
  hall?: { s: Span; frontIsLow: boolean; stairDepth: number };
  strip?: Span;
}

export interface LayoutPlan {
  inner: Polygon;
  category: BuildingCategory;
  rules: CategoryRules;
  warehouse: boolean;
  hotel: boolean;
  preferences: InteriorPreferences;
  skeletons: Skeleton[];
  core: CoreSpec;
  floorCount: number;
  /** A point just inside each ground-floor entrance. */
  entries: Pt[];
  /** Window centres along each axis; walls prefer to land between them. */
  piers: { u: number[]; v: number[] };
  notes: string[];
}

export interface PlanInput {
  inner: Polygon;
  category: BuildingCategory;
  rawClass?: string;
  floorCount: number;
  maxFloorHeight: number;
  preferences: InteriorPreferences;
  entries: Pt[];
  piers: { u: number[]; v: number[] };
}

const len = (s: Span) => s.b - s.a;
const MIN_BAND = 2.9;
const LIFT = 2;

export function planBuilding(input: PlanInput): LayoutPlan {
  const { category, inner, floorCount, preferences } = input;
  const rules = RULES[category];
  const wings = decompose(inner);
  const plan: LayoutPlan = {
    inner, category, rules, preferences, floorCount,
    warehouse: WAREHOUSE_CLASSES.has(input.rawClass ?? ''),
    hotel: input.rawClass === 'hotel',
    skeletons: [], core: { stairs: null, elevator: null },
    entries: input.entries, piers: input.piers, notes: [],
  };
  const needStairs = floorCount > 1;
  const area = wings.reduce((s, w) => s + w.area, 0);
  const isHouse = category === 'residential' && area < 230 && floorCount <= 4;
  const order: Skeleton['kind'][] = isHouse
    ? ['house', 'flats', 'row', 'single']
    : [rules.strategy, ...(rules.strategy === 'hall' ? (['corridor'] as const) : []), 'row', 'single'];

  // The core goes in the largest wing that can hold it.
  let hostIndex = -1;
  if (needStairs) {
    outer: for (const kind of order) {
      for (let i = 0; i < wings.length; i++) {
        const made = skeleton(plan, wings[i], kind, input.maxFloorHeight, true);
        if (made) {
          plan.skeletons[i] = made.skeleton;
          plan.core = made.core;
          hostIndex = i;
          break outer;
        }
      }
    }
    if (hostIndex < 0) plan.notes.push('No staircase fits inside this outline. Use the floor controls to change storey.');
  }
  wings.forEach((wing, i) => {
    if (i === hostIndex) return;
    for (const kind of order) {
      const made = skeleton(plan, wing, kind, input.maxFloorHeight, false);
      if (made) {
        plan.skeletons[i] = made.skeleton;
        break;
      }
    }
  });
  plan.skeletons = plan.skeletons.filter(Boolean);
  return plan;
}

/** s,t → u,v rectangle. */
function rectOf(w: Wing, s: Span, t: Span): Rect {
  return w.axis === 'u' ? { u0: s.a, u1: s.b, v0: t.a, v1: t.b } : { u0: t.a, u1: t.b, v0: s.a, v1: s.b };
}
const sSpan = (w: Wing): Span => (w.axis === 'u' ? { a: w.rect.u0, b: w.rect.u1 } : { a: w.rect.v0, b: w.rect.v1 });
const tSpan = (w: Wing): Span => (w.axis === 'u' ? { a: w.rect.v0, b: w.rect.v1 } : { a: w.rect.u0, b: w.rect.u1 });
const toST = (w: Wing, p: Pt): Pt => (w.axis === 'u' ? p : [p[1], p[0]]);
const along = (w: Wing, d: 's' | 't'): 'u' | 'v' => ((w.axis === 'u') === (d === 's') ? 'u' : 'v');

let counter = 0;
export const newId = (prefix: string) => `${prefix}${(++counter).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Positions to try, from the preferred one outwards. */
function* outward(preferred: number, lo: number, hi: number, step = 0.6): Generator<number> {
  if (hi < lo) return;
  const p = clamp(preferred, lo, hi);
  yield p;
  for (let d = step; d < hi - lo + step; d += step) {
    if (p + d <= hi) yield p + d;
    if (p - d >= lo) yield p - d;
  }
}

export function stairLength(maxFloorHeight: number, width: number): { length: number; landing: number; half: number } {
  const risers = Math.ceil(maxFloorHeight / 0.18 / 2);
  const landing = 1.15;
  const half = Math.max(0.9, width / 2 - 0.1);
  return { landing, half, length: landing + half + risers * 0.26 };
}

function skeleton(plan: LayoutPlan, wing: Wing, kind: Skeleton['kind'], H: number, withCore: boolean): { skeleton: Skeleton; core: CoreSpec } | null {
  const S = sSpan(wing);
  const T = tSpan(wing);
  const base: Skeleton = { wing, kind, corridors: [], bands: [], fixed: [], taken: [] };
  const core: CoreSpec = { stairs: null, elevator: null };
  const none = { skeleton: base, core };
  const entry = plan.entries.map((p) => toST(wing, p)).find(([s, t]) => s >= S.a && s <= S.b && t >= T.a && t <= T.b);
  const wantsLift = plan.floorCount >= plan.rules.elevatorFrom;
  const ok = (r: Rect) => rectInside(plan.inner, r, 0.02);
  /**
   * Real walls are rarely quite square to each other. Shrinks a span from its outer ends, a
   * little at a time, until the rectangle clears them; the stairwell cell keeps its full size.
   */
  const clear = (s: Span, t: Span, minS: number, minT: number, ends: { s: -1 | 0 | 1 | 2; t: -1 | 0 | 1 | 2 }): { s: Span; t: Span } | null => {
    const steps = [0, 0.12, 0.25, 0.4, 0.6, 0.85, 1.1, 1.4];
    const trim = (x: Span, end: number, d: number): Span => ({ a: x.a + (end === -1 || end === 2 ? d : 0), b: x.b - (end === 1 || end === 2 ? d : 0) });
    for (const ds of ends.s ? steps : [0]) {
      const s2 = trim(s, ends.s, ds);
      if (len(s2) < minS - 1e-6) break;
      for (const dt of ends.t ? steps : [0]) {
        const t2 = trim(t, ends.t, dt);
        if (len(t2) < minT - 1e-6) break;
        if (ok(rectOf(wing, s2, t2))) return { s: s2, t: t2 };
      }
    }
    return null;
  };
  const cell = (id: string, s: Span, t: Span, type: RoomType): Cell => ({ id, rect: rectOf(wing, s, t), type, fixed: true });
  /** Spare length goes to the two landings, never to the flights. */
  const stairSpec = (s: Span, t: Span, run: 's' | 't', dir: 1 | -1, dims: { length: number; landing: number; half: number }): StairSpec => {
    const spare = Math.max(0, len(run === 's' ? s : t) - dims.length);
    return { rect: rectOf(wing, s, t), run: along(wing, run), dir, landing: dims.landing + spare * 0.3, half: dims.half + spare * 0.7 };
  };

  if (kind === 'single') {
    if (withCore) return null;
    return none;
  }

  if (kind === 'house') {
    const w = 2.1;
    const dims = stairLength(H, w);
    const hallWidth = withCore ? w : 1.5;
    if (withCore && len(T) < dims.length + 1.3) return null;
    if (len(S) < hallWidth + 2.6 || len(T) < 4) return withCore ? null : { skeleton: { ...base, kind: 'single' }, core };
    const frontIsLow = entry ? entry[1] - T.a < T.b - entry[1] : true;
    const nearFront = entry && Math.min(entry[1] - T.a, T.b - entry[1]) < 1.2;
    const preferred = (nearFront ? entry[0] : (S.a + S.b) / 2) - hallWidth / 2;
    for (const slack of withCore ? [0, 0.4, 1] : [0]) for (const raw of outward(preferred, S.a, S.b - hallWidth, 0.3)) {
      // A side is either wide enough for a room or not there at all.
      let a = raw;
      if (a - S.a < 2.5) a = S.a;
      if (S.b - (a + hallWidth) < 2.5) a = S.b - hallWidth;
      if (a - S.a > 0.01 && a - S.a < 2.5) continue;
      const s = { a, b: a + hallWidth };
      if (withCore) {
        const depth = Math.min(len(T) - 1.3, dims.length + slack);
        const t = frontIsLow ? { a: T.b - depth, b: T.b } : { a: T.a, b: T.a + depth };
        const edge = a <= S.a + 0.01 ? (s.b >= S.b - 0.01 ? 2 : -1) : s.b >= S.b - 0.01 ? 1 : 0;
        const fit = clear(s, t, 1.6, dims.length, { s: edge, t: frontIsLow ? 1 : -1 });
        if (!fit) continue;
        core.stairs = stairSpec(fit.s, fit.t, 't', frontIsLow ? 1 : -1, dims);
        base.fixed.push(cell('stairs', s, t, 'stairs'));
        base.hall = { s, frontIsLow, stairDepth: depth };
      } else base.hall = { s, frontIsLow, stairDepth: 0 };
      return { skeleton: base, core };
    }
    return null;
  }

  if (kind === 'row') {
    if (!withCore) return none;
    for (const w of [2, 1.75, 1.5]) {
      const dims = stairLength(H, w);
      for (const spare of [0.2, 0.5, 0.9]) {
        if (len(T) < w + spare + 0.85 || len(S) < dims.length + 1.5) continue;
        for (const low of [false, true]) {
          const t = low ? { a: T.a, b: T.a + w + spare } : { a: T.b - w - spare, b: T.b };
          for (const a of outward((S.a + S.b - dims.length) / 2, S.a, S.b - dims.length)) {
            const s = { a, b: a + dims.length };
            const fit = clear(s, t, dims.length, w, { s: 0, t: low ? -1 : 1 });
            const beside = low ? { a: t.b, b: T.b } : { a: T.a, b: t.a };
            if (!fit || [0.02, 0.5, 0.98].some((k) => clearWidth(plan.inner, wing, s.a + dims.length * k, beside) < 0.85)) continue;
            core.stairs = stairSpec(fit.s, fit.t, 's', 1, dims);
            base.fixed.push(cell('stairs', s, t, 'stairs'), cell('stairhall', s, beside, 'hall'));
            base.taken = [[s]];
            return { skeleton: base, core };
          }
        }
      }
    }
    return null;
  }

  if (kind === 'hall') {
    const dims = stairLength(H, plan.rules.stairWidth);
    const depth = withCore ? dims.length + 0.4 : 3.2;
    if (withCore ? len(S) < depth + 4 : len(S) < 7.5 || len(T) < 4 || wing.area < 60) return withCore ? null : none;
    const stripLow = entry ? entry[0] > (S.a + S.b) / 2 : false; // service rooms go to the far end
    const strip = stripLow ? { a: S.a, b: S.a + depth } : { a: S.b - depth, b: S.b };
    base.strip = strip;
    base.taken = [[]];
    if (!withCore) return { skeleton: base, core };
    const w = Math.min(plan.rules.stairWidth, len(T));
    const need = w + (wantsLift ? LIFT : 0);
    if (len(T) < need) return null;
    for (const a of outward(T.a, T.a, T.b - need)) {
      const t = { a, b: a + w };
      const fit = clear(strip, t, dims.length, Math.min(w, 1.7), { s: stripLow ? -1 : 1, t: a <= T.a + 0.01 ? -1 : 0 });
      if (!fit) continue;
      if (wantsLift && !ok(rectOf(wing, stripLow ? { a: strip.b - LIFT, b: strip.b } : { a: strip.a, b: strip.a + LIFT }, { a: t.b, b: t.b + LIFT }))) continue;
      core.stairs = stairSpec(fit.s, fit.t, 's', stripLow ? -1 : 1, dims);
      base.fixed.push(cell('stairs', strip, t, 'stairs'));
      const used = { a, b: a + need };
      if (wantsLift) {
        const lt = { a: t.b, b: t.b + LIFT };
        const car = stripLow ? { a: strip.b - LIFT, b: strip.b } : { a: strip.a, b: strip.a + LIFT };
        const shaft = stripLow ? { a: strip.a, b: car.a } : { a: car.b, b: strip.b };
        const e = rectOf(wing, car, lt);
        core.elevator = { rect: e, facing: axisVector(along(wing, 's'), stripLow ? 1 : -1) };
        base.fixed.push(cell('elevator', car, lt, 'elevator'), cell('shaft', shaft, lt, 'void'));
      }
      base.taken = [[used]];
      return { skeleton: base, core };
    }
    return null;
  }

  // Corridor layouts: offices, schools, commercial floors, flats.
  const cw = clamp(plan.preferences.corridorWidth * plan.rules.corridorScale, 1.2, 4);
  if (len(T) < cw + MIN_BAND || len(S) < 7) return null;
  if (len(T) > 24) {
    // Homes need daylight, so flats take deeper outer bands and leave the dark middle to services.
    const flats = plan.rules.strategy === 'flats';
    const outer = clamp((len(T) - 2 * cw) * (flats ? 0.38 : 0.3), 5, flats ? 12 : 9);
    const c1 = { a: T.a + outer, b: T.a + outer + cw };
    const c2 = { a: T.b - outer - cw, b: T.b - outer };
    base.corridors = [c1, c2];
    base.bands = [{ a: T.a, b: c1.a, corridorSide: 1 }, { a: c1.b, b: c2.a, corridorSide: 0 }, { a: c2.b, b: T.b, corridorSide: -1 }];
  } else if (len(T) >= cw + 2 * MIN_BAND) {
    // Light wells and notches can cut a corridor in two; look for a line that runs clear.
    const from = T.a + MIN_BAND + cw / 2;
    const to = T.b - MIN_BAND - cw / 2;
    let mid = (T.a + T.b) / 2;
    let open = false;
    for (const m of outward(mid, from, to, 0.5)) {
      if (!unbroken(plan.inner, wing, S, { a: m - cw / 2, b: m + cw / 2 })) continue;
      [mid, open] = [m, true];
      break;
    }
    if (!open && withCore) return null;
    const c = { a: mid - cw / 2, b: mid + cw / 2 };
    base.corridors = [c];
    base.bands = [{ a: T.a, b: c.a, corridorSide: 1 }, { a: c.b, b: T.b, corridorSide: -1 }];
  } else {
    const lowCorridor = entry ? entry[1] < (T.a + T.b) / 2 : true;
    const c = lowCorridor ? { a: T.a, b: T.a + cw } : { a: T.b - cw, b: T.b };
    base.corridors = [c];
    base.bands = [lowCorridor ? { a: c.b, b: T.b, corridorSide: -1 } : { a: T.a, b: c.a, corridorSide: 1 }];
  }
  base.taken = base.bands.map(() => []);
  if (!withCore) return { skeleton: base, core };

  const dims = stairLength(H, plan.rules.stairWidth);
  const w = plan.rules.stairWidth;
  // Prefer the middle band, then whichever side the entrance is not on.
  const bandOrder = base.bands
    .map((b, i) => ({ b, i }))
    .sort((x, y) => Number(y.b.corridorSide === 0) - Number(x.b.corridorSide === 0) || Number(entryIn(x.b, entry)) - Number(entryIn(y.b, entry)));
  for (const { b, i } of bandOrder) {
    const across = len(b) >= dims.length;
    if (!across && len(b) < 1.9) continue;
    const stairS = across ? w : dims.length;
    const need = stairS + (wantsLift ? LIFT : 0) + (base.corridors.length === 2 ? cw : 0);
    if (len(S) < need + 2) continue;
    // Corridor edge of this band and the direction away from it.
    const low = b.corridorSide !== 1;
    const edge = low ? b.a : b.b;
    const away = low ? 1 : -1;
    const depthSpan = (d: number): Span => (low ? { a: edge, b: edge + d } : { a: edge - d, b: edge });
    for (const a of outward((S.a + S.b - need) / 2, S.a, S.b - need)) {
      if (entry && entryIn(b, entry) && entry[0] > a - 1.8 && entry[0] < a + need + 1.8) continue;
      let cursor = a;
      const fixed: Cell[] = [];
      const rest = across ? len(b) - dims.length : len(b) - Math.min(len(b), w);
      const stairDepth = across ? (rest < 1.4 ? len(b) : dims.length) : rest < 1.4 ? len(b) : w;
      const stairs = { a: cursor, b: cursor + stairS };
      const fit = across
        ? clear(stairs, depthSpan(stairDepth), w, dims.length, { s: 0, t: low ? 1 : -1 })
        : clear(stairs, depthSpan(stairDepth), dims.length, 1.7, { s: 0, t: low ? 1 : -1 });
      if (!fit) continue;
      fixed.push(cell('stairs', stairs, depthSpan(stairDepth), 'stairs'));
      if (stairDepth < len(b)) {
        const back = low ? { a: edge + stairDepth, b: b.b } : { a: b.a, b: edge - stairDepth };
        fixed.push(cell('shaft', stairs, back, 'void'));
      }
      const spec = across ? stairSpec(fit.s, fit.t, 't', away, dims) : stairSpec(fit.s, fit.t, 's', 1, dims);
      cursor = stairs.b;
      let lift: CoreSpec['elevator'] = null;
      if (wantsLift) {
        const ls = { a: cursor, b: cursor + LIFT };
        const depth = len(b) - LIFT < 1 ? len(b) : LIFT;
        if (!ok(rectOf(wing, ls, depthSpan(depth)))) continue;
        lift = { rect: rectOf(wing, ls, depthSpan(depth)), facing: axisVector(along(wing, 't'), -away as 1 | -1) };
        fixed.push(cell('elevator', ls, depthSpan(depth), 'elevator'));
        if (depth < len(b)) fixed.push(cell('shaft2', ls, low ? { a: edge + depth, b: b.b } : { a: b.a, b: edge - depth }, 'void'));
        cursor = ls.b;
      }
      if (base.corridors.length === 2) {
        fixed.push(cell('link', { a: cursor, b: cursor + cw }, { a: b.a, b: b.b }, 'corridor'));
        cursor += cw;
      }
      base.fixed = fixed;
      base.taken[i] = [{ a, b: cursor }];
      return { skeleton: base, core: { stairs: spec, elevator: lift } };
    }
  }
  return null;
}

/** The widest open stretch across a wing at one point along it. */
function clearWidth(inner: Polygon, w: Wing, s: number, t: Span): number {
  return Math.max(0, ...lineInside(inner, along(w, 's'), s, t.a, t.b).map(([a, b]) => b - a));
}

/** True when a strip along the wing is not interrupted by the outline. */
function unbroken(inner: Polygon, w: Wing, s: Span, t: Span): boolean {
  return [0.15, 0.5, 0.85].every((k) => lineInside(inner, along(w, 't'), t.a + len(t) * k, s.a, s.b).length === 1);
}

const entryIn = (b: Span, entry?: Pt) => !!entry && entry[1] >= b.a && entry[1] <= b.b;
const axisVector = (axis: 'u' | 'v', d: 1 | -1): Pt => (axis === 'u' ? [d, 0] : [0, d]);

/* ------------------------------------------------------------------ rooms */

export function layoutCells(plan: LayoutPlan, floorIndex: number, seed: number): Cell[] {
  const rng = new Rng(seed);
  const cells: Cell[] = [];
  let unit = 1;
  const nextUnit = () => unit++;
  for (const [k, sk] of plan.skeletons.entries()) {
    cells.push(...sk.fixed.map((c) => ({ ...c, id: `${c.id}-${k}` })));
    const add = (s: Span, t: Span, type: RoomType, extra: Partial<Cell> = {}) => {
      if (len(s) > 0.05 && len(t) > 0.05) cells.push({ id: `r${cells.length}`, rect: rectOf(sk.wing, s, t), type, ...extra });
    };
    fillWing(plan, sk, floorIndex, rng, add, nextUnit);
  }
  // The cell behind each entrance has to work as a way in.
  if (floorIndex === 0) {
    for (const p of plan.entries) {
      const c = cells.find((q) => p[0] >= q.rect.u0 && p[0] <= q.rect.u1 && p[1] >= q.rect.v0 && p[1] <= q.rect.v1);
      if (!c || c.fixed) continue;
      const fine: RoomType[] = ['hall', 'corridor', 'lobby', 'living', 'sales', 'shop', 'cafe', 'workshop', 'warehouse', 'openplan'];
      if (!fine.includes(c.type)) {
        c.type = plan.category === 'residential' ? 'hall' : 'lobby';
        delete c.unit;
      }
    }
  }
  return cells;
}

type Add = (s: Span, t: Span, type: RoomType, extra?: Partial<Cell>) => void;

function fillWing(plan: LayoutPlan, sk: Skeleton, floor: number, rng: Rng, add: Add, nextUnit: () => number): void {
  const S = sSpan(sk.wing);
  const T = tSpan(sk.wing);
  const scale = plan.preferences.roomScale;
  const snapS = snapper(plan, along(sk.wing, 's'));
  const snapT = snapper(plan, along(sk.wing, 't'));
  const entry = floor === 0 ? plan.entries.map((p) => toST(sk.wing, p)).find(([s, t]) => s >= S.a && s <= S.b && t >= T.a && t <= T.b) : undefined;

  switch (sk.kind) {
    case 'single': {
      add(S, T, singleRoom(plan, sk.wing, floor));
      return;
    }
    case 'house':
      return fillHouse(sk, floor, rng, add, snapT);
    case 'row': {
      const free = gaps(S, sk.taken[0] ?? []);
      const residential = plan.category === 'residential';
      const types: RoomType[] = residential ? (floor === 0 ? ['living', 'kitchen', 'bathroom', 'dining'] : ['bedroom', 'bathroom', 'bedroom', 'study']) : [plan.rules.main, ...plan.rules.service];
      let n = 0;
      for (const g of free) {
        const target = (residential ? 3.8 : 6) * scale;
        const cuts = divide(g, Math.max(1, Math.round(len(g) / target)), rng, snapS);
        for (const c of cuts) add(c, T, types[n++ % types.length]);
      }
      return;
    }
    case 'hall': {
      const main: RoomType = plan.category === 'industrial' ? (plan.warehouse ? 'warehouse' : 'workshop') : plan.rules.main;
      if (!sk.strip) return add(S, T, main);
      const strip = sk.strip;
      add(strip.a > S.a + 0.01 ? { a: S.a, b: strip.a } : { a: strip.b, b: S.b }, T, main);
      const service = plan.rules.service;
      let n = 0;
      for (const g of gaps(T, sk.taken[0])) {
        if (len(g) < 1.5) {
          add(strip, g, 'void');
          continue;
        }
        const count = clamp(Math.round(len(g) / (4.2 * scale)), 1, 8);
        for (const c of divide(g, count, rng, snapT, 1.5)) add(strip, c, service[n++ % service.length]);
      }
      return;
    }
    default: {
      for (const c of sk.corridors) add(S, c, 'corridor');
      const budget = new Map<RoomType, number>();
      let required = [...plan.rules.required];
      const order = sk.bands.map((_, i) => i).sort((a, b) => Number(sk.bands[b].corridorSide === 0) - Number(sk.bands[a].corridorSide === 0) || sk.taken[b].length - sk.taken[a].length);
      for (const i of order) {
        const band = sk.bands[i];
        const taken = [...sk.taken[i]];
        if (entry && entry[1] >= band.a && entry[1] <= band.b) {
          const half = plan.category === 'residential' ? 1.3 : 2.4;
          const room = gaps(S, taken).find((g) => entry[0] >= g.a && entry[0] <= g.b);
          if (room) {
            const lobby = { a: Math.max(room.a, entry[0] - half), b: Math.min(room.b, entry[0] + half) };
            if (lobby.a - room.a < 2.5) lobby.a = room.a;
            if (room.b - lobby.b < 2.5) lobby.b = room.b;
            add(lobby, band, 'lobby');
            taken.push(lobby);
          }
        }
        for (const g of gaps(S, taken)) {
          if (sk.kind === 'flats' && band.corridorSide === 0) divide(g, Math.max(1, Math.round(len(g) / 5)), rng, snapS).forEach((c, n) => add(c, band, n % 3 === 1 ? 'utility' : 'storage'));
          else if (sk.kind === 'flats') fillFlats(g, band, rng, add, snapS, scale, nextUnit);
          else {
            required = fillBand(plan, g, band, floor, rng, add, snapS, required, budget);
          }
        }
      }
    }
  }
}

function singleRoom(plan: LayoutPlan, wing: Wing, floor: number): RoomType {
  if (plan.category === 'residential') return floor === 0 ? 'living' : wing.area < 7 ? 'storage' : 'bedroom';
  if (plan.category === 'industrial') return plan.warehouse ? 'warehouse' : 'workshop';
  return wing.area < 8 ? 'storage' : plan.rules.main;
}

function fillHouse(sk: Skeleton, floor: number, rng: Rng, add: Add, snapT: Snap): void {
  const S = sSpan(sk.wing);
  const T = tSpan(sk.wing);
  const { s, frontIsLow, stairDepth } = sk.hall!;
  /** Distance from the front wall → absolute span. */
  const fromFront = (a: number, b: number): Span => (frontIsLow ? { a: T.a + a, b: T.a + b } : { a: T.b - b, b: T.b - a });
  const total = len(T);
  let hallFrom = 0;
  let hallTo = total - stairDepth;
  // Upstairs, or behind a bungalow's hall, the end by the wall becomes the bathroom.
  if (hallTo - 1.7 >= 1.6) {
    if (floor > 0) {
      hallFrom = Math.min(hallTo - 1.7, 2.6);
      add(s, fromFront(0, hallFrom), 'bathroom');
    } else if (!stairDepth) {
      const bath = Math.min(hallTo - 1.7, 2.6);
      hallTo -= bath;
      add(s, fromFront(hallTo, total), 'bathroom');
    }
  }
  add(s, fromFront(hallFrom, hallTo), 'hall');

  const sides = [{ a: S.a, b: s.a }, { a: s.b, b: S.b }].filter((x) => len(x) > 0.5);
  const types: RoomType[] = floor === 0 ? ['living', 'kitchen', 'dining', 'study', 'utility'] : ['bedroom', 'bedroom', 'study', 'bedroom'];
  const queue = [...types];
  if (floor > 0 && hallFrom === 0) queue.splice(1, 0, 'bathroom');
  if (rng.chance(0.5)) sides.reverse();
  for (const side of sides) {
    // Both rooms on a side should open onto the hall, which limits where the wall between them can go.
    const lo = Math.max(hallFrom + 1.1, 2.4);
    const hi = Math.min(hallTo - 1.1, total - 2.4);
    const split = total >= 5.4 && len(side) * total > 14 && (hi > lo || floor === 0);
    if (!split) {
      add(side, T, queue.shift() ?? 'storage');
      continue;
    }
    const want = hi > lo ? clamp(total * rng.range(0.45, 0.6), lo, hi) : total * 0.52;
    const abs = snapT(frontIsLow ? T.a + want : T.b - want);
    const at = clamp(frontIsLow ? abs - T.a : T.b - abs, Math.min(lo, want), Math.max(hi, want));
    add(side, fromFront(0, at), queue.shift() ?? 'storage');
    add(side, fromFront(at, total), queue.shift() ?? 'storage');
  }
}

/** Flats along a corridor: entry and bathroom inside, living and sleeping rooms at the windows. */
function fillFlats(g: Span, band: Band, rng: Rng, add: Add, snap: Snap, scale: number, nextUnit: () => number): void {
  const depth = len(band);
  if (len(g) < 2.4) return add(g, band, 'storage');
  const units = divide(g, Math.max(1, Math.round(len(g) / (8.6 * scale))), rng, snap, 3.2);
  for (const u of units) {
    const unit = nextUnit();
    const x = { unit };
    if (len(u) < 3.2) {
      add(u, band, 'storage');
      continue;
    }
    const low = band.corridorSide !== 1;
    const inside = clamp(depth * 0.36, 1.9, 2.6);
    if (depth < 4.6) {
      // Too shallow for two rows: a studio.
      const bath = { a: u.a, b: u.a + clamp(len(u) * 0.3, 1.6, 2.4) };
      add(bath, band, 'bathroom', x);
      add({ a: bath.b, b: u.b }, band, 'living', x);
      continue;
    }
    const back = low ? { a: band.a, b: band.a + inside } : { a: band.b - inside, b: band.b };
    const front = low ? { a: back.b, b: band.b } : { a: band.a, b: back.a };
    const bathW = clamp(len(u) * 0.32, 1.7, 2.6);
    const flip = rng.chance(0.5);
    const bath = flip ? { a: u.b - bathW, b: u.b } : { a: u.a, b: u.a + bathW };
    const rest = flip ? { a: u.a, b: bath.a } : { a: bath.b, b: u.b };
    add(bath, back, 'bathroom', x);
    const wide = len(u) >= 7.5 && len(rest) >= 5;
    if (wide) {
      const kitchen = flip ? { a: rest.a, b: rest.a + 2.6 } : { a: rest.b - 2.6, b: rest.b };
      add(kitchen, back, 'kitchen', x);
      add(flip ? { a: kitchen.b, b: rest.b } : { a: rest.a, b: kitchen.a }, back, 'hall', x);
    } else add(rest, back, 'hall', x);
    const count = len(u) < 5.6 ? 1 : len(u) < 9.6 ? 2 : 3;
    const rooms = divide(u, count, rng, snap, 2.4);
    const living = flip ? 0 : rooms.length - 1;
    rooms.forEach((r, i) => add(r, front, i === living ? 'living' : 'bedroom', x));
  }
}

function fillBand(plan: LayoutPlan, g: Span, band: Band, floor: number, rng: Rng, add: Add, snap: Snap, required: RoomChoice[], budget: Map<RoomType, number>): RoomChoice[] {
  const scale = plan.preferences.roomScale;
  const inner = band.corridorSide === 0;
  const pool: RoomChoice[] = inner
    ? [{ type: 'meeting', width: 6, weight: 2 }, { type: 'storage', width: 4, weight: 1, max: 3 }, { type: plan.category === 'educational' ? 'library' : 'openplan', width: 13, weight: 3 }]
    : floor === 0 ? plan.rules.ground : plan.hotel ? HOTEL_UPPER : plan.rules.upper;
  const list: { type: RoomType; w: number }[] = [];
  let left = len(g);
  if (left < 1.6) {
    add(g, band, 'void');
    return required;
  }
  const rest: RoomChoice[] = [];
  for (const r of required) {
    if (left - r.width > 3) {
      list.push({ type: r.type, w: r.width });
      left -= r.width;
    } else rest.push(r);
  }
  for (let guard = 0; left > 0.01 && guard < 60; guard++) {
    const options = pool.filter((o) => (budget.get(o.type) ?? 0) < (o.max ?? Infinity) && o.width * scale <= left + 0.5);
    if (!options.length) break;
    const o = rng.weighted(options.map((item) => ({ item, weight: item.weight })));
    const w = o.width * scale * rng.range(0.92, 1.1);
    budget.set(o.type, (budget.get(o.type) ?? 0) + 1);
    list.push({ type: o.type, w: Math.min(w, left) });
    left -= Math.min(w, left);
  }
  if (!list.length) list.push({ type: left < 3 ? 'storage' : pool.reduce((a, b) => (a.width < b.width ? a : b)).type, w: left });
  // Stretch to fill the gap, then settle walls between windows.
  const sum = list.reduce((s, r) => s + r.w, 0);
  const k = len(g) / sum;
  let a = g.a;
  list.forEach((r, i) => {
    const raw = a + r.w * k;
    const b = i === list.length - 1 ? g.b : clamp(snap(raw), a + 1.6, Math.max(a + 1.6, g.b - 1.6 * (list.length - 1 - i)));
    add({ a, b }, band, r.type);
    a = b;
  });
  return rest;
}

/* ---------------------------------------------------------------- helpers */

function gaps(whole: Span, taken: Span[]): Span[] {
  const out: Span[] = [];
  let a = whole.a;
  for (const t of [...taken].sort((x, y) => x.a - y.a)) {
    if (t.a - a > 0.05) out.push({ a, b: t.a });
    a = Math.max(a, t.b);
  }
  if (whole.b - a > 0.05) out.push({ a, b: whole.b });
  return out;
}

type Snap = (x: number) => number;

/** Moves a wall to the middle of the nearest gap between two windows, so walls don't end in glass. */
function snapper(plan: LayoutPlan, axis: 'u' | 'v'): Snap {
  const piers = plan.piers[axis];
  return (x) => {
    let best = x;
    let d = 1.1;
    for (const p of piers) if (Math.abs(p - x) < d) [best, d] = [p, Math.abs(p - x)];
    return best;
  };
}

function divide(g: Span, n: number, rng: Rng, snap: Snap, min = 1.8): Span[] {
  const out: Span[] = [];
  const count = Math.max(1, Math.min(n, Math.floor(len(g) / min)));
  let a = g.a;
  for (let i = 0; i < count; i++) {
    const target = g.a + (len(g) * (i + 1)) / count + (i < count - 1 ? (rng.range(-0.1, 0.1) * len(g)) / count : 0);
    const b = i === count - 1 ? g.b : clamp(snap(target), a + min, Math.max(a + min, g.b - min * (count - 1 - i)));
    out.push({ a, b });
    a = b;
  }
  return out;
}

