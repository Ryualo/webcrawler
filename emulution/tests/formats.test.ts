import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Rng, decodeGene, decodeWorld, encodeGene, encodeWorld, importLegacyVault, pack, randomGenome, unpack } from "../src/engine/index.ts";
import { fingerprint, world } from "./helpers.ts";

test(".gene keeps every inherited value exactly", () => {
  const g = { ...randomGenome(new Rng(6), true), generation: 41 }, { genome, meta } = decodeGene(encodeGene(g, { species: "Lumaphora velox", offspring: 5 }));
  assert.deepEqual(genome.weights, g.weights);
  assert.deepEqual(genome.traits, g.traits);
  assert.deepEqual([genome.marker, genome.predator, genome.generation, meta.species, meta.offspring], [g.marker, true, 41, "Lumaphora velox", 5]);
});
test(".gene refuses damaged, foreign and newer files with a clear reason", () => {
  const f = JSON.parse(encodeGene(randomGenome(new Rng(7), false)));
  const w = f.brain.weights as string;
  assert.throws(() => decodeGene("hello"), /not a \.gene/);
  assert.throws(() => decodeGene(JSON.stringify({ ...f, brain: { ...f.brain, weights: (w[0] === "A" ? "B" : "A") + w.slice(1) } })), /damaged/);
  assert.throws(() => decodeGene(JSON.stringify({ ...f, version: 99 })), /newer version/);
  assert.throws(() => decodeGene(JSON.stringify({ ...f, traits: { ...f.traits, size: (f.traits.size + 9) % 256 } })), /disagree/);
});
test("an imported genome keeps its traits and brain in another world", () => {
  const a = world(120, "home"), s = a.active[3], b = world(5, "away", {}, { climate: "arid" });
  const { genome } = decodeGene(encodeGene(a.genomeOf(s))), slot = b.spawn(genome, 700, 700);
  assert.deepEqual(b.genomeOf(slot).weights, a.genomeOf(s).weights);
  assert.deepEqual(b.genomeOf(slot).traits, a.genomeOf(s).traits);
  assert.equal(b.radius[slot], a.radius[s]);
});
test("a loaded world continues bit for bit like the one that was saved", async () => {
  const a = world(200, "save");
  a.edit({ op: "raise", x: 300, y: 300, r: 120 });
  const file = await pack(encodeWorld(a)), b = decodeWorld(await unpack(file));
  assert.equal(fingerprint(b), fingerprint(a));
  a.run(150); b.run(150);
  assert.equal(fingerprint(b), fingerprint(a));
  assert.deepEqual(b.totals, a.totals);
  assert.deepEqual(b.history, a.history);
  assert.equal(b.bank.entries.length, a.bank.entries.length);
});
test("a damaged world file is refused, not half-loaded", async () => {
  const bytes = encodeWorld(world(20, "crc"));
  const bad = bytes.slice();
  bad[bad.length - 999] ^= 1;
  assert.throws(() => decodeWorld(bad), /damaged/);
  assert.throws(() => decodeWorld(new Uint8Array(40)), /not an Emulution world/);
  await assert.rejects(unpack((await pack(bytes)).slice(0, 5000)), /damaged/);
});
test("the original vault imports, skips unreadable records and duplicates", () => {
  const text = readFileSync(new URL("../legacy/evolution_vault/generation_history.json", import.meta.url), "utf8"), v = JSON.parse(text);
  const all = importLegacyVault(text);
  assert.equal(all.length, 16);
  v["2"].prey.push({ w1: [[1]], dna: "ATGC" }, v["2"].prey[0]);
  assert.equal(importLegacyVault(JSON.stringify(v)).length, 16);
  assert.throws(() => importLegacyVault("{}"), /No readable genomes/);
});
