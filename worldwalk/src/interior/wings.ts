import { intersect, lerpPt, polygonArea, rectArea, rectPolygon, ringBounds, ringsOf, signedArea, type Rect } from '@/core/polygon';
import type { Polygon, Pt, Ring } from '@/core/types';

export interface Wing {
  rect: Rect;
  /** Long axis. */
  axis: 'u' | 'v';
  area: number;
}

const FILLED = 0.86;
const MIN_SIDE = 2.6;

/**
 * Splits an outline into roughly rectangular wings, so an L, U, T or courtyard plan gets
 * a sensible layout per wing instead of one rectangle full of holes.
 */
export function decompose(p: Polygon, depth = 5): Wing[] {
  const cut = best(p, depth);
  return cut
    .map((q): Wing => {
      const rect = ringBounds(q.outer);
      return { rect, axis: rect.u1 - rect.u0 >= rect.v1 - rect.v0 ? 'u' : 'v', area: polygonArea(q) };
    })
    .sort((a, b) => b.area - a.area);
}

const fill = (p: Polygon) => polygonArea(p) / Math.max(rectArea(ringBounds(p.outer)), 1e-6);

/**
 * One side of a straight cut, as area and bounds only. The ring may double back along the
 * cut, which leaves both numbers right and is far cheaper than real polygon clipping.
 */
function side(p: Polygon, axis: 0 | 1, at: number, keepLow: boolean): { area: number; box: number } {
  const inside = (q: Pt) => (keepLow ? q[axis] <= at : q[axis] >= at);
  const cut = (ring: Ring): Ring => {
    const out: Ring = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) out.push(lerpPt(a, b, (at - a[axis]) / (b[axis] - a[axis])));
    }
    return out;
  };
  const outer = cut(p.outer);
  if (outer.length < 3) return { area: 0, box: 0 };
  const area = signedArea(outer) + p.holes.reduce((s, h) => s + signedArea(cut(h)), 0);
  return { area, box: rectArea(ringBounds(outer)) };
}

function best(p: Polygon, depth: number): Polygon[] {
  if (depth === 0 || fill(p) >= FILLED) return [p];
  const b = ringBounds(p.outer);
  const area = polygonArea(p);
  let choice: { axis: 0 | 1; at: number } | null = null;
  let score = fill(p) + 0.05; // a cut has to earn its keep
  const tried = new Set<string>();
  for (const [axis, lo, hi] of [[0, b.u0, b.u1], [1, b.v0, b.v1]] as const) {
    for (const v of ringsOf(p).flat()) {
      const at = v[axis];
      const key = `${axis}${Math.round(at * 4)}`;
      if (at - lo < MIN_SIDE || hi - at < MIN_SIDE || tried.has(key)) continue;
      tried.add(key);
      const s = [true, false].map((low) => side(p, axis, at, low)).reduce((t, x) => t + (x.box > 0 ? (x.area / x.box) * x.area : 0), 0) / area;
      if (s > score) [choice, score] = [{ axis, at }, s];
    }
  }
  if (!choice) return [p];
  const { axis, at } = choice;
  const halves: Rect[] = axis === 0 ? [{ ...b, u1: at }, { ...b, u0: at }] : [{ ...b, v1: at }, { ...b, v0: at }];
  return halves.flatMap((r) => intersect(p, rectPolygon(r))).flatMap((q) => best(q, depth - 1));
}
