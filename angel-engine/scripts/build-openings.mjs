// Converts src/engine/opening/openings.tsv (ECO, name, SAN moves) to the compact openings.json
// used at runtime. Every line is replayed with chess.js, so an illegal line fails the build.
import { Chess } from 'chess.js'
import { readFileSync, writeFileSync } from 'node:fs'

const dir = new URL('../src/engine/opening/', import.meta.url)
const rows = readFileSync(new URL('openings.tsv', dir), 'utf8').trim().split('\n')
const out = rows.map((r) => {
  const [eco, name, san] = r.split('\t')
  const c = new Chess()
  const uci = san.split(' ').map((m) => c.move(m).lan)
  return [eco, name, uci.join(' '), c.fen().split(' ').slice(0, 4).join(' ')]
})
writeFileSync(new URL('openings.json', dir), JSON.stringify(out))
console.log(`${out.length} opening lines`)
