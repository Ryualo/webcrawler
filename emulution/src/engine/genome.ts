// The inherited part of an organism. Nothing learned in a lifetime is ever written here.
import { Rng, clamp } from "./math.ts";
import { BRAIN_VERSION, WEIGHT_COUNT, LAYOUT } from "./brain.ts";

export const GENOME_VERSION = 2; // version 1 is the original project's {w1,w2,w3,dna} record

/** Every inherited trait. Each is one byte (0-255) and four letters of DNA. Append only: files refer to them by name. */
export const TRAITS = [
  // body
  "size", "membrane", "elongation", "lobes", "flagella", "feelers", "spikes", "jaw",
  // surface
  "hue", "tone", "pattern", "patternScale",
  // senses
  "sight", "field", "smell", "hearing",
  // physiology
  "tempo", "climate", "aquatic", "brood", "patience",
  // mind
  "memory", "plasticity", "curiosity", "appetite", "aversion",
  // evolution
  "mutability", "outcross",
] as const;
export type TraitName = (typeof TRAITS)[number];
export const TRAIT_COUNT = TRAITS.length;
export const T = Object.fromEntries(TRAITS.map((n, i) => [n, i])) as Record<TraitName, number>;

export const MARKER_LENGTH = 8; // the original 8-letter DNA lives on as the lineage marker
export const DNA_LENGTH = MARKER_LENGTH + TRAIT_COUNT * 4;
const LETTERS = "ATGC";

export interface Genome {
  predator: boolean;
  /** 8 two-bit letters: neutral, slowly mutating, used by organisms to smell relatedness. */
  marker: number;
  traits: Uint8Array;
  weights: Float32Array;
  /** Generation depth: 0 for founders. */
  generation: number;
  lineage: number;
  species: number;
  /** True when seeded from the gene bank, as in the original "elite dynasty". */
  dynasty: boolean;
}

export function dnaOf(marker: number, traits: Uint8Array): string {
  let s = "";
  for (let i = 0; i < MARKER_LENGTH; i++) s += LETTERS[(marker >>> (i * 2)) & 3];
  for (let i = 0; i < TRAIT_COUNT; i++) for (let k = 3; k >= 0; k--) s += LETTERS[(traits[i] >>> (k * 2)) & 3];
  return s;
}

/** Reads DNA back into a marker and traits. The original 8-letter codes are accepted (traits = null). */
export function parseDna(dna: string): { marker: number; traits: Uint8Array | null } {
  if (!/^[ATGC]+$/.test(dna) || dna.length < MARKER_LENGTH) throw new Error("DNA may only contain A, T, G and C");
  let marker = 0;
  for (let i = 0; i < MARKER_LENGTH; i++) marker |= LETTERS.indexOf(dna[i]) << (i * 2);
  if (dna.length === MARKER_LENGTH) return { marker, traits: null };
  const n = (dna.length - MARKER_LENGTH) / 4;
  if (!Number.isInteger(n)) throw new Error("DNA has an incomplete gene");
  const traits = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v = (v << 2) | LETTERS.indexOf(dna[MARKER_LENGTH + i * 4 + k]);
    traits[i] = v;
  }
  return { marker, traits };
}

/** 1 = identical marker, 0 = no letter in common. */
export function markerSimilarity(a: number, b: number): number {
  let x = a ^ b;
  x = (x | (x >>> 1)) & 0x5555;
  x = (x & 0x3333) + ((x >>> 2) & 0x3333);
  x = (x + (x >>> 4)) & 0x0f0f;
  return 1 - ((x + (x >>> 8)) & 15) / MARKER_LENGTH;
}

/** Genetic distance used to tell species apart: 0 identical, about 0.33 for unrelated random genomes. */
export function geneticDistance(aT: ArrayLike<number>, aM: number, bT: ArrayLike<number>, bM: number): number {
  let d = 0;
  for (let i = 0; i < TRAIT_COUNT; i++) d += Math.abs(aT[i] - bT[i]);
  return (0.8 * d) / (255 * TRAIT_COUNT) + 0.2 * (1 - markerSimilarity(aM, bM)) * 0.5;
}

/** Founders start near a plain, middling body so that every specialisation has to evolve. */
export function randomTraits(rng: Rng, predator: boolean): Uint8Array {
  const t = new Uint8Array(TRAIT_COUNT);
  const mid = (m: number, s: number) => clamp(Math.round(m + rng.gauss() * s), 0, 255);
  for (let i = 0; i < TRAIT_COUNT; i++) t[i] = mid(100, 34);
  t[T.hue] = predator ? mid(8, 14) : mid(95, 26);
  for (const k of ["spikes", "flagella", "feelers", "elongation"] as const) t[T[k]] = mid(45, 28);
  t[T.jaw] = predator ? mid(135, 26) : mid(35, 22);
  t[T.memory] = mid(60, 40);
  t[T.plasticity] = mid(60, 40);
  t[T.outcross] = mid(110, 60);
  return t;
}

/** Same initial scale as the original brain (normal, sd 0.5); direct reflex links start weak and sparse. */
export function randomWeights(rng: Rng): Float32Array {
  const w = new Float32Array(WEIGHT_COUNT);
  for (let i = 0; i < LAYOUT.skip; i++) w[i] = rng.gauss() * 0.5;
  for (let i = LAYOUT.skip; i < WEIGHT_COUNT; i++) w[i] = rng.next() < 0.3 ? rng.gauss() * 0.4 : 0;
  return w;
}

export function randomGenome(rng: Rng, predator: boolean): Genome {
  return {
    predator, marker: rng.int(65536), traits: randomTraits(rng, predator), weights: randomWeights(rng),
    generation: 0, lineage: 0, species: 0, dynasty: false,
  };
}

/** mutability gene 0..255 -> multiplier 0.25..2 on every rate below. */
export const mutationScale = (traits: Uint8Array) => 0.25 + (traits[T.mutability] / 255) * 1.75;

/**
 * Writes a mutated copy of `parents` into (outT, outW) and returns the child's marker.
 * With two parents, traits cross over one by one and brains cross over a whole neuron at a time
 * (all of a neuron's incoming weights come from one parent), so working circuits survive mixing.
 */
export function reproduce(
  rng: Rng, aT: Uint8Array, aW: Float32Array, aM: number,
  bT: Uint8Array | null, bW: Float32Array | null, bM: number,
  outT: Uint8Array, outW: Float32Array, scale = 1,
): number {
  let marker = aM;
  if (bT && bW) {
    for (let i = 0; i < TRAIT_COUNT; i++) outT[i] = rng.next() < 0.5 ? aT[i] : bT[i];
    for (const [start, rows, cols] of LAYOUT.blocks)
      for (let r = 0; r < rows; r++) {
        const src = rng.next() < 0.5 ? aW : bW, o = start + r * cols;
        for (let c = 0; c < cols; c++) outW[o + c] = src[o + c];
      }
    marker = 0;
    for (let i = 0; i < MARKER_LENGTH; i++) marker |= (rng.next() < 0.5 ? aM : bM) & (3 << (i * 2));
  } else {
    outT.set(aT);
    outW.set(aW);
  }
  const m = mutationScale(outT) * scale;
  if (m <= 0) return marker;
  for (let i = 0; i < TRAIT_COUNT; i++) {
    if (rng.next() < 0.18 * m) outT[i] = clamp(Math.round(outT[i] + rng.gauss() * 18), 0, 255); // creep
    if (rng.next() < 0.004 * m) outT[i] ^= (1 + rng.int(3)) << (rng.int(4) * 2); // one DNA letter substituted
  }
  // Half the births make a few larger changes, half make many tiny ones.
  const coarse = rng.next() < 0.5;
  const rate = (coarse ? 0.015 : 0.12) * m, sd = coarse ? 0.45 : 0.09;
  for (let i = nextHit(rng, rate); i < WEIGHT_COUNT; i += 1 + nextHit(rng, rate))
    // The slight pull to zero stops the original's runaway weight growth under pure drift.
    outW[i] = clamp(outW[i] * 0.99 + rng.gauss() * sd, -4, 4);
  for (let i = 0; i < MARKER_LENGTH; i++)
    if (rng.next() < 0.01 * m) marker ^= (1 + rng.int(3)) << (i * 2);
  return marker;
}

/** Gap to the next mutated weight, so unmutated weights cost nothing. Uniform on [0, 2/rate): mean 1/rate. */
function nextHit(rng: Rng, rate: number): number {
  return Math.floor((rng.next() * 2) / Math.min(1, rate));
}

export function describeGenome(g: Genome) {
  return { version: GENOME_VERSION, brain: BRAIN_VERSION, dna: dnaOf(g.marker, g.traits) };
}
