/**
 * Decides which parts of a page a model needs. Scores blocks against the
 * question, keeps the outline, and fits the result to a token budget.
 */
import type { PageBlock, PageSnapshot } from './types';
import { estimateTokens } from '../ai/providers';

const STOP = new Set('the and for that this with from are was were have has had not but what all when where who will more about into than them some could other which their there they been each such would also these after then over most only very even through its our can may via per any now out one two how why does did tell explain mean means like you your his her him she just been being because between both during few further here itself most once same should those under until while whom is it of to in on at by an as be or if we he do so no up me my us'.split(' '));

export const terms = (s: string): string[] =>
  (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]+/gu) || [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1') : w));

/** BM25 over a small corpus. Returns one score per document. */
export function bm25(query: string, docs: string[]): number[] {
  const q = [...new Set(terms(query))];
  const toks = docs.map(terms);
  const avg = toks.reduce((n, t) => n + t.length, 0) / Math.max(1, docs.length) || 1;
  const df = new Map(q.map((w) => [w, toks.filter((t) => t.includes(w)).length]));
  return toks.map((t) => {
    let s = 0;
    for (const w of q) {
      const f = t.filter((x) => x === w).length;
      if (!f) continue;
      const n = df.get(w)!;
      s += Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * t.length) / avg)));
    }
    return s;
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
    const scores = opts.query ? bm25(opts.query + ' ' + page.selection, blocks.map((b) => b.text + ' ' + b.section.join(' '))) : blocks.map(() => 0);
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
