import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { N_H1, N_H2, N_IN, N_OUT, PLASTIC_COUNT, WEIGHT_COUNT, Rng, atan2, cos, importLegacyVault, randomWeights, sin, tanh, think } from "../src/engine/index.ts";

const run = (w: Float32Array, x: ArrayLike<number>, learned: Float32Array | null = null) => {
  const inp = new Float32Array(N_IN), y = new Float32Array(N_OUT);
  inp.set(Array.from(x));
  think(w, 0, inp, new Float32Array(N_H1), new Float32Array(N_H2), y, learned, 0);
  return y;
};

test("deterministic maths stays close to the real functions", () => {
  for (let i = 0; i < 4000; i++) {
    const a = (i - 2000) / 150;
    assert.ok(Math.abs(sin(a) - Math.sin(a)) < 1e-6 && Math.abs(cos(a) - Math.cos(a)) < 1e-6);
    assert.ok(Math.abs(tanh(a) - Math.tanh(a)) < 2e-4, `tanh ${a}`);
    assert.ok(Math.abs(atan2(Math.sin(a), Math.cos(a)) - Math.atan2(Math.sin(a), Math.cos(a))) < 1.5e-3 || Math.abs(Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) - Math.PI) < 2e-3);
  }
});

test("brains from the original vault produce the original outputs", () => {
  const genomes = importLegacyVault(readFileSync(new URL("../legacy/evolution_vault/generation_history.json", import.meta.url), "utf8"));
  const cases: { x: number[]; y: number[] }[] = JSON.parse(readFileSync(new URL("./fixtures/legacy_golden.json", import.meta.url), "utf8"));
  assert.equal(genomes.length * 3, cases.length);
  cases.forEach((c, i) => { // input 12 (constant) stays zero here: it only feeds bite and breed
    const y = run(genomes[Math.floor(i / 3)].weights, c.x);
    assert.ok(Math.abs(y[0] - c.y[0]) < 2e-3 && Math.abs(y[1] - c.y[1]) < 2e-3, `case ${i}: ${y[0]},${y[1]} vs ${c.y}`);
  });
});

test("every input can influence behaviour, and learned adjustments change only motor outputs", () => {
  const w = randomWeights(new Rng(3)), base = new Float32Array(N_IN).fill(0.2), y0 = run(w, base);
  for (let i = 0; i < N_IN; i++) { const x = base.slice(); x[i] = 0.9; assert.ok(run(w, x).some((v, k) => Math.abs(v - y0[k]) > 1e-5), `input ${i}`); }
  const y1 = run(w, base, new Float32Array(PLASTIC_COUNT).fill(0.1));
  assert.ok([0, 1, 2].every((k) => y1[k] !== y0[k]));
  assert.deepEqual(Array.from(y1.slice(3)), Array.from(y0.slice(3)));
  assert.equal(w.length, WEIGHT_COUNT);
});
