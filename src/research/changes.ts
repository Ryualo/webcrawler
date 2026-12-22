/** What changed on a page, in terms a reader cares about. */
import type { PageBlock } from '../page/types';
import { jaccard } from '../memory/graph';
import { hash } from '../core/util';

export interface PageRecord {
  id: string;
  url: string;
  title: string;
  at: number;
  blocks: { h: string; kind: PageBlock['kind']; text: string }[];
}

export interface PageChange {
  since: number;
  added: string[];
  removed: string[];
  reworded: { before: string; after: string }[];
  numbers: { before: string; after: string; from: string[]; to: string[] }[];
  headings: { before: string | null; after: string | null }[];
}

/** Case, spacing, quotes and punctuation are formatting, not meaning. */
export const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[‘’“”"'`]/g, '').replace(/[^\p{L}\p{N}%$€£.]+/gu, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();

/** Counters and clocks move on every visit and mean nothing. */
const NOISE = /^\s*(?:\d+\s*(?:comments?|views?|likes?|shares?|min(?:ute)?s? read|(?:second|minute|hour|day)s? ago)|updated .{0,40}|last (?:updated|modified).{0,40}|©.*)\s*$/i;

export function record(url: string, title: string, blocks: PageBlock[], id = url): PageRecord {
  return {
    id, url, title, at: Date.now(),
    blocks: blocks.filter((b) => b.text && b.kind !== 'nav' && !NOISE.test(b.text)).slice(0, 300).map((b) => ({ h: hash(norm(b.text)), kind: b.kind, text: b.text.slice(0, 1200) }))
  };
}

const nums = (s: string) => (s.match(/[$€£]?\d[\d,]*(?:\.\d+)?%?/g) || []).map((n) => n.replace(/,/g, ''));

export function diff(a: PageRecord, b: PageRecord): PageChange | null {
  const old = new Set(a.blocks.map((x) => x.h)), now = new Set(b.blocks.map((x) => x.h));
  const gone = a.blocks.filter((x) => !now.has(x.h)), fresh = b.blocks.filter((x) => !old.has(x.h));
  const c: PageChange = { since: a.at, added: [], removed: [], reworded: [], numbers: [], headings: [] };
  // Text that only moved between elements (a paragraph split in two) is not new.
  const oldAll = norm(a.blocks.map((x) => x.text).join(' ')), nowAll = norm(b.blocks.map((x) => x.text).join(' '));
  const used = new Set<number>();
  for (const f of fresh) {
    if (oldAll.includes(norm(f.text))) continue;
    let best = -1, score = 0.45;
    gone.forEach((g, i) => {
      if (used.has(i) || (g.kind === 'heading') !== (f.kind === 'heading')) return;
      const s = jaccard(g.text, f.text);
      if (s > score) [best, score] = [i, s];
    });
    if (best < 0) {
      if (f.kind === 'heading') c.headings.push({ before: null, after: f.text });
      else c.added.push(f.text);
      continue;
    }
    used.add(best);
    const g = gone[best], n0 = nums(g.text), n1 = nums(f.text);
    const from = n0.filter((n) => !n1.includes(n)), to = n1.filter((n) => !n0.includes(n));
    if (f.kind === 'heading') c.headings.push({ before: g.text, after: f.text });
    else if (from.length && to.length) c.numbers.push({ before: g.text, after: f.text, from, to });
    else if (score < 0.9) c.reworded.push({ before: g.text, after: f.text });
  }
  gone.forEach((g, i) => {
    if (used.has(i) || nowAll.includes(norm(g.text))) return;
    if (g.kind === 'heading') c.headings.push({ before: g.text, after: null });
    else if (g.text.length > 30) c.removed.push(g.text);
  });
  return c.added.length || c.removed.length || c.reworded.length || c.numbers.length || c.headings.length ? c : null;
}
