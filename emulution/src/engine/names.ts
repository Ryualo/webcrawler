import { T } from "./genome.ts";
const HEAD = ["Lum", "Vel", "Ory", "Tesh", "Mio", "Cal", "Ner", "Sil", "Pha", "Zor", "Eum", "Dra", "Ko", "Ixo", "Bru", "Ama"];
const MID = ["a", "o", "i", "u", "ae", "e", "io", "y"];
const TAIL = ["phora", "derma", "blasta", "nema", "cyta", "plasma", "monas", "soma", "virga", "bulla", "zoa", "stoma", "pella", "morpha", "globa", "trema"];
const EPITHET: [keyof typeof T, string, string][] = [
  ["size", "magna", "minuta"], ["spikes", "spinosa", "laevis"], ["flagella", "velox", "tarda"], ["sight", "oculata", "caeca"],
  ["elongation", "longa", "rotunda"], ["membrane", "robusta", "tenuis"], ["feelers", "tentans", "nuda"], ["aquatic", "natans", "terrena"],
  ["pattern", "picta", "simplex"], ["smell", "sagax", "vaga"],
];
/** A Latin-like name: the genus from the lineage marker, the epithet from the most unusual trait. */
export function speciesName(marker: number, traits: ArrayLike<number>, id: number): string {
  let best = EPITHET[0], gap = 0;
  for (const e of EPITHET) {
    const base = e[0] === "spikes" || e[0] === "flagella" || e[0] === "feelers" || e[0] === "elongation" ? 45 : 100;
    const g = Math.abs(traits[T[e[0]]] - base);
    if (g > gap) { gap = g; best = e; }
  }
  const high = traits[T[best[0]]] > 70;
  return `${HEAD[marker & 15]}${MID[(marker >> 4) & 7]}${TAIL[(marker >> 7) & 15]} ${best[high ? 1 : 2]}${id > 1 && id % 7 === 0 ? " ii" : ""}`;
}
