/**
 * Interprets gaze estimates. Three things are kept apart on purpose:
 * observed attention (time an estimate rested on a block), estimated reading
 * (that time against the block's length), and comprehension, which is never
 * inferred from eyes and only recorded from the reader's own answers.
 */
import type { BlockKind } from '../page/types';

export interface BlockAttention {
  id: string;
  kind: BlockKind;
  title: string;
  words: number;
  /** Milliseconds of confident dwell. */
  ms: number;
  visits: number;
  firstAt: number | null;
  lastAt: number | null;
  /** Milliseconds it was on screen while tracking worked. */
  visibleMs: number;
}

export interface ReadingSession {
  id: string;
  url: string;
  title: string;
  startedAt: number;
  endedAt: number;
  blocks: BlockAttention[];
  /** Milliseconds by tracking quality. */
  trackedMs: number;
  uncertainMs: number;
  lostMs: number;
  offTextMs: number;
  /** Block ids in the order attention moved through them. */
  path: { id: string; at: number }[];
  /** Coarse page-space density for the heatmap, `cell` px squares. */
  heat: { cell: number; width: number; bins: Record<string, number> };
  calibrationErrorPx: number | null;
  comprehension: { question: string; answer: 'clear' | 'partly' | 'unclear'; blockId?: string; at: number }[];
}

export interface Target {
  id: string;
  kind: BlockKind;
  title: string;
  words: number;
  rect: { left: number; top: number; right: number; bottom: number };
}

const READ_WPM = 238;
const CELL = 48;

export const expectedMs = (b: { kind: BlockKind; words: number }) =>
  b.kind === 'image' || b.kind === 'video' ? 2500 : b.kind === 'heading' ? 500 : Math.max(800, (b.words / READ_WPM) * 60_000);

/**
 * Picks the block an estimate most likely refers to. Webcam error is larger
 * than a line of text, so each block is scored by distance against that error.
 */
export function hit(x: number, y: number, targets: Target[], errorPx: number): Target | null {
  const sigma = Math.max(24, Math.min(140, errorPx * 0.7));
  let best: Target | null = null, bestD = 1.2;
  for (const t of targets) {
    const dx = Math.max(t.rect.left - x, 0, x - t.rect.right), dy = Math.max(t.rect.top - y, 0, y - t.rect.bottom);
    const d = Math.hypot(dx, dy * 1.2) / sigma;
    if (d < bestD || (d === bestD && best && area(t) < area(best))) (best = t), (bestD = d);
  }
  return best;
}
const area = (t: Target) => (t.rect.right - t.rect.left) * (t.rect.bottom - t.rect.top);

export class AttentionTracker {
  readonly session: ReadingSession;
  private byId = new Map<string, BlockAttention>();
  private cur: { id: string; since: number; ms: number; counted: boolean } | null = null;
  private last = 0;

  constructor(meta: { id: string; url: string; title: string; now: number; errorPx: number | null; pageWidth: number }, private o: { dwellMs: number; minConfidence: number }) {
    this.session = {
      id: meta.id, url: meta.url, title: meta.title, startedAt: meta.now, endedAt: meta.now, blocks: [], trackedMs: 0, uncertainMs: 0, lostMs: 0, offTextMs: 0,
      path: [], heat: { cell: CELL, width: meta.pageWidth, bins: {} }, calibrationErrorPx: meta.errorPx, comprehension: []
    };
  }

  setOptions(o: { dwellMs: number; minConfidence: number }) {
    this.o = o;
  }

  register(blocks: { id: string; kind: BlockKind; text: string; words: number }[]) {
    for (const b of blocks) {
      if (this.byId.has(b.id)) continue;
      const a: BlockAttention = { id: b.id, kind: b.kind, title: b.text.slice(0, 120), words: b.words, ms: 0, visits: 0, firstAt: null, lastAt: null, visibleMs: 0 };
      this.byId.set(b.id, a);
      this.session.blocks.push(a);
    }
  }

  /**
   * Feeds one estimate in viewport pixels. Returns the block being attended to,
   * once dwell passes the threshold.
   */
  sample(s: { t: number; face: boolean; x: number | null; y: number | null; confidence: number }, targets: Target[], scroll: { x: number; y: number }): BlockAttention | null {
    // A gap longer than half a second is missing data, not attention.
    const gap = this.last ? s.t - this.last : 0, dt = Math.max(0, Math.min(gap, 500));
    this.last = s.t;
    this.session.endedAt = Math.max(this.session.endedAt, s.t);
    if (gap > 500) this.session.lostMs += gap - 500;
    if (!s.face || s.x === null || s.y === null) {
      this.session.lostMs += dt;
      this.leave(s.t);
      return null;
    }
    if (s.confidence < this.o.minConfidence) {
      this.session.uncertainMs += dt;
      return null;
    }
    this.session.trackedMs += dt;
    for (const t of targets) {
      const b = this.byId.get(t.id);
      if (b) b.visibleMs += dt;
    }
    const key = `${Math.floor((s.x + scroll.x) / CELL)},${Math.floor((s.y + scroll.y) / CELL)}`;
    this.session.heat.bins[key] = (this.session.heat.bins[key] || 0) + dt;

    const t = hit(s.x, s.y, targets, this.session.calibrationErrorPx ?? 120);
    if (!t) {
      this.session.offTextMs += dt;
      this.leave(s.t);
      return null;
    }
    if (this.cur?.id !== t.id) {
      this.cur = { id: t.id, since: s.t, ms: 0, counted: false };
      return null;
    }
    this.cur.ms += dt;
    if (this.cur.ms < this.o.dwellMs) return null;
    const b = this.byId.get(t.id);
    if (!b) return null;
    if (!this.cur.counted) {
      this.cur.counted = true;
      b.ms += this.cur.ms;
      b.visits++;
      b.firstAt ??= this.cur.since;
      this.session.path.push({ id: b.id, at: this.cur.since });
      if (this.session.path.length > 2000) this.session.path.shift();
    } else b.ms += dt;
    b.lastAt = s.t;
    return b;
  }

  private leave(_t: number) {
    this.cur = null;
  }

  answer(a: ReadingSession['comprehension'][0]) {
    this.session.comprehension.push(a);
  }
}

export type Reach = 'read' | 'glanced' | 'limited' | 'unknown';

/**
 * read: dwell covers most of the expected time. limited: it was on screen with
 * tracking working, yet little dwell was estimated. unknown: no basis to say.
 */
export function classify(b: BlockAttention): Reach {
  const need = expectedMs(b);
  if (b.ms >= need * 0.55) return 'read';
  if (b.ms >= need * 0.2) return 'glanced';
  if (b.visibleMs >= Math.max(1500, need * 0.35)) return 'limited';
  return 'unknown';
}

export interface Summary {
  coverage: number;
  /** Share of session time with usable estimates. */
  reliability: number;
  revisited: BlockAttention[];
  limited: BlockAttention[];
  unseen: number;
  kinds: { kind: BlockKind; ms: number }[];
}

export function summarizeSession(s: ReadingSession): Summary {
  const prose = s.blocks.filter((b) => b.kind !== 'nav' && b.kind !== 'form' && b.kind !== 'heading');
  const words = prose.reduce((n, b) => n + Math.max(b.words, 1), 0) || 1;
  const read = prose.reduce((n, b) => n + Math.max(b.words, 1) * Math.min(1, b.ms / expectedMs(b)), 0);
  const kinds = new Map<BlockKind, number>();
  for (const b of s.blocks) if (b.ms) kinds.set(b.kind, (kinds.get(b.kind) || 0) + b.ms);
  const total = s.trackedMs + s.uncertainMs + s.lostMs || 1;
  return {
    coverage: read / words,
    reliability: s.trackedMs / total,
    revisited: s.blocks.filter((b) => b.visits >= 3 && b.kind !== 'heading').sort((a, b) => b.visits - a.visits).slice(0, 8),
    limited: prose.filter((b) => classify(b) === 'limited').sort((a, b) => b.words - a.words),
    unseen: prose.filter((b) => classify(b) === 'unknown').length,
    kinds: [...kinds].map(([kind, ms]) => ({ kind, ms })).sort((a, b) => b.ms - a.ms)
  };
}

/** Limited blocks worth raising: substantial, and only if tracking was good enough to say. */
export function overlooked(s: ReadingSession, max = 5): BlockAttention[] {
  const sum = summarizeSession(s);
  if (s.trackedMs < 15_000 || sum.reliability < 0.5) return [];
  return sum.limited.filter((b) => b.words >= 25 || ['image', 'table', 'code'].includes(b.kind)).slice(0, max);
}
