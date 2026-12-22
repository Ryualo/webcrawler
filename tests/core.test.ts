import { extractContextualPhrases } from '../src/page/textAnalysis';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrateLegacyConfig, normalizeSettings, toPublicSettings } from '../src/core/settings';
import { bm25, buildPageContext } from '../src/page/context';
import { answerOnDevice, summarizeOnDevice } from '../src/ai/onDevice';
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

test('on-device results are source sentences and labelled as such', () => {
  const text = ['Coral reefs shelter a quarter of all marine species. They cover less than one percent of the sea floor.', 'Warming water makes corals expel their algae. This bleaching can kill a reef within weeks.'];
  const r = summarizeOnDevice(text, 'Reefs');
  assert.match(r.generatedBy, /no AI/i);
  for (const b of [r.coreThesis, ...r.executiveBullets]) assert.ok(text.join(' ').includes(b), b);
  assert.equal(answerOnDevice('Who won the 1998 world cup?', text.map((t) => ({ text: t }))), null);
  assert.match(answerOnDevice('Why do corals bleach in warming water?', text.map((t) => ({ text: t })))!.answer, /Warming water/);
});

test('key phrases are names, compounds and figures, not sentence fragments', () => {
  const top = (s: string) => extractContextualPhrases(s, 0, 0).map((p) => p.phrase);
  assert.ok(top('Engineers want fibres with this behaviour for climbing ropes, surgical sutures and lightweight armour.').includes('surgical sutures'));
  const bank = top('The European Central Bank raised its deposit rate by 25 basis points on Thursday.');
  assert.ok(bank.includes('25 basis points'), bank.join('|'));
  assert.ok(!top('Toughness measures how much energy a material absorbs before it breaks.').some((p) => /measures|how/.test(p)));
});
