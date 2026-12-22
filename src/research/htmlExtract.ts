/**
 * HTML → blocks without a DOM (service workers have none). A forgiving
 * tokenizer, enough for reading text; it never executes or renders anything.
 */
import type { BlockKind, PageBlock } from '../page/types';

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', deg: '°', euro: '€', pound: '£', middot: '·', bull: '•', times: '×', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ccedil: 'ç', ntilde: 'ñ' };

export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e] ?? NAMED[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
  });

const attrs = (s: string) => {
  const o: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) o[m[1].toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? '');
  return o;
};

const RAW = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'textarea', 'select', 'button', 'object']);
const CHROME = new Set(['nav', 'footer', 'aside', 'form', 'dialog']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'track', 'param']);
const BLOCK: Record<string, BlockKind> = { p: 'paragraph', li: 'list', dd: 'list', dt: 'list', blockquote: 'quote', pre: 'code', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', figcaption: 'paragraph' };
const BREAKS = new Set(['div', 'section', 'article', 'main', 'ul', 'ol', 'dl', 'table', 'header', 'figure', 'body', 'td', 'th']);

export interface HtmlPage {
  title: string;
  description: string;
  lang: string;
  canonical: string;
  blocks: PageBlock[];
  links: { href: string; text: string; nofollow: boolean; inBody: boolean }[];
  noindex: boolean;
  nofollow: boolean;
  /** The publisher marks this page as not free to read. */
  paywalled: boolean;
}

export function extractHtml(html: string): HtmlPage {
  const out: HtmlPage = { title: '', description: '', lang: '', canonical: '', blocks: [], links: [], noindex: false, nofollow: false, paywalled: false };
  out.paywalled = /"isAccessibleForFree"\s*:\s*"?false/i.test(html);
  const hasMain = /<(main|article)[\s>]/i.test(html);
  let text = '', linked = 0, kind: BlockKind = 'other', level = 0, skip = 0, main = 0, row: string[] | null = null, table: string[] | null = null;
  let link: { href: string; text: string; nofollow: boolean; inBody: boolean } | null = null;
  const chromeStack: string[] = [], path: { level: number; text: string }[] = [], seen = new Set<string>();

  const flush = () => {
    const t = (kind === 'code' ? text.trim() : text.replace(/\s+/g, ' ').trim()).slice(0, 6000);
    const k = kind === 'other' ? 'paragraph' : kind;
    const mostlyLinks = linked > t.length * 0.5 && t.length < 300;
    text = '';
    linked = 0;
    kind = 'other';
    if (skip || (hasMain && !main) || t.length < (k === 'heading' ? 2 : 20)) return;
    if (mostlyLinks && (k === 'paragraph' || k === 'list')) return; // link lists and “read more” lines
    if (k !== 'heading' && !/[.!?:;。]|\d/.test(t) && t.split(' ').length < 6) return; // menu crumbs
    const key = k + t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (k === 'heading') while (path.length && path[path.length - 1].level >= level) path.pop();
    out.blocks.push({ id: `b${out.blocks.length + 1}`, kind: k, text: t, level: k === 'heading' ? level : undefined, section: path.map((p) => p.text), words: t.split(/\s+/).length });
    if (k === 'heading') path.push({ level, text: t.slice(0, 120) });
  };

  const re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?\]\]>|<!?(\/?)([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|([^<]+|<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined) {
      if (skip) continue;
      const t = decode(m[4]);
      if (row) {
        if (row.length) row[row.length - 1] += t;
      }
      else text += t;
      if (link) (link.text += t), (linked += t.length);
      continue;
    }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase(), closing = m[1] === '/';
    if (RAW.has(tag) && !closing && !/\/\s*$/.test(m[3])) {
      const end = new RegExp(`</${tag}\\s*>`, 'ig');
      end.lastIndex = re.lastIndex;
      const e = end.exec(html);
      re.lastIndex = e ? end.lastIndex : html.length;
      text += ' ';
      continue;
    }
    if (tag === 'title' && !closing && !out.title) {
      const e = html.toLowerCase().indexOf('</title', re.lastIndex);
      if (e > 0) {
        out.title = decode(html.slice(re.lastIndex, e)).replace(/\s+/g, ' ').trim();
        re.lastIndex = e;
      }
      continue;
    }
    const a = closing ? {} : attrs(m[3]);
    if (tag === 'html' && a.lang) out.lang = a.lang;
    if (tag === 'meta') {
      const n = (a.name || a.property || '').toLowerCase();
      if (/^(description|og:description)$/.test(n)) out.description ||= (a.content || '').slice(0, 400);
      if (n === 'robots' || n === 'spidar') {
        out.noindex ||= /noindex|none/i.test(a.content || '');
        out.nofollow ||= /nofollow|none/i.test(a.content || '');
      }
      continue;
    }
    if (tag === 'link' && /canonical/i.test(a.rel || '')) out.canonical = a.href || '';
    if (tag === 'main' || tag === 'article') {
      flush();
      main = Math.max(0, main + (closing ? -1 : 1));
      continue;
    }
    const isChrome = CHROME.has(tag) || /^(navigation|contentinfo|complementary|search|dialog)$/.test(a.role || '') || a['aria-hidden'] === 'true' || 'hidden' in a;
    if (!closing && isChrome && !VOID.has(tag)) {
      flush();
      chromeStack.push(tag);
      skip = 1;
      // Track nesting of the same tag so the right close ends the region.
    } else if (!closing && skip && chromeStack[chromeStack.length - 1] === tag) chromeStack.push(tag);
    else if (closing && chromeStack[chromeStack.length - 1] === tag) {
      chromeStack.pop();
      skip = chromeStack.length ? 1 : 0;
      text = '';
    }
    if (tag === 'a') {
      if (!closing && a.href) link = { href: a.href, text: '', nofollow: /nofollow|sponsored|ugc/i.test(a.rel || ''), inBody: !skip && (!hasMain || main > 0) };
      else if (closing && link) {
        out.links.push({ ...link, text: link.text.replace(/\s+/g, ' ').trim() });
        link = null;
      }
      continue;
    }
    if (skip) continue;
    if (tag === 'table') {
      flush();
      if (!closing) table = [];
      else if (table) {
        if (row) table.push(row.map((c) => c.replace(/\s+/g, ' ').trim()).join(' | '));
        const t = table.filter(Boolean).join('\n');
        table = null;
        row = null;
        if (t.includes('|') && (!hasMain || main)) out.blocks.push({ id: `b${out.blocks.length + 1}`, kind: 'table', text: t.slice(0, 6000), section: path.map((p) => p.text), words: t.split(/\s+/).length });
      }
    } else if (table) {
      if (tag === 'tr') {
        if (row) table.push(row.map((c) => c.replace(/\s+/g, ' ').trim()).join(' | '));
        row = closing ? null : [];
      } else if ((tag === 'td' || tag === 'th') && !closing && row) row.push('');
    } else if (BLOCK[tag]) {
      flush();
      if (!closing) {
        kind = BLOCK[tag];
        level = kind === 'heading' ? Number(tag[1]) : 0;
      }
    } else if (BREAKS.has(tag)) flush();
    else if (tag === 'br') text += kind === 'code' ? '\n' : ' ';
    else if (tag === 'img' && a.alt && a.alt.length > 15) out.blocks.push({ id: `b${out.blocks.length + 1}`, kind: 'image', text: decode(a.alt).slice(0, 400), src: a.src, section: path.map((p) => p.text), words: a.alt.split(' ').length });
  }
  flush();
  return out;
}
