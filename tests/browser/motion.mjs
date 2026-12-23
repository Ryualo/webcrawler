/** Spider states over a real reading session, sleep, reduced motion, and the web preview. */
import express from 'express';
import { check, command, dist, launch, report, shot, site, until, wait } from './lib.mjs';
const web = await site();
const pos = (p) => p.locator('.spider-hit').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y]; });
const normal = async () => {
  const x = await launch();
  try {
    const s = (await x.rpc('settings.get')).settings; s.spider.sleepAfterMs = 15000; await x.rpc('settings.save', { settings: s });
    const p = await x.ctx.newPage(); await p.goto(web.url + '/');
    await p.locator('.spider-hit').waitFor({ state: 'attached' });
    await command(x.app, p, 'open', 'summary');
    const seen = new Set();
    const watch = setInterval(() => p.locator('.panel header span').first().innerText({ timeout: 300 }).then((t) => seen.add(t), () => 0), 60);
    await p.locator('.body').getByRole('button', { name: 'Read this page' }).click();
    await wait(7000);
    await p.getByRole('button', { name: 'Show summary' }).click(); await wait(2500);
    await p.locator('.points button:enabled').first().click(); await wait(1200);
    await command(x.app, p, 'follow'); await p.mouse.move(420, 400); await wait(3000); await p.mouse.move(430, 420); await wait(1500);
    await command(x.app, p, 'follow');
    await until('falls asleep when left alone', () => [...seen].some((t) => /sleep/i.test(t)), 24000);
    clearInterval(watch);
    check('distinct, contextual states were shown', seen.size >= 7, [...seen]);
    await p.mouse.move(300, 300); await p.mouse.move(320, 310);
    await until('wakes on activity', async () => !/sleep/i.test(await p.locator('.panel header span').first().innerText()));
    check('sleeps when left alone and wakes on activity', true);
    check('no page errors', !x.errors.length, x.errors.slice(0, 3));
  } catch (e) { check('normal motion', false, e.message); } finally { await x.close(); }
};
const reduced = async () => {
  const x = await launch({ reducedMotion: 'reduce' });
  try {
    const p = await x.ctx.newPage(); await p.goto(web.url + '/');
    await p.locator('.spider-hit').waitFor({ state: 'attached' }); await wait(500);
    await command(x.app, p, 'read');
    const list = [];
    for (let i = 0; i < 50; i++) { list.push(await pos(p)); await wait(60); }
    const moves = list.slice(1).map((q, i) => Math.hypot(q[0] - list[i][0], q[1] - list[i][1])).filter((d) => d > 1);
    check('reduced motion: no walking, only a change of place', moves.length > 0 && moves.length <= 8, moves.map(Math.round));
  } catch (e) { check('reduced motion', false, e.message); } finally { await x.close(); }
};
const preview = async () => {
  const app = express(); app.use(express.static(dist.replace('dist-test', 'dist')));
  const s = await new Promise((r) => { const l = app.listen(0, '127.0.0.1', () => r(l)); });
  const x = await launch();
  try {
    const p = await x.ctx.newPage(); await p.goto(`http://127.0.0.1:${s.address().port}/index.html#read`);
    await p.getByRole('button', { name: 'Read it' }).waitFor(); await wait(600);
    await p.getByRole('button', { name: 'Read it' }).click();
    await p.locator('.hud').getByRole('button', { name: 'Show summary' }).click();
    await p.locator('.panel .lead').waitFor();
    check('web preview reads the sample', true); await shot(p, 'preview');
    await p.goto(p.url().replace(/#.*/, '#camera'));
    check('web preview says Camera Mode needs the extension', /needs the installed extension/.test(await p.locator('.page').innerText()));
  } catch (e) { check('web preview', false, e.message); } finally { await x.close(); s.closeAllConnections(); s.close(); }
};
/** A computer that manages two frames a second: fewer frames, but the spider is still where the reading is. */
const slow = async () => {
  const x = await launch();
  try {
    const p = await x.ctx.newPage(); await p.goto(web.url + '/');
    await p.locator('.spider-hit').waitFor({ state: 'attached' }); await wait(500);
    await p.evaluate(() => { const f = () => { const e = performance.now() + 450; while (performance.now() < e); requestAnimationFrame(f); }; f(); });
    await command(x.app, p, 'read');
    await until('second stop', async () => /^[2-9] of/.test(await p.locator('.hud .num').first().innerText()), 12000);
    const [, y] = await pos(p);
    check('on a slow computer the spider keeps up with the reading', y < 420, Math.round(y));
  } catch (e) { check('slow computer', false, e.message); } finally { await x.close(); }
};
await Promise.all([normal(), reduced(), preview()]);
await slow();
report(); web.close();
