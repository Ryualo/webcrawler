/**
 * Draws a reading session the way eye-tracking studies do: warm where the gaze
 * rested longest, cool along the way between those places. Colour follows time
 * only; how sharp the spots may look is limited by the tracking error.
 */
import type { Fixation, ReadingSession } from '../gaze/attention';

export type HeatMode = 'off' | 'heat' | 'path' | 'missed';

/** Position on the scale, then red, green, blue and opacity. */
const STOPS: [number, number, number, number, number][] = [
  [0, 0, 190, 255, 0], [0.1, 10, 195, 252, 0.05], [0.2, 30, 208, 232, 0.4], [0.42, 60, 210, 90, 0.56], [0.62, 240, 225, 40, 0.66], [0.82, 250, 130, 25, 0.74], [1, 225, 25, 25, 0.82]
];
export const HEAT_CSS = `linear-gradient(90deg, ${STOPS.slice(1).map(([p, r, g, b]) => `rgb(${r},${g},${b}) ${Math.round(p * 100)}%`).join(', ')})`;

const LUT = (() => {
  const l = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255, k = Math.max(1, STOPS.findIndex((s) => s[0] >= t)), a = STOPS[k - 1], b = STOPS[k], u = (t - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++) l[i * 4 + c] = (a[c + 1] + (b[c + 1] - a[c + 1]) * u) * (c === 3 ? 255 : 1);
  }
  return l;
})();

/** Sessions saved before 3.1 only have coarse bins. */
export function fixationsOf(s: Pick<ReadingSession, 'fixations' | 'heat'>): Fixation[] {
  if (s.fixations?.length) return s.fixations;
  return Object.entries(s.heat.bins).map(([k, ms]) => {
    const [i, j] = k.split(',').map(Number);
    return { x: (i + 0.5) * s.heat.cell, y: (j + 0.5) * s.heat.cell, ms, at: 0 };
  });
}

/** Spot radius on the page: wide enough to be honest about the error, small enough to read. */
export const spread = (errorPx: number | null) => Math.max(34, Math.min(80, (errorPx ?? 160) * 0.42));

/** Two fixations belong to one movement when little time passed between them. */
const linked = (a: Fixation, b: Fixation) => b.at > 0 && b.at - (a.at + a.ms) < 2500;

const cache = new WeakMap<object, { n: number; total: number; max: number }>();
/** Highest density anywhere on the page, so colours keep their meaning while scrolling. */
function peak(key: object, f: Fixation[], sigma: number): number {
  const total = f.reduce((n, x) => n + x.ms, 0), old = cache.get(key);
  if (old && old.n === f.length && total - old.total < old.total * 0.04) return old.max;
  let max = 1;
  for (const a of f) {
    let v = 0;
    for (const b of f) {
      const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      if (d < 9 * sigma * sigma) v += b.ms * Math.exp(-d / (2 * sigma * sigma));
    }
    max = Math.max(max, v);
  }
  // A second or two of looking is not a hot spot yet.
  max = Math.max(max, 1800);
  cache.set(key, { n: f.length, total, max });
  return max;
}

/** Page pixels per canvas pixel. The spots are far wider than this, so stretching it back looks the same and costs 64 times less. */
const COARSE = 8;

/** Paints part of the page, given in page pixels, onto a tiny canvas that is meant to be stretched. */
function paint(c: HTMLCanvasElement, f: Fixation[], errorPx: number | null, area: { x: number; y: number; w: number; h: number }, cell = COARSE) {
  const w = Math.max(1, Math.ceil(area.w / cell)), h = Math.max(1, Math.ceil(area.h / cell)), sigma = spread(errorPx), max = peak(f, f, sigma), r = sigma / cell, R = r * 3, e = -1 / (2 * r * r);
  const field = new Float32Array(w * h), row = new Float32Array(Math.ceil(R * 2) + 2);
  for (const p of f) {
    const x = (p.x - area.x) / cell - 0.5, y = (p.y - area.y) / cell - 0.5;
    if (x < -R || y < -R || x > w + R || y > h + R) continue;
    const x0 = Math.max(0, Math.ceil(x - R)), x1 = Math.min(w - 1, Math.floor(x + R)), y0 = Math.max(0, Math.ceil(y - R)), y1 = Math.min(h - 1, Math.floor(y + R));
    // A round spot is one curve across times the same curve down.
    for (let i = x0; i <= x1; i++) row[i - x0] = Math.exp((i - x) ** 2 * e);
    for (let j = y0; j <= y1; j++) {
      const k = (p.ms / max) * Math.exp((j - y) ** 2 * e), at = j * w;
      for (let i = x0; i <= x1; i++) field[at + i] += k * row[i - x0];
    }
  }
  if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
  const g = c.getContext('2d')!, img = g.createImageData(w, h), d = img.data;
  for (let i = 0, o = 0; i < field.length; i++, o += 4) {
    if (field[i] < 0.01) continue;
    const l = Math.min(255, Math.round(field[i] ** 0.8 * 255)) * 4;
    d[o] = LUT[l]; d[o + 1] = LUT[l + 1]; d[o + 2] = LUT[l + 2]; d[o + 3] = LUT[l + 3];
  }
  g.putImageData(img, 0, 0);
}

/**
 * The heatmap over a live page. It lies in the page itself, so the browser
 * scrolls it together with the text and no script runs for that. It covers one
 * screen above and below, and is painted again only for new data or further on.
 */
export class HeatLayer {
  private host = document.createElement('div');
  private canvas = document.createElement('canvas');
  private key = '';
  private from = 0;
  private to = 0;
  private raf = 0;
  /** How often it was painted, for tests. */
  paints = 0;

  constructor(private source: () => { s: Pick<ReadingSession, 'fixations' | 'heat' | 'calibrationErrorPx'>; fit: number } | null, open: boolean) {
    this.host.style.cssText = 'all:initial;position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;z-index:2147482999';
    this.canvas.className = 'heat';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.host.attachShadow({ mode: open ? 'open' : 'closed' }).append(this.canvas);
    document.documentElement.append(this.host);
    addEventListener('scroll', this.onScroll, { passive: true });
    addEventListener('resize', this.update);
    this.update();
  }

  /** Whether what is painted reaches a bit past the screen in both directions. */
  private covers = (H: number) => {
    const near = innerHeight * 0.3;
    return this.to > 0 && (this.from === 0 || scrollY - near >= this.from) && (this.to >= H - 1 || scrollY + innerHeight + near <= this.to);
  };
  private onScroll = () => {
    if (!this.covers(document.scrollingElement!.scrollHeight)) this.raf ||= requestAnimationFrame(this.update);
  };

  update = () => {
    this.raf = 0;
    const d = document.hidden ? null : this.source();
    if (!d) return;
    const f = fixationsOf(d.s), sc = document.scrollingElement!, W = sc.clientWidth, H = sc.scrollHeight, last = f[f.length - 1];
const inside = this.covers(H);
    if (!inside) (this.from = Math.max(0, Math.round(scrollY - innerHeight))), (this.to = Math.min(H, Math.round(scrollY + innerHeight * 2)));
    const key = [this.from, this.to, W, d.fit, f.length, d.s.calibrationErrorPx, last && Math.round(last.ms / 60), last && Math.round(last.x / 6), last && Math.round(last.y / 6)].join();
    if (key === this.key) return;
    this.key = key;
    this.paints++;
    // The page's own layout may shift where an absolute element starts.
    const at = this.host.getBoundingClientRect(), h = this.to - this.from;
    paint(this.canvas, f, d.s.calibrationErrorPx, { x: 0, y: this.from / d.fit, w: W / d.fit, h: h / d.fit }, COARSE / d.fit);
    this.canvas.dataset.paints = String(this.paints);
    this.canvas.style.cssText = `position:absolute;display:block;left:${-(at.left + scrollX)}px;top:${this.from - (at.top + scrollY)}px;width:${W}px;height:${h}px;pointer-events:none`;
  };

  destroy() {
    cancelAnimationFrame(this.raf);
    removeEventListener('scroll', this.onScroll);
    removeEventListener('resize', this.update);
    this.host.remove();
  }
}

const small = typeof document === 'undefined' ? null : document.createElement('canvas');

/** The whole page in miniature, for the app. */
export function drawHeat(c: HTMLCanvasElement, s: Pick<ReadingSession, 'fixations' | 'heat' | 'calibrationErrorPx'>, scale: number, mode: HeatMode, dpr = 1) {
  const g = c.getContext('2d')!, f = fixationsOf(s);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  if (!f.length || mode === 'off' || !small) return;
  paint(small, f, s.calibrationErrorPx, { x: 0, y: 0, w: c.width / dpr / scale, h: c.height / dpr / scale });
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, small.width * COARSE * scale * dpr, small.height * COARSE * scale * dpr);
  if (mode === 'path') drawPath(c, f, { x: 0, y: 0 }, scale, dpr);
}

/** Numbered stops in reading order. Only the longer rests get a number, or the page disappears under them. */
export function drawPath(c: HTMLCanvasElement, f: Fixation[], offset: { x: number; y: number }, scale: number, dpr: number) {
  const g = c.getContext('2d')!, H = c.height / dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const stops: Fixation[] = [];
  for (const x of f) {
    const last = stops[stops.length - 1];
    if (last && Math.hypot(last.x - x.x, last.y - x.y) < 60 && x.at - last.at < 4000) last.ms += x.ms;
    else if (x.ms > 160) stops.push({ ...x });
  }
  const p = (x: Fixation) => [(x.x - offset.x) * scale, (x.y - offset.y) * scale] as const;
  for (const [width, colour] of [[4, 'rgba(8,16,24,.55)'], [1.8, 'rgba(235,250,255,.95)']] as const) {
    g.lineWidth = width;
    g.strokeStyle = colour;
    g.lineJoin = 'round';
    g.beginPath();
    stops.forEach((x, i) => (i && linked(stops[i - 1], x) ? g.lineTo(...p(x)) : g.moveTo(...p(x))));
    g.stroke();
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  stops.forEach((x, i) => {
    const [cx, cy] = p(x), r = Math.min(17, 7 + Math.sqrt(x.ms) / 7) * Math.min(1, scale + 0.35);
    if (cy < -20 || cy > H + 20) return;
    g.beginPath();
    g.arc(cx, cy, r, 0, 7);
    g.fillStyle = 'rgba(8,16,24,.82)';
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = '#eafaff';
    g.stroke();
    g.fillStyle = '#fff';
    g.font = `600 ${Math.max(8, r * 0.95)}px "Spidar Sans", system-ui, sans-serif`;
    g.fillText(String(i + 1), cx, cy + 0.5);
  });
}

export type MarkState = 'read' | 'skimmed' | 'skipped' | 'ahead';
/** Told apart by colour, by weight and, where it matters, by a word. */
export const MARKS: Record<Exclude<MarkState, 'ahead'>, { colour: string; label: string }> = {
  skipped: { colour: '#e0524a', label: 'Not read' },
  skimmed: { colour: '#e39a2d', label: 'Skimmed' },
  read: { colour: '#3d9fd3', label: 'Read' }
};

/** A bar beside each passage that was passed. The text itself stays readable. */
export function drawMarks(c: HTMLCanvasElement, marks: { rect: { left: number; top: number; right: number; bottom: number }; state: MarkState }[], dpr = 1) {
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  g.font = '600 11px "Spidar Sans", system-ui, sans-serif';
  g.textBaseline = 'middle';
  for (const { rect: r, state } of marks) {
    if (state === 'ahead') continue;
    const { colour, label } = MARKS[state], x = Math.max(2, r.left - 13), h = r.bottom - r.top, wide = state === 'read' ? 2 : 4;
    g.fillStyle = colour;
    if (state === 'skipped') {
      g.globalAlpha = 0.1;
      g.fillRect(x, r.top - 3, r.right - x + 6, h + 6);
      g.globalAlpha = 1;
    }
    g.beginPath();
    g.roundRect(x, r.top, wide, h, wide / 2);
    g.fill();
    if (state === 'read' || h < 16) continue;
    // Beside the text when there is room, otherwise just above it.
    const w = g.measureText(label).width + 12, side = x - w - 5 > 2, y = side ? Math.min(Math.max(r.top, 8), r.bottom - 18) : r.top - 19;
    const left = side ? x - w - 5 : x;
    g.beginPath();
    g.roundRect(left, y, w, 18, 5);
    g.fill();
    g.fillStyle = state === 'skimmed' ? '#231500' : '#fff';
    g.fillText(label, left + 6, y + 9.5);
  }
}
