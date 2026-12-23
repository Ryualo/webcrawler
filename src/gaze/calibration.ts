/** Personal mapping from eye features to the screen: ridge regression. */
import type { ScreenBox } from './rough';
import type { CalibrationReport } from './types';

export interface CalSample {
  v: number[];
  /** Target as a fraction of the screen. */
  x: number;
  y: number;
  point: number;
}

export interface Model {
  mean: number[];
  sd: number[];
  wx: number[];
  wy: number[];
  report: CalibrationReport;
  /** What a smooth map still gets wrong, and where: added back near those places. */
  bend?: Bend;
  /** What it was trained on, so the next round adds to it. Eye numbers only. */
  samples?: CalSample[];
}

interface Bend {
  width: number;
  at: { x: number; y: number; dx: number; dy: number }[];
}

/** Eyes dominate; the curve and head terms correct them. */
const expand = (z: number[]) => [1, ...z, z[0] * z[0], z[1] * z[1], z[0] * z[1], z[0] * z[3], z[1] * z[4]];

/** Solves (A'A + λI)w = A'b by Gaussian elimination with pivoting. */
export function ridge(rows: number[][], b: number[], lambda: number): number[] {
  const n = rows[0].length;
  const m = Array.from({ length: n }, (_, i) => {
    const r = new Array(n + 1).fill(0);
    r[i] = i === 0 ? 1e-6 : lambda * rows.length;
    return r;
  });
  rows.forEach((row, k) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) m[i][j] += row[i] * row[j];
      m[i][n] += row[i] * b[k];
    }
  });
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c] || 1e-12;
    for (let j = c; j <= n; j++) m[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f) for (let j = c; j <= n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((r) => r[n]);
}

const fitRaw = (s: CalSample[], lambda: number) => {
  const d = s[0].v.length;
  const mean = Array.from({ length: d }, (_, i) => s.reduce((a, x) => a + x.v[i], 0) / s.length);
  const sd = Array.from({ length: d }, (_, i) => Math.sqrt(s.reduce((a, x) => a + (x.v[i] - mean[i]) ** 2, 0) / s.length) || 1);
  // A feature that barely moved during calibration must not be amplified later.
  const floor = [0.01, 0.006, 0.02, 0.05, 0.05, 0.03, 0.03, 0.02];
  sd.forEach((v, i) => (sd[i] = Math.max(v, floor[i] ?? 1e-3)));
  const rows = s.map((x) => expand(x.v.map((v, i) => (v - mean[i]) / sd[i])));
  return { mean, sd, wx: ridge(rows, s.map((x) => x.x), lambda), wy: ridge(rows, s.map((x) => x.y), lambda) };
};

const mean = (a: number[]) => a.reduce((n, v) => n + v, 0) / a.length;
const spot = (m: Fitted, g: CalSample[]) => { const p = g.map((s) => predict(m, s.v)); return { x: mean(p.map((q) => q.x)), y: mean(p.map((q) => q.y)) }; };
type Fitted = Pick<Model, 'mean' | 'sd' | 'wx' | 'wy' | 'bend'>;

/** The misses left at each trained point. */
const missesOf = (m: Fitted, groups: CalSample[][]): Bend['at'] => groups.map((g) => { const p = spot(m, g); return { ...p, dx: g[0].x - p.x, dy: g[0].y - p.y }; });
const straighten = (b: Bend, p: { x: number; y: number }) => {
  let k = 0.6, x = 0, y = 0;
  for (const a of b.at) { const w = Math.exp(-((a.x - p.x) ** 2 + (a.y - p.y) ** 2) / b.width); (k += w), (x += w * a.dx), (y += w * a.dy); }
  return { x: p.x + x / k, y: p.y + y / k };
};
const byPoint = (s: CalSample[]) => { const m = new Map<number, CalSample[]>(); for (const x of s) m.get(x.point)?.push(x) ?? m.set(x.point, [x]); return [...m.values()]; };

export function predict(m: Fitted, v: number[]) {
  // Clamp far-out-of-range features so extrapolation stays bounded.
  const r = expand(v.map((x, i) => Math.max(-3.5, Math.min(3.5, (x - m.mean[i]) / m.sd[i]))));
  const dot = (w: number[]) => r.reduce((a, x, i) => a + x * w[i], 0);
  const p = { x: dot(m.wx), y: dot(m.wy) };
  return m.bend ? straighten(m.bend, p) : p;
}

/** Drops blinks and glances away: samples far from their own point's median. */
export function clean(samples: CalSample[]): CalSample[] {
  const out: CalSample[] = [];
  for (const p of new Set(samples.map((s) => s.point))) {
    const g = samples.filter((s) => s.point === p);
    const med = (i: number) => g.map((s) => s.v[i]).sort((a, b) => a - b)[g.length >> 1];
    const mx = med(0), my = med(1), mo = med(2);
    const dist = g.map((s) => Math.hypot(s.v[0] - mx, s.v[1] - my));
    const cut = Math.max(0.02, [...dist].sort((a, b) => a - b)[Math.floor(g.length * 0.5)] * 3);
    g.forEach((s, i) => dist[i] <= cut && s.v[2] > mo * 0.65 && out.push(s));
  }
  return out;
}

/** How far one point's miss says something about its surroundings; 0 is not at all. */
const WIDTHS = [0, 0.03, 0.1];
/** Points remembered over all rounds of training. */
const REMEMBER = 52;

/**
 * Error is measured by leaving out one target at a time, never on training
 * data. Earlier rounds are used only when they make this round's points come
 * out better; after moving to another seat they do not.
 */
export function fit(all: CalSample[], screen: ScreenBox, earlier: CalSample[] = []): Model | { error: string } {
  const s = clean(all), points = [...new Set(s.map((x) => x.point))].filter((p) => s.filter((x) => x.point === p).length >= 5);
  const use = s.filter((x) => points.includes(x.point));
  if (points.length < 5) return { error: `Only ${points.length} calibration points had a clear view of your eyes. Face the camera with light in front of you and try again.` };
  /** Average miss at the given points, each predicted without having seen it, for every width. */
  const heldOut = (set: CalSample[], judge: number[], lambda: number) => {
    const sum = WIDTHS.map(() => 0);
    for (const p of judge) {
      const rest = set.filter((x) => x.point !== p), held = set.filter((x) => x.point === p), m = fitRaw(rest, lambda), at = missesOf(m, byPoint(rest)), q = spot(m, held);
      WIDTHS.forEach((width, i) => { const r = width ? straighten({ width, at }, q) : q; sum[i] += Math.hypot((r.x - held[0].x) * screen.w, (r.y - held[0].y) * screen.h) / judge.length; });
    }
    return sum;
  };
  const shift = earlier.reduce((n, x) => Math.max(n, x.point + 1), 0), fresh = use.map((x) => ({ ...x, point: x.point + shift })), now = points.map((p) => p + shift);
  let best = { lambda: 0.01, err: Infinity, width: 0, set: fresh };
  for (const set of earlier.length ? [fresh, [...earlier, ...fresh]] : [fresh])
    for (const lambda of [0.001, 0.01, 0.05, 0.2]) heldOut(set, now, lambda).forEach((err, i) => { if (err < best.err) best = { lambda, err, width: WIDTHS[i], set }; });
  const ids = [...new Set(best.set.map((x) => x.point))], samples = best.set.filter((x) => ids.indexOf(x.point) >= ids.length - REMEMBER), kept = ids.slice(-REMEMBER);
  // Which data to use is decided on this round; the error is then judged on every point remembered, which is steadier.
  const err = kept.length > now.length ? heldOut(samples, kept, best.lambda)[WIDTHS.indexOf(best.width)] : best.err, rel = err / Math.hypot(screen.w, screen.h);
  const m: Fitted = fitRaw(samples, best.lambda);
  if (best.width) m.bend = { width: best.width, at: missesOf(m, byPoint(samples)) };
  return {
    ...m,
    samples,
    report: { points: kept.length, samples: samples.length, errorPx: Math.round(err), quality: rel < 0.06 ? 'good' : rel < 0.13 ? 'usable' : 'poor', at: Date.now(), screen }
  };
}

/** One-euro filter: steady when still, quick when the eyes jump. */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t = 0;
  constructor(private minCut = 0.9, private beta = 0.004, private dCut = 1) {}
  reset() {
    this.x = null;
    this.dx = 0;
  }
  next(v: number, t: number): number {
    if (this.x === null || t - this.t > 600) {
      this.x = v;
      this.dx = 0;
      this.t = t;
      return v;
    }
    const dt = Math.max(0.001, (t - this.t) / 1000), a = (c: number) => 1 / (1 + 1 / (2 * Math.PI * c * dt));
    this.t = t;
    this.dx += a(this.dCut) * ((v - this.x) / dt - this.dx);
    this.x += a(this.minCut + this.beta * Math.abs(this.dx)) * (v - this.x);
    return this.x;
  }
}
