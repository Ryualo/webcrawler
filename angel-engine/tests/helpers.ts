import { readFileSync } from 'node:fs'
import { EngineClient } from '../src/engine/client'
import { inlineTransport } from '../src/engine/transport'
import type { MoveReview } from '../src/coach/review'
import type { GameRecord } from '../src/player/records'
import { START_FEN } from '../src/engine/opening/book'
import { positions } from '../src/analysis/chess'

export const wasm = readFileSync(new URL('../src/engine/angel.wasm', import.meta.url))
/** The shipped WebAssembly engine, running in this process. */
export const newEngine = () => new EngineClient(inlineTransport(wasm), 8)

export function review(p: Partial<MoveReview> = {}): MoveReview {
  return {
    ply: 0, fen: START_FEN, uci: 'e2e4', san: 'e4', side: 'w', klass: 'best', loss: 0, cpLoss: 0, bestUci: 'e2e4', bestSan: 'e4', bestScore: 30,
    playedScore: 30, bestLine: ['e4'], bestPv: ['e2e4'], replyLine: ['e5'], gap: 0, terrain: [], phase: 'middlegame', pressure: [0, 0], reasons: [],
    chance: null, chanceTaken: false, allowed: null, forced: false, ...p,
  }
}
let n = 0
export function game(p: Partial<GameRecord> = {}): GameRecord {
  const moves = p.moves ?? ['e2e4', 'e7e5', 'g1f3', 'b8c6']
  const start = p.start ?? START_FEN
  n++
  return {
    id: `g${n}`, date: 1_700_000_000_000 + n * 1000, mode: 'challenge', userSide: 'w', score: 1, reason: 'checkmate', start, moves, pgn: '',
    finalFen: positions(start, moves).at(-1)!, opening: null, opponent: { name: 'Angel', level: 4, personality: 'balanced', adapted: false },
    assisted: false, reviews: null, evals: moves.map(() => 0), decisions: [], ...p,
  }
}
