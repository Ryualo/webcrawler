// Successor of the original "elite dynasty" vault: the best genomes of every era, kept for reseeding.
// Two faults of the original are gone: a group that dies out is still represented (entries are made at
// death, not at the end of a round), and one lineage cannot fill the bank.
import type { Genome } from "./genome.ts";
import type { Rng } from "./math.ts";
import type { Sim } from "./sim.ts";

export interface BankEntry { genome: Genome; score: number; species: string; at: number; offspring: number; age: number; kills: number }
const PER_KIND = 24, PER_SPECIES = 4, WINDOW = 256;

export class GeneBank {
  entries: BankEntry[] = [];
  /** Scores of the last lives of each kind: prey, predators. */
  recent: number[][] = [[], []];
  private sorted: (number[] | null)[] = [null, null];

  offer(sim: Sim, s: number) {
    const pred = !!sim.predator[s], kind = pred ? 1 : 0, score = sim.score(s);
    if (!sim.alive[s]) {
      const r = this.recent[kind];
      r.push(score);
      if (r.length > WINDOW) r.shift();
      this.sorted[kind] = null;
    }
    if (sim.offspring[s] < 1) return;
    const mine = this.entries.filter((e) => e.genome.predator === pred);
    const worst = (list: BankEntry[]) => list.reduce((a, b) => (b.score < a.score ? b : a));
    const kin = mine.filter((e) => e.genome.species === sim.speciesOf[s]);
    let drop: BankEntry | null = null;
    if (kin.length >= PER_SPECIES) drop = worst(kin);
    else if (mine.length >= PER_KIND) drop = worst(mine);
    if (drop && drop.score >= score) return;
    if (drop) this.entries.splice(this.entries.indexOf(drop), 1);
    this.entries.push({
      genome: sim.genomeOf(s), score, species: sim.species.get(sim.speciesOf[s])?.name ?? "Unknown", at: sim.time,
      offspring: sim.offspring[s], age: sim.age[s], kills: sim.kills[s],
    });
  }

  draw(rng: Rng, predator: boolean): Genome | null {
    const pool = this.entries.filter((e) => e.genome.predator === predator);
    return pool.length ? pool[rng.int(pool.length)].genome : null;
  }

  quantile(predator: boolean, q: number): number {
    const kind = predator ? 1 : 0, r = this.recent[kind];
    if (r.length < 20) return Infinity; // not enough lives to rank against yet
    const s = (this.sorted[kind] ??= [...r].sort((a, b) => a - b));
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
  }
}
