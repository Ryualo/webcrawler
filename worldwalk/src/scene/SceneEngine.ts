import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { LocalFrame } from '@/core/geo';
import { dist, leftNormal, lerpPt, pointInPolygon } from '@/core/polygon';
import type { AreaContext, LonLat, Pt } from '@/core/types';
import type { WorkerPool } from '@/core/workerPool';
import type { DerivedFloor, InteriorModel } from '@/interior/types';
import { outlineBarriers, WalkableBuilding } from '@/navigation/building';
import { InteriorNavigationEngine } from '@/navigation/engine';
import type { RenderingQualityManager } from '@/quality/RenderingQualityManager';
import { toBuilding, toScene, type BuildingSpec } from '@/reconstruction/spec';
import { ActiveBuilding } from './activeBuilding';
import { ChunkStreamer } from './chunks';
import { AssetManager } from './materials';
import { OcclusionRenderer } from './occlusion';
import { Surroundings } from './surroundings';

export type SceneMode = 'orbit' | 'walk';

export type Prompt =
  | { kind: 'door'; id: string; open: boolean }
  | { kind: 'elevator'; id: string }
  | { kind: 'enter'; buildingId: string; name: string };

export interface WalkStatus {
  inside: boolean;
  floor: number;
  room: string | null;
  roomSimulated: boolean;
  position: LonLat;
  heading: number;
  prompt: Prompt | null;
}

export interface SceneEvents {
  onSelectBuilding: (id: string | null) => void;
  onSelectItem: (item: { floor: number; id: string; label: string } | null) => void;
  onWalk: (status: WalkStatus) => void;
  /** Asks for an interior storey. Must be synchronous; returns null when there is none. */
  floorNeeded: (index: number) => DerivedFloor | null;
  onElevator: () => void;
  onEnterBuilding: (id: string) => void;
  /** The visitor nears the edge of what is loaded. */
  onNearEdge: (at: LonLat) => void;
  onStreaming: (state: { loading: number; shown: number }) => void;
  onContextLost: (lost: boolean) => void;
}

const SUN = new THREE.Vector3(-0.42, -0.62, 0.72).normalize();
const SKY_TOP = '#6f8794';
const SKY_LOW = '#c9c4b4';

export class WebGLUnavailable extends Error {}

/** Owns the Three.js scene: exterior overview and first-person walking, drawn only when something changes. */
export class SceneEngine {
  readonly nav = new InteriorNavigationEngine();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(55, 1, 0.5, 4000);
  private readonly orbit: OrbitControls;
  private readonly assets: AssetManager;
  private readonly chunks: ChunkStreamer;
  private readonly sun = new THREE.DirectionalLight('#fff1da', 2.6);
  private readonly ambient = new THREE.HemisphereLight('#cfdde4', '#6a6455', 1.5);
  private readonly lamps: THREE.PointLight[] = [];
  private readonly outline: THREE.LineSegments;
  private surroundings: Surroundings | null = null;
  private context: AreaContext | null = null;
  private radius = 200;
  private specs = new Map<string, BuildingSpec>();
  private barrierRemovers = new Map<string, () => void>();
  private active: ActiveBuilding | null = null;
  private walkable: WalkableBuilding | null = null;
  private interior: InteriorModel | null = null;
  private mode: SceneMode = 'orbit';
  private cut: number | null = null;
  private frame: LocalFrame | null = null;
  private raf = 0;
  private dirty = true;
  private last = 0;
  private wasContinuous = false;
  private lastStream = 0;
  private lastStatus = 0;
  private lost = false;
  private paused = false;
  private walkFloor = -1;
  private readonly keys = new Set<string>();
  private readonly cleanups: (() => void)[] = [];
  private stick = { x: 0, y: 0 };
  private flight: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; t: number } | null = null;
  private composer: OcclusionRenderer | null = null;
  autoDoors = matchMedia('(pointer: coarse)').matches;
  invertY = false;
  sensitivity = 1;

  constructor(
    private readonly host: HTMLElement,
    private readonly quality: RenderingQualityManager,
    pool: WorkerPool,
    private readonly events: SceneEvents,
  ) {
    const { profile } = quality.current;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: profile.antialias, powerPreference: profile.name === 'low' ? 'low-power' : 'high-performance', stencil: false });
    } catch {
      throw new WebGLUnavailable('This device could not start 3D graphics.');
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    const canvas = this.renderer.domElement;
    canvas.className = 'scene-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', '3D view');
    host.appendChild(canvas);

    this.assets = new AssetManager(profile);
    this.chunks = new ChunkStreamer(pool, this.assets, () => {
      this.lastStream = 0;
      this.sceneChanged();
    });
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(-80, -120, 90);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.minDistance = 4;
    this.orbit.maxDistance = 1500;
    this.orbit.addEventListener('change', this.invalidate);
    this.orbit.addEventListener('start', () => (this.flight = null));

    this.ambient.position.set(0, 0, 1);
    this.scene.add(this.ambient, this.sun, this.sun.target, this.chunks.group, skyDome());
    this.scene.fog = new THREE.Fog(SKY_LOW, 300, 2500);
    const line = new THREE.LineBasicMaterial({ color: '#e59a63', depthTest: false, transparent: true });
    this.outline = new THREE.LineSegments(new THREE.BufferGeometry(), line);
    this.outline.renderOrder = 10;
    this.outline.visible = false;
    this.scene.add(this.outline);

    this.applyProfile();
    this.cleanups.push(quality.subscribe((_, change) => (change === 'profile' ? this.applyProfile() : this.resize())));
    this.listen(canvas);
    this.resize();
    this.invalidate();
  }

  /* ---------------------------------------------------------------- content */

  loadArea(specs: BuildingSpec[], context: AreaContext, frame: LocalFrame, radius: number): void {
    this.closeBuilding();
    this.chunks.dispose();
    this.scene.add(this.chunks.group);
    for (const r of this.barrierRemovers.values()) r();
    this.barrierRemovers.clear();
    this.nav.world.clear();
    this.nav.world.addSurface((_x, _y, out) => out.push(0));
    this.specs.clear();
    this.frame = frame;
    this.radius = radius;
    this.context = context;
    this.addBuildings(specs);
    this.dressArea();
    this.nav.setBounds(0, 0, radius + 40);
    const d = Math.max(60, Math.min(radius, 260));
    this.orbit.target.set(0, 0, 8);
    this.camera.position.set(-d * 0.7, -d * 1.05, d * 0.85);
    this.orbit.update();
    this.lastStream = 0;
    this.sceneChanged();
  }

  /** Extends the area as the visitor reaches its edge. */
  addBuildings(specs: BuildingSpec[], radius = this.radius): void {
    const fresh = specs.filter((s) => !this.specs.has(s.id));
    for (const s of fresh) {
      this.specs.set(s.id, s);
      this.barrierRemovers.set(s.id, this.nav.world.add(outlineBarriers(s)));
    }
    this.chunks.add(fresh);
    this.radius = radius;
    this.nav.setBounds(0, 0, radius + 40);
    this.lastStream = 0;
    this.invalidate();
  }

  extendContext(context: AreaContext): void {
    this.context = context;
    this.dressArea();
    this.invalidate();
  }

  private dressArea(): void {
    if (!this.context || !this.frame) return;
    this.surroundings?.dispose();
    this.surroundings = new Surroundings(this.radius);
    const near = [...this.specs.values()];
    this.surroundings.add(this.context, this.frame, [0, 0], this.radius + 150, this.quality.current.profile.trees, (p) =>
      near.some((s) => Math.hypot(s.frame.origin[0] - p[0], s.frame.origin[1] - p[1]) < 80 && pointInPolygon(toBuilding(s.frame, p), s.footprint)),
    );
    this.scene.add(this.surroundings.group);
  }

  /** Outlines a building without opening it. */
  highlight(id: string | null): void {
    const s = id ? this.specs.get(id) : null;
    this.outline.visible = !!s && this.mode === 'orbit';
    if (s) {
      const pts: number[] = [];
      for (const e of s.edges) {
        const a = toScene(s.frame, e.a);
        const b = toScene(s.frame, e.b);
        for (const z of [s.minHeight + 0.05, s.eave]) pts.push(...a, z, ...b, z);
        pts.push(...a, s.minHeight, ...a, s.eave);
      }
      this.outline.geometry.dispose();
      this.outline.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
    this.invalidate();
  }

  /** Replaces a neighbour with the full version of a building, with or without an interior. */
  openBuilding(spec: BuildingSpec, interior: InteriorModel | null): void {
    if (this.active) this.closeBuilding();
    this.specs.set(spec.id, spec);
    this.chunks.replace(spec);
    this.interior = interior;
    this.active = new ActiveBuilding(spec, interior?.core ?? null, this.derive, this.assets, this.quality.current.profile);
    this.scene.add(this.active.group);
    this.chunks.setHidden(spec.id, true);
    this.barrierRemovers.get(spec.id)?.();
    this.barrierRemovers.delete(spec.id);
    this.walkable = new WalkableBuilding(spec, interior?.core ?? { stairs: null, elevator: null }, this.nav.world);
    this.cut = null;
    this.walkFloor = -1;
    this.refreshView();
    this.outline.visible = false;
    this.sceneChanged();
  }

  closeBuilding(): void {
    if (!this.active) return;
    const { spec } = this.active;
    this.active.dispose();
    this.walkable?.dispose();
    this.active = null;
    this.walkable = null;
    this.interior = null;
    this.chunks.setHidden(spec.id, false);
    this.barrierRemovers.set(spec.id, this.nav.world.add(outlineBarriers(spec)));
    this.sceneChanged();
  }

  get activeBuilding(): ActiveBuilding | null {
    return this.active;
  }

  /** Applies an edited interior. Only the named storeys are rebuilt; none named means all. */
  setInterior(interior: InteriorModel | null, floors?: number[]): void {
    if (!this.active) return;
    const coreChanged = this.interior?.core !== interior?.core || !this.interior !== !interior;
    this.interior = interior;
    if (floors && !coreChanged) for (const f of floors) this.active.refreshFloor(f);
    else {
      this.active.setInterior(interior?.core ?? null, this.derive);
      if (coreChanged) {
        this.walkable?.dispose();
        this.walkable = new WalkableBuilding(this.active.spec, interior?.core ?? { stairs: null, elevator: null }, this.nav.world);
      }
    }
    this.refreshView();
    this.sceneChanged();
  }

  private derive = (i: number): DerivedFloor | null => (this.interior ? this.events.floorNeeded(i) : null);

  /** Cuts the building open above a storey in the overview. null closes it again. */
  setCut(floor: number | null): void {
    this.cut = floor;
    this.refreshView();
    this.sceneChanged();
  }

  private refreshView(): void {
    const a = this.active;
    if (!a) return;
    if (this.mode === 'orbit') a.show(this.cut, this.cut === null ? [] : [this.cut], false);
    else {
      const f = Math.max(0, this.walkFloor);
      a.show(null, [f, f - 1, f + 1], true);
      this.syncCollision();
    }
  }

  private syncCollision(): void {
    const a = this.active;
    const w = this.walkable;
    if (!a || !w) return;
    const f = Math.max(0, this.walkFloor);
    for (let i = 0; i < a.spec.floors.length; i++) {
      const wanted = Math.abs(i - f) <= 1;
      const derived = wanted ? this.derive(i) : null;
      if (derived) w.setFloor(derived);
      else if (!wanted) w.clearFloor(i);
    }
    const leaves = a.doorLeaves.filter((d) => d.kind === 'entrance');
    if (leaves.length) {
      w.setEntrances(leaves.map((d) => ({ id: d.id, a: d.hinge, b: [d.hinge[0] + Math.cos(d.angle) * d.width, d.hinge[1] + Math.sin(d.angle) * d.width], z0: d.z, z1: d.z + d.height })));
    }
    for (const [id, b] of w.doors) b.active = !a.isOpen(id);
  }

  /* ----------------------------------------------------------------- modes */

  get currentMode(): SceneMode {
    return this.mode;
  }

  frameBuilding(id: string): void {
    const s = this.specs.get(id);
    if (!s || this.mode !== 'orbit') return;
    const size = Math.max(Math.sqrt(s.areaM2) * 1.5, s.height.value * 1.1, 14);
    const [x, y] = s.frame.origin;
    const target = new THREE.Vector3(x, y, s.height.value * 0.42);
    // Come in from the entrance side, where the front usually is.
    const e = s.entrances[0];
    let dir: Pt = [-0.55, -0.85];
    if (e) {
      const edge = s.edges[e.edge];
      const a = toScene(s.frame, edge.a);
      const b = toScene(s.frame, edge.b);
      const n = leftNormal(a, b);
      dir = [-n[0] * 0.85 + n[1] * 0.5, -n[1] * 0.85 - n[0] * 0.5];
    }
    const to = new THREE.Vector3(x + dir[0] * size * 1.7, y + dir[1] * size * 1.7, s.height.value * 0.5 + size * 0.95);
    this.flight = { from: this.camera.position.clone(), to, targetFrom: this.orbit.target.clone(), targetTo: target, t: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.999 : 0 };
    this.invalidate();
  }

  startWalk(where: 'entrance' | 'inside' | 'street' = 'entrance', floor = 0): void {
    this.mode = 'walk';
    this.flight = null;
    this.orbit.enabled = false;
    this.camera.near = 0.07;
    this.outline.visible = false;
    this.walkFloor = floor;
    this.refreshView();
    if (where === 'inside') this.goToFloor(floor, true);
    else this.standOutside(where === 'street');
    this.camera.updateProjectionMatrix();
    this.sceneChanged();
    this.renderer.domElement.focus({ preventScroll: true });
    this.reportWalk(true);
  }

  stopWalk(): void {
    if (this.mode !== 'walk') return;
    this.mode = 'orbit';
    this.keys.clear();
    this.stick = { x: 0, y: 0 };
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.orbit.enabled = true;
    this.camera.near = 0.5;
    this.nav.zoom = 1;
    this.camera.fov = 55;
    this.lightFor(false);
    const { x, y, z } = this.nav.body;
    this.orbit.target.set(x, y, z + 1);
    this.camera.position.set(x - 25, y - 35, z + 30);
    this.camera.updateProjectionMatrix();
    this.refreshView();
    if (this.active) this.frameBuilding(this.active.spec.id);
    this.sceneChanged();
  }

  /** In front of the door, facing it. */
  private standOutside(back = false): void {
    const s = this.active?.spec;
    if (!s) {
      this.nav.teleport(this.orbit.target.x, this.orbit.target.y, 0);
      return;
    }
    const e = s.entrances[0];
    const edge = e ? s.edges[e.edge] : s.edges.reduce((a, b) => (b.length > a.length ? b : a));
    const p = lerpPt(edge.a, edge.b, e ? e.offset / edge.length : 0.5);
    const n = leftNormal(edge.a, edge.b);
    for (const d of back ? [9, 6, 4, 2.5, 1.5] : [4, 2.8, 1.8, 1.2]) {
      const at = toScene(s.frame, [p[0] - n[0] * d, p[1] - n[1] * d]);
      const door = toScene(s.frame, p);
      this.nav.teleport(at[0], at[1], 0, Math.atan2(-(door[0] - at[0]), door[1] - at[1]));
      if (Math.hypot(this.nav.body.x - at[0], this.nav.body.y - at[1]) < 0.4 && !this.nav.world.blocked(this.nav.body)) return;
    }
  }

  leaveBuilding(): void {
    this.walkFloor = 0;
    this.refreshView();
    this.standOutside();
    this.sceneChanged();
    this.reportWalk(true);
  }

  goToFloor(index: number, viaEntrance = false): void {
    const a = this.active;
    const w = this.walkable;
    if (!a || !w || this.mode !== 'walk' || !a.spec.floors[index]) return;
    this.walkFloor = index;
    this.refreshView();
    const s = a.spec;
    const e = s.entrances[0];
    if (viaEntrance && index === 0 && e && s.minHeight === 0) {
      const edge = s.edges[e.edge];
      const p = lerpPt(edge.a, edge.b, e.offset / edge.length);
      const n = leftNormal(edge.a, edge.b);
      const at = toScene(s.frame, [p[0] + n[0] * 1.1, p[1] + n[1] * 1.1]);
      const out = toScene(s.frame, p);
      this.nav.teleport(at[0], at[1], s.floors[0].elevation, Math.atan2(-(at[0] - out[0]), at[1] - out[1]));
    } else {
      const at = w.arrival(index) ?? s.frame.origin;
      const z = s.floors[index].elevation;
      this.nav.teleport(at[0], at[1], z);
      this.nav.teleport(at[0], at[1], z, this.openHeading(this.nav.body.x, this.nav.body.y, z));
    }
    this.sceneChanged();
    this.reportWalk(true);
  }

  /** Joystick, −1..1 on each axis, y forward. */
  setStick(x: number, y: number): void {
    this.stick = { x, y };
    this.applyInput();
    this.invalidate();
  }

  look(dx: number, dy: number): void {
    const k = 0.0032 * this.sensitivity;
    this.nav.look(-dx * k, (this.invertY ? dy : -dy) * k);
    this.invalidate();
  }

  setZoom(z: number): void {
    this.nav.zoom = THREE.MathUtils.clamp(z, 0.45, 1);
    this.camera.fov = 72 * this.nav.zoom;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Does whatever the on-screen prompt offers. */
  interact(): void {
    const p = this.findPrompt();
    if (!p) return;
    if (p.kind === 'enter') this.events.onEnterBuilding(p.buildingId);
    else if (p.kind === 'elevator') {
      this.toggleDoor(p.id, true);
      this.events.onElevator();
    } else this.toggleDoor(p.id, !p.open);
    this.reportWalk(true);
  }

  private toggleDoor(id: string, open: boolean): void {
    this.active?.setDoor(id, open);
    const b = this.walkable?.doors.get(id);
    if (b) b.active = !open;
    // Don't let a closing door trap whoever stands in it.
    if (b && !open && this.nav.world.blocked(this.nav.body)) {
      this.active?.setDoor(id, true);
      b.active = false;
    }
    this.invalidate();
  }

  private findPrompt(): Prompt | null {
    if (this.mode !== 'walk') return null;
    const { x, y, z } = this.nav.body;
    const [hx, hy] = this.nav.heading;
    let best: { score: number; prompt: Prompt } | null = null;
    const a = this.active;
    if (a && this.walkable) {
      for (const d of a.doorLeaves) {
        if (Math.abs(d.z - z) > 1) continue;
        const c = toScene(a.spec.frame, [d.hinge[0] + (Math.cos(d.angle) * d.width) / 2, d.hinge[1] + (Math.sin(d.angle) * d.width) / 2]);
        const far = dist(c, [x, y]);
        const facing = far < 0.5 ? 1 : ((c[0] - x) * hx + (c[1] - y) * hy) / far;
        if (far > 2.2 || facing < 0.35) continue;
        const score = far - facing;
        if (!best || score < best.score) best = { score, prompt: d.kind === 'elevator' ? { kind: 'elevator', id: d.id } : { kind: 'door', id: d.id, open: a.isOpen(d.id) } };
      }
    }
    if (!best && z < 1) {
      for (const s of this.specs.values()) {
        if (s.id === a?.spec.id || s.minHeight > 0 || Math.hypot(s.frame.origin[0] - x, s.frame.origin[1] - y) > 90) continue;
        for (const e of s.entrances) {
          const edge = s.edges[e.edge];
          const c = toScene(s.frame, lerpPt(edge.a, edge.b, e.offset / edge.length));
          const far = dist(c, [x, y]);
          if (far < 2.6 && ((c[0] - x) * hx + (c[1] - y) * hy) / far > 0.3 && (!best || far < best.score)) best = { score: far, prompt: { kind: 'enter', buildingId: s.id, name: s.name ?? 'this building' } };
        }
      }
    }
    return best?.prompt ?? null;
  }

  /* ------------------------------------------------------------------ input */

  private listen(canvas: HTMLCanvasElement): void {
    const on = <T extends EventTarget>(t: T, type: string, f: (e: never) => void, options?: AddEventListenerOptions) => {
      t.addEventListener(type, f as EventListener, options);
      this.cleanups.push(() => t.removeEventListener(type, f as EventListener, options));
    };
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    on(canvas, 'pointerdown', (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = pointers.size > 1 ? 99 : 0;
      if (this.mode === 'walk') canvas.setPointerCapture(e.pointerId);
      pinch = 0;
    });
    on(canvas, 'pointermove', (e: PointerEvent) => {
      if (document.pointerLockElement === canvas) {
        this.look(e.movementX, e.movementY);
        return;
      }
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (this.mode !== 'walk') return;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) this.setZoom((this.nav.zoom * pinch) / d);
        pinch = d;
      } else this.look(dx * (e.pointerType === 'touch' ? 1.5 : 1), dy * (e.pointerType === 'touch' ? 1.5 : 1));
    });
    const release = (e: PointerEvent) => {
      const tap = pointers.delete(e.pointerId) && e.type === 'pointerup' && moved < 8;
      if (!tap) return;
      if (this.mode === 'orbit') this.click(e);
      else if (e.pointerType !== 'mouse') {
        if (this.findPrompt()) this.interact();
        else this.pickItemAt(e);
      } else if (document.pointerLockElement === canvas) {
        if (this.findPrompt()) this.interact();
        else this.pickItemAt(null);
      } else canvas.requestPointerLock?.()?.catch?.(() => undefined); // dragging still works without it
    };
    on(canvas, 'pointerup', release);
    on(canvas, 'pointercancel', release);
    on(canvas, 'wheel', (e: WheelEvent) => {
      if (this.mode !== 'walk') return;
      e.preventDefault();
      this.setZoom(this.nav.zoom * Math.exp(e.deltaY * 0.0012));
    }, { passive: false });

    on(window, 'keydown', (e: KeyboardEvent) => {
      if (this.mode !== 'walk' || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [role=dialog]')) return;
      const k = e.code;
      if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(k)) {
        this.keys.add(k);
        this.applyInput();
        this.invalidate();
        if (k.startsWith('Arrow')) e.preventDefault();
      } else if (k === 'KeyE' || k === 'Enter') {
        if ((e.target as HTMLElement).tagName !== 'BUTTON') this.interact();
      } else if (k === 'PageUp' || k === 'BracketRight') {
        e.preventDefault();
        this.goToFloor(this.walkFloor + 1);
      } else if (k === 'PageDown' || k === 'BracketLeft') {
        e.preventDefault();
        this.goToFloor(this.walkFloor - 1);
      }
    });
    on(window, 'keyup', (e: KeyboardEvent) => {
      if (this.keys.delete(e.code)) this.applyInput();
    });
    on(window, 'blur', () => {
      this.keys.clear();
      this.applyInput();
    });
    on(document, 'visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(this.raf), (this.raf = 0);
      else this.invalidate();
    });
    on(canvas, 'webglcontextlost', (e: Event) => {
      e.preventDefault(); // allows the browser to restore it
      this.lost = true;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.events.onContextLost(true);
    });
    on(canvas, 'webglcontextrestored', () => {
      this.lost = false;
      this.events.onContextLost(false);
      this.applyProfile();
    });
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(this.host);
    this.cleanups.push(() => observer.disconnect());
  }

  private applyInput(): void {
    const has = (...c: string[]) => c.some((k) => this.keys.has(k));
    const i = this.nav.input;
    i.forward = Number(has('KeyW', 'ArrowUp')) - Number(has('KeyS', 'ArrowDown')) + this.stick.y;
    i.strafe = Number(has('KeyD', 'ArrowRight')) - Number(has('KeyA', 'ArrowLeft')) + this.stick.x;
    i.fast = has('ShiftLeft', 'ShiftRight') || Math.hypot(this.stick.x, this.stick.y) > 0.97;
  }

  private ray(e: PointerEvent | null): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    const at = e ? new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2) : new THREE.Vector2();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(at, this.camera);
    return ray;
  }

  private click(e: PointerEvent): void {
    const ray = this.ray(e);
    if (this.active) {
      const solid = this.active.pickSolid(ray);
      const item = this.active.pickItem(ray);
      if (item && (solid === null || item.distance <= solid + 0.02)) {
        this.events.onSelectItem(item);
        return;
      }
      const other = this.chunks.pick(ray);
      if (solid !== null && (!other || solid < other.distance)) {
        this.events.onSelectItem(null);
        this.events.onSelectBuilding(this.active.spec.id);
        return;
      }
      this.events.onSelectBuilding(other?.id ?? null);
      return;
    }
    this.events.onSelectBuilding(this.chunks.pick(ray)?.id ?? null);
  }

  private pickItemAt(e: PointerEvent | null): void {
    const ray = this.ray(e);
    ray.far = 6;
    const item = this.active?.pickItem(ray) ?? null;
    const solid = this.active?.pickSolid(ray) ?? null;
    this.events.onSelectItem(item && (solid === null || item.distance <= solid + 0.02) ? item : null);
  }

  /* ---------------------------------------------------------------- drawing */

  invalidate = (): void => {
    this.dirty = true;
    if (!this.raf && !this.lost && !this.paused && !document.hidden) this.raf = requestAnimationFrame(this.tick);
  };

  /** Something other than the camera changed, so shadows are out of date too. */
  private sceneChanged(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else {
      this.resize();
      this.invalidate();
    }
  }

  private tick = (now: number): void => {
    this.raf = 0;
    const since = now - this.last;
    const { profile } = this.quality.current;
    if (this.wasContinuous && since < 1000 / profile.maxFps - 2) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    const dt = this.wasContinuous ? Math.min(since / 1000, 0.25) : 1 / 60;
    if (this.wasContinuous) this.quality.frame(since, now);
    this.last = now;
    this.dirty = false;

    let busy = false;
    if (this.mode === 'walk') busy = this.stepWalk(dt, now);
    else {
      if (this.flight) {
        const f = this.flight;
        f.t = Math.min(1, f.t + dt / 1.1);
        const k = 1 - (1 - f.t) ** 3;
        this.camera.position.lerpVectors(f.from, f.to, k);
        this.orbit.target.lerpVectors(f.targetFrom, f.targetTo, k);
        if (f.t >= 1) this.flight = null;
        busy = true;
      }
      busy = this.orbit.update(dt) || busy;
    }
    if (this.active?.animate(dt)) {
      busy = true;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (now - this.lastStream > 250) {
      this.lastStream = now;
      const at: Pt = this.mode === 'walk' ? [this.nav.body.x, this.nav.body.y] : [this.orbit.target.x, this.orbit.target.y];
      const state = this.chunks.update(at, profile);
      this.events.onStreaming(state);
      if (this.frame && Math.hypot(...at) > this.radius - 70) this.events.onNearEdge(this.frame.toLonLat(at));
    }
    this.placeHaze(profile.drawDistance);
    this.placeSun();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.wasContinuous = busy;
    if (busy || this.dirty) this.invalidate();
  };

  /** Haze hides the edge of what is loaded. Seen from afar it starts behind the target, not in front of it. */
  private placeHaze(reach: number): void {
    const away = this.mode === 'walk' ? 0 : this.camera.position.distanceTo(this.orbit.target);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = reach * 0.45 + away;
    fog.far = reach * 1.5 + away;
    const far = reach * 2.2 + away;
    if (Math.abs(far - this.camera.far) > far * 0.02) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /** The heading with the longest clear walk, so arriving on a floor never means staring at a wall. */
  private openHeading(x: number, y: number, z: number): number {
    let best = this.nav.yaw;
    let reach = -1;
    for (let k = 0; k < 24; k++) {
      const yaw = (k / 24) * Math.PI * 2;
      let d = 0;
      while (d < 14 && !this.nav.world.blocked({ ...this.nav.body, x: x - Math.sin(yaw) * (d + 0.3), y: y + Math.cos(yaw) * (d + 0.3), z })) d += 0.3;
      if (d > reach + 0.01) [best, reach] = [yaw, d];
    }
    return best;
  }

  private stepWalk(dt: number, now: number): boolean {
    const n = this.nav;
    if (this.autoDoors) this.openNearbyDoors();
    n.update(dt);
    const cp = Math.cos(n.pitch);
    const [hx, hy] = n.heading;
    this.camera.position.set(n.body.x, n.body.y, n.eyeHeight);
    this.camera.lookAt(n.body.x + hx * cp, n.body.y + hy * cp, n.eyeHeight + Math.sin(n.pitch));
    if (this.walkable && this.active) {
      const inside = this.walkable.contains(n.body.x, n.body.y);
      const floor = inside ? this.walkable.floorAt(n.body.z) : 0;
      if (floor !== this.walkFloor) {
        this.walkFloor = floor;
        this.refreshView();
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.placeLamps(inside);
      this.lightFor(inside);
    }
    if (now - this.lastStatus > 160) this.reportWalk();
    return n.moving;
  }

  private lightFor(inside: boolean): void {
    this.ambient.intensity = inside ? 1.9 : 1.5;
    this.ambient.groundColor.set(inside ? '#b9ae9b' : '#6a6455'); // floors light the ceiling
    this.sun.intensity = inside && !this.quality.current.profile.shadows ? 0.5 : 2.6;
  }

  private openNearbyDoors(): void {
    const p = this.findPrompt();
    if (p?.kind === 'door' && !p.open && this.nav.input.forward > 0.1) this.toggleDoor(p.id, true);
  }

  private reportWalk(force = false): void {
    if (this.mode !== 'walk' || !this.frame) return;
    this.lastStatus = force ? 0 : performance.now();
    const { x, y } = this.nav.body;
    const inside = this.walkable?.contains(x, y) ?? false;
    const room = inside ? this.walkable!.roomAt(x, y, this.walkFloor) : null;
    this.events.onWalk({
      inside, floor: Math.max(0, this.walkFloor), room: room?.name ?? null, roomSimulated: this.interior?.classification === 'simulated', position: this.frame.toLonLat([x, y]),
      heading: ((((-this.nav.yaw * 180) / Math.PI) % 360) + 360) % 360, prompt: this.findPrompt(),
    });
  }

  private placeLamps(inside: boolean): void {
    const a = this.active;
    if (!a || !this.lamps.length) return;
    const { x, y } = this.nav.body;
    const spots = inside
      ? a.lampsOn(this.walkFloor).map((l) => ({ p: toScene(a.spec.frame, l.at), z: l.z })).sort((p, q) => dist(p.p, [x, y]) - dist(q.p, [x, y]))
      : [];
    this.lamps.forEach((lamp, i) => {
      const s = spots[i];
      lamp.intensity = s ? 9 : 0; // intensity 0 rather than invisible: changing the light count recompiles every shader
      if (s) lamp.position.set(s.p[0], s.p[1], s.z - 0.35);
    });
  }

  private placeSun(): void {
    const focus = this.mode === 'walk' ? this.camera.position : this.active ? new THREE.Vector3(...this.active.spec.frame.origin, 0) : this.orbit.target;
    if (this.sun.target.position.distanceTo(focus) > 6 || this.sun.position.lengthSq() < 1) {
      this.sun.target.position.copy(focus);
      this.sun.position.copy(focus).addScaledVector(SUN, 400);
      this.renderer.shadowMap.needsUpdate = true;
    }
    const size = this.mode === 'walk' ? 45 : this.active ? Math.max(50, this.active.spec.height.value * 1.2, Math.sqrt(this.active.spec.areaM2) * 1.4) : 140;
    const c = this.sun.shadow.camera;
    if (c.right !== size) {
      Object.assign(c, { left: -size, right: size, top: size, bottom: -size, near: 1, far: 900 });
      c.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private applyProfile(): void {
    const { profile } = this.quality.current;
    this.assets.setProfile(profile);
    this.renderer.shadowMap.enabled = profile.shadows;
    this.sun.castShadow = profile.shadows;
    if (profile.shadows) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.setScalar(profile.shadowMapSize);
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.06;
    }
    while (this.lamps.length > profile.lamps) this.lamps.pop()!.removeFromParent();
    while (this.lamps.length < profile.lamps) {
      const l = new THREE.PointLight('#ffe6c2', 0, 11, 1.7);
      this.lamps.push(l);
      this.scene.add(l);
    }
    this.chunks.refresh();
    this.lastStream = 0;
    if (this.active) {
      const { spec } = this.active;
      const attachments = [...this.active.attachments.children];
      this.active.attachments.clear();
      this.active.dispose();
      this.active = new ActiveBuilding(spec, this.interior?.core ?? null, this.derive, this.assets, profile);
      if (attachments.length) this.active.attachments.add(...attachments);
      this.scene.add(this.active.group);
      this.refreshView();
    }
    this.dressArea();
    this.composer?.dispose();
    this.composer = null;
    if (profile.ambientOcclusion) this.composer = new OcclusionRenderer(this.renderer, this.scene, this.camera);
    this.camera.updateProjectionMatrix();
    this.resize();
    this.sceneChanged();
  }

  resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    const ratio = this.quality.current.pixelRatio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h, ratio);
    this.camera.aspect = w / h;
    if (this.mode === 'walk') this.camera.fov = 72 * this.nav.zoom;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Current picture, for project thumbnails. */
  snapshot(maxWidth = 480): string | null {
    if (this.lost) return null;
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = Math.min(maxWidth, src.width);
    c.height = Math.round((c.width * src.height) / src.width);
    c.getContext('2d')?.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.75);
  }

  /** GPU objects alive right now; tests use this to catch leaks. */
  get memory(): { geometries: number; textures: number; calls: number; triangles: number; frames: number } {
    const i = this.renderer.info;
    return { geometries: i.memory.geometries, textures: i.memory.textures, calls: i.render.calls, triangles: i.render.triangles, frames: i.render.frame };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.paused = true;
    for (const c of this.cleanups) c();
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.active?.dispose();
    this.walkable?.dispose();
    this.chunks.dispose();
    this.surroundings?.dispose();
    this.outline.geometry.dispose();
    this.composer?.dispose();
    this.assets.dispose();
    this.orbit.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function skyDome(): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 24, 12);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
    uniforms: { top: { value: new THREE.Color(SKY_TOP) }, low: { value: new THREE.Color(SKY_LOW) } },
    // Drawn at the far plane around the camera, whatever the camera's range is.
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position,1.); gl_Position = p.xyww; }',
    fragmentShader: 'uniform vec3 top; uniform vec3 low; varying vec3 d; void main(){ float t = pow(clamp(normalize(d).z,0.,1.),.55); gl_FragColor = vec4(mix(low,top,t),1.);\n#include <colorspace_fragment>\n}',
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return mesh;
}
