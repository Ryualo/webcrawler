/** Usage: npm run test:e2e [-- menu match voice rooms]. Needs a build in dist/. */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const wanted = process.argv.slice(2);
if (!process.env.SKIP_BUILD) execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
const SUITES = ['menu', 'match', 'voice', 'rooms'];
const names = SUITES.filter((n) => !wanted.length || wanted.includes(n));
const parallel = Number(process.env.E2E_PARALLEL ?? 2);
const queue = names.map((n) => async () => (await import(`./${n}.mjs`)).default(8801 + SUITES.indexOf(n)));
const out = [];
await Promise.all(Array.from({ length: parallel }, async () => { for (let job; (job = queue.shift()); ) out.push(await job()); }));
const all = out.flatMap((r) => r.results);
const failed = all.filter(([ok]) => !ok).length;
console.log(`\n${out.map((r) => `${r.name} ${r.results.filter(([ok]) => ok).length}/${r.results.length} (${r.seconds.toFixed(0)}s)`).join(', ')}`);
console.log(failed ? `${failed} failed` : `${all.length} checks passed`);
process.exit(failed ? 1 : 0);
