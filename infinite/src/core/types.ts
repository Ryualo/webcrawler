/** Shared data types. Everything that crosses the worker boundary is plain data. */

export const CHUNK = 64;
export const GRID = 33; // terrain vertices per chunk side (2 m spacing)
export const STEP = CHUNK / (GRID - 1);

export enum Biome {
  Gardens = 0,
  Monolith = 1,
  Flooded = 2,
  Fields = 3,
  City = 4,
}
export const BIOME_COUNT = 5;
export const BIOME_NAMES = ['The Gardens', 'The Architecture', 'The Flooded District', 'The Open Fields', 'The Silent City'];

export type Theme = 'library' | 'museum' | 'hotel' | 'hall' | 'cistern' | 'conservatory' | 'stairwell';

export type ObjectKind =
  | 'bench'
  | 'note'
  | 'photo'
  | 'book'
  | 'clock'
  | 'sign'
  | 'suitcase'
  | 'shoes'
  | 'chair'
  | 'phone'
  | 'mirror'
  | 'orb'
  | 'radio'
  | 'umbrella'
  | 'reddoor';

/** A discoverable thing. `id` is stable for a given seed. */
export interface WorldObject {
  id: string;
  kind: ObjectKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  seed: number;
  /** Set when the director moved it here from somewhere the player saw it. */
  origin?: string;
}

export interface StructureInfo {
  id: string;
  kind: string;
  name: string;
  x: number;
  y: number;
  z: number;
  r: number;
  /** Absolute seed that shapes this structure. */
  seed: number;
  enterable: boolean;
  /** Safe to remove or rebuild without cutting a route. */
  mutable: boolean;
}

export interface PlaceInfo {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  r: number;
}

/** A doorway that leads through a bent passage. Frame: opening centre at floor, yaw = inward heading. */
export interface PassageInfo {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Interior theme hint for the far side. */
  theme?: Theme;
  hasDoor: boolean;
}

export interface LightInfo {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  radius: number;
  room: number;
  /** 0 always on, 1 lit at night, 2 flickers. */
  mode: number;
}

export type EmitterKind = 'lamp' | 'water' | 'clock' | 'leaves' | 'mast' | 'drip' | 'vent' | 'radio' | 'bridge';
export interface EmitterInfo {
  kind: EmitterKind;
  x: number;
  y: number;
  z: number;
}

/**
 * Colliders are packed into a Float32Array, COL_STRIDE floats each:
 * type, cx, cy, cz, hx, hy, hz, sin, cos
 * type 0: box, 1: cylinder (hx = radius), 2: ramp (top rises from -hy to +hy along local +z)
 */
export const COL_STRIDE = 9;
export const COL_BOX = 0;
export const COL_CYL = 1;
export const COL_RAMP = 2;

export interface GeometryData {
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  aux: Float32Array;
  color: Uint8Array;
  mat: Uint8Array;
  index: Uint32Array;
  /** min xyz, max xyz */
  bounds: Float32Array;
}

/** x, y, z, yaw, scale, species, tintSeed per tree */
export const TREE_STRIDE = 7;

/** A lasting change the world has made to a chunk. */
export type ChunkMod =
  | { t: 'removeObject'; id: string }
  | { t: 'addObject'; id: string; kind: ObjectKind; seed: number; slot: number; origin: string }
  | { t: 'tree'; index: number; species: number; scale: number }
  | { t: 'absent'; sid: string }
  | { t: 'rebuild'; sid: string; n: number }
  | { t: 'feature'; sid: string; n: number }
  | { t: 'duplicate'; cx: number; cz: number };

export interface InteriorMods {
  variant: number;
  extraRooms: number;
}

export interface ChunkData {
  cx: number;
  cz: number;
  biome: Biome;
  urban: boolean;
  heights: Float32Array; // GRID*GRID
  terrainPos: Float32Array;
  terrainNormal: Int8Array;
  terrainA: Uint8Array; // garden, monolith, flooded, city
  terrainB: Uint8Array; // grass, path, litter, tone
  minY: number;
  maxY: number;
  arch: GeometryData | null;
  colliders: Float32Array;
  trees: Float32Array;
  objects: WorldObject[];
  structures: StructureInfo[];
  places: PlaceInfo[];
  passages: PassageInfo[];
  lights: LightInfo[];
  emitters: EmitterInfo[];
  /** Free ground spots where an object can be put: x, y, z, yaw */
  slots: Float32Array;
}

export interface InteriorData {
  id: string;
  theme: Theme;
  name: string;
  variant: number;
  arch: GeometryData;
  beams: GeometryData | null;
  colliders: Float32Array;
  trees: Float32Array;
  objects: WorldObject[];
  passages: PassageInfo[];
  lights: LightInfo[];
  emitters: EmitterInfo[];
  hasWater: boolean;
  rooms: { x0: number; z0: number; x1: number; z1: number; y: number; h: number }[];
}

export interface MegaInfo {
  id: string;
  kind: string;
  name: string;
  x: number;
  z: number;
  y: number;
  seed: number;
  r: number;
  height: number;
}

export interface MegaData {
  info: MegaInfo;
  arch: GeometryData;
  colliders: Float32Array;
}

export interface FarFieldData {
  cx: number;
  cz: number;
  position: Float32Array;
  normal: Int8Array;
  a: Uint8Array;
  b: Uint8Array;
  index: Uint32Array;
  /** x, y, z, w, h, d, yaw, tone per box */
  boxes: Float32Array;
}
