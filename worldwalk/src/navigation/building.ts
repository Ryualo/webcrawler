import { dist, leftNormal, lerpPt, pointInPolygon, pointSegment } from '@/core/polygon';
import type { Pt } from '@/core/types';
import { furniture } from '@/interior/catalogue';
import { innerPolygon } from '@/interior/engine';
import { insideRect, stairHeight, stairShape, type StairShape } from '@/interior/stairs';
import { stairVoid } from '@/interior/derive';
import { roomInfo, type CoreSpec, type DerivedFloor, type Room } from '@/interior/types';
import { toBuilding, toScene, type BuildingSpec } from '@/reconstruction/spec';
import type { Barrier, CollisionWorld, Surface } from './collision';

/** A solid stretch of wall between openings. */
function solid(a: Pt, b: Pt, z0: number, z1: number, r: number, gaps: { from: number; to: number; top: number }[]): Barrier[] {
  const l = dist(a, b);
  const at = (d: number) => lerpPt(a, b, l ? d / l : 0);
  const out: Barrier[] = [];
  let cursor = 0;
  for (const g of [...gaps].sort((x, y) => x.from - y.from)) {
    if (g.from > cursor + 0.01) out.push({ a: at(cursor), b: at(g.from), z0, z1, r });
    if (g.top < z1 - 0.05) out.push({ a: at(g.from), b: at(g.to), z0: g.top, z1, r }); // lintel
    cursor = Math.max(cursor, g.to);
  }
  if (cursor < l - 0.01) out.push({ a: at(cursor), b, z0, z1, r });
  return out;
}

/** The outside of a building nobody can enter yet. */
export function outlineBarriers(spec: BuildingSpec): Barrier[] {
  return spec.edges.map((e) => ({ a: toScene(spec.frame, e.a), b: toScene(spec.frame, e.b), z0: spec.minHeight, z1: spec.height.value, r: 0.05 }));
}

/** Collision for one enterable building: walls, doors, furniture, stairs and floors. */
export class WalkableBuilding {
  readonly doors = new Map<string, Barrier>();
  private readonly inner: ReturnType<typeof innerPolygon>;
  private readonly shape: StairShape | null;
  private readonly removers = new Map<string, () => void>();
  private readonly derived = new Map<number, DerivedFloor>();

  constructor(
    readonly spec: BuildingSpec,
    private readonly core: CoreSpec,
    private readonly world: CollisionWorld,
  ) {
    this.inner = innerPolygon(spec);
    this.shape = core.stairs ? stairShape(core.stairs) : null;
    this.removers.set('surface', world.addSurface(this.surface));
    this.removers.set('shell', world.add(this.shell()));
    if (this.shape) this.removers.set('stairs', world.add(this.stairs(this.shape)));
  }

  dispose(): void {
    for (const r of this.removers.values()) r();
    this.removers.clear();
    this.doors.clear();
  }

  private place = (b: Barrier): Barrier => ({ ...b, a: toScene(this.spec.frame, b.a), b: toScene(this.spec.frame, b.b) });

  private shell(): Barrier[] {
    const { spec, inner } = this;
    const r = inner.wall / 2;
    return spec.edges.flatMap((e, k) => {
      const n = leftNormal(e.a, e.b);
      const shift = (p: Pt): Pt => [p[0] + n[0] * r, p[1] + n[1] * r];
      const [a, b] = [shift(e.a), shift(e.b)];
      const f0 = spec.floors[0];
      const gaps = spec.entrances
        .map((x, i) => ({ x, i }))
        .filter(({ x }) => x.edge === k)
        .map(({ x }) => ({ from: x.offset - x.width / 2, to: x.offset + x.width / 2, top: f0.elevation + x.height }));
      const walls = [
        ...solid(a, b, f0.elevation, f0.elevation + f0.height, r, gaps),
        ...(spec.floors.length > 1 ? [{ a, b, z0: f0.elevation + f0.height, z1: spec.eave, r }] : []),
      ].map(this.place);
      return walls;
    });
  }

  private stairs(shape: StairShape): Barrier[] {
    const out: Barrier[] = [];
    const seg = (s0: number, w0: number, s1: number, w1: number, z0: number, z1: number) => out.push(this.place({ a: shape.toPlan(s0, w0), b: shape.toPlan(s1, w1), z0, z1, r: 0.03 }));
    const floors = this.spec.floors;
    const base = floors[0].elevation;
    const top = floors[floors.length - 1].elevation;
    const end = shape.landing + shape.run;
    // Between the flights, and around the open sides of the well.
    seg(shape.landing, shape.width / 2, end, shape.width / 2, base, top + 1.1);
    seg(shape.landing, 0, shape.length, 0, base, top + 1.1);
    seg(shape.landing, shape.width, shape.length, shape.width, base, top + 1.1);
    seg(shape.length, 0, shape.length, shape.width, base, top + 1.1);
    seg(shape.landing, shape.width / 2, shape.landing, shape.width, base, base + floors[0].height * 0.72);
    seg(shape.landing, 0, shape.landing, shape.width / 2, top, top + 1.1);
    return out;
  }

  private surface: Surface = (x, y, out) => {
    const p = toBuilding(this.spec.frame, [x, y]);
    if (!pointInPolygon(p, this.spec.footprint)) return;
    const { floors } = this.spec;
    const stairs = this.core.stairs;
    const inVoid = stairs ? insideRect(p, stairVoid(stairs)) : false;
    for (const f of floors) {
      if (!inVoid || f.index === 0) out.push(f.elevation);
      if (inVoid && this.shape && f.index < floors.length - 1) {
        const h = stairHeight(this.shape, p, f.height);
        if (h !== null) out.push(f.elevation + h);
      }
    }
    out.push(this.spec.eave);
  };

  /** Adds partitions, doors and furniture for a storey, replacing what was there. */
  setFloor(derived: DerivedFloor): void {
    const i = derived.index;
    const open = new Set([...this.doors].filter(([, b]) => b.active === false).map(([id]) => id));
    this.clearFloor(i);
    this.derived.set(i, derived);
    const z0 = derived.elevation;
    const z1 = z0 + derived.height;
    const walls: Barrier[] = [];
    for (const w of derived.walls) {
      walls.push(...solid(w.a, w.b, z0, z1 - 0.05, w.thickness / 2, w.openings.map((o) => ({ from: o.offset - o.width / 2, to: o.offset + o.width / 2, top: z0 + o.height }))));
      const l = dist(w.a, w.b);
      for (const o of w.openings) {
        if (o.kind === 'opening') continue;
        const leaf = this.place({ a: lerpPt(w.a, w.b, (o.offset - o.width / 2) / l), b: lerpPt(w.a, w.b, (o.offset + o.width / 2) / l), z0, z1: z0 + o.height, r: 0.03 });
        const id = doorKey(i, o.doorId);
        leaf.active = !open.has(id);
        this.doors.set(id, leaf);
      }
    }
    const solidItems: Barrier[] = [];
    for (const it of derived.items) {
      const f = furniture(it.type);
      if (!f || f.soft || f.h < 0.45) continue;
      const c = Math.cos(it.angle);
      const s = Math.sin(it.angle);
      const at = (x: number, y: number): Pt => [it.u + x * c - y * s, it.v + x * s + y * c];
      const [hx, hy] = [f.w / 2 - 0.03, f.d / 2 - 0.03];
      const ring = [at(-hx, -hy), at(hx, -hy), at(hx, hy), at(-hx, hy)];
      for (let k = 0; k < 4; k++) solidItems.push({ a: ring[k], b: ring[(k + 1) % 4], z0, z1: z0 + f.h, r: 0.02 });
    }
    const removeStatic = this.world.add([...walls, ...solidItems].map(this.place));
    const leaves = [...this.doors].filter(([id]) => id.startsWith(`${i}/`)).map(([, b]) => b);
    const removeDoors = this.world.add(leaves);
    this.removers.set(`floor${i}`, () => (removeStatic(), removeDoors()));
  }

  clearFloor(i: number): void {
    this.removers.get(`floor${i}`)?.();
    this.removers.delete(`floor${i}`);
    this.derived.delete(i);
    for (const id of [...this.doors.keys()]) if (id.startsWith(`${i}/`)) this.doors.delete(id);
  }

  /** Entrances get their leaves here so they exist even before any interior does. */
  setEntrances(leaves: { id: string; a: Pt; b: Pt; z0: number; z1: number }[]): void {
    this.removers.get('entrances')?.();
    const list = leaves.map((l) => {
      const b = this.place({ ...l, r: 0.05 });
      b.active = this.doors.get(l.id)?.active ?? true;
      this.doors.set(l.id, b);
      return b;
    });
    this.removers.set('entrances', this.world.add(list));
  }

  contains(x: number, y: number): boolean {
    return pointInPolygon(toBuilding(this.spec.frame, [x, y]), this.spec.footprint);
  }

  /** The storey whose floor is at or just below a height, counting landings as the floor they leave from. */
  floorAt(z: number): number {
    let best = 0;
    for (const f of this.spec.floors) if (z >= f.elevation - f.height * 0.45) best = f.index;
    return best;
  }

  roomAt(x: number, y: number, floor: number): Room | null {
    const p = toBuilding(this.spec.frame, [x, y]);
    return this.derived.get(floor)?.rooms.find((r) => pointInPolygon(p, r.polygon)) ?? null;
  }

  /** A clear place to stand on a storey: the public space next to the stairs, else the landing, else the largest room. */
  arrival(floor: number): Pt | null {
    const rooms = (this.derived.get(floor)?.rooms ?? []).filter((r) => r.type !== 'void' && r.accessible);
    if (this.shape) {
      const landing = this.shape.toPlan(this.shape.landing * 0.5, this.shape.width / 2);
      return toScene(this.spec.frame, this.clearSpotNear(landing, rooms.filter((r) => roomInfo(r.type).circulation && r.type !== 'stairs')) ?? landing);
    }
    const largest = rooms.sort((a, b) => b.area - a.area)[0];
    return largest ? toScene(this.spec.frame, largest.centre) : null;
  }

  /** The nearest spot within a few metres that is at least an arm's length from every wall of its room. */
  private clearSpotNear(to: Pt, rooms: Room[]): Pt | null {
    let best: Pt | null = null;
    let nearest = 7;
    for (const { polygon } of rooms) {
      const rings = [polygon.outer, ...polygon.holes];
      for (let u = to[0] - 7; u <= to[0] + 7; u += 0.35) {
        for (let v = to[1] - 7; v <= to[1] + 7; v += 0.35) {
          const d = dist(to, [u, v]);
          if (d >= nearest || !pointInPolygon([u, v], polygon)) continue;
          if (rings.some((r) => r.some((a, i) => pointSegment([u, v], a, r[(i + 1) % r.length]).d < 0.55))) continue;
          [best, nearest] = [[u, v], d];
        }
      }
    }
    return best;
  }
}

export const doorKey = (floor: number, doorId: string) => `${floor}/${doorId}`;
