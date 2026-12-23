/** Crawls a real local site over HTTP. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { MemoryDb } from '../src/core/db';
import { defaultSettings } from '../src/core/settings';
import { Orchestrator } from '../src/ai/orchestrator';
import { MemoryService } from '../src/memory/service';
import { Researcher } from '../src/research/crawler';
import { parseRobots } from '../src/research/robots';
import { canonical, inDomain, isPrivateHost } from '../src/research/url';
import { extractHtml } from '../src/research/htmlExtract';
import { diff, record } from '../src/research/changes';

const para = (s: string) => `<p>${s} ${'This page adds general background about rivers, valleys and seasonal weather for context. '.repeat(6)}</p>`;
let flaky = 0, share = '25%';
const hits: string[] = [];
const site: Record<string, () => [number, string]> = {
  '/robots.txt': () => [200, 'User-agent: *\nDisallow: /private\nAllow: /private/open'],
  '/': () => [200, `<title>Home</title><nav><a href="/nav">n</a></nav><main><h1>Glacier melt</h1>${para(`Glacier melt supplies ${share} of the river flow in the northern valley each summer.`)}<a href="/a?utm_source=x">Glacier melt data</a> <a href="/a#top">again</a> <a href="/private/x">glacier private</a> <a href="/private/open">glacier open notes</a> <a href="/login">log in</a> <a href="http://10.0.0.1/admin">glacier router</a> <a href="https://elsewhere.test/">glacier elsewhere</a> <a href="/pay">glacier paywalled</a> <a href="/secret">glacier members</a> <a href="/flaky">glacier flaky</a><a href="/dup">glacier copy</a></main>`],
  '/a': () => [200, `<title>Data</title><article>${para('Glacier melt supplies 41% of the river flow in the northern valley each summer.')}<a href="/deep">glacier deeper</a></article>`],
  '/dup': () => site['/a'](),
  '/private/open': () => [200, `<title>Open</title>${para('Glacier retreat has continued for three decades in the northern valley.')}`],
  '/deep': () => [200, `<title>Deep</title>${para('Too deep about glacier melt.')}`],
  '/pay': () => [200, `<title>Pay</title><script type="application/ld+json">{"isAccessibleForFree": false}</script>${para('Glacier melt teaser.')}`],
  '/secret': () => [403, 'no'],
  '/flaky': () => (flaky++ ? [200, `<title>Flaky</title>${para('Glacier melt peaks in July in the northern valley.')}`] : [503, ''])
};
const server = createServer((q, r) => {
  const p = q.url!.split('?')[0];
  hits.push(q.url!);
  assert.equal(q.headers.cookie, undefined);
  const [c, b] = site[p]?.() || [404, ''];
  r.writeHead(c, { 'content-type': 'text/html', 'retry-after': '0' }).end(b);
});
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => (server.closeAllConnections(), server.close()));

const setup = (db = new MemoryDb()) => {
  const mem = new MemoryService(db, { embed: async () => null });
  const ai = new Orchestrator(async () => ({ settings: defaultSettings(), secrets: {} }), { record: async () => undefined, tokensToday: async () => 0 });
  return { db, mem, r: new Researcher(db, ai, mem, () => undefined) };
};
const done = async (r: Researcher, id: string) => {
  for (let i = 0; i < 400; i++) {
    const j = (await r.get(id))!;
    if (j.status !== 'running') return j;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('timeout');
};

test('crawl honours robots, access limits, depth, domain and duplicates; report cites sources', { timeout: 60_000 }, async () => {
  const { r, mem } = setup();
  const id = await r.start({ objective: 'How much river flow does glacier melt supply?', seeds: [base], depth: 1, maxPages: 10, allowedDomains: [], anyDomain: false, delayMs: 500 });
  const j = await done(r, id);
  assert.equal(j.status, 'done', j.error);
  const st = Object.fromEntries(j.pages.map((p) => [new URL(p.url).pathname, p.status]));
  assert.deepEqual(st, { '/': 'read', '/a': 'read', '/private/x': 'robots', '/private/open': 'read', '/pay': 'denied', '/secret': 'denied', '/flaky': 'read', '/dup': 'thin' });
  assert.ok(!hits.includes('/private/x') && !hits.includes('/login') && !hits.includes('/deep'));
  assert.equal(hits.filter((h) => h.startsWith('/a')).length, 1);
  assert.ok(j.report!.findings.every((f) => f.sources.length));
  assert.match(j.report!.conflicts[0].topic, /25%.*41%|41%.*25%/);
  assert.ok((await mem.view()).neurons.every((n) => n.sources![0].url.startsWith(base)));

  assert.equal((await r.recheck(id)).length, 0);
  share = '33%';
  const c = await r.recheck(id);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].change.numbers[0].from, c[0].change.numbers[0].to], [['25%'], ['33%']]);
});

test('a job stopped mid-way resumes from storage; cancel is final', { timeout: 30_000 }, async () => {
  const { db, r } = setup();
  const id = await r.start({ objective: 'glacier melt', seeds: [base], depth: 1, maxPages: 3, allowedDomains: [], anyDomain: false, delayMs: 500 });
  while (!(await r.get(id))!.pages.length) await new Promise((ok) => setTimeout(ok, 20));
  await r.cancel(id);
  const n = (await r.get(id))!;
  assert.equal(n.status, 'cancelled');
  await db.put('research', { ...n, status: 'running' });
  const fresh = setup(db).r;
  await fresh.recover();
  const j = await done(fresh, id);
  assert.equal(j.status, 'done');
  assert.equal(new Set(j.pages.map((p) => p.url)).size, j.pages.length);
});

test('robots: specific group wins, longest rule wins, wildcards', () => {
  const r = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: SPIDAR\nDisallow: /*.php$\nDisallow: /x\nAllow: /x/y\nCrawl-delay: 2');
  assert.deepEqual([r.allows('/a'), r.allows('/i.php'), r.allows('/i.php?q'), r.allows('/x/z'), r.allows('/x/y')], [true, false, true, false, true]);
  assert.equal(r.delayMs, 2000);
});

test('urls', () => {
  assert.equal(canonical('HTTPS://Ex.com/a/index.html?utm_source=1&b=2&a=1#z'), 'https://ex.com/a?a=1&b=2');
  assert.equal(canonical('javascript:alert(1)'), null);
  for (const h of ['localhost', '127.0.0.1', '192.168.1.4', '172.20.0.1', '[::1]', 'nas', 'fd00::1']) assert.ok(isPrivateHost(h), h);
  assert.ok(!isPrivateHost('example.com') && !isPrivateHost('8.8.8.8'));
  assert.ok(inDomain('docs.a.com', 'https://www.a.com/x') && !inDomain('eva.com', 'a.com'));
});

test('html extraction reads structure and ignores page furniture', () => {
  const h = extractHtml(`<html lang=en><head><title>A &amp; B</title><meta name=robots content="nofollow"></head><body><nav><ul><li>Home page link here.</li></ul></nav><main><h2>One</h2><p>First &mdash; <b>bold</b> text with <a href='/x' rel=nofollow>link</a> inside it.</p><script>var a="<p>not text at all, never.</p>"</script><h3>Two</h3><table><tr><th>K</th><th>V</th></tr><tr><td>speed</td><td>9 km</td></tr></table><pre>let x = 1;\nlet y = 2;</pre><ul><li>An item that is long enough.</li></ul></main><footer><p>Copyright words nobody reads.</p></footer></body>`);
  assert.equal(h.title, 'A & B');
  assert.ok(h.nofollow);
  assert.deepEqual(h.blocks.map((b) => [b.kind, b.text]), [['heading', 'One'], ['paragraph', 'First — bold text with link inside it.'], ['heading', 'Two'], ['table', 'K | V\nspeed | 9 km'], ['code', 'let x = 1;\nlet y = 2;'], ['list', 'An item that is long enough.']]);
  assert.deepEqual(h.blocks[3].section, ['One', 'Two']);
  assert.ok(h.links[0].nofollow);
});

const B = (kind: any, text: string) => ({ id: '', kind, text, section: [], words: 1 });
test('changes: formatting ignored, meaning reported', () => {
  const a = record('u', 't', [B('heading', 'Pricing'), B('paragraph', 'The plan costs $20 per month for each user on the team.'), B('paragraph', 'Support answers within one day on weekdays only.'), B('paragraph', 'Updated 3 May')]);
  assert.equal(diff(a, record('u', 't', [B('heading', 'PRICING'), B('paragraph', 'The plan costs “$20” per month, for each user on the team'), B('paragraph', 'Support answers within one day'), B('paragraph', 'on weekdays only.'), B('paragraph', 'Updated 9 June')])), null);
  const d = diff(a, record('u', 't', [B('heading', 'Plans'), B('paragraph', 'The plan costs $25 per month for each user on the team.'), B('paragraph', 'A free tier now exists for students and teachers.')]))!;
  assert.deepEqual([d.numbers[0].from, d.numbers[0].to], [['$20'], ['$25']]);
  assert.equal(d.added.length, 1);
  assert.equal(d.removed.length, 1);
  assert.equal(d.headings.length, 2);
});
