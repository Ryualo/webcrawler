// Shared by run.mjs and perf.mjs: serves the built app and the vault function from this process, and opens pages.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { handleVault } from "../../netlify/lib/handler.ts";

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); } catch { console.error("Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium"); process.exit(1); }
export const root = fileURLToPath(new URL("../../", import.meta.url));
export const out = join(root, "tests/browser/out");
mkdirSync(out, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const CSP = /Content-Security-Policy = "([^"]+)"/.exec(readFileSync(join(root, "netlify.toml"), "utf8"))[1]; // test under the policy the site is deployed with
export const held = new Map();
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
export const browser = await playwright.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info"] });

export async function open(o = {}) {
  const context = o.context ?? (await browser.newContext({ viewport: { width: o.width ?? 900, height: o.height ?? 600 }, hasTouch: !!o.touch, isMobile: !!o.touch, acceptDownloads: true, serviceWorkers: o.offline ? "allow" : "block" }));
  const page = await context.newPage(), problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  if (!o.locked) await page.addInitScript((q) => { if (!localStorage.getItem("emulution.settings")) localStorage.setItem("emulution.settings", JSON.stringify({ quality: q, recommended: q, tour: false, adaptive: false })); }, o.quality ?? "low");
  if (o.locked) await page.addInitScript(() => { // what a sandboxed frame without an origin of its own does
    const refuse = (on, name) => Object.defineProperty(on, name, { get() { throw new DOMException(`${name} is not allowed here`, "SecurityError"); } });
    refuse(Navigator.prototype, "serviceWorker"); refuse(window, "localStorage"); refuse(window, "indexedDB");
    window.Worker = class { constructor() { throw new DOMException("no workers here", "SecurityError"); } };
  });
  await page.goto(base);
  await ready(page);
  return { context, page, problems, clean: () => assert.deepEqual(problems, []) };
}
export const ready = (page) => page.waitForFunction(() => window.emulution?.stage?.ground && window.emulution.stats, null, { timeout: 25000 });
export const enter = async (page) => { await page.click(".start"); await page.waitForFunction(() => window.emulution.playing); };
export const time = (page) => page.evaluate(() => window.emulution.stats.time);
export const until = (page, f, arg, ms = 15000) => page.waitForFunction(f, arg, { timeout: ms });
/** The camera glides by frames, so on a busy machine a fixed pause is not enough. */
export const settled = (page) => until(page, () => { const { cam, goal } = emulution.stage; return Math.abs(cam.x - goal.x) < 0.3 && Math.abs(cam.y - goal.y) < 0.3 && Math.abs(cam.zoom / goal.zoom - 1) < 0.003; }, null, 25000);
export const toast = (page, re) => until(page, (s) => new RegExp(s).test(document.querySelector(".toasts")?.textContent ?? ""), re.source);

export const finish = async () => { await browser.close(); server.close(); };
