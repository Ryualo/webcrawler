/** Engine review of single moves and whole games. */
import { Chess } from 'chess.js'
import { fenAfter, play, sanLine, turnOf } from '../analysis/chess'
import { accuracyOf, judge, mean, type MoveClass } from '../analysis/judge'
import type { EngineClient } from '../engine/client'
import type { Analysis, Insight, MotifKind, Side } from '../engine/types'
import { explain, leadMotif, lineGain, type Reason } from './explain'
import { phaseOf, terrainOf, type GamePhase, type Terrain } from './terrain'

export interface MoveReview {
  ply: number
  fen: string
  uci: string
  san: string
  side: Side
  klass: MoveClass
  loss: number
  cpLoss: number
  bestUci: string
  bestSan: string
  bestScore: number
  playedScore: number
  /** Best line in SAN, beginning with the best move. */
  bestLine: string[]
  bestPv: string[]
  /** Opponent's strongest continuation after the played move. */
  replyLine: string[]
  /** How far the best move is ahead of the second best, in win-probability-neutral centipawns. */
  gap: number
  terrain: Terrain[]
  phase: GamePhase
  /** Attack weight against own and enemy king before the move. */
  pressure: [own: number, enemy: number]
  reasons: Reason[]
  /** Motif of the best move when that move wins material or mates. */
  chance: MotifKind | null
  chanceTaken: boolean
  /** Motif the played move allowed the opponent. */
  allowed: MotifKind | null
  forced: boolean
}

export interface ReviewBudget { nodes: number; multipv: number }
export const BUDGETS: Record<'light' | 'normal' | 'deep', ReviewBudget> = {
  light: { nodes: 40_000, multipv: 2 },
  normal: { nodes: 150_000, multipv: 3 },
  deep: { nodes: 600_000, multipv: 3 },
}

const terminal = (fen: string): number | null => {
  const c = new Chess(fen)
  if (c.isCheckmate()) return -99_999 // side to move is mated (mate in 0 rounds to 1 for display)
  if (c.isStalemate() || c.isInsufficientMaterial()) return 0
  return null
}

/** Reviews one move given analyses of the positions before and after it. */
export async function reviewMove(
  engine: EngineClient, ply: number, before: Analysis, uci: string, after: Analysis | null, signal?: AbortSignal,
  known?: { before?: Insight },
): Promise<MoveReview> {
  const fen = before.fen
  const c = new Chess(fen)
  const mv = play(c, uci)
  if (!mv) throw new Error(`illegal move ${uci}`)
  const side = mv.color as Side
  const afterFen = c.fen()
  const top = before.lines[0]
  const end = terminal(afterFen)
  const listed = before.lines.find((l) => l.uci === uci)
  // A move that mates on the board must score as mate in one for the mover.
  let played = end !== null ? -end : after?.lines[0] ? -after.lines[0].score : listed?.score ?? top.score
  let best = top.score
  let bestPv = top.pv
  if (uci !== top.uci && played > best) best = played // the deeper look shows the move was fine
  if (uci === top.uci) played = best
  // Small disagreements between the two searches are noise; compare within the same search then.
  else if (listed && Math.abs(played - listed.score) < 40) played = Math.min(listed.score, best)
  const j = judge(best, played, uci === top.uci)
  const insight = known?.before ?? (await engine.insight(fen, signal))
  const phase = phaseOf(insight, ply)
  const me = side === 'w' ? 0 : 1
  const gap = before.lines[1] ? top.score - before.lines[1].score : 0
  const bestFacts = await engine.facts(fen, top.uci, signal)
  const gain = lineGain(fen, bestPv, side)
  const lead = leadMotif(bestFacts)
  const wins = bestFacts.motifs.some((m) => m.kind === 'mate') || gain >= 1 || top.score > 90_000
  const chance = lead && wins ? lead.kind : null
  const replyPv = after?.lines[0]?.pv ?? []
  let reasons: Reason[] = []
  let allowed: MotifKind | null = null
  if (j.loss >= 6 || ['inaccuracy', 'mistake', 'blunder'].includes(j.klass)) {
    const replyFacts = replyPv[0] ? await engine.facts(afterFen, replyPv[0], signal) : null
    reasons = explain({
      before: fen, mover: side, playedUci: uci, playedSan: mv.san, bestUci: top.uci, bestSan: bestFacts.san, bestScore: best, playedScore: played,
      bestPv, replyPv, bestFacts, replyFacts,
      insightPlayed: await engine.insight(afterFen, signal),
      insightBest: await engine.insight(fenAfter(fen, [top.uci]), signal),
    })
    allowed = reasons.find((r) => r.kind === 'hung_piece' || r.kind === 'allowed_tactic')?.motif ?? (reasons.some((r) => r.kind === 'allowed_mate') ? 'mate' : null)
  }
  return {
    ply, fen, uci, san: mv.san, side, ...j,
    bestUci: top.uci, bestSan: bestFacts.san, bestScore: best, playedScore: played,
    bestLine: sanLine(fen, bestPv, 10), bestPv: bestPv.slice(0, 12), replyLine: sanLine(afterFen, replyPv, 8), gap,
    terrain: terrainOf(insight, side, best), phase,
    pressure: [insight.pressure[me], insight.pressure[1 - me]],
    reasons, chance, chanceTaken: chance !== null && (uci === top.uci || j.loss < 2.5), allowed,
    forced: insight.legal === 1,
  }
}

/** Reviews every move of a game. Each position is searched once and serves both neighbours. */
export async function reviewGame(
  engine: EngineClient, start: string, moves: string[], budget: ReviewBudget,
  o: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void; sides?: Side[] } = {},
): Promise<MoveReview[]> {
  const out: MoveReview[] = []
  const look = async (fen: string, i: number): Promise<Analysis | null> =>
    terminal(fen) !== null ? null : engine.analyse(fen, { ...budget, signal: o.signal, history: { start, moves: moves.slice(0, i) } })
  let fen = new Chess(start).fen()
  let cur = await look(fen, 0)
  for (let i = 0; i < moves.length && cur; i++) {
    if (o.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const nextFen = fenAfter(fen, [moves[i]])
    const next = await look(nextFen, i + 1)
    if (!cur.lines.length) break
    if (!o.sides || o.sides.includes(turnOf(fen))) out.push(await reviewMove(engine, i, { ...cur, fen }, moves[i], next, o.signal))
    o.onProgress?.(i + 1, moves.length)
    fen = nextFen
    cur = next
  }
  return out
}

/** Accuracy of one side: mean over its non-forced moves. Null without any. */
export function accuracy(r: MoveReview[], side: Side): number | null {
  const v = r.filter((m) => m.side === side && !m.forced).map((m) => accuracyOf(m.loss))
  return v.length ? mean(v) : null
}
