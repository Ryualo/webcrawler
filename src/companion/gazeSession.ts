/** One page's reading session while Camera Mode runs. Drawing uses real estimates only. */
import { AttentionTracker, classify, expectedMs, type BlockAttention } from '../gaze/attention';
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
  note?: GazeSample['note'];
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
  private view: GazeView = { face: false, confidence: 0, block: null, scroll: 'off' };
  busy = () => false;

  constructor(private page: PageModel, private s: GazeSettings, report: CalibrationReport | null, private layer: HTMLElement, private onView: (v: GazeView) => void, private onBlock: (b: BlockAttention) => void) {
    page.ensure();
    this.tracker = new AttentionTracker({ id: uid('read'), url: location.href.split('#')[0], title: document.title, now: Date.now(), errorPx: report?.errorPx ?? null, pageWidth: document.documentElement.scrollWidth }, s);
    this.register();
    addEventListener('pointermove', this.map.learn, { passive: true });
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
    for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) removeEventListener(e, this.manual, true);
    document.removeEventListener('visibilitychange', this.onHide);
    this.cursor?.remove();
    return this.save(true);
  }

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
    if (s.trackedMs < 3000 || (!force && s.endedAt <= this.savedAt)) return;
    this.savedAt = s.endedAt;
    await call('sessions.save', { session: s }).catch(() => undefined);
  }

  sample(g: GazeSample) {
    if (document.hidden || !document.hasFocus()) return;
    const at = g.x === null || g.y === null ? null : this.map.toViewport(g.x, g.y);
    // Looking at the toolbar or another window is not attention to this page.
    const inside = at && at.x > -60 && at.x < innerWidth + 60 && at.y > -60 && at.y < innerHeight + 60;
    const v = { t: g.t, face: g.face, x: inside ? at.x : null, y: inside ? at.y : null, confidence: g.confidence };
    const sc = document.scrollingElement!;
    const b = this.tracker.sample(v, this.page.targets(), { x: sc.scrollLeft, y: sc.scrollTop });
    const sure = inside && g.confidence >= this.s.minConfidence;
    this.lastSample = sure ? { t: Date.now(), x: at.x, y: at.y } : null;
    if (b && this.dwell?.id !== b.id) {
      this.dwell = { id: b.id, since: g.t };
      this.onBlock(b);
    } else if (!b && !sure) this.dwell = null;
    if (this.s.showCursor) this.drawCursor(at, g.confidence);
    this.view = { ...this.view, face: g.face, confidence: g.confidence, note: g.note, block: b?.id ?? (sure ? this.view.block : null) };
    this.onView(this.view);
  }

  private drawCursor(at: { x: number; y: number } | null, c: number) {
    if (!this.cursor) {
      this.cursor = document.createElement('div');
      this.cursor.className = 'gaze-cursor';
      this.layer.appendChild(this.cursor);
    }
    // The ring is as wide as the measured error, so it never looks more exact than it is.
    const r = Math.max(24, Math.min(160, this.tracker.session.calibrationErrorPx ?? 120));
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

/** Heatmap of where estimates actually fell, in page space. */
export function drawHeat(c: HTMLCanvasElement, heat: { cell: number; bins: Record<string, number> }, offset: { x: number; y: number }, scale = 1) {
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, c.height);
  const all = Object.entries(heat.bins), max = Math.max(1, ...all.map(([, v]) => v));
  for (const [k, v] of all) {
    const [i, j] = k.split(',').map(Number), r = heat.cell * 1.5 * scale;
    const x = ((i + 0.5) * heat.cell - offset.x) * scale, y = ((j + 0.5) * heat.cell - offset.y) * scale;
    if (x < -r || y < -r || x > c.width + r || y > c.height + r) continue;
    const f = g.createRadialGradient(x, y, 0, x, y, r);
    f.addColorStop(0, `rgba(108,199,240,${(0.08 + 0.42 * Math.sqrt(v / max)).toFixed(3)})`);
    f.addColorStop(1, 'rgba(108,199,240,0)');
    g.fillStyle = f;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

export { classify };
