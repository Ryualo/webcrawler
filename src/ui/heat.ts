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

const small = typeof document === 'undefined' ? null : document.createElement('canvas');

export function drawHeat(c: HTMLCanvasElement, s: Pick<ReadingSession, 'fixations' | 'heat' | 'calibrationErrorPx'>, offset: { x: number; y: number }, scale: number, mode: HeatMode, dpr = 1) {
  const g = c.getContext('2d')!, f = fixationsOf(s);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  if (!f.length || mode === 'off' || !small) return;
  const W = c.width / dpr, H = c.height / dpr;
  const sigma = spread(s.calibrationErrorPx), max = peak(f, f, sigma);
  // Work at a quarter of the resolution: the picture is smooth anyway.
  const q = 0.25, w = Math.ceil(W * q), h = Math.ceil(H * q), k = scale * q, r = sigma * k;
  const field = new Float32Array(w * h);
  const at = (x: Fixation) => ({ x: (x.x - offset.x) * k, y: (x.y - offset.y) * k });
  const spot = (x: number, y: number, amount: number, rad: number) => {
    const R = rad * 3;
    if (x < -R || y < -R || x > w + R || y > h + R) return;
    const x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(w - 1, Math.ceil(x + R)), y0 = Math.max(0, Math.floor(y - R)), y1 = Math.min(h - 1, Math.ceil(y + R));
    const e = -1 / (2 * rad * rad);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) field[j * w + i] += amount * Math.exp(((i - x) ** 2 + (j - y) ** 2) * e);
  };
  for (const x of f) {
    const p = at(x);
    spot(p.x, p.y, x.ms / max, r);
  }
  // Trails between places the gaze moved through, always in the cool part of the scale.
  const trail = new Float32Array(w * h), tr = Math.max(1.4, 9 * k), near = tr * 2.2;
  for (let i = 1; i < f.length; i++) {
    if (!linked(f[i - 1], f[i])) continue;
    const a = at(f[i - 1]), b = at(f[i]), len = Math.hypot(b.x - a.x, b.y - a.y);
    if (Math.min(a.y, b.y) > h || Math.max(a.y, b.y) < 0 || len < 1) continue;
    const n = Math.min(400, Math.ceil(len / (tr * 0.6)));
    for (let u = 0; u <= n; u++) {
      const x = a.x + ((b.x - a.x) * u) / n, y = a.y + ((b.y - a.y) * u) / n;
      for (let J = Math.max(0, Math.floor(y - near)); J <= Math.min(h - 1, y + near); J++)
        for (let I = Math.max(0, Math.floor(x - near)); I <= Math.min(w - 1, x + near); I++) {
          const v = 0.24 * Math.exp(-((I - x) ** 2 + (J - y) ** 2) / (2 * tr * tr)), z = J * w + I;
          if (v > trail[z]) trail[z] = v;
        }
    }
  }
  small.width = w;
  small.height = h;
  const sg = small.getContext('2d')!, img = sg.createImageData(w, h);
  for (let i = 0; i < field.length; i++) {
    const v = Math.max(field[i], Math.min(0.34, field[i] * 0.5 + trail[i])), l = Math.min(255, Math.round(v ** 0.8 * 255)) * 4;
    img.data.set(LUT.subarray(l, l + 4), i * 4);
  }
  sg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, w, h, 0, 0, (w / q) * dpr, (h / q) * dpr);
  if (mode === 'path') drawPath(g, f, offset, scale, dpr, H);
}

/** Numbered stops in reading order. Only the longer rests get a number, or the page disappears under them. */
function drawPath(g: CanvasRenderingContext2D, f: Fixation[], offset: { x: number; y: number }, scale: number, dpr: number, H: number) {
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
