/**
 * Coordinates one page: reader intent → engine calls → spider behaviour → view
 * state. The React view renders `state` and calls methods; it decides nothing.
 */
import type { OverlookedNote, Suggestion } from '../core/api';
import { call, onEvent, stream } from '../core/rpc';
import type { PublicSettings } from '../core/settings';
import { sleep, uid } from '../core/util';
import type { ChatMessage, ChunkExplanationResult, ExplainLevel, WebSummaryResult } from '../types';
import { overlooked, type BlockAttention, type ReadingSession } from '../gaze/attention';
import type { GazeStatus } from '../gaze/types';
import { phraseRange, type DomBlock } from '../page/extract';
import { extractContextualPhrases } from '../page/textAnalysis';
import type { PageChange } from '../research/changes';
import { SpiderActor } from '../spider/actor';
import type { SpiderState } from '../spider/behavior';
import type { Box } from '../spider/navigator';
import { GazeSession, type GazeView } from './gazeSession';
import { Marker, PageModel } from './page';

export type Tab = 'summary' | 'explain' | 'ask' | 'notes' | 'attention';

export interface State {
  settings: PublicSettings | null;
  spider: SpiderState;
  menu: boolean;
  panel: boolean;
  tab: Tab;
  crawl: { done: number; total: number; paused: boolean; heading: string } | null;
  summary: WebSummaryResult | null;
  explanations: ChunkExplanationResult[];
  chat: ChatMessage[];
  streaming: string | null;
  suggestions: Suggestion[];
  nudge: Suggestion | null;
  change: PageChange | null;
  busy: string | null;
  error: string | null;
  selection: { text: string; blockId?: string; rect: { left: number; top: number; right: number; bottom: number } } | null;
  level: ExplainLevel;
  follow: boolean;
  gaze: GazeStatus;
  gazeView: GazeView | null;
  heat: boolean;
  overlooked: { items: BlockAttention[]; notes: OverlookedNote[] | null } | null;
  toast: string | null;
  find: { query: string; count: number; index: number } | null;
}

const initial = (): State => ({
  settings: null, spider: 'idle', menu: false, panel: false, tab: 'summary', crawl: null, summary: null, explanations: [], chat: [], streaming: null,
  suggestions: [], nudge: null, change: null, busy: null, error: null, selection: null, level: 'simple', follow: false,
  gaze: { phase: 'off', calibration: null }, gazeView: null, heat: false, overlooked: null, toast: null, find: null
});

export interface CompanionOptions {
  layer: HTMLElement;
  host: Element | null;
  root: () => HTMLElement | null;
  /** Where the surface's own panels are on screen. */
  panels: () => Box[];
}

export class Companion {
  state = initial();
  actor: SpiderActor | null = null;
  readonly page: PageModel;
  readonly marker = new Marker();
  gaze: GazeSession | null = null;
  private listeners = new Set<() => void>();
  private off: (() => void)[] = [];
  private crawlAbort: AbortController | null = null;
  private crawlSkip = false;
  private asking: AbortController | null = null;
  private engaged = false;
  private pointerY: number | null = null;
  private followTimer = 0;
  private followId = '';
  private toastTimer = 0;
  private focusTimer = 0;
  private findRanges: Range[] = [];
  private epoch = 0;

  constructor(private o: CompanionOptions) {
    this.page = new PageModel(o.root, { changed: () => this.pageChanged(), navigated: () => this.navigated() });
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  snapshot = () => this.state;
  private set(p: Partial<State>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  async start() {
    const settings = await call('settings.public', null);
    this.off.push(
      onEvent((e, d) => {
        if (e === 'settings') this.applySettings(d);
        else if (e === 'gaze') this.applyGaze(d);
        else if (e === 'gaze.sample') this.gaze?.sample(d);
      })
    );
    this.applySettings(settings);
    this.page.watch();
    const listen = (t: EventTarget, e: string, f: any, o?: any) => (t.addEventListener(e, f, o), this.off.push(() => t.removeEventListener(e, f, o)));
    listen(document, 'selectionchange', this.onSelection);
    listen(window, 'pointermove', (e: PointerEvent) => (this.pointerY = e.clientY), { passive: true });
    listen(window, 'keydown', this.onKey, true);
    void call('gaze.status', null).then((g) => this.applyGaze(g), () => undefined);
    const t = window.setTimeout(() => void this.quietLook(), 25_000);
    this.off.push(() => clearTimeout(t));
  }

  destroy() {
    this.off.forEach((f) => f());
    this.stopCrawl();
    this.asking?.abort();
    clearInterval(this.followTimer);
    void this.gaze?.destroy();
    this.actor?.destroy();
    this.marker.dispose();
    this.page.stop();
  }

  /** Focus on a button is left over from a click; only a text field means the reader is busy here. */
  private typing() {
    return Boolean((this.o.layer.getRootNode() as ShadowRoot).activeElement?.matches('input:not([type=range]), textarea, select'));
  }

  get siteEnabled() {
    const s = this.state.settings;
    return Boolean(s?.spider.enabled && !s.pausedSites.includes(location.hostname));
  }

  private applySettings(s: PublicSettings) {
    this.set({ settings: s });
    const opts = { speed: s.spider.speed, motion: s.spider.motion, performance: s.performance, sleepAfterMs: s.spider.sleepAfterMs };
    if (this.siteEnabled) this.showSpider();
    else if (this.actor && !this.state.panel) {
      this.actor.destroy();
      this.actor = null;
    }
    this.actor?.configure(opts);
    this.gaze?.configure(s.gaze);
  }

  private showSpider() {
    if (this.actor) return;
    const s = this.state.settings!;
    this.actor = new SpiderActor({
      layer: this.o.layer, host: this.o.host, panels: this.o.panels, onState: (spider) => this.set({ spider }),
      speed: s.spider.speed, motion: s.spider.motion, performance: s.performance, sleepAfterMs: s.spider.sleepAfterMs
    });
    const hit = this.actor.hit;
    let from: { x: number; y: number; moved: boolean } | null = null;
    hit.addEventListener('pointerdown', (e) => {
      from = { x: e.clientX, y: e.clientY, moved: false };
      hit.setPointerCapture(e.pointerId);
    });
    hit.addEventListener('pointermove', (e) => {
      if (!from) return;
      if (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
      from.moved = true;
      this.actor?.set('interacting', true);
      this.actor?.carry({ x: e.clientX, y: e.clientY });
    });
    const end = (e: PointerEvent) => {
      if (from?.moved) {
        this.actor?.place({ x: e.clientX, y: e.clientY });
        this.actor?.set('interacting', this.state.menu);
      }
    };
    hit.addEventListener('pointerup', end);
    hit.addEventListener('pointercancel', end);
    hit.addEventListener('click', () => {
      if (!from?.moved) this.toggleMenu();
      from = null;
    });
  }

  // ── Surface ──────────────────────────────────────────────────────────────

  toggleMenu(open = !this.state.menu) {
    this.set({ menu: open });
    this.actor?.set('interacting', open);
  }
  open(tab?: Tab) {
    this.showSpider();
    this.toggleMenu(false);
    this.set({ panel: true, tab: tab || this.state.tab, nudge: null });
    void this.engage();
  }
  close() {
    this.set({ panel: false, error: null });
    this.applySettings(this.state.settings!);
  }
  setTab = (tab: Tab) => this.set({ tab });
  setLevel = (level: ExplainLevel) => this.set({ level });
  dismissError = () => this.set({ error: null });
  dismissNudge = () => this.set({ nudge: null });
  dropSuggestion = (id: string) => this.set({ suggestions: this.state.suggestions.filter((s) => s.id !== id) });

  toast(t: string) {
    this.set({ toast: t });
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.set({ toast: null }), 3200);
  }

  private fail(e: any) {
    if (e?.code === 'aborted' || e?.name === 'AbortError') return;
    this.actor?.happen('warning');
    this.set({ error: e?.message || String(e), panel: true });
  }

  private async work<T>(label: string, signal: 'thinking' | 'analyzing', f: () => Promise<T>): Promise<T | null> {
    const epoch = this.epoch;
    this.set({ busy: label, error: null });
    this.actor?.set(signal, true);
    try {
      const r = await f();
      return epoch === this.epoch ? r : null; // the reader moved to another page
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
      return null;
    } finally {
      this.actor?.set(signal, false);
      if (this.state.busy === label) this.set({ busy: null });
    }
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (this.state.settings?.gaze.autoScroll && this.gaze) void this.setAutoScroll(false);
    if (this.state.menu) this.toggleMenu(false);
    else if (this.state.crawl) this.stopCrawl();
    else if (this.state.selection) this.set({ selection: null });
  };

  // ── Page lifecycle ───────────────────────────────────────────────────────

  private pageChanged() {
    this.page.refresh();
    this.gaze?.register();
    this.actor?.setText(this.page.textBoxes());
    if (this.state.panel) this.set({}); // the passage list shows page content
  }

  private navigated() {
    this.epoch++;
    this.stopCrawl();
    this.asking?.abort();
    this.marker.clear();
    this.actor?.release();
    this.engaged = false;
    const { settings, gaze, spider, panel, tab, level, follow, heat } = this.state;
    this.set({ ...initial(), settings, gaze, spider, panel, tab, level, follow, heat });
    if (this.gaze) {
      void this.gaze.destroy();
      this.gaze = null;
      this.page.refresh();
      this.applyGaze(gaze);
    }
    if (panel) void this.engage();
  }

  /** First use on this page: compare with the last visit and look for useful notes. */
  private async engage() {
    if (this.engaged) return;
    this.engaged = true;
    const s = this.state.settings, epoch = this.epoch;
    this.page.ensure();
    this.actor?.setText(this.page.textBoxes());
    if (!this.page.blocks.length) return;
    const page = this.page.snapshot();
    void call('page.visit', { page }).then(({ change }) => {
      if (change && epoch === this.epoch) {
        this.set({ change });
        this.actor?.happen('discovering');
      }
    }, () => undefined);
    if (s?.proactive.enabled && s.proactive.maxPerPage)
      void call('page.suggest', { page, limit: s.proactive.maxPerPage }).then(
        (list) => {
          if (epoch !== this.epoch || !list.length) return;
          this.set({ suggestions: list });
          this.actor?.happen(list.some((x) => x.kind === 'conflict') ? 'warning' : 'discovering');
        },
        () => undefined // suggestions are a bonus; their failure is not the reader's problem
      );
  }

  /** After a while on a page, checks memory for a link. Stays on this device. */
  private async quietLook() {
    const s = this.state.settings;
    if (this.engaged || document.hidden || !this.siteEnabled || !s?.proactive.enabled) return;
    try {
      if (!(await call('memory.count', null))) return;
      this.page.ensure();
      if (this.page.blocks.reduce((n, b) => n + b.words, 0) < 250) return;
      const [hit] = await call('page.suggest', { page: this.page.snapshot(), limit: 1, local: true });
      if (hit && !this.engaged) {
        this.set({ nudge: hit });
        this.actor?.happen(hit.kind === 'conflict' ? 'warning' : 'discovering');
      }
    } catch {
      /* optional */
    }
  }

  // ── Moving to things ─────────────────────────────────────────────────────

  private async bring(b: DomBlock, signal?: AbortSignal) {
    const r = b.el.getBoundingClientRect();
    const tall = r.height > innerHeight * 0.6;
    if (r.top < 90 || (tall ? r.top > innerHeight * 0.4 : r.bottom > innerHeight - 130)) {
      b.el.scrollIntoView({ behavior: this.actor?.reduced ? 'auto' : 'smooth', block: tall ? 'start' : 'center' });
      let last = NaN, same = 0;
      for (let i = 0; i < 40 && same < 3; i++) {
        await sleep(40, signal);
        const y = b.el.getBoundingClientRect().top;
        same = Math.abs(y - last) < 0.5 ? same + 1 : 0;
        last = y;
      }
    }
    this.actor?.setText(this.page.textBoxes());
  }

  /** Shows the reader where something is. */
  async goTo(blockId: string, phrase?: string) {
    this.page.ensure();
    const b = this.page.get(blockId);
    if (!b) return this.toast('That part of the page is no longer there.');
    this.actor?.set('highlighting', true);
    await this.bring(b);
    const range = (phrase && phraseRange(b.el, phrase)) || blockRange(b.el);
    this.marker.set('focus', [range]);
    if (this.actor) await Promise.race([this.actor.attend(() => (phrase ? lastLine(range) : this.page.rect(b.id)), { grip: Boolean(phrase) }), sleep(2500)]);
    clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => {
      this.marker.clear('focus');
      this.actor?.set('highlighting', false);
      this.actor?.release();
    }, 3500);
  }

  // ── Reading the page ─────────────────────────────────────────────────────

  async read(scope: 'visible' | 'page' = 'page') {
    if (this.state.crawl) return;
    this.toggleMenu(false);
    this.showSpider();
    this.page.refresh();
    const seen = new Set(this.page.targets().map((t) => t.id));
    let list = this.page.blocks.filter((b) => ['heading', 'paragraph', 'list', 'quote', 'table', 'code', 'image'].includes(b.kind));
    if (scope === 'visible') list = list.filter((b) => seen.has(b.id));
    const words = list.reduce((n, b) => n + b.words, 0);
    if (words < 20) return this.fail(new Error('There is no readable text here.'));
    const page = this.page.snapshot();
    if (scope === 'visible') page.blocks = page.blocks.filter((b) => seen.has(b.id));
    void this.engage();

    const ac = (this.crawlAbort = new AbortController()), epoch = this.epoch;
    this.crawlSkip = false;
    this.marker.clear();
    this.set({ crawl: { done: 0, total: list.length, paused: false, heading: page.title }, error: null, summary: null });
    // The model works while the spider walks, so the wait overlaps the reading.
    let failure: any = null;
    const summary = call('page.summarize', { page, save: this.state.settings!.memory.saveOnRead }).catch((e) => ((failure = e), null));
    this.actor?.set('exploring', true);
    try {
      await this.walk(list, ac.signal);
    } catch {
      /* stopped */
    }
    this.actor?.set('exploring', false);
    this.actor?.set('crawling', false);
    this.actor?.set('reading', false);
    if (epoch !== this.epoch) return;
    if (ac.signal.aborted && !this.crawlSkip) {
      this.actor?.release();
      return this.set({ crawl: null });
    }
    this.set({ crawl: null, busy: 'summary', panel: true, tab: 'summary' });
    this.actor?.set('analyzing', true);
    const r = await summary;
    this.actor?.set('analyzing', false);
    this.actor?.release();
    if (epoch !== this.epoch) return;
    this.set({ busy: null, summary: r });
    if (failure) this.fail(failure);
    else this.actor?.happen(this.state.settings!.memory.saveOnRead ? 'learning' : 'discovering');
  }

  private async walk(list: DomBlock[], signal: AbortSignal) {
    // Long pages: visit every heading and the densest passages, not every line.
    const budget = 45;
    const visit = list.length <= budget ? list : list.filter((b, i) => b.kind === 'heading' || list[i - 1]?.kind === 'heading' || i % Math.ceil(list.length / (budget / 2)) === 0).slice(0, budget);
    const pace = () => 1 / (this.state.settings?.spider.speed || 1);
    const pauseIfAsked = async () => {
      while (this.state.crawl?.paused) await sleep(120, signal);
    };
    for (const b of visit) {
      signal.throwIfAborted();
      await pauseIfAsked();
      if (!b.el.isConnected) continue;
      this.set({ crawl: { ...this.state.crawl!, done: list.indexOf(b) + 1, heading: b.section[b.section.length - 1] || b.text.slice(0, 80) } });
      this.actor?.set('exploring', false);
      this.actor?.set('crawling', true);
      await this.bring(b, signal);
      const phrase = b.kind === 'heading' || b.kind === 'code' || b.kind === 'table' || b.kind === 'image' ? null : extractContextualPhrases(b.text, 0, 0)[0]?.phrase;
      const range = phrase ? phraseRange(b.el, phrase) : null;
      if (range) {
        await Promise.race([this.actor?.attend(() => lastLine(range), { grip: true }), sleep(1600 * pace(), signal)]);
        this.marker.add('key', range);
      } else await Promise.race([this.actor?.attend(() => this.page.rect(b.id)), sleep(1400 * pace(), signal)]);
      this.actor?.set('crawling', false);
      this.actor?.set('reading', b.kind !== 'heading');
      await pauseIfAsked();
      // Without walking there is nothing between stops, so each one lasts longer.
      await sleep(Math.max(this.actor?.reduced ? 1100 : 0, Math.min(1100, 180 + b.words * 6) * pace()), signal);
      this.actor?.set('reading', false);
    }
  }

  pauseCrawl() {
    if (this.state.crawl) this.set({ crawl: { ...this.state.crawl, paused: !this.state.crawl.paused } });
  }
  stopCrawl() {
    this.crawlAbort?.abort();
  }
  skipToSummary() {
    this.crawlSkip = true;
    this.crawlAbort?.abort();
  }
  async setSpeed(speed: number) {
    this.applySettings(await call('settings.speed', { speed }));
  }

  // ── Explaining, asking, saving ───────────────────────────────────────────

  async explain(text: string, blockId?: string, level = this.state.level) {
    this.open('explain');
    this.set({ level, selection: null });
    const b = blockId ? this.page.get(blockId) : undefined;
    if (b) void this.actor?.attend(() => this.page.rect(b.id));
    const page = this.page.snapshot();
    const r = await this.work('explain', 'thinking', async () => {
      if (b?.kind === 'image') return call('page.explainImage', { page, blockId: b.id, image: await readImage(b.el), src: b.src, level });
      return call('page.explain', { page, text: text.slice(0, 8000), blockId, index: page.blocks.findIndex((x) => x.id === blockId), level, save: this.state.settings!.memory.saveOnRead });
    });
    this.actor?.release();
    if (!r) return;
    this.set({ explanations: [r, ...this.state.explanations.filter((e) => e.chunkText !== r.chunkText || e.level !== r.level)].slice(0, 20) });
    this.actor?.happen(r.neuronId ? 'learning' : 'discovering');
  }

  async ask(question: string, focus?: string[]) {
    if (!question.trim() || this.state.streaming !== null) return;
    this.open('ask');
    const history = this.state.chat.filter((m) => m.role !== 'system').slice(-12).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    this.set({ chat: [...this.state.chat, { id: uid('msg'), role: 'user', content: question, timestamp: Date.now() }], streaming: '', error: null });
    this.asking = new AbortController();
    const page = this.page.blocks.length ? this.page.snapshot() : null;
    const r = await this.work('ask', 'thinking', () => stream('chat.ask', { question, page, history, focus }, (t) => this.set({ streaming: t }), this.asking!.signal));
    const partial = this.state.streaming;
    if (r) this.set({ chat: [...this.state.chat, r] });
    // Keep what arrived before a stop, and say it is incomplete.
    else if (partial && this.asking.signal.aborted) this.set({ chat: [...this.state.chat, { id: uid('msg'), role: 'assistant', content: `${partial}\n\n(Stopped.)`, timestamp: Date.now() }] });
    this.set({ streaming: null });
    if (!r) return;
    if (r.trainedNeuron) this.actor?.happen('learning');
    const cited = r.citedBlocks?.find((id) => this.page.get(id));
    if (cited) this.actor?.attend(() => this.page.rect(cited)).then(() => setTimeout(() => this.actor?.release(), 4000));
    void this.saveChat();
  }
  stopAsking() {
    this.asking?.abort();
  }
  private chatId = uid('chat');
  private saveChat() {
    const first = this.state.chat.find((m) => m.role === 'user');
    return call('chats.save', { chat: { id: `${this.chatId}-${this.epoch}`, title: first?.content.slice(0, 80) || 'Conversation', url: location.href.split('#')[0], messages: this.state.chat, updatedAt: Date.now() } }).catch(() => undefined);
  }

  async save(text: string, insight?: string) {
    try {
      const r = await call('memory.add', { items: [{ text, insight, origin: 'page', source: { url: location.href.split('#')[0], title: document.title, at: Date.now() } }] });
      this.set({ selection: null });
      this.actor?.happen(r.conflicts.length ? 'warning' : 'learning');
      this.toast(r.conflicts.length ? `Saved. It may conflict with something you read: ${r.conflicts[0].note}.` : r.added.length ? 'Saved to memory' : 'Already in memory; source updated');
    } catch (e) {
      this.fail(e);
    }
  }
  async saveNote(title: string, body: string) {
    const now = Date.now();
    await call('notes.save', { note: { id: uid('note'), title, body, links: [{ title: document.title, url: location.href.split('#')[0] }], createdAt: now, updatedAt: now } }).then(() => this.toast('Note saved'), (e) => this.fail(e));
  }
  handoff(view: string) {
    this.page.ensure();
    return call('page.handoff', { page: this.page.snapshot(), view }).catch((e) => this.fail(e));
  }
  openApp = (view: string) => call('app.open', { view }).catch((e) => this.fail(e));

  // ── Selection, follow, find ──────────────────────────────────────────────

  private selTimer = 0;
  private onSelection = () => {
    clearTimeout(this.selTimer);
    this.selTimer = window.setTimeout(() => {
      const s = getSelection(), text = String(s || '').trim(), node = s?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      const own = el?.closest(`#${this.o.host?.id || 'none'}, [data-spidar-ui]`), field = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
      if (!s?.rangeCount || text.length < 3 || own || field || !this.siteEnabled) {
        if (this.state.selection) {
          this.set({ selection: null });
          this.actor?.set('following', this.state.follow);
          if (!this.state.follow) this.actor?.release();
        }
        return;
      }
      this.page.ensure();
      const range = s.getRangeAt(0).cloneRange(), r = lastLine(range);
      if (!r) return;
      const block = this.page.blocks.find((b) => b.el.contains(range.startContainer));
      this.set({ selection: { text, blockId: block?.id, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } } });
      this.actor?.set('following', true);
      void this.actor?.attend(() => lastLine(range));
    }, 220);
  };

  toggleFollow(on = !this.state.follow) {
    this.set({ follow: on });
    this.actor?.set('following', on);
    clearInterval(this.followTimer);
    this.followId = '';
    if (!on) return this.actor?.release();
    this.page.ensure();
    const step = () => {
      if (document.hidden || this.state.crawl || this.state.busy || this.state.selection) return;
      const id = this.state.gazeView?.block || this.page.focusBlock(null)?.id;
      if (!id || id === this.followId || !this.page.get(id)) return;
      this.followId = id;
      this.actor?.setText(this.page.textBoxes());
      void this.actor?.attend(() => this.page.rect(id));
    };
    this.followTimer = window.setInterval(step, 500);
    step();
  }

  find(query: string) {
    const q = query.trim();
    this.findRanges = [];
    if (q.length >= 2) {
      this.page.ensure();
      for (const b of this.page.blocks) {
        const r = b.text.toLowerCase().includes(q.toLowerCase()) && phraseRange(b.el, q);
        if (r) this.findRanges.push(r);
      }
    }
    this.marker.set('find', this.findRanges);
    this.set({ find: q ? { query, count: this.findRanges.length, index: -1 } : null });
  }
  async findNext() {
    const f = this.state.find;
    if (!f?.count) return;
    const i = (f.index + 1) % f.count, r = this.findRanges[i];
    this.set({ find: { ...f, index: i } });
    r.startContainer.parentElement?.scrollIntoView({ behavior: this.actor?.reduced ? 'auto' : 'smooth', block: 'center' });
    this.actor?.set('highlighting', true);
    await this.actor?.attend(() => lastLine(r), { grip: true });
    setTimeout(() => this.actor?.set('highlighting', false), 1500);
  }

  // ── Camera Mode ──────────────────────────────────────────────────────────

  private applyGaze(g: GazeStatus) {
    this.set({ gaze: g });
    if (g.phase === 'running' && !this.gaze && this.state.settings) {
      this.showSpider();
      this.gaze = new GazeSession(this.page, this.state.settings.gaze, g.calibration, this.o.layer, (gazeView) => this.set({ gazeView }), () => undefined);
      this.gaze.busy = () => this.state.menu || Boolean(this.state.crawl) || this.typing();
    } else if (g.phase !== 'running' && g.phase !== 'starting' && this.gaze) {
      void this.gaze.destroy();
      this.lastSession = this.gaze.tracker.session;
      this.gaze = null;
      this.set({ gazeView: null });
      if (g.phase === 'error') this.actor?.happen('warning');
    } else if (this.gaze && g.calibration) this.gaze.tracker.session.calibrationErrorPx = g.calibration.errorPx;
  }
  private lastSession: ReadingSession | null = null;
  get session(): ReadingSession | null {
    return this.gaze?.tracker.session || this.lastSession;
  }
  async camera(on: boolean) {
    // Permission can only be granted on a SPIDAR page, where the preview is too.
    if (on && !this.state.gaze.calibration) return void this.openApp('camera');
    try {
      const g = await call(on ? 'gaze.start' : 'gaze.stop', null);
      this.applyGaze(g);
      if (g.phase === 'error') this.set({ error: g.error || 'The camera could not start.' });
    } catch (e) {
      this.fail(e);
    }
  }
  setHeat = (heat: boolean) => this.set({ heat });
  /** Only for this page; the default lives in Settings. */
  setAutoScroll(on: boolean) {
    const s = this.state.settings!;
    const next = { ...s, gaze: { ...s.gaze, autoScroll: on } };
    this.set({ settings: next });
    this.gaze?.configure(next.gaze);
  }
  answer(question: string, answer: 'clear' | 'partly' | 'unclear', blockId?: string) {
    this.gaze?.tracker.answer({ question, answer, blockId, at: Date.now() });
    void this.gaze?.save(true);
  }

  async reviewAttention() {
    const s = this.session;
    if (!s) return;
    const items = overlooked(s);
    this.set({ overlooked: { items, notes: null } });
    if (!items.length || !this.state.settings!.gaze.overlookedAnalysis) return;
    const notes = await this.work('overlooked', 'analyzing', () => call('page.overlooked', { page: this.page.snapshot(), blockIds: items.map((b) => b.id) }));
    if (notes) {
      this.set({ overlooked: { items, notes } });
      this.actor?.happen('discovering');
    }
  }
}

const blockRange = (el: HTMLElement) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  return r;
};

/** Rect of a range's final line, so the feet land under the words. */
function lastLine(r: Range): Box | null {
  if (!r.startContainer.isConnected) return null;
  const all = [...r.getClientRects()].filter((x) => x.width > 1);
  if (!all.length) return null;
  const y = all[all.length - 1].top, line = all.filter((x) => Math.abs(x.top - y) < 4);
  return { left: Math.min(...line.map((x) => x.left)), right: Math.max(...line.map((x) => x.right)), top: y, bottom: Math.max(...line.map((x) => x.bottom)) };
}

/** Pixels of an on-page image, or null when its origin forbids reading them. */
async function readImage(el: HTMLElement) {
  const node = el.matches('img, canvas') ? el : el.querySelector<HTMLElement>('img, canvas');
  if (!node) return null;
  try {
    const w = (node as HTMLImageElement).naturalWidth || (node as HTMLCanvasElement).width, h = (node as HTMLImageElement).naturalHeight || (node as HTMLCanvasElement).height;
    const k = Math.min(1, 1400 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(node as CanvasImageSource, 0, 0, c.width, c.height);
    return { mediaType: 'image/jpeg', base64: c.toDataURL('image/jpeg', 0.88).split(',')[1] };
  } catch {
    return null; // the worker tries the image's address instead
  }
}
