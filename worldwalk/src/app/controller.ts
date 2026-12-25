import { describeError, isCancelled, WorldwalkError } from '@/core/errors';
import { bboxAround, bboxCentre, bboxOf, bboxSize, distanceM, formatLonLat, LocalFrame } from '@/core/geo';
import { pointInPolygon } from '@/core/polygon';
import type { AreaContext, BBox, GeoBuilding, LonLat, Polygon, Pt } from '@/core/types';
import { emptyContext } from '@/core/types';
import type { PlaceResult } from '@/data/providers';
import { innerPolygon, ProceduralInteriorEngine } from '@/interior/engine';
import { interiorFromMap } from '@/interior/mapped';
import { DEFAULT_PREFERENCES, type DerivedFloor, type FloorLayout, type InteriorModel, type InteriorPreferences } from '@/interior/types';
import { amend, contributionClass, review, submit, withdraw, type Contribution, type Decision, type Placement } from '@/io/contributions';
import { download, fileName } from '@/io/download';
import { BuildingLayer } from '@/map/BuildingLayer';
import type { MapEvents, MapKind, MapView } from '@/map/types';
import { guessProfile, readDeviceHints, RenderingQualityManager, type DeviceHints } from '@/quality/RenderingQualityManager';
import { BuildingReconstructionEngine } from '@/reconstruction/engine';
import type { BuildingOverrides, BuildingSpec } from '@/reconstruction/spec';
import type { SceneEngine } from '@/scene/SceneEngine';
import { LocalStorageManager, PROJECT_VERSION, type Project } from '@/storage/projects';
import { createServices, readConfig, type Services } from './services';
import { readSettings, writeSettings, type Settings } from './settings';
import { createAppStore, type Area, type AppStore, type HistoryStep, type Notice } from './store';

export const DEFAULT_RADIUS = { low: 110, balanced: 170, high: 230 } as const;
export const MAX_AREA_M2 = 3_000_000;
const MAX_REACH = { low: 350, balanced: 700, high: 1100 } as const;

export interface SamplePlace {
  id: string;
  name: string;
  detail: string;
  centre: LonLat;
  bbox: BBox;
  buildings: number;
}
interface SampleArea extends Omit<SamplePlace, 'buildings'> {
  radius: number;
  retrievedAt: string;
  license: string;
  attribution: string;
  buildings: GeoBuilding[];
  context: AreaContext;
}

/** Wires the engines together and keeps the interface state. Every user action is a method here. */
export class AppController {
  readonly store: AppStore;
  readonly services: Services;
  readonly quality: RenderingQualityManager;
  readonly storage = new LocalStorageManager();
  readonly hints: DeviceHints;
  readonly config = readConfig();
  private readonly reconstruction: BuildingReconstructionEngine;
  private readonly interiorEngine = new ProceduralInteriorEngine();
  private readonly layer: BuildingLayer;
  private readonly renderListeners = new Set<() => void>();
  private readonly derived = new WeakMap<object, Map<string, DerivedFloor>>();
  private map: MapView | null = null;
  private mapHost: HTMLElement | null = null;
  private mapToken = 0;
  private lastStatusAt = 0;
  private statusTimer = 0;
  private mapCrashes: number[] = [];
  private scene: SceneEngine | null = null;
  private sceneHost: HTMLElement | null = null;
  private frame: LocalFrame | null = null;
  private task: AbortController | null = null;
  private lookup: AbortController | null = null;
  private extending: AbortController | null = null;
  private noticeId = 1;
  private saveTimer = 0;
  private readonly undoLimit = 60;

  constructor() {
    const settings = readSettings();
    this.hints = readDeviceHints();
    this.quality = new RenderingQualityManager(guessProfile(this.hints), undefined, settings.quality);
    this.store = createAppStore(this.quality.current, settings);
    this.services = createServices(this.config);
    this.services.data.preferred = settings.provider;
    this.services.pool.resize(this.quality.current.profile.workers);
    this.services.night.onHealth = (h) => this.set({ terrainOk: h.terrain, streetsOk: h.streets });
    this.reconstruction = new BuildingReconstructionEngine(settings.assumptions);
    this.layer = new BuildingLayer(this.services.data, this.services.terrain, this.quality, (layer) => this.set({ layer }));
    this.quality.subscribe((quality, change) => {
      this.set({ quality });
      if (change === 'profile') this.services.pool.resize(quality.profile.workers);
    });
    window.addEventListener('online', () => {
      this.set({ online: true });
      this.layer.reload();
    });
    window.addEventListener('offline', () => this.set({ online: false }));
    window.addEventListener('beforeunload', (e) => {
      const s = this.state;
      if (s.saveState === 'unsaved' && Object.values(s.interiors).some((m) => Object.values(m.floors).some((f) => f.edited))) e.preventDefault();
    });
    // Rotating a tablet or moving to another screen changes the pixel ratio.
    window.addEventListener('resize', () => this.quality.refreshPixelRatio());
    void this.refreshProjects();
    void this.refreshContributions();
  }

  get state() {
    return this.store.getState();
  }
  private set = (change: Partial<ReturnType<AppStore['getState']>>) => this.store.setState(change);

  /** Export and import pull in Three.js, so they load on first use. */
  private async files() {
    const m = await import('@/io/ImportExportManager');
    return { manager: new m.ImportExportManager(), modelMetadata: m.modelMetadata };
  }

  /* ---------------------------------------------------------------- notices */

  notify(kind: Notice['kind'], text: string, action?: Notice['action']): void {
    const id = this.noticeId++;
    this.store.setState((s) => ({ notices: [...s.notices.filter((n) => n.text !== text), { id, kind, text, action }].slice(-3) }));
    if (kind === 'info') setTimeout(() => this.dismiss(id), 6000);
  }
  dismiss(id: number): void {
    this.store.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
  }
  private fail(error: unknown, retry?: () => void): void {
    if (isCancelled(error)) return;
    if (!(error instanceof WorldwalkError)) console.error(error);
    this.notify('error', describeError(error), retry && { label: 'Try again', run: retry });
  }

  /** Runs the one long job the user is waiting for. Starting another, or Cancel, stops it. */
  private async run<T>(label: string, work: (signal: AbortSignal, progress: (label: string, fraction?: number) => void) => Promise<T>, retry?: () => void): Promise<T | null> {
    this.task?.abort();
    const abort = (this.task = new AbortController());
    this.set({ task: { label, fraction: null } });
    try {
      return await work(abort.signal, (l, f) => {
        if (this.task === abort) this.set({ task: { label: l, fraction: f ?? null } });
      });
    } catch (error) {
      this.fail(error, retry);
      return null;
    } finally {
      if (this.task === abort) {
        this.task = null;
        this.set({ task: null });
      }
    }
  }
  cancelTask(): void {
    this.task?.abort();
  }

  /* --------------------------------------------------------------- settings */

  updateSettings(change: Partial<Settings>): void {
    const before = this.state.settings;
    const settings = { ...before, ...change };
    this.set({ settings });
    writeSettings(settings);
    if (change.quality) this.quality.setMode(change.quality);
    if (change.basemap) {
      this.set({ basemapFailed: false });
      this.map?.setBasemap(change.basemap);
    }
    if (change.terrain !== undefined) this.map?.setTerrain(change.terrain);
    if (change.buildings !== undefined) this.layer.setEnabled(change.buildings);
    if (change.provider) {
      this.services.data.preferred = change.provider;
      this.layer.reload();
    }
    if (change.map || change.ionToken !== undefined) void this.remountMap();
    if (change.assumptions) this.reconstruction.assumptions = change.assumptions;
    this.applySceneSettings();
  }

  private applySceneSettings(): void {
    const s = this.state.settings;
    if (!this.scene) return;
    this.scene.sensitivity = s.sensitivity;
    this.scene.invertY = s.invertY;
    this.scene.autoDoors = s.autoDoors;
  }

  setPanel(panel: ReturnType<AppStore['getState']>['panel']): void {
    this.set({ panel });
  }

  /* -------------------------------------------------------------------- map */

  onMapRender(f: () => void): () => void {
    this.renderListeners.add(f);
    return () => this.renderListeners.delete(f);
  }
  project = (p: LonLat): [number, number] | null => this.map?.project(p) ?? null;
  unproject = (x: number, y: number): LonLat | null => this.map?.unproject(x, y) ?? null;

  async mountMap(host: HTMLElement): Promise<void> {
    this.mapHost = host;
    await this.createMap();
  }
  unmountMap(): void {
    this.mapToken++;
    this.releaseMap();
    this.mapHost = null;
  }
  private releaseMap(): void {
    this.layer.attach(null);
    this.map?.dispose();
    this.map = null;
    this.mapHost?.replaceChildren();
    this.set({ mapReady: false });
  }

  private kinds(): MapKind[] {
    const { map } = this.state.settings;
    if (!this.hints.webgl) return ['basic'];
    if (map === 'basic') return ['basic'];
    if (map === 'flat') return ['flat', 'basic'];
    return ['globe', 'flat', 'basic'];
  }

  private async createMap(kinds = this.kinds(), restore?: { centre: LonLat; radius: number }): Promise<void> {
    const host = this.mapHost;
    if (!host) return;
    const token = ++this.mapToken;
    const { settings } = this.state;
    for (const kind of kinds) {
      const element = document.createElement('div');
      element.className = 'map-host';
      host.replaceChildren(element);
      try {
        const view = await this.buildMap(kind, element);
        if (token !== this.mapToken) return view.dispose();
        this.map = view;
        view.setBasemap(settings.basemap);
        if (!settings.terrain) view.setTerrain(false);
        this.layer.attach(view);
        if (!settings.buildings) this.layer.setEnabled(false);
        this.set({ mapKind: kind, mapReady: true, basemapFailed: false });
        if (restore) view.flyTo({ position: restore.centre, radius: restore.radius }, true);
        if (this.state.selection) view.select(this.state.selection.building.id);
        if (this.state.view === 'scene') view.setPaused(true);
        this.settled();
        return;
      } catch (error) {
        console.error(`The ${kind} map did not start`, error);
        element.remove();
        if (token !== this.mapToken) return;
        if (kind === 'globe') this.notify('warn', 'The 3D globe could not start on this device, so the flat map is shown instead.');
      }
    }
    this.notify('error', 'No map could be started in this browser.');
  }

  private async buildMap(kind: MapKind, element: HTMLElement): Promise<MapView> {
    const { terrain, night } = this.services;
    if (kind === 'globe') {
      (window as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL = `${import.meta.env.BASE_URL}cesium/`;
      const { GlobeEngine } = await import('@/map/GlobeEngine');
      const token = this.state.settings.ionToken || this.config.ionToken;
      return new GlobeEngine(element, this.quality, terrain, night, this.mapEvents, token || undefined);
    }
    if (kind === 'flat') {
      const { FlatMap } = await import('@/map/FlatMap');
      return new FlatMap(element, this.quality, night, this.mapEvents);
    }
    const { BasicMap } = await import('@/map/BasicMap');
    return new BasicMap(element, night, this.mapEvents);
  }

  private async remountMap(kinds = this.kinds()): Promise<void> {
    const s = this.state.map;
    this.releaseMap();
    await this.createMap(kinds, s ? { centre: s.centre, radius: Math.min(9_000_000, s.metresPerPixel * 400) } : undefined);
  }

  private readonly mapEvents: MapEvents = {
    onRender: () => {
      for (const f of this.renderListeners) f();
      const now = performance.now();
      if (now - this.lastStatusAt > 100) this.publishStatus(now);
      else if (!this.statusTimer) this.statusTimer = window.setTimeout(() => this.publishStatus(performance.now()), 110);
    },
    onSettled: () => this.settled(),
    onClick: (at, id) => void this.mapClick(at, id),
    onHover: (cursor) => this.set({ cursor }),
    onBasemapHealth: (ok) => this.set({ basemapFailed: !ok }),
    onContextLost: (lost) => {
      if (!lost) return;
      const now = Date.now();
      this.mapCrashes = [...this.mapCrashes.filter((t) => now - t < 90_000), now];
      const again = this.mapCrashes.length > 1;
      this.notify('warn', again ? 'Graphics keep stopping, so a lighter map is shown.' : 'Graphics were interrupted. Reloading the map.');
      setTimeout(() => void this.remountMap(again ? (this.state.mapKind === 'globe' ? ['flat', 'basic'] : ['basic']) : undefined), 400);
    },
  };

  private publishStatus(now: number): void {
    clearTimeout(this.statusTimer);
    this.statusTimer = 0;
    this.lastStatusAt = now;
    if (this.map) this.set({ map: this.map.status() });
  }
  private settled(): void {
    if (!this.map || this.state.view !== 'map') return;
    this.publishStatus(performance.now());
    this.layer.update();
  }

  zoomBy(factor: number): void {
    this.map?.zoomBy(factor);
  }
  resetNorth(): void {
    this.map?.resetNorth();
  }

  search(query: string, options: { typing?: boolean; signal?: AbortSignal }) {
    const s = this.state.map;
    const near = s && s.metresPerPixel < 5000 ? s.centre : undefined;
    return this.services.data.search(query, { ...options, near });
  }

  goTo(place: PlaceResult): void {
    this.showMap();
    const small = !place.bbox || bboxSize(place.bbox).width < 400;
    this.set({ pin: place.position, pinEmpty: false, selection: null, rectangle: null });
    this.map?.select(null);
    this.map?.flyTo({ position: place.position, bbox: place.bbox, radius: small ? 170 : undefined });
  }

  locate(): void {
    if (!navigator.geolocation) return this.notify('warn', 'This browser cannot share a location.');
    navigator.geolocation.getCurrentPosition(
      (p) => this.goTo({ id: 'me', name: 'Your location', detail: '', kind: 'location', position: [p.coords.longitude, p.coords.latitude], source: 'This device' }),
      (e) => this.notify('warn', e.code === e.PERMISSION_DENIED ? 'Location access is turned off for this site.' : 'Your location could not be found.'),
      { timeout: 10000 },
    );
  }

  /* -------------------------------------------------------------- selection */

  private async mapClick(at: LonLat, id: string | null): Promise<void> {
    if (this.state.tool === 'rectangle') return;
    const known = id ? this.layer.find(id) : null;
    if (known) return this.selectBuilding(known);
    this.clearSelection();
    this.set({ pin: at, pinEmpty: false });
    const s = this.map?.status();
    if (!s || s.metresPerPixel > 6) return;
    // The layer may be off or still loading: ask for what stands here.
    this.lookup?.abort();
    const abort = (this.lookup = new AbortController());
    try {
      const { building } = await this.services.data.buildingAt(at, { signal: abort.signal });
      if (abort.signal.aborted) return;
      if (building) this.selectBuilding(building);
      else this.set({ pinEmpty: true });
    } catch (error) {
      if (!abort.signal.aborted) this.fail(error);
    }
  }

  selectBuilding(building: GeoBuilding): void {
    const centre = bboxCentre(bboxOf(building.footprint.outer));
    let spec: BuildingSpec;
    try {
      spec = this.reconstruction.reconstruct(building, new LocalFrame(centre));
    } catch (error) {
      return this.fail(error);
    }
    this.lookup?.abort();
    const abort = (this.lookup = new AbortController());
    this.map?.select(building.id);
    this.set({ selection: { building, spec, elevation: 'loading' }, rectangle: null, pin: null, panel: null });
    this.services.data.elevation(centre, abort.signal).then(
      (h) => this.patchElevation(building.id, h ?? 'unavailable'),
      () => this.patchElevation(building.id, 'unavailable'),
    );
  }
  private patchElevation(id: string, elevation: number | 'unavailable'): void {
    const { selection } = this.state;
    if (selection?.building.id === id) this.set({ selection: { ...selection, elevation } });
  }

  clearSelection(): void {
    this.lookup?.abort();
    this.map?.select(null);
    this.set({ selection: null, pin: null, rectangle: null });
  }

  setTool(tool: 'none' | 'rectangle'): void {
    this.map?.setInteractive(tool === 'none');
    this.set({ tool, ...(tool === 'rectangle' ? { selection: null, pin: null, rectangle: null, panel: null } : {}) });
    if (tool === 'rectangle') this.map?.select(null);
  }
  setRectangle(rectangle: BBox | null): void {
    this.setTool('none');
    this.set({ rectangle, selection: null, pin: null });
  }

  /* ------------------------------------------------------------------- area */

  get radiusDefault(): number {
    return DEFAULT_RADIUS[this.quality.current.profile.name];
  }

  generateAround(building: GeoBuilding, radius = this.radiusDefault): Promise<void> {
    const centre = bboxCentre(bboxOf(building.footprint.outer));
    return this.generate({ bbox: bboxAround(centre, radius), centre, radius, label: building.name ?? building.address ?? formatLonLat(centre, 4), focus: building.id });
  }
  generatePoint(centre: LonLat, radius = this.radiusDefault): Promise<void> {
    return this.generate({ bbox: bboxAround(centre, radius), centre, radius, label: formatLonLat(centre, 4) });
  }
  generateRectangle(bbox: BBox): Promise<void> {
    const { width, height } = bboxSize(bbox);
    const centre = bboxCentre(bbox);
    return this.generate({ bbox, centre, radius: Math.hypot(width, height) / 2, label: formatLonLat(centre, 4) });
  }

  private async generate(o: { bbox: BBox; centre: LonLat; radius: number; label: string; focus?: string }): Promise<void> {
    if (bboxSize(o.bbox).areaM2 > MAX_AREA_M2) return this.notify('warn', 'That area is too large to rebuild at once. Draw one of up to about 3 km².');
    const again = () => void this.generate(o);
    await this.run('Finding buildings', async (signal, progress) => {
      const context = this.services.data.context(o.bbox, { signal }).catch((e) => {
        if (signal.aborted) throw e;
        return emptyContext();
      });
      context.catch(() => undefined);
      const found = await this.services.data.buildings(o.bbox, { signal, onProgress: progress });
      if (!found.buildings.length) throw new WorldwalkError('empty', `${found.provider.label} has no buildings mapped here. Try another spot or the other data source in Settings.`);
      progress('Reading streets, water and trees');
      const around = await context;
      progress('Rebuilding in 3D');
      const { provider, attempts, buildings } = found;
      const failed = attempts.find((a) => !a.ok);
      if (failed) this.notify('warn', `${failed.provider} did not answer, so this uses ${provider.label}.`);
      await this.openArea({
        ...o, buildings, context: around, attempts,
        source: { provider: provider.label, attribution: provider.attribution, license: provider.license, retrievedAt: buildings[0].provenance.retrievedAt },
      });
    }, again);
  }

  private reconstructList(list: GeoBuilding[], context: AreaContext, frame: LocalFrame, overrides: Record<string, BuildingOverrides>) {
    return this.reconstruction.reconstructArea(list, frame, { streets: context.roads.map((r) => r.line.map((p) => frame.toLocal(p))) }, overrides);
  }

  private async openArea(o: Omit<Area, 'specs' | 'skipped' | 'omitted'> & { focus?: string }, restore?: Pick<Project, 'overrides' | 'interiors'>): Promise<void> {
    const limit = this.quality.current.profile.maxBuildings;
    const at = (b: GeoBuilding) => distanceM(b.footprint.outer[0], o.centre);
    const kept = o.buildings.length > limit && !restore ? [...o.buildings].sort((a, b) => at(a) - at(b)).slice(0, limit) : o.buildings;
    this.frame = new LocalFrame(o.centre);
    const overrides = restore?.overrides ?? {};
    const { specs, skipped } = this.reconstructList(kept, o.context, this.frame, overrides);
    if (!specs.length) throw new WorldwalkError('unsupported', 'None of the outlines here could be rebuilt.');
    const area: Area = {
      label: o.label, centre: o.centre, bbox: o.bbox, radius: o.radius, source: o.source, attempts: o.attempts, buildings: kept, context: o.context,
      specs: Object.fromEntries(specs.map((s) => [s.id, s])), skipped: skipped.length, omitted: o.buildings.length - kept.length,
    };
    this.extending?.abort();
    if (this.state.mode === 'walk') this.stopWalk();
    this.closeInterior();
    this.set({
      area, overrides, interiors: restore?.interiors ?? {}, undo: [], redo: [], project: null, saveState: 'unsaved', selectedId: null, openId: null, cut: null, walk: null, item: null, planOpen: false, planFloor: 0, liftOpen: false, mode: 'orbit',
      panel: null, selection: null, rectangle: null, pin: null,
    });
    this.map?.select(null);
    await this.showScene(true);
    const focus = o.focus && area.specs[o.focus] ? o.focus : null;
    if (focus) this.selectInScene(focus, true);
  }

  /* ------------------------------------------------------------------ scene */

  mountScene(host: HTMLElement): void {
    this.sceneHost = host;
  }

  /** Switches to the 3D area, building the scene if there is none. */
  async showScene(reload = false): Promise<void> {
    const { area } = this.state;
    if (!area || !this.frame) return;
    const { profile } = this.quality.current;
    this.set({ view: 'scene' });
    if (profile.releaseGlobe) this.releaseMap();
    else this.map?.setPaused(true);
    if (!this.hints.webgl) {
      this.set({ scene3d: 'unavailable' });
      return;
    }
    const fresh = !this.scene;
    if (!this.scene) {
      const { SceneEngine, WebGLUnavailable } = await import('@/scene/SceneEngine');
      if (!this.sceneHost || this.scene) return;
      try {
        this.scene = new SceneEngine(this.sceneHost, this.quality, this.services.pool, {
          onSelectBuilding: (id) => this.selectInScene(id),
          onSelectItem: (item) => this.set({ item }),
          onWalk: (walk) => this.set({ walk }),
          floorNeeded: (i) => this.floorNeeded(i),
          onElevator: () => this.set({ liftOpen: true }),
          onEnterBuilding: (id) => this.enterFromStreet(id),
          onNearEdge: (at) => void this.extend(at),
          onStreaming: (streaming) => {
            const s = this.state.streaming;
            if (s.loading !== streaming.loading || s.shown !== streaming.shown) this.set({ streaming });
          },
          onContextLost: (lost) => this.set({ scene3d: lost ? 'lost' : 'ready' }),
        });
      } catch (error) {
        if (!(error instanceof WebGLUnavailable)) throw error;
        this.set({ scene3d: 'unavailable' });
        return;
      }
      this.applySceneSettings();
    }
    if (reload || fresh) {
      this.scene.loadArea(Object.values(area.specs), area.context, this.frame, area.radius);
      const { openId, selectedId } = this.state;
      if (openId && area.specs[openId]) {
        this.scene.openBuilding(area.specs[openId], this.state.interiors[openId] ?? null);
        this.scene.setCut(this.state.cut);
        this.scene.frameBuilding(openId);
        void this.placeUploads(openId);
      } else if (selectedId) this.scene.highlight(selectedId);
    }
    this.scene.setPaused(false);
    this.set({ scene3d: 'ready' });
  }

  /** Rebuilds the 3D view after the browser failed to restore its graphics. */
  async rebuildScene(): Promise<void> {
    this.scene?.dispose();
    this.scene = null;
    this.set({ mode: 'orbit', walk: null });
    await this.showScene(true);
  }

  showMap(): void {
    if (this.state.view === 'map') return;
    if (this.state.mode === 'walk') this.stopWalk();
    const { area } = this.state;
    if (this.quality.current.profile.releaseGlobe) {
      this.scene?.dispose();
      this.scene = null;
    } else this.scene?.setPaused(true);
    this.set({ view: 'map', planOpen: false, item: null, panel: null });
    if (!this.map) void this.createMap(undefined, area ? { centre: area.centre, radius: area.radius * 2 } : undefined);
    else {
      this.map.setPaused(false);
      this.settled();
    }
  }

  selectInScene(id: string | null, frame = false): void {
    const { openId, area } = this.state;
    if (id && !area?.specs[id]) return;
    if (openId && openId !== id) this.closeInterior();
    this.scene?.highlight(this.state.openId ? null : id);
    if (frame && id) this.scene?.frameBuilding(id);
    this.set({ selectedId: id, item: null, panel: id ? null : this.state.panel });
  }

  private async extend(at: LonLat): Promise<void> {
    const { area } = this.state;
    if (!area || this.extending || !this.frame || !this.state.online) return;
    const reach = MAX_REACH[this.quality.current.profile.name];
    if (area.radius >= reach) return;
    const abort = (this.extending = new AbortController());
    const radius = Math.min(reach, area.radius + 140);
    try {
      const bbox = bboxAround(area.centre, radius);
      const [{ buildings }, context] = await Promise.all([this.services.data.buildings(bbox, { signal: abort.signal }), this.services.data.context(bbox, { signal: abort.signal })]);
      const now = this.state.area;
      if (abort.signal.aborted || !now || !this.frame) return;
      const known = new Set(now.buildings.map((b) => b.id));
      const near = (b: GeoBuilding) => distanceM(b.footprint.outer[0], at);
      const room = Math.max(0, this.quality.current.profile.maxBuildings * 2 - known.size);
      const fresh = buildings.filter((b) => !known.has(b.id)).sort((a, b) => near(a) - near(b)).slice(0, room);
      const { specs, skipped } = this.reconstructList(fresh, context, this.frame, {});
      this.set({ area: { ...now, radius, bbox, buildings: [...now.buildings, ...fresh], context, specs: { ...now.specs, ...Object.fromEntries(specs.map((s) => [s.id, s])) }, skipped: now.skipped + skipped.length } });
      this.scene?.addBuildings(specs, radius);
      this.scene?.extendContext(context);
      this.touch();
    } catch (error) {
      if (!abort.signal.aborted) {
        this.notify('info', `Couldn’t load more of the area: ${describeError(error)}`);
        await new Promise((r) => setTimeout(r, 15_000));
      }
    } finally {
      if (this.extending === abort) this.extending = null;
    }
  }

  /* -------------------------------------------------------------- interiors */

  get openSpec(): BuildingSpec | null {
    const { area, openId } = this.state;
    return (openId && area?.specs[openId]) || null;
  }
  get interior(): InteriorModel | null {
    const { interiors, openId } = this.state;
    return (openId && interiors[openId]) || null;
  }

  private putInterior(id: string, model: InteriorModel): void {
    this.store.setState((s) => ({ interiors: { ...s.interiors, [id]: model } }));
  }

  /** Called by the scene for any storey it draws; generates it the first time. */
  private floorNeeded(index: number): DerivedFloor | null {
    const spec = this.openSpec;
    const model = this.interior;
    if (!spec || !model || !spec.floors[index]) return null;
    const ready = this.interiorEngine.withFloor(spec, model, index);
    if (ready !== model) this.putInterior(spec.id, ready);
    return this.derive(spec, ready, index);
  }

  derive(spec: BuildingSpec, model: InteriorModel, index: number): DerivedFloor | null {
    const key: object | undefined = model.mapped ? (model.mapped[index] ?? model.mapped) : model.floors[index];
    if (!key || !spec.floors[index]) return null;
    let by = this.derived.get(key);
    if (!by) this.derived.set(key, (by = new Map()));
    const f = spec.floors[index];
    const id = `${index}/${f.elevation}/${f.height}/${spec.floors.length}/${spec.entrances.length}`;
    let d = by.get(id);
    if (!d) by.set(id, (d = this.interiorEngine.derive(spec, model, index)));
    return d;
  }
  ensureFloor(index: number): void {
    this.floorNeeded(index);
  }

  /** Opens a building in full, generating an interior when there is none. Returns false when it can't be done. */
  private open(id: string): boolean {
    const spec = this.state.area?.specs[id];
    if (!spec) return false;
    if (this.state.openId === id && this.state.interiors[id]) return true;
    try {
      if (!this.state.interiors[id]) this.putInterior(id, this.interiorEngine.create(spec));
    } catch (error) {
      this.fail(error);
      return false;
    }
    if (this.state.openId && this.state.openId !== id) this.closeInterior();
    this.set({ openId: id, selectedId: id, undo: [], redo: [], planFloor: 0 });
    this.scene?.openBuilding(spec, this.state.interiors[id]);
    this.scene?.setCut(this.state.cut);
    void this.placeUploads(id);
    this.touch();
    return true;
  }

  /** Cuts the building open at a storey. null closes it again. */
  lookInside(id: string, floor: number | null): void {
    if (floor === null) {
      this.set({ cut: null });
      this.scene?.setCut(null);
      return;
    }
    const first = this.state.openId !== id;
    if (!this.open(id)) return;
    this.set({ cut: floor, planFloor: floor });
    this.scene?.setCut(floor);
    if (first) this.scene?.frameBuilding(id);
    if (!this.scene) this.set({ planOpen: true });
  }

  closeInterior(): void {
    if (!this.state.openId) return;
    this.disposeUploads();
    this.scene?.closeBuilding();
    this.set({ openId: null, cut: null, item: null, planOpen: false, liftOpen: false, undo: [], redo: [] });
  }

  walkIn(id: string, where: 'entrance' | 'inside' = 'entrance', floor = 0): void {
    if (!this.scene || !this.open(id)) return;
    this.set({ mode: 'walk', cut: null, item: null, planOpen: false, panel: null, liftOpen: false });
    this.scene.setCut(null);
    this.scene.startWalk(where, floor);
  }
  walkStreets(): void {
    if (!this.scene) return;
    this.set({ mode: 'walk', cut: null, item: null, planOpen: false, panel: null, liftOpen: false });
    if (this.state.openId) this.scene.setCut(null);
    this.scene.startWalk('street');
  }
  private enterFromStreet(id: string): void {
    // Opening swaps the plain volume for one with a real door; the visitor stays where they stand.
    if (this.open(id)) this.scene?.setCut(null);
  }
  stopWalk(): void {
    this.scene?.stopWalk();
    this.set({ mode: 'orbit', walk: null, liftOpen: false, item: null });
  }
  leaveBuilding(): void {
    this.scene?.leaveBuilding();
  }
  goToFloor(index: number): void {
    this.set({ liftOpen: false });
    if (this.state.mode === 'walk') this.scene?.goToFloor(index);
    else if (this.state.openId) this.lookInside(this.state.openId, index);
  }
  setStick(x: number, y: number): void {
    this.scene?.setStick(x, y);
  }
  interact(): void {
    this.scene?.interact();
  }
  closeLift(): void {
    this.set({ liftOpen: false });
  }

  /** Changes assumptions about one building and rebuilds it. */
  override(id: string, change: BuildingOverrides): void {
    const { overrides, area, interiors, openId } = this.state;
    const merged: BuildingOverrides = { ...overrides[id], ...change };
    if ((change.height !== undefined || change.floors !== undefined) && !change.floorHeights) delete merged.floorHeights;
    for (const k of Object.keys(merged) as (keyof BuildingOverrides)[]) if (merged[k] === undefined) delete merged[k];
    const before = area?.specs[id].floors.length;
    const step: HistoryStep = { model: interiors[id], overrides: overrides[id] };
    if (!this.respecify(id, merged, (spec) => (change.category !== undefined || spec.floors.length !== before ? undefined : interiors[id]))) return;
    // Floor heights keep the rooms. A new use or storey count needs new ones.
    if (openId === id && step.model) this.set({ undo: [...this.state.undo, step].slice(-this.undoLimit), redo: [] });
  }

  /** Rebuilds one building with these values and shows it with the given interior, or a new one. */
  private respecify(id: string, merged: BuildingOverrides, interior: (spec: BuildingSpec) => InteriorModel | undefined): boolean {
    const { area, overrides, interiors, openId, cut } = this.state;
    const building = area?.buildings.find((b) => b.id === id);
    if (!area || !building || !this.frame) return false;
    const near = area.buildings.filter((b) => b.id === id || distanceM(b.footprint.outer[0], building.footprint.outer[0]) < 150);
    const { specs } = this.reconstructList(near, area.context, this.frame, { ...overrides, [id]: merged });
    const spec = specs.find((s) => s.id === id);
    if (!spec) {
      this.notify('error', 'The building could not be rebuilt with these values.');
      return false;
    }
    const models = { ...interiors };
    const model = interior(spec);
    if (model) models[id] = model;
    else delete models[id];
    this.set({ area: { ...area, specs: { ...area.specs, [id]: spec } }, overrides: { ...overrides, [id]: merged }, interiors: models });
    const floor = cut === null ? null : Math.min(cut, spec.floors.length - 1);
    if (openId === id) {
      this.disposeUploads();
      if (!models[id]) this.putInterior(id, this.interiorEngine.create(spec));
      this.scene?.openBuilding(spec, this.state.interiors[id]);
      this.set({ cut: floor, planFloor: Math.min(this.state.planFloor, spec.floors.length - 1) });
      this.scene?.setCut(floor);
      void this.placeUploads(id);
    } else {
      this.scene?.openBuilding(spec, null);
      this.scene?.closeBuilding();
      this.scene?.highlight(id);
    }
    this.touch();
    return true;
  }

  regenerateInterior(preferences: InteriorPreferences = this.interior?.preferences ?? DEFAULT_PREFERENCES): void {
    const spec = this.openSpec;
    if (!spec) return;
    try {
      this.replaceInterior({ ...this.interiorEngine.create(spec, preferences), seed: Math.floor(Math.random() * 2 ** 32) });
    } catch (error) {
      this.fail(error);
    }
  }

  private replaceInterior(model: InteriorModel, floors?: number[]): void {
    const { openId } = this.state;
    const before = this.interior;
    if (!openId || !before) return;
    this.store.setState((s) => ({ undo: [...s.undo, { model: before, overrides: s.overrides[openId] }].slice(-this.undoLimit), redo: [], interiors: { ...s.interiors, [openId]: model } }));
    this.scene?.setInterior(model, floors);
    this.touch();
  }

  /** Runs one plan edit. Refused edits explain themselves. */
  edit(index: number, change: (layout: FloorLayout, inner: Polygon) => FloorLayout): boolean {
    const spec = this.openSpec;
    const model = this.interior;
    const layout = model?.floors[index];
    if (!spec || !model || !layout) return false;
    try {
      const next = change(layout, innerPolygon(spec).polygon);
      if (next === layout) return false;
      this.replaceInterior({ ...this.unverified(model), floors: { ...model.floors, [index]: next } }, [index]);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /** What was checked is no longer what is shown, so a verified interior stops being one once edited. */
  private unverified(model: InteriorModel): InteriorModel {
    return model.classification === 'verified' ? { ...model, classification: 'contributed', notes: [...model.notes, 'Edited after it was verified.'] } : model;
  }

  regenerateFloor(index: number): void {
    const spec = this.openSpec;
    const model = this.interior;
    if (spec && model && !model.mapped) this.replaceInterior(this.interiorEngine.regenerateFloor(spec, this.unverified(model), index), [index]);
  }
  blankFloor(index: number): void {
    const spec = this.openSpec;
    const model = this.interior;
    if (spec && model && !model.mapped) this.replaceInterior(this.interiorEngine.blankFloor(spec, this.unverified(model), index), [index]);
  }
  refurnish(index: number, cellIds?: Set<string>): void {
    const spec = this.openSpec;
    const model = this.interior;
    if (!spec || !model) return;
    this.edit(index, (layout) => {
      const rooms = this.derive(spec, model, index)!.rooms.filter((r) => !cellIds || cellIds.has(r.cellId));
      const inside = (u: number, v: number) => rooms.some((r) => pointInPolygon([u, v], r.polygon));
      const seed = Math.floor(Math.random() * 2 ** 32);
      const items = this.interiorEngine.furnish(spec, model, { ...layout, seed, items: [] }, cellIds);
      return { ...layout, seed: cellIds ? layout.seed : seed, items: [...layout.items.filter((i) => !inside(i.u, i.v)), ...items], edited: true };
    });
  }
  setFloorHeight(index: number, height: number): void {
    const { openId, overrides } = this.state;
    if (!openId) return;
    this.override(openId, { floorHeights: { ...overrides[openId]?.floorHeights, [index]: Math.max(2.2, Math.min(9, height)) } });
  }

  private step(from: 'undo' | 'redo', to: 'undo' | 'redo'): void {
    const { openId, overrides } = this.state;
    const stack = this.state[from];
    const current = this.interior;
    const target = stack[stack.length - 1];
    if (!openId || !current || !target) return;
    const here: HistoryStep = { model: current, overrides: overrides[openId] };
    if (target.overrides === here.overrides) {
      this.store.setState((s) => ({ interiors: { ...s.interiors, [openId]: target.model! } }));
      this.scene?.setInterior(target.model!);
      this.touch();
    } else if (!this.respecify(openId, target.overrides ?? {}, () => target.model)) return;
    this.store.setState((s) => ({ [from]: stack.slice(0, -1), [to]: [...s[to], here] }));
  }
  undo(): void {
    this.step('undo', 'redo');
  }
  redo(): void {
    this.step('redo', 'undo');
  }

  openPlan(floor: number): void {
    const { selectedId, openId } = this.state;
    const id = openId ?? selectedId;
    if (!id || !this.open(id)) return;
    const spec = this.openSpec!;
    const index = Math.max(0, Math.min(spec.floors.length - 1, floor));
    this.ensureFloor(index);
    this.set({ planOpen: true, planFloor: index, cut: this.state.mode === 'orbit' ? index : this.state.cut, panel: null });
    if (this.state.mode === 'orbit') this.scene?.setCut(index);
  }
  closePlan(): void {
    this.set({ planOpen: false });
  }

  /** Looks for rooms people have mapped in OpenStreetMap. */
  async findMappedInterior(id: string): Promise<void> {
    const building = this.state.area?.buildings.find((b) => b.id === id);
    if (!building) return;
    await this.run('Looking for mapped rooms in OpenStreetMap', async (signal) => {
      const map = await this.services.data.indoor(building, { signal });
      if (!map) return this.notify('info', 'Nobody has mapped rooms in this building in OpenStreetMap yet.');
      const spec = this.state.area?.specs[id];
      if (!spec || !this.frame) return;
      const model = interiorFromMap(spec, map, this.frame);
      if (!Object.values(model.mapped ?? {}).some((f) => f.rooms.length)) return this.notify('info', 'The mapped rooms lie on levels this model does not have.');
      this.useInterior(id, model);
      this.notify('info', 'Showing rooms mapped by OpenStreetMap contributors.');
    }, () => void this.findMappedInterior(id));
  }

  private useInterior(id: string, model: InteriorModel): void {
    if (this.state.openId === id && this.interior) this.replaceInterior(model);
    else {
      this.putInterior(id, model);
      this.open(id);
    }
    this.lookInside(id, this.state.cut ?? 0);
  }

  /** Where the visitor stands on the plan, in building space. */
  planPosition(): { at: Pt; heading: number } | null {
    const { walk } = this.state;
    const spec = this.openSpec;
    if (!walk || !spec || !this.frame) return null;
    const p = this.frame.toLocal(walk.position);
    const d: Pt = [p[0] - spec.frame.origin[0], p[1] - spec.frame.origin[1]];
    const c = Math.cos(-spec.frame.angle);
    const s = Math.sin(-spec.frame.angle);
    return { at: [d[0] * c - d[1] * s, d[0] * s + d[1] * c], heading: walk.heading + (spec.frame.angle * 180) / Math.PI };
  }

  /* --------------------------------------------------------------- projects */

  /** Something worth saving changed. A project that was saved once keeps itself up to date. */
  private touch(): void {
    this.set({ saveState: 'unsaved' });
    if (!this.state.project) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.saveProject(), 1500);
  }

  private toProject(): Project | null {
    const { area, project, overrides, interiors, openId, selectedId } = this.state;
    if (!area) return null;
    const now = new Date().toISOString();
    return {
      version: PROJECT_VERSION, id: project?.id ?? crypto.randomUUID(), name: project?.name ?? area.label, createdAt: project?.createdAt ?? now, updatedAt: now,
      area: { centre: area.centre, bbox: area.bbox, radius: area.radius, label: area.label },
      source: area.source, buildings: area.buildings, context: area.context, overrides, interiors, activeBuildingId: openId ?? selectedId,
      thumbnail: (this.state.mode === 'orbit' && this.state.view === 'scene' && this.scene?.snapshot()) || undefined,
    };
  }

  async saveProject(name?: string): Promise<boolean> {
    const project = this.toProject();
    if (!project) return false;
    clearTimeout(this.saveTimer);
    const first = !this.state.project;
    if (name?.trim()) project.name = name.trim().slice(0, 120);
    this.set({ saveState: 'saving' });
    try {
      if (!project.thumbnail && !first) project.thumbnail = this.state.projects?.find((p) => p.id === project.id)?.thumbnail;
      await this.storage.saveProject(project);
      this.set({ project: { id: project.id, name: project.name, createdAt: project.createdAt }, saveState: 'saved' });
      if (first) void this.storage.persist();
      await this.refreshProjects();
      return true;
    } catch (error) {
      this.set({ saveState: 'failed' });
      this.fail(error);
      return false;
    }
  }

  async refreshProjects(): Promise<void> {
    try {
      this.set({ projects: await this.storage.listProjects() });
    } catch {
      this.set({ projects: [] });
    }
  }

  async openProject(id: string): Promise<void> {
    await this.run('Opening project', async () => this.showProject(await this.storage.loadProject(id), true));
  }

  private async showProject(p: Project, stored: boolean): Promise<void> {
    await this.openArea({ ...p.area, source: p.source, attempts: [], buildings: p.buildings, context: p.context }, p);
    if (stored) this.set({ project: { id: p.id, name: p.name, createdAt: p.createdAt }, saveState: 'saved' });
    const id = p.activeBuildingId;
    if (id && this.state.area?.specs[id]) {
      if (p.interiors[id]) {
        this.open(id);
        this.scene?.frameBuilding(id);
      } else this.selectInScene(id, true);
      if (stored) {
        clearTimeout(this.saveTimer);
        this.set({ saveState: 'saved' });
      }
    }
  }

  async deleteProject(id: string): Promise<void> {
    try {
      await this.storage.deleteProject(id);
      if (this.state.project?.id === id) {
        clearTimeout(this.saveTimer);
        this.set({ project: null, saveState: 'unsaved' });
      }
      await this.refreshProjects();
    } catch (error) {
      this.fail(error);
    }
  }

  async exportProject(includeUploads: boolean): Promise<void> {
    const project = this.toProject();
    if (!project) return;
    await this.run('Preparing the project file', async () => {
      const ids = new Set(project.buildings.map((b) => b.id));
      const mine = includeUploads ? this.state.contributions.filter((c) => c.buildingId && ids.has(c.buildingId)) : [];
      const uploads = await Promise.all(mine.map(async (contribution) => ({ contribution, file: contribution.file ? await this.storage.contributionFile(contribution.id) : null })));
      download(await (await this.files()).manager.exportProject(project, uploads), fileName(project.name, 'worldwalk.zip'));
    });
  }

  async importProject(file: File): Promise<void> {
    await this.run('Reading the project file', async () => {
      const { project, uploads } = await (await this.files()).manager.importProject(file);
      for (const u of uploads) await this.storage.saveContribution(u.contribution, u.file ?? undefined);
      if (uploads.length) await this.refreshContributions();
      // A copy, so opening someone's file never overwrites a project of the same origin.
      await this.showProject({ ...project, id: crypto.randomUUID() }, false);
      await this.saveProject(project.name);
    });
  }

  async samples(): Promise<SamplePlace[]> {
    const r = await fetch(`${import.meta.env.BASE_URL}samples/index.json`);
    if (!r.ok) throw new WorldwalkError('unavailable', 'The stored places could not be read.');
    return (await r.json()) as SamplePlace[];
  }

  /** Opens an area stored with the app: real map data, no network needed beyond the app itself. */
  async openSample(place: SamplePlace): Promise<void> {
    await this.run(`Opening ${place.name}`, async (signal) => {
      const r = await fetch(`${import.meta.env.BASE_URL}samples/${place.id}.json`, { signal });
      if (!r.ok) throw new WorldwalkError('unavailable', 'This stored place could not be read.');
      const s = (await r.json()) as SampleArea;
      await this.openArea({ label: s.name, centre: s.centre, bbox: s.bbox, radius: s.radius, attempts: [], buildings: s.buildings, context: s.context, source: { provider: 'Stored copy of Overture Maps', attribution: s.attribution, license: s.license, retrievedAt: s.retrievedAt } });
    }, () => void this.openSample(place));
  }

  /* ----------------------------------------------------------------- export */

  async exportBuilding(includeUploads: boolean): Promise<void> {
    const active = this.scene?.activeBuilding;
    const spec = this.openSpec;
    if (!active || !spec) return this.notify('warn', 'Open a building before exporting it.');
    await this.run('Building the GLB file', async () => {
      await new Promise((r) => setTimeout(r, 30));
      const group = active.exportGroup(includeUploads);
      const dispose = group.userData.dispose as () => void;
      group.userData = {};
      try {
        const { manager, modelMetadata } = await this.files();
        const blob = await manager.exportGLB(group, modelMetadata(spec, this.interior));
        download(blob, fileName(spec.name ?? 'building', 'glb'));
        this.notify('info', `Saved ${(blob.size / 1e6).toFixed(1)} MB. Its interior is marked “${this.interior?.classification ?? 'none'}” inside the file.`);
      } finally {
        dispose();
      }
    });
  }

  async exportArea(): Promise<void> {
    const { area } = this.state;
    if (!area) return;
    await this.run('Building the GLB file', async (signal, progress) => {
      const { areaGroup } = await import('@/scene/exportArea');
      const group = await areaGroup(Object.values(area.specs), this.services.pool, area.label, signal, (f) => progress('Building the GLB file', f));
      const blob = await (await this.files()).manager.exportGLB(group, { generator: 'WORLDWALK', notice: 'Exteriors rebuilt from open data; not a survey.', data: area.source, centre: area.centre });
      download(blob, fileName(area.label, 'glb'));
      group.traverse((o) => (o as unknown as { geometry?: { dispose(): void } }).geometry?.dispose());
    });
  }

  /* ---------------------------------------------------------- contributions */

  private uploads: { dispose: () => void }[] = [];
  private uploadToken = 0;

  async refreshContributions(): Promise<void> {
    try {
      this.set({ contributions: await this.storage.listContributions() });
    } catch {
      this.set({ contributions: [] });
    }
  }

  async addContribution(c: Contribution, file?: Blob): Promise<boolean> {
    try {
      await this.storage.saveContribution(c, file);
      await this.refreshContributions();
      if (c.placement && c.buildingId === this.state.openId) await this.placeUploads(c.buildingId!);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  async updateContribution(id: string, change: Partial<Contribution> | ((c: Contribution) => Contribution)): Promise<void> {
    const c = this.state.contributions.find((x) => x.id === id);
    if (!c) return;
    try {
      const next = typeof change === 'function' ? change(c) : amend(c, change);
      this.set({ contributions: this.state.contributions.map((x) => (x.id === id ? next : x)) });
      await this.storage.saveContribution(next);
      if (next.placement && next.buildingId === this.state.openId) await this.placeUploads(next.buildingId!);
    } catch (error) {
      this.fail(error);
    }
  }
  submitContribution = (id: string) => this.updateContribution(id, submit);
  withdrawContribution = (id: string) => this.updateContribution(id, withdraw);
  reviewContribution = (id: string, d: Decision) => this.updateContribution(id, (c) => review(c, d));

  async deleteContribution(id: string): Promise<void> {
    try {
      await this.storage.deleteContribution(id);
      await this.refreshContributions();
      if (this.state.openId) await this.placeUploads(this.state.openId);
    } catch (error) {
      this.fail(error);
    }
  }

  async exportContribution(id: string): Promise<void> {
    const c = this.state.contributions.find((x) => x.id === id);
    if (!c) return;
    try {
      const file = c.file ? await this.storage.contributionFile(id) : null;
      download(await (await this.files()).manager.exportContribution(c, file), fileName(c.name, 'contribution.zip'));
    } catch (error) {
      this.fail(error);
    }
  }

  /** Puts a stored layout or indoor map into the building it belongs to. */
  async applyContribution(id: string): Promise<void> {
    const c = this.state.contributions.find((x) => x.id === id);
    const spec = c?.buildingId ? this.state.area?.specs[c.buildingId] : undefined;
    if (!c || !spec || !this.frame) return this.notify('warn', 'Open the area with this building in 3D first.');
    try {
      const text = await (await this.storage.contributionFile(id)).text();
      const by = `${c.name}, by ${c.author || 'an unnamed contributor'}`;
      let model: InteriorModel;
      if (c.kind === 'indoor-map') {
        const { parseIndoorGeoJSON } = await import('@/io/importers');
        model = interiorFromMap(spec, parseIndoorGeoJSON(text, by), this.frame);
      } else {
        const stored = JSON.parse(text) as { floors: number; model: InteriorModel };
        if (stored.floors !== spec.floors.length) throw new WorldwalkError('unsupported', `This layout was drawn for ${stored.floors} floors. Set the building to ${stored.floors} floors first.`);
        model = { ...stored.model, buildingId: spec.id };
      }
      this.useInterior(spec.id, { ...model, classification: contributionClass(c), source: by, attribution: c.licence, notes: [c.origin, ...(c.verified ? [`Verified by ${c.verified.by}: ${c.verified.method}, ${c.verified.reference}`] : ['Not independently checked.'])].filter(Boolean) });
    } catch (error) {
      this.fail(error);
    }
  }

  /** The current interior as a file for the library. */
  layoutFile(): { blob: Blob; rooms: number } | null {
    const spec = this.openSpec;
    const model = this.interior;
    if (!spec || !model || model.mapped) return null;
    const rooms = Object.values(model.floors).reduce((n, f) => n + f.cells.filter((c) => c.type !== 'void').length, 0);
    return { blob: new Blob([JSON.stringify({ floors: spec.floors.length, model })], { type: 'application/json' }), rooms };
  }

  placementFor(size: [number, number, number]): Placement {
    const spec = this.openSpec ?? (this.state.selectedId ? this.state.area?.specs[this.state.selectedId] : null);
    const floor = this.state.cut ?? 0;
    return { u: 0, v: 0, z: spec?.floors[Math.min(floor, spec.floors.length - 1)]?.elevation ?? 0, angle: 0, scale: Math.max(...size) > 1500 ? 0.001 : 1 };
  }

  private disposeUploads(): void {
    this.uploadToken++;
    for (const u of this.uploads) u.dispose();
    this.uploads = [];
  }

  /** Loads the models and scans attached to the open building. */
  private async placeUploads(id: string): Promise<void> {
    this.disposeUploads();
    const token = this.uploadToken;
    const list = this.state.contributions.filter((c) => c.buildingId === id && c.placement);
    if (!list.length) return;
    const { importModel, disposeModel } = await import('@/io/importers');
    for (const c of list) {
      try {
        const file = await this.storage.contributionFile(c.id);
        const model = await importModel(file, `x.${c.file?.format}`, { maxTexture: this.quality.current.profile.textureSize ? this.quality.current.profile.textureSize * 4 : 512 });
        const active = this.scene?.activeBuilding;
        if (token !== this.uploadToken || !active || active.spec.id !== id) return disposeModel(model.object);
        const p = c.placement!;
        model.object.position.set(p.u, p.v, p.z);
        model.object.rotation.z = p.angle;
        model.object.scale.setScalar(p.scale);
        model.object.name = c.name;
        active.attachments.add(model.object);
        this.uploads.push({ dispose: () => disposeModel(model.object) });
        this.scene?.invalidate();
      } catch (error) {
        this.fail(error);
      }
    }
  }

  async clearCache(): Promise<void> {
    await this.services.cache.clear();
    this.notify('info', 'Stored map data was cleared. Projects and uploads are untouched.');
  }

  /** For automated tests and support: what the GPU holds right now. */
  diagnostics() {
    return { map: this.state.mapKind, profile: this.quality.current, device: this.hints, scene: this.scene?.memory ?? null, body: this.scene ? { ...this.scene.nav.body } : null };
  }
  /** Turns the visitor; used by the plan and by tests. */
  look(dx: number, dy: number): void {
    this.scene?.look(dx, dy);
  }
}
