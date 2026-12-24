// The original achievements (written but never connected to its game), adapted to larger worlds.
import type { Sim } from "./sim.ts";
import { PERSONALITIES } from "./personality.ts";

export interface Achievement { id: string; name: string; text: string; tier: "bronze" | "silver" | "gold" | "platinum"; test: (s: Sim) => boolean }
const some = (s: Sim, f: (slot: number) => boolean) => { for (let k = 0; k < s.n; k++) if (f(s.active[k])) return true; return false; };
const PACK = PERSONALITIES.indexOf("PACK_HUNTER");

export const ACHIEVEMENTS: Achievement[] = [
  { id: "first_blood", name: "First blood", text: "Witness a hunter's first kill", tier: "bronze", test: (s) => s.totals.killed > 0 },
  { id: "population_boom", name: "Population boom", text: "Fill 90% of the world's capacity", tier: "silver", test: (s) => s.n >= s.cap * 0.9 },
  { id: "survivor", name: "Survivor", text: "A grazer reaches elite rank", tier: "bronze", test: (s) => some(s, (i) => !s.predator[i] && s.rank[i] > 0) },
  { id: "apex_predator", name: "Apex predator", text: "A hunter reaches apex rank", tier: "gold", test: (s) => some(s, (i) => !!s.predator[i] && s.rank[i] === 2) },
  { id: "generation_5", name: "Five generations", text: "Reach generation 5", tier: "bronze", test: (s) => s.maxGeneration >= 5 },
  { id: "generation_25", name: "Deep roots", text: "Reach generation 25", tier: "silver", test: (s) => s.maxGeneration >= 25 },
  { id: "generation_100", name: "Centennial", text: "Reach generation 100", tier: "platinum", test: (s) => s.maxGeneration >= 100 },
  { id: "mass_extinction", name: "Extinction event", text: "Lose every hunter or every grazer", tier: "bronze", test: (s) => s.epoch > 1 },
  { id: "diversity", name: "Many shapes", text: "Ten species alive at once after 10 minutes", tier: "silver", test: (s) => s.time > 600 && (s.history.at(-1)?.species ?? 0) >= 10 },
  { id: "pack_hunters", name: "Pack hunters", text: "Five hunters living as a pack", tier: "gold", test: (s) => { let n = 0; for (let k = 0; k < s.n; k++) if (s.personality[s.active[k]] === PACK) n++; return n >= 5; } },
  { id: "generosity", name: "Gift economy", text: "1,000 gifts of food between organisms", tier: "gold", test: (s) => s.totals.shares >= 1000 },
  { id: "marathon", name: "Marathon", text: "An organism lives 300 seconds", tier: "platinum", test: (s) => some(s, (i) => s.age[i] > 300) },
];
