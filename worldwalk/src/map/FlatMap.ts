import * as maplibregl from 'maplibre-gl';
import type { ExpressionSpecification, GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { BBox, LonLat } from '@/core/types';
import type { RenderingQualityManager } from '@/quality/RenderingQualityManager';
import type { NightTiles } from './nightTiles';
import { BASEMAPS, type BasemapId, type MapEvents, type MapStatus, type MapView, type PlacedBuilding } from './types';

const height = (kind: 'top' | 'base'): ExpressionSpecification => ['get', kind];

/** 2.5D map on MapLibre GL: far lighter than the globe, with the same tiles and buildings. */
export class FlatMap implements MapView {
  readonly kind = 'flat' as const;
  readonly element: HTMLElement;
  private readonly map: LibreMap;
  private readonly batches = new Map<string, PlacedBuilding[]>();
  private selected: string | null = null;
  private basemap: BasemapId = 'night';
  private ready = false;
  private failures = 0;
  private readonly unsubscribe: () => void;

  constructor(host: HTMLElement, quality: RenderingQualityManager, night: NightTiles, events: MapEvents) {
    this.element = host;
    maplibregl.setWorkerUrl(workerUrl);
    maplibregl.addProtocol('night', async ({ url }, abort) => {
      const [z, x, y] = url.replace('night://', '').split('/').map(Number);
      return { data: await night.render({ z, x, y }, 512, abort.signal) };
    });
    const { profile, pixelRatio } = quality.current;
    this.map = new maplibregl.Map({
      container: host, attributionControl: false, center: [10, 30], zoom: 1.2, maxZoom: 20, maxPitch: 70, pixelRatio, canvasContextAttributes: { antialias: profile.antialias, powerPreference: 'default' }, fadeDuration: 150,
      style: {
        version: 8,
        sources: {
          base: { type: 'raster', tiles: ['night://{z}/{x}/{y}'], tileSize: 512, maxzoom: 17 },
          buildings: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' },
        },
        layers: [
          { id: 'ground', type: 'background', paint: { 'background-color': '#0b1518' } },
          { id: 'base', type: 'raster', source: 'base' },
          {
            id: 'buildings', type: 'fill-extrusion', source: 'buildings', minzoom: 13,
            paint: {
              'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#e59a63', ['get', 'known'], '#cfc6b4', '#8d8a80'],
              'fill-extrusion-height': height('top'), 'fill-extrusion-base': height('base'), 'fill-extrusion-opacity': 0.94,
            },
          },
        ],
        light: { anchor: 'map', position: [1.2, 315, 45], intensity: 0.45 },
      },
    });
    const m = this.map;
    m.on('load', () => {
      this.ready = true;
      this.push();
      events.onSettled();
    });
    m.on('render', () => events.onRender());
    m.on('moveend', () => events.onSettled());
    m.on('mousemove', (e) => events.onHover([e.lngLat.lng, e.lngLat.lat]));
    m.on('click', (e) => {
      const hit = m.getLayer('buildings') ? m.queryRenderedFeatures(e.point, { layers: ['buildings'] })[0] : undefined;
      events.onClick([e.lngLat.lng, e.lngLat.lat], (hit?.properties?.id as string | undefined) ?? null);
    });
    m.on('error', () => {
      if (BASEMAPS[this.basemap].external && ++this.failures === 3) events.onBasemapHealth(false);
    });
    m.on('webglcontextlost', () => events.onContextLost(true));
    m.on('webglcontextrestored', () => events.onContextLost(false));
    this.unsubscribe = quality.subscribe((s) => m.setPixelRatio(s.pixelRatio));
  }

  status(): MapStatus {
    const c = this.map.getCenter();
    const b = this.map.getBounds();
    const wide = b.getEast() - b.getWest() > 120;
    return {
      centre: [c.lng, c.lat],
      metresPerPixel: (40075017 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom()),
      heading: (this.map.getBearing() + 360) % 360, tilt: this.map.getPitch(),
      bbox: wide ? null : [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
    };
  }

  flyTo({ position, bbox, radius }: { position: LonLat; bbox?: BBox; radius?: number }, instant = matchMedia('(prefers-reduced-motion: reduce)').matches): void {
    if (bbox && !radius) this.map.fitBounds(bbox, { duration: instant ? 0 : 1600, padding: 40, maxZoom: 17.5 });
    else {
      const mPerPx = ((radius ?? 1200) * 2.6) / Math.min(this.element.clientWidth, this.element.clientHeight);
      const zoom = Math.log2((40075017 * Math.cos((position[1] * Math.PI) / 180)) / mPerPx / 512);
      this.map.flyTo({ center: position, zoom, pitch: 45, duration: instant ? 0 : 1800 });
    }
  }
  zoomBy(factor: number): void {
    this.map.zoomTo(this.map.getZoom() + Math.log2(factor));
  }
  resetNorth(): void {
    this.map.easeTo({ bearing: 0, pitch: 0 });
  }
  project(p: LonLat): [number, number] {
    const q = this.map.project(p);
    return [q.x, q.y];
  }
  unproject(x: number, y: number): LonLat {
    const q = this.map.unproject([x, y]);
    return [q.lng, q.lat];
  }

  setBasemap(id: BasemapId): void {
    this.basemap = id;
    this.failures = 0;
    const apply = () => {
      const m = this.map;
      if (m.getLayer('base')) m.removeLayer('base');
      if (m.getSource('base')) m.removeSource('base');
      const e = BASEMAPS[id].external;
      m.addSource('base', e ? { type: 'raster', tiles: [e.url], tileSize: 256, maxzoom: e.maxZoom } : { type: 'raster', tiles: ['night://{z}/{x}/{y}'], tileSize: 512, maxzoom: 17 });
      m.addLayer({ id: 'base', type: 'raster', source: 'base' }, 'buildings');
    };
    if (this.ready) apply();
    else this.map.once('load', apply);
  }
  setTerrain(): void {}

  addBuildings(key: string, list: PlacedBuilding[]): void {
    this.batches.set(key, list);
    this.push();
  }
  removeBuildings(key: string): void {
    this.batches.delete(key);
    this.push();
  }
  private push(): void {
    if (!this.ready) return;
    const close = (r: LonLat[]) => [...r, r[0]];
    void this.map.getSource<GeoJSONSource>('buildings')?.setData({
      type: 'FeatureCollection',
      features: [...this.batches.values()].flat().map((b) => ({
        type: 'Feature' as const, properties: { id: b.building.id, top: b.height, base: b.base, known: b.known },
        geometry: { type: 'Polygon' as const, coordinates: [close(b.building.footprint.outer), ...b.building.footprint.holes.map(close)] },
      })),
    });
    this.select(this.selected);
  }
  select(id: string | null): void {
    if (this.ready) {
      if (this.selected) this.map.setFeatureState({ source: 'buildings', id: this.selected }, { selected: false });
      if (id) this.map.setFeatureState({ source: 'buildings', id }, { selected: true });
    }
    this.selected = id;
  }
  setInteractive(on: boolean): void {
    for (const h of [this.map.dragPan, this.map.scrollZoom, this.map.touchZoomRotate, this.map.dragRotate, this.map.doubleClickZoom, this.map.boxZoom]) {
      if (on) h.enable();
      else h.disable();
    }
  }
  setPaused(paused: boolean): void {
    if (paused) this.map.stop(); // MapLibre already draws only on change
    else this.map.resize();
  }
  dispose(): void {
    this.unsubscribe();
    this.map.remove();
    maplibregl.removeProtocol('night');
  }
}
