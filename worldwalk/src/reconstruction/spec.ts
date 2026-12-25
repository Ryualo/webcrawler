import { rotate } from '@/core/polygon';
import type { BuildingCategory, LonLat, Polygon, Provenance, Pt, RoofShape, Sourced } from '@/core/types';

export interface RoofSpec {
  shape: RoofShape;
  height: number;
  /** Building axis the ridge follows. */
  axis: 'u' | 'v';
  /** Unit vector, building frame, pointing down the slope of a skillion roof. */
  fall: Pt;
}

/** A simple extruded volume with a roof. */
export interface Massing {
  footprint: Polygon;
  base: number;
  eave: number;
  roof: RoofSpec;
  wallColour: string;
  roofColour: string;
}

export interface FloorSpec {
  index: number;
  /** Top of the floor slab above ground, metres. */
  elevation: number;
  height: number;
}

export interface EdgeSpec {
  a: Pt;
  b: Pt;
  length: number;
  /** Party wall: another building stands against it up to this height, so there are no openings below. */
  coveredTo: number;
}

export interface Entrance {
  edge: number;
  /** Centre of the door along the edge, metres from its start. */
  offset: number;
  width: number;
  height: number;
  basis: 'documented' | 'assumed';
}

/** Where a building sits in the scene. Building space is axis-aligned with its longest walls. */
export interface BuildingFrame {
  origin: Pt;
  angle: number;
  lonLat: LonLat;
}

export const toScene = (f: BuildingFrame, p: Pt): Pt => {
  const r = rotate(p, f.angle);
  return [r[0] + f.origin[0], r[1] + f.origin[1]];
};
export const toBuilding = (f: BuildingFrame, p: Pt): Pt => rotate([p[0] - f.origin[0], p[1] - f.origin[1]], -f.angle);

export interface WindowStyle {
  module: number;
  width: number;
  height: number;
  sill: number;
}

export interface BuildingSpec {
  id: string;
  name?: string;
  seed: number;
  category: Sourced<BuildingCategory>;
  rawClass?: string;
  frame: BuildingFrame;
  footprint: Polygon;
  areaM2: number;
  /** Total height including the roof. */
  height: Sourced<number>;
  minHeight: number;
  floorCount: Sourced<number>;
  floorHeight: Sourced<number>;
  floors: FloorSpec[];
  eave: number;
  roof: RoofSpec;
  roofShape: Sourced<RoofShape>;
  roofHeight: Sourced<number>;
  windows: WindowStyle;
  edges: EdgeSpec[];
  entrances: Entrance[];
  wallColour: string;
  roofColour: string;
  wallMaterial: 'brick' | 'plaster' | 'concrete' | 'panel';
  colourBasis: 'documented' | 'assumed';
  /** Recorded sub-volumes. When present they replace the simple extrusion from a distance. */
  parts: Massing[];
  /** Share of the six describing fields the dataset records, 0..1. */
  completeness: number;
  confidence: 'high' | 'medium' | 'low';
  notes: string[];
  provenance: Provenance;
}

/** User changes, applied on top of the data and labelled "edited". */
export interface BuildingOverrides {
  category?: BuildingCategory;
  height?: number;
  floors?: number;
  /** Per-floor heights, metres; missing entries keep the common height. */
  floorHeights?: Record<number, number>;
  roofShape?: RoofShape;
}
