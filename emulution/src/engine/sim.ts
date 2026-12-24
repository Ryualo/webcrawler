// The ecosystem. No DOM, no rendering, no wall clock: it advances only when step() is called.
import { Rng, clamp, lerp, sin, cos, atan2, wrapAngle, hashText } from "./math.ts";
import { TILES, BIOMES, B, World, type WorldSpec, type Edit } from "./world.ts";
import { Climatology } from "./climate.ts";
import {
  T, TRAIT_COUNT, geneticDistance, markerSimilarity, randomGenome, reproduce, type Genome,
} from "./genome.ts";
import { N_IN, N_H1, N_H2, N_OUT, N_CTX, N_MOTOR, PLASTIC_COUNT, WEIGHT_COUNT, think } from "./brain.ts";
import { classifyPersonality, PROFILE_COUNT, ProfileStats } from "./personality.ts";
import { GeneBank } from "./genebank.ts";
import { speciesName } from "./names.ts";

export const TICK = 0.1; // seconds of world time per step
const CELL = 120;
export const PLANT = 1, MEAT = 2;

/** Abilities that can be switched off per organism. Used only by experiments, to test what each one is worth. */
export const LESION = { memory: 1, context: 2, learning: 4, hearing: 8, hidden: 16, eyes: 32, sharing: 64 } as const;

export const ACTIONS = [
  "WANDERING", "SEEKING_FOOD", "EATING", "FLEEING", "CHASING", "ATTACKING", "DEFENDING", "SHARING",
  "RESTING", "CALLING", "RECALLING", "GATHERING", "PATROLLING",
] as const;
const A = Object.fromEntries(ACTIONS.map((n, i) => [n, i])) as Record<(typeof ACTIONS)[number], number>;

export interface SimConfig {
  /** Hard ceiling on organisms; the ecology normally settles below it. */
  maxOrganisms: number;
  maxItems: number;
  /** Steps between two thoughts of one organism. */
  thinkEvery: number;
  mutation: number;
  /** Re-seed a species group that has collapsed (half gene bank, half fresh, as in the original). */
  rescue: boolean;
  predators: boolean;
  births: boolean;
  mortality: boolean;
  /** False replaces survival-based parentage with random parentage: the drift control in experiments. */
  selection: boolean;
}
export const DEFAULT_CONFIG: SimConfig = {
  maxOrganisms: 400, maxItems: 1600, thinkEvery: 2, mutation: 1,
  rescue: true, predators: true, births: true, mortality: true, selection: true,
};

export interface Species {
  id: number; parent: number; predator: boolean; name: string; born: number; count: number; peak: number;
  total: number; extinctAt: number; marker: number; traits: number[];
}
export interface SimEvent { t: number; type: string; text: string; importance: number; x: number; y: number; id: number }
export interface HistoryPoint {
  t: number; prey: number; predators: number; plants: number; species: number; diversity: number;
  generation: number; births: number; kills: number; shares: number; calls: number;
  foraging: number; traits: { prey: number[]; predators: number[] };
}

const F = (n: number, k = 1) => new Float32Array(n * k);

export class Sim {
  world: World;
  config: SimConfig;
  rng: Rng;
  climate = new Climatology();
  bank = new GeneBank();
  tick = 0;
  epoch = 1; // the original's "vault generation": rises when a whole group dies out
  nextId = 1;
  nextSpecies = 1;
  maxGeneration = 0;
  species = new Map<number, Species>();
  events: SimEvent[] = [];
  history: HistoryPoint[] = [];
  historyStride = 5;
  /** Running totals since the world began. */
  totals = { births: 0, deaths: 0, starved: 0, killed: 0, aged: 0, exposure: 0, shares: 0, sharedEnergy: 0, sharedKinship: 0, calls: 0, eaten: 0, immigrants: 0, distance: 0, sexual: 0 };
  private marks = { births: 0, killed: 0, shares: 0, calls: 0, eaten: 0, distance: 0 };
  profileStats = [new ProfileStats(), new ProfileStats()];

  // --- organisms: one row per slot -------------------------------------------------------------
  cap: number;
  n = 0;
  active: Int32Array;
  private free: number[] = [];
  id: Uint32Array; alive: Uint8Array; predator: Uint8Array; dynasty: Uint8Array; lesion: Uint8Array;
  marker: Uint16Array; generation: Uint32Array; lineage: Uint32Array; speciesOf: Uint32Array;
  traits: Uint8Array; weights: Float32Array;
  learned: Float32Array; eligibility: Float32Array;
  x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array; heading: Float32Array; turn: Float32Array;
  energy: Float32Array; health: Float32Array; age: Float32Array; pain: Float32Array;
  thrust: Float32Array; rest: Float32Array; callA: Float32Array; callB: Float32Array; context: Float32Array;
  noise: Float32Array; cooldown: Float32Array; breedWait: Float32Array; seed: Float32Array;
  mem: Float32Array; // food (x,y,strength)x3 then danger (x,y,strength)x2
  friend: Int32Array; foe: Int32Array;
  kills: Uint16Array; offspring: Uint16Array; foraged: Float32Array; travelled: Float32Array; shared: Float32Array;
  profile: Float32Array; personality: Uint8Array; action: Uint8Array; rank: Uint8Array; reward: Float32Array; expected: Float32Array;
  // derived from genes once, at birth
  radius: Float32Array; mass: Float32Array; eMax: Float32Array; hpMax: Float32Array; upkeep: Float32Array;
  power: Float32Array; drag: Float32Array; turnMax: Float32Array; sight: Float32Array; cosField: Float32Array; halfField: Float32Array;
  smell: Float32Array; hearing: Float32Array; armour: Float32Array; spike: Float32Array; bite: Float32Array;
  aquatic: Float32Array; lifespan: Float32Array; memKeep: Float32Array; learnRate: Float32Array; conspicuous: Float32Array;

  // --- plants and meat --------------------------------------------------------------------------
  itemTop = 0; itemCount = 0; itemVersion = 0;
  private itemFree: number[] = [];
  ix: Float32Array; iy: Float32Array; ie: Float32Array; iMax: Float32Array; iType: Uint8Array; iWait: Float32Array;

  // --- grids ------------------------------------------------------------------------------------
  private gw: number;
  private oStart: Int32Array; private oCell: Int32Array; private oOf: Int32Array;
  private pStart: Int32Array; private pCell: Int32Array; private pOf: Int32Array;

  // scratch
  private inp = new Float32Array(N_IN); private H1 = new Float32Array(N_H1); private H2 = new Float32Array(N_H2); private out = new Float32Array(N_OUT); private fresh_ = new Float32Array(N_MOTOR);
  private births: { g: Genome; x: number; y: number; energy: number; lesion: number }[] = [];
  /** The organism being inspected: its last thought is copied here for the interface. */
  watch = { id: 0, inputs: new Float32Array(N_IN), h1: new Float32Array(N_H1), h2: new Float32Array(N_H2), outputs: new Float32Array(N_OUT) };

  constructor(spec: WorldSpec, config: Partial<SimConfig> = {}) {
    this.world = new World(spec);
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.rng = new Rng(hashText("life:" + spec.seed));
    const n = (this.cap = this.config.maxOrganisms);
    this.active = new Int32Array(n);
    for (let i = n - 1; i >= 0; i--) this.free.push(i);
    this.id = new Uint32Array(n); this.alive = new Uint8Array(n); this.predator = new Uint8Array(n); this.dynasty = new Uint8Array(n); this.lesion = new Uint8Array(n);
    this.marker = new Uint16Array(n); this.generation = new Uint32Array(n); this.lineage = new Uint32Array(n); this.speciesOf = new Uint32Array(n);
    this.traits = new Uint8Array(n * TRAIT_COUNT); this.weights = F(n, WEIGHT_COUNT);
    this.learned = F(n, PLASTIC_COUNT); this.eligibility = F(n, PLASTIC_COUNT);
    this.x = F(n); this.y = F(n); this.vx = F(n); this.vy = F(n); this.heading = F(n); this.turn = F(n);
    this.energy = F(n); this.health = F(n); this.age = F(n); this.pain = F(n);
    this.thrust = F(n); this.rest = F(n); this.callA = F(n); this.callB = F(n); this.context = F(n, N_CTX);
    this.noise = F(n, N_MOTOR); this.cooldown = F(n); this.breedWait = F(n); this.seed = F(n);
    this.mem = F(n, 15); this.friend = new Int32Array(n); this.foe = new Int32Array(n);
    this.kills = new Uint16Array(n); this.offspring = new Uint16Array(n); this.foraged = F(n); this.travelled = F(n); this.shared = F(n);
    this.profile = F(n, PROFILE_COUNT); this.personality = new Uint8Array(n); this.action = new Uint8Array(n); this.rank = new Uint8Array(n); this.reward = F(n); this.expected = F(n);
    this.radius = F(n); this.mass = F(n); this.eMax = F(n); this.hpMax = F(n); this.upkeep = F(n);
    this.power = F(n); this.drag = F(n); this.turnMax = F(n); this.sight = F(n); this.cosField = F(n); this.halfField = F(n);
    this.smell = F(n); this.hearing = F(n); this.armour = F(n); this.spike = F(n); this.bite = F(n);
    this.aquatic = F(n); this.lifespan = F(n); this.memKeep = F(n); this.learnRate = F(n); this.conspicuous = F(n);

    const m = this.config.maxItems;
    this.ix = F(m); this.iy = F(m); this.ie = F(m); this.iMax = F(m); this.iType = new Uint8Array(m); this.iWait = F(m);
    this.gw = Math.ceil(this.world.size / CELL);
    const cells = this.gw * this.gw + 1;
    this.oStart = new Int32Array(cells); this.oCell = new Int32Array(n); this.oOf = new Int32Array(n);
    this.pStart = new Int32Array(cells); this.pCell = new Int32Array(m); this.pOf = new Int32Array(m);
  }

  get time() { return this.tick * TICK; }

  // === population =================================================================================

  /** Fills a new world with vegetation and founders. `founders` may hold evolved or imported genomes. */
  populate(founders: Genome[] = [], prey = 0.35, predators = 0.1) {
    for (let i = 0; i < this.config.maxItems * 0.55; i++) this.germinate(this.rng.range(0.3, 1));
    const pick = (kind: boolean) => founders.filter((g) => g.predator === kind);
    const place = (count: number, predator: boolean) => {
      const pool = pick(predator);
      for (let i = 0; i < count; i++) {
        const [x, y] = this.randomLand();
        this.spawn(pool.length ? this.child(pool[i % pool.length], i >= pool.length) : this.fresh(predator), x, y);
      }
    };
    place(Math.round(this.cap * prey), false);
    if (this.config.predators) place(Math.round(this.cap * predators), true);
    this.log("world", `A new world begins: ${this.world.spec.seed}`, 3);
  }

  /** A random genome whose climate preference fits this world, so that harsh worlds are hard but not hopeless. */
  private fresh(predator: boolean): Genome {
    const g = randomGenome(this.rng, predator), land = this.world.landTiles;
    let heat = 0;
    for (let i = 0; i < 24; i++) heat += this.world.heat[land[this.rng.int(land.length)] ?? 0] / 24;
    g.traits[T.climate] = clamp(Math.round(heat * 255 + this.rng.gauss() * 26), 0, 255);
    return g;
  }

  private child(g: Genome, mutate: boolean): Genome {
    const traits = new Uint8Array(TRAIT_COUNT), weights = new Float32Array(WEIGHT_COUNT);
    const marker = reproduce(this.rng, g.traits, g.weights, g.marker, null, null, 0, traits, weights, mutate ? this.config.mutation * 0.5 : 0);
    return { ...g, traits, weights, marker, species: 0, lineage: 0 };
  }

  randomLand(): [number, number] {
    const land = this.world.landTiles;
    if (!land.length) return [this.world.size / 2, this.world.size / 2];
    const t = land[this.rng.int(land.length)];
    return [((t % TILES) + this.rng.next()) * this.world.tile, (Math.floor(t / TILES) + this.rng.next()) * this.world.tile];
  }

  /** Adds an organism. Returns its slot, or -1 when the world is full. */
  spawn(g: Genome, x: number, y: number, energy = -1, lesion = 0): number {
    if (!this.free.length) return -1;
    const s = this.free.pop()!;
    this.active[this.n++] = s;
    this.alive[s] = 1;
    this.id[s] = this.nextId++;
    this.predator[s] = g.predator ? 1 : 0;
    this.dynasty[s] = g.dynasty ? 1 : 0;
    this.lesion[s] = lesion;
    this.marker[s] = g.marker;
    this.generation[s] = g.generation;
    this.lineage[s] = g.lineage || this.id[s];
    this.traits.set(g.traits, s * TRAIT_COUNT);
    this.weights.set(g.weights, s * WEIGHT_COUNT);
    this.learned.fill(0, s * PLASTIC_COUNT, (s + 1) * PLASTIC_COUNT);
    this.eligibility.fill(0, s * PLASTIC_COUNT, (s + 1) * PLASTIC_COUNT);
    this.context.fill(0, s * N_CTX, (s + 1) * N_CTX);
    this.noise.fill(0, s * N_MOTOR, (s + 1) * N_MOTOR);
    this.mem.fill(0, s * 15, (s + 1) * 15);
    this.profile.fill(0, s * PROFILE_COUNT, (s + 1) * PROFILE_COUNT);
    for (const f of [this.vx, this.vy, this.turn, this.age, this.pain, this.thrust, this.rest, this.callA, this.callB, this.cooldown,
      this.breedWait, this.seed, this.kills, this.offspring, this.foraged, this.travelled, this.shared, this.action, this.rank, this.reward, this.expected]) f[s] = 0;
    this.friend[s] = this.foe[s] = -1;
    this.x[s] = clamp(x, 5, this.world.size - 5);
    this.y[s] = clamp(y, 5, this.world.size - 5);
    this.heading[s] = this.rng.range(-3.14, 3.14);
    this.express(s);
    this.energy[s] = energy < 0 ? this.eMax[s] * 0.6 : Math.min(energy, this.eMax[s]);
    this.health[s] = this.hpMax[s];
    this.speciesOf[s] = this.assignSpecies(s, g.species);
    this.personality[s] = classifyPersonality(!!g.predator, this.profile, s * PROFILE_COUNT, this.profileStats[g.predator ? 1 : 0]);
    if (g.generation > this.maxGeneration) {
      this.maxGeneration = g.generation;
      if (g.generation % 25 === 0) this.log("milestone", `Generation ${g.generation} is born`, 3, s);
    }
    return s;
  }

  /** Genes -> body. Every advantage has a running cost, so no trait is simply "better". */
  express(s: number) {
    const o = s * TRAIT_COUNT, g = (k: number) => this.traits[o + k] / 255;
    const size = g(T.size), tempo = g(T.tempo), mem = g(T.membrane), elong = g(T.elongation), flag = g(T.flagella);
    const spikes = g(T.spikes), jaw = g(T.jaw), feelers = g(T.feelers), sight = g(T.sight), smell = g(T.smell);
    const pred = this.predator[s];
    const r = 7 + 9 * size;
    const mass = (r * r) / 110;
    this.radius[s] = r;
    this.mass[s] = mass;
    this.eMax[s] = 55 + 65 * mass;
    this.hpMax[s] = 20 * mass * (1 + 0.8 * mem);
    this.power[s] = (150 + 110 * tempo) * (1 + 0.45 * flag) / (0.75 + 0.25 * mass);
    this.drag[s] = 2.2 * (1 - 0.25 * elong) * (1 + 0.18 * mem + 0.15 * spikes);
    this.turnMax[s] = (4.4 - 1.9 * elong) * (0.8 + 0.4 * tempo) / (0.7 + 0.3 * mass);
    this.sight[s] = 70 + 210 * sight;
    this.halfField[s] = ((pred ? 40 : 75) + 95 * g(T.field)) * (3.14159265 / 180); // the original's narrow hunters, wide prey
    this.cosField[s] = cos(this.halfField[s]);
    this.smell[s] = (35 + 130 * smell) * (1 + 0.45 * feelers);
    this.hearing[s] = 30 + 230 * g(T.hearing);
    this.armour[s] = clamp(0.1 + 0.45 * mem, 0, 0.6);
    this.spike[s] = 7 * spikes;
    this.bite[s] = (3 + 15 * jaw) * (0.6 + 0.4 * mass);
    this.aquatic[s] = g(T.aquatic);
    this.memKeep[s] = g(T.memory) < 0.04 ? 0 : 1 - 0.03 / (0.1 + 2.4 * g(T.memory)); // per thought
    this.learnRate[s] = g(T.plasticity) < 0.04 ? 0 : 0.4 * g(T.plasticity);
    this.lifespan[s] = 210 * (1.35 - 0.6 * tempo) * (0.8 + 0.25 * mass);
    this.upkeep[s] = (pred ? 0.5 : 0.62) * (0.45 + 0.55 * mass) * (0.65 + 0.7 * tempo)
      + 0.2 * sight * (0.7 + 0.6 * g(T.field)) + 0.14 * smell + 0.07 * g(T.hearing) + 0.09 * g(T.memory) + 0.09 * g(T.plasticity)
      + 0.14 * mem + 0.16 * spikes + 0.18 * jaw + 0.13 * flag + 0.07 * feelers;
  }

  private assignSpecies(s: number, inherited: number): number {
    const t = this.traits.subarray(s * TRAIT_COUNT, (s + 1) * TRAIT_COUNT), m = this.marker[s], pred = !!this.predator[s];
    const parent = this.species.get(inherited);
    let home = parent && parent.predator === pred && geneticDistance(t, m, parent.traits, parent.marker) < 0.115 ? parent : undefined;
    if (!home) {
      let best = 0.095;
      for (const sp of this.species.values()) {
        if (sp.extinctAt >= 0 || sp.predator !== pred) continue;
        const d = geneticDistance(t, m, sp.traits, sp.marker);
        if (d < best) { best = d; home = sp; }
      }
    }
    if (!home) {
      const id = this.nextSpecies++;
      home = { id, parent: inherited, predator: pred, name: this.uniqueName(speciesName(m, t)), born: this.time, count: 0, peak: 0, total: 0, extinctAt: -1, marker: m, traits: Array.from(t) };
      this.species.set(id, home);
      if (parent && parent.total > 20) this.log("species", `${home.name} splits from ${parent.name}`, 2, s);
    }
    home.count++;
    home.total++;
    home.extinctAt = -1;
    if (home.count > home.peak) home.peak = home.count;
    return home.id;
  }

  genomeOf(s: number): Genome {
    return {
      predator: !!this.predator[s], marker: this.marker[s],
      traits: this.traits.slice(s * TRAIT_COUNT, (s + 1) * TRAIT_COUNT), weights: this.weights.slice(s * WEIGHT_COUNT, (s + 1) * WEIGHT_COUNT),
      generation: this.generation[s], lineage: this.lineage[s], species: this.speciesOf[s], dynasty: !!this.dynasty[s],
    };
  }

  slotOf(id: number): number {
    for (let k = 0; k < this.n; k++) if (this.id[this.active[k]] === id) return this.active[k];
    return -1;
  }

  /** Lifetime success. Reproduction dominates: it is what selection itself rewards. */
  score(s: number): number {
    return 10 * this.offspring[s] + 0.05 * this.age[s] + 0.03 * this.foraged[s] + (this.predator[s] ? 4 * this.kills[s] : 0);
  }

  // === one step ===================================================================================

  step() {
    const { climate, config } = this;
    this.tick++;
    climate.update(TICK, this.world, this.rng);
    this.sortOrganisms();
    this.sortItems();
    const n = this.n;
    for (let k = 0; k < n; k++) {
      const s = this.active[k];
      if (!this.alive[s]) continue;
      if ((this.tick + this.id[s]) % config.thinkEvery === 0) this.live(s, TICK * config.thinkEvery);
      if (this.alive[s]) this.move(s, TICK);
    }
    this.sweep();
    for (const b of this.births) if (this.spawn(b.g, b.x, b.y, b.energy, b.lesion) >= 0) this.totals.births++;
    this.births.length = 0;
    this.growPlants();
    if (this.tick % 10 === 0) this.everySecond();
    if (this.tick % (this.historyStride * 10) === 0) this.record();
  }

  run(seconds: number) { for (let i = Math.round(seconds / TICK); i > 0; i--) this.step(); }

  private cellOf(x: number, y: number) {
    return Math.min(this.gw - 1, Math.floor(y / CELL)) * this.gw + Math.min(this.gw - 1, Math.floor(x / CELL));
  }

  /** Counting sort into grid cells: linear in the number of organisms, no allocation. */
  private sortOrganisms() {
    const st = this.oStart.fill(0), n = this.n;
    for (let k = 0; k < n; k++) { const s = this.active[k], c = this.cellOf(this.x[s], this.y[s]); this.oOf[k] = c; st[c + 1]++; }
    for (let c = 1; c < st.length; c++) st[c] += st[c - 1];
    for (let k = n - 1; k >= 0; k--) this.oCell[--st[this.oOf[k] + 1]] = this.active[k];
    // After the backward fill st[c+1] is the start of cell c; shift so st[c]..st[c+1] is the range.
    for (let c = 0; c < st.length - 1; c++) st[c] = st[c + 1];
    st[st.length - 1] = n;
  }
  private sortItems() {
    const st = this.pStart.fill(0);
    for (let i = 0; i < this.itemTop; i++) if (this.iType[i]) { const c = this.cellOf(this.ix[i], this.iy[i]); this.pOf[i] = c; st[c + 1]++; }
    for (let c = 1; c < st.length; c++) st[c] += st[c - 1];
    for (let i = this.itemTop - 1; i >= 0; i--) if (this.iType[i]) this.pCell[--st[this.pOf[i] + 1]] = i;
    for (let c = 0; c < st.length - 1; c++) st[c] = st[c + 1];
    st[st.length - 1] = this.itemCount;
  }

  /** Movement and metabolism: cheap, every step, for everyone. */
  private move(s: number, dt: number) {
    const tile = this.world.tileAt(this.x[s], this.y[s]), b = this.world.biome[tile], info = BIOMES[b];
    const aq = this.aquatic[s], wet = b <= B.SHALLOW;
    const speed = wet ? info.speed + aq * 0.65 : info.speed * (1 - 0.22 * aq);
    const rest = this.rest[s];
    this.heading[s] = wrapAngle(this.heading[s] + this.turn[s] * this.turnMax[s] * dt);
    const a = this.thrust[s] * this.power[s] * speed * (1 - 0.8 * rest) * dt, h = this.heading[s];
    const k = 1 / (1 + this.drag[s] * dt);
    const vx = (this.vx[s] = (this.vx[s] + cos(h) * a) * k), vy = (this.vy[s] = (this.vy[s] + sin(h) * a) * k);
    const size = this.world.size;
    let nx = this.x[s] + vx * dt, ny = this.y[s] + vy * dt;
    if (nx < 5 || nx > size - 5) { nx = clamp(nx, 5, size - 5); this.vx[s] = 0; }
    if (ny < 5 || ny > size - 5) { ny = clamp(ny, 5, size - 5); this.vy[s] = 0; }
    this.x[s] = nx;
    this.y[s] = ny;
    const v2 = vx * vx + vy * vy, dist = Math.sqrt(v2) * dt;
    this.travelled[s] += dist;
    this.totals.distance += dist;

    this.age[s] += dt;
    const old = this.age[s] / this.lifespan[s];
    const comfort = Math.max(0, Math.abs(this.world.heat[tile] + 0.1 * this.climate.season - this.traits[s * TRAIT_COUNT + T.climate] / 255) - 0.12);
    let cost = this.upkeep[s] * (1 - 0.45 * rest) * info.energy * (1 + 1.1 * comfort) * (1 + old * old * 0.8) + v2 * 0.00016 * this.mass[s];
    if (b === B.DEEP) cost += 2.2 * (1 - aq);
    cost += 0.35 * (this.callA[s] + this.callB[s]);
    this.energy[s] -= cost * dt;
    if (this.health[s] < this.hpMax[s] && this.energy[s] > this.eMax[s] * 0.25) {
      const heal = Math.min(this.hpMax[s] - this.health[s], (0.6 + 1.2 * rest) * dt);
      this.health[s] += heal;
      this.energy[s] -= heal * 0.6;
    }
    if (this.cooldown[s] > 0) this.cooldown[s] -= dt;
    if (this.breedWait[s] > 0) this.breedWait[s] -= dt;
    if (this.seed[s] > 0 && (this.seed[s] -= dt) <= 0) { this.addItem(PLANT, nx, ny, 3); this.seed[s] = 0; } // original seed dispersal
    if (!this.config.mortality) { this.energy[s] = Math.max(this.energy[s], 5); return; }
    if (this.energy[s] <= 0) this.die(s, "starved");
    else if (old > 1 && this.rng.next() < (old - 1) * 0.06 * dt * 10) this.die(s, "aged");
  }

  private die(s: number, cause: "starved" | "killed" | "aged" | "exposure") {
    if (!this.alive[s]) return;
    this.alive[s] = 0;
    this.totals.deaths++;
    this.totals[cause]++;
    this.addItem(MEAT, this.x[s], this.y[s], 14 * this.mass[s] + Math.max(0, this.energy[s]) * 0.4);
    this.bank.offer(this, s);
    const sp = this.species.get(this.speciesOf[s]);
    if (sp && --sp.count === 0) {
      sp.extinctAt = this.time;
      if (sp.peak >= 12) this.log("extinct", `${sp.name} dies out after ${Math.round(this.time - sp.born)} s`, 2, s);
    }
    if (this.rank[s] === 2) this.log("death", `An apex ${this.predator[s] ? "hunter" : "grazer"} dies (${cause}), ${this.offspring[s]} offspring`, 2, s);
  }

  /** Frees slots for arrivals in a full world: the organisms closest to the end of their lives go first. */
  makeRoom(count: number) {
    while (this.free.length < Math.min(count, this.cap)) {
      let old = this.active[0];
      for (let k = 1; k < this.n; k++) { const s = this.active[k]; if (this.age[s] / this.lifespan[s] > this.age[old] / this.lifespan[old]) old = s; }
      this.die(old, "aged");
      this.sweep();
    }
  }

  private sweep() {
    let w = 0;
    for (let k = 0; k < this.n; k++) {
      const s = this.active[k];
      if (this.alive[s]) this.active[w++] = s;
      else this.free.push(s);
    }
    this.n = w;
  }

  /** Perceive, think, learn, act: every `thinkEvery` steps, staggered by id so the load is even. */
  private live(s: number, dt: number) {
    const { x: X, y: Y, inp, world, climate } = this;
    const px = X[s], py = Y[s], h = this.heading[s], ch = cos(h), sh = sin(h);
    const pred = this.predator[s], rad = this.radius[s], les = this.lesion[s], myMark = this.marker[s];
    const tile = world.tileAt(px, py), biome = world.biome[tile];
    const seen = (0.4 + 0.6 * climate.daylight) * BIOMES[biome].visibility * (climate.weather === "storm" ? 0.75 : 1);
    const sight = les & LESION.eyes ? 0 : this.sight[s] * seen;
    const smell = this.smell[s] * (climate.weather === "clear" ? 1 : 0.85), hearing = les & LESION.hearing ? 0 : this.hearing[s];
    const cosF = this.cosField[s], half = this.halfField[s];
    const R = Math.max(sight, smell, hearing, 60);

    inp.fill(0);
    for (let e = 0; e < 5; e++) inp[e * 2] = 1;

    let ownBest = 1e9, ownSlot = -1, ownF = 0, ownS = 0, otherBest = 1e9, otherF = 0, otherS = 0, otherD = 0, crowd = 0;
    let aF = 0, aS = 0, bF = 0, bS = 0;
    let target = -1, targetD = 1e9, touching = -1, touchD = 1e9;
    let foodW = 0, foodF = 0, foodS = 0, meal = -1, mealD = 1e9;
    const wanted = pred ? MEAT : PLANT;

    const gw = this.gw;
    const x0 = Math.max(0, Math.floor((px - R) / CELL)), x1 = Math.min(gw - 1, Math.floor((px + R) / CELL));
    const y0 = Math.max(0, Math.floor((py - R) / CELL)), y1 = Math.min(gw - 1, Math.floor((py + R) / CELL));
    const R2 = R * R, foodR = Math.max(sight, smell), foodR2 = foodR * foodR;
    for (let cy = y0; cy <= y1; cy++) {
      const from = cy * gw + x0, to = cy * gw + x1 + 1;
      for (let q = this.oStart[from]; q < this.oStart[to]; q++) {
        const o = this.oCell[q];
        if (o === s || !this.alive[o]) continue;
        const dx = X[o] - px, dy = Y[o] - py, d2 = dx * dx + dy * dy;
        if (d2 > R2) continue;
        const d = Math.sqrt(d2) + 1e-6, f = (dx * ch + dy * sh) / d, side = (dy * ch - dx * sh) / d;
        const same = this.predator[o] === pred;
        if (d < 120) crowd++;
        const inSight = d < sight * this.conspicuous[o] && f > cosF;
        if (inSight) {
          const e = clamp(Math.floor((atan2(side, f) / half + 1) * 2.5), 0, 4) * 2, near = d / sight;
          if (near < inp[e]) { inp[e] = near; inp[e + 1] = same ? 0.75 : pred ? 0.25 : 0.5; }
        }
        if (inSight || d < smell * 0.6) {
          if (same) { if (d < ownBest) { ownBest = d; ownSlot = o; ownF = f; ownS = side; } }
          else if (d < otherBest) { otherBest = d; otherF = f; otherS = side; otherD = 1 - d / Math.max(sight, smell); }
        }
        if (d < hearing) {
          const w = (1 - d / hearing), a = this.callA[o] * w, b = this.callB[o] * w;
          aF += a * f; aS += a * side; bF += b * f; bS += b * side;
        }
        const reach = rad + this.radius[o];
        if (d < reach) { // soft bodies push each other apart, heavier ones less
          const push = ((reach - d) * 3 * this.mass[o]) / (this.mass[s] + this.mass[o]);
          this.vx[s] -= (dx / d) * push;
          this.vy[s] -= (dy / d) * push;
        }
        if (d < reach + 5) {
          if (f > 0 && d < targetD && (!same || pred)) { targetD = d; target = o; } // front half only, as before
          if (same && d < touchD) { touchD = d; touching = o; }
        }
      }
      for (let q = this.pStart[from]; q < this.pStart[to]; q++) {
        const i = this.pCell[q];
        if (this.iType[i] !== wanted) continue;
        const dx = this.ix[i] - px, dy = this.iy[i] - py, d2 = dx * dx + dy * dy;
        if (d2 > foodR2) continue;
        const d = Math.sqrt(d2) + 1e-6, f = (dx * ch + dy * sh) / d, side = (dy * ch - dx * sh) / d;
        const inSight = d < sight * 0.8 && f > cosF;
        if (!inSight && d > smell) continue;
        if (inSight) {
          const e = clamp(Math.floor((atan2(side, f) / half + 1) * 2.5), 0, 4) * 2, near = d / sight;
          if (near < inp[e]) { inp[e] = near; inp[e + 1] = 1; }
        }
        const c = 1 - d / foodR, w = c * c * (0.3 + Math.min(1, this.ie[i] / 20));
        if (w > foodW && this.ie[i] > 1.5) { foodW = w; foodF = f; foodS = side; }
        if (d < rad + 7 && d < mealD && this.ie[i] > 1) { mealD = d; meal = i; }
      }
    }

    // --- eating ----------------------------------------------------------------------------------
    let reward = 0, act: number = pred ? A.PATROLLING : A.WANDERING;
    const room = this.eMax[s] - this.energy[s], tr = s * TRAIT_COUNT;
    if (meal >= 0 && room > 1) {
      const bite = Math.min(this.ie[meal] - 0.7, room, (7 + 6 * this.mass[s]) * dt * 5 * 0.6);
      this.ie[meal] -= bite;
      if (wanted === PLANT) this.iWait[meal] = 4; // a grazed plant pauses, then regrows from its root
      if (this.ie[meal] < 1 && (wanted === MEAT || this.rng.next() < 0.3)) this.removeItem(meal); // finished, or torn out
      this.energy[s] += bite;
      this.foraged[s] += bite;
      this.totals.eaten += bite;
      reward += (bite / 12) * (this.traits[tr + T.appetite] / 128);
      if (!pred && this.seed[s] === 0) this.seed[s] = 8;
      this.remember(s, 0, 3, px, py, 0.25 + bite / 20);
      act = A.EATING;
    }

    // --- terrain feel ----------------------------------------------------------------------------
    const goodness = (tx: number, ty: number) => {
      const t = world.tileAt(tx, ty), b = world.biome[t], aq = this.aquatic[s];
      const sp = b <= B.SHALLOW ? BIOMES[b].speed + aq * 0.65 - (b === B.DEEP ? 0.5 * (1 - aq) : 0) : BIOMES[b].speed * (1 - 0.22 * aq);
      return sp - Math.abs(world.heat[t] - this.traits[tr + T.climate] / 255);
    };
    const here = goodness(px, py), g1 = goodness(px + ch * 55 - sh * 30, py + sh * 55 + ch * 30), g2 = goodness(px + ch * 55 + sh * 30, py + sh * 55 - ch * 30);
    let hazard = 0;
    for (const z of climate.hazards) {
      const d = Math.sqrt((z.x - px) ** 2 + (z.y - py) ** 2);
      if (d < z.radius) {
        const hurt = z.damage * dt * (z.type === 1 ? 1 - this.aquatic[s] : 1) * 0.5;
        this.hurt(s, hurt, z.x, z.y);
        if (this.health[s] <= 0 && this.config.mortality) { this.die(s, "exposure"); return; }
      }
      hazard = Math.max(hazard, 1 - Math.max(0, d - z.radius) / 90);
    }

    // --- the brain's view of the world -------------------------------------------------------------
    const speed = Math.sqrt(this.vx[s] ** 2 + this.vy[s] ** 2);
    inp[10] = speed / 60;
    inp[11] = this.turn[s];
    inp[12] = 1;
    inp[13] = (2 * this.energy[s]) / this.eMax[s] - 1;
    inp[14] = Math.min(1, this.pain[s] / 8);
    const fw = foodW > 0 ? Math.min(1, 0.35 + foodW) : 0;
    inp[15] = foodF * fw; inp[16] = foodS * fw;
    if (otherBest < 1e9) { const w = 0.3 + 0.7 * Math.max(0, otherD); inp[17] = otherF * w; inp[18] = otherS * w; }
    let kin = 0;
    if (ownSlot >= 0) {
      const w = 1 - 0.7 * Math.min(1, ownBest / Math.max(sight, smell));
      kin = markerSimilarity(myMark, this.marker[ownSlot]);
      inp[19] = ownF * w; inp[20] = ownS * w; inp[21] = kin;
      if (!(les & LESION.memory)) {
        if (this.friend[s] >= 0) inp[35] += Math.max(0, markerSimilarity(this.friend[s], this.marker[ownSlot]) * 2 - 1);
        if (this.foe[s] >= 0) inp[35] -= Math.max(0, markerSimilarity(this.foe[s], this.marker[ownSlot]) * 2 - 1);
      }
    }
    inp[22] = Math.min(1, crowd / 12);
    inp[23] = here; inp[24] = (g1 + g2) * 0.5 - here; inp[25] = g1 - g2;
    inp[26] = Math.max(0, hazard);
    inp[27] = clamp(aF, -1, 1); inp[28] = clamp(aS, -1, 1); inp[29] = clamp(bF, -1, 1); inp[30] = clamp(bS, -1, 1);
    if (!(les & LESION.memory)) { this.recall(s, 0, 3, 31, ch, sh, foodW > 0); this.recall(s, 3, 5, 33, ch, sh, false); }
    inp[36] = climate.daylight;
    inp[37] = Math.min(1, 2 * Math.abs(world.heat[tile] + 0.1 * climate.season - this.traits[tr + T.climate] / 255));
    const cx = s * N_CTX;
    if (!(les & LESION.context)) for (let i = 0; i < N_CTX; i++) inp[38 + i] = this.context[cx + i];

    // --- learn from what the last actions brought, then think -----------------------------------------
    const lp = s * PLASTIC_COUNT;
    const learns = this.learnRate[s] > 0 && !(les & LESION.learning);
    reward += this.reward[s];
    this.reward[s] = 0;
    // Only the unexpected teaches: the difference from this organism's own running average of reward.
    const surprise = clamp(reward, -1.5, 1.5) - this.expected[s];
    this.expected[s] += surprise * 0.03;
    if (learns && Math.abs(surprise) > 0.02) {
      const k = this.learnRate[s] * surprise;
      for (let i = lp; i < lp + PLASTIC_COUNT; i++) this.learned[i] = clamp(this.learned[i] + k * this.eligibility[i], -1.2, 1.2);
    }
    // Exploration: strong in the young, fading by age 100 as in the original "learning mode". It is added
    // before the squashing function, and the trace credits only its fresh part, which makes the update
    // an unbiased estimate of which way more reward lies.
    const { H1, H2, out, fresh_: fresh } = this, np = s * N_MOTOR;
    const wander = (this.traits[tr + T.curiosity] / 255) * 0.6 * (0.2 + 0.8 * Math.max(0, 1 - this.age[s] / 100));
    for (let j = 0; j < N_MOTOR; j++) { fresh[j] = wander * this.rng.gauss(); this.noise[np + j] = this.noise[np + j] * 0.7 + fresh[j]; }
    think(this.weights, s * WEIGHT_COUNT, inp, H1, H2, out, learns ? this.learned : null, lp, this.noise, np);
    if (les & LESION.hidden) this.reflexOnly(s);
    if (learns) {
      let power = 1; // normalised by input energy, so a step means the same in every situation
      for (let i = 0; i < N_H2; i++) power += H2[i] * H2[i];
      for (let i = 0; i < N_IN; i++) power += inp[i] * inp[i];
      for (let j = 0, p = lp; j < N_MOTOR; j++) {
        const z = fresh[j] / power;
        for (let i = 0; i < N_H2; i++, p++) this.eligibility[p] = this.eligibility[p] * 0.88 + z * H2[i];
        for (let i = 0; i < N_IN; i++, p++) this.eligibility[p] = this.eligibility[p] * 0.88 + z * inp[i];
      }
    }

    // --- act ---------------------------------------------------------------------------------------
    const rest = (this.rest[s] = out[7] > 0.2 ? 1 : 0);
    this.thrust[s] = Math.max(0, out[0]); // forward only, as in the original
    this.turn[s] = out[1];
    this.callA[s] = out[3] > 0.15 ? out[3] : 0;
    this.callB[s] = out[4] > 0.15 ? out[4] : 0;
    if (this.callA[s] || this.callB[s]) this.totals.calls += dt;
    if (!(les & LESION.context)) for (let i = 0; i < N_CTX; i++) this.context[cx + i] = out[8 + i];
    this.pain[s] *= 0.85;

    if (out[2] > 0 && target >= 0 && this.cooldown[s] <= 0 && this.alive[target]) {
      act = this.predator[target] === pred || pred ? A.ATTACKING : A.DEFENDING;
      this.attack(s, target);
    }
    if (out[5] > 0.3 && touching >= 0 && this.alive[touching] && !(les & LESION.sharing) && this.energy[s] > 0.25 * this.eMax[s]) {
      const gift = Math.min(6 * dt * out[5], this.eMax[touching] - this.energy[touching]);
      if (gift > 0) {
        this.energy[s] -= gift;
        this.energy[touching] += gift * 0.9;
        this.shared[s] += gift;
        this.friend[touching] = myMark;
        this.totals.shares++;
        this.totals.sharedEnergy += gift;
        this.totals.sharedKinship += gift * markerSimilarity(myMark, this.marker[touching]);
        act = A.SHARING;
      }
    }
    const patience = 0.5 + 0.42 * (this.traits[tr + T.patience] / 255);
    if (this.config.births && out[6] > -0.5 && this.breedWait[s] <= 0 && this.age[s] > 12 && this.energy[s] > patience * this.eMax[s]) this.breed(s, ownSlot, ownBest);

    // Camouflage: how far away others can notice this body on this ground.
    const toneGap = Math.abs(this.traits[tr + T.tone] - BIOMES[biome].tone) / 255, hueGap = Math.min(1, Math.abs(this.traits[tr + T.hue] - BIOMES[biome].hue) / 90);
    this.conspicuous[s] = clamp(0.45 + 0.3 * toneGap + 0.25 * hueGap + 0.2 * Math.min(1, speed / 70), 0.45, 1.1);

    // --- describe, without influencing anything ----------------------------------------------------
    if (act === A.WANDERING || act === A.PATROLLING) {
      const toward = (f: number, sd: number) => (speed > 8 ? f * this.vx[s] * ch + f * this.vy[s] * sh + sd * (this.vy[s] * ch - this.vx[s] * sh) : 0) / Math.max(speed, 1);
      if (otherBest < 1e9 && pred && toward(otherF, otherS) > 0.6) act = A.CHASING;
      else if (otherBest < 1e9 && !pred && toward(otherF, otherS) < -0.4) act = A.FLEEING;
      else if (foodW > 0 && toward(foodF, foodS) > 0.6) act = A.SEEKING_FOOD;
      else if (rest) act = A.RESTING;
      else if (foodW === 0 && toward(inp[31], inp[32]) > 0.3) act = A.RECALLING;
      else if (this.callA[s] + this.callB[s] > 0.6) act = A.CALLING;
      else if (crowd > 3 && ownSlot >= 0 && toward(ownF, ownS) > 0.7) act = A.GATHERING;
    }
    this.action[s] = act;
    const p = s * PROFILE_COUNT, P = this.profile, ema = 0.02;
    const track = (i: number, v: number) => { P[p + i] += (v - P[p + i]) * ema; };
    track(0, Math.min(1.5, speed / 60));
    track(1, Math.min(1, crowd / 8) * (ownSlot >= 0 ? 0.5 + 0.5 * ownF : 0));
    track(2, act === A.ATTACKING || act === A.DEFENDING ? 1 : act === A.CHASING ? 0.4 : 0);
    if (otherBest < 1e9) track(3, -(otherF * this.vx[s] * ch + otherF * this.vy[s] * sh + otherS * (this.vy[s] * ch - this.vx[s] * sh)) / Math.max(speed, 20));
    track(4, Math.abs(this.turn[s]));
    track(5, act === A.EATING || act === A.SEEKING_FOOD || act === A.RECALLING ? 1 : 0);
    track(6, rest);

    if (this.watch.id === this.id[s]) { this.watch.inputs.set(inp); this.watch.h1.set(H1); this.watch.h2.set(H2); this.watch.outputs.set(out); }
  }

  /** Recomputes outputs from direct links only: the "simple organism" used in experiments. */
  private reflexOnly(s: number) {
    const w = this.weights, base = s * WEIGHT_COUNT + WEIGHT_COUNT - N_IN * N_OUT;
    for (let j = 0; j < N_OUT; j++) {
      let v = 0;
      for (let i = 0; i < N_IN; i++) v += w[base + j * N_IN + i] * this.inp[i];
      if (j < N_MOTOR) v += this.noise[s * N_MOTOR + j];
      this.out[j] = v / (1 + Math.abs(v));
    }
  }

  private remember(s: number, from: number, to: number, x: number, y: number, strength: number) {
    if (!this.memKeep[s]) return;
    const m = this.mem, o = s * 15;
    let slot = from;
    for (let i = from; i < to; i++) {
      const q = o + i * 3;
      if (m[q + 2] > 0 && (m[q] - x) ** 2 + (m[q + 1] - y) ** 2 < 6400) { slot = i; break; }
      if (m[q + 2] < m[o + slot * 3 + 2]) slot = i;
    }
    const q = o + slot * 3;
    m[q] = x; m[q + 1] = y;
    m[q + 2] = Math.min(1, Math.max(m[q + 2], 0) + strength);
  }

  /** Turns the strongest usable memory into a direction. A remembered meadow found bare is soon forgotten. */
  private recall(s: number, from: number, to: number, input: number, ch: number, sh: number, foodHere: boolean) {
    const m = this.mem, keep = this.memKeep[s];
    if (!keep) return;
    let best = 0.05;
    for (let i = from; i < to; i++) {
      const q = s * 15 + i * 3;
      if (m[q + 2] <= 0) continue;
      m[q + 2] *= keep;
      const dx = m[q] - this.x[s], dy = m[q + 1] - this.y[s], d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      if (from === 0 && d < 45 && !foodHere) m[q + 2] *= 0.6;
      if (d < 30 && from === 0) continue;
      const w = m[q + 2] * (from === 0 ? 1 : Math.max(0, 1 - d / 250));
      if (w > best) { best = w; this.inp[input] = ((dx * ch + dy * sh) / d) * w; this.inp[input + 1] = ((dy * ch - dx * sh) / d) * w; }
    }
  }

  private hurt(s: number, amount: number, x: number, y: number) {
    this.health[s] -= amount;
    this.pain[s] += amount;
    this.reward[s] -= (amount / 10) * (this.traits[s * TRAIT_COUNT + T.aversion] / 128);
    this.remember(s, 3, 5, x, y, 0.6);
  }

  private attack(s: number, o: number) {
    this.cooldown[s] = 0.4;
    this.energy[s] -= 0.5;
    const hit = this.bite[s] * (1 - this.armour[o]);
    this.hurt(o, hit, this.x[s], this.y[s]);
    if (this.predator[s] === this.predator[o]) this.foe[o] = this.marker[s];
    if (this.spike[o] > 0.5) this.hurt(s, this.spike[o] * (1 - this.armour[s]), this.x[o], this.y[o]);
    if (this.predator[s]) {
      const drawn = Math.min(hit * 0.8, this.eMax[s] - this.energy[s]);
      this.energy[s] += drawn;
      this.foraged[s] += drawn;
      this.reward[s] += (hit / 12) * (this.traits[s * TRAIT_COUNT + T.appetite] / 128);
    }
    if (this.config.mortality && this.health[o] <= 0 && this.alive[o]) {
      this.kills[s]++;
      this.die(o, "killed");
      if (this.kills[s] === 1 && this.totals.killed === 1) this.log("kill", "First blood: a hunter makes its first kill", 3, s);
    }
    if (this.config.mortality && this.health[s] <= 0) { if (this.alive[s]) this.kills[o]++; this.die(s, "killed"); }
  }

  private breed(s: number, near: number, nearD: number) {
    const preds = this.predator[s];
    if (this.births.length + this.n >= this.cap) return;
    if (preds && this.counts().predators > this.cap * 0.25) return;
    let src = s;
    if (!this.config.selection) { // drift control: the birth happens, but a random individual's genes are used
      do src = this.active[this.rng.int(this.n)]; while (this.predator[src] !== preds || !this.alive[src]);
    }
    const a = src * TRAIT_COUNT, traits = new Uint8Array(TRAIT_COUNT), weights = new Float32Array(WEIGHT_COUNT);
    let mate = -1;
    if (this.config.selection && near >= 0 && nearD < 90 && this.alive[near] && this.age[near] > 12 && this.rng.next() < this.traits[a + T.outcross] / 255) {
      const d = geneticDistance(this.traits.subarray(a, a + TRAIT_COUNT), this.marker[s], this.traits.subarray(near * TRAIT_COUNT, (near + 1) * TRAIT_COUNT), this.marker[near]);
      if (d < 0.16) mate = near;
    }
    const marker = reproduce(
      this.rng, this.traits.subarray(a, a + TRAIT_COUNT), this.weights.subarray(src * WEIGHT_COUNT, (src + 1) * WEIGHT_COUNT), this.marker[src],
      mate < 0 ? null : this.traits.subarray(mate * TRAIT_COUNT, (mate + 1) * TRAIT_COUNT), mate < 0 ? null : this.weights.subarray(mate * WEIGHT_COUNT, (mate + 1) * WEIGHT_COUNT), mate < 0 ? 0 : this.marker[mate],
      traits, weights, this.config.mutation);
    if (mate >= 0) this.totals.sexual++;
    const share = 0.25 + 0.3 * (this.traits[s * TRAIT_COUNT + T.brood] / 255), given = this.energy[s] * share;
    this.energy[s] -= given + 6;
    this.breedWait[s] = 9;
    this.offspring[s]++;
    this.births.push({
      g: { predator: !!preds, marker, traits, weights, generation: this.generation[src] + 1, lineage: this.lineage[src], species: this.speciesOf[src], dynasty: !!this.dynasty[src] },
      x: this.x[s] - cos(this.heading[s]) * this.radius[s] * 2, y: this.y[s] - sin(this.heading[s]) * this.radius[s] * 2, energy: given * 0.92, lesion: this.lesion[s],
    });
  }

  // === vegetation =================================================================================

  addItem(type: number, x: number, y: number, energy: number): number {
    const i = this.itemFree.length ? this.itemFree.pop()! : this.itemTop < this.config.maxItems ? this.itemTop++ : -1;
    if (i < 0) return -1;
    x = clamp(x, 4, this.world.size - 4);
    y = clamp(y, 4, this.world.size - 4);
    const f = this.world.fertility[this.world.tileAt(x, y)];
    this.iType[i] = type; this.ix[i] = x; this.iy[i] = y;
    this.iMax[i] = type === PLANT ? 8 + 20 * Math.min(1, f) : energy;
    this.ie[i] = Math.min(energy, this.iMax[i]);
    this.iWait[i] = 1;
    this.itemCount++;
    this.itemVersion++;
    return i;
  }
  removeItem(i: number) {
    this.iType[i] = 0;
    this.itemCount--;
    this.itemFree.push(i);
    this.itemVersion++;
  }
  private germinate(fullness: number) {
    const [x, y] = this.randomLand(), f = this.world.fertility[this.world.tileAt(x, y)];
    if (this.rng.next() < f) this.addItem(PLANT, x, y, (8 + 20 * Math.min(1, f)) * fullness);
  }

  /** Each plant is visited once a second: it grows with fertility and rain, and spreads when mature. */
  private growPlants() {
    const phase = this.tick % 10, wet = this.climate.weather === "clear" ? 1 : 1.35, warm = 1 + 0.3 * this.climate.season;
    for (let i = phase; i < this.itemTop; i += 10) {
      if (!this.iType[i]) continue;
      if (this.iType[i] === MEAT) { if ((this.ie[i] -= 0.3) < 0.5) this.removeItem(i); continue; }
      const f = this.world.fertility[this.world.tileAt(this.ix[i], this.iy[i])];
      if (f < 0.02) { this.ie[i] -= 0.8; if (this.ie[i] < 0.5) this.removeItem(i); continue; }
      if (this.iWait[i] > 0) { this.iWait[i]--; continue; }
      this.ie[i] = Math.min(this.iMax[i], this.ie[i] + 0.6 * (0.25 + f) * (0.45 + 0.55 * this.ie[i] / this.iMax[i]) * wet * warm);
      if (this.ie[i] >= this.iMax[i] * 0.95 && this.rng.next() < 0.05 * f) {
        this.iWait[i] = 4;
        const a = this.rng.range(-3.14, 3.14), d = this.rng.range(30, 80), nx = this.ix[i] + cos(a) * d, ny = this.iy[i] + sin(a) * d;
        if (nx < 4 || ny < 4 || nx > this.world.size - 4 || ny > this.world.size - 4) continue;
        const g = this.world.fertility[this.world.tileAt(nx, ny)], c = this.cellOf(nx, ny);
        if (g > 0.05 && this.pStart[c + 1] - this.pStart[c] < 1 + 6 * g) this.addItem(PLANT, nx, ny, 3);
      }
    }
    if (this.rng.next() < 0.7 * (1 - this.itemCount / this.config.maxItems)) this.germinate(0.15);
  }

  // === bookkeeping ================================================================================

  counts() {
    let predators = 0;
    for (let k = 0; k < this.n; k++) predators += this.predator[this.active[k]];
    return { prey: this.n - predators, predators };
  }

  private everySecond() {
    const { prey, predators } = this.counts();
    for (let k = 0; k < this.n; k++) {
      const s = this.active[k], kind = this.predator[s];
      this.rankOf(s);
      if (this.age[s] > 8 && (this.tick / 10 + this.id[s]) % 4 === 0) {
        this.profileStats[kind].add(this.profile, s * PROFILE_COUNT);
        this.personality[s] = classifyPersonality(!!kind, this.profile, s * PROFILE_COUNT, this.profileStats[kind]);
      }
    }
    if (!this.config.rescue) return;
    if (prey === 0) { this.collapse(false); return; }
    if (this.config.predators && predators === 0 && this.tick > 100 && prey > this.cap * 0.15) { this.collapse(true); return; }
    if (this.tick % 20 === 0) {
      if (prey < this.cap * 0.1) this.immigrate(false);
      if (this.config.predators && predators < Math.max(3, this.cap * 0.012) && prey > this.cap * 0.15) this.immigrate(true);
    }
  }

  private collapse(predator: boolean) {
    this.epoch++;
    this.log("extinction", `${predator ? "Hunters" : "Grazers"} have died out. Era ${this.epoch} begins from the gene bank`, 5);
    for (let i = 0; i < Math.round(this.cap * (predator ? 0.03 : 0.15)); i++) this.immigrate(predator);
  }

  /** Half from the gene bank with light mutation, half fresh: the original reseeding rule. */
  private immigrate(predator: boolean) {
    const saved = this.rng.next() < 0.5 ? this.bank.draw(this.rng, predator) : null;
    const g = saved ? { ...this.child(saved, true), generation: saved.generation + 1, dynasty: true } : this.fresh(predator);
    const [x, y] = this.randomLand();
    if (this.spawn(g, x, y) >= 0) this.totals.immigrants++;
  }

  /**
   * Elite and apex. The original thresholds remain as the entry condition; on top of them an organism
   * must have reproduced and rank in the top 15% / 3% of recent lives of its own kind.
   */
  private rankOf(s: number) {
    const pred = this.predator[s], age = this.age[s], kills = this.kills[s], kids = this.offspring[s];
    const elite = pred ? kills >= 2 || (kills >= 1 && age > 20) : age > 30;
    const apex = pred ? kills >= 4 || (kills >= 2 && age > 40) : age > 60;
    const score = this.score(s);
    const now = apex && kids >= 3 && score > this.bank.quantile(!!pred, 0.97) ? 2 : elite && kids >= 1 && score > this.bank.quantile(!!pred, 0.85) ? 1 : 0;
    if (now > this.rank[s]) {
      this.log(now === 2 ? "apex" : "elite", `${this.species.get(this.speciesOf[s])?.name ?? "An organism"} reaches ${now === 2 ? "apex" : "elite"} rank`, now === 2 ? 3 : 1, s);
      if (now === 2) this.bank.offer(this, s);
    }
    this.rank[s] = Math.max(now, this.rank[s]);
  }

  private record() {
    const { prey, predators } = this.counts();
    const sums = [new Array(TRAIT_COUNT).fill(0), new Array(TRAIT_COUNT).fill(0)];
    for (let k = 0; k < this.n; k++) {
      const s = this.active[k], row = sums[this.predator[s]];
      for (let i = 0; i < TRAIT_COUNT; i++) row[i] += this.traits[s * TRAIT_COUNT + i];
    }
    const mean = (row: number[], n: number) => row.map((v) => (n ? Math.round((v / n) * 10) / 10 : 0));
    const t = this.totals, m = this.marks, living = [...this.species.values()].filter((q) => q.extinctAt < 0).length;
    this.history.push({
      t: this.time, prey, predators, plants: this.itemCount, species: living, diversity: this.diversity(), generation: this.maxGeneration,
      births: t.births - m.births, kills: t.killed - m.killed, shares: t.shares - m.shares, calls: Math.round(t.calls - m.calls),
      foraging: (t.eaten - m.eaten) / Math.max(1, t.distance - m.distance) * 100,
      traits: { prey: mean(sums[0], prey), predators: mean(sums[1], predators) },
    });
    this.marks = { births: t.births, killed: t.killed, shares: t.shares, calls: t.calls, eaten: t.eaten, distance: t.distance };
    if (this.history.length > 400) { // keep the whole story at half the resolution
      this.history = this.history.filter((_, i) => i % 2 === 1);
      this.historyStride *= 2;
    }
    for (const sp of this.species.values()) // forget brief side branches, keep notable ones
      if (sp.extinctAt >= 0 && this.time - sp.extinctAt > 60 && sp.peak < 8) this.species.delete(sp.id);
  }

  /** Mean genetic distance over sampled pairs of the same kind. */
  diversity(): number {
    let sum = 0, n = 0;
    for (let k = 0; k < Math.min(this.n - 1, 80); k++) {
      const a = this.active[(k * 7) % this.n], b = this.active[(k * 13 + 1) % this.n];
      if (a === b || this.predator[a] !== this.predator[b]) continue;
      sum += geneticDistance(this.traits.subarray(a * TRAIT_COUNT, (a + 1) * TRAIT_COUNT), this.marker[a], this.traits.subarray(b * TRAIT_COUNT, (b + 1) * TRAIT_COUNT), this.marker[b]);
      n++;
    }
    return n ? sum / n : 0;
  }

  private uniqueName(name: string): string {
    const taken = new Set([...this.species.values()].map((q) => q.name)), roman = ["", " ii", " iii", " iv", " v", " vi", " vii", " viii", " ix", " x"];
    for (let k = 0; ; k++) { const n = name + (roman[k] ?? ` ${k + 1}`); if (!taken.has(n)) return n; }
  }
  edit(e: Edit) { this.world.edit(e); }

  log(type: string, text: string, importance: number, s = -1) {
    this.events.push({ t: this.time, type, text, importance, x: s < 0 ? 0 : this.x[s], y: s < 0 ? 0 : this.y[s], id: s < 0 ? 0 : this.id[s] });
    if (this.events.length > 160) this.events.splice(0, this.events.length - 160);
  }

  /** @internal state access for persistence */
  internals() { return { free: this.free, itemFree: this.itemFree, marks: this.marks }; }
  setInternals(v: { free: number[]; itemFree: number[]; marks: Sim["marks"] }) { this.free = v.free; this.itemFree = v.itemFree; this.marks = v.marks; }
}

export const speedOf = (sim: Sim, s: number) => Math.sqrt(sim.vx[s] ** 2 + sim.vy[s] ** 2);
export { lerp };
