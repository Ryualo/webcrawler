// The world on screen: owns both renderers, the camera and its gestures, the 2D/3D transition,
// adaptive resolution, and the thin overlay canvas for selection, senses and map layers.
import { QUALITY, bakeGround, placeDecor, sample, type Decor, type Patch, type Quality } from "./shared.ts";
import { FlatRenderer } from "./flat.ts";
import { Scene, ROW, R, type Camera, type Renderer } from "./view.ts";
import { flagsOf, type Frame, type Inspection, type Items, type Terrain } from "../host/protocol.ts";
import { reducedMotion, type ViewMode } from "../settings.ts";
import type { DeepRenderer } from "./deep.ts";

export type Layer = "none" | "grazers" | "hunters" | "fertility" | "warmth" | "moisture";
export interface StageEvents { select(id: number): void; use(x: number, y: number, first: boolean): void; view(deep: boolean): void; notice(text: string): void }

const ENTER = 2.7, LEAVE = 2.1, PREFETCH = 1.7, MAX_ZOOM = 11;
const RAMP: Record<Exclude<Layer, "none">, [number, number, number]> = { grazers: [20, 118, 106], hunters: [196, 52, 28], fertility: [40, 120, 40], warmth: [186, 74, 20], moisture: [34, 90, 170] };

export class Stage {
  scene = new Scene();
  cam: Camera = { x: 1200, y: 1200, zoom: 0.4, pitch: 0, yaw: 0 };
  goal = { x: 1200, y: 1200, zoom: 0.4 };
  terrain: Terrain | null = null;
  ground: ImageData | null = null;
  follow = false;
  tool = false; // a map tool is active: taps and drags act on the ground
  brush = 0;
  layer: Layer = "none";
  labels = true;
  inspected: Inspection | null = null;
  inset = { left: 0, right: 0, bottom: 0 }; // space covered by panels
  drift = false; // slow camera tour behind the menu
  quality: Quality = "medium";
  adaptive = true;
  scale = 1; // adaptive resolution factor
  stats = { frame: 16.7, cpu: 0 };
  view: ViewMode = "auto";
  deep: DeepRenderer | null = null;
  flat: FlatRenderer;
  onGround: () => void = () => {};
  private mix = 0; private want3d = false; private loading: Promise<void> | null = null; private failed3d = false;
  private decor: Decor[] = []; private items: Items | null = null;
  private flatCanvas: HTMLCanvasElement; private deepCanvas: HTMLCanvasElement; private sheet: HTMLCanvasElement; private ctx: CanvasRenderingContext2D;
  private w = 1; private h = 1; private last = 0; private hover = 0; private pointer: [number, number] | null = null;
  private tilt = 0; private spin = 0; // the player's own adjustments in 3D
  private slowFor = 0; private fastFor = 0; private lastDrop = 0;
  private baker: Worker | null = null; private bakeId = 0;
  private layerImage = document.createElement("canvas"); private layerAt = 0;
  private events: StageEvents;
  private keys = new Set<string>();

  constructor(host: HTMLElement, quality: Quality, events: StageEvents) {
    this.events = events;
    this.quality = quality;
    const make = (cls: string) => { const c = document.createElement("canvas"); c.className = cls; host.append(c); return c; };
    this.flatCanvas = make("stage-flat"); this.deepCanvas = make("stage-deep"); this.sheet = make("stage-sheet");
    this.deepCanvas.style.opacity = "0";
    this.sheet.setAttribute("role", "img");
    this.sheet.setAttribute("aria-label", "The living world. Drag to move, scroll or pinch to zoom, tap an organism to inspect it.");
    this.ctx = this.sheet.getContext("2d")!;
    this.flat = new FlatRenderer(this.flatCanvas, quality);
    try { this.baker = new Worker(new URL("./bake.worker.ts", import.meta.url), { type: "module" }); this.baker.onerror = () => { this.baker = null; }; } catch { this.baker = null; }
    new ResizeObserver(() => this.fit()).observe(host);
    this.gestures();
    this.fit();
    requestAnimationFrame((t) => this.frame(t));
  }

  get active(): Renderer { return this.mix > 0.5 && this.deep ? this.deep : this.flat; }
  get is3d() { return this.want3d; }
  private get dpr() { return Math.max(0.5, Math.min(devicePixelRatio || 1, QUALITY[this.quality].maxDpr) * this.scale); }

  fit() {
    const b = this.sheet.parentElement!.getBoundingClientRect();
    this.w = Math.max(1, b.width); this.h = Math.max(1, b.height);
    const d = Math.min(2, devicePixelRatio || 1);
    this.sheet.width = Math.round(this.w * d); this.sheet.height = Math.round(this.h * d);
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.flat.resize(this.w, this.h, this.dpr);
    this.deep?.resize(this.w, this.h, this.dpr);
    this.clampGoal();
  }

  // --- world data ------------------------------------------------------------------------------
  async setTerrain(t: Terrain, fresh: boolean, patch?: Patch) {
    const res = QUALITY[this.quality].bake, id = ++this.bakeId;
    this.terrain = t;
    if (fresh) { this.scene.reset(); this.ground = null; this.goal.x = this.cam.x = t.size / 2; this.goal.y = this.cam.y = t.size / 2; this.goal.zoom = this.cam.zoom = this.home; this.spin = this.tilt = 0; }
    this.decor = placeDecor(t, QUALITY[this.quality].decor);
    if (!fresh && patch && this.ground?.width === res) bakeGround(t, res, this.ground, patch);
    else {
      const img = await this.bake(t, res, id);
      if (id !== this.bakeId || !img) return; // a newer world arrived meanwhile
      this.ground = img;
    }
    this.flat.setTerrain(t, this.ground!, this.decor);
    this.deep?.setTerrain(t, this.ground!, this.decor);
    this.onGround();
  }
  private bake(t: Terrain, res: number, id: number): Promise<ImageData | null> {
    const w = this.baker;
    if (!w) return Promise.resolve(bakeGround(t, res));
    return new Promise((ok) => {
      const done = (e: MessageEvent<{ id: number; img: ImageData }>) => { if (e.data.id === id) { w.removeEventListener("message", done); ok(e.data.img); } else if (id < this.bakeId) { w.removeEventListener("message", done); ok(null); } };
      w.addEventListener("message", done);
      w.addEventListener("error", () => ok(bakeGround(t, res)), { once: true });
      w.postMessage({ id, terrain: t, res });
    });
  }
  setFrame(f: Frame, items: Items | null) {
    this.scene.push(f, performance.now());
    if (items) { this.items = items; this.flat.setItems(items); this.deep?.setItems(items); }
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q; this.scale = 1;
    this.flat.setQuality(q); this.deep?.setQuality(q);
    this.fit();
    if (this.terrain) void this.setTerrain(this.terrain, false);
  }

  /** Times each quality level on this device's own GPU and returns the best one that leaves half a 60 Hz frame free. */
  async probe(): Promise<{ quality: Quality; ms: Record<Quality, number> }> {
    const keep = this.quality, ms = { low: 0, medium: 0, high: 0 }, cam = { ...this.cam, zoom: 1.6, pitch: 0, yaw: 0 };
    for (const q of ["high", "medium", "low"] as const) {
      this.flat.setQuality(q);
      this.flat.resize(this.w, this.h, Math.min(devicePixelRatio || 1, QUALITY[q].maxDpr));
      this.flat.draw(this.scene, cam, 1000); this.flat.finish(); // the first draw includes compiling
      const t = performance.now();
      let n = 0;
      while (n < 8 && (n < 2 || performance.now() - t < 160)) { this.flat.draw(this.scene, cam, 1000 + n++ * 16); this.flat.finish(); }
      ms[q] = (performance.now() - t) / n;
      await new Promise((r) => setTimeout(r)); // let the page breathe
      if (ms[q] < 8) break;
    }
    this.flat.setQuality(keep);
    this.fit();
    return { quality: ms.high && ms.high < 8 ? "high" : ms.medium && ms.medium < 8 ? "medium" : "low", ms };
  }

  // --- camera ----------------------------------------------------------------------------------
  get home() { return Math.min(this.w, this.h) / (this.terrain?.size ?? 2400) * (this.w / this.h > 1.2 ? 1.25 : 1.1); }
  private get minZoom() { return this.view === "deep" ? 0.55 : this.home * 0.8; }
  private clampGoal() {
    const s = this.terrain?.size ?? 2400;
    this.goal.zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom, this.goal.zoom));
    this.goal.x = Math.min(s, Math.max(0, this.goal.x)); this.goal.y = Math.min(s, Math.max(0, this.goal.y));
  }
  zoomBy(k: number, px = this.w / 2, py = this.h / 2) {
    const z0 = this.goal.zoom;
    this.goal.zoom *= k; this.clampGoal();
    const f = 1 / z0 - 1 / this.goal.zoom, [dx, dy] = this.turnBack(px - this.w / 2, py - this.h / 2);
    if (!this.follow) { this.goal.x += dx * f; this.goal.y += dy * f; }
    this.clampGoal();
  }
  /** screen offset -> ground offset (in pixels), undoing the 3D camera's turn and tilt */
  private turnBack(dx: number, dy: number): [number, number] {
    const c = Math.cos(this.cam.yaw), s = Math.sin(this.cam.yaw), y = dy / Math.max(0.4, Math.cos(this.cam.pitch));
    return [dx * c + y * s, -dx * s + y * c];
  }
  goTo(x: number, y: number, zoom?: number) { this.follow = false; this.goal.x = x; this.goal.y = y; if (zoom) this.goal.zoom = zoom; this.clampGoal(); }
  overview() { this.follow = false; const s = this.terrain?.size ?? 2400; this.spin = this.tilt = 0; this.goTo(s / 2, s / 2, this.home); }
  setView(v: ViewMode) {
    this.view = v; this.failed3d = false;
    if (v === "deep") this.goal.zoom = Math.max(this.goal.zoom, 1.2);
    if (v === "flat") this.want3d = false;
    this.clampGoal();
  }

  private load3d(): Promise<void> {
    return (this.loading ??= (async () => {
      try {
        const { DeepRenderer } = await import("./deep.ts");
        const d = new DeepRenderer(this.deepCanvas, this.quality);
        d.resize(this.w, this.h, this.dpr);
        if (this.terrain && this.ground) d.setTerrain(this.terrain, this.ground, this.decor);
        if (this.items) d.setItems(this.items);
        d.draw(this.scene, { ...this.cam, zoom: Math.max(this.cam.zoom, 1.5) }, performance.now()); // compile shaders before the first visible frame
        this.deep = d;
      } catch (e) { console.error(e); this.failed3d = true; this.loading = null; this.want3d = false; this.events.notice("The 3D view could not start here, so the 2D view stays on."); }
    })());
  }

  private gestures() {
    const el = this.sheet, down = new Map<number, [number, number]>();
    let moved = 0, vx = 0, vy = 0, lastT = 0, pinch = 0, mid: [number, number] = [0, 0], rotating = false, lastTap = 0, painting = false, lastPaint = 0;
    const at = (e: PointerEvent | WheelEvent): [number, number] => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const use = (p: [number, number], first: boolean) => { const q = this.active.unproject(...p); if (q && this.terrain && q[0] >= 0 && q[1] >= 0 && q[0] <= this.terrain.size && q[1] <= this.terrain.size) this.events.use(q[0], q[1], first); };
    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      const p = at(e);
      down.set(e.pointerId, p); moved = 0; vx = vy = 0; lastT = e.timeStamp;
      rotating = e.button === 2 || e.shiftKey;
      painting = this.tool && down.size === 1 && !rotating && e.button === 0;
      if (painting) { use(p, true); lastPaint = e.timeStamp; }
      if (down.size === 2) { const [a, b] = [...down.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; painting = false; }
    });
    el.addEventListener("pointermove", (e) => {
      const p = at(e), q = down.get(e.pointerId);
      this.pointer = e.pointerType === "touch" && !q ? null : p;
      if (!q) { this.hover = this.tool ? 0 : this.pick(p[0], p[1]); el.style.cursor = this.tool ? "crosshair" : this.hover ? "pointer" : "grab"; return; }
      const dx = p[0] - q[0], dy = p[1] - q[1];
      down.set(e.pointerId, p); moved += Math.abs(dx) + Math.abs(dy);
      if (down.size === 2) {
        const [a, b] = [...down.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (pinch > 0) this.zoomBy(d / pinch, m[0], m[1]);
        this.pan(m[0] - mid[0], m[1] - mid[1]);
        pinch = d; mid = m;
        return;
      }
      if (painting) { if (e.timeStamp - lastPaint > 140) { lastPaint = e.timeStamp; use(p, false); } return; }
      if (rotating) { if (this.want3d) { this.spin -= dx * 0.006; this.tilt = Math.min(0.5, Math.max(-0.75, this.tilt - dy * 0.004)); } return; }
      if (moved < 5) return;
      el.style.cursor = "grabbing";
      this.pan(dx, dy);
      const dt = Math.max(1, e.timeStamp - lastT); lastT = e.timeStamp;
      vx += (dx / dt - vx) * 0.4; vy += (dy / dt - vy) * 0.4;
    });
    const up = (e: PointerEvent) => {
      const p = down.get(e.pointerId);
      if (!p) return;
      down.delete(e.pointerId);
      if (down.size) { pinch = 0; moved = 99; return; }
      el.style.cursor = this.tool ? "crosshair" : "grab";
      if (moved < 8 && !painting && !rotating && e.type === "pointerup") {
        const id = this.pick(p[0], p[1], e.pointerType === "touch" ? 26 : 14);
        if (!id && e.timeStamp - lastTap < 320) this.zoomBy(1.9, p[0], p[1]);
        lastTap = e.timeStamp;
        this.events.select(id);
      } else if (!painting && !rotating && e.timeStamp - lastT < 60 && !reducedMotion()) this.pan(vx * 160, vy * 160); // glide on
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointerleave", () => { this.pointer = null; this.hover = 0; });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("wheel", (e) => { e.preventDefault(); this.zoomBy(Math.exp(-Math.max(-160, Math.min(160, e.deltaY * (e.deltaMode ? 30 : 1))) * (e.ctrlKey ? 0.008 : 0.0022)), ...at(e)); }, { passive: false });
    window.addEventListener("keydown", (e) => { if (!(e.target as HTMLElement).closest?.("input,textarea,select,dialog") && !e.ctrlKey && !e.metaKey && !e.altKey) this.keys.add(e.key.toLowerCase()); });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.keys.clear());
  }
  private pan(dx: number, dy: number) {
    if (!dx && !dy) return;
    this.follow = false;
    const [x, y] = this.turnBack(dx, dy);
    this.goal.x -= x / this.cam.zoom; this.goal.y -= y / this.cam.zoom;
    this.clampGoal();
  }

  pick(px: number, py: number, reach = 14): number {
    const s = this.scene, a = this.active;
    let best = 0, near = 1e9;
    for (let i = 0; i < s.count; i++) {
      const o = i * ROW, r = s.rows[o + R.radius], q = a.project(s.rows[o + R.x], s.rows[o + R.y], a === this.flat ? 0 : r);
      if (!q) continue;
      const d = Math.hypot(q[0] - px, q[1] - py), size = Math.max(reach, r * this.cam.zoom * 1.25);
      if (d < size && d / size < near) { near = d / size; best = s.rows[o]; }
    }
    return best;
  }

  // --- frame loop --------------------------------------------------------------------------------
  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const gap = now - this.last, dt = Math.min(0.1, gap / 1000);
    this.last = now;
    if (!this.terrain || !this.ground) return;
    const started = performance.now(), still = reducedMotion();
    this.adapt(gap);
    this.scene.update(started);
    this.steer(dt, now);

    // the view follows the zoom, with a dead band so it cannot flicker
    const z = this.goal.zoom, was = this.want3d;
    if (this.view === "deep") this.want3d = true;
    else if (this.view === "flat" || this.drift) this.want3d = false;
    else if (z > ENTER) this.want3d = true;
    else if (z < LEAVE) this.want3d = false;
    if (this.failed3d) this.want3d = false;
    if (was !== this.want3d) this.events.view(this.want3d);
    if (this.view !== "flat" && !this.failed3d && !this.drift && (this.want3d || z > PREFETCH) && !this.deep) void this.load3d();
    const aim = this.want3d && this.deep ? 1 : 0;
    this.mix = still ? aim : aim > this.mix ? Math.min(1, this.mix + dt * 1.5) : Math.max(0, this.mix - dt * 1.9);

    // first a cross-fade between two views of the same framing, then the 3D camera leans down
    const fade = Math.min(1, this.mix / 0.4), lean = this.mix <= 0.25 ? 0 : (this.mix - 0.25) / 0.75, ease = lean * lean * (3 - 2 * lean);
    const depth = Math.min(1, Math.max(0, (Math.log(this.cam.zoom) - Math.log(0.6)) / Math.log(14)));
    this.cam.pitch = ease * Math.min(1.36, Math.max(0.05, 0.62 + 0.55 * depth + this.tilt));
    this.cam.yaw = ease * this.spin;
    if (fade < 1) this.flat.draw(this.scene, this.cam, now);
    if (this.mix > 0) this.deep!.draw(this.scene, this.cam, now);
    this.deepCanvas.style.opacity = String(fade);
    this.deepCanvas.style.visibility = this.mix > 0 ? "visible" : "hidden";
    this.annotate(now);
    this.stats.cpu += (performance.now() - started - this.stats.cpu) * 0.05;
  }

  private steer(dt: number, now: number) {
    const g = this.goal, c = this.cam, still = reducedMotion();
    if (this.drift) {
      const s = this.terrain!.size, t = now / 1000;
      if (!still) { g.x = s * (0.5 + 0.2 * Math.sin(t * 0.021)); g.y = s * (0.5 + 0.17 * Math.sin(t * 0.027 + 1)); }
      g.zoom = Math.max(1.05, this.home * 1.5);
    }
    const k = this.keys, on = (...n: string[]) => n.some((x) => k.has(x));
    if (k.size && !this.drift) {
      const v = 900 * dt;
      if (on("arrowleft", "a")) this.pan(v, 0); if (on("arrowright", "d")) this.pan(-v, 0);
      if (on("arrowup", "w")) this.pan(0, v); if (on("arrowdown", "s")) this.pan(0, -v);
      if (on("+", "=")) this.zoomBy(1 + 2 * dt); if (on("-", "_")) this.zoomBy(1 / (1 + 2 * dt));
      if (on("q")) this.spin += 1.6 * dt; if (on("e")) this.spin -= 1.6 * dt;
    }
    if (this.follow && this.scene.selected) {
      const i = this.scene.indexOf(this.scene.selected);
      if (i >= 0) {
        const [ox, oy] = this.turnBack((this.inset.right - this.inset.left) / 2, this.inset.bottom / 2);
        g.x = this.scene.rows[i * ROW + R.x] + ox / c.zoom; g.y = this.scene.rows[i * ROW + R.y] + oy / c.zoom;
      }
    }
    const e = still ? 1 : 1 - Math.exp(-dt * 9);
    // move position in step with zoom so that the point under the cursor stays put
    c.zoom = Math.exp(Math.log(c.zoom) + (Math.log(g.zoom) - Math.log(c.zoom)) * e);
    c.x += (g.x - c.x) * e; c.y += (g.y - c.y) * e;
  }

  /** Lowers the drawing resolution when frames run late and restores it once there is room. Never touches the simulation. */
  private adapt(gap: number) {
    if (gap > 400) return; // the tab was hidden
    this.stats.frame += (gap - this.stats.frame) * 0.05;
    if (!this.adaptive) { if (this.scale !== 1) { this.scale = 1; this.fit(); } return; }
    const now = this.last, min = QUALITY[this.quality].minScale;
    this.slowFor = this.stats.frame > 24 ? this.slowFor + gap : 0;
    this.fastFor = this.stats.frame < 18.5 ? this.fastFor + gap : 0;
    if (this.slowFor > 1200 && this.scale > min) { this.scale = Math.max(min, this.scale * 0.85); this.lastDrop = now; this.slowFor = 0; this.fit(); }
    else if (this.fastFor > 6000 && this.scale < 1 && now - this.lastDrop > 25_000) { this.scale = Math.min(1, this.scale * 1.12); this.fastFor = 0; this.fit(); }
  }

  // --- overlay -----------------------------------------------------------------------------------
  private annotate(now: number) {
    const c = this.ctx, a = this.active, flat = a === this.flat, s = this.scene, z = this.cam.zoom;
    c.clearRect(0, 0, this.w, this.h);
    if (this.layer !== "none" && flat) this.drawLayer(now);
    const ringOn = (x: number, y: number, r: number): boolean => { // a circle lying on the ground
      let pen = false;
      for (let k = 0; k <= 48; k++) {
        const t = (k / 48) * 2 * Math.PI, p = a.project(x + Math.cos(t) * r, y + Math.sin(t) * r, 1);
        if (!p) { pen = false; continue; }
        if (pen) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]);
        pen = true;
      }
      return pen;
    };
    if (this.hover && this.hover !== s.selected) {
      const i = s.indexOf(this.hover);
      if (i >= 0) { const o = i * ROW; c.beginPath(); ringOn(s.rows[o + R.x], s.rows[o + R.y], s.rows[o + R.radius] * 1.5 + 5 / z); c.strokeStyle = "rgba(255,255,255,.8)"; c.lineWidth = 1.5; c.stroke(); }
    }
    const i = s.selected ? s.indexOf(s.selected) : -1;
    if (i >= 0) {
      const o = i * ROW, x = s.rows[o + R.x], y = s.rows[o + R.y], r = s.rows[o + R.radius], f = s.rows[o + R.heading], d = this.inspected?.id === s.selected ? this.inspected : null;
      if (d) {
        // what it can see
        const pts: [number, number][] = [], start = a.project(x, y, 1);
        for (let k = 0; k <= 20; k++) { const t = f - d.field + (2 * d.field * k) / 20, p = a.project(x + Math.cos(t) * d.sight, y + Math.sin(t) * d.sight, 1); if (p) pts.push(p); }
        if (start && pts.length > 18) { c.beginPath(); c.moveTo(...start); for (const p of pts) c.lineTo(...p); c.closePath(); c.fillStyle = "rgba(255,253,240,.16)"; c.fill(); c.strokeStyle = "rgba(255,253,240,.45)"; c.lineWidth = 1; c.stroke(); }
        // what it remembers
        for (const m of d.memories) {
          const p = a.project(m.x, m.y, 2);
          if (!p) continue;
          c.globalAlpha = 0.35 + 0.65 * Math.min(1, m.strength);
          c.strokeStyle = "rgba(255,255,255,.55)"; c.lineWidth = 1; c.setLineDash([3, 5]);
          if (start) { c.beginPath(); c.moveTo(...start); c.lineTo(...p); c.stroke(); }
          c.setLineDash([]); c.lineWidth = 2.5; c.strokeStyle = "#17302b"; c.fillStyle = m.kind === "food" ? "#9fe08a" : "#ff8a70";
          c.beginPath();
          if (m.kind === "food") { c.moveTo(p[0], p[1] - 8); c.lineTo(p[0] + 8, p[1]); c.lineTo(p[0], p[1] + 8); c.lineTo(p[0] - 8, p[1]); } else { c.moveTo(p[0], p[1] - 8); c.lineTo(p[0] + 8, p[1] + 6); c.lineTo(p[0] - 8, p[1] + 6); }
          c.closePath(); c.stroke(); c.fill(); c.globalAlpha = 1;
        }
      }
      c.beginPath(); ringOn(x, y, r * 1.75 + 4 / z); c.lineWidth = 4.5; c.strokeStyle = "rgba(23,48,43,.45)"; c.stroke(); c.lineWidth = 2; c.strokeStyle = "#fffdf0"; c.stroke();
      if (d && this.labels) { const p = a.project(x, y, flat ? 0 : r * 2.4); if (p) this.tag(d.species, p[0], p[1] - (flat ? r * z * 1.75 + 14 : 16)); }
    }
    if (this.tool && this.pointer && this.brush) { const p = a.unproject(...this.pointer); if (p) { c.beginPath(); ringOn(p[0], p[1], this.brush); c.lineWidth = 4; c.strokeStyle = "rgba(23,48,43,.35)"; c.stroke(); c.lineWidth = 2; c.strokeStyle = "#fffdf0"; c.stroke(); } }
  }
  private tag(text: string, x: number, y: number) {
    const c = this.ctx;
    c.font = "600 13px 'Figtree Variable', sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
    const w = c.measureText(text).width + 18;
    c.fillStyle = "rgba(23,48,43,.86)"; c.beginPath(); c.roundRect(x - w / 2, y - 12, w, 24, 12); c.fill();
    c.fillStyle = "#fffdf0"; c.fillText(text, x, y + 0.5);
  }

  /** The active map layer as a small image: one hue, more of the quantity = more opaque. Also used by the minimap. */
  layerCanvas(now = performance.now()): HTMLCanvasElement | null {
    const t = this.terrain, L = this.layer;
    if (!t || L === "none") return null;
    if (now - this.layerAt < 400) return this.layerImage;
    this.layerAt = now;
    const n = 64, v = new Float32Array(n * n), cv = this.layerImage, [r, g, b] = RAMP[L];
    if (L === "grazers" || L === "hunters") {
      for (let i = 0; i < this.scene.count; i++) {
        const o = i * ROW;
        if (flagsOf(this.scene.rows[o + R.flags]).predator !== (L === "hunters")) continue;
        const cx = (this.scene.rows[o + R.x] / t.size) * n, cy = (this.scene.rows[o + R.y] / t.size) * n;
        for (let y = Math.max(0, Math.floor(cy) - 6); y < Math.min(n, cy + 7); y++) for (let x = Math.max(0, Math.floor(cx) - 6); x < Math.min(n, cx + 7); x++) v[y * n + x] += Math.exp(-((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / 9);
      }
      const top = Math.max(1.5, ...v);
      for (let i = 0; i < v.length; i++) v[i] /= top;
    } else { const f = L === "fertility" ? t.fertility : L === "warmth" ? t.heat : t.moisture; for (let i = 0; i < v.length; i++) v[i] = Math.min(1, Math.max(0, sample(f, ((i % n) + 0.5) / n, (Math.floor(i / n) + 0.5) / n))); }
    cv.width = cv.height = n;
    const c = cv.getContext("2d")!, img = c.createImageData(n, n);
    for (let i = 0; i < v.length; i++) { img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 215 * Math.min(1, v[i]); }
    c.putImageData(img, 0, 0);
    return cv;
  }
  private drawLayer(now: number) {
    const img = this.layerCanvas(now), s = this.terrain!.size, [x, y] = this.flat.project(0, 0);
    if (!img) return;
    this.ctx.imageSmoothingEnabled = true; this.ctx.imageSmoothingQuality = "high";
    this.ctx.drawImage(img, x, y, s * this.cam.zoom, s * this.cam.zoom);
  }
  /** Ground rectangle now in view, for the minimap. */
  viewport(): [number, number][] | null {
    const p = [[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]].map(([x, y]) => this.active.unproject(x, y));
    return p.every((q) => q) ? (p as [number, number][]) : null;
  }
  screenshot(size = 320): string {
    const src = this.mix > 0.5 && this.deep ? this.deepCanvas : this.flatCanvas, c = document.createElement("canvas");
    (this.mix > 0.5 && this.deep ? this.deep : this.flat).draw(this.scene, this.cam, this.last);
    c.width = size; c.height = Math.round(size * 0.625);
    const k = Math.max(c.width / src.width, c.height / src.height), w = src.width * k, h = src.height * k;
    c.getContext("2d")!.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
    return c.toDataURL("image/jpeg", 0.8);
  }
}
