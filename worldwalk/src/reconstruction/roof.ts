import { centroid, intersect, lerpPt, ringBounds, ringsOf, type Rect } from '@/core/polygon';
import type { Polygon, Pt } from '@/core/types';
import { shade, type MeshWriter } from './mesh';
import type { RoofSpec } from './spec';

interface RoofSurface {
  /** Rise above the eave. */
  z: (p: Pt) => number;
  /** Convex regions on which z is a plane. */
  regions: Polygon[];
}

const ring = (...outer: Pt[]): Polygon => ({ outer, holes: [] });

/**
 * Describes a pitched roof as planes over the outline's bounding box. Clipping the
 * real outline against those planes gives a watertight roof for any shape of building.
 */
export function roofSurface(b: Rect, roof: RoofSpec): RoofSurface {
  const pad = 1; // regions reach past the outline so clipping never leaves slivers
  const { u0, v0, u1, v1 } = b;
  const uc = (u0 + u1) / 2;
  const vc = (v0 + v1) / 2;
  const hu = Math.max((u1 - u0) / 2, 0.01);
  const hv = Math.max((v1 - v0) / 2, 0.01);
  const H = roof.height;
  const alongU = roof.axis === 'u';

  /** Strips parallel to the ridge; profile maps 0 (eave) .. 1 (ridge) to rise. */
  const strips = (breaks: number[], profile: (d: number) => number): RoofSurface => {
    const half = alongU ? hv : hu;
    const mid = alongU ? vc : uc;
    const across = (p: Pt) => (alongU ? p[1] : p[0]);
    const cuts = [...breaks.map((d) => mid - half * (1 - d)), ...breaks.slice(0, -1).reverse().map((d) => mid + half * (1 - d))];
    const regions: Polygon[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const lo = i === 0 ? cuts[i] - pad : cuts[i];
      const hi = i + 2 === cuts.length ? cuts[i + 1] + pad : cuts[i + 1];
      regions.push(alongU ? ring([u0 - pad, lo], [u1 + pad, lo], [u1 + pad, hi], [u0 - pad, hi]) : ring([lo, v0 - pad], [hi, v0 - pad], [hi, v1 + pad], [lo, v1 + pad]));
    }
    return {
      regions,
      z: (p) => {
        const d = Math.max(0, Math.min(1, 1 - Math.abs(across(p) - mid) / half));
        let k = 0;
        while (k + 2 < breaks.length && d > breaks[k + 1]) k++;
        const t = (d - breaks[k]) / (breaks[k + 1] - breaks[k]);
        return H * (profile(breaks[k]) * (1 - t) + profile(breaks[k + 1]) * t);
      },
    };
  };

  switch (roof.shape) {
    case 'gabled':
      return strips([0, 1], (d) => d);
    case 'gambrel':
      return strips([0, 0.4, 1], (d) => (d >= 1 ? 1 : d > 0 ? 0.7 : 0));
    case 'round':
      return strips([0, 0.08, 0.25, 0.5, 0.75, 1], (d) => Math.sqrt(1 - (1 - d) ** 2));
    case 'skillion': {
      const reach = Math.abs(roof.fall[0]) * hu + Math.abs(roof.fall[1]) * hv || 1;
      return {
        regions: [ring([u0 - pad, v0 - pad], [u1 + pad, v0 - pad], [u1 + pad, v1 + pad], [u0 - pad, v1 + pad])],
        z: (p) => (H * (1 - ((p[0] - uc) * roof.fall[0] + (p[1] - vc) * roof.fall[1]) / reach)) / 2,
      };
    }
    case 'pyramidal': {
      const c: Pt = [uc, vc];
      const k = 4; // push the corner rays outward
      const P = (su: number, sv: number): Pt => [uc + su * hu * k, vc + sv * hv * k];
      return {
        regions: [ring(c, P(-1, -1), P(1, -1)), ring(c, P(1, -1), P(1, 1)), ring(c, P(1, 1), P(-1, 1)), ring(c, P(-1, 1), P(-1, -1))],
        z: (p) => H * Math.max(0, 1 - Math.max(Math.abs(p[0] - uc) / hu, Math.abs(p[1] - vc) / hv)),
      };
    }
    case 'hipped': {
      const run = Math.min(hu, hv);
      const longU = hu >= hv;
      const r0: Pt = longU ? [u0 + run, vc] : [uc, v0 + run];
      const r1: Pt = longU ? [u1 - run, vc] : [uc, v1 - run];
      const far = 4 * run;
      const corner = (from: Pt, su: number, sv: number): Pt => [from[0] + su * far, from[1] + sv * far];
      const regions = longU
        ? [ring(corner(r0, -1, -1), corner(r1, 1, -1), r1, r0), ring(r0, r1, corner(r1, 1, 1), corner(r0, -1, 1)), ring(corner(r0, -1, 1), corner(r0, -1, -1), r0), ring(corner(r1, 1, -1), corner(r1, 1, 1), r1)]
        : [ring(corner(r0, 1, -1), corner(r1, 1, 1), r1, r0), ring(corner(r1, -1, 1), corner(r0, -1, -1), r0, r1), ring(corner(r0, -1, -1), corner(r0, 1, -1), r0), ring(corner(r1, 1, 1), corner(r1, -1, 1), r1)];
      return { regions, z: (p) => (H * Math.max(0, Math.min(hu - Math.abs(p[0] - uc), hv - Math.abs(p[1] - vc), run))) / run };
    }
    default:
      return { regions: [], z: () => 0 };
  }
}

/** Splits a→b where the roof changes plane, so gable walls meet the roof exactly. */
function splitEdge(a: Pt, b: Pt, regions: Polygon[]): Pt[] {
  const cuts = [0, 1];
  for (const r of regions) {
    for (let i = 0; i < r.outer.length; i++) {
      const c = r.outer[i];
      const d = r.outer[(i + 1) % r.outer.length];
      const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
      const s = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t > 1e-4 && t < 1 - 1e-4 && s >= -1e-4 && s <= 1 + 1e-4) cuts.push(t);
    }
  }
  cuts.sort((x, y) => x - y);
  return cuts.filter((t, i) => i === 0 || t - cuts[i - 1] > 1e-4).map((t) => lerpPt(a, b, t));
}

const PARAPET = 0.45;

export function writeRoof(w: MeshWriter, footprint: Polygon, eave: number, roof: RoofSpec, wallColour: string, roofColour: string): void {
  if (roof.shape === 'flat' || roof.height < 0.05) {
    w.polygon(footprint, eave, true, roofColour);
    return;
  }
  if (roof.shape === 'dome') {
    const c = centroid(footprint.outer);
    const steps = 6;
    const at = (k: number) => {
      const a = (k / steps) * (Math.PI / 2);
      return { s: Math.cos(a), z: eave + roof.height * Math.sin(a) };
    };
    const n = footprint.outer.length;
    for (let k = 0; k < steps; k++) {
      const lo = at(k);
      const hi = at(k + 1);
      const p = (i: number, l: { s: number; z: number }): [number, number, number] => {
        const q = footprint.outer[i % n];
        return [c[0] + (q[0] - c[0]) * l.s, c[1] + (q[1] - c[1]) * l.s, l.z];
      };
      for (let i = 0; i < n; i++) w.quad(p(i, lo), p(i + 1, lo), p(i + 1, hi), p(i, hi), roofColour);
    }
    return;
  }
  const { regions, z } = roofSurface(ringBounds(footprint.outer), roof);
  const pieces = regions.flatMap((region) => intersect(footprint, region));
  // The ridge of an L-shaped or hollow building can lie outside its outline. Scaling keeps the total height as recorded.
  const peak = Math.max(...pieces.flatMap((q) => q.outer.map(z)), roof.height / 3);
  const top = (p: Pt) => eave + (z(p) * roof.height) / peak;
  for (const piece of pieces) w.polygon(piece, top, true, roofColour);
  for (const r of ringsOf(footprint)) {
    for (let i = 0; i < r.length; i++) {
      const pts = splitEdge(r[i], r[(i + 1) % r.length], regions);
      for (let k = 0; k + 1 < pts.length; k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        const [za, zb] = [top(a), top(b)];
        if (za - eave < 0.01 && zb - eave < 0.01) continue;
        w.quad([a[0], a[1], eave], [b[0], b[1], eave], [b[0], b[1], zb], [a[0], a[1], za], wallColour);
      }
    }
  }
}

/** A low wall around a flat roof. Purely decorative, so it is not counted in the height. */
export function writeParapet(w: MeshWriter, footprint: Polygon, inner: Polygon, eave: number, colour: string): void {
  const top = eave + PARAPET;
  const cap = shade(colour, 0.85);
  const outerRings = ringsOf(footprint);
  const innerRings = ringsOf(inner);
  if (outerRings.length !== innerRings.length || outerRings.some((r, i) => r.length !== innerRings[i].length)) return;
  outerRings.forEach((r, k) => {
    for (let i = 0; i < r.length; i++) {
      const j = (i + 1) % r.length;
      const [a, b, ia, ib] = [r[i], r[j], innerRings[k][i], innerRings[k][j]];
      w.wall(a, b, eave, top, colour);
      w.wall(ib, ia, eave, top, colour);
      w.quad([...a, top], [...b, top], [...ib, top], [...ia, top], cap);
    }
  });
}
