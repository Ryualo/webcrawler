import { check, command, launch, report, shot, site, until, wait } from './lib.mjs';
const web = await site(), x = await launch();
try {
  const p = await x.ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('spidar_api_config_v2_5', '{"apiKey":"leak"}'); } catch {} });
  await p.goto(web.url + '/');
  const spider = p.locator('.spider-hit');
  await spider.waitFor({ state: 'attached' });
  check('v2 copies of keys are removed from visited sites', (await p.evaluate(() => localStorage.getItem('spidar_api_config_v2_5'))) === null);
  check('no page reading before the reader asks', x.app && (await x.rpc('memory.count')) === 0);
  const box = async () => { const b = await spider.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  await wait(700);
  const home = await box();
  check('spider rests inside the window', home.x > 0 && home.x < 1280 && home.y > 0 && home.y < 800, home);

  await spider.click();
  await p.locator('.menu').waitFor();
  await shot(p, 'menu');
  const m = await p.locator('.menu').boundingBox();
  check('menu is on screen', m.x >= 0 && m.y >= 0 && m.x + m.width <= 1280 && m.y + m.height <= 800, m);
  await p.getByRole('button', { name: 'Read this page' }).click();
  await p.locator('.hud').waitFor();
  const path = [], covered = [];
  for (let i = 0; i < 24; i++) {
    await wait(220);
    if (i === 9) await shot(p, 'crawl');
    path.push(await box());
    covered.push(await p.evaluate(() => { const h = document.getElementById('spidar-v2-root').shadowRoot.querySelector('.spider-hit').getBoundingClientRect(); const cx = h.x + h.width / 2, cy = h.y + h.height / 2; return document.caretRangeFromPoint(cx, cy) && [...document.querySelectorAll('header')].some((e) => { const r = e.getBoundingClientRect(); return cx > r.left && cx < r.right && cy > r.top && cy < r.bottom; }); }));
  }
  const steps = path.slice(1).map((q, i) => Math.hypot(q.x - path[i].x, q.y - path[i].y));
  const far = Math.round(steps.reduce((a, b) => a + b, 0));
  check('spider travels while reading', far > 300, far > 300 ? far : { far, path: path.map((q) => [Math.round(q.x), Math.round(q.y)].join()).join(' '), at: await p.locator('.hud').innerText() });
  check('spider stays off the fixed header', covered.filter(Boolean).length <= 2, covered.filter(Boolean).length);
  check('key phrases are highlighted', await p.evaluate(() => [...CSS.highlights.keys()].length > 0));
  await p.getByRole('button', { name: 'Pause' }).click();
  const d0 = await p.locator('.hud .num').first().textContent();
  await wait(1500);
  check('pause holds the position', d0 === (await p.locator('.hud .num').first().textContent()), d0);
  await p.getByRole('button', { name: 'Continue' }).click();
  await until('page scrolls along with the reading', () => p.evaluate(() => scrollY > 100));
  check('page scrolled along with the reading', true);
  // On a busy machine the walk can end by itself first, which opens the summary too.
  await p.getByRole('button', { name: 'Show summary' }).click({ timeout: 4000 }).catch(() => undefined);
  await p.locator('.panel .lead').waitFor();
  await wait(600);
  await shot(p, 'summary');
  check('without a model the summary says so', /without an AI model/i.test(await p.locator('.panel').innerText()));
  check('the summary quotes the page', /silk|toughness/i.test(await p.locator('.panel .lead').innerText()));
  check('reading saved sourced memory', (await x.rpc('memory.view')).neurons.every((n) => n.sources?.[0]?.url.startsWith(web.url)) && (await x.rpc('memory.count')) > 0, await x.rpc('memory.count'));

  await p.getByRole('tab', { name: 'Explain' }).click();
  const offered = await p.locator('.panel').innerText();
  check('a table is offered by its text, without the style rules inside it', /Table: Material/.test(offered) && !/junk-rule/.test(offered));
  await p.locator('.panel').getByRole('button', { name: 'Detailed' }).click();
  await until('a level explains at once', async () => (await p.locator('.panel article').count()) === 1 && /Detailed\. /.test(await p.locator('.panel article').innerText()));
  await p.locator('.panel').getByRole('button', { name: 'Steps' }).click();
  await until('another level explains the same passage', async () => /Steps\. /.test(await p.locator('.panel article').first().innerText()));
  check('choosing a level explains, and again at another level', true);
  await p.locator('.panel summary', { hasText: 'Passages on this page' }).click();
  await p.locator('.points button', { hasText: 'Humidity' }).first().click();
  await p.locator('article').filter({ hasText: 'supercontraction' }).last().waitFor();
  await until('explain error or answer', async () => /AI model|key/i.test(await p.locator('.panel').innerText()));
  await shot(p, 'explain-no-model');
  await p.getByRole('button', { name: 'Close panel' }).click();

  // Selection bar.
  await p.evaluate(() => { scrollTo(0, 0); const el = document.querySelectorAll('main p')[1]; getSelection().selectAllChildren(el); });
  await p.locator('.selbar').waitFor();
  await shot(p, 'selection');
  const before = await x.rpc('memory.count');
  await p.locator('.selbar').getByRole('button', { name: 'Save' }).click();
  await until('selection saved', async () => (await x.rpc('memory.view')).neurons.some((n) => /Kevlar/.test(n.chunkText)));
  check('a selection is saved to memory', (await x.rpc('memory.count')) >= before);

  // Dragging.
  const a = await box();
  await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(640, 300, { steps: 8 }); await wait(700);
  const b = await box();
  await p.mouse.up(); await wait(900);
  check('spider can be carried', Math.hypot(b.x - 640, b.y - 300) < 130, b);

  // Dynamic content.
  await p.evaluate(() => { const e = document.createElement('p'); e.textContent = 'A freshly loaded paragraph about caddisfly larvae, which spin underwater silk that sticks to wet stones and is studied for surgical adhesives.'; document.querySelector('article').append(e); });
  await wait(900);
  await command(x.app, p, 'open', 'explain');
  await p.getByText('Passages on this page').click();
  await until('new paragraph is known', async () => /caddisfly/.test(await p.locator('.panel').innerText()));
  check('content added later is picked up', true);

  // Client-side navigation.
  await p.goto(web.url + '/spa');
  await spider.waitFor({ state: 'attached' });
  await command(x.app, p, 'open', 'explain');
  await until('first view', async () => /lighthouses/.test(await p.locator('.panel').innerText()));
  await p.evaluate(() => window.go());
  await until('second view replaces the first', async () => { const t = await p.locator('.panel').innerText(); return /glaciers/.test(t) && !/lighthouses/.test(t); });
  check('in-page navigation starts afresh', true);
  await command(x.app, p, 'follow');
  await wait(300);
  check('following works', (await command(x.app, p, 'state')).follow === true);

  // What was missed: no camera, no model.
  const q = await x.ctx.newPage();
  await q.goto(web.url + '/long'); await q.locator('.spider-hit').waitFor({ state: 'attached' });
  const see = (n) => q.evaluate((n) => { document.querySelectorAll('h2')[n].scrollIntoView(); dispatchEvent(new Event('scroll')); }, n);
  const state = () => command(x.app, q, 'state');
  await until('the page is known', async () => (await state()).reading > 0, 8000);
  await see(0); await wait(6500); await see(3); await wait(1200); await see(6); await wait(6500);
  await q.locator('.spider-hit').click();
  await q.getByRole('button', { name: 'What did I miss?' }).click();
  const miss = q.locator('.panel');
  await until('missed sections are listed', async () => (await q.locator('.panel .missed').count()) > 0);
  await wait(700); await shot(q, 'missed');
  const listed = await q.locator('.panel .missed h3').allInnerTexts();
  check('sections that were jumped over are listed without camera or model', ['Bergen', 'Malacca'].every((h) => listed.includes(h)) && !listed.includes('Halifax'), listed);
  check('each says how long it was on screen', /Never on screen|On screen for \d+ s/.test(await q.locator('.panel .missed').first().innerText()), (await q.locator('.panel .missed').first().innerText()).replace(/\s+/g, ' ').slice(0, 260));
  await see(2); await wait(900); await shot(q, 'missed-marks');
  const red = await q.locator('.marks').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 110 && d[i + 3] > 200) n++; return n; });
  check('they are marked on the page', red > 200, red);
  check('no key covers the text while the panel explains the colours', (await q.locator('.heatkey').count()) === 0);
  const n0 = await q.locator('.panel .missed').count(), first = listed[0];
  await q.locator('.panel .missed').first().getByRole('button', { name: 'I know this' }).click();
  await until('a known section goes away', async () => !(await q.locator('.panel .missed h3').allInnerTexts()).includes(first));
  check('“I know this” takes a section off the list', true, [n0, await q.locator('.panel .missed').count()]);
  await miss.getByRole('button', { name: 'Take me through it' }).click();
  await until('the spider walks', async () => (await q.locator('.hud').count()) && (await q.evaluate(() => [...(CSS.highlights.get('spidar-key') || [])].length > 0)), 15000);
  await shot(q, 'missed-walk');
  check('the spider takes the reader through what was missed', true, await q.locator('.hud').innerText().then((t) => t.replace(/\s+/g, ' ')));
  await q.locator('.hud').getByRole('button', { name: 'Stop' }).click();
  await until('it returns to the list', () => q.locator('.panel .missed').count());
  await q.getByRole('button', { name: 'Close panel' }).click();
  const key = await q.locator('.heatkey').boundingBox();
  check('the key is one slim line at the bottom edge', key && key.height < 44 && key.y + key.height > 780, key);
  // The heatmap: hottest where the gaze rested, and still there after scrolling.
  const rest = [[620, 380], [900, 1500]];
  await command(x.app, q, 'heat', { id: 'h', url: web.url + '/long', title: 't', startedAt: 1, endedAt: 2, blocks: [], trackedMs: 1, uncertainMs: 0, lostMs: 0, offTextMs: 0, path: [], heat: { cell: 48, width: 1280, bins: {} }, fixations: [...rest.map(([x, y], i) => ({ x, y, ms: 5000, at: 1 + i * 9000 })), { x: 400, y: 700, ms: 900, at: 30000 }], calibrationErrorPx: 90, comprehension: [] });
  const hottest = () => q.evaluate(() => { const c = [...document.documentElement.children].map((e) => e.shadowRoot?.querySelector('canvas.heat')).find(Boolean), r = c.getBoundingClientRect(), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, X = 0, Y = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { n++; X += (i / 4) % c.width; Y += Math.floor(i / 4 / c.width); } return { x: (X / n + 0.5) * r.width / c.width + r.left + scrollX, y: (Y / n + 0.5) * r.height / c.height + r.top + scrollY, n, paints: c.dataset.paints }; });
  const close = (h, [x, y]) => h.n > 0 && Math.hypot(h.x - x, h.y - y) < 12;
  await q.evaluate(() => scrollTo(0, 0)); await wait(700);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], h1 = await hottest();
  // The painted part reaches one screen down, so both rests are in it and the middle of the heat lies between them.
  check('the heat lies exactly where the gaze rested', close(h1, mid(...rest)), h1);
  await q.evaluate(() => scrollTo(0, 60)); await wait(700);
  const h2 = await hottest();
  check('a little scrolling moves it with the text without painting again', close(h2, mid(...rest)) && h2.paints === h1.paints, h2);
  await q.evaluate(() => scrollTo(0, 2600)); await wait(700);
  const h3 = await hottest();
  check('far down it is painted again for that part', close(h3, [0, 0]) === false && h3.paints !== h2.paints && (h3.n === 0 || Math.hypot(h3.x - 900, h3.y - 1500) < 40), h3);
  await shot(q, 'heat-place');
  await q.close(); await p.bringToFront();

  // Idle cost: once at rest the spider stops asking for frames.
  await command(x.app, p, 'follow');
  await p.getByRole('button', { name: 'Close panel' }).click();
  const c = await x.ctx.newCDPSession(p);
  await c.send('Performance.enable');
  await wait(3000);
  const metric = async () => Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map((v) => [v.name, v.value]));
  const m0 = await metric(); await wait(4000); const m1 = await metric();
  const cpu = ((m1.TaskDuration - m0.TaskDuration) / (m1.Timestamp - m0.Timestamp)) * 100;
  check('idle main-thread use is small', cpu < 12, `${cpu.toFixed(1)}%`);
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
