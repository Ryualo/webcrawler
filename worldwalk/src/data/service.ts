import { WorldwalkError, describeError, isCancelled } from '@/core/errors';
import { bboxAround, distanceM } from '@/core/geo';
import type { AreaContext, BBox, GeoBuilding, LonLat } from '@/core/types';
import { emptyContext } from '@/core/types';
import { coordinateResult } from './geocoding';
import type { BuildingDataProvider, ContextProvider, ElevationProvider, FetchOptions, GeocodingProvider, IndoorDataProvider, IndoorMap, PlaceResult } from './providers';
import { containing } from './tiles';

export interface Attempt {
  provider: string;
  ok: boolean;
  message?: string;
}

export interface BuildingsResult {
  buildings: GeoBuilding[];
  provider: BuildingDataProvider;
  /** Earlier providers that failed, so the UI can say why it fell back. */
  attempts: Attempt[];
}

export interface GeoDataProviders {
  buildings: BuildingDataProvider[];
  context: ContextProvider[];
  geocoding: GeocodingProvider[];
  elevation: ElevationProvider;
  indoor: IndoorDataProvider[];
}

/** The only door between the app and outside data. Handles ordering, fallback and provenance. */
export class GeoDataService {
  /** Provider id tried first; the rest follow in registration order. */
  preferred = 'overture';

  constructor(readonly providers: GeoDataProviders) {}

  private order(): BuildingDataProvider[] {
    return [...this.providers.buildings].sort((a, b) => Number(b.id === this.preferred) - Number(a.id === this.preferred));
  }

  async buildings(bbox: BBox, options: FetchOptions = {}): Promise<BuildingsResult> {
    const attempts: Attempt[] = [];
    let firstError: unknown;
    for (const provider of this.order()) {
      try {
        const buildings = await provider.fetchBuildings(bbox, options);
        attempts.push({ provider: provider.label, ok: true });
        return { buildings, provider, attempts };
      } catch (error) {
        if (isCancelled(error) || options.signal?.aborted) throw error;
        firstError ??= error;
        attempts.push({ provider: provider.label, ok: false, message: describeError(error) });
        options.onProgress?.(`${provider.label} failed, trying the next source`);
      }
    }
    if (firstError instanceof WorldwalkError && firstError.kind === 'too-large') throw firstError;
    throw new WorldwalkError(
      firstError instanceof WorldwalkError ? firstError.kind : 'unavailable',
      attempts.length ? `No building source answered. ${attempts.map((a) => a.message).join(' ')}` : 'No building source is configured.',
    );
  }

  /** The building under a point, or the nearest one within a few metres. */
  async buildingAt(point: LonLat, options: FetchOptions = {}): Promise<{ building: GeoBuilding | null; around: BuildingsResult }> {
    const around = await this.buildings(bboxAround(point, 60), options);
    const hit = containing(around.buildings, point);
    if (hit) return { building: hit, around };
    let best: GeoBuilding | null = null;
    let bestD = 12;
    for (const b of around.buildings) {
      for (const v of b.footprint.outer) {
        const d = distanceM(v, point);
        if (d < bestD) [best, bestD] = [b, d];
      }
    }
    return { building: best, around };
  }

  /** Surroundings are decoration, so failures leave them empty rather than blocking the scene. */
  async context(bbox: BBox, options: FetchOptions = {}): Promise<AreaContext> {
    for (const p of this.providers.context) {
      try {
        return await p.fetchContext(bbox, options);
      } catch (error) {
        if (isCancelled(error)) throw error;
      }
    }
    return emptyContext();
  }

  async indoor(building: GeoBuilding, options: FetchOptions = {}): Promise<IndoorMap | null> {
    let last: unknown;
    for (const p of this.providers.indoor) {
      try {
        const map = await p.fetchIndoor(building, options);
        if (map) return map;
      } catch (error) {
        if (isCancelled(error)) throw error;
        last = error;
      }
    }
    if (last) throw last;
    return null;
  }

  async elevation(point: LonLat, signal?: AbortSignal): Promise<number | null> {
    const [h] = await this.providers.elevation.sample([point], { signal });
    return Number.isFinite(h) ? h : null;
  }

  /**
   * typing=true asks only services that permit search-as-you-type.
   * offline is true when the answer came from the bundled names because every service failed.
   */
  async search(query: string, options: FetchOptions & { near?: LonLat; typing?: boolean } = {}): Promise<{ results: PlaceResult[]; offline: boolean; error?: string }> {
    const coord = coordinateResult(query);
    if (coord) return { results: [coord], offline: false };
    let error: string | undefined;
    let anyOnline = false;
    for (const g of this.providers.geocoding) {
      if (options.typing && !g.autocomplete) continue;
      try {
        const results = await g.search(query, options);
        if (g.id !== 'offline') anyOnline = true;
        if (results.length) return { results, offline: g.id === 'offline' && !!error, error };
      } catch (e) {
        if (isCancelled(e)) throw e;
        error ??= describeError(e);
      }
    }
    return { results: [], offline: !anyOnline, error };
  }
}
