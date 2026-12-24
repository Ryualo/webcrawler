/** Boots the real Worker, Durable Objects and D1 in workerd. Shared with the browser tests. */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
export const PORT = Number(process.env.TEST_PORT ?? 8791);

export async function startWorker(port = PORT, vars: Record<string, string> = {}) {
  if (!existsSync(path.join(root, 'dist/index.html'))) {
    mkdirSync(path.join(root, 'dist'), { recursive: true });
    writeFileSync(path.join(root, 'dist/index.html'), '<!doctype html><title>placeholder</title>');
  }
  const state = mkdtempSync(path.join(tmpdir(), 'last-chamber-'));
  const bin = path.join(root, 'node_modules/wrangler/bin/wrangler.js');
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
  execFileSync(process.execPath, [bin, 'd1', 'migrations', 'apply', 'last-chamber', '--local', '--persist-to', state], { cwd: root, env, stdio: 'pipe' });
  const all = { RATE_SCALE: '200', ...vars };
  const child: ChildProcess = spawn(
    process.execPath,
    [bin, 'dev', '--port', String(port), '--inspector-port', '0', '--persist-to', state, '--show-interactive-dev-session=false', ...Object.entries(all).flatMap(([k, v]) => ['--var', `${k}:${v}`])],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
  const until = Date.now() + 45_000;
  for (;;) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break;
    } catch {}
    if (Date.now() > until || child.exitCode !== null) throw new Error(`Worker did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 150));
  }
  return {
    url: `http://127.0.0.1:${port}`,
    log: () => log,
    async stop() {
      const exited = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 4_000))]);
      rmSync(state, { recursive: true, force: true });
    },
  };
}

export default async function setup() {
  const w = await startWorker(PORT, { PACE: '0.12' });
  return () => w.stop();
}
