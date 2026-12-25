import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
export const OUT = fileURLToPath(new URL('./output/', import.meta.url));
mkdirSync(OUT, { recursive: true });

/** Playwright is not a dependency of the game. Install it, or have it available globally, to run these. */
function playwright() {
  try { return require('playwright'); } catch { console.error('These tests need Playwright: npm i -D playwright && npx playwright install chromium'); process.exit(2); }
}

export async function serve(port) {
  const p = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'pipe' });
  await new Promise((res, rej) => { p.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); }); p.stderr.on('data', (d) => rej(new Error(String(d)))); p.on('exit', (c) => rej(new Error('preview exited ' + c))); });
  return () => p.kill();
}

export async function open(url, { w = 480, h = 270, settings = {}, init, context } = {}) {
  const { chromium } = playwright();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...context });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GPU stall'))) errors.push(m.text().slice(0, 400)); });
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  if (init) await page.addInitScript(init);
  await page.addInitScript((s) => { if (!localStorage.getItem('infinite.settings')) localStorage.setItem('infinite.settings', JSON.stringify(s)); }, { graphics: 'low', adaptive: false, ...settings });
  await page.goto(url + '?debug');
  return { browser, ctx, page, errors };
}

export const screen = (page, s, timeout = 60000) => page.waitForFunction((q) => window.__infinite?.get().screen === q, s, { timeout });

export async function enter(page, seed) {
  await page.evaluate((t) => { const { set, get } = window.__infinite; set({ next: { ...get().next, seedText: t } }); }, seed);
  await page.getByRole('button', { name: 'Enter world' }).click();
  await screen(page, 'playing');
}

/**
 * Take over the clock: no real-time frames, the test advances the simulation in fixed steps.
 * Installs window.T with helpers. Makes results independent of how slowly this machine draws.
 */
export const manual = (page) => page.evaluate(() => {
  const { game, get, set } = window.__infinite;
  cancelAnimationFrame(game.raf);
  const T = {
    game, get, set, s: game.session, dt: 1 / 60,
    nap: (ms = 0) => new Promise((r) => setTimeout(r, ms)),
    step(n = 1) { for (let i = 0; i < n; i++) { T.game.session.step(T.dt, game.input); game.renderer.camera.updateMatrixWorld(); } },
    async until(f, ms = 15000) { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) return false; T.step(); await T.nap(5); } return true; },
    async hold(keys, sec) { keys.forEach((k) => game.input.keys.add(k)); for (let i = 0; i < sec * 60; i++) { T.step(); if (i % 12 === 0) await T.nap(2); } keys.forEach((k) => game.input.keys.delete(k)); },
    async go(x, z, yaw = 0) {
      const s = T.game.session, p = s.player;
      s.travel.interior = null; p.teleport(x, 60, z, yaw, 0); s.applySpace(); s.rebase();
      await T.until(() => { p.teleport(x, 60, z, yaw, 0); return s.chunks.progress(x, z, 1) >= 1; });
      p.teleport(x, Math.max(0, s.chunks.ground(x, z)) + 0.4, z, yaw, 0); T.step(40);
    },
    draw() { game.renderer.render(T.dt, T.game.session.view()); },
    pos() { const b = T.game.session.player.body; return { x: b.x, y: b.y, z: b.z, grounded: b.grounded }; },
    door(id) { const s = T.game.session; return s.travel.find(id); },
    /** Walk through a passage from outside its opening to outside the far one. */
    async through(p) {
      const s = T.game.session, pl = s.player, F = [Math.sin(p.yaw), Math.cos(p.yaw)];
      if (p.id[0] === 'b') { pl.teleport(p.x - F[0] * 2.2, p.y + 0.1, p.z - F[1] * 2.2, p.yaw, 0); T.step(30); s.doors.open(p.id); await T.hold([], 1.3); }
      else pl.teleport(p.x - F[0] * 1.2, p.y + 0.1, p.z - F[1] * 1.2, p.yaw, 0);
      await T.until(() => { const d = s.travel.leadsTo(p.id); return !!s.travel.find(d.to, d.bump ? 1 : 0); });
      const from = s.travel.interior;
      let turned = 0; game.input.keys.add('KeyW');
      for (let i = 0; i < 900; i++) {
        T.step(); if (i % 12 === 0) await T.nap(2);
        if (!turned && s.travel.inside) { const q = s.travel.find(s.travel.inside); const lz = (pl.body.x - q.x) * Math.sin(q.yaw) + (pl.body.z - q.z) * Math.cos(q.yaw); if (lz > 3.6) { pl.yaw += Math.PI / 2; turned = 1; } }
        else if (turned === 1 && s.travel.inside && s.travel.inside !== p.id) { const q = s.travel.find(s.travel.inside); const lx = (pl.body.x - q.x) * Math.cos(q.yaw) - (pl.body.z - q.z) * Math.sin(q.yaw); if (lx < 0.15) { pl.yaw -= Math.PI / 2; turned = 2; } }
        else if (turned === 2 && !s.travel.inside) { T.step(20); break; }
      }
      game.input.keys.delete('KeyW');
      return { from, to: s.travel.interior, done: turned === 2 && !s.travel.inside, ...T.pos() };
    },
  };
  window.T = T;
});

export class Report {
  constructor(name) { this.name = name; this.failed = 0; this.n = 0; }
  ok(cond, what, detail = '') { this.n++; if (!cond) this.failed++; console.log(`${cond ? '  ok  ' : '  FAIL'} ${what}${detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`); }
  end() { console.log(`${this.name}: ${this.n - this.failed}/${this.n} passed`); return this.failed; }
}
