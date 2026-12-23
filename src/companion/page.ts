/** The live page: its blocks, where they are now, and when they change. */
import type { Target } from '../gaze/attention';
import type { PageSnapshot } from '../page/types';
import { extractBlocks, findMainRoot, HOST_ID, isShown, snapshot, type DomBlock } from '../page/extract';
import type { TextBlock, WordBox } from '../gaze/reader';
import type { Box } from '../spider/navigator';

export class PageModel {
  blocks: DomBlock[] = [];
  private byId = new Map<string, DomBlock>();
  private extra: { id: string; kind: 'nav' | 'form'; title: string; el: HTMLElement }[] = [];
  private mo: MutationObserver | null = null;
  private timer = 0;
  private poll = 0;
  private url = location.href.split('#')[0];
  private targetsAt = 0;
  private cached: Target[] = [];
  /** The page changed since it was last read. */
  stale = false;

  constructor(private root: () => HTMLElement | null, private on: { changed: () => void; navigated: () => void; /** Whether anything on screen needs changes at once. */ active: () => boolean }) {}

  watch() {
    this.mo = new MutationObserver((ms) => {
      if (ms.every((m) => (m.target as Element).id === HOST_ID || (m.target.parentElement?.closest?.(`#${HOST_ID}`) ?? null))) return;
      this.targetsAt = 0;
      // Busy pages mutate constantly; wait for a lull, but not forever.
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        this.stale = true;
        if (this.blocks.length && this.on.active()) this.on.changed();
      }, 900);
    });
    this.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    addEventListener('popstate', this.checkUrl);
    // Isolated worlds cannot see pushState, so compare the address instead.
    this.poll = window.setInterval(this.checkUrl, 800);
  }

  stop() {
    this.mo?.disconnect();
    clearTimeout(this.timer);
    clearInterval(this.poll);
    removeEventListener('popstate', this.checkUrl);
  }

  private checkUrl = () => {
    const now = location.href.split('#')[0];
    if (now === this.url) return;
    this.url = now;
    this.blocks = [];
    this.byId.clear();
    setTimeout(() => this.on.navigated(), 350); // let the app render the new view
  };

  refresh(): DomBlock[] {
    const root = this.root() || findMainRoot(document);
    let blocks = extractBlocks(root);
    // A landmark may hold a teaser while the text lives elsewhere.
    if (root !== document.body && !this.root() && blocks.reduce((n, b) => n + b.words, 0) < 80) blocks = extractBlocks(document.body);
    this.stale = false;
    this.blocks = blocks;
    this.byId = new Map(blocks.map((b) => [b.id, b]));
    this.laid.clear();
    this.extra = [...document.querySelectorAll<HTMLElement>('nav, [role="navigation"], header, footer, form')]
      .filter((e) => !e.closest(`#${HOST_ID}`) && isShown(e) && !blocks.some((b) => e.contains(b.el)))
      .slice(0, 20)
      .map((el, i) => ({ id: `x${i}`, kind: el.tagName === 'FORM' ? ('form' as const) : ('nav' as const), title: el.getAttribute('aria-label') || (el.tagName === 'FORM' ? 'Form' : 'Navigation'), el }));
    this.targetsAt = 0;
    return blocks;
  }

  ensure() {
    if (this.stale || !this.blocks.length || this.blocks.some((b, i) => i < 5 && !b.el.isConnected)) this.refresh();
    return this.blocks;
  }

  get = (id: string) => this.byId.get(id);
  extras = () => this.extra.map((e) => ({ id: e.id, kind: e.kind, text: e.title, words: 0 }));

  snapshot(): PageSnapshot {
    this.ensure();
    return snapshot(document, this.blocks);
  }

  rect(id: string): Box | null {
    const b = this.byId.get(id);
    if (!b?.el.isConnected) return null;
    const r = b.el.getBoundingClientRect();
    return r.width ? r : null;
  }

  /** On-screen blocks. Geometry is reused for 200 ms. */
  targets(): Target[] {
    const now = performance.now();
    if (now - this.targetsAt < 200) return this.cached;
    this.targetsAt = now;
    const out: Target[] = [];
    const add = (b: { id: string; kind: Target['kind']; text: string; words: number; el: HTMLElement }) => {
      const r = b.el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && r.width) out.push({ id: b.id, kind: b.kind, title: b.text, words: b.words, rect: r });
    };
    this.blocks.forEach(add);
    this.extra.forEach((e) => add({ ...e, text: e.title, words: 0 }));
    return (this.cached = out);
  }

  textBoxes = (): Box[] => this.targets().filter((t) => t.kind !== 'nav' && t.kind !== 'form').map((t) => t.rect);

  private laid = new Map<string, { w: number; h: number; at: { node: Text; from: number; to: number }[]; box: WordBox[] }>();

  /** Every word of the prose on screen, where it is right now. Positions inside a passage are kept until its size changes. */
  words(): TextBlock[] {
    const out: TextBlock[] = [];
    let count = 0;
    for (const t of this.targets()) {
      const b = this.byId.get(t.id);
      if (!b || !['paragraph', 'heading', 'list', 'quote', 'table', 'code'].includes(b.kind) || count > 1200) continue;
      const r = b.el.getBoundingClientRect();
      let l = this.laid.get(b.id);
      if (!l || Math.abs(l.w - r.width) > 1 || Math.abs(l.h - r.height) > 1 || !l.at[0]?.node.isConnected) this.laid.set(b.id, (l = this.lay(b.el, r)));
      if (!l.box.length) continue;
      count += l.box.length;
      out.push({ id: b.id, words: l.box.map((w) => ({ x: w.x + r.left, y: w.y + r.top, w: w.w, h: w.h })) });
    }
    return out;
  }
  private lay(el: HTMLElement, r: DOMRect) {
    const at: { node: Text; from: number; to: number }[] = [], box: WordBox[] = [], range = document.createRange(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n && at.length < 900; n = walk.nextNode() as Text | null) {
      if (n.parentElement?.closest('script, style, noscript')) continue;
      // Scripts without spaces are taken a few letters at a time.
      for (const m of (n.nodeValue || '').matchAll(/[^\s]{1,24}/g)) {
        range.setStart(n, m.index!);
        range.setEnd(n, m.index! + m[0].length);
        const q = range.getClientRects()[0];
        if (!q || q.width < 1 || q.height < 4) continue;
        at.push({ node: n, from: m.index!, to: m.index! + m[0].length });
        box.push({ x: q.left - r.left, y: q.top - r.top, w: q.width, h: q.height });
      }
    }
    return { w: r.width, h: r.height, at, box };
  }
  /** The words themselves, passage by passage. */
  stretch(from: { id: string; i: number }, to: { id: string; i: number }): Range[] {
    const a = this.blocks.findIndex((b) => b.id === from.id), z = this.blocks.findIndex((b) => b.id === to.id), out: Range[] = [];
    for (let k = a; k >= 0 && k <= z; k++) {
      const l = this.laid.get(this.blocks[k].id), s = l?.at[k === a ? from.i : 0], e = l?.at[Math.min(k === z ? to.i : 1e9, (l?.at.length || 1) - 1)];
      if (!s?.node.isConnected || !e?.node.isConnected) continue;
      try {
        const r = document.createRange();
        r.setStart(s.node, s.from);
        r.setEnd(e.node, e.to);
        out.push(r);
      } catch { /* the text changed underneath; it is laid out again next time */ }
    }
    return out;
  }

  /** What actually scrolls: the window, or the app's inner pane. */
  scroller(): Element {
    for (let e = this.blocks[Math.floor(this.blocks.length / 2)]?.el.parentElement; e && e !== document.body; e = e.parentElement) {
      if (e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    }
    return document.scrollingElement || document.documentElement;
  }

  /** The block a reader is most likely on without gaze: a third of the way down. */
  focusBlock(pointerY: number | null, fits: (b: DomBlock) => boolean = (b) => b.kind !== 'heading'): DomBlock | null {
    const y = pointerY ?? innerHeight * 0.36;
    let best: DomBlock | null = null, d = Infinity;
    for (const t of this.targets()) {
      const b = this.byId.get(t.id);
      if (!b || !fits(b)) continue;
      const k = Math.max(t.rect.top - y, 0, y - t.rect.bottom);
      if (k < d) (best = b), (d = k);
    }
    return best;
  }
}

/** Marks text through the CSS Highlight API: no page elements are added or moved. */
export class Marker {
  private sheet: CSSStyleSheet | null = null;
  private sets = new Map<string, any>();
  private supported = typeof (globalThis as any).Highlight === 'function' && 'highlights' in CSS;

  private ensure() {
    if (this.sheet || !this.supported) return;
    this.sheet = new CSSStyleSheet();
    this.sheet.replaceSync(
      '::highlight(spidar-key){background-color:rgba(108,199,240,.26)}::highlight(spidar-focus){background-color:rgba(108,199,240,.42)}::highlight(spidar-near){background-color:rgba(108,199,240,.13)}::highlight(spidar-word){background-color:rgba(108,199,240,.3);text-decoration:underline 2px #3fa9dc}::highlight(spidar-find){background-color:rgba(240,180,100,.4)}'
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
  }
  set(name: 'key' | 'focus' | 'find' | 'word' | 'near', ranges: Range[]) {
    if (!this.supported) return;
    this.ensure();
    const H = (globalThis as any).Highlight, all = (CSS as any).highlights;
    const h = new H(...ranges);
    h.priority = name === 'word' || name === 'near' ? 3 : name === 'focus' ? 2 : 1;
    this.sets.set(name, h);
    all.set(`spidar-${name}`, h);
  }
  add(name: 'key', range: Range) {
    const h = this.sets.get(name);
    if (h) h.add(range);
    else this.set(name, [range]);
  }
  clear(name?: 'key' | 'focus' | 'find' | 'word' | 'near') {
    if (!this.supported) return;
    for (const n of name ? [name] : [...this.sets.keys()]) {
      (CSS as any).highlights.delete(`spidar-${n}`);
      this.sets.delete(n);
    }
  }
  dispose() {
    this.clear();
    if (this.sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== this.sheet);
    this.sheet = null;
  }
}
