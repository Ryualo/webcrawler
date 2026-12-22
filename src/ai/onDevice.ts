/**
 * Works without any model: selects and arranges sentences from the source.
 * Results are always labelled ON_DEVICE so nobody mistakes them for AI output.
 */
import type { ChunkExplanationResult, WebSummaryResult } from '../types';
import { analyzeContextualLines, extractSalientKeywords, extractContextualPhrases } from '../page/textAnalysis';
import { bm25, terms } from '../page/context';

export const ON_DEVICE = 'On-device extract (no AI model)';

export const sentences = (text: string): string[] =>
  text
    .replace(/\s*\n\s*/g, '\n')
    .split(/(?<=[.?!])\s+(?=[\p{Lu}\p{N}"'“])|\n/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.split(' ').length >= 4);

function overlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  return a.filter((t) => B.has(t)).length / Math.sqrt(a.length * b.length);
}

/** TextRank with a small bonus for opening sentences. */
export function rankSentences(list: string[]): number[] {
  const s = list.slice(0, 120), toks = s.map(terms), n = s.length;
  const w = toks.map((a, i) => toks.map((b, j) => (i === j ? 0 : overlap(a, b))));
  const sums = w.map((r) => r.reduce((x, y) => x + y, 0));
  let score: number[] = Array(n).fill(1 / n);
  for (let k = 0; k < 12; k++) {
    const next: number[] = Array(n).fill(0.15 / n);
    for (let i = 0; i < n; i++) if (sums[i]) for (let j = 0; j < n; j++) next[j] += (0.85 * w[i][j] * score[i]) / sums[i];
    score = next;
  }
  return score.map((v, i) => v * (i === 0 ? 1.4 : i < 4 ? 1.15 : 1));
}

export function summarizeOnDevice(paragraphs: string[], title: string): WebSummaryResult {
  const lines = analyzeContextualLines(paragraphs);
  const all: string[] = [];
  for (const s of sentences(paragraphs.join('\n'))) if (!all.some((x) => overlap(terms(x), terms(s)) > 0.8)) all.push(s);
  const text = paragraphs.join(' ');
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const score = rankSentences(all);
  const order = score.map((_, i) => i).sort((a, b) => score[b] - score[a]);
  const thesis = all[order[0]] || text.slice(0, 200) || 'There is not enough text on this page to summarize.';
  const bullets = order.slice(1, 6).sort((a, b) => a - b).map((i) => all[i]);
  const shown = [thesis, ...bullets].join(' ').split(/\s+/).length;
  return {
    title,
    coreThesis: thesis,
    executiveBullets: bullets,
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
    generatedBy: ON_DEVICE
  };
}

export function explainOnDevice(text: string, index: number): ChunkExplanationResult {
  const list = sentences(text);
  const score = rankSentences(list);
  const main = list[score.indexOf(Math.max(...score))] || text;
  const phrases = [...new Set([...extractContextualPhrases(text, 0, 0).map((p) => p.phrase), ...extractSalientKeywords(text, 6).map((k) => k.word)])].slice(0, 6);
  return {
    chunkIndex: index,
    chunkText: text,
    naturalSummary: main,
    plainExplanation: 'No AI model is set up, so this is the passage’s central sentence rather than an explanation. Add a provider in Settings to get explanations.',
    whyItMatters: '',
    keyPhrases: phrases
  };
}

/** Quotes the best-matching passages. Returns null when nothing matches. */
export function answerOnDevice(question: string, passages: { text: string; id?: string }[]): { answer: string; ids: string[] } | null {
  const score = bm25(question, passages.map((p) => p.text));
  const top = score.map((_, i) => i).filter((i) => score[i] > 0.5).sort((a, b) => score[b] - score[a]).slice(0, 3);
  if (!top.length) return null;
  const quotes = top.map((i) => {
    const ss = sentences(passages[i].text);
    if (!ss.length) return passages[i].text.slice(0, 280);
    const inner = bm25(question, ss);
    return ss[inner.indexOf(Math.max(...inner))];
  });
  return {
    answer: `No AI model is set up, so I can’t compose an answer. These passages match your question best:\n\n${[...new Set(quotes)].map((q) => `“${q}”`).join('\n\n')}`,
    ids: top.map((i) => passages[i].id || '').filter(Boolean)
  };
}
