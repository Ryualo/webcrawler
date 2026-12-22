/**
 * Runs the spider on a page: turns task signals into movement and drawing.
 * Knows about page geometry, never about what a task means.
 */
import type { MotionMode, PerformanceMode } from '../core/settings';
import { clamp } from '../core/util';
import { Behavior, type Moment, type Signals, type SpiderState } from './behavior';
import { SpiderBody, wrapAngle, type Vec } from './body';
import { clampTo, coverage, fixedNear, perch, restingSpot, type Box } from './navigator';
import { SpiderRenderer } from './renderer';

export interface ActorOptions {
  layer: HTMLElement;
  /** Element whose own UI must be ignored when probing the page. */
  host: Element | null;
  /** Where SPIDAR's own open panels are, so the spider stays clear of them. */
  panels: () => Box[];
  onState?: (s: SpiderState) => void;
  speed: number;
  motion: MotionMode;
  performance: PerformanceMode;
  sleepAfterMs: number;
}

type Task = {
  rect: () => Box | null;
  grip: boolean;
  arrive: (reached: boolean) => void;
  arrived: boolean;
};

const HELD: (keyof Signals)[] = ['crawling', 'exploring', 'reading', 'following', 'thinking', 'analyzing', 'highlighting', 'interacting'];

export class SpiderActor {
  readonly body: SpiderBody;
  readonly behavior: Behavior;
  private renderer: SpiderRenderer;
  /** Moves with the body; the surface attaches its own click and drag handlers. */
  readonly hit: HTMLButtonElement;
  private on: Partial<Record<keyof Signals, boolean>> = {};
  private task: Task | null = null;
  private home: Vec | null = null;
  private goal: Vec | null = null;
  private textBoxes: Box[] = [];
  private look = 0;
  private pointer: Vec | null = null;
  private lastActivity = performance.now();
  private last = 0;
  private raf = 0;
  private timer = 0;
  private running = false;
  private slowFrames = 0;
  private tier: 'low' | 'high' = 'high';
  private scroll: Vec;
  private media = matchMedia('(prefers-reduced-motion: reduce)');
  private wanderAt = 0;
  private fade = 1;
  frames = 0;

  constructor(private o: ActorOptions) {
    this.scroll = { x: scrollX, y: scrollY };
    const start = restingSpot({ width: innerWidth, height: innerHeight }, []);
    this.body = new SpiderBody(start);
    this.behavior = new Behavior((s) => o.onState?.(s));
    this.renderer = new SpiderRenderer(o.layer.ownerDocument);
    o.layer.appendChild(this.renderer.svg);
    this.hit = o.layer.ownerDocument.createElement('button');
    this.hit.type = 'button';
    this.hit.className = 'spider-hit';
    this.hit.setAttribute('aria-label', 'SPIDAR menu');
    o.layer.appendChild(this.hit);
    addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    addEventListener('resize', this.onResize);
    addEventListener('pointermove', this.onPointer, { passive: true });
    addEventListener('keydown', this.touch, { passive: true, capture: true });
    addEventListener('pointerdown', this.touch, { passive: true, capture: true });
    document.addEventListener('visibilitychange', this.onVisible);
    this.media.addEventListener('change', this.kick);
    this.applyTier();
    this.kick();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.running = false;
    this.task?.arrive(false);
    this.task = null;
    removeEventListener('scroll', this.onScroll, true);
    removeEventListener('resize', this.onResize);
    removeEventListener('pointermove', this.onPointer);
    removeEventListener('keydown', this.touch, true);
    removeEventListener('pointerdown', this.touch, true);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.media.removeEventListener('change', this.kick);
    this.renderer.svg.remove();
    this.hit.remove();
    this.destroyed = true;
  }
  private destroyed = false;
  private held = false;

  configure(p: Partial<Pick<ActorOptions, 'speed' | 'motion' | 'performance' | 'sleepAfterMs'>>) {
    Object.assign(this.o, p);
    this.applyTier();
    this.kick();
  }

  get state() {
    return this.behavior.state;
  }
  get position(): Vec {
    return this.body.pos;
  }
  get reduced() {
    return this.o.motion === 'reduced' || (this.o.motion === 'system' && this.media.matches);
  }

  private applyTier() {
    const weak = (navigator.hardwareConcurrency || 4) <= 2 || ((navigator as any).deviceMemory || 8) <= 2;
    this.tier = this.o.performance === 'low' || (this.o.performance === 'auto' && weak) ? 'low' : 'high';
    this.renderer.setDetail(this.tier === 'high');
  }

  set(signal: Exclude<keyof Signals, 'quietMs' | 'sleepAfterMs'>, value: boolean) {
    if (this.on[signal] === value) return;
    this.on[signal] = value;
    this.lastActivity = performance.now();
    this.kick();
  }

  happen(m: Moment) {
    this.behavior.happen(m, performance.now());
    this.lastActivity = performance.now();
    this.kick();
  }

  /** Page text the spider should avoid standing on. */
  setText(boxes: Box[]) {
    this.textBoxes = boxes;
  }

  /**
   * Walks to something on the page. Resolves true on arrival, false if the walk
   * was replaced or the target left the page.
   */
  attend(rect: () => Box | null, opts: { grip?: boolean } = {}): Promise<boolean> {
    this.task?.arrive(false);
    this.lastActivity = performance.now();
    return new Promise((resolve) => {
      const task: Task = { rect, grip: Boolean(opts.grip), arrived: false, arrive: () => undefined };
      task.arrive = (ok) => {
        task.arrive = () => undefined;
        resolve(ok);
      };
      this.task = task;
      this.goal = null;
      this.kick();
    });
  }

  release() {
    this.task?.arrive(false);
    this.task = null;
    this.goal = null;
    for (const l of this.body.legs) l.reach = null;
    this.kick();
  }

  /** Follows the pointer while the reader drags it. */
  carry(p: Vec) {
    this.release();
    this.held = true;
    this.home = p;
    this.goal = p;
    this.kick();
  }

  /** The reader put the spider here; it treats the spot as home. */
  place(p: Vec) {
    this.held = false;
    this.home = clampTo(p, { width: innerWidth, height: innerHeight });
    this.release();
  }

  private touch = () => {
    this.lastActivity = performance.now();
    if (this.behavior.state === 'sleeping') this.kick();
  };
  private onPointer = (e: PointerEvent) => {
    this.pointer = { x: e.clientX, y: e.clientY };
    this.touch();
  };
  private onScroll = () => {
    const dx = scrollX - this.scroll.x, dy = scrollY - this.scroll.y;
    this.scroll = { x: scrollX, y: scrollY };
    // Long jumps would drag the feet off screen; let them replant instead.
    if (Math.abs(dy) < innerHeight) this.body.surfaceMoved(dx, dy);
    this.goal = null;
    this.touch();
    this.kick();
  };
  private onResize = () => {
    this.goal = null;
    if (this.home) this.home = clampTo(this.home, { width: innerWidth, height: innerHeight });
    this.kick();
  };
  private onVisible = () => {
    if (!document.hidden) this.kick();
  };

  /** Starts the loop if it is resting. */
  private kick = () => {
    if (this.destroyed || document.hidden) return;
    clearTimeout(this.timer);
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  };

  private updateGoal() {
    const bounds = { width: innerWidth, height: innerHeight };
    const t = this.task;
    if (t) {
      const r = t.rect();
      if (!r) {
        t.arrive(false);
        this.task = null;
      } else if (r.bottom < -80 || r.top > innerHeight + 80) {
        this.goal = clampTo({ x: this.body.pos.x, y: r.top > innerHeight ? innerHeight : 0 }, bounds);
        return;
      } else {
        const around = [{ x: r.right + 64, y: r.top + 20 }, { x: r.left - 64, y: r.top + 20 }, { x: r.right - 40, y: r.bottom + 58 }];
        const fixed = [...fixedNear(document, around, this.o.host), ...this.o.panels()];
        this.goal = t.grip ? clampTo({ x: clamp((r.left + r.right) / 2, 60, innerWidth - 60), y: r.bottom + 50 }, bounds) : perch(r, this.body.pos, bounds, this.textBoxes, fixed);
        return;
      }
    }
    if (!this.home) {
      const m = 80;
      const fixed = [...fixedNear(document, [{ x: m, y: innerHeight - m }, { x: innerWidth - m, y: innerHeight - m }], this.o.host), ...this.o.panels()];
      this.goal = restingSpot(bounds, fixed);
    } else this.goal = this.home;
  }

  private grip(r: Box | null) {
    const [a, b] = [this.body.legs[0], this.body.legs[4]];
    if (!r || !this.task?.arrived) {
      a.reach = b.reach = null;
      return;
    }
    // Front feet take hold of both ends of the phrase, as far as they reach.
    const y = r.bottom + 1, half = Math.min((r.right - r.left) / 2, 52), cx = clamp((r.left + r.right) / 2, this.body.pos.x - 40, this.body.pos.x + 40);
    // Facing up, the body's own left leg is on screen right.
    const flip = Math.cos(this.body.heading) < 0 ? -1 : 1;
    a.reach = { x: cx - half * flip, y, firm: true };
    b.reach = { x: cx + half * flip, y, firm: true };
  }

  private frame = (now: number) => {
    if (document.hidden) {
      this.running = false;
      return;
    }
    const dt = clamp((now - this.last) / 1000, 0.001, 0.1);
    this.last = now;
    this.frames++;
    if (this.o.performance === 'auto' && this.tier === 'high') {
      this.slowFrames = dt > 0.034 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
      if (this.slowFrames > 45) {
        this.tier = 'low';
        this.renderer.setDetail(false);
      }
    }

    const sig = { quietMs: now - this.lastActivity, sleepAfterMs: this.o.sleepAfterMs } as Signals;
    for (const k of HELD) (sig as any)[k] = Boolean(this.on[k]);
    this.behavior.update(sig, now, dt);
    const state = this.behavior.state, pose = this.behavior.pose;

    // Page geometry is read a few times a second at most, never per frame.
    if (!this.goal || (this.task && now - this.wanderAt > 250)) {
      this.wanderAt = now;
      this.updateGoal();
    }
    const box = this.task?.rect() ?? null;
    if (this.task?.grip) this.grip(box);
    else this.grip(null);

    const t = now / 1000;
    const focus = box ? this.focusPoint(box, state, t) : state === 'interacting' || state === 'following' || state === 'idle' ? this.pointer : null;
    const facing = focus && Math.hypot(focus.x - this.body.pos.x, focus.y - this.body.pos.y) > 40 ? Math.atan2(-(focus.x - this.body.pos.x), focus.y - this.body.pos.y) : null;

    if (this.reduced) {
      // No walking or idle motion: appear at the new place, already posed.
      if (this.goal && Math.hypot(this.goal.x - this.body.pos.x, this.goal.y - this.body.pos.y) > 4) {
        this.body.teleport(this.goal);
        this.fade = 0.2;
      }
      this.fade += (1 - this.fade) * (1 - Math.exp(-dt * 6));
      if (this.task && facing !== null) this.body.heading = facing;
      this.body.step(dt, { target: null, maxSpeed: 1, faceWhenStill: null, spread: pose.spread, raise: 0, tap: 0, time: 0 });
      this.renderer.draw(this.body, { ...pose, breathAmp: 0, tap: 0, draw: 0, raise: 0 }, 0, 0, this.fade);
    } else {
      this.body.step(dt, {
        target: this.goal,
        maxSpeed: this.held ? 2600 : 340 * this.o.speed * pose.speed,
        faceWhenStill: this.task ? facing : null,
        spread: pose.spread,
        raise: this.task?.grip ? 0 : pose.raise,
        tap: this.task?.grip ? 0 : pose.tap,
        time: t
      });
      const scan = Math.sin(t * 1.7) * 0.3 * pose.scan;
      const want = clamp((facing !== null ? wrapAngle(facing - this.body.heading) : 0) + scan, -0.65, 0.65) * pose.eyes;
      this.look += (want - this.look) * (1 - Math.exp(-dt * 8));
      const covered = coverage(this.body.pos, this.textBoxes);
      this.fade += ((covered > 0.25 && this.body.speed < 40 && !this.task?.grip ? 0.55 : 1) - this.fade) * (1 - Math.exp(-dt * 5));
      this.renderer.draw(this.body, pose, this.look, t, this.fade);
    }

    this.hit.style.transform = `translate3d(${this.body.pos.x.toFixed(1)}px,${this.body.pos.y.toFixed(1)}px,0)`;

    if (this.task && this.goal && !this.task.arrived && this.body.arrived(this.goal, 10)) {
      this.task.arrived = true;
      this.task.arrive(true);
    }

    const still = this.body.speed < 1 && this.behavior.settled() && !this.body.legs.some((l) => l.swinging);
    const resting = still && (state === 'idle' || state === 'sleeping' || this.reduced);
    if (resting && !(this.task && !this.task.arrived)) {
      this.running = false;
      // Breathing needs few frames. With reduced motion or on low power, none.
      const wait = this.reduced || this.tier === 'low' ? 1000 : state === 'sleeping' ? 160 : 60;
      this.timer = window.setTimeout(this.kick, wait);
      return;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private focusPoint(r: Box, state: SpiderState, t: number): Vec {
    if (state !== 'reading' && state !== 'crawling') return { x: (r.left + r.right) / 2, y: Math.min((r.top + r.bottom) / 2, r.top + 80) };
    // Eyes track along lines the way reading does: sweep, then return.
    const lines = Math.max(1, Math.round((r.bottom - r.top) / 26)), pos = (t * 1.1) % lines, x = pos % 1;
    return { x: r.left + (r.right - r.left) * x, y: r.top + ((Math.floor(pos) + 0.5) * (r.bottom - r.top)) / lines };
  }
}
