/** Where the spider may stand: beside text, clear of fixed UI, inside the viewport. */
import { clamp } from '../core/util';
import type { Vec } from './body';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Bounds {
  width: number;
  height: number;
  left?: number;
  top?: number;
}

const R = 58;

export const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const bodyBox = (p: Vec): Box => ({ left: p.x - R, right: p.x + R, top: p.y - R, bottom: p.y + R });

export function clampTo(p: Vec, b: Bounds): Vec {
  const l = b.left ?? 0, t = b.top ?? 0;
  return { x: clamp(p.x, l + R * 0.9, l + b.width - R * 0.9), y: clamp(p.y, t + R, t + b.height - R) };
}

/**
 * Best spot to attend to `box`: beside it if there is margin, otherwise just
 * under its last line. Text and fixed elements both cost; so does walking far.
 */
export function perch(box: Box, from: Vec, bounds: Bounds, text: Box[], fixed: Box[], prefer: 'side' | 'below' = 'side'): Vec {
  const midY = clamp(box.top + Math.min(40, (box.bottom - box.top) / 2), bounds.top ?? 0, (bounds.top ?? 0) + bounds.height);
  const options: { p: Vec; bias: number }[] = [
    { p: { x: box.right + R + 6, y: midY }, bias: prefer === 'side' ? 0 : 0.2 },
    { p: { x: box.left - R - 6, y: midY }, bias: prefer === 'side' ? 0.05 : 0.2 },
    { p: { x: box.right - R, y: box.bottom + R }, bias: 0.35 },
    { p: { x: box.right - R * 0.7, y: box.top - R }, bias: 0.45 }
  ];
  let best = options[0].p, cost = Infinity;
  for (const o of options) {
    const p = clampTo(o.p, bounds);
    const b = bodyBox(p), area = 4 * R * R;
    const covered = text.reduce((s, t) => s + overlap(b, t), 0) / area;
    const blocked = fixed.reduce((s, t) => s + overlap(b, t), 0) / area;
    const pushed = Math.hypot(p.x - o.p.x, p.y - o.p.y) / 200;
    const c = covered * 2.2 + blocked * 3 + o.bias + pushed + Math.hypot(p.x - from.x, p.y - from.y) / 2600;
    if (c < cost) (cost = c), (best = p);
  }
  return best;
}

/** Resting corner that nothing fixed already occupies. */
export function restingSpot(bounds: Bounds, fixed: Box[]): Vec {
  const l = bounds.left ?? 0, t = bounds.top ?? 0, m = R + 22;
  const spots = [
    { x: l + m, y: t + bounds.height - m }, { x: l + bounds.width - m, y: t + bounds.height - m },
    { x: l + bounds.width - m, y: t + bounds.height * 0.6 }, { x: l + m, y: t + bounds.height * 0.6 }
  ];
  return spots.find((p) => fixed.every((f) => overlap(bodyBox(p), f) < 400)) || spots[0];
}

/** Share of the body that sits on text; the renderer fades to match. */
export const coverage = (p: Vec, text: Box[]) => Math.min(1, text.reduce((s, t) => s + overlap(bodyBox(p), t), 0) / (4 * R * R));

/** Fixed or sticky elements near a point, found by probing rather than scanning the DOM. */
export function fixedNear(doc: Document, points: Vec[], ignore: Element | null): Box[] {
  const found = new Map<Element, Box>();
  const vw = doc.defaultView!.innerWidth, vh = doc.defaultView!.innerHeight;
  for (const p of points) {
    let el: Element | null = doc.elementFromPoint(clamp(p.x, 1, vw - 2), clamp(p.y, 1, vh - 2));
    for (let i = 0; el && el !== doc.body && i < 12; i++, el = el.parentElement) {
      if (el === ignore || found.has(el)) break;
      const pos = doc.defaultView!.getComputedStyle(el).position;
      if (pos === 'fixed' || pos === 'sticky') {
        const r = el.getBoundingClientRect();
        // A full-page fixed wrapper is the page itself, not an obstacle.
        if (r.width * r.height < vw * vh * 0.5) found.set(el, r);
        break;
      }
    }
  }
  return [...found.values()];
}
