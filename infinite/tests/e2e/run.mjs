// npm run build && npm run e2e [play] [persist] [stream] [ui] [presets] [nostorage] [fallback]
// Set INFINITE_URL to test a server that is already running, for example to run several suites side by side.
import { serve } from './lib.mjs';
const suites = { play: './play.mjs', persist: './persist.mjs', stream: './stream.mjs', ui: './ui.mjs', presets: './ui.mjs', nostorage: './persist.mjs', fallback: './ui.mjs' };
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(suites);
const port = 4300 + Math.floor(Math.random() * 500);
const url = process.env.INFINITE_URL ?? `http://localhost:${port}/`;
const stop = process.env.INFINITE_URL ? () => {} : await serve(port);
let failed = 0;
try {
  for (const n of want) { console.log(`\n${n}`); failed += await (await import(suites[n]))[n](url); }
} catch (e) { console.error(e); failed++; }
stop();
process.exit(failed ? 1 : 0);
