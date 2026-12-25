import { describeError, isCancelled } from '@/core/errors';
import { bboxCentre, bboxOf, distanceM, tileBBox, tilesCovering } from '@/core/geo';
import type { BBox, GeoBuilding, LonLat } from '@/core/types';
import type { GeoDataService } from '@/data/service';
import type { RenderingQualityManager } from '@/quality/RenderingQualityManager';
import type { TerrainEngine } from '@/terrain/TerrainEngine';
import type { MapView, PlacedBuilding } from './types';

const TILE_ZOOM = 15;
/** Coarser than this, buildings would be specks and the download pointless. */
export const BUILDINGS_FROM_M_PER_PX = 4;

export interface LayerState {
  loading: boolean;
  shown: number;
  error: string | null;
  /** Zoomed out too far for buildings. */
  tooFar: boolean;
}

/** Height to draw on the overview map. A plain default stands in where nothing is recorded. */
export function drawnHeight(b: GeoBuilding): { height: number; base: number; known: boolean } {
  const a = b.attributes;
  const base = a.minHeight?.value ?? 0;
  if (a.height) return { height: Math.max(a.height.value, base + 1), base, known: a.height.basis === 'documented' };
  if (a.levels) return { height: base + Math.max(1, a.levels.value) * 3.2, base, known: false };
  return { height: base + 5, base, known: false };
}

/** Streams building footprints onto whichever map is showing, nearest first, and drops what is far away. */
export class BuildingLayer {
  private readonly loaded = new Map<string, { centre: LonLat; buildings: GeoBuilding[] }>();
  private readonly pending = new Map<string, AbortController>();
  private view: MapView | null = null;
  private enabled = true;
  private retryAt = 0;
  private error: string | null = null;

  constructor(
    private readonly data: GeoDataService,
    private readonly terrain: TerrainEngine,
    private readonly quality: RenderingQualityManager,
    private readonly onState: (s: LayerState) => void,
  ) {}

  attach(view: MapView | null): void {
    for (const a of this.pending.values()) a.abort();
    this.pending.clear();
    this.loaded.clear();
    this.view = view;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.clear();
    else this.update();
  }

  private clear(): void {
    for (const a of this.pending.values()) a.abort();
    this.pending.clear();
    for (const k of this.loaded.keys()) this.view?.removeBuildings(k);
    this.loaded.clear();
    this.report(false);
  }

  /** Drops everything and loads again, e.g. after switching the data source. */
  reload(): void {
    this.retryAt = 0;
    this.error = null;
    this.clear();
    this.update();
  }

  find(id: string): GeoBuilding | null {
    for (const t of this.loaded.values()) {
      const b = t.buildings.find((x) => x.id === id);
      if (b) return b;
    }
    return null;
  }

  update(): void {
    const view = this.view;
    if (!view || !this.enabled) return;
    const s = view.status();
    if (s.metresPerPixel > BUILDINGS_FROM_M_PER_PX) {
      for (const a of this.pending.values()) a.abort();
      this.pending.clear();
      this.report(true);
      return;
    }
    if (Date.now() < this.retryAt) return;
    const reach = Math.min(900, Math.max(250, s.metresPerPixel * Math.max(view.element.clientWidth, view.element.clientHeight) * 0.6));
    const [lon, lat] = s.centre;
    const dLat = reach / 111_320;
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);
    const box: BBox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
    const limit = this.quality.current.profile.name === 'low' ? 2 : this.quality.current.profile.name === 'balanced' ? 4 : 6;
    const wanted = tilesCovering(box, TILE_ZOOM)
      .map((t) => ({ t, key: `${t.x}/${t.y}`, box: tileBBox(t), d: distanceM(bboxCentre(tileBBox(t)), s.centre) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, limit);
    const keep = new Set(wanted.map((w) => w.key));
    for (const [k, a] of this.pending) if (!keep.has(k)) (a.abort(), this.pending.delete(k));
    for (const [k, l] of this.loaded) {
      if (!keep.has(k) && distanceM(l.centre, s.centre) > 3500) {
        view.removeBuildings(k);
        this.loaded.delete(k);
      }
    }
    for (const w of wanted) if (!this.loaded.has(w.key) && !this.pending.has(w.key)) void this.load(w.key, w.box, view);
    this.report(false);
  }

  private async load(key: string, box: BBox, view: MapView): Promise<void> {
    const abort = new AbortController();
    this.pending.set(key, abort);
    this.report(false);
    try {
      const { buildings } = await this.data.buildings(box, { signal: abort.signal });
      // Each building belongs to the one tile holding its middle, so none is drawn twice.
      const own = buildings.filter((b) => {
        const c = bboxCentre(bboxOf(b.footprint.outer));
        return c[0] >= box[0] && c[0] < box[2] && c[1] >= box[1] && c[1] < box[3];
      });
      const ground = view.kind === 'globe' ? await this.terrain.sample(own.map((b) => bboxCentre(bboxOf(b.footprint.outer))), { signal: abort.signal }) : [];
      if (abort.signal.aborted || this.view !== view) return;
      view.addBuildings(key, own.map((b, i): PlacedBuilding => ({ building: b, ground: Number.isFinite(ground[i]) ? ground[i] : 0, ...drawnHeight(b) })));
      this.loaded.set(key, { centre: bboxCentre(box), buildings: own });
      this.error = null;
    } catch (error) {
      if (isCancelled(error) || abort.signal.aborted) return;
      this.error = describeError(error);
      this.retryAt = Date.now() + 15_000;
    } finally {
      if (this.pending.get(key) === abort) this.pending.delete(key);
      this.report(false);
    }
  }

  private report(tooFar: boolean): void {
    this.onState({ loading: this.pending.size > 0, shown: [...this.loaded.values()].reduce((n, t) => n + t.buildings.length, 0), error: this.error, tooFar });
  }
}
