import { CUTTABLE, SHOTS, Suite, assert, begin, create, join, phase, ready, room, sides, until } from './harness.mjs';

const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export default (port) =>
  new Suite('rooms', port, { PACE: '0.3' }).run(async (s) => {
    const phone = { hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 }, deviceScaleFactor: 1 };
    const [a, b] = await Promise.all([s.player('Mara', { settings: { subtitles: true, reducedMotion: true } }), s.player('Ilya', { context: phone, init: CUTTABLE, expectErrors: [/ERR_INTERNET_DISCONNECTED/] })]);
    await Promise.all([ready(a), ready(b)]);
    const code = await create(a, 'Mara');
    await join(b, code, 'Ilya');
    await s.check('chat: delivery, time, unread count and preview', async () => {
      await a.getByTestId('chat-toggle').click();
      await a.getByLabel('Message').fill('Do you trust me? <b>no</b>');
      await a.keyboard.press('Enter');
      await b.getByLabel('Chat, 1 unread').waitFor();
      await b.getByText('Do you trust me?').first().waitFor();
      await b.getByTestId('chat-toggle').tap();
      const line = b.getByTestId('chat').locator('li').last();
      await line.waitFor();
      assert.match(await line.innerText(), /\d\d:\d\d/);
      assert.match(await line.innerText(), /<b>no<\/b>/);
      await b.getByRole('button', { name: 'Tap table' }).tap();
      await a.getByText('taps the table').first().waitFor();
      await b.getByLabel('Close chat').tap();
      await a.getByLabel('Close chat').click();
    });
    await begin(a, b);
    await s.check('dragging a finger turns the camera', async () => {
      const cdp = await b.context().newCDPSession(b);
      const at = (x, y) => ({ touchPoints: [{ x, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(120, 420) });
      for (let x = 140; x <= 260; x += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(x, 420) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await until('turned', async () => (await b.evaluate(() => window.lastChamber.view())).yaw > 0.3);
    });
    await s.check('phone HUD: nothing overlaps or leaves the screen, portrait and landscape', async () => {
      const [me] = await sides(a, b);
      if (me === a) {
        await a.keyboard.press('Digit1');
        await a.getByTestId('confirm').click();
        await until('their turn', async () => { const g = (await room(b)).game; return g.phase === 'turn' && (await b.getByTestId('actions').count()) === 1; }, 30_000);
      }
      for (const [w, h] of [[390, 780], [360, 640], [780, 360], [667, 375]]) {
        await b.setViewportSize({ width: w, height: h });
        await b.waitForTimeout(350);
        const boxes = {};
        for (const id of ['actions', 'me', 'peer', 'turn', 'talk', 'chat-toggle']) boxes[id] = await b.getByTestId(id).boundingBox();
        for (const [id, x] of Object.entries(boxes)) assert(x.x >= -1 && x.y >= -1 && x.x + x.width <= w + 1 && x.y + x.height <= h + 1, `${id} leaves ${w}x${h}: ${JSON.stringify(x)}`);
        const ids = Object.keys(boxes);
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) assert(!overlap(boxes[ids[i]], boxes[ids[j]]), `${ids[i]} overlaps ${ids[j]} at ${w}x${h}`);
        await b.screenshot({ path: `${SHOTS}/phone-${w}.png` });
      }
      await b.setViewportSize({ width: 390, height: 780 });
    });
    await s.check('refreshing mid-match returns to the same seat and state', async () => {
      const before = await room(b);
      await b.reload();
      const after = await until('state restored', () => room(b));
      assert.equal(after.game.round, before.game.round);
      assert.deepEqual(after.players.map((p) => p.name), ['Mara', 'Ilya']);
      await until('both connected', async () => { const r = await room(a); return !r.paused && r.players[1].connected; });
      assert.equal(await b.evaluate(() => sessionStorage.getItem('last-chamber.session') !== null), true);
    });
    await s.check('losing the network pauses the game for both; coming back resumes it', async () => {
      await until('a turn with time on it', async () => { const g = (await room(a)).game; return g.phase === 'turn' && g.deadline - Date.now() > 6_000; }, 40_000);
      await b.context().setOffline(true);
      await b.evaluate(() => window.cut());
      await b.getByText('Connection lost.').waitFor();
      await a.getByTestId('paused').waitFor({ timeout: 40_000 });
      const before = await room(a);
      await a.waitForTimeout(3_000);
      const away = Date.now() - before.paused.at;
      await b.context().setOffline(false);
      const { game: h } = await until('resumed', async () => { const r = await room(a); return !r.paused && r; }, 30_000);
      const g = before.game;
      assert.deepEqual([h.round, h.sealsLeft, h.turn, h.phase], [g.round, g.sealsLeft, g.turn, g.phase]);
      assert(h.deadline - g.deadline >= away - 50, `the clock ran while paused: moved ${h.deadline - g.deadline} of ${away} ms`);
    });
    await s.check('the same seat in a second tab takes over cleanly', async () => {
      const session = await b.evaluate(() => sessionStorage.getItem('last-chamber.session'));
      const c = await b.context().newPage();
      await c.addInitScript((v) => sessionStorage.setItem('last-chamber.session', v), session);
      await c.goto('/');
      await b.getByText('opened in another tab').waitFor();
      await until('new tab seated', () => room(c));
      await until('not paused', async () => !(await room(a)).paused);
      await c.close();
    });
    await s.check('if they do not return, the one who stayed can end it', async () => {
      await a.getByTestId('paused').waitFor();
      const btn = a.getByRole('button', { name: /End the match/ });
      assert(await btn.isDisabled());
      assert.match(await btn.innerText(), /in\s+\d+s/);
    });
  });
