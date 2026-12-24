// Saving, loading, several worlds, and what happens when the browser refuses storage.
import { enter, manual, open, Report, screen } from './lib.mjs';

const look = (page) => page.evaluate(() => {
  const s = window.__infinite.game.session, b = s.player.body, h = (a) => { let k = 2166136261; const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i += 7) k = Math.imul(k ^ u[i], 16777619); return k >>> 0; };
  const c = [...s.chunks.values()].filter((q) => Math.hypot(q.cx - b.x, q.cz - b.z) < 130).map((q) => `${q.data.cx},${q.data.cz}:${h(q.data.heights)}:${q.data.arch ? h(q.data.arch.position) : 0}:${q.data.objects.map((o) => o.id).join('+')}`).sort();
  return { seed: s.o.seed, x: b.x, y: b.y, z: b.z, yaw: s.player.yaw, places: s.state.places.map((p) => p.name), thumbs: s.state.places.filter((p) => p.thumb).length, found: s.state.found.length, chunks: Object.keys(s.state.chunks).length, mods: JSON.stringify(s.state.mods), anomalies: s.state.anomalies.length, interior: s.travel.interior, world: c.join('|'), time: window.__infinite.game.renderer.env.time };
});

export async function persist(url) {
  const r = new Report('persist');
  const { browser, page, errors } = await open(url, { w: 320, h: 180 });
  await screen(page, 'menu');
  r.ok(await page.getByRole('button', { name: /^Continue/ }).isDisabled(), 'CONTINUE is disabled while there is nothing to continue');
  await enter(page, 'alpha');
  await page.evaluate(async () => { const s = window.__infinite.game.session; const nap = (n) => new Promise((q) => setTimeout(q, n)); await nap(1500); const o = s.chunks.get(0, 0).data.objects.find((k) => k.kind === 'note'); s.player.teleport(o.x, 0.6, o.z + 1.5, Math.PI, -0.75); await nap(900); s.interact(); s.player.teleport(20, 1, -20, 1.1, 0.1); s.state.mods['1,1'] = [{ t: 'tree', index: 0, species: 5, scale: 1.3 }]; s.state.anomalies.push({ type: 'tree', at: 1, level: 1, source: '1,1#0', cx: 1, cz: 1 }); s.chunks.refresh(1, 1); await nap(2500); });
  await page.keyboard.press('p');
  await screen(page, 'paused');
  const a = await look(page);
  await page.getByRole('button', { name: 'Return to main menu' }).click();
  await screen(page, 'menu');
  r.ok(!(await page.getByRole('button', { name: /^Continue/ }).isDisabled()), 'after leaving, CONTINUE is offered');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await screen(page, 'playing');
  await page.waitForTimeout(1500);
  const b = await look(page);
  r.ok(a.seed === b.seed && Math.hypot(a.x - b.x, a.z - b.z) < 0.1 && Math.abs(a.y - b.y) < 0.1 && Math.abs(a.yaw - b.yaw) < 1e-3, 'position and heading are restored', { a: [a.x, a.y, a.z], b: [b.x, b.y, b.z] });
  r.ok(b.places.join() === a.places.join() && a.places.length > 0 && b.found === a.found && a.found === 1 && b.chunks >= a.chunks, 'places, things and the path walked are restored', b.places);
  r.ok(b.thumbs > 0, 'photographs of places are kept'); r.ok(a.mods === b.mods && b.anomalies === a.anomalies, 'what the world changed stays changed');
  r.ok(a.world === b.world && a.world.length > 200, 'the surroundings are rebuilt exactly as they were');

  // A second world leaves the first alone.
  await page.keyboard.press('p'); await screen(page, 'paused');
  await page.getByRole('button', { name: 'Return to main menu' }).click(); await screen(page, 'menu');
  await enter(page, 'beta'); await page.waitForTimeout(800);
  const c = await look(page);
  await page.keyboard.press('p'); await screen(page, 'paused');
  await page.getByRole('button', { name: 'Save and exit' }).click(); await screen(page, 'ended');
  r.ok(await page.getByText('Your world is saved.').isVisible(), 'SAVE AND EXIT confirms the save');
  r.ok(c.seed !== a.seed && c.world !== a.world, 'another seed gives another world');
  await page.reload(); await screen(page, 'menu');
  let saves = await page.evaluate(() => window.__infinite.get().saves.map((s) => [s.seedText, s.id]));
  r.ok(saves.length === 2 && saves[0][0] === 'beta' && saves[1][0] === 'alpha', 'both worlds survive a page reload', saves.map((s) => s[0]));
  await page.getByRole('button', { name: 'World settings' }).click();
  await page.getByRole('listitem').filter({ hasText: 'alpha' }).getByRole('button', { name: 'Continue' }).click();
  await screen(page, 'playing'); await page.waitForTimeout(1200);
  const d = await look(page);
  r.ok(d.seed === a.seed && Math.hypot(a.x - d.x, a.z - d.z) < 0.1 && d.world === a.world, 'the older world can be chosen and is untouched');

  // Saved indoors.
  await page.evaluate(async () => { const s = window.__infinite.game.session, nap = (n) => new Promise((q) => setTimeout(q, n)); s.player.teleport(32, 2, 70, 0); for (let i = 0; i < 100 && !s.interiors.prepare('i:0,1'); i++) await nap(50); s.travel.interior = 'i:0,1'; const q = s.travel.current().data.rooms[0]; s.player.teleport(1, q.y + 0.05, q.z0 + 3, 0.3); s.applySpace(); s.arrive('i:0,1'); await nap(500); });
  await page.keyboard.press('p'); await screen(page, 'paused'); await page.waitForTimeout(400);
  const e = await look(page);
  await page.reload(); await screen(page, 'menu');
  await page.getByRole('button', { name: /^Continue/ }).click(); await screen(page, 'playing'); await page.waitForTimeout(1200);
  const f = await look(page);
  r.ok(f.interior === 'i:0,1' && Math.hypot(e.x - f.x, e.z - f.z) < 0.1, 'a world saved indoors resumes indoors', { x: f.x, z: f.z });
  await page.evaluate(() => { cancelAnimationFrame(window.__infinite.game.raf); }); await manual(page);
  const out = await page.evaluate(async () => { const T = window.T, s = T.s; return T.through(s.travel.find('i:0,1#0')); });
  r.ok(out.done && out.to === null, 'and its door still leads outside', out);
  await page.reload(); await screen(page, 'menu');
  await page.getByRole('button', { name: 'World settings' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'beta' });
  await row.getByRole('button', { name: 'Delete' }).click(); await row.getByRole('button', { name: 'Delete it' }).click();
  await page.waitForFunction(() => window.__infinite.get().saves.length === 1);
  saves = await page.evaluate(() => window.__infinite.get().saves.map((s) => s.seedText));
  r.ok(saves[0] === 'alpha', 'deleting asks first and removes only that world');
  r.ok(errors.length === 0, 'no errors in the console', errors.slice(0, 3));
  await browser.close();
  return r.end();
}

export async function nostorage(url) {
  const r = new Report('nostorage');
  const { browser, page, errors } = await open(url, { w: 320, h: 180, init: () => { Object.defineProperty(window, 'indexedDB', { value: { open() { throw new Error('denied'); } } }); } });
  await screen(page, 'menu'); await enter(page, 'gamma'); await page.waitForTimeout(500);
  await page.keyboard.press('p'); await screen(page, 'paused'); await page.getByRole('button', { name: 'Return to main menu' }).click(); await screen(page, 'menu');
  await page.getByRole('button', { name: 'World settings' }).click();
  r.ok(await page.getByText('not letting the game store data').isVisible(), 'without storage the game says so');
  await page.getByRole('listitem').getByRole('button', { name: 'Continue' }).click(); await screen(page, 'playing');
  r.ok(true, 'and still keeps worlds while the tab is open'); r.ok(errors.length === 0, 'without errors', errors.slice(0, 3));
  await browser.close();
  return r.end();
}
