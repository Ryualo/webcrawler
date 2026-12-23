import { check, launch, report, shot, site, until, wait } from './lib.mjs';
const web = await site(), x = await launch();
const { app, rpc, id } = x;
const go = async (v) => { await app.goto(`chrome-extension://${id}/index.html#${v}`); await wait(350); };
try {
  await go('welcome');
  // The introduction: opens by itself once, plays, can be left, and comes back from Settings.
  const film = app.getByRole('dialog', { name: 'Introduction to SPIDAR' }), vid = film.locator('video');
  await film.waitFor(); check('the introduction opens on the first visit', true);
  await vid.evaluate((v) => v.readyState >= 1 || new Promise((ok) => (v.onloadedmetadata = v.onerror = ok)));
  const info = await vid.evaluate((v) => ({ s: v.duration, w: v.videoWidth, h: v.videoHeight, error: v.error?.message, h264: v.canPlayType('video/mp4; codecs="avc1.640028, mp4a.40.2"') }));
  if (info.h264) {
    check('the film is 60 to 120 seconds in full HD', info.s >= 60 && info.s <= 120 && info.w === 1920 && info.h === 1080, info);
    if (await vid.evaluate((v) => v.paused)) await film.getByRole('button', { name: 'Play the introduction' }).click();
    await until('it plays', () => vid.evaluate((v) => v.currentTime > 1)); await wait(300); await shot(app, 'intro');
    check('it plays, with controls and captions', await vid.evaluate((v) => v.controls && !v.paused && v.textTracks.length === 1));
    await vid.evaluate((v) => (v.currentTime = v.duration - 0.4)); await film.getByRole('button', { name: 'Get started' }).waitFor(); await wait(700);
    check('at the end it offers to begin', true); await shot(app, 'intro-end');
    await film.getByRole('button', { name: 'Watch again' }).click(); await until('it starts over', () => vid.evaluate((v) => !v.paused && v.currentTime < 5));
  } else { await film.getByText('could not be played').waitFor(); check('a browser without H.264 says so and lets you go on', true, 'this Chromium cannot decode MP4; run with a full Chrome to test playback'); }
  await film.getByRole('button', { name: /^(Skip|Close)$/ }).click();
  check('it can be skipped', !(await film.count())); await shot(app, 'app-welcome');
  await app.reload(); await wait(500); check('it does not open a second time', !(await film.count()));
  await app.evaluate(() => { const p = HTMLMediaElement.prototype, real = p.play; let n = 0; p.play = function () { return n++ ? real.call(this) : Promise.reject(new DOMException('', 'NotAllowedError')); }; });
  await app.getByRole('button', { name: 'Watch the introduction' }).click(); await wait(400); await shot(app, 'intro-ready');
  await film.getByRole('button', { name: 'Play the introduction' }).click(); await until('the play button starts it', () => vid.evaluate((v) => v.currentTime > 0.3 || !!v.error));
  check('when the browser holds back sound, a play button starts it', true); await app.keyboard.press('Escape'); await film.waitFor({ state: 'detached' });
  await go('settings'); await app.getByRole('button', { name: 'Watch the introduction' }).click(); await film.waitFor(); await app.keyboard.press('Escape'); await wait(200);
  check('Settings shows it again, and Esc closes it', !(await film.count()));
  // Reading a page opened by address.
  await go('read');
  await app.getByLabel('Page address').fill(`${web.url}/a`);
  await app.getByRole('button', { name: 'Open', exact: true }).click();
  await app.getByRole('heading', { name: 'Silk and strength' }).first().waitFor();
  await app.locator('.spider-hit').waitFor({ state: 'attached' });
  await wait(400);
  await app.getByRole('button', { name: 'Read it' }).click();
  await app.locator('.hud').waitFor(); await wait(2500); await shot(app, 'app-read');
  await app.getByRole('button', { name: 'Show summary' }).click();
  await app.locator('.panel .lead').waitFor();
  check('a page opened by address can be read in the app', true);

  await rpc('memory.add', { items: [
    ['Spider silk absorbs roughly three times more energy than Kevlar.', 'a'], ['Kevlar is a synthetic fibre developed in 1965 and used in armour.', 'b'], ['The central bank raised its key interest rate to 4 percent in March to slow inflation.', 'c'],
    ['The central bank raised its key interest rate to 5 percent in March to slow inflation.', 'd'], ['Higher interest rates slow borrowing and spending across the economy.', 'e'], ['Sleep helps the brain consolidate new memories.', 'f'], ['Adults who sleep under six hours perform worse on memory tests.', 'g']
  ].map(([text, n]) => ({ text, origin: 'page', source: { url: `https://example.org/${n}`, title: `Source ${n.toUpperCase()}`, at: Date.now() } })) });
  await rpc('memory.add', { items: [{ text: 'Ana leads the materials audit.', origin: 'user', source: { url: '', title: 'You', at: Date.now() } }] });
  await go('memory'); await wait(2500); await shot(app, 'app-memory');
  const kb = await rpc('memory.view');
  check('conflicting figures are linked as a possible contradiction', kb.neurons.some((n) => n.synapseEdges?.some((e) => e.relation === 'contradicts')));
  check('every item has a source and a time', kb.neurons.every((n) => n.sources?.length && n.timestamp));
  await app.getByRole('button', { name: 'List' }).click();
  await app.getByLabel('Search memory').fill('money getting more expensive'); await app.keyboard.press('Enter');
  await until('search result', async () => /rate/i.test(await app.locator('.list .item').first().innerText()));
  check('memory search works by meaning', true);
  await app.locator('.list .item').first().click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await app.getByLabel('Title').fill('My edited title'); await app.getByRole('button', { name: 'Save', exact: true }).click();
  await until('edit stored', async () => (await rpc('memory.view')).neurons.some((n) => n.title === 'My edited title' && n.editedByUser));
  check('memory can be edited', true); await wait(300); await shot(app, 'app-memory-list');
  const dl = app.waitForEvent('download'); await app.getByRole('button', { name: 'Export JSON' }).click();
  const file = await (await dl).path(), before = await rpc('memory.count');
  app.on('dialog', (d) => d.accept());
  await app.locator('article').getByRole('button', { name: 'Delete', exact: true }).click();
  await until('deleted', async () => (await rpc('memory.count')) === before - 1);
  await app.getByRole('button', { name: 'Delete all' }).click();
  await until('all deleted', async () => (await rpc('memory.count')) === 0);
  await app.locator('input[type=file]').setInputFiles({ name: 'm.json', mimeType: 'application/json', buffer: (await import('node:fs')).readFileSync(file) });
  await until('import restores everything', async () => (await rpc('memory.count')) === before);
  const back = await rpc('memory.view');
  check('export and import round-trip', back.neurons.every((n) => n.sources?.length) && back.neurons.some((n) => n.title === 'My edited title'), before);

  await go('research');
  await app.getByLabel('What do you want to find out?').fill('How strong is spider silk and what does silk production cost?');
  await app.getByLabel('Start from these pages').fill(`${web.url}/a`);
  await app.getByLabel('Seconds between requests').fill('0.5'); await shot(app, 'app-research-new');
  await app.getByRole('button', { name: 'Start research' }).click();
  await until('report', async () => (await app.getByRole('heading', { name: 'Findings' }).count()) > 0, 20000);
  await wait(400); await shot(app, 'app-research', { fullPage: true });
  check('research can be run from the app', true);
  await app.getByRole('button', { name: 'Save to notes' }).click();
  await until('note', async () => (await rpc('notes.list')).length === 1);
  await go('notes'); await app.locator('.list .item').first().click(); await wait(200); await shot(app, 'app-notes');
  check('a report can be kept as a note', /Findings/.test(await app.locator('.page').innerText()));

  await go('settings');
  await app.getByLabel('Add a provider').selectOption('openai-compatible');
  await app.getByLabel('Address').fill(`${web.url}/v1`);
  await app.getByLabel(/API key/).fill('sk-ui');
  await app.getByRole('button', { name: 'Load list' }).click();
  await app.locator('li label', { hasText: 'test-chat' }).click();
  await app.getByRole('button', { name: 'Test' }).click();
  await until('test result', async () => /answered in/.test(await app.locator('.page').innerText()));
  await app.getByRole('button', { name: 'Use the first model for every empty task' }).click(); await wait(700);
  const s = await rpc('settings.get');
  check('a provider can be set up and tested in Settings', s.settings.routes.chat[0]?.model === 'test-chat' && s.keyed.length === 1);
  check('the key is never returned to the interface', !JSON.stringify(s).includes('sk-ui'));
  await shot(app, 'app-settings', { fullPage: true });

  await go('outline'); await app.getByRole('button', { name: 'Argue a position' }).click(); await shot(app, 'app-outline');
  await app.getByRole('button', { name: 'Create outline' }).click();
  await until('an unusable answer is reported, not faked', () => app.locator('.note.bad').count());
  check('a model answer that is not an outline is reported', true, await app.locator('.note.bad').innerText());
  for (const v of ['chats', 'attention', 'camera']) { await go(v); await shot(app, `app-${v}`); }

  const pop = await x.ctx.newPage(); await pop.setViewportSize({ width: 330, height: 420 });
  await pop.goto(`chrome-extension://${id}/popup.html`); await wait(500); await shot(pop, 'popup');
  check('popup explains why it cannot act on a browser page', /can’t run on this page/.test(await pop.locator('main').innerText()));
  await pop.setViewportSize({ width: 390, height: 800 }); await pop.goto(`chrome-extension://${id}/index.html#memory`); await wait(600);
  check('the app fits a narrow window', await pop.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), await pop.evaluate(() => document.documentElement.scrollWidth));
  await shot(pop, 'app-narrow');
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); await shot(app, 'app-fail'); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
