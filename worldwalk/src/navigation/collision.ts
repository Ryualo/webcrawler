import { pointSegment } from '@/core/polygon';
import type { Pt } from '@/core/types';

/** A vertical wall slab. Everything solid is made of these, in scene metres. */
export interface Barrier {
  a: Pt;
  b: Pt;
  z0: number;
  z1: number;
  /** Half thickness. */
  r: number;
  /** Doors switch theirs off when they open. */
  active?: boolean;
}

export interface Body {
  x: number;
  y: number;
  /** Height of the feet. */
  z: number;
  radius: number;
  height: number;
  /** Highest ledge that can be stepped onto. */
  step: number;
}

export const WALKER = { radius: 0.27, height: 1.75, step: 0.42, eye: 1.62 } as const;

/** Offers standing heights at a point: slabs, stairs, the ground. */
export type Surface = (x: number, y: number, out: number[]) => void;

const CELL = 4;
const key = (i: number, j: number) => i * 73856093 + j * 19349663;

/** Barriers in a hash grid, plus surfaces to stand on. */
export class CollisionWorld {
  private readonly grid = new Map<number, Set<Barrier>>();
  private readonly surfaces = new Set<Surface>();

  add(barriers: Barrier[]): () => void {
    for (const b of barriers) this.cells(b, (k) => {
      const set = this.grid.get(k);
      if (set) set.add(b);
      else this.grid.set(k, new Set([b]));
    });
    return () => {
      for (const b of barriers) this.cells(b, (k) => {
        const set = this.grid.get(k);
        set?.delete(b);
        if (set?.size === 0) this.grid.delete(k);
      });
    };
  }

  addSurface(s: Surface): () => void {
    this.surfaces.add(s);
    return () => this.surfaces.delete(s);
  }

  clear(): void {
    this.grid.clear();
    this.surfaces.clear();
  }

  get barrierCells(): number {
    return this.grid.size;
  }

  private cells(b: Barrier, visit: (k: number) => void): void {
    // Walk the segment instead of filling its bounding box: long diagonal walls stay cheap.
    const pad = b.r + 0.6;
    const l = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]);
    const n = Math.max(1, Math.ceil(l / (CELL / 2)));
    const seen = new Set<number>();
    for (let i = 0; i <= n; i++) {
      const x = b.a[0] + ((b.b[0] - b.a[0]) * i) / n;
      const y = b.a[1] + ((b.b[1] - b.a[1]) * i) / n;
      for (const dx of [-pad, pad]) {
        for (const dy of [-pad, pad]) {
          const k = key(Math.floor((x + dx) / CELL), Math.floor((y + dy) / CELL));
          if (!seen.has(k)) {
            seen.add(k);
            visit(k);
          }
        }
      }
    }
  }

  private near(x: number, y: number): Set<Barrier> | undefined {
    return this.grid.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
  }

  /** Pushes a body out of whatever it overlaps. Returns false if it is still stuck. */
  resolve(body: Body): boolean {
    for (let pass = 0; pass < 5; pass++) {
      let worst: { d: number; push: number; q: Pt; b: Barrier } | null = null;
      for (const b of this.near(body.x, body.y) ?? []) {
        if (b.active === false || b.z1 <= body.z + body.step || b.z0 >= body.z + body.height) continue;
        const { d, q } = pointSegment([body.x, body.y], b.a, b.b);
        const push = b.r + body.radius - d;
        if (push > 1e-4 && (!worst || push > worst.push)) worst = { d, push, q, b };
      }
      if (!worst) return true;
      const { d, push, q, b } = worst;
      let nx = body.x - q[0];
      let ny = body.y - q[1];
      if (d < 1e-6) {
        nx = -(b.b[1] - b.a[1]);
        ny = b.b[0] - b.a[0];
      }
      const l = Math.hypot(nx, ny) || 1;
      body.x += (nx / l) * push;
      body.y += (ny / l) * push;
    }
    return !this.blocked(body);
  }

  blocked(body: Body): boolean {
    for (const b of this.near(body.x, body.y) ?? []) {
      if (b.active === false || b.z1 <= body.z + body.step || b.z0 >= body.z + body.height) continue;
      if (pointSegment([body.x, body.y], b.a, b.b).d < b.r + body.radius - 0.02) return true;
    }
    return false;
  }

  /** The highest standing height reachable from z, or null over a void. */
  support(x: number, y: number, z: number, step: number): number | null {
    const heights: number[] = [];
    for (const s of this.surfaces) s(x, y, heights);
    let best: number | null = null;
    for (const h of heights) if (h <= z + step && (best === null || h > best)) best = h;
    return best;
  }
}

export interface Motion {
  /** Horizontal velocity, metres per second. */
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
}

const GRAVITY = 9.81;
const MAX_STEP = 0.09;

/** Moves a body for dt seconds in slices short enough that it cannot tunnel through a wall. */
export function move(world: CollisionWorld, body: Body, m: Motion, dt: number): void {
  const distance = Math.hypot(m.vx, m.vy) * dt;
  const n = Math.max(1, Math.ceil(distance / MAX_STEP));
  for (let i = 0; i < n; i++) {
    const from = { x: body.x, y: body.y };
    body.x += (m.vx * dt) / n;
    body.y += (m.vy * dt) / n;
    if (!world.resolve(body)) Object.assign(body, from); // wedged in a corner: don't move
  }
  const ground = world.support(body.x, body.y, body.z, body.step);
  if (ground !== null && body.z - ground < (m.grounded ? 0.35 : 0.02) && m.vz <= 0) {
    // Follow stairs and small steps smoothly instead of falling down them.
    const d = ground - body.z;
    body.z += Math.abs(d) < 0.002 ? d : d * Math.min(1, dt * 18);
    m.vz = 0;
    m.grounded = true;
    return;
  }
  m.grounded = false;
  m.vz -= GRAVITY * dt;
  body.z += m.vz * dt;
  if (ground !== null && body.z <= ground) {
    body.z = ground;
    m.vz = 0;
    m.grounded = true;
  }
}
