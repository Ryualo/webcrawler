/**
 * Face landmarks → gaze features. MediaPipe indices: irises 468–477.
 * Iris position is measured in each eye's own corner-to-corner frame, which
 * removes most head translation, distance and roll.
 */
export interface P3 {
  x: number;
  y: number;
  z: number;
}

const EYES = [
  { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468 },
  { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473 }
];

export interface EyeFeatures {
  v: number[];
  open: number;
  yaw: number;
  pitch: number;
}

/** `aspect` is video width / height; landmarks arrive normalized per axis. */
export function features(lm: P3[], aspect: number, matrix?: ArrayLike<number>): EyeFeatures | null {
  if (lm.length < 478) return null;
  const p = (i: number) => ({ x: lm[i].x * aspect, y: lm[i].y });
  const xs: number[] = [], ys: number[] = [], opens: number[] = [];
  EYES.forEach((e, k) => {
    const a = p(e.outer), b = p(e.inner), iris = p(e.iris), top = p(e.top), bot = p(e.bottom);
    const s = k ? -1 : 1;
    const ux = (b.x - a.x) * s, uy = (b.y - a.y) * s, w = Math.hypot(ux, uy) || 1e-6;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    xs.push(((iris.x - mx) * ux + (iris.y - my) * uy) / (w * w));
    ys.push(((iris.y - my) * ux - (iris.x - mx) * uy) / (w * w));
    opens.push(Math.hypot(top.x - bot.x, top.y - bot.y) / w);
  });
  let yaw = 0, pitch = 0;
  if (matrix && matrix.length >= 16) {
    // Column-major rotation; third column is where the face points.
    yaw = Math.atan2(matrix[8], matrix[10]);
    pitch = Math.atan2(-matrix[9], Math.hypot(matrix[8], matrix[10]));
  } else {
    const l = p(234), r = p(454), n = p(1);
    yaw = ((n.x - l.x) / Math.max(1e-6, r.x - l.x) - 0.5) * 2;
  }
  const nose = p(168), scale = Math.hypot(p(33).x - p(263).x, p(33).y - p(263).y);
  const open = (opens[0] + opens[1]) / 2;
  return { v: [(xs[0] + xs[1]) / 2, (ys[0] + ys[1]) / 2, open, yaw, pitch, nose.x - aspect / 2, nose.y - 0.5, scale], open, yaw, pitch };
}

/** 0..1 from how measurable the eyes are, before calibration quality. */
export function visibility(f: EyeFeatures): { value: number; note?: 'eyes-closed' | 'turned-away' } {
  if (f.open < 0.11) return { value: 0, note: 'eyes-closed' };
  const turn = Math.max(Math.abs(f.yaw), Math.abs(f.pitch) * 1.1);
  if (turn > 0.75) return { value: 0, note: 'turned-away' };
  return { value: Math.min(1, (f.open - 0.11) / 0.1) * (1 - Math.max(0, turn - 0.25) / 0.5) };
}
