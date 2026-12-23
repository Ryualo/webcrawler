/**
 * Coordinates one page: reader intent → engine calls → spider behaviour → view
 * state. The React view renders `state` and calls methods; it decides nothing.
 */
import { followEyes, pace } from '../gaze/autoscroll';
import type { Suggestion } from '../core/api';
import { call, onEvent, stream } from '../core/rpc';
import type { PublicSettings } from '../core/settings';
import { sleep, uid } from '../core/util';
import type { ChatMessage, ChunkExplanationResult, ExplainLevel, WebSummaryResult } from '../types';
import type { ReadingSession } from '../gaze/attention';
import { Coverage, missed, readable, verdicts, type MissedReport } from '../gaze/coverage';
import type { GazeStatus } from '../gaze/types';
import { phraseRange, type DomBlock } from '../page/extract';
import type { PageSnapshot } from '../page/types';
import type { PageChange } from '../research/changes';
import { SpiderActor } from '../spider/actor';
import type { SpiderState } from '../spider/behavior';
import type { Box } from '../spider/navigator';
import { BUILT_IN, type DeviceStatus } from '../device/models';
import { ON_DEVICE } from '../ai/onDevice';
import { keyPoints } from '../page/keypoints';
import type { HeatMode } from '../ui/heat';
import { GazeSession, type GazeView } from './gazeSession';
import { Marker, PageModel } from './page';

export type Tab = 'summary' | 'explain' | 'ask' | 'notes' | 'attention';

export interface State {
  settings: PublicSettings | null;
  spider: SpiderState;
  menu: boolean;
  panel: boolean;
  tab: Tab;
  crawl: { done: number; total: number; paused: boolean; heading: string; missed?: boolean } | null;
  summary: WebSummaryResult | null;
  explanations: ChunkExplanationResult[];
  /** An explanation being written. */
  explaining: { text: string; blockId?: string; so: string } | null;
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
  /** Auto-scroll, on this page only: with the eyes, or at reading pace without the camera. */
  scroll: { eyes: boolean; paused: boolean; why: 'moving' | 'rest' | 'hold' | 'away' | 'lost' | 'camera' } | null;
  gaze: GazeStatus;
  gazeView: GazeView | null;
  heat: HeatMode;
  /** An earlier session opened from the app, shown on its page. */
  shown: ReadingSession | null;
  device: DeviceStatus | null;
  /** Question to answer again once a model is ready. */
  waiting: string | null;
  /** What the reader probably passed without reading. */
  missed: MissedReport | null;
  toast: string | null;
  find: { query: string; count: number; index: number } | null;
}

const initial = (): State => ({
  settings: null, spider: 'idle', menu: false, panel: false, tab: 'summary', crawl: null, summary: null, explanations: [], explaining: null, chat: [], streaming: null,
  suggestions: [], nudge: null, change: null, busy: null, error: null, selection: null, level: 'simple', follow: false, scroll: null,
  gaze: { phase: 'off', calibration: null }, gazeView: null, heat: 'off', shown: null, device: null, waiting: null, missed: null, toast: null, find: null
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
  private coverage = new Coverage();
  private known = new Set<string>();
  private lastInput = Date.now();
  private summing: AbortController | null = null;
  private writing: AbortController | null = null;

  constructor(private o: CompanionOptions) {
    this.page = new PageModel(o.root, { changed: () => this.pageChanged(), navigated: () => this.navigated(), active: () => Boolean(this.state.panel || this.gaze || this.state.follow || this.state.scroll || this.state.crawl || this.state.heat !== 'off') });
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
        else if (e === 'device') this.deviceEvent(d);
      })
    );
    this.applySettings(settings);
    this.page.watch();
    const listen = (t: EventTarget, e: string, f: any, o?: any) => (t.addEventListener(e, f, o), this.off.push(() => t.removeEventListener(e, f, o)));
    listen(document, 'selectionchange', this.onSelection);
    listen(window, 'pointermove', (e: PointerEvent) => (this.pointerY = e.clientY), { passive: true });
    listen(window, 'keydown', this.onKey, true);
    for (const e of ['scroll', 'wheel', 'pointermove', 'pointerdown', 'keydown', 'touchmove']) listen(window, e, () => (this.lastInput = Date.now()), { passive: true, capture: true });
    this.watchReading();
    void call('gaze.status', null).then((g) => this.applyGaze(g), () => undefined);
    const t = window.setTimeout(() => void this.quietLook(), 25_000);
    this.off.push(() => clearTimeout(t));
  }

  destroy() {
    this.off.forEach((f) => f());
    this.toggleScroll(false);
    this.stopCrawl();
    this.asking?.abort();
    this.summing?.abort();
    this.writing?.abort();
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
    this.set({ panel: true, nudge: null });
    this.setTab(tab || this.state.tab);
    void this.engage();
  }
  close() {
    this.set({ panel: false, error: null });
    this.applySettings(this.state.settings!);
  }
  setTab = (tab: Tab) => {
    this.set({ tab });
    if (['ask', 'summary', 'explain'].includes(tab) && !this.state.settings?.aiConfigured) void this.refreshDevice();
    if (tab === 'attention') this.updateMissed();
  };
  /** Choosing a level explains right away: the last passage again, or else the one being read. */
  setLevel = (level: ExplainLevel) => {
    this.set({ level });
    const now = this.state.explaining || (this.state.explanations[0] && { text: this.state.explanations[0].chunkText, blockId: this.state.explanations[0].blockId });
    if (!now) return void this.explainOnScreen();
    const done = this.state.explanations.find((e) => e.chunkText === now.text && e.level === level);
    if (!done) return void this.explain(now.text, now.blockId, level);
    this.writing?.abort();
    this.set({ explanations: [done, ...this.state.explanations.filter((e) => e !== done)] });
  };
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
    if (this.state.menu) this.toggleMenu(false);
    else if (this.state.scroll) this.toggleScroll(false);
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
    this.toggleScroll(false);
    this.stopCrawl();
    this.asking?.abort();
    this.summing?.abort();
    this.writing?.abort();
    this.coverage = new Coverage();
    this.known.clear();
    this.marker.clear();
    this.actor?.release();
    this.engaged = false;
    const { settings, gaze, spider, panel, tab, level, follow, heat, device } = this.state;
    this.actor?.say(null);
    this.set({ ...initial(), settings, gaze, spider, panel, tab, level, follow, heat, device });
    this.lastSession = null;
    if (follow) this.toggleFollow(true);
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
    this.actor?.say('It’s here');
    clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => {
      this.marker.clear('focus');
      this.actor?.say(null);
      this.actor?.set('highlighting', false);
      this.actor?.release();
    }, 3500);
  }

  // ── Reading the page ─────────────────────────────────────────────────────

  async read(scope: 'visible' | 'page' = 'page') {
    if (this.state.crawl) return;
    this.toggleScroll(false);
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
    const stops = this.route(page, list);
    this.set({ crawl: { done: 0, total: stops.length, paused: false, heading: page.title }, error: null, summary: null });
    // The summary is written while the spider walks, so the wait overlaps the reading.
    const summary = this.summarize(page);
    this.actor?.set('exploring', true);
    try {
      await this.walk(stops, ac.signal);
    } catch {
      /* stopped */
    }
    for (const x of ['exploring', 'crawling', 'reading'] as const) this.actor?.set(x, false);
    this.actor?.say(null);
    if (epoch !== this.epoch) return;
    if (ac.signal.aborted && !this.crawlSkip) {
      this.summing?.abort();
      this.actor?.release();
      return this.set({ crawl: null });
    }
    this.set({ crawl: null, panel: true, tab: 'summary' });
    if (!this.state.settings?.aiConfigured) void this.refreshDevice();
    this.actor?.release();
    await summary;
  }

  /** Writes the summary and shows each sentence as soon as it is there. */
  private async summarize(page: PageSnapshot) {
    this.summing?.abort();
    const ac = (this.summing = new AbortController()), epoch = this.epoch, save = this.state.settings!.memory.saveOnRead;
    const mine = () => epoch === this.epoch && this.summing === ac;
    this.set({ busy: 'summary', error: null });
    this.actor?.set('analyzing', true);
    try {
      const summary = await stream('page.summarize', { page, save }, (t) => mine() && this.set({ summary: JSON.parse(t) }), ac.signal);
      if (!mine()) return;
      this.set({ summary });
      this.actor?.happen(save ? 'learning' : 'discovering');
    } catch (e) {
      if (mine()) this.fail(e);
    } finally {
      if (this.summing === ac) {
        this.summing = null;
        this.actor?.set('analyzing', false);
        if (this.state.busy === 'summary') this.set({ busy: null });
      }
    }
  }

  /** The spider goes through what was passed too quickly, in page order. */
  async walkMissed() {
    this.updateMissed();
    const list = this.state.missed?.sections.slice(0, 8) || [];
    if (this.state.crawl || !list.length) return;
    this.toggleMenu(false);
    this.showSpider();
    const order = new Map(this.page.blocks.map((b, i) => [b.id, i]));
    const stops = list.map((m) => ({ b: this.page.get(m.blockId)!, text: m.quote })).filter((x) => x.b).sort((x, y) => order.get(x.b.id)! - order.get(y.b.id)!);
    const ac = (this.crawlAbort = new AbortController()), epoch = this.epoch;
    this.marker.clear();
    this.set({ crawl: { done: 0, total: stops.length, paused: false, heading: 'What you may have missed', missed: true }, panel: false, error: null });
    this.actor?.set('exploring', true);
    await this.walk(stops, ac.signal, 'You may have missed this', 2600).catch(() => undefined);
    for (const x of ['exploring', 'crawling', 'reading'] as const) this.actor?.set(x, false);
    this.actor?.say(null);
    if (epoch !== this.epoch) return;
    this.actor?.release();
    this.set({ crawl: null, panel: true, tab: 'attention' });
  }

  /** Where the walk stops: every sentence worth remembering, and the headings that lead there. */
  private route(page: PageSnapshot, list: DomBlock[]): { b: DomBlock; text?: string }[] {
    const ids = new Set(list.map((b) => b.id)), points = keyPoints(page.blocks.filter((b) => ids.has(b.id)), page.title, 11);
    const stops: { b: DomBlock; text?: string }[] = [];
    const add = (b: DomBlock | undefined, text?: string) => b && !stops.some((x) => x.b === b && x.text === text) && stops.push({ b, text });
    for (const p of points) {
      const i = list.findIndex((b) => b.id === p.blockId);
      let h = i;
      while (h > 0 && list[h].kind !== 'heading') h--;
      if (list[h]?.kind === 'heading' && list[h].level! <= 2 && stops.length < 16) add(list[h]);
      add(list[i], p.text);
    }
    return stops.length ? stops : list.slice(0, 12).map((b) => ({ b }));
  }

  private async walk(stops: { b: DomBlock; text?: string }[], signal: AbortSignal, caption = 'Key point', stay = 750) {
    const pace = () => 1 / (this.state.settings?.spider.speed || 1);
    const pauseIfAsked = async () => {
      while (this.state.crawl?.paused) await sleep(120, signal);
    };
    for (const [i, { b, text }] of stops.entries()) {
      signal.throwIfAborted();
      await pauseIfAsked();
      if (!b.el.isConnected) continue;
      const where = b.kind === 'heading' ? b.text : b.section[b.section.length - 1] || this.page.blocks[0]?.text || '';
      this.set({ crawl: { ...this.state.crawl!, done: i + 1, heading: where.slice(0, 80) } });
      this.actor?.say(b.kind === 'heading' ? `Next: ${b.text.slice(0, 48)}` : null);
      this.actor?.set('exploring', false);
      this.actor?.set('crawling', true);
      const range = text ? phraseRange(b.el, text) : null;
      await this.bring(b, signal);
      if (range) {
        await Promise.race([this.actor?.attend(() => lastLine(range), { grip: true }), sleep(4500 * pace(), signal)]);
        this.marker.add('key', range);
        this.actor?.say(caption);
      } else await Promise.race([this.actor?.attend(() => this.page.rect(b.id)), sleep(4500 * pace(), signal)]);
      this.actor?.set('crawling', false);
      this.actor?.set('reading', Boolean(range));
      await pauseIfAsked();
      // Without walking there is nothing between stops, so each one lasts longer.
      await sleep(Math.max(this.actor?.reduced ? 1100 : 0, (range ? stay : 260) * pace()), signal);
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
    this.writing?.abort();
    const ac = (this.writing = new AbortController()), epoch = this.epoch;
    const mine = () => epoch === this.epoch && this.writing === ac;
    if (!this.state.panel || this.state.tab !== 'explain') this.open('explain');
    this.set({ level, selection: null, explaining: { text, blockId, so: '' }, error: null });
    const b = blockId ? this.page.get(blockId) : undefined;
    if (b) void this.actor?.attend(() => this.page.rect(b.id));
    const page = this.page.snapshot();
    this.actor?.set('thinking', true);
    try {
      const r =
        b?.kind === 'image'
          ? await call('page.explainImage', { page, blockId: b.id, image: await readImage(b.el), src: b.src, level })
          : await stream('page.explain', { page, text: text.slice(0, 8000), blockId, index: page.blocks.findIndex((x) => x.id === blockId), level, save: this.state.settings!.memory.saveOnRead }, (so) => mine() && this.set({ explaining: { text, blockId, so } }), ac.signal);
      if (!mine()) return;
      this.set({ explanations: [r, ...this.state.explanations.filter((e) => e.chunkText !== r.chunkText || e.level !== r.level)].slice(0, 20) });
      this.actor?.happen(r.neuronId ? 'learning' : 'discovering');
    } catch (e) {
      if (mine()) this.fail(e);
    } finally {
      if (this.writing === ac) {
        this.writing = null;
        this.actor?.set('thinking', false);
        this.actor?.release();
        this.set({ explaining: null });
      }
    }
  }
  stopExplaining = () => {
    this.writing?.abort();
    this.set({ explaining: null });
  };
  /** Explains the passage in the middle of the screen. */
  explainOnScreen() {
    this.page.ensure();
    const at = this.gaze?.where();
    const b = this.page.focusBlock(at ? at.y : null, (x) => x.words > 12 && ['paragraph', 'list', 'quote', 'code'].includes(x.kind));
    if (b) return this.explain(b.text, b.id);
    this.toast('Scroll to some text first, or select it.');
  }

  async ask(question: string, focus?: string[], again = false) {
    if (!question.trim() || this.state.streaming !== null) return;
    this.open('ask');
    const before = this.state.chat, epoch = this.epoch;
    // Answering again replaces the quotes shown while no model was ready.
    const chat = again ? before.slice(0, before.map((m) => m.role).lastIndexOf('user') + 1) : [...before, { id: uid('msg'), role: 'user' as const, content: question, timestamp: Date.now() }];
    const history = chat.slice(0, -1).filter((m) => m.role !== 'system').slice(-12).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    this.set({ chat, streaming: '', error: null, waiting: null });
    if (!this.state.settings?.aiConfigured) await this.findModel(question);
    if (epoch !== this.epoch) return;
    const ac = (this.asking = new AbortController());
    const page = this.page.ensure().length ? this.page.snapshot() : null;
    this.actor?.say('Looking for the answer');
    const r = await this.work('ask', 'thinking', () => stream('chat.ask', { question, page, history, focus }, (t) => this.set({ streaming: t }), ac.signal));
    if (epoch !== this.epoch) return;
    const partial = this.state.streaming;
    if (r) this.set({ chat: [...this.state.chat, r] });
    // Keep what arrived before a stop, and say it is incomplete.
    else if (partial && ac.signal.aborted) this.set({ chat: [...this.state.chat, { id: uid('msg'), role: 'assistant', content: `${partial}\n\n(Stopped.)`, timestamp: Date.now() }] });
    this.set({ streaming: null });
    this.actor?.say(null);
    if (!r) return;
    if (r.trainedNeuron) this.actor?.happen('learning');
    const cited = r.citedBlocks?.map((id) => this.page.get(id)).find(Boolean);
    if (cited) await this.goTo(cited.id);
    void this.saveChat();
  }

  // ── Free models on this computer ─────────────────────────────────────────

  /** Uses Chrome's own model if it is there. Otherwise the panel offers a download and the question waits. */
  private async findModel(question: string) {
    try {
      const device = await call('device.status', null);
      this.set({ device });
      if (device.builtIn === 'ready') await call('device.use', { id: BUILT_IN });
      const settings = await call('settings.public', null);
      this.applySettings(settings);
      if (!settings.aiConfigured) this.set({ waiting: question });
    } catch {
      /* the page's own sentences still answer */
    }
  }
  async refreshDevice() {
    await call('device.status', null).then((device) => this.set({ device }), () => undefined);
  }
  async download(id: string) {
    await call('device.download', { id }).then((device) => this.set({ device }), (e) => this.fail(e));
  }
  async cancelDownload(id: string) {
    await call('device.cancel', { id }).then((device) => this.set({ device }), (e) => this.fail(e));
  }
  private deviceEvent(m: DeviceStatus['models'][0]) {
    const d = this.state.device;
    if (d) this.set({ device: { ...d, models: d.models.map((x) => (x.id === m.id ? m : x)) } });
    if (m.phase !== 'ready') return;
    const q = this.state.waiting;
    void call('settings.public', null).then((s) => {
      this.applySettings(s);
      if (!s.aiConfigured) return;
      if (q && this.state.waiting === q) void this.ask(q, undefined, true);
      // Quotes were all there was without a model. Now it can be put in simple words.
      if (this.state.panel && this.state.summary?.generatedBy === ON_DEVICE && !this.summing) void this.summarize(this.page.snapshot());
    }, () => undefined);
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

  private scrollRaf = 0;
  private lastHand = 0;
  private hand = (e: Event) => {
    if (e.type !== 'keydown' || !['Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) this.lastHand = Date.now();
  };
  /** The camera was started for scrolling, so it stops with it. */
  private lent = false;
  /** Moves the page with the reader's eyes. Their own input always comes first; then it carries on from there. */
  toggleScroll(on = !this.state.scroll) {
    if (on === Boolean(this.state.scroll)) return;
    cancelAnimationFrame(this.scrollRaf);
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    if (!on) {
      for (const e of events) removeEventListener(e, this.hand, true);
      this.set({ scroll: null });
      if (this.lent) void this.camera(false);
      this.lent = false;
      return;
    }
    if (this.state.crawl) this.stopCrawl();
    this.page.ensure();
    const el = this.page.scroller(), end = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    if (end()) return this.toast(el.scrollHeight > el.clientHeight + 4 ? 'You are at the end of the page.' : 'This page is too short to scroll.');
    for (const e of events) addEventListener(e, this.hand, { passive: true, capture: true });
    this.lastHand = 0;
    this.set({ scroll: { eyes: true, paused: false, why: this.gaze ? 'rest' : 'camera' } });
    this.lendCamera();
    let last = 0, carry = 0, speed = 0, looked = 0, goal = 0;
    const tick = (now: number) => {
      this.scrollRaf = requestAnimationFrame(tick);
      const s = this.state.scroll!, dt = last ? Math.min(0.1, (now - last) / 1000) : 0, a = document.activeElement as HTMLElement | null;
      last = now;
      const busy = document.hidden || this.state.menu || this.typing() || !getSelection()?.isCollapsed || Date.now() - this.lastHand < (s.eyes ? this.state.settings!.gaze.resumeDelayMs : 1500) || Boolean(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
      if (now - looked > (s.eyes ? 60 : 400)) {
        looked = now;
        if (s.eyes) {
          const at = this.gaze?.where(), word = this.gaze?.known();
          goal = at ? followEyes((word?.y ?? at.y) / innerHeight, Boolean(word), innerHeight) : 0;
          const why = !this.gaze ? 'camera' : busy ? 'hold' : at === false ? 'away' : !at ? 'lost' : goal > 0 ? 'moving' : 'rest';
          if (why !== s.why) this.set({ scroll: { ...s, why } });
        } else {
          goal = pace(this.page.targets(), innerHeight, this.state.settings!.gaze.paceWpm);
          if ((busy ? 'hold' : 'moving') !== s.why) this.set({ scroll: { ...s, why: busy ? 'hold' : 'moving' } });
        }
        if (end() && !busy) {
          this.toggleScroll(false);
          return this.toast('That was the end of the page.');
        }
      }
      if (s.paused || busy) return void ((speed = 0), (carry = 0));
      speed += (goal - speed) * Math.min(1, dt * (goal < speed ? 6 : 2)); // eases in, and stops sooner than it starts
      carry += speed * dt;
      const px = Math.floor(carry);
      carry -= px;
      if (px) el.scrollTo({ top: el.scrollTop + px, behavior: 'instant' });
    };
    this.scrollRaf = requestAnimationFrame(tick);
  }
  private lendCamera() {
    if (this.gaze || this.state.gaze.phase === 'starting') return;
    this.lent = true;
    void this.camera(true);
  }
  /** Eyes, or a steady pace for when there is no camera. */
  scrollBy(eyes: boolean) {
    const s = this.state.scroll;
    if (!s) return;
    this.lastHand = 0;
    this.set({ scroll: { ...s, eyes, paused: false, why: eyes ? 'camera' : 'moving' }, error: null });
    if (eyes) this.lendCamera();
    else if (this.lent) {
      this.lent = false;
      void this.camera(false);
    }
  }
  pauseScroll() {
    const s = this.state.scroll;
    if (s) this.set({ scroll: { ...s, paused: !s.paused } });
    this.lastHand = 0;
  }
  async setPace(wpm: number) {
    this.lastHand = 0;
    this.applySettings(await call('settings.pace', { wpm }));
  }

  toggleFollow(on = !this.state.follow) {
    this.set({ follow: on });
    if (on) this.showSpider();
    this.actor?.set('following', on);
    clearInterval(this.followTimer);
    this.followId = '';
    if (!on) {
      this.actor?.accompany(null);
      return this.actor?.release();
    }
    this.actor?.unpin();
    this.page.ensure();
    let candidate = '', since = 0;
    const step = () => {
      if (document.hidden || this.state.crawl || this.state.busy || this.state.selection) return;
      const id = this.state.gazeView?.block || this.page.focusBlock(null)?.id;
      if (!id || !this.page.get(id)) return;
      if (id !== candidate) (candidate = id), (since = Date.now());
      // Passing over a paragraph is not reading it: wait until the reader stays.
      if (id === this.followId || (this.followId && Date.now() - since < 900)) return;
      this.followId = id;
      this.actor?.setText(this.page.textBoxes());
      this.actor?.accompany(() => this.page.rect(id));
    };
    this.followTimer = window.setInterval(step, 400);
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
      this.gaze = new GazeSession(this.page, this.state.settings.gaze, g.calibration, this.o.layer, this.marker, this.onGaze, () => undefined);
      this.gaze.readMs = (id) => this.coverage.seen.get(id)?.readMs;
    } else if (g.phase !== 'running' && g.phase !== 'starting' && this.gaze) {
      void this.gaze.destroy();
      this.lastSession = this.gaze.tracker.session;
      this.gaze = null;
      this.set({ gazeView: null });
      if (g.phase === 'error') this.actor?.happen('warning');
    } else if (this.gaze && g.calibration) this.gaze.tracker.session.calibrationErrorPx = g.calibration.errorPx;
  }
  private gazeAt = 0;
  /** Estimates come many times a second. The panel only needs a few, and drawing all of them made slow computers stutter. */
  private onGaze = (v: GazeView) => {
    const p = this.state.gazeView, now = Date.now();
    if (p && p.note === v.note && p.rough === v.rough && (p.span === null) === (v.span === null) && now - this.gazeAt < 500) return;
    this.gazeAt = now;
    this.set({ gazeView: v });
  };
  /** Whether the shadow tree may be looked into: only in tests. */
  get open_() {
    return Boolean(this.o.host?.shadowRoot);
  }
  private lastSession: ReadingSession | null = null;
  get session(): ReadingSession | null {
    return this.gaze?.tracker.session || this.lastSession;
  }
  /** What the heatmap draws: a session opened from the app, or this visit's own. */
  get drawn(): ReadingSession | null {
    return this.state.shown || this.session;
  }
  showSession(s: ReadingSession) {
    if (!s?.heat || s.url !== location.href.split('#')[0]) return false;
    this.set({ shown: s, heat: 'heat', panel: false });
    return true;
  }
  async camera(on: boolean) {
    try {
      const g = await call(on ? 'gaze.start' : 'gaze.stop', null);
      this.applyGaze(g);
      // Permission can only be given on a SPIDAR page, where the preview is too.
      if (g.phase === 'error' && /not allowed/i.test(g.error || '')) void this.openApp('camera');
      else if (g.phase === 'error') this.set({ error: g.error || 'The camera could not start.' });
    } catch (e) {
      this.fail(e);
    }
  }
  setHeat = (heat: HeatMode) => this.set({ heat, ...(heat === 'off' ? { shown: null } : {}) });
  answer(question: string, answer: 'clear' | 'partly' | 'unclear', blockId?: string) {
    this.gaze?.tracker.answer({ question, answer, blockId, at: Date.now() });
    void this.gaze?.save(true);
  }

  // ── What was read and what was missed ────────────────────────────────────

  /** Keeps time per passage while the page is in use. It stays in this tab unless a camera session is saved. */
  private watchReading() {
    let last = 0, since = 0, wait = 2500, fresh = 0;
    const look = () => requestIdleCallback(() => this.page.ensure(), { timeout: 2000 });
    const step = () => {
      const now = Date.now(), dt = Math.min(1000, now - last);
      last = now;
      // The spider scrolls the page while it walks; that is not the reader reading.
      if (document.hidden || !this.siteEnabled || this.state.crawl || this.state.menu) return;
      if (!this.page.blocks.length) {
        // Look at a page only once someone has stayed on it for a moment.
        since ||= now;
        if (now - since < wait) return;
        since = 0;
        wait = Math.min(60_000, wait * 2); // a page without text is not worth looking at again and again
        return void look();
      }
      if (this.page.stale && now - fresh > 10_000) {
        fresh = now;
        look();
      }
      const at = this.gaze?.where();
      if (at === false || (!at && now - this.lastInput > 60_000)) return;
      this.coverage.tick(dt, this.page.targets(), { w: innerWidth, h: innerHeight }, at);
    };
    const t = window.setInterval(step, 500), u = window.setInterval(() => !document.hidden && this.state.panel && this.state.tab === 'attention' && this.updateMissed(), 3000);
    this.off.push(() => (clearInterval(t), clearInterval(u)));
  }
  private onScreen = () => new Set(this.page.targets().map((t) => t.id));
  updateMissed() {
    this.page.ensure();
    this.set({ missed: missed({ title: document.title.split(/\s[-–—|]\s/)[0], blocks: this.page.blocks }, (id) => this.coverage.seen.get(id), this.onScreen(), this.known) });
  }
  /** The reader says they know a section, so it is no longer listed. */
  dropMissed(ids: string[]) {
    ids.forEach((id) => this.known.add(id));
    this.updateMissed();
  }
  /** Passages on screen with their state, for drawing beside the text. */
  marks() {
    const v = verdicts(this.page.blocks, (id) => this.coverage.seen.get(id), this.onScreen());
    return this.page.targets().filter((t) => readable(t)).map((t) => ({ rect: t.rect, state: this.known.has(t.id) ? ('read' as const) : v.get(t.id) || 'ahead' }));
  }
  readingTime = (id: string) => this.coverage.seen.get(id);
  /** Measured reading time, for tests and the panel. */
  get readingTotal() {
    return this.coverage.total;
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
