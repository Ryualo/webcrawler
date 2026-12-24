/** Turning engine scores into win probability, accuracy and move classes. */
import { MATE_SCORE } from '../engine/types'
import { isMate } from '../engine/protocol'

export type MoveClass = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'
export const CLASSES: MoveClass[] = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']
export const CLASS_LABEL: Record<MoveClass, string> = {
  best: 'Best', excellent: 'Excellent', good: 'Good', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder',
}
/** Annotation glyphs used on the board, in move lists and in PGN. */
export const CLASS_GLYPH: Record<MoveClass, string> = { best: '', excellent: '', good: '', inaccuracy: '?!', mistake: '?', blunder: '??' }

/**
 * Win probability in percent for the side the score belongs to. A logistic curve in centipawns;
 * the slope (0.0037) is a common choice for club-level play, not fitted to this user.
 */
export function winPct(score: number): number {
  if (isMate(score)) return score > 0 ? 100 : 0
  return 100 / (1 + Math.exp(-0.0037 * Math.max(-2000, Math.min(2000, score))))
}

/** Per-move accuracy, 0 to 100, falling off with the win probability given away. */
export const accuracyOf = (loss: number) => Math.max(0, Math.min(100, 100 * Math.exp(-0.045 * loss)))

export interface Judgement {
  klass: MoveClass
  /** Percentage points of win probability lost. */
  loss: number
  /** Centipawns lost, capped so that mate scores do not dominate averages. */
  cpLoss: number
}

/** Compares the played move with the best one; both scores from the mover's view. */
export function judge(best: number, played: number, isBest: boolean): Judgement {
  if (isBest || played >= best) return { klass: 'best', loss: 0, cpLoss: 0 }
  const loss = Math.max(0, winPct(best) - winPct(played))
  const cap = (s: number) => Math.max(-1000, Math.min(1000, s))
  const cpLoss = cap(best) - cap(played)
  let klass: MoveClass =
    loss < 0.8 ? 'best' : loss < 2.5 ? 'excellent' : loss < 6 ? 'good' : loss < 11 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder'
  // Tactical context: a missed or allowed forced mate is never a small matter, unless the
  // position stays completely decided either way.
  if (isMate(best) && best > 0 && !(isMate(played) && played > 0)) {
    klass = played > 700 ? 'inaccuracy' : played > 250 ? 'mistake' : 'blunder'
  } else if (isMate(played) && played < 0 && !isMate(best)) {
    klass = best < -900 ? 'inaccuracy' : best < -500 ? 'mistake' : 'blunder'
  } else if (isMate(best) && best < 0) {
    klass = 'good' // already being mated; only the length changes
  }
  return { klass, loss, cpLoss }
}

export const mateIn = (score: number) => (isMate(score) ? MATE_SCORE - Math.abs(score) : null)

export const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)
