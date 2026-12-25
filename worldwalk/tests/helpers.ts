import { readFileSync } from 'node:fs';
import { LocalFrame } from '@/core/geo';
import type { AreaContext, BBox, BuildingAttributes, GeoBuilding, LonLat, Pt } from '@/core/types';
import { ProceduralInteriorEngine } from '@/interior/engine';
import type { DerivedFloor, InteriorModel } from '@/interior/types';
import { WalkableBuilding } from '@/navigation/building';
import { CollisionWorld } from '@/navigation/collision';
import { DEFAULT_ASSUMPTIONS } from '@/reconstruction/assumptions';
import { BuildingReconstructionEngine } from '@/reconstruction/engine';
import type { BuildingOverrides, BuildingSpec } from '@/reconstruction/spec';

export const ORIGIN: LonLat = [4.8826, 52.3752];
export const frame = new LocalFrame(ORIGIN);

/** A made-up building for tests, given in metres around ORIGIN. */
export function building(outer: Pt[], attributes: BuildingAttributes = {}, extra: Partial<GeoBuilding> = {}): GeoBuilding {
  return {
    id: 'test:1', footprint: { outer: outer.map((p) => frame.toLonLat(p)), holes: [] }, attributes, parts: [], entrances: [],
    provenance: { provider: 'Test', dataset: 'Test', recordId: '1', license: 'none', attribution: 'none', retrievedAt: '2026-01-01T00:00:00.000Z' },
    ...extra,
  } as GeoBuilding;
}
export const rect = (w: number, d: number, x = 0, y = 0): Pt[] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
export const documented = <T>(value: T) => ({ value, basis: 'documented' as const, source: 'Test' });

export const engine = new BuildingReconstructionEngine(DEFAULT_ASSUMPTIONS);
export const interiors = new ProceduralInteriorEngine();
export const spec = (b: GeoBuilding, overrides: BuildingOverrides = {}): BuildingSpec => engine.reconstruct(b, frame, { streets: [] }, overrides);

export interface Sample {
  id: string;
  name: string;
  centre: LonLat;
  bbox: BBox;
  radius: number;
  retrievedAt: string;
  license: string;
  attribution: string;
  buildings: GeoBuilding[];
  context: AreaContext;
}
export const SAMPLES = ['amsterdam-jordaan', 'new-york-flatiron', 'paris-vosges', 'freiburg-vauban'];
export const sample = (id: string): Sample => JSON.parse(readFileSync(new URL(`../public/samples/${id}.json`, import.meta.url), 'utf8')) as Sample;
export function sampleSpecs(id: string): BuildingSpec[] {
  const s = sample(id);
  return engine.reconstructArea(s.buildings, new LocalFrame(s.centre), { streets: [] }).specs;
}

/** A building with every floor generated and solid, all doors open. */
export function walkable(s: BuildingSpec): { model: InteriorModel; floors: DerivedFloor[]; world: CollisionWorld; walk: WalkableBuilding } {
  let model = interiors.create(s);
  for (const f of s.floors) model = interiors.withFloor(s, model, f.index);
  const floors = s.floors.map((f) => interiors.derive(s, model, f.index));
  const world = new CollisionWorld();
  const walk = new WalkableBuilding(s, model.core, world);
  for (const f of floors) walk.setFloor(f);
  for (const d of walk.doors.values()) d.active = false;
  return { model, floors, world, walk };
}
