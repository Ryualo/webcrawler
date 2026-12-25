/** Real Chromium against the real Worker. No mocks: two contexts are two separate players. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startWorker } from '../network/worker.ts';

const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(chromium.executablePath()) ? undefined : '/opt/pw-browsers/chromium');
const FAKE_MIC = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=user-gesture-required'];
export const SHOTS = path.resolve(import.meta.dirname, '../../test-results');
mkdirSync(SHOTS, { recursive: true });

/** Known noise that says nothing about the game. */
const IGNORE = [/GPU stall due to ReadPixels/, /THREE\.Clock: This module has been deprecated/, /KHR_parallel_shader_compile/, /WebGL-0x/];

export class Suite {
  results = [];
  problems = [];
  pages = new Set();
  constructor(name, port, vars) {
    Object.assign(this, { name, port, vars, t0: Date.now() });
  }
  async start() {
    this.server = await startWorker(this.port, this.vars);
    this.browser = await this.launch(FAKE_MIC);
    return this;
  }
  launch(args = []) {
    return chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...args] });
  }
  async player(name, { context = {}, settings = {}, url = '/', init, browser = this.browser, expectErrors = [] } = {}) {
    // Small and low: the machine running this has no GPU, and none of it is about looks.
    const c = await browser.newContext({ baseURL: this.server.url, viewport: { width: 640, height: 400 }, deviceScaleFactor: 0.5, ...context });
    const defaults = { graphics: 'low', ...settings };
    await c.addInitScript((s) => {
      if (!localStorage.getItem('last-chamber.settings')) localStorage.setItem('last-chamber.settings', JSON.stringify({ state: s, version: 1 }));
    }, defaults);
    if (init) await c.addInitScript(init);
    const p = await c.newPage();
    p.setDefaultTimeout(25_000);
    p.on('console', (m) => {
      const text = m.text();
      if (['error', 'warning'].includes(m.type()) && ![...IGNORE, ...expectErrors].some((r) => r.test(text))) this.problems.push(`${name} ${m.type()}: ${text.slice(0, 300)}`);
    });
    p.on('pageerror', (e) => this.problems.push(`${name} exception: ${e.stack?.slice(0, 400)}`));
    this.pages.add(p);
    await p.goto(url);
    return Object.assign(p, { who: name });
  }
  async check(what, fn) {
    const t = Date.now();
    try {
      await fn();
      this.results.push([true, what]);
      console.log(`  ok   ${this.name}: ${what} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    } catch (e) {
      this.results.push([false, what]);
      console.log(`  FAIL ${this.name}: ${what}\n       ${String(e.message).split('\n').slice(0, 6).join('\n       ')}`);
      for (const p of this.pages) if (!p.isClosed()) await p.screenshot({ path: `${SHOTS}/fail-${this.name}-${this.results.length}-${p.who}.png`, timeout: 8_000 }).catch(() => {});
      throw e;
    }
  }
  async run(body) {
    try {
      await this.start();
      await body(this);
      await this.check('no console errors or warnings', () => assert.deepEqual(this.problems, []));
    } catch (e) {
      if (!this.results.some(([ok]) => !ok)) (this.results.push([false, String(e.stack)]), console.log(`  FAIL ${this.name}: ${e.stack}`));
      else if (this.problems.length) console.log('       console:', this.problems.slice(0, 5));
    } finally {
      await this.browser?.close();
      await this.server?.stop();
    }
    return { name: this.name, results: this.results, seconds: (Date.now() - this.t0) / 1000 };
  }
}

/** Playwright cannot unplug an open WebSocket, so the page hands out a way to cut it. */
export const CUTTABLE = () => {
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(...a) { super(...a); window.cut = () => this.close(); }
  };
};
export { assert };
export const ready = (p) => p.waitForSelector('[data-testid=app][data-ready=true]', { state: 'attached', timeout: 45_000 });
export const room = (p) => p.evaluate(() => window.lastChamber.room());
export const voice = (p) => p.evaluate(() => window.lastChamber.voice());
export const button = (p, name) => p.getByRole('button', { name });
export async function until(what, fn, ms = 25_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`timed out: ${what} (last: ${JSON.stringify(last)})`);
}
export const phase = (p, name, ms) => until(`phase ${name}`, async () => (await room(p))?.game.phase === name, ms);

export async function create(p, name) {
  await button(p, 'CREATE ROOM').click();
  await p.getByLabel('Your name').fill(name);
  await p.getByRole('button', { name: 'Create room', exact: true }).click();
  return (await p.getByTestId('room-code').textContent()).trim();
}
export async function join(p, code, name) {
  await button(p, 'JOIN ROOM').click();
  await p.getByLabel('Room code').fill(code);
  await p.getByLabel('Your name').fill(name);
  await p.getByRole('button', { name: 'Join room', exact: true }).click();
  await p.getByTestId('room-code').waitFor();
}
export async function begin(a, b) {
  await a.getByRole('button', { name: 'Ready', exact: true }).click();
  await b.getByRole('button', { name: 'Ready', exact: true }).click();
  await phase(a, 'rules');
  await Promise.all([a, b].map((p) => p.getByRole('button', { name: /skip/i }).click()));
  await Promise.all([phase(a, 'turn'), phase(b, 'turn')]);
}
/** The page whose player is deciding, and the other one. */
export async function sides(a, b) {
  const r = await room(a);
  const seatA = r.players[0].name === a.who ? 0 : 1;
  return r.game.turn === seatA ? [a, b] : [b, a];
}
