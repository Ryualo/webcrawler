// Drives the built app in Chromium: node tests/browser/run.mjs [name ...]   (run `npm run build` first)
// The built files and the vault function are served from this process, so nothing leaves the machine.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { handleVault } from "../../netlify/lib/handler.ts";

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); } catch { console.error("Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium"); process.exit(1); }
const root = fileURLToPath(new URL("../../", import.meta.url)), out = join(root, "tests/browser/out");
mkdirSync(out, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const CSP = /Content-Security-Policy = "([^"]+)"/.exec(readFileSync(join(root, "netlify.toml"), "utf8"))[1]; // test under the policy the site is deployed with
const held = new Map();
const blobs = {
  get: async (k) => held.get(k)?.data ?? null, set: async (k, data, updated) => { held.set(k, { data, updated }); }, delete: async (k) => { held.delete(k); },
  list: async (p) => [...held].filter(([k]) => k.startsWith(p)).map(([key, v]) => ({ key, updated: v.updated, size: v.data.byteLength })),
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/vault") && !url.searchParams.has("off")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await handleVault(new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), blobs);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  const file = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
  try { const body = readFileSync(join(root, "dist", file)); res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-security-policy": CSP }); res.end(body); }
  catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((ok) => server.listen(0, ok));
const base = `http://localhost:${server.address().port}/`;
const browser = await playwright.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info"] });

async function open(o = {}) {
  const context = o.context ?? (await browser.newContext({ viewport: { width: o.width ?? 900, height: o.height ?? 600 }, hasTouch: !!o.touch, isMobile: !!o.touch, acceptDownloads: true, serviceWorkers: o.offline ? "allow" : "block" }));
  const page = await context.newPage(), problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  await page.addInitScript((q) => { if (!localStorage.getItem("emulution.settings")) localStorage.setItem("emulution.settings", JSON.stringify({ quality: q, recommended: q, tour: false, adaptive: false })); }, o.quality ?? "low");
  await page.goto(base);
  await ready(page);
  return { context, page, problems, clean: () => assert.deepEqual(problems, []) };
}
const ready = (page) => page.waitForFunction(() => window.emulution?.stage?.ground && window.emulution.stats, null, { timeout: 25000 });
const enter = async (page) => { await page.click(".start"); await page.waitForFunction(() => window.emulution.playing); };
const time = (page) => page.evaluate(() => window.emulution.stats.time);
const until = (page, f, arg, ms = 15000) => page.waitForFunction(f, arg, { timeout: ms });
const toast = (page, re) => until(page, (s) => new RegExp(s).test(document.querySelector(".toasts")?.textContent ?? ""), re.source);

const tests = {
  async "starts, runs in a worker, obeys speed and pause"() {
    const { page, clean, context } = await open({ width: 1240 });
    assert.equal(await page.evaluate(() => emulution.client.threaded), true);
    await enter(page);
    await page.click(".speed:nth-of-type(4)"); // 9x
    await page.waitForTimeout(1500);
    const a = await time(page), t0 = Date.now();
    await page.waitForTimeout(5000);
    const ratio = ((await time(page)) - a) / ((Date.now() - t0) / 1000);
    assert.ok(ratio > 6 && ratio < 12, `9x ran at ${ratio.toFixed(1)}x`);
    await page.keyboard.press("Escape"); await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press("Space");
    await page.waitForTimeout(1300);
    const p = await time(page);
    await page.waitForTimeout(1500);
    assert.equal(await time(page), p, "time stands still when paused");
    clean(); await context.close();
    return `9x measured as ${ratio.toFixed(1)}x`;
  },
  async "inspector, panels and charts"() {
    const { page, clean, context } = await open({ width: 1280, height: 780 });
    await enter(page);
    await page.evaluate(() => emulution.setSpeed(3));
    await until(page, () => emulution.history.length > 8, null, 25000);
    await page.evaluate(() => { emulution.setSpeed(0); emulution.pause(true); });
    await page.waitForTimeout(500);
    const [id, x, y] = await page.evaluate(() => { const s = emulution.stage.scene; emulution.stage.goTo(s.rows[1], s.rows[2], 2); return [s.rows[0]]; });
    await page.waitForTimeout(1500);
    const at = await page.evaluate((id) => { const s = emulution.stage.scene, i = s.indexOf(id); return emulution.stage.active.project(s.rows[i * 14 + 1], s.rows[i * 14 + 2]); }, id);
    void x; void y;
    await page.mouse.click(at[0], at[1]); // a real click on the canvas
    await until(page, () => !document.querySelector(".inspector").hidden);
    for (const [tab, text] of [["Genes", "Eyesight"], ["Mind", "What it wants to do"], ["Life", "Offspring"]]) { await page.click(`.inspector [role=tab]:has-text("${tab}")`); await until(page, (t) => document.querySelector(".inspector .body").textContent.includes(t), text); }
    for (const p of ["species", "genes", "chronicle", "worlds", "settings", "evolution"]) { await page.click(`[data-panel=${p}]`); await page.waitForTimeout(150); assert.ok((await page.textContent(".panel .body")).length > 40, p); }
    assert.ok(await page.locator(".plot svg path").count() >= 6, "charts are drawn");
    await page.hover(".plot"); await until(page, () => [...document.querySelectorAll(".tip")].some((t) => !t.hidden && /Grazers/.test(t.textContent)));
    await page.screenshot({ path: join(out, "panels.png") });
    clean(); await context.close();
  },
  async "saves, reopens, and recovers from a damaged save"() {
    const { page, clean, context } = await open();
    await enter(page);
    await page.waitForTimeout(1500);
    await page.evaluate(() => emulution.save(false));
    await page.waitForTimeout(2500);
    await page.evaluate(() => emulution.save(false));
    const before = await page.evaluate(async () => (await emulution.store.worlds())[0].info);
    await page.reload(); await ready(page);
    await until(page, () => /Continue/.test(document.querySelector(".start").textContent));
    await page.evaluate(() => { const t = emulution.client.tell.bind(emulution.client); emulution.client.tell = (c) => t(c.type === "pause" ? { type: "pause", value: true } : c); }); // hold still to compare
    await page.click(".start"); await until(page, () => emulution.playing);
    await until(page, (t) => Math.abs(emulution.stats.time - t) < 0.6, before.time);
    assert.equal(await page.evaluate(() => emulution.stats.prey + emulution.stats.predators), before.prey + before.predators);
    await page.evaluate(() => { emulution.playing = false; });
    await page.evaluate(async () => { // flip bytes in the middle of the newest copy, as a failing disk would
      const db = emulution.store.db, id = (await emulution.store.worlds())[0].id, st = db.transaction("blobs", "readwrite").objectStore("blobs");
      await new Promise((ok) => { st.get(id).onsuccess = (e) => { const r = e.target.result; r.bytes = r.bytes.slice(); for (let i = 0; i < 40; i++) r.bytes[(r.bytes.length >> 1) + i] ^= 0x5a; st.put(r).onsuccess = ok; }; });
      await emulution.loadWorld(id);
    });
    await toast(page, /was damaged, so the one before it was opened/);
    clean(); await context.close();
  },
  async "exports and imports worlds, genes and the original vault"() {
    const { page, clean, context } = await open({ width: 1100, height: 760 });
    await enter(page);
    await page.evaluate(() => emulution.save(true));
    await page.click("[data-panel=worlds]");
    let d = page.waitForEvent("download");
    await page.click('[aria-label^="Export"]');
    const world = join(out, "export.emulution"); let dl = await d; assert.match(dl.suggestedFilename(), /\.emulution$/); await dl.saveAs(world);
    const choose = async (path) => { const c = page.waitForEvent("filechooser"); await page.click('.panel button:has-text("Import")'); await (await c).setFiles(path); };
    await choose(world); await toast(page, /added to your worlds/);
    assert.equal(await page.evaluate(async () => (await emulution.store.worlds()).length), 2);
    const broken = readFileSync(world); broken[broken.length >> 1] ^= 0xff; writeFileSync(join(out, "broken.emulution"), broken);
    await choose(join(out, "broken.emulution")); await toast(page, /broken\.emulution: /);
    assert.equal(await page.evaluate(async () => (await emulution.store.worlds()).length), 2, "a damaged file is not stored");
    await page.evaluate(() => emulution.select(emulution.stage.scene.rows[0]));
    await until(page, () => !document.querySelector(".inspector").hidden);
    d = page.waitForEvent("download"); await page.click('.inspector button:has-text("Export")'); dl = await d; assert.match(dl.suggestedFilename(), /\.gene$/); await dl.saveAs(join(out, "one.gene"));
    await page.click("[data-panel=genes]"); await choose(join(out, "one.gene"));
    await until(page, async () => (await emulution.store.genes()).length === 1);
    await choose(join(root, "legacy/evolution_vault/generation_history.json"));
    await until(page, async () => (await emulution.store.genes()).length === 17);
    const n = await page.evaluate(() => emulution.stage.scene.count);
    await page.click('[aria-label^="Release Vault grazer 1 "], [aria-label^="Release Vault"]');
    await page.mouse.click(700, 380);
    await until(page, () => emulution.events.some((e) => e.type === "arrival"));
    void n; clean(); await context.close();
  },
  async "tools change the world"() {
    const { page, clean, context } = await open();
    await enter(page);
    const probe = () => page.evaluate(() => ({ plants: emulution.stats.plants, land: emulution.stage.terrain.biome.filter((b) => b >= 2).length, hazards: emulution.stage.scene.current.hazards.length }));
    const sea = await page.evaluate(() => { const t = emulution.stage.terrain, i = t.biome.findIndex((b, k) => b <= 0 && k % 128 > 14 && k % 128 < 110 && k > 128 * 20); const x = ((i % 128) + 0.5) * t.size / 128, y = (Math.floor(i / 128) + 0.5) * t.size / 128; emulution.stage.goTo(x, y, 0.8); return [x, y]; });
    void sea; await page.waitForTimeout(1200);
    const a = await probe();
    await page.click("[data-tool=raise]");
    for (let i = 0; i < 6; i++) { await page.mouse.click(450, 300); await page.waitForTimeout(120); }
    await until(page, (n) => emulution.stage.terrain.biome.filter((b) => b >= 2).length > n, a.land);
    await page.click("[data-tool=feed]"); await page.evaluate(() => emulution.pause(true)); await page.waitForTimeout(1100);
    await page.click("[data-tool=hazard]"); await page.mouse.click(450, 300); await page.evaluate(() => emulution.pause(false));
    await until(page, (n) => emulution.stage.scene.current.hazards.length > n, a.hazards);
    await page.screenshot({ path: join(out, "tools.png") });
    clean(); await context.close();
  },
  async "2D and 3D show the same world, and zooming switches between them"() {
    const { page, clean, context } = await open();
    await enter(page);
    await page.evaluate(() => { const s = emulution.stage.scene; emulution.stage.goTo(s.rows[1], s.rows[2], 3.4); emulution.pause(true); });
    await until(page, () => emulution.stage.is3d && emulution.stage.deep && emulution.stage.mix === 1, null, 25000);
    await page.screenshot({ path: join(out, "3d.png") });
    const same = await page.evaluate(() => { // straight down, both cameras must put every nearby organism at the same place
      const st = emulution.stage, s = st.scene, cam = { ...st.cam, pitch: 0, yaw: 0 }; let worst = 0, n = 0, picked = 0;
      st.flat.draw(s, cam, 0); st.deep.draw(s, cam, 0);
      for (let i = 0; i < s.count; i++) { const x = s.rows[i * 14 + 1], y = s.rows[i * 14 + 2]; if (Math.hypot(x - cam.x, y - cam.y) > 60) continue; const a = st.flat.project(x, y), b = st.deep.project(x, y); worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1])); n++; const q = st.deep.unproject(...b); picked = Math.max(picked, Math.hypot(q[0] - x, q[1] - y)); }
      return { worst, n, picked };
    });
    assert.ok(same.n > 0 && same.worst < 40 && same.picked < 8, JSON.stringify(same));
    await page.mouse.move(450, 300);
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
    await until(page, () => !emulution.stage.is3d && emulution.stage.mix === 0);
    await page.click('[title^="Switch between"]'); await until(page, () => emulution.stage.is3d);
    clean(); await context.close();
    return `same organism at most ${same.worst.toFixed(0)} px apart between views (terrain height shifts it), tap error ${same.picked.toFixed(1)} units`;
  },
  async "works offline after the first visit"() {
    const { page, context } = await open({ offline: true });
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await until(page, async () => (await caches.keys()).length === 1 && !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload(); await ready(page); await enter(page);
    const a = await time(page); await page.waitForTimeout(2500);
    assert.ok((await time(page)) > a, "the world runs");
    await page.evaluate(() => emulution.stage.setView("deep")); await until(page, () => emulution.stage.deep, null, 20000); // the lazily loaded part too
    await context.close();
  },
  async "fits phones"() {
    for (const [width, height] of [[360, 640], [844, 390]]) {
      const { page, clean, context } = await open({ width, height, touch: true });
      await page.screenshot({ path: join(out, `phone-${width}-menu.png`) });
      await enter(page);
      for (const p of ["evolution", "worlds"]) {
        await page.evaluate((p) => emulution.openPanel(p), p); await page.waitForTimeout(200);
        const r = await page.evaluate(() => { const b = [...document.querySelectorAll("button")].filter((e) => e.offsetParent && getComputedStyle(e).visibility !== "hidden"); const q = b.map((e) => [e.textContent || e.ariaLabel, e.getBoundingClientRect()]); return { wide: document.documentElement.scrollWidth, out: q.filter(([, r]) => r.right > innerWidth + 1 || r.left < -1).map(([t]) => t), small: q.filter(([, r]) => r.height < 34).map(([t]) => t) }; });
        assert.ok(r.wide <= width && !r.out.length, JSON.stringify(r)); assert.deepEqual(r.small, []);
      }
      await page.screenshot({ path: join(out, `phone-${width}.png`) });
      clean(); await context.close();
    }
  },
  async "syncs through the vault, encrypted"() {
    const a = await open(); await enter(a.page);
    await a.page.evaluate(() => emulution.save(true));
    const key = await a.page.evaluate(async () => { emulution.openPanel("worlds"); }).then(() => a.page.click('.vault button:has-text("Create a vault")')).then(() => a.page.textContent(".vault code"));
    assert.deepEqual(await a.page.evaluate(() => emulution.syncVault()), { up: 1, down: 0 });
    const [k, v] = [...held][0], raw = Buffer.from(v.data);
    assert.ok(!k.includes(key.replaceAll("-", "").toLowerCase()) && !raw.includes("tidepool") && !(raw[12] === 0x1f && raw[13] === 0x8b), "the server cannot read it");
    const b = await open();
    const got = await b.page.evaluate(async (key) => { const s = JSON.parse(localStorage.getItem("emulution.settings")); localStorage.setItem("emulution.settings", JSON.stringify({ ...s, vaultKey: key })); location.reload(); }, key);
    void got; await ready(b.page);
    assert.deepEqual(await b.page.evaluate(() => emulution.syncVault()), { up: 0, down: 1 });
    await b.page.evaluate(async () => emulution.loadWorld((await emulution.store.worlds())[0].id));
    assert.equal(await b.page.evaluate(() => emulution.playing), true);
    a.clean(); b.clean(); await a.context.close(); await b.context.close();
    return `${(raw.length / 1e6).toFixed(2)} MB stored`;
  },
};

const only = process.argv.slice(2), names = Object.keys(tests).filter((n) => !only.length || only.some((o) => n.includes(o)));
let failed = 0;
const queue = [...names];
await Promise.all([0, 1, 2].map(async () => { // three at a time: software rendering is heavy on the processor
  for (let n; (n = queue.shift()); ) {
    const t = Date.now();
    try { const note = await tests[n](); console.log(`ok    ${n} (${((Date.now() - t) / 1000).toFixed(0)} s)${note ? `: ${note}` : ""}`); }
    catch (e) { failed++; console.log(`FAIL  ${n}\n${String(e.stack ?? e).split("\n").slice(0, 7).join("\n")}`); }
  }
}));
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : `all ${names.length} passed`);
process.exit(failed ? 1 : 0);
