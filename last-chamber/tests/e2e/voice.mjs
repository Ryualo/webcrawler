import { Suite, assert, create, join, ready, until, voice } from './harness.mjs';

const HEARD = 0.004;
const loud = (p) => until('hears the other player', async () => (await voice(p)).peer > HEARD);
const silent = (p) => until('silence', async () => (await voice(p)).peer < HEARD / 2, 6_000);
const holdV = async (p, fn) => { await p.keyboard.down('KeyV'); try { await fn(); } finally { await p.keyboard.up('KeyV'); } };
const gestures = (p) => p.locator('body').click({ position: { x: 5, y: 200 }, force: true });

export default (port) =>
  new Suite('voice', port).run(async (s) => {
    const [a, b] = await Promise.all([s.player('Mara'), s.player('Ilya', { context: { hasTouch: true, isMobile: true, viewport: { width: 400, height: 700 } } })]);
    await Promise.all([ready(a), ready(b)]);
    const code = await create(a, 'Mara');
    await join(b, code, 'Ilya');
    await s.check('WebRTC connects two separate browsers', async () => {
      for (const p of [a, b]) await until('direct link', async () => (await voice(p)).link === 'direct');
    });
    await s.check('nothing is captured or sent before the player asks', async () => {
      for (const p of [a, b]) assert.deepEqual([(await voice(p)).mic, (await voice(p)).peer], ['off', 0]);
    });
    await gestures(a);
    await s.check('holding V sends real audio; letting go stops it', async () => {
      await holdV(a, async () => {
        await until('live', async () => (await voice(a)).mic === 'live');
        await loud(b);
        await until('speaking indicator', async () => (await b.getByTestId('peer-voice').count()) === 0 || (await b.getByTestId('peer-voice').getAttribute('data-talking')) === 'true');
      });
      await until('muted', async () => (await voice(a)).mic === 'muted');
      await silent(b);
    });
    await s.check('V typed into the chat does not open the microphone', async () => {
      await a.getByTestId('chat-toggle').click();
      await a.getByLabel('Message').focus();
      await holdV(a, async () => { await a.waitForTimeout(250); assert.equal((await voice(a)).mic, 'muted'); });
      await a.getByLabel('Close chat').click();
    });
    await s.check('hold-to-talk works by touch on a phone', async () => {
      const box = await b.getByTestId('talk').boundingBox();
      assert(box.height >= 56, `${box.height}`);
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const cdp = await b.context().newCDPSession(b);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await until('live', async () => (await voice(b)).mic === 'live');
      await loud(a);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await until('muted', async () => (await voice(b)).mic === 'muted');
      await silent(a);
    });
    await s.check('open microphone stays off until switched on by hand, and again after a reload', async () => {
      await a.getByLabel('Settings').click();
      await a.getByText('Open microphone').click();
      await a.keyboard.press('Escape');
      await a.waitForTimeout(300);
      assert.notEqual((await voice(a)).mic, 'live');
      await a.getByTestId('talk').click();
      await until('live', async () => (await voice(a)).mic === 'live');
      await loud(b);
      await a.getByTestId('talk').click();
      await silent(b);
      await a.getByTestId('talk').click();
      await until('live', async () => (await voice(a)).mic === 'live');
      await a.reload();
      await until('reconnected', async () => (await voice(a)).link === 'direct');
      assert.notEqual((await voice(a)).mic, 'live');
    });
    await s.check('voice comes back after the reload', async () => {
      await gestures(a);
      await a.getByTestId('talk').click();
      await until('live', async () => (await voice(a)).mic === 'live');
      await loud(b);
      await Promise.all([a.context().close(), b.context().close()]);
    });
    await s.check('when no peer connection is possible, audio falls back to the relay', async () => {
      // No TURN server is configured, so a relay-only policy can never find a route.
      const init = () => {
        const Real = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Real { constructor(c) { super({ ...c, iceTransportPolicy: 'relay' }); } };
      };
      const [c, d] = await Promise.all([s.player('Cass', { init }), s.player('Dov', { init })]);
      await join(d, await create(c, 'Cass'), 'Dov');
      for (const p of [c, d]) await until('relay link', async () => (await voice(p)).link === 'relay', 30_000);
      await gestures(d);
      await holdV(c, async () => { await loud(d); assert((await voice(d)).relayFrames > 3); });
      await silent(d);
      await Promise.all([c.context().close(), d.context().close()]);
    });
    await s.check('a refused microphone is explained and the game carries on', async () => {
      const strict = await s.launch(['--use-fake-device-for-media-stream', '--deny-permission-prompts']);
      const e = await s.player('Eve', { browser: strict });
      await create(e, 'Eve');
      await gestures(e);
      await e.keyboard.down('KeyV');
      await e.getByText('Microphone blocked').waitFor();
      await e.keyboard.up('KeyV');
      assert.notEqual((await voice(e)).mic, 'live');
      await e.getByTestId('chat-toggle').click();
      await strict.close();
    });
  });
