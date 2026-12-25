import { move, WALKER, CollisionWorld, type Body, type Motion } from './collision';

export interface WalkInput {
  /** −1..1, right positive. */
  strafe: number;
  /** −1..1, forward positive. */
  forward: number;
  fast: boolean;
}

const SPEED = 2.3;
const FAST = 5.2;

/**
 * First-person movement. Yaw 0 looks north (+y), growing counter-clockwise; pitch is up-positive.
 * Knows nothing about rendering: the scene reads position and direction from here.
 */
export class InteriorNavigationEngine {
  readonly world = new CollisionWorld();
  readonly body: Body = { x: 0, y: 0, z: 0, radius: WALKER.radius, height: WALKER.height, step: WALKER.step };
  readonly input: WalkInput = { strafe: 0, forward: 0, fast: false };
  yaw = 0;
  pitch = 0;
  /** Field of view multiplier from pinch or wheel, 0.45..1. */
  zoom = 1;
  private readonly motion: Motion = { vx: 0, vy: 0, vz: 0, grounded: true };
  private eye = 0;
  private bounds: { x: number; y: number; r: number } | null = null;

  /** Keeps the visitor within reach of loaded geometry. */
  setBounds(x: number, y: number, r: number): void {
    this.bounds = { x, y, r };
  }

  teleport(x: number, y: number, z: number, yaw = this.yaw): void {
    Object.assign(this.body, { x, y, z });
    Object.assign(this.motion, { vx: 0, vy: 0, vz: 0, grounded: true });
    this.world.resolve(this.body);
    this.yaw = yaw;
    this.pitch = 0;
    this.eye = z + WALKER.eye;
  }

  look(dYaw: number, dPitch: number): void {
    this.yaw = (this.yaw + dYaw * this.zoom) % (Math.PI * 2);
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dPitch * this.zoom));
  }

  get moving(): boolean {
    const m = this.motion;
    return Math.hypot(this.input.strafe, this.input.forward) > 0.02 || Math.hypot(m.vx, m.vy) > 0.02 || !m.grounded || Math.abs(this.eye - this.body.z - WALKER.eye) > 0.003;
  }

  get eyeHeight(): number {
    return this.eye;
  }

  /** Unit vector the visitor faces, horizontally. */
  get heading(): [number, number] {
    return [-Math.sin(this.yaw), Math.cos(this.yaw)];
  }

  update(dt: number): void {
    const step = Math.min(dt, 0.1); // a stalled tab must not turn into a leap through a wall
    const { strafe, forward, fast } = this.input;
    const l = Math.max(1, Math.hypot(strafe, forward));
    const speed = (fast ? FAST : SPEED) / l;
    const [hx, hy] = this.heading;
    const tx = (hx * forward + hy * strafe) * speed;
    const ty = (hy * forward - hx * strafe) * speed;
    const k = 1 - Math.exp(-step * 12);
    this.motion.vx += (tx - this.motion.vx) * k;
    this.motion.vy += (ty - this.motion.vy) * k;
    const before = { ...this.body };
    move(this.world, this.body, this.motion, step);
    if (this.bounds) {
      const dx = this.body.x - this.bounds.x;
      const dy = this.body.y - this.bounds.y;
      const d = Math.hypot(dx, dy);
      if (d > this.bounds.r) {
        this.body.x = this.bounds.x + (dx / d) * this.bounds.r;
        this.body.y = this.bounds.y + (dy / d) * this.bounds.r;
      }
    }
    if (this.body.z < -5 || !Number.isFinite(this.body.z)) Object.assign(this.body, before, { z: Math.max(0, before.z) });
    const target = this.body.z + WALKER.eye;
    this.eye = Math.abs(target - this.eye) > 1.5 ? target : this.eye + (target - this.eye) * (1 - Math.exp(-step * 16));
  }
}
