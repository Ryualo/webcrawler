import test from "node:test";
import assert from "node:assert/strict";
import { B, BIOMES, CLIMATES, World, parseWorldCode, worldCode, type Climate } from "../src/engine/index.ts";
import { spec } from "./helpers.ts";

test("the same seed gives the same terrain, another seed does not", () => {
  assert.equal(new World(spec("reef")).checksum(), new World(spec("reef")).checksum());
  assert.notEqual(new World(spec("reef")).checksum(), new World(spec("reeg")).checksum());
});
const PINNED = 3559307152;
test("terrain is pinned, so an accidental generator change cannot silently break shared seeds", () => {
  assert.equal(new World(spec("tidepool", { size: "medium" })).checksum(), PINNED);
});
test("every climate is habitable and climates differ", () => {
  const mix: Record<string, number[]> = {};
  for (const c of Object.keys(CLIMATES) as Climate[]) {
    const share = new Array(BIOMES.length).fill(0);
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const w = new World(spec(seed, { climate: c }));
      assert.ok(w.landTiles.length > 128 * 128 * 0.12, `${c}/${seed} has too little fertile ground`);
      w.biome.forEach((b) => (share[b] += 1 / (5 * 128 * 128)));
    }
    mix[c] = share;
  }
  assert.ok(mix.arid[B.DESERT] > mix.verdant[B.DESERT] + 0.1);
  assert.ok(mix.glacial[B.SNOW] > mix.temperate[B.SNOW] + 0.1);
  assert.ok(mix.verdant[B.FOREST] + mix.verdant[B.WETLAND] > mix.arid[B.FOREST] + 0.1);
  assert.ok(mix.archipelago[B.DEEP] + mix.archipelago[B.SHALLOW] > mix.temperate[B.DEEP] + mix.temperate[B.SHALLOW]);
});
test("terrain edits replay exactly from the saved spec", () => {
  const w = new World(spec("edit"));
  w.edit({ op: "raise", x: 400, y: 500, r: 160 });
  w.edit({ op: "blight", x: 900, y: 700, r: 200 });
  assert.equal(new World(JSON.parse(JSON.stringify(w.spec))).checksum(), w.checksum());
  assert.notEqual(new World(spec("edit")).checksum(), w.checksum());
});
test("world codes can be shared as text", () => {
  const s = spec("kelp-9", { climate: "verdant", size: "large" });
  assert.deepEqual(parseWorldCode(worldCode(s)), s);
  assert.equal(parseWorldCode("anything at all").seed, "anything at all");
});
