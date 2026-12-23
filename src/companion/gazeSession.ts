/** One page's reading session while Camera Mode runs. Drawing uses real estimates only. */
import { AttentionTracker, expectedMs, type BlockAttention } from '../gaze/attention';
import { AutoScroll, type ScrollDecision } from '../gaze/autoscroll';
import type { CalibrationReport, GazeSample } from '../gaze/types';
import { ViewportMap } from '../gaze/viewport';
import type { GazeSettings } from '../core/settings';
import { call } from '../core/rpc';
import { uid } from '../core/util';
import type { PageModel } from './page';

export interface GazeView {
  face: boolean;
  confidence: number;
  note?: GazeSample['note'] | 'off-page';
  /** Tracking without calibration. */
  rough: boolean;
  /** Typical miss in pixels, and whether it was measured or is only assumed. */
  errorPx: number;
  measured: boolean;
  /** When the camera last sent anything. */
  at: number;
  block: string | null;
  scroll: ScrollDecision['why'];
}

export class GazeSession {
  readonly map = new ViewportMap();
  tracker: AttentionTracker;
  private auto = new AutoScroll();
  private lastManual = 0;
  private lastSample: { t: number; x: number; y: number } | null = null;
  private dwell: { id: string; since: number } | null = null;
  private raf = 0;
  private rafAt = 0;
  private carry = 0;
  private savedAt = Date.now();
  private saver: number;
  private cursor: HTMLElement | null = null;
  private view: GazeView = { face: false, confidence: 0, block: null, scroll: 'off', rough: !this.report, errorPx: this.report?.errorPx ?? 300, measured: Boolean(this.report), at: 0 };
  busy = () => false;
  /** Reading time per passage, kept by the companion whether or not the camera runs. */
  readMs: (id: string) => number | undefined = () => undefined;

  constructor(private page: PageModel, private s: GazeSettings, private report: CalibrationReport | null, private layer: HTMLElement, private onView: (v: GazeView) => void, private onBlock: (b: BlockAttention) => void) {
    page.ensure();
    this.tracker = new AttentionTracker({ id: uid('read'), url: location.href.split('#')[0], title: document.title, now: Date.now(), errorPx: report?.errorPx ?? null, pageWidth: document.documentElement.scrollWidth }, s);
    this.register();
    addEventListener('pointermove', this.map.learn, { passive: true });
    addEventListener('pointerdown', this.onPointer, { passive: true, capture: true });
    addEventListener('focus', this.onFocus);
    this.onFocus();
    for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) addEventListener(e, this.manual, { passive: true, capture: true });
    this.saver = window.setInterval(() => void this.save(), 15_000);
    document.addEventListener('visibilitychange', this.onHide);
    this.raf = requestAnimationFrame(this.tick);
  }

  register() {
    this.tracker.register([...this.page.blocks, ...this.page.extras()]);
  }

  configure(s: GazeSettings) {
    this.s = s;
    this.tracker.setOptions(s);
    if (!s.showCursor) {
      this.cursor?.remove();
      this.cursor = null;
    }
    if (s.autoScroll && !this.raf) this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearInterval(this.saver);
    removeEventListener('pointermove', this.map.learn);
    removeEventListener('pointerdown', this.onPointer, true);
    removeEventListener('focus', this.onFocus);
    for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) removeEventListener(e, this.manual, true);
    document.removeEventListener('visibilitychange', this.onHide);
    this.cursor?.remove();
    return this.save(true);
  }

  /** Where the reader looks right now. Null when the camera cannot tell, false when it sees them looking elsewhere. */
  where(): { x: number; y: number; errorPx: number } | null | false {
    if (['turned-away', 'outside', 'off-page', 'unfocused'].includes(this.view.note || '') && Date.now() - this.view.at < 1500) return false;
    const l = this.lastSample;
    return l && Date.now() - l.t < 700 ? { x: l.x, y: l.y, errorPx: this.view.errorPx } : null;
  }

  private screenBox = () => ({ w: screen.width, h: screen.height, left: (screen as any).availLeft || 0, top: (screen as any).availTop || 0 });
  private onFocus = () => void call('gaze.hint', { screen: this.screenBox() }).catch(() => undefined);
  /** People look at what they press, which tells the tracker how far off it is. */
  private onPointer = (e: PointerEvent) => {
    this.map.learn(e);
    if (e.isTrusted && e.button === 0) void call('gaze.hint', { screen: this.screenBox(), x: e.screenX, y: e.screenY, t: Date.now() }).catch(() => undefined);
  };

  private onHide = () => {
    if (document.hidden) void this.save(true);
  };
  private manual = (e: Event) => {
    // SPIDAR's own arrow keys and clicks count too: any input means the reader is in charge.
    if (e.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) return;
    this.lastManual = Date.now();
  };

  async save(force = false) {
    const s = this.tracker.session;
    this.layout();
    if (s.trackedMs < 3000 || (!force && s.endedAt <= this.savedAt)) return;
    this.savedAt = s.endedAt;
    await call('sessions.save', { session: s }).catch(() => undefined);
  }

  /** Where the passages are, so the session can be drawn without the page. */
  private layout() {
    const s = this.tracker.session, sc = document.scrollingElement!;
    s.pageHeight = sc.scrollHeight;
    s.heat.width = sc.scrollWidth;
    for (const b of s.blocks) {
      b.readMs = this.readMs(b.id);
      const r = this.page.rect(b.id);
      if (r) b.box = [r.left + sc.scrollLeft, r.top + sc.scrollTop, r.right - r.left, r.bottom - r.top].map(Math.round) as [number, number, number, number];
    }
  }

  sample(g: GazeSample) {
    if (document.hidden) return;
    if (!document.hasFocus()) {
      if (this.view.note !== 'unfocused') this.onView((this.view = { ...this.view, at: Date.now(), confidence: 0, block: null, note: 'unfocused' }));
      return;
    }
    const err = g.errorPx ?? this.view.errorPx, ses = this.tracker.session;
    ses.calibrationErrorPx = err;
    if (g.x !== null) ses.rough = Boolean(g.rough);
    const raw = g.x === null || g.y === null ? null : this.map.toViewport(g.x, g.y);
    // Just past the edge, by less than the usual miss, most likely means the edge itself.
    // Further out is the toolbar or another window, which is not attention to this page.
    const slack = Math.max(60, Math.min(320, err * 1.1));
    const inside = raw && raw.x > -slack && raw.x < innerWidth + slack && raw.y > -slack && raw.y < innerHeight + slack;
    const at = raw && { x: Math.max(4, Math.min(innerWidth - 4, raw.x)), y: Math.max(4, Math.min(innerHeight - 4, raw.y)) };
    const v = { t: g.t, face: g.face, x: inside ? at!.x : null, y: inside ? at!.y : null, confidence: g.confidence };
    const sc = document.scrollingElement!;
    const b = this.tracker.sample(v, this.page.targets(), { x: sc.scrollLeft, y: sc.scrollTop });
    const sure = inside && g.confidence >= this.s.minConfidence;
    this.lastSample = sure ? { t: Date.now(), x: at!.x, y: at!.y } : null;
    if (b && this.dwell?.id !== b.id) {
      this.dwell = { id: b.id, since: g.t };
      this.onBlock(b);
    } else if (!b && !sure) this.dwell = null;
    if (this.s.showCursor) this.drawCursor(inside ? at : null, g.confidence);
    this.view = { ...this.view, at: Date.now(), face: g.face, confidence: g.confidence, note: g.note || (raw && !inside ? 'off-page' : undefined), rough: Boolean(g.rough), errorPx: err, measured: Boolean(g.measured), block: b?.id ?? (sure ? this.view.block : null) };
    this.onView(this.view);
  }

  private drawCursor(at: { x: number; y: number } | null, c: number) {
    if (!this.cursor) {
      this.cursor = document.createElement('div');
      this.cursor.className = 'gaze-cursor';
      this.layer.appendChild(this.cursor);
    }
    // The ring is as wide as the measured error, so it never looks more exact than it is.
    const r = Math.max(24, Math.min(260, this.tracker.session.calibrationErrorPx ?? 120));
    this.cursor.style.cssText = at ? `width:${r * 2}px;height:${r * 2}px;transform:translate(${at.x - r}px,${at.y - r}px);opacity:${(0.15 + c * 0.7).toFixed(2)}` : 'opacity:0';
  }

  private tick = (now: number) => {
    if (!this.s.autoScroll) {
      this.raf = 0;
      if (this.view.scroll !== 'off') this.onView((this.view = { ...this.view, scroll: 'off' }));
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, (now - this.rafAt) / 1000);
    this.rafAt = now;
    const t = Date.now(), el = this.page.scroller(), fresh = this.lastSample && t - this.lastSample.t < 350 ? this.lastSample : null;
    const cur = this.dwell && this.tracker.session.blocks.find((b) => b.id === this.dwell!.id);
    const active = document.activeElement as HTMLElement | null;
    const d = this.auto.decide({
      now: t, enabled: !document.hidden, y: fresh ? fresh.y / innerHeight : null,
      dwellMs: this.dwell ? t - this.dwell.since : 0, blockDone: Boolean(cur && cur.ms >= expectedMs(cur) * 0.7),
      lastManualAt: this.lastManual, selecting: !getSelection()?.isCollapsed,
      interacting: this.busy() || Boolean(active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))),
      mediaPlaying: [...document.querySelectorAll('video')].some((v) => !v.paused && (!v.muted || v.controls) && v.getBoundingClientRect().bottom > 0 && v.getBoundingClientRect().top < innerHeight),
      atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 2, resumeDelayMs: this.s.resumeDelayMs
    });
    if (d.move) {
      // Whole pixels only; fractions carry over so slow speeds stay smooth.
      this.carry += this.s.autoScrollSpeed * dt;
      const px = Math.floor(this.carry);
      this.carry -= px;
      if (px) el.scrollTop += px;
    } else this.carry = 0;
    if (d.why !== this.view.scroll) this.onView((this.view = { ...this.view, scroll: d.why }));
  };
}

