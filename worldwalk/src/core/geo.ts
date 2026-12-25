import turfArea from '@turf/area';
import turfDistance from '@turf/distance';
import type { BBox, GeoPolygon, LonLat, Pt } from './types';

const DEG = Math.PI / 180;
const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;

export const MAX_MERCATOR_LAT = 85.0511;

export function normaliseLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function isValidLonLat([lon, lat]: LonLat): boolean {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
}

/**
 * A local tangent plane. Uses the ellipsoid's radii of curvature at the origin, so
 * across the few kilometres of a scene the error stays in the millimetre-to-centimetre range.
 */
export class LocalFrame {
  readonly mPerDegLon: number;
  readonly mPerDegLat: number;
  constructor(readonly origin: LonLat) {
    const lat = origin[1] * DEG;
    const w2 = 1 - WGS84_E2 * Math.sin(lat) ** 2;
    const primeVertical = WGS84_A / Math.sqrt(w2);
    const meridional = (WGS84_A * (1 - WGS84_E2)) / w2 ** 1.5;
    this.mPerDegLon = primeVertical * Math.cos(lat) * DEG;
    this.mPerDegLat = meridional * DEG;
  }
  toLocal([lon, lat]: LonLat): Pt {
    return [normaliseLon(lon - this.origin[0]) * this.mPerDegLon, (lat - this.origin[1]) * this.mPerDegLat];
  }
  toLonLat([x, y]: Pt): LonLat {
    return [normaliseLon(this.origin[0] + x / this.mPerDegLon), this.origin[1] + y / this.mPerDegLat];
  }
}

export function bboxOf(points: LonLat[]): BBox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of points) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

export const bboxCentre = ([w, s, e, n]: BBox): LonLat => [(w + e) / 2, (s + n) / 2];

export function bboxAround([lon, lat]: LonLat, radiusM: number): BBox {
  const f = new LocalFrame([lon, lat]);
  const dx = radiusM / f.mPerDegLon;
  const dy = radiusM / f.mPerDegLat;
  return [lon - dx, lat - dy, lon + dx, lat + dy];
}

export const bboxesOverlap = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Width and height of a bbox in metres, measured through its centre. */
export function bboxSize(bbox: BBox): { width: number; height: number; areaM2: number } {
  const f = new LocalFrame(bboxCentre(bbox));
  const width = (bbox[2] - bbox[0]) * f.mPerDegLon;
  const height = (bbox[3] - bbox[1]) * f.mPerDegLat;
  return { width, height, areaM2: width * height };
}

const closed = (ring: LonLat[]) => (ring.length ? [...ring, ring[0]] : ring);

/** Geodesic footprint area in square metres. */
export function footprintArea(p: GeoPolygon): number {
  return turfArea({ type: 'Polygon', coordinates: [closed(p.outer), ...p.holes.map(closed)] });
}

export const distanceM = (a: LonLat, b: LonLat) => turfDistance(a, b, { units: 'meters' });

export function geoContains(p: GeoPolygon, pt: LonLat): boolean {
  const inRing = (ring: LonLat[]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return inRing(p.outer) && !p.holes.some(inRing);
}

export interface TileId {
  z: number;
  x: number;
  y: number;
}

export function lonLatToTile([lon, lat]: LonLat, z: number): TileId {
  const n = 2 ** z;
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * DEG;
  const x = Math.floor(((normaliseLon(lon) + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan(clamped)) / Math.PI) / 2) * n);
  return { z, x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** Longitude and latitude of a fractional position inside a tile (0..1 from its top-left corner). */
export function tileToLonLat({ z, x, y }: TileId, fx = 0, fy = 0): LonLat {
  const n = 2 ** z;
  const lon = ((x + fx) / n) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + fy)) / n))) / DEG;
  return [lon, lat];
}

export function tileBBox(t: TileId): BBox {
  const [w, n] = tileToLonLat(t, 0, 0);
  const [e, s] = tileToLonLat(t, 1, 1);
  return [w, s, e, n];
}

export function tilesCovering(bbox: BBox, z: number): TileId[] {
  const a = lonLatToTile([bbox[0], bbox[3]], z);
  const b = lonLatToTile([bbox[2], bbox[1]], z);
  const out: TileId[] = [];
  for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) out.push({ z, x, y });
  return out;
}

/**
 * Accepts "48.8584, 2.2945", "48.8584 2.2945", "48.8584N 2.2945E" and
 * "48°51'30\"N 2°17'40\"E". Bare numbers are read latitude first, the common written order.
 */
export function parseCoordinates(text: string): LonLat | null {
  const t = text.trim().replace(/[′’]/g, "'").replace(/[″”]/g, '"').replace(/º/g, '°');
  const plain = /^([+-]?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d{1,3}(?:\.\d+)?)$/.exec(t);
  let lat: number;
  let lon: number;
  if (plain) {
    lat = Number(plain[1]);
    lon = Number(plain[2]);
  } else {
    const part = /(\d{1,3}(?:\.\d+)?)\s*°?\s*(?:(\d{1,2}(?:\.\d+)?)\s*')?\s*(?:(\d{1,2}(?:\.\d+)?)\s*")?\s*([NSEW])/gi;
    const found = [...t.matchAll(part)];
    if (found.length !== 2 || t.replace(part, '').replace(/[\s,;]/g, '') !== '') return null;
    const read = (m: RegExpMatchArray) => {
      const value = Number(m[1]) + Number(m[2] ?? 0) / 60 + Number(m[3] ?? 0) / 3600;
      return /[SW]/i.test(m[4]) ? -value : value;
    };
    const latPart = found.find((m) => /[NS]/i.test(m[4]));
    const lonPart = found.find((m) => /[EW]/i.test(m[4]));
    if (!latPart || !lonPart) return null;
    lat = read(latPart);
    lon = read(lonPart);
  }
  return isValidLonLat([lon, lat]) ? [lon, lat] : null;
}

export function formatLonLat([lon, lat]: LonLat, digits = 5): string {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${m < 10 ? Number(m.toFixed(1)) : Math.round(m)} m`;
  return `${m < 10000 ? Number((m / 1000).toFixed(1)) : Math.round(m / 1000).toLocaleString('en')} km`;
}

/** Largest "nice" ground length that fits in maxPx, for a scale bar. */
export function scaleBar(metresPerPixel: number, maxPx: number): { metres: number; px: number } | null {
  if (!Number.isFinite(metresPerPixel) || metresPerPixel <= 0) return null;
  const max = metresPerPixel * maxPx;
  const pow = 10 ** Math.floor(Math.log10(max));
  const metres = [5, 2, 1].map((k) => k * pow).find((v) => v <= max) ?? pow;
  return { metres, px: metres / metresPerPixel };
}
