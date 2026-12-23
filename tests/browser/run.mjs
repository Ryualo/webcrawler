/** Runs the browser parts side by side, in waves: the later ones are sensitive to timing. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const waves = process.argv.slice(2).length ? [process.argv.slice(2)] : [['companion', 'engine', 'app'], ['camera', 'motion'], ['reader'], ['real', 'device']];
const codes = [];
for (const parts of waves) codes.push(...(await Promise.all(parts.map((p) => new Promise((done) => {
  let out = '';
  const c = spawn(process.execPath, [path.join(here, `${p}.mjs`)], { env: process.env });
  c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
  c.on('close', (code) => (console.log(`\n── ${p} ──\n${out}`), done(code)));
})))));
process.exit(codes.some(Boolean) ? 1 : 0);
