/**
 * What the reader has probably read, skimmed or missed. The basis is time: how
 * long each passage was on screen against how long it takes to read. That needs
 * neither a camera nor a model. While the camera runs, the gaze estimate only
 * shifts that time towards the passages near it, by as much as its error allows.
 */
import type { BlockKind, PageBlock } from '../page/types';
import { rankPoints } from '../page/keypoints';
import { expectedMs } from './attention';

export interface Seen {
  /** Time any of it was on screen. */
  shownMs: number;
  /** Share of the reader's time it can claim. */
  readMs: number;
  /** It was on screen and then scrolled away. */
  left?: boolean;
}

export interface OnScreen {
  id: string;
  kind: BlockKind;
  words: number;
  rect: { left: number; top: number; right: number; bottom: number };
}

export type Verdict = 'read' | 'skimmed' | 'skipped' | 'ahead';

const READABLE = new Set<BlockKind>(['paragraph', 'list', 'quote', 'table', 'code', 'image']);
export const readable = (b: { kind: BlockKind }) => READABLE.has(b.kind);
/** Tables and code are looked through, not read word by word. */
export const needMs = (b: { kind: BlockKind; words: number }) => Math.min(expectedMs(b), b.kind === 'table' || b.kind === 'code' ? 12_000 : Infinity);

export class Coverage {
  readonly seen = new Map<string, Seen>();
  /** Reading time counted so far. */
  total = 0;
  private on = new Set<string>();

  /**
   * Shares `dt` out over the passages on screen. Nobody can read two things at
   * once, so the shares add up to the time that passed. What already had its
   * time counts for little, since a reader who stays is reading the rest.
   */
  tick(dt: number, on: OnScreen[], view: { w: number; h: number }, gaze?: { x: number; y: number; errorPx: number } | null) {
    const now = new Set(on.map((b) => b.id));
    for (const id of this.on) if (!now.has(id) && this.seen.has(id)) this.seen.get(id)!.left = true;
    this.on = now;
    let sum = 0;
    const parts: { s: Seen; w: number }[] = [];
    for (const b of on) {
      if (!readable(b)) continue;
      const height = b.rect.bottom - b.rect.top || 1;
      const part = Math.max(0, Math.min(b.rect.bottom, view.h) - Math.max(b.rect.top, 0)) / height;
      if (part <= 0.02) continue;
      const s = this.seen.get(b.id) || { shownMs: 0, readMs: 0 };
      this.seen.set(b.id, s);
      s.shownMs += dt;
      const need = needMs(b);
      let w = Math.max(need * 0.08, need - s.readMs) * part;
      if (gaze) {
        const sigma = Math.max(45, gaze.errorPx * 0.6);
        const dx = Math.max(b.rect.left - gaze.x, 0, gaze.x - b.rect.right), dy = Math.max(b.rect.top - gaze.y, 0, gaze.y - b.rect.bottom);
        w *= Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
      parts.push({ s, w });
      sum += w;
    }
    if (sum < 1) return;
    this.total += dt;
    for (const p of parts) p.s.readMs += (dt * p.w) / sum;
  }
}

/**
 * Every passage's state. One on screen for the first time is still ahead of the
 * reader; it can only have been missed once they moved on, or came from below.
 */
export function verdicts(blocks: { id: string; kind: BlockKind; words: number }[], seen: (id: string) => Seen | undefined, now: Set<string> = new Set()): Map<string, Verdict> {
  const out = new Map<string, Verdict>(), list = blocks.filter(readable);
  // A second of passing by does not count as having got there.
  let far = -1, left = -1;
  list.forEach((b, i) => {
    const s = seen(b.id);
    if (now.has(b.id) || (s?.shownMs || 0) > 1000) far = i;
    if (s?.left && s.shownMs > 1000) left = i;
  });
  list.forEach((b, i) => {
    const share = (seen(b.id)?.readMs || 0) / needMs(b), passed = now.has(b.id) ? i <= left : i <= far;
    out.set(b.id, share >= 0.6 ? 'read' : !passed ? 'ahead' : share >= 0.25 ? 'skimmed' : 'skipped');
  });
  return out;
}

export interface MissedSection {
  /** Heading it sits under; the page title before the first one. */
  section: string;
  blockIds: string[];
  /** The page's strongest sentence among the missed ones, and where it is. */
  quote: string;
  blockId: string;
  needMs: number;
  shownMs: number;
  /** How central that sentence is to the page. */
  weight: number;
}

export interface MissedReport {
  sections: MissedSection[];
  passages: number;
  needMs: number;
  /** Share of the text up to the furthest point that was probably read. */
  readShare: number;
  /** Passages not reached yet. */
  ahead: number;
}

const ranks = new WeakMap<object, Map<string, { text: string; score: number }>>();
/** The strongest sentence of each passage. Worked out once per page. */
function strongest(page: { title: string; blocks: PageBlock[] }) {
  let best = ranks.get(page.blocks);
  if (!best) {
    ranks.set(page.blocks, (best = new Map()));
    for (const p of rankPoints(page.blocks, page.title)) if (!best.has(p.blockId)) best.set(p.blockId, p);
  }
  return best;
}

/** What was passed without the time to read it, most important first. */
export function missed(page: { title: string; blocks: PageBlock[] }, seen: (id: string) => Seen | undefined, now: Set<string> = new Set(), known: Set<string> = new Set()): MissedReport {
  const v = verdicts(page.blocks, seen, now), groups = new Map<string, MissedSection>();
  const best = strongest(page);
  let words = 0, read = 0, ahead = 0;
  for (const b of page.blocks) {
    const state = v.get(b.id);
    if (!state) continue;
    // What is on screen is being read now.
    if (now.has(b.id) && state !== 'read') continue;
    if (state === 'ahead') {
      ahead++;
      continue;
    }
    const s = seen(b.id) || { shownMs: 0, readMs: 0 };
    words += b.words;
    read += b.words * Math.min(1, s.readMs / needMs(b));
    // Tables and pictures are rarely what someone would regret passing by.
    if (state !== 'skipped' || known.has(b.id) || b.words < 12 || b.kind === 'table' || b.kind === 'code' || b.kind === 'image') continue;
    const top = best.get(b.id);
    if (!top) continue;
    const section = b.section[b.section.length - 1] || page.title, key = b.section.join('\u0000') || section;
    const g = groups.get(key) || { section, blockIds: [], quote: '', blockId: b.id, needMs: 0, shownMs: 0, weight: -Infinity };
    groups.set(key, g);
    g.blockIds.push(b.id);
    g.needMs += needMs(b);
    g.shownMs = Math.max(g.shownMs, s.shownMs);
    if (top.score > g.weight) (g.weight = top.score), (g.quote = top.text), (g.blockId = b.id);
  }
  const sections = [...groups.values()].sort((a, b) => b.weight - a.weight);
  return { sections, passages: sections.reduce((n, s) => n + s.blockIds.length, 0), needMs: sections.reduce((n, s) => n + s.needMs, 0), readShare: words ? read / words : 0, ahead };
}
