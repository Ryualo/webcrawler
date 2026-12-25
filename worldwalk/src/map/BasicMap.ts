import { geoContains, MAX_MERCATOR_LAT, normaliseLon } from '@/core/geo';
import type { BBox, LonLat } from '@/core/types';
import { NightTiles } from './nightTiles';
import { BASEMAPS, type BasemapId, type MapEvents, type MapStatus, type MapView, type PlacedBuilding } from './types';

/** Web Mercator position in a square world of 1 × 1. */
export function toWorld([lon, lat]: LonLat): [number, number] {
  const l = (Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI) / 180;
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(l)) / Math.PI) / 2];
}
export function fromWorld(x: number, y: number): LonLat {
  return [normaliseLon(x * 360 - 180), (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

/** Zoom at which a bbox fits a viewport. */
export function fitZoom(bbox: BBox, width: number, height: number): number {
  const [x0, y0] = toWorld([bbox[0], bbox[3]]);
  const [x1, y1] = toWorld([bbox[2], bbox[1]]);
  return Math.log2(Math.min(width / Math.max(1e-9, x1 - x0), height / Math.max(1e-9, y1 - y0)) / 256);
}

type Picture = ImageBitmap | HTMLImageElement;

/** Plain 2D map drawn with Canvas. Used when the browser has no WebGL, so nothing here may need a GPU. */
export class BasicMap implements MapView {
  readonly kind = 'basic' as const;
  readonly element: HTMLElement;
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private centre: [number, number] = toWorld([10, 30]);
  private zoom = 1.6;
  private readonly tiles = new Map<string, Picture | 'loading' | 'failed'>();
  private readonly buildings = new Map<string, PlacedBuilding[]>();
  private selected: string | null = null;
  private basemap: BasemapId = 'night';
  private interactive = true;
  private paused = false;
  private raf = 0;
  private settle = 0;
  private failures = 0;
  private loading = 0;
  private flight: { from: [number, number, number]; to: [number, number, number]; start: number } | null = null;
  private readonly cleanups: (() => void)[] = [];
  private readonly aborter = new AbortController();

  constructor(host: HTMLElement, private readonly night: NightTiles, private readonly events: MapEvents) {
    this.element = host;
    this.g = this.canvas.getContext('2d')!;
    this.canvas.className = 'map-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Map. Drag to move, scroll or pinch to zoom.');
    host.appendChild(this.canvas);
    this.listen();
    const observer = new ResizeObserver(() => this.draw());
    observer.observe(host);
    this.cleanups.push(() => observer.disconnect());
    this.draw();
  }

  private get width(): number {
    return Math.max(1, this.element.clientWidth);
  }
  private get height(): number {
    return Math.max(1, this.element.clientHeight);
  }
  private get scale(): number {
    return 256 * 2 ** this.zoom;
  }

  private listen(): void {
    const c = this.canvas;
    const pointers = new Map<number, [number, number]>();
    let moved = 0;
    let pinch = 0;
    const local = (e: PointerEvent | WheelEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const on = <K extends keyof HTMLElementEventMap>(type: K, f: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      c.addEventListener(type, f as EventListener, options);
      this.cleanups.push(() => c.removeEventListener(type, f as EventListener));
    };
    on('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      moved = pointers.size > 1 ? 99 : 0;
      pinch = 0;
      this.flight = null;
    });
    on('pointermove', (e) => {
      const p = local(e);
      const before = pointers.get(e.pointerId);
      if (!before) {
        this.events.onHover(this.unproject(...p));
        return;
      }
      pointers.set(e.pointerId, p);
      moved += Math.abs(p[0] - before[0]) + Math.abs(p[1] - before[1]);
      if (!this.interactive) return;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) this.zoomAt(Math.log2(d / pinch), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        pinch = d;
      } else if (moved > 4) this.pan(p[0] - before[0], p[1] - before[1]);
    });
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId) || moved > 6 || e.type !== 'pointerup') return;
      const at = this.unproject(...local(e));
      if (at) this.events.onClick(at, this.buildingAt(at));
    };
    on('pointerup', up);
    on('pointercancel', up);
    on('wheel', (e) => {
      e.preventDefault();
      if (this.interactive) this.zoomAt(-e.deltaY * 0.0022, ...local(e));
    }, { passive: false });
    on('keydown', (e) => {
      const step = 90;
      const pan = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (pan) this.pan(pan[0], pan[1]);
      else if (e.key === '+' || e.key === '=') this.zoomBy(2);
      else if (e.key === '-') this.zoomBy(0.5);
      else return;
      e.preventDefault();
    });
  }

  private buildingAt(at: LonLat): string | null {
    for (const list of this.buildings.values()) for (const b of list) if (geoContains(b.building.footprint, at)) return b.building.id;
    return null;
  }

  private pan(dx: number, dy: number): void {
    this.centre = [this.centre[0] - dx / this.scale, this.centre[1] - dy / this.scale];
    this.changed();
  }

  private zoomAt(delta: number, x: number, y: number): void {
    const before = this.scale;
    this.zoom = Math.max(Math.log2(Math.max(this.width / 512, 1)), Math.min(20, this.zoom + delta));
    const k = 1 / before - 1 / this.scale;
    this.centre = [this.centre[0] + (x - this.width / 2) * k, this.centre[1] + (y - this.height / 2) * k];
    this.changed();
  }

  private changed(): void {
    const half = this.height / 2 / this.scale;
    this.centre = [((this.centre[0] % 1) + 1) % 1, half >= 0.5 ? 0.5 : Math.max(half, Math.min(1 - half, this.centre[1]))];
    this.draw();
    clearTimeout(this.settle);
    this.settle = window.setTimeout(() => this.events.onSettled(), 220);
  }

  status(): MapStatus {
    const [lon, lat] = fromWorld(...this.centre);
    const a = this.unproject(0, this.height);
    const b = this.unproject(this.width, 0);
    return {
      centre: [lon, lat],
      metresPerPixel: (40075017 * Math.cos((lat * Math.PI) / 180)) / this.scale,
      heading: 0, tilt: 0,
      bbox: a && b && a[0] < b[0] && this.width / this.scale < 0.5 ? [a[0], a[1], b[0], b[1]] : null,
    };
  }

  flyTo({ position, bbox, radius }: { position: LonLat; bbox?: BBox; radius?: number }, instant = matchMedia('(prefers-reduced-motion: reduce)').matches): void {
    const mPerPx = radius ? (radius * 2.6) / Math.min(this.width, this.height) : null;
    const zoom = mPerPx ? Math.log2((40075017 * Math.cos((position[1] * Math.PI) / 180)) / mPerPx / 256) : bbox ? fitZoom(bbox, this.width * 0.9, this.height * 0.9) : 15;
    const [x, y] = toWorld(bbox && !radius ? [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2] : position);
    const to: [number, number, number] = [x, y, Math.min(19, zoom)];
    if (instant) {
      [this.centre, this.zoom] = [[x, y], to[2]];
      this.changed();
    } else {
      this.flight = { from: [...this.centre, this.zoom], to, start: performance.now() };
      this.draw();
    }
  }

  zoomBy(factor: number): void {
    this.zoomAt(Math.log2(factor), this.width / 2, this.height / 2);
  }
  resetNorth(): void {}

  project(p: LonLat): [number, number] {
    const [x, y] = toWorld(p);
    let dx = x - this.centre[0];
    dx -= Math.round(dx);
    return [this.width / 2 + dx * this.scale, this.height / 2 + (y - this.centre[1]) * this.scale];
  }

  unproject(x: number, y: number): LonLat | null {
    const wy = this.centre[1] + (y - this.height / 2) / this.scale;
    return wy < 0 || wy > 1 ? null : fromWorld(this.centre[0] + (x - this.width / 2) / this.scale, wy);
  }

  setBasemap(id: BasemapId): void {
    this.basemap = id;
    this.failures = 0;
    this.draw();
  }
  setTerrain(): void {}
  addBuildings(key: string, list: PlacedBuilding[]): void {
    this.buildings.set(key, list);
    this.draw();
  }
  removeBuildings(key: string): void {
    this.buildings.delete(key);
    this.draw();
  }
  select(id: string | null): void {
    this.selected = id;
    this.draw();
  }
  setInteractive(on: boolean): void {
    this.interactive = on;
  }
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) this.draw();
  }

  /* --------------------------------------------------------------- drawing */

  private draw = (): void => {
    if (!this.raf && !this.paused) this.raf = requestAnimationFrame(this.paint);
  };

  private picture(z: number, x: number, y: number, request: boolean): Picture | null {
    const key = `${this.basemap}/${z}/${x}/${y}`;
    const hit = this.tiles.get(key);
    if (hit) {
      if (typeof hit !== 'string') {
        this.tiles.delete(key);
        this.tiles.set(key, hit);
      }
      return typeof hit === 'string' ? null : hit;
    }
    if (!request || this.loading >= 6) return null;
    this.tiles.set(key, 'loading');
    this.loading++;
    const external = BASEMAPS[this.basemap].external;
    const done = (value: Picture | 'failed') => {
      this.loading--;
      this.tiles.set(key, value);
      if (value === 'failed' && external && ++this.failures === 3) this.events.onBasemapHealth(false);
      for (const [k, v] of this.tiles) {
        if (this.tiles.size <= 160) break;
        if (v === 'loading') continue;
        if (typeof v !== 'string' && 'close' in v) v.close();
        this.tiles.delete(k);
      }
      this.draw();
    };
    if (external) {
      const img = new Image();
      img.onload = () => done(img);
      img.onerror = () => done('failed');
      img.src = external.url.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    } else this.night.render({ z, x, y }, 256, this.aborter.signal).then(done, () => done('failed'));
    return null;
  }

  private paint = (now: number): void => {
    this.raf = 0;
    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (now - f.start) / 900);
      const k = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      // Dip out in the middle so long hops read as travel.
      const hop = Math.min(4, Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]) * 2 ** Math.min(f.from[2], f.to[2]) * 2);
      this.centre = [f.from[0] + (f.to[0] - f.from[0]) * k, f.from[1] + (f.to[1] - f.from[1]) * k];
      this.zoom = Math.max(1, f.from[2] + (f.to[2] - f.from[2]) * k - hop * Math.sin(Math.PI * t));
      if (t >= 1) this.flight = null;
      this.changed();
    }
    const { g, canvas, width: w, height: h } = this;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#0b1518';
    g.fillRect(0, 0, w, h);
    const max = BASEMAPS[this.basemap].external?.maxZoom ?? NightTiles.maxZoom;
    const z = Math.max(0, Math.min(max, Math.round(this.zoom)));
    const n = 2 ** z;
    const size = this.scale / n;
    const left = this.centre[0] * this.scale - w / 2;
    const top = this.centre[1] * this.scale - h / 2;
    const cells: [number, number, number][] = [];
    for (let ty = Math.max(0, Math.floor(top / size)); ty <= Math.min(n - 1, Math.floor((top + h) / size)); ty++) {
      for (let tx = Math.floor(left / size); tx <= Math.floor((left + w) / size); tx++) cells.push([tx, ty, Math.hypot(tx * size + size / 2 - left - w / 2, ty * size + size / 2 - top - h / 2)]);
    }
    cells.sort((a, b) => a[2] - b[2]);
    for (const [tx, ty] of cells) {
      const x = ((tx % n) + n) % n;
      const px = Math.round(tx * size - left);
      const py = Math.round(ty * size - top);
      const s = Math.ceil(size) + 1;
      const image = this.picture(z, x, ty, true);
      if (image) {
        g.drawImage(image, px, py, s, s);
        continue;
      }
      // Until it arrives, stretch the best ancestor already here.
      for (let up = 1; up <= Math.min(z, 6); up++) {
        const parent = this.picture(z - up, x >> up, ty >> up, false);
        if (!parent) continue;
        const k = 2 ** up;
        const pw = parent.width / k;
        g.drawImage(parent, (x % k) * pw, (ty % k) * pw, pw, pw, px, py, s, s);
        break;
      }
    }
    for (const list of this.buildings.values()) {
      for (const b of list) {
        g.beginPath();
        for (const ring of [b.building.footprint.outer, ...b.building.footprint.holes]) {
          ring.forEach((p, i) => {
            const [x, y] = this.project(p);
            if (i) g.lineTo(x, y);
            else g.moveTo(x, y);
          });
          g.closePath();
        }
        g.fillStyle = b.building.id === this.selected ? 'rgba(229,154,99,.9)' : b.known ? 'rgba(207,198,180,.62)' : 'rgba(141,138,128,.6)';
        g.fill('evenodd');
      }
    }
    this.events.onRender();
    if (this.flight) this.draw();
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.settle);
    this.aborter.abort();
    this.paused = true;
    for (const c of this.cleanups) c();
    for (const t of this.tiles.values()) if (typeof t !== 'string' && 'close' in t) t.close();
    this.tiles.clear();
    this.canvas.remove();
  }
}
