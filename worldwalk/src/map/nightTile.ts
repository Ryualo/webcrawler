import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { TileId } from '@/core/geo';
import type { LonLat } from '@/core/types';

/** Vector data covering a tile, possibly from a lower zoom. */
export interface VectorSource {
  tile: TileId;
  data: ArrayBuffer;
}

export interface NightTileInput {
  tile: TileId;
  size: number;
  /** (grid × grid) elevations covering the tile edge to edge, or null when terrain is unavailable. */
  heights: Float32Array | null;
  grid: number;
  /** Coastlines and borders near the tile. */
  land: LonLat[][];
  borders: LonLat[][];
  base?: VectorSource;
  roads?: VectorSource;
}

type Rgb = [number, number, number];
const SEA_DEEP: Rgb = [7, 14, 18];
const SEA: Rgb = [13, 29, 36];
/** Land tints by elevation, dark valleys to warm summits. */
const RAMP: [number, Rgb][] = [[-50, [24, 33, 31]], [80, [28, 38, 34]], [500, [38, 45, 37]], [1400, [54, 53, 42]], [2800, [78, 69, 55]], [4600, [120, 110, 96]], [6500, [160, 154, 145]]];
export const CONTOUR_STEP = [2000, 2000, 1000, 1000, 1000, 500, 500, 500, 200, 200, 100, 100, 50, 20, 20, 10, 10, 10, 10, 10];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const TINT = (() => {
  // One lookup per 10 m keeps the pixel loop free of searches.
  const out: Rgb[] = [];
  for (let h = -50; h <= 6500; h += 10) {
    let i = 0;
    while (i < RAMP.length - 2 && h > RAMP[i + 1][0]) i++;
    const [h0, a] = RAMP[i];
    const [h1, b] = RAMP[i + 1];
    out.push(mix(a, b, (h - h0) / (h1 - h0)));
  }
  return out;
})();
const tint = (h: number): Rgb => TINT[Math.max(0, Math.min(TINT.length - 1, Math.round((h + 50) / 10)))];

const mercatorY = (lat: number) => (1 - Math.asinh(Math.tan((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180)) / Math.PI) / 2;

/** Relief with contour lines. `mask` is non-zero on land. */
export function paintRelief(px: Uint8ClampedArray, size: number, tile: TileId, heights: Float32Array | null, grid: number, mask: Uint8ClampedArray): void {
  const cells = grid - 1;
  const at = (x: number, y: number): number => {
    const gx = Math.min(cells - 1e-4, Math.max(0, (x / size) * cells));
    const gy = Math.min(cells - 1e-4, Math.max(0, (y / size) * cells));
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const fx = gx - i;
    const fy = gy - j;
    const k = j * grid + i;
    const h = heights!;
    return (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fy) + (h[k + grid] * (1 - fx) + h[k + grid + 1] * fx) * fy;
  };
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + 0.5)) / 2 ** tile.z)));
  const metres = (40075017 * Math.cos(lat)) / 2 ** tile.z / size;
  const step = CONTOUR_STEP[tile.z] ?? 10;
  // Relief at small scales needs exaggeration to read at all.
  const relief = Math.min(9, Math.max(1.1, metres / 260)) * 0.9;
  const row = new Float32Array(size + 1);
  const next = new Float32Array(size + 1);
  if (heights) for (let x = 0; x <= size; x++) next[x] = at(x, 0);
  for (let y = 0; y < size; y++) {
    row.set(next);
    if (heights) for (let x = 0; x <= size; x++) next[x] = at(x, y + 1);
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const land = mask[i + 3] / 255;
      const h = heights ? row[x] : 0;
      let c: Rgb;
      if (heights ? h <= 0.5 && land < 0.5 : land < 0.5) {
        c = heights ? mix(SEA, SEA_DEEP, Math.min(1, Math.sqrt(Math.max(0, -h) / 5000))) : SEA_DEEP;
        if (heights && tile.z < 9) {
          const light = Math.max(-0.4, Math.min(0.5, ((row[x + 1] - h + next[x] - h) / metres) * relief * 0.5));
          c = mix(c, [40, 70, 82], Math.max(0, light));
        }
        if (!heights && land > 0) c = mix(c, tint(60), land);
      } else {
        c = tint(heights ? h : 60);
        if (heights) {
          const dx = (row[x + 1] - h) / metres;
          const dy = (next[x] - h) / metres;
          // Light from the north-west, as on printed maps.
          const light = Math.max(-0.75, Math.min(0.85, (dx + dy) * relief));
          const k = 1 + light * 0.85;
          c = [c[0] * k, c[1] * k, c[2] * k];
          const slope = Math.hypot(row[x + 1] - h, next[x] - h) / step;
          if (slope > 0.004 && slope < 0.42) {
            const f = h / step;
            const near = Math.abs(f - Math.round(f)) / slope;
            const index = Math.round(f) % 5 === 0;
            const a = Math.max(0, 1.15 - near) * (index ? 0.5 : 0.27) * Math.min(1, slope / 0.02) * Math.min(1, (0.42 - slope) / 0.15);
            if (a > 0 && Math.round(f) !== 0) c = mix(c, [217, 142, 95], Math.min(1, a));
          }
        }
      }
      px[i] = c[0];
      px[i + 1] = c[1];
      px[i + 2] = c[2];
      px[i + 3] = 255;
    }
  }
}

const parsed = new Map<string, VectorTile>();
/** Neighbouring tiles share one parent, so its parsed form is kept for a while. */
function vectorTile(kind: string, s: VectorSource): VectorTile {
  const key = `${kind}/${s.tile.z}/${s.tile.x}/${s.tile.y}`;
  let v = parsed.get(key);
  if (!v) {
    v = new VectorTile(new PbfReader(new Uint8Array(s.data)));
    parsed.set(key, v);
    while (parsed.size > 6) parsed.delete(parsed.keys().next().value!);
  }
  return v;
}

const GREEN = /park|grass|garden|forest|wood|meadow|cemetery|golf|pitch|playground|orchard|recreation|nature/;
const ROAD: Record<string, [number, string]> = {
  motorway: [12, '#7d5f45'], trunk: [11, '#75593f'], primary: [10, '#6a5542'], secondary: [8, '#5c5144'], tertiary: [7, '#524c43'], residential: [5.5, '#434442'], living_street: [5, '#434442'], unclassified: [5, '#434442'],
  pedestrian: [4.5, '#4b4a44'], service: [3, '#393d3b'], track: [2.2, '#3b3e37'], footway: [1.5, '#3f4542'], path: [1.4, '#3f4540'], cycleway: [1.8, '#3d4745'], steps: [1.8, '#4a4a43'],
};
const ORDER = ['track', 'path', 'footway', 'cycleway', 'steps', 'service', 'pedestrian', 'living_street', 'unclassified', 'residential', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];

function drawVectors(g: OffscreenCanvasRenderingContext2D, input: NightTileInput): void {
  const { tile, size } = input;
  const frame = (s: TileId, extent: number) => {
    const k = 2 ** (tile.z - s.z);
    const scale = (size * k) / extent;
    return { scale, dx: (s.x * k - tile.x) * size, dy: (s.y * k - tile.y) * size };
  };
  const trace = (layer: VectorTileLayer, i: number, s: TileId): boolean => {
    const f = layer.feature(i);
    const { scale, dx, dy } = frame(s, f.extent);
    const [x0, y0, x1, y1] = f.bbox();
    if (x1 * scale + dx < -20 || x0 * scale + dx > size + 20 || y1 * scale + dy < -20 || y0 * scale + dy > size + 20) return false;
    for (const ring of f.loadGeometry()) ring.forEach((p, k) => (k ? g.lineTo(p.x * scale + dx, p.y * scale + dy) : g.moveTo(p.x * scale + dx, p.y * scale + dy)));
    return true;
  };
  if (input.base) {
    const v = vectorTile('base', input.base);
    const fill = (name: string, colour: string, keep: (t: string) => boolean) => {
      const layer = v.layers[name];
      if (!layer) return;
      g.beginPath();
      let any = false;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3 || !keep(`${String(f.properties.subtype ?? '')} ${String(f.properties.class ?? '')}`)) continue;
        any = trace(layer, i, input.base!.tile) || any;
      }
      if (any) {
        g.fillStyle = colour;
        g.fill('nonzero');
      }
    };
    fill('land_use', 'rgba(147,184,120,.13)', (t) => GREEN.test(t));
    fill('land', 'rgba(147,184,120,.15)', (t) => GREEN.test(t));
    fill('water', '#12303b', () => true);
    const water = v.layers.water;
    if (water) {
      g.beginPath();
      for (let i = 0; i < water.length; i++) if (water.feature(i).type === 2) trace(water, i, input.base.tile);
      g.strokeStyle = '#173a47';
      g.lineWidth = Math.max(1, size / 300);
      g.stroke();
    }
  }
  if (input.roads) {
    const layer = vectorTile('roads', input.roads).layers.segment;
    if (!layer) return;
    const byClass = new Map<string, number[]>();
    for (let i = 0; i < layer.length; i++) {
      const p = layer.feature(i).properties;
      const c = p.subtype === 'rail' ? 'rail' : String(p.class ?? '');
      if (/tunnel/.test(String(p.road_flags ?? '')) || (p.subtype && p.subtype !== 'road' && p.subtype !== 'rail')) continue;
      byClass.set(c, [...(byClass.get(c) ?? []), i]);
    }
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + 0.5)) / 2 ** tile.z)));
    const perMetre = (size * 2 ** tile.z) / (40075017 * Math.cos(lat));
    g.lineCap = g.lineJoin = 'round';
    for (const c of ['rail', ...ORDER]) {
      const ids = byClass.get(c);
      if (!ids) continue;
      const [metres, colour] = c === 'rail' ? [1.6, '#4a3f3d'] : ROAD[c];
      if (tile.z < 14 && metres < 5) continue;
      g.beginPath();
      for (const i of ids) trace(layer, i, input.roads.tile);
      g.strokeStyle = colour;
      g.lineWidth = Math.max(metres > 6 ? size / 260 : size / 420, metres * perMetre);
      g.stroke();
    }
  }
}

/** Draws one tile of the night map: relief, contours, coast, and from street scale on, water, green and roads. */
export function drawNightTile(input: NightTileInput): ImageBitmap {
  const { tile, size } = input;
  const canvas = new OffscreenCanvas(size, size);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const n = 2 ** tile.z;
  const x = (lon: number) => (((lon + 180) / 360) * n - tile.x) * size;
  const y = (lat: number) => (mercatorY(lat) * n - tile.y) * size;
  const line = (pts: LonLat[]) => pts.forEach((p, i) => (i ? g.lineTo(x(p[0]), y(p[1])) : g.moveTo(x(p[0]), y(p[1]))));
  g.fillStyle = '#fff';
  g.beginPath();
  for (const ring of input.land) line(ring);
  g.fill('evenodd');
  const image = g.getImageData(0, 0, size, size);
  paintRelief(image.data, size, tile, input.heights, input.grid, new Uint8ClampedArray(image.data));
  g.putImageData(image, 0, 0);
  if (input.borders.length) {
    g.beginPath();
    for (const b of input.borders) line(b);
    g.strokeStyle = 'rgba(236,232,223,.26)';
    g.lineWidth = Math.max(1, size / 256);
    g.setLineDash([size / 64, size / 85]);
    g.stroke();
    g.setLineDash([]);
  }
  if (!input.heights && tile.z < 9) {
    g.beginPath();
    for (const ring of input.land) line(ring);
    g.strokeStyle = 'rgba(217,142,95,.45)';
    g.lineWidth = Math.max(1, size / 300);
    g.stroke();
  }
  drawVectors(g, input);
  return canvas.transferToImageBitmap();
}
