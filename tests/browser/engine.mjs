import { check, launch, report, site, until, wait } from './lib.mjs';
const web = await site(), x = await launch();
const { rpc, app, sw } = x;
const stopWorker = async () => { const c = await x.ctx.newCDPSession(app); await c.send('ServiceWorker.enable'); await c.send('ServiceWorker.stopAllWorkers'); await wait(600); await c.detach(); };
try {
  // ── Update from v2: old records in, worker restarted. ──
  await app.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      spidar_api_config_v2_5: { provider: 'openai', apiKey: 'sk-old', selectedModel: 'my-model', baseUrl: 'https://api.openai.com/v1', spiderSpeed: 1.5 },
      spidar_neural_memory_v2_6: { neurons: [{ id: 'n1', title: 'Old fact', chunkText: 'The harbour bridge opened in 1932 after eight years of construction.', distilledInsight: 'The bridge opened in 1932.', keyPhrases: ['harbour bridge'], timestamp: 1700000000000, sourceTab: 'Bridges', sourceUrl: 'https://example.org/bridge' }] }
    });
  });
  await stopWorker();
  const s = await until('worker wakes after being stopped', () => rpc('settings.get'));
  check('v2 provider, key and speed survive the update', s.keyed.includes('openai') && s.settings.routes.chat[0]?.model === 'my-model' && s.settings.spider.speed === 1.5);
  await until('v2 memory', async () => (await rpc('memory.count')) === 1);
  check('v2 memory survives the update', (await rpc('memory.view')).neurons[0].distilledInsight.includes('1932'));
  const left = await app.evaluate(() => chrome.storage.local.get(null));
  check('old key records are deleted after moving', !left.spidar_api_config_v2_5 && !left.spidar_neural_memory_v2_6);

  // ── On-device retrieval ──
  const src = (n) => ({ url: `https://example.org/${n}`, title: n, at: Date.now() });
  const facts = [
    ['silk', 'Spider silk absorbs more energy than Kevlar before it breaks.'], ['silk2', 'The fibre that spiders spin is tougher than the material used in bulletproof vests.'],
    ['rates', 'The central bank raised interest rates to slow inflation.'], ['coffee', 'Arabica coffee grows best at high altitude in cool, shaded conditions.'],
    ['sleep', 'Adults who sleep less than six hours a night perform worse on memory tests.'], ['vests', 'Kevlar is a synthetic fibre developed at DuPont in 1965.']
  ];
  await rpc('memory.add', { items: facts.map(([n, text]) => ({ text, origin: 'page', source: src(n) })) });
  const idx = await until('embeddings', async () => { const r = await rpc('memory.reindex'); return r.available && r; }, 25000);
  check('the bundled embedding model runs', idx.available, idx);
  const top = async (q) => (await rpc('memory.recall', { query: q, limit: 3 }))[0]?.neuron.chunkText || '';
  check('recall by meaning: money', /central bank/.test(await top('Why is borrowing money getting more expensive?')), await top('Why is borrowing money getting more expensive?'));
  check('recall by meaning: rest', /sleep/.test(await top('effects of too little rest at night on the brain')), await top('effects of too little rest at night on the brain'));
  const w = x.ctx.serviceWorkers()[0] || sw;
  const vec = await w.evaluate((t) => chrome.runtime.sendMessage({ spidarOffscreen: 'embed', params: { texts: t } }), [...facts.map((f) => f[1]), 'Spider silk absorbs more energy than Kevlar before breaking.', 'Spider silk can take up more energy than Kevlar before it snaps.']);
  const V = vec.result, cos = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0), names = [...facts.map((f) => f[0]), 'near-copy', 'paraphrase'];
  const pairs = [];
  for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) pairs.push([names[i], names[j], +cos(V[i], V[j]).toFixed(3)]);
  if (process.env.COS) console.log(pairs.sort((a, b) => b[2] - a[2]).map((p) => p.join(' ')).join('\n'));
  const links = (await rpc('memory.view')).neurons.filter((n) => /example.org\/(rates|coffee|sleep)/.test(n.sources[0]?.url)).flatMap((n) => n.synapseEdges || []);
  check('unrelated facts are not linked', !links.length, links.length);

  // ── AI routing against a local stand-in provider ──
  const conf = s.settings;
  conf.providers = [{ id: 'test', kind: 'openai', label: 'Test', baseUrl: `${web.url}/v1`, models: [{ id: 'test-broken' }, { id: 'test-chat' }], headers: [] }];
  conf.ai.maxRetries = 0;
  for (const t of ['classify', 'summarize', 'explain', 'chat', 'reason', 'research']) conf.routes[t] = [{ providerId: 'test', model: 'test-broken' }, { providerId: 'test', model: 'test-chat' }];
  await rpc('settings.save', { settings: conf });
  await rpc('settings.setKey', { providerId: 'test', key: 'sk-test' });
  check('models are listed from the provider', (await rpc('models.list', { providerId: 'test' })).length === 2);
  check('a broken model reports its error', await rpc('models.test', { providerId: 'test', model: 'test-broken' }).then(() => false, (e) => /broken on purpose/.test(e.message)));
  const p = await x.ctx.newPage();
  await p.goto(`${web.url}/`);
  await p.locator('.spider-hit').click();
  await p.getByRole('button', { name: 'Ask a question' }).click();
  await p.getByRole('textbox', { name: 'Question' }).fill('Why is silk tough?');
  await p.getByRole('textbox', { name: 'Question' }).press('Enter');
  await until('streamed answer with citation', async () => /chains unfold/.test(await p.locator('.panel').innerText()) && (await p.getByRole('button', { name: 'Why toughness matters' }).count()));
  check('chat falls back to the next model and cites the page', web.ai.some((a) => a.body?.model === 'test-broken') && web.ai.some((a) => a.body?.model === 'test-chat' && a.body.stream));
  check('the key travels only as a header to the provider', web.ai.at(-1).auth === 'Bearer sk-test' && !(await p.evaluate(() => JSON.stringify(localStorage))).includes('sk-'));
  const usage = await rpc('usage.get');
  check('token use is recorded', usage.some((u) => u.model === 'test-chat' && u.input >= 100), usage.length);
  await until('conversation saved', async () => (await rpc('chats.list')).length === 1);
  check('conversation is kept', true);
  check('a page may not read keys or settings', await p.evaluate(() => typeof globalThis.chrome?.runtime?.sendMessage) === 'undefined');

  // ── Research, with a worker restart in the middle ──
  conf.routes.research = conf.routes.reason = conf.routes.summarize = conf.routes.classify = conf.routes.explain = conf.routes.chat = [];
  await rpc('settings.save', { settings: conf });
  const job = await rpc('research.start', { config: { objective: 'How strong is spider silk and what does silk production cost?', seeds: [`${web.url}/a`], depth: 1, maxPages: 5, allowedDomains: [], anyDomain: false, delayMs: 1500 } });
  await until('first page read', async () => (await rpc('research.get', { id: job.id })).pages.length > 0);
  await stopWorker();
  await rpc('settings.public');
  const done = await until('research finishes after a worker restart', async () => { const j = await rpc('research.get', { id: job.id }); return j.status !== 'running' && j; }, 30000);
  check('research completes after a worker restart', done.status === 'done', done.status);
  check('both permitted pages were read', done.pages.filter((q) => q.status === 'read').length === 2, done.pages.map((q) => [q.url.slice(web.url.length), q.status]));
  check('robots.txt is respected', !web.hits.some((h) => h.path.startsWith('/private')));
  check('every finding has a source', done.report.findings.length > 0 && done.report.findings.every((f) => f.sources.length));
  await fetch(`${web.url}/change`);
  const ch = await rpc('research.recheck', { id: job.id });
  check('a changed figure is reported', ch.length === 1 && ch[0].change.numbers.some((n) => n.from.includes('90') && n.to.includes('45')), ch.map((c) => c.change.numbers));
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
