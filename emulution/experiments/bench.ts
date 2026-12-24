// Speed and memory of the engine, on this machine:  node experiments/bench.ts
// The original's figures come from tools/legacy_baseline.py on the same machine (see docs/BENCHMARKS.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { DEFAULT_CONFIG, Rng, Sim, TICK, WEIGHT_COUNT, N_H1, N_H2, N_IN, N_OUT, PLASTIC_COUNT, decodeGene, decodeWorld, encodeWorld, pack, randomGenome, think } from "../src/engine/index.ts";
import { loadAncestors, spec } from "./lib.ts";

const founders = loadAncestors().map((g) => decodeGene(g).genome), f = (v: number, d = 1) => v.toFixed(d);
/** A world held at n organisms: nobody dies, nobody is born, everything else runs. */
function crowded(n: number) {
  const s = new Sim(spec("bench", "temperate", n > 600 ? "large" : "medium"), { ...DEFAULT_CONFIG, maxOrganisms: n, maxItems: Math.min(4200, 900 + n * 2), births: false, mortality: false, rescue: false });
  while (s.n < n) { const [x, y] = s.randomLand(); s.spawn(founders[s.n % founders.length], x, y); }
  s.run(5);
  return s;
}
const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
const out: any = { cpu: cpus()[0].model, node: process.version, steps: [] };
console.log(`${out.cpu}, Node ${out.node}, one core\n\norganisms   ms per step (median)   95th   organism-updates/s   max speed   real-time load at 1x`);
for (const n of [25, 50, 100, 200, 400, 800, 1600]) {
  const s = crowded(n), t: number[] = [], until = performance.now() + 2500;
  while (performance.now() < until) { const a = performance.now(); s.step(); t.push(performance.now() - a); }
  const total = t.reduce((a, b) => a + b, 0), mean = total / t.length, m = median(t), p95 = t[Math.floor(t.length * 0.95)];
  out.steps.push({ n: s.n, mean, median: m, p95, updates: (s.n * 1000) / mean, speed: (TICK * 1000) / mean });
  console.log(`${String(s.n).padStart(9)}   ${f(m, 3).padStart(20)}   ${f(p95, 2).padStart(4)}   ${Math.round((s.n * 1000) / mean).toLocaleString("en").padStart(18)}   ${`${Math.round((TICK * 1000) / mean)}x`.padStart(9)}   ${f(mean / (TICK * 1000) * 100, 2).padStart(8)}%`);
}
{ // one thought
  const g = randomGenome(new Rng(1), false), inp = new Float32Array(N_IN).fill(0.3), h1 = new Float32Array(N_H1), h2 = new Float32Array(N_H2), o = new Float32Array(N_OUT), learned = new Float32Array(PLASTIC_COUNT);
  const run = (times: number) => { for (let i = 0; i < times; i++) think(g.weights, 0, inp, h1, h2, o, learned, 0); };
  run(2e4);
  const t = performance.now();
  run(2e5);
  out.thinkUs = (performance.now() - t) / 200;
  console.log(`\none brain evaluation: ${f(out.thinkUs, 2)} µs (${WEIGHT_COUNT} weights)`);
}
{ // memory of a full world and size of its save
  (globalThis as any).gc?.();
  const s = crowded(400);
  const bufs = Object.values(s).filter((v): v is Float32Array => ArrayBuffer.isView(v)).reduce((a, v) => a + v.byteLength, 0);
  const t0 = performance.now(), raw = encodeWorld(s), t1 = performance.now(), zip = await pack(raw), t2 = performance.now();
  decodeWorld(raw);
  const t3 = performance.now();
  Object.assign(out, { arraysMB: bufs / 1e6, saveMB: zip.length / 1e6, rawMB: raw.length / 1e6, encodeMs: t1 - t0, packMs: t2 - t1, decodeMs: t3 - t2 });
  console.log(`400 organisms: ${f(bufs / 1e6)} MB of arrays; save ${f(raw.length / 1e6, 2)} MB, ${f(zip.length / 1e6, 2)} MB compressed; encode ${f(t1 - t0)} ms, compress ${f(t2 - t1)} ms, open ${f(t3 - t2)} ms`);
}
{ // does memory grow over a long run?
  const s = new Sim(spec("leak", "temperate", "medium"), { maxOrganisms: 300 });
  s.populate(founders);
  const heap = () => { (globalThis as any).gc?.(); return process.memoryUsage().heapUsed / 1e6; };
  s.run(300); const a = heap(); s.run(3000); const b = heap();
  Object.assign(out, { heapStart: a, heapEnd: b, gc: !!(globalThis as any).gc, longGenerations: s.maxGeneration });
  console.log(`heap after 5 min of world time ${f(a)} MB, after 55 min ${f(b)} MB${(globalThis as any).gc ? "" : " (run with --expose-gc for exact figures)"}`);
}
mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
writeFileSync(new URL("./results/bench.json", import.meta.url), JSON.stringify(out, null, 1));
