/** Adapters and routing against a real local HTTP server speaking each wire format. */
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { Orchestrator, parseJson, type UsageSink } from '../src/ai/orchestrator';
import { defaultSettings, type ProviderConfig, type Settings } from '../src/core/settings';

type Hit = { path: string; headers: IncomingMessage['headers']; body: any };
let hits: Hit[] = [], reply: (h: Hit, res: ServerResponse) => void, base = '';
const server = createServer((req, res) => {
  let s = '';
  req.on('data', (c) => (s += c)).on('end', () => {
    const h = { path: req.url!, headers: req.headers, body: s ? JSON.parse(s) : null };
    hits.push(h);
    reply(h, res);
  });
});
const json = (res: ServerResponse, body: any, status = 200, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => (server.closeAllConnections(), server.close()));
let recorded: any[] = [], today = 0;
beforeEach(() => ((hits = []), (recorded = []), (today = 0)));
const usage: UsageSink = { record: async (r) => void recorded.push(r), tokensToday: async () => today };

const provider = (id: string, kind: ProviderConfig['kind'], models: any[] = []): ProviderConfig => ({ id, kind, label: id, baseUrl: base, models, headers: [] });
function make(edit: (s: Settings) => void) {
  const s = defaultSettings();
  s.providers = [provider('a', 'anthropic'), provider('o', 'openai'), provider('g', 'gemini')];
  edit(s);
  return new Orchestrator(async () => ({ settings: s, secrets: { a: 'ka', o: 'ko', g: 'kg' } }), usage, undefined, async () => undefined);
}
const ask = { build: () => ({ system: 'sys', turns: [{ role: 'user' as const, text: 'hi' }] }) };
const oai = (text: string) => ({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } });

test('anthropic: headers, body and usage', async () => {
  reply = (_h, res) => json(res, { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'hello' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } });
  const r = await make((s) => (s.routes.chat = [{ providerId: 'a', model: 'm1' }])).run({ task: 'chat', ...ask });
  assert.equal(r.text, 'hello');
  assert.equal(hits[0].headers['x-api-key'], 'ka');
  assert.ok(hits[0].headers['anthropic-version']);
  assert.equal(hits[0].body.system, 'sys');
  assert.equal('temperature' in hits[0].body, false);
  assert.deepEqual(recorded[0].usage, { input: 5, output: 1 });
});

test('gemini: key travels in a header, never the URL', async () => {
  reply = (_h, res) => json(res, { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
  const r = await make((s) => (s.routes.chat = [{ providerId: 'g', model: 'gm' }])).run({ task: 'chat', ...ask });
  assert.equal(r.text, 'ok');
  assert.equal(hits[0].headers['x-goog-api-key'], 'kg');
  assert.ok(!hits[0].path.includes('kg'));
});

test('streaming delivers deltas split at awkward byte boundaries', async () => {
  reply = async (_h, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const all = Buffer.from(['Zü', 'rich', ' 🕷'].map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('') + 'data: [DONE]\n\n');
    for (let i = 0; i < all.length; i += 7) {
      res.write(all.subarray(i, i + 7));
      await new Promise((r) => setImmediate(r));
    }
    res.end();
  };
  let seen = '';
  const r = await make((s) => (s.routes.chat = [{ providerId: 'o', model: 'x' }])).run({ task: 'chat', ...ask, onDelta: (t) => (seen += t) });
  assert.equal(r.text, 'Zürich 🕷');
  assert.equal(seen, r.text);
  assert.equal(recorded[0].usage.estimated, true);
});

test('retries an overloaded model, then falls back and says so', async () => {
  reply = (h, res) => (h.path.includes('chat/completions') ? json(res, oai('from b')) : json(res, { error: { type: 'overloaded_error', message: 'busy' } }, 529));
  const r = await make((s) => (s.routes.chat = [{ providerId: 'a', model: 'm' }, { providerId: 'o', model: 'b' }])).run({ task: 'chat', ...ask });
  assert.equal(r.text, 'from b');
  assert.equal(hits.filter((h) => !h.path.includes('chat')).length, 3);
  assert.equal(r.fallbackFrom?.[0].model, 'm');
});

test('a bad key is not retried and is reported clearly', async () => {
  reply = (_h, res) => json(res, { error: { message: 'bad key' } }, 401);
  await assert.rejects(make((s) => (s.routes.chat = [{ providerId: 'o', model: 'x' }])).run({ task: 'chat', ...ask }), (e: any) => e.code === 'auth');
  assert.equal(hits.length, 1);
});

test('shrinks context when the model rejects its size', async () => {
  const budgets: number[] = [];
  reply = (_h, res) => (hits.length < 2 ? json(res, { error: { message: "This model's maximum context length is 4096 tokens", code: 'context_length_exceeded' } }, 400) : json(res, oai('fit')));
  const r = await make((s) => (s.routes.chat = [{ providerId: 'o', model: 'x' }])).run({ task: 'chat', build: (b) => (budgets.push(b), ask.build()) });
  assert.equal(r.text, 'fit');
  assert.ok(budgets[2] < budgets[1]);
});

test('timeout and abort both stop the request', async () => {
  reply = () => undefined;
  const o = make((s) => ((s.routes.chat = [{ providerId: 'o', model: 'x' }]), (s.ai.timeoutMs = 60), (s.ai.maxRetries = 0)));
  await assert.rejects(o.run({ task: 'chat', ...ask }), (e: any) => e.code === 'timeout');
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(o.run({ task: 'chat', ...ask, signal: ac.signal }), (e: any) => e.code === 'aborted');
});

test('images go only to models not known to lack vision', async () => {
  reply = (_h, res) => json(res, oai('seen'));
  const o = make((s) => ((s.providers[1].models = [{ id: 'blind', vision: false }]), (s.routes.vision = [{ providerId: 'o', model: 'blind' }])));
  await assert.rejects(o.run({ task: 'vision', ...ask }), (e: any) => e.code === 'unconfigured');
});

test('daily limit blocks before any request is made', async () => {
  today = 100;
  await assert.rejects(make((s) => ((s.routes.chat = [{ providerId: 'o', model: 'x' }]), (s.ai.dailyTokenLimit = 100))).run({ task: 'chat', ...ask }), (e: any) => e.code === 'budget');
  assert.equal(hits.length, 0);
});

test('no provider means an honest error, not an invented answer', async () => {
  await assert.rejects(make(() => undefined).run({ task: 'chat', ...ask }), (e: any) => e.code === 'unconfigured');
});

test('json: asks again once, then gives up', async () => {
  reply = (_h, res) => json(res, oai(hits.length === 1 ? 'sure!' : '```json\n{"a":1}\n```'));
  const o = make((s) => (s.routes.chat = [{ providerId: 'o', model: 'x' }]));
  assert.equal((await o.json({ task: 'chat', ...ask }, (r) => r?.a ?? null)).value, 1);
  assert.equal(parseJson('text {"b":[1,2]} more').b[1], 2);
});

test('model listing keeps what the provider reports', async () => {
  reply = (_h, res) => json(res, { data: [{ id: 'z', context_length: 1000, architecture: { input_modalities: ['text', 'image'] } }] });
  const m = await make(() => undefined).listModels('o');
  assert.equal(m[0].id, 'z');
  assert.equal(m[0].contextWindow, 1000);
});
