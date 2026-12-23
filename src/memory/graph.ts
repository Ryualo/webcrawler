/** Pure memory maths: similarity, duplicates, relations, clusters, freshness. */
import type { MemoryNeuron, MemorySource, NeuronSynapseEdge } from '../types';
import { terms } from '../page/context';
import { hostOf } from '../core/util';

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0, x = 0, y = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    d += a[i] * b[i];
    x += a[i] * a[i];
    y += b[i] * b[i];
  }
  return x && y ? d / Math.sqrt(x * y) : 0;
}

export function jaccard(a: string, b: string): number {
  const A = new Set(terms(a)), B = new Set(terms(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  A.forEach((t) => B.has(t) && n++);
  return n / (A.size + B.size - n);
}

const DAY = 86_400_000;

/** 1 when just seen, halving every 180 days. */
export const freshness = (n: MemoryNeuron, now = Date.now()) =>
  Math.pow(0.5, Math.max(0, now - (n.lastSeenAt ?? n.timestamp)) / (180 * DAY));

/** Origin sets the base; each further independent site adds a little. */
export function confidenceFor(origin: MemoryNeuron['origin'], sources: MemorySource[]): number {
  const base = { user: 0.9, page: 0.6, research: 0.6, ai: 0.45, import: 0.5 }[origin || 'page'];
  const sites = new Set(sources.map((s) => hostOf(s.url)).filter(Boolean)).size;
  return Math.min(0.97, base + Math.max(0, sites - 1) * 0.12);
}

export function mergeSources(a: MemorySource[] = [], b: MemorySource[] = []): MemorySource[] {
  const out = [...a];
  for (const s of b) {
    const same = out.find((o) => o.url === s.url && o.title === s.title);
    if (same) same.at = Math.max(same.at, s.at);
    else out.push(s);
  }
  return out.slice(-20);
}

interface Quantity {
  value: number;
  unit: string;
  context: Set<string>;
}

const UNIT = /(?:[$€£]\s?)?(\d[\d,]*(?:\.\d+)?)\s?(%|percent|million|billion|trillion|thousand|ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?|km|miles?|kg|tons?|gb|tb|mb|°c|°f|people|users|employees)\b|(?:[$€£]\s?)?(\d[\d,]*(?:\.\d+)?)\s?(%)/gi;

function quantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  for (const m of text.matchAll(UNIT)) {
    const value = Number((m[1] || m[3]).replace(/,/g, ''));
    let unit = (m[2] || m[4]).toLowerCase().replace(/s$/, '');
    if (unit === 'percent') unit = '%';
    const from = Math.max(0, m.index! - 90);
    const context = new Set(terms(text.slice(from, m.index! + m[0].length + 90)).filter((t) => !/^\d/.test(t)));
    out.push({ value, unit, context });
  }
  return out;
}

/**
 * Two statements that give different numbers, in the same unit, for what looks
 * like the same thing. Reported as "possible": wording can still differ.
 */
export function numericConflict(a: string, b: string): string | null {
  if (jaccard(a, b) < 0.25) return null;
  for (const x of quantities(a))
    for (const y of quantities(b)) {
      if (x.unit !== y.unit || x.value === y.value) continue;
      let shared = 0;
      x.context.forEach((t) => y.context.has(t) && shared++);
      if (shared < 3 || shared / Math.min(x.context.size, y.context.size) < 0.5) continue;
      if (Math.abs(x.value - y.value) / Math.max(x.value, y.value) < 0.05) continue;
      // The same text citing both figures is a comparison, not a conflict.
      const hasBoth = (t: string, q: Quantity) => quantities(t).some((z) => z.unit === q.unit && z.value === q.value);
      if (hasBoth(a, y) || hasBoth(b, x)) continue;
      const plural = (q: Quantity) => q.unit === 'm' || (q.value !== 1 && /^(second|minute|hour|day|week|month|year|mile|ton|user|employee)$/.test(q.unit));
      const show = (q: Quantity) => (q.unit === '%' ? `${q.value}%` : `${q.value} ${q.unit}${plural(q) ? 's' : ''}`);
      return `${show(x)} here, ${show(y)} there`;
    }
  return null;
}

/** Similarity a pair needs to count as related, given how alike the vault is overall. */
export function relatedThreshold(sims: number[], floor: number): number {
  if (sims.length < 8) return floor;
  const mean = sims.reduce((a, b) => a + b, 0) / sims.length;
  const sd = Math.sqrt(sims.reduce((a, b) => a + (b - mean) ** 2, 0) / sims.length);
  return Math.max(floor, Math.min(0.9, mean + 1.5 * sd));
}

export function link(a: MemoryNeuron, b: MemoryNeuron, { relation, weight, note, basis }: Omit<NeuronSynapseEdge, 'targetId'>) {
  const edge = { relation, weight, note, basis };
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const edges = (x.synapseEdges ||= []);
    const old = edges.find((e) => e.targetId === y.id);
    const rank = { similarity: 0, legacy: 0, numbers: 1, model: 2, user: 3 };
    if (old && rank[old.basis || 'legacy'] > rank[edge.basis || 'legacy']) continue;
    if (old) Object.assign(old, edge);
    else edges.push({ targetId: y.id, ...edge });
    x.synapses = edges.map((e) => e.targetId);
  }
}

export function unlink(a: MemoryNeuron, b: MemoryNeuron) {
  for (const [x, y] of [[a, b], [b, a]] as const) {
    x.synapseEdges = (x.synapseEdges || []).filter((e) => e.targetId !== y.id);
    x.synapses = x.synapseEdges.map((e) => e.targetId);
  }
}

export interface Cluster {
  id: string;
  label: string;
  memberIds: string[];
}

/** Average-link agglomeration with an early stop. Fine for a few thousand items. */
export function clusterize(items: { n: MemoryNeuron; v: number[] }[], threshold: number): Cluster[] {
  const groups: { members: typeof items; centroid: number[] }[] = [];
  for (const it of items) {
    let best: (typeof groups)[0] | null = null, bs = threshold;
    for (const g of groups) {
      const s = cosine(g.centroid, it.v);
      if (s >= bs) [best, bs] = [g, s];
    }
    if (best) {
      const k = best.members.length;
      best.centroid = best.centroid.map((c, i) => (c * k + it.v[i]) / (k + 1));
      best.members.push(it);
    } else groups.push({ members: [it], centroid: [...it.v] });
  }
  return groups
    .filter((g) => g.members.length > 1)
    .sort((a, b) => b.members.length - a.members.length)
    .map((g) => {
      const count = new Map<string, number>();
      for (const { n } of g.members) new Set(terms(`${n.title} ${n.keyPhrases.join(' ')}`)).forEach((t) => count.set(t, (count.get(t) || 0) + 1));
      const top = [...count].filter(([t, c]) => c > 1 && t.length > 3).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
      return { id: g.members[0].n.id, label: top.join(', ') || g.members[0].n.title, memberIds: g.members.map((m) => m.n.id) };
    });
}
