/** Shared domain types. Nothing in here depends on a renderer, the DOM or a data provider. */

/** Longitude, latitude in WGS84 degrees. */
export type LonLat = [number, number];
/** Planar metres. In scene space: x east, y north. In building space: u, v along the building's own axes. */
export type Pt = [number, number];
/** Open ring: the closing vertex is not repeated. Outer rings run counter-clockwise, holes clockwise. */
export type Ring = Pt[];

export interface Polygon {
  outer: Ring;
  holes: Ring[];
}

export interface GeoPolygon {
  outer: LonLat[];
  holes: LonLat[][];
}

/** west, south, east, north in degrees. */
export type BBox = [number, number, number, number];

export const CATEGORIES = [
  'residential',
  'commercial',
  'educational',
  'office',
  'retail',
  'industrial',
] as const;
export type BuildingCategory = (typeof CATEGORIES)[number];

/**
 * How a value came to be known.
 *  documented – recorded in the source dataset
 *  derived    – computed from documented values, or a machine estimate published by the dataset
 *  assumed    – a configurable WORLDWALK default; not evidence about the real building
 *  edited     – set by the user in this project
 */
export type Basis = 'documented' | 'derived' | 'assumed' | 'edited';

export interface Sourced<T> {
  value: T;
  basis: Basis;
  /** Human-readable origin, e.g. "OpenStreetMap height tag". */
  source: string;
}

export const ROOF_SHAPES = [
  'flat',
  'gabled',
  'hipped',
  'pyramidal',
  'skillion',
  'gambrel',
  'round',
  'dome',
] as const;
export type RoofShape = (typeof ROOF_SHAPES)[number];

/** Attributes a dataset may record. Every one of them can be missing. */
export interface BuildingAttributes {
  height?: Sourced<number>;
  minHeight?: Sourced<number>;
  levels?: Sourced<number>;
  minLevel?: Sourced<number>;
  roofShape?: Sourced<RoofShape>;
  roofHeight?: Sourced<number>;
  /** Compass bearing in degrees the roof slopes down to. */
  roofDirection?: Sourced<number>;
  roofOrientation?: Sourced<'along' | 'across'>;
  roofColour?: Sourced<string>;
  roofMaterial?: Sourced<string>;
  facadeColour?: Sourced<string>;
  facadeMaterial?: Sourced<string>;
}

export interface Provenance {
  /** Provider that served the record. */
  provider: string;
  /** Dataset that created it. */
  dataset: string;
  recordId?: string;
  recordUrl?: string;
  updatedAt?: string;
  license: string;
  attribution: string;
  retrievedAt: string;
}

export interface GeoBuildingPart {
  id: string;
  footprint: GeoPolygon;
  attributes: BuildingAttributes;
}

export interface GeoBuilding {
  id: string;
  name?: string;
  /** Raw class from the dataset, e.g. "apartments". */
  rawClass?: string;
  footprint: GeoPolygon;
  attributes: BuildingAttributes;
  parts: GeoBuildingPart[];
  /** Mapped entrances, where the dataset has them. */
  entrances: LonLat[];
  address?: string;
  provenance: Provenance;
}

/** Surroundings used to dress the walkable scene. Decorative; never used for measurements. */
export interface AreaContext {
  roads: { line: LonLat[]; roadClass: string; name?: string }[];
  water: GeoPolygon[];
  green: GeoPolygon[];
  trees: LonLat[];
}

export const emptyContext = (): AreaContext => ({ roads: [], water: [], green: [], trees: [] });
