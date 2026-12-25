import type { Rect } from '@/core/polygon';
import type { Pt } from '@/core/types';
import type { StairSpec } from './types';

/**
 * Stair geometry in its own coordinates, shared by drawing and walking so they can't disagree.
 * s runs from the arrival landing towards the half landing, w across both flights.
 * You go up on the low-w side, turn on the half landing, and come back on the high-w side.
 */
export interface StairShape {
  length: number;
  width: number;
  landing: number;
  run: number;
  toPlan: (s: number, w: number) => Pt;
  toStair: (p: Pt) => { s: number; w: number };
}

export function stairShape(spec: StairSpec): StairShape {
  const r = spec.rect;
  const alongU = spec.run === 'u';
  const length = alongU ? r.u1 - r.u0 : r.v1 - r.v0;
  const width = alongU ? r.v1 - r.v0 : r.u1 - r.u0;
  const start = alongU ? (spec.dir === 1 ? r.u0 : r.u1) : spec.dir === 1 ? r.v0 : r.v1;
  const side = alongU ? r.v0 : r.u0;
  return {
    length,
    width,
    landing: spec.landing,
    run: Math.max(0.5, length - spec.landing - spec.half),
    toPlan: (s, w) => (alongU ? [start + spec.dir * s, side + w] : [side + w, start + spec.dir * s]),
    toStair: (p) => (alongU ? { s: (p[0] - start) * spec.dir, w: p[1] - side } : { s: (p[1] - start) * spec.dir, w: p[0] - side }),
  };
}

/** Height above the lower floor when walking up a storey of height H; null off the stair. */
export function stairHeight(shape: StairShape, p: Pt, H: number): number | null {
  const { s, w } = shape.toStair(p);
  if (s < shape.landing - 1e-6 || s > shape.length + 1e-6 || w < 0 || w > shape.width) return null;
  const t = Math.min(1, (s - shape.landing) / shape.run);
  return w < shape.width / 2 ? (t * H) / 2 : H - (t * H) / 2;
}

export interface Step {
  /** Plan corners, in stair coordinates. */
  s0: number;
  s1: number;
  w0: number;
  w1: number;
  top: number;
}

export function stairSteps(shape: StairShape, H: number): { steps: Step[]; half: Step; risers: number } {
  const risers = Math.max(2, Math.ceil(H / 0.185 / 2)) * 2;
  const per = risers / 2;
  const rise = H / risers;
  const tread = shape.run / per;
  const gap = 0.05;
  const steps: Step[] = [];
  for (let i = 0; i < per; i++) {
    const s0 = shape.landing + i * tread;
    steps.push({ s0, s1: s0 + tread, w0: 0, w1: shape.width / 2 - gap, top: rise * (i + 1) });
    steps.push({ s0, s1: s0 + tread, w0: shape.width / 2 + gap, w1: shape.width, top: H - rise * i });
  }
  return { steps, half: { s0: shape.landing + shape.run, s1: shape.length, w0: 0, w1: shape.width, top: H / 2 }, risers };
}

/** Riser over tread, as an angle. Above about 45° a stair is no longer comfortable or believable. */
export const stairPitch = (shape: StairShape, H: number) => (Math.atan2(H / 2, shape.run) * 180) / Math.PI;

export const insideRect = (p: Pt, r: Rect) => p[0] >= r.u0 && p[0] <= r.u1 && p[1] >= r.v0 && p[1] <= r.v1;
