/**
 * Renders the film. Each frame depends only on its number, so several browsers share the work.
 *   node video/film/render.mjs <work folder> stills 3.2 8 15      a few frames, to look at
 *   node video/film/render.mjs <work folder> film                 every frame, then the MP4
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), pw = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url)), assets = path.join(here, '../assets'), [work, mode, ...args] = process.argv.slice(2), FPS = 30;
const js = (await build({ entryPoints: [path.join(here, 'film.js')], bundle: true, write: false, format: 'iife', nodePaths: [process.env.THREE || path.join(here, '../node_modules')] })).outputFiles[0].text;
const clips = {}; // the clips as single pictures, so any moment can be shown
for (const f of fs.readdirSync(path.join(assets, 'clips'))) {
  const n = f.replace('.mp4', ''), d = path.join(work, 'clips', n), src = path.join(assets, 'clips', f);
  if (!fs.existsSync(d) || fs.statSync(d).mtimeMs < fs.statSync(src).mtimeMs) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-i', src, '-t', '14', '-q:v', '2', path.join(d, '%04d.jpg')]); }
  clips[n] = fs.readdirSync(d).length;
}
const still = (n) => ['webp', 'png', 'jpg'].map((e) => path.join(assets, 'stills', `${n}.${e}`)).find(fs.existsSync);
const server = http.createServer((q, r) => {
  const p = q.url.split('?')[0];
  if (p === '/film.js') return r.setHeader('content-type', 'text/javascript'), r.end(js);
  if (p === '/clips.js') return r.end(`window.CLIPS=${JSON.stringify(clips)}`);
  const f = p === '/' ? path.join(here, 'index.html') : p === '/sans.woff2' ? require.resolve('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2') : p.startsWith('/stills/') ? still(p.slice(8)) : path.join(work, p);
  if (!f || !fs.existsSync(f)) { console.log('missing', p); r.statusCode = 404; return r.end(); }
  if (p === '/') r.setHeader('content-type', 'text/html'); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const open = async () => {
  const b = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  p.on('pageerror', (e) => console.log('ERROR', e.message)); p.on('console', (m) => m.type() !== 'log' && !/GPU stall|swiftshader/i.test(m.text()) && console.log(m.text().slice(0, 300)));
  await p.goto(`http://127.0.0.1:${server.address().port}/`); await p.evaluate(() => Promise.all([document.fonts.load('600 40px S'), film.init()])); return { b, p };
};
const shoot = async (p, t, f) => { await p.evaluate((t) => film.seek(t), t); await p.screenshot({ path: f, type: 'jpeg', quality: 96 }); };
const n = Number(process.env.WORKERS) || 4;
if (mode === 'stills') {
  const list = args.map(Number); await Promise.all(Array.from({ length: Math.min(n, list.length) }, async (_, w) => { const { b, p } = await open(); for (let i = w; i < list.length; i += n) await shoot(p, list[i], path.join(work, `s${String(i).padStart(2, '0')}.jpg`)); await b.close(); }));
} else {
  const dir = path.join(work, 'frames'); if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const { p, b } = await open(), total = Math.round((await p.evaluate(() => film.LENGTH)) * FPS); await b.close(); let next = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: n }, async () => { const { b, p } = await open(); while (next < total) { const a = next; next += 30; for (let i = a; i < Math.min(total, a + 30); i++) { const f = path.join(dir, `${String(i).padStart(5, '0')}.jpg`); if (!fs.existsSync(f)) await shoot(p, i / FPS, f); } console.log(`${Math.min(next, total)}/${total} ${Math.round((Date.now() - t0) / 1000)} s`); } await b.close(); }));
  for (const [name, crf] of [['intro-master.mp4', '22'], ['intro.mp4', process.env.CRF || '30']]) { // one to share, a lighter one for the extension
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(dir, '%05d.jpg'), '-i', path.join(work, 'mix.wav'), '-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-af', 'loudnorm=I=-15:TP=-1.2:LRA=9', '-ar', '48000', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', path.join(work, name)], { stdio: 'inherit' });
    console.log(name, (fs.statSync(path.join(work, name)).size / 1e6).toFixed(1) + ' MB');
  }
}
server.close();
