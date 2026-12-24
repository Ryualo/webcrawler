// Runs a Sim against real time and answers commands. Used inside the Web Worker, on the main thread when
// workers are unavailable, and directly in tests. It never touches the DOM.
import {
  ACHIEVEMENTS, ACTIONS, LAYOUT, MEAT, N_H2, N_IN, N_OUT, PERSONALITIES, PLASTIC_COUNT, PROFILE_COUNT, Sim, T, TICK, TRAIT_COUNT, WEIGHT_COUNT,
  assess, decodeGene, decodeWorld, dnaOf, encodeGene, encodeWorld, importLegacyVault, pack, unpack, worldCode, worldInfo, speedOf, type Genome,
} from "../engine/index.ts";
import { ITEM, LOOK, LOOKS, ROW, type Command, type Frame, type Inspection, type Items, type Reply, type Stats, type Terrain } from "./protocol.ts";

const LOOK_INDEX = LOOKS.map((n) => T[n]);

export class Host {
  sim: Sim | null = null;
  speed = 1;
  paused = false;
  achieved = 1;
  private owed = 0; // world seconds still to simulate
  private lastStats = -1e9;
  private lastFrame = -1e9;
  private lastInspect = -1e9;
  private frameGap = 50;
  private waiting = 0;
  private sentItems = -1;
  private sentTick = -1;
  private sentHistory = -1;
  private sentEvent = 0;
  private stepMs = 0;
  private window = { real: 0, world: 0 };
  private unlocked = new Set<string>();
  private send: (r: Reply, transfer?: Transferable[]) => void;
  private now: () => number;
  private ancestors: () => Promise<string[]>;
  constructor(send: Host["send"], ancestors: Host["ancestors"], now: () => number = () => performance.now()) {
    this.send = send;
    this.ancestors = ancestors;
    this.now = now;
  }

  /**
   * Advances the world by `elapsed` real milliseconds times the chosen speed, in fixed ticks. How often this is
   * called (and how fast the screen draws) cannot change what happens, only how smoothly it is shown.
   * `budget` caps the work per call; time that cannot be simulated is dropped and reported as `achieved`.
   */
  advance(elapsed: number, budget = 28) {
    const sim = this.sim;
    if (!sim) return;
    const started = this.now();
    if (!this.paused) {
      this.owed += (Math.min(elapsed, 250) / 1000) * this.speed;
      let steps = 0;
      while (this.owed >= TICK) {
        sim.step();
        steps++;
        this.owed -= TICK;
        if (this.now() - started > budget) { this.owed = Math.min(this.owed, TICK); break; }
      }
      if (steps) this.stepMs += ((this.now() - started) / steps - this.stepMs) * 0.1;
      this.window.real += elapsed;
      this.window.world += steps * TICK * 1000;
      if (this.window.real > 1500) { this.achieved = this.window.world / this.window.real; this.window = { real: 0, world: 0 }; }
    }
    this.publish(started);
  }

  private publish(now: number) {
    const sim = this.sim!;
    if (now - this.lastFrame >= this.frameGap && this.waiting < 2 && sim.tick !== this.sentTick) {
      this.lastFrame = now;
      this.sentTick = sim.tick;
      this.waiting++;
      const frame = this.frame(), items = Math.floor(sim.tick / 5) !== this.sentItems ? this.items() : null;
      if (items) this.sentItems = Math.floor(sim.tick / 5);
      this.send({ type: "frame", frame, items }, [frame.rows.buffer, frame.looks.buffer, ...(items ? [items.data.buffer] : [])]);
    }
    if (sim.watch.id && now - this.lastInspect > 180) { this.lastInspect = now; this.send({ type: "inspect", data: this.inspection() }); }
    if (now - this.lastStats > 900) { this.lastStats = now; this.publishStats(); }
  }

  private frame(): Frame {
    const s = this.sim!, n = s.n, rows = new Float32Array(n * ROW), looks = new Uint8Array(n * LOOK);
    for (let k = 0, o = 0; k < n; k++, o += ROW) {
      const i = s.active[k], g = i * TRAIT_COUNT;
      rows[o] = s.id[i]; rows[o + 1] = s.x[i]; rows[o + 2] = s.y[i]; rows[o + 3] = s.heading[i]; rows[o + 4] = s.radius[i] * (0.55 + 0.45 * Math.min(1, s.age[i] / 14));
      rows[o + 5] = speedOf(s, i); rows[o + 6] = s.energy[i] / s.eMax[i]; rows[o + 7] = s.health[i] / s.hpMax[i]; rows[o + 8] = s.callA[i]; rows[o + 9] = s.callB[i];
      rows[o + 10] = s.age[i] / s.lifespan[i];
      rows[o + 11] = s.predator[i] | (s.rank[i] << 1) | (s.action[i] << 3) | (s.personality[i] << 8) | ((s.rest[i] ? 1 : 0) << 13);
      rows[o + 12] = s.turn[i]; rows[o + 13] = Math.min(1, s.pain[i] / 10);
      for (let l = 0; l < LOOK; l++) looks[k * LOOK + l] = s.traits[g + LOOK_INDEX[l]];
    }
    const c = s.climate;
    return {
      time: s.time, count: n, rows, looks, daylight: c.daylight, weather: c.weather, intensity: c.intensity, season: c.season,
      hazards: c.hazards.map((h) => ({ type: h.type, x: h.x, y: h.y, radius: h.radius, fade: Math.min(1, h.life / 3, (h.span - h.life) / 2) })),
    };
  }

  private items(): Items {
    const s = this.sim!, data = new Float32Array(s.itemCount * ITEM);
    let o = 0;
    for (let i = 0; i < s.itemTop && o < data.length; i++) {
      if (!s.iType[i]) continue;
      data[o++] = s.ix[i]; data[o++] = s.iy[i]; data[o++] = s.ie[i]; data[o++] = s.iType[i] === MEAT ? Math.min(1, s.ie[i] / 60) : s.ie[i] / s.iMax[i]; data[o++] = s.iType[i];
    }
    return { count: o / ITEM, data };
  }

  private publishStats() {
    const s = this.sim!, { prey, predators } = s.counts(), a = assess(s), tally = new Map<number, number>();
    for (let k = 0; k < s.n; k++) { const p = s.personality[s.active[k]]; tally.set(p, (tally.get(p) ?? 0) + 1); }
    for (const x of ACHIEVEMENTS) if (!this.unlocked.has(x.id) && x.test(s)) { this.unlocked.add(x.id); s.log("achievement", `Milestone reached: ${x.name.toLowerCase()}`, 4); }
    const stats: Stats = {
      time: s.time, prey, predators, plants: s.itemCount, capacity: s.cap, generation: s.maxGeneration, epoch: s.epoch,
      species: [...s.species.values()].filter((q) => q.extinctAt < 0).length, diversity: s.diversity(),
      speed: this.speed, achieved: this.achieved, paused: this.paused, stepMs: this.stepMs, ...a, totals: { ...s.totals },
      personalities: [...tally].sort((p, q) => q[1] - p[1]).map(([p, n]) => [PERSONALITIES[p], n, p >= 11]),
      topSpecies: [...s.species.values()].filter((q) => q.count > 0).sort((p, q) => q.count - p.count).slice(0, 24)
        .map((q) => ({ id: q.id, name: q.name, predator: q.predator, count: q.count, peak: q.peak, born: q.born, traits: q.traits, marker: q.marker })),
      bank: s.bank.entries.map((e, index) => ({ index, species: e.species, predator: e.genome.predator, score: e.score, generation: e.genome.generation, offspring: e.offspring, traits: Array.from(e.genome.traits) })).sort((p, q) => q.score - p.score),
      achievements: [...this.unlocked],
    };
    const last = s.history.length ? s.history.at(-1)!.t : -1, history = last !== this.sentHistory ? s.history : null;
    this.sentHistory = last;
    const events = s.events.filter((e) => e.t > this.sentEvent);
    if (events.length) this.sentEvent = events.at(-1)!.t;
    this.send({ type: "stats", stats, history, events });
  }

  private inspection(): Inspection | null {
    const s = this.sim!, id = s.watch.id, i = s.slotOf(id);
    if (i < 0) { s.watch.id = 0; return null; }
    const w = s.watch, learned = s.learned.subarray(i * PLASTIC_COUNT, (i + 1) * PLASTIC_COUNT), m = i * 15;
    let sum = 0;
    for (const v of learned) sum += Math.abs(v);
    // the 48 strongest links, as [layer, from, to], for drawing the network
    const links: [number, number, number, number][] = [];
    LAYOUT.blocks.forEach(([start, rows, cols], layer) => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const act = layer === 0 || layer === 3 ? w.inputs[c] : layer === 1 ? w.h1[c] : w.h2[c], v = s.weights[i * WEIGHT_COUNT + start + r * cols + c] * act;
        if (Math.abs(v) > 0.25) links.push([layer, c, r, v]);
      }
    });
    links.sort((a, b) => Math.abs(b[3]) - Math.abs(a[3]));
    const strongest = links.slice(0, 60).map(([l, c, r, v]) => [l * 10000 + c * 100 + r, v, 0] as [number, number, number]);
    return {
      id, alive: true, predator: !!s.predator[i], species: s.species.get(s.speciesOf[i])?.name ?? "", dna: dnaOf(s.marker[i], s.traits.subarray(i * TRAIT_COUNT, (i + 1) * TRAIT_COUNT)),
      traits: Array.from(s.traits.subarray(i * TRAIT_COUNT, (i + 1) * TRAIT_COUNT)), generation: s.generation[i], lineage: s.lineage[i], dynasty: !!s.dynasty[i],
      personality: PERSONALITIES[s.personality[i]], action: ACTIONS[s.action[i]], rank: s.rank[i], energy: s.energy[i], energyMax: s.eMax[i], health: s.health[i], healthMax: s.hpMax[i],
      age: s.age[i], lifespan: s.lifespan[i], kills: s.kills[i], offspring: s.offspring[i], foraged: s.foraged[i], shared: s.shared[i], speed: speedOf(s, i),
      profile: Array.from(s.profile.subarray(i * PROFILE_COUNT, (i + 1) * PROFILE_COUNT)), inputs: Array.from(w.inputs), h1: Array.from(w.h1), h2: Array.from(w.h2), outputs: Array.from(w.outputs),
      learned: sum / PLASTIC_COUNT,
      memories: [0, 1, 2, 3, 4].filter((q) => s.mem[m + q * 3 + 2] > 0.05).map((q) => ({ kind: q < 3 ? "food" as const : "danger" as const, x: s.mem[m + q * 3], y: s.mem[m + q * 3 + 1], strength: s.mem[m + q * 3 + 2] })),
      sight: s.sight[i], field: s.halfField[i], smell: s.smell[i], hearing: s.hearing[i], strongest, x: s.x[i], y: s.y[i],
    };
  }

  terrain(): Terrain {
    const w = this.sim!.world;
    return { spec: w.spec, size: w.size, sea: w.sea, height: w.height.slice(), moisture: w.moisture.slice(), heat: w.heat.slice(), river: w.river.slice(), biome: w.biome.slice(), fertility: w.fertility.slice() };
  }

  private adopt(sim: Sim) {
    this.sim = sim;
    this.owed = 0;
    this.waiting = 0;
    this.sentItems = this.sentTick = this.sentHistory = -1;
    this.sentEvent = sim.events.length > 6 ? sim.events[sim.events.length - 6].t : -1;
    this.lastStats = this.lastFrame = -1e9;
    this.unlocked = new Set(ACHIEVEMENTS.filter((a) => sim.time > 0 && a.test(sim)).map((a) => a.id));
    this.send({ type: "terrain", terrain: this.terrain(), fresh: true });
    this.publish(this.now());
  }

  async handle(c: Command): Promise<unknown> {
    if (c.type === "create") {
      const founders: Genome[] = c.founders === "ancestors" ? (await this.ancestors()).map((g) => decodeGene(g).genome) : [];
      const own = [...(c.genes ?? []).map((g) => decodeGene(g).genome), ...(c.legacy ? importLegacyVault(c.legacy) : [])];
      const pool = (pred: boolean) => { const mine = own.filter((g) => g.predator === pred); return mine.length ? mine : founders.filter((g) => g.predator === pred); };
      const sim = new Sim(c.spec, c.config);
      sim.populate([...pool(false), ...pool(true)]);
      this.adopt(sim);
      return worldInfo(sim);
    }
    if (c.type === "load") { this.adopt(decodeWorld(await unpack(c.bytes))); return worldInfo(this.sim!); }
    if (c.type === "ack") { this.waiting = Math.max(0, this.waiting - 1); return; }
    if (c.type === "speed") { this.speed = Math.min(60, Math.max(0.25, c.value)); this.window = { real: 0, world: 0 }; return; }
    if (c.type === "pause") { this.paused = c.value; return; }
    if (c.type === "frameRate") { this.frameGap = 1000 / c.value; return; }
    const s = this.sim;
    if (!s) throw new Error("No world is running.");
    const code = worldCode(s.world.spec);
    switch (c.type) {
      case "save": return { bytes: await pack(encodeWorld(s)), info: worldInfo(s) };
      case "inspect": s.watch.id = c.id; if (c.id) this.send({ type: "inspect", data: this.inspection() }); return;
      case "find": { for (let k = 0; k < s.n; k++) if (s.speciesOf[s.active[k]] === c.species) return s.id[s.active[k]]; return 0; }
      case "gene": {
        const i = s.slotOf(c.id);
        if (i < 0) throw new Error("This organism is no longer alive.");
        const species = s.species.get(s.speciesOf[i])?.name ?? "organism";
        return { name: species, text: encodeGene(s.genomeOf(i), { species, world: code, personality: PERSONALITIES[s.personality[i]], rank: ["", "elite", "apex"][s.rank[i]], offspring: s.offspring[i], age: s.age[i], kills: s.kills[i] }) };
      }
      case "bankGene": {
        const e = s.bank.entries[c.index];
        if (!e) throw new Error("This genome is no longer in the bank.");
        return { name: e.species, text: encodeGene(e.genome, { species: e.species, world: code, offspring: e.offspring, age: e.age, kills: e.kills }) };
      }
      case "insert": {
        const { genome, meta } = decodeGene(c.gene);
        s.makeRoom(c.count);
        let placed = 0;
        for (let k = 0; k < c.count; k++) if (s.spawn(genome, c.x + (k % 3) * 24 - 24, c.y + Math.floor(k / 3) * 24, 1e9) >= 0) placed++;
        s.log("arrival", `${placed} ${meta.species || "imported organism"}${placed > 1 ? "s" : ""} arrive`, 3);
        return placed;
      }
      case "food": for (let k = 0; k < 8; k++) s.addItem(1, c.x + s.rng.gauss() * 32, c.y + s.rng.gauss() * 32, 18); return;
      case "hazard": s.climate.spawnHazard(s.world, s.rng, c.kind, c.x, c.y); return;
      case "edit": s.edit(c.edit); this.send({ type: "terrain", terrain: this.terrain(), fresh: false }); return;
    }
  }
}
export { N_H2, N_IN, N_OUT };
