import { hash01, hashInt, Rng } from '../core/rng';
import { Noise2 } from '../core/noise';
import { Biome, BIOME_COUNT } from '../core/types';

export const REGION = 430;
const BLEND = 95;

export interface RegionCell {
  ix: number;
  iz: number;
  x: number;
  z: number;
  biome: Biome;
  seed: number;
}

/** Warped Voronoi regions with smooth borders. */
export class BiomeField {
  private noise: Noise2;
  private ring: Biome[];
  private cache = new Map<string, RegionCell>();

  constructor(private seed: number) {
    this.noise = new Noise2(hashInt(seed, 101));
    // Everything the world can be lies within one region of where you wake up.
    this.ring = new Rng(hashInt(seed, 55)).shuffle([
      Biome.City,
      Biome.Monolith,
      Biome.Flooded,
      Biome.Fields,
      Biome.Fields,
      Biome.Monolith,
      Biome.City,
      Biome.Gardens,
    ]);
  }

  cell(ix: number, iz: number): RegionCell {
    const key = ix + ',' + iz;
    let c = this.cache.get(key);
    if (c) return c;
    if (this.cache.size > 4000) this.cache.clear();
    const seed = hashInt(this.seed, ix, iz, 7);
    const start = ix === 0 && iz === 0;
    const jx = start ? 0 : (hash01(seed, 1) - 0.5) * 0.55;
    const jz = start ? 0 : (hash01(seed, 2) - 0.5) * 0.55;
    c = { ix, iz, x: (ix + jx) * REGION, z: (iz + jz) * REGION, biome: this.pick(ix, iz, seed), seed };
    this.cache.set(key, c);
    return c;
  }

  private pick(ix: number, iz: number, seed: number): Biome {
    if (ix === 0 && iz === 0) return Biome.Gardens;
    if (Math.abs(ix) <= 1 && Math.abs(iz) <= 1) {
      const order = [-1, -1, 0, -1, 1, -1, 1, 0, 1, 1, 0, 1, -1, 1, -1, 0];
      for (let i = 0; i < 8; i++) if (order[i * 2] === ix && order[i * 2 + 1] === iz) return this.ring[i];
    }
    // Large-scale drift so that cities clump into cities.
    const n = this.noise.get(ix * 0.37 + 31.7, iz * 0.37 - 12.3);
    const r = hash01(seed, 3) + n * 0.35;
    if (r < 0.22) return Biome.Fields;
    if (r < 0.42) return Biome.Gardens;
    if (r < 0.6) return Biome.Monolith;
    if (r < 0.82) return Biome.City;
    return Biome.Flooded;
  }

  private warp(x: number, z: number): [number, number] {
    return [x + this.noise.get(x / 170, z / 170) * 46, z + this.noise.get(x / 170 + 40.5, z / 170 - 71.3) * 46];
  }

  /** Writes normalised biome weights into `out`; returns the nearest region. */
  weights(x: number, z: number, out: Float32Array | number[]): RegionCell {
    const [wx, wz] = this.warp(x, z);
    const ix = Math.round(wx / REGION);
    const iz = Math.round(wz / REGION);
    let best: RegionCell | null = null;
    let bd = Infinity;
    const d: number[] = [];
    const cs: RegionCell[] = [];
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const c = this.cell(ix + i, iz + j);
        const dist = Math.hypot(c.x - wx, c.z - wz);
        d.push(dist);
        cs.push(c);
        if (dist < bd) {
          bd = dist;
          best = c;
        }
      }
    for (let i = 0; i < BIOME_COUNT; i++) out[i] = 0;
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      const w = 1 - (d[i] - bd) / BLEND;
      if (w <= 0) continue;
      const s = w * w * (3 - 2 * w);
      out[cs[i].biome] += s;
      sum += s;
    }
    for (let i = 0; i < BIOME_COUNT; i++) out[i] /= sum;
    return best!;
  }

  region(x: number, z: number): RegionCell {
    return this.weights(x, z, new Float32Array(BIOME_COUNT));
  }
}

export function dominant(w: Float32Array | number[]): Biome {
  let b = 0;
  for (let i = 1; i < BIOME_COUNT; i++) if (w[i] > w[b]) b = i;
  return b;
}
