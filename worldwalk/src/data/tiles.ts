import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { geoContains, tileToLonLat, type TileId } from '@/core/geo';
import { cleanRing, polygonArea, signedArea, unite } from '@/core/polygon';
import { emptyContext, type AreaContext, type Basis, type GeoBuilding, type GeoBuildingPart, type GeoPolygon, type LonLat, type Polygon, type Ring } from '@/core/types';
import { readAttributes } from './attributes';

export interface DecodedBuilding extends GeoBuilding {
  /** Neighbouring tiles this feature was cut against, as [dx, dy]. Empty when it is whole. */
  cut: [number, number][];
}

interface OvertureSource {
  dataset?: string;
  record_id?: string;
  update_time?: string;
  license?: string;
}

function parseJson<T>(raw: unknown): T | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Overture refers to OSM objects as w123@4 / r123@1 / n123@2. */
function osmUrl(recordId?: string): string | undefined {
  const m = /^([wrn])(\d+)/.exec(recordId ?? '');
  if (!m) return undefined;
  return `https://www.openstreetmap.org/${{ w: 'way', r: 'relation', n: 'node' }[m[1]]}/${m[2]}`;
}

/** Heights in Overture come from surveys and mappers, but also from satellite-image models. Say which. */
function heightBasis(source: string | undefined): { basis: Basis; label: string } {
  if (!source) return { basis: 'documented', label: 'Overture Maps' };
  const modelled = /\bML\b|microsoft|google|open buildings/i.test(source);
  return { basis: modelled ? 'derived' : 'documented', label: modelled ? `${source} (machine estimate)` : `${source} via Overture Maps` };
}

function polygons(feature: VectorTileFeature, tile: TileId): { geo: GeoPolygon[]; cut: [number, number][] } {
  const extent = feature.extent;
  const rings = feature.loadGeometry();
  const geo: GeoPolygon[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    const pts = ring.slice(0, -1);
    const planar: Ring = pts.map((p) => {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
      return [p.x, -p.y];
    });
    if (planar.length < 3) continue;
    // Exterior rings are clockwise on screen (MVT spec), which is negative area with y pointing up.
    const outer = signedArea(planar) < 0;
    const lonLat = pts.map((p) => tileToLonLat(tile, p.x / extent, p.y / extent));
    if (outer || !geo.length) geo.push({ outer: outer ? lonLat.reverse() : lonLat, holes: [] });
    else geo[geo.length - 1].holes.push(lonLat.reverse());
  }
  const cut: [number, number][] = [];
  if (minX < 0) cut.push([-1, 0]);
  if (maxX > extent) cut.push([1, 0]);
  if (minY < 0) cut.push([0, -1]);
  if (maxY > extent) cut.push([0, 1]);
  return { geo, cut };
}

export function decodeBuildingTile(data: ArrayBuffer, tile: TileId, retrievedAt: string): DecodedBuilding[] {
  const vt = new VectorTile(new PbfReader(new Uint8Array(data)));
  const out: DecodedBuilding[] = [];
  const byId = new Map<string, DecodedBuilding>();
  const layer = vt.layers.building;
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, unknown>;
    if (f.type !== 3 || p.is_underground === true) continue;
    const { geo, cut } = polygons(f, tile);
    if (!geo.length) continue;
    const src = parseJson<OvertureSource[]>(p.sources)?.[0] ?? {};
    const names = parseJson<{ primary?: string }>(p.names);
    const h = heightBasis(p['@height_source'] as string | undefined);
    const id = `overture:${String(p.id)}`;
    const building: DecodedBuilding = {
      id,
      name: names?.primary ?? (p['@name'] as string | undefined),
      rawClass: (p.class ?? p.subtype) as string | undefined,
      footprint: geo.length === 1 ? geo[0] : mergeGeo(geo),
      attributes: attributes(p, h),
      parts: [],
      entrances: [],
      cut,
      provenance: {
        provider: 'Overture Maps',
        dataset: src.dataset ?? 'Overture Maps',
        recordId: src.record_id,
        recordUrl: osmUrl(src.record_id),
        updatedAt: src.update_time,
        license: src.license ?? 'ODbL-1.0',
        attribution: '© OpenStreetMap contributors, Overture Maps Foundation',
        retrievedAt,
      },
    };
    out.push(building);
    byId.set(id, building);
  }
  const parts = vt.layers.building_part;
  for (let i = 0; parts && i < parts.length; i++) {
    const f = parts.feature(i);
    const p = f.properties as Record<string, unknown>;
    if (f.type !== 3 || p.is_underground === true) continue;
    const { geo } = polygons(f, tile);
    const owner = byId.get(`overture:${String(p.building_id)}`);
    if (!owner) continue;
    for (const [k, footprint] of geo.entries()) {
      owner.parts.push({
        id: `overture:${String(p.id)}${k ? `#${k}` : ''}`,
        footprint,
        attributes: attributes(p, heightBasis(p['@height_source'] as string | undefined)),
      });
    }
  }
  return out;
}

const attributes = (p: Record<string, unknown>, h: { basis: Basis; label: string }) =>
  readAttributes(
    {
      height: p.height, minHeight: p.min_height, levels: p.num_floors, minLevel: p.min_floor, roofShape: p.roof_shape,
      roofHeight: p.roof_height, roofDirection: p.roof_direction, roofOrientation: p.roof_orientation, roofColour: p.roof_color,
      roofMaterial: p.roof_material, facadeColour: p.facade_color, facadeMaterial: p.facade_material,
    },
    'OpenStreetMap via Overture Maps',
    h.basis,
    h.label,
  );

/** Joins pieces of one outline, keeping the largest connected result. Works in scaled degrees. */
export function mergeGeo(pieces: GeoPolygon[]): GeoPolygon {
  const [lon0, lat0] = pieces[0].outer[0];
  const k = Math.cos((lat0 * Math.PI) / 180);
  const S = 111320;
  const local = (r: LonLat[]): Ring => r.map(([a, b]) => [(a - lon0) * S * k, (b - lat0) * S]);
  const back = (r: Ring): LonLat[] => r.map(([x, y]) => [lon0 + x / (S * k), lat0 + y / S]);
  const polys = pieces
    .map((p): Polygon | null => {
      const outer = cleanRing(local(p.outer), true, 0.01, 0.001);
      return outer && { outer, holes: p.holes.map((h) => cleanRing(local(h), false, 0.01, 0.001)).filter((h): h is Ring => !!h) };
    })
    .filter((p): p is Polygon => !!p);
  if (!polys.length) return pieces[0];
  const joined = unite(polys[0], ...polys.slice(1)).sort((a, b) => polygonArea(b) - polygonArea(a))[0];
  return joined ? { outer: back(joined.outer), holes: joined.holes.map(back) } : pieces[0];
}

/** Stitches buildings that straddle tile edges back together. */
export function mergeTiles(tiles: DecodedBuilding[][]): GeoBuilding[] {
  const groups = new Map<string, DecodedBuilding[]>();
  for (const b of tiles.flat()) {
    const g = groups.get(b.id);
    if (g) g.push(b);
    else groups.set(b.id, [b]);
  }
  return [...groups.values()].map((group) => {
    const { cut: _cut, ...first } = group[0];
    if (group.length === 1) return first;
    const parts = new Map<string, GeoBuildingPart[]>();
    for (const part of group.flatMap((g) => g.parts)) parts.set(part.id, [...(parts.get(part.id) ?? []), part]);
    return {
      ...first,
      footprint: group.some((g) => g.cut.length) ? mergeGeo(group.map((g) => g.footprint)) : first.footprint,
      parts: [...parts.values()].map((ps) => (ps.length === 1 ? ps[0] : { ...ps[0], footprint: mergeGeo(ps.map((p) => p.footprint)) })),
    };
  });
}

export function decodeRoadTile(data: ArrayBuffer, tile: TileId): AreaContext['roads'] {
  const layer = new VectorTile(new PbfReader(new Uint8Array(data))).layers.segment;
  const out: AreaContext['roads'] = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, unknown>;
    if (f.type !== 2 || p.subtype !== 'road') continue;
    if (/is_tunnel|is_under_construction/.test(String(p.road_flags ?? ''))) continue;
    for (const line of f.loadGeometry()) {
      out.push({
        line: line.map((q) => tileToLonLat(tile, q.x / f.extent, q.y / f.extent)),
        roadClass: String(p.class ?? 'unknown'),
        name: p['@name'] as string | undefined,
      });
    }
  }
  return out;
}

const GREEN = /park|grass|garden|forest|wood|meadow|recreation|cemetery|playground|pitch|village_green|scrub|heath|orchard|golf/;

export function decodeBaseTile(data: ArrayBuffer, tile: TileId): Omit<AreaContext, 'roads'> {
  const vt = new VectorTile(new PbfReader(new Uint8Array(data)));
  const out = emptyContext();
  const polys = (name: string, keep: (p: Record<string, unknown>) => boolean, into: GeoPolygon[]) => {
    const layer = vt.layers[name];
    for (let i = 0; layer && i < layer.length; i++) {
      const f = layer.feature(i);
      const p = f.properties as Record<string, unknown>;
      if (f.type === 3 && keep(p)) into.push(...polygons(f, tile).geo);
    }
  };
  polys('water', () => true, out.water);
  const isGreen = (p: Record<string, unknown>) => GREEN.test(`${String(p.class ?? '')} ${String(p.subtype ?? '')}`);
  polys('land_use', isGreen, out.green);
  polys('land', isGreen, out.green);
  const land = vt.layers.land;
  for (let i = 0; land && i < land.length; i++) {
    const f = land.feature(i);
    if (f.type !== 1 || !/tree/.test(`${String(f.properties.subtype)} ${String(f.properties.class)}`)) continue;
    for (const group of f.loadGeometry()) for (const q of group) out.trees.push(tileToLonLat(tile, q.x / f.extent, q.y / f.extent));
  }
  return { water: out.water, green: out.green, trees: out.trees };
}

export const containing = (buildings: GeoBuilding[], pt: LonLat) => buildings.find((b) => geoContains(b.footprint, pt)) ?? null;
