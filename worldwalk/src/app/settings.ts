import type { BasemapId, MapKind } from '@/map/types';
import { BASEMAPS } from '@/map/types';
import type { QualityMode } from '@/quality/RenderingQualityManager';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from '@/reconstruction/assumptions';

export interface Settings {
  quality: QualityMode;
  map: 'auto' | MapKind;
  basemap: BasemapId;
  terrain: boolean;
  buildings: boolean;
  labels: boolean;
  provider: 'overture' | 'overpass';
  sensitivity: number;
  invertY: boolean;
  autoDoors: boolean;
  joystick: 'auto' | 'on' | 'off';
  /** Optional, the user's own. Kept in this browser and sent only to Cesium ion. */
  ionToken: string;
  assumptions: Assumptions;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto', map: 'auto', basemap: 'night', terrain: true, buildings: true, labels: true, provider: 'overture', sensitivity: 1, invertY: false,
  autoDoors: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches, joystick: 'auto', ionToken: '', assumptions: DEFAULT_ASSUMPTIONS,
};

const KEY = 'worldwalk.settings';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const pick = <T>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Stored settings may be from an older version or damaged, so each one is checked. */
export function readSettings(store: Store | null = safeStorage()): Settings {
  const d = DEFAULT_SETTINGS;
  let raw: Partial<Settings> = {};
  try {
    raw = (JSON.parse(store?.getItem(KEY) ?? '{}') ?? {}) as Partial<Settings>;
  } catch {
    return d;
  }
  return {
    quality: pick(raw.quality, ['auto', 'low', 'balanced', 'high'] as const, d.quality),
    map: pick(raw.map, ['auto', 'globe', 'flat', 'basic'] as const, d.map),
    basemap: pick(raw.basemap, Object.keys(BASEMAPS) as BasemapId[], d.basemap),
    terrain: flag(raw.terrain, d.terrain), buildings: flag(raw.buildings, d.buildings), labels: flag(raw.labels, d.labels),
    provider: pick(raw.provider, ['overture', 'overpass'] as const, d.provider),
    sensitivity: typeof raw.sensitivity === 'number' && raw.sensitivity >= 0.3 && raw.sensitivity <= 3 ? raw.sensitivity : d.sensitivity,
    invertY: flag(raw.invertY, d.invertY), autoDoors: flag(raw.autoDoors, d.autoDoors),
    joystick: pick(raw.joystick, ['auto', 'on', 'off'] as const, d.joystick),
    ionToken: typeof raw.ionToken === 'string' ? raw.ionToken : '',
    assumptions: mergeAssumptions(raw.assumptions),
  };
}

function mergeAssumptions(raw: Partial<Assumptions> | undefined): Assumptions {
  const d = DEFAULT_ASSUMPTIONS;
  const within = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : fallback);
  const categories = { ...d.categories };
  for (const k of Object.keys(categories) as (keyof typeof categories)[]) {
    const c = raw?.categories?.[k];
    categories[k] = { ...d.categories[k], floorHeight: within(c?.floorHeight, 2.2, 12, d.categories[k].floorHeight), floors: Math.round(within(c?.floors, 1, 60, d.categories[k].floors)) };
  }
  return { ...d, roofPitchDeg: within(raw?.roofPitchDeg, 5, 60, d.roofPitchDeg), categories };
}

export function writeSettings(s: Settings, store: Store | null = safeStorage()): void {
  try {
    store?.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: settings last for this visit.
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
