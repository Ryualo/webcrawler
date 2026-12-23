/**
 * How fast the page moves. With the camera: so that the line being read stays a
 * little above the middle. Without: at reading pace. Every doubt means stay put.
 */

/** Where the line being read should settle, as a share of the window. */
export const REST = 0.42;

/** Pixels per second for a reader at `y` (0 top, 1 bottom). `sure`: the word is known, not just the area. */
export function followEyes(y: number | null, sure: boolean, height: number): number {
  if (y === null) return 0;
  // An unsure position is only believed when it is clearly low on the screen.
  const over = y - (sure ? REST : 0.62);
  return over <= 0 ? 0 : Math.min(height * 0.3, (over + (sure ? 0 : 0.08)) * height * 0.45);
}

export interface PaceTarget {
  kind: string;
  words: number;
  rect: { top: number; bottom: number };
}

/**
 * Pixels per second that bring up new text as fast as it is read: slower where
 * the text is dense, quicker over gaps. Needs no camera.
 */
export function pace(targets: PaceTarget[], height: number, wpm: number): number {
  const top = height * 0.12, bottom = height * 0.8;
  let words = 0;
  for (const t of targets) {
    if (t.kind === 'nav' || t.kind === 'form') continue;
    const h = t.rect.bottom - t.rect.top, part = Math.min(bottom, t.rect.bottom) - Math.max(top, t.rect.top);
    // A picture takes about as long as ten words.
    if (h > 0 && part > 0) words += (t.kind === 'image' || t.kind === 'video' ? 10 : t.words) * (part / h);
  }
  return Math.max(4, Math.min(120, (wpm / 60) * ((bottom - top) / Math.max(words, 1))));
}
