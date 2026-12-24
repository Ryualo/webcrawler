// Portable files. Both formats are versioned, checksummed, and refer to traits by name, so traits can
// be added later without breaking old files.
//   .gene       one organism's inheritance, as readable JSON
//   .emulution  a whole world, bit-exact: a loaded world continues exactly as the saved one would have
import { crc32, clamp } from "./math.ts";
import { BRAIN_VERSION, WEIGHT_COUNT, N_CTX, N_IN, N_H1, N_H2, N_OUT, N_MOTOR, PLASTIC_COUNT, embedLegacyBrain } from "./brain.ts";
import { TRAITS, TRAIT_COUNT, T, dnaOf, parseDna, randomTraits, type Genome } from "./genome.ts";
import { Rng } from "./math.ts";
import { PROFILE_COUNT } from "./personality.ts";
import { Sim, type SimConfig } from "./sim.ts";
import type { WorldSpec } from "./world.ts";

export class FormatError extends Error {}

const toBase64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

// === .gene ======================================================================================
export const GENE_FORMAT = 1;
export interface GeneMeta { species: string; world: string; personality: string; offspring: number; age: number; kills: number; rank: string }

export function encodeGene(g: Genome, meta: Partial<GeneMeta> = {}): string {
  const weights = toBase64(bytesOf(g.weights));
  const dna = dnaOf(g.marker, g.traits);
  return JSON.stringify({
    format: "emulution.gene", version: GENE_FORMAT,
    kind: g.predator ? "predator" : "prey", dna,
    traits: Object.fromEntries(TRAITS.map((n, i) => [n, g.traits[i]])),
    brain: { version: BRAIN_VERSION, layers: [N_IN, N_H1, N_H2, N_OUT], recurrent: N_CTX, reflexes: true, encoding: "float32-le-base64", weights },
    lineage: { species: meta.species ?? "", generation: g.generation, founder: g.lineage, dynasty: g.dynasty },
    origin: { world: meta.world ?? "", personality: meta.personality ?? "", rank: meta.rank ?? "", offspring: meta.offspring ?? 0, age: meta.age ?? 0, kills: meta.kills ?? 0 },
    checksum: crc32(new TextEncoder().encode(dna + weights)).toString(16),
  }, null, 1);
}

export function decodeGene(text: string): { genome: Genome; meta: GeneMeta } {
  let f: any;
  try { f = JSON.parse(text); } catch { throw new FormatError("This is not a .gene file."); }
  if (f?.format !== "emulution.gene") throw new FormatError("This is not a .gene file.");
  if (!(f.version <= GENE_FORMAT)) throw new FormatError("This .gene file was made by a newer version of Emulution.");
  if (f.brain?.version !== BRAIN_VERSION) throw new FormatError(`This genome has brain version ${f.brain?.version}; this version reads ${BRAIN_VERSION}.`);
  if (typeof f.dna !== "string" || typeof f.brain.weights !== "string" || crc32(new TextEncoder().encode(f.dna + f.brain.weights)).toString(16) !== f.checksum)
    throw new FormatError("This .gene file is damaged: its checksum does not match.");
  const raw = fromBase64(f.brain.weights);
  if (raw.length !== WEIGHT_COUNT * 4) throw new FormatError("This .gene file has the wrong number of neural weights.");
  const weights = new Float32Array(raw.buffer);
  if (!weights.every(Number.isFinite)) throw new FormatError("This .gene file contains invalid neural weights.");
  const { marker, traits: fromDna } = parseDna(f.dna);
  const names = Object.keys(f.traits ?? {});
  const traits = new Uint8Array(TRAIT_COUNT).fill(100); // traits unknown to the file get a neutral value
  names.forEach((n, i) => {
    if (!(n in T)) return;
    if (fromDna && fromDna[i] !== f.traits[n]) throw new FormatError("This .gene file is inconsistent: DNA and traits disagree.");
    traits[T[n as keyof typeof T]] = clamp(f.traits[n] | 0, 0, 255);
  });
  const s = (v: unknown) => String(v ?? "").slice(0, 60), n = (v: unknown) => (Number.isFinite(v) ? (v as number) : 0);
  return {
    genome: { predator: f.kind === "predator", marker, traits, weights, generation: n(f.lineage?.generation), lineage: 0, species: 0, dynasty: true },
    meta: { species: s(f.lineage?.species), world: s(f.origin?.world), personality: s(f.origin?.personality), rank: s(f.origin?.rank), offspring: n(f.origin?.offspring), age: n(f.origin?.age), kills: n(f.origin?.kills) },
  };
}

// === original project's evolution_vault/generation_history.json ====================================
/** Reads the original vault. Brains and DNA are kept exactly; traits it never had are filled in, seeded by its DNA. */
export function importLegacyVault(text: string): Genome[] {
  let hist: any;
  try { hist = JSON.parse(text); } catch { throw new FormatError("This is not a generation_history.json file."); }
  const found: Genome[] = [], seen = new Set<number>();
  for (const [gen, data] of Object.entries<any>(hist ?? {}))
    for (const kind of ["pred", "prey"] as const)
      for (const c of Array.isArray(data?.[kind]) ? data[kind] : []) {
        try {
          const weights = embedLegacyBrain(c.w1, c.w2, c.w3), key = crc32(bytesOf(weights));
          if (seen.has(key)) continue;
          seen.add(key);
          const { marker } = parseDna(String(c.dna).slice(0, 8));
          found.push({ predator: kind === "pred", marker, traits: randomTraits(new Rng(marker + 1), kind === "pred"), weights, generation: Number(gen) || 0, lineage: 0, species: 0, dynasty: true });
        } catch { /* one unreadable record must not lose the others */ }
      }
  if (!found.length) throw new FormatError("No readable genomes were found in this file.");
  return found;
}

// === .emulution ====================================================================================
export const WORLD_FORMAT = 1;
const MAGIC = "EMULUTN1";
/** Per-organism state: name -> values per organism. Everything else is recomputed from genes on load. */
const ROWS = {
  id: 1, predator: 1, dynasty: 1, lesion: 1, marker: 1, generation: 1, lineage: 1, speciesOf: 1, traits: TRAIT_COUNT, weights: WEIGHT_COUNT,
  learned: PLASTIC_COUNT, eligibility: PLASTIC_COUNT, x: 1, y: 1, vx: 1, vy: 1, heading: 1, turn: 1, energy: 1, health: 1, age: 1, pain: 1,
  thrust: 1, rest: 1, callA: 1, callB: 1, context: N_CTX, noise: N_MOTOR, cooldown: 1, breedWait: 1, seed: 1, mem: 15, friend: 1, foe: 1,
  kills: 1, offspring: 1, foraged: 1, travelled: 1, shared: 1, profile: PROFILE_COUNT, personality: 1, action: 1, rank: 1, reward: 1, expected: 1, conspicuous: 1,
} as const;
const ITEMS = ["ix", "iy", "ie", "iMax", "iType", "iWait"] as const;
type Typed = Float32Array | Uint8Array | Uint16Array | Uint32Array | Int32Array;

export interface WorldInfo { spec: WorldSpec; time: number; prey: number; predators: number; generation: number; epoch: number }

export function encodeWorld(sim: Sim): Uint8Array {
  const parts: Uint8Array[] = [], index: { name: string; bytes: number }[] = [];
  const add = (name: string, a: ArrayBufferView) => {
    const b = bytesOf(a), padded = new Uint8Array(Math.ceil(b.length / 4) * 4);
    padded.set(b);
    parts.push(padded);
    index.push({ name, bytes: b.length });
  };
  for (const [name, k] of Object.entries(ROWS)) {
    const src = (sim as any)[name] as Typed, dst = new (src.constructor as any)(sim.n * k) as Typed;
    for (let r = 0; r < sim.n; r++) { const s = sim.active[r]; dst.set(src.subarray(s * k, (s + 1) * k) as any, r * k); }
    add(name, dst);
  }
  for (const name of ITEMS) add("item:" + name, sim[name].slice(0, sim.itemTop));
  sim.bank.entries.forEach((e, i) => { add(`bank:t${i}`, e.genome.traits); add(`bank:w${i}`, e.genome.weights); });
  const payload = concat(parts), inner = sim.internals();
  const header = new TextEncoder().encode(JSON.stringify({
    format: WORLD_FORMAT, brain: BRAIN_VERSION, traits: TRAITS, spec: sim.world.spec, terrain: sim.world.checksum(), config: sim.config,
    count: sim.n, itemTop: sim.itemTop, itemFree: inner.itemFree, itemVersion: sim.itemVersion, marks: inner.marks,
    tick: sim.tick, epoch: sim.epoch, nextId: sim.nextId, nextSpecies: sim.nextSpecies, maxGeneration: sim.maxGeneration, historyStride: sim.historyStride,
    rng: sim.rng.state, climate: { ...sim.climate }, totals: sim.totals,
    profileStats: sim.profileStats.map((p) => [Array.from(p.mean), Array.from(p.variance)]),
    species: [...sim.species.values()], events: sim.events, history: sim.history,
    bank: sim.bank.entries.map((e) => ({ ...e, genome: { ...e.genome, traits: 0, weights: 0 } })), recent: sim.bank.recent,
    index, crc: crc32(payload),
  }));
  const head = new Uint8Array(12);
  head.set(new TextEncoder().encode(MAGIC));
  new DataView(head.buffer).setUint32(8, header.length, true);
  return concat([head, header, new Uint8Array((4 - (header.length % 4)) % 4), payload]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function decodeWorld(bytes: Uint8Array, config: Partial<SimConfig> = {}): Sim {
  if (bytes.length < 12 || new TextDecoder().decode(bytes.subarray(0, 8)) !== MAGIC) throw new FormatError("This is not an Emulution world.");
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  let h: any;
  try { h = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + len))); } catch { throw new FormatError("This world file is damaged."); }
  if (h.format > WORLD_FORMAT || h.brain !== BRAIN_VERSION) throw new FormatError("This world was saved by a different, incompatible version of Emulution.");
  const payload = bytes.subarray(12 + len + ((4 - (len % 4)) % 4));
  if (crc32(payload) !== h.crc) throw new FormatError("This world file is damaged: its checksum does not match.");

  const sections = new Map<string, Uint8Array>();
  let o = 0;
  for (const s of h.index) { sections.set(s.name, payload.slice(o, o + s.bytes)); o += Math.ceil(s.bytes / 4) * 4; }
  const cfg: SimConfig = { ...h.config, ...config };
  cfg.maxOrganisms = Math.max(cfg.maxOrganisms, h.count);
  cfg.maxItems = Math.max(cfg.maxItems, h.itemTop);
  const sim = new Sim(h.spec, cfg);
  if (sim.world.checksum() !== h.terrain) throw new FormatError("This world's terrain cannot be rebuilt by this version.");

  // traits are matched by name, so files from versions with fewer traits still load
  const column = (h.traits as string[]).map((n) => (n in T ? T[n as keyof typeof T] : -1));
  const mapTraits = (src: Uint8Array, dst: Uint8Array, count: number) => {
    dst.fill(100, 0, count * TRAIT_COUNT);
    for (let r = 0; r < count; r++) column.forEach((c, i) => { if (c >= 0) dst[r * TRAIT_COUNT + c] = src[r * column.length + i]; });
  };
  for (const name of Object.keys(ROWS)) {
    const raw = sections.get(name);
    if (!raw) continue;
    const dst = (sim as any)[name] as Typed;
    if (name === "traits") mapTraits(raw, dst as Uint8Array, h.count);
    else dst.set(new (dst.constructor as any)(raw.buffer));
  }
  sim.n = h.count;
  const free: number[] = [];
  for (let i = sim.cap - 1; i >= h.count; i--) free.push(i);
  for (let i = 0; i < h.count; i++) { sim.active[i] = i; sim.alive[i] = 1; sim.express(i); }
  for (const name of ITEMS) { const dst = sim[name]; dst.set(new (dst.constructor as any)(sections.get("item:" + name)!.buffer)); }
  sim.itemTop = h.itemTop;
  sim.itemCount = h.itemTop - h.itemFree.length;
  sim.setInternals({ free, itemFree: h.itemFree, marks: h.marks });
  for (const k of ["itemVersion", "tick", "epoch", "nextId", "nextSpecies", "maxGeneration", "historyStride", "totals", "events", "history"] as const) (sim as any)[k] = h[k];
  sim.rng.state = h.rng;
  Object.assign(sim.climate, h.climate);
  h.profileStats.forEach(([m, v]: number[][], i: number) => { sim.profileStats[i].mean.set(m); sim.profileStats[i].variance.set(v); });
  for (const sp of h.species) sim.species.set(sp.id, sp);
  sim.bank.recent = h.recent;
  sim.bank.entries = h.bank.map((e: any, i: number) => {
    const traits = new Uint8Array(TRAIT_COUNT);
    mapTraits(sections.get(`bank:t${i}`)!, traits, 1);
    return { ...e, genome: { ...e.genome, traits, weights: new Float32Array(sections.get(`bank:w${i}`)!.buffer) } };
  });
  return sim;
}

/** Reads only the header, to list a save without loading it. */
export function worldInfo(sim: Sim): WorldInfo {
  return { spec: sim.world.spec, time: sim.time, ...sim.counts(), generation: sim.maxGeneration, epoch: sim.epoch };
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as any)).arrayBuffer());
}
export const pack = (bytes: Uint8Array) => pipe(bytes, new CompressionStream("gzip"));
export async function unpack(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  try { return await pipe(bytes, new DecompressionStream("gzip")); } catch { throw new FormatError("This world file is damaged."); }
}
