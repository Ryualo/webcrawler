import { SHOTS, Suite, assert, button, create, phase, ready, room, sides, until } from './harness.mjs';

export default (port) =>
  new Suite('match', port, { PACE: '0.3' }).run(async (s) => {
    const a = await s.player('Mara');
    let b, code;
    await s.check('a room is created with a six-character code', async () => {
      await ready(a);
      code = await create(a, 'Mara');
      assert.match(code, /^[2-9A-HJKMNP-Z]{6}$/);
      await a.getByText('Empty chair').waitFor();
    });
    await s.check('the second player joins from the invitation link', async () => {
      b = await s.player('Ilya', { url: `/?room=${code}` });
      assert.equal(await b.getByLabel('Room code').inputValue(), code);
      await b.getByLabel('Your name').fill('Ilya');
      await b.getByRole('button', { name: 'Join room', exact: true }).click();
      await b.getByTestId('room-code').waitFor();
      await a.getByText('Ilya').first().waitFor();
      await b.getByText('Mara').first().waitFor();
    });
    await s.check('a third person is turned away', async () => {
      const c = await s.player('Third', { url: `/?room=${code}`, expectErrors: [/409/] });
      await c.getByLabel('Your name').fill('Third');
      await c.getByRole('button', { name: 'Join room', exact: true }).click();
      await c.getByRole('alert').filter({ hasText: 'Both chairs are taken' }).waitFor();
      await c.context().close();
    });
    await s.check('appearance chosen by one player is what the other sees', async () => {
      await ready(b);
      await button(a, 'Change appearance').click();
      await a.getByText('The Translator').click();
      await a.getByText('Hooded coat').click();
      await a.getByTitle('Rust').click();
      await until('synced', async () => JSON.stringify((await room(b)).players[0].appearance) === '{"body":"translator","outfit":"hood","dye":"rust"}');
    });
    await s.check('the match starts only when both are ready, and both get the same phase and environment', async () => {
      await a.getByRole('button', { name: 'Ready', exact: true }).click();
      await b.getByText('Ready', { exact: true }).first().waitFor();
      assert.equal((await room(a)).game.phase, 'lobby');
      await b.getByRole('button', { name: 'Ready', exact: true }).click();
      await Promise.all([phase(a, 'rules'), phase(b, 'rules')]);
      const [x, y] = [await room(a), await room(b)];
      assert(x.game.env.seed > 0);
      assert.deepEqual(x.game.env, y.game.env);
      assert.equal(x.game.phaseAt, y.game.phaseAt);
      await Promise.all([a, b].map((p) => p.getByRole('button', { name: /skip/i }).click()));
      await Promise.all([phase(a, 'turn'), phase(b, 'turn')]);
    });
    await s.check('nothing sent to a browser reveals the order of the seals', async () => {
      const g = (await room(a)).game;
      assert.deepEqual(g.opened, []);
      assert(!/"seals":|"drawn"|"seed\w*Secret"/.test(JSON.stringify(g)));
    });
    await s.check('mouse drag turns my head, within limits, and the other player sees it', async () => {
      await a.mouse.move(200, 230);
      await a.mouse.down();
      await a.mouse.move(330, 240, { steps: 6 });
      await a.mouse.up();
      const v = await until('camera turned', async () => { const x = await a.evaluate(() => window.lastChamber.view()); return Math.abs(x.yaw) > 0.2 && x; });
      await until('peer sees it', async () => Math.abs((await b.evaluate(() => window.lastChamber.view())).peerYaw - v.yaw) < 0.01);
      assert(Math.abs((await b.evaluate(() => window.lastChamber.view())).yaw) < 0.01, 'cameras are independent');
      for (let i = 0; i < 6; i++) { await a.mouse.move(100, 230); await a.mouse.down(); await a.mouse.move(600, 230, { steps: 3 }); await a.mouse.up(); }
      assert(Math.abs((await a.evaluate(() => window.lastChamber.view())).yaw) <= 1.9001, 'limit');
    });
    await s.check('only the player whose turn it is gets the controls', async () => {
      await until('controls on one side', async () => (await a.getByTestId('actions').count()) + (await b.getByTestId('actions').count()) === 1);
      const [me, them] = await sides(a, b);
      assert.equal(await me.getByTestId('actions').count(), 1);
      await them.getByText('is deciding').waitFor();
    });
    await s.check('listening tells only the listener', async () => {
      const [me, them] = await sides(a, b);
      await me.getByTestId('listen').click();
      await me.getByTestId('whisper').waitFor();
      assert.match(await me.getByTestId('whisper').innerText(), /hollow|marked/);
      assert.equal(await them.getByTestId('whisper').count(), 0);
      assert(await me.getByTestId('listen').isDisabled());
    });
    await s.check('choices need confirming, and Back takes them back', async () => {
      const [me] = await sides(a, b);
      const turnNo = (await room(me)).game.turnNo;
      await me.getByTestId('turn-it').click();
      await me.getByTestId('confirm').waitFor();
      await button(me, 'Back').click();
      await me.getByTestId('face-it').waitFor();
      const g = (await room(me)).game;
      assert.deepEqual([g.phase, g.turnNo], ['turn', turnNo]);
    });
    await s.check('a whole match plays out from the buttons, in step on both screens', async () => {
      await a.screenshot({ path: `${SHOTS}/turn.png` });
      const end = Date.now() + 75_000;
      let played = -1;
      const stages = new Set();
      while (Date.now() < end) {
        const [ra, rb] = [await room(a), await room(b)];
        stages.add(ra.game.stage);
        if (ra.game.phase === 'over') break;
        if (ra.game.phase === 'turn' && rb.game.phase === 'turn' && ra.game.turnNo === rb.game.turnNo && ra.game.turnNo !== played) {
          const [me, them] = await sides(a, b);
          const g = ra.game;
          // Turn it on them when the odds are good; otherwise take the nerve.
          const hard = g.markedLeft / g.sealsLeft >= 0.34;
          const option = me.getByTestId(hard ? 'turn-it' : 'face-it');
          await option.waitFor();
          // Alternate between the two ways of choosing.
          if (g.turnNo % 2) (await option.click(), await me.getByTestId('confirm').click());
          else (await me.keyboard.press(hard ? 'Digit2' : 'Digit1'), await me.getByTestId('confirm').waitFor(), await me.keyboard.press('Enter'));
          await until('result on the other screen', async () => (await room(them)).game.log.some((o) => o.turnNo === g.turnNo));
          const [x, y] = [await room(a), await room(b)];
          assert.deepEqual(x.game.log.find((o) => o.turnNo === g.turnNo), y.game.log.find((o) => o.turnNo === g.turnNo));
          played = g.turnNo;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      const g = (await room(a)).game;
      assert.equal(g.phase, 'over', `stuck in ${g.phase}`);
      assert(stages.has('final'), [...stages].join());
      assert.equal((await room(a)).players[1 - g.winner].candles, 0);
    });
    await s.check('one sees victory, the other defeat', async () => {
      const [x, y] = await Promise.all([a, b].map(async (p) => (await p.getByTestId('end').getAttribute('data-won')) === 'true'));
      assert.notEqual(x, y);
      await (x ? a : b).getByText('You leave the table').waitFor();
      await (x ? b : a).getByText('You stay').waitFor();
    });
    await s.check('a rematch starts when both want it, with fresh candles', async () => {
      await a.getByTestId('again').click();
      await b.getByText(/wants to play again/).waitFor();
      await b.getByTestId('again').click();
      await Promise.all([phase(a, 'turn'), phase(b, 'turn')]);
      const r = await room(a);
      assert.equal(r.game.match, 2);
      assert.deepEqual(r.players.map((p) => p.candles), [4, 4]);
      assert.equal(r.game.score[0] + r.game.score[1], 1);
    });
    await s.check('leaving forfeits, and both players find their matches in the history', async () => {
      await a.getByRole('button', { name: 'Leave', exact: true }).first().click();
      await a.getByText('Leaving forfeits the match.').waitFor();
      await a.getByRole('button', { name: 'Leave', exact: true }).last().click();
      await b.getByTestId('end').waitFor();
      assert.equal(await b.getByTestId('end').getAttribute('data-won'), 'true');
      await a.getByText('Past matches').click();
      await a.getByRole('dialog').getByText('Against Ilya').first().waitFor();
      assert.equal(await a.getByRole('dialog').locator('li').count(), 2);
    });
  });
