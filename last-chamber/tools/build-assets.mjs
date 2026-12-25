// Rebuilds every generated asset in public/ from source data.
//   npm run assets -- <path to makehuman/data>
// Needs Python 3 with numpy, scipy, pillow and trimesh. See docs/ASSETS.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const data = process.argv[2] && path.resolve(process.argv[2]);
if (!data || !existsSync(path.join(data, '3dobjs/base.obj'))) {
  console.error('Usage: npm run assets -- <makehuman data directory, the one containing 3dobjs/base.obj>');
  process.exit(1);
}
const raw = mkdtempSync(path.join(tmpdir(), 'last-chamber-assets-'));
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });
try {
  run('python3', ['tools/build_characters.py', data, raw]);
  run(process.execPath, ['tools/compress-characters.mjs', raw, 'public/models']);
  run('python3', ['tools/build_environment.py', raw, 'public/textures']);
} finally {
  rmSync(raw, { recursive: true, force: true });
}
