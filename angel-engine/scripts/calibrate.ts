/**
 * Measures the playing levels against each other with the code the app uses.
 *   npm run calibrate -- a=1 b=2 games=40 out=file.json
 * pa= and pb= set personalities (default balanced).
 * Both sides get every opening once. Also reviews some games to relate the average win
 * probability lost per move to the level that played.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { gameEnd, play } from '../src/analysis/chess'
import { mean } from '../src/analysis/judge'
import { reviewGame } from '../src/coach/review'
import { chooseMove, DEFAULT_OPPONENT } from '../src/engine/adaptive/choose'
import type { PersonalityId } from '../src/engine/adaptive/style'
import { OpeningBook, START_FEN } from '../src/engine/opening/book'
import { args, nodeEngine, random } from './node-engine'

const x = args()
const [A, B, games] = [Number(x.a), Number(x.b), Number(x.games ?? 40)]
const [pa, pb] = [x.pa ?? 'balanced', x.pb ?? 'balanced'] as PersonalityId[]
const review = Number(x.review ?? 0)
const until = Date.now() + 1000 * Number(x.seconds ?? 600)
const book = new OpeningBook(JSON.parse(readFileSync('src/engine/opening/openings.json', 'utf8')))
const engines = [nodeEngine(), nodeEngine()]
const rnd = random(77 + A * 100 + B)
const res = { a: A, b: B, win: 0, draw: 0, loss: 0, loss_a: [] as number[], loss_b: [] as number[] }
let line: string[] = []
const played: { moves: string[]; book: number; aWhite: boolean }[] = []
for (let g = 0; g < games && Date.now() < until; g++) {
  if (g % 2 === 0) line = book.rows[rnd(book.rows.length)][2].split(' ').slice(0, 6)
  const moves = [...line]
  const c = new Chess()
  line.forEach((m) => play(c, m))
  const seed = rnd(1e9)
  await Promise.all(engines.map((e) => e.newGame()))
  const aWhite = g % 2 === 0
  while (!gameEnd(c).over && moves.length < 300) {
    const isA = (c.turn() === 'w') === aWhite
    const d = await chooseMove(engines[isA ? 0 : 1], {
      start: START_FEN, moves, profile: null, seed, previousScore: null,
      settings: { ...DEFAULT_OPPONENT, personality: isA ? pa : pb, level: isA ? A : B, useBook: false, moveTimeMs: 60_000 },
    })
    moves.push(d.uci)
    play(c, d.uci)
  }
  const r = gameEnd(c).result ?? 0.5
  const s = aWhite ? r : 1 - r
  if (s === 1) res.win++
  else if (s === 0) res.loss++
  else res.draw++
  if (played.length < review) played.push({ moves, book: line.length, aWhite })
}
for (const { moves, book, aWhite } of played) {
  const rs = (await reviewGame(engines[0], START_FEN, moves, { nodes: 60_000, multipv: 2 })).filter((m) => m.ply >= book && !m.forced)
  for (const isA of [true, false]) {
    const v = rs.filter((m) => (m.side === 'w') === (isA === aWhite)).map((m) => m.loss)
    if (v.length >= 12) (isA ? res.loss_a : res.loss_b).push(mean(v))
  }
}
const n = res.win + res.draw + res.loss
const p = Math.min(0.99, Math.max(0.01, (res.win + res.draw / 2) / n))
const elo = -400 * Math.log10(1 / p - 1)
const se = Math.sqrt((res.win * (1 - p) ** 2 + res.draw * (0.5 - p) ** 2 + res.loss * p ** 2) / n / n)
const margin = (1.96 * se * 400) / Math.LN10 / (p * (1 - p))
if (x.out) writeFileSync(x.out, JSON.stringify({ ...res, elo, margin }))
console.log(`level ${A} ${pa} v ${B} ${pb}: +${res.win} =${res.draw} -${res.loss}  ${elo.toFixed(0)} ± ${margin.toFixed(0)}  loss/move ${mean(res.loss_a).toFixed(2)} / ${mean(res.loss_b).toFixed(2)}`)
