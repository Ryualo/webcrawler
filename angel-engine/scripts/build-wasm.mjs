// Compiles the Rust engine to src/engine/angel.wasm. The binary is committed, so this is only
// needed after changing engine-native/ (requires: rustup target add wasm32-unknown-unknown).
import { execFileSync } from 'node:child_process';
import { copyFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const native = `${root}engine-native`;
execFileSync('cargo', ['build', '--release', '--lib', '--target', 'wasm32-unknown-unknown'], { cwd: native, stdio: 'inherit' });
const out = `${root}src/engine/angel.wasm`;
copyFileSync(`${native}/target/wasm32-unknown-unknown/release/angel.wasm`, out);
console.log(`angel.wasm: ${(statSync(out).size / 1024).toFixed(0)} KB`);
