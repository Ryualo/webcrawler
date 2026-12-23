/**
 * Works without any model: selects and arranges sentences from the source.
 * Results are always labelled ON_DEVICE so nobody mistakes them for AI output.
 */
import type { ChunkExplanationResult, WebSummaryResult } from '../types';
import { analyzeContextualLines, extractSalientKeywords, extractContextualPhrases } from '../page/textAnalysis';
import { bm25, expandQuery, terms } from '../page/context';
import { keyPoints, rankPoints, sentences, tidy, type KeyPoint } from '../page/keypoints';
import type { PageBlock } from '../page/types';

export const ON_DEVICE = 'Key sentences from the page, chosen without an AI model';

/** The page's own strongest sentences: one main point, then one from each part that matters. */
export function summarizeOnDevice(blocks: PageBlock[], title: string): WebSummaryResult & { points: KeyPoint[] } {
  const prose = blocks.filter((b) => ['paragraph', 'list', 'quote'].includes(b.kind)).map((b) => b.text);
  const text = prose.join(' '), wordCount = text.split(/\s+/).filter(Boolean).length;
  const ranked = rankPoints(blocks, title);
  // A page usually says what it is about first. Only a clearly stronger sentence replaces that.
  const lead = ranked.find((p) => p.at === Math.min(...ranked.map((x) => x.at)));
  const main = lead && lead.score > (ranked[0]?.score || 0) * 0.55 ? lead : ranked[0];
  const mainWords = new Set(terms(main?.text || ''));
  const points = keyPoints(blocks, title, wordCount > 1500 ? 8 : 7)
    .filter((p) => p.text !== main?.text && terms(p.text).filter((t) => mainWords.has(t)).length < terms(p.text).length * 0.7)
    .sort((a, b) => b.score - a.score)
    // As many as the page has parts, within reason: a short page still gets its last section in.
    .filter((p, i, all) => all.findIndex((q) => q.section === p.section) === i || wordCount > 250)
    .slice(0, wordCount > 1500 ? 7 : wordCount > 250 ? 6 : 4)
    .sort((a, b) => a.at - b.at);
  const thesis = main ? tidy(main.text) : text.slice(0, 200) || 'There is not enough text on this page to summarize.';
  const bullets = points.map((p) => tidy(p.text)), shown = [thesis, ...bullets].join(' ').split(/\s+/).length;
  const lines = analyzeContextualLines(prose);
  return {
    title,
    coreThesis: thesis,
    executiveBullets: bullets,
    bulletBlocks: points.map((p) => [p.blockId]),
    bulletSections: points.map((p) => p.section),
    bulletQuotes: points.map((p) => p.text),
    keyInsights: [],
    touchedKeywords: extractSalientKeywords(text, 10),
    contextualLines: lines,
    learnedTriplets: [],
    actionItems: [],
    metrics: {
      wordCount,
      compressionRatio: wordCount ? Math.max(0, Math.round((1 - shown / wordCount) * 100)) : 0,
      keywordsAnalyzed: 0,
      readTimeReduction: '',
      contextLinesIdentified: lines.filter((l) => l.hasHighContext).length
    },
    generatedBy: ON_DEVICE,
    points: main ? [main, ...points] : points
  };
}

export function explainOnDevice(text: string, index: number): ChunkExplanationResult {
  const list = sentences(text);
  const block: PageBlock = { id: '', kind: 'paragraph', text, section: [], words: 0 };
  const main = rankPoints([block], '')[0]?.text || list[0] || text;
  const phrases = [...new Set([...extractContextualPhrases(text, 0, 0).map((p) => p.phrase), ...extractSalientKeywords(text, 6).map((k) => k.word)])].slice(0, 6);
  return {
    chunkIndex: index,
    chunkText: text,
    naturalSummary: main,
    plainExplanation: 'No AI model is set up, so this is the passage’s central sentence rather than an explanation. The Ask tab can set up a free one.',
    whyItMatters: '',
    keyPhrases: phrases
  };
}

export interface Passage {
  text: string;
  id?: string;
  section?: string;
}

/**
 * The passages most likely to answer a question. Word overlap finds candidates;
 * the meaning model, when present, reorders them.
 */
export async function findPassages(question: string, passages: Passage[], limit: number, embed?: (t: string[]) => Promise<{ vectors: number[][] } | null>): Promise<{ hits: (Passage & { score: number })[]; /** Share of the question's words found in the best passages. */ cover: number }> {
  const score = bm25(question, passages.map((p) => (p.section ? `${p.section}. ${p.section}. ` : '') + p.text));
  const max = Math.max(...score, 1e-6);
  let list = passages.map((p, i) => ({ ...p, score: score[i] / max })).filter((p) => p.text.length > 30);
  const pool = [...list].sort((a, b) => b.score - a.score).slice(0, 48);
  try {
    const e = pool.length > 1 && embed ? await embed([question, ...pool.map((p) => p.text.slice(0, 700))]) : null;
    if (e) {
      const [q, ...v] = e.vectors, sim = v.map((x) => x.reduce((n, a, i) => n + a * q[i], 0)), lo = Math.min(...sim), hi = Math.max(...sim);
      list = pool.map((p, i) => ({ ...p, score: p.score * 0.65 + (0.35 * (sim[i] - lo)) / (hi - lo || 1) }));
    }
  } catch {
    /* word overlap alone still works */
  }
  const hits = list.filter((p) => p.score > 0.2).sort((a, b) => b.score - a.score).slice(0, limit);
  const words = expandQuery(question, hits.flatMap((h) => terms(`${h.section || ''} ${h.text}`)));
  const have = new Set(hits.flatMap((h) => terms(`${h.section || ''} ${h.text}`)));
  return { hits, cover: words.length ? words.filter((m) => [...m.keys()].some((k) => have.has(k))).length / words.length : 0 };
}

/** Quotes the sentences that match best. Returns null when nothing matches. */
export async function answerOnDevice(question: string, passages: Passage[], embed?: Parameters<typeof findPassages>[3]): Promise<{ answer: string; ids: string[] } | null> {
  const { hits, cover } = await findPassages(question, passages, 4, embed);
  if (!hits.length || cover < 0.34) return null;
  const ss = hits.flatMap((h, i) => sentences(h.text.replace(/ \| /g, ': ')).map((text) => ({ text, id: h.id, base: h.score, i })));
  const inner = bm25(question, ss.map((x) => x.text)), top = Math.max(...inner, 1e-6);
  const best = ss.map((x, i) => ({ ...x, s: inner[i] / top + x.base * 0.6 })).sort((a, b) => b.s - a.s).filter((x, i, all) => i < 3 && x.s > all[0].s * 0.62);
  if (!best.length) return null;
  return {
    answer: `The page says:\n\n${best.map((q) => `“${tidy(q.text)}”`).join('\n\n')}`,
    ids: [...new Set(best.map((b) => b.id || '').filter(Boolean))]
  };
}
