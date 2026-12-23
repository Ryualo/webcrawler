/** Rule-based text analysis: key phrases, keywords, claim types. Runs on-device. */
import type { ContextualLine, DetectedPhrase, KnowledgeTriplet, SalientKeyword } from '../types';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'what', 'all', 'when', 'where', 'who',
  'will', 'more', 'about', 'into', 'than', 'them', 'some', 'could', 'other',
  'which', 'their', 'there', 'they', 'been', 'each', 'such', 'would', 'also',
  'these', 'after', 'then', 'over', 'most', 'only', 'very', 'even', 'through',
  'its', 'our', 'can', 'may', 'via', 'per', 'any', 'now', 'out', 'one', 'two',
  'often', 'rely', 'across', 'while', 'every', 'both', 'between', 'without',
  'below', 'above', 'under', 'upon', 'onto', 'within', 'along', 'around', 'because',
  'however', 'therefore', 'instead', 'allow', 'allows', 'using', 'used', 'make',
  'is', 'be', 'by', 'to', 'of', 'in', 'on', 'at', 'as', 'an', 'a', 'or', 'if',
  'introduces', 'initiates', 'evaluates', 'combines', 'compresses', 'embeds',
  'supports', 'locks', 'extends', 'activates', 'descends', 'traverses', 'raising'
]);

/** Common verbs, adverbs and question words. They end a noun phrase. */
const NOT_IN_NAME = new Set(
  ('how why much many less least own while because until without within during between before under against around among once here just still often never always already almost quite rather ' +
  'is be being do does did done get gets got go goes give gives given take takes took taken make makes made making let lets keep keeps kept put puts want wants need needs use uses used using ' +
  'say says said show shows showed shown see seen find finds found call calls called know knows known think become becomes became remain remains remained reach reaches reached seem seems ' +
  'measure measures measured absorb absorbs absorbed cause causes caused allow allows help helps mean means contain contains include includes require requires insert inserts provide provides ' +
  'produce produces produced increase increases reduce reduces change changes changed must should might shall cannot able like either both same another every different several various new good roughly nearly').split(' ')
);
const DIGIT_LED = /^[$€£]?\d[\d,.]*%?[a-z]{0,4}$/i;

/**
 * The most telling short phrases of a passage, best first: names, compounds and
 * figures with their unit. Each is an exact run of the original words.
 */
export function extractContextualPhrases(sentence: string, lineIndex: number, paragraphIndex: number): DetectedPhrase[] {
  const clean = sentence.trim().replace(/\s+/g, ' ');
  if (clean.length < 15) return [];
  const found: { phrase: string; score: number; metric: boolean }[] = [];
  let run: { w: string; first: boolean }[] = [];
  const flush = () => {
    // English names end in their head word, so a long run keeps its tail.
    const metricAt = run.findIndex((r) => DIGIT_LED.test(r.w));
    const part = metricAt >= 0 ? run.slice(metricAt, metricAt + 3) : run.slice(-3);
    run = [];
    const phrase = part.map((r) => r.w).join(' ');
    if (part.length < 2 || phrase.length < 8 || phrase.length > 44) return;
    const caps = part.filter((r) => !r.first && /^[A-Z]/.test(r.w)).length;
    const score = (metricAt >= 0 ? 1.6 : 0) + caps * 0.8 + (/\w-\w/.test(phrase) ? 0.7 : 0) + Math.min(1.5, phrase.length / 20) + (part[0].first ? 0 : 0.3);
    found.push({ phrase, score: 3 + score, metric: metricAt >= 0 });
  };
  let first = true;
  for (const tok of clean.split(' ')) {
    const w = tok.replace(/^[^\p{L}\p{N}$€£]+|[^\p{L}\p{N}%]+$/gu, ''), lower = w.toLowerCase();
    const inside = w && (DIGIT_LED.test(w) || (w.length >= 3 && !STOP_WORDS.has(lower) && !NOT_IN_NAME.has(lower) && !/ly$/.test(lower)));
    if (!inside || /^[("'“‘[]/.test(tok)) flush();
    if (inside) run.push({ w, first });
    first = /[.!?]["'”’)]*$/.test(tok);
    if (/[,;:.?!)"”\]]$/.test(tok)) flush();
  }
  flush();
  const seen = new Set<string>();
  return found
    .sort((a, b) => b.score - a.score)
    .filter((f) => !seen.has(f.phrase.toLowerCase()) && seen.add(f.phrase.toLowerCase()))
    .slice(0, 3)
    .map((f, i) => ({ id: `phrase-${lineIndex}-${i}`, phrase: f.phrase, lineIndex, paragraphIndex, style: f.metric ? 'cyan_box' : 'pink_highlight', category: f.metric ? 'metric_phrase' : 'thesis_phrase', score: f.score }));
}

/**
 * Validates that a token is a clean, uncorrupted word or technical metric
 */
function isCleanSalientToken(raw: string): boolean {
  const lower = raw.toLowerCase().replace(/^[%-]+|[%-]+$/g, '');
  if (lower.length < 3 || lower.length > 26) return false;
  if (STOP_WORDS.has(lower)) return false;
  if (/^(http|https|www|com|org|net|html|href|mailto|localhost|undefined|null|true|false)$/i.test(lower)) {
    return false;
  }
  // Reject tokens with excessive symbols or repeated hyphens/underscores
  if (/[-_%]{2,}/.test(lower)) return false;
  // Allow valid quantitative metrics (e.g., 60fps, 98%, 42ms, 2.5x, 72b)
  if (/^\d+(?:\.\d+)?(?:%|ms|s|x|k|m|b|gb|mb|khz|hz|fps)?$/i.test(lower)) {
    return lower.length >= 2 && /[a-z%]/i.test(lower);
  }
  // Pure alphabetic/hyphenated word must contain at least one vowel (or 'y') to avoid corrupted consonant strings
  if (!/[aeiouy]/i.test(lower)) return false;
  return true;
}

/**
 * Extracts top salient keywords from text without corrupted tokens or filler words
 */
export function extractSalientKeywords(text: string, maxKeywords = 8): SalientKeyword[] {
  if (!text || text.trim().length === 0) return [];

  const cleanedText = text.replace(/https?:\/\/[^\s]+/gi, ' ');
  const sentences = cleanedText.split(/(?<=[.?!])\s+/).filter(Boolean);
  const wordFreq: Record<string, { count: number; sentence: string; lineIndex: number }> = {};

  const tokenRegex = /\b[A-Za-z0-9][A-Za-z0-9_%-]{2,25}\b/g;
  sentences.forEach((sentence, sIdx) => {
    const matches = sentence.match(tokenRegex) || [];
    matches.forEach((token) => {
      const cleanTok = token.replace(/^[-_%]+|[-_]+$/g, '');
      const lower = cleanTok.toLowerCase();
      if (isCleanSalientToken(cleanTok) && (lower.length >= 4 || /\d/.test(lower))) {
        if (!wordFreq[lower]) {
          wordFreq[lower] = { count: 0, sentence, lineIndex: sIdx };
        }
        const metricBoost = /\d|%|\$|ms|gb|mb|khz|fps/i.test(cleanTok) ? 2 : 1;
        wordFreq[lower].count += metricBoost;
      }
    });
  });

  const entries = Object.entries(wordFreq);
  if (entries.length === 0) return [];

  entries.sort((a, b) => {
    const scoreA = a[1].count * Math.log2(a[0].length + 1);
    const scoreB = b[1].count * Math.log2(b[0].length + 1);
    return scoreB - scoreA;
  });

  return entries.slice(0, maxKeywords).map(([word, meta], idx) => {
    let category: SalientKeyword['category'] = 'concept';
    if (/\d/.test(word) || /%|\$|mb|gb|ms|sec/i.test(word)) {
      category = 'metric';
    } else if (word[0] === word[0].toUpperCase()) {
      category = 'entity';
    } else if (/(ing|ed|ize|ify|tion|sion)$/i.test(word)) {
      category = 'action';
    }

    return {
      word,
      score: meta.count,
      lineIndex: meta.lineIndex,
      contextSentence: meta.sentence,
      category,
      highlightStyle: idx % 2 === 0 ? 'cyan_box' : 'pink_highlight'
    };
  });
}

/**
 * Extracts a genuine Subject -> Relation -> Object knowledge triplet from a contextual sentence
 */
export function extractTripletFromLine(sentence: string, lineNumber: number): KnowledgeTriplet | undefined {
  const clean = sentence.trim().replace(/\s+/g, ' ');
  if (clean.length < 24) return undefined;

  const relationRegex =
    /\b(introduces|evaluates|initiates|combines|compresses|embeds|reinforces|supports|achieves|reduces|processes|demonstrates|allows|requires|sustains|builds|connects|uses|enables|improves|eliminates|accelerates|transforms|establishes)\b/i;
  const match = clean.match(relationRegex);

  if (match && match.index !== undefined) {
    const relation = match[1].toLowerCase();
    const leftRaw = clean
      .slice(0, match.index)
      .replace(/^[^a-zA-Z0-9]+/, '')
      .replace(/^(the|a|an|this|these|that|those|while|because|when|by)\s+/i, '')
      .trim();
    const rightRaw = clean
      .slice(match.index + match[0].length)
      .replace(/[.?!]+$/, '')
      .replace(/^(the|a|an)\s+/i, '')
      .trim();

    const subjectWords = leftRaw
      .split(/[,;:]/)
      .pop()
      ?.trim()
      .split(/\s+/)
      .slice(-4)
      .join(' ')
      .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9%]+$/g, '');
    const objectWords = rightRaw
      .split(/[,;:]|(?:\band\b)|(?:\bwhich\b)|(?:\bthat\b)/i)[0]
      .trim()
      .split(/\s+/)
      .slice(0, 5)
      .join(' ')
      .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9%]+$/g, '');

    if (
      subjectWords &&
      objectWords &&
      subjectWords.length >= 3 &&
      objectWords.length >= 3 &&
      subjectWords.toLowerCase() !== objectWords.toLowerCase()
    ) {
      return {
        subject: subjectWords,
        relation,
        object: objectWords,
        lineNumber,
        confidence: 0.92
      };
    }
  }

  return undefined;
}

/**
 * Analyzes paragraphs into ContextualLines with both multi-word phrases and keywords
 */
export function analyzeContextualLines(paragraphs: string[]): ContextualLine[] {
  const lines: ContextualLine[] = [];
  let globalLineIndex = 0;

  paragraphs.forEach((para, pIdx) => {
    const rawSentences = para
      .split(/(?<=[.?!])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);

    rawSentences.forEach((sent) => {
      const kws = extractSalientKeywords(sent, 3);
      const phrases = extractContextualPhrases(sent, globalLineIndex, pIdx);
      const hasMetrics = /\b\d+(?:\.\d+)?(?:%|ms|s|x|k|m|gb|mb|\$)?\b/i.test(sent) || /\$\d+/i.test(sent);
      const hasCausalMechanism =
        /\b(because|therefore|causes?|leads? to|results? in|enables?|prevents?|due to|as a result|which means|so that)\b/i.test(
          sent
        );
      const isThesis =
        (pIdx === 0 && globalLineIndex <= 1) ||
        /\b(we (show|argue|propose|find)|this (paper|article|study|guide)|introduces?|in short|the (main|key|central) (point|idea|claim|finding))\b/i.test(sent);
      const isConclusion =
        /\b(ultimately|in conclusion|in summary|overall|to conclude|takeaway)\b/i.test(sent);

      let contextType: ContextualLine['contextType'] = 'general';
      let contextReason = 'Supporting detail';
      let hasHighContext = kws.length >= 2 || phrases.length >= 1;

      if (hasMetrics) {
        contextType = 'metric_evidence';
        contextReason = 'Contains a figure';
        hasHighContext = true;
      } else if (isThesis) {
        contextType = 'thesis';
        contextReason = 'States a main claim';
        hasHighContext = true;
      } else if (hasCausalMechanism) {
        contextType = 'mechanism';
        contextReason = 'Explains a cause or mechanism';
        hasHighContext = true;
      } else if (isConclusion) {
        contextType = 'conclusion';
        contextReason = 'Sums up';
        hasHighContext = true;
      }

      const enrichedKws = kws.map((k, kIdx) => ({
        ...k,
        lineIndex: globalLineIndex,
        paragraphIndex: pIdx,
        contextSentence: sent,
        contextType,
        highlightStyle: ((globalLineIndex + kIdx) % 2 === 0 ? 'cyan_box' : 'pink_highlight') as
          | 'cyan_box'
          | 'pink_highlight'
      }));

      lines.push({
        lineIndex: globalLineIndex,
        paragraphIndex: pIdx,
        text: sent,
        hasHighContext,
        contextType,
        contextReason,
        keywords: enrichedKws,
        phrases,
        triplet: hasHighContext ? extractTripletFromLine(sent, globalLineIndex + 1) : undefined
      });

      globalLineIndex += 1;
    });
  });

  return lines;
}
