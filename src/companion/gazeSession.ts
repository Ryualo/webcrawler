/** One page's reading session while Camera Mode runs. Drawing uses real estimates only. */
import { AttentionTracker, type BlockAttention } from '../gaze/attention';
import { Trust, WordReader, type Place } from '../gaze/reader';
import type { CalibrationReport, GazeSample } from '../gaze/types';
import { ViewportMap } from '../gaze/viewport';
import type { GazeSettings } from '../core/settings';
import { call } from '../core/rpc';
import { uid } from '../core/util';
import type { Marker, PageModel } from './page';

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
  /** How many words the one being read is known to; null when it is not known. */
  span: number | null;
}

export class GazeSession {
  readonly map = new ViewportMap();
  tracker: AttentionTracker;
  private reader = new WordReader();
  private readAt = 0;
  private place: (Place & { t: number }) | null = null;
  private trust = new Trust();
  private level: 'word' | 'near' | null = null;
  /** Milliseconds one look at the words takes here. */
  private cost = 0;
  private markedAt = 0;
  private lastSample: { t: number; x: number; y: number } | null = null;
  private dwell: { id: string; since: number } | null = null;
  private savedAt = Date.now();
  private saver: number;
  private cursor: HTMLElement | null = null;
  /** Radius drawn, easing to the error as it falls. */
  private ring = Math.min(360, this.report?.errorPx ?? 300);
  private view: GazeView = { face: false, confidence: 0, block: null, span: null, rough: !this.report, errorPx: this.report?.errorPx ?? 300, measured: Boolean(this.report), at: 0 };
  /** Reading time per passage, kept by the companion whether or not the camera runs. */
  readMs: (id: string) => number | undefined = () => undefined;

  constructor(private page: PageModel, private s: GazeSettings, private report: CalibrationReport | null, private layer: HTMLElement, private marker: Marker, private onView: (v: GazeView) => void, private onBlock: (b: BlockAttention) => void) {
    page.ensure();
    this.tracker = new AttentionTracker({ id: uid('read'), url: location.href.split('#')[0], title: document.title, now: Date.now(), errorPx: report?.errorPx ?? null, pageWidth: document.documentElement.scrollWidth }, s);
    this.register();
    addEventListener('pointermove', this.map.learn, { passive: true });
    addEventListener('pointerdown', this.onPointer, { passive: true, capture: true });
    addEventListener('focus', this.onFocus);
    this.onFocus();
    this.saver = window.setInterval(() => void this.save(), 15_000);
    document.addEventListener('visibilitychange', this.onHide);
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
    if (!s.showWord) this.unmark();
  }

  destroy() {
    this.unmark();
    clearInterval(this.saver);
    removeEventListener('pointermove', this.map.learn);
    removeEventListener('pointerdown', this.onPointer, true);
    removeEventListener('focus', this.onFocus);
    document.removeEventListener('visibilitychange', this.onHide);
    this.cursor?.remove();
    return this.save(true);
  }

  /** Where the reader looks right now. Null when the camera cannot tell, false when it sees them looking elsewhere. */
  where(): { x: number; y: number; errorPx: number } | null | false {
    if (['turned-away', 'outside', 'off-page', 'unfocused'].includes(this.view.note || '') && Date.now() - this.view.at < 1500) return false;
    const l = this.lastSample, p = this.known();
    if (p) return { x: p.x, y: p.y, errorPx: Math.max(30, Math.hypot(p.sdX, p.sdY)) };
    return l && Date.now() - l.t < 700 ? { x: l.x, y: l.y, errorPx: this.view.errorPx } : null;
  }

  private unmark() {
    this.marker.clear('word');
    this.marker.clear('near');
  }
  /** The word being read, when it is known well enough to act on. */
  known(): Place | null {
    return this.place && Date.now() - this.place.t < 700 && this.level ? this.place : null;
  }

  private follow(gaze: { x: number; y: number } | null, err: number, rough: boolean) {
    const now = Date.now();
    // Never more than about a tenth of the time, so a slow computer looks less often instead of stuttering.
    if (now - this.readAt < Math.min(400, this.cost * 10)) return;
    const dt = Math.min(0.5, (now - this.readAt) / 1000), began = performance.now();
    this.readAt = now;
    // Without calibration the camera misses by too much for words. Eyes off the text do not read on.
    if (!gaze || rough) return void (this.level = this.trust.judge(null, dt).level);
    const p = this.reader.step(this.page.words(), { ...gaze, errorPx: err }, dt);
    this.cost += (performance.now() - began - this.cost) * 0.2;
    this.place = p && { ...p, t: now };
    const { level, teach } = this.trust.judge(p, dt);
    this.level = level;
    if (p && teach) {
      // A word found by the pattern of reading shows where the eyes really were: training, while you read.
      const at = this.map.toScreen(p.x, p.y);
      void call('gaze.hint', { screen: this.screenBox(), ...at, t: now - 120, read: true }).catch(() => undefined);
    }
    if (now - this.markedAt < 180) return;
    this.markedAt = now;
    const k = this.s.showWord ? this.known() : null;
    // Firm on the words when they are known, faint and wider when only the neighbourhood is.
    if (k && level === 'word') this.marker.set('word', this.page.stretch(k.from, k.to));
    else this.marker.clear('word');
    if (k && level === 'near') this.marker.set('near', this.page.stretch({ id: k.from.id, i: Math.max(0, k.from.i - 3) }, { id: k.to.id, i: k.to.i + 3 }));
    else this.marker.clear('near');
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
    const near = raw && { x: Math.max(4, Math.min(innerWidth - 4, raw.x)), y: Math.max(4, Math.min(innerHeight - 4, raw.y)) };
    this.follow(inside && g.confidence >= this.s.minConfidence ? near : null, err, Boolean(g.rough));
    // Once the word is known, that is where they look.
    const k = this.known(), at = k && near ? { x: k.x, y: k.y } : near;
    const v = { t: g.t, face: g.face, x: inside ? at!.x : null, y: inside ? at!.y : null, confidence: g.confidence };
    const sc = document.scrollingElement!;
    const b = this.tracker.sample(v, this.page.targets(), { x: sc.scrollLeft, y: sc.scrollTop });
    const sure = inside && g.confidence >= this.s.minConfidence;
    this.lastSample = sure ? { t: Date.now(), x: at!.x, y: at!.y } : null;
    if (b && this.dwell?.id !== b.id) {
      this.dwell = { id: b.id, since: g.t };
      this.onBlock(b);
    } else if (!b && !sure) this.dwell = null;
    if (this.s.showCursor) this.drawCursor(inside ? at : null, g.confidence, k ? Math.max(26, Math.hypot(k.sdX, k.sdY)) : Math.min(360, err));
    this.view = { ...this.view, at: Date.now(), face: g.face, confidence: g.confidence, note: g.note || (raw && !inside ? 'off-page' : undefined), rough: Boolean(g.rough), errorPx: err, measured: Boolean(g.measured), block: b?.id ?? (sure ? this.view.block : null), span: k && this.level === 'word' ? k.span : null };
    this.onView(this.view);
  }

  private drawCursor(at: { x: number; y: number } | null, c: number, goal: number) {
    if (!this.cursor) {
      this.cursor = document.createElement('div');
      this.cursor.className = 'gaze-cursor';
      this.layer.appendChild(this.cursor);
    }
    // As wide as the measured error, or, once reading gives the word away, as wide as the doubt that is left.
    const r = (this.ring += (goal - this.ring) * 0.12);
    this.cursor.style.cssText = at ? `width:${r * 2}px;height:${r * 2}px;transform:translate(${at.x - r}px,${at.y - r}px);opacity:${(0.15 + c * 0.7).toFixed(2)}` : 'opacity:0';
  }
}
