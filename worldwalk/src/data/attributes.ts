import { ROOF_SHAPES, type Basis, type BuildingAttributes, type BuildingCategory, type RoofShape, type Sourced } from '@/core/types';

/** Reads OSM-style lengths: "12", "12.5 m", "12,5", "40 ft", "40'6\"". Returns metres. */
export function parseLength(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim().toLowerCase().replace(/^~|^ca\.?\s*/, '');
  const feet = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in)?)?$/.exec(text);
  if (feet) return Number(feet[1]) * 0.3048 + Number(feet[2] ?? 0) * 0.0254;
  const metres = /^(-?\d+(?:[.,]\d+)?)\s*(?:m|metres?|meters?)?$/.exec(text);
  return metres ? Number(metres[1].replace(',', '.')) : null;
}

export function parseHeight(raw: unknown): number | null {
  const v = parseLength(raw);
  // Above the tallest structure on Earth a value is a tagging slip, not a building.
  return v !== null && v > 0 && v < 1100 ? v : null;
}

export function parseLevels(raw: unknown): number | null {
  const v = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+(?:[.,]\d+)?\s*$/.test(raw) ? Number(raw.replace(',', '.')) : NaN;
  return Number.isFinite(v) && v > 0 && v <= 200 ? v : null;
}

const ROOF_ALIASES: Record<string, RoofShape> = {
  half_hipped: 'hipped',
  'half-hipped': 'hipped',
  side_hipped: 'hipped',
  'side-hipped': 'hipped',
  mansard: 'gambrel',
  saltbox: 'gabled',
  sawtooth: 'skillion',
  onion: 'dome',
  cone: 'pyramidal',
  spherical: 'dome',
  'double-saltbox': 'gabled',
  'quadruple-saltbox': 'hipped',
};

export function parseRoofShape(raw: unknown): { shape: RoofShape; approximated: boolean } | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if ((ROOF_SHAPES as readonly string[]).includes(key)) return { shape: key as RoofShape, approximated: false };
  return ROOF_ALIASES[key] ? { shape: ROOF_ALIASES[key], approximated: true } : null;
}

const NAMED_COLOURS: Record<string, string> = {
  white: '#f1efe9', black: '#2b2b2b', grey: '#8d8f90', gray: '#8d8f90', red: '#a5483b', brown: '#7d5a42', beige: '#d8c8a8',
  yellow: '#dcc06a', blue: '#5f7f9f', green: '#6f8a63', orange: '#c97b45', silver: '#b9bcbe', cream: '#e8dec4', tan: '#c9ad85',
  maroon: '#6e3029', pink: '#d8a9a2', lightgrey: '#c4c6c6', lightgray: '#c4c6c6', darkgrey: '#5a5c5d', darkgray: '#5a5c5d',
};

export function parseColour(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  if (/^#[0-9a-f]{3}$/.test(t)) return `#${[...t.slice(1)].map((c) => c + c).join('')}`;
  return NAMED_COLOURS[t.replace(/[\s_-]/g, '')] ?? null;
}

export const MATERIAL_COLOURS: Record<string, string> = {
  brick: '#96604c', concrete: '#a7a59f', glass: '#7f98a5', metal: '#a0a6a9', plaster: '#d9d2c3', stone: '#b5ab97',
  wood: '#96714c', timber_framing: '#cbbfa6', roof_tiles: '#9a5a44', tile: '#9a5a44', slate: '#565d64', copper: '#6f9a86',
  tar_paper: '#4c4d4e', asphalt: '#4c4d4e', gravel: '#8f8c84', grass: '#75885a', thatch: '#a78f5c', eternit: '#8e9190',
  sandstone: '#c9b088', limestone: '#cfc6b2', marble: '#e2dfd8', stucco: '#d9d2c3', cement_block: '#a7a59f', steel: '#a0a6a9',
};

const CATEGORY_BY_CLASS: Record<BuildingCategory, string[]> = {
  residential: ['residential', 'house', 'apartments', 'detached', 'semidetached_house', 'semi', 'terrace', 'bungalow', 'dormitory',
    'cabin', 'farm', 'houseboat', 'static_caravan', 'hut', 'villa', 'dwelling_house', 'ger', 'stilt_house', 'trullo', 'annexe'],
  commercial: ['commercial', 'hotel', 'restaurant', 'entertainment', 'cinema', 'theatre', 'pavilion', 'sports_centre', 'sports_hall',
    'grandstand', 'stadium', 'casino', 'bank', 'pub', 'hospitality', 'parking', 'train_station', 'transportation', 'terminal'],
  educational: ['education', 'educational', 'school', 'university', 'college', 'kindergarten', 'library', 'museum', 'childcare'],
  office: ['office', 'offices', 'government', 'civic', 'public', 'townhall', 'hospital', 'medical', 'clinic', 'courthouse', 'embassy',
    'fire_station', 'police', 'post_office', 'military', 'barracks', 'consulate'],
  retail: ['retail', 'supermarket', 'kiosk', 'shop', 'mall', 'department_store', 'marketplace'],
  industrial: ['industrial', 'warehouse', 'factory', 'manufacture', 'hangar', 'works', 'garage', 'garages', 'agricultural', 'barn',
    'greenhouse', 'storage_tank', 'silo', 'depot', 'service', 'shed', 'stable', 'cowshed', 'sty', 'farm_auxiliary', 'boathouse',
    'transformer_tower', 'digester', 'slurry_tank', 'bunker', 'glasshouse', 'carport'],
};

const CLASS_TO_CATEGORY = new Map<string, BuildingCategory>(
  Object.entries(CATEGORY_BY_CLASS).flatMap(([cat, names]) => names.map((n) => [n, cat as BuildingCategory] as const)),
);

export function classify(rawClass: string | undefined, areaM2: number): Sourced<BuildingCategory> {
  const known = rawClass ? CLASS_TO_CATEGORY.get(rawClass.toLowerCase()) : undefined;
  if (known) return { value: known, basis: 'derived', source: `Mapped from recorded class “${rawClass!.replace(/_/g, ' ')}”` };
  return {
    value: areaM2 > 1200 ? 'commercial' : 'residential',
    basis: 'assumed',
    source: rawClass && rawClass !== 'yes' ? `Class “${rawClass.replace(/_/g, ' ')}” has no matching layout; chosen by footprint size` : 'No class recorded; chosen by footprint size',
  };
}

export interface RawAttributes {
  height?: unknown;
  minHeight?: unknown;
  levels?: unknown;
  minLevel?: unknown;
  roofShape?: unknown;
  roofHeight?: unknown;
  roofDirection?: unknown;
  roofOrientation?: unknown;
  roofColour?: unknown;
  roofMaterial?: unknown;
  facadeColour?: unknown;
  facadeMaterial?: unknown;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** Turns raw tag values into typed attributes, dropping anything unreadable instead of guessing. */
export function readAttributes(raw: RawAttributes, source: string, heightBasis: Basis = 'documented', heightSource = source): BuildingAttributes {
  const out: BuildingAttributes = {};
  const doc = <T>(value: T, src = source): Sourced<T> => ({ value, basis: 'documented', source: src });
  const height = parseHeight(raw.height);
  if (height !== null) out.height = { value: height, basis: heightBasis, source: heightSource };
  const minHeight = parseLength(raw.minHeight);
  if (minHeight !== null && minHeight > 0 && (height === null || minHeight < height)) out.minHeight = doc(minHeight);
  const levels = parseLevels(raw.levels);
  if (levels !== null) out.levels = doc(levels);
  const minLevel = parseLevels(raw.minLevel);
  if (minLevel !== null) out.minLevel = doc(minLevel);
  const roof = parseRoofShape(raw.roofShape);
  if (roof) {
    out.roofShape = roof.approximated
      ? { value: roof.shape, basis: 'derived', source: `${source}: “${String(raw.roofShape)}”, drawn as ${roof.shape}` }
      : doc(roof.shape);
  }
  const roofHeight = parseHeight(raw.roofHeight);
  if (roofHeight !== null) out.roofHeight = doc(roofHeight);
  const dir = typeof raw.roofDirection === 'string' && COMPASS.includes(raw.roofDirection.toUpperCase())
    ? COMPASS.indexOf(raw.roofDirection.toUpperCase()) * 22.5
    : raw.roofDirection === undefined || raw.roofDirection === '' ? NaN : Number(raw.roofDirection);
  if (Number.isFinite(dir)) out.roofDirection = doc(((dir % 360) + 360) % 360);
  if (raw.roofOrientation === 'along' || raw.roofOrientation === 'across') out.roofOrientation = doc(raw.roofOrientation);
  const roofColour = parseColour(raw.roofColour);
  if (roofColour) out.roofColour = doc(roofColour);
  if (typeof raw.roofMaterial === 'string' && MATERIAL_COLOURS[raw.roofMaterial]) out.roofMaterial = doc(raw.roofMaterial);
  const facadeColour = parseColour(raw.facadeColour);
  if (facadeColour) out.facadeColour = doc(facadeColour);
  if (typeof raw.facadeMaterial === 'string' && MATERIAL_COLOURS[raw.facadeMaterial]) out.facadeMaterial = doc(raw.facadeMaterial);
  return out;
}
