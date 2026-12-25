// Menus, settings, presets, resizing, and the paths taken when something is missing.
import { enter, open, OUT, Report, screen } from './lib.mjs';

/** Mean brightness and variation of the drawn frame. */
const picture = (page) => page.evaluate(async () => {
  const g = window.__infinite.game; g.renderer.render(0, g.session.view());
  const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); x.drawImage(g.renderer.gl.domElement, 0, 0, 64, 36);
  const d = x.getImageData(0, 0, 64, 36).data; let s = 0, q = 0; for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; s += l; q += l * l; } const n = d.length / 4; return { mean: s / n, dev: Math.sqrt(q / n - (s / n) ** 2) };
});

export async function ui(url) {
  const r = new Report('ui');
  const { browser, page, errors } = await open(url, { w: 640, h: 360 });
  await screen(page, 'menu'); await page.waitForTimeout(1500);
  let p = await picture(page);
  r.ok(p.dev > 12, 'the menu has a live world behind it', p);
  for (const [b, h] of [['World settings', 'World'], ['Audio settings', 'Audio'], ['Graphics and controls', 'Settings'], ['Credits', 'Credits']]) {
    await page.getByRole('button', { name: b }).click(); const ok = await page.getByRole('heading', { name: h, exact: true }).isVisible(); await page.getByRole('button', { name: 'Back' }).click(); r.ok(ok && (await page.getByRole('heading', { name: h, exact: true }).count()) === 0, `${b} opens and closes`);
  }
  await page.getByRole('button', { name: 'World settings' }).click(); await page.getByLabel('Seed').fill('delta'); await page.getByRole('button', { name: 'Show' }).click();
  await page.waitForFunction(() => window.__infinite.game.session.o.seedText === 'delta' && !window.__infinite.game.busy, null, { timeout: 40000 }); r.ok(true, 'a typed seed is shown behind the menu'); await page.getByRole('button', { name: 'Back' }).click();
  await enter(page, 'delta');
  r.ok(await page.evaluate(() => window.__infinite.game.audio.running), 'sound starts with the first click');
  const heard = await page.evaluate(async () => {
    const a = window.__infinite.game.audio, n = a.ctx.createAnalyser(); n.fftSize = 8192; a.master.connect(n);
    const d = new Float32Array(8192); let peak = 0, sum = 0; const N = 24;
    for (let i = 0; i < N; i++) { await new Promise((r) => setTimeout(r, 120)); n.getFloatTimeDomainData(d); let s = 0; for (const v of d) { peak = Math.max(peak, Math.abs(v)); s += v * v; } sum += Math.sqrt(s / d.length); }
    return { rms: sum / N, peak };
  });
  r.ok(heard.rms > 0.0008 && heard.peak < 1, 'the mix is audible and does not clip', { rms: +heard.rms.toFixed(4), peak: +heard.peak.toFixed(3) });
  r.ok(await page.evaluate(() => document.pointerLockElement === document.querySelector('canvas')), 'the pointer is captured');
  await page.evaluate(() => document.exitPointerLock()); await screen(page, 'paused'); r.ok(true, 'losing the pointer pauses the game');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Field of view').fill('95'); await page.getByLabel('Mouse sensitivity').fill('2'); await page.getByLabel('Master volume').fill('0.3'); await page.getByLabel('Ambient volume').fill('0.4'); await page.getByLabel('Resolution scale').fill('0.5'); await page.getByLabel('Walking speed').fill('1.4'); await page.waitForTimeout(400);
  let q = await page.evaluate(() => { const g = window.__infinite.game; return { fov: g.renderer.camera.fov, sens: g.session.player.sensitivity, speed: g.session.player.speedScale, w: g.renderer.stats.width, amb: g.audio.volAmbient, mas: g.audio.volMaster, stored: JSON.parse(localStorage.getItem('infinite.settings')).fov }; });
  r.ok(q.fov === 95 && q.sens === 2 && q.speed === 1.4 && q.mas === 0.3 && q.amb === 0.4 && q.w < 260 && q.stored === 95, 'every slider takes effect and is remembered', q);
  await page.getByLabel('Resolution scale').fill('1');
  await page.setViewportSize({ width: 900, height: 420 }); await page.waitForTimeout(500);
  q = await page.evaluate(() => { const g = window.__infinite.game, c = g.renderer.gl.domElement; return { a: g.renderer.camera.aspect, w: c.width, h: c.height }; });
  r.ok(Math.abs(q.a - 900 / 420) < 0.01 && q.w === 900 && q.h === 420, 'resizing keeps the picture in proportion', q);
  await page.getByRole('button', { name: 'Back' }).click(); await page.waitForTimeout(1300); await page.getByRole('button', { name: 'Resume' }).click(); await screen(page, 'playing');
  await page.keyboard.press('j'); r.ok(await page.getByRole('dialog', { name: 'Journal' }).isVisible(), 'the journal opens'); await page.keyboard.press('j');
  await page.keyboard.press('F3'); await page.waitForTimeout(900); r.ok(await page.locator('.monitor').isVisible(), 'the performance monitor opens', (await page.locator('.monitor').innerText()).replace(/\n/g, ' ').slice(0, 120));
  await page.screenshot({ path: OUT + 'playing.png' });
  // Lose the graphics context and get it back.
  q = await page.evaluate(async () => { const g = window.__infinite.game, x = g.renderer.gl.getContext().getExtension('WEBGL_lose_context'); x.loseContext(); await new Promise((k) => setTimeout(k, 600)); const lost = window.__infinite.get().contextLost, s = window.__infinite.get().screen; x.restoreContext(); await new Promise((k) => setTimeout(k, 2500)); return { lost, s, back: !window.__infinite.get().contextLost }; });
  p = await picture(page); r.ok(q.lost && q.s === 'paused' && q.back && p.dev > 8, 'a lost graphics context pauses the game and recovers', { ...q, ...p });
  const bad = errors.filter((e) => !/context (lost|restored)|loseContext|CONTEXT_LOST/i.test(e)); r.ok(bad.length === 0, 'no errors in the console', bad.slice(0, 3));
  await browser.close();
  return r.end();
}

/** What happens when the browser cannot do something. */
export async function fallback(url) {
  const r = new Report('fallback');
  let { browser, page } = await open(url, { init: () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return k.startsWith('webgl') ? null : g.call(this, k, ...a); }; } });
  await screen(page, 'unsupported', 15000); r.ok(await page.getByText('The game needs WebGL 2').isVisible(), 'without WebGL 2 there is a clear message'); await browser.close();

  ({ browser, page } = await open(url, { init: () => { window.Worker = class { constructor() { throw new Error('blocked'); } }; Element.prototype.requestPointerLock = function () { return Promise.reject(new DOMException('no', 'NotSupportedError')); }; } }));
  await screen(page, 'menu', 90000); await enter(page, '7'); r.ok(await page.evaluate(() => !window.__infinite.game.pool.usingWorkers), 'without workers the world is built on the main thread');
  const y0 = await page.evaluate(() => window.__infinite.game.session.player.yaw); await page.waitForTimeout(300);
  await page.mouse.move(200, 100); await page.mouse.down(); await page.mouse.move(280, 100, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(600);
  const q = await page.evaluate(() => ({ yaw: window.__infinite.game.session.player.yaw, fb: window.__infinite.game.input.fallback })); r.ok(q.fb && q.yaw < y0 - 0.05, 'without pointer lock, dragging looks around', q); await browser.close();
  return r.end();
}

/** Every preset is switched to live and draws a picture. */
export async function presets(url) {
  const r = new Report('presets');
  const { browser, page, errors } = await open(url, { w: 480, h: 270 });
  await screen(page, 'menu');
  await page.getByRole('button', { name: 'Graphics and controls' }).click();
  let p;
  for (const n of ['Medium', 'High', 'Ultra', 'Low']) {
    await page.getByRole('radio', { name: n }).click();
    await page.waitForFunction((k) => { const g = window.__infinite.game; return g.renderer.presetName === k && g.renderer.texSize === g.renderer.preset.textureSize; }, n.toLowerCase(), { timeout: 40000 });
    p = await picture(page); const e = errors.length; r.ok(p.dev > 8 && e === 0, `${n} preset draws`, { ...p, errors: errors.slice(0, 2) });
  }
  await browser.close();
  return r.end();
}
