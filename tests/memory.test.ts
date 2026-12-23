import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryDb } from '../src/core/db';
import { MemoryService, type Embedder } from '../src/memory/service';
import { numericConflict } from '../src/memory/graph';
import { terms } from '../src/page/context';

/** Hashed bag of words: a real, if crude, vector space. */
const bow: Embedder = {
  embed: async (texts) => ({
    space: 'test',
    vectors: texts.map((t) => {
      const v = new Array(256).fill(0);
      for (const w of terms(t)) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 256, 7)]++;
      return v;
    })
  })
};
const none: Embedder = { embed: async () => null };
const src = (n: string) => ({ url: `https://${n}.test/p`, title: n, at: Date.now() });
const REEF = 'Coral reefs shelter about 25% of all marine species in the ocean today.';

test('repeats merge and gain a source instead of duplicating', async () => {
  const m = new MemoryService(new MemoryDb(), bow);
  const a = await m.ingest([{ text: REEF, source: src('one'), origin: 'page' }]);
  const b = await m.ingest([{ text: `  ${REEF} `, source: src('two'), origin: 'page' }]);
  assert.deepEqual(b.merged, a.added);
  const n = (await m.view()).neurons;
  assert.equal(n.length, 1);
  assert.equal(n[0].sources!.length, 2);
  assert.ok(n[0].confidence! > 0.6);
});

test('different figures for the same thing are linked as a possible conflict', async () => {
  const m = new MemoryService(new MemoryDb(), bow);
  await m.ingest([{ text: REEF, source: src('one'), origin: 'page' }]);
  const r = await m.ingest([{ text: REEF.replace('25%', '40%'), source: src('two'), origin: 'page' }]);
  assert.equal(r.added.length, 1);
  assert.equal(r.conflicts.length, 1);
  const n = await m.get(r.added[0]);
  assert.equal(n!.synapseEdges!.find((e) => e.basis === 'numbers')!.relation, 'contradicts');
});

test('numbers about different things do not conflict', () => {
  assert.equal(numericConflict('The bridge is 40 km from the city centre by road.', 'The tunnel took 12 years to finish and cost a lot.'), null);
  assert.equal(numericConflict('Sales rose from 25% to 40% of total company revenue in Europe.', 'Sales reached 40% of total company revenue in Europe.'), null);
});

test('unrelated items stay unlinked', async () => {
  const m = new MemoryService(new MemoryDb(), bow);
  await m.ingest([{ text: REEF, source: src('a'), origin: 'page' }, { text: 'The violin concerto premiered in Vienna before a small audience.', source: src('b'), origin: 'page' }]);
  assert.ok((await m.view()).neurons.every((n) => !n.synapseEdges!.length));
});

for (const [name, e] of [['vectors', bow], ['keywords only', none]] as const)
  test(`recall ranks the relevant item first (${name})`, async () => {
    const m = new MemoryService(new MemoryDb(), e);
    await m.ingest([
      { text: 'The violin concerto premiered in Vienna before a small audience.', source: src('a'), origin: 'page' },
      { text: REEF, source: src('b'), origin: 'page' },
      { text: 'Compilers lower source programs into machine instructions.', source: src('c'), origin: 'page' }
    ]);
    const r = await m.recall('marine species living on coral reefs');
    assert.equal(r[0].neuron.chunkText, REEF);
    assert.equal((await m.recall('zebra telescope')).length, 0);
  });

test('edit, relate, merge, delete keep the graph consistent and persist', async () => {
  const db = new MemoryDb(), m = new MemoryService(db, bow);
  const { added: [a, b, c] } = await m.ingest([
    { text: REEF, source: src('a'), origin: 'page' },
    { text: 'Bleaching happens when corals expel algae in hot water.', source: src('b'), origin: 'page' },
    { text: 'The violin concerto premiered in Vienna before a small audience.', source: src('c'), origin: 'page' }
  ]);
  await m.update(a, { title: 'Reefs' });
  await m.relate(a, b, 'supports');
  await m.relate(b, c, 'extends');
  await m.merge(a, b);
  const again = new MemoryService(db, bow), kb = await again.view(), A = kb.neurons.find((n) => n.id === a)!;
  assert.equal(A.title, 'Reefs');
  assert.equal(A.sources!.length, 2);
  assert.deepEqual(A.synapses, [c]);
  await again.remove([c]);
  assert.deepEqual((await again.get(a))!.synapses, []);
});

test('v2 vault imports once, without the built-in seed entries', async () => {
  const m = new MemoryService(new MemoryDb(), none);
  const vault = {
    neurons: [
      { id: 'neuron-biomimetic-crawler', title: 'seed', chunkText: 'seed' },
      { id: 'n1', title: 'Mine', chunkText: 'Something I read about tides.', distilledInsight: 'Tides', keyPhrases: ['tides'], synapses: ['gone'], synapseEdges: [{ targetId: 'gone', relation: 'related_to', weight: 1 }], strength: 2, sourceTab: 'Tides page', timestamp: 5 }
    ],
    facts: [{ id: 'f1', content: 'Ana is my cousin', timestamp: 6 }]
  };
  assert.equal((await m.importVault(vault)).imported, 2);
  assert.equal((await m.importVault(vault)).imported, 0);
  const kb = await m.view(), n = kb.neurons.find((x) => x.id === 'n1')!;
  assert.equal(n.timestamp, 5);
  assert.deepEqual(n.synapseEdges, []);
  assert.equal(kb.facts.length, 1);
});

test('a conflict in minutes is worded in the plural', () => {
  assert.equal(numericConflict('An orb weaver needs about 30 minutes to build a new web.', 'An orb weaver needs about 50 minutes to build a new web.'), '30 minutes here, 50 minutes there');
});
