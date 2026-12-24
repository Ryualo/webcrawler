// What both renderers agree on: how ground looks, where scenery stands, how a blob is shaped and coloured.
import { TILES, noise, clamp, lerp, smooth, hashText, Rng, B } from "../engine/index.ts";
import type { Terrain } from "../host/protocol.ts";

export type Quality = "low" | "medium" | "high";
export const QUALITY = {
  low: { bake: 512, decor: 700, maxDpr: 1, minScale: 0.5, grass: 0, particles: 60, detail: 0, segments: 112, near: 2, far: 1, shadows: false, terrainStep: 1 },
  medium: { bake: 1024, decor: 1800, maxDpr: 1.5, minScale: 0.6, grass: 2600, particles: 220, detail: 1, segments: 192, near: 3, far: 2, shadows: false, terrainStep: 1 },
  high: { bake: 1536, decor: 3600, maxDpr: 2, minScale: 0.75, grass: 9000, particles: 600, detail: 2, segments: 256, near: 4, far: 2, shadows: true, terrainStep: 1 },
} as const;

type RGB = [number, number, number];
const GROUND: Record<number, [RGB, RGB]> = {
  [B.DEEP]: [[126, 150, 132], [112, 140, 128]], [B.SHALLOW]: [[214, 200, 150], [196, 190, 146]],
  [B.SHORE]: [[238, 216, 164], [226, 200, 146]], [B.GRASS]: [[128, 170, 88], [158, 184, 100]],
  [B.FOREST]: [[76, 128, 78], [94, 144, 80]], [B.WETLAND]: [[104, 146, 96], [130, 154, 92]],
  [B.HIGHLAND]: [[158, 146, 130], [136, 128, 120]], [B.SNOW]: [[236, 242, 246], [214, 226, 236]],
  [B.DESERT]: [[232, 190, 122], [220, 170, 104]], [B.ASH]: [[94, 82, 84], [116, 92, 88]],
};

export function sample(field: Float32Array, u: number, v: number): number {
  const x = clamp(u * TILES - 0.5, 0, TILES - 1.001), y = clamp(v * TILES - 0.5, 0, TILES - 1.001), ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, i = iy * TILES + ix;
  return lerp(lerp(field[i], field[i + 1], fx), lerp(field[i + TILES], field[i + TILES + 1], fx), fy);
}

export interface Patch { x: number; y: number; r: number }
/**
 * Paints the ground once into an image both renderers use as a texture: biome colours with broken edges, relief, rivers.
 * After a terrain edit, pass the previous image and the edited circle to repaint only that patch.
 */
export function bakeGround(t: Terrain, res: number, into?: ImageData, patch?: Patch): ImageData {
  const img = into ?? new ImageData(res, res), d = img.data, seed = hashText(t.spec.seed) | 0, k = t.size / 100;
  const px = (v: number, pad: number) => clamp(Math.round((v + pad) / t.size * res), 0, res), m = patch ? patch.r * 1.2 + t.size / 40 : 0;
  const x0 = patch ? px(patch.x, -m) : 0, x1 = patch ? px(patch.x, m) : res, y0 = patch ? px(patch.y, -m) : 0, y1 = patch ? px(patch.y, m) : res;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const u = (x + 0.5) / res, v = (y + 0.5) / res;
    const n1 = noise(seed + 1, u * k * 2.2, v * k * 2.2), n2 = noise(seed + 2, u * k * 2.2, v * k * 2.2);
    const fine = noise(seed + 3, u * k * 9, v * k * 9), broad = noise(seed + 4, u * k * 0.7, v * k * 0.7);
    // Look up the biome slightly off-centre: straight tile borders become natural, ragged ones.
    let r = 0, g = 0, b = 0;
    for (let s = 0; s < 4; s++) {
      const ox = (n1 * 1.5 + (s & 1 ? 0.42 : -0.42)) / TILES, oy = (n2 * 1.5 + (s & 2 ? 0.42 : -0.42)) / TILES;
      const tx = clamp(Math.floor((u + ox) * TILES), 0, TILES - 1), ty = clamp(Math.floor((v + oy) * TILES), 0, TILES - 1);
      const [a, c] = GROUND[t.biome[ty * TILES + tx]], m = clamp(0.5 + broad * 0.9 + fine * 0.35, 0, 1);
      r += lerp(a[0], c[0], m) / 4; g += lerp(a[1], c[1], m) / 4; b += lerp(a[2], c[2], m) / 4;
    }
    const e = 0.6 / TILES, h = sample(t.height, u, v);
    const slope = (sample(t.height, u - e, v - e) - sample(t.height, u + e, v + e)) * 9 + fine * 0.05;
    const light = clamp(1 + slope * 0.8, 0.66, 1.18), depth = clamp((t.sea - h) * 7, 0, 1);
    const wetEdge = 1 - 0.14 * smooth(0.02, 0, Math.abs(h - t.sea - 0.012));
    const river = smooth(0.3, 0.6, sample(t.river, u + (n1 * 0.9 + fine * 0.5) / TILES, v + (n2 * 0.9 - fine * 0.5) / TILES));
    const f = lerp(light, 1, depth) * wetEdge, o = (y * res + x) * 4;
    d[o] = clamp(lerp(r * f, 74, river * 0.8), 0, 255); d[o + 1] = clamp(lerp(g * f, 150, river * 0.8), 0, 255); d[o + 2] = clamp(lerp(b * f, 170, river * 0.8), 0, 255);
    d[o + 3] = Math.round(255 * river); // alpha marks flowing water
  }
  return img;
}

export const DECOR = ["broadleaf", "bush", "pine", "snowpine", "palm", "cactus", "rock", "boulder", "reed", "deadtree", "flower", "fern"] as const;
export interface Decor { x: number; y: number; kind: number; size: number; turn: number; shade: number }

/** Scenery is decided by the seed, so the same tree stands at the same place in 2D and in 3D. */
export function placeDecor(t: Terrain, count: number): Decor[] {
  const rng = new Rng(hashText("decor:" + t.spec.seed)), out: Decor[] = [], K = Object.fromEntries(DECOR.map((n, i) => [n, i])) as Record<(typeof DECOR)[number], number>;
  // Every try uses the same number of random draws, so editing the terrain never moves the trees elsewhere.
  const tries = Math.round(count * 3.4 * (t.size / 2400) ** 1.2);
  for (let n = 0; n < tries; n++) {
    const i = rng.int(TILES * TILES), b = t.biome[i], tile = t.size / TILES, q = rng.next(), hot = t.heat[i] > 0.6;
    const x = ((i % TILES) + rng.next()) * tile, y = (Math.floor(i / TILES) + rng.next()) * tile, wood = noise(77, x / 90, y / 90), grow = rng.range(0.7, 1.3), turn = rng.range(0, 6.28), shade = rng.range(0.86, 1.12);
    if (b < B.SHORE && !(b === B.SHALLOW && t.height[i] > t.sea - 0.03)) continue;
    let kind = -1;
    if (b === B.FOREST) kind = q < 0.46 ? (t.heat[i] < 0.38 ? K.pine : K.broadleaf) : q < 0.82 ? K.fern : K.bush;
    else if (b === B.GRASS) kind = wood > 0.22 && q < 0.5 ? K.broadleaf : q < 0.2 ? K.bush : q < 0.62 ? K.flower : q < 0.68 ? K.rock : -1;
    else if (b === B.WETLAND) kind = q < 0.6 ? K.reed : q < 0.8 ? K.fern : K.bush;
    else if (b === B.SHORE) kind = hot && q < 0.22 ? K.palm : q > 0.93 ? K.rock : -1;
    else if (b === B.SHALLOW) kind = q < 0.18 ? K.reed : -1;
    else if (b === B.DESERT) kind = q < 0.16 ? K.cactus : q < 0.28 ? K.rock : q < 0.32 ? K.deadtree : -1;
    else if (b === B.SNOW) kind = q < 0.3 ? K.snowpine : q < 0.4 ? K.rock : -1;
    else if (b === B.HIGHLAND) kind = q < 0.4 ? K.boulder : q < 0.6 ? K.rock : q < 0.7 ? K.pine : -1;
    else if (b === B.ASH) kind = q < 0.25 ? K.deadtree : q < 0.55 ? K.boulder : -1;
    if (kind < 0) continue;
    const big = kind === K.broadleaf || kind === K.pine || kind === K.snowpine || kind === K.palm ? 22 : kind === K.boulder ? 12 : kind === K.flower ? 6 : kind === K.reed ? 10 : 11;
    out.push({ x, y, kind, size: big * grow, turn, shade });
  }
  return out.sort((a, b2) => a.y - b2.y);
}

/** Gene byte -> colour, the same formula as `skin()` in GLSL below. Used by the interface. */
export function skinColor(hue: number, tone: number): string { return `hsl(${Math.round((hue / 255) * 360)} ${Math.round(58 + 14 * (1 - tone / 255))}% ${Math.round(38 + 32 * (tone / 255))}%)`; }

/**
 * Shape and skin of a blob, shared by the 2D fragment shader and the 3D vertex/fragment shaders.
 * lookA = membrane, elongation, lobes, flagella; lookB = feelers, spikes, hue, tone; lookC = pattern, patternScale.
 */
export const BLOB_GLSL = /* glsl */ `
vec3 hsl(float h, float s, float l) {
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return l + s * (k - 0.5) * (1.0 - abs(2.0 * l - 1.0));
}
vec3 skin(float hue, float tone) { return hsl(hue, 0.58 + 0.14 * (1.0 - tone), 0.38 + 0.32 * tone); }
float hash1(float n) { return fract(sin(n) * 43758.5453); }
// outline radius at angle a (0 = forward): lobes, slow wobble, breathing
float outline(float a, vec4 lookA, float seed, float time, float vigour) {
  float lobes = 2.0 + floor(lookA.z * 6.99);
  float amp = 0.03 + 0.13 * smoothstep(0.25, 1.0, lookA.z);
  float w = amp * cos(a * lobes + seed * 6.28 + 0.35 * sin(time * 0.9 + seed * 9.0));
  w += 0.035 * vigour * sin(a * 3.0 + time * 2.6 + seed * 20.0) + 0.028 * sin(a * 2.0 - time * 1.7 + seed * 40.0);
  return 1.0 + w + 0.03 * sin(time * 1.8 + seed * 11.0);
}
// marking strength at a body-space point p (unit disc, x forward)
float marking(vec2 p, vec2 lookC, float seed) {
  float kind = lookC.x * 4.0, sc = 2.5 + 5.5 * lookC.y;
  float bands = smoothstep(0.15, 0.5, sin(p.x * sc * 1.7 + seed * 9.0 + 0.8 * sin(p.y * 3.0)));
  vec2 g = p * sc * 0.8 + seed * 7.0, c = floor(g), f = fract(g) - 0.5;
  vec2 j = vec2(hash1(dot(c, vec2(12.9, 78.2))), hash1(dot(c, vec2(39.3, 11.1)))) - 0.5;
  float spots = 1.0 - smoothstep(0.22, 0.32, length(f - j * 0.4));
  float rings = smoothstep(0.1, 0.5, sin(length(p) * sc * 2.0 + seed * 5.0));
  float m = kind < 1.0 ? 0.0 : kind < 2.0 ? spots : kind < 3.0 ? bands : rings;
  return m * smoothstep(1.0, 1.35, kind);
}
`;
