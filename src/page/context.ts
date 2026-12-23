/**
 * Decides which parts of a page a model needs. Scores blocks against the
 * question, keeps the outline, and fits the result to a token budget.
 */
import type { PageBlock, PageSnapshot } from './types';
import { estimateTokens } from '../ai/providers';
import { rankPoints } from './keypoints';

const STOP = new Set('the and for that this with from are was were have has had not but what all when where who will more about into than them some could other which their there they been each such would also these after then over most only very even through its our can may via per any now out one two how why does did tell explain mean means like you your his her him she just been being because between both during few further here itself most once same should those under until while whom is it of to in on at by an as be or if we he do so no up me my us'.split(' '));

export const terms = (s: string): string[] =>
  (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]+/gu) || [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1') : w));

/** Edits needed to turn one word into another, counting a swapped pair as one; gives up past `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], two[j - 2] + 1);
      low = Math.min(low, cur[j]);
    }
    if (low > max) return max + 1;
    two = prev;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Words of the text that stand for each word of the question: the word itself,
 * its relatives (independence, independent) and, if the text lacks the word,
 * what it was probably meant to be (indepenence).
 */
export function expandQuery(query: string, vocab: Iterable<string>): Map<string, number>[] {
  const all = [...new Set(vocab)];
  return [...new Set(terms(query))].map((w) => {
    const m = new Map<string, number>([[w, 1]]);
    let root = w;
    if (!all.includes(w) && w.length >= 5) {
      const max = w.length >= 8 ? 2 : 1;
      let best = max + 1;
      for (const v of all) {
        if (v[0] !== w[0]) continue;
        const d = editDistance(w, v, max);
        if (d < best) (best = d), (root = v);
      }
      if (best <= max) m.set(root, 0.9);
    }
    if (root.length >= 6) {
      const stem = root.slice(0, Math.max(5, Math.ceil(root.length * 0.7)));
      for (const v of all) if (v !== root && v.startsWith(stem) && v.length <= root.length + 4) m.set(v, Math.max(m.get(v) || 0, 0.6));
    }
    return m;
  });
}

/** BM25 over a small corpus, tolerant of typos and word forms. One score per document. */
export function bm25(query: string, docs: string[]): number[] {
  const toks = docs.map(terms);
  const q = expandQuery(query, toks.flat());
  const avg = toks.reduce((n, t) => n + t.length, 0) / Math.max(1, docs.length) || 1;
  const freq = toks.map((t) => q.map((m) => t.reduce((n, x) => n + (m.get(x) || 0), 0)));
  const df = q.map((_, i) => freq.filter((f) => f[i] > 0).length);
  return toks.map((t, k) => {
    let s = 0, hit = 0;
    q.forEach((_, i) => {
      const f = freq[k][i];
      if (!f) return;
      hit++;
      s += Math.log(1 + (docs.length - df[i] + 0.5) / (df[i] + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * t.length) / avg)));
    });
    // Covering more of the question beats repeating one of its words.
    return q.length > 1 ? s * (0.6 + (0.4 * hit) / q.length) : s;
  });
}

export interface PageContext {
  text: string;
  usedBlockIds: string[];
  /** True when parts of the page were left out to fit. */
  partial: boolean;
}

const render = (b: PageBlock) => {
  if (b.kind === 'heading') return `[${b.id}] ${'#'.repeat(b.level || 2)} ${b.text}`;
  if (b.kind === 'code') return `[${b.id}] (code)\n${b.text}`;
  if (b.kind === 'table') return `[${b.id}] (table)\n${b.text}`;
  if (b.kind === 'image') return `[${b.id}] (image) ${b.text || 'no description'}`;
  if (b.kind === 'video') return `[${b.id}] (video) ${b.text}`;
  return `[${b.id}] ${b.text}`;
};

export function buildPageContext(page: PageSnapshot, budgetTokens: number, opts: { query?: string; focus?: string[] } = {}): PageContext {
  const blocks = page.blocks.filter((b) => b.kind !== 'nav');
  const head = `Title: ${page.title}\nURL: ${page.url}${page.description ? `\nDescription: ${page.description}` : ''}`;
  const sel = page.selection ? `\n\nText the reader has selected:\n"${page.selection}"` : '';
  let left = budgetTokens - estimateTokens(head + sel);
  const cost = blocks.map((b) => estimateTokens(render(b)) + 2);
  const total = cost.reduce((a, b) => a + b, 0);
  const keep = new Set<number>();
  const take = (i: number) => {
    if (i < 0 || i >= blocks.length || keep.has(i) || cost[i] > left) return;
    keep.add(i);
    left -= cost[i];
  };

  if (total <= left) blocks.forEach((_, i) => keep.add(i));
  else {
    const focus = blocks.map((b, i) => (opts.focus?.includes(b.id) ? i : -1)).filter((i) => i >= 0);
    for (const i of focus) [i, i - 1, i + 1].forEach(take);
    blocks.forEach((b, i) => b.kind === 'heading' && (b.level || 2) <= 3 && take(i));
    const scores = opts.query ? bm25(opts.query + ' ' + page.selection, blocks.map((b) => `${b.text} ${b.section.join(' ')}`)) : blocks.map(() => 0);
    // Without a match, favour openings of sections, where theses tend to live.
    const prior = blocks.map((b, i) => (blocks[i - 1]?.kind === 'heading' ? 0.35 : 0) + (i < 4 ? 0.3 : 0) + (/\d/.test(b.text) ? 0.05 : 0));
    const order = blocks.map((_, i) => i).sort((a, b) => scores[b] + prior[b] - scores[a] - prior[a]);
    for (const i of order) {
      take(i);
      if (scores[i] > 0) take(i + 1);
      if (left < 40) break;
    }
  }
  const idx = [...keep].sort((a, b) => a - b);
  let text = '';
  idx.forEach((i, k) => {
    if (k && i !== idx[k - 1] + 1) text += '\n[…]';
    text += '\n' + render(blocks[i]);
  });
  return { text: `${head}${sel}\n\nPage content:${text}`, usedBlockIds: idx.map((i) => blocks[i].id), partial: idx.length < blocks.length };
}

/**
 * The whole page in miniature, for summaries: every section with its strongest
 * sentences, so a small budget still covers the end of a long page.
 */
export function buildDigest(page: PageSnapshot, budgetTokens: number): string {
  const full = buildPageContext(page, budgetTokens);
  if (!full.partial) return full.text;
  const head = `Title: ${page.title}\nURL: ${page.url}${page.description ? `\nDescription: ${page.description}` : ''}`;
  let left = budgetTokens - estimateTokens(head) - 10;
  const keep = new Map<string, string[]>();
  for (const p of rankPoints(page.blocks, page.title)) {
    const c = estimateTokens(p.text) + 8;
    if (c > left) break;
    keep.set(p.blockId, [...(keep.get(p.blockId) || []), p.text]);
    left -= c;
  }
  const lines: string[] = [];
  let shown = '';
  for (const b of page.blocks) {
    const s = keep.get(b.id);
    if (!s) continue;
    const where = b.section.slice(-2).join(' > ');
    if (where && where !== shown) lines.push(`## ${where}`);
    shown = where;
    const at = (t: string) => b.text.indexOf(t);
    lines.push(`[${b.id}] ${s.sort((x, y) => at(x) - at(y)).join(' ')}`);
  }
  return `${head}\n\nMost important sentences, in page order:\n${lines.join('\n')}`;
}
