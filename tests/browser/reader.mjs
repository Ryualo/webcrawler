/**
 * Which word is being read, and scrolling with the eyes, on a real page in the
 * real extension. The eyes are simulated: they read the page's own words at a
 * normal pace while the "camera" is off in one direction and shakes. This says
 * nothing about how well a particular webcam sees a particular person.
 */
import { check, command, launch, report, shot, site, until, wait } from './lib.mjs';
const OFF = Number(process.env.OFF) || 100;
const web = await site(), x = await launch(), { app, rpc } = x;
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, normal = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283 * rnd());
try {
  const s = (await rpc('settings.get')).settings; s.gaze.showCursor = true; await rpc('settings.save', { settings: s });
  const p = await x.ctx.newPage(); await p.goto(web.url + '/long'); await wait(600);
  await p.mouse.move(300, 300); await p.mouse.move(700, 420);
  await p.evaluate(() => {
    const w = (window.__w = []), r = document.createRange();
    for (const el of document.querySelectorAll('main p, article p, main h1, main h2')) {
      const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = t.nextNode(); n; n = t.nextNode()) for (const m of n.nodeValue.matchAll(/\S+/g)) w.push([n, m.index, m.index + m[0].length]);
    }
    window.__at = (i) => { const [n, a, b] = w[i]; r.setStart(n, a); r.setEnd(n, b); const q = r.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2, sx: screenX + (outerWidth - innerWidth) / 2, sy: screenY + outerHeight - innerHeight }; };
    // Where the marked stretch is, counted in words from the one being read.
    window.__mark = (i) => { const firm = CSS.highlights.get('spidar-word'), h = firm?.size ? firm : CSS.highlights.get('spidar-near'), rs = h ? [...h] : []; if (!rs.length) return null; const a = rs[0], z = rs[rs.length - 1], from = w.findIndex(([n, s]) => a.comparePoint(n, s) >= 0), to = w.findLastIndex(([n, , e]) => z.comparePoint(n, e) <= 0); return { from: from - i, to: to - i, firm: Boolean(firm?.size), words: to - from + 1 }; };
  });
  const total = await p.evaluate(() => window.__w.length);
  const send = (event, data) => app.evaluate(([e, d, u]) => chrome.tabs.query({}).then((t) => chrome.tabs.sendMessage(t.find((y) => y.url === u).id, { spidarEvent: e, data: d })), [event, data, p.url()]);
  await p.bringToFront();
  await send('gaze', { phase: 'running', startedAt: Date.now(), calibration: { points: 13, samples: 300, errorPx: OFF, quality: 'good', at: Date.now(), screen: { w: 1280, h: 800 } } });
  await until('the page knows the camera is on', () => p.locator('.cam').count());
  const top = () => p.evaluate(() => document.scrollingElement.scrollTop);
  const k = OFF / 1.25, bx = 0.55 * k, by = -0.75 * k;
  let word = 0, next = 0, wx = 0, wy = 0, last = Date.now();
  /** Reads on for a while; `see` gets each moment. */
  const read = async (ms, see, look) => {
    for (const end = Date.now() + ms; Date.now() < end && word < total - 1; ) {
      const now = Date.now(), a = Math.exp(-(now - last) / 500), n = 0.5 * k * Math.sqrt(1 - a * a); last = now;
      if (now > next) (word = Math.min(total - 1, word + (rnd() < 0.4 ? 2 : 1))), (next = now + 260 + rnd() * 160);
      (wx = wx * a + normal() * n), (wy = wy * a + normal() * n);
      const c = await p.evaluate((i) => ({ ...window.__at(i), mark: window.__mark(i) }), word), at = look?.(c) || c;
      await send('gaze.sample', { t: now, face: true, x: c.sx + at.x + bx + wx, y: c.sy + at.y + by + wy, confidence: 0.8, errorPx: OFF, measured: true });
      see?.(c);
      await wait(Math.max(0, 66 - (Date.now() - now)));
    }
  };
  await read(14000);
  const marks = []; let n = 0; await read(16000, (c) => (n++, c.mark && marks.push(c.mark)));
  const gap = (m) => (m.from > 0 ? m.from : m.to < 0 ? -m.to : 0), mid = (a) => [...a].sort((q, w) => q - w)[a.length >> 1];
  const firm = marks.filter((m) => m.firm);
  check('the place being read is marked on the page', marks.length > n * 0.3 && firm.length, `${Math.round((100 * marks.length) / n)}% of the time, firmly ${Math.round((100 * firm.length) / n)}%`);
  check(`the mark is on or next to the word being read (simulated eyes, off by ${OFF} px)`, firm.length && mid(firm.map(gap)) <= 3, { wordsAway: mid(firm.map(gap)), marked: mid(firm.map((m) => m.words)), withinThree: `${Math.round((100 * firm.filter((m) => gap(m) <= 3).length) / firm.length)}%` });
  const ring = await p.locator('.gaze-cursor').boundingBox();
  check('the circle has drawn in around the word', ring.width / 2 < OFF * 0.8, `${Math.round(ring.width / 2)} px, camera ${OFF} px`);
  await shot(p, 'reading-word');

  check('nothing scrolls before it is asked for', (await top()) === 0);
  await command(app, p, 'scroll'); await p.locator('.pace').waitFor();
  const heights = []; await read(20000, (c) => heights.push(c.y));
  const y1 = await top(); await shot(p, 'eye-scroll');
  check('the page moves with the eyes', y1 > 60, y1);
  check('the line being read stays on screen', heights.every((h) => h > 0 && h < 800) && mid(heights.slice(-60)) < 620, mid(heights.slice(-60)));
  const say = await p.locator('.pace').innerText(); check('the bar says what it is doing', /Following your eyes/.test(say), say.replace(/\n/g, ' · '));
  const y2 = await top(); await wait(1500);
  check('without eyes the page stays put', (await top()) - y2 < 60 && (await (async () => { const a = await top(); await wait(800); return (await top()) === a; })()), [y2, await top()]);
  await read(1500, null, () => ({ x: 640, y: 30 })); const y3 = await top(); await read(2500, null, () => ({ x: 640, y: 60 }));
  check('eyes at the top do not scroll', (await top()) - y3 < 40, [y3, await top()]);
  await p.mouse.wheel(0, 30); await wait(250); const y4 = await top(); await read(900);
  check('the wheel comes first', Math.abs((await top()) - y4) < 3, [y4, await top()]);
  await p.keyboard.press('Escape'); await wait(300); const y5 = await top(); await read(1500);
  check('Esc stops it', (await top()) === y5 && !(await p.locator('.pace').count()));
  check('no errors in pages', !x.errors.filter((e) => !/favicon/.test(e)).length, x.errors);
} finally { await x.close(); web.close(); }
report();
