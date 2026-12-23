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
  await p.getByRole('button', { name: 'Show summary' }).click();
  await p.locator('.panel .lead').waitFor();
  await wait(600);
  await shot(p, 'summary');
  check('without a model the summary says so', /without an AI model/i.test(await p.locator('.panel').innerText()));
  check('the summary quotes the page', /silk|toughness/i.test(await p.locator('.panel .lead').innerText()));
  check('reading saved sourced memory', (await x.rpc('memory.view')).neurons.every((n) => n.sources?.[0]?.url.startsWith(web.url)) && (await x.rpc('memory.count')) > 0, await x.rpc('memory.count'));

  await p.getByRole('tab', { name: 'Explain' }).click();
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
