// Plain-language observations about a world: successor of the original statistics_analyzer.py.
import type { HistoryPoint, Sim } from "./sim.ts";
import { TRAITS, T } from "./genome.ts";

export type Health = "thriving" | "steady" | "strained" | "critical";
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);

export function trend(values: number[]): "rising" | "falling" | "steady" {
  if (values.length < 6) return "steady";
  const k = Math.floor(values.length / 3), a = mean(values.slice(0, k)), b = mean(values.slice(-k));
  const d = (b - a) / Math.max(1e-6, Math.abs(a));
  return d > 0.12 ? "rising" : d < -0.12 ? "falling" : "steady";
}

export function assess(sim: Sim): { health: Health; insights: string[] } {
  const h = sim.history.slice(-24), now = h.at(-1);
  if (!now || h.length < 4) return { health: "steady", insights: ["The founders are still finding their feet."] };
  const out: string[] = [];
  const prey = trend(h.map((p) => p.prey)), food = trend(h.map((p) => p.plants)), div = now.diversity;
  let health: Health = "steady";
  if (now.prey < sim.cap * 0.1 || (sim.config.predators && now.predators === 0)) health = "critical";
  else if (div < 0.05 || prey === "falling") health = "strained";
  else if (now.prey > sim.cap * 0.4 && div > 0.1) health = "thriving";
  if (div < 0.05) out.push("Genetic diversity is low: one lineage dominates, and a new pressure could hit everyone at once.");
  if (prey === "falling" && food === "falling") out.push("Grazers are outpacing the plants. Expect a famine.");
  if (prey === "rising") out.push("Grazers are multiplying.");
  if (sim.config.predators && now.predators > now.prey * 0.6) out.push("Hunters are unusually common, so many are living off carrion or each other.");
  const shift = drift(sim.history);
  for (const s of shift.slice(0, 2)) out.push(`${s.kind} are evolving ${s.up ? "more" : "less"} ${LABEL[s.trait] ?? s.trait}.`);
  if (now.shares > now.births * 4 && now.shares > 60) out.push("Food sharing is common right now.");
  if (!out.length) out.push("Numbers are holding steady.");
  return { health, insights: out.slice(0, 4) };
}

const LABEL: Partial<Record<string, string>> = {
  size: "body mass", membrane: "membrane thickness", elongation: "streamlining", flagella: "flagella", feelers: "feelers", spikes: "spines", jaw: "bite force",
  sight: "eyesight", field: "field of view", smell: "sense of smell", hearing: "hearing", tempo: "haste", aquatic: "swimming ability", brood: "investment in each offspring",
  patience: "reserve before breeding", memory: "memory", plasticity: "learning ability", curiosity: "exploration", mutability: "mutability", outcross: "sexual reproduction",
};

/** Traits that moved furthest since the start of the record. */
export function drift(history: HistoryPoint[]): { kind: string; trait: string; change: number; up: boolean }[] {
  if (history.length < 10) return [];
  const k = Math.max(3, Math.floor(history.length / 8)), res: { kind: string; trait: string; change: number; up: boolean }[] = [];
  for (const kind of ["prey", "predators"] as const) {
    const a = history.slice(0, k).filter((p) => p[kind] > 0), b = history.slice(-k).filter((p) => p[kind] > 0);
    if (!a.length || !b.length) continue;
    for (const t of TRAITS) {
      if (!(t in LABEL)) continue;
      const c = mean(b.map((p) => p.traits[kind][T[t]])) - mean(a.map((p) => p.traits[kind][T[t]]));
      if (Math.abs(c) > 25) res.push({ kind: kind === "prey" ? "Grazers" : "Hunters", trait: t, change: c, up: c > 0 });
    }
  }
  return res.sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
}
