/**
 * The knowledge store. Single writer (the service worker), so every change goes
 * through here: ingest, dedupe, relate, retrieve, edit, export, migrate.
 */
import type { KnowledgeTriplet, MemoryFact, MemoryNeuron, MemorySource, NeuralKnowledgeBase, NeuronCategory, NeuronRelationType } from '../types';
import type { Db } from '../core/db';
import { hash, Mutex, squash, uid } from '../core/util';
import { bm25 } from '../page/context';
import { extractSalientKeywords, extractContextualPhrases } from '../page/textAnalysis';
import { clusterize, confidenceFor, cosine, freshness, jaccard, link, mergeSources, numericConflict, relatedThreshold, unlink, type Cluster } from './graph';

export interface Embedder {
  /** null = no embedding model reachable; the store falls back to keyword search. */
  embed(texts: string[]): Promise<{ vectors: number[][]; space: string } | null>;
}

export interface IngestItem {
  text: string;
  title?: string;
  insight?: string;
  keyPhrases?: string[];
  source: MemorySource;
  origin: NonNullable<MemoryNeuron['origin']>;
  category?: NeuronCategory;
  model?: string;
}

export interface Recall {
  neuron: MemoryNeuron;
  score: number;
  similarity: number | null;
  freshness: number;
}

interface VectorRow {
  id: string;
  space: string;
  v: number[];
}

/**
 * Cosine levels differ by model. For the bundled one, 21 sentences on 7 topics
 * gave: different topics 0.65 median, 0.82 at the 97th percentile; same topic
 * 0.83 median. Between 0.72 and 0.82 a pair also needs a word in common.
 */
export const ON_DEVICE_SPACE = 'on-device:use-lite';
const floors = (space: string) => (space === ON_DEVICE_SPACE ? { related: 0.82, maybe: 0.72, dup: 0.95 } : { related: 0.55, maybe: 0.45, dup: 0.95 });

const titleOf = (text: string) => {
  const first = squash(text).split(/(?<=[.?!])\s/)[0];
  const words = first.split(' ');
  return words.length > 10 ? words.slice(0, 10).join(' ') + '…' : first;
};

const LEGACY_SEEDS = new Set(['neuron-biomimetic-crawler', 'neuron-second-brain-vault', 'neuron-qwen-local-bridge', 'neuron-portable-brain-export']);

export class MemoryService {
  private lock = new Mutex();
  private cache: Map<string, MemoryNeuron> | null = null;
  private vecs: Map<string, VectorRow> | null = null;

  constructor(private db: Db, private embedder: Embedder, private changed: () => void = () => undefined) {}

  private async items(): Promise<Map<string, MemoryNeuron>> {
    if (!this.cache) this.cache = new Map((await this.db.all<MemoryNeuron & { id: string }>('memory')).map((n) => [n.id, n]));
    return this.cache;
  }
  private async vectors(): Promise<Map<string, VectorRow>> {
    if (!this.vecs) this.vecs = new Map((await this.db.all<VectorRow>('vectors')).map((v) => [v.id, v]));
    return this.vecs;
  }
  private async tryEmbed(texts: string[]) {
    try {
      return await this.embedder.embed(texts);
    } catch {
      return null; // keyword search still works; reindex() can fill the gap later
    }
  }
  private embedText = (n: MemoryNeuron) => `${n.title}. ${n.distilledInsight !== n.chunkText ? n.distilledInsight + ' ' : ''}${n.chunkText}`.slice(0, 2000);

  /** Stores items, merging repeats and linking what is genuinely related. */
  ingest(list: IngestItem[]): Promise<{ added: string[]; merged: string[]; conflicts: { a: string; b: string; note: string }[] }> {
    return this.lock.run(async () => {
      const items = await this.items(), vecs = await this.vectors();
      const added: string[] = [], merged: string[] = [], conflicts: { a: string; b: string; note: string }[] = [];
      const clean = list.map((i) => ({ ...i, text: squash(i.text) })).filter((i) => i.text.length >= 3);
      if (!clean.length) return { added, merged, conflicts };
      const byHash = new Map([...items.values()].map((n) => [hash(squash(n.chunkText).toLowerCase()), n]));
      const emb = await this.tryEmbed(clean.map((i) => `${i.title || titleOf(i.text)}. ${i.insight ? i.insight + ' ' : ''}${i.text}`.slice(0, 2000)));
      const dirty = new Set<MemoryNeuron>();
      const newVecs: VectorRow[] = [];
      const now = Date.now();

      for (let k = 0; k < clean.length; k++) {
        const it = clean[k], v = emb?.vectors[k], space = emb?.space || '';
        const f = floors(space);
        const sims = v
          ? [...items.values()].flatMap((n) => {
              const o = vecs.get(n.id);
              return o?.space === space ? [{ n, s: cosine(v, o.v) }] : [];
            })
          : [];
        let twin = byHash.get(hash(it.text.toLowerCase()));
        if (!twin) twin = sims.filter((x) => x.s >= f.dup && jaccard(x.n.chunkText, it.text) > 0.6).sort((a, b) => b.s - a.s)[0]?.n;
        if (!twin && it.text.length > 40) twin = [...items.values()].find((n) => jaccard(n.chunkText, it.text) > 0.85);
        // Near-identical wording with a different figure is news, not a repeat.
        if (twin && numericConflict(twin.chunkText, it.text)) twin = undefined;

        if (twin) {
          twin.sources = mergeSources(twin.sources, [it.source]);
          twin.lastSeenAt = now;
          twin.confidence = Math.max(twin.confidence || 0, confidenceFor(twin.origin, twin.sources));
          twin.strength = Math.min(5, twin.strength + 0.2);
          if (it.insight && !twin.editedByUser && twin.distilledInsight === twin.chunkText) {
            twin.distilledInsight = it.insight;
            twin.model = it.model;
          }
          dirty.add(twin);
          merged.push(twin.id);
          continue;
        }

        const n: MemoryNeuron = {
          id: uid('n'),
          title: it.title?.trim().slice(0, 140) || titleOf(it.text),
          chunkText: it.text.slice(0, 6000),
          distilledInsight: it.insight?.trim() || it.text.slice(0, 600),
          keyPhrases: it.keyPhrases?.length
            ? it.keyPhrases.slice(0, 8)
            : [...new Set([...extractContextualPhrases(it.text, 0, 0).map((p) => p.phrase), ...extractSalientKeywords(it.text, 5).map((x) => x.word)])].slice(0, 6),
          synapses: [],
          synapseEdges: [],
          strength: 1,
          sourceTab: it.source.title,
          sources: [it.source],
          timestamp: now,
          updatedAt: now,
          lastSeenAt: now,
          origin: it.origin,
          category: it.category || (it.origin === 'user' ? 'entity_context' : it.origin === 'ai' || it.origin === 'research' ? 'qwen_synthesis' : 'manual_deep_read'),
          confidence: confidenceFor(it.origin, [it.source]),
          model: it.model
        };
        if (v) {
          const cut = relatedThreshold(sims.map((x) => x.s), f.related);
          for (const { n: o, s } of sims.filter((x) => x.s >= cut || (x.s >= f.maybe && jaccard(x.n.chunkText, it.text) >= 0.08)).sort((a, b) => b.s - a.s).slice(0, 4))
            link(n, o, { relation: 'related_to', weight: Number(s.toFixed(3)), basis: 'similarity', note: `Similar meaning (${s.toFixed(2)})` });
          newVecs.push({ id: n.id, space, v: v.map((x) => Math.round(x * 1e5) / 1e5) });
          vecs.set(n.id, newVecs[newVecs.length - 1]);
        }
        for (const o of items.values()) {
          const note = numericConflict(n.chunkText, o.chunkText);
          if (!note) continue;
          link(n, o, { relation: 'contradicts', weight: 0.5, basis: 'numbers', note: `Possible conflict: ${note}` });
          conflicts.push({ a: n.id, b: o.id, note });
        }
        for (const e of n.synapseEdges!) dirty.add(items.get(e.targetId)!);
        items.set(n.id, n);
        byHash.set(hash(it.text.toLowerCase()), n);
        dirty.add(n);
        added.push(n.id);
      }
      await this.db.put('memory', ...dirty);
      if (newVecs.length) await this.db.put('vectors', ...newVecs);
      this.changed();
      return { added, merged, conflicts };
    });
  }

  /** Hybrid search: meaning when vectors exist, keywords always. */
  async recall(query: string, limit = 6, opts: { excludeUrl?: string; minScore?: number } = {}): Promise<Recall[]> {
    const items = [...(await this.items()).values()].filter((n) => !opts.excludeUrl || !(n.sources || []).every((s) => s.url === opts.excludeUrl));
    if (!items.length || !query.trim()) return [];
    const vecs = await this.vectors();
    const q = await this.tryEmbed([query.slice(0, 2000)]);
    const kw = bm25(query, items.map((n) => `${n.title} ${n.keyPhrases.join(' ')} ${n.distilledInsight} ${n.chunkText}`));
    const kwMax = Math.max(...kw, 1e-9);
    const sim = items.map((n) => {
      const v = vecs.get(n.id);
      return q && v?.space === q.space ? cosine(q.vectors[0], v.v) : null;
    });
    const known = sim.filter((s): s is number => s !== null);
    const mean = known.reduce((a, b) => a + b, 0) / Math.max(1, known.length);
    const top = Math.max(...known, mean + 1e-6);
    const min = opts.minScore ?? 0.2;
    return items
      .map((neuron, i) => {
        const s = sim[i];
        const word = (kw[i] / kwMax) * Math.min(1, kw[i] / 1.5);
        const strongest = floors(q?.space || '').related;
        // Spread within the vault ranks; absolute similarity keeps junk out.
        const sem = s === null ? null : Math.max(0, (s - mean) / (top - mean)) * Math.min(1, s / strongest);
        const base = sem === null ? word : 0.6 * sem + 0.4 * word;
        const fresh = freshness(neuron);
        return { neuron, similarity: s, freshness: fresh, score: base * (0.85 + 0.15 * fresh) * (0.8 + 0.2 * (neuron.confidence ?? 0.6)) };
      })
      .filter((r) => r.score >= min)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async get(id: string) {
    return (await this.items()).get(id);
  }

  update(id: string, patch: Partial<Pick<MemoryNeuron, 'title' | 'distilledInsight' | 'chunkText' | 'category' | 'keyPhrases'>>): Promise<void> {
    return this.lock.run(async () => {
      const n = (await this.items()).get(id);
      if (!n) return;
      for (const k of ['title', 'distilledInsight', 'chunkText', 'category', 'keyPhrases'] as const) if (patch[k] !== undefined) (n as any)[k] = patch[k];
      n.updatedAt = Date.now();
      n.editedByUser = true;
      await this.db.put('memory', n);
      const e = await this.tryEmbed([this.embedText(n)]);
      if (e) {
        const row = { id, space: e.space, v: e.vectors[0] };
        (await this.vectors()).set(id, row);
        await this.db.put('vectors', row);
      }
      this.changed();
    });
  }

  relate(a: string, b: string, relation: NeuronRelationType, basis: 'user' | 'model' = 'user', note?: string): Promise<void> {
    return this.lock.run(async () => {
      const items = await this.items(), x = items.get(a), y = items.get(b);
      if (!x || !y || a === b) return;
      link(x, y, { relation, weight: 1, basis, note });
      await this.db.put('memory', x, y);
      this.changed();
    });
  }

  unrelate(a: string, b: string): Promise<void> {
    return this.lock.run(async () => {
      const items = await this.items(), x = items.get(a), y = items.get(b);
      if (!x || !y) return;
      unlink(x, y);
      await this.db.put('memory', x, y);
      this.changed();
    });
  }

  merge(keepId: string, dropId: string): Promise<void> {
    return this.lock.run(async () => {
      const items = await this.items(), keep = items.get(keepId), drop = items.get(dropId);
      if (!keep || !drop || keepId === dropId) return;
      keep.sources = mergeSources(keep.sources, drop.sources);
      keep.keyPhrases = [...new Set([...keep.keyPhrases, ...drop.keyPhrases])].slice(0, 10);
      keep.confidence = confidenceFor(keep.origin, keep.sources);
      keep.strength = Math.min(5, keep.strength + drop.strength);
      if (!keep.chunkText.includes(drop.chunkText)) keep.chunkText = `${keep.chunkText}\n\n${drop.chunkText}`.slice(0, 6000);
      const moved: MemoryNeuron[] = [];
      for (const e of [...(drop.synapseEdges || [])]) {
        const o = items.get(e.targetId);
        if (o && o !== keep) (link(keep, o, e), moved.push(o));
      }
      await this.removeLocked([dropId]);
      await this.db.put('memory', keep, ...moved);
      this.changed();
    });
  }

  private async removeLocked(ids: string[]) {
    const items = await this.items(), vecs = await this.vectors(), gone = new Set(ids);
    const touched = new Set<MemoryNeuron>();
    for (const id of ids) {
      const n = items.get(id);
      for (const e of n?.synapseEdges || []) {
        const o = items.get(e.targetId);
        if (o && !gone.has(o.id)) {
          unlink(n!, o);
          touched.add(o);
        }
      }
    }
    for (const id of ids) (items.delete(id), vecs.delete(id));
    await this.db.delete('memory', ...ids);
    await this.db.delete('vectors', ...ids);
    if (touched.size) await this.db.put('memory', ...touched);
  }

  remove(ids: string[]): Promise<void> {
    return this.lock.run(async () => {
      await this.removeLocked(ids);
      this.changed();
    });
  }

  clear(): Promise<void> {
    return this.lock.run(async () => {
      await this.db.clear('memory');
      await this.db.clear('vectors');
      await this.db.delete('meta', 'legacy-knowledge');
      this.cache = new Map();
      this.vecs = new Map();
      this.changed();
    });
  }

  /** Pairs that look like duplicates but were not similar enough to auto-merge. */
  async duplicates(): Promise<{ a: MemoryNeuron; b: MemoryNeuron; score: number }[]> {
    const items = [...(await this.items()).values()], vecs = await this.vectors(), out: { a: MemoryNeuron; b: MemoryNeuron; score: number }[] = [];
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const x = vecs.get(items[i].id), y = vecs.get(items[j].id);
        const s = x && y && x.space === y.space ? cosine(x.v, y.v) : 0;
        const words = jaccard(items[i].chunkText, items[j].chunkText);
        if ((s >= 0.93 || (s >= 0.86 && words >= 0.4) || words >= 0.7) && !numericConflict(items[i].chunkText, items[j].chunkText)) out.push({ a: items[i], b: items[j], score: Math.max(s, words) });
      }
    return out.sort((a, b) => b.score - a.score).slice(0, 30);
  }

  async clusters(): Promise<Cluster[]> {
    const items = await this.items();
    const rows = [...(await this.vectors()).values()].filter((r) => items.has(r.id));
    const space = rows[rows.length - 1]?.space;
    const same = rows.filter((r) => r.space === space);
    return clusterize(same.map((r) => ({ n: items.get(r.id)!, v: r.v })), floors(space || '').related);
  }

  /** Embeds anything missing a vector in the current model's space. */
  reindex(): Promise<{ indexed: number; available: boolean }> {
    return this.lock.run(async () => {
      const probe = await this.tryEmbed(['probe']);
      if (!probe) return { indexed: 0, available: false };
      const vecs = await this.vectors();
      const todo = [...(await this.items()).values()].filter((n) => vecs.get(n.id)?.space !== probe.space);
      for (let i = 0; i < todo.length; i += 32) {
        const part = todo.slice(i, i + 32);
        const e = await this.tryEmbed(part.map(this.embedText));
        if (!e) return { indexed: i, available: false };
        const rows = part.map((n, k) => ({ id: n.id, space: e.space, v: e.vectors[k] }));
        rows.forEach((r) => vecs.set(r.id, r));
        await this.db.put('vectors', ...rows);
      }
      return { indexed: todo.length, available: true };
    });
  }

  async view(): Promise<NeuralKnowledgeBase> {
    const neurons = [...(await this.items()).values()].sort((a, b) => b.timestamp - a.timestamp);
    const legacy = await this.db.get<any>('meta', 'legacy-knowledge');
    const facts: MemoryFact[] = neurons
      .filter((n) => n.origin === 'user')
      .map((n) => ({ id: n.id, content: n.chunkText, category: 'user_note', confidence: n.confidence ?? 0.9, timestamp: n.timestamp, source: 'user_prompt' }));
    return {
      version: '3.0.0',
      createdAt: Math.min(Date.now(), ...neurons.map((n) => n.timestamp)),
      updatedAt: Math.max(0, ...neurons.map((n) => n.updatedAt || n.timestamp)),
      totalConversations: 0,
      totalTabsScanned: new Set(neurons.flatMap((n) => (n.sources || []).map((s) => s.url))).size,
      totalLinesAnalyzed: 0,
      neurons,
      facts,
      triplets: (legacy?.triplets as KnowledgeTriplet[]) || [],
      concepts: legacy?.concepts || {},
      userPreferences: legacy?.userPreferences || {},
      learnedVocabulary: {},
      manuallyReadTabs: legacy?.manuallyReadTabs || []
    };
  }

  /** Accepts a v2.x vault, a compact v2.5 list, or a SPIDAR export. */
  async importVault(raw: any): Promise<{ imported: number; skipped: number }> {
    const neurons: any[] = Array.isArray(raw) ? raw : raw?.neurons || [];
    const facts: any[] = Array.isArray(raw) ? [] : raw?.facts || [];
    let imported = 0, skipped = 0;
    await this.lock.run(async () => {
      const items = await this.items();
      const seen = new Set([...items.values()].map((n) => hash(squash(n.chunkText).toLowerCase())));
      const rows: MemoryNeuron[] = [];
      const add = (n: any, origin: MemoryNeuron['origin']) => {
        const text = String(n.chunkText || n.content || '').trim();
        const key = hash(squash(text).toLowerCase());
        if (!text || LEGACY_SEEDS.has(n.id) || (n.id && items.has(n.id)) || seen.has(key)) return void skipped++;
        seen.add(key);
        const at = Number(n.timestamp) || Date.now();
        const sources: MemorySource[] = n.sources?.length ? n.sources : [{ url: '', title: String(n.sourceTab || (origin === 'user' ? 'Added by you' : 'Imported')), at }];
        const row: MemoryNeuron = {
          id: String(n.id || uid('n')),
          title: String(n.title || titleOf(text)),
          chunkText: text,
          distilledInsight: String(n.distilledInsight || text.slice(0, 600)),
          keyPhrases: Array.isArray(n.keyPhrases) ? n.keyPhrases.map(String) : [],
          synapses: Array.isArray(n.synapses) ? n.synapses : [],
          synapseEdges: Array.isArray(n.synapseEdges) ? n.synapseEdges.map((e: any) => ({ basis: 'legacy', ...e })) : [],
          strength: Number(n.strength) || 1,
          sourceTab: sources[0].title,
          sources,
          timestamp: at,
          updatedAt: Number(n.updatedAt) || at,
          lastSeenAt: Number(n.lastSeenAt) || at,
          category: n.category || 'manual_deep_read',
          origin: n.origin || origin,
          confidence: typeof n.confidence === 'number' ? n.confidence : confidenceFor(n.origin || origin, sources),
          model: n.model,
          editedByUser: n.editedByUser
        };
        rows.push(row);
        imported++;
      };
      neurons.forEach((n) => add(n, 'import'));
      facts.forEach((f) => add({ ...f, chunkText: f.content, category: 'entity_context' }, 'user'));
      rows.forEach((r) => items.set(r.id, r));
      for (const r of rows) {
        r.synapseEdges = (r.synapseEdges || []).filter((e) => items.has(e.targetId) && e.targetId !== r.id);
        r.synapses = r.synapseEdges.map((e) => e.targetId);
      }
      if (rows.length) await this.db.put('memory', ...rows);
      if (raw?.triplets?.length || Object.keys(raw?.userPreferences || {}).length)
        await this.db.put('meta', { id: 'legacy-knowledge', triplets: raw.triplets || [], concepts: raw.concepts || {}, userPreferences: raw.userPreferences || {}, manuallyReadTabs: raw.manuallyReadTabs || [] });
    });
    if (imported) this.changed();
    return { imported, skipped };
  }
}
