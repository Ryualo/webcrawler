import { isCancelled, WorldwalkError } from '@/core/errors';
import { lonLatToTile, tileToLonLat, type TileId } from '@/core/geo';
import { clamp, lerp } from '@/core/polygon';
import type { LonLat } from '@/core/types';
import { httpError, networkError } from '@/data/http';
import type { ElevationProvider, FetchOptions } from '@/data/providers';
import type { CacheStore } from '@/storage/cache';

const SIZE = 256;
export const TERRARIUM_MAX_ZOOM = 14;
const YEAR = 365 * 86_400_000;

/** Terrarium encoding: metres = R·256 + G + B/256 − 32768. */
export const decodeTerrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

export function decodeTerrariumTile(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = decodeTerrarium(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  return out;
}

/**
 * The tiles include the sea floor. Drawn as is, coastlines would hang over a trench, so
 * the drawn surface stops a little below sea level. Reported elevations are not altered.
 */
export const drawnElevation = (h: number) => Math.max(h, -12);

/** Open global elevation from the AWS "Terrain Tiles" open dataset. No key required. */
export class TerrainEngine implements ElevationProvider {
  readonly id = 'terrarium';
  readonly label = 'AWS Terrain Tiles';
  readonly attribution = 'Terrain Tiles: Mapzen, SRTM, GMTED2010, ETOPO1 and others';
  readonly license = 'Mixed open licences';

  private readonly tiles = new Map<string, Promise<Float32Array>>();

  constructor(
    private readonly cache: CacheStore,
    private readonly url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  ) {}

  private tile(t: TileId): Promise<Float32Array> {
    const key = `terrarium/${t.z}/${t.x}/${t.y}`;
    let tile = this.tiles.get(key);
    if (tile) {
      this.tiles.delete(key);
    } else {
      tile = this.load(t, key);
      tile.catch(() => this.tiles.delete(key));
    }
    this.tiles.set(key, tile);
    while (this.tiles.size > 96) this.tiles.delete(this.tiles.keys().next().value!);
    return tile;
  }

  private async load(t: TileId, key: string): Promise<Float32Array> {
    let png = t.z >= 10 ? await this.cache.get<ArrayBuffer>(key) : undefined;
    if (!png) {
      const url = this.url.replace('{z}', `${t.z}`).replace('{x}', `${t.x}`).replace('{y}', `${t.y}`);
      let response: Response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      } catch (error) {
        throw networkError('Terrain', error);
      }
      if (!response.ok) throw httpError(response, 'Terrain');
      png = await response.arrayBuffer();
      if (t.z >= 10) await this.cache.set(key, png, YEAR);
    }
    // Colour management would corrupt the encoded heights.
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new WorldwalkError('unsupported', 'This browser cannot read terrain tiles.');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return decodeTerrariumTile(ctx.getImageData(0, 0, SIZE, SIZE).data);
  }

  /** A square grid of heights for one Web Mercator tile, north row first. The sea floor is flattened unless asked for. */
  async heightmap(t: TileId, size: number, seaFloor = false): Promise<Float32Array> {
    // Coarse grids are cut from a parent tile: a quarter of the pixels is plenty and saves most requests.
    const spare = Math.max(0, Math.floor(Math.log2(SIZE / (size - 1))));
    const shift = Math.max(t.z - TERRARIUM_MAX_ZOOM, Math.min(spare, t.z));
    const parent = { z: t.z - shift, x: t.x >> shift, y: t.y >> shift };
    const data = await this.tile(parent);
    const span = 1 / 2 ** shift;
    const fx = (t.x - (parent.x << shift)) * span;
    const fy = (t.y - (parent.y << shift)) * span;
    const out = new Float32Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const h = bilinear(data, fx + (c / (size - 1)) * span, fy + (r / (size - 1)) * span);
        out[r * size + c] = seaFloor ? h : drawnElevation(h);
      }
    }
    return out;
  }

  async sample(points: LonLat[], { signal }: FetchOptions = {}): Promise<number[]> {
    return Promise.all(
      points.map(async (p) => {
        if (signal?.aborted) return NaN;
        const t = lonLatToTile(p, TERRARIUM_MAX_ZOOM);
        const [w, n] = tileToLonLat(t);
        const [e, s] = tileToLonLat(t, 1, 1);
        try {
          return bilinear(await this.tile(t), (p[0] - w) / (e - w), (n - p[1]) / (n - s));
        } catch (error) {
          if (isCancelled(error)) throw error;
          return NaN; // unknown, never zero: zero would read as a measurement
        }
      }),
    );
  }
}

/** fx, fy in 0..1 from the north-west corner. */
export function bilinear(grid: Float32Array, fx: number, fy: number): number {
  const x = clamp(fx * SIZE - 0.5, 0, SIZE - 1);
  const y = clamp(fy * SIZE - 0.5, 0, SIZE - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, SIZE - 1);
  const y1 = Math.min(y0 + 1, SIZE - 1);
  const top = lerp(grid[y0 * SIZE + x0], grid[y0 * SIZE + x1], x - x0);
  const bottom = lerp(grid[y1 * SIZE + x0], grid[y1 * SIZE + x1], x - x0);
  return lerp(top, bottom, y - y0);
}
