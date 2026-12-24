/** Classifies what kind of position a move was made in. The player model is built on these. */
import { sideIndex } from '../analysis/chess'
import type { Insight, Side } from '../engine/types'

export type Terrain = 'under_attack' | 'attacking' | 'closed' | 'open' | 'tactical' | 'queenless' | 'endgame' | 'worse' | 'better'
export const TERRAIN_LABEL: Record<Terrain, string> = {
  under_attack: 'King under pressure',
  attacking: 'Attacking the enemy king',
  closed: 'Closed pawn structures',
  open: 'Open positions',
  tactical: 'Sharp tactical positions',
  queenless: 'Queenless middlegames',
  endgame: 'Endgames',
  worse: 'Defending a worse position',
  better: 'Converting an advantage',
}
export type GamePhase = 'opening' | 'middlegame' | 'endgame'

export function phaseOf(i: Insight, ply: number): GamePhase {
  if (i.phase <= 8) return 'endgame'
  return ply < 20 && i.phase >= 20 ? 'opening' : 'middlegame'
}

/** `score` is the engine evaluation from the mover's view, in centipawns. */
export function terrainOf(i: Insight, mover: Side, score: number): Terrain[] {
  const me = sideIndex(mover)
  const out: Terrain[] = []
  const middlegame = i.phase > 8
  if (middlegame && i.pressure[me] >= 14) out.push('under_attack')
  if (middlegame && i.pressure[1 - me] >= 14) out.push('attacking')
  if (middlegame && i.blocked >= 3 && i.open === 0) out.push('closed')
  if (middlegame && i.open >= 2) out.push('open')
  if (i.captures >= 4 || i.hanging.length >= 2 || i.checks >= 3) out.push('tactical')
  if (middlegame && !/q/i.test(i.fen.split(' ')[0])) out.push('queenless')
  if (!middlegame) out.push('endgame')
  if (score <= -120) out.push('worse')
  if (score >= 150) out.push('better')
  return out
}
