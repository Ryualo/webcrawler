import { SHOTS, Suite, assert, button, create, ready, until } from './harness.mjs';

const memory = (p) => p.evaluate(() => window.lastChamber.perf.memory());
const box = (l) => l.boundingBox();

export default (port) =>
  new Suite('menu', port, { PACE: '0.25' }).run(async (s) => {
    const p = await s.player('Mara');
    await s.check('main menu: title, tagline and four buttons over a live 3D chamber', async () => {
      await ready(p);
      assert.match(await p.locator('h1').innerText(), /LAST\s+CHAMBER/);
      await p.getByText('TWO ENTER. ONE LEAVES THE TABLE.').waitFor();
      for (const n of ['CREATE ROOM', 'JOIN ROOM', 'HOW TO PLAY', 'SETTINGS']) assert(await button(p, n).isVisible(), n);
      const m = await until('scene drawn', async () => { const x = await memory(p); return x.calls > 0 && x; });
      assert(m.geometries > 15 && m.textures > 8 && m.triangles > 5_000, JSON.stringify(m));
    });
    await s.check('how to play opens, traps focus and closes with Escape', async () => {
      await button(p, 'HOW TO PLAY').click();
      await p.getByRole('heading', { name: 'Your turn' }).waitFor();
      await p.keyboard.press('Escape');
      await p.getByRole('dialog').waitFor({ state: 'detached' });
    });
    await s.check('joining explains bad and unknown codes', async () => {
      await button(p, 'JOIN ROOM').click();
      await p.getByLabel('Your name').fill('Mara');
      await p.getByLabel('Room code').fill('AB');
      await p.getByRole('button', { name: 'Join room', exact: true }).click();
      await p.getByRole('alert').filter({ hasText: '6 characters' }).waitFor();
      s.problems.length = 0;
      await p.getByLabel('Room code').fill('ZZZZZZ');
      await p.getByRole('button', { name: 'Join room', exact: true }).click();
      await p.getByRole('alert').filter({ hasText: 'no chamber with that code' }).waitFor();
      // The browser itself logs the 404; that is the refusal being tested.
      s.problems = s.problems.filter((x) => !/404/.test(x));
      await p.keyboard.press('Escape');
    });
    await s.check('settings: sliders, toggles and key binding apply and survive a reload', async () => {
      await button(p, 'SETTINGS').click();
      await p.getByRole('slider', { name: 'Music' }).fill('0.2');
      await p.getByRole('slider', { name: 'Effects' }).fill('0.4');
      await p.getByText('Reduced motion').click();
      await p.getByText('High contrast').click();
      await p.getByText('Sound captions').click();
      await p.getByRole('button', { name: 'V', exact: true }).click();
      await p.keyboard.press('KeyB');
      await p.getByRole('button', { name: 'B', exact: true }).waitFor();
      assert.equal(await p.evaluate(() => document.documentElement.className), 'calm contrast');
      await p.reload();
      await ready(p);
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('last-chamber.settings')).state);
      assert.deepEqual([saved.music, saved.effects, saved.reducedMotion, saved.highContrast, saved.subtitles, saved.pttKey], [0.2, 0.4, true, true, true, 'KeyB']);
      await button(p, 'SETTINGS').click();
      await p.getByRole('button', { name: 'Restore defaults' }).click();
    });
    await s.check('graphics presets each rebuild the scene and draw', async () => {
      const seen = {};
      for (const [label, id] of [['Medium', 'medium'], ['High', 'high'], ['Low', 'low']]) {
        await p.getByRole('dialog').getByText(label, { exact: true }).click();
        await p.locator(`[data-testid=stage][data-preset=${id}]`).waitFor({ state: 'attached' });
        await until(`${id} draws`, async () => (await memory(p)).calls > 0);
        seen[id] = await p.evaluate(() => { const c = document.querySelector('canvas'); return c.width * c.height; });
      }
      assert(seen.low <= seen.medium, JSON.stringify(seen));
    });
    await s.check('a lost WebGL context is replaced and the room comes back', async () => {
      await p.keyboard.press('Escape');
      // Touching the canvas before the game has would hand the game a context that is already lost.
      await p.waitForTimeout(2_500);
      const before = await p.evaluate(() => { const c = document.querySelector('canvas'); c.dataset.old = '1'; c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); return true; });
      assert(before);
      await p.waitForFunction(() => { const c = document.querySelector('canvas'); return c && !c.dataset.old; });
      await until('draws again', async () => (await memory(p)).calls > 0);
      s.problems = s.problems.filter((x) => !/Context Lost|WEBGL_lose_context/i.test(x));
    });
    await s.check('no GPU memory growth from entering and leaving rooms', async () => {
      const cycle = async () => {
        await create(p, 'Mara');
        await p.waitForTimeout(900);
        await button(p, 'Leave room').click();
        await button(p, 'CREATE ROOM').waitFor();
        await p.waitForTimeout(900);
        return memory(p);
      };
      await cycle();
      const first = await cycle();
      let last;
      for (let i = 0; i < 3; i++) last = await cycle();
      assert(last.geometries <= first.geometries + 1 && last.textures <= first.textures + 2 && last.programs <= first.programs + 2, `${JSON.stringify(first)} -> ${JSON.stringify(last)}`);
    });
    await s.check('layout fits phones, tablets and desktops, with large touch targets', async () => {
      await p.context().close();
      for (const [w, h, touch] of [[360, 640, true], [390, 844, true], [844, 390, true], [667, 375, true], [768, 1024, true], [1366, 768, false]]) {
        const q = await s.player(`Fit${w}`, { context: { viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: w === 390 || w === 844 ? 1 : 0.5 }, settings: { graphics: 'low' } });
        for (const n of ['CREATE ROOM', 'JOIN ROOM', 'HOW TO PLAY', 'SETTINGS']) {
          const b = await box(button(q, n));
          assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= w && b.y + b.height <= h, `${n} at ${w}x${h}: ${JSON.stringify(b)}`);
          assert(b.height >= 44, `${n} is only ${b.height}px tall at ${w}x${h}`);
        }
        const t = await box(q.locator('h1'));
        assert(t.y >= 0 && t.x + t.width <= w, `title at ${w}x${h}`);
        if (w === 390 || w === 844) (await ready(q), await q.waitForTimeout(800), await q.screenshot({ path: `${SHOTS}/menu-${w}.png` }));
        await q.context().close();
      }
    });
    await s.check('without WebGL the player gets an explanation, not a black page', async () => {
      const q = await s.player('NoGL', { init: () => { HTMLCanvasElement.prototype.getContext = () => null; } });
      await q.getByText('This browser cannot draw the room').waitFor();
    });
  });
