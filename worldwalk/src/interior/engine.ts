import { WorldwalkError } from '@/core/errors';
import { insetPolygon, leftNormal, lerpPt, pointInPolygon } from '@/core/polygon';
import { hashString } from '@/core/rng';
import type { BuildingCategory, Polygon, Pt } from '@/core/types';
import { openingsOn } from '@/reconstruction/facade';
import type { BuildingSpec } from '@/reconstruction/spec';
import { deriveFloor } from './derive';
import { furnishRoom } from './furnish';
import { layoutCells, planBuilding, type LayoutPlan } from './layout';
import { deriveMapped } from './mapped';
import { boundariesOf, connect, landingRect, linePoint, piecesOf } from './partition';
import { DEFAULT_PREFERENCES, EXTERIOR_WALL, type DerivedFloor, type Door, type FloorLayout, type InteriorModel, type InteriorPreferences, type Item, type Room } from './types';

export const SIMULATED_SOURCE = 'WORLDWALK procedural generator';

/** The space inside the exterior walls. Falls back to thinner walls on very narrow outlines. */
export function innerPolygon(spec: BuildingSpec): { polygon: Polygon; wall: number } {
  for (const wall of [EXTERIOR_WALL, 0.18, 0.06]) {
    const polygon = insetPolygon(spec.footprint, wall);
    if (polygon) return { polygon, wall };
  }
  throw new WorldwalkError('unsupported', 'This outline is too narrow to hold an interior.');
}

/** Points just inside each entrance, in building space. */
export function entryPoints(spec: BuildingSpec, depth = 0.9): Pt[] {
  return spec.entrances.map((e) => {
    const edge = spec.edges[e.edge];
    const p = lerpPt(edge.a, edge.b, e.offset / edge.length);
    const n = leftNormal(edge.a, edge.b);
    return [p[0] + n[0] * depth, p[1] + n[1] * depth];
  });
}

/** Mid-points between neighbouring windows on walls that run along an axis. */
function windowPiers(spec: BuildingSpec): { u: number[]; v: number[] } {
  const out = { u: [] as number[], v: [] as number[] };
  const floor = spec.floors[Math.min(1, spec.floors.length - 1)];
  spec.edges.forEach((e, k) => {
    const du = Math.abs(e.b[0] - e.a[0]);
    const dv = Math.abs(e.b[1] - e.a[1]);
    const axis = du > dv * 20 ? 'u' : dv > du * 20 ? 'v' : null;
    if (!axis) return;
    const list = openingsOn(spec, floor, k).filter((o) => o.kind === 'window');
    for (let i = 0; i + 1 < list.length; i++) {
      const p = lerpPt(e.a, e.b, (list[i].offset + list[i + 1].offset) / 2 / e.length);
      out[axis].push(axis === 'u' ? p[0] : p[1]);
    }
  });
  return out;
}

/**
 * Generates plausible interiors for reconstructed buildings, one storey at a time.
 * Same building, category, preferences and seed always give the same rooms.
 */
export class ProceduralInteriorEngine {
  private readonly plans = new WeakMap<BuildingSpec, Map<string, LayoutPlan>>();

  create(spec: BuildingSpec, preferences: InteriorPreferences = DEFAULT_PREFERENCES, category: BuildingCategory = spec.category.value): InteriorModel {
    const plan = this.plan(spec, category, preferences);
    return {
      buildingId: spec.id,
      classification: 'simulated',
      source: SIMULATED_SOURCE,
      category,
      preferences: { ...preferences },
      seed: hashString(`${spec.id}/${category}`),
      core: plan.core,
      floors: {},
      notes: [...plan.notes],
    };
  }

  private plan(spec: BuildingSpec, category: BuildingCategory, preferences: InteriorPreferences): LayoutPlan {
    let byKey = this.plans.get(spec);
    if (!byKey) this.plans.set(spec, (byKey = new Map()));
    const key = `${category}/${JSON.stringify(preferences)}`;
    let plan = byKey.get(key);
    if (!plan) {
      plan = planBuilding({
        inner: innerPolygon(spec).polygon,
        category,
        rawClass: spec.rawClass,
        floorCount: spec.floors.length,
        maxFloorHeight: Math.max(...spec.floors.map((f) => f.height)),
        preferences,
        entries: entryPoints(spec),
        piers: windowPiers(spec),
      });
      byKey.set(key, plan);
    }
    return plan;
  }

  /** Makes sure a storey exists. Returns the same model when it already does. */
  withFloor(spec: BuildingSpec, model: InteriorModel, index: number): InteriorModel {
    if (model.mapped || model.floors[index] || !spec.floors[index]) return model;
    return { ...model, floors: { ...model.floors, [index]: this.generateFloor(spec, model, index, hashString(`${model.seed}/${index}`)) } };
  }

  regenerateFloor(spec: BuildingSpec, model: InteriorModel, index: number, seed = Math.floor(Math.random() * 2 ** 32)): InteriorModel {
    return { ...model, floors: { ...model.floors, [index]: this.generateFloor(spec, model, index, seed) } };
  }

  private generateFloor(spec: BuildingSpec, model: InteriorModel, index: number, seed: number): FloorLayout {
    const plan = this.plan(spec, model.category, model.preferences);
    const cells = layoutCells(plan, index, seed);
    const pieces = piecesOf(plan.inner, cells);
    const doors = connect(boundariesOf(plan.inner, pieces), pieces, model.core, index === 0 ? (plan.entries[0] ?? null) : null, seed);
    const layout: FloorLayout = { index, seed, cells, doors, items: [], edited: false };
    // Leftover corners no door can reach are closed off as shafts rather than shown as rooms.
    const reached = new Set(this.derive(spec, model, layout).rooms.filter((r) => r.accessible).map((r) => r.cellId));
    for (const c of cells) if (!reached.has(c.id) && !c.fixed) c.type = 'void';
    return { ...layout, items: this.furnish(spec, model, layout) };
  }

  /** An empty storey to draw in, keeping only the stairs and shafts. */
  blankFloor(spec: BuildingSpec, model: InteriorModel, index: number): InteriorModel {
    const plan = this.plan(spec, model.category, model.preferences);
    const { u0, u1, v0, v1 } = boundsOfInner(plan.inner);
    const fixed = layoutCells(plan, index, 1).filter((c) => c.type === 'stairs' || c.type === 'elevator');
    const cells = tileAround({ u0, u1, v0, v1 }, fixed);
    const layout: FloorLayout = { index, seed: 1, cells, doors: [], items: [], edited: true };
    const pieces = piecesOf(plan.inner, cells);
    layout.doors = connect(boundariesOf(plan.inner, pieces), pieces, model.core, null, 1);
    return { ...model, floors: { ...model.floors, [index]: layout } };
  }

  /** Furniture for the whole floor, or only for the rooms named. */
  furnish(spec: BuildingSpec, model: InteriorModel, layout: FloorLayout, only?: Set<string>): Item[] {
    const derived = this.derive(spec, model, layout);
    const out: Item[] = [];
    for (const room of derived.rooms) {
      if (only && !only.has(room.cellId)) continue;
      out.push(...furnishRoom(room, doorsOf(room, layout.doors), this.keepClear(spec, model, layout.index), model.preferences.furnishing, layout.seed ^ hashString(room.id)));
    }
    return out;
  }

  /** Areas no furniture may cover: entrances and the stair landing. */
  private keepClear(spec: BuildingSpec, model: InteriorModel, index: number) {
    const zones = index === 0 ? entryPoints(spec, 1).map(([u, v]) => ({ u0: u - 0.75, u1: u + 0.75, v0: v - 0.75, v1: v + 0.75 })) : [];
    if (model.core.stairs) zones.push(landingRect(model.core.stairs));
    return zones;
  }

  derive(spec: BuildingSpec, model: InteriorModel, layoutOrIndex: FloorLayout | number): DerivedFloor {
    const index = typeof layoutOrIndex === 'number' ? layoutOrIndex : layoutOrIndex.index;
    const floor = spec.floors[index];
    if (!floor) throw new WorldwalkError('unsupported', `This building has no floor ${index}.`);
    if (model.mapped) return deriveMapped(model.mapped[index], floor);
    const layout = typeof layoutOrIndex === 'number' ? model.floors[layoutOrIndex] : layoutOrIndex;
    if (!layout) throw new WorldwalkError('unsupported', `Floor ${index} has not been generated yet.`);
    return deriveFloor({ inner: innerPolygon(spec).polygon, core: model.core, layout, floor, floorCount: spec.floors.length, entries: entryPoints(spec) });
  }
}

export function doorsOf(room: Room, doors: Door[]): Door[] {
  return doors.filter((d) => {
    const p = linePoint(d.axis, d.at, d.pos);
    return [-0.15, 0.15].some((s) => pointInPolygon(d.axis === 'u' ? [p[0] + s, p[1]] : [p[0], p[1] + s], room.polygon));
  });
}

function boundsOfInner(p: Polygon) {
  const us = p.outer.map((q) => q[0]);
  const vs = p.outer.map((q) => q[1]);
  return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

/** Fills a rectangle around fixed cells with as few rectangles as a guillotine cut needs. */
function tileAround(box: { u0: number; u1: number; v0: number; v1: number }, fixed: FloorLayout['cells']): FloorLayout['cells'] {
  const cells = [...fixed];
  let n = 0;
  const fill = (r: typeof box, inside: typeof fixed) => {
    if (r.u1 - r.u0 < 0.05 || r.v1 - r.v0 < 0.05) return;
    const f = inside.find((c) => c.rect.u0 < r.u1 - 0.01 && c.rect.u1 > r.u0 + 0.01 && c.rect.v0 < r.v1 - 0.01 && c.rect.v1 > r.v0 + 0.01);
    if (!f) {
      cells.push({ id: `b${n++}`, rect: r, type: 'hall' });
      return;
    }
    const others = inside.filter((c) => c !== f);
    const q = f.rect;
    fill({ ...r, v1: q.v0 }, others);
    fill({ ...r, v0: q.v1 }, others);
    fill({ u0: r.u0, u1: q.u0, v0: Math.max(q.v0, r.v0), v1: Math.min(q.v1, r.v1) }, others);
    fill({ u0: q.u1, u1: r.u1, v0: Math.max(q.v0, r.v0), v1: Math.min(q.v1, r.v1) }, others);
  };
  fill(box, fixed);
  return cells;
}
