/**
 * Builds the extension into dist/, then mirrors it to the repository root so
 * "Load unpacked" keeps working on a plain checkout. `--no-root` skips that. `--test` also
 * writes dist-test/. Two builds at once would corrupt
 * each other's dist/, so the second one stops.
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

const lock = path.join(root, 'node_modules/.spidar-build');
const alive = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
try {
  fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
} catch {
  if (alive(Number(fs.readFileSync(lock, 'utf8')))) { console.error('Another build is running.'); process.exit(1); }
  fs.writeFileSync(lock, String(process.pid)); // left behind by a build that was stopped
}
process.on('exit', () => fs.rmSync(lock, { force: true }));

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
// llama.cpp starts its workers from blob: addresses, which extensions may not
// do. The same code is written to files here and the library pointed at them.
const wl = path.join(root, 'node_modules/@wllama/wllama/esm'), wlSource = fs.readFileSync(path.join(wl, 'index.js'), 'utf8');
const wlText = (name) => {
  const m = wlSource.match(new RegExp('^var ' + name + ' = (".*"|`(?:[^`\\\\]|\\\\[^])*`);$', 'm'));
  if (!m) throw new Error(`@wllama/wllama changed: ${name} not found`);
  return new Function(`return ${m[1]}`)();
};
const once = (s, from, to) => {
  if (s.split(from).length !== 2) throw new Error(`@wllama/wllama changed near: ${from.slice(0, 60)}`);
  return s.replace(from, () => to);
};
const wllamaFiles = {
  name: 'wllama-files',
  setup(b) {
    b.onLoad({ filter: /wllama[\\/]esm[\\/]index\.js$/ }, () => {
      let s = once(wlSource, 'this.worker = createWorker(completeCode);', "this.worker = new Worker(chrome.runtime.getURL('llama-worker.js') + '#' + encodeURIComponent(JSON.stringify(runOptions)), { type: 'module' });");
      s = once(s, `new Blob([RPC_TRANSPORT_WORKER_CODE, ";\\n", moduleCode], {\n            type: "text/javascript"\n          })`, "chrome.runtime.getURL('llama-thread.js')");
      return { contents: s, loader: 'js' };
    });
  }
};
{
  const wasm = new WebAssembly.Module(fs.readFileSync(path.join(wl, 'wasm/wllama.wasm')));
  const code = wlText('JSPI_STUB') + Buffer.from(WebAssembly.Module.customSections(wasm, 'wllama_js')[0]).toString();
  const rpc = wlText('RPC_TRANSPORT_WORKER_CODE');
  fs.writeFileSync(path.join(dist, 'llama-thread.js'), `${rpc};\n${code}`);
  fs.writeFileSync(path.join(dist, 'llama-worker.js'), [
    'const RUN_OPTIONS = JSON.parse(decodeURIComponent(location.hash.slice(1)));',
    wlText('WEBGPU_POLL_PATCH_CODE'),
    `function wModuleInit() { ${once(code, 'var Module', 'var ___Module')}; return Module; }`,
    rpc,
    wlText('LLAMA_CPP_WORKER_CODE')
  ].join(';\n\n'));
}

const bundle = (entry, out, define = {}) =>
  esbuild({ entryPoints: [path.join(root, entry)], outfile: path.resolve(dist, out), bundle: true, format: 'iife', target: 'chrome116', minify: true, charset: 'ascii', jsx: 'automatic', legalComments: 'none', loader: { '.woff2': 'binary' }, define: { 'process.env.NODE_ENV': '"production"', ...define }, plugins: [inlineCss, wllamaFiles] });
await Promise.all([bundle('src/contentScript.ts', 'content.js'), bundle('src/background/index.ts', 'background.js'), bundle('src/offscreen/index.ts', 'offscreen.js'), bundle('src/device/fetcher.ts', 'model-fetcher.js')]);

const copy = (from, to) => (fs.mkdirSync(path.dirname(path.join(dist, to)), { recursive: true }), fs.copyFileSync(path.join(root, from), path.join(dist, to)));
copy('src/pages/offscreen.html', 'offscreen.html');
for (const kind of ['vision', 'text']) for (const ext of ['js', 'wasm']) copy(`node_modules/@mediapipe/tasks-${kind}/wasm/${kind}_wasm_internal.${ext}`, `wasm/${kind}_wasm_internal.${ext}`);
copy('node_modules/@wllama/wllama/esm/wasm/wllama.wasm', 'wasm/wllama.wasm');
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
}

const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dist, path.join(e.parentPath, e.name)));
if (!process.argv.includes('--no-root')) {
  fs.rmSync(path.join(root, 'assets'), { recursive: true, force: true }); // hashed names: drop the previous build
  for (const f of files) {
    if (f.startsWith('models')) continue; // these are the originals
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(dist, f), path.join(root, f));
  }
}
const zip = new JSZip();
for (const f of files) zip.file(f, fs.readFileSync(path.join(dist, f)));
fs.writeFileSync(path.join(dist, 'spidar-extension.zip'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`SPIDAR ${version}: ${files.length} files in dist/`);
