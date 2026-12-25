import type { Rect } from '@/core/polygon';
import type { BuildingCategory, Polygon, Pt } from '@/core/types';

export type FloorFinish = 'wood' | 'tile' | 'carpet' | 'concrete';

interface RoomInfo {
  label: string;
  finish: FloorFinish;
  /** People pass through these to reach other rooms. */
  circulation?: boolean;
  /** Plan colour. */
  tint: string;
}

const info = (label: string, finish: FloorFinish, tint: string, circulation = false): RoomInfo => ({ label, finish, tint, circulation });

export const ROOM_TYPES = {
  hall: info('Hall', 'wood', '#5a5347', true),
  corridor: info('Corridor', 'tile', '#4d5250', true),
  lobby: info('Lobby', 'tile', '#5d5a4c', true),
  stairs: info('Stairs', 'concrete', '#6b4f3d', true),
  elevator: info('Elevator', 'concrete', '#5f4a40'),
  void: info('Shaft', 'concrete', '#22282a'),
  living: info('Living room', 'wood', '#6a5a41'),
  kitchen: info('Kitchen', 'tile', '#5f6148'),
  dining: info('Dining room', 'wood', '#665843'),
  bedroom: info('Bedroom', 'wood', '#4d566b'),
  bathroom: info('Bathroom', 'tile', '#3f6068'),
  wc: info('WC', 'tile', '#3f6068'),
  study: info('Study', 'wood', '#5c5468'),
  utility: info('Utility room', 'tile', '#4c5355'),
  storage: info('Storage', 'concrete', '#42484a'),
  openplan: info('Open-plan office', 'carpet', '#475b62'),
  office: info('Office', 'carpet', '#50627a'),
  meeting: info('Meeting room', 'carpet', '#6a5670'),
  breakroom: info('Break room', 'tile', '#5f6148'),
  classroom: info('Classroom', 'wood', '#5a6547'),
  lab: info('Laboratory', 'tile', '#446565'),
  library: info('Library', 'carpet', '#6b5a48'),
  staffroom: info('Staff room', 'carpet', '#5c5468'),
  sales: info('Sales floor', 'tile', '#66594a'),
  shop: info('Shop unit', 'tile', '#6d5a48'),
  cafe: info('Café', 'wood', '#6d5443'),
  stockroom: info('Stockroom', 'concrete', '#474d4b'),
  guestroom: info('Guest room', 'carpet', '#4d566b'),
  workshop: info('Production hall', 'concrete', '#4a5455'),
  warehouse: info('Storage hall', 'concrete', '#4d5149'),
} satisfies Record<string, RoomInfo>;

export type RoomType = keyof typeof ROOM_TYPES;
export const roomInfo = (t: RoomType): RoomInfo => ROOM_TYPES[t];

/** A rectangle of the floor plan. Its visible room is the part inside the building's walls. */
export interface Cell {
  id: string;
  rect: Rect;
  type: RoomType;
  name?: string;
  /** Cells of one flat or suite share a unit, so no door joins two neighbours by accident. */
  unit?: number;
  /** Stairs and shafts line up through every floor and cannot be moved on one of them. */
  fixed?: boolean;
}

export type DoorKind = 'door' | 'opening' | 'elevator';

/** A door sits on a cell boundary: axis 'u' is the line u = at (door runs along v), 'v' the line v = at. */
export interface Door {
  id: string;
  axis: 'u' | 'v';
  at: number;
  /** Centre along the line. */
  pos: number;
  width: number;
  kind: DoorKind;
}

export interface Item {
  id: string;
  type: string;
  u: number;
  v: number;
  /** Radians, counter-clockwise. At 0 the item's back faces −v. */
  angle: number;
}

export interface FloorLayout {
  index: number;
  seed: number;
  cells: Cell[];
  doors: Door[];
  items: Item[];
  edited: boolean;
}

/** A dog-leg stair. Every floor's flights sit above each other. */
export interface StairSpec {
  rect: Rect;
  /** Axis the flights run along, and whether they leave the arrival landing in + or − direction. */
  run: 'u' | 'v';
  dir: 1 | -1;
  /** Depth of the landing you arrive on. */
  landing: number;
  /** Depth of the landing half way up. */
  half: number;
}

export interface CoreSpec {
  stairs: StairSpec | null;
  elevator: { rect: Rect; /** Unit vector from the car towards its doors. */ facing: Pt } | null;
}

export interface InteriorPreferences {
  /** Multiplies typical room sizes. */
  roomScale: number;
  /** 0 empty .. 1 fully furnished. */
  furnishing: number;
  corridorWidth: number;
}

export const DEFAULT_PREFERENCES: InteriorPreferences = { roomScale: 1, furnishing: 0.85, corridorWidth: 1.8 };

/**
 * Where an interior comes from. The UI must always show this.
 *  verified    – surveyed real-world data that passed review
 *  contributed – made or uploaded by people (including OSM indoor mapping); not independently checked
 *  simulated   – invented by this engine; says nothing about the real interior
 */
export type InteriorClass = 'verified' | 'contributed' | 'simulated';

export interface InteriorModel {
  buildingId: string;
  classification: InteriorClass;
  source: string;
  attribution?: string;
  category: BuildingCategory;
  preferences: InteriorPreferences;
  seed: number;
  core: CoreSpec;
  /** Generated on demand, one storey at a time. */
  floors: Record<number, FloorLayout>;
  /** Mapped rooms, when the interior comes from indoor map data instead of the generator. */
  mapped?: Record<number, MappedFloor>;
  notes: string[];
}

export interface MappedFloor {
  rooms: { id: string; name?: string; type: RoomType; polygon: Polygon }[];
  doors: Pt[];
}

export interface WallOpening {
  doorId: string;
  /** Centre along the wall from a. */
  offset: number;
  width: number;
  height: number;
  kind: DoorKind;
}

export interface WallRun {
  a: Pt;
  b: Pt;
  thickness: number;
  openings: WallOpening[];
  /** Cells on either side; what an editor drags. */
  line?: { axis: 'u' | 'v'; at: number };
}

export interface Room {
  id: string;
  cellId: string;
  type: RoomType;
  name: string;
  polygon: Polygon;
  area: number;
  centre: Pt;
  accessible: boolean;
}

/** Everything needed to draw and walk one storey, computed from a layout. */
export interface DerivedFloor {
  index: number;
  elevation: number;
  height: number;
  rooms: Room[];
  walls: WallRun[];
  /** Openings cut in the slab below: the stairwell. */
  slabHoles: Rect[];
  ceilingHoles: Rect[];
  lights: Pt[];
  items: Item[];
  issues: string[];
}

export const WALL = 0.12;
export const EXTERIOR_WALL = 0.32;
export const SLAB = 0.28;
export const DOOR_HEIGHT = 2.1;
