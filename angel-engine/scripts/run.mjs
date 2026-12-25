// Bundles a TypeScript script from this folder and runs it: node scripts/run.mjs calibrate a=1 b=2
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { rolldown } from 'rolldown'

const [name, ...rest] = process.argv.slice(2)
mkdirSync('node_modules/.cache', { recursive: true })
const out = `node_modules/.cache/${name}.${process.pid}.mjs`
const b = await rolldown({ input: `scripts/${name}.ts`, platform: 'node', logLevel: 'warn' })
await b.write({ file: out, format: 'esm', codeSplitting: false })
process.exit(spawnSync(process.execPath, [out, ...rest], { stdio: 'inherit' }).status ?? 1)
