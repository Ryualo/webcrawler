import type { BBox, GeoBuilding, LonLat } from '@/core/types';

export type MapKind = 'globe' | 'flat' | 'basic';

export const BASEMAPS = {
  night: { label: 'Night relief', detail: 'Drawn here from open elevation and Overture streets', attribution: 'Terrain Tiles (Mapzen, SRTM, GMTED2010, ETOPO1) · © OpenStreetMap contributors, Overture Maps Foundation', external: null },
  satellite: { label: 'Satellite', detail: 'Sentinel-2 cloudless 2016, 10 m', attribution: 'Sentinel-2 cloudless by EOX (contains modified Copernicus Sentinel data 2016), CC BY 4.0', external: { url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg', maxZoom: 14 } },
  bluemarble: { label: 'Blue Marble', detail: 'NASA GIBS, for whole-Earth views', attribution: 'NASA EOSDIS GIBS, Blue Marble', external: { url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg', maxZoom: 8 } },
  usgs: { label: 'Aerial (USA)', detail: 'USGS imagery, United States only', attribution: 'USGS National Map', external: { url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', maxZoom: 16 } },
  streets: { label: 'Streets', detail: 'OpenStreetMap standard map', attribution: '© OpenStreetMap contributors', external: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19 } },
  ion: { label: 'Cesium World Imagery', detail: 'Needs your own Cesium ion token', attribution: 'Cesium ion and its imagery suppliers', external: null },
} as const satisfies Record<string, { label: string; detail: string; attribution: string; external: { url: string; maxZoom: number } | null }>;
export type BasemapId = keyof typeof BASEMAPS;

export interface MapStatus {
  centre: LonLat;
  /** Ground metres per CSS pixel at the centre of the view. */
  metresPerPixel: number;
  /** Compass heading the view faces, degrees. */
  heading: number;
  /** 0 looks straight down, 90 at the horizon. */
  tilt: number;
  /** Visible area, or null when most of the globe is in view. */
  bbox: BBox | null;
}

export interface PlacedBuilding {
  building: GeoBuilding;
  /** Ground elevation under it, metres. */
  ground: number;
  height: number;
  base: number;
  /** Whether the height is recorded or guessed; guessed ones are drawn differently. */
  known: boolean;
}

export interface MapEvents {
  /** The picture moved. Overlays re-project on this. */
  onRender: () => void;
  /** Movement has stopped. */
  onSettled: () => void;
  onClick: (at: LonLat, buildingId: string | null) => void;
  onHover: (at: LonLat | null) => void;
  /** Tiles of the chosen base map stopped (or resumed) loading. */
  onBasemapHealth: (ok: boolean) => void;
  onContextLost: (lost: boolean) => void;
}

/** What the app needs from a map, whichever engine draws it. */
export interface MapView {
  readonly kind: MapKind;
  readonly element: HTMLElement;
  status(): MapStatus;
  flyTo(target: { position: LonLat; bbox?: BBox; radius?: number }, instant?: boolean): void;
  zoomBy(factor: number): void;
  resetNorth(): void;
  /** Screen position in CSS pixels, or null behind the horizon. */
  project(p: LonLat): [number, number] | null;
  unproject(x: number, y: number): LonLat | null;
  setBasemap(id: BasemapId): void;
  setTerrain(on: boolean): void;
  addBuildings(key: string, list: PlacedBuilding[]): void;
  removeBuildings(key: string): void;
  select(id: string | null): void;
  /** Off while a rectangle is being drawn. */
  setInteractive(on: boolean): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}
