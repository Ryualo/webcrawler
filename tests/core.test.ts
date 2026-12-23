import { extractContextualPhrases } from '../src/page/textAnalysis';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrateLegacyConfig, normalizeSettings, toPublicSettings } from '../src/core/settings';
import { bm25, buildPageContext } from '../src/page/context';
import { answerOnDevice, summarizeOnDevice } from '../src/ai/onDevice';
import { loopStart, supported, unsupported } from '../src/ai/grounding';
import { withoutNumbers } from '../src/ai/tasks';
import { DEVICE_MODELS, DEVICE_PROVIDER } from '../src/device/models';
import { Sha256 } from '../src/device/sha256';
import { sentences } from '../src/page/keypoints';
import { createHash, randomBytes } from 'node:crypto';
import type { PageSnapshot } from '../src/page/types';

test('v2 settings migrate; invented models and untouched providers do not', () => {
  const m = migrateLegacyConfig({
    spidar_api_config_v2_5: { provider: 'openrouter', apiKey: 'sk-1', selectedModel: 'vendor/x:free', spiderSpeed: 2, baseUrl: 'https://openrouter.ai/api/v1' },
    spidar_provider_configs_v2_7: { gemini: { apiKey: '' }, 'qwen-free': { selectedModel: 'qwen3-free' }, openai: { apiKey: 'sk-2', selectedModel: 'some-model' } }
  })!;
  assert.deepEqual(m.settings.providers.map((p) => p.id).sort(), ['openai', 'openrouter']);
  assert.deepEqual(m.secrets, { openrouter: 'sk-1', openai: 'sk-2' });
  assert.equal(m.settings.routes.chat[0].model, 'vendor/x:free');
  assert.equal(m.settings.spider.speed, 2);
});

test('damaged settings become valid ones', () => {
  const s = normalizeSettings({ spider: { speed: 'fast' }, routes: { chat: [{ providerId: 'gone', model: 'x' }] }, gaze: { autoScroll: 'yes' } });
  assert.equal(s.spider.speed, 1);
  assert.equal(s.routes.chat.length, 0);
  assert.equal(s.gaze.autoScroll, false);
});

test('what pages can read holds no provider data', () => {
  const s = normalizeSettings({ providers: [{ id: 'x', kind: 'openai', baseUrl: 'https://secret.example', headers: [{ key: 'Authorization', value: 'tok' }] }], routes: { chat: [{ providerId: 'x', model: 'm' }] } });
  assert.ok(!/secret|tok|headers/.test(JSON.stringify(toPublicSettings(s))));
});

const filler = (i: number) => `Paragraph ${i} describes the weather over the northern hills during an ordinary week in spring, with light wind.`;
const page: PageSnapshot = {
  url: 'https://e.test/a', title: 'T', description: '', lang: 'en', selection: '', capturedAt: 0,
  blocks: Array.from({ length: 200 }, (_, i) => ({ id: `b${i}`, kind: 'paragraph' as const, text: i === 150 ? 'Battery electrodes made of lithium iron phosphate degrade slowly under heat.' : filler(i), section: [], words: 18 }))
};

test('context finds the relevant paragraph within a small budget', () => {
  const c = buildPageContext(page, 600, { query: 'how does heat affect lithium batteries' });
  assert.ok(c.usedBlockIds.includes('b150'));
  assert.ok(c.partial);
  assert.ok(c.text.length < 600 * 4.2);
});

test('bm25 ignores documents without query terms', () => {
  const s = bm25('spider silk', ['spider silk is strong', 'cats sleep']);
  assert.ok(s[0] > 0 && s[1] === 0);
});

test('on-device results are source sentences and labelled as such', async () => {
  const text = ['Coral reefs shelter a quarter of all marine species. They cover less than one percent of the sea floor.', 'Warming water makes corals expel their algae. This bleaching can kill a reef within weeks.'];
  const blocks = text.map((t, i) => ({ id: `b${i}`, kind: 'paragraph' as const, text: t, section: [], words: 18 }));
  const r = summarizeOnDevice(blocks, 'Reefs');
  assert.match(r.generatedBy, /without an AI model/i);
  for (const b of [r.coreThesis, ...r.executiveBullets]) assert.ok(text.join(' ').includes(b), b);
  const asked = (q: string) => answerOnDevice(q, text.map((t) => ({ text: t })));
  assert.equal(await asked('Who won the 1998 world cup?'), null);
  assert.match((await asked('Why do corals bleach in warming water?'))!.answer, /Warming water/);
  assert.match((await asked('why do corals blech in warmng watr'))!.answer, /Warming water/, 'typing mistakes');
});

const B = (id: string, text: string, section: string, kind: any = 'paragraph') => ({ id, text, kind, section: kind === 'heading' ? [] : [section], words: text.split(' ').length });
const country = [
  B('b0', 'Burma', '', 'heading'),
  B('b1', 'Burma is a country in Southeast Asia with a population of about 55 million. It borders India, China and Thailand.', 'Burma'),
  B('b2', 'Independence', '', 'heading'),
  B('b3', 'Gen. Aung San signed the Panglong Agreement in 1947. On 4 January 1948, the nation became an independent republic under the Burma Independence Act 1947.', 'Independence'),
  B('b4', 'Climate', '', 'heading'),
  B('b5', 'Most of the country lies between the Tropic of Cancer and the Equator. Coastal regions receive over 5,000 mm of rain a year.', 'Climate')
];

test('a summary covers the sections of a page, with a place to jump to for each point', () => {
  const r = summarizeOnDevice(country, 'Burma');
  assert.match(r.coreThesis, /is a country in Southeast Asia/);
  assert.ok(r.bulletSections!.includes('Independence') && r.bulletSections!.includes('Climate'), String(r.bulletSections));
  r.bulletBlocks!.forEach((ids, i) => assert.ok(country.find((b) => b.id === ids[0])!.text.includes(r.bulletQuotes![i])));
  assert.deepEqual(sentences('Gen. Aung San met Mr. Attlee. They signed in the U.S. in 1947.').length, 2);
});

test('a small model may not add names, numbers or negations to its source', () => {
  const src = country[3].text;
  assert.ok(supported('The nation became independent on 4 January 1948.', src));
  assert.deepEqual(unsupported('The nation became independent in 1950.', src), ['1950']);
  assert.deepEqual(unsupported('It was signed by Churchill in 1947.', src), ['Churchill']);
  assert.deepEqual(unsupported('It is the Republic of the Union of Burma.', 'The Republic of the Union of Myanmar was once the Union of Burma.'), ['Republic of the Union of Burma']);
  assert.ok(!supported('The nation did not become independent on 4 January 1948.', src));
});

test('a model stuck on one sentence is cut off where the repetition starts', () => {
  const good = 'Fibres reached 70 percent of natural strength. The chains are shorter. ', stuck = 'The page does not mention specific numbers. ';
  assert.equal(loopStart(good + stuck), -1);
  assert.equal((good + stuck.repeat(3)).slice(0, loopStart(good + stuck.repeat(3))).trim(), (good + stuck).trim());
  assert.ok(loopStart('It is known as ' + 'silk and silk and more silk '.repeat(9)) > 0);
  assert.equal(loopStart('On 4 January 1948 Burma became independent. In 1962 the army took over. In 1974 a constitution followed.'), -1);
});

test('passage numbers leave no trace in the answer', () => {
  assert.equal(withoutNumbers('It fell by 3 percent [2]. This is stated in passage [2]. Costs rose [1, 3].'), 'It fell by 3 percent. Costs rose.');
  assert.equal(withoutNumbers('Fibres reached 70 percent in 2023, as stated in passage 4.'), 'Fibres reached 70 percent in 2023.');
  assert.equal(withoutNumbers('The passage of 2 laws in 1947 mattered.'), 'The passage of 2 laws in 1947 mattered.');
});

test('streamed hashing agrees with a known implementation, whatever the chunk sizes', () => {
  const data = randomBytes(300_001), h = new Sha256();
  for (let i = 0, n = 1; i < data.length; i += n, n = (n * 7) % 4099) h.update(data.subarray(i, i + n));
  assert.equal(h.hex(), createHash('sha256').update(data).digest('hex'));
  assert.equal(new Sha256().hex(), createHash('sha256').digest('hex'));
});

test('free models on this device carry no key and are reported to pages by name', () => {
  const s = normalizeSettings({ providers: [{ id: DEVICE_PROVIDER, kind: 'device', name: 'On this device', models: [{ id: DEVICE_MODELS[0].id }] }], routes: { chat: [{ providerId: DEVICE_PROVIDER, model: DEVICE_MODELS[0].id }] } });
  const p = toPublicSettings(s);
  assert.equal(p.aiConfigured, true);
  assert.equal(p.aiOnDevice, true);
  for (const m of DEVICE_MODELS) assert.match(m.sha256, /^[0-9a-f]{64}$/);
});

test('key phrases are names, compounds and figures, not sentence fragments', () => {
  const top = (s: string) => extractContextualPhrases(s, 0, 0).map((p) => p.phrase);
  assert.ok(top('Engineers want fibres with this behaviour for climbing ropes, surgical sutures and lightweight armour.').includes('surgical sutures'));
  const bank = top('The European Central Bank raised its deposit rate by 25 basis points on Thursday.');
  assert.ok(bank.includes('25 basis points'), bank.join('|'));
  assert.ok(!top('Toughness measures how much energy a material absorbs before it breaks.').some((p) => /measures|how/.test(p)));
});
