// Breeds the starter genomes shipped in public/ancestors.json: nothing in them is hand-written. Islands of random
// founders evolve in different climates; survivors are mixed and evolve further. Usage: node experiments/evolve-ancestors.ts [rounds]
import { writeFileSync } from "node:fs";
import { parallel } from "./pool.ts";
import { f, loadAncestors, mean } from "./lib.ts";
import type { Climate } from "../src/engine/index.ts";

const LIB = new URL("./lib.ts", import.meta.url).href;
const rounds = Number(process.argv[2] ?? 3), seconds = Number(process.argv[3] ?? 900);
const islands: Climate[] = ["temperate", "archipelago", "volcanic", "verdant", "arid", "glacial", "temperate", "volcanic"];
// "--continue" starts from the current ancestors instead of random founders
let pools: string[][] = islands.map(() => (process.argv.includes("--continue") ? loadAncestors() : []));
const config = { maxOrganisms: 260, maxItems: 1100 };
let last: any[] = [];
for (let r = 0; r < rounds; r++) {
  last = await parallel<any>(LIB, islands.map((c, i) => ({ fn: "evolve", args: [`isle-${i}-${r}`, c, seconds, config, pools[i], 30] })));
  // migration: each island keeps most of its own and receives some from its neighbours
  pools = last.map((x, i) => { const n = last[(i + 1) % last.length]; const mix = (k: "prey" | "predators") => [...x[k].slice(0, 22), ...n[k].slice(0, 8)]; return [...mix("prey"), ...mix("predators")]; });
  console.log(`round ${r}:`, last.map((x) => `${x.climate} g${x.generation} ${x.counts.prey}/${x.counts.predators} imm${x.totals.immigrants}`).join(" | "));
}
const kinds = (["prey", "predators"] as const).map((k) => {
  // rank by food intake in a standard test, then keep the best few of each island so that variety survives
  return last.map((x) => x[k] as string[]);
});
const scores = await parallel<number[]>(LIB, kinds[0].flatMap((g) => ["t1", "t2"].map((s) => ({ fn: "forage", args: [g, s, { seconds: 60 }] }))));
const chosen: string[] = [];
kinds[0].forEach((g, i) => { const m = g.map((_, k) => mean([scores[i * 2][k], scores[i * 2 + 1][k]])); console.log(islands[i], "prey intake/s", f(mean(m))); [...m.keys()].sort((a, b) => m[b] - m[a]).slice(0, 3).forEach((k) => chosen.push(g[k])); });
last.forEach((x) => { const b = x.bank.filter((e: any) => JSON.parse(e.gene).kind === "predator").sort((a: any, c: any) => c.score - a.score).slice(0, 2); chosen.push(...b.map((e: any) => e.gene)); });
const out = chosen.map((g) => { const o = JSON.parse(g); o.origin.world = "ancestors"; return o; });
writeFileSync(new URL("../public/ancestors.json", import.meta.url), JSON.stringify(out));
console.log(`${out.length} ancestors written`);
