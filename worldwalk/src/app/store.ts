import { create } from 'zustand';
import type { AreaContext, BBox, GeoBuilding, LonLat } from '@/core/types';
import type { Attempt } from '@/data/service';
import type { InteriorModel } from '@/interior/types';
import type { Contribution } from '@/io/contributions';
import type { LayerState } from '@/map/BuildingLayer';
import type { MapKind, MapStatus } from '@/map/types';
import type { QualityState } from '@/quality/RenderingQualityManager';
import type { BuildingOverrides, BuildingSpec } from '@/reconstruction/spec';
import type { SceneMode, WalkStatus } from '@/scene/SceneEngine';
import type { ProjectSummary } from '@/storage/projects';
import type { Settings } from './settings';

export type PanelId = 'layers' | 'projects' | 'library' | 'settings' | 'about';

export interface Notice {
  id: number;
  kind: 'info' | 'warn' | 'error';
  text: string;
  action?: { label: string; run: () => void };
}

export interface Task {
  label: string;
  /** 0..1, or null while the total is unknown. */
  fraction: number | null;
}

export interface MapSelection {
  building: GeoBuilding;
  spec: BuildingSpec;
  /** Ground elevation, metres above sea level. */
  elevation: number | null | 'loading' | 'unavailable';
}

export interface Area {
  label: string;
  centre: LonLat;
  bbox: BBox;
  radius: number;
  source: { provider: string; attribution: string; license: string; retrievedAt: string };
  attempts: Attempt[];
  buildings: GeoBuilding[];
  context: AreaContext;
  specs: Record<string, BuildingSpec>;
  /** Outlines that could not be rebuilt. */
  skipped: number;
  /** Buildings left out to stay within what this device can draw. */
  omitted: number;
}

export interface AppState {
  view: 'map' | 'scene';
  mapKind: MapKind | null;
  mapReady: boolean;
  map: MapStatus | null;
  cursor: LonLat | null;
  basemapFailed: boolean;
  terrainOk: boolean;
  streetsOk: boolean;
  layer: LayerState;
  tool: 'none' | 'rectangle';
  rectangle: BBox | null;
  pin: LonLat | null;
  /** The pin was clicked, and no building is recorded there. */
  pinEmpty: boolean;
  selection: MapSelection | null;

  area: Area | null;
  scene3d: 'idle' | 'ready' | 'lost' | 'unavailable';
  mode: SceneMode;
  /** Highlighted building in the 3D area. */
  selectedId: string | null;
  /** Building shown in full, with or without an interior. */
  openId: string | null;
  /** Storey the overview is cut at; null shows the building closed. */
  cut: number | null;
  walk: WalkStatus | null;
  item: { floor: number; id: string; label: string } | null;
  streaming: { loading: number; shown: number };
  liftOpen: boolean;
  planOpen: boolean;
  planFloor: number;
  interiors: Record<string, InteriorModel>;
  overrides: Record<string, BuildingOverrides>;
  undo: HistoryStep[];
  redo: HistoryStep[];

  project: { id: string; name: string; createdAt: string } | null;
  saveState: 'saved' | 'saving' | 'unsaved' | 'failed';
  projects: ProjectSummary[] | null;
  contributions: Contribution[];

  panel: PanelId | null;
  task: Task | null;
  notices: Notice[];
  online: boolean;
  quality: QualityState;
  settings: Settings;
}

/** What one edit can change: the rooms, and the values the building was rebuilt with. */
export interface HistoryStep {
  model: InteriorModel | undefined;
  overrides: BuildingOverrides | undefined;
}

export const createAppStore = (quality: QualityState, settings: Settings) =>
  create<AppState>(() => ({
    view: 'map', mapKind: null, mapReady: false, map: null, cursor: null, basemapFailed: false, terrainOk: true, streetsOk: true,
    layer: { loading: false, shown: 0, error: null, tooFar: true }, tool: 'none', rectangle: null, pin: null, pinEmpty: false, selection: null,
    area: null, scene3d: 'idle', mode: 'orbit', selectedId: null, openId: null, cut: null, walk: null, item: null, streaming: { loading: 0, shown: 0 }, liftOpen: false, planOpen: false, planFloor: 0,
    interiors: {}, overrides: {}, undo: [], redo: [],
    project: null, saveState: 'unsaved', projects: null, contributions: [],
    panel: null, task: null, notices: [], online: typeof navigator === 'undefined' ? true : navigator.onLine !== false, quality, settings,
  }));

export type AppStore = ReturnType<typeof createAppStore>;
