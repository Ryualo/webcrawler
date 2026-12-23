/** Loads the built extension in Chromium against a local site. No outside network. */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { console.error('Install Playwright and Chromium to run the browser tests: npm i --no-save playwright && npx playwright install chromium'); process.exit(2); }

export const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist-test');
export const shots = process.env.SHOTS; // SCALE=2 for sharp ones
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, f, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { try { if ((v = await f())) return v; } catch (e) { v = e; } await wait(80); }
  throw new Error(`Timed out: ${what} (last: ${v?.message || JSON.stringify(v)})`);
}

let ok = 0, bad = 0;
export const check = (name, pass, detail = '') => (pass ? ok++ : bad++, console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`));
export const report = () => (console.log(`${ok} passed, ${bad} failed`), (process.exitCode = bad ? 1 : 0));

const P = (t) => `<p>${t}</p>`;
const article = (extra = '') => `<!doctype html><html lang="en"><title>Silk and strength</title><style>body{font:18px/1.6 Georgia,serif;max-width:720px;margin:0 auto;padding:90px 20px 60vh}header{position:fixed;top:0;left:0;right:0;height:56px;background:#223;color:#fff;padding:14px}pre{background:#eee;padding:12px}</style><header>Fixed site header</header><main><article><h1>Silk and strength</h1>
${P('Dragline silk from orb-weaving spiders has a tensile strength of about 1.1 gigapascals, which is comparable to high-grade steel at one sixth of the density.')}
<h2>Why toughness matters</h2>
${P('Toughness measures how much energy a material absorbs before it breaks. Spider silk absorbs roughly three times more energy than Kevlar because its protein chains unfold under load.')}
${P('Engineers want fibres with this behaviour for climbing ropes, surgical sutures and lightweight armour. Large scale production remains difficult because spiders are territorial and cannot be farmed like silkworms.')}
<h2>Recombinant production</h2>
${P('Researchers insert silk genes into bacteria and yeast to brew the protein in tanks. The resulting fibres reached 70 percent of natural strength in 2023 because the artificial chains are shorter than native ones.')}
<table><tr><th><style>.junk-rule ol{line-height:inherit}</style>Material</th><th>Strength</th></tr><tr><td>Dragline silk</td><td>1.1 GPa</td></tr><tr><td>Steel</td><td>1.5 GPa</td></tr><tr><td>Kevlar fibre</td><td>3.6 GPa</td></tr></table>
<pre><code>const toughness = area(stressStrainCurve);</code></pre>
<h2>Open problems</h2>
${P('Humidity causes natural silk to contract by up to half its length, a behaviour called supercontraction. Any commercial fibre must either prevent supercontraction or use it, for example in artificial muscles.')}
${extra}</article></main></html>`;

/** Eight sections, each about 20 seconds of reading. */
const HARBOURS = ['Lisbon', 'Genoa', 'Bergen', 'Malacca', 'Zanzibar', 'Callao', 'Nagasaki', 'Halifax'];
const long = `<!doctype html><html lang="en"><title>Eight harbours</title><style>body{font:18px/1.6 Georgia,serif;max-width:700px;margin:0 auto;padding:40px 20px 60vh}</style><main><h1>Eight harbours</h1>${HARBOURS.map((h, i) => `<h2>${h}</h2>${P(`The harbour of ${h} became important in ${1500 + i * 40} because it gave ships shelter from the storms of the season. ${`Merchants from ${h} stored grain, salt and timber in long sheds beside the water, and the harbour master wrote down every ship that came in. `.repeat(3)}`)}`).join('')}</main></html>`;

export async function site() {
  const hits = [], ai = [];
  let changed = false;
  const s = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x');
    let body = '';
    for await (const c of q) body += c;
    if (u.pathname.startsWith('/v1/')) {
      // A stand-in for an AI provider: proves the request path, not answer quality.
      const j = body && JSON.parse(body);
      ai.push({ path: u.pathname, auth: q.headers.authorization, body: j });
      r.setHeader('content-type', 'application/json');
      if (u.pathname === '/v1/models') return r.end(JSON.stringify({ data: [{ id: 'test-chat', context_length: 32000 }, { id: 'test-broken' }] }));
      if (j.model === 'test-broken') return (r.statusCode = 500), r.end('{"error":{"message":"broken on purpose"}}');
      const text = 'Silk is tough because its chains unfold [b4].';
      if (j.stream) {
        r.setHeader('content-type', 'text/event-stream');
        for (const w of text.split(/(?<= )/)) { r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`); await wait(15); }
        return r.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 12 } })}\n\ndata: [DONE]\n\n`);
      }
      return r.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 12 } }));
    }
    hits.push({ path: u.pathname, cookie: q.headers.cookie });
    if (u.pathname === '/robots.txt') return r.end('User-agent: *\nDisallow: /private');
    if (u.pathname === '/change') return (changed = true), r.end('ok');
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/spa') return r.end(`<!doctype html><title>First view</title><div id="a"></div><script>const v=(t,p)=>{document.title=t;a.innerHTML='<h1>'+t+'</h1>'+p.map(x=>'<p>'+x+'</p>').join('')};v('First view',['The first view talks about lighthouses and the keepers who kept their lamps burning through the winter storms of the northern coast.','Keepers logged every ship that passed and trimmed the wick four times each night, whatever the weather was doing outside.']);window.go=()=>{history.pushState({},'','/spa/two');setTimeout(()=>v('Second view',['The second view is about glaciers and how slowly moving ice carves deep valleys over many thousands of years of steady pressure.','Meltwater carries ground rock flour into lakes, which gives them the milky turquoise colour that visitors photograph.']),200)}</script>`);
    if (u.pathname === '/a') return r.end(article('<p>Read the <a href="/b">spider silk production costs report</a> and the <a href="/private/x">private silk strength data</a>.</p>'));
    if (u.pathname === '/long') return r.end(long);
    if (u.pathname === '/b') return r.end(`<!doctype html><title>Silk production costs</title><main><h1>Silk production costs</h1>${P(`Spider silk protein made in yeast cost about ${changed ? 45 : 90} dollars per kilogram, according to the producers surveyed for this silk production report.`)}${P('Dragline silk from orb-weaving spiders does not reach a tensile strength of 1.1 gigapascals in humid air, where measured spider silk strength was only 0.7 gigapascals.')}${P('Silk production in tanks uses less water than cotton farming, although the sugar feedstock dominates the cost of spider silk production.')}</main>`);
    r.end(article());
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}`, hits, ai, close: () => (s.closeAllConnections(), s.close()) };
}

export async function launch({ args = [], reducedMotion, build = dist, profile, scale = Number(process.env.SCALE) || 1 } = {}) {
  const dir = profile || fs.mkdtempSync(path.join(os.tmpdir(), 'spidar-'));
  const ctx = await pw.chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: scale, reducedMotion, args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`, '--disable-gpu', ...args] });
  const errors = [];
  ctx.on('page', (p) => (p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.message}`)), p.on('console', (m) => m.type() === 'error' && errors.push(`${p.url()}: ${m.text()}`))));
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const id = new URL(sw.url()).host;
  const app = await ctx.newPage();
  await app.goto(`chrome-extension://${id}/index.html#notes`);
  /** Calls the engine the way the app does. */
  const rpc = (method, params = null) => app.evaluate(([m, p]) => new Promise((ok, no) => chrome.runtime.sendMessage({ spidar: 3, method: m, params: p }, (r) => (r?.ok ? ok(r.result) : no(new Error(r?.error?.message || chrome.runtime.lastError?.message || 'no reply'))))), [method, params]);
  return { ctx, sw, id, app, rpc, errors, close: async () => { await ctx.close(); if (!profile) fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** Sends a toolbar command to the page. */
export const command = (app, page, cmd, data) => page.bringToFront().then(() => app.evaluate(([c, d, u]) => chrome.tabs.query({}).then((t) => chrome.tabs.sendMessage(t.find((x) => x.url === u).id, { spidarCommand: c, data: d })), [cmd, data, page.url()]));
export const shot = (page, name, o = {}) => (shots ? page.screenshot({ path: path.join(shots, `${name}.png`), ...o }) : null);
