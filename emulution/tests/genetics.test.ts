import test from "node:test";
import assert from "node:assert/strict";
import { LAYOUT, Rng, T, TRAIT_COUNT, WEIGHT_COUNT, dnaOf, geneticDistance, markerSimilarity, parseDna, randomGenome, reproduce } from "../src/engine/index.ts";
import { world } from "./helpers.ts";

const breed = (rng: Rng, a: ReturnType<typeof randomGenome>, b: typeof a | null, scale: number) => {
  const traits = new Uint8Array(TRAIT_COUNT), weights = new Float32Array(WEIGHT_COUNT);
  const marker = reproduce(rng, a.traits, a.weights, a.marker, b?.traits ?? null, b?.weights ?? null, b?.marker ?? 0, traits, weights, scale);
  return { traits, weights, marker };
};

test("DNA and traits are two views of the same thing", () => {
  const rng = new Rng(1);
  for (let i = 0; i < 200; i++) {
    const g = randomGenome(rng, i % 2 === 0), back = parseDna(dnaOf(g.marker, g.traits));
    assert.equal(back.marker, g.marker);
    assert.deepEqual(back.traits, g.traits);
  }
  assert.throws(() => parseDna("ATGXATGC"));
});

test("without mutation a clone is exact: weights and traits are preserved", () => {
  const rng = new Rng(2), g = randomGenome(rng, false), c = breed(rng, g, null, 0);
  assert.deepEqual(c.traits, g.traits);
  assert.deepEqual(c.weights, g.weights);
  assert.equal(c.marker, g.marker);
});

test("mutation is frequent, small, and leaves most of the brain intact", () => {
  const rng = new Rng(3), g = randomGenome(rng, false);
  g.traits[T.mutability] = 110;
  let changed = 0, anyDna = 0, far = 0;
  for (let i = 0; i < 300; i++) {
    const c = breed(rng, g, null, 1);
    changed += c.weights.reduce((n, v, k) => n + (v !== g.weights[k] ? 1 : 0), 0) / WEIGHT_COUNT;
    if (dnaOf(c.marker, c.traits) !== dnaOf(g.marker, g.traits)) anyDna++;
    far = Math.max(far, geneticDistance(g.traits, g.marker, c.traits, c.marker));
  }
  assert.ok(changed / 300 > 0.02 && changed / 300 < 0.15, `share of weights changed ${changed / 300}`);
  assert.ok(anyDna > 280, "DNA must change at birth (the original never mutated it)");
  assert.ok(far < 0.12, "a child stays close to its parent");
});

test("crossover takes whole neurons from one parent or the other", () => {
  const rng = new Rng(4), a = randomGenome(rng, false), b = randomGenome(rng, false), c = breed(rng, a, b, 0);
  let fromA = 0, fromB = 0;
  for (const [start, rows, cols] of LAYOUT.blocks) for (let r = 0; r < rows; r++) {
    const s = start + r * cols, row = c.weights.slice(s, s + cols).join();
    if (row === a.weights.slice(s, s + cols).join()) fromA++;
    else if (row === b.weights.slice(s, s + cols).join()) fromB++;
    else assert.fail("a neuron was split between parents");
  }
  assert.ok(fromA > 10 && fromB > 10);
  for (let i = 0; i < TRAIT_COUNT; i++) assert.ok(c.traits[i] === a.traits[i] || c.traits[i] === b.traits[i]);
});

test("relatedness falls with descent", () => {
  assert.equal(markerSimilarity(0b1101, 0b1101), 1);
  assert.equal(markerSimilarity(0, 0xffff), 0);
  const rng = new Rng(5), g = randomGenome(rng, false);
  let t = g.traits, m = g.marker, last = 0;
  for (let i = 0; i < 60; i++) { const c = breed(rng, { ...g, traits: t, marker: m }, null, 1); t = c.traits; m = c.marker; if (i === 5) last = geneticDistance(g.traits, g.marker, t, m); }
  assert.ok(geneticDistance(g.traits, g.marker, t, m) > last);
});

test("what an organism learns is not inherited", () => {
  const sim = world(60, "inherit");
  let checked = 0;
  for (let k = 0; k < sim.n; k++) {
    const s = sim.active[k], learned = sim.learned.subarray(s * (sim.learned.length / sim.cap), (s + 1) * (sim.learned.length / sim.cap));
    if (!learned.some((v) => v !== 0)) continue;
    const g = sim.genomeOf(s), before = g.weights.slice();
    const child = sim.spawn(g, 100, 100);
    if (child < 0) break;
    const cl = sim.learned.subarray(child * (sim.learned.length / sim.cap), (child + 1) * (sim.learned.length / sim.cap));
    assert.ok(cl.every((v) => v === 0), "a newborn starts unlearned");
    assert.deepEqual(sim.genomeOf(child).weights, before);
    assert.ok(sim.mem.subarray(child * 15, child * 15 + 15).every((v) => v === 0), "a newborn has no memories");
    if (++checked > 5) break;
  }
  assert.ok(checked > 0, "some organisms had learned something");
});
