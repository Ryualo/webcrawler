/**
 * The spider's body: momentum, gait and joints. Pure maths, no DOM.
 *
 * Coordinates are viewport pixels. Feet stay planted on the page surface (they
 * move with scroll) and step only when the body has moved far enough away, so
 * leg motion always follows from locomotion.
 */
import { clamp } from '../core/util';

export interface Vec {
  x: number;
  y: number;
}

export interface LegSpec {
  side: -1 | 1;
  pair: number;
  group: 0 | 1;
  hip: Vec;
  rest: Vec;
  femur: number;
  tibia: number;
}

export interface Leg {
  spec: LegSpec;
  foot: Vec;
  from: Vec;
  to: Vec;
  /** 0 = planted; otherwise progress through the step, 0..1. */
  swing: number;
  swinging: boolean;
  /** How far off the surface, 0..1. */
  lift: number;
  reach: (Vec & { firm: boolean }) | null;
  hip: Vec;
  knee: Vec;
  ankle: Vec;
  /** Rendered foot tip, after reach limits. */
  tip: Vec;
}

const S = 0.6;
const spec = (side: -1 | 1, pair: number, group: 0 | 1, hx: number, hy: number, rx: number, ry: number): LegSpec => {
  const hip = { x: side * hx * S, y: hy * S }, rest = { x: side * rx * S, y: ry * S };
  const d = Math.hypot(rest.x - hip.x, rest.y - hip.y);
  return { side, pair, group, hip, rest, femur: d * 0.54, tibia: d * 0.74 };
};

/** Pair 0 is the front pair. Forward is +y in the body frame. Diagonal pairs share a gait group. */
export const LEGS: LegSpec[] = [
  spec(-1, 0, 0, 9, 14, 58, 88), spec(-1, 1, 1, 12, 7, 94, 42), spec(-1, 2, 0, 12, 0, 94, -26), spec(-1, 3, 1, 9, -6, 62, -84),
  spec(1, 0, 1, 9, 14, 58, 88), spec(1, 1, 0, 12, 7, 94, 42), spec(1, 2, 1, 12, 0, 94, -26), spec(1, 3, 0, 9, -6, 62, -84)
];

export const BODY_RADIUS = 62;

const rot = (v: Vec, a: number): Vec => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Two-bone IK. Bends the knee away from the body's midline. */
export function solveLeg(hip: Vec, foot: Vec, femur: number, tibia: number, bend: number, lift: number): { knee: Vec; ankle: Vec; foot: Vec } {
  let dx = foot.x - hip.x, dy = foot.y - hip.y;
  let d = Math.hypot(dx, dy) || 0.001;
  const max = (femur + tibia) * 0.998, min = Math.abs(femur - tibia) + 1;
  const c = clamp(d, min, max);
  if (c !== d) {
    dx *= c / d;
    dy *= c / d;
    d = c;
    foot = { x: hip.x + dx, y: hip.y + dy };
  }
  const a = Math.acos(clamp((femur * femur + d * d - tibia * tibia) / (2 * femur * d), -1, 1));
  const ang = Math.atan2(dy, dx) + bend * a * (1 - lift * 0.25);
  const knee = { x: hip.x + Math.cos(ang) * femur, y: hip.y + Math.sin(ang) * femur };
  // The shin itself bows a little, which reads as a third joint.
  const mx = knee.x + (foot.x - knee.x) * 0.55, my = knee.y + (foot.y - knee.y) * 0.55;
  const nx = -(foot.y - knee.y), ny = foot.x - knee.x, nl = Math.hypot(nx, ny) || 1;
  const bow = bend * -tibia * 0.09;
  return { knee, ankle: { x: mx + (nx / nl) * bow, y: my + (ny / nl) * bow }, foot };
}

export interface MotionInput {
  target: Vec | null;
  maxSpeed: number;
  /** Heading to settle into when standing still; null keeps the current one. */
  faceWhenStill: number | null;
  spread: number;
  /** Front legs held off the surface, 0..1. */
  raise: number;
  /** Alternating front-leg taps, 0..1. */
  tap: number;
  time: number;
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
  stride = 0;

  constructor(pos: Vec) {
    this.pos = { ...pos };
    this.legs = LEGS.map((s) => {
      const f = { x: pos.x + s.rest.x, y: pos.y + s.rest.y };
      return { spec: s, foot: f, from: { ...f }, to: { ...f }, swing: 0, swinging: false, lift: 0, reach: null, hip: { ...f }, knee: { ...f }, ankle: { ...f }, tip: { ...f } };
    });
    this.pose(0);
  }

  /** The page moved under the spider: planted feet go with it. */
  surfaceMoved(dx: number, dy: number) {
    for (const l of this.legs) {
      for (const p of [l.from, l.to]) {
        p.x -= dx;
        p.y -= dy;
      }
      if (!l.swinging) {
        l.foot.x -= dx;
        l.foot.y -= dy;
      }
    }
  }

  teleport(p: Vec) {
    const dx = p.x - this.pos.x, dy = p.y - this.pos.y;
    this.pos = { ...p };
    this.vel = { x: 0, y: 0 };
    for (const l of this.legs) for (const q of [l.foot, l.from, l.to]) (q.x += dx), (q.y += dy);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.y);
  }

  arrived(t: Vec, eps = 6) {
    return Math.hypot(t.x - this.pos.x, t.y - this.pos.y) < eps && this.speed < 14;
  }

  step(dt: number, m: MotionInput) {
    dt = Math.min(dt, 0.05);
    // Locomotion: full acceleration out, braking curve in.
    const accel = m.maxSpeed * 4.5, brake = m.maxSpeed * 3;
    let want: Vec = { x: 0, y: 0 };
    if (m.target) {
      const dx = m.target.x - this.pos.x, dy = m.target.y - this.pos.y, d = Math.hypot(dx, dy);
      if (d > 1.5) {
        const v = Math.min(m.maxSpeed, Math.sqrt(2 * brake * d) * 0.92);
        want = { x: (dx / d) * v, y: (dy / d) * v };
      }
    }
    const ax = want.x - this.vel.x, ay = want.y - this.vel.y, al = Math.hypot(ax, ay), cap = accel * dt;
    const k = al > cap ? cap / al : 1;
    this.vel.x += ax * k;
    this.vel.y += ay * k;
    if (m.target) {
      // Never overshoot the target within a single long frame.
      const dx = m.target.x - this.pos.x, dy = m.target.y - this.pos.y;
      if (this.vel.x * dt * Math.sign(dx) > Math.abs(dx)) this.vel.x = dx / dt;
      if (this.vel.y * dt * Math.sign(dy) > Math.abs(dy)) this.vel.y = dy / dt;
    }
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;

    // Heading: damped spring towards travel direction (forward is +y).
    const sp = this.speed;
    const aim = sp > 25 ? Math.atan2(-this.vel.x, this.vel.y) : (m.faceWhenStill ?? this.heading);
    const err = wrapAngle(aim - this.heading), w = sp > 25 ? 9 : 5;
    this.turn += (w * w * err - 2 * w * this.turn) * dt;
    this.turn = clamp(this.turn, -7, 7);
    this.heading = wrapAngle(this.heading + this.turn * dt);

    this.spread += (m.spread - this.spread) * (1 - Math.exp(-dt * 7));
    this.effort += (clamp(sp / 220, 0, 1) - this.effort) * (1 - Math.exp(-dt * 8));
    this.stride += (sp * dt) / 26;
    this.gait(dt, m);
    this.pose(m.raise);
  }

  private gait(dt: number, m: MotionInput) {
    const lead = 0.13;
    const swinging = [0, 0];
    for (const l of this.legs) if (l.swinging) swinging[l.spec.group]++;
    const goals = this.legs.map((l) => {
      const r = rot({ x: l.spec.rest.x * this.spread, y: l.spec.rest.y * this.spread }, this.heading + this.turn * 0.1);
      return { x: this.pos.x + r.x + this.vel.x * lead, y: this.pos.y + r.y + this.vel.y * lead };
    });
    const need = this.legs.map((l, i) => Math.hypot(l.foot.x - goals[i].x, l.foot.y - goals[i].y));
    const avg = [0, 1].map((g) => this.legs.reduce((s, l, i) => s + (l.spec.group === g && !l.reach ? need[i] : 0), 0));
    // A group may lift only while the other is down: at least four feet always hold.
    const ready = swinging[0] ? 0 : swinging[1] ? 1 : avg[0] >= avg[1] ? 0 : 1;
    const swingTime = clamp(0.2 - this.speed * 0.00022, 0.075, 0.2);
    const threshold = clamp(9 + this.speed * 0.035, 9, 24);
    const canStart = swinging[0] + swinging[1] === 0 || this.legs.some((l) => l.swinging && l.swing < 0.3);

    let up = swinging[0] + swinging[1];
    this.legs.forEach((l, i) => {
      const reachable = l.reach && Math.hypot(l.reach.x - this.pos.x, l.reach.y - this.pos.y) < (l.spec.femur + l.spec.tibia) * 1.12;
      const goal = reachable ? l.reach! : goals[i];
      const maxReach = (l.spec.femur + l.spec.tibia) * 1.05;
      const over = Math.hypot(l.foot.x - this.pos.x, l.foot.y - this.pos.y) > maxReach + 12;
      if (!l.swinging) {
        const d = Math.hypot(l.foot.x - goal.x, l.foot.y - goal.y);
        const go = reachable ? d > 3 : d > threshold && l.spec.group === ready && canStart;
        // Stretched past its reach (a long scroll): that leg must step regardless.
        if ((go || (over && !reachable)) && up < 4) {
          up++;
          l.swinging = true;
          l.swing = 0;
          l.from = { ...l.foot };
        }
      }
      if (l.swinging) {
        l.swing += dt / (reachable ? 0.16 : swingTime);
        l.to = { x: goal.x, y: goal.y };
        const t = smooth(clamp(l.swing, 0, 1));
        l.foot = { x: l.from.x + (l.to.x - l.from.x) * t, y: l.from.y + (l.to.y - l.from.y) * t };
        l.lift = Math.sin(Math.PI * clamp(l.swing, 0, 1));
        if (l.swing >= 1) {
          l.swinging = false;
          l.lift = 0;
        }
      } else if (!l.reach && l.spec.pair === 0 && m.tap > 0.02) {
        const beat = Math.sin(m.time * 7 + (l.spec.side > 0 ? Math.PI : 0));
        l.lift = Math.max(0, beat) * m.tap * 0.8;
      } else l.lift = 0;
    });
  }

  private pose(raise: number) {
    for (const l of this.legs) {
      const h = rot(l.spec.hip, this.heading);
      l.hip = { x: this.pos.x + h.x, y: this.pos.y + h.y };
      let foot = l.foot;
      if (raise > 0.01 && l.spec.pair === 0 && !l.reach) {
        const up = rot({ x: l.spec.side * 30, y: 74 }, this.heading);
        foot = { x: foot.x + (this.pos.x + up.x - foot.x) * raise, y: foot.y + (this.pos.y + up.y - foot.y) * raise };
        l.lift = Math.max(l.lift, raise);
      }
      // Front legs arch forward, rear legs arch back.
      const bend = l.spec.pair < 2 ? -l.spec.side : l.spec.side;
      const s = solveLeg(l.hip, foot, l.spec.femur, l.spec.tibia, -bend, l.lift);
      l.knee = s.knee;
      l.ankle = s.ankle;
      l.tip = s.foot;
    }
  }
}
