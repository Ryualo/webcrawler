import type { BBox, LonLat } from '@/core/types';
import { bboxAround, formatLonLat, parseCoordinates } from '@/core/geo';
import type { RequestManager } from './http';
import type { FetchOptions, GeocodingProvider, PlaceResult } from './providers';

const HOUR = 3_600_000;

interface PhotonResponse {
  features?: {
    geometry: { coordinates: LonLat };
    properties: Record<string, unknown> & { name?: string; extent?: [number, number, number, number] };
  }[];
}

export class PhotonProvider implements GeocodingProvider {
  readonly id = 'photon';
  readonly label = 'Photon';
  readonly attribution = '© OpenStreetMap contributors, Photon by komoot';
  readonly license = 'ODbL-1.0';
  readonly autocomplete = true;
  constructor(private readonly http: RequestManager, private readonly endpoint = 'https://photon.komoot.io/api') {}

  async search(query: string, { signal, near }: FetchOptions & { near?: LonLat }): Promise<PlaceResult[]> {
    const url = new URL(this.endpoint);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '7');
    if (near) {
      // Coarse on purpose: enough to rank nearby places first, and it keeps the cache useful.
      url.searchParams.set('lon', near[0].toFixed(1));
      url.searchParams.set('lat', near[1].toFixed(1));
    }
    const data = await this.http.json<PhotonResponse>(url.toString(), { service: 'Photon search', signal, timeoutMs: 8000, retries: 0, cacheMs: 24 * HOUR });
    return (data.features ?? []).map((f, i) => {
      const p = f.properties as Record<string, string | undefined> & { extent?: [number, number, number, number] };
      const street = [p.street, p.housenumber].filter(Boolean).join(' ');
      const name = p.name || street || p.city || 'Unnamed place';
      const detail = [name === street ? undefined : street, p.district, p.city, p.state, p.country].filter((v, k, a) => v && v !== name && a.indexOf(v) === k).join(', ');
      const e = p.extent;
      return {
        id: `photon:${p.osm_type ?? ''}${p.osm_id ?? i}`, name, detail, kind: String(p.osm_value ?? p.type ?? 'place').replace(/_/g, ' '),
        position: f.geometry.coordinates, bbox: e ? ([e[0], e[3], e[2], e[1]] as BBox) : undefined, source: this.label,
      };
    });
  }
}

interface NominatimRow {
  place_id: number;
  display_name: string;
  name?: string;
  lat: string;
  lon: string;
  type?: string;
  boundingbox?: [string, string, string, string];
}

/** Nominatim forbids search-as-you-type, so it only answers submitted searches. */
export class NominatimProvider implements GeocodingProvider {
  readonly id = 'nominatim';
  readonly label = 'Nominatim';
  readonly attribution = '© OpenStreetMap contributors';
  readonly license = 'ODbL-1.0';
  readonly autocomplete = false;
  constructor(private readonly http: RequestManager, private readonly endpoint = 'https://nominatim.openstreetmap.org/search') {}

  async search(query: string, { signal }: FetchOptions): Promise<PlaceResult[]> {
    const url = `${this.endpoint}?format=jsonv2&limit=7&q=${encodeURIComponent(query)}`;
    const rows = await this.http.json<NominatimRow[]>(url, { service: 'Nominatim search', signal, timeoutMs: 10000, retries: 0, cacheMs: 24 * HOUR });
    return rows.map((r) => {
      const [first, ...rest] = r.display_name.split(', ');
      const b = r.boundingbox?.map(Number);
      return {
        id: `nominatim:${r.place_id}`, name: r.name || first, detail: rest.join(', '), kind: (r.type ?? 'place').replace(/_/g, ' '),
        position: [Number(r.lon), Number(r.lat)], bbox: b ? [b[2], b[0], b[3], b[1]] : undefined, source: this.label,
      };
    });
  }
}

/** [name, country or region, lon, lat, population] for cities; [name, w, s, e, n, lon, lat] for countries. */
export interface Gazetteer {
  cities: [string, string, number, number, number][];
  countries: [string, number, number, number, number, number, number][];
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Bundled country and city names: search keeps working with no network at all. */
export class OfflineGazetteer implements GeocodingProvider {
  readonly id = 'offline';
  readonly label = 'Bundled gazetteer';
  readonly attribution = 'GeoNames (CC BY 4.0), Natural Earth';
  readonly license = 'CC-BY-4.0';
  readonly autocomplete = true;
  constructor(private readonly load: () => Promise<Gazetteer>) {}

  async search(query: string): Promise<PlaceResult[]> {
    const q = fold(query.trim());
    if (q.length < 2) return [];
    const data = await this.load();
    const scored: { score: number; place: PlaceResult }[] = [];
    const rank = (name: string) => {
      const n = fold(name);
      return n === q ? 3 : n.startsWith(q) ? 2 : n.split(/[\s-]/).some((w) => w.startsWith(q)) ? 1 : 0;
    };
    for (const [name, w, s, e, n, lon, lat] of data.countries) {
      const r = rank(name);
      if (r) scored.push({ score: r * 100 + 50, place: { id: `ne:${name}`, name, detail: 'Country', kind: 'country', position: [lon, lat], bbox: [w, s, e, n], source: this.label } });
    }
    for (const [name, country, lon, lat, population] of data.cities) {
      const r = rank(name);
      if (r) {
        const position: LonLat = [lon, lat];
        scored.push({ score: r * 100 + Math.log10(population) * 6, place: { id: `gn:${name}:${lon}`, name, detail: country, kind: 'city', position, bbox: bboxAround(position, 4000), source: this.label } });
      }
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, 7).map((s) => s.place);
  }
}

export function coordinateResult(query: string): PlaceResult | null {
  const position = parseCoordinates(query);
  if (!position) return null;
  return { id: `coord:${position.join()}`, name: formatLonLat(position), detail: 'Coordinates', kind: 'coordinates', position, bbox: bboxAround(position, 350), source: 'Your input' };
}
