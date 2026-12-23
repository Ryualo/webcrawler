/** Checks a small model's wording against the text it was given. */

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").replace(/(\d)[,\s](?=\d{3}\b)/g, '$1');

/** Numbers, and names in the middle of a sentence, that the source never mentions. */
export function unsupported(text: string, source: string): string[] {
  const src = plain(source), words = new Set(src.match(/[\p{L}\p{N}.]+/gu)?.map((w) => w.replace(/\.+$/, '')) || []);
  const out: string[] = [];
  for (const m of text.matchAll(/\d+(?:[.,\s]\d{3})*(?:\.\d+)?/g)) {
    const n = plain(m[0]).replace(/[.,\s]+$/, '');
    if (!new RegExp(`(?<![\\d.])${n.replace(/\./g, '\\.')}(?![\\d]|\\.\\d)`).test(src)) out.push(m[0].trim());
  }
  for (const m of text.matchAll(/(?<=[\p{Ll}\p{N},;:)]\s)(?:\p{Lu}[\p{L}'’-]{2,})/gu)) {
    const w = plain(m[0]).replace(/'s$/, '');
    // Accept word forms: Burma for Burmese, Britain for British.
    if (!words.has(w) && ![...words].some((x) => x.length > 3 && (x.startsWith(w.slice(0, Math.max(4, w.length - 3))) || w.startsWith(x.slice(0, Math.max(4, x.length - 2)))))) out.push(m[0]);
  }
  // A name put together from two others: "Union of Burma" and "Republic of the Union of Myanmar" are both real, their mix is not.
  for (const m of text.matchAll(/\p{Lu}[\p{L}'’-]+(?: (?:of|the|and|de|la))* \p{Lu}[\p{L}'’-]+(?:(?: (?:of|the|de|la))* \p{Lu}[\p{L}'’-]+)*/gu)) {
    const w = plain(m[0]).replace(/'s$/, '');
    if (m.index === 0 || src.includes(w)) continue;
    if (/ (?:of|the) /.test(w)) out.push(m[0]);
  }
  // "70 percent of" is not "70 percent stronger than": a comparison by percentage has to be in the source as one.
  for (const m of text.matchAll(/(\d[\d.,]*)\s?(?:%|percent|per cent)\s+(?:more|less|fewer|\p{L}{2,}er)\b/giu)) {
    const n = plain(m[1]).replace(/\./g, '\\.');
    if (!new RegExp(`(?<![\\d.])${n}\\s?(?:%|percent|per cent)\\s+(?:more|less|fewer|\\p{L}{2,}er)\\b|(?:increase|decrease|rise|rose|grew|grow|fell|fall|drop|declin|contract|reduc|up|down|by)\\p{L}*(?: \\S+){0,3} ${n}\\s?(?:%|percent|per cent)`, 'iu').test(src)) out.push(m[0]);
  }
  return [...new Set(out)];
}

const NOT = /\b(?:not|never|no|without|neither|nor|isn't|wasn't|didn't|doesn't|cannot|can't)\b/i;

/** Where a small model started to repeat itself, or -1. Everything before that point is worth keeping. */
export function loopStart(text: string): number {
  const seen = new Set<string>();
  for (const m of text.matchAll(/[^.!?\n]+[.!?]+(?=\s)/g)) {
    const s = plain(m[0]).replace(/\[[\d, ]*\]/g, '').replace(/\W+/g, ' ').trim();
    if (s.length < 20) continue;
    if (seen.has(s)) return m.index;
    seen.add(s);
  }
  // The same words over and over without ever ending a sentence.
  const tail = text.slice(-30);
  if (tail.length < 30) return -1;
  const at = [];
  for (let i = text.indexOf(tail); i >= 0; i = text.indexOf(tail, i + 1)) at.push(i);
  return at.length > 2 ? at[0] + tail.length : -1;
}

const COMPARED = 'strong|weak|dens|tough|light|heavi|short|long|larg|small|bigg|high|low|fast|slow|quick|old|young|rich|poor|hott|cold|warm|cheap|hard|soft|thick|thinn|wid|deep|great|saf|bett|wors';
/** "Denser", "stronger than": small models get these backwards, so the source has to compare that way too. */
const compared = (text: string, source: string) => {
  const src = plain(source), t = plain(text);
  return [...t.matchAll(new RegExp(`\\b(${COMPARED})er?\\b(?<=er|worse)`, 'gu')), ...t.matchAll(/\b(?!oth|rath|wheth|eith|neith|ov|und|aft)(\p{L}{2,})er(?=(?: \p{L}+){0,2} than\b)/gu)].every((m) => new RegExp(`\\b${m[1]}(?:er?|est|t)\\b`, 'u').test(src));
};

/** True when nothing in the text goes beyond its source, as far as wording can show. */
export const supported = (text: string, source: string) => !unsupported(text, source).length && compared(text, source) && (NOT.test(text) ? NOT.test(source) : true);
