import { bboxesOverlap, bboxOf, tileBBox, type TileId } from '@/core/geo';
import type { BBox, LonLat } from '@/core/types';
import type { WorkerPool } from '@/core/workerPool';
import type { OvertureProvider } from '@/data/overture';
import type { TerrainEngine } from '@/terrain/TerrainEngine';
import type { VectorSource } from './nightTile';

/** Below this zoom the open vector tiles are many megabytes each, so only relief and coastlines are drawn. */
const VECTOR_FROM = 13;
const GRID = 129;

type Outline = { line: LonLat[]; box: BBox };

/** Produces the app's own base map from open elevation and Overture data. Works without any map server. */
export class NightTiles {
  static readonly maxZoom = 18;
  private outlines: Promise<{ land: Outline[]; borders: Outline[] }> | null = null;
  /** Told whenever terrain or street data starts or stops answering. */
  onHealth: (state: { terrain: boolean; streets: boolean }) => void = () => undefined;
  private health = { terrain: true, streets: true };

  constructor(
    private readonly terrain: TerrainEngine,
    private readonly overture: OvertureProvider,
    private readonly pool: WorkerPool,
    private readonly loadLand: () => Promise<{ land: LonLat[][]; borders: LonLat[][] }>,
  ) {}

  private report(key: 'terrain' | 'streets', ok: boolean): void {
    if (this.health[key] === ok) return;
    this.health = { ...this.health, [key]: ok };
    this.onHealth(this.health);
  }

  async render(tile: TileId, size: number, signal?: AbortSignal): Promise<ImageBitmap> {
    this.outlines ??= this.loadLand().then((d) => {
      const box = (line: LonLat[]): Outline => ({ line, box: bboxOf(line) });
      return { land: d.land.map(box), borders: d.borders.map(box) };
    });
    const vector = async (theme: 'base' | 'transportation', max: number): Promise<VectorSource | undefined> => {
      if (tile.z < VECTOR_FROM) return undefined;
      const shift = Math.max(0, tile.z - max);
      const source = { z: tile.z - shift, x: tile.x >> shift, y: tile.y >> shift };
      try {
        const data = await this.overture.rawTile(theme, source, signal);
        this.report('streets', true);
        return data ? { tile: source, data } : undefined;
      } catch {
        if (!signal?.aborted) this.report('streets', false);
        return undefined;
      }
    };
    const [heights, base, roads, outlines] = await Promise.all([
      this.terrain.heightmap(tile, GRID, true).then(
        (h) => (this.report('terrain', true), h),
        () => (this.report('terrain', false), null),
      ),
      vector('base', 13),
      vector('transportation', 14),
      this.outlines,
    ]);
    const box = tileBBox(tile);
    const near = (list: Outline[]) => list.filter((o) => bboxesOverlap(o.box, box)).map((o) => o.line);
    return this.pool.run('drawNightTile', [{ tile, size, heights, grid: GRID, land: near(outlines.land), borders: tile.z < 13 ? near(outlines.borders) : [], base, roads }], { signal });
  }
}
