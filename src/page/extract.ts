/**
 * DOM → structured blocks. No reasoning happens here. Element handles stay in
 * the page; everything sent elsewhere is plain data.
 */
import type { BlockKind, PageBlock, PageSnapshot } from './types';
import { squash } from '../core/util';

export interface DomBlock extends PageBlock {
  el: HTMLElement;
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'SVG', 'CANVAS', 'BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'LABEL', 'DIALOG']);
const CHROME_SELECTOR = 'nav, footer, aside, [role="navigation"], [role="contentinfo"], [role="complementary"], [role="search"], [role="dialog"], [role="alertdialog"], [aria-hidden="true"], [hidden]';
const BLOCK_CHILD = 'p, div, section, article, ul, ol, table, pre, blockquote, h1, h2, h3, h4, h5, h6, figure, main, dl';
const MAX_BLOCKS = 600;
export const HOST_ID = 'spidar-v2-root';

const ids = new WeakMap<Element, string>();
let nextId = 1;
const idOf = (el: Element) => {
  let id = ids.get(el);
  if (!id) ids.set(el, (id = `b${nextId++}`));
  return id;
};

export function isShown(el: HTMLElement): boolean {
  if (typeof (el as any).checkVisibility === 'function') {
    if (!(el as any).checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  }
  const r = el.getBoundingClientRect();
  return r.width >= 24 && r.height >= 8;
}

/** The densest text container: explicit landmarks first, then a text/link score. */
export function findMainRoot(doc: Document): HTMLElement {
  const textLen = (e: Element) => (e.textContent || '').length;
  const landmarks = [...doc.querySelectorAll<HTMLElement>('article, main, [role="main"]')].filter(isShown);
  const best = landmarks.sort((a, b) => textLen(b) - textLen(a))[0];
  const total = Math.max(1, textLen(doc.body));
  // Several sibling articles (a feed) mean their container is the content.
  if (best && textLen(best) > Math.min(600, total * 0.3)) {
    const peers = landmarks.filter((l) => l !== best && !best.contains(l) && !l.contains(best) && textLen(l) > 200);
    return peers.length ? doc.body : best;
  }
  return doc.body;
}

function kindOf(el: HTMLElement): BlockKind | null {
  const t = el.tagName;
  if (/^H[1-6]$/.test(t) || el.getAttribute('role') === 'heading') return 'heading';
  if (t === 'PRE') return 'code';
  if (t === 'TABLE') return el.querySelector('table') ? null : 'table';
  if (t === 'BLOCKQUOTE') return 'quote';
  if (t === 'VIDEO') return 'video';
  if (t === 'IMG' || t === 'PICTURE' || (t === 'FIGURE' && el.querySelector('img, svg, canvas') && !el.querySelector('pre, table'))) return 'image';
  if (t === 'LI' || t === 'DD' || t === 'DT') return el.querySelector('ul, ol, table, pre') ? null : 'list';
  if (t === 'P') return 'paragraph';
  return null;
}

/** What a reader sees. textContent would add style rules and hidden labels that sit inside the element. */
const shownText = (el: HTMLElement) => squash((el.innerText ?? el.textContent ?? '').replace(INLINE_MARK, ''));

const tableText = (el: HTMLElement) =>
  [...el.querySelectorAll('tr')]
    .slice(0, 60)
    .map((tr) => [...tr.querySelectorAll<HTMLElement>('th, td')].map((c) => shownText(c)).join(' | '))
    .filter(Boolean)
    .join('\n');

/** Footnote markers such as [12], [d] or [196]: 23 are for the page's own apparatus, not for reading. */
const MARK = /^\s*(?:\[\s*(?:\d{1,4}|[a-z]{1,2}|(?:note|nb|n|lower-alpha)\s*\d+|citation needed|[a-z ]{3,24}\?|update|when|who|which)\s*\]\s*(?::\s*[\d\s\u2013\u200d-]+)?|:\s*[\d\s\u2013\u200d,-]+)\s*$/i;
const isMark = (sup: Element) => MARK.test(sup.textContent || '');
const INLINE_MARK = /\s?\[(?:\d{1,4}|[a-z]|(?:note|nb)\s\d+|citation needed)\](?::\s?\d+(?:[\u2013-]\d+)?)?/gi;

function proseText(el: HTMLElement): string {
  const text = el.innerText ?? el.textContent ?? '';
  const marks = [...el.querySelectorAll('sup')].filter(isMark);
  if (!marks.length) return squash(text);
  return squash(text.replace(INLINE_MARK, '').replace(/\u200d?:\s\d+(?:[\u2013-]\d+)?(?=\s|$)/g, '')).replace(/\s+([,.;:])/g, '$1');
}

/** Lists of sources and the boxes around them. They match many questions and answer none. */
const APPARATUS = '.reflist, .references, .refbegin, .mw-references-wrap, .navbox, .hatnote, .mw-editsection, .sistersitebox, .metadata, .ambox, .toc, #toc, .noprint, [role="doc-endnotes"], [role="doc-bibliography"], [role="note"]';
const BACK_MATTER = /^(?:references|notes(?: and references)?|footnotes|citations|sources|bibliography|works cited|further reading|external links|see also|literature|related articles|references and notes)$/i;

const readText = (el: HTMLElement, kind: BlockKind): string => {
  if (kind === 'table') return tableText(el);
  if (kind === 'code') return (el.innerText || el.textContent || '').trim().slice(0, 6000);
  if (kind === 'image') {
    const img = el.matches('img') ? (el as HTMLImageElement) : el.querySelector('img');
    return squash([img?.alt, el.querySelector<HTMLElement>('figcaption')?.innerText, img?.title].filter(Boolean).join('. '));
  }
  if (kind === 'video') return squash(el.getAttribute('aria-label') || el.getAttribute('title') || '');
  return proseText(el);
};

export function extractBlocks(root: HTMLElement): DomBlock[] {
  const out: DomBlock[] = [];
  const seen = new Set<string>();
  const path: { level: number; text: string }[] = [];

  /** Level of the back-matter heading being skipped, such as References. */
  let skip: number | null = null;

  const push = (el: HTMLElement, kind: BlockKind) => {
    const text = readText(el, kind);
    const min = { heading: 2, paragraph: 20, list: 20, quote: 20, code: 10, table: 10, image: 0, video: 0, nav: 1, form: 1, other: 20 }[kind];
    if (text.length < min || !isShown(el)) return;
    let src: string | undefined;
    if (kind === 'image') {
      const img = el.matches('img') ? (el as HTMLImageElement) : el.querySelector('img');
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 80) return; // icons and spacers
      src = img?.currentSrc || img?.src || undefined;
    }
    const key = `${kind}:${text.slice(0, 200).toLowerCase()}`;
    if (text && seen.has(key)) return;
    seen.add(key);
    let level: number | undefined;
    if (kind === 'heading') {
      level = Number(el.tagName[1]) || Number(el.getAttribute('aria-level')) || 2;
      while (path.length && path[path.length - 1].level >= level) path.pop();
    }
    if (kind === 'heading') skip = BACK_MATTER.test(text.replace(/\s*\[edit\]$/i, '')) ? level! : skip !== null && level! <= skip ? null : skip;
    if (skip !== null) return;
    out.push({ id: idOf(el), kind, text, level, section: path.map((p) => p.text), src, words: text ? text.split(/\s+/).length : 0, el });
    if (kind === 'heading') path.push({ level: level!, text: text.slice(0, 120) });
  };

  const walk = (el: HTMLElement) => {
    if (out.length >= MAX_BLOCKS || SKIP.has(el.tagName.toUpperCase()) || el.id === HOST_ID) return;
    if (el !== root && (el.matches(CHROME_SELECTOR) || el.matches(APPARATUS))) return;
    if (el !== root && el.tagName === 'HEADER' && !el.closest('article, main')) return;
    if (el.isContentEditable) return;
    const kind = kindOf(el);
    if (kind) return push(el, kind);
    // <div>text</div> pages: treat a leaf container with real prose as a paragraph.
    const direct = [...el.childNodes].reduce((n, c) => n + (c.nodeType === 3 ? (c.nodeValue || '').trim().length : 0), 0);
    if (direct >= 40 && !el.querySelector(BLOCK_CHILD)) return push(el, 'paragraph');
    const kids = (el.shadowRoot ? [...el.shadowRoot.children] : []).concat([...el.children]);
    for (const c of kids) if (c instanceof HTMLElement) walk(c);
  };
  walk(root);
  return out;
}

export const strip = ({ el: _el, ...b }: DomBlock): PageBlock => b;

export function snapshot(doc: Document, blocks: DomBlock[]): PageSnapshot {
  return {
    url: doc.location.href.split('#')[0],
    title: squash(doc.title) || doc.location.hostname,
    description: squash(doc.querySelector<HTMLMetaElement>('meta[name="description"], meta[property="og:description"]')?.content || '').slice(0, 400),
    lang: doc.documentElement.lang || '',
    blocks: blocks.map(strip),
    selection: squash(String(doc.defaultView?.getSelection() || '')).slice(0, 4000),
    capturedAt: Date.now()
  };
}

/** Client rect of a phrase inside an element, spanning inline markup. */
export function phraseRange(root: HTMLElement, phrase: string): Range | null {
  const target = squash(phrase).toLowerCase();
  if (target.length < 2) return null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, (n) => {
    const sup = n.parentElement?.closest('sup');
    return sup && root.contains(sup) && isMark(sup) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
  });
  let text = '';
  const map: { node: Text; offset: number }[] = [];
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const v = n.nodeValue || '';
    for (let i = 0; i < v.length; i++) {
      const c = /\s/.test(v[i]) ? ' ' : v[i].toLowerCase();
      if (c === ' ' && (text === '' || text.endsWith(' '))) continue;
      text += c;
      map.push({ node: n, offset: i });
      if (c.length > 1) for (let k = 1; k < c.length; k++) map.push({ node: n, offset: i });
    }
    if (text.length > 20_000) break;
  }
  const at = text.indexOf(target);
  if (at < 0) return null;
  const a = map[at], b = map[at + target.length - 1];
  const r = root.ownerDocument.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset + 1);
  return r;
}
