/** Finds the sentences that carry a page. Runs on-device; every result is the page's own wording. */
import { terms } from './context';
import type { PageBlock } from './types';

export interface KeyPoint {
  text: string;
  blockId: string;
  /** Heading the sentence sits under; empty before the first one. */
  section: string;
  score: number;
  /** Order on the page. */
  at: number;
}

const ABBR = /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|St|Gen|Col|Lt|Sgt|Capt|Gov|Sen|Rep|Rev|Jr|Sr|vs|etc|approx|ca|c|No|Vol|Fig|al|e\.g|i\.e|U\.S|U\.K|U\.N|Inc|Ltd|Co|Corp)|(?:^|[\s(])\p{Lu})\.$/u;

/** Splits prose into sentences without breaking at “Dr.” or initials. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\s*\n\s*/)) {
    let cur = '';
    for (const part of line.split(/(?<=[.?!]["”’)]?)\s+(?=[\p{Lu}\p{N}"'“(])/u)) {
      cur = cur ? `${cur} ${part}` : part;
      if (ABBR.test(cur)) continue;
      out.push(cur.trim());
      cur = '';
    }
    if (cur) out.push(cur.trim());
  }
  return out.filter((s) => s.length >= 25 && s.split(' ').length >= 4);
}

const overlap = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n / Math.sqrt(a.size * b.size);
};

const LEANS_BACK = /^(?:this|these|those|it|they|he|she|such|however|moreover|furthermore|additionally|also|but|and|another|others|his|her|their|its|both|in addition|as a result|for example|for instance|similarly|meanwhile|later|then)\b/i;
const TELLING = /\b(?:because|therefore|caus\w+|led to|result\w* in|became|gained|founded|established|first|largest|most|main|key|important|significant\w*|according to|shows?|found|means|allows?|unlike|instead)\b/i;
const THIN = /\b(?:click|subscribe|sign up|cookie|advertis\w+|log ?in|read more|learn more|share this|all rights reserved|archived from|retrieved)\b/i;

/** Every candidate sentence, strongest first. */
export function rankPoints(blocks: PageBlock[], title: string): KeyPoint[] {
  const topic = new Set(terms(title));
  const list: (KeyPoint & { set: Set<string>; bonus: number })[] = [];
  let at = 0, opener = true, paragraphs = 0;
  for (const b of blocks) {
    if (b.kind === 'heading') {
      opener = true;
      continue;
    }
    if (!['paragraph', 'list', 'quote'].includes(b.kind)) continue;
    const ss = sentences(b.text);
    ss.forEach((text, i) => {
      const words = text.split(' ').length, set = new Set(terms(text));
      const bonus =
        (i === 0 ? 0.22 : 0) + (i === 0 && opener ? 0.2 : 0) + (paragraphs === 0 && i === 0 ? 0.5 : paragraphs < 3 ? 0.12 : 0) +
        (TELLING.test(text) ? 0.12 : 0) + (/\d/.test(text) ? 0.07 : 0) + Math.min(0.15, overlap(set, topic) * 0.3) -
        (LEANS_BACK.test(text) ? 0.3 : 0) - (THIN.test(text) ? 0.8 : 0) - (words > 45 ? 0.25 : words < 8 ? 0.3 : 0) - (/\?$/.test(text) ? 0.25 : 0) - (b.kind === 'list' ? 0.12 : 0);
      list.push({ text, blockId: b.id, section: b.section[b.section.length - 1] || '', score: 0, at: at++, set, bonus });
    });
    if (ss.length) {
      opener = false;
      paragraphs++;
    }
  }
  // How much of the page's shared vocabulary a sentence carries. Linear in length, unlike pairwise ranking.
  const df = new Map<string, number>();
  for (const s of list) for (const t of s.set) df.set(t, (df.get(t) || 0) + 1);
  const weight = (t: string) => { const n = df.get(t)!; return n < 2 ? 0 : Math.log(1 + n) * Math.log(1 + list.length / n); };
  let max = 0;
  for (const s of list) {
    let sum = 0;
    for (const t of s.set) sum += weight(t);
    s.score = sum / Math.sqrt(s.set.size + 6);
    max = Math.max(max, s.score);
  }
  return list.map(({ set: _s, bonus, ...p }) => ({ ...p, score: p.score / (max || 1) + bonus })).sort((a, b) => b.score - a.score);
}

/**
 * The few sentences worth showing: strong, not repeating each other, and drawn
 * from across the page instead of its most wordy section. In page order.
 */
export function keyPoints(blocks: PageBlock[], title: string, n: number): KeyPoint[] {
  const pool = rankPoints(blocks, title).slice(0, 160).map((p) => ({ p, set: new Set(terms(p.text)) }));
  const out: typeof pool = [];
  while (out.length < n && pool.length) {
    let best = -1, bs = 0.15;
    pool.forEach(({ p, set }, i) => {
      const same = Math.max(0, ...out.map((o) => overlap(o.set, set)));
      if (same > 0.6) return;
      const v = p.score - same * 0.9 - out.filter((o) => o.p.section === p.section).length * 0.4 - (out.some((o) => o.p.blockId === p.blockId) ? 0.3 : 0);
      if (v > bs) (bs = v), (best = i);
    });
    if (best < 0) break;
    out.push(...pool.splice(best, 1));
  }
  return out.map((o) => o.p).sort((a, b) => a.at - b.at);
}

/** Drops asides in brackets so a quoted sentence reads quickly. The rest is untouched. */
export const tidy = (s: string) =>
  s.replace(/\s*\((?=[^)]{18,})[^()]*\)/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
