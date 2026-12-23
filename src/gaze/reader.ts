/**
 * Which word is being read. A webcam misses by several lines, but the page's
 * words are known and reading has a pattern: rightwards, back to the start of
 * the next line, at a steady speed. This keeps a probability for every word on
 * screen together with how far up or down the camera is off, and lets the
 * pattern decide. It says how unsure it is instead of picking a word anyway.
 */
export interface WordBox { x: number; y: number; w: number; h: number }
export interface TextBlock { id: string; words: WordBox[] }
export interface Place {
  /** The most likely word. */
  id: string;
  i: number;
  /** First and last word of the stretch that most likely holds it. */
  from: { id: string; i: number };
  to: { id: string; i: number };
  /** Words in that stretch. */
  span: number;
  x: number;
  y: number;
  /** How far the camera seems to be off here, in pixels, and how sure that is. */
  offX: number;
  offY: number;
  sdX: number;
  sdY: number;
}

/** Ways the camera may be off: up or down, and sideways, in steps of the known error. */
const NY = 11, NX = 7, LEVELS = NX * NY, SD = 0.8;
const UP = Array.from({ length: NY }, (_, i) => (i / (NY - 1) - 0.5) * 4 * SD), SIDE = Array.from({ length: NX }, (_, i) => (i / (NX - 1) - 0.5) * 3.4 * SD);
const PRIOR = (() => { const p = Array.from({ length: LEVELS }, (_, l) => Math.exp(-0.5 * ((UP[Math.floor(l / NX)] / SD) ** 2 + (SIDE[l % NX] / SD) ** 2))), s = p.reduce((a, b) => a + b, 0); return p.map((v) => v / s); })();

class Filter {
  /** How well this size of error explains what was seen, lately. */
  evidence = 0;
  constructor(private size: number) {}
  /** Words a second, learned from this reader. */
  rate = 4;
  private p = new Map<string, Float64Array>();
  private last: Place | null = null;
  private walked = { from: 0, t: 0 };

  reset() {
    this.p.clear();
    this.evidence = 0;
    this.last = null;
    this.walked = { from: 0, t: 0 };
  }

  step(blocks: TextBlock[], gaze: { x: number; y: number; errorPx: number } | null, dt: number): Place | null {
    const words: WordBox[] = [], own: { id: string; i: number }[] = [];
    for (const b of blocks) b.words.forEach((w, i) => (words.push(w), own.push({ id: b.id, i })));
    const n = words.length;
    if (n < 6) return (this.last = null);
    const err = Math.max(20, Math.min(400, (gaze?.errorPx ?? 150) * this.size));
    // Bring the belief over; words that just came on screen start with next to nothing.
    let q = new Float64Array(n * LEVELS), at = 0, sum = 0;
    for (const b of blocks) {
      const old = this.p.get(b.id);
      if (old?.length === b.words.length * LEVELS) q.set(old, at * LEVELS);
      at += b.words.length;
    }
    for (const v of q) sum += v;
    if (sum < 1e-9) for (let i = 0; i < n; i++) for (let l = 0; l < LEVELS; l++) q[i * LEVELS + l] = PRIOR[l] / n;
    else for (let i = 0; i < q.length; i++) q[i] /= sum;
    // Reading on, a little back, or somewhere else altogether.
    const go = Math.min(0.9, this.rate * 1.25 * dt), back = Math.min(0.05, 0.12 * dt), leap = Math.min(0.1, 0.008 * dt), next = new Float64Array(q.length);
    const level = new Float64Array(LEVELS), stay = 1 - go - back - leap;
    for (let i = 0; i < q.length; i++) level[i % LEVELS] += q[i];
    // The miss itself changes slowly, as the head moves.
    const drift = Math.min(0.2, 0.01 * dt);
    for (let i = 0; i < n; i++) {
      const o = i * LEVELS, o1 = Math.min(n - 1, i + 1) * LEVELS, o2 = Math.min(n - 1, i + 2) * LEVELS, ob = Math.max(0, i - 4) * LEVELS;
      for (let l = 0; l < LEVELS; l++) {
        const v = q[o + l];
        next[o + l] += v * stay + (level[l] * leap) / n;
        if (v < 1e-9) continue;
        next[o1 + l] += v * go * 0.7;
        next[o2 + l] += v * go * 0.3;
        next[ob + l] += v * back;
        if (l >= NX) (next[o + l - NX] += v * drift * 0.25);
        if (l < LEVELS - NX) (next[o + l + NX] += v * drift * 0.25);
        if (l % NX) (next[o + l - 1] += v * drift * 0.25);
        if (l % NX < NX - 1) (next[o + l + 1] += v * drift * 0.25);
      }
    }
    if (gaze) {
      // Neighbouring samples share their error, so each counts for only part of a look.
      const trust = Math.min(1, dt / 0.2), sx = Math.max(26, err * 0.42), sy = Math.max(16, err * 0.5), fx = new Float64Array(NX), fy = new Float64Array(NY), least = 1e-3;
      for (let i = 0; i < n; i++) {
        const w = words[i], cx = w.x + w.w / 2, cy = w.y + w.h / 2;
        for (let l = 0; l < NX; l++) fx[l] = Math.max(least, Math.exp(-0.5 * ((gaze.x + SIDE[l] * err - cx) / sx) ** 2)) ** trust;
        for (let l = 0; l < NY; l++) fy[l] = Math.max(least, Math.exp(-0.5 * ((gaze.y + UP[l] * err - cy) / sy) ** 2)) ** trust;
        for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) next[i * LEVELS + y * NX + x] *= fx[x] * fy[y];
      }
    }
    q = next;
    sum = 0;
    for (const v of q) sum += v;
    if (gaze) this.evidence = this.evidence * Math.exp(-dt / 25) + Math.log(Math.max(1e-300, sum)) - 2 * Math.min(1, dt / 0.2) * Math.log(err);
    const word = new Float64Array(n);
    let mx = 0, my = 0, mo = 0;
    for (let i = 0; i < n; i++) {
      for (let l = 0; l < LEVELS; l++) (q[i * LEVELS + l] /= sum), (word[i] += q[i * LEVELS + l]), (mo += q[i * LEVELS + l] * UP[Math.floor(l / NX)] * err);
      mx += word[i] * (words[i].x + words[i].w / 2);
      my += word[i] * (words[i].y + words[i].h / 2);
    }
    this.p.clear();
    at = 0;
    for (const b of blocks) {
      this.p.set(b.id, q.slice(at * LEVELS, (at + b.words.length) * LEVELS));
      at += b.words.length;
    }
    // The likeliest neighbourhood, and the shortest stretch around it that holds half the belief.
    let best = 0, top = -1;
    for (let i = 0; i < n; i++) { let v = 0; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) v += word[k] * (1 - Math.abs(k - i) * 0.15); if (v > top) (top = v), (best = i); }
    let a = best, b = best, held = word[best];
    while (held < 0.5 && (a > 0 || b < n - 1)) held += (word[a - 1] ?? -1) >= (word[b + 1] ?? -1) ? word[--a] : word[++b];
    let vx = 0, vy = 0;
    for (let i = 0; i < n; i++) (vx += word[i] * (words[i].x + words[i].w / 2 - mx) ** 2), (vy += word[i] * (words[i].y + words[i].h / 2 - my) ** 2);
    const sdX = Math.sqrt(vx), sdY = Math.sqrt(vy), w = words[best];
    // Speed: how far the belief moved forward while it was sure of itself.
    const width = b - a + 1;
    this.walked.t += dt;
    if (width > 30 || !this.last) this.walked = { from: best, t: 0 };
    else if (this.walked.t > 6) {
      const v = (best - this.walked.from) / this.walked.t;
      if (v > 1 && v < 10) this.rate += (v - this.rate) * 0.25;
      this.walked = { from: best, t: 0 };
    }
    return (this.last = { ...own[best], from: own[a], to: own[b], span: width, x: w.x + w.w / 2, y: w.y + w.h / 2, offX: gaze ? mx - gaze.x : 0, offY: mo, sdX, sdY });
  }
}

/**
 * The error known from calibration or clicks can be larger than the one while
 * reading, so two sizes are tried and the one that explains the eyes better speaks.
 */
export class WordReader {
  private all = [new Filter(1), new Filter(0.55)];
  private who = 0;
  get rate() {
    return this.all[this.who].rate;
  }
  reset() {
    this.all.forEach((f) => f.reset());
  }
  step(blocks: TextBlock[], gaze: { x: number; y: number; errorPx: number } | null, dt: number): Place | null {
    const r = this.all.map((f) => f.step(blocks, gaze, dt)), other = 1 - this.who;
    if (this.all[other].evidence > this.all[this.who].evidence + 3) this.who = other;
    return r[this.who];
  }
}

/**
 * How far a place can be trusted. In simulation, over camera errors of 80 to 160 px,
 * the marked words were within three words of the truth in more than 9 of 10 moments
 * for `word`, in about 7 of 10 for `near`. `teach` is a good moment to learn from.
 */
export class Trust {
  private near = 0;
  private line = 0;
  private word = false;
  private taught = 0;
  judge(p: Place | null, dt: number): { level: 'word' | 'near' | null; teach: boolean } {
    const phrase = Boolean(p) && p!.span <= 14 && Math.hypot(p!.sdX / 5, p!.sdY) < 30;
    this.near = phrase ? this.near + dt : 0;
    // The hard part is the line. Once that is settled, it stays settled while the phrase is.
    this.line = phrase && p!.sdY < 8 ? this.line + dt : 0;
    this.word = this.line > 0.4 || (this.word && phrase);
    this.taught += dt;
    const teach = this.line > 0.8 && p!.sdX < 70 && this.taught > 0.8;
    if (teach) this.taught = 0;
    return { level: this.word ? 'word' : this.near > 0.8 ? 'near' : null, teach };
  }
}
