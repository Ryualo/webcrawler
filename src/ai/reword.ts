/**
 * Lets a small model put a page in simple words. Such a model mixes facts up
 * when it condenses a whole page, but one passage at a time it stays faithful.
 * Each sentence is still checked against its passage before anyone sees it.
 */
import type { PageBlock } from '../page/types';
import type { ExplainLevel } from '../types';
import { keyPoints, sentences } from '../page/keypoints';
import { terms } from '../page/context';
import { supported } from './grounding';

export const POINT = 'You tell a friend what a passage from a web page says. Answer with one short, simple sentence in your own words, using everyday words. Keep names, numbers and dates exactly as written. Do not copy phrases from the passage. Do not add anything that is not in it.';
export const ABOUT = 'You tell a friend what a web page is about. Answer with two short, simple sentences in your own words, using everyday words. Say what the subject is and why it is notable. Keep names and numbers exactly as written. Do not add anything that is not in the text.';
export const AGAIN = ' Your last answer was too long, copied the text or changed a fact. This time give only the most important fact, in fewer and simpler words.';
export const CHECK = 'You check facts. Read the passage, then the claim. Answer "yes" if everything in the claim agrees with the passage. Answer "no" if any part is wrong, reversed or not in the passage. Answer with one word.';
export const claim = (passage: string, said: string) => `Passage: ${passage}\n\nClaim: ${said}\n\nDoes the passage say this? Answer yes or no.`;

/** Small models like to say that "the passage explains that". The reader knows. */
export const withoutPreamble = (s: string) => {
  const t = s.trim().replace(/^["“]|["”]$/g, '').replace(/\*\*/g, '').replace(/^(?:the|this) (?:passage|text|page|article|section|web ?page|paragraph)(?: also)? (?:(?:says|states|explains|describes|tells us|tells|notes|mentions|shows|reports) that\b|(?:says|states)(?! (?:how|why|what|when|where|who|whether)\b)[,:]?)\s+/i, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
/** Share of a sentence that is lifted from the source in runs of six words. */
export function copied(text: string, source: string): number {
  const t = words(text), src = ` ${words(source).join(' ')} `, n = t.length - 5;
  if (n < 1) return 0;
  let hit = 0;
  for (let i = 0; i < n; i++) if (src.includes(` ${t.slice(i, i + 6).join(' ')} `)) hit++;
  return hit / n;
}

/** The sentence and what stands around it, short enough to read quickly. */
export function around(text: string, quote: string, max = 700): string {
  if (text.length <= max) return text;
  const ss = sentences(text), i = Math.max(0, ss.findIndex((s) => s === quote || s.includes(quote)));
  let a = i, b = i, size = ss[i]?.length || 0;
  for (;;) {
    if (b + 1 < ss.length && size + ss[b + 1].length <= max) size += ss[++b].length;
    else if (a > 0 && size + ss[a - 1].length <= max) size += ss[--a].length;
    else break;
  }
  return ss.slice(a, b + 1).join(' ') || text.slice(0, max);
}

/** Copying and length both make a sentence harder than it should be. */
const heavy = (t: string, source: string) => copied(t, source) + Math.max(0, words(t).length - 26) / 25;

/**
 * Asks up to twice and keeps the simpler answer. `agrees` lets the model read
 * its sentence back against the passage, which catches what names and numbers
 * cannot: who did what to whom. Null when neither try holds up.
 */
export async function reword(run: (system: string, again: boolean) => Promise<string>, system: string, source: string, agrees: (said: string) => Promise<boolean> = async () => true): Promise<string | null> {
  let best: { t: string; c: number } | null = null;
  for (const extra of ['', AGAIN]) {
    const t = withoutPreamble(await run(system + extra, Boolean(extra)));
    if (t.length < 15 || !supported(t, source)) continue;
    const c = heavy(t, source);
    if (copied(t, source) >= 0.8 || (best && c >= best.c) || !(await agrees(t))) continue;
    best = { t, c };
    if (c <= 0.45) break;
  }
  return best?.t ?? null;
}

export const EXPLAIN: Record<ExplainLevel, { how: string; max: number }> = {
  simple: { how: 'Explain it to a 12-year-old in 2 to 4 short sentences with everyday words.', max: 170 },
  detailed: { how: 'Explain it fully in one or two paragraphs: what it says, how the parts connect, and what each difficult idea in it means.', max: 330 },
  technical: { how: 'In at most 100 words, explain it precisely for a student of the subject: name the correct terms from the passage and say what each one means here. Write one plain paragraph without headings.', max: 230 },
  steps: { how: 'Explain it as a numbered list of 3 to 5 short steps, in the order things happen.', max: 260 },
  example: { how: 'Compare what happens in it to something from daily life, such as a shop, a school or a family, in 2 or 3 short sentences. Start with "Imagine". End with a sentence that starts with "In the same way,".', max: 170 }
};

const PAGE_WORDS = new Set(['page', 'webpage', 'web', 'article', 'site', 'website', 'text', 'post', 'story', 'document', 'content', 'topic', 'subject', 'summary', 'summarise', 'summarize', 'summarization', 'sum', 'tldr', 'tl', 'dr', 'gist', 'overview', 'recap', 'main', 'key', 'point', 'idea', 'takeaway', 'message', 'talk', 'talking', 'describe', 'read', 'reading', 'know', 'learn', 'give', 'show', 'say', 'saying', 'cover', 'whole', 'entire', 'brief', 'briefly', 'short', 'shortly', 'quick', 'quickly', 'simple', 'simply', 'word', 'sentence', 'paragraph', 'please', 'hi', 'hello', 'hey', 'everything', 'something', 'basically', 'generally', 'general', 'thing', 'important', 'need', 'want', 'help', 'understand', 'open', 'current', 'currently', 'looking', 'look', 'whats', 'let', 'lets', 'im', 'wanna', 'gimme', 'info', 'information', 'five', 'three']);

/** "Tell me about this page", "tldr", "what is this?": nothing in it to search for, because it means the page itself. */
export function aboutPage(question: string, title = ''): boolean {
  const left = terms(question.replace(/['’]/g, ' ')).filter((w) => !PAGE_WORDS.has(w));
  if (!left.length) return true;
  // "Tell me about Myanmar" on the page called Myanmar.
  const subject = new Set(terms(title.split(/\s[-–—|]\s/)[0]));
  return subject.size > 0 && left.every((w) => subject.has(w)) && /^\s*(?:tell|explain|describe|summari[sz]e|what(?:['’]?s| is| are)|who(?:['’]?s| is| was)|give|about)\b/i.test(question) && !/\b(?:when|where|why|how|which)\b/i.test(question);
}

/** The page in a few of its own sentences: how it opens, then the strongest of each part. */
export function overview(blocks: PageBlock[], title: string, n = 8): { text: string; id: string; section: string }[] {
  const lead = blocks.find((b) => b.kind === 'paragraph' && b.words > 12) || blocks.find((b) => b.words > 12 && b.kind !== 'heading' && b.kind !== 'table');
  const out = lead ? [{ text: sentences(lead.text).slice(0, 2).join(' ').slice(0, 420) || lead.text.slice(0, 420), id: lead.id, section: '' }] : [];
  for (const p of keyPoints(blocks, title, n)) if (p.blockId !== lead?.id && out.length < n) out.push({ text: p.text.slice(0, 320), id: p.blockId, section: p.section });
  return out;
}
