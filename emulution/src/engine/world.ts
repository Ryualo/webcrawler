// Seeded terrain. The same WorldSpec always produces the same tiles, on any device (see math.ts).
import { Rng, clamp, hashText, lerp, smooth } from "./math.ts";

export const TILES = 128; // tiles per side

export const BIOMES = [
  // `like`: the original project's terrain type whose speed/visibility/energy modifiers are kept.
  { name: "Deep water", like: "water", speed: 0.42, visibility: 1.1, energy: 1.5, fertility: 0, hue: 140, tone: 60 },
  { name: "Shallows", like: "water", speed: 0.5, visibility: 1.2, energy: 1.3, fertility: 0.25, hue: 128, tone: 120 },
  { name: "Shore", like: "grassland", speed: 0.92, visibility: 1.15, energy: 1.05, fertility: 0.2, hue: 32, tone: 190 },
  { name: "Grassland", like: "grassland", speed: 1, visibility: 1, energy: 1, fertility: 0.75, hue: 72, tone: 140 },
  { name: "Forest", like: "forest", speed: 0.8, visibility: 0.7, energy: 0.95, fertility: 1, hue: 92, tone: 80 },
  { name: "Wetland", like: "forest", speed: 0.68, visibility: 0.85, energy: 1.05, fertility: 0.9, hue: 105, tone: 100 },
  { name: "Highland", like: "mountain", speed: 0.6, visibility: 1.3, energy: 1.2, fertility: 0.15, hue: 24, tone: 120 },
  { name: "Snow", like: "mountain", speed: 0.62, visibility: 1.2, energy: 1.12, fertility: 0.22, hue: 145, tone: 235 },
  { name: "Desert", like: "grassland", speed: 0.88, visibility: 1.2, energy: 1.08, fertility: 0.2, hue: 26, tone: 180 },
  { name: "Ashland", like: "mountain", speed: 0.75, visibility: 0.9, energy: 1.15, fertility: 0.3, hue: 6, tone: 50 },
] as const;
export const B = { DEEP: 0, SHALLOW: 1, SHORE: 2, GRASS: 3, FOREST: 4, WETLAND: 5, HIGHLAND: 6, SNOW: 7, DESERT: 8, ASH: 9 } as const;

export const CLIMATES = {
  temperate: { label: "Temperate isle", note: "Meadows, woods and rivers. A bit of everything.", sea: 0.36, heat: 0.52, wet: 0.5, rugged: 1, fertile: 1, hazard: 1, split: 0 },
  archipelago: { label: "Archipelago", note: "Scattered islands. Swimmers can reach what others cannot.", sea: 0.5, heat: 0.58, wet: 0.58, rugged: 0.9, fertile: 1.1, hazard: 1, split: 1 },
  arid: { label: "Dry basin", note: "Rare oases in open desert. Finding food again matters.", sea: 0.26, heat: 0.8, wet: 0.27, rugged: 0.9, fertile: 1.1, hazard: 1.4, split: 0 },
  glacial: { label: "Glacial shelf", note: "Cold, thin and slow. Upkeep is everything.", sea: 0.33, heat: 0.17, wet: 0.5, rugged: 1.1, fertile: 1.3, hazard: 0.8, split: 0.3 },
  verdant: { label: "Verdant deep", note: "Food everywhere, sight lines nowhere.", sea: 0.33, heat: 0.7, wet: 0.82, rugged: 0.8, fertile: 1.25, hazard: 0.7, split: 0.2 },
  volcanic: { label: "Ember ridge", note: "Ash, fire and steep ground. Danger moves around.", sea: 0.32, heat: 0.66, wet: 0.4, rugged: 1.5, fertile: 1, hazard: 3, split: 0.4 },
} as const;
export type Climate = keyof typeof CLIMATES;
export const SIZES = { small: 1600, medium: 2400, large: 3400 } as const;
export type WorldSize = keyof typeof SIZES;

export interface Edit { op: "raise" | "lower" | "bloom" | "blight"; x: number; y: number; r: number }
export interface WorldSpec { seed: string; climate: Climate; size: WorldSize; edits: Edit[] }

export const WORLDGEN_VERSION = 1;
/** Short text a player can share: "verdant-medium-tidepool". */
export const worldCode = (s: WorldSpec) => `${s.climate}-${s.size}-${s.seed}`;
export function parseWorldCode(code: string): WorldSpec {
  const m = /^([a-z]+)-([a-z]+)-(.{1,40})$/.exec(code.trim());
  if (m && m[1] in CLIMATES && m[2] in SIZES) return { climate: m[1] as Climate, size: m[2] as WorldSize, seed: m[3], edits: [] };
  return { climate: "temperate", size: "medium", seed: code.trim().slice(0, 40) || "tidepool", edits: [] };
}

// --- noise -------------------------------------------------------------------------------------
const GX = [1, -1, 1, -1, 1.4, -1.4, 0, 0], GY = [1, 1, -1, -1, 0, 0, 1.4, -1.4];
function grad(seed: number, ix: number, iy: number, fx: number, fy: number): number {
  let h = Math.imul(ix, 0x1f1f1f1f) ^ Math.imul(iy, 0x5f356495) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  const g = (h >>> 16) & 7;
  return GX[g] * fx + GY[g] * fy;
}
export function noise(seed: number, x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  return lerp(
    lerp(grad(seed, ix, iy, fx, fy), grad(seed, ix + 1, iy, fx - 1, fy), u),
    lerp(grad(seed, ix, iy + 1, fx, fy - 1), grad(seed, ix + 1, iy + 1, fx - 1, fy - 1), u), v);
}
function fbm(seed: number, x: number, y: number, octaves: number): number {
  let s = 0, a = 0.5, f = 1;
  for (let o = 0; o < octaves; o++) { s += a * noise(seed + o * 1013, x * f, y * f); a *= 0.5; f *= 2.03; }
  return s;
}

export class World {
  spec: WorldSpec;
  size: number;
  tile: number;
  height = new Float32Array(TILES * TILES);
  moisture = new Float32Array(TILES * TILES);
  heat = new Float32Array(TILES * TILES);
  /** 0..1: river strength, for drawing. */
  river = new Float32Array(TILES * TILES);
  fertility = new Float32Array(TILES * TILES);
  biome = new Uint8Array(TILES * TILES);
  sea: number;
  landTiles: Int32Array = new Int32Array(0);

  constructor(spec: WorldSpec) {
    this.spec = spec;
    this.size = SIZES[spec.size];
    this.tile = this.size / TILES;
    this.sea = CLIMATES[spec.climate].sea;
    this.generate();
    for (const e of spec.edits) this.applyEdit(e);
    this.classify();
  }

  private generate() {
    const c = CLIMATES[this.spec.climate];
    const seed = hashText(`${WORLDGEN_VERSION}:${this.spec.seed}`) | 0;
    const S = this.size / 1000; // features keep their real size when the world grows
    for (let y = 0; y < TILES; y++)
      for (let x = 0; x < TILES; x++) {
        const i = y * TILES + x;
        const u = (x + 0.5) / TILES, v = (y + 0.5) / TILES;
        const wx = u * S, wy = v * S;
        const warpX = wx + 0.35 * noise(seed + 11, wx * 1.7, wy * 1.7), warpY = wy + 0.35 * noise(seed + 12, wx * 1.7, wy * 1.7);
        const base = 0.5 + 0.62 * fbm(seed, warpX * 1.25, warpY * 1.25, 5);
        const ridge = 1 - Math.abs(noise(seed + 77, warpX * 1.5, warpY * 1.5)) * 2.2;
        const broken = fbm(seed + 301, wx * 2.6, wy * 2.6, 3);
        const dx = u * 2 - 1, dy = v * 2 - 1;
        const edge = Math.max(Math.abs(dx), Math.abs(dy)) * 0.55 + Math.sqrt(dx * dx + dy * dy) * 0.38;
        const fall = Math.max(smooth(0.66, 0.98, edge + 0.12 * noise(seed + 5, u * 5, v * 5)), smooth(0.74, 0.985, Math.max(Math.abs(dx), Math.abs(dy)))); // always sea at the border
        let h = base + 0.26 * c.rugged * Math.max(0, ridge) * Math.max(0, ridge) * smooth(0.42, 0.62, base) + c.split * 0.34 * broken;
        h = lerp(h, c.sea - 0.22, fall);
        this.height[i] = clamp(h, 0, 1.2);
        this.moisture[i] = clamp(c.wet + 0.75 * fbm(seed + 500, wx * 1.5, wy * 1.5, 4), 0, 1);
        this.heat[i] = clamp(c.heat + 0.12 * (v - 0.5) + 0.32 * fbm(seed + 900, wx * 0.9, wy * 0.9, 3) - 0.55 * Math.max(0, h - 0.62), 0, 1);
      }
    this.carveRivers(new Rng(seed ^ 0x51ed), c);
  }

  /** Water runs downhill from wet high ground to the sea, moistening its banks. */
  private carveRivers(rng: Rng, c: (typeof CLIMATES)[Climate]) {
    const h = this.height;
    const wanted = Math.round((this.size / 400) * (0.4 + c.wet));
    for (let r = 0, tries = 0; r < wanted && tries < 400; tries++) {
      let i = (8 + rng.int(TILES - 16)) * TILES + 8 + rng.int(TILES - 16);
      if (h[i] < c.sea + 0.2) continue;
      const path: number[] = [];
      const seen = new Set<number>();
      while (h[i] > c.sea - 0.01 && path.length < 220) {
        path.push(i);
        seen.add(i);
        let best = -1, bh = Infinity;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const n = i + dy * TILES + dx;
          if ((dx || dy) && !seen.has(n) && n >= 0 && n < h.length && h[n] + 0.012 * rng.next() < bh) { bh = h[n]; best = n; }
        }
        if (best < 0) break;
        if (bh > h[i]) h[best] = Math.max(c.sea - 0.02, h[i] - 0.0005); // cut through small sills
        i = best;
      }
      if (path.length < 10) continue;
      path.forEach((p, k) => {
        const s = 0.35 + (0.65 * k) / path.length;
        this.river[p] = Math.max(this.river[p], s);
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const n = p + dy * TILES + dx;
          if (n >= 0 && n < h.length) this.moisture[n] = Math.min(1, this.moisture[n] + 0.035 / (1 + dx * dx + dy * dy));
        }
      });
      r++;
    }
  }

  applyEdit(e: Edit) {
    const r = e.r / this.tile, cx = e.x / this.tile, cy = e.y / this.tile;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(TILES - 1, cy + r); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(TILES - 1, cx + r); x++) {
        const d = Math.sqrt((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / r;
        if (d >= 1) continue;
        const k = 1 - d * d, i = y * TILES + x;
        if (e.op === "raise") this.height[i] = Math.min(1.2, this.height[i] + 0.07 * k);
        else if (e.op === "lower") this.height[i] = Math.max(0, this.height[i] - 0.07 * k);
        else this.moisture[i] = clamp(this.moisture[i] + (e.op === "bloom" ? 0.15 : -0.15) * k, 0, 1);
      }
  }
  edit(e: Edit) {
    this.spec.edits.push(e);
    this.applyEdit(e);
    this.classify();
  }

  private classify() {
    const c = CLIMATES[this.spec.climate], sea = this.sea, land: number[] = [];
    for (let i = 0; i < this.height.length; i++) {
      const h = this.height[i], m = this.moisture[i], t = this.heat[i];
      let b: number;
      if (h < sea - 0.075) b = B.DEEP;
      else if (h < sea || this.river[i] > 0.6) b = B.SHALLOW;
      else if (h < sea + 0.022) b = t < 0.2 ? B.SNOW : B.SHORE;
      else if (t < 0.2) b = h > sea + 0.3 ? B.HIGHLAND : B.SNOW;
      else if (h > sea + 0.33) b = t < 0.33 ? B.SNOW : this.spec.climate === "volcanic" ? B.ASH : B.HIGHLAND;
      else if (m < 0.27) b = t > 0.42 ? B.DESERT : B.GRASS;
      else if (m > 0.74 && h < sea + 0.12) b = B.WETLAND;
      else if (m > 0.56) b = B.FOREST;
      else b = this.spec.climate === "volcanic" && m < 0.34 ? B.ASH : B.GRASS;
      this.biome[i] = b;
      const warmth = 1 - Math.max(0, 0.34 - t) * 1.6;
      this.fertility[i] = BIOMES[b].fertility * c.fertile * clamp(0.45 + m, 0, 1.3) * clamp(warmth, 0.25, 1);
      if (this.fertility[i] > 0.04) land.push(i);
    }
    this.landTiles = Int32Array.from(land);
  }

  tileAt(x: number, y: number): number {
    const tx = x <= 0 ? 0 : x >= this.size ? TILES - 1 : Math.floor(x / this.tile);
    const ty = y <= 0 ? 0 : y >= this.size ? TILES - 1 : Math.floor(y / this.tile);
    return Math.min(TILES - 1, ty) * TILES + Math.min(TILES - 1, tx);
  }

  /** Fingerprint of the terrain, used by tests and by saves to detect a generator mismatch. */
  checksum(): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < this.height.length; i++) h = Math.imul(h ^ this.biome[i] ^ Math.floor(this.height[i] * 65536), 0x01000193);
    return h >>> 0;
  }
}
