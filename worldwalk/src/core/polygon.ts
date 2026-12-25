import { difference, intersection, union, type Geom } from 'polyclip-ts';
import type { Polygon, Pt, Ring } from './types';

export interface Rect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const lerpPt = (a: Pt, b: Pt, t: number): Pt => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

/** Positive for counter-clockwise rings. */
export function signedArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
}

export const ringArea = (ring: Ring) => Math.abs(signedArea(ring));
export const polygonArea = (p: Polygon) => ringArea(p.outer) - p.holes.reduce((s, h) => s + ringArea(h), 0);

export function centroid(ring: Ring): Pt {
  const a = signedArea(ring);
  if (Math.abs(a) < 1e-9) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  // Work relative to the first vertex to keep precision far from the origin.
  const [ox, oy] = ring[0];
  let x = 0;
  let y = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0] - ox;
    const ay = ring[j][1] - oy;
    const bx = ring[i][0] - ox;
    const by = ring[i][1] - oy;
    const cross = ax * by - bx * ay;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  return [ox + x / (6 * a), oy + y / (6 * a)];
}

export function ringBounds(ring: Ring): Rect {
  let u0 = Infinity;
  let v0 = Infinity;
  let u1 = -Infinity;
  let v1 = -Infinity;
  for (const [u, v] of ring) {
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  return { u0, v0, u1, v1 };
}

export const rectWidth = (r: Rect) => r.u1 - r.u0;
export const rectDepth = (r: Rect) => r.v1 - r.v0;
export const rectArea = (r: Rect) => rectWidth(r) * rectDepth(r);
export const rectRing = (r: Rect): Ring => [
  [r.u0, r.v0],
  [r.u1, r.v0],
  [r.u1, r.v1],
  [r.u0, r.v1],
];
export const rectsOverlap = (a: Rect, b: Rect, eps = 1e-6) =>
  a.u0 < b.u1 - eps && a.u1 > b.u0 + eps && a.v0 < b.v1 - eps && a.v1 > b.v0 + eps;

export function pointInRing([x, y]: Pt, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const pointInPolygon = (pt: Pt, p: Polygon) =>
  pointInRing(pt, p.outer) && !p.holes.some((h) => pointInRing(pt, h));

export function pointSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number; q: Pt } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1) : 0;
  const q: Pt = [a[0] + dx * t, a[1] + dy * t];
  return { d: dist(p, q), t, q };
}

export const ringsOf = (p: Polygon): Ring[] => [p.outer, ...p.holes];

export function distanceToBoundary(pt: Pt, p: Polygon): number {
  let best = Infinity;
  for (const ring of ringsOf(p)) {
    for (let i = 0; i < ring.length; i++) best = Math.min(best, pointSegment(pt, ring[i], ring[(i + 1) % ring.length]).d);
  }
  return best;
}

/** Drops duplicate and collinear vertices, and forces winding. Returns null for degenerate rings. */
export function cleanRing(ring: Ring, ccw: boolean, minEdge = 0.05, collinear = 0.02): Ring | null {
  let pts = ring.filter((p, i) => dist(p, ring[(i + ring.length - 1) % ring.length]) > minEdge);
  for (let changed = true; changed && pts.length > 3; ) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const prev = pts[(i + pts.length - 1) % pts.length];
      const next = pts[(i + 1) % pts.length];
      if (pointSegment(pts[i], prev, next).d < collinear) {
        pts = pts.filter((_, k) => k !== i);
        changed = true;
        i--;
      }
    }
  }
  if (pts.length < 3 || ringArea(pts) < 0.5) return null;
  return signedArea(pts) > 0 === ccw ? pts : [...pts].reverse();
}

export function cleanPolygon(p: Polygon, minEdge = 0.05, collinear = 0.02): Polygon | null {
  const outer = cleanRing(p.outer, true, minEdge, collinear);
  if (!outer) return null;
  const holes = p.holes.map((h) => cleanRing(h, false, minEdge, collinear)).filter((h): h is Ring => !!h);
  return { outer, holes };
}

export function rotate([x, y]: Pt, angle: number): Pt {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

export const mapPolygon = (p: Polygon, f: (pt: Pt) => Pt): Polygon => ({
  outer: p.outer.map(f),
  holes: p.holes.map((h) => h.map(f)),
});

/** Direction, in [-45°, 45°), that most of the outline's length runs along or square to. */
export function dominantAngle(ring: Ring): number {
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = dist(a, b);
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 4; // fold onto 90° periodicity
    // Squaring the length keeps a few long walls in charge over many short facets.
    sx += Math.cos(angle) * len * len;
    sy += Math.sin(angle) * len * len;
  }
  return Math.atan2(sy, sx) / 4;
}

/** Moves every wall inward by d (outward if negative). Null when the outline is too thin to survive it. */
export function insetPolygon(p: Polygon, d: number): Polygon | null {
  const offset = (ring: Ring): Ring =>
    ring.map((cur, i) => {
      const prev = ring[(i + ring.length - 1) % ring.length];
      const next = ring[(i + 1) % ring.length];
      const n1 = leftNormal(prev, cur);
      const n2 = leftNormal(cur, next);
      const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      const scale = Math.min(1 / Math.max(k, 0.12), 4);
      return [cur[0] + (n1[0] + n2[0]) * d * scale, cur[1] + (n1[1] + n2[1]) * d * scale];
    });
  const before = polygonArea(p);
  const out: Polygon = { outer: offset(p.outer), holes: p.holes.map(offset) };
  const after = signedArea(out.outer) + out.holes.reduce((s, h) => s + signedArea(h), 0);
  if (after <= 0.5 || (d > 0 ? after >= before : after <= before)) return null;
  if (d > 0 && out.outer.some((q) => !pointInRing(q, p.outer))) {
    // A notch narrower than the inset folded over itself; the clipper sorts that out.
    const fixed = clip(intersection, out, p).sort((a, b) => polygonArea(b) - polygonArea(a))[0];
    return fixed && polygonArea(fixed) > 0.5 ? fixed : null;
  }
  return out;
}

/** Unit normal to the left of a→b: inward for a counter-clockwise outer ring and for a clockwise hole. */
export function leftNormal(a: Pt, b: Pt): Pt {
  const l = dist(a, b) || 1;
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
}

type ClipOp = (a: Geom, ...rest: Geom[]) => [number, number][][][];

const toClip = (p: Polygon): Geom => ringsOf(p).map((r) => [...r, r[0]]) as Geom;

function clip(op: ClipOp, a: Polygon, ...rest: Polygon[]): Polygon[] {
  const out = op(toClip(a), ...rest.map(toClip));
  const result: Polygon[] = [];
  for (const poly of out) {
    const rings = poly.map((r) => r.slice(0, -1) as Ring);
    const outer = cleanRing(rings[0], true, 1e-4, 1e-4);
    if (!outer) continue;
    result.push({
      outer,
      holes: rings
        .slice(1)
        .map((h) => cleanRing(h, false, 1e-4, 1e-4))
        .filter((h): h is Ring => !!h),
    });
  }
  return result;
}

export const intersect = (a: Polygon, b: Polygon) => clip(intersection as ClipOp, a, b);
export const subtract = (a: Polygon, ...b: Polygon[]) => (b.length ? clip(difference as ClipOp, a, ...b) : [a]);
export const unite = (a: Polygon, ...b: Polygon[]) => clip(union as ClipOp, a, ...b);
export const rectPolygon = (r: Rect): Polygon => ({ outer: rectRing(r), holes: [] });

/**
 * The parts of an axis-aligned line that lie inside a polygon, as sorted intervals.
 * axis 'u' means the line u = at, running along v; axis 'v' means v = at, running along u.
 */
export function lineInside(p: Polygon, axis: 'u' | 'v', at: number, from: number, to: number): [number, number][] {
  const fixed = axis === 'u' ? 0 : 1;
  const run = 1 - fixed;
  const hits: number[] = [];
  for (const ring of ringsOf(p)) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (a[fixed] > at !== b[fixed] > at) {
        hits.push(lerp(a[run], b[run], (at - a[fixed]) / (b[fixed] - a[fixed])));
      }
    }
  }
  hits.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    const lo = Math.max(hits[i], from);
    const hi = Math.min(hits[i + 1], to);
    if (hi - lo > 1e-3) out.push([lo, hi]);
  }
  return out;
}

/** True when the whole rectangle lies in the polygon, allowing it to touch the boundary. */
export function rectInside(p: Polygon, r: Rect, slack = 0.01): boolean {
  const s: Rect = { u0: r.u0 + slack, v0: r.v0 + slack, u1: r.u1 - slack, v1: r.v1 - slack };
  if (s.u1 <= s.u0 || s.v1 <= s.v0) return false;
  if (!rectRing(s).every((c) => pointInPolygon(c, p))) return false;
  for (const ring of ringsOf(p)) {
    for (let i = 0; i < ring.length; i++) if (segmentHitsRect(ring[i], ring[(i + 1) % ring.length], s)) return false;
  }
  return true;
}

export function segmentHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  const lo = [r.u0, r.v0];
  const hi = [r.u1, r.v1];
  for (let k = 0; k < 2; k++) {
    if (Math.abs(d[k]) < 1e-12) {
      if (a[k] <= lo[k] || a[k] >= hi[k]) return false;
      continue;
    }
    let near = (lo[k] - a[k]) / d[k];
    let far = (hi[k] - a[k]) / d[k];
    if (near > far) [near, far] = [far, near];
    t0 = Math.max(t0, near);
    t1 = Math.min(t1, far);
    if (t0 >= t1) return false;
  }
  return true;
}
