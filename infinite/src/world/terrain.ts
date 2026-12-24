import { Noise2 } from '../core/noise';
import { hash01, hashInt } from '../core/rng';
import { clamp, clamp01, smooth01, smoothstep } from '../core/math';
import { Biome, BIOME_COUNT } from '../core/types';
import { BiomeField, RegionCell } from './biomes';

/** Terrain never goes lower than this, so no water is ever too deep to wade. */
export const MIN_HEIGHT = -0.95;
export const CITY_LEVEL = 3.2;

/** Flattened (or sunken) area reserved by a structure, in world coordinates. */
export interface Pad {
  x: number;
  z: number;
  hw: number;
  hd: number;
  y: number;
  falloff: number;
  /** Dug out of the middle, down to `y`, with a rim two metres wide. */
  basin?: { hw: number; hd: number; y: number };
}

/** Continuous height and ground cover for the whole world. */
export class Terrain {
  readonly biomes: BiomeField;
  private n1: Noise2;
  private n2: Noise2;
  private w = new Float32Array(BIOME_COUNT);

  constructor(readonly seed: number) {
    this.biomes = new BiomeField(seed);
    this.n1 = new Noise2(hashInt(seed, 201));
    this.n2 = new Noise2(hashInt(seed, 202));
  }

  noise(x: number, z: number) {
    return this.n2.get(x, z);
  }

  height(x: number, z: number, wOut: Float32Array = this.w): number {
    const cell = this.biomes.weights(x, z, wOut);
    let h = 0;
    if (wOut[Biome.Gardens] > 0) h += wOut[Biome.Gardens] * this.gardens(x, z);
    if (wOut[Biome.Monolith] > 0) h += wOut[Biome.Monolith] * this.monolith(x, z);
    if (wOut[Biome.Flooded] > 0) h += wOut[Biome.Flooded] * this.flooded(x, z);
    if (wOut[Biome.Fields] > 0) h += wOut[Biome.Fields] * this.fields(x, z, cell);
    if (wOut[Biome.City] > 0) h += wOut[Biome.City] * CITY_LEVEL;
    return Math.max(MIN_HEIGHT, h);
  }

  private gardens(x: number, z: number) {
    const base = 1.55 + this.n1.fbm(x / 120, z / 120, 3) * 2.4;
    const knoll = Math.max(0, this.n2.get(x / 210 + 5, z / 210)) ** 2 * 13;
    // Natural ponds: smooth bowls that dip under the water plane.
    const p = this.n2.get(x / 74 - 20, z / 74 + 8);
    const pond = smoothstep(0.34, 0.6, p) * (1 - clamp01(knoll / 3));
    return (base + knoll) * (1 - pond) + -0.75 * pond;
  }

  private monolith(x: number, z: number) {
    const n = this.n1.fbm(x / 230, z / 230, 3);
    const raw = 9 + n * 17;
    // Broad terraces with worn risers.
    const s = 4.5;
    const t = raw / s;
    const f = Math.floor(t);
    const step = f + smoothstep(0.62, 1, t - f);
    return Math.max(1.2, step * s * 0.85 + raw * 0.15 + this.n2.get(x / 22, z / 22) * 0.25);
  }

  private flooded(x: number, z: number) {
    return -0.52 + this.n1.fbm(x / 46, z / 46, 3) * 0.75;
  }

  private fields(x: number, z: number, cell: RegionCell) {
    const n = this.n1.fbm(x / 270 + 3, z / 270, 3);
    let h = 7.5 + n * 15 + this.n2.get(x / 38, z / 38) * 0.55;
    if (cell.biome !== Biome.Fields) return h;
    // Each field region carries one formation that is a little too regular.
    const dx = x - cell.x;
    const dz = z - cell.z;
    const d = Math.hypot(dx, dz);
    const kind = Math.floor(hash01(cell.seed, 40) * 5);
    const env = 1 - smoothstep(70, 128, d);
    if (kind === 0) h += Math.cos(d * 0.24) * 2.1 * env * smoothstep(0, 14, d);
    else if (kind === 1) {
      const cone = Math.max(0, 1 - Math.max(0, d - 7) / 62);
      h = h * (1 - smooth01(cone * 2)) + smooth01(cone * 2) * 7.5 + cone * 27;
    } else if (kind === 2) {
      // A sunken disc, level as a table.
      const k = 1 - smoothstep(40, 72, d);
      h = h * (1 - k) + 0.9 * k;
    } else if (kind === 3) {
      const a = hash01(cell.seed, 41) * Math.PI;
      const u = dx * Math.cos(a) + dz * Math.sin(a);
      h += Math.sin(u * 0.19) * 2.6 * env;
    } else {
      const lv = Math.floor(clamp((104 - d) / 13, 0, 7));
      const fr = clamp((104 - d) / 13, 0, 7) - lv;
      const rise = (lv + smoothstep(0.55, 1, fr)) * 2.3;
      h = h * (1 - smooth01((110 - d) / 40)) + 7.5 * smooth01((110 - d) / 40) + rise;
    }
    return h;
  }
}

/** Blend a list of pads into a height. Order matters: later pads win. */
export function applyPads(h: number, x: number, z: number, pads: Pad[]): number {
  for (const p of pads) {
    const dx = Math.max(0, Math.abs(x - p.x) - p.hw);
    const dz = Math.max(0, Math.abs(z - p.z) - p.hd);
    const d = Math.hypot(dx, dz);
    if (d >= p.falloff) continue;
    h += (p.y - h) * smooth01(1 - d / p.falloff);
    if (!p.basin) continue;
    const e = Math.max(Math.abs(x - p.x) - p.basin.hw, Math.abs(z - p.z) - p.basin.hd, 0);
    if (e < 2) h = p.basin.y + (h - p.basin.y) * (e / 2);
  }
  return h;
}
