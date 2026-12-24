import { Sim, type SimConfig, type WorldSpec } from "../src/engine/index.ts";
export const spec = (seed = "test", over: Partial<WorldSpec> = {}): WorldSpec => ({ seed, climate: "temperate", size: "small", edits: [], ...over });
export function world(seconds: number, seed = "test", config: Partial<SimConfig> = {}, over: Partial<WorldSpec> = {}) {
  const sim = new Sim(spec(seed, over), { maxOrganisms: 160, maxItems: 700, ...config });
  sim.populate();
  sim.run(seconds);
  return sim;
}
/** Hash of everything that moves: equal only if two runs are bit-identical. */
export function fingerprint(sim: Sim): string {
  let h = 0x811c9dc5;
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  const eat = (v: number) => { f[0] = v; h = Math.imul(h ^ u[0], 0x01000193); };
  for (let k = 0; k < sim.n; k++) { const s = sim.active[k]; for (const a of [sim.id, sim.x, sim.y, sim.energy, sim.health, sim.heading, sim.marker]) eat(a[s]); }
  for (let i = 0; i < sim.itemTop; i++) eat(sim.ie[i]);
  return `${sim.n}:${sim.itemCount}:${h >>> 0}`;
}
