/**
 * The spider's body: momentum, gait and joints. Pure maths, no DOM.
 *
 * Coordinates are viewport pixels. One walking cycle drives all eight legs:
 * diagonal legs swing together and each side ripples from back to front, so
 * every leg steps once per stride. The cycle advances with distance travelled
 * over the page, never with time, and planted feet do not slide.
 */
import { clamp } from '../core/util';

export interface Vec {
  x: number;
  y: number;
}

export interface LegSpec {
  side: -1 | 1;
  /** 0 = front pair, 3 = rear pair. */
  pair: number;
  hip: Vec;
  rest: Vec;
  /** Total length of the leg. */
  length: number;
  /** Which side of the hip-foot line the knee is on, and how strongly. */
  bow: number;
  /** Where in the walking cycle this leg starts its swing, 0..1. */
  offset: number;
}

export interface Leg {
  spec: LegSpec;
  foot: Vec;
  from: Vec;
  swing: number;
  swinging: boolean;
  /** How far off the surface, 0..1. */
  lift: number;
  reach: (Vec & { firm: boolean }) | null;
  /** Small standing offset, so repeated stops never look stamped. */
  shift: Vec;
  steps: number;
  /** Its turn came while four legs were already up. */
  due: boolean;
  hip: Vec;
  knee: Vec;
  ankle: Vec;
  /** Rendered foot tip, after reach limits. */
  tip: Vec;
}

const S = 0.62;
/** Share of the cycle a foot spends in the air. */
export const SWING = 0.38;

const spec = (side: -1 | 1, pair: number, hx: number, hy: number, rx: number, ry: number, bend: number): LegSpec => {
  const hip = { x: side * hx * S, y: hy * S }, rest = { x: side * rx * S, y: ry * S };
  const dx = rest.x - hip.x, dy = rest.y - hip.y;
  // The knee sits towards the spider's flank: front legs arch forward, rear legs back.
  const flank = Math.sign(-dy * side) || 1;
  const group = (pair + (side > 0 ? 1 : 0)) % 2;
  return { side, pair, hip, rest, length: Math.hypot(dx, dy) * 1.2, bow: flank * bend, offset: (group * 0.5 + (3 - pair) * 0.05) % 1 };
};

/** Forward is +y in the body frame. */
export const LEGS: LegSpec[] = ([-1, 1] as const).flatMap((s) => [
  spec(s, 0, 8, 13, 52, 98, 1), spec(s, 1, 11, 7, 98, 48, 0.8), spec(s, 2, 11, 0, 96, -30, 0.7), spec(s, 3, 8, -6, 58, -96, 1)
]);

export const BODY_RADIUS = 62;

const rot = (v: Vec, a: number): Vec => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Three-part leg between hip and foot. The closer the foot, the higher the knee
 * arches; at full stretch the leg is nearly straight. Always bends one way.
 */
export function shapeLeg(hip: Vec, foot: Vec, length: number, bow: number, lift: number): { knee: Vec; ankle: Vec; foot: Vec } {
  let dx = foot.x - hip.x, dy = foot.y - hip.y;
  const raw = Math.hypot(dx, dy) || 0.001, d = Math.min(raw, length * 0.985);
  dx *= d / raw;
  dy *= d / raw;
  const arch = Math.sqrt(Math.max(0, length * length - d * d)) * 0.46 * bow * (1 + lift * 0.25);
  const nx = -dy / d, ny = dx / d;
  return {
    // Knees stand above the page, so they are drawn slightly higher.
    knee: { x: hip.x + dx * 0.4 + nx * arch, y: hip.y + dy * 0.4 + ny * arch - 3 - lift * 5 },
    ankle: { x: hip.x + dx * 0.77 + nx * arch * 0.66, y: hip.y + dy * 0.77 + ny * arch * 0.66 - 1 - lift * 5 },
    foot: { x: hip.x + dx, y: hip.y + dy - lift * 4 }
  };
}

export interface MotionInput {
  target: Vec | null;
  maxSpeed: number;
  /** The target is a corner to pass, not a place to stop. */
  through?: boolean;
  /** Heading to settle into when standing still; null keeps the current one. */
  faceWhenStill: number | null;
  spread: number;
  /** Front legs held off the surface, 0..1. */
  raise: number;
  /** Alternating front-leg taps, 0..1. */
  tap: number;
  time: number;
  /** Slow rise and fall of the body over planted feet, in pixels. */
  sway?: Vec;
}

export class SpiderBody {
  pos: Vec;
  vel: Vec = { x: 0, y: 0 };
  heading = 0;
  private turn = 0;
  legs: Leg[];
  private spread = 1;
  /** 0..1, how much the body is moving; drives sway and pedipalps. */
  effort = 0;
  /** Position in the walking cycle; its whole part counts strides. */
  phase = 0;
  /** Page movement waiting to be walked off, and its recent speed. */
  private pending: Vec = { x: 0, y: 0 };
  private flow: Vec = { x: 0, y: 0 };
  private sway: Vec = { x: 0, y: 0 };

  constructor(pos: Vec) {
    this.pos = { ...pos };
    this.legs = LEGS.map((s) => {
      const f = { x: pos.x + s.rest.x, y: pos.y + s.rest.y };
      return { spec: s, foot: f, from: { ...f }, swing: 0, swinging: false, lift: 0, reach: null, shift: { x: 0, y: 0 }, steps: 0, due: false, hip: { ...f }, knee: { ...f }, ankle: { ...f }, tip: { ...f } };
    });
    this.pose(0);
  }

  /** The page scrolled under the spider. It walks along, up to a point; beyond that it rides. */
  surfaceMoved(dx: number, dy: number) {
    this.pending.x += dx;
    this.pending.y += dy;
  }

  teleport(p: Vec) {
    const dx = p.x - this.pos.x, dy = p.y - this.pos.y;
    this.pos = { ...p };
    this.vel = { x: 0, y: 0 };
    for (const l of this.legs) for (const q of [l.foot, l.from]) (q.x += dx), (q.y += dy);
    this.pose(0);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.y);
  }
  /** Speed over the page, which includes the page moving underneath. */
  get travel() {
    return Math.hypot(this.vel.x + this.flow.x, this.vel.y + this.flow.y);
  }
  get busy() {
    return this.legs.some((l) => l.swinging) || this.travel > 1 || Math.abs(this.turn) > 0.02;
  }

  arrived(t: Vec, eps = 6) {
    return Math.hypot(t.x - this.pos.x, t.y - this.pos.y) < eps && this.speed < 14;
  }

  /** One leg resettles, the way a standing spider shifts its weight. */
  fidget(i: number) {
    const l = this.legs[i % 8];
    if (l.reach || this.legs.some((x) => x.swinging)) return;
    const a = (l.steps * 2.4 + i) % (Math.PI * 2);
    l.shift = { x: Math.cos(a) * 5, y: Math.sin(a) * 5 };
    this.lift(l);
  }

  private lift(l: Leg) {
    l.swinging = true;
    l.swing = 0;
    l.steps++;
    l.due = false;
    l.from = { ...l.foot };
  }

  step(dt: number, m: MotionInput) {
    dt = Math.min(dt, 0.05);
    this.slide(dt);
    // Locomotion: full acceleration out, braking curve in.
    const accel = m.maxSpeed * 4.5, brake = m.maxSpeed * 3;
    let want: Vec = { x: 0, y: 0 };
    if (m.target) {
      const dx = m.target.x - this.pos.x, dy = m.target.y - this.pos.y, d = Math.hypot(dx, dy);
      if (d > 1.5) {
        const v = m.through ? m.maxSpeed : Math.min(m.maxSpeed, Math.sqrt(2 * brake * d) * 0.92);
        want = { x: (dx / d) * v, y: (dy / d) * v };
      }
    }
    const ax = want.x - this.vel.x, ay = want.y - this.vel.y, al = Math.hypot(ax, ay), cap = accel * dt;
    const k = al > cap ? cap / al : 1;
    this.vel.x += ax * k;
    this.vel.y += ay * k;
    if (m.target && !m.through) {
      // Never overshoot the target within a single long frame.
      const dx = m.target.x - this.pos.x, dy = m.target.y - this.pos.y;
      if (this.vel.x * dt * Math.sign(dx) > Math.abs(dx)) this.vel.x = dx / dt;
      if (this.vel.y * dt * Math.sign(dy) > Math.abs(dy)) this.vel.y = dy / dt;
    }
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;

    // Heading: damped spring towards the direction of travel over the page (forward is +y).
    const over = { x: this.vel.x + this.flow.x, y: this.vel.y + this.flow.y }, sp = Math.hypot(over.x, over.y);
    const aim = sp > 30 ? Math.atan2(-over.x, over.y) : (m.faceWhenStill ?? this.heading);
    const err = wrapAngle(aim - this.heading), w = sp > 30 ? 9 : 4.5;
    this.turn += (w * w * err - 2 * w * this.turn) * dt;
    this.turn = clamp(this.turn, -6, 6);
    if (Math.abs(err) < 0.004 && Math.abs(this.turn) < 0.02) this.turn = 0;
    this.heading = wrapAngle(this.heading + this.turn * dt);

    this.spread += (m.spread - this.spread) * (1 - Math.exp(-dt * 7));
    this.effort += (clamp(sp / 220, 0, 1) - this.effort) * (1 - Math.exp(-dt * 8));
    this.sway = m.sway || { x: 0, y: 0 };
    this.gait(dt, m, over, sp);
    this.pose(m.raise);
  }

  private slide(dt: number) {
    const d = Math.hypot(this.pending.x, this.pending.y), cap = 620 * dt, k = d > cap ? cap / d : 1;
    const dx = this.pending.x * k, dy = this.pending.y * k;
    // Whatever is too fast to walk is ridden out: those feet keep their place on screen.
    this.pending = { x: 0, y: 0 };
    for (const l of this.legs) {
      l.from.x -= dx;
      l.from.y -= dy;
      if (!l.swinging) {
        l.foot.x -= dx;
        l.foot.y -= dy;
      }
    }
    const e = 1 - Math.exp(-dt * 10);
    this.flow.x += (dx / dt - this.flow.x) * e;
    this.flow.y += (dy / dt - this.flow.y) * e;
    if (Math.hypot(this.flow.x, this.flow.y) < 0.6) this.flow = { x: 0, y: 0 };
  }

  private gait(dt: number, m: MotionInput, over: Vec, sp: number) {
    // Turning on the spot also takes steps: feet sweep at the leg's own radius.
    const pace = sp + Math.abs(this.turn) * 46;
    const walking = pace > 14;
    const stride = 46 + 44 * clamp(pace / 340, 0, 1);
    const before = this.phase, dp = walking ? Math.min(0.3, (pace * dt) / stride) : 0;
    this.phase += dp;
    // Half of what the body covers while a foot is down: feet land ahead, leave behind.
    const lead = walking ? ((stride * (1 - SWING)) / 2 / Math.max(pace, 1)) : 0;

    let up = this.legs.filter((l) => l.swinging).length;
    this.legs.forEach((l) => {
      const firm = l.reach && Math.hypot(l.reach.x - this.pos.x, l.reach.y - this.pos.y) < l.spec.length * 1.25 ? l.reach : null;
      const r = rot({ x: l.spec.rest.x * this.spread, y: l.spec.rest.y * this.spread }, this.heading + this.turn * lead);
      const goal = firm || { x: this.pos.x + r.x + over.x * lead + l.shift.x, y: this.pos.y + r.y + over.y * lead + l.shift.y };
      if (!l.swinging) {
        const off = Math.hypot(l.foot.x - goal.x, l.foot.y - goal.y);
        if (walking && !firm && Math.floor(before - l.spec.offset) !== Math.floor(this.phase - l.spec.offset)) l.due = true;
        if (!walking) l.due = false;
        const settle = !walking && off > (firm ? 3 : 7) && up < 2;
        // Stretched past its reach: that leg must step out of turn.
        const over = Math.hypot(l.foot.x - l.hip.x, l.foot.y - l.hip.y) > l.spec.length * 1.3;
        if ((l.due || settle || over || (firm && off > 3)) && up < 4) {
          up++;
          if (walking) l.shift = { x: 0, y: 0 };
          this.lift(l);
        }
      }
      if (l.swinging) {
        l.swing += Math.max(dp / SWING, dt / (walking ? 0.24 : 0.2));
        const t = smooth(clamp(l.swing, 0, 1));
        l.foot = { x: l.from.x + (goal.x - l.from.x) * t, y: l.from.y + (goal.y - l.from.y) * t };
        l.lift = Math.sin(Math.PI * clamp(l.swing, 0, 1));
        if (l.swing >= 1) {
          l.swinging = false;
          l.lift = 0;
        }
      } else if (!firm && l.spec.pair === 0 && m.tap > 0.02) {
        l.lift = Math.max(0, Math.sin(m.time * 7 + (l.spec.side > 0 ? Math.PI : 0))) * m.tap * 0.8;
      } else l.lift = 0;
    });
  }

  private pose(raise: number) {
    for (const l of this.legs) {
      const h = rot(l.spec.hip, this.heading);
      l.hip = { x: this.pos.x + h.x + this.sway.x, y: this.pos.y + h.y + this.sway.y };
      let foot = l.foot, lift = l.lift;
      if (raise > 0.01 && l.spec.pair === 0 && !l.reach) {
        const up = rot({ x: l.spec.side * 27, y: 70 }, this.heading);
        foot = { x: foot.x + (this.pos.x + up.x - foot.x) * raise, y: foot.y + (this.pos.y + up.y - foot.y) * raise };
        lift = Math.max(lift, raise);
      }
      const s = shapeLeg(l.hip, foot, l.spec.length, l.spec.bow, lift);
      l.knee = s.knee;
      l.ankle = s.ankle;
      l.tip = s.foot;
    }
  }

  get offset() {
    return this.sway;
  }
}
