import { WorldwalkError, isCancelled } from '@/core/errors';
import { bboxOf, bboxSize, geoContains, LocalFrame } from '@/core/geo';
import { cleanRing } from '@/core/polygon';
import type { BBox, GeoBuilding, GeoBuildingPart, GeoPolygon, LonLat, Ring } from '@/core/types';
import { readAttributes } from './attributes';
import type { RequestManager } from './http';
import type { BuildingDataProvider, FetchOptions, IndoorArea, IndoorDataProvider, IndoorMap } from './providers';

type LL = { lat: number; lon: number };
interface Element {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  timestamp?: string;
  tags?: Record<string, string>;
  geometry?: (LL | null)[];
  members?: { type: string; ref: number; role: string; geometry?: (LL | null)[] }[];
}
export interface OverpassResponse {
  elements: Element[];
  remark?: string;
}

const DAY = 86_400_000;
export const DEFAULT_OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

const pts = (g?: (LL | null)[]): LonLat[] => (g ?? []).filter((p): p is LL => !!p).map((p) => [p.lon, p.lat]);
const same = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];

/** Joins way fragments end to end into closed rings; unclosed leftovers are discarded. */
export function assembleRings(lines: LonLat[][]): LonLat[][] {
  const open = lines.filter((l) => l.length > 1).map((l) => [...l]);
  const rings: LonLat[][] = [];
  while (open.length) {
    let ring = open.pop()!;
    while (!same(ring[0], ring[ring.length - 1])) {
      const end = ring[ring.length - 1];
      const i = open.findIndex((l) => same(l[0], end) || same(l[l.length - 1], end));
      if (i < 0) break;
      const next = open.splice(i, 1)[0];
      ring = [...ring, ...(same(next[0], end) ? next : next.reverse()).slice(1)];
    }
    if (ring.length > 3 && same(ring[0], ring[ring.length - 1])) rings.push(ring.slice(0, -1));
  }
  return rings;
}

function orient(outer: LonLat[], holes: LonLat[][]): GeoPolygon | null {
  const f = new LocalFrame(outer[0]);
  const wind = (r: LonLat[], ccw: boolean) => cleanRing(r.map((p) => f.toLocal(p)) as Ring, ccw, 0.01, 0.001)?.map((p) => f.toLonLat(p)) ?? null;
  const o = wind(outer, true);
  return o && { outer: o, holes: holes.map((h) => wind(h, false)).filter((h): h is LonLat[] => !!h) };
}

export function elementPolygons(e: Element): GeoPolygon[] {
  if (e.type === 'way') {
    const ring = pts(e.geometry);
    if (ring.length < 4 || !same(ring[0], ring[ring.length - 1])) return [];
    const p = orient(ring.slice(0, -1), []);
    return p ? [p] : [];
  }
  const by = (role: string) => assembleRings((e.members ?? []).filter((m) => m.type === 'way' && (m.role || 'outer') === role).map((m) => pts(m.geometry)));
  const inner = by('inner');
  return by('outer')
    .map((o) => orient(o, inner.filter((h) => geoContains({ outer: o, holes: [] }, h[0]))))
    .filter((p): p is GeoPolygon => !!p);
}

const attributesOf = (t: Record<string, string>) =>
  readAttributes(
    {
      height: t.height ?? t['building:height'], minHeight: t.min_height, levels: t['building:levels'], minLevel: t['building:min_level'],
      roofShape: t['roof:shape'], roofHeight: t['roof:height'], roofDirection: t['roof:direction'], roofOrientation: t['roof:orientation'],
      roofColour: t['roof:colour'], roofMaterial: t['roof:material'], facadeColour: t['building:colour'], facadeMaterial: t['building:material'],
    },
    'OpenStreetMap',
  );

export function parseOverpassBuildings(response: OverpassResponse, retrievedAt: string): GeoBuilding[] {
  const buildings: GeoBuilding[] = [];
  const parts: GeoBuildingPart[] = [];
  const entrances: LonLat[] = [];
  const seen = new Set<string>();
  for (const e of response.elements ?? []) {
    const t = e.tags ?? {};
    const key = `${e.type}/${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.type === 'node') {
      if (t.entrance && t.entrance !== 'no' && e.lon !== undefined && e.lat !== undefined) entrances.push([e.lon, e.lat]);
      continue;
    }
    const polygons = elementPolygons(e);
    if (t['building:part'] && t['building:part'] !== 'no') {
      polygons.forEach((footprint, i) => parts.push({ id: `osm:${key}${i ? `#${i}` : ''}`, footprint, attributes: attributesOf(t) }));
      if (!t.building) continue;
    }
    if (!t.building || t.building === 'no' || t.location === 'underground') continue;
    polygons.forEach((footprint, i) =>
      buildings.push({
        id: `osm:${key}${i ? `#${i}` : ''}`,
        name: t.name,
        rawClass: t.building === 'yes' ? (t.amenity ?? (t.shop ? 'retail' : t.office ? 'office' : t.tourism) ?? 'yes') : t.building,
        footprint,
        attributes: attributesOf(t),
        parts: [],
        entrances: [],
        address: [t['addr:street'] && `${t['addr:street']} ${t['addr:housenumber'] ?? ''}`.trim(), t['addr:city']].filter(Boolean).join(', ') || undefined,
        provenance: {
          provider: 'Overpass API', dataset: 'OpenStreetMap', recordId: key, recordUrl: `https://www.openstreetmap.org/${key}`, updatedAt: e.timestamp,
          license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', retrievedAt,
        },
      }),
    );
  }
  for (const b of buildings) {
    const box = bboxOf(b.footprint.outer);
    const inBox = ([x, y]: LonLat) => x >= box[0] - 1e-6 && x <= box[2] + 1e-6 && y >= box[1] - 1e-6 && y <= box[3] + 1e-6;
    b.entrances = entrances.filter(inBox);
    b.parts = parts.filter((p) => {
      const c = bboxOf(p.footprint.outer);
      const mid: LonLat = [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2];
      return p.id !== b.id && inBox(mid) && geoContains(b.footprint, mid);
    });
  }
  return buildings;
}

/** Live OpenStreetMap data through the public Overpass API. */
export class OverpassProvider implements BuildingDataProvider, IndoorDataProvider {
  readonly id = 'overpass';
  readonly label = 'OpenStreetMap (Overpass)';
  readonly attribution = '© OpenStreetMap contributors';
  readonly license = 'ODbL-1.0';
  readonly maxAreaM2 = 4_000_000;

  constructor(
    private readonly http: RequestManager,
    private readonly endpoints: string[] = DEFAULT_OVERPASS,
  ) {}

  private async query(ql: string, options: FetchOptions, cacheMs: number): Promise<OverpassResponse> {
    let last: unknown;
    for (const endpoint of this.endpoints) {
      try {
        const data = await this.http.json<OverpassResponse>(endpoint, {
          service: 'Overpass', method: 'POST', body: `data=${encodeURIComponent(ql)}`,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: options.signal, timeoutMs: 40000, retries: 0, cacheMs,
        });
        if (data.remark && /error|timed out|out of memory/i.test(data.remark) && !data.elements?.length) {
          throw new WorldwalkError('unavailable', 'OpenStreetMap could not finish that query. Try a smaller area.', data.remark);
        }
        return data;
      } catch (error) {
        if (isCancelled(error)) throw error;
        last = error;
      }
    }
    throw last ?? new WorldwalkError('unavailable', 'No Overpass server is configured.');
  }

  async fetchBuildings(bbox: BBox, options: FetchOptions): Promise<GeoBuilding[]> {
    if (bboxSize(bbox).areaM2 > this.maxAreaM2) throw new WorldwalkError('too-large', 'That area is too large for a live OpenStreetMap query. Draw a smaller one.');
    options.onProgress?.('Querying OpenStreetMap');
    const b = `(${[bbox[1], bbox[0], bbox[3], bbox[2]].map((v) => v.toFixed(6)).join(',')})`;
    const ql = `[out:json][timeout:30][maxsize:67108864];(way["building"]${b};relation["building"]["type"="multipolygon"]${b};way["building:part"]${b};relation["building:part"]${b};node["entrance"]${b};);out meta geom qt;`;
    const data = await this.query(ql, options, 7 * DAY);
    return parseOverpassBuildings(data, new Date().toISOString());
  }

  async fetchIndoor(building: GeoBuilding, options: FetchOptions): Promise<IndoorMap | null> {
    const box = bboxOf(building.footprint.outer);
    const b = `(${[box[1], box[0], box[3], box[2]].map((v) => v.toFixed(7)).join(',')})`;
    const ql = `[out:json][timeout:25];(way["indoor"]${b};relation["indoor"]["type"="multipolygon"]${b};node["door"]${b};node["indoor"="door"]${b};);out body geom qt;`;
    return parseIndoor(await this.query(ql, options, 7 * DAY), building);
  }
}

/** OSM levels: "2", "0;1", "0-3", "-1". */
export function parseLevelList(raw: string | undefined): number[] {
  if (!raw) return [0];
  const out: number[] = [];
  for (const piece of raw.split(';')) {
    const range = /^\s*(-?\d+)\s*-\s*(-?\d+)\s*$/.exec(piece);
    if (range) for (let l = Number(range[1]); l <= Number(range[2]) && out.length < 200; l++) out.push(l);
    else if (/^\s*-?\d+(\.\d+)?\s*$/.test(piece)) out.push(Number(piece));
  }
  return out.length ? out : [0];
}

export function parseIndoor(response: OverpassResponse, building: GeoBuilding): IndoorMap | null {
  const areas: IndoorArea[] = [];
  const doors: IndoorMap['doors'] = [];
  for (const e of response.elements ?? []) {
    const t = e.tags ?? {};
    if (e.type === 'node') {
      if (e.lon !== undefined && e.lat !== undefined) for (const level of parseLevelList(t.level)) doors.push({ position: [e.lon, e.lat], level });
      continue;
    }
    if (!['room', 'corridor', 'area'].includes(t.indoor)) continue;
    const kind: IndoorArea['kind'] = t.stairs === 'yes' || t.room === 'stairs' ? 'stairs' : t.highway === 'elevator' || t.room === 'elevator' ? 'elevator' : (t.indoor as IndoorArea['kind']);
    for (const polygon of elementPolygons(e)) {
      const box = bboxOf(polygon.outer);
      if (!geoContains(building.footprint, [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])) continue;
      for (const level of parseLevelList(t.level)) {
        areas.push({ id: `osm:${e.type}/${e.id}@${level}`, level, kind, name: t.name ?? t.ref ?? t.room?.replace(/_/g, ' '), polygon });
      }
    }
  }
  if (!areas.length) return null;
  return { areas, doors, source: 'OpenStreetMap indoor mapping', attribution: '© OpenStreetMap contributors (ODbL)' };
}
