/**
 * Builds the extension into dist/, then mirrors it to the repository root so
 * "Load unpacked" keeps working on a plain checkout. `--no-root` skips that.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build as esbuild } from 'esbuild';
import JSZip from 'jszip';
import { build as vite } from 'vite';
import { manifest } from './manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist'), pages = path.join(root, 'src/pages');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

await vite({
  configFile: false,
  root: pages,
  base: './',
  plugins: [react()],
  logLevel: 'warn',
  build: { outDir: dist, emptyOutDir: true, target: 'chrome116', assetsInlineLimit: 0, chunkSizeWarningLimit: 900, rollupOptions: { input: ['index', 'popup', 'options'].map((p) => path.join(pages, `${p}.html`)) } }
});

/** `import css from './x.css?inline'`, as Vite does it. */
const inlineCss = {
  name: 'inline-css',
  setup(b) {
    b.onResolve({ filter: /\.css\?inline$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace('?inline', '')), namespace: 'css-text' }));
    b.onLoad({ filter: /.*/, namespace: 'css-text' }, async (a) => ({ contents: (await esbuild({ entryPoints: [a.path], minify: true, write: false })).outputFiles[0].text, loader: 'text' }));
  }
};
const bundle = (entry, out, define = {}) =>
  esbuild({ entryPoints: [path.join(root, entry)], outfile: path.resolve(dist, out), bundle: true, format: 'iife', target: 'chrome116', minify: true, charset: 'ascii', jsx: 'automatic', legalComments: 'none', loader: { '.woff2': 'binary' }, define: { 'process.env.NODE_ENV': '"production"', ...define }, plugins: [inlineCss] });
await Promise.all([bundle('src/contentScript.ts', 'content.js'), bundle('src/background/index.ts', 'background.js'), bundle('src/offscreen/index.ts', 'offscreen.js')]);

const copy = (from, to) => (fs.mkdirSync(path.dirname(path.join(dist, to)), { recursive: true }), fs.copyFileSync(path.join(root, from), path.join(dist, to)));
copy('src/pages/offscreen.html', 'offscreen.html');
for (const kind of ['vision', 'text']) for (const ext of ['js', 'wasm']) copy(`node_modules/@mediapipe/tasks-${kind}/wasm/${kind}_wasm_internal.${ext}`, `wasm/${kind}_wasm_internal.${ext}`);
for (const m of ['face_landmarker.task', 'use.tflite']) copy(`models/${m}`, `models/${m}`);
for (const s of [32, 48, 128]) copy(`src/icons/${s}.png`, `icons/${s}.png`);
fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest(version), null, 2) + '\n');
copy('src/INSTALL.txt', 'README-INSTALL.txt');

if (process.argv.includes('--test')) {
  // Same build, except that test tools can see into the companion's shadow tree.
  const out = path.join(root, 'dist-test');
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(dist, out, { recursive: true });
  await bundle('src/contentScript.ts', path.join(out, 'content.js'), { __SPIDAR_TEST__: 'true' });
  console.log('Test build in dist-test/');
  process.exit(0);
}

const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dist, path.join(e.parentPath, e.name)));
if (!process.argv.includes('--no-root')) {
  fs.rmSync(path.join(root, 'assets'), { recursive: true, force: true }); // hashed names: drop the previous build
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(dist, f), path.join(root, f));
  }
}
const zip = new JSZip();
for (const f of files) zip.file(f, fs.readFileSync(path.join(dist, f)));
fs.writeFileSync(path.join(dist, 'spidar-extension.zip'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`SPIDAR ${version}: ${files.length} files in dist/`);
