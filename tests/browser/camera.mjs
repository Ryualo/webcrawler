/**
 * Camera Mode with a real face video as the camera. Landmark detection is real.
 * The recorded face does not follow the calibration dots, so the calibration
 * run must report poor quality; a hand-made mapping from head position to
 * screen then drives the rest of the pipeline.
 */
import fs from 'node:fs';
import { check, command, launch, report, shot, site, until, wait } from './lib.mjs';
const video = process.env.FACE_VIDEO;
if (!video || !fs.existsSync(video)) { console.log('Skipped: set FACE_VIDEO to an .mjpeg or .y4m of a face (see docs/TESTING.md).'); process.exit(0); }
const web = await site();
const fake = ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`];
// The first browser refuses the camera (no prompt can be answered); the second allows it.
const no = await launch({ args: fake });
await no.app.goto(no.app.url().replace(/#.*/, '#camera'));
await no.app.getByRole('button', { name: 'Start camera' }).click();
await until('refusal is explained', () => no.app.locator('.note.bad').count());
check('a refused permission is explained', /did not allow/i.test(await no.app.locator('.note.bad').first().innerText()));
check('refusal leaves the camera off', (await no.rpc('gaze.status')).phase !== 'running');
await no.close();

const x = await launch({ args: [...fake, '--use-fake-ui-for-media-stream'], scale: 2 });
const { app, rpc } = x;
const kinds = () => x.sw && app.evaluate(() => chrome.runtime.getContexts({}).then((c) => c.map((v) => v.contextType)));
try {
  const p0 = await x.ctx.newPage(); await p0.goto(web.url + '/'); await wait(500);
  check('nothing camera-related runs before it is asked for', !(await kinds()).includes('OFFSCREEN_DOCUMENT'), await kinds());

  await app.bringToFront(); await app.goto(app.url().replace(/#.*/, '#camera'));
  await app.getByRole('button', { name: 'Start camera' }).click();
  await until('camera runs', async () => (await rpc('gaze.status')).phase === 'running', 25000);
  await until('face found', async () => /Face found/.test(await app.locator('.page').innerText()), 15000);
  check('real landmark detection finds the face', true);
  await shot(app, 'camera');
  // Before calibration: tracking works, says it is rough, and never claims a measured error.
  await p0.bringToFront(); await p0.mouse.move(400, 300); await p0.mouse.click(420, 320);
  await command(app, p0, 'open', 'attention');
  const panel = p0.locator('.panel');
  await until('rough tracking reaches the page', async () => /Tracking, rough/.test(await panel.innerText()), 15000);
  check('attention works without calibration', true);
  check('it says the position is a guess', /Not calibrated/.test(await panel.innerText()));
  await wait(7000);
  await panel.getByRole('button', { name: 'Path' }).click(); await wait(700);
  await shot(p0, 'attention-rough');
  const stats = (await panel.innerText()).replace(/\s+/g, ' ');
  const pc = Number(/Usable[^0-9]*([0-9]+) s/i.exec(stats)?.[1] || /([0-9]+) s[^a-z]*usable/i.exec(stats)?.[1] || 0);
  check('usable seconds add up without calibration', pc >= 4, stats.slice(0, 420));
  await panel.getByRole('button', { name: 'Close panel' }).click();
  check('the heatmap key warns about the error', /not calibrated/i.test(await p0.locator('.heatkey').innerText()));
  await shot(p0, 'heat-key');
  await p0.locator('.heatkey').getByRole('button', { name: 'Hide' }).click();
  check('hiding removes the heatmap', (await p0.locator('.heat').count()) === 0);
  await app.bringToFront();
  const badge = await x.ctx.serviceWorkers()[0].evaluate(() => chrome.action.getBadgeText({}));
  check('toolbar badge shows the camera is on', badge === 'CAM', badge);

  // Calibration with a face that ignores the dots.
  await app.getByRole('button', { name: 'Calibrate' }).click();
  await app.locator('.calib').waitFor(); await wait(1500); await shot(app, 'calibration');
  const ring = await until('the circle shows how far off it is', async () => (await app.locator('.learn').count()) && (await app.locator('.learn').boundingBox()), 30000).catch(() => null);
  const said = await app.locator('.calib').innerText(); await shot(app, 'calibration-ring');
  check('while training, the circle is as wide as the measured error', Boolean(ring) && /off by about \d+ px/.test(said), said.slice(-40));
  await until('calibration ends', async () => !(await app.locator('.calib').count()), 45000);
  const g1 = await rpc('gaze.status'), err = await app.locator('.note.bad').count();
  check('calibration that cannot work is not called good', err > 0 || g1.calibration?.quality === 'poor', g1.calibration || (await app.locator('.note.bad').allInnerTexts()));

  // Drive the pipeline: head position stands in for gaze.
  await rpc('gaze.forget');
  await rpc('gaze.stop');
  await app.evaluate(async () => {
    const wx = Array(14).fill(0), wy = Array(14).fill(0);
    wx[0] = 0.5; wx[6] = -1.2; wy[0] = 1.2; wy[7] = 1.6; // features 5 and 6: head x and y
    const report = { points: 13, samples: 300, errorPx: 90, quality: 'good', at: Date.now(), screen: { w: screen.width, h: screen.height } };
    const db = await new Promise((ok) => { const r = indexedDB.open('spidar'); r.onsuccess = () => ok(r.result); });
    await new Promise((ok) => { const t = db.transaction('meta', 'readwrite'); t.objectStore('meta').put({ id: 'gaze-calibration', model: { mean: Array(8).fill(0), sd: Array(8).fill(1), wx, wy, report }, report }); t.oncomplete = ok; });
    db.close();
  });
  const s = (await rpc('settings.get')).settings; s.gaze.showCursor = true; s.gaze.minConfidence = 0.2;
  await rpc('settings.save', { settings: s });
  const g2 = await rpc('gaze.start');
  check('camera restarts with the stored calibration', g2.phase === 'running' && g2.calibration?.quality === 'good', g2.phase);
  await p0.bringToFront(); await p0.mouse.move(400, 300); await p0.mouse.move(420, 320);
  await p0.locator('.cam').waitFor();
  check('the page shows that the camera is on', true);
  await command(app, p0, 'open', 'attention');
  await until('gaze reaches the page', async () => p0.locator('.gaze-cursor').evaluate((e) => /translate|matrix/.test(e.style.transform) && Number(getComputedStyle(e).opacity) > 0), 12000);
  await wait(9000);
  await p0.locator('.panel').getByRole('button', { name: 'Heatmap', exact: true }).click(); await wait(700);
  await shot(p0, 'attention');
  const heat = await p0.locator('canvas.heat').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  check('the heatmap is drawn from recorded gaze', heat > 200, heat);
  // It lies in the page, so its corner is the page's corner, whatever the density.
  const lies = await p0.locator('canvas.heat').evaluate((c) => { const r = c.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, page: document.scrollingElement.clientWidth }; });
  check('the heatmap lies on the page, corner on corner', lies.x === 0 && lies.y === 0 && lies.w === lies.page, lies);
  await p0.locator('.panel').getByRole('button', { name: 'Path', exact: true }).click(); await wait(600);
  // A canvas without a set size is laid out at its pixel size: twice too large on a dense screen.
  const place = await p0.locator('.marks').evaluate((c) => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, px: c.width }; });
  check('the path lines up with the page on dense screens', place.dpr === 2 && place.w === place.iw && place.h === place.ih && place.px === place.iw * 2, place);
  // Auto-scroll: only after it is switched on, and input stops it at once.
  check('auto-scroll stayed off by default', (await p0.evaluate(() => scrollY)) === 0);
  await p0.locator('.panel').getByRole('button', { name: 'Auto-scroll', exact: true }).click();
  await p0.mouse.move(200, 400);
  await until('page scrolls while gaze is low on the screen', () => p0.evaluate(() => scrollY > 15), 25000);
  check('auto-scroll moves the page', true, await p0.evaluate(() => scrollY));
  await p0.mouse.wheel(0, 40); await wait(400);
  const y1 = await p0.evaluate(() => scrollY); await wait(1200);
  const y2 = await p0.evaluate(() => scrollY);
  check('manual scrolling pauses it immediately', y2 - y1 < 3, [y1, y2]);
  await p0.keyboard.press('Escape');
  await until('Escape turns it off', async () => !(await p0.locator('.pace').count()));
  check('Escape turns auto-scroll off and leaves the camera alone', (await rpc('gaze.status')).phase === 'running');
  await p0.locator('.cam').getByRole('button', { name: 'Stop' }).click();
  await until('camera stops', async () => (await rpc('gaze.status')).phase === 'off');
  await until('badge clears', async () => (await x.ctx.serviceWorkers()[0].evaluate(() => chrome.action.getBadgeText({}))) === '');
  check('stopping releases the camera and clears the badge', true);
  const ses = await until('session saved', async () => (await rpc('sessions.list'))[0]);
  check('attention was mapped to real page passages', ses.blocks.some((b) => b.ms > 300), ses.blocks.filter((b) => b.ms > 0).map((b) => [b.kind, b.title.slice(0, 24), Math.round(b.ms)]));
  check('the session keeps reading time per passage', ses.blocks.some((b) => b.readMs > 300));
  check('session keeps numbers only, no images', !/data:image|base64|Blob/.test(JSON.stringify(ses)));
  await app.goto(app.url().replace(/#.*/, '#attention')); await wait(700); await app.bringToFront();
  check('the saved session shows a heatmap of the page', await app.locator('.pagemap canvas').first().evaluate((c) => c.height > 100));
  await shot(app, 'attention-app');
  const opened = x.ctx.waitForEvent('page');
  await app.getByRole('button', { name: 'Show on the real page' }).first().click();
  const back = await opened;
  await back.locator('.heatkey').waitFor({ timeout: 15000 });
  await wait(500); await shot(back, 'heat-on-page');
  check('a saved heatmap can be laid over the real page again', /^Read /.test(await back.locator('.heatkey').innerText()));
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
