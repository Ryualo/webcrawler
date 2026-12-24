// Contract between the app and a renderer, plus the scene state both renderers draw from.
import { ROW, R, LOOK, type Frame, type Items, type Terrain } from "../host/protocol.ts";
import type { Quality, Decor } from "./shared.ts";

export interface Camera { x: number; y: number; /** pixels per world unit */ zoom: number; pitch: number; yaw: number }

export interface Renderer {
  resize(w: number, h: number, dpr: number): void;
  setTerrain(t: Terrain, ground: ImageData, decor: Decor[]): void;
  setItems(i: Items): void;
  draw(scene: Scene, cam: Camera, now: number): void;
  /** world point -> screen point in CSS pixels, or null when behind the camera */
  project(x: number, y: number, lift?: number): [number, number] | null;
  unproject(px: number, py: number): [number, number] | null;
  setQuality(q: Quality): void;
  finish(): void;
  dispose(): void;
}

/** Merges the two latest frames so that motion is smooth at any screen rate. Reuses its buffers. */
export class Scene {
  count = 0;
  /** interpolated rows, same layout as Frame.rows */
  rows = new Float32Array(0);
  looks = new Uint8Array(0);
  /** 0..1: fades in for newborns, so nothing pops into view */
  born = new Float32Array(0);
  current: Frame | null = null;
  time = 0;
  selected = 0;
  private prev: Frame | null = null;
  private arrival = 0;
  private gap = 100;

  push(f: Frame, now: number) {
    if (this.current && f.time < this.current.time) this.prev = null;
    else { this.prev = this.current; if (this.current) this.gap += (Math.min(400, now - this.arrival) - this.gap) * 0.25; }
    this.current = f;
    this.arrival = now;
    if (this.rows.length < f.rows.length) { this.rows = new Float32Array(f.rows.length * 2); this.looks = new Uint8Array(f.looks.length * 2); this.born = new Float32Array(f.count * 2); }
  }
  reset() { this.prev = this.current = null; this.count = 0; }

  update(now: number) {
    const b = this.current, a = this.prev;
    if (!b) return;
    const t = Math.min(1.15, (now - this.arrival) / Math.max(16, this.gap));
    this.count = b.count;
    this.time = a ? a.time + (b.time - a.time) * t : b.time;
    this.looks.set(b.looks);
    const out = this.rows;
    out.set(b.rows);
    let j = 0;
    for (let i = 0; i < b.count; i++) {
      const o = i * ROW, id = b.rows[o];
      this.born[i] = 1;
      if (!a) continue;
      while (j < a.count && a.rows[j * ROW] < id) j++; // both lists rise by id: one merge pass
      if (j >= a.count || a.rows[j * ROW] !== id) { this.born[i] = Math.min(1, t); continue; }
      const p = j * ROW, dx = b.rows[o + R.x] - a.rows[p + R.x], dy = b.rows[o + R.y] - a.rows[p + R.y];
      out[o + R.x] = a.rows[p + R.x] + dx * t;
      out[o + R.y] = a.rows[p + R.y] + dy * t;
      let dh = b.rows[o + R.heading] - a.rows[p + R.heading];
      if (dh > Math.PI) dh -= 2 * Math.PI; else if (dh < -Math.PI) dh += 2 * Math.PI;
      out[o + R.heading] = a.rows[p + R.heading] + dh * t;
      for (const k of [R.speed, R.energy, R.health, R.radius, R.callA, R.callB, R.pain]) out[o + k] = a.rows[p + k] + (b.rows[o + k] - a.rows[p + k]) * Math.min(1, t);
    }
  }

  indexOf(id: number): number { for (let i = 0; i < this.count; i++) if (this.rows[i * ROW] === id) return i; return -1; }
}
export { ROW, R, LOOK };
