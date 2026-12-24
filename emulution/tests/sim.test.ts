import test from "node:test";
import assert from "node:assert/strict";
import { LESION, PERSONALITIES, PLANT, Rng, Sim, T, classifyPersonality, PROFILE_COUNT, ProfileStats, randomGenome } from "../src/engine/index.ts";
import { fingerprint, spec, world } from "./helpers.ts";

test("the same seed gives the same history", () => {
  assert.equal(fingerprint(world(90)), fingerprint(world(90)));
  assert.notEqual(fingerprint(world(90)), fingerprint(world(90, "other")));
});

test("populations persist for many generations without corrupt state", () => {
  const sim = world(700, "stable");
  const { prey } = sim.counts();
  assert.ok(prey > 5, `prey ${prey}`);
  assert.ok(sim.maxGeneration >= 8, `generation ${sim.maxGeneration}`);
  assert.ok(sim.n <= sim.cap && sim.itemCount <= sim.config.maxItems);
  for (let k = 0; k < sim.n; k++) {
    const s = sim.active[k];
    for (const a of [sim.x, sim.y, sim.vx, sim.vy, sim.energy, sim.health, sim.heading]) assert.ok(Number.isFinite(a[s]));
    assert.ok(sim.energy[s] <= sim.eMax[s] + 1e-3 && sim.x[s] >= 0 && sim.x[s] <= sim.world.size);
  }
  const counted = [...sim.species.values()].reduce((n, q) => n + q.count, 0);
  assert.equal(counted, sim.n, "species counts match the living");
  assert.ok(sim.totals.births > 0 && sim.totals.deaths > 0);
});

test("a collapsed group is recorded as an extinction and reseeded from bank and fresh genomes", () => {
  const sim = world(20, "collapse", { predators: false });
  for (let k = 0; k < sim.n; k++) sim.energy[sim.active[k]] = -500;
  const era = sim.epoch;
  sim.run(3);
  assert.equal(sim.epoch, era + 1);
  assert.ok(sim.n > 10);
  assert.ok(sim.events.some((e) => e.type === "extinction"));
});

test("an organism remembers where it ate, and a mind without memory does not", () => {
  const sim = new Sim(spec("memory"), { maxOrganisms: 8, maxItems: 50, mortality: false, births: false, rescue: false });
  const g = randomGenome(new Rng(8), false);
  g.traits[T.memory] = 220;
  const [x, y] = [800, 800];
  const a = sim.spawn(g, x, y), b = sim.spawn({ ...g, traits: g.traits.slice() }, x + 60, y, -1, LESION.memory);
  sim.energy[a] = sim.energy[b] = 20;
  sim.addItem(PLANT, x, y, 20);
  sim.run(1);
  assert.ok(sim.mem[a * 15 + 2] > 0.2, "food site stored");
  sim.watch.id = sim.id[a];
  for (let i = 0; i < sim.itemTop; i++) if (sim.iType[i]) sim.removeItem(i);
  sim.x[a] = x + 300; sim.y[a] = y; sim.heading[a] = 3.14159; sim.vx[a] = sim.vy[a] = 0; // facing the remembered place
  sim.step(); sim.step();
  assert.ok(sim.watch.inputs[31] > 0.2, `food memory points ahead: ${sim.watch.inputs[31]}`);
  sim.watch.id = sim.id[b];
  sim.step(); sim.step();
  assert.equal(sim.watch.inputs[31], 0);
});

test("reward shapes behaviour within one life, and only with learning enabled", () => {
  // Operant conditioning: left turns are rewarded and right turns punished. The control is the same mind,
  // in the same world, without learning. (Comparing with the start of life instead would miss most of the
  // effect, because much of it happens in the first seconds.) Three worlds, so no one spot decides.
  const mean = (a: number[]) => a.reduce((n, v) => n + v, 0) / a.length;
  const ends = (lesion: number) => ["one", "two", "three"].flatMap((w) => Array.from({ length: 10 }, (_, seed) => {
    const sim = new Sim(spec(w), { maxOrganisms: 4, maxItems: 4, mortality: false, births: false, rescue: false });
    const g = randomGenome(new Rng(100 + seed), false);
    g.traits[T.plasticity] = 255; g.traits[T.curiosity] = 255;
    const s = sim.spawn(g, 800, 800, -1, lesion), turned: number[] = [];
    for (let i = 0; i < 2400; i++) { sim.step(); if (i % 2) { sim.reward[s] = sim.turn[s] > 0 ? 0.25 : -0.25; if (i > 1800) turned.push(sim.turn[s]); } }
    return mean(turned);
  }));
  const on = ends(0), off = ends(LESION.learning), left = (a: number[]) => a.filter((v) => v > 0.3).length, d = on.map((v, i) => v - off[i]);
  const t = mean(d) / (Math.sqrt(mean(d.map((v) => (v - mean(d)) ** 2))) / Math.sqrt(d.length));
  assert.ok(mean(d) > 0.25 && t > 3, `difference ${mean(d).toFixed(2)}, t ${t.toFixed(1)}`);
  assert.ok(left(on) >= 22 && left(on) > left(off), `turning left: ${left(on)} of 30 with learning, ${left(off)} without`);
});

test("elite and apex need the original thresholds, offspring, and a top score", () => {
  const sim = world(5, "rank", { predators: false });
  sim.bank.recent[0] = Array.from({ length: 200 }, (_, i) => i / 4);
  const [a, b, c] = sim.active;
  sim.age[a] = 100; sim.offspring[a] = 8;
  sim.age[b] = 100; sim.offspring[b] = 0;
  sim.age[c] = 10; sim.offspring[c] = 8;
  for (const s of [a, b, c]) { sim.energy[s] = sim.eMax[s]; sim.config.births = false; }
  sim.run(1.1);
  assert.equal(sim.rank[a], 2);
  assert.equal(sim.rank[b], 0, "no offspring, no rank");
  assert.equal(sim.rank[c], 0, "too young");
});

test("all 22 original personalities can occur", () => {
  const rng = new Rng(9), stats = new ProfileStats(), seen = new Set<number>(), p = new Float32Array(PROFILE_COUNT);
  for (let i = 0; i < 6000; i++) { for (let k = 0; k < PROFILE_COUNT; k++) p[k] = rng.gauss() * 0.15; seen.add(classifyPersonality(i % 2 === 0, p, 0, stats)); }
  assert.equal(seen.size, PERSONALITIES.length);
});
