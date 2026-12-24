// The original 22 personality names, now read from what an organism actually does.
//
// In the original, thresholds were compared with averages of random weights, which always land in the
// same place: 100% of new predators were SCAVENGER. Here a profile of observed behaviour is compared
// with the running average of its own kind, and the closest archetype wins. The label changes nothing.

// activity, sociality, aggression, caution, restlessness, foraging, idleness
export const PROFILE = ["activity", "sociality", "aggression", "caution", "restlessness", "foraging", "idleness"] as const;
export const PROFILE_COUNT = PROFILE.length;

type Archetype = [name: string, ...weights: number[]];
const PREDATOR: Archetype[] = [
  ["STRATEGIST", 0, 0, 0.6, 0.6, -0.6, 0.6, 0],
  ["BERSERKER", 0.8, 0, 1.4, -0.6, 0.4, 0, -0.3],
  ["STALKER", -0.9, 0, 0.8, 0, -0.5, 0, 0.2],
  ["PERSISTENT", 0.5, 0, 0.3, 0, -1, 0.3, -0.3],
  ["TACTICIAN", 0.2, 0.7, 0.9, 0.2, 0, 0.2, 0],
  ["CHASER", 1.2, 0, 0.6, -0.5, 0, 0, -0.4],
  ["PACK_HUNTER", 0.2, 1.5, 0.3, 0, 0, 0, 0],
  ["SCAVENGER", 0, -0.2, -0.8, 0.4, 0, 1.2, 0],
  ["HUNTER", 0.3, -0.4, 0.8, -0.2, 0, 0.3, -0.3],
  ["SPRINTER", 1, -0.4, 0, 0, 0.9, 0, 0],
  ["AMBUSHER", -0.7, -0.2, 0.3, 0, 0, 0, 1.2],
];
const PREY: Archetype[] = [
  ["SAGE", -0.2, 0, -0.2, 0.7, -0.9, 0.7, 0],
  ["NERVOUS", 0.4, 0, -0.2, 0.9, 1, 0, 0],
  ["GRAZER", -0.3, 0.6, 0, 0, -0.2, 1.2, 0],
  ["SENTRY", -0.6, 0.6, 0, 0.9, 0, 0, 0.4],
  ["FLEEING", 0.9, 0, 0, 1.2, 0, -0.4, -0.2],
  ["HERDING", 0, 1.5, 0, 0.2, 0, 0, 0],
  ["CURIOUS", 0.6, -0.4, 0, -0.9, 0.4, 0, 0],
  ["DEFIANT", 0, 0, 1.5, -0.4, 0, 0, 0],
  ["FORAGER", 0.7, -0.5, 0, 0, 0, 0.9, 0],
  ["ALERT", 0.2, -0.4, 0, 0.9, 0, 0, -0.4],
  ["PASSIVE", -1, 0, -0.2, 0, -0.2, -0.3, 0.9],
];
const unit = (list: Archetype[]) => list.map(([name, ...w]) => {
  const len = Math.sqrt(w.reduce((s, v) => s + v * v, 0));
  return { name, w: w.map((v) => v / len) };
});
const ARCHETYPES = [unit(PREY), unit(PREDATOR)];
export const PERSONALITIES = [...PREY, ...PREDATOR].map((a) => a[0]);

/** Exponentially weighted mean and variance of profiles, one per kind. */
export class ProfileStats {
  mean = new Float64Array(PROFILE_COUNT);
  variance = new Float64Array(PROFILE_COUNT).fill(0.02);
  add(p: Float32Array, o: number) {
    for (let i = 0; i < PROFILE_COUNT; i++) {
      const d = p[o + i] - this.mean[i];
      this.mean[i] += d * 0.02;
      this.variance[i] += (d * d - this.variance[i]) * 0.02;
    }
  }
}

export function classifyPersonality(predator: boolean, p: Float32Array, o: number, stats: ProfileStats): number {
  const list = ARCHETYPES[predator ? 1 : 0];
  let best = -Infinity, pick = 0;
  for (let k = 0; k < list.length; k++) {
    let s = 0;
    for (let i = 0; i < PROFILE_COUNT; i++) s += (list[k].w[i] * (p[o + i] - stats.mean[i])) / Math.sqrt(stats.variance[i] + 1e-4);
    if (s > best) { best = s; pick = k; }
  }
  return predator ? PREY.length + pick : pick;
}
