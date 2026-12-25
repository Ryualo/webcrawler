import { WorldwalkError } from '@/core/errors';
import { bboxOf, isValidLonLat } from '@/core/geo';
import { CATEGORIES, type AreaContext, type BBox, type GeoBuilding, type LonLat } from '@/core/types';
import type { Contribution } from '@/io/contributions';
import type { InteriorModel } from '@/interior/types';
import type { BuildingOverrides } from '@/reconstruction/spec';
import { openWorldwalkDB } from './db';

export const PROJECT_VERSION = 1;

/** Everything needed to reopen an area offline, exactly as it was left. */
export interface Project {
  version: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  area: { centre: LonLat; bbox: BBox; radius: number; label: string };
  /** Where the building records came from. */
  source: { provider: string; attribution: string; license: string; retrievedAt: string };
  buildings: GeoBuilding[];
  context: AreaContext;
  overrides: Record<string, BuildingOverrides>;
  interiors: Record<string, InteriorModel>;
  activeBuildingId: string | null;
  thumbnail?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  label: string;
  centre: LonLat;
  buildings: number;
  interiors: number;
  thumbnail?: string;
}

const summarise = (p: Project): ProjectSummary => ({
  id: p.id, name: p.name, updatedAt: p.updatedAt, label: p.area.label, centre: p.area.centre, buildings: p.buildings.length, interiors: Object.keys(p.interiors).length, thumbnail: p.thumbnail,
});

function storageError(error: unknown): WorldwalkError {
  if (error instanceof WorldwalkError) return error;
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return new WorldwalkError('unavailable', 'This browser’s storage is full. Delete a project or clear the map cache, then save again.');
  return new WorldwalkError('unavailable', 'This browser is blocking local storage, so nothing can be saved here. Export the project as a file instead.', String(error));
}

/** Projects and uploads, kept in this browser only. Nothing here is ever sent anywhere. */
export class LocalStorageManager {
  private async run<T>(work: (db: Awaited<ReturnType<typeof openWorldwalkDB>>) => Promise<T>): Promise<T> {
    try {
      return await work(await openWorldwalkDB());
    } catch (error) {
      throw storageError(error);
    }
  }

  saveProject(project: Project): Promise<void> {
    return this.run(async (db) => void (await db.put('projects', project)));
  }

  listProjects(): Promise<ProjectSummary[]> {
    return this.run(async (db) => (await db.getAll('projects')).map(summarise).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }

  async loadProject(id: string): Promise<Project> {
    const found = await this.run((db) => db.get('projects', id));
    if (!found) throw new WorldwalkError('empty', 'That project is no longer stored in this browser.');
    return found;
  }

  deleteProject(id: string): Promise<void> {
    return this.run((db) => db.delete('projects', id));
  }

  saveContribution(c: Contribution, file?: Blob): Promise<void> {
    return this.run(async (db) => {
      const tx = db.transaction(['contributions', 'files'], 'readwrite');
      await tx.objectStore('contributions').put(c);
      if (file) await tx.objectStore('files').put(file, c.id);
      await tx.done;
    });
  }

  listContributions(): Promise<Contribution[]> {
    return this.run(async (db) => (await db.getAll('contributions')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }

  async contributionFile(id: string): Promise<Blob> {
    const file = await this.run((db) => db.get('files', id));
    if (!file) throw new WorldwalkError('empty', 'The file behind this upload is missing.');
    return file;
  }

  deleteContribution(id: string): Promise<void> {
    return this.run(async (db) => {
      const tx = db.transaction(['contributions', 'files'], 'readwrite');
      await Promise.all([tx.objectStore('contributions').delete(id), tx.objectStore('files').delete(id), tx.done]);
    });
  }

  /** Asks the browser not to evict saved work when space runs low. */
  async persist(): Promise<boolean> {
    try {
      return (await navigator.storage?.persist?.()) ?? false;
    } catch {
      return false;
    }
  }

  async usage(): Promise<{ used: number; quota: number } | null> {
    try {
      const e = await navigator.storage?.estimate?.();
      return e?.quota ? { used: e.usage ?? 0, quota: e.quota } : null;
    } catch {
      return null;
    }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lonLat = (v: unknown): v is LonLat => Array.isArray(v) && v.length === 2 && isValidLonLat(v as LonLat);

/** Checks a project file from outside before any of it reaches the engines. */
export function parseProject(raw: unknown): Project {
  const bad = (what: string) => new WorldwalkError('bad-response', `This is not a usable WORLDWALK project: ${what}.`);
  if (!isObject(raw)) throw bad('it is not a project file');
  if (!finite(raw.version)) throw bad('it has no version');
  if (raw.version > PROJECT_VERSION) throw bad('it was made by a newer version of the app');
  const { area, buildings, source } = raw;
  if (!isObject(area) || !lonLat(area.centre) || !finite(area.radius) || !Array.isArray(area.bbox) || area.bbox.length !== 4 || !area.bbox.every(finite)) throw bad('its location is missing');
  if (!Array.isArray(buildings) || !buildings.length) throw bad('it holds no buildings');
  if (buildings.length > 20000) throw bad('it holds too many buildings');
  if (!isObject(source) || typeof source.provider !== 'string') throw bad('its data source is missing');
  for (const b of buildings) {
    if (!isObject(b) || typeof b.id !== 'string' || !isObject(b.footprint) || !Array.isArray(b.footprint.outer) || b.footprint.outer.length < 3 || !b.footprint.outer.every(lonLat)) throw bad('a building outline is damaged');
    if (!isObject(b.attributes) || !isObject(b.provenance)) throw bad('a building record is incomplete');
    if (!Array.isArray(b.footprint.holes)) b.footprint.holes = [];
    if (!Array.isArray(b.parts)) b.parts = [];
    if (!Array.isArray(b.entrances)) b.entrances = [];
  }
  const context = isObject(raw.context) ? raw.context : {};
  const list = (k: string) => (Array.isArray(context[k]) ? (context[k] as never[]) : []);
  const interiors: Record<string, InteriorModel> = {};
  for (const [id, m] of Object.entries(isObject(raw.interiors) ? raw.interiors : {})) {
    if (!isObject(m) || !isObject(m.floors) || !isObject(m.core) || !isObject(m.preferences) || !(CATEGORIES as readonly unknown[]).includes(m.category)) throw bad('an interior is damaged');
    for (const f of Object.values(m.floors)) {
      if (!isObject(f) || !Array.isArray(f.cells) || !Array.isArray(f.doors) || !Array.isArray(f.items)) throw bad('an interior floor is damaged');
      if (!f.cells.every((c) => isObject(c) && isObject(c.rect) && ['u0', 'u1', 'v0', 'v1'].every((k) => finite((c.rect as Record<string, unknown>)[k])))) throw bad('an interior floor is damaged');
    }
    const model = m as unknown as InteriorModel;
    // A file cannot vouch for itself: verification is only granted by a review in this app.
    interiors[id] = model.classification === 'verified' ? { ...model, classification: 'contributed', notes: [...(model.notes ?? []), 'Imported as user-contributed. The file said it was verified, which this app has not confirmed.'] } : { ...model, notes: model.notes ?? [] };
  }
  const all = (buildings as unknown as GeoBuilding[]).flatMap((b) => b.footprint.outer);
  const now = new Date().toISOString();
  return {
    version: PROJECT_VERSION, id: typeof raw.id === 'string' ? raw.id : crypto.randomUUID(), name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.slice(0, 120) : 'Imported project',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    area: { centre: area.centre, bbox: (area.bbox as BBox) ?? bboxOf(all), radius: Math.min(area.radius, 2000), label: typeof area.label === 'string' ? area.label : '' },
    source: { provider: source.provider, attribution: String(source.attribution ?? ''), license: String(source.license ?? ''), retrievedAt: String(source.retrievedAt ?? now) },
    buildings: buildings as unknown as GeoBuilding[],
    context: { roads: list('roads'), water: list('water'), green: list('green'), trees: list('trees') },
    overrides: isObject(raw.overrides) ? (raw.overrides as Record<string, BuildingOverrides>) : {},
    interiors, activeBuildingId: typeof raw.activeBuildingId === 'string' ? raw.activeBuildingId : null,
    thumbnail: typeof raw.thumbnail === 'string' && raw.thumbnail.startsWith('data:image/') ? raw.thumbnail : undefined,
  };
}
