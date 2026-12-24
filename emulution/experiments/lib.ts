import { readFileSync } from "node:fs";
import {
  LESION, PROFILE_COUNT, Rng, Sim, T, TICK, TRAIT_COUNT, decodeGene, encodeGene, randomGenome, type Climate, type Genome, type SimConfig, type WorldSpec,
} from "../src/engine/index.ts";

export const spec = (seed: string, climate: Climate = "temperate", size: WorldSpec["size"] = "medium"): WorldSpec => ({ seed, climate, size, edits: [] });
export const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
export const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2)) * (a.length / Math.max(1, a.length - 1))); };
/** 95% interval of the mean difference between paired samples, by bootstrap with a fixed seed. */
export function paired(a: number[], b: number[]) {
  const d = a.map((v, i) => v - b[i]), rng = new Rng(77), m: number[] = [];
  for (let k = 0; k < 4000; k++) { let s = 0; for (let i = 0; i < d.length; i++) s += d[rng.int(d.length)]; m.push(s / d.length); }
  m.sort((x, y) => x - y);
  return { diff: mean(d), lo: m[100], hi: m[3899], n: d.length, relative: mean(d) / (Math.abs(mean(b)) || 1) };
}
export const f = (v: number, k = 2) => v.toFixed(k);
export const verdict = (r: { lo: number; hi: number }) => (r.lo > 0 ? "higher" : r.hi < 0 ? "lower" : "no clear difference");

/** Evolves a world and returns living genomes of both kinds (as .gene text, so they can cross threads). */
export function evolve(seed: string, climate: Climate, seconds: number, config: Partial<SimConfig>, founders: string[] = [], keep = 40) {
  const sim = new Sim(spec(seed, climate), config);
  sim.populate(founders.map((g) => decodeGene(g).genome));
  sim.run(seconds);
  const pick = (pred: number) => {
    const s = Array.from(sim.active.subarray(0, sim.n)).filter((i) => sim.predator[i] === pred && sim.age[i] > 5), rng = new Rng(5), out: string[] = [];
    while (s.length && out.length < keep) out.push(encodeGene(sim.genomeOf(s.splice(rng.int(s.length), 1)[0])));
    return out;
  };
  return { seed, climate, prey: pick(0), predators: pick(1), history: sim.history, totals: sim.totals, generation: sim.maxGeneration, epoch: sim.epoch, counts: sim.counts(), bank: sim.bank.entries.map((e) => ({ gene: encodeGene(e.genome, { species: e.species, offspring: e.offspring, age: e.age, kills: e.kills }), score: e.score })) };
}

export function randomGenes(seed: number, predator: boolean, n: number): string[] {
  const rng = new Rng(seed);
  return Array.from({ length: n }, () => encodeGene(randomGenome(rng, predator)));
}

/**
 * Common-garden test: clones of each genome live in the same unfamiliar worlds, without births or deaths, and
 * their food intake per second is measured. Differences can only come from what was inherited (or learned there).
 * All bodies are given the same average traits when `sameBody` is set, which isolates the brain.
 */
export function forage(genes: string[], seed: string, o: { lesion?: number; climate?: Climate; seconds?: number; sameBody?: boolean; from?: number; density?: number; predators?: string[]; tweak?: Partial<Record<keyof typeof T, number>> } = {}): number[] {
  const { lesion = 0, climate = "temperate", seconds = 100, from = 0 } = o;
  const sim = new Sim(spec(seed, climate), { maxOrganisms: genes.length + 40, maxItems: 1100, births: false, mortality: false, rescue: false, mutation: 0 });
  for (let i = 0; i < (o.density ?? 420); i++) (sim as any).germinate(1);
  const slots = genes.map((g) => {
    const genome: Genome = decodeGene(g).genome;
    if (o.sameBody) { const body = randomGenome(new Rng(1), genome.predator).traits; for (let i = 0; i < TRAIT_COUNT; i++) if (i < T.memory) genome.traits[i] = body[i]; }
    for (const [k, v] of Object.entries(o.tweak ?? {})) genome.traits[T[k as keyof typeof T]] = v;
    const [x, y] = sim.randomLand();
    return sim.spawn(genome, x, y, 1e9, lesion);
  });
  const drain = () => { for (const s of slots) sim.energy[s] = Math.min(sim.energy[s], sim.eMax[s] * 0.6); }; // always hungry
  const before = new Float64Array(slots.length);
  for (let i = 0; i < seconds / TICK; i++) { sim.step(); if (i % 5 === 0) drain(); if (i * TICK >= from && !before[0]) slots.forEach((s, k) => (before[k] = sim.foraged[s] + 1e-9)); }
  return slots.map((s, k) => (sim.foraged[s] - before[k]) / (seconds - from));
}

/** How each genome behaves in an unfamiliar world when every body is the same: its seven-number behaviour profile. */
export function behave(genes: string[], seed: string): number[][] {
  const sim = new Sim(spec(seed), { maxOrganisms: genes.length + 8, maxItems: 1100, births: false, mortality: false, rescue: false, mutation: 0 }), body = randomGenome(new Rng(1), false).traits;
  for (let i = 0; i < 420; i++) (sim as any).germinate(1);
  const slots = genes.map((g) => { const genome = decodeGene(g).genome; for (let i = 0; i < TRAIT_COUNT; i++) genome.traits[i] = body[i]; const [x, y] = sim.randomLand(); return sim.spawn(genome, x, y, 1e9, LESION.learning); });
  const sum = genes.map(() => new Array(PROFILE_COUNT).fill(0));
  for (let i = 0; i < 1500; i++) { sim.step(); if (i % 5 === 0) for (const s of slots) sim.energy[s] = Math.min(sim.energy[s], sim.eMax[s] * 0.6); if (i > 500) slots.forEach((s, k) => { for (let q = 0; q < PROFILE_COUNT; q++) sum[k][q] += sim.profile[s * PROFILE_COUNT + q] / 999; }); }
  return sum;
}

/** Two populations differing only in `lesion` share one world with deaths and births. Returns the intact share of the living over time. */
export function compete(genes: string[], predators: string[], seed: string, climate: Climate, lesion: number, seconds: number): number[] {
  const sim = new Sim(spec(seed, climate), { maxOrganisms: 300, maxItems: 1300, rescue: false });
  for (let i = 0; i < 700; i++) (sim as any).germinate(0.8);
  genes.forEach((g, i) => { const genome = decodeGene(g).genome; for (const l of [0, lesion]) { const [x, y] = sim.randomLand(); sim.spawn(genome, x, y, -1, l); } void i; });
  for (const p of predators) { const [x, y] = sim.randomLand(); sim.spawn(decodeGene(p).genome, x, y); }
  const out: number[] = [];
  for (let k = 0; k < 6; k++) {
    sim.run(seconds / 6);
    let whole = 0, n = 0;
    for (let q = 0; q < sim.n; q++) { const s = sim.active[q]; if (!sim.predator[s]) { n++; if (!sim.lesion[s]) whole++; } }
    out.push(n ? whole / n : NaN);
  }
  return out;
}

export const loadAncestors = (): string[] => JSON.parse(readFileSync(new URL("../public/ancestors.json", import.meta.url), "utf8")).map((g: unknown) => JSON.stringify(g));
