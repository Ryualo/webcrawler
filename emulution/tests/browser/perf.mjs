// What the graphics cost at each quality level: node tests/browser/perf.mjs   (run `npm run build` first)
// Every frame waits for the GPU, so the figures are full costs, not just the time to hand work over.
// Without a graphics card Chromium draws in software; the result says which renderer was used.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enter, finish, open, root, until } from "./harness.mjs";

const { page } = await open({ width: 1280, height: 720, quality: "low" });
const gpu = await page.evaluate(() => { const g = document.createElement("canvas").getContext("webgl2"), e = g.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "unknown"; });
await enter(page);
await page.waitForTimeout(1500);
await page.evaluate(() => { emulution.pause(true); emulution.stage.setView("deep"); });
await until(page, () => emulution.stage.deep, null, 25000);
const results = [];
for (const quality of ["low", "medium", "high"]) {
  await page.evaluate(async (q) => { const st = emulution.stage; st.setQuality(q); await new Promise((r) => setTimeout(r, 1800)); }, quality);
  results.push(...await page.evaluate((quality) => {
    const st = emulution.stage, s = st.scene, keep = { rows: s.rows, looks: s.looks, born: s.born, count: s.count }, out = [];
    const crowd = (n) => { // the living organisms, repeated until there are n of them
      const rows = new Float32Array(n * 14), looks = new Uint8Array(n * 10), size = st.terrain.size;
      for (let i = 0; i < n; i++) { const k = i % keep.count, turn = Math.floor(i / keep.count); rows.set(keep.rows.subarray(k * 14, k * 14 + 14), i * 14); looks.set(keep.looks.subarray(k * 10, k * 10 + 10), i * 10); rows[i * 14 + 1] = (rows[i * 14 + 1] + turn * 211) % size; rows[i * 14 + 2] = (rows[i * 14 + 2] + turn * 137) % size; }
      Object.assign(s, { rows, looks, born: new Float32Array(n).fill(1), count: n });
    };
    for (const n of [100, 1000]) for (const [view, zoom, pitch] of [["2D whole world", st.home, 0], ["2D close", 2, 0], ["3D", 3, 0.95]]) {
      crowd(n);
      const r = view === "3D" ? st.deep : st.flat, cam = { x: st.terrain.size / 2, y: st.terrain.size / 2, zoom, pitch, yaw: 0 };
      r.draw(s, cam, 0); r.finish(); r.draw(s, cam, 0); r.finish();
      let full = 0, submit = 0, k = 0;
      for (const until = performance.now() + 900; performance.now() < until && k < 60; k++) { const a = performance.now(); r.draw(s, cam, k * 16); submit += performance.now() - a; r.finish(); full += performance.now() - a; }
      out.push({ quality, organisms: n, view, frameMs: +(full / k).toFixed(1), submitMs: +(submit / k).toFixed(2), ...(view === "3D" ? st.deep.info() : {}) });
    }
    Object.assign(s, keep);
    return out;
  }, quality));
}
console.log(`renderer: ${gpu}, 1280 x 720\n`);
console.table(results);

// does the page keep growing? 25 s at 60x with the evolution panel open is about 20 minutes of world time
await page.evaluate(() => { emulution.stage.setQuality("low"); emulution.stage.setView("flat"); emulution.openPanel("evolution"); emulution.pause(false); emulution.setSpeed(4); });
const heap = async () => { await page.evaluate(() => 0); const c = await page.context().newCDPSession(page); await c.send("HeapProfiler.collectGarbage"); return (await c.send("Runtime.getHeapUsage")).usedSize / 1e6; };
await page.waitForTimeout(4000);
const a = await heap(), t0 = await page.evaluate(() => emulution.stats.time);
await page.waitForTimeout(20000);
const b = await heap(), t1 = await page.evaluate(() => emulution.stats.time);
console.log(`page memory ${a.toFixed(1)} MB, after ${Math.round((t1 - t0) / 60)} more minutes of world time ${b.toFixed(1)} MB`);
mkdirSync(join(root, "experiments/results"), { recursive: true });
writeFileSync(join(root, "experiments/results/graphics.json"), JSON.stringify({ gpu, results, heapMB: [a, b], worldMinutes: (t1 - t0) / 60 }, null, 1));
await finish();
