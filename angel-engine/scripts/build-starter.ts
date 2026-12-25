/**
 * Builds the starter exercises from Angel's own games: weak levels play each other, the engine
 * reviews the games, and only positions that pass the same validation as user exercises are kept.
 *   npm run build:starter -- shard=0 of=4 seconds=60   (writes starter.<shard>.json)
 *   npm run build:starter -- merge=4                    (combines them)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { gameEnd, play } from '../src/analysis/chess'
import { reviewGame } from '../src/coach/review'
import { chooseMove, DEFAULT_OPPONENT } from '../src/engine/adaptive/choose'
import { OpeningBook, START_FEN } from '../src/engine/opening/book'
import type { Exercise, ExerciseTheme } from '../src/player/records'
import { buildExercise, seedsFrom, THEME_LABEL } from '../src/training/exercises'
import { args, nodeEngine, random } from './node-engine'

const a = args()
const PER_THEME = 12
const THEMES = Object.keys(THEME_LABEL) as ExerciseTheme[]
const part = (i: number) => `node_modules/.cache/starter.${i}.json`

if (a.merge) {
  const all: Exercise[] = []
  for (let i = 0; i < Number(a.merge); i++) all.push(...(JSON.parse(readFileSync(part(i), 'utf8')) as Exercise[]))
  const out = THEMES.flatMap((t) => {
    const seen = new Set<string>()
    const pool = all.filter((e) => e.theme === t && !seen.has(e.id) && seen.add(e.id))
    // As many different motifs as possible before a second one of the same kind.
    const used = new Map<string, number>()
    const picked: Exercise[] = []
    while (picked.length < PER_THEME && pool.length) {
      pool.sort((x, y) => (used.get(x.motif ?? '') ?? 0) - (used.get(y.motif ?? '') ?? 0))
      const e = pool.shift()!
      used.set(e.motif ?? '', (used.get(e.motif ?? '') ?? 0) + 1)
      picked.push(e)
    }
    console.log(t, picked.length, [...used.keys()].join(' '))
    return picked
  })
  writeFileSync('src/training/starter.json', `[\n${out.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`)
} else {
  const shard = Number(a.shard ?? 0)
  const until = Date.now() + 1000 * Number(a.seconds ?? 60)
  const book = new OpeningBook(JSON.parse(readFileSync('src/engine/opening/openings.json', 'utf8')))
  const e = nodeEngine()
  const rnd = random(1000 + shard)
  const found: Exercise[] = []
  const full = (t: ExerciseTheme) => found.filter((x) => x.theme === t).length >= PER_THEME
  let games = 0
  while (Date.now() < until && !THEMES.every(full)) {
    const line = book.rows[rnd(book.rows.length)][2].split(' ').slice(0, 8)
    const moves = [...line]
    const c = new Chess()
    line.forEach((m) => play(c, m))
    const seed = rnd(1e9)
    await e.newGame()
    while (!gameEnd(c).over && moves.length < 140) {
      const d = await chooseMove(e, {
        start: START_FEN, moves, profile: null, seed, previousScore: null,
        settings: { ...DEFAULT_OPPONENT, personality: 'balanced', level: (shard % 2 ? 5 : 3) + (moves.length % 2), useBook: false, moveTimeMs: 60_000 },
      })
      moves.push(d.uci)
      play(c, d.uci)
    }
    games++
    for (const r of await reviewGame(e, START_FEN, moves, { nodes: 40_000, multipv: 3 })) {
      if (r.ply < 6 || Date.now() > until) continue
      for (const s of seedsFrom(r, { type: 'angel' })) {
        if (full(s.theme) || found.some((x) => x.source.type === 'angel' && x.fen === s.fen)) continue
        const x = await buildExercise(e, s, 0)
        if (x) found.push(x)
      }
    }
  }
  writeFileSync(part(shard), JSON.stringify(found))
  console.log(`shard ${shard}: ${games} games, ${found.length} exercises`, THEMES.map((t) => `${t} ${found.filter((x) => x.theme === t).length}`).join(', '))
}
