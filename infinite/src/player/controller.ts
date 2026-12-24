import { clamp, damp } from '../core/math';
import { Body, ceilingAt, ColliderSet, floorAt, gather, HEIGHT, pushOut } from './collision';
import type { Input } from './input';

export interface World {
  sets: ColliderSet[];
  /** Terrain height, or null where the ground has not been generated (or there is none). */
  ground(x: number, z: number): number | null;
  outdoors: boolean;
}

const GRAVITY = 19;
const EYE = 1.64;

export class PlayerController {
  body: Body = { x: 0, y: 0, z: 0, vy: 0, grounded: true, surface: 'ground' };
  yaw = 0;
  pitch = 0;
  vx = 0;
  vz = 0;
  sensitivity = 1;
  speedScale = 1;
  headBob = true;
  eye = EYE;
  sprinting = false;
  /** Distance walked, drives footsteps. */
  travelled = 0;
  /** Metres per second actually covered, as opposed to attempted. */
  pace = 0;
  private stepAcc = 0;
  private bobT = 0;
  private bobK = 0;
  private smoothY = 0;
  private near: number[] = [];
  private safe = { x: 0, y: 0, z: 0 };
  private stuck = 0;
  onStep: (surface: Body['surface'], sprint: boolean) => void = () => {};
  onLand: (speed: number) => void = () => {};

  teleport(x: number, y: number, z: number, yaw?: number, pitch?: number) {
    Object.assign(this.body, { x, y, z, vy: 0, grounded: true });
    this.safe = { x, y, z };
    this.smoothY = y;
    this.stuck = 0;
    if (yaw !== undefined) this.yaw = yaw;
    if (pitch !== undefined) this.pitch = pitch;
  }

  /** Shift without disturbing motion: used when the world swaps around the player. */
  carry(x: number, y: number, z: number, yaw: number) {
    const b = this.body, d = yaw - this.yaw;
    const s = Math.sin(d), c = Math.cos(d);
    [this.vx, this.vz] = [this.vx * c + this.vz * s, -this.vx * s + this.vz * c];
    this.smoothY += y - b.y;
    b.x = x; b.y = y; b.z = z;
    this.yaw = yaw;
    this.safe = { x, y, z };
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  update(dt: number, input: Input, w: World) {
    const [mx, my] = input.take();
    const k = 0.0021 * this.sensitivity;
    // Heading 0 looks along +z; positive yaw turns towards +x.
    this.yaw -= mx * k;
    this.pitch = clamp(this.pitch - my * k, -1.54, 1.54);
    const turn = (input.held('ArrowLeft') ? 1 : 0) - (input.held('ArrowRight') ? 1 : 0);
    this.yaw += turn * dt * 1.9;
    this.pitch = clamp(this.pitch + ((input.held('ArrowUp') ? 1 : 0) - (input.held('ArrowDown') ? 1 : 0)) * dt * 1.3, -1.54, 1.54);

    let f = (input.held('KeyW') ? 1 : 0) - (input.held('KeyS') ? 1 : 0);
    let r = (input.held('KeyD') ? 1 : 0) - (input.held('KeyA') ? 1 : 0);
    const l = Math.hypot(f, r);
    if (l > 1) { f /= l; r /= l; }
    const b = this.body;
    const g0 = w.ground(b.x, b.z);
    const depth = w.outdoors && g0 !== null ? Math.max(0, -b.y) : Math.max(0, w.outdoors ? 0 : -b.y);
    this.sprinting = l > 0 && f > 0 && input.held('ShiftLeft', 'ShiftRight');
    const top = (this.sprinting ? 7.4 : 3.5) * this.speedScale * (1 - Math.min(0.45, depth * 0.5));
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    // Right is -x when looking along +z.
    const tx = (s * f - c * r) * top, tz = (c * f + s * r) * top;
    const a = damp(b.grounded ? (l > 0 ? 9 : 12) : 1.6, dt);
    this.vx += (tx - this.vx) * a;
    this.vz += (tz - this.vz) * a;

    if (input.held('Space') && b.grounded) { b.vy = 6.1; b.grounded = false; }

    const x0 = b.x, z0 = b.z;
    const steps = Math.max(1, Math.ceil((Math.max(this.speed, Math.abs(b.vy)) * dt) / 0.16));
    const h = dt / steps;
    gather(w.sets, b.x, b.z, 1.4 + this.speed * dt, this.near);
    for (let i = 0; i < steps; i++) this.step(h, w);

    // Walking into something: stop pushing, so that speed does not build up along walls.
    const ax = (b.x - x0) / dt, az = (b.z - z0) / dt;
    if (dt > 0) { this.vx += (clamp(ax, -20, 20) - this.vx) * 0.35; this.vz += (clamp(az, -20, 20) - this.vz) * 0.35; }

    // Out of the world, or wedged somewhere: return to the last good footing.
    if (g0 !== null && b.y < g0 - 4) this.teleport(this.safe.x, this.safe.y + 0.1, this.safe.z);
    if (b.y < -60) this.teleport(this.safe.x, this.safe.y + 0.5, this.safe.z);
    if (l > 0 && !b.grounded && Math.abs(b.vy) < 0.01) this.stuck += dt; else this.stuck = 0;
    if (this.stuck > 2) this.teleport(this.safe.x, this.safe.y + 0.1, this.safe.z);

    const moved = Math.hypot(b.x - x0, b.z - z0);
    this.pace = dt > 0 ? moved / dt : 0;
    if (b.grounded) {
      this.travelled += moved;
      this.stepAcc += moved;
      if (this.stepAcc > (this.sprinting ? 2.5 : 1.75)) { this.stepAcc = 0; this.onStep(b.surface, this.sprinting); }
      if (moved > 0.01) this.safe = { x: b.x, y: b.y, z: b.z };
    }
    // Eyes follow the feet softly over steps and kerbs.
    this.smoothY += (b.y - this.smoothY) * (b.grounded ? damp(15, dt) : 1);
    if (Math.abs(this.smoothY - b.y) > 0.9) this.smoothY = b.y + Math.sign(this.smoothY - b.y) * 0.9;
    this.bobT += moved * 1.8;
    this.bobK += ((b.grounded && l > 0 ? 1 : 0) - this.bobK) * damp(6, dt);
    const bob = this.headBob ? Math.sin(this.bobT * 2) * 0.022 * this.bobK * (this.sprinting ? 1.5 : 1) : 0;
    this.eye = this.smoothY + EYE + bob;
  }

  get sway() { return this.headBob ? Math.sin(this.bobT) * 0.0022 * this.bobK : 0; }

  private step(h: number, w: World) {
    const b = this.body;
    const px = b.x, pz = b.z;
    b.x += this.vx * h;
    b.z += this.vz * h;
    pushOut(this.near, b);
    let g = w.ground(b.x, b.z);
    if (g === null && w.outdoors) {
      // The ground there does not exist yet. Wait at the edge.
      b.x = px;
      b.z = pz;
      g = w.ground(b.x, b.z);
    }
    if (g !== null && b.grounded) {
      const rise = g - b.y, run = Math.hypot(b.x - px, b.z - pz);
      // Very steep ground cannot be climbed, only slid along.
      if (rise > 0.02 && run > 0 && rise / run > 2.6) { b.x = px; b.z = pz; g = w.ground(px, pz); }
    }
    const solid = floorAt(this.near, b.x, b.y, b.z);
    const terrain = g ?? -Infinity;
    const floor = Math.max(solid, terrain);
    const was = b.grounded;
    b.vy -= GRAVITY * h;
    let ny = b.y + b.vy * h;
    const ceil = ceilingAt(this.near, b.x, b.y, b.z);
    if (ny + HEIGHT > ceil && b.vy > 0) { ny = Math.min(ny, ceil - HEIGHT); b.vy = 0; }
    // Stick to stairs and slopes when walking down them.
    const snap = was && b.vy <= 0 ? 0.42 : 0;
    if (floor > -Infinity && ny <= floor + snap) {
      if (!was && b.vy < -4) this.onLand(-b.vy);
      ny = floor;
      b.vy = 0;
      b.grounded = true;
      b.surface = ny < -0.04 ? 'water' : solid >= terrain ? 'hard' : 'ground';
    } else b.grounded = false;
    b.y = ny;
  }
}
