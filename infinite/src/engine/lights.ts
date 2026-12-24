import * as THREE from 'three';
import { clamp01, damp } from '../core/math';
import { LightInfo } from '../core/types';
import type { Shared } from './environment';

interface Slot { l: LightInfo | null; k: number; target: number }

/** Picks the few point lights that matter most and fades them in and out of a fixed uniform array. */
export class LightManager {
  private slots: Slot[] = [];
  private timer = 0;

  constructor(private u: Shared) {}

  build(n: number) {
    this.slots = Array.from({ length: n }, () => ({ l: null, k: 0, target: 0 }));
    this.u.uLightPos.value = Array.from({ length: n }, () => new THREE.Vector4(0, -1e4, 0, 1));
    this.u.uLightCol.value = Array.from({ length: n }, () => new THREE.Vector4(0, 0, 0, -9));
  }

  /** Forget everything, for example after a change of space. Passage lamps carry on seamlessly. */
  reset() { for (const s of this.slots) { s.l = null; s.k = 0; } this.timer = 0; }

  update(dt: number, lights: Iterable<LightInfo>, x: number, y: number, z: number, fx: number, fz: number, ox: number, oz: number, time: number) {
    const night = this.u.uNight.value, pane = this.u.uPane.value;
    const strength = (l: LightInfo) => {
      if (l.mode === 1) return night;
      if (l.mode === 2) { const s = Math.sin(time * 11.3) * Math.sin(time * 5.1 + 2) + Math.sin(time * 1.7); return s > -0.9 ? 1 : 0.12; }
      return 1;
    };
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.2;
      const best: { l: LightInfo; s: number }[] = [];
      const n = this.slots.length;
      for (const l of lights) {
        const dx = l.x - x, dy = l.y - y, dz = l.z - z;
        const d = Math.hypot(dx, dy, dz);
        if (d > l.radius + 45) continue;
        if (strength(l) < 0.03 && l.mode === 1) continue;
        let s = d - l.radius * 0.6;
        if (dx * fx + dz * fz < 0) s += Math.min(d, 12) * 0.8; // behind the viewer
        if (l.room === 255) s = d < 13 ? -100 + d : s + 6;
        if (best.length < n) best.push({ l, s });
        else {
          let w = 0;
          for (let i = 1; i < n; i++) if (best[i].s > best[w].s) w = i;
          if (s < best[w].s) best[w] = { l, s };
        }
      }
      const want = new Set(best.map((b) => b.l));
      for (const s of this.slots) if (s.l && want.has(s.l)) { s.target = 1; want.delete(s.l); } else s.target = 0;
      for (const l of want) {
        const free = this.slots.find((s) => !s.l) ?? this.slots.filter((s) => s.target === 0).sort((a, b) => a.k - b.k)[0];
        if (!free) break;
        if (free.l && free.k > 0.05 && l.room !== 255) continue; // let it finish fading first
        free.l = l;
        free.k = l.room === 255 ? 1 : 0;
        free.target = 1;
      }
    }
    const k = damp(5, dt);
    this.slots.forEach((s, i) => {
      s.k += (s.target - s.k) * k;
      if (s.target === 0 && s.k < 0.02) s.l = null;
      const p = this.u.uLightPos.value[i], c = this.u.uLightCol.value[i];
      if (!s.l) { p.set(0, -1e4, 0, 1); c.set(0, 0, 0, -9); return; }
      const l = s.l, q = clamp01(s.k) * strength(l);
      p.set(l.x - ox, l.y, l.z - oz, l.radius);
      if (l.mode === 3) c.set(l.r * q * pane.x * 0.45, l.g * q * pane.y * 0.45, l.b * q * pane.z * 0.45, l.room);
      else c.set(l.r * q, l.g * q, l.b * q, l.room);
    });
  }
}
