// The validation experiments behind docs/EXPERIMENTS.md. Every one has a control and fixed seeds.
//   node experiments/run.ts [name ...]     names: evolve ablation learning environments strategies society compete simple stability light
// Results are written to experiments/results/<name>.json. A 95% interval that excludes 0 counts as an effect.
import { mkdirSync, writeFileSync } from "node:fs";
import { parallel } from "./pool.ts";
import { f, loadAncestors, mean, paired, randomGenes, sd, verdict } from "./lib.ts";
import { LESION, PROFILE, TRAITS, type Climate } from "../src/engine/index.ts";

const LIB = new URL("./lib.ts", import.meta.url).href;
const run = <R = any>(jobs: { fn: string; args: unknown[] }[]) => parallel<R>(LIB, jobs);
const ci = (r: ReturnType<typeof paired>) => `${r.diff >= 0 ? "+" : ""}${f(r.diff, 3)} [${f(r.lo, 3)}, ${f(r.hi, 3)}] (${r.relative >= 0 ? "+" : ""}${f(r.relative * 100, 0)}%) ${verdict(r)}`;
const save = (name: string, data: unknown) => { mkdirSync(new URL("./results/", import.meta.url), { recursive: true }); writeFileSync(new URL(`./results/${name}.json`, import.meta.url), JSON.stringify(data, null, 1)); };
const CONFIG = { maxOrganisms: 260, maxItems: 1100 };
const ANC = () => { const a = loadAncestors(); return { prey: a.filter((g) => JSON.parse(g).kind === "prey"), predators: a.filter((g) => JSON.parse(g).kind === "predator") }; };

const all: Record<string, () => Promise<void>> = {
  // Does selection, and not mere mutation, improve behaviour? Same founders, same birth process; in the control the parent is drawn at random.
  async evolve() {
    const seeds = ["e1", "e2", "e3", "e4", "e5", "e6"], cfg = { ...CONFIG, predators: false };
    const pops = await run(seeds.flatMap((s) => [{ fn: "evolve", args: [s, "temperate", 900, cfg] }, { fn: "evolve", args: [s, "temperate", 900, { ...cfg, selection: false }] }]));
    const groups = seeds.flatMap((_, i) => [randomGenes(i + 1, false, 40), pops[i * 2].prey, pops[i * 2 + 1].prey]);
    const test = async (sameBody: boolean) => {
      const r = await run<number[]>(groups.map((g, i) => ({ fn: "forage", args: [g, `garden-${Math.floor(i / 3)}`, { sameBody }] })));
      const by = (k: number) => seeds.map((_, i) => mean(r[i * 3 + k]));
      return { founders: by(0), selected: by(1), drift: by(2) };
    };
    for (const sameBody of [false, true]) {
      const r = await test(sameBody);
      console.log(`${sameBody ? "brains only (identical bodies)" : "whole organism"}: food/s founders ${f(mean(r.founders))}, drift ${f(mean(r.drift))}, selected ${f(mean(r.selected))}`);
      console.log("   selected vs founders", ci(paired(r.selected, r.founders)), "\n   selected vs drift   ", ci(paired(r.selected, r.drift)), "\n   drift vs founders   ", ci(paired(r.drift, r.founders)));
      save(`evolve-${sameBody ? "brain" : "whole"}`, r);
    }
    console.log("   generations", pops.map((p) => p.generation).join(" "));
  },

  // What does each ability contribute to evolved organisms? Same genomes, same worlds, one ability removed.
  async ablation() {
    const { prey } = ANC(), seeds = Array.from({ length: 24 }, (_, i) => `a${i + 1}`), out: any = {};
    for (const [label, opt] of [["dense food", { density: 420 }], ["sparse food", { density: 90 }]] as const) {
      const cases = { intact: 0, ...LESION };
      const r = await run<number[]>(Object.values(cases).flatMap((lesion) => seeds.map((s) => ({ fn: "forage", args: [prey, s, { ...opt, lesion, seconds: 120 }] }))));
      const per = (k: number) => seeds.map((_, i) => mean(r[k * seeds.length + i]));
      console.log(`${label}: intact ${f(mean(per(0)))} food/s`);
      Object.keys(cases).forEach((name, k) => { if (k) { const d = paired(per(k), per(0)); console.log(`   without ${name.padEnd(9)} ${ci(d)}`); out[`${label}/${name}`] = d; } });
    }
    save("ablation", out);
  },

  // Does lifetime learning help, and whom? Identical genomes with learning on and off; intake measured after a learning period.
  async learning() {
    const seeds = Array.from({ length: 48 }, (_, i) => `l${i}`), tweak = { plasticity: 200, curiosity: 150 }, out: any = {};
    for (const [who, genes] of [["naive founders", randomGenes(11, false, 40)], ["evolved ancestors", ANC().prey]] as const) {
      const job = (lesion: number) => seeds.map((s) => ({ fn: "forage", args: [genes, s, { lesion, tweak, seconds: 220, from: 100, sameBody: true }] }));
      const r = await run<number[]>([...job(0), ...job(LESION.learning)]);
      const on = seeds.map((_, i) => mean(r[i])), off = seeds.map((_, i) => mean(r[i + seeds.length]));
      out[who] = paired(on, off);
      console.log(`${who}: learning ${f(mean(on))} vs none ${f(mean(off))} food/s  ${ci(out[who])}`);
    }
    save("learning", out);
  },

  // Do different environments produce different organisms? Same founders, three replicates per climate; compare spread between and within climates.
  async environments() {
    const climates: Climate[] = ["temperate", "archipelago", "arid", "glacial", "verdant", "volcanic"], reps = [1, 2, 3], founders = loadAncestors();
    const r = await run(climates.flatMap((c) => reps.map((k) => ({ fn: "evolve", args: [`env-${k}`, c, 900, CONFIG, founders, 1] }))));
    const end = (x: any) => { const h = x.history.slice(-12); return TRAITS.map((_, i) => mean(h.map((p: any) => p.traits.prey[i]))); };
    const rows = climates.map((_, i) => reps.map((_, k) => end(r[i * 3 + k])));
    const stats = TRAITS.map((t, i) => {
      const g = rows.map((q) => mean(q.map((v) => v[i]))), within = mean(rows.map((q) => sd(q.map((v) => v[i])) ** 2)), between = sd(g) ** 2 * reps.length;
      return { t, F: between / Math.max(within, 1), g };
    }).sort((a, b) => b.F - a.F);
    console.log("trait          F(5,12)  " + climates.map((c) => c.slice(0, 9).padStart(10)).join(""));
    for (const s of stats.slice(0, 9)) console.log(`${s.t.padEnd(14)} ${f(s.F, 1).padStart(6)}  ${s.g.map((v) => f(v, 0).padStart(10)).join("")}`);
    console.log(`traits differing at p<0.05 (F>3.11): ${stats.filter((s) => s.F > 3.11).length} of ${TRAITS.length} (about ${f(TRAITS.length * 0.05, 1)} expected by chance)`);
    console.log("hunters per grazer: " + climates.map((c, i) => `${c} ${f(mean(reps.map((_, k) => mean(r[i * 3 + k].history.slice(-30).map((p: any) => p.predators / Math.max(1, p.prey))))))}`).join(", "));
    save("environments", { climates, stats });
  },

  // Do lineages hold different, inherited strategies? Same body for everyone, two unfamiliar worlds, learning off.
  async strategies() {
    const climates: Climate[] = ["temperate", "archipelago", "arid", "glacial", "verdant", "volcanic"], reps = [1, 2, 3], founders = loadAncestors();
    const pops = await run(climates.flatMap((c) => reps.map((k) => ({ fn: "evolve", args: [`str-${k}`, c, 700, CONFIG, founders, 30] }))));
    const r = await run<number[][]>(pops.flatMap((p) => ["x", "y"].map((w) => ({ fn: "behave", args: [p.prey, `strategy-${w}`] }))));
    const corr = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); return mean(a.map((v, i) => (v - ma) * (b[i] - mb))) / Math.sqrt(mean(a.map((v) => (v - ma) ** 2)) * mean(b.map((v) => (v - mb) ** 2)) || 1); };
    const out: any = {};
    console.log("behaviour      same genome in two worlds   same, shuffled   F between climates (5,12)");
    PROFILE.forEach((name, q) => {
      const x = pops.flatMap((_, i) => r[i * 2].map((v) => v[q])), y = pops.flatMap((_, i) => r[i * 2 + 1].map((v) => v[q])), shuffled = y.map((_, i) => y[(i * 7 + 13) % y.length]);
      const unit = pops.map((_, i) => mean([...r[i * 2], ...r[i * 2 + 1]].map((v) => v[q]))), rows = climates.map((_, c) => reps.map((_, k) => unit[c * 3 + k]));
      const F = (sd(rows.map(mean)) ** 2 * 3) / Math.max(1e-9, mean(rows.map((v) => sd(v) ** 2)));
      out[name] = { repeatability: corr(x, y), chance: corr(x, shuffled), F, n: x.length };
      console.log(`${name.padEnd(14)} r = ${f(out[name].repeatability).padStart(5)}                   ${f(out[name].chance).padStart(5)}            ${f(F, 1)}`);
    });
    save("strategies", out);
  },

  // What does thinking half as often cost, and what does it save?
  async light() {
    const seeds = ["q1", "q2", "q3", "q4"], founders = loadAncestors(), go = (thinkEvery: number) => seeds.map((s) => ({ fn: "evolve", args: [s, "temperate", 900, { maxOrganisms: 400, thinkEvery }, founders, 1] }));
    const r = await run([...go(2), ...go(4)]), at = (k: number) => mean(r.slice(k * 4, k * 4 + 4).flatMap((x) => x.history.slice(-40).map((p: any) => p.prey + p.predators)));
    console.log(`living organisms, thinking 5 times a second: ${f(at(0), 0)}; 2.5 times a second: ${f(at(1), 0)}; extinctions ${r.map((x) => x.epoch - 1).join(" ")}`);
    save("light", { standard: at(0), light: at(1) });
  },

  // Is sharing directed at relatives, and do calls carry information? Compared with what chance contact would give.
  async society() {
    const founders = loadAncestors();
    const r = await parallel<any>(new URL("./society.ts", import.meta.url).href, ["temperate", "verdant", "arid", "volcanic"].flatMap((c) => ["s1", "s2", "s3", "s4", "s5"].map((s) => ({ fn: "observe", args: [c, s, founders, 500] }))));
    for (const x of r) console.log(`${x.climate.padEnd(10)} ${x.seed}: gifts/min per 100 ${f(x.giftRate, 1).padStart(6)} | kinship given ${f(x.kinGiven)} vs met ${f(x.kinMet)} | call A: danger ${f(x.callDanger)} calm ${f(x.callCalm)} | turn response to calls r=${f(x.response, 2)}`);
    const d = paired(r.map((x) => x.kinGiven), r.map((x) => x.kinMet));
    console.log("kinship of receivers vs those met:", ci(d));
    console.log("calling near hunters vs calm:", ci(paired(r.map((x) => x.callDanger), r.map((x) => x.callCalm))));
    save("society", r);
  },

  // Head to head: half the population lacks one ability, everything else equal. Final share above 0.5 means the ability pays for itself.
  async compete() {
    const { prey, predators } = ANC(), seeds = Array.from({ length: 20 }, (_, i) => `c${i + 1}`), names = ["memory", "learning", "sharing", "hearing", "hidden"] as const, out: any = {};
    const r = await run<number[]>(names.flatMap((n) => seeds.map((s, i) => ({ fn: "compete", args: [[...prey, ...prey], predators, s, i % 2 ? "arid" : "temperate", LESION[n], 360] }))));
    names.forEach((n, k) => {
      const share = seeds.map((_, i) => r[k * seeds.length + i].at(-1)!).map((v) => (Number.isFinite(v) ? v : 0.5)), d = paired(share, share.map(() => 0.5));
      out[n] = { share, ...d };
      console.log(`with ${n.padEnd(9)} share ${share.map((v) => f(v)).join(" ")}  mean ${f(mean(share))}  ${verdict(d)} than 0.5`);
    });
    save("compete", out);
  },

  // Can simple organisms persist? Populations with hidden layers disabled, alone in each climate.
  async simple() {
    const { prey } = ANC(), climates: Climate[] = ["temperate", "verdant", "arid", "glacial"];
    const r = await parallel<any>(new URL("./society.ts", import.meta.url).href, climates.flatMap((c) => ["p1", "p2"].map((s) => ({ fn: "persist", args: [c, s, prey, LESION.hidden | LESION.memory | LESION.learning, 600] }))));
    for (const x of r) console.log(`${x.climate.padEnd(10)} ${x.seed}: reflex-only population after 10 min: ${x.n} alive, generation ${x.generation}`);
    save("simple", r);
  },

  // Long run: does the ecosystem stay alive and diverse?
  async stability() {
    const r = await run([..."abcd"].map((s, i) => ({ fn: "evolve", args: [`long-${s}`, (["temperate", "archipelago", "arid", "volcanic"] as const)[i], 3000, CONFIG, loadAncestors(), 1] })));
    for (const x of r) {
      const h = x.history, pop = h.map((p: any) => p.prey);
      console.log(`${x.climate.padEnd(12)} gen ${x.generation} grazers ${Math.min(...pop)}-${Math.max(...pop)} (mean ${f(mean(pop), 0)}), hunters mean ${f(mean(h.map((p: any) => p.predators)), 0)}, diversity start ${f(h[2].diversity, 3)} end ${f(mean(h.slice(-10).map((p: any) => p.diversity)), 3)}, extinctions ${x.epoch - 1}, immigrants ${x.totals.immigrants} of ${x.totals.births} births`);
    }
    save("stability", r.map((x) => ({ climate: x.climate, generation: x.generation, epoch: x.epoch, totals: x.totals, history: x.history.map((p: any) => ({ t: p.t, prey: p.prey, predators: p.predators, diversity: p.diversity, species: p.species })) })));
  },
};
const names = process.argv.slice(2);
for (const n of names.length ? names : Object.keys(all)) { const t = performance.now(); console.log(`\n== ${n}`); await all[n](); console.log(`   (${f((performance.now() - t) / 1000, 0)} s)`); }
