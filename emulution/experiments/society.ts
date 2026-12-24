import { LESION, PLASTIC_COUNT, Sim, TICK, decodeGene, markerSimilarity, type Climate } from "../src/engine/index.ts";
import { spec } from "./lib.ts";
void PLASTIC_COUNT;

/** Watches a population: whom do they feed, when do they call, and do listeners turn towards calls? */
export function observe(climate: Climate, seed: string, founders: string[], seconds: number) {
  const sim = new Sim(spec(seed, climate), { maxOrganisms: 260, maxItems: 1100 });
  sim.populate(founders.map((g) => decodeGene(g).genome));
  sim.run(250);
  const start = { ...sim.totals };
  let met = 0, metN = 0, danger = 0, dangerN = 0, calm = 0, calmN = 0, orgSeconds = 0;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < seconds / TICK; i++) {
    sim.step();
    orgSeconds += sim.n * TICK;
    if (i % 7) continue;
    for (let a = 0; a < sim.n; a++) {
      const s = sim.active[a];
      let hunter = false, near = -1, nd = 1e9, cx = 0, cy = 0;
      for (let b = 0; b < sim.n; b++) {
        const o = sim.active[b];
        if (o === s) continue;
        const dx = sim.x[o] - sim.x[s], dy = sim.y[o] - sim.y[s], d = Math.hypot(dx, dy);
        if (sim.predator[o] === sim.predator[s] && d < sim.radius[s] + sim.radius[o] + 5 && d < nd) { nd = d; near = o; }
        if (!sim.predator[s] && sim.predator[o] && d < 140) hunter = true;
        if (d < sim.hearing[s] && sim.predator[o] === sim.predator[s]) { const w = (sim.callA[o] * (1 - d / sim.hearing[s])) / (d + 1e-6); cx += w * dx; cy += w * dy; }
      }
      if (near >= 0) { met += markerSimilarity(sim.marker[s], sim.marker[near]); metN++; }
      if (!sim.predator[s]) {
        const c = sim.callA[s] + sim.callB[s];
        if (hunter) { danger += c; dangerN++; } else { calm += c; calmN++; }
        if (cx || cy) { xs.push(-cx * Math.sin(sim.heading[s]) + cy * Math.cos(sim.heading[s])); ys.push(sim.turn[s]); }
      }
    }
  }
  const t = sim.totals, gift = t.sharedEnergy - start.sharedEnergy;
  return {
    climate, seed, giftRate: ((t.shares - start.shares) / orgSeconds) * 6000, kinGiven: gift ? (t.sharedKinship - start.sharedKinship) / gift : 0, kinMet: met / Math.max(1, metN),
    callDanger: danger / Math.max(1, dangerN), callCalm: calm / Math.max(1, calmN), response: corr(xs, ys),
  };
}
function corr(a: number[], b: number[]) {
  const m = (v: number[]) => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length), ma = m(a), mb = m(b);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb || 1);
}

/** A grazer population with the given abilities removed, no rescue: does it hold on? */
export function persist(climate: Climate, seed: string, genes: string[], lesion: number, seconds: number) {
  const sim = new Sim(spec(seed, climate), { maxOrganisms: 260, maxItems: 1100, rescue: false, predators: false });
  for (let i = 0; i < 700; i++) (sim as any).germinate(0.8);
  for (let k = 0; k < 3; k++) for (const g of genes) { const [x, y] = sim.randomLand(); sim.spawn(decodeGene(g).genome, x, y, -1, lesion); }
  sim.run(seconds);
  return { climate, seed, n: sim.n, generation: sim.maxGeneration };
}
void LESION;
