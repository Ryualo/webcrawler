/**
 * Where someone probably looks when they have not calibrated: plain geometry
 * from head pose and iris position, centred on the reader's own average and
 * then corrected by their clicks, because people look at what they click.
 * It tells the top of a page from the bottom, not one line from the next.
 */
import { clamp } from '../core/util';

export interface ScreenBox {
  w: number;
  h: number;
  /** Position of this screen on a desktop with several. */
  left?: number;
  top?: number;
}

/** Assumed until clicks have measured it, as a share of the screen's diagonal. */
export const ROUGH_ERROR = 0.2;
/** Physical size of a CSS pixel, between laptop and desktop screens. */
const MM = 0.23;

/** Raw estimate as fractions of the screen; only differences are meaningful. */
export function geometry(v: number[], s: ScreenBox): { x: number; y: number } {
  const [ex, ey, , yaw, pitch, nx, ny, scale] = v;
  // Outer eye corners are about 90 mm apart; a webcam sees about 0.85 mm of height per mm of distance.
  const d = clamp(106 / Math.max(scale, 0.02), 280, 1100);
  // The camera image is not mirrored: the reader's right is on the image's left.
  const eyeX = Math.asin(clamp(-ex / 0.4, -0.8, 0.8)), eyeY = Math.asin(clamp(ey / 0.3, -0.8, 0.8));
  const ax = clamp(-yaw + eyeX, -1, 1), ay = clamp(pitch + eyeY, -1, 1);
  return { x: 0.5 + (-nx * 0.85 * d + d * Math.tan(ax)) / (s.w * MM), y: (ny * 0.85 * d + d * Math.tan(ay)) / (s.h * MM) };
}

interface Hint {
  /** Raw estimate and true position at the moment of a click. */
  rx: number;
  ry: number;
  x: number;
  y: number;
}

const PRIOR = 0.03, KEEP = 40;

/** Straight-line fit that stays near slope 1 until the clicks are spread out enough to say otherwise. */
function line(r: number[], t: number[]) {
  const n = r.length, mr = r.reduce((a, b) => a + b, 0) / n, mt = t.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  r.forEach((v, i) => ((sxy += (v - mr) * (t[i] - mt)), (sxx += (v - mr) ** 2)));
  const slope = clamp((sxy + PRIOR * n) / (sxx + PRIOR * n), 0.3, 2.5);
  return (v: number) => mt + slope * (v - mr);
}

export class RoughMap {
  hints: Hint[] = [];
  private mean: { x: number; y: number } | null = null;
  private seen = 0;
  /** Average miss, measured by predicting each click from the others. Null until there are enough. */
  errorPx: number | null = null;

  /** Raw estimate → fraction of the screen, always on it. */
  next(raw: { x: number; y: number }, dt: number): { x: number; y: number } {
    this.seen += dt;
    // The average place someone looks while reading is near the middle of the screen.
    const k = 1 - Math.exp(-dt / clamp(this.seen, 300, 45_000));
    this.mean = this.mean ? { x: this.mean.x + (raw.x - this.mean.x) * k, y: this.mean.y + (raw.y - this.mean.y) * k } : { ...raw };
    const p = this.apply(raw, this.hints);
    return { x: clamp(p.x, 0.01, 0.99), y: clamp(p.y, 0.01, 0.99) };
  }

  private apply(raw: { x: number; y: number }, h: Hint[]) {
    if (h.length < 3) return { x: 0.5 + (raw.x - this.mean!.x), y: 0.48 + (raw.y - this.mean!.y) };
    return { x: line(h.map((a) => a.rx), h.map((a) => a.x))(raw.x), y: line(h.map((a) => a.ry), h.map((a) => a.y))(raw.y) };
  }

  learn(raw: { x: number; y: number }, at: { x: number; y: number }, s: ScreenBox) {
    this.hints.push({ rx: raw.x, ry: raw.y, ...at });
    if (this.hints.length > KEEP) this.hints.shift();
    if (this.hints.length < 6) return;
    const miss = this.hints.map((h, i) => {
      const p = this.apply({ x: h.rx, y: h.ry }, this.hints.filter((_, k) => k !== i));
      return Math.hypot((clamp(p.x, 0, 1) - h.x) * s.w, (clamp(p.y, 0, 1) - h.y) * s.h);
    });
    this.errorPx = Math.round(miss.reduce((a, b) => a + b, 0) / miss.length);
  }

  reset() {
    this.hints = [];
    this.mean = null;
    this.seen = 0;
    this.errorPx = null;
  }
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

/**
 * What clicks teach a calibrated map: an overall shift after the reader moved,
 * taken from the latest ones, and corrections for the part of the screen they
 * were made in, because a webcam misses differently in every corner.
 */
export interface Miss { px: number; py: number; x: number; y: number }

export class Drift {
  private list: Miss[] = [];
  /** From earlier sessions: only how corners differ, because the overall shift changes with every sitting. */
  private old: Miss[] = [];
  /** From words matched while reading. Plenty but less certain than a click, and never used to measure the error. */
  private read: Miss[] = [];
  learn(predicted: { x: number; y: number }, at: { x: number; y: number }) {
    const d = { px: predicted.x, py: predicted.y, x: at.x - predicted.x, y: at.y - predicted.y };
    if (Math.hypot(d.x, d.y) > 0.4) return; // they were not looking at what they clicked
    this.list.push(d);
    if (this.list.length > 40) this.list.shift();
  }
  learnRead(predicted: { x: number; y: number }, at: { x: number; y: number }) {
    const d = { px: predicted.x, py: predicted.y, x: at.x - predicted.x, y: at.y - predicted.y };
    if (Math.hypot(d.x, d.y) > 0.3) return;
    this.read.push(d);
    if (this.read.length > 80) this.read.shift();
  }
  private from(l: typeof this.list, p: { x: number; y: number }) {
    const near = l.slice(-10), seen = this.read.slice(-30), part = 0.25, n = near.length + seen.length * part + 3;
    const g = { x: (near.reduce((a, d) => a + d.x, 0) + part * seen.reduce((a, d) => a + d.x, 0)) / n, y: (near.reduce((a, d) => a + d.y, 0) + part * seen.reduce((a, d) => a + d.y, 0)) / n };
    let k = 1.5, x = 0, y = 0;
    l.forEach((d, i) => {
      const w = Math.exp(-((d.px - p.x) ** 2 + (d.py - p.y) ** 2) / 0.05) * 0.96 ** (l.length - 1 - i);
      (k += w), (x += w * (d.x - g.x)), (y += w * (d.y - g.y));
    });
    for (const d of this.read) {
      const w = part * Math.exp(-((d.px - p.x) ** 2 + (d.py - p.y) ** 2) / 0.05);
      (k += w), (x += w * (d.x - g.x)), (y += w * (d.y - g.y));
    }
    for (const d of this.old) {
      const w = 0.5 * Math.exp(-((d.px - p.x) ** 2 + (d.py - p.y) ** 2) / 0.05);
      (k += w), (x += w * d.x), (y += w * d.y);
    }
    return { x: p.x + g.x + x / k, y: p.y + g.y + y / k };
  }
  /** To keep for next time. */
  dump(): Miss[] {
    const all = [...this.read.filter((_, i) => i % 3 === 0), ...this.list], m = (f: (d: Miss) => number) => all.reduce((a, d) => a + f(d), 0) / Math.max(1, all.length), x = m((d) => d.x), y = m((d) => d.y);
    return all.length < 8 ? this.old : [...this.old, ...all.map((d) => ({ ...d, x: d.x - x, y: d.y - y }))].slice(-60);
  }
  load(old: Miss[]) {
    this.old = old;
    this.list = [];
    this.read = [];
  }
  /** A predicted position with what was learned applied. */
  fix = (p: { x: number; y: number }) => this.from(this.list, p);
  /** Typical miss as clicks see it, each judged by the others. Null until there are enough. */
  errorPx(s: ScreenBox): number | null {
    if (this.list.length < 8) return null;
    return Math.round(median(this.list.map((d, i) => {
      const p = this.from(this.list.filter((_, k) => k !== i), { x: d.px, y: d.py });
      return Math.hypot((p.x - d.px - d.x) * s.w, (p.y - d.py - d.y) * s.h);
    })));
  }
  reset() {
    this.list = [];
    this.old = [];
    this.read = [];
  }
}
