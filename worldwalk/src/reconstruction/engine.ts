import { classify, MATERIAL_COLOURS } from '@/data/attributes';
import { WorldwalkError } from '@/core/errors';
import { bboxCentre, bboxOf, type LocalFrame } from '@/core/geo';
import {
  cleanPolygon, dist, dominantAngle, lerpPt, leftNormal, mapPolygon, pointInRing, pointSegment, polygonArea, rectArea, ringBounds, ringsOf, rotate, type Rect,
} from '@/core/polygon';
import { hashString, Rng } from '@/core/rng';
import type { BuildingAttributes, GeoBuilding, GeoPolygon, LonLat, Polygon, Pt, RoofShape } from '@/core/types';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from './assumptions';
import { resolveDimensions } from './dimensions';
import { shade } from './mesh';
import { toBuilding, type BuildingFrame, type BuildingOverrides, type BuildingSpec, type EdgeSpec, type Entrance, type Massing, type RoofSpec } from './spec';

export interface Surroundings {
  /** Street centre lines in scene metres, used to guess which side the entrance faces. */
  streets: Pt[][];
}

interface Neighbour {
  id: string;
  ring: Pt[];
  bounds: Rect;
  /** Metres above ground; infinite when nothing is recorded, so windows never look into a wall. */
  top: number;
}

export function toScenePolygon(p: GeoPolygon, frame: LocalFrame): Polygon {
  return mapPolygon(p as Polygon, (q) => frame.toLocal(q as LonLat));
}

/** Turns geographic records into complete, dimensioned building descriptions. */
export class BuildingReconstructionEngine {
  constructor(public assumptions: Assumptions = DEFAULT_ASSUMPTIONS) {}

  /** Reconstructs a whole area. Records with unusable outlines are skipped and reported. */
  reconstructArea(
    buildings: GeoBuilding[],
    frame: LocalFrame,
    surroundings: Surroundings = { streets: [] },
    overrides: Record<string, BuildingOverrides> = {},
  ): { specs: BuildingSpec[]; skipped: string[] } {
    const neighbours: Neighbour[] = buildings.map((b) => {
      const ring = b.footprint.outer.map((p) => frame.toLocal(p));
      const { height, levels } = b.attributes;
      return { id: b.id, ring, bounds: ringBounds(ring), top: height?.value ?? (levels ? levels.value * 3.2 : Infinity) };
    });
    const specs: BuildingSpec[] = [];
    const skipped: string[] = [];
    for (const b of buildings) {
      try {
        specs.push(this.reconstruct(b, frame, surroundings, overrides[b.id], neighbours));
      } catch {
        skipped.push(b.id);
      }
    }
    return { specs, skipped };
  }

  reconstruct(
    building: GeoBuilding,
    frame: LocalFrame,
    surroundings: Surroundings = { streets: [] },
    overrides: BuildingOverrides = {},
    neighbours: Neighbour[] = [],
  ): BuildingSpec {
    const scene = cleanPolygon(toScenePolygon(building.footprint, frame), 0.12, 0.03);
    if (!scene) throw new WorldwalkError('unsupported', 'This building’s outline is too small or damaged to rebuild.');
    const area = polygonArea(scene);
    const angle = dominantAngle(scene.outer);
    const lonLat = bboxCentre(bboxOf(building.footprint.outer));
    const bf: BuildingFrame = { origin: frame.toLocal(lonLat), angle, lonLat };
    const footprint = mapPolygon(scene, (p) => toBuilding(bf, p));
    const bounds = ringBounds(footprint.outer);
    const span = Math.min(bounds.u1 - bounds.u0, bounds.v1 - bounds.v0);
    const rectangular = area / rectArea(bounds) > 0.85;

    const category = overrides.category
      ? { value: overrides.category, basis: 'edited' as const, source: 'Set by you' }
      : classify(building.rawClass, area);
    const a = building.attributes;
    const dims = resolveDimensions(a, category.value, { areaM2: area, spanM: span, rectangular }, this.assumptions, overrides);
    const defaults = this.assumptions.categories[category.value];
    const seed = hashString(building.id);
    const rng = new Rng(seed);

    const wallColour = colourOf(a, 'facade') ?? rng.pick(defaults.wallColours);
    const roofColour = colourOf(a, 'roof') ?? (dims.roofShape.value === 'flat' ? '#6f706d' : '#7e5347');
    const edges = ringsOf(footprint).flatMap((r) =>
      r.map((p, i): EdgeSpec => {
        const q = r[(i + 1) % r.length];
        return { a: p, b: q, length: dist(p, q), coveredTo: 0 };
      }),
    );
    markPartyWalls(edges, bf, building.id, neighbours);

    const documented = [true, a.height?.basis === 'documented', !!a.levels, !!a.roofShape, category.basis !== 'assumed', !!(a.facadeColour ?? a.facadeMaterial ?? a.roofMaterial ?? a.roofColour)];
    const completeness = documented.filter(Boolean).length / documented.length;
    const score = 0.4 + (a.height ? (a.height.basis === 'documented' ? 0.3 : 0.12) : 0) + (a.levels ? 0.15 : 0) + (a.roofShape ? 0.05 : 0) + (category.basis !== 'assumed' ? 0.1 : 0);
    const material = a.facadeMaterial?.value;

    const spec: BuildingSpec = {
      id: building.id,
      name: building.name,
      seed,
      category,
      rawClass: building.rawClass,
      frame: bf,
      footprint,
      areaM2: area,
      height: dims.height,
      minHeight: dims.minHeight,
      floorCount: dims.floorCount,
      floorHeight: dims.floorHeight,
      floors: dims.floors,
      eave: dims.eave,
      roof: roofSpec(dims.roofShape.value, dims.roofHeight.value, bounds, a, angle),
      roofShape: dims.roofShape,
      roofHeight: dims.roofHeight,
      windows: { ...defaults.window },
      edges,
      entrances: [],
      wallColour,
      roofColour,
      wallMaterial: material === 'brick' ? 'brick' : material === 'glass' || material === 'metal' || category.value === 'industrial' ? 'panel' : material === 'concrete' || category.value === 'office' ? 'concrete' : 'plaster',
      colourBasis: colourOf(a, 'facade') ? 'documented' : 'assumed',
      parts: [],
      completeness,
      confidence: score >= 0.8 ? 'high' : score >= 0.55 ? 'medium' : 'low',
      notes: dims.notes,
      provenance: building.provenance,
    };
    spec.entrances = findEntrances(spec, building.entrances.map((p) => toBuilding(bf, frame.toLocal(p))), surroundings.streets);
    if (!overrides.height && !overrides.floors && !overrides.floorHeights && !overrides.roofShape) spec.parts = this.partsOf(building, spec, frame);
    return spec;
  }

  /** Recorded sub-volumes, used only when together they cover most of the outline. */
  private partsOf(building: GeoBuilding, spec: BuildingSpec, frame: LocalFrame): Massing[] {
    const out: Massing[] = [];
    let covered = 0;
    for (const part of building.parts) {
      const scene = cleanPolygon(toScenePolygon(part.footprint, frame), 0.08, 0.02);
      if (!scene) continue;
      const footprint = mapPolygon(scene, (p) => toBuilding(spec.frame, p));
      const b = ringBounds(footprint.outer);
      const area = polygonArea(footprint);
      const attributes: BuildingAttributes = { ...part.attributes, height: part.attributes.height ?? (part.attributes.levels ? undefined : building.attributes.height) };
      const d = resolveDimensions(
        { ...attributes, roofShape: attributes.roofShape ?? { value: 'flat', basis: 'assumed', source: 'No roof shape recorded' } },
        spec.category.value, { areaM2: area, spanM: Math.min(b.u1 - b.u0, b.v1 - b.v0), rectangular: false }, this.assumptions,
      );
      if (d.minHeight < 3) covered += area;
      out.push({
        footprint,
        base: d.minHeight,
        eave: d.eave,
        roof: roofSpec(d.roofShape.value, d.roofHeight.value, b, attributes, spec.frame.angle),
        wallColour: colourOf(part.attributes, 'facade') ?? spec.wallColour,
        roofColour: colourOf(part.attributes, 'roof') ?? (d.roofShape.value === 'flat' ? '#6f706d' : spec.roofColour),
      });
    }
    return covered > spec.areaM2 * 0.6 ? out : [];
  }
}

function colourOf(a: BuildingAttributes, which: 'facade' | 'roof'): string | null {
  const colour = which === 'facade' ? a.facadeColour : a.roofColour;
  const material = which === 'facade' ? a.facadeMaterial : a.roofMaterial;
  return colour?.value ?? (material ? MATERIAL_COLOURS[material.value] : null);
}

function roofSpec(shape: RoofShape, height: number, b: Rect, a: BuildingAttributes, angle: number): RoofSpec {
  const longU = b.u1 - b.u0 >= b.v1 - b.v0;
  const across = a.roofOrientation?.value === 'across';
  let axis: 'u' | 'v' = longU !== across ? 'u' : 'v';
  let fall: Pt = longU ? [0, -1] : [-1, 0];
  if (a.roofDirection) {
    const bearing = (a.roofDirection.value * Math.PI) / 180;
    fall = rotate([Math.sin(bearing), Math.cos(bearing)], -angle);
    if (shape !== 'skillion' && !a.roofOrientation) axis = Math.abs(fall[0]) > Math.abs(fall[1]) ? 'v' : 'u';
  }
  return { shape, height, axis, fall };
}

/** A wall is covered as high as the building found just outside it. */
function markPartyWalls(edges: EdgeSpec[], frame: BuildingFrame, id: string, neighbours: Neighbour[]): void {
  if (!neighbours.length) return;
  const reach = Math.max(...edges.map((e) => Math.hypot(...e.a))) + 1;
  const [ox, oy] = frame.origin;
  const near = neighbours
    .filter((n) => n.id !== id && n.bounds.u0 < ox + reach && n.bounds.u1 > ox - reach && n.bounds.v0 < oy + reach && n.bounds.v1 > oy - reach)
    .map((n) => ({ top: n.top, ring: n.ring.map((p) => toBuilding(frame, p)) }));
  if (!near.length) return;
  for (const e of edges) {
    const inward = leftNormal(e.a, e.b);
    const samples = [0.25, 0.5, 0.75].map((t): Pt => {
      const m = lerpPt(e.a, e.b, t);
      return [m[0] - inward[0] * 0.6, m[1] - inward[1] * 0.6];
    });
    const tops = samples.map((s) => Math.max(0, ...near.filter((n) => pointInRing(s, n.ring)).map((n) => n.top))).sort((a, b) => a - b);
    e.coveredTo = tops[1]; // covered along at least two thirds of its length
  }
}

function findEntrances(spec: BuildingSpec, mapped: Pt[], streets: Pt[][]): Entrance[] {
  const home = spec.category.value === 'residential' && spec.areaM2 < 400;
  const width = home ? 1.05 : 1.8;
  const height = Math.min(2.25, spec.floors[0].height - 0.4);
  const outerCount = spec.footprint.outer.length;
  const place = (edge: number, offset: number, basis: Entrance['basis']): Entrance => ({
    edge, offset: Math.max(width / 2 + 0.35, Math.min(spec.edges[edge].length - width / 2 - 0.35, offset)), width, height, basis,
  });

  const found: Entrance[] = [];
  for (const p of mapped) {
    let best = { d: 1.5, edge: -1, offset: 0 };
    spec.edges.forEach((e, i) => {
      if (e.length < width + 0.7) return;
      const hit = pointSegment(p, e.a, e.b);
      if (hit.d < best.d) best = { d: hit.d, edge: i, offset: hit.t * e.length };
    });
    if (best.edge < 0) continue;
    const e = place(best.edge, best.offset, 'documented');
    if (!found.some((f) => f.edge === e.edge && Math.abs(f.offset - e.offset) < width + 0.6)) found.push(e);
    if (found.length >= 6) break;
  }
  if (found.length) return found;

  const reach = Math.hypot(...spec.frame.origin.map(Math.abs)) + 1e4;
  const local = streets.map((l) => l.map((p) => toBuilding(spec.frame, p)));
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < outerCount; i++) {
    const e = spec.edges[i];
    if (e.length < width + 0.7) continue;
    const mid = lerpPt(e.a, e.b, 0.5);
    const inward = leftNormal(e.a, e.b);
    let street = reach;
    for (const line of local) {
      for (let k = 0; k + 1 < line.length; k++) {
        const hit = pointSegment(mid, line[k], line[k + 1]);
        const facing = (hit.q[0] - mid[0]) * inward[0] + (hit.q[1] - mid[1]) * inward[1] < 0;
        if (facing) street = Math.min(street, hit.d);
      }
    }
    const score = Math.min(e.length, 12) - Math.min(street, 60) - (e.coveredTo > 0 ? 200 : 0);
    if (score > bestScore) [best, bestScore] = [i, score];
  }
  return best < 0 ? [] : [place(best, spec.edges[best].length / 2, 'assumed')];
}

export const trimColour = (spec: BuildingSpec) => shade(spec.wallColour, 0.72);
