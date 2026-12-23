/**
 * The build people install, on its closed shadow root. Everything is pressed by
 * position with the real mouse: locators cannot see inside, and neither can
 * window listeners, which is how a dead menu once passed every other test.
 */
import path from 'node:path';
import { check, command, dist, launch, report, shot, site, until, wait } from './lib.mjs';
const web = await site(), x = await launch({ build: path.join(dist, '../dist') });
try {
  const p = await x.ctx.newPage();
  await p.goto(web.url + '/');
  const cdp = await x.ctx.newCDPSession(p);
  /** Everything the companion shows: text and centre, through the debugger since scripts cannot look inside. */
  const seen = async () => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const out = [];
    const text = (n) => (n.nodeType === 3 ? n.nodeValue : (n.children || []).map(text).join(' ')) || '';
    const walk = (n, inside) => {
      const a = Object.fromEntries((n.attributes || []).reduce((r, v, i, l) => (i % 2 ? r : [...r, [v, l[i + 1]]]), []));
      const here = inside || a.id === 'spidar-v2-root';
      if (here && (n.nodeName === 'BUTTON' || /\b(menu|panel|spider-hit)\b/.test(a.class || ''))) out.push({ id: n.nodeId, tag: n.nodeName, cls: a.class || '', text: `${a['aria-label'] || ''} ${text(n)}`.replace(/\s+/g, ' ').trim() });
      for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) walk(c, here);
    };
    walk(root, false);
    return out;
  };
  const press = async (match) => {
    const el = await until(`something to press: ${match}`, async () => (await seen()).find((e) => (typeof match === 'string' ? e.cls.includes(match) : e.tag === 'BUTTON' && match.test(e.text))));
    const centre = async () => { const { model } = await cdp.send('DOM.getBoxModel', { nodeId: el.id }); const q = model.border; return [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2]; };
    // The spider may still be walking; aim once it stands.
    let [cx, cy] = await centre();
    for (let i = 0; i < 40; i++) { await wait(120); const [x2, y2] = await centre(); const still = Math.hypot(x2 - cx, y2 - cy) < 2; [cx, cy] = [x2, y2]; if (still) break; }
    await p.mouse.move(cx, cy, { steps: 4 });
    await p.mouse.down(); await wait(70); await p.mouse.up();
  };
  const has = async (re) => (await seen()).some((e) => re.test(e.text));
  const menu = async () => (await seen()).some((e) => /\bmenu\b/.test(e.cls));
  check('the shadow root is closed, as installed', await p.evaluate(() => document.getElementById('spidar-v2-root').shadowRoot === null));
  await wait(900);
  for (const [button, result] of [[/^Attention/, /Start camera/], [/^What did I miss/, /Start camera/], [/^Ask/, /Send|Ask/], [/^Suggestions/, /Close panel/]]) {
    await press('spider-hit');
    await until('menu opens', menu);
    await press(button);
    await until(`${button} opens its panel`, async () => !(await menu()) && (await has(result)));
    check(`menu button works: ${button.source.slice(1)}`, true);
    await press(/Close panel/);
    await until('panel closes', async () => !(await has(/Close panel/)));
    await wait(900);
  }
  await press('spider-hit'); await press(/^Follow along/); await until('menu closes', async () => !(await menu()));
  await wait(700); await press('spider-hit');
  await until('following shows', () => has(/^Stop following/));
  await press(/^Stop following/);
  check('menu button works: Follow along', true);
  for (const [button, hash] of [[/^Memory/, /#memory/], [/^Settings/, /#settings/]]) {
    await wait(700); await press('spider-hit');
    await press(button);
    await until(`${button} opens the app`, () => hash.test(x.app.url()), 6000);
    check(`menu button works: ${button.source.slice(1)}`, true);
    await p.bringToFront();
  }
  await wait(900);
  await press('spider-hit'); await until('menu', menu);
  await p.mouse.click(10, 400);
  await until('a press elsewhere closes the menu', async () => !(await menu()));
  check('a press outside closes the menu', true);
  await wait(900);
  await press('spider-hit'); await press(/^Ask a question/); await until('panel', () => has(/Close panel/));
  await press(/^Explain/);
  for (const level of ['Technical', 'Example']) {
    await press(new RegExp(`^${level}`));
    await until(`${level} explains`, async () => (await seen()).some((e) => /panel/.test(e.cls) && new RegExp(`${level} ?\\. `).test(e.text)), 8000);
    check(`explanation level works: ${level}`, true);
  }
  await press(/Close panel/); await wait(900);
  await press('spider-hit'); await press(/^Read this page/);
  await until('reading starts', () => has(/Pause/));
  check('menu button works: Read this page', true);
  await press(/Show summary/);
  await until('summary', async () => (await seen()).some((e) => /panel/.test(e.cls) && /silk/i.test(e.text)));
  check('the summary opens from the reading bar', true);
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
